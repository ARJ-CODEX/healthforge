# HealthForge

Private, local-only health tracking for Android. Part of the
FORGE family.

Track water, weight and BMI, sleep, steps and activity, heart rate, blood
pressure, glucose, and mood; keep a medication list with refill and
adherence tracking; export a clinician report or CSV; and see animated trend charts and a history calendar. No
account, no cloud, no internet permission: your health log stays on your
phone unless you export a backup yourself.

> HealthForge is a personal tracking tool, not a medical device. It does
> not diagnose, treat, or replace advice from a qualified health
> professional. See the disclaimer in the app and in `GUIDE.md`.

<!-- download-status:start -->
## Download

**Current version:** 1.0.5 (2026-12-27)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/healthforge/releases) (tag `v1.0.5`)

Version 1.0.5 is a native Android release. Download `HealthForge-1.0.5-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside HealthForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Features

- Today dashboard with animated water, steps, and sleep goal rings
- Quick-add logs for eight metrics, with notes and back-dating
- Weight with BMI from saved height; metric and imperial units
- Medication schedule with taken tracking, refill supply tracking with a
  refill-by estimate, 30-day adherence percentage, missed-dose history,
  in-app due reminders, optional system notifications while open, and
  honest background-alarm limits
- Clinician report for a chosen date range and metrics (print / save PDF,
  printable file) plus CSV export with spreadsheet-formula guarding
- Custom metrics (your name, unit, and plausible range) in quick add,
  trends, report, and CSV
- Plain-language correlation insights that stay silent until 14 paired
  days exist and never claim cause
- Animated canvas trend charts (7/30/90 days) with statistics
- History calendar and filterable log
- Backup export/import (hostile-safe), erase-all, opt-in sample data
- English (en-US) numbers and dates on every device locale
- Reduced-motion support, clear menus and back navigation
- Complete in-app guide and `GUIDE.md`

## Platform

Android only (signed APK in `release/`). No web or PWA release.

## Development

- `core.js` — pure, tested domain logic (validation, statistics, backup)
- `app.js` — UI, charts, reminders; `guide.js` — in-app guide text
- `npm test` — unit tests; `tests/browser-check.mjs` — Chromium smoke test
- `tools/make_icons.py` — icon generation; `tools/test_icon_framing.py` —
  launcher-mask framing tests with contact sheet
- `android/build.py` — hardened signed-APK pipeline (see `docs/LESSONS.md`)
- `docs/RESEARCH.md`, `docs/RUST_ASSESSMENT.md` — research and Rust decision

## License

Copyright (c) A.R.J. All rights reserved. Proprietary A.R.J license; see
`LICENSE`.

