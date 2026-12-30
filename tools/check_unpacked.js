// Load the actual MV3 build into a temporary, offline browser profile.
// Uses fictional search markup and ratings, never an authenticated session.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");

(async () => {
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
      "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(6000);
    await context.setOffline(true);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const fixture = fs.readFileSync(path.join(root, "test/search.html"), "utf8");
    // No mock extension APIs, styles or content scripts in the served page.
    const html = fixture.split("  window.chrome =")[0].replace(/<link[^>]+>/, "") + "</script></html>";
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await context.route(/^https?:/, route => route.fulfill({ contentType: "text/html", body: html }));
    await page.setContent(html);
    const data = await page.evaluate(() => ({ ratings, courses }));
    await worker.evaluate(async ({ ratings, courses }) => {
      const input = { lookup: { pausedUntil: Date.now() + 3600000, error: "Test" } };
      for (const [name, info] of Object.entries(ratings)) {
        input["added:" + name] = { name, ...info, updated: new Date().toISOString() };
        input["courses:" + info.id] = { id: info.id, checked: Date.now(), ...courses.professors[info.id] };
      }
      await chrome.storage.local.set(input);
    }, data);
    for (const host of ["pa.cc.unc.edu", "cs.cc.unc.edu"]) {
      await page.goto("https://" + host + "/mock");
      const button = page.locator("#econ .rmp-rank-trigger");
      await button.click();
      const top = page.locator(".rmp-rank-item").first();
      assert.match(await top.innerText(), /Maya Chen/);
      assert.equal(await top.locator(".rmp-open").count(), 1);
      assert.equal(await top.locator(".rmp-best-open").count(), 1);
      await top.click();
      assert.equal(await page.locator("[data-rmp-match]").count(), 2);
      await button.click();
      await page.locator("#econ .wide .rmp-pill").nth(1).focus();
      assert.match(await page.locator(".rmp-delta").innerText(), /0.6 below/);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-rmp-match]").count(), 0);
      assert.deepEqual(errors, []);
      console.log("Unpacked extension passed on intercepted " + host);
    }
  } finally {
    await context.close();
  }
})();
