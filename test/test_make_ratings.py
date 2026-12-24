# Run with: python -m unittest discover test
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from make_ratings import build, find_columns


def run(headers, *rows, **chosen):
    return build([dict(zip(headers, r)) for r in rows], find_columns(headers, chosen))


class MakeRatings(unittest.TestCase):
    def test_uses_quality_even_when_difficulty_comes_first(self):
        out = run(["First Name", "Last Name", "Difficulty", "Quality", "Would Take Again"],
                  ["Ann", "Lee", "2", "5", "Yes"], ["Ann", "Lee", "1", "4", "No"])
        self.assertEqual(out, {"ann lee": {
            "avgRating": 4.5, "count": 2, "difficulty": 1.5, "wouldTakeAgain": 50}})

    def test_stops_instead_of_guessing(self):
        with self.assertRaisesRegex(ValueError, "--quality"):
            find_columns(["First Name", "Last Name", "Difficulty", "Score"], {})
        with self.assertRaisesRegex(ValueError, "looks like difficulty"):
            find_columns(["First Name", "Last Name", "Difficulty"], {"quality": "Difficulty"})

    def test_named_column(self):
        out = run(["first_name", "last_name", "Score"], ["Ann", "Lee", "4"], quality="Score")
        self.assertEqual(out["ann lee"]["avgRating"], 4)

    def test_one_row_per_professor(self):
        out = run(["tFname", "tLname", "tNumRatings", "overall_rating", "wouldTakeAgainPercent"],
                  ["Ann", "Lee", "250", "4.3", "88%"], ["Bob", "Ray", "0", "0", "N/A"])
        self.assertEqual(out, {"ann lee": {"avgRating": 4.3, "count": 250, "wouldTakeAgain": 88}})

    def test_skips_blank_names_and_keeps_accents(self):
        out = run(["First Name", "Last Name", "Quality"],
                  ["", "", "2"], ["José", "García", "4"], ["Ann", "Lee", "N/A"])
        self.assertEqual(list(out), ["josé garcía"])

    def test_ignores_reviews_saved_twice(self):
        review = ["Ann", "Lee", "4", "Great", "Caring--EXTRA CREDIT"]
        other = ["Ann", "Lee", "2", "Hard", "Caring"]
        out = run(["First Name", "Last Name", "Quality", "Comment", "Rating Tags"],
                  review, other, review, other)
        self.assertEqual(out["ann lee"], {
            "avgRating": 3, "count": 2, "tags": ["Caring", "Extra credit"]})

    def test_prefers_overall_average_and_adds_id_and_cap(self):
        headers = ["First Name", "Last Name", "Avg Difficulty", "Avg Rating", "Difficulty Rating"]
        rows = [dict(zip(headers, ["Ann (Annie)", "Lee", "2.5", "4.1", "5"]))] * 3
        out = build(rows, find_columns(headers, {}), ids={("ann", "lee"): 7}, cap=3)
        self.assertEqual(out, {"ann lee": {"avgRating": 4.1, "count": 3, "countIsMinimum": True,
                                           "difficulty": 2.5, "id": 7}})


if __name__ == "__main__":
    unittest.main()
