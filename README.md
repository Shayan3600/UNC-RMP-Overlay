![UNC RMP Overlay demo showing a professor’s rating breakdown, MATH 110 score and the “No ratings” search link in ConnectCarolina](docs/demo/unc-rmp-overlay.gif)

# UNC-RMP-Overlay
This extension adds RateMyProfessor ratings directly to the UNC Chapel Hill class search and shopping cart pages. When you browse classes, you’ll see each instructor’s overall rating displayed under their name, with a link to quickly view more details on RateMyProfessor.

The goal is to make course planning easier by keeping everything in one place, so you don’t have to switch between tabs or manually search for professors. The extension runs entirely in the browser and only displays information for supported UNC class pages.

## Compare sections
Choose **Rank professors** beside a course to see instructors in the displayed results, ordered by their overall rating. The button appears when at least two instructors have five or more ratings each. Equal displayed scores share a rank. A professor teaching multiple sections appears once.

A green **O** marks a section that UNC explicitly labels open. **Top open option** marks the highest-rated eligible professor with an open section, including ties. Check UNC for restrictions before enrolling. An unmarked section may have an unknown status.

Hover over a name or focus a score to highlight that instructor’s other sections in the course. Choose a name in the list to keep the highlight and jump to an open section when available. **Clear highlight** or Escape clears it. Comparing sections uses the ratings already available in your browser and leaves UNC’s rows in place.

## Course ratings
Hovering over a score also shows the professor's average in that course, such as "ECON 101: 3.9 from 308 ratings", and how that compares with everyone else who has taught it. The comparison needs at least 5 ratings on each side, and includes professors who have since left.

A separate line appears when the course score is at least 0.5 points above or below that professor’s own overall rating. The threshold is checked before rounding.

These come from `courses.json`. For professors who aren't in it, or when it's over 30 days old, the extension makes one request and saves the totals for 30 days. To update the file:

```
node tools/list_courses.js
node tools/list_courses.js --build
```

The first command takes about 51 requests, 3 seconds apart. It uses search, so run it rarely, and delete `all_courses.json` first to start fresh. Students type course names themselves, so the second command turns "BIO101" and a biology professor's "101" into BIOL 101. Honors sections count with the regular course.

## Reading the ratings
- **Green** is 4.0 and up, **amber** is 3.0 to 3.9, **red** is below 3.0.
- **Gray** means fewer than 5 ratings, too few to judge.
- Hover over a rating or tab to it for details. Click or press Enter to open RateMyProfessors. Escape dismisses the card.
- On a touchscreen, tap a score to see details, then use the profile link or tap **Close**. Tapping **No ratings** still opens a search.
- If an update fails, the card keeps the last available course result and shows when it was saved. A paused lookup with no saved result is marked unavailable.

## Install
1. Download this repository.
2. Open `brave://extensions` in Brave or `chrome://extensions` in Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder.

## Adding missing instructors
When UNC's class pages show an instructor without a rating, the extension searches RateMyProfessors for them, and the rating appears on the page. It only accepts a result if exactly one rated UNC professor fits the name.

Click the toolbar icon to see who is left. For each one, click **Look up**, type in the scores you see and click **Save**, or click **Not on RMP**.

Everything is saved only in your browser. To share it, click **Download ratings.json** and replace the file in this repository.

Please keep the limits in `background.js`. They keep traffic to RateMyProfessors low:
- under one request per second, one at a time
- one search per name, repeated after 30 days at the earliest
- a one-hour stop after any error

## Updating ratings
Run this about once a month and share the new `ratings.json`:

```
node tools/refresh_ratings.js
```

It opens each professor's page, one every 1.2 seconds, so about 1,000 professors take 20 minutes. If it stops, run it again to continue.

The extension also refreshes ratings older than 30 days for professors you see on UNC's pages, at the same pace. Keeping `ratings.json` current means it rarely needs to.

## Finding new professors
```
node tools/find_professors.js
```

It opens one professor per department and follows the "Similar Professors" links to people who aren't in `ratings.json` yet. RateMyProfessors only links a few top-rated people per department, so this doesn't find everyone. The extension finds the rest as you browse classes.

Add `--departments` to start from one search per department instead. That's about 100 searches, 5 seconds apart. RateMyProfessors asked us to go easy on search, so use it rarely.

### Everyone at UNC
```
node tools/list_school.js
node tools/list_school.js --merge
```

The first command lists every UNC professor on RateMyProfessors, 100 per request, and saves them to `all_professors.json`. It takes about 51 requests, 3 seconds apart. If it stops, run it again to continue from the last page. It then shows how many it found in each department and how many it would add or skip, by reason. The second command adds the new ones to `ratings.json`.

To collect a fresh list, delete `all_professors.json` first. This uses search too, so run it rarely.

## Adding ratings in bulk
To rebuild `ratings.json` from a CSV of RateMyProfessors data:

```
python tools/make_ratings.py FinalOutput.csv --ids name_with_ids.csv --cap 100
```

`--ids` adds direct profile links, and `--cap` is the most reviews the scraper saves per professor. Both are optional. The CSV needs first name, last name and quality columns, and also uses difficulty, "would take again", department and rating count columns if they exist. If it can't recognize a column, it lists them so you can name it, for example `--quality "Overall"`.

### By hand
Add professors to `ratings.json`. The file must be valid JSON, so it can't contain comments. Only `avgRating` is required:

```json
{
  "first last": {
    "avgRating": 4.2,
    "count": 31,
    "difficulty": 2.9,
    "wouldTakeAgain": 85,
    "department": "History",
    "tags": ["Clear grading"],
    "id": 123456
  }
}
```

`wouldTakeAgain` is a percentage. `id` is the number in the professor's RateMyProfessors URL; without it, the rating links to a search.

## Testing
Run `node --test` to check matching, ratings, course comparisons and the background queue. Run `python -m unittest discover test` to check the CSV script.

To preview with fictional instructors and course ratings, run `python -m http.server --bind 127.0.0.1` and open `http://127.0.0.1:8000/test/mock.html`. Resize the window to see the narrow layout. The latest course comparison example is on Greta Highmark's score.

With Playwright and Chromium available, run `node tools/check_overlay.js` for offline checks of keyboard navigation, profile updates, cached results, touch and enlarged text. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if using a separate Chromium installation. The script intercepts external links locally and uses the mock's storage. It does not sign in to UNC or request real ratings.

Open `test/search.html` to try the short list with fictional sections. Run `node tools/check_unpacked.js` for an offline test of the unpacked extension on intercepted class pages in a temporary profile. This does not test an authenticated UNC session.
