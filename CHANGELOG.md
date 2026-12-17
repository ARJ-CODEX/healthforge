# Changelog

Official downloads: https://github.com/ARJ-CODEX/healthforge/releases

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
