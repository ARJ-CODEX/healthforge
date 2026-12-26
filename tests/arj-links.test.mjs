/* A.R.J links by A.R.J: menu-only. The tab bar already fills the
   bottom of the screen, so no footer bar is stacked above it; the
   one icon set + copy line live in the drawer footer and #main
   reclaims the old strip. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const URLS = ["https://github.com/ARJ-CODEX", "https://arj-apps.pages.dev",
              "https://arj-donate.pages.dev"];

test("one menu link row, exact URLs/order, copy under it, no footer bar", () => {
  const html = read("index.html");
  const navs = [...html.matchAll(/<nav class="arj-links"[^>]*>(.*?)<\/nav>/g)];
  assert.equal(navs.length, 1, "exactly one A.R.J icon set (menu-only)");
  assert.deepEqual([...navs[0][1].matchAll(/href="([^"]+)"/g)].map(m => m[1]), URLS);
  assert.ok(html.indexOf('id="drawer"') < html.indexOf('class="arj-links"'),
    "icon set is inside the drawer");
  assert.match(html, /<\/nav>\s*<p class="arj-copy">© A\.R\.J<\/p>/);
  assert.doesNotMatch(html, /arj-footer/, "no footer bar stacked above tab bar");
  assert.doesNotMatch(html, /© A\.R\.J \d/, "no year");
  /* Tab bar is the last bottom chrome in the shell. */
  assert.ok(html.indexOf('id="main"') < html.indexOf('id="tabbar"'));
});

test("no reserved strip: 100dvh shell, #main only scroller, tab bar in-flow", () => {
  const css = read("style.css");
  assert.match(css, /#app\{[^}]*height:100dvh;[^}]*overflow:hidden\}/);
  assert.match(css, /#main\{flex:1 1 auto;min-height:0;overflow-y:auto;/);
  assert.doesNotMatch(css, /arj-footer/, "footer bar removed in all states");
  assert.match(css, /#tabbar\{flex:0 0 auto;width:100%;/);
  assert.doesNotMatch(css, /#tabbar\{[^}]*position:(fixed|absolute)/,
    "tab bar must not float over content");
  assert.match(css, /\.arj-links a\{width:46px;height:46px;[^}]*border-radius:50%/);
  /* Toast sits just above the tab bar (no footer strip to clear). */
  assert.match(css, /#toast\{[^}]*bottom:calc\(var\(--tabbar-h\) \+ env\(safe-area-inset-bottom\) \+ 16px\)/);
});

test("drawer footer pinned clear of menu items", () => {
  const css = read("style.css");
  assert.match(css, /#drawer\{[^}]*overflow:hidden;/);
  assert.match(css, /#drawerNav\{[^}]*flex:1;min-height:0;overflow-y:auto\}/);
  assert.match(css, /\.drawer-foot\{flex:0 0 auto;/);
});
