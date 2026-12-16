# HealthForge

Private, local-only health tracking for Android, by A.R.J. Part of the
FORGE family. Project home: github.com/ARJ-CODEX.

Track water, weight and BMI, sleep, steps and activity, heart rate, blood
pressure, glucose, and mood; keep a medication list with in-app due
reminders; and see animated trend charts and a history calendar. No
account, no cloud, no internet permission: your health log stays on your
phone unless you export a backup yourself.

> HealthForge is a personal tracking tool, not a medical device. It does
> not diagnose, treat, or replace advice from a qualified health
> professional. See the disclaimer in the app and in `GUIDE.md`.

## Features

- Today dashboard with animated water, steps, and sleep goal rings
- Quick-add logs for eight metrics, with notes and back-dating
- Weight with BMI from saved height; metric and imperial units
- Medication schedule with taken tracking, in-app due reminders, optional
  system notifications while open, and honest background-alarm limits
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

Official GitHub: https://github.com/ARJ-CODEX/healthforge
