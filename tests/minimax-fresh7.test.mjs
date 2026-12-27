/* MiniMax fresh7 DO NOT SEND regression:
   N1 doctor-report print path freeze-and-lie. The native bridge was
   synchronous: @JavascriptInterface blocks page JS, and printReport
   latch-waited up to 10s for the UI thread, freezing the page; on
   timeout it reported failure while the queued UI runnable could
   still open the print screen afterwards. Fix: async bridge, real
   outcome via window.__healthforgePrint('started'|'failed'|'done'),
   unknown-confirmation wording, print area kept until job terminal. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const app = read("app.js");
const java = read("android/src/com/arj/healthforge/MainActivity.java");

test("native print bridge never blocks page JS (no latch wait)", () => {
  assert.match(java, /public void printReport\(final String jobName\)/);
  assert.doesNotMatch(java, /CountDownLatch/);
  assert.doesNotMatch(java, /public boolean printReport/);
  /* Started only after PrintManager accepted a real job. */
  const pmAt = java.indexOf("PrintJob job = pm.print(");
  const startedAt = java.indexOf('notifyPrint("started")');
  assert.ok(pmAt > 0 && startedAt > pmAt, "started after pm.print");
  assert.match(java, /if \(job == null\)/);
  assert.match(java, /notifyPrint\("failed"\)/);
});

test("print area kept until job terminal, then done clears it", () => {
  assert.match(java, /job\.isCompleted\(\) \|\| job\.isCancelled\(\)/);
  assert.match(java, /notifyPrint\("done"\)/);
  assert.match(java, /printHandler\.removeCallbacksAndMessages\(null\)/);
  /* Sheet close must not blank a rendering print job. */
  assert.match(app, /if \(!printPending\) clearPrintReport\(\);/);
  assert.match(app, /outcome === "done"[\s\S]{0,120}endPrint\(\)/);
});

test("page claims nothing before shell confirmation; timeout is unknown", () => {
  const handler = app.slice(app.indexOf('$("#repPrintBtn")'));
  const cbAt = handler.indexOf("window.__healthforgePrint = (outcome)");
  const callAt = handler.indexOf("native.printReport(");
  assert.ok(cbAt > 0 && callAt > cbAt, "callback installed before call");
  const toastAt = handler.indexOf("Opening the system print screen");
  const startedAt = handler.indexOf('outcome === "started"');
  assert.ok(startedAt > 0 && toastAt > startedAt, "toast behind started");
  assert.match(handler, /has not confirmed yet/);
  assert.doesNotMatch(handler, /started = native\.printReport/);
  /* Busy guard: second tap cannot start a second job. */
  assert.match(handler, /if \(printPending\) \{/);
  assert.match(java, /if \(printPending\) \{ notifyPrint\("failed"\); return; \}/);
});

test("web print path clears report on afterprint, claims no outcome", () => {
  assert.match(app, /addEventListener\("afterprint", done\)/);
  assert.match(app, /removeEventListener\("afterprint", done\)/);
});
