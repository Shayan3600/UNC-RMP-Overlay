const test = require("node:test");
const assert = require("node:assert");
const names = require("../names.js");
const { fromSearch, fromProfile, readProfile, readDepartments, readSearchIds, readReviews, courseRating, merge, isStale, today } = require("../rmp.js");

function page(...teachers) {
  const store = { unc: { __typename: "School", legacyId: 1232 }, other: { __typename: "School", legacyId: 5 } };
  teachers.forEach((t, i) => {
    store[`t${i}`] = { __typename: "Teacher", school: { __ref: "unc" }, avgRating: 4, numRatings: 9,
      avgDifficulty: 2, wouldTakeAgainPercent: 58.9, legacyId: i, department: "Math", ...t };
  });
  return `<script>\n  window.__RELAY_STORE__ = ${JSON.stringify(store)};\n  window.process = {}\n</script>`;
}
const lookUp = (name, ...teachers) => fromSearch(page(...teachers), name, names);
const ann = { firstName: "Ann", lastName: "Lee" };

test("returns the matching professor's scores", () => {
  assert.deepEqual(lookUp("Ann M. Lee", { firstName: "Bob", lastName: "Lee" }, ann),
    { avgRating: 4, count: 9, difficulty: 2, id: 1, department: "Math", wouldTakeAgain: 59,
      updated: today() });
});

test("leaves out would take again when there is no answer", () => {
  assert.equal("wouldTakeAgain" in lookUp("Ann Lee", { ...ann, wouldTakeAgainPercent: -1 }), false);
});

test("ignores other schools and professors without ratings", () => {
  assert.equal(lookUp("Ann Lee", { ...ann, school: { __ref: "other" } }), null);
  assert.equal(lookUp("Ann Lee", { ...ann, numRatings: 0 }), null);
});

test("does not guess between two professors with the same name", () => {
  assert.equal(lookUp("Ann Lee", ann, ann), null);
});

test("fails loudly if the page changes", () => {
  assert.throws(() => fromSearch("<html></html>", "Ann Lee", names), /have changed/);
});

test("reads a profile only if the ID and name fit", () => {
  const html = page(ann);
  assert.equal(fromProfile(html, 0, "ann lee", names).count, 9);
  assert.equal("spread" in fromProfile(html, 0, "ann lee", names), false);
  assert.equal(fromProfile(html, 0, "bob ray", names), null);
  assert.equal(fromProfile(html, 5, "ann lee", names), null);
});

test("reads how the scores are spread", () => {
  const html = page({ ...ann, ratingsDistribution: { __ref: "d" } })
    .replace('"unc":', '"d":{"r1":1,"r2":0,"r3":2,"r4":0,"r5":6},"unc":');
  assert.deepEqual(fromProfile(html, 0, "Ann Lee", names).spread, [1, 0, 2, 0, 6]);
});

test("reads whose profile it is and who is similar", () => {
  const html = page({ firstName: "Dr. Ann ", lastName: "Lee" }, { __typename: "RelatedTeacher", legacyId: 7 });
  const { name, info, similar } = readProfile(html, 0);
  assert.deepEqual([name, info.count, similar], ["Ann Lee", 9, [7]]);
  assert.equal(readProfile(html, 5), null);
  assert.equal(readProfile(page({ ...ann, numRatings: 0 }), 0).info, null);
});

test("reads departments and rated professors from a search page", () => {
  const html = page(ann, { ...ann, numRatings: 0 }, { ...ann, school: { __ref: "other" } },
    { __typename: "FilterOption", id: btoa("Department-11"), value: "computer science" });
  assert.deepEqual(readDepartments(html), [{ id: 11, name: "computer science" }]);
  assert.deepEqual(readSearchIds(html), [0]);
});

test("merges saved scores, preferring the newest", () => {
  const bundled = {
    "ann lee": { avgRating: 3, count: 100, countIsMinimum: true, wouldTakeAgain: 10, tags: ["Caring"] },
    "bob ray": { avgRating: 2, count: 5, updated: "2026-12-01" }
  };
  assert.deepEqual(merge(bundled, {
    "fresh:ann lee": { avgRating: 4, count: 140, updated: "2026-12-22", checked: "2026-12-22" },
    "fresh:bob ray": { avgRating: 1, count: 4, updated: "2026-10-01", checked: "2026-10-01" },
    "added:cy fox": { name: "Cy Fox", avgRating: 5, count: 1 },
    "added:di orr": { name: "Di Orr", none: true },
    "fresh:cy fox": { checked: "2026-12-22" },
    "missing:ed poe": { name: "Ed Poe" }
  }), {
    "ann lee": { avgRating: 4, count: 140, updated: "2026-12-22", tags: ["Caring"] },
    "bob ray": bundled["bob ray"],
    "cy fox": { avgRating: 5, count: 1 }
  });
});

test("a profile read the same day adds the spread to a search result", () => {
  const scores = { avgRating: 4, count: 9, updated: "2026-12-22" };
  assert.deepEqual(merge({}, {
    "added:ann lee": { name: "Ann Lee", ...scores },
    "fresh:ann lee": { ...scores, spread: [0, 0, 1, 2, 6], checked: "2026-12-22" }
  })["ann lee"].spread, [0, 0, 1, 2, 6]);
});

test("data is stale after 30 days, or when its age is unknown", () => {
  assert.equal(isStale(today()), false);
  assert.equal(isStale("2020-01-01"), true);
  assert.equal(isStale(undefined), true);
});

test("averages one professor's reviews by course", () => {
  const review = (name, score, date) => ({ node: { class: name, clarityRating: score,
    helpfulRating: score, difficultyRating: 3, date } });
  const { lastRated, courses } = readReviews({ data: { node: { ratings: { edges: [
    review("ECON101", 5, "2024-01-02 03:04:05 +0000 UTC"), review("101", 4, "2026-05-06 03:04:05 +0000 UTC"),
    review("Econ 101H", 3, "2020-01-01"), review("ECN101", 2, "2020-01-01"),
    review("ENGL101", 1, "2020-01-01"), review("ECON101L", 1, "2020-01-01"),
    review("ECON055", 4, "2020-01-01"), review("", 1, "2020-01-01")
  ] } } } });
  assert.equal(lastRated, "2026-05-06");
  assert.deepEqual(courseRating(courses, "ECON 101"), { count: 4, avgRating: 3.5, difficulty: 3 });
  assert.equal(courseRating(courses, "ECON 101L").count, 1);
  assert.equal(courseRating(courses, "ECON 55").count, 1);
  assert.equal(courseRating(courses, "ECON 410"), null);
});

test("reports an error answer instead of saving it", () => {
  assert.throws(() => readReviews({ errors: [{ message: "no" }] }));
  assert.deepEqual(readReviews({ data: { node: null } }), { lastRated: "", courses: {} });
});
