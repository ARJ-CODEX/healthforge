/* HealthForge core logic. Copyright (c) A.R.J. All rights reserved.
   Private, local-only health tracking. Not medical advice. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.HealthForgeCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const VERSION = 1;
  /* One unified backup cap: export, import, the native save bridge
     (MAX_SAVE_CHARS in MainActivity.java) and saveTextFile all refuse
     above the same 16,000,000-byte limit, so an exported backup can
     always be imported back. */
  const LIMITS = Object.freeze({
    entries: 20000, medications: 100, medName: 80, dose: 60, note: 500,
    activity: 60, importBytes: 16_000_000, exportBytes: 16_000_000,
    saveBytes: 16_000_000, timesPerMed: 8, customMetrics: 20,
    metricName: 40, metricUnit: 16, reportDays: 366
  });
  const TYPES = Object.freeze(["water", "weight", "sleep", "steps", "heart",
    "bp", "glucose", "mood", "medtaken", "custom"]);
  const TYPE_LABEL = Object.freeze({
    water: "Water", weight: "Weight", sleep: "Sleep", steps: "Steps / activity",
    heart: "Heart rate", bp: "Blood pressure", glucose: "Glucose",
    mood: "Mood", medtaken: "Medication taken", custom: "Custom metric"
  });
  /* Plausible-entry ranges: reject typos, never diagnose. */
  const RANGES = Object.freeze({
    ml: [1, 5000], kg: [20, 400], hours: [0.1, 24], quality: [1, 5],
    count: [0, 200000], minutes: [0, 1440], bpm: [25, 240],
    sys: [50, 300], dia: [30, 200], pulse: [25, 240],
    mgdl: [20, 900], score: [1, 5], heightCm: [80, 260]
  });
  const SUPPORT_CONFIG = Object.freeze({ checkoutUrl: "", sponsorUrl: "https://arj-donate.pages.dev",
    crypto: Object.freeze({ enabled: false, provider: "", wallets: Object.freeze([]) }) });
  const FEATURES = Object.freeze([
    { id: "dashboard", tier: "free", label: "Health dashboard with daily goal rings" },
    { id: "logs", tier: "free", label: "Water, weight/BMI, sleep, steps, heart rate, blood pressure, glucose, and mood logs" },
    { id: "meds", tier: "free", label: "Medication list with in-app due reminders" },
    { id: "trends", tier: "free", label: "Animated trend charts and history calendar" },
    { id: "backup", tier: "free", label: "Local-only data with backup export and import" },
    { id: "report", tier: "free", label: "Clinician report (print/PDF), CSV export, and custom metrics" },
    { id: "adherence", tier: "free", label: "Medication refill tracking, adherence, and missed-dose history" },
    { id: "insights", tier: "free", label: "Sample-honest correlation insights in plain language" }
  ]);
  const DISCLAIMER = "HealthForge is a personal tracking tool, not a medical device. " +
    "It does not diagnose, treat, or replace advice from a qualified health professional. " +
    "If a reading worries you or you feel unwell, contact a clinician or emergency services.";

  /* Surrogate-safe truncation: never split a surrogate pair at the cap,
     which would leave a lone surrogate in storage and in backups. */
  const safeSlice = (v, max) => {
    if (v.length <= max) return v;
    let end = max;
    const c = v.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end -= 1;
    return v.slice(0, end);
  };
  const str = (v, max) => (typeof v === "string" ? safeSlice(v.replace(/\u0000/g, ""), max) : "");
  /* Strict numeric coercion: only real numbers or plain decimal strings
     (after digit normalization). Arrays, booleans, hex and exponent
     strings from a hostile backup must not silently become values. */
  const strictNum = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v !== "string") return null;
    const s = normalizeDigits(v).trim();
    /* Plain decimal spellings people actually type: 5, 5., .5, +5, -.5.
       Hex, exponent, thousands separators and bare signs stay refused. */
    return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : null;
  };
  /* Form-field parse that keeps empty distinct from invalid: a typo
     must never be treated as "clear this value" (silent data loss). */
  const parseNumericField = (v) => {
    const t = normalizeDigits(v == null ? "" : v).trim();
    if (t === "") return { state: "empty", value: null };
    const n = strictNum(t);
    return n == null ? { state: "invalid", value: null }
                     : { state: "ok", value: n };
  };
  /* Entries are records of the past: allow 24h for clock/timezone
     skew, never months into the future (a future entry would pose
     as the "latest" reading). */
  const FUTURE_TOLERANCE_MS = 86400000;
  const clampNum = (v, lo, hi) => {
    const n = strictNum(v);
    return n == null ? null : Math.min(hi, Math.max(lo, n));
  };
  let counter = 0;
  function uid(prefix) {
    counter = (counter + 1) % 1000000;
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + counter.toString(36) +
      Math.floor(Math.random() * 0xffffff).toString(36);
  }
  const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
  const safeId = (v, prefix) => (typeof v === "string" && SAFE_ID.test(v) ? v : uid(prefix));

  /* ---- English numerals/dates even on Persian/Arabic-locale devices ---- */
  function normalizeDigits(s) {
    return String(s == null ? "" : s)
      .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0))
      .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
      .replace(/\u066B/g, ".").replace(/\u066C/g, ",");
  }
  const nf = (digits) => new Intl.NumberFormat("en-US",
    { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const fmtNum = (v, digits) => (v == null || v === "" || !Number.isFinite(Number(v))
    ? "—" : nf(digits || 0).format(Number(v)));
  const fmtDate = (ts) => new Intl.DateTimeFormat("en-US",
    { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date(ts));
  const fmtTime = (ts) => new Intl.DateTimeFormat("en-US",
    { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts));
  const fmtMonth = (y, m) => new Intl.DateTimeFormat("en-US",
    { month: "long", year: "numeric" }).format(new Date(y, m, 1));

  function dateKey(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function keyToTs(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
    return dateKey(d.getTime()) === key ? d.getTime() : null;
  }
  const addDaysKey = (key, days) => {
    const ts = keyToTs(key);
    return ts == null ? key : dateKey(ts + days * 86400000);
  };
  /* Local-midnight [start, end) range for a day key (DST-safe: built from
     calendar fields, never by adding 86400000 to a midnight). Range
     comparisons avoid a dateKey() call per entry on large histories. */
  function dayRange(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!m) return null;
    const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (dateKey(start.getTime()) !== key) return null;
    const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
    return { start: start.getTime(), end: end.getTime() };
  }
  const entriesOnDay = (state, key) => {
    const r = dayRange(key);
    return r ? state.entries.filter((e) => e.ts >= r.start && e.ts < r.end) : [];
  };

  /* ---- Units ---- */
  const kgToLb = (kg) => kg * 2.2046226218;
  const lbToKg = (lb) => lb / 2.2046226218;
  const mlToOz = (ml) => ml / 29.5735295625;
  const ozToMl = (oz) => oz * 29.5735295625;
  const cmToIn = (cm) => cm / 2.54;

  /* ---- BMI (general information only) ---- */
  function bmi(kg, heightCm) {
    if (!Number.isFinite(kg) || !Number.isFinite(heightCm) || heightCm <= 0) return null;
    const m = heightCm / 100;
    return kg / (m * m);
  }
  function bmiCategory(value) {
    if (!Number.isFinite(value)) return "";
    if (value < 18.5) return "Below 18.5";
    if (value < 25) return "18.5 to 24.9";
    if (value < 30) return "25 to 29.9";
    return "30 or above";
  }

  /* ---- Entry validation / normalization (hostile-safe) ---- */
  function numField(v, range, required) {
    if (v === "" || v == null) return required ? undefined : null;
    const n = strictNum(v);
    if (n == null || n < range[0] || n > range[1]) return undefined;
    return Math.round(n * 100) / 100;
  }
  function normalizeEntry(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const type = TYPES.includes(raw.type) ? raw.type : null;
    if (!type) return null;
    let ts = typeof raw.ts === "number" ? raw.ts : NaN;
    if (!Number.isFinite(ts) || ts < 946684800000 || ts > Date.now() + FUTURE_TOLERANCE_MS) return null;
    ts = Math.round(ts);
    const e = { id: safeId(raw.id, "e"), type, ts, note: str(raw.note, LIMITS.note) };
    if (raw.sample === true) e.sample = true;
    const need = (field, range, required) => {
      const v = numField(raw[field], range, required !== false);
      if (v === undefined) {
        /* An invalid OPTIONAL field is omitted, not fatal: one bad pulse
           or quality value must not drop an otherwise valid reading.
           (The entry form still rejects typos before saving.) */
        if (required === false) { e[field] = null; return true; }
        return false;
      }
      e[field] = v;
      return true;
    };
    switch (type) {
      case "water": if (!need("ml", RANGES.ml)) return null; break;
      case "weight": if (!need("kg", RANGES.kg)) return null; break;
      case "sleep":
        if (!need("hours", RANGES.hours)) return null;
        if (!need("quality", RANGES.quality, false)) return null;
        if (e.quality != null) e.quality = Math.round(e.quality);
        break;
      case "steps":
        if (!need("count", RANGES.count)) return null;
        e.count = Math.round(e.count);
        if (!need("minutes", RANGES.minutes, false)) return null;
        e.activity = str(raw.activity, LIMITS.activity);
        break;
      case "heart": if (!need("bpm", RANGES.bpm)) return null; e.bpm = Math.round(e.bpm); break;
      case "bp":
        if (!need("sys", RANGES.sys) || !need("dia", RANGES.dia)) return null;
        e.sys = Math.round(e.sys); e.dia = Math.round(e.dia);
        if (e.dia >= e.sys) return null;
        if (!need("pulse", RANGES.pulse, false)) return null;
        if (e.pulse != null) e.pulse = Math.round(e.pulse);
        break;
      case "glucose":
        if (!need("mgdl", RANGES.mgdl)) return null;
        e.mgdl = Math.round(e.mgdl);
        e.context = ["fasting", "before meal", "after meal", "bedtime", "other"]
          .includes(raw.context) ? raw.context : "other";
        break;
      case "mood":
        if (!need("score", RANGES.score)) return null;
        e.score = Math.round(e.score);
        break;
      case "medtaken":
        e.medId = safeId(raw.medId, "med");
        e.name = str(raw.name, LIMITS.medName).trim();
        e.dose = str(raw.dose, LIMITS.dose);
        /* Slotless/invalid-slot taken records are derived from the entry
           time instead of kept as orphans that can never match a
           schedule slot (and instead of being silently dropped on load). */
        e.slot = typeof raw.slot === "string" && TIME_RE.test(raw.slot) ? raw.slot
          : (() => { const d = new Date(ts);
              return String(d.getHours()).padStart(2, "0") + ":" +
                String(d.getMinutes()).padStart(2, "0"); })();
        if (!e.name) return null;
        break;
      case "custom": {
        /* Snapshot name/unit/range on the entry: deleting or renaming a
           custom metric must never make past readings unreadable, and a
           hostile backup cannot smuggle an out-of-range value past the
           snapshot range it declares. */
        e.metricId = safeId(raw.metricId, "cm");
        e.name = str(raw.name, LIMITS.metricName).trim();
        e.unit = str(raw.unit, LIMITS.metricUnit).trim();
        const lo = strictNum(raw.min), hi = strictNum(raw.max);
        e.min = lo != null && Math.abs(lo) <= 1e9 ? lo : null;
        e.max = hi != null && Math.abs(hi) <= 1e9 ? hi : null;
        if (e.min != null && e.max != null && e.min >= e.max) return null;
        const v = strictNum(raw.value);
        if (v == null || Math.abs(v) > 1e9) return null;
        if (e.min != null && v < e.min) return null;
        if (e.max != null && v > e.max) return null;
        e.value = Math.round(v * 10000) / 10000;
        if (e.min != null && e.value < e.min) return null;
        if (e.max != null && e.value > e.max) return null;
        if (!e.name) return null;
        break;
      }
    }
    return e;
  }

  const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  function normalizeMedication(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const name = str(raw.name, LIMITS.medName).trim();
    if (!name) return null;
    const times = Array.isArray(raw.times)
      ? [...new Set(raw.times.filter((t) => typeof t === "string" && TIME_RE.test(t)))]
        .sort().slice(0, LIMITS.timesPerMed)
      : [];
    /* Refill tracking: supply is null when untracked (never invented).
       Invalid hostile values fall back to untracked/defaults, not NaN. */
    const supplyRaw = raw.supply === "" || raw.supply == null ? null : strictNum(raw.supply);
    const perDoseRaw = strictNum(raw.unitsPerDose);
    const thresholdRaw = strictNum(raw.refillThreshold);
    const createdRaw = typeof raw.createdAt === "number" ? raw.createdAt : NaN;
    const med = { id: safeId(raw.id, "med"), name, dose: str(raw.dose, LIMITS.dose).trim(),
      times, active: raw.active !== false, note: str(raw.note, LIMITS.note),
      supply: supplyRaw != null && supplyRaw >= 0 && supplyRaw <= 100000
        ? Math.round(supplyRaw * 100) / 100 : null,
      unitsPerDose: perDoseRaw != null && perDoseRaw > 0 && perDoseRaw <= 100
        ? Math.round(perDoseRaw * 100) / 100 : 1,
      refillThreshold: thresholdRaw != null && thresholdRaw >= 0 && thresholdRaw <= 100000
        ? Math.round(thresholdRaw * 100) / 100 : 7,
      createdAt: Number.isFinite(createdRaw) && createdRaw >= 946684800000 &&
        createdRaw <= Date.now() + FUTURE_TOLERANCE_MS ? Math.round(createdRaw) : null };
    if (raw.sample === true) med.sample = true;
    return med;
  }

  function normalizeCustomMetric(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const name = str(raw.name, LIMITS.metricName).trim();
    const unit = str(raw.unit, LIMITS.metricUnit).trim();
    const min = strictNum(raw.min), max = strictNum(raw.max);
    if (!name || !unit || min == null || max == null ||
        Math.abs(min) > 1e9 || Math.abs(max) > 1e9 || min >= max) return null;
    const m = { id: safeId(raw.id, "cm"), name, unit, min, max };
    if (raw.sample === true) m.sample = true;
    return m;
  }
  function defaultState() {
    return {
      version: VERSION,
      profile: { heightCm: null },
      goals: { waterMl: 2000, steps: 8000, sleepH: 8, weightKg: null },
      settings: { units: "metric", reducedMotion: false, notify: false },
      entries: [], medications: [], customMetrics: []
    };
  }
  function normalizeState(raw) {
    const s = defaultState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return s;
    const p = raw.profile && typeof raw.profile === "object" ? raw.profile : {};
    s.profile.heightCm = numField(p.heightCm, RANGES.heightCm, false) ?? null;
    if (s.profile.heightCm === undefined) s.profile.heightCm = null;
    const g = raw.goals && typeof raw.goals === "object" ? raw.goals : {};
    s.goals.waterMl = clampNum(g.waterMl, 250, 10000) ?? 2000;
    s.goals.steps = Math.round(clampNum(g.steps, 500, 100000) ?? 8000);
    s.goals.sleepH = clampNum(g.sleepH, 3, 16) ?? 8;
    const gw = numField(g.weightKg, RANGES.kg, false);
    s.goals.weightKg = gw === undefined ? null : gw;
    const st = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    s.settings.units = st.units === "imperial" ? "imperial" : "metric";
    s.settings.reducedMotion = st.reducedMotion === true;
    s.settings.notify = st.notify === true;
    const seen = new Set();
    s.entries = (Array.isArray(raw.entries) ? raw.entries : [])
      .slice(0, LIMITS.entries * 2).map(normalizeEntry).filter(Boolean)
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => a.ts - b.ts).slice(-LIMITS.entries);
    const seenMed = new Set();
    s.medications = (Array.isArray(raw.medications) ? raw.medications : [])
      .slice(0, LIMITS.medications * 2).map(normalizeMedication).filter(Boolean)
      .filter((m) => (seenMed.has(m.id) ? false : (seenMed.add(m.id), true)))
      .slice(0, LIMITS.medications);
    const seenCm = new Set(), seenCmName = new Set();
    s.customMetrics = (Array.isArray(raw.customMetrics) ? raw.customMetrics : [])
      .slice(0, LIMITS.customMetrics * 2).map(normalizeCustomMetric).filter(Boolean)
      .filter((m) => {
        const key = m.name.toLowerCase();
        if (seenCm.has(m.id) || seenCmName.has(key)) return false;
        seenCm.add(m.id); seenCmName.add(key); return true;
      }).slice(0, LIMITS.customMetrics);
    return s;
  }

  /* ---- Backup export / hostile-safe import ---- */
  const utf8Bytes = (text) => (typeof TextEncoder !== "undefined"
    ? new TextEncoder().encode(text).length : text.length);
  /* Export with a dropped-data report: normalization caps/dedupes/drops
     invalid rows, and the caller must be able to tell the user exactly
     what would NOT be in the backup before saving it. Compact JSON so a
     full 20,000-entry history stays under the unified import cap. */
  function exportBackupReport(state, now) {
    const rawEntries = state && Array.isArray(state.entries) ? state.entries.length : 0;
    const rawMeds = state && Array.isArray(state.medications) ? state.medications.length : 0;
    const s = normalizeState(state);
    const text = JSON.stringify({ app: "HealthForge", kind: "healthforge-backup",
      version: VERSION, exportedAt: new Date(now || Date.now()).toISOString(),
      profile: s.profile, goals: s.goals, settings: s.settings,
      entries: s.entries, medications: s.medications,
      customMetrics: s.customMetrics });
    const bytes = utf8Bytes(text);
    return { text, bytes, entries: s.entries.length,
      medications: s.medications.length, customMetrics: s.customMetrics.length,
      droppedCustomMetrics: Math.max(0,
        (state && Array.isArray(state.customMetrics) ? state.customMetrics.length : 0) -
        s.customMetrics.length),
      droppedEntries: Math.max(0, rawEntries - s.entries.length),
      droppedMedications: Math.max(0, rawMeds - s.medications.length),
      tooLarge: bytes > LIMITS.exportBytes };
  }
  function exportBackup(state, now) {
    return exportBackupReport(state, now).text;
  }
  function parseBackup(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes ||
        utf8Bytes(text) > LIMITS.importBytes) {
      return { ok: false, error: "Backup file is missing or larger than 16 MB." };
    }
    let raw;
    try { raw = JSON.parse(text); } catch { return { ok: false, error: "That file is not valid JSON." }; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
        raw.kind !== "healthforge-backup" || raw.version !== VERSION) {
      return { ok: false, error: "That file is not a HealthForge version 1 backup." };
    }
    const state = normalizeState(raw);
    const rawCount = Array.isArray(raw.entries) ? raw.entries.length : 0;
    const rawMeds = Array.isArray(raw.medications) ? raw.medications.length : 0;
    const rawCm = Array.isArray(raw.customMetrics) ? raw.customMetrics.length : 0;
    return { ok: true, state, dropped: Math.max(0, rawCount - state.entries.length),
      droppedMeds: Math.max(0, rawMeds - state.medications.length),
      droppedCustomMetrics: Math.max(0, rawCm - state.customMetrics.length) };
  }

  /* ---- Queries & statistics ---- */
  const entriesOf = (state, type) => state.entries.filter((e) => e.type === type);
  /* Order-independent: a back-dated append must never become "latest"
     just because it sits at the end of the array. Max-ts scan; on a tie
     the later array element wins, matching a stable ts sort. */
  const latest = (state, type) => {
    let best = null;
    const horizon = Date.now() + FUTURE_TOLERANCE_MS;
    for (const e of state.entries) {
      /* Stored/imported future records never pose as latest. */
      if (e.type === type && e.ts <= horizon &&
          (!best || e.ts >= best.ts)) best = e;
    }
    return best;
  };
  function dayTotals(state, key) {
    const t = { waterMl: 0, steps: 0, sleepH: 0, mood: null, count: 0 };
    const r = dayRange(key);
    if (!r) return t;
    let moodSum = 0, moodN = 0;
    for (const e of state.entries) {
      if (e.ts < r.start || e.ts >= r.end) continue;
      t.count++;
      if (e.type === "water") t.waterMl += e.ml;
      else if (e.type === "steps") t.steps += e.count;
      else if (e.type === "sleep") t.sleepH += e.hours;
      else if (e.type === "mood") { moodSum += e.score; moodN++; }
    }
    if (moodN) t.mood = moodSum / moodN;
    return t;
  }
  const VALUE_OF = {
    water: (e) => e.ml, weight: (e) => e.kg, sleep: (e) => e.hours,
    steps: (e) => e.count, heart: (e) => e.bpm, bp: (e) => e.sys,
    glucose: (e) => e.mgdl, mood: (e) => e.score, custom: (e) => e.value
  };
  /* Daily series for a metric: sums for water/steps/sleep, last value otherwise. */
  function dailySeries(state, type, days, endKey, metricId) {
    if (!VALUE_OF[type]) return [];
    const nDays = Math.min(366, Math.max(1, Math.round(days) || 1));
    const end = endKey || dateKey(Date.now());
    const endRange = dayRange(end);
    const startRange = dayRange(addDaysKey(end, -(nDays - 1)));
    const sumTypes = new Set(["water", "steps", "sleep"]);
    const byDay = new Map();
    const bestTs = new Map();
    for (const e of entriesOf(state, type)) {
      if (type === "custom" && metricId && e.metricId !== metricId) continue;
      if (startRange && endRange && (e.ts < startRange.start || e.ts >= endRange.end)) continue;
      const k = dateKey(e.ts);
      const v = VALUE_OF[type](e);
      if (sumTypes.has(type)) byDay.set(k, (byDay.get(k) || 0) + v);
      /* Last reading of the day by timestamp, not by array position. */
      else if (!bestTs.has(k) || e.ts >= bestTs.get(k)) {
        bestTs.set(k, e.ts);
        byDay.set(k, v);
      }
    }
    const out = [];
    for (let i = nDays - 1; i >= 0; i--) {
      const k = addDaysKey(end, -i);
      out.push({ key: k, ts: keyToTs(k), value: byDay.has(k) ? byDay.get(k) : null });
    }
    return out;
  }
  function trendStats(points) {
    const pts = points.filter((p) => p && Number.isFinite(p.value));
    if (!pts.length) return { n: 0, avg: null, min: null, max: null, first: null,
      last: null, change: null, slopePerDay: null };
    const values = pts.map((p) => p.value);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    let slope = null;
    if (pts.length > 1) {
      const x0 = pts[0].ts;
      const xs = pts.map((p) => (p.ts - x0) / 86400000);
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      let num = 0, den = 0;
      xs.forEach((x, i) => { num += (x - mx) * (values[i] - avg); den += (x - mx) * (x - mx); });
      slope = den > 0 ? num / den : 0;
    }
    let min = values[0], max = values[0];
    for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
    return { n: pts.length, avg, min, max,
      first: values[0], last: values[values.length - 1],
      change: values[values.length - 1] - values[0], slopePerDay: slope };
  }
  function movingAverage(points, window) {
    const w = Math.max(1, Math.round(window) || 1);
    return points.map((p, i) => {
      const slice = points.slice(Math.max(0, i - w + 1), i + 1)
        .filter((q) => Number.isFinite(q.value));
      return { key: p.key, ts: p.ts,
        value: slice.length ? slice.reduce((a, q) => a + q.value, 0) / slice.length : null };
    });
  }
  function streakDays(state, type, endKey) {
    const days = new Set(entriesOf(state, type).map((e) => dateKey(e.ts)));
    let key = endKey || dateKey(Date.now());
    if (!days.has(key)) key = addDaysKey(key, -1);
    let n = 0;
    while (days.has(key)) { n++; key = addDaysKey(key, -1); }
    return n;
  }
  const goalProgress = (value, goal) =>
    (goal > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / goal)) : 0);

  /* Medication slots due on a day, with taken state from medtaken entries. */
  function medSchedule(state, key, nowTs) {
    const now = nowTs || Date.now();
    const range = dayRange(key);
    const taken = new Set(state.entries
      .filter((e) => e.type === "medtaken" && range && e.ts >= range.start && e.ts < range.end)
      .map((e) => e.medId + "@" + e.slot));
    const out = [];
    for (const med of state.medications) {
      if (!med.active) continue;
      for (const slot of med.times) {
        const [h, m] = slot.split(":").map(Number);
        const due = new Date(keyToTs(key));
        due.setHours(h, m, 0, 0);
        const isTaken = taken.has(med.id + "@" + slot);
        out.push({ medId: med.id, name: med.name, dose: med.dose, slot,
          sample: med.sample === true,
          dueTs: due.getTime(), taken: isTaken,
          status: isTaken ? "taken" : (due.getTime() <= now ? "due" : "upcoming") });
      }
    }
    return out.sort((a, b) => a.dueTs - b.dueTs || a.name.localeCompare(b.name));
  }

  function calendarMatrix(year, month) {
    const first = new Date(year, month, 1);
    const startOffset = first.getDay(); /* Sunday-first, en-US */
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, key: dateKey(new Date(year, month, d).getTime()) });
    }
    while (cells.length % 7) cells.push(null);
    return cells;
  }
  function entryTypesByDay(state) {
    /* Order-independent: key every entry by its own day, never assuming
       the array is sorted (a back-dated append breaks run-length caches
       that skip the containment check). */
    const map = new Map();
    for (const e of state.entries) {
      const k = dateKey(e.ts);
      if (!map.has(k)) map.set(k, new Set());
      map.get(k).add(e.type);
    }
    return map;
  }

  /* Opt-in sample data so a new user can see charts. Every sample entry
     and medication carries sample:true, so it can be removed exactly
     without touching the user's own data, profile, goals or settings. */
  /* Only the sample flag marks sample rows. A user's own entry or
     medication that merely carries the note "Sample data" is real
     data and must never be deleted by Remove sample data. */
  const isSampleEntry = (e) => !!e && e.sample === true;
  const isSampleMed = (m) => !!m && m.sample === true;
  function hasSampleData(state) {
    return !!state && ((Array.isArray(state.entries) &&
        state.entries.some(isSampleEntry)) ||
      (Array.isArray(state.medications) &&
        state.medications.some(isSampleMed)));
  }
  function removeSampleData(state) {
    const base = normalizeState(state);
    const sampleMedIds = new Set(base.medications.filter(isSampleMed)
      .map((m) => m.id));
    /* A dose marked taken on the sample medication is not sample-flagged
       if recorded manually; removing the sample med must not orphan it. */
    const entries = base.entries.filter((e) => !isSampleEntry(e) &&
      !(e.type === "medtaken" && sampleMedIds.has(e.medId)));
    const medications = base.medications.filter((m) => !isSampleMed(m));
    return { state: { ...base, entries, medications,
        customMetrics: base.customMetrics },
      removedEntries: base.entries.length - entries.length,
      removedMedications: base.medications.length - medications.length };
  }
  /* Additive: sample rows are appended to the existing state. Profile,
     goals and settings are preserved exactly; sample height/target
     weight are never written into the user's profile or goals. Refuses
     rather than evicting the user's oldest entries at the cap, and
     refuses a second load while sample data is already present. */
  function addSampleData(state, now) {
    const base = normalizeState(state);
    if (hasSampleData(base)) {
      return { ok: false, reason: "already", state: base,
        addedEntries: 0, addedMedications: 0 };
    }
    const sample = sampleState(now);
    if (base.entries.length + sample.entries.length > LIMITS.entries ||
        base.medications.length + sample.medications.length > LIMITS.medications) {
      return { ok: false, reason: "full", state: base,
        addedEntries: 0, addedMedications: 0 };
    }
    const merged = normalizeState({
      profile: base.profile,
      goals: base.goals,
      settings: base.settings,
      entries: [...base.entries, ...sample.entries],
      medications: [...base.medications, ...sample.medications],
      customMetrics: base.customMetrics
    });
    return { ok: true, reason: "added", state: merged,
      addedEntries: sample.entries.length,
      addedMedications: sample.medications.length };
  }
  function sampleState(now, existing) {
    if (existing) return addSampleData(existing, now).state;
    const s = defaultState();
    s.profile.heightCm = 172;
    s.goals = { waterMl: 2000, steps: 8000, sleepH: 8, weightKg: 74 };
    const base = now || Date.now();
    const day = 86400000;
    const at = (daysAgo, h, m) => {
      const d = new Date(base - daysAgo * day);
      d.setHours(h, m || 0, 0, 0);
      return d.getTime();
    };
    const sampleMed = normalizeMedication({ id: "med_sample_vitamin",
      name: "Sample vitamin", dose: "1 tablet", times: ["08:00", "20:00"],
      active: true, note: "Sample data", sample: true, supply: 24,
      unitsPerDose: 1, refillThreshold: 7, createdAt: at(29, 7, 0) });
    let w = 78.4;
    for (let i = 29; i >= 0; i--) {
      w -= 0.07 + ((i * 37) % 5) * 0.02;
      const push = (type, ts, extra) => {
        if (ts > base) return; /* never invent future sample records */
        s.entries.push(normalizeEntry(
          { type, ts, note: "Sample data", sample: true, ...extra }));
      };
      push("weight", at(i, 7, 30), { kg: Math.round(w * 10) / 10 });
      push("water", at(i, 10), { ml: 500 + ((i * 53) % 4) * 250 });
      push("water", at(i, 16), { ml: 500 + ((i * 29) % 3) * 250 });
      push("sleep", at(i, 6, 45), { hours: 6.5 + ((i * 31) % 5) * 0.4, quality: 2 + (i % 4) });
      push("steps", at(i, 19), { count: 5200 + ((i * 733) % 5200), minutes: 45, activity: "Walk" });
      push("heart", at(i, 8), { bpm: 62 + ((i * 17) % 12) });
      if (i % 2 === 0) push("bp", at(i, 8, 5), { sys: 116 + ((i * 13) % 14), dia: 74 + ((i * 7) % 9), pulse: 64 });
      if (i % 3 === 0) push("glucose", at(i, 7, 15), { mgdl: 88 + ((i * 11) % 22), context: "fasting" });
      push("mood", at(i, 21), { score: 2 + ((i * 19) % 4) });
      /* Taken slots with an occasional missed evening, so adherence,
         missed-dose history and refill estimates demo honestly. */
      push("medtaken", at(i, 8, 2), { medId: sampleMed.id,
        name: sampleMed.name, dose: sampleMed.dose, slot: "08:00" });
      if (i % 7 !== 3 && i > 0) push("medtaken", at(i, 20, 4),
        { medId: sampleMed.id, name: sampleMed.name, dose: sampleMed.dose,
          slot: "20:00" });
    }
    s.medications = [sampleMed];
    return normalizeState(s);
  }


  /* ---- Medication refill, adherence, missed doses ----
     Honest by construction: adherence is computed from the CURRENT
     schedule (past schedule edits/pauses are not recorded), only for
     slots already due, and never before the medication was added.
     Legacy medications without createdAt start at their first recorded
     taken dose; with neither, adherence is unknown (null), not 0%. */
  function refillStatus(med, todayKey) {
    if (!med || med.supply == null) return { tracked: false };
    const perDose = med.unitsPerDose > 0 ? med.unitsPerDose : 1;
    const dosesLeft = Math.floor(med.supply / perDose);
    const perDay = Array.isArray(med.times) ? med.times.length : 0;
    const daysLeft = perDay > 0 ? dosesLeft / perDay : null;
    const refillByKey = daysLeft == null ? null
      : addDaysKey(todayKey || dateKey(Date.now()), Math.floor(daysLeft));
    return { tracked: true, supply: med.supply, unitsPerDose: perDose,
      dosesLeft, perDay, daysLeft, refillByKey,
      low: med.supply <= (med.refillThreshold == null ? 7 : med.refillThreshold),
      out: dosesLeft <= 0 };
  }
  function medicationAdherence(state, opts) {
    const o = opts || {};
    const now = o.now || Date.now();
    let toKey = o.toKey && keyToTs(o.toKey) ? o.toKey : dateKey(now);
    let fromKey = o.fromKey && keyToTs(o.fromKey) ? o.fromKey : addDaysKey(toKey, -29);
    if (fromKey > toKey) fromKey = toKey;
    /* Cap the window so slot iteration stays bounded on low-end phones:
       100 meds x 366 days x 8 slots worst case, one pass. */
    const spanDays = Math.round((keyToTs(toKey) - keyToTs(fromKey)) / 86400000) + 1;
    if (spanDays > LIMITS.reportDays) fromKey = addDaysKey(toKey, -(LIMITS.reportDays - 1));
    const takenSet = new Set();
    const firstTaken = new Map();
    for (const e of state.entries) {
      if (e.type !== "medtaken" || e.sample === true) continue;
      takenSet.add(e.medId + "@" + dateKey(e.ts) + "@" + e.slot);
      if (!firstTaken.has(e.medId) || e.ts < firstTaken.get(e.medId)) {
        firstTaken.set(e.medId, e.ts);
      }
    }
    const perMed = [];
    let totSched = 0, totTaken = 0;
    for (const med of state.medications) {
      if (med.sample === true) continue; /* sample never in adherence */
      /* Legacy basis starts at the beginning of the first recorded
         dose's day, so that dose's own slot counts as scheduled. */
      const startTs = med.createdAt != null ? med.createdAt
        : (firstTaken.has(med.id)
          ? dayRange(dateKey(firstTaken.get(med.id))).start : null);
      const row = { medId: med.id, name: med.name, dose: med.dose,
        active: med.active, scheduled: 0, taken: 0, missed: 0,
        adherencePct: null, missedSlots: [], basis: startTs == null ? "unknown"
          : med.createdAt != null ? "added" : "first-recorded-dose",
        refill: refillStatus(med, toKey) };
      if (!med.active || !med.times.length || startTs == null) {
        perMed.push(row); continue;
      }
      let key = fromKey;
      while (true) {
        for (const slot of med.times) {
          const [h, m] = slot.split(":").map(Number);
          const due = new Date(keyToTs(key)); due.setHours(h, m, 0, 0);
          const dueTs = due.getTime();
          if (dueTs < startTs || dueTs > now) continue;
          row.scheduled++;
          if (takenSet.has(med.id + "@" + key + "@" + slot)) row.taken++;
          else {
            row.missed++;
            row.missedSlots.push({ dateKey: key, slot, dueTs });
            /* Keep the most recent 100: capping at the first 100 made
               "Recent missed" head at a weeks-old slot. */
            if (row.missedSlots.length > 100) row.missedSlots.shift();
          }
        }
        if (key === toKey) break;
        key = addDaysKey(key, 1);
      }
      row.missedSlots.reverse();
      row.adherencePct = row.scheduled > 0
        ? Math.round((row.taken / row.scheduled) * 1000) / 10 : null;
      totSched += row.scheduled; totTaken += row.taken;
      perMed.push(row);
    }
    return { fromKey, toKey, perMed,
      scheduled: totSched, taken: totTaken, missed: totSched - totTaken,
      adherencePct: totSched > 0 ? Math.round((totTaken / totSched) * 1000) / 10 : null };
  }

  /* ---- Correlation insights (descriptive only, sample-honest) ---- */
  function dailyAggregates(state) {
    const days = new Map();
    const get = (k) => {
      if (!days.has(k)) days.set(k, { sleep: 0, sleepN: 0, mood: 0, moodN: 0,
        heart: 0, heartN: 0, steps: 0, stepsN: 0, water: 0, waterN: 0,
        glucose: 0, glucoseN: 0 });
      return days.get(k);
    };
    for (const e of state.entries) {
      if (e.sample === true) continue; /* insights use own data only */
      const d = get(dateKey(e.ts));
      if (e.type === "sleep") { d.sleep += e.hours; d.sleepN++; }
      else if (e.type === "mood") { d.mood += e.score; d.moodN++; }
      else if (e.type === "heart") { d.heart += e.bpm; d.heartN++; }
      else if (e.type === "steps") { d.steps += e.count; d.stepsN++; }
      else if (e.type === "water") { d.water += e.ml; d.waterN++; }
      else if (e.type === "glucose") { d.glucose += e.mgdl; d.glucoseN++; }
    }
    return days;
  }
  function pearson(pairs) {
    const n = pairs.length;
    if (n < 3) return null;
    let mx = 0, my = 0;
    for (const [x, y] of pairs) { mx += x; my += y; }
    mx /= n; my /= n;
    let num = 0, dx = 0, dy = 0;
    for (const [x, y] of pairs) {
      num += (x - mx) * (y - my); dx += (x - mx) * (x - mx); dy += (y - my) * (y - my);
    }
    if (dx <= 0 || dy <= 0) return null; /* no variation: no pattern claim */
    return Math.max(-1, Math.min(1, num / Math.sqrt(dx * dy)));
  }
  const CORRELATION_MIN_N = 14;
  function correlationInsights(state, daysBack, now, range) {
    const days = dailyAggregates(state);
    /* A report range anchors the window to that range, never to
       today: a historical report must not describe recent days. */
    const endKey = range && keyToTs(range.toKey) ? range.toKey
      : dateKey(now || Date.now());
    const span = Math.min(366, Math.max(7, Math.round(daysBack) || 90));
    const startKey = range && keyToTs(range.fromKey) ? range.fromKey
      : addDaysKey(endKey, -(span - 1));
    const val = (k, field, countField, avg) => {
      const d = days.get(k);
      if (!d || !d[countField]) return null;
      return avg ? d[field] / d[countField] : d[field];
    };
    const defs = [
      { id: "sleep-mood", lag: 1, label: "Sleep and next-day mood",
        x: (k) => val(k, "sleep", "sleepN", false),
        y: (k) => val(addDaysKey(k, 1), "mood", "moodN", true),
        higher: "more sleep went with higher next-day mood scores",
        lower: "more sleep went with lower next-day mood scores" },
      { id: "sleep-heart", lag: 1, label: "Sleep and next-day heart rate",
        x: (k) => val(k, "sleep", "sleepN", false),
        y: (k) => val(addDaysKey(k, 1), "heart", "heartN", true),
        higher: "more sleep went with higher next-day heart rate readings",
        lower: "more sleep went with lower next-day heart rate readings" },
      { id: "steps-mood", label: "Steps and same-day mood",
        x: (k) => val(k, "steps", "stepsN", false),
        y: (k) => val(k, "mood", "moodN", true),
        higher: "more steps went with higher mood scores that day",
        lower: "more steps went with lower mood scores that day" },
      { id: "steps-sleep", label: "Steps and that night's sleep",
        x: (k) => val(k, "steps", "stepsN", false),
        y: (k) => val(k, "sleep", "sleepN", false),
        higher: "more steps went with longer sleep logged that day",
        lower: "more steps went with shorter sleep logged that day" }
    ];
    return defs.map((def) => {
      const pairs = [];
      let key = startKey;
      while (true) {
        /* Next-day pairs stay inside the window: the y day must not
           leak past the report's end date. */
        if (def.lag && addDaysKey(key, def.lag) > endKey) break;
        const x = def.x(key), y = def.y(key);
        if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) {
          pairs.push([x, y]);
        }
        if (key === endKey) break;
        key = addDaysKey(key, 1);
      }
      const n = pairs.length;
      const r = n >= CORRELATION_MIN_N ? pearson(pairs) : null;
      let text;
      if (n < CORRELATION_MIN_N) {
        text = "Not enough paired days yet (" + n + " of " + CORRELATION_MIN_N +
          " needed). Keep logging and this will fill in.";
      } else if (r == null) {
        text = "No pattern can be read yet: one side barely varied across " +
          n + " paired days.";
      } else {
        const a = Math.abs(r);
        const strength = a < 0.2 ? "little or no clear pattern"
          : a < 0.4 ? "a weak pattern" : a < 0.6 ? "a moderate pattern"
          : "a fairly strong pattern";
        text = "Across " + n + " paired days there is " + strength +
          (a < 0.2 ? "." : ": " + (r > 0 ? def.higher : def.lower) + ".") +
          " This describes your logs only; it does not show cause and is not medical advice.";
      }
      return { id: def.id, label: def.label, n, r: r == null ? null
        : Math.round(r * 100) / 100, enough: n >= CORRELATION_MIN_N, text };
    });
  }

  /* ---- Clinician report + CSV (chosen metrics, date range) ----
     Descriptive summary of the user's own log for sharing with a
     clinician. No diagnosis, no risk score, no recommendation. */
  const REPORT_METRICS = Object.freeze(["water", "weight", "sleep", "steps",
    "heart", "bp", "glucose", "mood"]);
  const METRIC_UNIT = Object.freeze({ water: "ml", weight: "kg", sleep: "hours",
    steps: "steps", heart: "bpm", bp: "mmHg", glucose: "mg/dL", mood: "score /5" });
  function resolveRange(opts, now) {
    const o = opts || {};
    let toKey = o.toKey && keyToTs(o.toKey) ? o.toKey : dateKey(now);
    let fromKey = o.fromKey && keyToTs(o.fromKey) ? o.fromKey : addDaysKey(toKey, -29);
    if (fromKey > toKey) { const t = fromKey; fromKey = toKey; toKey = t; }
    const span = Math.round((keyToTs(toKey) - keyToTs(fromKey)) / 86400000) + 1;
    const clamped = span > LIMITS.reportDays;
    if (clamped) fromKey = addDaysKey(toKey, -(LIMITS.reportDays - 1));
    return { fromKey, toKey, clamped,
      startTs: dayRange(fromKey).start, endTs: dayRange(toKey).end };
  }
  function summarizeValues(values) {
    if (!values.length) return { n: 0, avg: null, min: null, max: null,
      first: null, last: null, change: null };
    let sum = 0, min = values[0], max = values[0];
    for (const v of values) { sum += v; if (v < min) min = v; if (v > max) max = v; }
    const r2 = (v) => Math.round(v * 100) / 100;
    return { n: values.length, avg: r2(sum / values.length), min: r2(min),
      max: r2(max), first: r2(values[0]), last: r2(values[values.length - 1]),
      change: r2(values[values.length - 1] - values[0]) };
  }
  function buildReport(state, opts) {
    const now = (opts && opts.now) || Date.now();
    const range = resolveRange(opts, now);
    const wanted = opts && Array.isArray(opts.metrics) && opts.metrics.length
      ? opts.metrics : [...REPORT_METRICS];
    const sampleExcluded = state.entries.filter((e) => e.sample === true &&
      e.ts >= range.startTs && e.ts < range.endTs).length;
    const inRange = state.entries
      .filter((e) => e.sample !== true &&
        e.ts >= range.startTs && e.ts < range.endTs)
      .slice().sort((a, b) => a.ts - b.ts);
    const metrics = [];
    for (const type of REPORT_METRICS) {
      if (!wanted.includes(type)) continue;
      const rows = inRange.filter((e) => e.type === type);
      const sumTypes = ["water", "steps", "sleep"].includes(type);
      let values, basis;
      if (sumTypes) {
        const byDay = new Map();
        for (const e of rows) {
          const k = dateKey(e.ts);
          byDay.set(k, (byDay.get(k) || 0) + VALUE_OF[type](e));
        }
        values = [...byDay.entries()].sort().map(([, v]) => v);
        basis = "daily totals";
      } else {
        values = rows.map((e) => VALUE_OF[type](e));
        basis = type === "bp" ? "readings (systolic)" : "readings";
      }
      const row = { id: type, label: TYPE_LABEL[type], unit: METRIC_UNIT[type],
        entries: rows.length, basis, ...summarizeValues(values) };
      if (type === "bp" && rows.length) {
        row.diastolic = summarizeValues(rows.map((e) => e.dia));
        row.pulse = summarizeValues(rows.filter((e) => e.pulse != null)
          .map((e) => e.pulse));
      }
      if (type === "weight" && rows.length && state.profile.heightCm) {
        row.bmiLast = Math.round(bmi(rows[rows.length - 1].kg,
          state.profile.heightCm) * 10) / 10;
      }
      metrics.push(row);
    }
    const definedIds = new Set((state.customMetrics || []).map((m) => m.id));
    for (const cm of state.customMetrics || []) {
      if (!wanted.includes("custom:" + cm.id) && !wanted.includes("custom")) continue;
      const rows = inRange.filter((e) => e.type === "custom" && e.metricId === cm.id);
      metrics.push({ id: "custom:" + cm.id, label: cm.name, unit: cm.unit,
        entries: rows.length, basis: "readings",
        ...summarizeValues(rows.map((e) => e.value)) });
    }
    /* Orphan custom entries (metric definition deleted): snapshot
       name/unit keep them reportable instead of silently vanishing. */
    const orphans = new Map();
    for (const e of inRange) {
      if (e.type !== "custom" || definedIds.has(e.metricId)) continue;
      if (!orphans.has(e.metricId)) orphans.set(e.metricId, []);
      orphans.get(e.metricId).push(e);
    }
    for (const [id, rows] of orphans) {
      if (!wanted.includes("custom:" + id) && !wanted.includes("custom")) continue;
      metrics.push({ id: "custom:" + id, label: rows[0].name,
        unit: rows[0].unit, entries: rows.length, basis: "readings",
        ...summarizeValues(rows.map((e) => e.value)) });
    }
    const adherence = medicationAdherence(state,
      { fromKey: range.fromKey, toKey: range.toKey, now });
    return { generatedAt: now, fromKey: range.fromKey, toKey: range.toKey,
      rangeClamped: range.clamped, sampleExcluded, metrics, adherence,
      insights: correlationInsights(state,
        Math.min(366, Math.max(7,
          Math.round((keyToTs(range.toKey) - keyToTs(range.fromKey)) / 86400000) + 1)),
        now, range),
      disclaimer: DISCLAIMER };
  }
  /* Spreadsheet formula guard: a text cell starting (after spaces/tabs)
     with = + - @ or a control char can execute as a formula when the
     CSV is opened. Prefix an apostrophe; numeric cells stay numeric. */
  function csvCell(v, numeric) {
    let s = v == null ? "" : String(v);
    if (!numeric && /^[\s\t\r]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function buildCsv(state, opts) {
    const now = (opts && opts.now) || Date.now();
    const range = resolveRange(opts, now);
    const wanted = opts && Array.isArray(opts.metrics) && opts.metrics.length
      ? opts.metrics : null;
    const sampleExcluded = state.entries.filter((e) => e.sample === true &&
      e.ts >= range.startTs && e.ts < range.endTs).length;
    const rows = state.entries
      .filter((e) => e.sample !== true &&
        e.ts >= range.startTs && e.ts < range.endTs)
      .filter((e) => !wanted || wanted.includes(e.type) ||
        (e.type === "custom" && (wanted.includes("custom") ||
          wanted.includes("custom:" + e.metricId))) ||
        (e.type === "medtaken" && wanted.includes("medtaken")))
      .slice().sort((a, b) => a.ts - b.ts);
    const lines = ["date,time,type,metric,value,unit,details,note"];
    for (const e of rows) {
      const d = new Date(e.ts);
      const p = (n) => String(n).padStart(2, "0");
      const date = dateKey(e.ts);
      const time = p(d.getHours()) + ":" + p(d.getMinutes());
      let metric = TYPE_LABEL[e.type] || e.type, value = "", unit = "", details = "";
      switch (e.type) {
        case "water": value = e.ml; unit = "ml"; break;
        case "weight": value = e.kg; unit = "kg"; break;
        case "sleep": value = e.hours; unit = "hours";
          details = e.quality ? "quality " + e.quality + "/5" : ""; break;
        case "steps": value = e.count; unit = "steps";
          details = [e.activity, e.minutes ? e.minutes + " min" : ""]
            .filter(Boolean).join("; "); break;
        case "heart": value = e.bpm; unit = "bpm"; break;
        case "bp": value = e.sys + "/" + e.dia; unit = "mmHg";
          details = e.pulse ? "pulse " + e.pulse + " bpm" : ""; break;
        case "glucose": value = e.mgdl; unit = "mg/dL"; details = e.context; break;
        case "mood": value = e.score; unit = "score /5"; break;
        case "medtaken": metric = e.name; value = ""; unit = "";
          details = [e.dose, e.slot ? e.slot + " slot" : ""].filter(Boolean).join("; ");
          break;
        case "custom": metric = e.name; value = e.value; unit = e.unit; break;
      }
      const numeric = typeof value === "number";
      lines.push([csvCell(date), csvCell(time), csvCell(e.type), csvCell(metric),
        csvCell(value, numeric), csvCell(unit), csvCell(details),
        csvCell(e.note)].join(","));
    }
    /* BOM so spreadsheet apps read UTF-8 names/notes correctly. */
    return { text: "\ufeff" + lines.join("\r\n") + "\r\n", rows: rows.length,
      sampleExcluded,
      fromKey: range.fromKey, toKey: range.toKey, rangeClamped: range.clamped };
  }
  const htmlEsc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
      "'": "&#39;" }[c]));
  function reportHtmlBody(report) {
    const num = (v) => v == null ? "—" : fmtNum(v, Number.isInteger(v) ? 0 : 2);
    const metricRows = report.metrics.map((m) => "<tr><td>" + htmlEsc(m.label) +
      "</td><td>" + htmlEsc(m.unit) + "</td><td>" + m.entries + "</td><td>" +
      htmlEsc(m.basis) + "</td><td>" + num(m.avg) + "</td><td>" +
      (m.min == null ? "—" : num(m.min) + " – " + num(m.max)) + "</td><td>" +
      num(m.first) + "</td><td>" + num(m.last) + "</td><td>" +
      (m.change == null ? "—" : (m.change > 0 ? "+" : "") + num(m.change)) +
      "</td></tr>" +
      (m.diastolic && m.diastolic.n ? "<tr><td>Blood pressure (diastolic)</td><td>mmHg</td><td>" +
        m.diastolic.n + "</td><td>readings</td><td>" + num(m.diastolic.avg) +
        "</td><td>" + num(m.diastolic.min) + " – " + num(m.diastolic.max) +
        "</td><td>" + num(m.diastolic.first) + "</td><td>" +
        num(m.diastolic.last) + "</td><td>" +
        (m.diastolic.change > 0 ? "+" : "") + num(m.diastolic.change) + "</td></tr>" : "") +
      (m.bmiLast ? "<tr><td>BMI (from saved height, general information)</td><td></td><td></td><td>latest weight</td><td colspan=\"5\">" +
        num(m.bmiLast) + "</td></tr>" : "")).join("");
    const adh = report.adherence;
    const medRows = adh.perMed.length ? adh.perMed.map((m) => "<tr><td>" +
      htmlEsc(m.name) + (m.dose ? " · " + htmlEsc(m.dose) : "") + "</td><td>" +
      (m.active ? "active" : "paused") + "</td><td>" + m.scheduled + "</td><td>" +
      m.taken + "</td><td>" + m.missed + "</td><td>" +
      (m.adherencePct == null ? "not enough data" : num(m.adherencePct) + "%") +
      "</td><td>" + (m.refill.tracked
        ? num(m.refill.supply) + " left, about " + m.refill.dosesLeft +
          " doses" + (m.refill.refillByKey ? ", refill by about " +
            htmlEsc(fmtDate(keyToTs(m.refill.refillByKey))) : "")
        : "not tracked") + "</td></tr>").join("")
      : "<tr><td colspan=\"7\">No medications recorded.</td></tr>";
    const insightRows = report.insights.filter((i) => i.enough)
      .map((i) => "<li><strong>" + htmlEsc(i.label) + ":</strong> " +
        htmlEsc(i.text) + "</li>").join("");
    return "<h1>HealthForge report</h1>" +
      "<p>Personal health log summary for " + htmlEsc(fmtDate(keyToTs(report.fromKey))) +
      " to " + htmlEsc(fmtDate(keyToTs(report.toKey))) + ". Generated " +
      htmlEsc(fmtDate(report.generatedAt)) + " on the user's phone. " +
      "Self-recorded values; units as shown.</p>" +
      (report.sampleExcluded ? "<p><strong>Sample data excluded:</strong> " +
        report.sampleExcluded + " labelled sample entries in this range " +
        "were not included in this report.</p>" : "") +
      "<h2>Metrics</h2><table><thead><tr><th>Metric</th><th>Unit</th>" +
      "<th>Entries</th><th>Basis</th><th>Average</th><th>Range</th><th>First</th>" +
      "<th>Last</th><th>Change</th></tr></thead><tbody>" + metricRows +
      "</tbody></table>" +
      "<h2>Medication adherence</h2><p>Based on the current schedule and " +
      "slots already due in this range" +
      (adh.adherencePct == null ? "." : ": " + num(adh.adherencePct) +
        "% taken (" + adh.taken + " of " + adh.scheduled + " scheduled slots, " +
        adh.missed + " missed).") + "</p>" +
      "<table><thead><tr><th>Medication</th><th>Status</th><th>Scheduled</th>" +
      "<th>Taken</th><th>Missed</th><th>Adherence</th><th>Supply</th></tr></thead>" +
      "<tbody>" + medRows + "</tbody></table>" +
      (insightRows ? "<h2>Patterns in the log</h2><ul>" + insightRows + "</ul>" : "") +
      "<p class=\"note\">" + htmlEsc(report.disclaimer) + "</p>" +
      "<p class=\"note\">© A.R.J · HealthForge</p>";
  }
  function buildReportHtml(report) {
    return "<!doctype html><html lang=\"en\" dir=\"ltr\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>HealthForge report</title><style>" +
      "body{font:15px/1.5 system-ui,sans-serif;color:#111;margin:28px;max-width:900px}" +
      "h1{font-size:24px}h2{font-size:18px;margin-top:26px}" +
      "table{border-collapse:collapse;width:100%;font-size:13.5px}" +
      "th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top}" +
      "th{background:#eee}.note{color:#444;font-size:13px}" +
      "@media print{body{margin:12mm}table{font-size:12px}}" +
      "</style></head><body>" + reportHtmlBody(report) + "</body></html>";
  }

  /* Save a text file through the real platform path and report what
     actually happened. Android WebView has no blob-download handling, so
     a[download] there silently saves nothing: never use it when a native
     shell is present without a save bridge, and never toast success
     before the native save/share/download really completed.
     Result: {ok, cancelled, busy, unconfirmed, reason}. Native outcome
     codes: "saved" | "cancelled" | "failed" | "failed-restored" |
     "failed-damaged" | "too-large" | "busy"
     (legacy booleans still accepted); a write failure is never reported
     as a user cancellation. A native save that never reports back
     settles as an unconfirmed timeout instead of hanging busy forever. */
  let nativeSavePending = null;
  let capacitorSaveBusy = false;
  let capacitorExportSeq = 0;
  function saveTextFile(env, name, mime, text) {
    env = env || {};
    const win = env.window || {};
    if (typeof text !== "string") return Promise.resolve({ ok: false, reason: "failed" });
    if (utf8Bytes(text) > LIMITS.saveBytes) {
      return Promise.resolve({ ok: false, reason: "too-large" });
    }
    const setT = env.setTimeout || setTimeout;
    const clearT = env.clearTimeout || clearTimeout;
    const timeoutMs = env.saveTimeoutMs == null ? 300000 : env.saveTimeoutMs;
    let bridge = null;
    if (win.ArjoNativeSave && typeof win.ArjoNativeSave.saveText === "function") bridge = win.ArjoNativeSave;
    else if (win.HealthForgeNative && typeof win.HealthForgeNative.saveText === "function") bridge = win.HealthForgeNative;

    if (bridge) {
      if (nativeSavePending || capacitorSaveBusy) return Promise.resolve({ ok: false, busy: true, reason: "busy" });
      return new Promise((resolve) => {
        let timer = 0;
        /* Identity-checked settle: a late callback from an earlier save
           must never settle a later save as saved. */
        const settle = (result) => {
          if (nativeSavePending !== settle) return;
          nativeSavePending = null;
          if (timer) clearT(timer);
          resolve(result);
        };
        nativeSavePending = settle;
        if (timeoutMs > 0) {
          timer = setT(() => {
            if (nativeSavePending !== settle) return;
            /* The native callback is a single global with no save id:
               a late callback from this timed-out save would settle
               the NEXT save as saved. Keep a sink pending so the late
               callback is consumed here and new saves stay busy until
               it arrives; it never expires on a timer. */
            const sink = () => { if (nativeSavePending === sink) nativeSavePending = null; };
            sink.isSink = true;
            nativeSavePending = sink;
            /* No grace expiry: the global callback carries no save id,
               so releasing busy after any delay lets a still-later
               callback settle the NEXT save as saved. Busy holds until
               the late callback arrives (or the app restarts). */
            resolve({ ok: false, unconfirmed: true, reason: "timeout" });
          }, timeoutMs);
        }
        win.__healthforgeSaved = (outcome) => {
          /* A late callback after timeout belongs to the timed-out
             save: consume it in the sink, never settle a later save. */
          if (nativeSavePending && nativeSavePending !== settle &&
              nativeSavePending.isSink) { nativeSavePending(); return; }
          if (outcome === true || outcome === "saved" || outcome === "ok") {
            settle({ ok: true, reason: "native" });
          } else if (outcome === "cancelled" || outcome === "canceled") {
            settle({ ok: false, cancelled: true, reason: "cancelled" });
          } else if (outcome === "too-large") {
            settle({ ok: false, reason: "too-large" });
          } else if (outcome === "busy") {
            settle({ ok: false, busy: true, reason: "busy" });
          } else if (outcome === "failed-restored" || outcome === "failed-damaged") {
            /* Overwrite failed after truncating an existing file: the
               shell restored it, or could not. Never flatten either
               into "nothing was saved". */
            settle({ ok: false, reason: outcome });
          } else {
            /* "failed", legacy false, or anything unknown: a failure,
               never disguised as the user cancelling. */
            settle({ ok: false, reason: "failed" });
          }
        };
        try {
          const r = bridge.saveText(name, mime, text);
          if (r && typeof r.then === "function") r.then((v) => {
            if (v && (v.canceled || v.cancelled)) settle({ ok: false, cancelled: true, reason: "cancelled" });
            else if (v && v.ok === false) settle({ ok: false, reason: "failed" });
            else settle({ ok: true, reason: "native" });
          }, () => settle({ ok: false, reason: "failed" }));
          else if (r === false) settle({ ok: false, reason: "failed" });
          else if (r && typeof r === "object" && (r.canceled || r.cancelled))
            settle({ ok: false, cancelled: true, reason: "cancelled" });
          else if (r && typeof r === "object" && r.ok === false)
            settle({ ok: false, reason: "failed" });
          else if (r && typeof r === "object" && r.ok === true)
            settle({ ok: true, reason: "native" });
          /* Otherwise callback-driven: wait, never guess the outcome. */
        } catch (e) { settle({ ok: false, reason: "failed" }); }
      });
    }
    const plugins = win.Capacitor && win.Capacitor.Plugins;
    if (plugins && plugins.Filesystem && plugins.Share) {
      if (capacitorSaveBusy || nativeSavePending) return Promise.resolve({ ok: false, busy: true, reason: "busy" });
      capacitorSaveBusy = true;
      const fs = plugins.Filesystem, share = plugins.Share;
      let uri = null, written = false;
      const unique = Date.now().toString(36) + "-" + (++capacitorExportSeq).toString(36) +
        "-" + Math.random().toString(36).slice(2, 8);
      const cacheName = /\.[^.]+$/.test(name)
        ? name.replace(/\.[^.]+$/, "-" + unique + "$&") : name + "-" + unique;
      const cleanupNow = () => (!written || !fs.deleteFile)
        ? Promise.resolve()
        : Promise.resolve(fs.deleteFile({ path: cacheName, directory: "CACHE" })).catch(() => {});
      /* Recipient may read the URI lazily and Android can report cancel
         after a target was picked: keep the CACHE copy for a grace
         period after success/cancel, delete at once only on failure. */
const cleanupLater = () => { (env.setTimeout || setTimeout)(() => cleanupNow(), 60000); };
      let finished = false;
      const finish = (result) => {
        if (!finished) { finished = true; capacitorSaveBusy = false; }
        return result;
      };
      const chain = Promise.resolve()
        .then(() => fs.writeFile({ path: cacheName, data: text, directory: "CACHE", encoding: "utf8" }))
        .then((w) => {
          written = true; uri = w && w.uri;
          if (!uri) throw new Error("no uri");
          return share.share({ title: name, dialogTitle: "Save " + name, files: [uri] });
        })
        .then(() => { cleanupLater(); return finish({ ok: true, reason: "share" }); })
        .catch((e) => {
          const cancelled = /cancel|abort/i.test(String((e && (e.message || e.code)) || e || ""));
          if (cancelled) { cleanupLater(); return finish({ ok: false, cancelled: true, unconfirmed: true, reason: "cancelled" }); }
          return cleanupNow().then(() => finish({ ok: false, reason: "failed" }));
        });
      if (!(timeoutMs > 0)) return chain;
      /* Timeout reports unconfirmed but must NOT release the busy
         guard while the write/share chain is still alive: a retry
         would run a second share concurrently and the first chain's
         late completion could be mistaken for the retry's outcome.
         Busy clears only when the chain itself settles. */
      return Promise.race([chain, new Promise((resolve) => {
        setT(() => resolve(
          { ok: false, unconfirmed: true, reason: "timeout" }), timeoutMs);
      })]);
    }
    if (win.HealthForgeNative || win.ArjNative || win.ArjoNativeSave || win.Capacitor) {
      /* Native shell without a working save path: a blob download would
         save nothing, so fail honestly instead of faking success. */
      return Promise.resolve({ ok: false, reason: "no-native-save" });
    }
    try {
      const blob = new env.Blob([text], { type: mime + ";charset=utf-8" });
      const url = env.URL.createObjectURL(blob);
      const a = env.document.createElement("a");
      a.href = url; a.download = name;
      env.document.body.appendChild(a); a.click(); a.remove();
      (env.setTimeout || setTimeout)(() => env.URL.revokeObjectURL(url), 4000);
      return Promise.resolve({ ok: true, reason: "download" });
    } catch (e) { return Promise.resolve({ ok: false, reason: "failed" }); }
  }

  return { VERSION, LIMITS, TYPES, TYPE_LABEL, RANGES, SUPPORT_CONFIG, FEATURES,
    DISCLAIMER, uid, normalizeDigits, fmtNum, fmtDate, fmtTime, fmtMonth,
    dateKey, keyToTs, addDaysKey, dayRange, entriesOnDay, kgToLb, lbToKg, mlToOz, ozToMl, cmToIn,
    bmi, bmiCategory, normalizeEntry, normalizeMedication, defaultState,
    normalizeState, exportBackup, exportBackupReport, parseBackup, entriesOf,
    latest, dayTotals, dailySeries, trendStats, movingAverage, streakDays,
    goalProgress, saveTextFile, strictNum, parseNumericField,
    FUTURE_TOLERANCE_MS, safeSlice, utf8Bytes,
    medSchedule, calendarMatrix, entryTypesByDay, sampleState,
    hasSampleData, addSampleData, removeSampleData, normalizeCustomMetric,
    refillStatus, medicationAdherence, correlationInsights, pearson,
    CORRELATION_MIN_N, REPORT_METRICS, buildReport, buildCsv, csvCell,
    buildReportHtml, reportHtmlBody };
});
