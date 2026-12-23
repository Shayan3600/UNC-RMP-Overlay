const test = require("node:test");
const assert = require("node:assert");
const names = require("../names.js");
const RMP = require("../rmp.js");
const { choose, departmentKey } = require("../tools/choose.js");

const teacher = (legacyId, firstName, lastName, more) => ({ legacyId, firstName, lastName,
  numRatings: 3, avgRating: 4, avgDifficulty: 2, wouldTakeAgainPercent: -1, department: "Math",
  school: { legacyId: 1232 }, ratingsDistribution: { r1: 0, r2: 0, r3: 1, r4: 1, r5: 1 },
  lastRated: "2026-01-01", ...more });

test("keeps new professors and drops the rest by reason", () => {
  const { kept, dropped } = choose([
    teacher(1, "Ann", "Lee"),
    teacher(2, "Bob", "Ray", { numRatings: 0 }),
    teacher(3, "Janitor", "Derek"),
    teacher(4, "Cy", "Fox", { school: { legacyId: 5 } }),
    teacher(5, "Dr. Di", "Orr"),
    teacher(6, "Ed J.", "Poe"),
    teacher(7, "", "Smith")
  ], { "ann lee": { id: 1 }, "ed poe": { id: 99 } }, names, RMP);
  assert.deepEqual(Object.keys(kept), ["di orr"]);
  assert.deepEqual(kept["di orr"].spread, [0, 0, 1, 1, 1]);
  assert.deepEqual(dropped, { "already in ratings.json": ["Ann Lee"], "other school": ["Cy Fox"],
    "no ratings": ["Bob Ray"], "joke profile": ["Janitor Derek"], "only one name": ["Smith"],
    "same name as someone else": ["Ed J. Poe"] });
});

test("the most recently rated wins when new professors share a name", () => {
  const { kept } = choose([teacher(1, "Ann", "Lee", { lastRated: "2010-05-01", numRatings: 90 }),
    teacher(2, "Ann", "Lee", { lastRated: "2026-05-01" })], {}, names, RMP);
  assert.equal(kept["ann lee"].id, 2);
});

test("matches department names between profiles and filters", () => {
  assert.equal(departmentKey("Physics & Astronomy"), departmentKey("physics  astronomy"));
});
