(() => {
  const PANEL_ID = "lcx-panel";
  const STORAGE_KEY = "lcx_state_v1";
  const REVISION_INTERVAL_DAYS = [3, 7, 21, 45];

  let indexes = null;
  let panelEl = null;
  let currentUrl = location.href;
  let currentSlug = "";
  let lastRenderedSlug = "";
  let lastSolvedCheckAt = 0;
  let companiesCache = null;

  const uiState = {
    viewMode: "problem",
    selectedCompany: "",
    companySearch: "",
    visibleProblemCount: 5,
    difficultyFilter: new Set(["Easy", "Medium", "Hard"]),
  };

  const persistedState = {
    solvedBySlug: {},
    practiceSession: null,
  };

  const safeStorage = {
    async get(key) {
      try {
        return await chrome.storage.local.get(key);
      } catch {
        return {};
      }
    },
    async set(value) {
      try {
        await chrome.storage.local.set(value);
      } catch {
      }
    },
  };

  const debounce = (fn, wait = 250) => {
    let timeoutId = null;
    return (...args) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      timeoutId = setTimeout(() => fn(...args), wait);
    };
  };

  function isProblemPage() {
    return /^\/problems\/[^/]+\/?/.test(location.pathname);
  }

  function getSlugFromUrl() {
    const match = location.pathname.match(/^\/problems\/([^/]+)\/?/);
    return match ? match[1] : "";
  }

  async function loadIndexes() {
    if (indexes) {
      return indexes;
    }

    const url = chrome.runtime.getURL("data/leetcode_extension_indexes.json");
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load dataset: ${response.status}`);
    }

    indexes = await response.json();
    companiesCache = Object.keys(indexes?.companyToProblems || {}).sort((a, b) => a.localeCompare(b));
    return indexes;
  }

  async function loadPersistedState() {
    const stored = await safeStorage.get(STORAGE_KEY);
    const raw = stored?.[STORAGE_KEY] || {};

    persistedState.solvedBySlug = raw.solvedBySlug || {};
    persistedState.practiceSession = raw.practiceSession || null;
  }

  async function savePersistedState() {
    await safeStorage.set({
      [STORAGE_KEY]: {
        solvedBySlug: persistedState.solvedBySlug,
        practiceSession: persistedState.practiceSession,
      },
    });
  }

  function ensurePanel() {
    if (panelEl && document.body.contains(panelEl)) {
      return panelEl;
    }

    panelEl = document.createElement("aside");
    panelEl.id = PANEL_ID;
    panelEl.innerHTML = `
      <div class="lcx-header">
        <div>
          <div class="lcx-title">Company Practice</div>
          <div class="lcx-sub" id="lcx-current-problem">No problem detected</div>
        </div>
      </div>

      <section class="lcx-section" id="lcx-problem-view">
        <div class="lcx-label">Asked by (current problem)</div>
        <div id="lcx-current-companies" class="lcx-tags"></div>
      </section>

      <section class="lcx-section" id="lcx-explorer-view">
        <div class="lcx-label">Search company</div>
        <input id="lcx-company-search" type="text" placeholder="Type company name" />
        <ul id="lcx-company-search-results" class="lcx-list"></ul>

        <div class="lcx-label">Selected company</div>
        <div id="lcx-selected-company" class="lcx-selected-company">None</div>
        <div class="lcx-difficulty-row">
          <label><input type="checkbox" value="Easy" checked /> Easy</label>
          <label><input type="checkbox" value="Medium" checked /> Medium</label>
          <label><input type="checkbox" value="Hard" checked /> Hard</label>
        </div>

        <div id="lcx-progress" class="lcx-progress">Progress: -</div>
        <div class="lcx-actions">
          <button id="lcx-start-seq" type="button">Start Sequential</button>
          <button id="lcx-start-rand" type="button">Start Random</button>
          <button id="lcx-prev" type="button">Prev</button>
          <button id="lcx-next" type="button">Next</button>
        </div>
        <div id="lcx-session-info" class="lcx-sub"></div>

        <div class="lcx-label">Company problems</div>
        <ul id="lcx-company-list" class="lcx-list"></ul>
        <button id="lcx-load-more" type="button">Load 5 More</button>
      </section>

      <section class="lcx-section">
        <button id="lcx-toggle-view" type="button">Company Problems</button>
      </section>
    `;

    document.body.appendChild(panelEl);
    bindPanelEvents(panelEl);
    return panelEl;
  }

  function bindPanelEvents(root) {
    root.querySelector("#lcx-company-search")?.addEventListener("input", (event) => {
      uiState.companySearch = event.target.value.trim();
      renderCompanySearchResults();
    });

    root.querySelector("#lcx-toggle-view")?.addEventListener("click", () => {
      uiState.viewMode = uiState.viewMode === "problem" ? "explorer" : "problem";
      renderAll();
    });

    root.querySelectorAll('.lcx-difficulty-row input[type="checkbox"]').forEach((input) => {
      input.addEventListener("change", async () => {
        const checked = new Set();
        root.querySelectorAll('.lcx-difficulty-row input[type="checkbox"]').forEach((item) => {
          if (item.checked) {
            checked.add(item.value);
          }
        });
        if (checked.size === 0) {
          input.checked = true;
          checked.add(input.value);
        }
        uiState.difficultyFilter = checked;
        uiState.visibleProblemCount = 5;
        renderAll();
      });
    });

    root.querySelector("#lcx-load-more")?.addEventListener("click", () => {
      uiState.visibleProblemCount += 5;
      renderCompanyProblemList();
    });

    root.querySelector("#lcx-start-seq")?.addEventListener("click", async () => {
      await startPractice("sequential");
    });

    root.querySelector("#lcx-start-rand")?.addEventListener("click", async () => {
      await startPractice("random");
    });

    root.querySelector("#lcx-next")?.addEventListener("click", async () => {
      await stepPractice(1);
    });

    root.querySelector("#lcx-prev")?.addEventListener("click", async () => {
      await stepPractice(-1);
    });

    root.addEventListener("click", async (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }

      const companyBtn = target.closest("[data-lcx-company-select]");
      if (companyBtn) {
        const company = companyBtn.getAttribute("data-lcx-company-select");
        if (company) {
          uiState.selectedCompany = company.trim();
          uiState.visibleProblemCount = 5;
          renderAll();
        }
      }
    });
  }

  function getActiveSessionForSelectedCompany() {
    const session = persistedState.practiceSession;
    if (!session || !Array.isArray(session.queue) || session.queue.length === 0) {
      return null;
    }

    if (!uiState.selectedCompany) {
      return session;
    }

    if (session.company !== uiState.selectedCompany) {
      return null;
    }

    return session;
  }

  function getAllCompanies() {
    return companiesCache || [];
  }

  function getFilteredCompaniesBySearch() {
    const companies = getAllCompanies();
    const query = uiState.companySearch.toLowerCase();
    if (!query) {
      return [];
    }
    return companies.filter((name) => name.toLowerCase().includes(query)).slice(0, 3);
  }

  function getCurrentCompanies(slug) {
    if (!slug || !indexes?.problemToCompanies) {
      return [];
    }
    return indexes.problemToCompanies[slug] || [];
  }

  function getCompanyProblems(company) {
    if (!company || !indexes?.companyToProblems) {
      return [];
    }
    const list = indexes.companyToProblems[company] || [];
    return list.filter((item) => uiState.difficultyFilter.has(item.difficulty));
  }

  function getSolvedEntry(slug) {
    return persistedState.solvedBySlug[slug] || null;
  }

  function isSlugSolved(slug) {
    const item = getSolvedEntry(slug);
    return Boolean(item?.solvedAt);
  }

  function getProgress(company, items) {
    if (!company || items.length === 0) {
      return { solved: 0, total: items.length, pct: 0 };
    }
    const solved = items.reduce((count, item) => (isSlugSolved(item.slug) ? count + 1 : count), 0);
    const pct = Math.round((solved / items.length) * 100);
    return { solved, total: items.length, pct };
  }

  function shuffleInPlace(array) {
    for (let index = array.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [array[index], array[randomIndex]] = [array[randomIndex], array[index]];
    }
    return array;
  }

  async function startPractice(mode) {
    const company = uiState.selectedCompany;
    if (!company) {
      return;
    }

    const filtered = getCompanyProblems(company);
    if (filtered.length === 0) {
      return;
    }

    const queue = filtered.map((item) => item.slug);
    if (mode === "random") {
      shuffleInPlace(queue);
    }

    persistedState.practiceSession = {
      company,
      mode,
      queue,
      index: 0,
      difficulties: Array.from(uiState.difficultyFilter),
      startedAt: Date.now(),
    };

    await savePersistedState();
    renderSessionInfo();
    navigateToSlug(queue[0]);
  }

  async function stepPractice(delta) {
    const session = getActiveSessionForSelectedCompany();
    if (!session) {
      return;
    }

    const nextIndex = Math.max(0, Math.min(session.queue.length - 1, session.index + delta));
    session.index = nextIndex;
    persistedState.practiceSession = session;

    await savePersistedState();
    renderSessionInfo();
    navigateToSlug(session.queue[nextIndex]);
  }

  function syncPracticeIndexWithSlug(slug) {
    const session = persistedState.practiceSession;
    if (!session || !Array.isArray(session.queue)) {
      return;
    }
    const index = session.queue.indexOf(slug);
    if (index >= 0 && index !== session.index) {
      session.index = index;
    }
  }

  function navigateToSlug(slug) {
    if (!slug) {
      return;
    }
    const target = `https://leetcode.com/problems/${slug}/`;
    if (location.href !== target) {
      location.href = target;
    }
  }

  function markSolved(slug) {
    if (!slug) {
      return false;
    }

    const now = Date.now();
    const existing = persistedState.solvedBySlug[slug] || {};

    const firstSolve = !existing.solvedAt;
    persistedState.solvedBySlug[slug] = {
      solvedAt: existing.solvedAt || now,
      lastSeenAt: now,
      revisionCount: existing.revisionCount || 0,
      lastRevisionAt: existing.lastRevisionAt || null,
    };

    return firstSolve;
  }

  function markRevised(slug) {
    const now = Date.now();
    const existing = persistedState.solvedBySlug[slug] || null;
    if (!existing?.solvedAt) {
      return;
    }

    persistedState.solvedBySlug[slug] = {
      ...existing,
      revisionCount: (existing.revisionCount || 0) + 1,
      lastRevisionAt: now,
      lastSeenAt: now,
    };
  }

  function isAcceptedInDom() {
    const selectors = [
      '[data-e2e-locator="submission-result"]',
      '[data-e2e-locator*="submission"]',
      '[data-e2e-locator*="result"]',
      '.text-green-s',
      '.text-green-60',
    ];

    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        const text = (node.textContent || "").toLowerCase();
        if (text.includes("accepted")) {
          return true;
        }
      }
    }
    return false;
  }

  async function detectSolvedAndPersist() {
    if (!isProblemPage() || !currentSlug) {
      return;
    }

    const now = Date.now();
    if (now - lastSolvedCheckAt < 1200) {
      return;
    }
    lastSolvedCheckAt = now;

    if (!isAcceptedInDom()) {
      return;
    }

    const firstSolve = markSolved(currentSlug);
    await savePersistedState();

    if (firstSolve) {
      renderAll();
    } else {
      renderProgress();
      renderCompanyProblemList();
    }
  }

  function daysBetween(fromMs, toMs) {
    return Math.floor((toMs - fromMs) / (24 * 60 * 60 * 1000));
  }

  function computeRevisionRecommendations() {
    const now = Date.now();
    const selectedCompany = uiState.selectedCompany;
    const companySet = new Set((indexes.companyToProblems[selectedCompany] || []).map((item) => item.slug));

    const rows = [];
    const solvedBySlug = persistedState.solvedBySlug;

    for (const [slug, info] of Object.entries(solvedBySlug)) {
      if (!info?.solvedAt) {
        continue;
      }

      if (selectedCompany && !companySet.has(slug)) {
        continue;
      }

      const revisionCount = info.revisionCount || 0;
      const interval = REVISION_INTERVAL_DAYS[Math.min(revisionCount, REVISION_INTERVAL_DAYS.length - 1)];
      const dueAt = info.solvedAt + interval * 24 * 60 * 60 * 1000;

      if (now < dueAt) {
        continue;
      }

      const overdueDays = daysBetween(dueAt, now);
      const problem = indexes.problemsBySlug[slug] || { title: slug, difficulty: "" };
      rows.push({
        slug,
        title: problem.title,
        difficulty: problem.difficulty,
        overdueDays,
        revisionCount,
      });
    }

    rows.sort((a, b) => b.overdueDays - a.overdueDays);
    return rows.slice(0, 12);
  }

  function renderSelectedCompany() {
    const selectedLabel = panelEl.querySelector("#lcx-selected-company");
    if (!selectedLabel) {
      return;
    }

    selectedLabel.textContent = uiState.selectedCompany || "None";
  }

  function renderCompanySearchResults() {
    const list = panelEl.querySelector("#lcx-company-search-results");
    if (!list) {
      return;
    }

    const companies = getFilteredCompaniesBySearch();
    if (!uiState.companySearch) {
      list.innerHTML = "<li class=\"lcx-muted\">Type to search companies.</li>";
      return;
    }

    if (companies.length === 0) {
      list.innerHTML = "<li class=\"lcx-muted\">No companies found.</li>";
      return;
    }

    list.innerHTML = companies
      .map((name) => {
        const active = uiState.selectedCompany === name ? " lcx-active-company" : "";
        return `<li><button type=\"button\" class=\"lcx-company-option${active}\" data-lcx-company-select=\"${name}\">${name}</button></li>`;
      })
      .join("");
  }

  function renderViewMode() {
    const explorerView = panelEl.querySelector("#lcx-explorer-view");
    const problemView = panelEl.querySelector("#lcx-problem-view");
    const toggleButton = panelEl.querySelector("#lcx-toggle-view");
    if (!explorerView || !problemView || !toggleButton) {
      return;
    }

    const inExplorer = uiState.viewMode === "explorer";
    explorerView.style.display = inExplorer ? "block" : "none";
    problemView.style.display = inExplorer ? "none" : "block";
    toggleButton.textContent = inExplorer ? "Back" : "Company Problems";
  }

  function renderCurrentProblemHeader() {
    const label = panelEl.querySelector("#lcx-current-problem");
    const tagContainer = panelEl.querySelector("#lcx-current-companies");
    if (!label || !tagContainer) {
      return;
    }

    if (!isProblemPage() || !currentSlug) {
      label.textContent = "No problem detected";
      tagContainer.innerHTML = "<span class=\"lcx-muted\">Open a LeetCode problem page</span>";
      return;
    }

    const problem = indexes.problemsBySlug[currentSlug];
    const title = problem?.title || currentSlug;
    const solvedLabel = isSlugSolved(currentSlug) ? " · Solved" : "";
    label.textContent = `${title} (${currentSlug})${solvedLabel}`;

    const companies = getCurrentCompanies(currentSlug);
    if (companies.length === 0) {
      tagContainer.innerHTML = "<span class=\"lcx-muted\">No company mapping found</span>";
      return;
    }

    tagContainer.innerHTML = companies
      .slice(0, 20)
      .map((name) => `<span class="lcx-tag">${name}</span>`)
      .join("");
  }

  function renderProgress() {
    const progress = panelEl.querySelector("#lcx-progress");
    if (!progress) {
      return;
    }

    if (!uiState.selectedCompany) {
      progress.textContent = "Progress: select a company";
      return;
    }

    const list = getCompanyProblems(uiState.selectedCompany);
    const { solved, total, pct } = getProgress(uiState.selectedCompany, list);
    progress.textContent = `Progress (${uiState.selectedCompany}): ${solved}/${total} solved (${pct}%)`;
  }

  function renderSessionInfo() {
    const info = panelEl.querySelector("#lcx-session-info");
    if (!info) {
      return;
    }

    const session = getActiveSessionForSelectedCompany();
    if (!session) {
      info.textContent = "Practice mode: not started";
      return;
    }

    info.textContent = `Practice: ${session.company} · ${session.mode} · ${session.index + 1}/${session.queue.length}`;
  }

  function renderCompanyProblemList() {
    const listEl = panelEl.querySelector("#lcx-company-list");
    const loadMoreBtn = panelEl.querySelector("#lcx-load-more");
    if (!listEl) {
      return;
    }

    if (!uiState.selectedCompany) {
      listEl.innerHTML = "<li class=\"lcx-muted\">Select a company to see its problems.</li>";
      if (loadMoreBtn) {
        loadMoreBtn.style.display = "none";
      }
      return;
    }

    const problems = getCompanyProblems(uiState.selectedCompany);
    if (problems.length === 0) {
      listEl.innerHTML = "<li class=\"lcx-muted\">No problems for selected filters.</li>";
      if (loadMoreBtn) {
        loadMoreBtn.style.display = "none";
      }
      return;
    }

    const visibleItems = problems.slice(0, uiState.visibleProblemCount);
    listEl.innerHTML = visibleItems
      .map((item) => {
        const solvedBadge = isSlugSolved(item.slug) ? "<span class=\"lcx-done\">Solved</span>" : "";
        const frequency = item.frequency == null ? "-" : `${item.frequency}`;
        return `
          <li>
            <a href="https://leetcode.com/problems/${item.slug}/" class="lcx-problem-link">${item.title}</a>
            <div class="lcx-meta">${item.difficulty} · Freq ${frequency} ${solvedBadge}</div>
          </li>
        `;
      })
      .join("");

    if (loadMoreBtn) {
      const hasMore = uiState.visibleProblemCount < problems.length;
      loadMoreBtn.style.display = hasMore ? "inline-block" : "none";
    }
  }

  function renderRevisionRecommendations() {
    const revisionList = panelEl.querySelector("#lcx-revision-list");
    if (!revisionList) {
      return;
    }

    const recommendations = computeRevisionRecommendations();
    if (recommendations.length === 0) {
      revisionList.innerHTML = "<li class=\"lcx-muted\">No revisions due yet.</li>";
      return;
    }

    revisionList.innerHTML = recommendations
      .map(
        (item) => `
          <li>
            <a href="https://leetcode.com/problems/${item.slug}/" class="lcx-problem-link">${item.title}</a>
            <div class="lcx-meta">${item.difficulty} · ${item.overdueDays}d overdue</div>
            <button type="button" data-lcx-revise="${item.slug}">Mark revised</button>
          </li>
        `
      )
      .join("");
  }

  function renderAll() {
    if (!panelEl || !indexes) {
      return;
    }

    panelEl.style.display = "block";
    renderViewMode();
    renderCurrentProblemHeader();

    if (uiState.viewMode === "explorer") {
      renderSelectedCompany();
      renderCompanySearchResults();
      renderProgress();
      renderSessionInfo();
      renderCompanyProblemList();
    }
  }

  const onRouteOrDomChange = debounce(async () => {
    if (!indexes) {
      return;
    }

    const nextSlug = getSlugFromUrl();
    const urlChanged = location.href !== currentUrl;
    const slugChanged = nextSlug !== currentSlug;

    if (!urlChanged && !slugChanged) {
      return;
    }

    currentUrl = location.href;
    currentSlug = nextSlug;
    syncPracticeIndexWithSlug(currentSlug);

    ensurePanel();
    if (currentSlug !== lastRenderedSlug || urlChanged) {
      lastRenderedSlug = currentSlug;
      renderAll();
    }
  }, 200);

  function hookSpaNavigation() {
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function patchedPushState(...args) {
      const result = originalPushState.apply(this, args);
      window.dispatchEvent(new Event("lcx-url-change"));
      return result;
    };

    history.replaceState = function patchedReplaceState(...args) {
      const result = originalReplaceState.apply(this, args);
      window.dispatchEvent(new Event("lcx-url-change"));
      return result;
    };

    window.addEventListener("popstate", () => window.dispatchEvent(new Event("lcx-url-change")));
    window.addEventListener("hashchange", () => window.dispatchEvent(new Event("lcx-url-change")));
    window.addEventListener("lcx-url-change", onRouteOrDomChange);

    const observer = new MutationObserver((mutations) => {
      const shouldReact = mutations.some((mutation) => {
        const target = mutation.target;
        return !(target instanceof Node) || !panelEl || !panelEl.contains(target);
      });

      if (shouldReact) {
        onRouteOrDomChange();
      }
    });

    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
    });

    setInterval(() => {
      if (location.href !== currentUrl) {
        currentUrl = location.href;
        onRouteOrDomChange();
      }
    }, 1200);

    setInterval(() => {
      detectSolvedAndPersist();
    }, 4000);
  }

  async function bootstrap() {
    try {
      await loadIndexes();
      await loadPersistedState();
      currentSlug = getSlugFromUrl();
      ensurePanel();
      renderAll();
      hookSpaNavigation();
      detectSolvedAndPersist();
    } catch (error) {
      ensurePanel();
      const label = panelEl.querySelector("#lcx-current-problem");
      if (label) {
        label.textContent = `Failed to initialize extension data: ${error?.message || "Unknown error"}`;
      }
    }
  }

  bootstrap();
})();
