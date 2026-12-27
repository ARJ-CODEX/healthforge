/* MiniMax fresh6 DO NOT SEND regressions:
   1) Goals form silently cleared height/target weight on a typo and
      toasted false success (invalid parse == empty);
   2) an entry up to 366 days in the future was accepted and posed
      as the "latest" reading. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

test("parseNumericField keeps empty distinct from invalid (boundary/fuzz)", () => {
  assert.deepEqual(Core.parseNumericField(""), { state: "empty", value: null });
  assert.deepEqual(Core.parseNumericField("   "), { state: "empty", value: null });
  assert.deepEqual(Core.parseNumericField(null), { state: "empty", value: null });
  for (const bad of ["abc", "17a", "1e2", "--5", "17,2", "NaN", "Infinity",
                     "0x10", "+", ".", "1.2.3", "١٧a"])
    assert.equal(Core.parseNumericField(bad).state, "invalid", bad);
  for (const [raw, want] of [["172", 172], [" 65.5 ", 65.5], [".5", 0.5],
                             ["+5", 5], ["۱۷۲", 172], ["٦٥", 65]])
    assert.deepEqual(Core.parseNumericField(raw), { state: "ok", value: want }, raw);
  /* Property fuzz: never ok with a non-finite value. */
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const chars = "0123456789.+-eExX,abc ";
  for (let i = 0; i < 2000; i++) {
    const s = Array.from({ length: 1 + Math.floor(rnd() * 8) },
      () => chars[Math.floor(rnd() * chars.length)]).join("");
    const r = Core.parseNumericField(s);
    if (r.state === "ok") assert.ok(Number.isFinite(r.value), s);
    if (s.trim() === "") assert.equal(r.state, "empty", s);
  }
});

test("goals form rejects typos without clearing or false success", () => {
  const goals = app.slice(app.indexOf('$("#goalForm")'));
  assert.match(goals, /Core\.parseNumericField/);
  assert.match(goals, /f\.state === "invalid"/);
  assert.match(goals, /Nothing was changed/);
  /* The invalid branch returns before candidate/save/toast. */
  const bad = goals.indexOf('"invalid"');
  assert.ok(bad < goals.indexOf("const candidate"), "error before candidate");
  assert.ok(bad < goals.indexOf('savedToast(ok, "Goals saved.")'), "error before success toast");
  /* All five goal fields are covered, not only height/target. */
  for (const id of ["#gHeight", "#gWater", "#gSteps", "#gSleep", "#gWeight"])
    assert.ok(goals.includes(`"${id}"`), id);
});

test("future entries rejected beyond 24h tolerance; latest ignores stored future", () => {
  const now = Date.now(), day = 86400000;
  const mk = (ts) => Core.normalizeEntry({ type: "weight", ts, kg: 70 });
  assert.ok(mk(now), "now ok");
  assert.ok(mk(now + 23 * 3600000), "within tolerance ok");
  assert.equal(mk(now + 25 * 3600000), null, "beyond tolerance rejected");
  assert.equal(mk(now + 366 * day), null, "366d future rejected");
  assert.equal(mk(now + 2 * day), null, "2d future rejected");
  /* Import path drops future entries instead of keeping them. */
  const s = Core.normalizeState({ entries: [
    { type: "weight", ts: now, kg: 80 },
    { type: "weight", ts: now + 366 * day, kg: 60 }] });
  assert.equal(s.entries.length, 1);
  assert.equal(Core.latest(s, "weight").kg, 80);
  /* Pre-existing stored future record never poses as latest. */
  const stored = { entries: [
    { type: "weight", ts: now, kg: 80 },
    { type: "weight", ts: now + 366 * day, kg: 60 }] };
  assert.equal(Core.latest(stored, "weight").kg, 80);
  /* Entry form explains the future rejection. */
  assert.match(app, /That date is in the future/);
});
