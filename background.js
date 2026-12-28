// Searches for instructors that have no rating, then refreshes old ratings,
// one request at a time. content.js queues the work in storage:
//   "missing:<name>" -> { name, checked: time of the last search }
//   "stale:<name>"   -> { id }, removed when done
//   "courseRequest:<id>" -> { id }, removed after a successful lookup
//   "courses:<id>"   -> { id, checked, courses }
// Progress is in storage because Chrome can stop this worker at any moment.

importScripts("names.js", "rmp.js");

const GAP_MS = 1200; // stay under one request per second
const RECHECK_MS = 30 * 24 * 60 * 60 * 1000; // search again for a name after 30 days
const PAUSE_MS = 60 * 60 * 1000; // after any error
const STATE = "lookup";
const storage = chrome.storage.local;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let running = false;

// Course ratings come first: someone is looking at that card. Missing ratings
// matter more than slightly old ones.
function nextJob(saved, bundled) {
  const entries = Object.entries(saved);
  // Older versions left {id} in the result slot while waiting for a lookup.
  const course = entries.find(([key, value]) =>
    key.startsWith("courseRequest:") || (key.startsWith("courses:") && !value.checked));
  if (course) return () => readCourses(course[1].id);
  const missing = entries.find(([key, value]) =>
    key.startsWith("missing:") &&
    !saved[key.replace("missing:", "added:")] &&
    !(value.checked > Date.now() - RECHECK_MS) &&
    !RMPNames.find(bundled, value.name));
  if (missing) return () => search(missing[0], missing[1].name);
  const stale = entries.find(([key]) => key.startsWith("stale:"));
  return stale && (() => refresh(stale[0], stale[1].id));
}

async function getPage(url) {
  const res = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`RateMyProfessors answered ${res.status}`);
  return { html: await res.text(), found: !res.url.endsWith("/teacher-not-found") };
}

async function search(key, name) {
  const { html } = await getPage(RMP.searchUrl(name));
  const info = RMP.fromSearch(html, name, RMPNames);
  // Skip saving if the user filled it in while we were searching.
  const addedKey = key.replace("missing:", "added:");
  if (info && !(await storage.get(addedKey))[addedKey]) {
    await storage.set({ [addedKey]: { name, ...info } });
  }
  await storage.set({ [key]: { name, checked: Date.now() } });
}

async function refresh(key, id) {
  const name = key.slice("stale:".length);
  const { html, found } = await getPage(RMP.profileUrl(id));
  const info = found ? RMP.fromProfile(html, id, name, RMPNames) : null;
  await storage.set({ [`fresh:${name}`]: { ...info, checked: RMP.today() } });
  await storage.remove(key);
}

async function readCourses(id) {
  const key = `courses:${id}`;
  const request = `courseRequest:${id}`;
  // A second tab can queue the same request or the worker can restart after saving.
  const cached = (await storage.get(key))[key];
  if (cached?.checked > Date.now() - RECHECK_MS) return storage.remove(request);
  const [url, options] = RMP.reviewsRequest(id);
  const res = await fetch(url, { ...options, credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`RateMyProfessors answered ${res.status}`);
  const result = RMP.readReviews(await res.json());
  await storage.set({ [key]: { id, checked: Date.now(), ...result } });
  await storage.remove(request);
}

async function run() {
  if (running) return;
  running = true;
  try {
    const res = await fetch(chrome.runtime.getURL("ratings.json"));
    const bundled = RMPNames.buildIndex(await res.json());
    for (;;) {
      const saved = await storage.get(null);
      const { last = 0, pausedUntil = 0 } = saved[STATE] || {};
      const job = nextJob(saved, bundled);
      if (!job || pausedUntil > Date.now()) return;
      await sleep(Math.min(GAP_MS, Math.max(0, last + GAP_MS - Date.now())));
      await storage.set({ [STATE]: { last: Date.now() } });
      try {
        await job();
      } catch (err) {
        console.warn("[RMP] Lookups paused for an hour:", err.message);
        await storage.set({
          [STATE]: { last: Date.now(), pausedUntil: Date.now() + PAUSE_MS, error: err.message }
        });
        return;
      }
    }
  } finally {
    running = false;
  }
}

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener(message => {
  if (message === "lookup") run();
});
chrome.storage.onChanged.addListener(changes => {
  if (Object.entries(changes).some(([key, { newValue }]) =>
    /^(missing|stale|courseRequest|courses):/.test(key) && newValue && !newValue.checked)) run();
});
