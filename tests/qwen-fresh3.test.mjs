/* Qwen fresh2 DO NOT SEND regressions: B4 sink expiry race, corrupt
   key after Erase all, failed-save ghost, fixed MIME, roundRect/dvh
   old WebView, fake sample height/weight. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("B4 sink never expires: very late callback cannot settle next save", async () => {
  const win = { HealthForgeNative: { saveText: () => {} } };
  const timers = [];
  const env = { window: win, saveTimeoutMs: 5, saveLateGraceMs: 5,
    setTimeout: (fn, ms) => { timers.push(fn); return setTimeout(fn, ms); },
    clearTimeout };
  const timed = await Core.saveTextFile(env, "x.json", "application/json", "{}");
  assert.equal(timed.reason, "timeout");
  await new Promise((r) => setTimeout(r, 30)); // past old 60s-style grace
  const busy = await Core.saveTextFile(env, "y.json", "application/json", "{}");
  assert.equal(busy.busy, true, "busy holds until late callback arrives");
  win.__healthforgeSaved("saved"); // consumed by sink
  const next = Core.saveTextFile(env, "y.json", "application/json", "{}");
  win.__healthforgeSaved("cancelled");
  assert.equal((await next).cancelled, true);
});

test("sample load/remove never creates fake height or target weight", () => {
  const added = Core.addSampleData(Core.defaultState(), Date.now());
  assert.equal(added.state.profile.heightCm, null);
  assert.equal(added.state.goals.weightKg, null);
  const removed = Core.removeSampleData(added.state);
  assert.equal(removed.state.profile.heightCm, null);
  assert.equal(removed.state.goals.weightKg, null);
});

test("erase all removes corrupt side key; failed save leaves no ghost", () => {
  const app = read("app.js");
  assert.match(app, /removeItem\(KEY \+ "\.corrupt"\)/);
  assert.match(app, /if \(!ok\) state\.entries = state\.entries\.filter/);
  assert.match(app, /No ghost entry: roll back and keep the form open/);
  assert.match(app, /if \(!ok\) med\.active = !med\.active/);
  assert.match(app, /if \(!ok\) state\.medications = prevMeds/);
  assert.match(app, /if \(!ok\) \{ state = previous; toast\(FULL_MSG\); return; \}/);
  assert.match(app, /revertSettings/);
});

test("native MIME is caller MIME allowlisted, not fixed JSON", () => {
  const java = read("android/src/com/arj/healthforge/MainActivity.java");
  assert.match(java, /"text\/csv"\.equals\(mime\)/);
  assert.match(java, /intent\.setType\(safeMime\)/);
  assert.doesNotMatch(java, /intent\.setType\("application\/json"\)/);
});

test("old WebView: roundRect fallback and vh before dvh", () => {
  assert.match(read("app.js"), /if \(ctx\.roundRect\)/);
  assert.match(read("app.js"), /else ctx\.rect\(/);
  const css = read("style.css");
  assert.match(css, /height:100vh;height:100dvh/);
  assert.match(css, /max-height:92vh;max-height:92dvh/);
});
