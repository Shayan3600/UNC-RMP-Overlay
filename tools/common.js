// Shared by the scripts that read RateMyProfessors profile pages.

const fs = require("node:fs");
const path = require("node:path");
const RMP = require("../rmp.js");

const FILE = path.join(__dirname, "..", "ratings.json");
const GAP_MS = 1200; // stay under one request per second
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let next = 0; // when the next request may start

function load() {
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function save(ratings) {
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(ratings, null, 2) + "\n");
  fs.renameSync(`${FILE}.tmp`, FILE);
}

// Returns null if the page was removed. Tries once more if the connection
// fails, but never after a refusal.
async function getPage(url, gap = GAP_MS) {
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, next - Date.now()));
    next = Date.now() + gap;
    let res, html;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      html = await res.text();
    } catch (err) {
      if (attempt === 2) throw err;
      await sleep(10000);
      continue;
    }
    if (!res.ok) throw new Error(`RateMyProfessors answered ${res.status}`);
    return res.url.endsWith("/teacher-not-found") ? null : html;
  }
}

function getProfile(id) {
  return getPage(RMP.profileUrl(id));
}

module.exports = { load, save, getPage, getProfile };
