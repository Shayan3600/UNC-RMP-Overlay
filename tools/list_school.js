// Lists every UNC professor on RateMyProfessors, 100 per request:
//
//   node tools/list_school.js [--pages 1]   collect into all_professors.json
//   node tools/list_school.js --report      show the counts again, no requests
//   node tools/list_school.js --merge       add the kept ones to ratings.json
//
// Uses the search behind RateMyProfessors' own pages, about 51 requests, 3
// seconds apart. They asked us to go easy on search, so run it rarely. Any
// refusal stops it and prints the full answer. Run it again to continue from
// the last page. Nothing touches ratings.json until --merge.

const fs = require("node:fs");
const path = require("node:path");
const names = require("../names.js");
const RMP = require("../rmp.js");
const { load, save } = require("./common.js");
const { choose, departmentKey } = require("./choose.js");

const SCRATCH = path.join(__dirname, "..", "all_professors.json");
const GAP_MS = 3000;
const QUERY = `query ($after: String, $query: TeacherSearchQuery) {
  newSearch { teachers(first: 100, after: $after, query: $query) {
    resultCount
    filters { field options { id value count } }
    pageInfo { hasNextPage endCursor }
    edges { node {
      legacyId firstName lastName department numRatings avgRating avgDifficulty wouldTakeAgainPercent
      school { legacyId }
      ratingsDistribution { r1 r2 r3 r4 r5 }
      ratings(first: 1) { edges { node { date } } }
    } }
  } }
}`;

function saveScratch(state) {
  fs.writeFileSync(`${SCRATCH}.tmp`, JSON.stringify(state));
  fs.renameSync(`${SCRATCH}.tmp`, SCRATCH);
}

async function getTeachers(after, departmentID) {
  const res = await fetch("https://www.ratemyprofessors.com/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: {
      after, query: { schoolID: btoa("School-1232"), departmentID, fallback: false }
    } }),
    signal: AbortSignal.timeout(60000)
  });
  const body = await res.text();
  let answer = {};
  try { answer = JSON.parse(body); } catch { /* reported below */ }
  const teachers = answer.data?.newSearch?.teachers;
  if (!res.ok || answer.errors || !teachers) throw new Error(`answered ${res.status}:\n${body}`);
  return teachers;
}

function addTeachers(state, found) {
  for (const { node } of found.edges) {
    const { ratings, ...teacher } = node;
    state.teachers[node.legacyId] = { ...teacher, lastRated: ratings?.edges[0]?.node.date || "" };
  }
}

function countByDepartment(state) {
  const raw = {};
  for (const { department } of Object.values(state.teachers)) {
    raw[departmentKey(department)] = (raw[departmentKey(department)] || 0) + 1;
  }
  return raw;
}

// The order can shift between pages, which hides a few people. This looks again
// in the departments that came up short.
async function fillGaps(state) {
  for (const [key, ids] of Object.entries(state.departmentIds)) {
    const short = () => (countByDepartment(state)[key] || 0) < state.departments[key];
    for (const id of ids) {
      let page = { hasNextPage: true, endCursor: null };
      while (short() && page.hasNextPage) {
        await new Promise(resolve => setTimeout(resolve, GAP_MS));
        const found = await getTeachers(page.endCursor, id);
        addTeachers(state, found);
        saveScratch(state);
        page = found.pageInfo;
        console.log(`looked again in ${key}: ${countByDepartment(state)[key]} of ${state.departments[key]}`);
      }
    }
  }
}

async function collect(pages) {
  const state = fs.existsSync(SCRATCH) ? JSON.parse(fs.readFileSync(SCRATCH, "utf8"))
    : { cursor: null, done: false, total: 0, departments: {}, departmentIds: {}, teachers: {} };
  for (let page = 0; page < pages && !state.done; page++) {
    if (page) await new Promise(resolve => setTimeout(resolve, GAP_MS));
    const found = await getTeachers(state.cursor);
    if (!state.cursor) {
      state.total = found.resultCount;
      for (const { id, value, count } of found.filters.flatMap(filter => filter.options)) {
        const key = departmentKey(value);
        state.departments[key] = (state.departments[key] || 0) + count;
        if (id) (state.departmentIds[key] ??= []).push(id);
      }
    }
    addTeachers(state, found);
    state.cursor = found.pageInfo.endCursor;
    state.done = !found.pageInfo.hasNextPage;
    saveScratch(state);
    console.log(`+${found.edges.length} raw, ${Object.keys(state.teachers).length} of ${state.total}`);
  }
  return state;
}

function report(state, ratings) {
  const all = Object.values(state.teachers);
  const raw = countByDepartment(state);
  console.log("\nRaw count per department, before any filter (found / RateMyProfessors' own count)");
  for (const key of new Set([...Object.keys(state.departments), ...Object.keys(raw)])) {
    const [found, expected] = [raw[key] || 0, state.departments[key] || 0];
    console.log(`  ${key || "(none)"}: ${found} / ${expected}${found === expected ? "" : "  DIFFERENT"}`);
  }
  const { kept, dropped } = choose(all, ratings, names, RMP);
  console.log(`\n${all.length} raw = ${Object.keys(kept).length} new + ${all.length - Object.keys(kept).length} dropped`);
  for (const [reason, list] of Object.entries(dropped)) console.log(`  ${reason}: ${list.length}`);
  return kept;
}

async function main() {
  const option = process.argv[2];
  const ratings = load();
  if (option === "--merge" || option === "--report") {
    const state = JSON.parse(fs.readFileSync(SCRATCH, "utf8"));
    const kept = report(state, ratings);
    if (option === "--report") return;
    if (!state.done) throw new Error("The list isn't complete yet. Run this without --merge first");
    save({ ...ratings, ...kept });
    console.log(`\nratings.json now has ${Object.keys(ratings).length + Object.keys(kept).length} professors`);
    return;
  }
  const state = await collect(option === "--pages" ? Number(process.argv[3]) : Infinity);
  if (!state.done) return;
  await fillGaps(state);
  report(state, ratings);
}

main().catch(err => {
  console.error(`Stopped: ${err.message}`);
  process.exitCode = 1;
});
