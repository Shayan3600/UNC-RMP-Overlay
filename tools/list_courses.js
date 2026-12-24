// Collects every UNC professor's ratings by course:
//
//   node tools/list_courses.js           collect into all_courses.json
//   node tools/list_courses.js --build   write courses.json, no requests
//
// Uses the same search as list_school.js, about 51 requests, 3 seconds apart,
// so run it rarely. Any refusal stops it and prints the full answer. Run it
// again to continue from the last page. Only totals are kept, no review text.

const fs = require("node:fs");
const path = require("node:path");
const RMP = require("../rmp.js");
const { load } = require("./common.js");
const { tidyCourses } = require("./tidy_courses.js");
const SUBJECTS = require("./subjects.json");

const SCRATCH = path.join(__dirname, "..", "all_courses.json");
const OUTPUT = path.join(__dirname, "..", "courses.json");
const GAP_MS = 3000;
const QUERY = `query ($after: String, $query: TeacherSearchQuery) {
  newSearch { teachers(first: 100, after: $after, query: $query) {
    resultCount
    pageInfo { hasNextPage endCursor }
    edges { node {
      legacyId department numRatings
      ratings(first: 1000) { edges { node {
        class clarityRating helpfulRating difficultyRating
      } } }
    } }
  } }
}`;

const pause = () => new Promise(resolve => setTimeout(resolve, GAP_MS));

function save(file, data) {
  fs.writeFileSync(`${file}.tmp`, data);
  fs.renameSync(`${file}.tmp`, file);
}

async function ask(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
  const body = await res.text();
  let answer = {};
  try { answer = JSON.parse(body); } catch { /* reported below */ }
  if (!res.ok || answer.errors || !answer.data) throw new Error(`answered ${res.status}:\n${body}`);
  return answer;
}

function add(state, id, department, node) {
  state.professors[id] = { department, ...RMP.readReviews({ data: { node } }) };
}

async function collect() {
  const state = fs.existsSync(SCRATCH) ? JSON.parse(fs.readFileSync(SCRATCH, "utf8"))
    : { cursor: null, done: false, updated: RMP.today(), professors: {} };
  while (!state.done) {
    const { teachers } = (await ask("https://www.ratemyprofessors.com/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: {
        after: state.cursor, query: { schoolID: btoa("School-1232"), fallback: false }
      } })
    })).data.newSearch;
    teachers.edges.forEach(({ node }) => add(state, node.legacyId, node.department, node));
    state.cursor = teachers.pageInfo.endCursor;
    state.done = !teachers.pageInfo.hasNextPage;
    save(SCRATCH, JSON.stringify(state));
    console.log(`${Object.keys(state.professors).length} of ${teachers.resultCount}`);
    await pause();
  }
  // The order can shift between pages, which hides a few people.
  for (const { id, department } of Object.values(load())) {
    if (!id || state.professors[id]) continue;
    const answer = await ask(...RMP.reviewsRequest(id));
    add(state, id, department, answer.data.node);
    save(SCRATCH, JSON.stringify(state));
    console.log(`looked up ${id} separately`);
    await pause();
  }
}

function build() {
  const state = JSON.parse(fs.readFileSync(SCRATCH, "utf8"));
  if (!state.done) throw new Error("The list isn't complete yet. Run this without --build first");
  const professors = tidyCourses(state.professors, SUBJECTS);
  const lines = Object.entries(professors).map(([id, info]) => `"${id}":${JSON.stringify(info)}`);
  save(OUTPUT, `{"updated":"${state.updated}","professors":{\n${lines.join(",\n")}\n}}\n`);
  console.log(`courses.json has ${lines.length} professors`);
}

(process.argv[2] === "--build" ? async () => build() : collect)().catch(err => {
  console.error(`Stopped: ${err.message}`);
  process.exitCode = 1;
});
