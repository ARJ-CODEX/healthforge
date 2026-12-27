/* HealthForge unit tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const now = Date.now();
const entry = (type, extra, ts) => Core.normalizeEntry({ type, ts: ts ?? now, ...extra });

test("defaults: empty, local-only, no checkout configured", () => {
  const s = Core.defaultState();
  assert.deepEqual(s.entries, []);
  assert.equal(s.goals.waterMl, 2000);
  assert.equal(Core.SUPPORT_CONFIG.checkoutUrl, "");
  assert.equal(Core.SUPPORT_CONFIG.crypto.enabled, false);
  assert.match(Core.DISCLAIMER, /not a medical device/);
});

test("English numerals/dates forced en-US, Persian/Arabic digits normalized", () => {
  assert.equal(Core.normalizeDigits("۱۲۳٤٥٫٦"), "12345.6");
  assert.equal(Core.fmtNum(1234567.5, 1), "1,234,567.5");
  assert.match(Core.fmtDate(Date.UTC(2026, 0, 5, 12)), /Jan 5, 2026/);
  assert.match(Core.fmtTime(new Date(2026, 0, 5, 13, 5).getTime()), /1:05/);
});

test("entry validation accepts plausible, rejects typos and hostile shapes", () => {
  assert.equal(entry("water", { ml: 250 }).ml, 250);
  assert.equal(entry("water", { ml: 99999 }), null);
  assert.equal(entry("weight", { kg: "۷۵٫۵" }).kg, 75.5);
  assert.equal(entry("bp", { sys: 120, dia: 80 }).sys, 120);
  assert.equal(entry("bp", { sys: 80, dia: 120 }), null);
  assert.equal(entry("heart", { bpm: 500 }), null);
  assert.equal(entry("glucose", { mgdl: 95, context: "<script>" }).context, "other");
  assert.equal(entry("mood", { score: 9 }), null);
  assert.equal(Core.normalizeEntry(null), null);
  assert.equal(Core.normalizeEntry({ type: "water", ts: "x", ml: 1 }), null);
  assert.equal(Core.normalizeEntry({ type: "__proto__", ts: now }), null);
  const xss = entry("steps", { count: 100, activity: "<img onerror=alert(1)>" });
  assert.equal(xss.activity, "<img onerror=alert(1)>"); // stored as text, escaped at render
  assert.match(read("app.js"), /const esc =/);
});

test("BMI math and general ranges", () => {
  assert.ok(Math.abs(Core.bmi(70, 175) - 22.857) < 0.01);
  assert.equal(Core.bmi(70, null), null);
  assert.equal(Core.bmiCategory(17), "Below 18.5");
  assert.equal(Core.bmiCategory(22), "18.5 to 24.9");
  assert.equal(Core.bmiCategory(31), "30 or above");
});

test("unit conversions round-trip", () => {
  assert.ok(Math.abs(Core.lbToKg(Core.kgToLb(80)) - 80) < 1e-9);
  assert.ok(Math.abs(Core.ozToMl(Core.mlToOz(500)) - 500) < 1e-9);
});

test("normalizeState is hostile-safe: caps, dedupe, drops invalid", () => {
  const s = Core.normalizeState({
    profile: { heightCm: 9999 },
    goals: { waterMl: -5, steps: "abc", weightKg: 70 },
    settings: { units: "evil", reducedMotion: "yes" },
    entries: [
      { id: "a", type: "water", ts: now, ml: 250 },
      { id: "a", type: "water", ts: now, ml: 500 },
      { id: "b", type: "nope", ts: now },
      null, "junk", { type: "mood", ts: now, score: 4 }
    ],
    medications: [{ name: "  Vit D ", times: ["8:00", "08:00", "25:99", "20:00"] },
      { name: "" }, null]
  });
  assert.equal(s.profile.heightCm, null);
  assert.equal(s.goals.waterMl, 250);
  assert.equal(s.settings.units, "metric");
  assert.equal(s.settings.reducedMotion, false);
  assert.equal(s.entries.length, 2);
  assert.equal(s.medications.length, 1);
  assert.deepEqual(s.medications[0].times, ["08:00", "20:00"]);
  assert.equal({}.polluted, undefined);
});

test("backup export/import round-trip and hostile import refusal", () => {
  const s = Core.sampleState(now);
  const text = Core.exportBackup(s, now);
  const back = Core.parseBackup(text);
  assert.equal(back.ok, true);
  assert.equal(back.state.entries.length, s.entries.length);
  assert.equal(Core.parseBackup("not json").ok, false);
  assert.equal(Core.parseBackup(JSON.stringify({ kind: "other", version: 1 })).ok, false);
  assert.equal(Core.parseBackup("x".repeat(Core.LIMITS.importBytes + 1)).ok, false);
  const hostile = JSON.parse(text);
  hostile.entries.push({ type: "water", ts: now, ml: 1e12 },
    { type: "bp", ts: now, sys: 1, dia: 999 });
  const cleaned = Core.parseBackup(JSON.stringify(hostile));
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.dropped, 2);
});

test("daily series, totals, trend stats, moving average, streaks", () => {
  /* Sample data has no future records, so load it as of end of today. */
  const eod = new Date(now); eod.setHours(23, 59, 0, 0);
  const s = Core.sampleState(eod.getTime());
  const today = Core.dateKey(now);
  const totals = Core.dayTotals(s, today);
  assert.ok(totals.waterMl > 0 && totals.steps > 0 && totals.sleepH > 0);
  const series = Core.dailySeries(s, "weight", 30, today);
  assert.equal(series.length, 30);
  assert.ok(series.every((p) => p.value > 60 && p.value < 90));
  const stats = Core.trendStats(series);
  assert.equal(stats.n, 30);
  assert.ok(stats.change < 0, "sample weight trends down");
  assert.ok(stats.slopePerDay < 0);
  const ma = Core.movingAverage(series, 7);
  assert.equal(ma.length, 30);
  assert.ok(Core.streakDays(s, "water", today) >= 29);
  assert.equal(Core.goalProgress(1000, 2000), 0.5);
  assert.equal(Core.goalProgress(9999, 2000), 1);
  assert.deepEqual(Core.trendStats([]).n, 0);
});

test("medication schedule: due/upcoming/taken", () => {
  const s = Core.normalizeState({
    medications: [{ id: "m1", name: "Vit D", dose: "1 tablet", times: ["08:00", "20:00"] },
      { id: "m2", name: "Paused", times: ["09:00"], active: false }],
    entries: [{ type: "medtaken", ts: now, medId: "m1", name: "Vit D", slot: "08:00" }]
  });
  const at = new Date(now); at.setHours(12, 0, 0, 0);
  const sched = Core.medSchedule(s, Core.dateKey(now), at.getTime());
  assert.equal(sched.length, 2);
  assert.equal(sched[0].status, "taken");
  assert.equal(sched[1].status, "upcoming");
});

test("calendar matrix and entry dots", () => {
  const cells = Core.calendarMatrix(2026, 1); // Feb 2026, 28 days, starts Sunday
  assert.equal(cells.filter(Boolean).length, 28);
  assert.equal(cells.length % 7, 0);
  const s = Core.sampleState(now);
  assert.ok(Core.entryTypesByDay(s).size >= 29);
  assert.equal(Core.keyToTs("2026-02-30"), null);
  assert.equal(Core.addDaysKey("2026-01-31", 1), "2026-02-01");
});

test("sample data is labelled and complete", () => {
  const s = Core.sampleState(now);
  for (const t of ["water", "weight", "sleep", "steps", "heart", "bp", "glucose", "mood"]) {
    assert.ok(Core.entriesOf(s, t).length > 0, t);
  }
  assert.ok(s.entries.every((e) => e.note === "Sample data"));
});

test("static: English UI, CSP local-only, disclaimer, guide, no fake checkout", () => {
  const html = read("index.html"), app = read("app.js"), css = read("style.css");
  assert.match(html, /lang="en" dir="ltr"/);
  assert.match(html, /connect-src 'none'/);
  assert.match(app, /Not medical advice/);
  assert.match(app, /cancelAnimationFrame/);
  assert.match(app, /clearInterval/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(read("GUIDE.md"), /not a medical device/i);
  assert.match(read("LICENSE"), /A\.R\.J Proprietary License/);
  assert.doesNotMatch(app + html, /checkoutUrl:\s*"http|wallet.*0x[0-9a-f]{20}/i);
  // No non-English script in shipped UI code (digits handled via escapes in core)
  assert.doesNotMatch(app + html + read("guide.js"), /[\u0600-\u06FF]/);
});

test("strict numerics: hostile shapes cannot become values", () => {
  assert.equal(entry("steps", { count: [] }), null);
  assert.equal(entry("steps", { count: [5] }), null);
  assert.equal(entry("water", { ml: "0x10" }), null);
  assert.equal(entry("water", { ml: "1e3" }), null);
  assert.equal(entry("water", { ml: true }), null);
  assert.equal(entry("water", { ml: "250" }).ml, 250);
  assert.equal(entry("weight", { kg: "75.5" }).kg, 75.5);
  assert.equal(Core.normalizeEntry({ type: "water", ts: String(now), ml: 1 }), null);
  assert.equal(Core.normalizeState({ goals: { waterMl: [500], steps: "0x10" } }).goals.waterMl, 2000);
});

test("medtaken slot/name validation and fmtNum empties", () => {
  assert.equal(entry("medtaken", { name: "   ", slot: "08:00" }), null);
  // Slotless/invalid slot is derived from the entry time, never an
  // orphan "" slot that can never match a schedule (round-1 F17).
  const slotless = Core.normalizeEntry({ type: "medtaken",
    ts: new Date(2026, 0, 5, 8, 37).getTime(), name: "Vit D", slot: "99:99" });
  assert.equal(slotless.slot, "08:37");
  assert.equal(entry("medtaken", { name: " Vit D ", slot: "08:00" }).name, "Vit D");
  assert.equal(Core.fmtNum(null), "—");
  assert.equal(Core.fmtNum(""), "—");
  assert.equal(Core.fmtNum(0), "0");
});

test("dayRange/entriesOnDay and dailySeries guards", () => {
  const r = Core.dayRange("2026-03-08");
  assert.ok(r && r.end > r.start);
  assert.equal(Core.dayRange("2026-02-30"), null);
  assert.equal(Core.dayRange("junk"), null);
  const eod = new Date(now); eod.setHours(23, 59, 0, 0);
  const s = Core.sampleState(eod.getTime());
  const today = Core.dateKey(now);
  assert.ok(Core.entriesOnDay(s, today).length > 0);
  assert.ok(Core.entriesOnDay(s, today).every((e) => Core.dateKey(e.ts) === today));
  assert.deepEqual(Core.dailySeries(s, "evil", 30), []);
  assert.equal(Core.dailySeries(s, "weight", 99999).length, 366);
  assert.equal(Core.dailySeries(s, "weight", 0).length, 1);
  const totals = Core.dayTotals(s, today);
  assert.equal(totals.count, Core.entriesOnDay(s, today).length);
});

test("backup dropped counts include medications", () => {
  const back = Core.parseBackup(JSON.stringify({ kind: "healthforge-backup", version: 1,
    entries: [{ type: "water", ts: now, ml: 1 }, { type: "nope", ts: now }],
    medications: [{ name: "A", times: ["08:00"] }, { name: "" }, null] }));
  assert.equal(back.ok, true);
  assert.equal(back.dropped, 1);
  assert.equal(back.droppedMeds, 2);
});

test("static: native export bridge, focus trap, log cap, save honesty", () => {
  const app = read("app.js");
  const java = read("android/src/com/arj/healthforge/MainActivity.java");
  assert.match(app, /HealthForgeNative/);
  assert.match(app, /__healthforgeSaved/);
  assert.match(java, /ACTION_CREATE_DOCUMENT/);
  assert.match(java, /removeJavascriptInterface/);
  assert.match(java, /executor\.shutdownNow/);
  assert.match(app, /Focus trap/);
  assert.match(app, /logLimit = 150/);
  assert.match(app, /Import refused: this backup is too large/);
  assert.match(app, /aria-current/);
  assert.match(read("android/AndroidManifest.xml"), /POST_NOTIFICATIONS/);
  assert.doesNotMatch(read("android/AndroidManifest.xml"), /INTERNET/);
});
