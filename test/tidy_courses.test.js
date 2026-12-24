const test = require("node:test");
const assert = require("node:assert");
const { tidyCourses } = require("../tools/tidy_courses.js");

const professor = (department, counts) => ({ department,
  courses: Object.fromEntries(Object.entries(counts).map(([key, n]) => [key, [n, n * 4, n * 3]])) });

test("gives typed courses UNC's subject codes", () => {
  const tidy = tidyCourses({
    1: professor("Biology", { "BIOL 101": 9, "BIO 101": 1, "BOIL 101": 1, " 101": 3, "ENGL 105": 1 }),
    2: professor("Biology", { "BIO 202": 5, " 7": 1 }),
    3: professor("Music", { " 101": 4 }),
    4: professor("Statistics", { "STOR 155": 2, "MATH 231": 6, " 155": 1 }),
    5: professor("Music", {}),
    6: professor("Journalism", { "JOMC 137": 2, "MEJO 137": 3 })
  }, ["JOMC", "MEJO", "BIOL", "ENGL", "STOR", "MATH"]);
  assert.deepEqual(tidy[1].courses, { "BIOL 101": [14, 56, 42], "ENGL 105": [1, 4, 3] });
  assert.deepEqual(Object.keys(tidy[2].courses), ["BIOL 202", " 7"]);
  assert.deepEqual(Object.keys(tidy[3].courses), [" 101"]);
  assert.deepEqual(tidy[4].courses["STOR 155"], [3, 12, 9]); // same number beats most used
  assert.equal(tidy[5], undefined);
  assert.deepEqual(tidy[6].courses, { "MEJO 137": [5, 20, 15] });
});
