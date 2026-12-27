/* HealthForge round-1 MiniMax regression tests by A.R.J.
   Behavioral where possible: sample add/remove preserving user data,
   order-independent queries, export dropped report + unified caps,
   20,000-entry round-trip, native outcome codes + save timeout,
   optional-field omission, strictNum spellings, slot derivation,
   surrogate-safe truncation. Static checks only for Android shell /
   build / icon-generator behavior that needs a device or a pack. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const Core = require(path.join(root, "core.js"));
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const now = Date.now();
const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi || 0).getTime();

function browserEnv(win, extra) {
  let clicked = null;
  const env = { window: win, Blob, URL, clearTimeout,
    setTimeout: (fn, ms) => ms > 1000 ? 0 : setTimeout(fn, ms),
    document: { createElement: () =>
        (clicked = { click() { this.clicked = true; }, remove() {} }),
      body: { appendChild() {} } }, ...(extra || {}) };
  return { env, get clicked() { return clicked; } };
}

test("F2/F3 sample is additive, flagged, and exactly removable", () => {
  const base = Core.normalizeState({
    profile: { heightCm: 180 },
    goals: { waterMl: 3000, steps: 9000, sleepH: 7, weightKg: 80 },
    settings: { units: "imperial", reducedMotion: true, notify: true },
    entries: [{ id: "u1", type: "weight", ts: now, kg: 90 }],
    medications: [{ id: "m1", name: "Mine", times: ["09:00"] }]
  });
  const added = Core.addSampleData(base, now);
  assert.equal(added.ok, true);
  assert.ok(added.addedEntries > 200);
  // Profile, goals and settings preserved exactly.
  assert.deepEqual(added.state.profile, { heightCm: 180 });
  assert.deepEqual(added.state.goals, base.goals);
  assert.deepEqual(added.state.settings, base.settings);
  // User rows kept, sample rows flagged.
  assert.ok(added.state.entries.some((e) => e.id === "u1" && !e.sample));
  assert.ok(added.state.entries.filter((e) => e.sample)
    .every((e) => e.note === "Sample data"));
  assert.deepEqual(added.state.medications.map((m) => [m.name, !!m.sample]),
    [["Mine", false], ["Sample vitamin", true]]);
  assert.equal(Core.hasSampleData(added.state), true);
  // Second load refused instead of duplicating.
  assert.equal(Core.addSampleData(added.state, now).reason, "already");
  // Removal deletes only sample rows.
  const removed = Core.removeSampleData(added.state);
  assert.equal(removed.removedEntries, added.addedEntries);
  assert.equal(removed.removedMedications, 1);
  assert.deepEqual(removed.state.entries.map((e) => e.id), ["u1"]);
  assert.deepEqual(removed.state.medications.map((m) => m.name), ["Mine"]);
  assert.deepEqual(removed.state.profile, { heightCm: 180 });
  assert.deepEqual(removed.state.goals, base.goals);
  assert.deepEqual(removed.state.settings, base.settings);
  assert.equal(Core.hasSampleData(removed.state), false);
  // Sample flag survives export/import; removal still exact afterwards.
  const back = Core.parseBackup(Core.exportBackup(added.state, now));
  assert.equal(back.ok, true);
  assert.equal(Core.hasSampleData(back.state), true);
  assert.deepEqual(
    Core.removeSampleData(back.state).state.entries.map((e) => e.id), ["u1"]);
  // Sample load never writes fake height/target into profile/goals.
  const fresh = Core.addSampleData(Core.defaultState(), now);
  assert.equal(fresh.state.profile.heightCm, null);
  assert.equal(fresh.state.goals.weightKg, null);
  // Unflagged rows carrying only the "Sample data" note are treated as
  // the user's own data: never removed (Qwen B2).
  const legacy = Core.normalizeState({
    entries: [{ id: "old1", type: "water", ts: now, ml: 250,
        note: "Sample data" },
      { id: "u2", type: "water", ts: now, ml: 500, note: "mine" }],
    medications: [{ id: "oldm", name: "Sample vitamin", note: "Sample data",
      times: ["08:00"] }] });
  assert.equal(Core.hasSampleData(legacy), false);
  const legacyRemoved = Core.removeSampleData(legacy);
  assert.deepEqual(legacyRemoved.state.entries.map((e) => e.id), ["old1", "u2"]);
  assert.equal(legacyRemoved.state.medications.length, 1);
  // At the entry cap, sample load refuses instead of evicting user rows.
  const full = Core.normalizeState({ entries: Array.from(
    { length: Core.LIMITS.entries }, (_, i) =>
      ({ id: "e" + i, type: "water", ts: now - i * 1000, ml: 1 })) });
  const refused = Core.addSampleData(full, now);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "full");
  assert.equal(refused.state.entries.length, Core.LIMITS.entries);
});

test("F4 latest/dailySeries/entryTypesByDay are order-independent", () => {
  const day = at(2026, 0, 5, 0);
  const entries = [
    { id: "a", type: "weight", ts: at(2026, 0, 5, 8), kg: 80 },
    { id: "b", type: "weight", ts: at(2026, 0, 5, 20), kg: 79 },
    { id: "c", type: "weight", ts: at(2026, 0, 4, 9), kg: 81 },
    { id: "d", type: "water", ts: at(2026, 0, 5, 9), ml: 250 },
    { id: "e", type: "mood", ts: at(2026, 0, 4, 21), score: 4 }
  ];
  const shuffled = { entries: [entries[2], entries[4], entries[0],
    entries[3], entries[1]] }; // back-dated append last-but-one etc.
  const sorted = { entries: [...entries].sort((x, y) => x.ts - y.ts) };
  assert.equal(Core.latest(shuffled, "weight").id, "b");
  assert.equal(Core.latest({ entries: [...entries].reverse() }, "weight").id, "b");
  const key = Core.dateKey(day);
  const seriesA = Core.dailySeries(shuffled, "weight", 2, key);
  const seriesB = Core.dailySeries(sorted, "weight", 2, key);
  assert.deepEqual(seriesA, seriesB);
  assert.equal(seriesA[1].value, 79, "last reading of day by ts, not position");
  const byDayA = Core.entryTypesByDay(shuffled);
  const byDayB = Core.entryTypesByDay(sorted);
  assert.deepEqual([...byDayA.keys()].sort(), [...byDayB.keys()].sort());
  for (const k of byDayB.keys()) {
    assert.deepEqual([...byDayA.get(k)].sort(), [...byDayB.get(k)].sort());
  }
});

test("F5/F6 export report: dropped rows named, caps unified", () => {
  assert.equal(Core.LIMITS.importBytes, Core.LIMITS.exportBytes);
  assert.equal(Core.LIMITS.importBytes, Core.LIMITS.saveBytes);
  assert.equal(Core.LIMITS.importBytes, 16_000_000);
  const java = read("android/src/com/arj/healthforge/MainActivity.java");
  assert.match(java, /MAX_SAVE_CHARS = 16_000_000/);
  const report = Core.exportBackupReport({
    entries: [{ type: "water", ts: now, ml: 250 },
      { type: "nope", ts: now }, { type: "water", ts: now, ml: 99999 }],
    medications: [{ name: "A", times: ["08:00"] }, { name: "" }]
  }, now);
  assert.equal(report.entries, 1);
  assert.equal(report.medications, 1);
  assert.equal(report.droppedEntries, 2);
  assert.equal(report.droppedMedications, 1);
  assert.equal(report.tooLarge, false);
  assert.equal(report.bytes, Core.utf8Bytes(report.text));
  assert.equal(Core.parseBackup(report.text).ok, true);
  // Over-cap state reports tooLarge before any save is attempted.
  const huge = Core.exportBackupReport({ entries: Array.from(
    { length: Core.LIMITS.entries }, (_, i) => ({
      id: "e" + i, type: "medtaken", ts: now - i * 1000,
      name: "N".repeat(80), dose: "D".repeat(60), slot: "08:00",
      note: "\u00e9".repeat(500) })) }, now); // 2-byte chars: bytes, not chars
  assert.equal(huge.tooLarge, true);
  assert.ok(huge.bytes > Core.LIMITS.exportBytes);
  // App refuses/warns pre-export and reports dropped rows in the UI.
  const app = read("app.js");
  assert.match(app, /exportBackupReport/);
  assert.match(app, /report\.tooLarge/);
  assert.match(app, /would NOT be/);
  assert.match(app, /Remove sample data/);
  assert.doesNotMatch(app, /Replace with 30 days of sample data/);
});

test("F11 20,000-entry export/import round-trip under the cap", () => {
  const entries = Array.from({ length: Core.LIMITS.entries }, (_, i) => ({
    id: "e" + i, type: i % 2 ? "water" : "weight",
    ts: now - (Core.LIMITS.entries - i) * 3600000,
    ...(i % 2 ? { ml: 250 } : { kg: 70 + (i % 10) / 10 }),
    note: i % 100 === 0 ? "weekly check" : ""
  }));
  const state = Core.normalizeState({ entries,
    medications: [{ id: "m1", name: "Vit D", times: ["08:00"] }] });
  assert.equal(state.entries.length, Core.LIMITS.entries);
  const report = Core.exportBackupReport(state, now);
  assert.equal(report.droppedEntries, 0);
  assert.equal(report.tooLarge, false,
    "20k backup bytes " + report.bytes + " must fit the import cap");
  const back = Core.parseBackup(report.text);
  assert.equal(back.ok, true);
  assert.equal(back.dropped, 0);
  assert.equal(back.state.entries.length, Core.LIMITS.entries);
  assert.equal(back.state.entries[0].id, state.entries[0].id);
  assert.equal(back.state.entries.at(-1).id, state.entries.at(-1).id);
  assert.equal(back.state.medications.length, 1);
});

test("F7/F20 native outcome codes, failure is not cancellation, timeout", async () => {
  for (const [outcome, expected] of [
    ["saved", { ok: true, reason: "native" }],
    ["cancelled", { ok: false, cancelled: true, reason: "cancelled" }],
    ["failed", { ok: false, reason: "failed" }],
    [false, { ok: false, reason: "failed" }],
    ["too-large", { ok: false, reason: "too-large" }],
    ["busy", { ok: false, busy: true, reason: "busy" }],
    ["garbage", { ok: false, reason: "failed" }]
  ]) {
    const win = { HealthForgeNative: { saveText: () => {} } };
    const p = Core.saveTextFile(browserEnv(win).env, "x.json",
      "application/json", "{}");
    win.__healthforgeSaved(outcome);
    assert.deepEqual(await p, expected, String(outcome));
  }
  // No callback at all: unconfirmed timeout; the late callback is
  // consumed by a sink and cannot settle the next save (Qwen B4).
  const win = { HealthForgeNative: { saveText: () => {} } };
  const timed = await Core.saveTextFile(
    browserEnv(win, { saveTimeoutMs: 20 }).env, "x.json",
    "application/json", "{}");
  assert.deepEqual(timed, { ok: false, unconfirmed: true, reason: "timeout" });
  const busyNext = await Core.saveTextFile(browserEnv(win).env, "y.json",
    "application/json", "{}");
  assert.equal(busyNext.busy, true);
  win.__healthforgeSaved("saved"); // late callback, consumed
  const next = Core.saveTextFile(browserEnv(win).env, "y.json",
    "application/json", "{}");
  win.__healthforgeSaved("saved");
  assert.equal((await next).ok, true);
  // Unified save cap applies before the bridge is touched.
  let calls = 0;
  const win2 = { HealthForgeNative: { saveText: () => { calls++; } } };
  const big = await Core.saveTextFile(browserEnv(win2).env, "x.json",
    "application/json", "x".repeat(Core.LIMITS.saveBytes + 1));
  assert.equal(big.reason, "too-large");
  assert.equal(calls, 0);
  // Dead exportBackup bridge branch is gone.
  assert.doesNotMatch(read("core.js"), /bridgeKind|exportBackup\(name/);
});

test("F12 import file.size pre-check happens before reading the file", () => {
  const app = read("app.js");
  const sizeAt = app.indexOf("file.size > Core.LIMITS.importBytes");
  const readAt = app.indexOf("await file.text()");
  assert.ok(sizeAt >= 0 && readAt > sizeAt,
    "file.size must be checked before file.text()");
});

test("F15 invalid optional field is omitted, entry kept", () => {
  const bp = Core.normalizeEntry({ type: "bp", ts: now, sys: 120, dia: 80,
    pulse: 999 });
  assert.equal(bp.sys, 120);
  assert.equal(bp.pulse, null);
  const sleep = Core.normalizeEntry({ type: "sleep", ts: now, hours: 7,
    quality: "junk" });
  assert.equal(sleep.hours, 7);
  assert.equal(sleep.quality, null);
  const steps = Core.normalizeEntry({ type: "steps", ts: now, count: 100,
    minutes: -5 });
  assert.equal(steps.count, 100);
  assert.equal(steps.minutes, null);
  // Required fields still drop the entry.
  assert.equal(Core.normalizeEntry({ type: "bp", ts: now, sys: 999, dia: 80 }),
    null);
  // The form rejects optional typos instead of silently omitting them.
  assert.match(read("app.js"), /optionalBad/);
});

test("F16 strictNum accepts plain spellings, still rejects hostile", () => {
  for (const [input, value] of [[".5", 0.5], ["5.", 5], ["+5", 5],
      ["-.5", -0.5], ["+5.", 5], [" 7.25 ", 7.25], ["0", 0]]) {
    assert.equal(Core.strictNum(input), value, input);
  }
  for (const input of ["0x10", "1e3", ".", "+", "-", "", "1,000", "5..5",
      "NaN", "Infinity", [], [5], true, null]) {
    assert.equal(Core.strictNum(input), null, String(input));
  }
  assert.equal(Core.normalizeEntry({ type: "weight", ts: now, kg: "+75." }).kg, 75);
  assert.equal(Core.normalizeEntry({ type: "sleep", ts: now, hours: ".5" }).hours, 0.5);
});

test("F17 slotless medtaken derives its slot from the entry time", () => {
  const ts = at(2026, 0, 5, 8, 37);
  for (const slot of [undefined, "", "99:99", "8am"]) {
    const e = Core.normalizeEntry({ type: "medtaken", ts, name: "Vit D", slot });
    assert.equal(e.slot, "08:37", String(slot));
  }
  const valid = Core.normalizeEntry({ type: "medtaken", ts, name: "Vit D",
    slot: "20:00" });
  assert.equal(valid.slot, "20:00");
  // A derived slot can match a schedule slot at that time.
  const state = Core.normalizeState({
    medications: [{ id: "m1", name: "Vit D", times: ["08:37"] }],
    entries: [{ type: "medtaken", ts, medId: "m1", name: "Vit D" }] });
  assert.equal(Core.medSchedule(state, Core.dateKey(ts), ts)[0].status, "taken");
});

test("F21 surrogate-safe truncation at every string cap", () => {
  const note = "a".repeat(499) + "\u{1F600}" + "tail";
  const e = Core.normalizeEntry({ type: "water", ts: now, ml: 1, note });
  assert.equal(e.note.length, 499, "pair at the cap is dropped whole");
  assert.equal(JSON.parse(JSON.stringify(e)).note, e.note);
  const name = Core.normalizeMedication(
    { name: "b".repeat(79) + "\u{1F600}x", times: [] });
  assert.equal(name.name.length, 79);
  assert.equal(Core.safeSlice("ab\u{1F600}", 3), "ab");
  assert.equal(Core.safeSlice("ab\u{1F600}", 4), "ab\u{1F600}");
});

test("F1/F8/F9/F10/F13/F18/F20/F21 Android shell, build and icon generator", () => {
  const java = read("android/src/com/arj/healthforge/MainActivity.java");
  const manifest = read("android/AndroidManifest.xml");
  const build = read("android/build.py");
  const icons = read("tools/make_icons.py");
  const app = read("app.js");
  // F1 staged + in-APK asset hash asserts.
  assert.match(build, /staged asset differs/);
  assert.match(build, /APK asset differs/);
  assert.match(build, /hashlib\.sha256\(z\.read\("assets\/" \+ name\)\)/);
  // F7 outcome codes + partial delete + native busy guard.
  assert.match(java, /RESULT_CANCELED \? "cancelled" : "failed"/);
  assert.match(java, /notifySaved\("failed"\)/);
  assert.match(java, /deletePartial\(target\)/);
  assert.match(java, /DocumentsContract\.deleteDocument/);
  assert.match(java, /if \(pendingSaveText != null\) return;/);
  assert.doesNotMatch(java, /notifySaved\(false\)/);
  // F8 permission result reaches the page and is reflected in state.
  assert.match(java, /onRequestPermissionsResult/);
  assert.match(java, /__healthforgeNotifyPermission/);
  assert.match(java, /notificationsGranted/);
  assert.match(app, /window\.__healthforgeNotifyPermission/);
  assert.match(app, /state\.settings\.notify = false/);
  // F9/F10 private lock screen + content intent + singleTask.
  assert.match(java, /Notification\.VISIBILITY_PRIVATE/);
  assert.match(java, /setPublicVersion/);
  assert.match(java, /setContentIntent\(contentIntent\)/);
  assert.match(java, /FLAG_IMMUTABLE/);
  assert.match(manifest, /android:launchMode="singleTask"/);
  // F13 file access off, content access only for the import picker.
  assert.match(java, /setAllowFileAccess\(false\)/);
  assert.match(java, /setAllowUniversalAccessFromFileURLs\(false\)/);
  // F21 widened configChanges + FLAG_SECURE.
  for (const change of ["screenLayout", "smallestScreenSize", "keyboard",
      "locale", "layoutDirection", "fontScale", "density", "uiMode"]) {
    assert.ok(manifest.includes(change), change);
  }
  assert.match(java, /FLAG_SECURE/);
  // F18 generator builds a real maskable icon and the round launcher icon.
  assert.match(icons, /def maskable_icon/);
  assert.match(icons, /\(11, 11, 15, 255\)/);
  assert.match(icons, /ic_launcher_round\.png/);
  assert.doesNotMatch(icons, /\("icon-maskable-512\.png", 512\)/);
  // F19 e2e is portable: no hard-coded home paths, screenshots opt-in.
  const e2e = read("tests/browser-check.mjs");
  assert.doesNotMatch(e2e, /\/home\/hatch/);
  assert.match(e2e, /PLAYWRIGHT_CORE_PATH/);
  assert.match(e2e, /HF_SCREENSHOTS/);
  assert.match(e2e, /removeSampleBtn/);
});
