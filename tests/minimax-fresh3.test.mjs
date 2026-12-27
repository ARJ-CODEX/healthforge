/* MiniMax fresh3 DO NOT SEND regressions.
   1) Sample data must not enter clinician report / CSV / insights /
      adherence unmarked; dashboard/trends must label it visibly.
   2) Corrupt saved data must surface a notice with a recovery path
      (save copy / import backup / discard), never silent empty start. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const now = new Date(2026, 5, 30, 12).getTime();

function mixedState() {
  const added = Core.addSampleData(Core.defaultState(), now);
  assert.equal(added.ok, true);
  const s = added.state;
  s.entries.push(Core.normalizeEntry(
    { type: "weight", ts: now, kg: 70, note: "Sample data" })); // real, unflagged
  s.entries.push(Core.normalizeEntry({ type: "water", ts: now, ml: 250 }));
  s.entries.sort((a, b) => a.ts - b.ts);
  return Core.normalizeState(s);
}

test("doctor report excludes sample entries and sample medication", () => {
  const s = mixedState();
  const rep = Core.buildReport(s, { now });
  assert.ok(rep.sampleExcluded > 100, "sample rows counted as excluded");
  const weight = rep.metrics.find((m) => m.id === "weight");
  assert.equal(weight.entries, 1, "only the real weight reading");
  assert.equal(weight.avg, 70);
  const water = rep.metrics.find((m) => m.id === "water");
  assert.equal(water.entries, 1, "only the real water entry");
  assert.equal(rep.adherence.perMed.length, 0, "sample med excluded");
  assert.equal(rep.adherence.scheduled, 0);
  const html = Core.reportHtmlBody(rep);
  assert.match(html, /Sample data excluded/);
  assert.doesNotMatch(html, /Sample vitamin/);
});

test("CSV export excludes sample rows, keeps real 'Sample data' note", () => {
  const s = mixedState();
  const csv = Core.buildCsv(s, { now, metrics: ["weight", "water", "medtaken"] });
  assert.ok(csv.sampleExcluded > 100);
  assert.equal(csv.rows, 2);
  assert.match(csv.text, /70/);
  assert.doesNotMatch(csv.text, /Sample vitamin/);
});

test("pattern insights ignore sample days entirely", () => {
  const added = Core.addSampleData(Core.defaultState(), now);
  const ins = Core.correlationInsights(added.state, 90, now);
  assert.ok(ins.every((i) => i.n === 0 && !i.enough),
    "sample-only state yields no paired days");
});

test("adherence ignores sample med and sample taken rows", () => {
  const added = Core.addSampleData(Core.defaultState(), now);
  const a = Core.medicationAdherence(added.state, { now });
  assert.equal(a.perMed.length, 0);
  assert.equal(a.adherencePct, null);
});

test("dashboard/trends/log visibly label sample data", () => {
  const app = read("app.js");
  assert.match(app, /Sample data is loaded/);
  assert.match(app, /clinician report, CSV export and pattern insights exclude/);
  assert.ok((app.match(/sampleBanner\(\)/g) || []).length >= 3,
    "banner defined and used on Today + Trends");
  assert.match(app, /e\.sample \? ' <span class="badge">Sample<\/span>'/);
  assert.match(app, /Sample data is\s*\n?\s*excluded|Sample data is excluded/);
});

test("corrupt saved data: notice + recovery path, not silent", () => {
  const app = read("app.js");
  assert.match(app, /Saved data could not be read/);
  assert.match(app, /data-corrupt-save/);
  assert.match(app, /data-corrupt-import/);
  assert.match(app, /data-corrupt-discard/);
  assert.match(app, /healthforge-unreadable-data\.txt/);
  assert.match(app, /corruptRaw = raw/);
  assert.match(app, /saved data is not an object/);
  /* kept copy from a previous session re-surfaces the notice */
  assert.match(app, /localStorage\.getItem\(KEY \+ "\.corrupt"\)/);
  /* successful import recovery clears the kept copy */
  assert.match(app, /localStorage\.removeItem\(KEY \+ "\.corrupt"\); corruptRaw = null/);
});

test("fuzz: sample flag values other than true are real data", () => {
  for (const flag of [false, 0, "true", 1, null, undefined]) {
    const s = Core.normalizeState({ entries: [
      { type: "water", ts: now, ml: 100, sample: flag }] });
    const rep = Core.buildReport(s, { now });
    assert.equal(rep.sampleExcluded, 0, String(flag));
    assert.equal(rep.metrics.find((m) => m.id === "water").entries, 1);
  }
});
