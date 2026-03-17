from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INPUT_CSV = ROOT / "data" / "leetcode_company_questions_normalized.csv"
OUTPUT_JSON = ROOT / "data" / "leetcode_extension_indexes.json"


def to_float(value: str) -> float | None:
    raw = (value or "").strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def build_indexes() -> dict:
    if not INPUT_CSV.exists():
        raise FileNotFoundError(f"Input CSV not found: {INPUT_CSV}")

    problems_by_slug: dict[str, dict] = {}
    problem_to_companies: dict[str, list[str]] = {}
    company_to_problems: dict[str, list[dict]] = {}

    with INPUT_CSV.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            slug = (row.get("slug") or "").strip()
            title = (row.get("title") or "").strip()
            difficulty = (row.get("difficulty") or "").strip()
            company = (row.get("company") or "").strip()
            frequency = to_float(row.get("frequency") or "")

            if not slug or not company:
                continue

            if slug not in problems_by_slug:
                problems_by_slug[slug] = {
                    "slug": slug,
                    "title": title,
                    "difficulty": difficulty,
                }

            problem_to_companies.setdefault(slug, []).append(company)
            company_to_problems.setdefault(company, []).append(
                {
                    "slug": slug,
                    "title": title,
                    "difficulty": difficulty,
                    "frequency": frequency,
                }
            )

    for slug, companies in problem_to_companies.items():
        problem_to_companies[slug] = sorted(set(companies))

    for company, items in company_to_problems.items():
        unique_by_slug: dict[str, dict] = {}
        for item in items:
            current = unique_by_slug.get(item["slug"])
            if not current:
                unique_by_slug[item["slug"]] = item
                continue

            current_freq = current.get("frequency")
            new_freq = item.get("frequency")
            if current_freq is None and new_freq is not None:
                unique_by_slug[item["slug"]] = item
            elif current_freq is not None and new_freq is not None and new_freq > current_freq:
                unique_by_slug[item["slug"]] = item

        company_to_problems[company] = sorted(
            unique_by_slug.values(),
            key=lambda x: (
                9999.0 if x["frequency"] is None else -x["frequency"],
                x["slug"],
            ),
        )

    payload = {
        "meta": {
            "source": "leetcode_company_questions_normalized.csv",
            "problemCount": len(problems_by_slug),
            "companyCount": len(company_to_problems),
        },
        "problemsBySlug": problems_by_slug,
        "problemToCompanies": problem_to_companies,
        "companyToProblems": company_to_problems,
    }

    return payload


def main() -> None:
    data = build_indexes()
    OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_JSON.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)

    print(f"Wrote: {OUTPUT_JSON}")
    print(
        f"Problems: {data['meta']['problemCount']}, Companies: {data['meta']['companyCount']}"
    )


if __name__ == "__main__":
    main()
