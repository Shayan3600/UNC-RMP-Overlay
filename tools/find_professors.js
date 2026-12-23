// Adds professors who aren't in ratings.json yet:
//
//   node tools/find_professors.js [name_with_ids.csv]
//   node tools/find_professors.js --departments
//
// Opens one profile per department and follows "Similar Professors" to people
// we don't have, then their similar professors, and so on. With a CSV that has
// an ID column, it also adds the professors listed there. One request every
// 1.2 seconds. Stops if RateMyProfessors refuses a request.
//
// --departments starts from one search per department instead, about 100 in
// all. RateMyProfessors asked us to go easy on search, so those are 5 seconds
// apart. Use it rarely.

const fs = require("node:fs");
const names = require("../names.js");
const RMP = require("../rmp.js");
const { load, save, getPage, getProfile } = require("./common.js");
const { JOKES } = require("./choose.js");

const SEARCH_GAP_MS = 5000;

// Only the ID is used, so a comma inside a name does no harm.
function idsFromCsv(file) {
  return fs.readFileSync(file, "utf8").split(/\r?\n/)
    .map(line => Number(line.split(",").pop())).filter(id => id > 0);
}

async function idsFromDepartments() {
  const url = RMP.searchUrl("*");
  const departments = RMP.readDepartments(await getPage(url, SEARCH_GAP_MS));
  console.log(`${departments.length} departments`);
  const ids = new Set();
  for (const [i, { id }] of departments.entries()) {
    RMP.readSearchIds(await getPage(`${url}&did=${id}`, SEARCH_GAP_MS)).forEach(found => ids.add(found));
    if ((i + 1) % 20 === 0) console.log(`${i + 1} departments searched, ${ids.size} professors seen`);
  }
  return [...ids];
}

async function main() {
  const ratings = load();
  const have = new Set(Object.values(ratings).map(info => info.id));
  const perDepartment = new Map(Object.values(ratings)
    .filter(info => info.id).map(info => [info.department, info.id]));
  const option = process.argv[2];
  const queue = new Set(option === "--departments"
    ? (await idsFromDepartments()).filter(id => !have.has(id))
    : [...(option ? idsFromCsv(option).filter(id => !have.has(id)) : []), ...perDepartment.values()]);
  console.log(`${queue.size} profiles to read`);

  const added = [];
  const skipped = [];
  let visited = 0;
  try {
    for (const id of queue) { // also covers IDs added on the way
      const html = await getProfile(id);
      const profile = html && RMP.readProfile(html, id);
      profile?.similar.filter(other => !have.has(other)).forEach(other => queue.add(other));
      if (!have.has(id)) {
        const same = profile && names.find(names.buildIndex(ratings), profile.name);
        if (!profile) skipped.push(`${id}: removed or not at UNC`);
        else if (JOKES.has(names.norm(profile.name))) skipped.push(`${profile.name} (${id}): joke profile`);
        else if (!profile.info) skipped.push(`${profile.name} (${id}): no ratings`);
        // A second person with the same name would make both unmatchable.
        else if (same) skipped.push(`${profile.name} (${id}): same name as ${same.id}`);
        else {
          ratings[names.norm(profile.name)] = profile.info;
          added.push(`${profile.name}, ${profile.info.department}: ${profile.info.avgRating} (${profile.info.count})`);
        }
      }
      if (++visited % 25 === 0) {
        save(ratings);
        console.log(`${visited} pages read, ${queue.size - visited} to go, ${added.length} added`);
      }
    }
  } catch (err) {
    console.error(`Stopped after ${visited} pages: ${err.message}. Run this again later.`);
    process.exitCode = 1;
  }
  save(ratings);
  console.log(`Added ${added.length}:\n  ${added.join("\n  ")}`);
  console.log(`Skipped ${skipped.length}:\n  ${skipped.join("\n  ")}`);
}

main().catch(err => {
  console.error(`Stopped: ${err.message}. Run this again later.`);
  process.exitCode = 1;
});
