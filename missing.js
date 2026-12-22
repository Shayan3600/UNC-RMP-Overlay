// Lists instructors without ratings and saves the scores typed in for them.
// background.js looks them up; this page shows its progress. Storage:
//   "missing:<name>" -> { name, checked: time of the last search }
//   "added:<name>"   -> { name, ...scores } or { name, none: true }
// See RMP.merge for how these combine with ratings.json.

const storage = chrome.storage.local;
const $ = id => document.getElementById(id);

async function load() {
  const [saved, res] = await Promise.all([
    storage.get(null), fetch(chrome.runtime.getURL("ratings.json"))]);
  const bundled = await res.json();
  const byPrefix = prefix => Object.entries(saved)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => [key.slice(prefix.length), value])
    .sort(([a], [b]) => a.localeCompare(b));
  const added = byPrefix("added:");
  const done = new Set(added.map(([key]) => key));
  const ratings = RMP.merge(bundled, saved);
  const index = RMPNames.buildIndex(bundled);
  // An update may have brought ratings for names recorded earlier.
  const missing = byPrefix("missing:")
    .filter(([key, { name }]) => !done.has(key) && !RMPNames.find(index, name));
  return { ratings, added, missing, state: saved.lookup || {} };
}

function showStatus(form, checked) {
  form.querySelector(".status").textContent = checked ? "No clear match." : "Waiting for lookup.";
}

function makeRow([key, { name, checked }]) {
  const form = $("row").content.cloneNode(true).querySelector("form");
  form.querySelector(".name").textContent = name;
  form.querySelector("a").href = RMP.searchUrl(name);
  form.dataset.key = key;
  showStatus(form, checked);

  const finish = async info => {
    await storage.set({ [`added:${key}`]: { name, ...info, updated: RMP.today() } });
  };
  form.addEventListener("submit", event => {
    event.preventDefault();
    const filled = [...new FormData(form)].filter(([, value]) => value !== "");
    finish(Object.fromEntries(filled.map(([field, value]) => [field, Number(value)])));
  });
  form.querySelector(".none").addEventListener("click", () => finish({ none: true }));
  return form;
}

// Keeps existing rows, so nothing being typed is lost.
async function showMissing() {
  const { missing, state } = await load();
  const rows = new Map([...$("missing").children].map(row => [row.dataset.key, row]));
  for (const entry of missing) {
    const row = rows.get(entry[0]);
    if (row) showStatus(row, entry[1].checked);
    else $("missing").append(makeRow(entry));
    rows.delete(entry[0]);
  }
  rows.forEach(row => row.remove());
  $("missing-count").textContent = missing.length ? `(${missing.length})` : "";
  $("missing-head").hidden = !missing.length;
  $("empty").hidden = missing.length > 0;

  $("paused").hidden = !(state.pausedUntil > Date.now());
  $("paused").textContent = `Automatic lookups are paused until ${
    new Date(state.pausedUntil).toLocaleTimeString([], { timeStyle: "short" })}: ${state.error}.`;
}

function makeDoneItem([key, info]) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = info.name;
  const result = document.createElement("span");
  result.className = "result";
  result.textContent = info.none ? "Not on RateMyProfessors"
    : `${info.avgRating.toFixed(1)} (${info.count})`;
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.setAttribute("aria-label", `Undo ${info.name}`);
  undo.addEventListener("click", async () => {
    // Marked as checked, or the lookup would add the same result again.
    await storage.set({ [`missing:${key}`]: { name: info.name, checked: Date.now() } });
    await storage.remove(`added:${key}`);
  });
  item.append(name, result, undo);
  return item;
}

async function showDone() {
  const { added } = await load();
  $("done").replaceChildren(...added.map(makeDoneItem));
  $("done-count").textContent = `(${added.length})`;
  $("done-section").hidden = !added.length;
}

async function download() {
  const { ratings } = await load();
  const all = Object.entries(ratings)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const json = JSON.stringify(Object.fromEntries(all), null, 2) + "\n";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  link.download = "ratings.json";
  link.click();
  URL.revokeObjectURL(link.href);
}

$("download").addEventListener("click", download);

let updates = Promise.resolve();
function update() {
  updates = updates.then(showMissing).then(showDone);
}
chrome.storage.onChanged.addListener(update);
chrome.runtime.sendMessage("lookup").catch(() => {});
update();
