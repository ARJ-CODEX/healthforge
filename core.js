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
    saveBytes: 16_000_000, timesPerMed: 8
  });
  const TYPES = Object.freeze(["water", "weight", "sleep", "steps", "heart",
    "bp", "glucose", "mood", "medtaken"]);
  const TYPE_LABEL = Object.freeze({
    water: "Water", weight: "Weight", sleep: "Sleep", steps: "Steps / activity",
    heart: "Heart rate", bp: "Blood pressure", glucose: "Glucose",
    mood: "Mood", medtaken: "Medication taken"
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
    { id: "backup", tier: "free", label: "Local-only data with backup export and import" }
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
    if (!Number.isFinite(ts) || ts < 946684800000 || ts > Date.now() + 366 * 86400000) return null;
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
    const med = { id: safeId(raw.id, "med"), name, dose: str(raw.dose, LIMITS.dose).trim(),
      times, active: raw.active !== false, note: str(raw.note, LIMITS.note) };
    if (raw.sample === true) med.sample = true;
    return med;
  }

  function defaultState() {
    return {
      version: VERSION,
      profile: { heightCm: null },
      goals: { waterMl: 2000, steps: 8000, sleepH: 8, weightKg: null },
      settings: { units: "metric", reducedMotion: false, notify: false },
      entries: [], medications: []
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
      entries: s.entries, medications: s.medications });
    const bytes = utf8Bytes(text);
    return { text, bytes, entries: s.entries.length,
      medications: s.medications.length,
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
    return { ok: true, state, dropped: Math.max(0, rawCount - state.entries.length),
      droppedMeds: Math.max(0, rawMeds - state.medications.length) };
  }

  /* ---- Queries & statistics ---- */
  const entriesOf = (state, type) => state.entries.filter((e) => e.type === type);
  /* Order-independent: a back-dated append must never become "latest"
     just because it sits at the end of the array. Max-ts scan; on a tie
     the later array element wins, matching a stable ts sort. */
  const latest = (state, type) => {
    let best = null;
    for (const e of state.entries) {
      if (e.type === type && (!best || e.ts >= best.ts)) best = e;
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
    glucose: (e) => e.mgdl, mood: (e) => e.score
  };
  /* Daily series for a metric: sums for water/steps/sleep, last value otherwise. */
  function dailySeries(state, type, days, endKey) {
    if (!VALUE_OF[type]) return [];
    const nDays = Math.min(366, Math.max(1, Math.round(days) || 1));
    const end = endKey || dateKey(Date.now());
    const endRange = dayRange(end);
    const startRange = dayRange(addDaysKey(end, -(nDays - 1)));
    const sumTypes = new Set(["water", "steps", "sleep"]);
    const byDay = new Map();
    const bestTs = new Map();
    for (const e of entriesOf(state, type)) {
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
  /* Legacy sample rows from before the flag carry only the exact
     "Sample data" label; treat that label as sample too, so upgrading
     users get Remove (not a duplicate second load). */
  const isSampleEntry = (e) => !!e && (e.sample === true || e.note === "Sample data");
  const isSampleMed = (m) => !!m && (m.sample === true ||
    (m.name === "Sample vitamin" && m.note === "Sample data"));
  function hasSampleData(state) {
    return !!state && ((Array.isArray(state.entries) &&
        state.entries.some(isSampleEntry)) ||
      (Array.isArray(state.medications) &&
        state.medications.some(isSampleMed)));
  }
  function removeSampleData(state) {
    const base = normalizeState(state);
    const entries = base.entries.filter((e) => !isSampleEntry(e));
    const medications = base.medications.filter((m) => !isSampleMed(m));
    return { state: { ...base, entries, medications },
      removedEntries: base.entries.length - entries.length,
      removedMedications: base.medications.length - medications.length };
  }
  /* Additive: sample rows are appended to the existing state. Profile,
     goals and settings are preserved (only an unset height / target
     weight is filled so BMI and the target line can show). Refuses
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
      profile: { heightCm: base.profile.heightCm == null
        ? sample.profile.heightCm : base.profile.heightCm },
      goals: { ...base.goals,
        weightKg: base.goals.weightKg == null
          ? sample.goals.weightKg : base.goals.weightKg },
      settings: base.settings,
      entries: [...base.entries, ...sample.entries],
      medications: [...base.medications, ...sample.medications]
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
    let w = 78.4;
    for (let i = 29; i >= 0; i--) {
      w -= 0.07 + ((i * 37) % 5) * 0.02;
      const push = (type, ts, extra) =>
        s.entries.push(normalizeEntry(
          { type, ts, note: "Sample data", sample: true, ...extra }));
      push("weight", at(i, 7, 30), { kg: Math.round(w * 10) / 10 });
      push("water", at(i, 10), { ml: 500 + ((i * 53) % 4) * 250 });
      push("water", at(i, 16), { ml: 500 + ((i * 29) % 3) * 250 });
      push("sleep", at(i, 6, 45), { hours: 6.5 + ((i * 31) % 5) * 0.4, quality: 2 + (i % 4) });
      push("steps", at(i, 19), { count: 5200 + ((i * 733) % 5200), minutes: 45, activity: "Walk" });
      push("heart", at(i, 8), { bpm: 62 + ((i * 17) % 12) });
      if (i % 2 === 0) push("bp", at(i, 8, 5), { sys: 116 + ((i * 13) % 14), dia: 74 + ((i * 7) % 9), pulse: 64 });
      if (i % 3 === 0) push("glucose", at(i, 7, 15), { mgdl: 88 + ((i * 11) % 22), context: "fasting" });
      push("mood", at(i, 21), { score: 2 + ((i * 19) % 4) });
    }
    s.medications = [normalizeMedication({ name: "Sample vitamin", dose: "1 tablet",
      times: ["08:00", "20:00"], active: true, note: "Sample data", sample: true })];
    return normalizeState(s);
  }


  /* Save a text file through the real platform path and report what
     actually happened. Android WebView has no blob-download handling, so
     a[download] there silently saves nothing: never use it when a native
     shell is present without a save bridge, and never toast success
     before the native save/share/download really completed.
     Result: {ok, cancelled, busy, unconfirmed, reason}. Native outcome
     codes: "saved" | "cancelled" | "failed" | "too-large" | "busy"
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
          timer = setT(() => settle(
            { ok: false, unconfirmed: true, reason: "timeout" }), timeoutMs);
        }
        win.__healthforgeSaved = (outcome) => {
          if (outcome === true || outcome === "saved" || outcome === "ok") {
            settle({ ok: true, reason: "native" });
          } else if (outcome === "cancelled" || outcome === "canceled") {
            settle({ ok: false, cancelled: true, reason: "cancelled" });
          } else if (outcome === "too-large") {
            settle({ ok: false, reason: "too-large" });
          } else if (outcome === "busy") {
            settle({ ok: false, busy: true, reason: "busy" });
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
      const finish = (result) => { capacitorSaveBusy = false; return result; };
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
      return Promise.race([chain, new Promise((resolve) => {
        setT(() => resolve(finish(
          { ok: false, unconfirmed: true, reason: "timeout" })), timeoutMs);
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
    goalProgress, saveTextFile, strictNum, safeSlice, utf8Bytes,
    medSchedule, calendarMatrix, entryTypesByDay, sampleState,
    hasSampleData, addSampleData, removeSampleData };
});
