/* HealthForge round-2 MiniMax regression tests by A.R.J.
   Round 2's stated blocker (import writes unchecked via a core.js
   importData()/PREIMPORT_KEY) does not exist in this app: the real
   import path checks save(), rolls back, and reports honestly. These
   tests pin that real path plus the three verified round-2 gaps:
   save() read-back verification, Android 15 top safe-area inset, and
   cross-tab storage-event reload queued behind open panels. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const app = read("app.js");

test("import quota failure rolls back and never claims success", () => {
  const at = app.indexOf('$("#importFile").addEventListener');
  assert.ok(at >= 0);
  const handler = app.slice(at, app.indexOf("/* ---------- Guide", at));
  assert.match(handler, /const previous = state;/);
  assert.match(handler, /state = result\.state;/);
  assert.match(handler, /if \(!save\(\)\) \{/);
  assert.match(handler, /state = previous;/);
  assert.match(handler, /Import refused: this backup is too large/);
  assert.match(handler, /Your current data was kept\./);
  // Success toast only after the checked save.
  assert.ok(handler.indexOf("if (!save())") <
    handler.indexOf("Backup imported:"));
  // The round-2 hallucinated paths must stay absent.
  assert.doesNotMatch(app + read("core.js"), /importData|PREIMPORT_KEY/);
});

test("save() verifies the write by reading it back", () => {
  const at = app.indexOf("function save()");
  const body = app.slice(at, app.indexOf("const FULL_MSG", at));
  assert.match(body, /const text = JSON\.stringify\(state\);/);
  assert.match(body, /localStorage\.setItem\(KEY, text\);/);
  assert.match(body, /return localStorage\.getItem\(KEY\) === text;/);
  assert.match(body, /catch \{ return false; \}/);
});

test("topbar clears the Android 15 status bar (safe-area inset top)", () => {
  const css = read("style.css");
  const topbar = css.slice(css.indexOf("#topbar{"), css.indexOf(".brand-icon"));
  assert.match(topbar, /env\(safe-area-inset-top\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
});

test("cross-tab storage change reloads, queued behind open panels", () => {
  assert.match(app, /window\.addEventListener\("storage", \(ev\) => \{/);
  assert.match(app, /if \(ev\.key !== KEY\) return;/);
  assert.match(app, /pendingExternalReload = true;/);
  assert.match(app, /Data changed in another tab/);
  assert.match(app, /function applyExternalReload\(\)/);
  // Queued reload is applied when the sheet and drawer close.
  const sheetAt = app.indexOf("function closeSheet");
  const closeSheet = app.slice(sheetAt,
    app.indexOf('$("#sheetClose")', sheetAt));
  assert.match(closeSheet, /applyExternalReload\(\);/);
  const drawerAt = app.indexOf("function closeDrawer");
  const closeDrawer = app.slice(drawerAt,
    app.indexOf('$("#menuBtn").addEventListener', drawerAt));
  assert.match(closeDrawer, /applyExternalReload\(\);/);
  // Immediate path reloads state and re-renders with a notice.
  assert.match(app, /state = load\(\);\s+render\(\);\s+toast\("Data updated from another tab\."\);/);
});
