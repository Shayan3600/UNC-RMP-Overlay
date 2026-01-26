//Displays the data from RMP on the class search page, with a star icon behind it, doubling as a hyperlink to a RMP search of the instructors name.



let LOOKUP = null;
let scheduled = false;

console.log("[RMP] loaded on:", location.href, "top?", window === window.top);

function norm(s) {
  return (s || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z\s'-]/g, "")
    .replace(/\s+/g, " ");
}

function looksLikeName(s) {
  return /^[A-Za-z]+(?:[-'][A-Za-z]+)?\s+[A-Za-z]+(?:[-'][A-Za-z]+)?$/.test((s || "").trim());
}

async function loadLookup() {
  if (LOOKUP) return LOOKUP;
  const res = await fetch(chrome.runtime.getURL("ratings.json"));
  LOOKUP = await res.json();
  console.log("[RMP] ratings.json keys =", Object.keys(LOOKUP).length);
  return LOOKUP;
}

function findByPrefix(lookup, fullName) {
  const k = norm(fullName);
  if (lookup[k]) return lookup[k];
  for (const key of Object.keys(lookup)) {
    if (key.startsWith(k)) return lookup[key];
  }
  return null;
}

function rmpSearchUrl(name) {
  return "https://www.ratemyprofessors.com/search/professors/?q=" +
    encodeURIComponent(name + " UNC Chapel Hill");
}

function makePill(text, href, title) {
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = text;
  a.title = title || "";

  // pill styling
  a.style.display = "inline-flex";
  a.style.alignItems = "center";
  a.style.justifyContent = "center";
  a.style.whiteSpace = "nowrap";
  a.style.textDecoration = "none";

  a.style.padding = "2px 8px";
  a.style.borderRadius = "999px";
  a.style.border = "1px solid rgba(0,0,0,0.18)";
  a.style.background = "rgba(255,255,255,0.70)";
  a.style.fontSize = "12px";
  a.style.lineHeight = "16px";

  return a;
}

function injectOne(nameSpan, lookup) {
  const name = nameSpan.textContent.trim();
  if (!looksLikeName(name)) return;

  // The cell container around the instructor name
  const instructorCell =
    nameSpan.closest("dd") ||
    nameSpan.closest("td") ||
    nameSpan.closest("div[role='cell']") ||
    nameSpan.closest("div[class*='MuiGrid-item']") ||
    nameSpan.parentElement;

  if (!instructorCell) return;

  // avoid duplicates
  if (instructorCell.querySelector("[data-rmp-pill='1']")) return;

  const info = findByPrefix(lookup, name);

  let text = "⭐ —";
  if (info && typeof info.avgRating === "number") {
    const count = (typeof info.count === "number") ? info.count : null;
    text = `⭐ ${info.avgRating.toFixed(1)}${count != null ? ` (${count})` : ""}`;
  }

  const pill = makePill(text, rmpSearchUrl(name), `Open RateMyProfessors for ${name}`);
  pill.setAttribute("data-rmp-pill", "1");

  // Make the cell behave like a vertical stack: name on top, pill under it
  instructorCell.style.display = "flex";
  instructorCell.style.flexDirection = "column";
  instructorCell.style.alignItems = "flex-start";
  instructorCell.style.gap = "4px";

  // Design for a cleaner display of the new information
  nameSpan.style.whiteSpace = "nowrap";
  nameSpan.style.maxWidth = "100%";
  nameSpan.style.overflow = "hidden";
  nameSpan.style.textOverflow = "ellipsis";

  instructorCell.appendChild(pill);
}

async function apply() {
  const lookup = await loadLookup();
  const spans = [...document.querySelectorAll('span[aria-hidden="false"]')];
  spans.forEach(s => injectOne(s, lookup));
}

function scheduleApply() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    apply().catch(err => console.error("[RMP] apply error:", err));
  }, 200);
}

scheduleApply();

const obs = new MutationObserver(scheduleApply);
obs.observe(document.documentElement, { childList: true, subtree: true });
