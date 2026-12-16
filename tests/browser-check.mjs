/* HealthForge browser smoke test by A.R.J.
   Headless Chromium: empty state, sample data, drawer, add entry, trends
   chart, calendar, medications, guide, overflow, console errors. */
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire("/home/hatch/workspace/app-audit/tools/package.json");
const { chromium } = require("playwright-core");
const exeDir = fs.readdirSync(process.env.HOME + "/.cache/ms-playwright")
  .filter((d) => d.startsWith("chromium_headless_shell")).sort().pop();
const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/${exeDir}/chrome-headless-shell-linux64/chrome-headless-shell`,
  args: ["--no-sandbox"]
});
const errors = [];
const root = "/home/hatch/workspace/healthforge";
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
  await page.goto("file://" + root + "/index.html", { waitUntil: "load" });
  await page.waitForTimeout(500);
  assert.match(await page.textContent("body"), /Welcome to HealthForge/);
  assert.match(await page.textContent("body"), /Not medical advice/);
  await noOverflow("today-empty");
  await page.screenshot({ path: root + "/docs/screenshot-empty.png" });

  // Hamburger drawer: open, navigate to Trends, back closes views cleanly
  await page.click("#menuBtn");
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "false");
  assert.match(await page.textContent("#drawerNav"), /Medications/);
  await page.screenshot({ path: root + "/docs/screenshot-drawer.png" });
  await page.click('[data-drawer="today"]');
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "true");

  // Load sample data, dashboard rings + English numerals under fa-IR
  await page.click("#sampleBtn");
  await page.waitForTimeout(700);
  const body = await page.textContent("body");
  assert.match(body, /BMI \d+\.\d/);
  assert.doesNotMatch(body, /[\u06F0-\u06F9\u0660-\u0669]/, "no Persian/Arabic digits");
  await noOverflow("today-sample");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(3400); // let toast clear for evidence shot
  await page.screenshot({ path: root + "/docs/screenshot-today.png" });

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
  await noOverflow("trends");
  await page.screenshot({ path: root + "/docs/screenshot-trends.png" });

  // Calendar + log
  await page.click('[data-tab="calendar"]');
  await page.waitForTimeout(500);
  assert.ok(await page.$(".cal-day.today"), "today highlighted");
  await noOverflow("calendar");
  await page.screenshot({ path: root + "/docs/screenshot-calendar.png" });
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
  await page.screenshot({ path: root + "/docs/screenshot-medications.png" });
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
  assert.match(await page.textContent("#sheetBody"), /No checkout is configured/);
  await page.click("#sheetClose");
  await page.waitForTimeout(400);
  await noOverflow("more");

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
  await page.screenshot({ path: root + "/docs/screenshot-small.png" });

  assert.deepEqual(errors, [], "console/page errors: " + errors.join(" | "));
  console.log("BROWSER OK: drawer, sample, add/invalid entry, chart pixels=" +
    painted + ", calendar, log, meds, guide, about, persistence, overflow, fa-IR numerals");
} finally {
  await browser.close();
}
