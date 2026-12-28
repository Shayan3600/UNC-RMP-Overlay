const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Run the real worker loop against in-memory storage and a fake clock.
function worker(state) {
  let now = Date.now();
  const requests = [];
  const event = { addListener() {} };
  const local = {
    get: async () => structuredClone(state),
    set: async values => Object.assign(state, values),
    remove: async key => delete state[key]
  };
  const context = vm.createContext({
    importScripts() {},
    RMP: require("../rmp.js"), RMPNames: require("../names.js"),
    chrome: {
      storage: { local, onChanged: event }, action: { onClicked: event },
      runtime: { getURL: path => path, onMessage: event }
    },
    Date: { now: () => now }, AbortSignal,
    setTimeout(fn, ms) { now += ms; fn(); },
    async fetch(url, options) {
      if (url === "ratings.json") return { json: async () => ({}) };
      assert.equal(options.credentials, "omit");
      requests.push(now);
      if (requests.length === 1) return { ok: false, status: 503 };
      return { ok: true, json: async () => ({ data: { node: { ratings: { edges: [
        { node: { class: "TEST101", clarityRating: 4, helpfulRating: 5, difficultyRating: 2 } }
      ] } } } }) };
    }
  });
  vm.runInContext(fs.readFileSync(require.resolve("../background.js"), "utf8"), context);
  return { run: context.run, requests, advance: ms => { now += ms; } };
}

test("failed course refresh keeps the last result, pauses, and resumes without duplicate traffic", async () => {
  const old = { id: 1, checked: Date.now() - 31 * 86400000, courses: { "TEST 101": [10, 41, 29] } };
  const state = { "courses:1": old, "courseRequest:1": { id: 1 }, "courses:2": { id: 2 } };
  const { run, requests, advance } = worker(state);
  await run();
  assert.equal(requests.length, 1);
  assert.equal(state.lookup.pausedUntil - requests[0], 3600000);
  assert.equal(state["courses:1"], old);
  assert.ok(state["courseRequest:1"]);
  advance(3599999);
  await run();
  assert.equal(requests.length, 1);
  advance(1);
  await run();
  assert.equal(requests.length, 3);
  assert.ok(requests[2] - requests[1] >= 1200);
  for (const id of [1, 2]) {
    assert.deepEqual(state[`courses:${id}`].courses["TEST 101"], [1, 4.5, 2]);
  }
  assert.equal(state["courseRequest:1"], undefined);
  state["courseRequest:1"] = { id: 1 };
  await run();
  assert.equal(requests.length, 3);
  assert.equal(state["courseRequest:1"], undefined);
});
