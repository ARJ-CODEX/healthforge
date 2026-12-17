# HealthForge lessons

Recorded during the 1.0.0 build (2026-12-16) for reuse in later A.R.J apps.

## Icon gloss leak

The first icon render leaked a gold gloss polygon outside the frame at the
top-left: the gloss layer was blurred after masking, so blur spread alpha
past the frame edge. Fix: blur first, then multiply alpha by the frame
mask, then composite. Verified by pixel checks (transparent corners, zero
white/off-white) and mask framing tests. Rule: any blur/glow must be
re-clipped to its frame after blurring, and icon QA must include pixel
assertions, not only visual inspection.

## Icon safe zone

A rounded-square frame inset by ~10% with a large corner radius fits
entirely inside the inscribed circle, so circle, squircle, and
rounded-square launcher masks crop zero opaque pixels while the artwork
stays large. Framing tests (`tools/test_icon_framing.py`) assert this
numerically at 192/96/48/32 px and emit a contact sheet as evidence.

## Health-data honesty

- Reminder capability must be stated as the shell actually behaves:
  in-app due list plus notifications while open; no guaranteed background
  alarms. Promising alarms the shell cannot deliver is a safety bug in a
  medication feature.
- Range validation rejects typos without diagnostic labels; BMI and goal
  defaults carry general-information framing everywhere they appear.
- Export is readable JSON and is labelled as such; never imply encryption
  that is not implemented.

## Statistics performance

`Math.min(...values)` spread over large arrays is a stack risk and slower
than a plain loop; trend statistics now use a single loop. Measured
JavaScript cost at the real 90-point UI maximum is ~0.1–0.25 ms, so Rust
was assessed and deferred with numbers (see `RUST_ASSESSMENT.md`).

## CSP and inline styles

Strict CSP `style-src 'self'` blocks every `style="..."` attribute; the
browser smoke test caught dozens of console errors from template inline
styles (dot colors, alignment, spacing). All presentation now lives in
CSS classes. Rule: grep shipped templates for `style=` and keep it at
zero; treat console errors in smoke tests as failures, not noise. Related:
`.icon-btn{display:grid}` overrode the `hidden` attribute, showing Back
on the home view — a global `[hidden]{display:none!important}` rule now
guards every component.

## Navigation state

Drawer, sheet, and tab each push one history entry; `popstate` closes
drawer first, then sheet, then navigates. Re-opening sheet content in
place (medication refresh) must replace, not push, history state or the
back button accumulates phantom steps.

## Android shell (inherited, re-verified)

Recursive class glob for d8 with compiled-vs-dex assertion, zipalign →
sign → verify → checksum inside the pipeline, predictive back, WebView
lifecycle teardown, file-chooser callback closed exactly once,
state-restore fallback, runtime-only asset whitelist, no internet
permission for a local-only app. Real-device install and launch remain
required before claiming completeness; static verification is not a
launch test.

## Heavy-test hardening (2026-12-16)

- **WebView blob downloads silently fail.** An `<a download>` to a blob URL
  does nothing in the Android shell without a DownloadListener, so backup
  export was dead on device while passing every browser test. Fix: native
  `saveText` bridge through `ACTION_CREATE_DOCUMENT` with a result
  callback (NoteForge pattern), blob path kept only as fallback. Rule:
  every export/share feature must be exercised through the shell path, not
  only in Chromium. The same gap applied to the web Notification API,
  which WebView does not provide; medication notifications now go through
  a native bridge with runtime permission, still only while open.
- **Unbounded list rendering freezes at the data cap.** Rendering all
  20,000 log rows blocked the main thread for over 30 s in headless
  Chromium. Lists now page (150 rows, Show more) and calendar/medication
  lists cap with an honest "showing first N" note. Rule: test every list
  at the storage cap, not at sample-data size.
- **Storage quota is smaller than the import limit.** localStorage holds
  ~5.2M chars here while imports allow 8 MB; a large import "succeeded"
  in memory and would vanish on restart, with the success toast hiding
  the storage-full warning. `save()` now returns success, import reverts
  on failure, and no path claims success after a failed save. Corrupt
  stored data is preserved under a side key instead of overwritten.
- **Replace must not push.** The medication sheet refresh called
  `openSheet` (pushState) then `replaceState`, still growing history by
  one phantom entry per toggle. Sheet content replacement is now an
  explicit `{replace:true}` path; verify with `history.length` deltas.
- **Modal means focus trap.** The sheet had `aria-modal` but Tab escaped
  to the page behind it (16 of 25 tabs). Trap Tab/Shift+Tab inside sheet
  and drawer, return focus to a connected element, mark the current tab
  with `aria-current`, and expose toggle state with `aria-pressed`.
- **Hostile numerics coerce creatively.** `Number([])` is 0, `Number([5])`
  is 5, and `"0x10"`/`"1e3"` parse — a crafted backup could invent
  readings. Numeric fields now accept only real numbers or plain decimal
  strings; timestamps must be numbers; medication slots must be real
  24-hour times.
- **Per-entry date formatting is the hot spot.** `dateKey()` per entry
  made day totals/calendar scans tens of ms at 20,000 entries. Day queries
  now compare against a DST-safe local-midnight range, and
  `entryTypesByDay` caches the current day while walking sorted entries.
- **Contrast and targets measured, not eyeballed.** White text on the
  vivid-red button gradient measured 4.17:1; button reds were darkened
  while keeping the brand accent elsewhere. Chips were 41.6 px tall and
  are now at least 44 px. The 84 px ring SVG overflowed its 72 px small-
  screen wrap; it now scales with the wrap.

- Icon framing lesson (2026-12-16): legacy launcher icons that fill 84-95% of the canvas get their frame cropped by circle/squircle launcher masks, and a missing roundIcon leaves round launchers to guess. Fix: inset launcher artwork to 75% of the 192px canvas with transparent padding, ship ic_launcher_round, declare android:roundIcon, and verify with a mask/size contact sheet (circle/squircle/rounded, 96/64/48/32) before release. Maskable icons must also be inset, not identical to the unmasked icon.

- **Back law (2026-12-17).** Root Back must ask Stay/Exit; internal Back is immediate unless unsaved data or a running operation would be lost, then Discard/Keep editing. The Android shell asks the page (`window.__arjBack()`) before any WebView history step, because history-first Back silently discarded dirty sheets in HealthForge. The page tracks form edits against their focus-time values (autosave/search/composer surfaces excluded per app) and exits only through the native `exitApp` bridge after the user chooses Exit; if the page cannot answer, the shell shows a native Stay/Exit dialog instead of finishing silently.

## Permanent-test audit group B (2026-12-17)

- Verified: backup round-trip preserves every entry (235/235 sample entries, read-back completeness), hostile backup rejected; reminder interval has no unref and pagehide cleanup exists.
- Maskable icon regenerated opaque full-bleed (glossy black) with artwork fitted to the 66/108 safe-circle width; previously transparent corners and/or artwork beyond the safe circle (Canvas excepted, see its note).
- Permanent regression tests: `tests/permanent-tests.test.mjs` (CSP/no inline styles, maskable opacity/safe circle, back-law presence, staged-APK dex completeness incl. inner classes + round icon + launcher inset, adversarial core inputs). E1 static/unit; Chromium CSP/overflow/back-dialog checks were E2 in the audit; real-phone install/launch/icon/back remains E4-pending and untested.
- Root Back verified in Chromium: single `__arjBack()` opens Stay/Exit, Back while dialog = Stay (single dialog, no stacking).
