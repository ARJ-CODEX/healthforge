# Changelog

Official downloads: https://github.com/ARJ-CODEX/healthforge/releases

## 1.0.2 - 2026-12-24

- Back law: pressing Back on the main screen now asks Stay/Exit before closing; unsaved form edits ask Discard/Keep editing instead of being lost silently. Ordinary internal Back stays immediate.
- Sample data is additive and removable on its own: loading it no longer overwrites height, goals, or settings, and removing it no longer erases real entries.
- Back-dated entries are ordered by their actual date in the latest values, daily series, and charts.
- Backup export and import share one size ceiling, anything dropped by a limit is reported, and imports verify the saved result before reporting success.
- Android export reports its real outcome (saved, cancelled, failed, or too large), medication notifications keep details off the lock screen, and the Android build verifies that shipped assets match the current source.

## 1.0.1

- Back law: pressing Back on the main screen now asks Stay/Exit before closing; unsaved form edits (and running work where applicable) ask Discard/Keep editing instead of being lost silently. Ordinary internal Back stays immediate.

## 1.0.0

- First HealthForge release for Android by A.R.J.
- Dashboard with goal rings; water, weight/BMI, sleep, steps, heart rate,
  blood pressure, glucose, and mood logs.
- Medication list with in-app due reminders and honest shell limits.
- Animated trend charts, history calendar, filterable log.
- Local-only storage, hostile-safe backup export/import, erase-all.
- English (en-US) numerals and dates on every locale; reduced motion.
- Signed APK with checksums and release notes.
- Hardening pass after heavy testing: backup export through the system
  file picker (WebView blob downloads silently fail), optional system
  notifications while open, paged history log for large data sets,
  focus-trapped sheets, no phantom back steps, strict hostile-import
  numerics, and honest storage-full handling on import.
