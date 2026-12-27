/* MiniMax fresh4 DO NOT SEND regressions:
   1) failed save overwriting an existing file destroyed it + "nothing
      was saved" lie;
   2) Discard copy non-durable (original still under main key);
   3) false print toast when native print never started. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const java = () => read("android/src/com/arj/healthforge/MainActivity.java");

function nativeEnv(outcome) {
  const win = { HealthForgeNative: { saveText() {
    setTimeout(() => win.__healthforgeSaved(outcome), 0);
  } } };
  return { window: win, setTimeout, clearTimeout };
}

test("failed-restored / failed-damaged outcomes reach the page distinctly", async () => {
  for (const outcome of ["failed-restored", "failed-damaged"]) {
    const r = await Core.saveTextFile(nativeEnv(outcome), "b.json",
      "application/json", "{}");
    assert.equal(r.ok, false);
    assert.equal(r.reason, outcome);
  }
});

test("no 'nothing was saved' lie on generic save failure", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /failed, so nothing was saved/);
  assert.match(app, /previous file was restored unchanged/);
  assert.match(app, /previous file may have changed/);
  assert.match(app, /No new file was saved/);
});

test("native write preserves existing file before truncating", () => {
  const j = java();
  assert.match(j, /openInputStream\(target\)/);
  assert.match(j, /previous = buf\.toByteArray\(\)/);
  assert.match(j, /return "failed-restored"/);
  assert.match(j, /return "failed-damaged"/);
  /* deletePartial only for a brand-new partial, never an existing file */
  assert.match(j, /if \(!existed\) \{ deletePartial\(target\); return "failed"; \}/);
  const readAt = j.indexOf("openInputStream(target)");
  const truncAt = j.indexOf('openOutputStream(target, "wt")');
  assert.ok(readAt > 0 && truncAt > readAt, "preserve before truncate");
});

test("discard copy removes main key too, durably", () => {
  const app = read("app.js");
  assert.match(app, /mainRaw === corruptRaw/);
  assert.match(app, /if \(mainUnreadable\) \{ localStorage\.removeItem\(KEY\); mainRemoved = true; \}/);
  assert.match(app, /mainRemoved && localStorage\.getItem\(KEY\) !== null/);
});

test("print toast only when shell confirms print started", () => {
  const app = read("app.js");
  const j = java();
  /* fresh7: async bridge; shell confirms via __healthforgePrint. */
  assert.match(j, /public void printReport/);
  assert.match(j, /notifyPrint\("started"\)/);
  assert.match(app, /window\.__healthforgePrint = \(outcome\)/);
  assert.match(app, /The print screen could not be opened/);
  const toastAt = app.indexOf("Opening the system print screen");
  const guardAt = app.indexOf('outcome === "started"');
  assert.ok(guardAt > 0 && toastAt > guardAt, "toast behind started guard");
});
