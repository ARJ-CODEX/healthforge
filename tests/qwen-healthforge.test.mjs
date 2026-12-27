/* Qwen DO NOT SEND round regressions B1-B4.
   B1 report insights anchored to report range, B2 real "Sample data"
   note never deleted, B3 cap refusal instead of silent oldest-delete,
   B4 save timeout late-callback cannot settle the next save. */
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

test("B1 doctor report insights use the report window, not today", () => {
  const now = new Date(2026, 5, 30, 12).getTime();
  const entries = [];
  // Historical window: 20 days ending 2026-03-31, sleep->mood pattern.
  for (let i = 0; i < 20; i++) {
    const d = new Date(2026, 2, 12 + i, 7);
    entries.push({ type: "sleep", ts: d.getTime(), hours: 5 + (i % 5) });
    const m = new Date(2026, 2, 13 + i, 21);
    entries.push({ type: "mood", ts: m.getTime(), score: 1 + (i % 5) });
  }
  // Recent noise that would swamp a today-anchored window.
  for (let i = 0; i < 20; i++) {
    entries.push({ type: "sleep", ts: now - i * DAY, hours: 8 });
    entries.push({ type: "mood", ts: now - i * DAY + 3600000, score: 3 });
  }
  const st = Core.normalizeState({ entries });
  const report = Core.buildReport(st,
    { fromKey: "2026-03-12", toKey: "2026-03-31", now });
  const row = report.insights.find((i) => i.id === "sleep-mood");
  assert.equal(row.enough, true);
  assert.ok(row.n >= 14 && row.n <= 19,
    "pairs bounded by report window, got " + row.n);
  assert.ok(row.r > 0.9, "historical pattern, not recent flat noise: " + row.r);
  // Empty historical window yields no pattern claim from recent data.
  const empty = Core.buildReport(st,
    { fromKey: "2025-01-01", toKey: "2025-01-31", now });
  assert.ok(empty.insights.every((i) => !i.enough && i.n === 0));
});

test("B2 real entry/med noted 'Sample data' is never removed", () => {
  const now = Date.now();
  const st = Core.normalizeState({
    entries: [
      { id: "real1", type: "water", ts: now, ml: 250, note: "Sample data" },
      { id: "s1", type: "water", ts: now, ml: 500, note: "Sample data", sample: true }
    ],
    medications: [
      { id: "realm", name: "Sample vitamin", note: "Sample data", times: ["08:00"] },
      { id: "sm", name: "Sample vitamin", note: "Sample data", times: ["08:00"], sample: true }
    ] });
  const removed = Core.removeSampleData(st);
  assert.deepEqual(removed.state.entries.map((e) => e.id), ["real1"]);
  assert.deepEqual(removed.state.medications.map((m) => m.id), ["realm"]);
  assert.equal(Core.hasSampleData(removed.state), false);
});

test("B3 quick-add/form/med at cap refuse, oldest never silently deleted", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /droppedOldest|slice\(-Core\.LIMITS\.entries\)/);
  assert.match(app, /if \(state\.entries\.length >= Core\.LIMITS\.entries\) return false;/);
  assert.match(app, /return "cap"/);
  assert.match(app, /CAP_MSG/);
  assert.match(app, /nothing " \+\s*"was deleted|nothing was deleted/);
});

test("B4 native save timeout: late callback cannot settle next save", async () => {
  const win = { HealthForgeNative: { saveText: () => {} } };
  const env = { window: win, saveTimeoutMs: 20, saveLateGraceMs: 5000,
    setTimeout: (fn, ms) => ms > 1000 ? 0 : setTimeout(fn, ms) };
  const timed = await Core.saveTextFile(env, "x.json", "application/json", "{}");
  assert.deepEqual(timed, { ok: false, unconfirmed: true, reason: "timeout" });
  // Next save is busy while the late callback is still outstanding.
  const busy = await Core.saveTextFile(env, "y.json", "application/json", "{}");
  assert.equal(busy.busy, true);
  // Late callback from the timed-out save is consumed by the sink.
  win.__healthforgeSaved("saved");
  const next = Core.saveTextFile(
    { window: win, saveTimeoutMs: 5000 }, "y.json", "application/json", "{}");
  win.__healthforgeSaved("cancelled");
  assert.deepEqual(await next,
    { ok: false, cancelled: true, reason: "cancelled" });
});

test("B4 capacitor timeout keeps busy until chain settles", async () => {
  let releaseShare;
  const win = { Capacitor: { Plugins: {
    Filesystem: { writeFile: async () => ({ uri: "file:///cache/x" }),
      deleteFile: async () => {} },
    Share: { share: () => new Promise((r) => { releaseShare = r; }) }
  } } };
  const env = { window: win, saveTimeoutMs: 20,
    setTimeout: (fn, ms) => ms > 1000 ? 0 : setTimeout(fn, ms) };
  const timed = await Core.saveTextFile(env, "x.csv", "text/csv", "a,b");
  assert.equal(timed.reason, "timeout");
  const busy = await Core.saveTextFile(env, "y.csv", "text/csv", "a,b");
  assert.equal(busy.busy, true, "no concurrent second share after timeout");
  releaseShare();
  await new Promise((r) => setTimeout(r, 30));
  const after = Core.saveTextFile(
    { window: win, saveTimeoutMs: 20, setTimeout: env.setTimeout }, "z.csv", "text/csv", "a,b");
  assert.equal((await after).reason, "timeout", "busy released after settle");
  releaseShare();
});
