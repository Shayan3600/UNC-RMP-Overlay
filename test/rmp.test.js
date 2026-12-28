const test = require("node:test");
const assert = require("node:assert");
const names = require("../names.js");
const { fromSearch, fromProfile, readProfile, readDepartments, readSearchIds, readReviews, courseRating, totalsByCourse, othersRating, merge, isStale, today } = require("../rmp.js");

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
  assert.equal("wouldTakeAgain" in lookUp("Ann Lee", { ...ann, wouldTakeAgainPercent: null }), false);
  assert.equal(lookUp("Ann Lee", { ...ann, wouldTakeAgainPercent: 0 }).wouldTakeAgain, 0);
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

test("a cached profile cannot replace a different ID or an ID-less manual correction", () => {
  const old = { id: 1, avgRating: 1, updated: today() };
  const manual = { avgRating: 4, updated: today() };
  const bundled = { ...manual, id: 2 };
  const saved = { "fresh:ann lee": old, "added:ann lee": { name: "Ann Lee", ...manual } };
  assert.deepEqual(merge({}, saved)["ann lee"], manual);
  assert.deepEqual(merge({ "ann lee": bundled }, saved)["ann lee"], bundled);
  assert.deepEqual(merge({ "ann lee": old }, saved)["ann lee"], old);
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
  const review = (name, score) => ({ node: { class: name, clarityRating: score,
    helpfulRating: score, difficultyRating: 3 } });
  const { courses } = readReviews({ data: { node: { ratings: { edges: [
    review("ECON101", 5), review("101", 4),
    review("Econ 101H", 3), review("ECN101", 2),
    review("ENGL101", 1), review("ECON101L", 1),
    review("ECON055", 4), review("", 1)
  ] } } } });
  assert.deepEqual(courseRating(courses, "ECON 101"), { count: 4, avgRating: 3.5, difficulty: 3 });
  assert.equal(courseRating(courses, "ECON 101L").count, 1);
  assert.equal(courseRating(courses, "ECON 55").count, 1);
  assert.equal(courseRating(courses, "ECON 410"), null);
});

test("reports an error answer instead of saving it", () => {
  assert.throws(() => readReviews({ errors: [{ message: "no" }] }));
  assert.deepEqual(readReviews({ data: { node: null } }), { courses: {} });
});

test("compares with everyone else in exactly that course", () => {
  const professors = {
    1: { courses: { "ECON 101": [10, 50, 0], " 101": [90, 90, 0] } },
    2: { courses: { "ECON 101": [4, 12, 0], "CHEM 101": [50, 50, 0] } },
    3: { courses: { "ECON 101": [6, 12, 0] } }
  };
  const all = totalsByCourse(professors);
  assert.deepEqual(othersRating(all, professors, 1, "ECON 101"), { count: 10, avgRating: 2.4, professors: 2 });
  assert.equal(othersRating(all, professors, 99, "ECON 101H").professors, 3);
  assert.equal(othersRating(all, professors, 2, "CHEM 101"), null);
  assert.equal(othersRating(all, professors, 1, "ART 1"), null);
});
