/* MiniMax fresh5 DO NOT SEND regressions:
   1) corrupt recovery buttons dead on 4/5 tabs (first-match binding
      bound the hidden Today banner);
   2) sample data invented future records + sample med fired real
      medication notifications;
   3) manually-taken sample dose orphaned after Remove sample data;
   4) "Recent missed" headed at a weeks-old slot (first-100 cap). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

test("corrupt banner binds every tab's buttons, once each", () => {
  for (const attr of ["data-corrupt-save", "data-corrupt-import",
                      "data-corrupt-discard"]) {
    assert.match(app, new RegExp(
      `\\$\\$\\("\\[${attr}\\]", root\\)\\.forEach`), attr);
    assert.doesNotMatch(app, new RegExp(
      `(?<!\\$)\\$\\("\\[${attr}\\]", root\\)`), attr);
  }
  assert.match(app, /dataset\.bound/);
  /* Direct re-renders (log filter/delete, trends, calendar) re-bind. */
  assert.match(app, /function bindCommon\(root\) \{\s+bindBanners\(document\)/);
});

test("sample data never contains future records at any load hour", () => {
  for (const hour of [0, 6, 12, 18, 23]) {
    const d = new Date(); d.setHours(hour, 0, 0, 0);
    const now = d.getTime();
    const s = Core.sampleState(now);
    assert.equal(s.entries.filter((e) => e.ts > now).length, 0,
      "hour " + hour);
    assert.ok(s.entries.length > 100, "still a useful demo");
  }
});

test("sample medication never fires real reminders or due counts", () => {
  const s = Core.sampleState(Date.now());
  const sched = Core.medSchedule(s, Core.dateKey(Date.now()),
    Date.now() + 86400000);
  assert.ok(sched.length > 0 && sched.every((x) => x.sample === true));
  assert.match(app, /s\.status === "due" && s\.sample !== true && !notifiedSlots/);
  assert.match(app, /m\.active && m\.sample !== true/);
});

test("removing sample data leaves no orphan medtaken", () => {
  const now = Date.now();
  const st = Core.addSampleData(Core.defaultState(), now).state;
  /* Manually marked taken on the sample med: not sample-flagged. */
  st.entries.push(Core.normalizeEntry({ type: "medtaken", ts: now,
    medId: "med_sample_vitamin", name: "Sample vitamin", slot: "08:00" }));
  /* A real med's taken entry must survive. */
  st.medications.push(Core.normalizeMedication(
    { id: "med_real", name: "Real", times: ["09:00"], createdAt: now }));
  st.entries.push(Core.normalizeEntry({ type: "medtaken", ts: now,
    medId: "med_real", name: "Real", slot: "09:00" }));
  const r = Core.removeSampleData(st);
  assert.equal(r.state.medications.length, 1);
  assert.deepEqual(r.state.entries.map((e) => e.medId), ["med_real"]);
  /* And markTaken flags sample doses at the source. */
  assert.match(app, /med\.sample === true \? \{ sample: true \}/);
});

test("recent missed heads at the most recent slot past the cap", () => {
  const times = ["01:00", "02:00", "03:00", "04:00",
                 "05:00", "06:00", "07:00", "08:00"];
  const st = Core.normalizeState({ entries: [], medications: [
    { id: "m1", name: "A", times, active: true,
      createdAt: Date.now() - 40 * 86400000 }] });
  const now = Date.now();
  const a = Core.medicationAdherence(st, { now });
  const row = a.perMed[0];
  assert.ok(row.missed > 100);
  assert.equal(row.missedSlots.length, 100);
  /* Head is the latest due slot, not the 100th oldest. */
  assert.ok(now - row.missedSlots[0].dueTs < 86400000,
    "head within a day: " + row.missedSlots[0].dateKey);
  for (let i = 1; i < row.missedSlots.length; i++) {
    assert.ok(row.missedSlots[i - 1].dueTs > row.missedSlots[i].dueTs);
  }
});
