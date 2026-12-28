// Reads RateMyProfessors pages and merges the results with ratings.json.
// No extension APIs here, so it also runs in Node.

const RMP = (() => {
  const SITE = "https://www.ratemyprofessors.com";
  const SCHOOL_ID = 1232; // UNC Chapel Hill
  const STALE_MS = 30 * 24 * 60 * 60 * 1000;

  function searchUrl(name) {
    return `${SITE}/search/professors/${SCHOOL_ID}?q=${encodeURIComponent(name)}`;
  }

  function profileUrl(id) {
    return `${SITE}/professor/${id}`;
  }

  function today() {
    return new Date().toISOString().slice(0, 10);
  }

  // Pages embed their data as one line of JSON. Throws if that changes.
  function parseStore(html) {
    const json = html.match(/__RELAY_STORE__ = (\{.*\});\s*$/m);
    if (!json) throw new Error("RateMyProfessors' pages have changed");
    return JSON.parse(json[1]);
  }

  function parseTeachers(html) {
    const store = parseStore(html);
    return Object.values(store)
      .filter(item => item?.__typename === "Teacher" &&
        store[item.school?.__ref]?.legacyId === SCHOOL_ID)
      .map(teacher => ({ ...teacher, spread: store[teacher.ratingsDistribution?.__ref] }));
  }

  function toRating(teacher) {
    const info = {
      avgRating: teacher.avgRating,
      count: teacher.numRatings,
      difficulty: teacher.avgDifficulty,
      id: teacher.legacyId,
      updated: today()
    };
    if (teacher.department) info.department = teacher.department;
    if (Number.isFinite(teacher.wouldTakeAgainPercent) && teacher.wouldTakeAgainPercent >= 0) {
      info.wouldTakeAgain = Math.round(teacher.wouldTakeAgainPercent);
    }
    if (teacher.spread) { // how many 1s, 2s, 3s, 4s and 5s; only on profile pages
      const { r1, r2, r3, r4, r5 } = teacher.spread;
      info.spread = [r1, r2, r3, r4, r5];
    }
    return info;
  }

  function cleanName(teacher) {
    return `${teacher.firstName} ${teacher.lastName}`.replace(/\s+/g, " ").trim()
      .replace(/^((dr|prof|professor|mr|mrs|ms)\.? )+/i, "");
  }

  function fits(name, teacher, names) {
    const index = names.buildIndex({ [`${teacher.firstName} ${teacher.lastName}`]: teacher });
    return teacher.numRatings > 0 && !!names.find(index, name);
  }

  // Search also returns people with similar names. Returns null unless exactly
  // one rated professor fits.
  function fromSearch(html, name, names) {
    const matches = parseTeachers(html).filter(t => fits(name, t, names));
    return matches.length === 1 ? toRating(matches[0]) : null;
  }

  // Returns null if the profile belongs to someone else or has no ratings now.
  function fromProfile(html, id, name, names) {
    const teacher = parseTeachers(html).find(t => t.legacyId === id);
    return teacher && fits(name, teacher, names) ? toRating(teacher) : null;
  }

  // For finding new professors: whose profile this is, their scores if they
  // have any, and the IDs under "Similar Professors". Null for other schools.
  function readProfile(html, id) {
    const teacher = parseTeachers(html).find(t => t.legacyId === id);
    if (!teacher) return null;
    const name = cleanName(teacher);
    const similar = Object.values(parseStore(html))
      .filter(item => item?.__typename === "RelatedTeacher").map(item => item.legacyId);
    return { name, info: teacher.numRatings > 0 ? toRating(teacher) : null, similar };
  }

  // UNC's departments on RateMyProfessors: [{ id, name }], from any search page.
  function readDepartments(html) {
    return Object.values(parseStore(html))
      .filter(item => item?.__typename === "FilterOption" && /^Department-\d+$/.test(atob(item.id)))
      .map(item => ({ id: Number(atob(item.id).split("-")[1]), name: item.value }));
  }

  // IDs of the rated UNC professors on a search page.
  function readSearchIds(html) {
    return parseTeachers(html).filter(t => t.numRatings > 0).map(t => t.legacyId);
  }

  /* ----- Ratings by course ----- */

  // Every review of one professor, without the text.
  function reviewsRequest(id) {
    const query = `query ($id: ID!) { node(id: $id) { ... on Teacher {
      ratings(first: 1000) { edges { node {
        class clarityRating helpfulRating difficultyRating
      } } }
    } } }`;
    return [`${SITE}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { id: btoa(`Teacher-${id}`) } })
    }];
  }

  // Students type the course themselves: "ECON101", "Econ 101H", "101".
  // Honors sections count as the same course. Labs ("101L") don't.
  function parseCourse(text) {
    const parts = (text || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
      .match(/^([A-Z]*?)0*(\d+)([A-Z]*)$/);
    return parts && { subject: parts[1], number: parts[2] + parts[3].replace("H", "") };
  }

  // Totals per course: { courses: { "ECON 101": [count, scores, difficulties] } }
  function readReviews(answer) {
    if (answer.errors || !answer.data) throw new Error("RateMyProfessors' data has changed");
    const reviews = (answer.data.node?.ratings.edges || []).map(edge => edge.node);
    const courses = {};
    for (const review of reviews) {
      const course = parseCourse(review.class);
      if (!course) continue;
      const totals = courses[`${course.subject} ${course.number}`] ??= [0, 0, 0];
      totals[0] += 1;
      totals[1] += (review.clarityRating + review.helpfulRating) / 2; // RMP's own formula
      totals[2] += review.difficultyRating;
    }
    return { courses };
  }

  // True for no subject and for short forms and typos like "ECN" or "COMPSCI".
  function sameSubject(typed, subject) {
    if (!typed) return true;
    const [short, long] = [typed, subject].sort((a, b) => a.length - b.length);
    let at = 0;
    for (const letter of long) if (letter === short[at]) at++;
    return short[0] === long[0] && at === short.length;
  }

  // One professor's average in a course like "ECON 101".
  function courseRating(courses, name) {
    const wanted = parseCourse(name);
    const sum = [0, 0, 0];
    for (const [key, totals] of Object.entries(courses)) {
      const [subject, number] = key.split(" ");
      if (number !== wanted.number || !sameSubject(subject, wanted.subject)) continue;
      totals.forEach((value, i) => { sum[i] += value; });
    }
    const [count, scores, difficulties] = sum;
    return count ? { count, avgRating: scores / count, difficulty: difficulties / count } : null;
  }

  // Everyone's totals in each course, from courses.json. Unlike courseRating,
  // subjects must match exactly here: "CHEM 101" and "101" aren't "ECON 101".
  function totalsByCourse(professors) {
    const all = new Map();
    for (const { courses } of Object.values(professors)) {
      for (const [course, [count, scores]] of Object.entries(courses)) {
        const totals = all.get(course) || { count: 0, scores: 0, professors: 0 };
        totals.count += count;
        totals.scores += scores;
        totals.professors += 1;
        all.set(course, totals);
      }
    }
    return all;
  }

  // The average of everyone else who taught the course.
  function othersRating(all, professors, id, name) {
    const { subject, number } = parseCourse(name);
    const course = `${subject} ${number}`;
    const totals = all.get(course);
    if (!totals) return null;
    const [ownCount, ownScores] = professors[id]?.courses[course] || [0, 0];
    const count = totals.count - ownCount;
    return count ? {
      count, avgRating: (totals.scores - ownScores) / count,
      professors: totals.professors - (ownCount ? 1 : 0)
    } : null;
  }

  // New scores replace old ones. Tags and department stay if the page has none.
  function refreshed(old, info) {
    const { countIsMinimum, wouldTakeAgain, ...kept } = old;
    return { ...kept, ...info };
  }

  function isStale(date) {
    return !(Date.parse(date) > Date.now() - STALE_MS);
  }

  // Combines ratings.json with what the extension saved in the browser:
  //   "added:<name>" -> { name, ...scores } or { name, none: true }
  //   "fresh:<name>" -> { checked, ...scores }, or only { checked } if that failed
  function merge(bundled, saved) {
    const all = {};
    for (const [key, { name, none, ...info }] of Object.entries(saved)) {
      if (key.startsWith("added:") && !none) all[key.slice("added:".length)] = info;
    }
    Object.assign(all, bundled);
    for (const key of Object.keys(all)) {
      const { checked, ...info } = saved[`fresh:${key}`] || {};
      // An undo, manual entry or bundle correction can reuse the same name.
      if (info.id != null && info.id !== all[key].id) continue;
      if (info.updated >= (all[key].updated || "")) all[key] = refreshed(all[key], info);
    }
    return all;
  }

  return { searchUrl, profileUrl, today, fromSearch, fromProfile, readProfile,
    readDepartments, readSearchIds, toRating, cleanName, refreshed, isStale, merge,
    reviewsRequest, readReviews, sameSubject, courseRating,
    totalsByCourse, othersRating };
})();

if (typeof module !== "undefined") module.exports = RMP;
