const test = require("node:test");
const assert = require("node:assert/strict");
const { rank, delta, isOpen } = require("../ranks.js");

function entry(name, avgRating, section, open) {
  return { key: name.toLowerCase(), name, info: { avgRating, count: 5 }, section, open };
}

test("groups repeated sections by instructor key without changing the results page data", () => {
  const entries = [
    entry("Anne Lee", 4.8, "001", false),
    { ...entry("Anne J. Lee", 4.8, "001", true), key: "anne lee" },
    entry("Anne Lee", 4.8, "003", false),
    entry("Bo Hall", 3.7, "", true),
    entry("Bo Hall", 3.7, "", false)
  ];
  const original = structuredClone(entries);
  assert.deepEqual(rank(entries), [
    { key: "anne lee", name: "Anne Lee", info: entries[0].info, rank: 1, bestOpen: true,
      sections: [{ label: "001", open: true }, { label: "003", open: false }] },
    { key: "bo hall", name: "Bo Hall", info: entries[3].info, rank: 2, bestOpen: false,
      sections: [{ label: "", open: true }] }
  ]);
  assert.deepEqual(entries, original);
});

test("ties on displayed scores, sorts names and marks only the highest open instructors", () => {
  const results = rank([
    entry("Zoe Lee", 4.64, "004", true),
    entry("Bob Kay", 4.60, "003", false),
    entry("Ana Fox", 4.57, "002", true),
    entry("Cal Lee", 4.9, "001", false),
    entry("Sam Kay", 4.4, "005", true)
  ]);
  assert.deepEqual(results.map(p => [p.name, p.rank, p.bestOpen]), [
    ["Cal Lee", 1, false], ["Ana Fox", 2, true], ["Bob Kay", 2, false],
    ["Zoe Lee", 2, true], ["Sam Kay", 5, false]
  ]);
});

test("excludes missing, invalid and low-sample scores even when open", () => {
  const bad = [null, {}, { avgRating: 5 }, { avgRating: 5, count: 4 },
    { avgRating: 5, count: "5" }, { avgRating: 0, count: 10 },
    { avgRating: "5", count: 10 }, { avgRating: NaN, count: 10 }];
  const entries = bad.map((info, i) => ({ ...entry("Name " + i, 5, "", true), info }));
  assert.deepEqual(rank(entries), []);
  const only = rank([...entries, entry("Bo Hall", 3.1, "001", false)]);
  assert.equal(only.length, 1);
  assert.equal(only[0].bestOpen, false);
});

test("only explicit open statuses qualify", () => {
  for (const text of ["Open", " O ", "O 12/30", "O12/30", "open 12 of 30", "Open\n12 / 30"]) {
    assert.equal(isOpen(text), true, text);
  }
  for (const text of ["", "Closed", "C 30/30", "Waitlist", "Open waitlist", "Not open",
    "Waitlist Open", "Unknown", "12/30", "0", null, undefined]) {
    assert.equal(isOpen(text), false, text);
  }
});

test("uses the raw gap and includes either sign at exactly half a point", () => {
  assert.equal(delta(4.1, 4.6), 0.5);
  assert.equal(delta(4.4, 3.9), -0.5);
  assert.equal(delta(3.9, 4.4), 0.5);
  assert.equal(delta(2.3, 2.8), 0.5);
  assert.equal(delta(4.2, 3.71), null);
  assert.equal(delta(3.71, 4.2), null);
  assert.equal(delta(3, 3.55), 0.6);
  assert.equal(delta(3.55, 3), -0.6);
  assert.equal(delta(3.1, null), null);
  assert.equal(delta(undefined, 4.5), null);
});
