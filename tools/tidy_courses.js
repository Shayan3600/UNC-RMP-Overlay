// Gives courses UNC's own subject codes, so different professors' ratings for
// the same course can be compared. Students type "BIO101", "Biology 101" or
// just "101" for BIOL 101.

const RMP = require("../rmp.js");

const RENAMED = { JOMC: "MEJO" }; // the course numbers stayed the same

function add(counts, key, amount) {
  counts[key] = (counts[key] || 0) + amount;
}

function mostUsed(counts, fits = () => true) {
  return Object.keys(counts).filter(fits).sort((a, b) => counts[b] - counts[a])[0];
}

// Also accepts swapped letters, like "PSCY" for PSYC.
function meansSubject(typed, subject) {
  const letters = text => [...text].sort().join("");
  return RMP.sameSubject(typed, subject) || letters(typed) === letters(subject);
}

// Takes and returns { id: { department, courses } }, without the
// department and without professors who have no courses. A bare number stays bare
// if the professor's subject is unknown.
function tidyCourses(professors, subjects) {
  const official = new Set(subjects);
  const own = {}; // professor -> official subject -> reviews
  const shared = {}; // department -> official subject -> reviews
  for (const [id, { department, courses }] of Object.entries(professors)) {
    own[id] = {};
    shared[department] ??= {};
    for (const [key, [count]] of Object.entries(courses)) {
      const subject = key.split(" ")[0];
      if (!official.has(subject)) continue;
      add(own[id], subject, count);
      add(shared[department], subject, count);
    }
  }

  const tidy = {};
  for (const [id, { department, courses }] of Object.entries(professors)) {
    const result = {};
    for (const [key, totals] of Object.entries(courses)) {
      const [typed, number] = key.split(" ");
      let subject = typed;
      if (!typed) {
        subject = mostUsed(own[id], s => courses[`${s} ${number}`]) || mostUsed(own[id]) || "";
      } else if (!official.has(typed)) {
        const fits = s => meansSubject(typed, s);
        subject = mostUsed(own[id], fits) || mostUsed(shared[department], fits) || typed;
      }
      const sum = result[`${RENAMED[subject] || subject} ${number}`] ??= [0, 0, 0];
      totals.forEach((value, i) => { sum[i] += value; });
    }
    if (Object.keys(result).length) tidy[id] = { courses: result };
  }
  return tidy;
}

module.exports = { tidyCourses };
