from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE_ROOT = ROOT / "leetcode-companywise-interview-questions"
OUTPUT_DIR = ROOT / "data"
OUTPUT_PATH = OUTPUT_DIR / "leetcode_company_questions_normalized.csv"


def extract_slug(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    marker = "/problems/"
    if marker in cleaned:
        return cleaned.split(marker, 1)[1].split("/", 1)[0].strip()
    return ""


def parse_frequency(value: str) -> str:
    raw = value.strip().replace("%", "")
    if not raw:
        return ""
    try:
        return f"{float(raw):.1f}"
    except ValueError:
        return ""


def build() -> tuple[int, int, int]:
    if not SOURCE_ROOT.exists():
        raise FileNotFoundError(f"Source repo not found at: {SOURCE_ROOT}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    rows: list[dict[str, str]] = []
    unique_companies: set[str] = set()
    unique_slugs: set[str] = set()
    seen: set[tuple[str, str]] = set()

    for company_dir in sorted(SOURCE_ROOT.iterdir()):
        if not company_dir.is_dir():
            continue

        all_csv = company_dir / "all.csv"
        if not all_csv.exists():
            continue

        company = company_dir.name
        unique_companies.add(company)

        with all_csv.open("r", encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            for row in reader:
                slug = extract_slug(row.get("URL", ""))
                if not slug:
                    continue

                key = (company, slug)
                if key in seen:
                    continue
                seen.add(key)

                title = (row.get("Title", "") or "").strip()
                difficulty = (row.get("Difficulty", "") or "").strip()
                frequency = parse_frequency(row.get("Frequency %", ""))

                unique_slugs.add(slug)
                rows.append(
                    {
                        "slug": slug,
                        "title": title,
                        "difficulty": difficulty,
                        "company": company,
                        "frequency": frequency,
                    }
                )

    rows.sort(key=lambda item: (item["company"], item["slug"]))

    with OUTPUT_PATH.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["slug", "title", "difficulty", "company", "frequency"],
        )
        writer.writeheader()
        writer.writerows(rows)

    return len(rows), len(unique_companies), len(unique_slugs)


if __name__ == "__main__":
    total_rows, company_count, unique_problem_count = build()
    print(f"Wrote: {OUTPUT_PATH}")
    print(f"Rows: {total_rows}")
    print(f"Companies: {company_count}")
    print(f"Unique slugs: {unique_problem_count}")
