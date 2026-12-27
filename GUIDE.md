# HealthForge User Guide

**Current version:** 1.0.5 (2026-12-27) · **Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/healthforge/releases) (tag `v1.0.5`)

HealthForge for Android. Private, local-only health tracking:
water, weight and BMI, sleep, steps and activity, heart rate, blood
pressure, glucose, mood, and medication reminders.

## Important: not medical advice

HealthForge is a personal tracking tool, not a medical device. It does not
diagnose, treat, or replace advice from a qualified health professional.
BMI ranges and goal defaults are general information only and may not fit
athletes, pregnancy, children, or many medical situations. If a reading
worries you or you feel unwell, contact a clinician or emergency services.
Never change medication because of this app.

## Start in one minute

1. Open **Today** and tap **+** (top right) or any quick-add card.
2. Set your height and daily goals in **More → Goals & profile** so BMI and
   the goal rings can be calculated.
3. There is no account and no cloud. Everything stays in this app's private
   storage on your phone.

## Today dashboard

- Three rings show today's water, steps, and sleep against your goals, with
  one-tap water buttons.
- Cards show latest weight with BMI, heart rate, blood pressure, and
  glucose. Tap a card to add a reading.
- Mood logs in one tap. Medication slots due today have **Mark taken**
  buttons.
- On an empty dashboard you can load 30 days of clearly labelled sample
  data to explore charts. Sample data is added alongside your own data
  and never replaces your profile, goals, or settings; remove exactly
  the sample rows any time with **Remove sample data** in
  **More → Backup & data**. While sample data is loaded a banner labels
  the dashboard and trends, log rows carry a Sample badge, and the
  clinician report, CSV export, pattern insights and medication
  adherence exclude sample data entirely.
- If saved data cannot be read, HealthForge shows a recovery notice on
  every tab: save the unreadable copy, import a backup to recover, or
  discard the kept copy. It never silently starts empty.

## Logging readings

- **Water**: millilitres, or fluid ounces in imperial units.
- **Weight**: kilograms or pounds; BMI uses your saved height.
- **Sleep**: hours plus optional 1–5 quality.
- **Steps / activity**: manual count with optional activity and minutes.
  HealthForge does not read phone sensors.
- **Heart rate**: beats per minute.
- **Blood pressure**: systolic over diastolic in mmHg, optional pulse.
- **Glucose**: mg/dL with context (fasting, before meal, after meal,
  bedtime, other).
- **Mood**: 1–5 scale.

Every entry can carry a date, time, and note. Implausible values are
rejected so a typo does not corrupt trends; check the units if a value is
refused. Numbers and dates always use English (en-US) formatting, even on
Persian or Arabic locale devices; Persian and Arabic digits you type are
converted to English digits.

## Medications and reminders

Add medications in **More → Medications**: name, dose, and up to 8 daily
times. Mark slots taken from Today or the Medications screen. Pause,
resume, or delete medications at any time; past taken entries stay in the
log.

**Refill tracking**: when adding a medication you can record the supply on
hand, units per dose (for example 0.5 for half a tablet), and a refill
reminder level. Marking a dose taken reduces the supply; deleting that
taken entry restores it. **Refill** adds a new pack or sets the exact
count after you count. The refill-by date is an estimate from your current
schedule. Today warns you when supply runs low.

**Adherence**: the Medications screen shows the last 30 days as a
percentage taken, with recent missed slots listed. It is based on your
current schedule and slots already due, starting from when the medication
was added; past schedule edits and pauses are not recorded, so treat it as
a log summary, not a judgement.

Medication notifications keep the medication name and dose off the lock
screen; tapping a notification opens HealthForge. Screenshots and screen
recording are blocked while HealthForge is open, to protect your log.

Honest limit: reminders appear inside the app. With notifications enabled
in **More → Settings** and notification permission granted, HealthForge
also posts a system notification while the app is open. This Android shell cannot guarantee
background alarms when the app is closed or the phone restarts. For critical
medication, also set a phone alarm and follow your clinician's
instructions.

## Clinician report and CSV export

**More → Report & export** builds a summary of your own log for a chosen
date range (presets or exact dates, up to 366 days) and chosen metrics,
including medication adherence and supply. Preview it first, then:

- **Print / Save PDF** opens the system print screen; print it or save a
  PDF there.
- **Save printable file** saves a self-contained report file through the
  system file picker.
- **Export CSV** saves one row per entry for spreadsheets. Notes and names
  are guarded so they cannot run as spreadsheet formulas.

The report contains health data: share it only with people you trust.
Cancelling the file picker saves nothing, and HealthForge says so.

## Custom metrics

**More → Custom metrics** lets you define your own metric — name, unit,
and a plausible range that only catches typos (for example temperature in
°C, or a pain score /10). Custom metrics appear in Quick add, Trends, the
report, and CSV. Deleting a definition keeps past entries readable in the
log, report, and CSV.

## Trends, calendar, and log

- **Trends** draws an animated chart per metric over 7, 30, or 90 days with
  average, range, change, days logged, and trend slope. Water, steps, and
  sleep are daily totals; other metrics show the last reading of each day.
- **Patterns in your log** describes plain-language correlations (for
  example sleep and next-day mood) over 90 days. A pattern is only
  described after at least 14 paired days, with the paired-day count shown.
  A pattern in a log does not prove cause and is not medical advice.
- **Calendar** shows a dot per kind of entry; tap a day to see its entries.
- **Log** lists entries newest first, filterable by type, with delete.
  Long histories load in pages with a **Show more entries** button so the
  app stays fast at the 20,000-entry limit.

## Goals, profile, and settings

Daily water, steps, and sleep goals, an optional target weight, and height
for BMI. Settings cover metric/imperial units, reduced motion (also
respecting the system setting), and in-app reminder notifications.

## Backup, import, privacy, and erasing

- **Export** in **More → Backup & data** writes a JSON backup through
  the system file picker. Keep it private: anyone with the file can read
  your health log. Export and import share the same 16 MB limit, so an
  exported backup can always be imported back; if anything would be
  left out of the backup, HealthForge tells you before saving.
- **Import** replaces all current data after confirmation. Invalid or
  hostile entries are dropped and reported; files over 16 MB are refused.
- HealthForge requests no internet permission and sends nothing anywhere.
- Deleting the app deletes its data. **Erase all data** removes everything
  after a double confirmation and cannot be undone.

## Pro and sponsor

Every tracking feature in this release is free and complete. A Pro tier is
planned architecture only; no Pro checkout is configured, so this build
never asks for payment details. Beware of copies that do. To support A.R.J, tap the coffee icon — it opens the official donate page.

## Troubleshooting

- **Value refused**: check unit and range under the field; diastolic must
  be lower than systolic.
- **BMI missing**: save height in Goals & profile and log a weight.
- **Reminder missing**: open the app for due slots, enable notifications,
  and keep a phone alarm for critical medication.
- **Import failed**: use a HealthForge version 1 backup under 16 MB.
- **Empty after reinstall**: app data is removed with the app; import your
  backup to restore.

## License

Copyright (c) A.R.J. All rights reserved. Proprietary A.R.J license; see
the `LICENSE` file.

## Back button

Pressing Android Back on the main screen asks **Stay** or **Exit** before HealthForge closes. Inside the app, Back closes the open panel or returns to the previous screen immediately. Entry, medication, goals and settings forms ask before discarding unsaved edits.
