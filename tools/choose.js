// Decides which professors from RateMyProfessors' full list to add.

const JOKES = new Set(["janitor derek"]);

// RateMyProfessors writes the same department as "Physics & Astronomy" on a
// professor and "physics  astronomy" in its filters.
function departmentKey(name) {
  return (name || "").toLowerCase().replace(/[^a-z0-9 -]/g, "").trim();
}

function byRecent(a, b) {
  return b.lastRated.localeCompare(a.lastRated) || b.numRatings - a.numRatings;
}

// Returns { kept: ratings by name, dropped: names by reason }. The most recently
// rated come first, so they win when two new professors share a name.
function choose(teachers, ratings, names, RMP) {
  const have = new Set(Object.values(ratings).map(info => info.id));
  const sameEnds = new Map(); // "first last" -> ratings that could clash
  const bucket = key => {
    const words = key.split(" ");
    const ends = `${words[0]} ${words[words.length - 1]}`;
    if (!sameEnds.has(ends)) sameEnds.set(ends, {});
    return sameEnds.get(ends);
  };
  const remember = (name, info) => { bucket(names.norm(name))[name] = info; };
  Object.entries(ratings).forEach(([name, info]) => remember(name, info));

  const kept = {};
  const dropped = { "already in ratings.json": [], "other school": [], "no ratings": [],
    "joke profile": [], "only one name": [], "same name as someone else": [] };
  for (const teacher of [...teachers].sort(byRecent)) {
    const name = RMP.cleanName(teacher);
    const key = names.norm(name);
    let reason = "";
    if (have.has(teacher.legacyId)) reason = "already in ratings.json";
    else if (teacher.school?.legacyId !== 1232) reason = "other school";
    else if (!(teacher.numRatings > 0)) reason = "no ratings";
    else if (JOKES.has(key)) reason = "joke profile";
    else if (!key.includes(" ")) reason = "only one name";
    else if (Object.keys(bucket(key)).some(other =>
      names.find(names.buildIndex({ [other]: true }), name))) reason = "same name as someone else";
    if (reason) {
      dropped[reason].push(name);
      continue;
    }
    kept[key] = RMP.toRating({ ...teacher, spread: teacher.ratingsDistribution });
    remember(key, kept[key]);
  }
  return { kept, dropped };
}

module.exports = { choose, departmentKey, JOKES };
