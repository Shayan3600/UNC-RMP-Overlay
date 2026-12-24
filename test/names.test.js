// Run with: node --test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { parse, buildIndex, find } = require("../names.js");

const hit = (ratings, name) => find(buildIndex(ratings), name);

test("ratings.json is valid and every entry has a rating", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../ratings.json"), "utf8"));
  for (const [name, info] of Object.entries(data)) {
    assert.equal(typeof info.avgRating, "number", name);
  }
});

test("parses longer and accented names", () => {
  for (const n of ["Mary J. Smith", "José García", "Juan de la Cruz", "Anne O’Neil-Ray"]) {
    assert.deepEqual(parse(n), [n]);
  }
});

test("splits several instructors and flips Last, First", () => {
  assert.deepEqual(parse("Ann Lee, Bob Ray"), ["Ann Lee", "Bob Ray"]);
  assert.deepEqual(parse("Lee, Ann"), ["Ann Lee"]);
  assert.deepEqual(parse("Lee,Ann Marie"), ["Ann Marie Lee"]);
  assert.deepEqual(parse("Bob Ray, Jr."), ["Bob Ray"]);
});

test("ignores text that is not a name", () => {
  for (const t of ["Staff", "To Be Announced", "Bingham Hall 103", "9:30 am", "TuTh", ""]) {
    assert.deepEqual(parse(t), [], t);
  }
});

test("ignores accents, case, punctuation and middle names", () => {
  assert.equal(hit({ "jose garcia": 1 }, "JOSÉ GARCÍA"), 1);
  assert.equal(hit({ "mary smith": 1 }, "Mary J. Smith"), 1);
  assert.equal(hit({ "mary jane smith": 1 }, "Mary J. Smith"), 1);
  assert.equal(hit({ "mary jane smith": 1 }, "Mary Smith"), 1);
  assert.equal(hit({ "milo smith-jones": 1 }, "Milo J. Smith-Jones"), 1);
  assert.equal(hit({ "milo smith jones": 1 }, "Milo Smith-Jones"), 1);
});

test("does not guess between different people", () => {
  assert.equal(hit({ "john smithson": 1 }, "John Smith"), null);
  assert.equal(hit({ "john b smith": 1 }, "John A. Smith"), null);
  assert.equal(hit({ "john a smith": 1, "john b smith": 2 }, "John Smith"), null);
});
