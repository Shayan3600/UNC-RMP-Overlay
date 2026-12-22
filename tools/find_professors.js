// Adds professors who aren't in ratings.json yet, without using search:
//
//   node tools/find_professors.js [name_with_ids.csv]
//
// Opens one profile per department and follows "Similar Professors" to people
// we don't have, then their similar professors, and so on. With a CSV that has
// an ID column, it also adds the professors listed there. One request every
// 1.2 seconds. Stops if RateMyProfessors refuses a request.

const fs = require("node:fs");
const names = require("../names.js");
const RMP = require("../rmp.js");
const { load, save, getProfile } = require("./common.js");

// Only the ID is used, so a comma inside a name does no harm.
function idsFromCsv(file) {
  return fs.readFileSync(file, "utf8").split(/\r?\n/)
    .map(line => Number(line.split(",").pop())).filter(id => id > 0);
}

async function main() {
  const ratings = load();
  const have = new Set(Object.values(ratings).map(info => info.id));
  const perDepartment = new Map(Object.values(ratings)
    .filter(info => info.id).map(info => [info.department, info.id]));
  const csv = process.argv[2];
  const queue = new Set([...(csv ? idsFromCsv(csv).filter(id => !have.has(id)) : []),
    ...perDepartment.values()]);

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

main();
