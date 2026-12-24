"""Build ratings.json from a CSV of RateMyProfessors data.

    python tools/make_ratings.py FinalOutput.csv --ids name_with_ids.csv --cap 100

--ids adds links to each professor's page, from a CSV with Name and ID columns.
--cap is the most reviews the scraper saves per professor, so that count shows
as "100+".

Works with one row per review, or one row per professor if there is a column
with the number of ratings. Columns are found by name. If one isn't recognized,
the script lists the columns so you can name it: --quality "Column Name"
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

DEFAULT_OUTPUT = Path(__file__).resolve().parent.parent / "ratings.json"

# Compared with case, spaces and punctuation removed.
COLUMNS = {
    "first": ["firstname", "tfname", "teacherfirstname", "professorfirstname"],
    "last": ["lastname", "tlname", "teacherlastname", "professorlastname"],
    "quality": ["avgrating", "averagerating", "overallrating", "overallquality",
                "quality", "qualityrating", "roverall", "rating"],
    "difficulty": ["avgdifficulty", "levelofdifficulty", "overalldifficulty",
                   "difficulty", "difficultyrating", "reasy"],
    "again": ["wouldtakeagain", "wouldtakeagainpercent", "rwouldtakeagain", "takeagain"],
    "department": ["department", "tdept", "dept"],
    "count": ["numratings", "numberofratings", "numofratings", "tnumratings", "ratingscount"],
    "tags": ["ratingtags", "teacherratingtags", "tags"],
    "comment": ["comment", "comments", "rcomments"],
}
REQUIRED = ["first", "last", "quality"]


def simplify(header):
    return re.sub(r"[^a-z]", "", header.lower())


def find_columns(headers, chosen):
    """Map each field to a CSV header. Never guesses from the numbers."""
    by_name = {simplify(h): h for h in headers}
    found = {}
    for field, names in COLUMNS.items():
        if chosen.get(field):
            if chosen[field] not in headers:
                raise ValueError(f'No column named "{chosen[field]}". Columns: {headers}')
            found[field] = chosen[field]
        else:
            found[field] = next((by_name[n] for n in names if n in by_name), None)
    missing = [f for f in REQUIRED if not found[f]]
    if missing:
        flags = ", ".join(f"--{f}" for f in missing)
        raise ValueError(f"Can't tell which columns to use for: {', '.join(missing)}.\n"
                         f"Columns: {headers}\nName them with {flags}.")
    if re.search("difficult|easy", simplify(found["quality"])):
        raise ValueError(f'"{found["quality"]}" looks like difficulty, not quality.')
    return found


def number(text, low, high):
    try:
        value = float(str(text).strip().rstrip("%"))
    except ValueError:
        return None
    return value if low <= value <= high else None


def take_again(text, per_professor):
    """Percentage for one row: a yes/no answer, or an existing percentage."""
    answer = str(text).strip().lower()
    if per_professor:
        return number(answer, 0, 100)
    return {"yes": 100, "true": 100, "1": 100, "1.0": 100,
            "no": 0, "false": 0, "0": 0, "0.0": 0}.get(answer)


class Average:
    def __init__(self):
        self.total = self.weight = 0

    def add(self, value, weight=1):
        if value is not None:
            self.total += value * weight
            self.weight += weight

    def value(self):
        return self.total / self.weight if self.weight else None


def person_name(first, last):
    """Lowercase full name without nicknames: "Geoffrey (Geoff)" -> "geoffrey"."""
    return " ".join(re.sub(r"\([^)]*\)", " ", f"{first} {last}").lower().split())


def split_tags(text):
    tags = (t.strip().rstrip(".") for t in text.split("--"))
    return [t[0].upper() + t[1:].lower() for t in tags if t]


def read_ids(path):
    """Map "first last" to a profile ID, leaving out names with several IDs."""
    ids = defaultdict(set)
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            words = row["Name"].lower().split()
            if len(words) >= 2 and row["ID"].isdigit():
                ids[words[0], words[-1]].add(int(row["ID"]))
    return {name: found.pop() for name, found in ids.items() if len(found) == 1}


def build(rows, cols, ids=None, cap=None):
    per_professor = bool(cols["count"])
    people = defaultdict(lambda: {"quality": Average(), "difficulty": Average(),
                                  "again": Average(), "departments": Counter(),
                                  "tags": Counter(), "rows": 0})
    seen = set()
    for row in rows:
        def cell(field):
            return (row.get(cols[field]) or "") if cols[field] else ""

        first, last = cell("first").strip(), cell("last").strip()
        quality = number(cell("quality"), 1, 5)  # RMP uses 0 for "no ratings"
        weight = number(cell("count"), 1, float("inf")) if per_professor else 1
        if not first or not last or quality is None or not weight:
            continue
        person = people[person_name(first, last)]
        person["rows"] += 1
        # Two roster names can lead to one profile, which saves its reviews twice.
        if cell("comment"):
            review = tuple(row.values())
            if review in seen:
                continue
            seen.add(review)
        person["quality"].add(quality, weight)
        person["difficulty"].add(number(cell("difficulty"), 1, 5), weight)
        person["again"].add(take_again(cell("again"), per_professor), weight)
        if cell("department").strip():
            person["departments"][cell("department").strip()] += 1
        person["tags"].update(split_tags(cell("tags")))

    ratings = {}
    for name, person in sorted(people.items()):
        entry = {"avgRating": round(person["quality"].value(), 2),
                 "count": int(person["quality"].weight)}
        if cap and person["rows"] >= cap:
            entry["count"] = person["rows"]
            entry["countIsMinimum"] = True
        if person["difficulty"].weight:
            entry["difficulty"] = round(person["difficulty"].value(), 2)
        if person["again"].weight:
            entry["wouldTakeAgain"] = round(person["again"].value())
        if person["departments"]:
            entry["department"] = person["departments"].most_common(1)[0][0]
        if person["tags"]:
            entry["tags"] = [tag for tag, _ in person["tags"].most_common(3)]
        words = name.split()
        if ids and (words[0], words[-1]) in ids:
            entry["id"] = ids[words[0], words[-1]]
        ratings[name] = entry
    return ratings


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("csv", type=Path)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--ids", type=Path)
    parser.add_argument("--cap", type=int)
    for field in COLUMNS:
        parser.add_argument(f"--{field}", metavar="COLUMN")
    args = parser.parse_args()

    try:
        with args.csv.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            cols = find_columns(reader.fieldnames or [], vars(args))
            ratings = build(reader, cols, read_ids(args.ids) if args.ids else None, args.cap)
    except (OSError, ValueError, KeyError) as err:
        sys.exit(f"Error: {err}")
    if not ratings:
        sys.exit("Error: no usable rows, so nothing was written.")

    args.output.write_text(json.dumps(ratings, indent=2, ensure_ascii=False) + "\n",
                           encoding="utf-8")
    print("Columns used:")
    for field, header in cols.items():
        print(f"  {field}: {header or '(none)'}")
    print(f"Wrote {len(ratings)} professors to {args.output}")

    top, how_many = max(Counter(r["count"] for r in ratings.values()).items())
    if how_many >= 5 and not args.cap:
        print(f"Warning: {how_many} professors have exactly {top} ratings, the highest count. "
              "The CSV may be missing reviews past that limit. "
              f"If so, add --cap {top}.")


if __name__ == "__main__":
    main()
