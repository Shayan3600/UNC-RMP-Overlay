// Shows RateMyProfessors ratings under instructor names in UNC class search/cart.
// Each rating is a link to RMP, with a details card on hover or keyboard focus.

// UNC marks the visible copy of a name with aria-hidden="false". Older pages
// used p[title]. Titles we add ourselves are not a source.
const TITLED = "p[title]:not([data-rmp-title])";
const NAME_SOURCES = `[aria-hidden="false"], ${TITLED}`;
const LABELED_CELLS = "td, dd"; // table when wide, cards when narrow
const GRID_CELLS = "div[role='cell'], div[class*='MuiGrid-item']";
const INSTRUCTOR_LABEL = /^\s*instructors?(\(s\))?\s*:?\s*$/i;
const COLUMN_TOLERANCE_PX = 24;
const FEW_RATINGS = 5;
const HOVER_MS = 400; // don't look up courses for cards passed over quickly
const COURSES_STALE_MS = 30 * 24 * 60 * 60 * 1000;

let index = null;
let scheduled = false;
let saved = {}; // what the extension has stored in the browser
let courseData = { updated: "", professors: {} }; // courses.json
let courseTotals = new Map();
const recorded = new Set();
const pillRatings = new WeakMap();

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* ---------- Ratings ---------- */

// Bundled ratings plus the ones looked up, refreshed or typed in since.
async function loadRatings() {
  const res = await fetch(chrome.runtime.getURL("ratings.json"));
  const bundled = await res.json();
  saved = await chrome.storage.local.get(null);
  const all = Object.entries(RMP.merge(bundled, saved));
  index = RMPNames.buildIndex(Object.fromEntries(all.map(([key, info]) => [key, { ...info, key }])));
}

// Course ratings are extra, so the scores still work without them.
async function loadCourses() {
  try {
    const res = await fetch(chrome.runtime.getURL("courses.json"));
    const data = await res.json();
    courseTotals = RMP.totalsByCourse(data.professors);
    courseData = data;
  } catch (err) {
    console.warn("[RMP] Could not load courses.json", err);
  }
}

// Queues work for background.js. One storage key per name, so several tabs or
// frames can save at once.
function queue(key, value) {
  if (saved[key] || recorded.has(key)) return;
  recorded.add(key);
  chrome.storage.local.set({ [key]: value })
    .catch(err => console.warn("[RMP] Could not queue a lookup", err));
}

function queueLookup(name, info) {
  if (!info) {
    const key = RMPNames.norm(name);
    if (!saved[`added:${key}`]) queue(`missing:${key}`, { name });
  } else if (info.id && (!info.spread || RMP.isStale(info.updated))) {
    const fresh = saved[`fresh:${info.key}`];
    if ((fresh?.id && fresh.id !== info.id) || RMP.isStale(fresh?.checked)) {
      queue(`stale:${info.key}`, { id: info.id });
    }
  }
}

/* ---------- Finding instructor cells ---------- */

// Positions of every visible "Instructor" heading in a grid layout.
function instructorHeadings() {
  const rects = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!INSTRUCTOR_LABEL.test(node.data)) continue;
    if (node.parentElement.closest("dt, th")) continue; // handled in isInstructorCell
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width) rects.push(rect);
  }
  return rects;
}

function isInstructorCell(cell, source, headings) {
  if (cell.tagName === "DD") {
    let label = cell.previousElementSibling;
    while (label && label.tagName !== "DT") label = label.previousElementSibling;
    if (label) return INSTRUCTOR_LABEL.test(label.textContent);
  }
  if (cell.tagName === "TD") {
    const ths = [...(cell.closest("table")?.querySelectorAll("th") || [])];
    if (ths.length) {
      return ths.some(th => th.cellIndex === cell.cellIndex &&
        INSTRUCTOR_LABEL.test(th.textContent));
    }
  }
  // Grid layouts don't link cells to headings, so compare positions with the
  // nearest heading above. Earlier ones may belong to a different layout.
  const rect = source.getBoundingClientRect();
  const nearest = headings
    .filter(h => h.bottom <= rect.top)
    .reduce((best, h) => (!best || h.bottom > best.bottom ? h : best), null);
  return !!nearest && Math.abs(nearest.left - rect.left) <= COLUMN_TOLERANCE_PX;
}

// Map of cell -> instructor names in it.
function findInstructors() {
  const headings = instructorHeadings();
  const cells = new Map();
  for (const source of document.querySelectorAll(NAME_SOURCES)) {
    if (source.closest("[data-rmp]")) continue;
    if (source.parentElement.closest(TITLED)) continue; // the title covers it
    const titled = source.matches(TITLED);
    let names = RMPNames.parse(titled ? source.title : source.textContent);
    if (!names.length) continue;
    const cell = source.closest(LABELED_CELLS) ||
      source.closest(GRID_CELLS) || source.parentElement;
    // Outside a known instructor column, only trust names we have ratings for.
    if (!isInstructorCell(cell, source, headings)) {
      names = names.filter(n => RMPNames.find(index, n));
      if (!names.length) continue;
    }
    if (!cells.has(cell)) cells.set(cell, new Set());
    names.forEach(n => cells.get(cell).add(n));
  }
  return cells;
}

/* ---------- Rating pill ---------- */

function hasRating(info) {
  return !!info && typeof info.avgRating === "number" && info.avgRating > 0 && info.count !== 0;
}

function hasFewRatings(info) {
  return typeof info.count === "number" && info.count < FEW_RATINGS;
}

function tier(info) {
  if (hasFewRatings(info)) return "few";
  if (info.avgRating >= 4) return "high";
  return info.avgRating >= 3 ? "mid" : "low";
}

function rmpUrl(name, info) {
  if (info && /^\d+$/.test(String(info.id))) return RMP.profileUrl(info.id);
  return RMP.searchUrl(name);
}

// "100+" when ratings.json only knows the first 100.
function shortCount(info) {
  return `${info.count}${info.countIsMinimum ? "+" : ""}`;
}

function countText(info) {
  return `${shortCount(info)} rating${info.count === 1 ? "" : "s"}`;
}

// Reads like part of UNC's page: "4.6 (80)", or "4.6 Smith" in shared cells,
// where the column is too narrow for both.
function makePill(name, showName) {
  const pill = el("a", "rmp-pill");
  pill.target = "_blank";
  pill.rel = "noopener noreferrer";
  updatePill(pill, name, showName);
  // Chrome synthesizes mouse events before a tap. Opening early can put a
  // tall tooltip under the finger and redirect the click away from the link.
  const preview = event => {
    if (!event.sourceCapabilities?.firesTouchEvents && pill !== cardPill) showCard(pill, name);
    else if (pill === cardPill) clearTimeout(hideTimer);
  };
  pill.addEventListener("mouseenter", preview);
  pill.addEventListener("focus", preview);
  pill.addEventListener("mouseleave", hideCardSoon);
  pill.addEventListener("blur", hideCardSoon);
  pill.addEventListener("click", event => {
    if (event.pointerType !== "touch" || pill.classList.contains("rmp-none")) return;
    event.preventDefault();
    showCard(pill, name, true);
  });
  return pill;
}

function updatePill(pill, name, showName) {
  const info = RMPNames.find(index, name);
  // A background lookup for another instructor should leave this link alone.
  const signature = JSON.stringify(info);
  if (pillRatings.get(pill) === signature) return;
  pillRatings.set(pill, signature);
  RMPList.identify(pill, name, info);
  const lastName = name.split(" ").pop();
  pill.href = rmpUrl(name, info);
  pill.classList.toggle("rmp-none", !hasRating(info));
  pill.removeAttribute("title");
  pill.replaceChildren();
  queueLookup(name, info);
  if (!hasRating(info)) {
    pill.textContent = showName ? `– ${lastName}` : "No ratings";
    pill.title = `Search RateMyProfessors for ${name}`;
    pill.setAttribute("aria-label", `${name}: no ratings found. ${pill.title}`);
    if (cardPill === pill) hideCard();
    return;
  }

  const score = info.avgRating.toFixed(1);
  const hasCount = typeof info.count === "number";
  pill.append(el("b", `rmp-score rmp-${tier(info)}`, score));
  if (showName) pill.append(` ${lastName}`);
  else if (hasCount) pill.append(` (${shortCount(info)})`);
  pill.setAttribute("aria-label",
    `${name}: ${score} out of 5${hasCount ? `, ${countText(info)}` : ""}. Opens RateMyProfessors`);
  if (cardPill === pill) showCard(pill, name, touchPreview);
}

/* ---------- Details card (one, shared by all pills) ---------- */

let card = null;
let cardPill = null;
let cardCourse = "";
let touchPreview = false;
let hideTimer = 0;
let courseTimer;
let redrawCard;

function svg(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

// A ring split by how many 5s, 4s, 3s, 2s and 1s there are, clockwise from the
// top, with the score in the middle and the counts beside it.
function makeRing(score, spread) {
  const total = spread.reduce((sum, amount) => sum + amount, 0);
  const several = spread.filter(amount => amount > 0).length > 1;
  const ring = svg("svg", { viewBox: "4 4 104 104", width: 112, height: 112, "aria-hidden": true });
  const key = el("div", "rmp-key");
  let start = 0;
  for (let stars = 5; stars >= 1; stars--) {
    const amount = spread[stars - 1];
    const share = (amount / total) * 100;
    if (amount) {
      // pathLength makes the whole circle 100 long. The gap is left out of each part.
      ring.append(svg("circle", {
        class: `rmp-part rmp-stars-${stars}`, cx: 56, cy: 56, r: 42.5, pathLength: 100,
        "stroke-dasharray": several ? `${Math.max(share - 0.8, 0.4)} 100` : "none",
        "stroke-dashoffset": -start, transform: "rotate(-90 56 56)"
      }));
    }
    start += share;
    key.append(el("i", `rmp-stars-${stars}`), el("span", "", `${stars} star${stars > 1 ? "s" : ""}`),
      el("span", "rmp-amount", amount));
  }
  const text = svg("text", { class: "rmp-ring-score", x: 56, y: 65, "text-anchor": "middle" });
  text.textContent = score;
  ring.append(text);
  const chart = el("div", "rmp-chart");
  chart.append(ring, key);
  return chart;
}

function makeFact(value, label) {
  const fact = el("span");
  fact.append(el("b", "", value), ` ${label}`);
  return fact;
}

// One professor's ratings by course: looked up, or from courses.json if newer.
function coursesFor(id) {
  const looked = saved[`courses:${id}`];
  const bundled = courseData.professors[id];
  const checked = Date.parse(courseData.updated);
  if (bundled && !(looked?.checked > checked)) return { ...bundled, checked };
  return looked?.checked ? looked : null;
}

// "0.6 above the other 33 professors (3.3)"
function makeComparison(info, course, rating) {
  const others = RMP.othersRating(courseTotals, courseData.professors, info.id, course);
  if (rating.count < FEW_RATINGS || !(others?.count >= FEW_RATINGS)) return null;
  const average = others.avgRating.toFixed(1);
  // Subtract the rounded scores, so the numbers on the card add up.
  const difference = (rating.avgRating.toFixed(1) - average).toFixed(1);
  const who = others.professors === 1 ? "the other professor"
    : `the other ${others.professors} professors`;
  const line = el("div");
  if (Number(difference) === 0) {
    line.append(el("b", "", "Same"), ` as ${who} (${average})`);
  } else {
    const above = difference > 0;
    line.append(el("b", above ? "rmp-above" : "rmp-below",
      `${Math.abs(difference).toFixed(1)} ${above ? "above" : "below"}`), ` ${who} (${average})`);
  }
  return line;
}

// The professor's average in this course and how that compares. background.js
// looks up professors who aren't in courses.json.
function makeCourse(info, course) {
  const box = el("div", "rmp-course");
  const result = info.id && coursesFor(info.id);
  const paused = saved.lookup?.pausedUntil > Date.now();
  if (!result) {
    if (info.id && course) box.append(paused
      ? `${course} ratings unavailable. Lookups paused.` : `Checking ${course} ratings\u2026`);
    return box;
  }
  if (course) {
    const rating = RMP.courseRating(result.courses, course);
    const line = el("div", rating?.count >= FEW_RATINGS ? "" : "rmp-muted");
    if (rating) {
      line.append(el("b", "", `${course}: ${rating.avgRating.toFixed(1)}`),
        ` from ${countText(rating)}, `,
        el("span", "rmp-together", `${rating.difficulty.toFixed(1)} difficulty`));
    } else {
      line.append(`No ratings for ${course} yet`);
    }
    box.append(line);
    const gap = rating && RMPRanks.delta(info.avgRating, rating.avgRating);
    if (gap != null) {
      const change = el("div", "rmp-delta");
      change.append(el("b", gap > 0 ? "rmp-above" : "rmp-below",
        `${Math.abs(gap).toFixed(1)} ${gap > 0 ? "above" : "below"}`), " their overall rating");
      if (rating.count < FEW_RATINGS) change.classList.add("rmp-muted");
      box.append(change);
    }
    const comparison = rating && makeComparison(info, course, rating);
    if (comparison) box.append(comparison);
    if (result.checked <= Date.now() - COURSES_STALE_MS) {
      const date = new Date(result.checked).toLocaleDateString(undefined, { dateStyle: "medium" });
      box.append(el("div", "rmp-muted", `Saved ${date}${paused ? " · Updates paused" : ""}`));
    }
  }
  return box;
}

function queueCourses(id) {
  if (coursesFor(id)?.checked > Date.now() - COURSES_STALE_MS) return;
  // Leave the previous result readable until the worker has a replacement.
  chrome.storage.local.set({ [`courseRequest:${id}`]: { id } })
    .catch(err => console.warn("[RMP] Could not queue a lookup", err));
}

// Everything except avgRating is optional in ratings.json.
function fillCard(name, info) {
  const score = info.avgRating.toFixed(1);
  const hasSpread = Array.isArray(info.spread) && Math.max(...info.spread) > 0;
  const who = el("div");
  who.append(el("div", "rmp-card-name", name));
  if (info.department) who.append(el("div", "", info.department));
  if (typeof info.count === "number") who.append(el("div", "", countText(info)));
  const top = el("div", "rmp-card-top");
  if (!hasSpread) top.append(el("div", `rmp-card-score rmp-${tier(info)}`, score));
  top.append(who);
  card.replaceChildren(top);
  if (hasSpread) card.append(makeRing(score, info.spread));

  const facts = el("div", "rmp-facts");
  if (typeof info.wouldTakeAgain === "number" && info.wouldTakeAgain >= 0) {
    facts.append(makeFact(`${Math.round(info.wouldTakeAgain)}%`, "would take again"));
  }
  if (typeof info.difficulty === "number") {
    if (facts.childNodes.length) facts.append(", ");
    facts.append(makeFact(info.difficulty.toFixed(1), "difficulty"));
  }
  if (facts.childNodes.length) card.append(facts);
  if (Array.isArray(info.tags) && info.tags.length) {
    card.append(el("div", "rmp-card-tags", info.tags.slice(0, 3).join(", ")));
  }
}

function showCard(pill, name, touch = false) {
  const info = RMPNames.find(index, name);
  if (!hasRating(info)) return hideCard();
  clearTimeout(hideTimer);
  if (!card) {
    card = el("div", "rmp-card");
    card.tabIndex = -1;
    card.id = "rmp-card";
    card.dataset.rmp = "card";
    card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    card.addEventListener("mouseleave", hideCardSoon);
    card.addEventListener("click", event => {
      if (event.target.closest(".rmp-actions a, .rmp-actions button")) hideCard(true);
    });
    card.addEventListener("focusout", event => {
      if (!card.contains(event.relatedTarget)) hideCard();
    });
  }
  if (!card.isConnected) document.body.append(card);
  cardPill?.removeAttribute("aria-describedby");
  cardPill = pill;
  touchPreview = touch;
  card.setAttribute("role", touch ? "dialog" : "tooltip");
  if (touch) card.setAttribute("aria-label", name);
  else {
    card.removeAttribute("aria-label");
    pill.setAttribute("aria-describedby", card.id);
  }
  const course = RMPList.preview(pill);
  cardCourse = course;
  fillCard(name, info);
  const courseSlot = el("div");
  card.append(courseSlot);
  if (touch) {
    const actions = el("div", "rmp-actions");
    const link = el("a", "", info.id ? "View on RateMyProfessors" : "Search RateMyProfessors");
    link.href = pill.href;
    link.target = pill.target;
    link.rel = pill.rel;
    const close = el("button", "", "Close");
    close.type = "button";
    actions.append(link, close);
    card.append(actions);
  }
  redrawCard = () => {
    const courseBox = makeCourse(info, course);
    courseSlot.replaceChildren(...(courseBox.childNodes.length ? [courseBox] : []));
    placeCard(pill);
  };
  card.hidden = false;
  redrawCard();
  card.scrollTop = 0;
  if (touch) card.focus({ preventScroll: true });
  clearTimeout(courseTimer);
  if (info.id && course) courseTimer = setTimeout(queueCourses, HOVER_MS, info.id);
}

function placeCard(pill) {
  const p = pill.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  // Leave adjacent scores reachable when the window is wide enough.
  const column = pill.parentElement.getBoundingClientRect();
  const right = column.right + 6;
  const left = column.left - c.width - 6;
  const maxX = innerWidth - c.width - 8;
  const maxY = innerHeight - c.height - 8;
  const table = pill.closest("table")?.getBoundingClientRect();
  let x = p.left, y = p.top;
  if (table && table.right + 6 <= maxX && table.right - column.right < 120) x = table.right + 6;
  else if (right <= maxX) x = right;
  else if (left >= 8) x = left;
  else if (p.right + 6 <= maxX) x = p.right + 6;
  else if (p.left - c.width - 6 >= 8) x = p.left - c.width - 6;
  else y = p.bottom + 6 <= maxY ? p.bottom + 6 : p.top - c.height - 6;
  card.style.top = `${Math.max(8, Math.min(y, maxY))}px`;
  card.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
}

function hideCard(restoreFocus = false) {
  clearTimeout(hideTimer);
  clearTimeout(courseTimer);
  if (restoreFocus && touchPreview) cardPill.focus({ preventScroll: true });
  if (card) card.hidden = true;
  RMPList.endPreview(cardPill);
  cardPill?.removeAttribute("aria-describedby");
  cardPill = null;
  touchPreview = false;
  redrawCard = null;
}

function hideCardSoon() {
  if (touchPreview) return;
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideCard, 150);
}

/* ---------- Keeping the page up to date ---------- */

function apply(ratingsChanged = false) {
  const cells = findInstructors();

  // Remove ratings that no longer match their cell.
  for (const group of document.querySelectorAll("[data-rmp='group']")) {
    const names = cells.get(group.parentElement);
    // A cloned row can carry our markup without the link listeners or rating data.
    if (names && group.dataset.rmpNames === [...names].join("|") &&
        group.children.length === names.size && [...group.children].every(pill => pillRatings.has(pill))) {
      // Keep the focused link even if a refresh changes its score or profile.
      if (ratingsChanged) {
        [...names].forEach((name, i) => updatePill(group.children[i], name, names.size > 1));
      }
      cells.delete(group.parentElement);
    } else {
      group.parentElement.removeAttribute("data-rmp-cell");
      if (group.parentElement.hasAttribute("data-rmp-title")) {
        group.parentElement.removeAttribute("data-rmp-title");
        group.parentElement.removeAttribute("title");
      }
      group.remove();
    }
  }

  for (const [cell, names] of cells) {
    const group = el("div", "rmp-group");
    group.dataset.rmp = "group";
    group.dataset.rmpNames = [...names].join("|");
    names.forEach(n => group.append(makePill(n, names.size > 1)));
    // Opening RMP shouldn't also expand the class row.
    group.addEventListener("click", e => e.stopPropagation());
    cell.setAttribute("data-rmp-cell", "");
    if (!cell.matches("[title]") && !cell.querySelector("[title]")) {
      cell.title = [...names].join(", "); // the page truncates long names
      cell.setAttribute("data-rmp-title", "");
    }
    cell.append(group);
  }

  RMPList.refresh();
  if (cardPill && (!cardPill.isConnected || RMPList.courseOf(cardPill) !== cardCourse)) hideCard();
}

function scheduleApply() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    apply();
  }, 200);
}

async function start() {
  try {
    await Promise.all([loadRatings(), loadCourses()]);
  } catch (err) {
    console.error("[RMP] Could not load ratings. Is ratings.json valid JSON?", err);
    return;
  }
  apply();
  chrome.runtime.sendMessage("lookup").catch(() => {}); // resume unfinished lookups
  new MutationObserver(mutations => {
    const relevant = ({ target, attributeName }) => {
      const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      if (!element || element.closest("[data-rmp]")) return false;
      if (attributeName === "class" || attributeName === "style") {
        return element.matches("[data-rmp-cell],h1,h2,h3,h4,[role=heading]") ||
          element.querySelector("[data-rmp-cell]");
      }
      return true;
    };
    if (mutations.some(relevant)) scheduleApply();
  }).observe(document.documentElement, {
    childList: true, characterData: true, subtree: true,
    attributes: true, attributeFilter: ["title", "aria-label", "aria-hidden", "hidden", "class", "style"]
  });
  chrome.storage.onChanged.addListener(async changes => {
    let redraw = false;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key !== "lookup" && !key.startsWith("courses:")) continue;
      saved[key] = newValue;
      redraw ||= key !== "lookup" || !!newValue?.pausedUntil;
    }
    if (redraw && cardPill) redrawCard();
    if (!Object.keys(changes).some(key => /^(added|fresh):/.test(key))) return;
    await loadRatings();
    apply(true);
  });
  addEventListener("pointerdown", e => {
    if (touchPreview && !card.contains(e.target)) hideCard();
  }, true);
  addEventListener("scroll", e => {
    if (!cardPill || card.contains(e.target)) return;
    // Tabbing into an off-screen row scrolls it into view after focus fires.
    if (cardPill.matches(":focus-visible")) {
      const rect = cardPill.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth) {
        placeCard(cardPill);
        return;
      }
    }
    hideCard();
  }, { capture: true, passive: true });
  addEventListener("resize", () => {
    if (cardPill) placeCard(cardPill);
    scheduleApply();
  });
  addEventListener("keydown", e => {
    if (!cardPill) return;
    if (e.key === "Escape") hideCard(true);
    else if (e.target === cardPill && card.scrollHeight > card.clientHeight &&
        (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      card.scrollTop += e.key === "ArrowDown" ? 48 : -48;
    }
  });
}

start();
