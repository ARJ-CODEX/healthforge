/* HealthForge in-app guide. Copyright (c) A.R.J. All rights reserved. */
(function (root) {
  "use strict";
  root.HealthForgeGuide = [
    { title: "Download", body: ["Current version: 1.0.3 (2026-12-26)", "Official downloads: GitHub Releases: https://github.com/ARJ-CODEX/healthforge/releases (tag v1.0.3)", "Version 1.0.3 is a native Android release by A.R.J. Download HealthForge-1.0.3-android.apk from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.", "Verify before installing", "Download only from the official GitHub Releases page above. Verify the SHA-256 checksum of every downloaded asset against SHA256SUMS published with this release before installing; checksum verification does not replace code signing. No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete. See CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."] },
    { title: "Start in one minute", body: [
      "Open Today and tap + (top right) or any quick-add card to record water, weight, sleep, steps, heart rate, blood pressure, glucose, or mood.",
      "Set your height and daily goals in More, then Goals & profile, so BMI and the goal rings can be calculated.",
      "HealthForge has no account and no cloud. Everything stays in this app's private storage on your phone."] },
    { title: "Important: not medical advice", body: [
      "HealthForge is a personal tracking tool, not a medical device. It does not diagnose, treat, or replace advice from a qualified health professional.",
      "BMI ranges and goal defaults are general information only. They may not fit athletes, pregnancy, children, or many medical situations.",
      "If a reading worries you or you feel unwell, contact a clinician or emergency services. Never change medication because of this app."] },
    { title: "Today dashboard", body: [
      "The three rings show today's water, steps, and sleep against your goals. Tap a ring card's + water buttons to add a glass quickly.",
      "Cards show your latest weight with BMI, heart rate, blood pressure, glucose, and mood. Tap any card to add a new reading.",
      "Medication slots due today appear with Mark taken buttons. Mood can be logged with one tap."] },
    { title: "Logging readings", body: [
      "Water: millilitres (or fluid ounces in imperial units). Weight: kilograms or pounds; BMI uses your saved height.",
      "Sleep: hours slept and an optional 1-5 quality score. Steps: a manual count with optional activity and minutes; HealthForge does not read phone sensors.",
      "Heart rate: beats per minute. Blood pressure: systolic over diastolic in mmHg, with optional pulse. Glucose: mg/dL with context such as fasting or after meal.",
      "Every entry can carry a date, time, and note. Implausible values are rejected so a typo does not corrupt your trends; check the units if a value is refused.",
      "Numbers and dates always use English (en-US) formatting, even on Persian or Arabic locale devices. Persian and Arabic digits you type are converted to English digits."] },
    { title: "Medications and reminders", body: [
      "Add medications in More, then Medications: name, dose, and up to 8 daily times. Mark each slot taken from Today or the Medications screen.",
      "Medication notifications keep the medication name and dose off the lock screen, and tapping a notification opens HealthForge. Screenshots and screen recording are blocked while HealthForge is open.",
      "Honest limit: reminders appear inside the app. If you enable notifications in More, then Settings, HealthForge can also post a system notification while the app is open, if you grant notification permission. The setting reflects the real system permission: if permission is denied, notifications turn off and in-app reminders still work.",
      "This Android shell cannot guarantee background alarms when the app is closed or the phone restarts. For critical medication, also set a phone alarm or use a dedicated reminder app, and follow your clinician's instructions."] },
    { title: "Trends and calendar", body: [
      "Trends draws an animated chart for each metric over 7, 30, or 90 days, with average, lowest, highest, and change. Water, steps, and sleep are daily totals; other metrics show the last reading of each day.",
      "The Calendar shows a dot for each kind of entry. Tap a day to see everything recorded that day.",
      "The Log tab lists all entries newest first. Filter by type, and delete any entry with its Delete button."] },
    { title: "Goals, profile, and settings", body: [
      "Goals: daily water, steps, and sleep targets, plus an optional target weight. Defaults are starting points, not prescriptions; adjust them with professional guidance if needed.",
      "Profile: height for BMI. Settings: metric or imperial units, reduced motion, and in-app reminder notifications.",
      "Reduced motion turns off animations. HealthForge also respects your phone's system reduced-motion setting."] },
    { title: "Backup, import, and privacy", body: [
      "Export a backup in More, then Backup & data. The JSON file contains your entries, medications, goals, and settings. Keep it somewhere private; anyone with the file can read your health log.",
      "Import replaces all current data with the backup after confirmation. Invalid or hostile entries inside a file are dropped and reported, and files over 16 MB are refused. Export uses the same 16 MB limit, so an exported backup can always be imported back; anything that would be left out is reported before saving.",
      "HealthForge requests no internet permission and sends nothing anywhere. Deleting the app deletes its data, so export a backup first if you want to keep it.",
      "Erase all data in Backup & data removes everything from this phone after a double confirmation. This cannot be undone."] },
    { title: "Sample data", body: [
      "On an empty dashboard, or in More, then Backup & data, you can add 30 days of clearly labelled sample data to explore charts and the calendar.",
      "Sample data is added alongside your own data and never replaces your profile, goals, or settings. Sample entries carry a 'Sample data' note and a sample flag.",
      "Remove exactly the sample entries and sample medication any time with Remove sample data in More, then Backup & data. Your own data is kept."] },
    { title: "Pro and sponsor", body: [
      "Every tracking feature in this release is free and complete. A Pro tier is planned architecture only.",
      "No Pro checkout is configured in this build, so HealthForge will never ask for payment details here. Beware of copies that do. To support A.R.J, tap the coffee icon — it opens the official donate page."] },
    { title: "Troubleshooting", body: [
      "A value was refused: check the unit and range shown under the field, for example blood pressure diastolic must be lower than systolic.",
      "BMI is missing: save your height in Goals & profile and log a weight.",
      "A reminder did not appear: open the app to see due slots, enable notifications in Settings, and keep a phone alarm for critical medication; background alarms are not guaranteed by this shell.",
      "Import failed: use a backup exported by HealthForge version 1, under 16 MB, and do not edit its structure by hand.",
      "Data looks empty after reinstalling: app data is removed with the app. Import your exported backup to restore it."] },
    { title: "About", body: [
      "HealthForge is part of the FORGE family by A.R.J.",
      "Copyright (c) A.R.J. All rights reserved. See the LICENSE file in the project for the proprietary A.R.J license."] },
    { title: "Back button", body: [
      "Pressing Android Back on the main screen asks Stay or Exit before HealthForge closes.",
      "Inside the app, Back closes the open panel or returns to the previous screen immediately. Entry, medication, goals and settings forms ask before discarding unsaved edits." ] }
  ];
})(typeof self !== "undefined" ? self : this);
