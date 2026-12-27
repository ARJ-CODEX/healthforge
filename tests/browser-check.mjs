/* HealthForge browser smoke test by A.R.J.
   Headless Chromium: empty state, sample data, drawer, add entry, trends
   chart, calendar, medications, guide, overflow, console errors.
   Portable: paths resolve relative to this file; override with
   PLAYWRIGHT_CORE_PATH (module or package.json) and CHROMIUM_PATH.
   Screenshots are written only with HF_SCREENSHOTS=1, so a plain run
   never mutates the repository. */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function loadPlaywrightCore() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    path.join(root, "package.json"),
    path.join(root, "..", "app-audit", "tools", "package.json")
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const req = createRequire(
        candidate.endsWith(".json") ? candidate : candidate + "/package.json");
      return req("playwright-core");
    } catch { /* try the next location */ }
  }
  throw new Error("playwright-core not found; set PLAYWRIGHT_CORE_PATH");
}
function chromiumExecutable() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = path.join(process.env.HOME || "", ".cache", "ms-playwright");
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache)
      .filter((d) => d.startsWith("chromium")).sort().reverse();
    for (const dir of dirs) {
      for (const rel of ["chrome-headless-shell-linux64/chrome-headless-shell",
                         "chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const exe = path.join(cache, dir, rel);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return undefined; /* let playwright-core use its own registry */
}
const { chromium } = loadPlaywrightCore();
const browser = await chromium.launch({
  executablePath: chromiumExecutable(),
  args: ["--no-sandbox"]
});
const errors = [];
const shot = async (page, name) => {
  if (process.env.HF_SCREENSHOTS === "1") {
    await page.screenshot({ path: path.join(root, "docs", name) });
  }
};
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    locale: "fa-IR" }); // Persian locale: numerals must stay English
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  page.on("dialog", (d) => d.accept());
  const noOverflow = async (label) => {
    const over = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 1, label + " horizontal overflow " + over + "px");
  };
  await page.goto("file://" + path.join(root, "index.html"), { waitUntil: "load" });
  await page.waitForTimeout(500);
  assert.match(await page.textContent("body"), /Welcome to HealthForge/);
  assert.match(await page.textContent("body"), /Not medical advice/);
  await noOverflow("today-empty");
  await shot(page, "screenshot-empty.png");

  // Hamburger drawer: open, navigate to Trends, back closes views cleanly
  await page.click("#menuBtn");
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "false");
  assert.match(await page.textContent("#drawerNav"), /Medications/);
  await shot(page, "screenshot-drawer.png");
  await page.click('[data-drawer="today"]');
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "true");

  // Load sample data, dashboard rings + English numerals under fa-IR
  await page.click("#sampleBtn");
  await page.waitForTimeout(700);
  const body = await page.textContent("body");
  assert.match(body, /Set height in More/, "sample load writes no fake height, so no fake BMI");
  assert.match(body, /Sample data is loaded/, "dashboard labels sample data");
  assert.doesNotMatch(body, /[\u06F0-\u06F9\u0660-\u0669]/, "no Persian/Arabic digits");
  await noOverflow("today-sample");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(3400); // let toast clear for evidence shot
  await shot(page, "screenshot-today.png");

  // Quick water + mood
  await page.click('[data-water="250"]');
  await page.waitForTimeout(300);
  await page.click('[data-mood="5"]');
  await page.waitForTimeout(300);

  // Add a blood-pressure entry through the sheet form (Persian digits typed)
  await page.click("#quickAddBtn");
  await page.waitForTimeout(400);
  await page.click('#sheetBody [data-add="bp"]');
  await page.waitForTimeout(400);
  await page.fill("#fSys", "۱۲۱");
  await page.fill("#fDia", "79");
  await page.click('#addForm button[type="submit"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("body"), /121\/79 mmHg/);

  // Invalid entry is refused with an error, sheet stays open
  await page.click('[data-add="bp"] >> nth=0');
  await page.waitForTimeout(400);
  await page.fill("#fSys", "80");
  await page.fill("#fDia", "120");
  await page.click('#addForm button[type="submit"]');
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#formError"), /check the values/);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);
  // Dirty-form guard: closing must ask Discard/Keep editing first.
  assert.match(await page.textContent(".arj-back-dialog"),
    /Discard unsaved changes/);
  await page.click('.arj-back-dialog button:has-text("Discard")');
  await page.waitForTimeout(400);

  // Trends chart actually paints
  await page.click('[data-tab="trends"]');
  await page.waitForTimeout(1200);
  const painted = await page.evaluate(() => {
    const c = document.querySelector("#trendChart");
    if (!c) return 0;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 16) if (d[i] > 0) n++;
    return n;
  });
  assert.ok(painted > 500, "chart painted pixels " + painted);
  await page.click('[data-metric="steps"]');
  await page.waitForTimeout(1100);
  assert.match(await page.textContent("#view-trends"), /Patterns in your log/);
  assert.match(await page.textContent("#view-trends"), /paired days/);
  await noOverflow("trends");
  await shot(page, "screenshot-trends.png");

  // Calendar + log
  await page.click('[data-tab="calendar"]');
  await page.waitForTimeout(500);
  assert.ok(await page.$(".cal-day.today"), "today highlighted");
  await noOverflow("calendar");
  await shot(page, "screenshot-calendar.png");
  await page.click('[data-tab="log"]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#view-log"), /entries stored/);
  await noOverflow("log");

  // More -> medications sheet, mark a slot taken if present
  await page.click('[data-tab="more"]');
  await page.waitForTimeout(400);
  await page.click('[data-more="meds"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#sheetBody"), /Reminder limits/);
  assert.match(await page.textContent("#sheetBody"), /Adherence, last 30 days/);
  assert.match(await page.textContent("#sheetBody"), /Sample medication is excluded from adherence/);
  assert.match(await page.textContent("#sheetBody"), /Supply:/);
  await shot(page, "screenshot-medications.png");
  // Refill with Persian digits: supply 24 + 6 = 30
  await page.click("[data-refill]");
  await page.waitForTimeout(400);
  await page.fill("#rAmount", "۶");
  await page.click('#refillForm button[type="submit"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#sheetBody"), /30 left/);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);

  // Custom metric: create (Persian digits for range), log a reading
  await page.click('[data-more="custom"]');
  await page.waitForTimeout(400);
  await page.fill("#cmName", "Temperature");
  await page.fill("#cmUnit", "°C");
  await page.fill("#cmMin", "۳۴");
  await page.fill("#cmMax", "43");
  await page.click('#cmForm button[type="submit"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#sheetBody"), /Temperature/);
  await page.click("[data-add-custom]");
  await page.waitForTimeout(400);
  await page.fill("#fCustom", "36.6");
  await page.click('#addForm button[type="submit"]');
  await page.waitForTimeout(500);

  // Clinician report preview + CSV download (real blob path)
  await page.click('[data-more="report"]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#sheetBody"), /Print \/ Save PDF/);
  await page.click("#repPreviewBtn");
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#repPreview"), /Medication adherence/);
  assert.match(await page.textContent("#repPreview"), /Temperature/);
  await noOverflow("report");
  /* fresh7 N1: native print is async -- page stays responsive, no
     opening toast before shell confirmation, print area survives
     sheet close while rendering, cleared on shell 'done'. */
  await page.evaluate(() => {
    window.__printCalls = [];
    window.HealthForgeNative = { printReport(name) {
      window.__printCalls.push(name); } };
  });
  await page.click("#repPrintBtn");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__printCalls.length), 1);
  assert.equal(await page.evaluate(() =>
    document.querySelector("#repPrintBtn").disabled), true);
  assert.doesNotMatch(await page.textContent("#toast"),
    /Opening the system print screen/);
  assert.ok((await page.evaluate(() =>
    document.querySelector("#printReport").innerHTML.length)) > 100);
  await page.evaluate(() => window.__healthforgePrint("started"));
  await page.waitForTimeout(200);
  assert.match(await page.textContent("#toast"),
    /Opening the system print screen/);
  await page.click("#sheetClose");
  await page.waitForTimeout(300);
  assert.ok((await page.evaluate(() =>
    document.querySelector("#printReport").innerHTML.length)) > 100,
    "print area kept while job rendering");
  await page.evaluate(() => window.__healthforgePrint("done"));
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() =>
    document.querySelector("#printReport").innerHTML), "");
  assert.equal(await page.evaluate(() =>
    document.body.classList.contains("printing-report")), false);
  await page.evaluate(() => { delete window.HealthForgeNative; });
  await page.click('[data-more="report"]');
  await page.waitForTimeout(400);
  const downloadPromise = page.waitForEvent("download", { timeout: 8000 });
  await page.click("#repCsvBtn");
  const download = await downloadPromise;
  const csvPath = await download.path();
  const csvText = fs.readFileSync(csvPath, "utf8");
  assert.match(csvText, /date,time,type,metric,value,unit,details,note/);
  assert.match(csvText, /Temperature,36\.6/);
  await page.waitForTimeout(400);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);

  // Guide + About/Pro (no fake checkout)
  await page.click('[data-more="guide"]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#sheetBody"), /not medical advice/i);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);
  await page.click('[data-more="about"]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#sheetBody"), /No Pro checkout is configured/);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);
  await noOverflow("more");

  // Removing sample data keeps the user's own entries (the BP reading
  // added above) and removes the sample medication.
  await page.click('[data-more="backup"]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#sheetBody"), /Remove sample data/);
  await page.click("#removeSampleBtn");
  await page.waitForTimeout(500);
  await page.click('[data-tab="today"]');
  await page.waitForTimeout(400);
  const afterRemove = await page.textContent("#view-today");
  assert.match(afterRemove, /121\/79 mmHg/, "own entry survives sample removal");
  assert.doesNotMatch(afterRemove, /Sample vitamin/, "sample medication removed");
  await page.click('[data-tab="log"]');
  await page.waitForTimeout(400);
  assert.doesNotMatch(await page.textContent("#view-log"), /Sample data/,
    "sample entries removed from log");
  await page.click('[data-tab="today"]');
  await page.waitForTimeout(400);

  // Persistence across reload
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(600);
  await page.click('[data-tab="today"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("body"), /121\/79|BMI/);

  // Small viewport overflow
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(400);
  await noOverflow("today-320");
  await page.click('[data-tab="more"]');
  await page.waitForTimeout(400);
  await page.click('[data-more="report"]');
  await page.waitForTimeout(400);
  await page.click("#repPreviewBtn");
  await page.waitForTimeout(500);
  await noOverflow("report-320");
  const sheetScroll = await page.evaluate(() => {
    const el = document.querySelector("#sheet");
    return el.scrollHeight > el.clientHeight;
  });
  assert.ok(sheetScroll, "report sheet scrolls vertically at 320px");
  await page.click("#sheetClose");
  await page.waitForTimeout(400);
  await shot(page, "screenshot-small.png");

  // Corrupt saved data: notice + recovery, never silent empty start
  await page.evaluate(() => localStorage.setItem("healthforge.v1", "{broken json"));
  await page.reload(); await page.waitForTimeout(600);
  assert.match(await page.textContent("body"), /Saved data could not be read/);
  assert.match(await page.textContent("body"), /Save unreadable copy/);
  assert.match(await page.textContent("body"), /Import backup/);
  await noOverflow("corrupt-banner");
  // Recovery buttons must work on every tab, not only Today: all five
  // views stay in the DOM and first-match binding left 4/5 dead.
  for (const t of ["log", "trends", "calendar", "more"]) {
    await page.click(`[data-tab="${t}"]`);
    await page.waitForTimeout(300);
    assert.ok(await page.isVisible(`#view-${t} [data-corrupt-discard]`),
      "corrupt banner visible on " + t);
  }
  await page.click('#view-more [data-corrupt-discard]');
  await page.waitForTimeout(400);
  assert.doesNotMatch(await page.textContent("body"), /Saved data could not be read/);
  // Discard is durable: main key cleared too, banner stays gone on reload
  const keysAfterDiscard = await page.evaluate(() => [
    localStorage.getItem("healthforge.v1"),
    localStorage.getItem("healthforge.v1.corrupt")]);
  assert.deepEqual(keysAfterDiscard, [null, null]);
  await page.reload(); await page.waitForTimeout(600);
  assert.doesNotMatch(await page.textContent("body"), /Saved data could not be read/);

  assert.deepEqual(errors, [], "console/page errors: " + errors.join(" | "));
  console.log("BROWSER OK: drawer, sample add/remove, add/invalid entry, chart pixels=" +
    painted + ", calendar, log, meds+adherence+refill, custom metric, " +
    "report preview+CSV, insights, guide, about, persistence, overflow, fa-IR numerals");
} finally {
  await browser.close();
}
