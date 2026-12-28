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
  await page.keyboard.press("Tab"); // Instructor column header
  await page.keyboard.press("Tab");
  await card.waitFor();
  assert.match(await card.innerText(), /TEST 101: 4.1 from 10 ratings/);
  assert.match(await card.innerText(), /0.6 above the other professor/);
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

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    for (const check of [desktop, cache, touch, reflow, keyboardScroll]) {
      await check(browser);
      console.log(`${check.name} passed`);
    }
  } finally {
    await browser.close();
  }
})();
