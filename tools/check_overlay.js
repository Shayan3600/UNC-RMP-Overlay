// Optional offline browser checks. Requires Playwright and Chromium.
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

async function preview(browser, width, height, touch = false) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route(/^https?:/, route => route.fulfill({ body: "Offline test" }));
  await page.goto(pathToFileURL(require.resolve("../test/mock.html")).href);
  // Display just the relevant UNC layout at the top, as on a single results page.
  await page.evaluate(narrow => {
    const layout = document.querySelector(narrow ? "#narrow" : "#wide");
    layout.classList.remove("wide");
    document.body.replaceChildren(document.querySelector("h2"), layout);
    document.body.style.margin = "12px";
    layout.style.maxWidth = "100%";
    layout.style.boxSizing = "border-box";
  }, touch);
  const first = page.locator(".rmp-pill").first();
  await first.waitFor();
  const card = page.locator("#rmp-card");
  return { page, first, card, errors };
}

async function desktop(browser) {
  const { page, first, card, errors } = await preview(browser, 1440, 900);
  assert.equal(await page.locator(".rmp-pill").count(), 8);
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").innerText(), "Rank professors");
  await page.keyboard.press("Tab"); // Instructor column header
  await page.keyboard.press("Tab");
  await card.waitFor();
  assert.match(await card.innerText(), /TEST 101: 4.1 from 10 ratings/);
  assert.match(await card.innerText(), /0.6 above the other professor/);
  assert.match(await card.innerText(), /0.5 below their overall rating/);
  const column = await page.locator(".rmp-group").first().boundingBox();
  assert.ok((await card.boundingBox()).x >= column.x + column.width);
  await page.evaluate(() => chrome.storage.local.set({
    "fresh:greta highmark": { ...mockRatings["greta highmark"], difficulty: 4.9,
      checked: RMP.today(), updated: RMP.today(), spread: [0, 0, 0, 32, 48] }
  }));
  assert.match(await card.innerText(), /4.9 difficulty/);
  assert.equal(await card.locator(".rmp-amount").first().innerText(), "48");
  assert.ok(await first.evaluate(node => node === document.activeElement));
  await page.evaluate(() => {
    mockRatings["greta highmark"].id = 2;
    return chrome.storage.local.set({ "fresh:greta highmark": { id: 1, updated: RMP.today() } });
  });
  assert.match(await first.getAttribute("href"), /\/professor\/2$/);
  assert.match(await card.innerText(), /TEST 101: 3.5/);
  assert.ok(await first.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Escape");
  assert.ok(await card.isHidden());
  await page.keyboard.press("Tab");
  assert.match(await card.innerText(), /Milo/);
  await first.hover();
  assert.match(await card.innerText(), /Greta/);
  const opened = page.waitForEvent("popup");
  await first.click();
  assert.match((await opened).url(), /\/professor\/2$/);
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function cache(browser) {
  const { page, first, card, errors } = await preview(browser, 568, 320);
  await page.evaluate(async () => {
    mockCourses.professors = {};
    await loadCourses();
    // A malformed optional bundle must not break the rating or local cache.
    delete mockCourses.professors;
    await loadCourses();
    await chrome.storage.local.set({
      "courses:1": { id: 1, checked: Date.now() - 31 * 86400000, courses: { "TEST 101": [10, 41, 29] } }
    });
  });
  await first.focus();
  await page.waitForFunction(() => mockStorage["courseRequest:1"]);
  await page.evaluate(() => chrome.storage.local.set({ lookup: { pausedUntil: Date.now() + 3600000 } }));
  assert.match(await card.innerText(), /TEST 101: 4.1/);
  assert.match(await card.innerText(), /Updates paused/);
  const box = await card.boundingBox();
  assert.ok(box.y >= 8 && box.y + box.height <= 312);
  await page.evaluate(() => chrome.storage.local.set({
    "courses:1": { id: 1, checked: Date.now(), courses: { "TEST 101": [12, 48, 36] } }
  }));
  assert.match(await card.innerText(), /TEST 101: 4.0/);
  assert.doesNotMatch(await card.innerText(), /Updates paused/);
  await page.setViewportSize({ width: 320, height: 220 });
  await page.keyboard.press("ArrowDown");
  assert.ok(await card.evaluate(node => node.scrollTop > 0));
  assert.ok(await card.isVisible());
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function touch(browser) {
  const { page, first, card, errors } = await preview(browser, 390, 844, true);
  await first.tap();
  await card.getByRole("button", { name: "Close" }).tap();
  assert.ok(await card.isHidden());
  assert.ok(await first.evaluate(node => node === document.activeElement));
  assert.equal(page.context().pages().length, 1);
  await first.tap();
  await page.locator("h2").tap();
  assert.ok(await card.isHidden());
  await first.tap();
  const opened = page.waitForEvent("popup");
  await card.getByRole("link").tap();
  assert.match((await opened).url(), /\/professor\/1$/);
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function reflow(browser) {
  const { page, first, card, errors } = await preview(browser, 320, 720, true);
  await page.addStyleTag({ content: `
    .rmp-card, .rmp-card-name, .rmp-actions button { font-size: 26px; line-height: 1.35; }
  ` });
  await first.tap();
  await card.getByRole("button", { name: "Close" }).waitFor();
  assert.ok(await card.evaluate(node => node.scrollWidth === node.clientWidth));
  await card.getByRole("button", { name: "Close" }).tap();
  assert.ok(await card.isHidden());
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function keyboardScroll(browser) {
  const { page, first, card, errors } = await preview(browser, 1440, 480);
  await page.locator("table").evaluate(node => { node.style.marginTop = "900px"; });
  await page.locator("th button").focus();
  await page.evaluate(() => scrollTo(0, 0));
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => scrollY > 0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await first.evaluate(node => node === document.activeElement));
  assert.ok(await card.isVisible());
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function shortlist(browser) {
  const page = await browser.newPage({ viewport: { width: 1120, height: 850 }, hasTouch: true });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.context().route(/^https?:/, route => {
    errors.push("Unexpected request");
    return route.abort();
  });
  await page.goto(pathToFileURL(require.resolve("../test/search.html")).href);
  const econ = page.locator("#econ"), stat = page.locator("#stat");
  const button = econ.locator(".rmp-rank-trigger");
  const panel = page.locator(".rmp-shortlist");
  const choices = panel.locator(".rmp-rank-item");
  const pills = econ.locator(".wide .rmp-pill");
  const marked = page.locator("[data-rmp-match]");
  const positions = () => econ.locator("tr").evaluateAll(trs => trs.map(tr => tr.offsetTop));
  await button.waitFor();
  const before = await positions();
  await button.focus();
  await page.keyboard.press("Enter");
  await panel.waitFor();
  assert.equal(await choices.count(), 3);
  assert.match(await choices.first().innerText(), /Maya Chen/);
  assert.equal(await choices.first().locator(".rmp-open").count(), 1);
  assert.match(await choices.first().locator(".rmp-open").locator("..").innerText(), /004/);
  assert.equal(await choices.locator(".rmp-open").count(), 2);
  assert.equal(await choices.first().locator(".rmp-best-open").count(), 1);
  assert.equal(await choices.filter({ hasText: "Alex" }).count(), 0);
  await page.keyboard.press("ArrowDown");
  assert.match(await page.locator(":focus").innerText(), /Nora/);
  await page.keyboard.press("Escape");
  assert.ok(await button.evaluate(node => node === document.activeElement));
  await button.click();
  await choices.first().click();
  assert.equal(await marked.count(), 2);
  assert.equal(await stat.locator("[data-rmp-match]").count(), 0);
  assert.deepEqual(await positions(), before);
  await button.click();
  assert.equal(await marked.count(), 0);
  await econ.locator(".wide [aria-hidden=false]").nth(1).hover();
  assert.equal(await marked.count(), 2);
  assert.ok(await page.locator("#rmp-card").isHidden());
  await pills.nth(1).hover();
  assert.equal(await marked.count(), 2);
  assert.match(await page.locator(".rmp-delta").innerText(), /0.6 below their overall/);
  await pills.first().hover();
  assert.equal(await marked.count(), 0);
  assert.match(await page.locator(".rmp-delta").innerText(), /0.5 above their overall/);
  await pills.nth(2).hover();
  assert.equal(await page.locator(".rmp-delta").count(), 0);
  await page.keyboard.press("Escape");
  await stat.locator(".rmp-rank-trigger").click();
  assert.equal(await choices.count(), 2);
  assert.equal(await choices.first().locator(".rmp-open").count(), 0);
  assert.match(await choices.filter({ hasText: "Top open option" }).innerText(), /Nora/);
  await page.locator(".demo").click();
  assert.ok(await panel.isHidden());
  await button.click();
  await econ.locator("tbody tr").nth(3).locator("td").last().evaluate(td => {
    td.textContent = "Waitlist";
  });
  await panel.waitFor({ state: "hidden" });
  await button.click();
  assert.match(await choices.filter({ hasText: "Top open option" }).innerText(), /Evan/);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 650 });
  await page.waitForFunction(() => document.querySelector("#econ .narrow dd .rmp-pill")?.offsetWidth > 0);
  await button.tap();
  await panel.waitFor();
  await page.waitForFunction(() => document.querySelector("#econ .rmp-rank-trigger")?.isConnected &&
    document.querySelector(".rmp-rank-item .rmp-best-open"));
  const box = await panel.boundingBox();
  assert.ok(box.x >= 8 && box.x + box.width <= 312 && box.y >= 8 && box.y + box.height <= 642);
  assert.equal(await choices.count(), 3);
  await choices.first().tap();
  assert.equal(await econ.locator(".narrow [data-rmp-match]").count(), 2);
  await button.tap();
  await econ.locator("dl").evaluateAll(nodes => nodes.slice(1).forEach(node => node.remove()));
  await button.waitFor({ state: "detached" });
  assert.equal(await marked.count(), 0);
  // An unrecognized title in a sibling section must not extend the previous list.
  await stat.locator("h2").evaluate(node => { node.textContent = "Unlabeled results"; });
  await stat.locator(".rmp-rank-trigger").waitFor({ state: "detached" });
  assert.equal(await page.locator(".rmp-rank-trigger").count(), 0);
  await stat.locator("h2").evaluate(node => { node.textContent = "STOR 155: Statistics"; });
  const other = stat.locator(".rmp-rank-trigger");
  await other.waitFor();
  await other.tap();
  const section = stat.locator("dl").first();
  await section.evaluate(dl => { dl.style.visibility = "hidden"; });
  await other.waitFor({ state: "detached" });
  assert.ok(await panel.isHidden());
  await section.evaluate(dl => { dl.style.visibility = "visible"; });
  await other.waitFor();
  await stat.locator(".narrow").evaluate(node => {
    const dl = document.createElement("dl");
    for (const old of node.querySelectorAll("dl")) {
      for (const field of old.children) {
        if (/^(Instructor|Status)/.test(field.textContent)) dl.append(field.cloneNode(true));
      }
    }
    node.replaceChildren(dl);
  });
  await page.waitForFunction(() => pillRatings.has(document.querySelector("#stat .narrow .rmp-pill")));
  await other.tap();
  assert.equal(await choices.locator(".rmp-open").count(), 0);
  assert.ok(await panel.isVisible());
  await page.keyboard.press("Escape");
  await stat.locator(".narrow .rmp-pill").first().focus();
  await page.locator("#rmp-card").waitFor();
  assert.match(await page.locator("#rmp-card").innerText(), /STOR 155/);
  assert.deepEqual(errors, []);
  await page.context().close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    for (const check of [desktop, cache, touch, reflow, keyboardScroll, shortlist]) {
      await check(browser);
      console.log(`${check.name} passed`);
    }
  } finally {
    await browser.close();
  }
})();
