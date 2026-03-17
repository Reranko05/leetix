# LeetCode Company Practice Assistant (Chrome Extension)

## Load in Chrome
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder: `d:\VSCode\LCex`.

## What is implemented
- Detects LeetCode SPA navigation and problem URL changes.
- Extracts problem slug from `/problems/<slug>/`.
- Loads local dataset from `data/leetcode_extension_indexes.json`.
- Injects a right-side panel on LeetCode pages.
- Shows companies that asked the current problem.
- Provides selectable company filter and difficulty filters.
- Shows company problem list.
- Supports practice mode:
  - Sequential
  - Random
  - Next / Prev navigation
- Auto-detects solved problems via LeetCode DOM acceptance signals.
- Stores solved state and practice session in `chrome.storage.local`.
- Shows company-wise progress (`solved / total`).
- Recommends revisions based on solve-time gaps.

## File map
- `manifest.json` — MV3 extension config.
- `src/content.js` — core logic (SPA hooks, panel UI, storage, practice, revision).
- `src/content.css` — panel styling.
- `data/leetcode_extension_indexes.json` — bundled local lookup dataset.

## Notes
- Runtime depends only on JSON; CSV is not required for extension execution.
- If LeetCode updates DOM structure, accepted-status selectors in `src/content.js` may need small adjustments.
