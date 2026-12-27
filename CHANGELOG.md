# Changelog

Official downloads: https://github.com/ARJ-CODEX/healthforge/releases

## 1.0.5 - 2026-12-27

- Sample data honesty: a banner labels dashboard and trends while sample data is loaded, log rows carry a Sample badge, and the clinician report, CSV export, pattern insights and medication adherence exclude sample data with the exclusion counted in the report.
- Corrupt-data recovery: unreadable saved data now shows a notice on every tab with save-copy, import-backup and discard options instead of silently starting empty. Discarding is durable: the unreadable original is removed too, so the notice does not return on restart.
- Save safety: overwriting an existing file now preserves its previous contents first; if the write fails, the previous file is restored and the app says so honestly instead of claiming nothing was saved.
- Print honesty: printing never freezes the app while waiting, and the app only says the system print screen is opening when the shell confirms the print job started; otherwise it offers the printable file.

- Clinician report, free: chosen metrics and date range with medication adherence, preview, print / save PDF through the system print screen, a printable report file, and CSV export with spreadsheet-formula guarding, all saved through the system file picker with honest cancel outcomes.
- Medication depth, free: refill supply tracking with units per dose, refill-by estimate and low-supply warning; 30-day adherence percentage and missed-dose history based on the current schedule.
- Custom metrics, free: your own name, unit and plausible range in quick add, trends, report and CSV; deleting a definition keeps past entries.
- Correlation insights in Trends: plain-language patterns over 90 days, described only after 14 paired days with the count shown; never a cause claim and never medical advice.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.4 - 2026-12-27

- Removed the standalone credit text from the app interface; the © A.R.J line under the A.R.J link icons remains.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.3 - 2026-12-26

- A.R.J link icons update: the three circular icons (GitHub, apps home, and coffee donate) now use the updated padded apps-home artwork so the whole A/J mark stays inside the circle, with © A.R.J and no year.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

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
