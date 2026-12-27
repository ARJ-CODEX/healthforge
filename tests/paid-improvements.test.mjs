/* Paid-tier improvements made free: clinician report/CSV, refill +
   adherence + missed doses, correlation insights, custom metrics.
   Standards: ISTQB boundary/equivalence/decision cases, property-style
   seeded fuzz for hostile state, contract round-trip for backup/CSV,
   OWASP-style formula-injection and XSS escaping checks, measured
   performance budget at the 20,000-entry cap, privacy no-network scan.
   Real phone / real print-to-PDF: NOT TESTED here (reported privately). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const DAY = 86400000;
const at = (base, daysAgo, h = 8, m = 0) => {
  const d = new Date(base - daysAgo * DAY); d.setHours(h, m, 0, 0); return d.getTime();
};
function stateWith(entries, medications = [], customMetrics = []) {
  return Core.normalizeState({ entries, medications, customMetrics,
    profile: { heightCm: 172 } });
}

/* ---------- custom metrics: boundary + hostile ---------- */
test("custom metric definition boundaries", () => {
  const ok = Core.normalizeCustomMetric({ name: "Temp", unit: "°C", min: 34, max: 43 });
  assert.ok(ok);
  for (const bad of [
    { name: "", unit: "x", min: 0, max: 1 },
    { name: "x", unit: "", min: 0, max: 1 },
    { name: "x", unit: "u", min: 5, max: 5 },
    { name: "x", unit: "u", min: 6, max: 5 },
    { name: "x", unit: "u", min: "1e3", max: 5 },
    { name: "x", unit: "u", min: [0], max: 5 },
    { name: "x", unit: "u", min: -2e9, max: 5 },
    { name: "x", unit: "u", min: null, max: 5 },
    null, [], "x", 42
  ]) assert.equal(Core.normalizeCustomMetric(bad), null, JSON.stringify(bad));
  assert.equal(Core.normalizeCustomMetric(
    { name: "n".repeat(90), unit: "u".repeat(40), min: -5, max: 5 }).name.length, 40);
});

test("custom entry snapshot range enforced, orphan stays readable", () => {
  const now = Date.now();
  const base = { type: "custom", ts: now, metricId: "cm1", name: "Pain",
    unit: "/10", min: 0, max: 10 };
  assert.ok(Core.normalizeEntry({ ...base, value: 0 }));
  assert.ok(Core.normalizeEntry({ ...base, value: 10 }));
  assert.equal(Core.normalizeEntry({ ...base, value: -0.1 }), null);
  assert.equal(Core.normalizeEntry({ ...base, value: 10.1 }), null);
  assert.equal(Core.normalizeEntry({ ...base, value: "=1+1" }), null);
  assert.equal(Core.normalizeEntry({ ...base, value: [5] }), null);
  assert.equal(Core.normalizeEntry({ ...base, name: " ", value: 5 }), null);
  const s = stateWith([{ ...base, value: 7, note: "knee" }]);
  const report = Core.buildReport(s, { metrics: ["custom:cm1"], now });
  const row = report.metrics.find((m) => m.id === "custom:cm1");
  assert.equal(row.label, "Pain"); assert.equal(row.avg, 7);
  const csv = Core.buildCsv(s, { metrics: ["custom:cm1"], now });
  assert.match(csv.text, /Pain,7,\/10/);
});

test("custom metrics cap, duplicate names, hostile state fuzz", () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    ({ id: "cm" + i, name: "Metric " + i, unit: "u", min: 0, max: 10 }));
  const s = Core.normalizeState({ customMetrics: many });
  assert.equal(s.customMetrics.length, Core.LIMITS.customMetrics);
  const dup = Core.normalizeState({ customMetrics: [
    { id: "a", name: "Pain", unit: "/10", min: 0, max: 10 },
    { id: "b", name: "pain", unit: "/10", min: 0, max: 10 },
    { id: "a", name: "Other", unit: "u", min: 0, max: 1 }] });
  assert.equal(dup.customMetrics.length, 1);
  /* Seeded fuzz: random hostile JSON-ish state must never throw and
     must always normalize to finite, in-range values. */
  let seed = 123456789;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const junk = [null, undefined, NaN, Infinity, -Infinity, [], {}, "x", "=cmd",
    1e308, -1e308, true, "۱۲۳", { nested: [1] }];
  for (let i = 0; i < 600; i++) {
    const pick = () => junk[Math.floor(rnd() * junk.length)];
    const st = Core.normalizeState({
      entries: Array.from({ length: 8 }, () => ({
        type: pick(), ts: pick(), value: pick(), name: pick(), unit: pick(),
        min: pick(), max: pick(), ml: pick(), kg: pick(), note: pick() })),
      medications: Array.from({ length: 4 }, () => ({
        name: pick(), times: pick(), supply: pick(), unitsPerDose: pick(),
        refillThreshold: pick(), createdAt: pick() })),
      customMetrics: Array.from({ length: 4 }, () => ({
        name: pick(), unit: pick(), min: pick(), max: pick() }))
    });
    for (const e of st.entries) {
      assert.ok(Number.isFinite(e.ts));
      if (e.type === "custom") assert.ok(Number.isFinite(e.value));
    }
    for (const m of st.medications) {
      assert.ok(m.supply == null || Number.isFinite(m.supply));
      assert.ok(m.unitsPerDose > 0 && Number.isFinite(m.unitsPerDose));
    }
    assert.doesNotThrow(() => Core.buildReport(st, {}));
    assert.doesNotThrow(() => Core.buildCsv(st, {}));
    assert.doesNotThrow(() => Core.correlationInsights(st, 90));
    assert.doesNotThrow(() => Core.medicationAdherence(st, {}));
  }
});

/* ---------- refill / adherence / missed ---------- */
test("refill status boundaries", () => {
  const today = Core.dateKey(Date.now());
  assert.equal(Core.refillStatus({ supply: null }, today).tracked, false);
  const r = Core.refillStatus({ supply: 24, unitsPerDose: 1,
    refillThreshold: 7, times: ["08:00", "20:00"] }, today);
  assert.equal(r.dosesLeft, 24); assert.equal(r.daysLeft, 12);
  assert.equal(r.refillByKey, Core.addDaysKey(today, 12));
  assert.equal(r.low, false);
  assert.equal(Core.refillStatus({ supply: 7, unitsPerDose: 1,
    refillThreshold: 7, times: ["08:00"] }, today).low, true);
  const half = Core.refillStatus({ supply: 3, unitsPerDose: 0.5,
    refillThreshold: 1, times: ["08:00"] }, today);
  assert.equal(half.dosesLeft, 6);
  const out = Core.refillStatus({ supply: 0, unitsPerDose: 1,
    refillThreshold: 7, times: ["08:00"] }, today);
  assert.equal(out.out, true); assert.equal(out.low, true);
  const noTimes = Core.refillStatus({ supply: 10, unitsPerDose: 2,
    refillThreshold: 7, times: [] }, today);
  assert.equal(noTimes.daysLeft, null); assert.equal(noTimes.refillByKey, null);
});

test("adherence: due-only, createdAt floor, duplicates, missed list", () => {
  const now = at(Date.now(), 0, 12, 0); /* today noon */
  const med = { id: "med1", name: "A", dose: "1", times: ["08:00", "20:00"],
    active: true, supply: 10, createdAt: at(now, 2, 7, 0) };
  const taken = [
    { type: "medtaken", ts: at(now, 2, 8, 5), medId: "med1", name: "A", slot: "08:00" },
    { type: "medtaken", ts: at(now, 2, 8, 6), medId: "med1", name: "A", slot: "08:00" },
    { type: "medtaken", ts: at(now, 1, 20, 5), medId: "med1", name: "A", slot: "20:00" },
    { type: "medtaken", ts: at(now, 0, 8, 5), medId: "med1", name: "A", slot: "08:00" }
  ];
  const s = stateWith(taken, [med]);
  const a = Core.medicationAdherence(s, { now,
    fromKey: Core.addDaysKey(Core.dateKey(now), -29), toKey: Core.dateKey(now) });
  /* Scheduled: 2 days ago both, yesterday both, today 08:00 only
     (20:00 not due yet) = 5. Taken slots: 3 distinct. */
  assert.equal(a.scheduled, 5); assert.equal(a.taken, 3);
  assert.equal(a.missed, 2); assert.equal(a.adherencePct, 60);
  assert.equal(a.perMed[0].missedSlots.length, 2);
  assert.equal(a.perMed[0].basis, "added");
});

test("adherence honesty: legacy med, paused med, no schedule", () => {
  const now = at(Date.now(), 0, 12, 0);
  const legacy = { id: "old", name: "Old", times: ["08:00"], active: true };
  const s1 = stateWith([], [legacy]);
  const a1 = Core.medicationAdherence(s1, { now });
  assert.equal(a1.adherencePct, null, "unknown, never invented 0%");
  assert.equal(a1.perMed[0].basis, "unknown");
  const paused = { id: "p", name: "P", times: ["08:00"], active: false,
    createdAt: at(now, 10) };
  const a2 = Core.medicationAdherence(stateWith([], [paused]), { now });
  assert.equal(a2.perMed[0].adherencePct, null);
  assert.equal(a2.scheduled, 0);
  const noTimes = { id: "n", name: "N", times: [], active: true,
    createdAt: at(now, 10) };
  assert.equal(Core.medicationAdherence(stateWith([], [noTimes]), { now })
    .adherencePct, null);
  /* Legacy with a first recorded dose: window starts there. */
  const s4 = stateWith([{ type: "medtaken", ts: at(now, 1, 8, 5),
    medId: "old", name: "Old", slot: "08:00" }], [legacy]);
  const a4 = Core.medicationAdherence(s4, { now });
  assert.equal(a4.perMed[0].basis, "first-recorded-dose");
  assert.equal(a4.scheduled, 2); assert.equal(a4.taken, 1);
});

test("medication hostile refill fields normalize safely", () => {
  const m = Core.normalizeMedication({ name: "X", times: ["08:00"],
    supply: "lots", unitsPerDose: -3, refillThreshold: NaN, createdAt: "yesterday" });
  assert.equal(m.supply, null); assert.equal(m.unitsPerDose, 1);
  assert.equal(m.refillThreshold, 7); assert.equal(m.createdAt, null);
  const m2 = Core.normalizeMedication({ name: "X", supply: 100001,
    unitsPerDose: 0, refillThreshold: -1 });
  assert.equal(m2.supply, null); assert.equal(m2.unitsPerDose, 1);
});

/* ---------- correlation insights ---------- */
test("correlation: sample-size honesty and zero variance", () => {
  const now = Date.now();
  const few = [];
  for (let i = 5; i >= 0; i--) {
    few.push({ type: "sleep", ts: at(now, i, 7), hours: 7 });
    few.push({ type: "mood", ts: at(now, i, 21), score: 3 });
  }
  const ins = Core.correlationInsights(stateWith(few), 90, now);
  for (const row of ins) {
    assert.equal(row.enough, false);
    assert.match(row.text, /Not enough paired days yet/);
    assert.equal(row.r, null);
  }
  const flat = [];
  for (let i = 29; i >= 0; i--) {
    flat.push({ type: "sleep", ts: at(now, i, 7), hours: 7 });
    flat.push({ type: "mood", ts: at(now, i, 21), score: 3 });
  }
  const flatIns = Core.correlationInsights(stateWith(flat), 90, now)
    .find((r) => r.id === "sleep-mood");
  assert.equal(flatIns.enough, true);
  assert.equal(flatIns.r, null, "no variation, no pattern claim");
  assert.match(flatIns.text, /barely varied/);
});

test("correlation: real pattern described without cause or advice", () => {
  const now = Date.now();
  const entries = [];
  for (let i = 29; i >= 0; i--) {
    const hours = 5 + (i % 5); /* 5..9 */
    entries.push({ type: "sleep", ts: at(now, i, 7), hours });
    if (i > 0) entries.push({ type: "mood", ts: at(now, i - 1, 21),
      score: Math.min(5, Math.max(1, Math.round(hours - 4))) });
  }
  const row = Core.correlationInsights(stateWith(entries), 90, now)
    .find((r) => r.id === "sleep-mood");
  assert.ok(row.n >= 14); assert.ok(row.r > 0.6, "r=" + row.r);
  assert.match(row.text, /paired days/);
  assert.match(row.text, /does not show cause/);
  assert.doesNotMatch(row.text, /you should|diagnos|treat|risk/i);
});

/* ---------- report + CSV ---------- */
test("report: chosen metrics, range, daily totals vs readings, BP, BMI", () => {
  const now = at(Date.now(), 0, 12);
  const entries = [
    { type: "water", ts: at(now, 1, 9), ml: 500 },
    { type: "water", ts: at(now, 1, 15), ml: 500 },
    { type: "water", ts: at(now, 0, 9), ml: 750 },
    { type: "weight", ts: at(now, 1, 7), kg: 80 },
    { type: "weight", ts: at(now, 0, 7), kg: 79 },
    { type: "bp", ts: at(now, 0, 8), sys: 120, dia: 80, pulse: 60 },
    { type: "bp", ts: at(now, 40, 8), sys: 200, dia: 120 }
  ];
  const s = stateWith(entries);
  const rep = Core.buildReport(s, { now,
    fromKey: Core.addDaysKey(Core.dateKey(now), -6), toKey: Core.dateKey(now),
    metrics: ["water", "weight", "bp"] });
  assert.deepEqual(rep.metrics.map((m) => m.id), ["water", "weight", "bp"]);
  const water = rep.metrics[0];
  assert.equal(water.basis, "daily totals");
  assert.equal(water.n, 2); assert.equal(water.avg, 875);
  const weight = rep.metrics[1];
  assert.equal(weight.change, -1); assert.ok(weight.bmiLast > 26);
  const bp = rep.metrics[2];
  assert.equal(bp.entries, 1, "out-of-range reading excluded");
  assert.equal(bp.diastolic.avg, 80);
  assert.match(rep.disclaimer, /not a medical device/);
});

test("report range clamp and swapped dates never crash", () => {
  const s = Core.sampleState(Date.now());
  const rep = Core.buildReport(s, { fromKey: "2020-01-01", toKey: "2026-01-01" });
  assert.equal(rep.rangeClamped, true);
  const span = (Core.keyToTs(rep.toKey) - Core.keyToTs(rep.fromKey)) / DAY + 1;
  assert.ok(span <= Core.LIMITS.reportDays);
  const swapped = Core.buildReport(s, { fromKey: "2026-02-10", toKey: "2026-02-01" });
  assert.equal(swapped.fromKey, "2026-02-01");
  assert.equal(swapped.toKey, "2026-02-10");
  const junk = Core.buildReport(s, { fromKey: "junk", toKey: null, metrics: "x" });
  assert.ok(junk.metrics.length >= 8);
});

test("CSV formula guard, quoting, BOM, negative numbers stay numeric", () => {
  const now = Date.now();
  const s = stateWith([
    { type: "mood", ts: now, score: 4, note: "=2+5+cmd|' /C calc'!A0" },
    { type: "mood", ts: now, score: 3, note: "  +SUM(A1:A9)" },
    { type: "mood", ts: now, score: 2, note: "@import" },
    { type: "mood", ts: now, score: 5, note: 'say "hi", then\nnew line' },
    { type: "custom", ts: now, metricId: "cm1", name: "=evil", unit: "-u",
      min: -10, max: 10, value: -5, note: "-leading" }
  ]);
  const csv = Core.buildCsv(s, { now });
  assert.ok(csv.text.startsWith("\ufeffdate,time,type,metric"));
  assert.ok(csv.text.includes("'=2+5"), "formula note guarded");
  assert.ok(csv.text.includes("'  +SUM"), "space-then-formula guarded");
  assert.ok(csv.text.includes("'@import"));
  assert.ok(csv.text.includes("'=evil"), "formula metric name guarded");
  assert.ok(csv.text.includes(",-5,"), "negative value stays a number");
  assert.ok(csv.text.includes('"say ""hi"", then\nnew line"'), "RFC quoting");
  assert.ok(!/(^|,)=/m.test(csv.text.replace("\ufeff", "")),
    "no unguarded formula cell");
  assert.equal(Core.csvCell("\t=1"), "'\t=1");
  assert.equal(Core.csvCell(-5, true), "-5");
});

test("CSV metric selection and row count", () => {
  /* Sample rows are excluded from CSV (MiniMax fresh3): a sample-only
     state exports zero rows and reports the exclusion count. */
  const s = Core.sampleState(Date.now());
  const all = Core.buildCsv(s, {});
  assert.equal(all.rows, 0);
  assert.ok(all.sampleExcluded > 0);
  const real = Core.normalizeState({ entries: [
    { type: "water", ts: Date.now(), ml: 100 },
    { type: "weight", ts: Date.now(), kg: 70 }] });
  const onlyWater = Core.buildCsv(real, { metrics: ["water"] });
  assert.equal(onlyWater.rows, 1);
  assert.doesNotMatch(onlyWater.text, /,weight,/);
});

test("report HTML escapes user text (no script injection)", () => {
  const now = Date.now();
  const s = stateWith(
    [{ type: "custom", ts: now, metricId: "cm1",
       name: "<script>alert(1)</script>", unit: "<b>", min: 0, max: 10, value: 5 }],
    [{ id: "m1", name: "<img src=x onerror=alert(1)>", times: ["08:00"],
       active: true, createdAt: now - DAY }]);
  const html = Core.buildReportHtml(Core.buildReport(s,
    { metrics: ["custom:cm1"], now }));
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /© A\.R\.J/);
  assert.match(html, /not a medical device/);
});

/* ---------- backup round-trip with new data ---------- */
test("backup round-trip: custom metrics, refill, createdAt preserved", () => {
  const now = Date.now();
  const s = stateWith(
    [{ type: "custom", ts: now, metricId: "cm1", name: "Pain", unit: "/10",
       min: 0, max: 10, value: 6 }],
    [{ id: "med1", name: "A", times: ["08:00"], active: true, supply: 17,
       unitsPerDose: 0.5, refillThreshold: 4, createdAt: now - 5 * DAY }],
    [{ id: "cm1", name: "Pain", unit: "/10", min: 0, max: 10 }]);
  const back = Core.parseBackup(Core.exportBackup(s, now));
  assert.equal(back.ok, true);
  assert.equal(back.state.customMetrics.length, 1);
  assert.equal(back.state.medications[0].supply, 17);
  assert.equal(back.state.medications[0].unitsPerDose, 0.5);
  assert.equal(back.state.medications[0].createdAt, now - 5 * DAY);
  assert.equal(back.state.entries[0].value, 6);
  /* Old backup without the new fields still imports. */
  const old = JSON.stringify({ app: "HealthForge", kind: "healthforge-backup",
    version: 1, entries: [], medications: [{ name: "Legacy", times: ["09:00"] }] });
  const oldBack = Core.parseBackup(old);
  assert.equal(oldBack.ok, true);
  assert.deepEqual(oldBack.state.customMetrics, []);
  assert.equal(oldBack.state.medications[0].supply, null);
});

/* ---------- performance budget at cap (low-end proxy) ---------- */
test("perf: report/CSV/adherence/insights at 20,000 entries", () => {
  const now = Date.now();
  const entries = [];
  const types = [
    () => ({ type: "water", ml: 250 }), () => ({ type: "sleep", hours: 7 }),
    () => ({ type: "mood", score: 3 }), () => ({ type: "steps", count: 8000 }),
    () => ({ type: "heart", bpm: 65 }), () => ({ type: "weight", kg: 75 })
  ];
  for (let i = 0; i < 20000; i++) {
    entries.push({ ...types[i % types.length](),
      ts: now - (i % 360) * DAY - (i % 12) * 3600000 });
  }
  const meds = Array.from({ length: 20 }, (_, i) => ({
    id: "med" + i, name: "Med " + i, times: ["08:00", "20:00"],
    active: true, supply: 30, createdAt: now - 360 * DAY }));
  const s = stateWith(entries, meds);
  assert.equal(s.entries.length, 20000);
  const t0 = performance.now();
  const rep = Core.buildReport(s, { now,
    fromKey: Core.addDaysKey(Core.dateKey(now), -364),
    toKey: Core.dateKey(now) });
  const csv = Core.buildCsv(s, { now,
    fromKey: Core.addDaysKey(Core.dateKey(now), -364),
    toKey: Core.dateKey(now) });
  const ins = Core.correlationInsights(s, 366, now);
  const ms = performance.now() - t0;
  assert.ok(rep.metrics.length >= 8);
  assert.ok(csv.rows > 10000);
  assert.equal(ins.length, 4);
  assert.ok(ms < 3000, "report+csv+insights took " + Math.round(ms) + "ms");
});

/* ---------- privacy / no-network / wiring ---------- */
test("privacy: no network APIs, no internet permission, CSP locked", () => {
  for (const f of ["app.js", "core.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/,
      f + " must not use network APIs");
  }
  assert.doesNotMatch(read("android/AndroidManifest.xml"), /INTERNET/);
  assert.match(read("index.html"), /connect-src 'none'/);
  const app = read("app.js");
  assert.match(app, /Core\.buildCsv/);
  assert.match(app, /Core\.buildReport/);
  assert.match(app, /Core\.saveTextFile/, "CSV/report use honest native save");
  assert.match(app, /printReport/, "native print bridge wired");
  assert.match(read("android/src/com/arj/healthforge/MainActivity.java"),
    /createPrintDocumentAdapter/);
  assert.doesNotMatch(app, /By A\.R\.J/, "no standalone credit text in UI code");
});

test("overflow/scroll guards for new UI", () => {
  const css = read("style.css");
  assert.match(css, /\.table-scroll\{overflow-x:auto/);
  assert.match(css, /@media print/);
  assert.match(css, /body\.printing-report #printReport\{display:block/);
  assert.match(css, /\.check-grid/);
  assert.match(read("index.html"), /id="printReport"/);
  const app = read("app.js");
  assert.match(app, /table-scroll/, "report preview table scrolls, never overflows");
});
