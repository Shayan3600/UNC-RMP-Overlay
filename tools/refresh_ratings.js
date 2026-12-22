// Updates ratings.json from each professor's RateMyProfessors page:
//
//   node tools/refresh_ratings.js [--limit 10]
//
// Sends one request every 1.2 seconds, so about 1,000 professors take 20
// minutes. Stops if RateMyProfessors refuses a request. Run it again to
// continue: professors updated in the last 30 days are skipped.

const names = require("../names.js");
const RMP = require("../rmp.js");
const { load, save, getProfile } = require("./common.js");

const SAVE_EVERY = 25;

async function main() {
  const at = process.argv.indexOf("--limit");
  const limit = at > 0 ? Number(process.argv[at + 1]) : Infinity;
  const ratings = load();
  const todo = Object.keys(ratings)
    .filter(name => ratings[name].id &&
      (!ratings[name].spread || RMP.isStale(ratings[name].updated)))
    .slice(0, limit);
  console.log(`${todo.length} professors to update`);

  const skipped = [];
  let done = 0;
  try {
    for (const name of todo) {
      const { id } = ratings[name];
      const html = await getProfile(id);
      const info = html ? RMP.fromProfile(html, id, name, names) : null;
      if (info) ratings[name] = RMP.refreshed(ratings[name], info);
      else skipped.push(`${name} (${id}): ${html ? "different name or no ratings" : "profile removed"}`);
      if (++done % SAVE_EVERY === 0) {
        save(ratings);
        console.log(`${done}/${todo.length}`);
      }
    }
  } catch (err) {
    console.error(`Stopped after ${done}: ${err.message}. Run this again later to continue.`);
    process.exitCode = 1;
  }
  save(ratings);
  console.log(`Updated ${done - skipped.length}, kept old data for ${skipped.length}`);
  skipped.forEach(line => console.log(`  ${line}`));
}

main();
