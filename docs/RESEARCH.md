# HealthForge research notes

Generic summary of the standards and category research behind HealthForge
1.0.0 by A.R.J. No third-party product or person is named; findings are
stated as category patterns and applied in original code.

## Health-tracking category patterns

- Leading health trackers converge on: a today dashboard with goal rings,
  one-tap quick logging, per-metric history with charts, reminders, and a
  calendar or streak view. HealthForge implements all of these locally.
- Common paid gates in the category (advanced charts, history depth,
  exports, reminders) are free here where technically and economically
  feasible; the free tier is the complete tracker.
- Common failure modes avoided: account walls before first use, cloud
  dependence for basic logs, sensor-permission demands for manual data,
  diagnosis-like language, and streak mechanics that punish rest days.
  HealthForge is manual-entry, account-free, and uses neutral language.

## Health-information standards applied

- **BMI**: standard adult ranges (below 18.5; 18.5–24.9; 25–29.9; 30+)
  shown as general information with an explicit not-medical-advice
  disclaimer, because BMI does not fit every body or life stage.
- **Goals**: water, step, and sleep defaults are framed as adjustable
  starting points, not prescriptions; public-health guidance varies by
  age, body, climate, and condition, so the app never presents a default
  as a personal target.
- **Readings**: blood pressure is stored as systolic/diastolic mmHg with
  optional pulse; glucose as mg/dL with meal context; heart rate as bpm.
  Entry ranges reject implausible typos (for example diastolic above
  systolic) without labelling any reading normal or abnormal.
- **Medication safety**: reminders are adherence aids only. The app states
  its background-alarm limits plainly and directs critical medication to a
  phone alarm and clinician instructions.

## Privacy and security design

- **Local-only by construction**: no account, no analytics, no network
  code, CSP `connect-src 'none'`, and the Android manifest requests no
  internet permission. Data cannot leak through a channel that does not
  exist.
- **Storage**: app-private WebView storage; `allowBackup="false"` so the
  health log is not swept into platform cloud backups.
- **Hostile-safe import**: 8 MB cap, strict kind/version check, every
  entry and medication re-validated and range-checked, duplicate IDs
  removed, counts capped, unknown fields discarded, and import replaces
  data only after explicit confirmation with a dropped-entry report.
- **Injection safety**: all user text is escaped at render; notes and
  activity labels are never interpreted as markup. CSP `script-src 'self'`
  blocks inline script.
- **Export honesty**: the backup is readable JSON; the UI warns to keep it
  private instead of implying encryption that is not present.
- **No secrets**: no keys, tokens, wallet addresses, or checkout exist in
  this build; the Pro/sponsor path is inert configuration.

## Efficiency

- Single-page vanilla implementation, no framework or chart library;
  canvas charts with device-pixel-ratio capping, one animation frame loop
  cancelled on view change, hide, and unload.
- One 60-second reminder interval, cleared when hidden or closed; no
  zombie timers, workers, or connections.
- Statistics are O(n) over at most 90 daily points in the UI; entry count
  is capped at 20,000. See `RUST_ASSESSMENT.md` for measurements.
- Runtime-only asset whitelist in the APK; documentation and tests do not
  ship.

## Accessibility and platform standards

- Semantic landmarks, labelled controls, visible focus, 44px+ touch
  targets, readable type, no horizontal overflow at small widths or large
  fonts, and text that wraps instead of clipping.
- `prefers-reduced-motion` plus an in-app reduced-motion switch disable
  drawer, sheet, ring, and chart animation.
- English (en-US) numerals and dates are forced on every locale, with
  Persian/Arabic digit normalization on input, per the recorded A.R.J
  locale lesson.
- Android: predictive back, WebView lifecycle teardown, file-chooser
  callback closed exactly once, state-restore fallback, adaptive-icon
  safe-zone framing tested under circle, squircle, and rounded-square
  masks at 192/96/48/32 px with zero cropped pixels.
- Navigation: hamburger drawer with smooth slide animation, bottom tab
  bar, back button, sheet close, scrim, and Escape; back closes drawer or
  sheet before leaving a view. Unsaved-data prompts are used only where
  data could actually be lost (delete, import, erase, sample replace).
