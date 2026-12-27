/* HealthForge app. Copyright (c) A.R.J. All rights reserved.
   Private, local-only health tracking. Not medical advice. */
(function () {
  "use strict";
  const Core = window.HealthForgeCore;
  const Guide = window.HealthForgeGuide || [];
  const KEY = "healthforge.v1";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let corruptRaw = null; /* unreadable saved data awaiting recovery */
  let state = load();
  let pendingExternalReload = false; /* cross-tab change queued behind a panel */
  let tab = "today";
  let logFilter = "all";
  let logLimit = 150; /* cap rendered rows: 20,000 DOM rows froze the log */
  let trendMetric = "weight";
  let trendDays = 30;
  let calCursor = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();
  let calSelected = Core.dateKey(Date.now());
  let chartAnim = 0;       /* rAF id; cancelled on every view change */
  let reminderTimer = 0;   /* single interval; cleared on hide/unload */
  const notifiedSlots = new Set();
  let printPending = false; /* a native/web print is in flight */
  let printConfirmTimer = 0;
  function clearPrintReport() {
    document.body.classList.remove("printing-report");
    const area = $("#printReport");
    if (area) area.innerHTML = "";
  }
  function endPrint() {
    printPending = false;
    clearTimeout(printConfirmTimer); printConfirmTimer = 0;
    clearPrintReport();
    const btn = $("#repPrintBtn");
    if (btn) btn.disabled = false;
  }

  function load() {
    let raw = null;
    try {
      const kept = localStorage.getItem(KEY + ".corrupt");
      if (kept) corruptRaw = kept;
    } catch { /* ignore */ }
    try {
      raw = localStorage.getItem(KEY);
      if (!raw) return Core.defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("saved data is not an object");
      }
      return Core.normalizeState(parsed);
    } catch {
      /* Preserve unreadable data under a side key and surface a
         recovery notice instead of silently starting empty. */
      corruptRaw = raw || corruptRaw;
      try { if (raw) localStorage.setItem(KEY + ".corrupt", raw); } catch { /* full */ }
      return Core.defaultState();
    }
  }
  function sampleBanner() {
    if (!Core.hasSampleData(state)) return "";
    return `<div class="disclaimer" role="note"><strong>Sample data is loaded.</strong>
      Dashboard and trend figures include labelled sample entries so you can
      explore. The clinician report, CSV export and pattern insights exclude
      sample data. Remove it in More → Backup &amp; data.</div>`;
  }
  function corruptBanner() {
    if (!corruptRaw) return "";
    return `<div class="error-box corrupt-banner" role="alert"><strong>Saved data could not be read.</strong>
      HealthForge started with an empty log, but the unreadable copy was kept
      on this phone and has not been deleted. Save that copy, import a backup
      to recover, or discard the copy when you no longer need it.
      <div class="btn-row">
        <button type="button" class="ghost-btn" data-corrupt-save>Save unreadable copy</button>
        <button type="button" class="ghost-btn" data-corrupt-import>Import backup</button>
        <button type="button" class="ghost-btn" data-corrupt-discard>Discard copy</button>
      </div></div>`;
  }
  const clearCorruptBanners = () =>
    $$(".corrupt-banner").forEach((el) => el.remove());
  function bindBanners(root) {
    /* Bind EVERY banner: all five tab views stay in the DOM, so a
       first-match query bound the hidden Today banner and left the
       visible banner dead on the other four tabs. */
    $$("[data-corrupt-save]", root).forEach((saveBtn) => {
      if (saveBtn.dataset.bound) return; saveBtn.dataset.bound = "1";
      saveBtn.addEventListener("click", () => {
      Core.saveTextFile({ window, document, URL, Blob, setTimeout, clearTimeout },
        "healthforge-unreadable-data.txt", "text/plain", corruptRaw)
        .then((r) => saveOutcomeToast(r,
          "Unreadable copy saved. Keep the file private.", "Unreadable copy"));
      });
    });
    $$("[data-corrupt-import]", root).forEach((imp) => {
      if (imp.dataset.bound) return; imp.dataset.bound = "1";
      imp.addEventListener("click", () => $("#importFile").click());
    });
    $$("[data-corrupt-discard]", root).forEach((dis) => {
      if (dis.dataset.bound) return; dis.dataset.bound = "1";
      dis.addEventListener("click", () => {
      if (!confirm("Discard the kept unreadable copy? This cannot be undone.")) return;
      /* Durable discard: the unreadable original may still live under
         KEY itself; removing only the side copy would resurrect the
         banner (and the copy) on next load. Remove KEY too when it
         holds the same unreadable data, keep a valid newer state. */
      let mainRemoved = false;
      try {
        const mainRaw = localStorage.getItem(KEY);
        let mainUnreadable = mainRaw === corruptRaw;
        if (mainRaw && !mainUnreadable) {
          try { const v = JSON.parse(mainRaw);
            mainUnreadable = !v || typeof v !== "object" || Array.isArray(v);
          } catch { mainUnreadable = true; }
        }
        if (mainUnreadable) { localStorage.removeItem(KEY); mainRemoved = true; }
        localStorage.removeItem(KEY + ".corrupt");
        if (localStorage.getItem(KEY + ".corrupt") !== null ||
            (mainRemoved && localStorage.getItem(KEY) !== null)) {
          toast("The copy could not be discarded."); return;
        }
      } catch { toast("The copy could not be discarded."); return; }
      corruptRaw = null; clearCorruptBanners(); toast("Unreadable copy discarded."); render();
      });
    });
  }
  /* Returns false when persistence failed (e.g. localStorage quota);
     callers must not claim success in that case. The write is verified
     by reading it back, so a silently dropped write is never reported
     as saved. */
  function save() {
    try {
      const text = JSON.stringify(state);
      localStorage.setItem(KEY, text);
      return localStorage.getItem(KEY) === text;
    } catch { return false; }
  }
  const FULL_MSG = "Storage is full, so that was not saved on this phone. " +
    "Export a backup, then remove old entries.";
  const CAP_MSG = "Entry limit reached, so that was not added and nothing " +
    "was deleted. Export a backup, then remove old entries.";
  const savedToast = (ok, msg) => toast(ok === "cap" ? CAP_MSG
    : ok ? msg : FULL_MSG);
  const reducedMotion = () => state.settings.reducedMotion ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function applyMotion() {
    document.body.classList.toggle("reduced-motion", state.settings.reducedMotion);
  }
  let toastTimer = 0;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  /* ---------- unit-aware formatting ---------- */
  const imperial = () => state.settings.units === "imperial";
  const fmtWeight = (kg) => kg == null ? "—" :
    imperial() ? Core.fmtNum(Core.kgToLb(kg), 1) + " lb" : Core.fmtNum(kg, 1) + " kg";
  const fmtWater = (ml) => imperial()
    ? Core.fmtNum(Core.mlToOz(ml), 0) + " fl oz" : Core.fmtNum(ml, 0) + " ml";
  const fmtHeight = (cm) => cm == null ? "Not set" :
    imperial() ? Core.fmtNum(Core.cmToIn(cm), 1) + " in (" + Core.fmtNum(cm, 0) + " cm)"
               : Core.fmtNum(cm, 0) + " cm";

  const TYPE_META = {
    water: { icon: "💧", color: "#4db8e8" }, weight: { icon: "⚖️", color: "#f2c14e" },
    sleep: { icon: "🌙", color: "#9a8cff" }, steps: { icon: "👟", color: "#57c785" },
    heart: { icon: "♥", color: "#ff4b52" }, bp: { icon: "🩺", color: "#e8232e" },
    glucose: { icon: "🩸", color: "#ff8a5c" }, mood: { icon: "☀️", color: "#ffd166" },
    medtaken: { icon: "💊", color: "#c99327" },
    custom: { icon: "✦", color: "#57c785" }
  };
  const MOODS = ["", "😞", "😐", "🙂", "😊", "🤩"];
  const MOOD_LABELS = ["", "Low", "Okay", "Good", "Great", "Excellent"];

  function entrySummary(e) {
    switch (e.type) {
      case "water": return fmtWater(e.ml) + " of water";
      case "weight": {
        const b = Core.bmi(e.kg, state.profile.heightCm);
        return fmtWeight(e.kg) + (b ? " · BMI " + Core.fmtNum(b, 1) : "");
      }
      case "sleep": return Core.fmtNum(e.hours, 1) + " h sleep" +
        (e.quality ? " · quality " + e.quality + "/5" : "");
      case "steps": return Core.fmtNum(e.count) + " steps" +
        (e.activity ? " · " + e.activity : "") +
        (e.minutes ? " · " + Core.fmtNum(e.minutes) + " min" : "");
      case "heart": return Core.fmtNum(e.bpm) + " bpm";
      case "bp": return e.sys + "/" + e.dia + " mmHg" + (e.pulse ? " · pulse " + e.pulse : "");
      case "glucose": return Core.fmtNum(e.mgdl) + " mg/dL · " + e.context;
      case "mood": return MOODS[e.score] + " " + MOOD_LABELS[e.score] + " (" + e.score + "/5)";
      case "medtaken": return e.name + (e.dose ? " · " + e.dose : "") +
        (e.slot ? " · " + e.slot + " slot" : "");
      case "custom": return e.name + ": " + Core.fmtNum(e.value, 2) +
        (e.unit ? " " + e.unit : "");
      default: return e.type;
    }
  }

  /* ---------- navigation (history-backed so Android back works) ---------- */
  const TITLES = { today: "HealthForge", log: "Health log", trends: "Trends",
    calendar: "Calendar", more: "More" };
  function showTab(next, push) {
    cancelChart();
    tab = next;
    for (const name of Object.keys(TITLES)) {
      $("#view-" + name).hidden = name !== next;
    }
    $$("#tabbar .tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === next);
      if (b.dataset.tab === next) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    $("#viewTitle").innerHTML = next === "today"
      ? "Health<em>Forge</em>" : esc(TITLES[next]);
    $("#backBtn").hidden = next === "today";
    render();
    $("#main").scrollTop = 0;
    window.scrollTo(0, 0);
    if (push !== false && location.hash !== "#" + next) {
      history.pushState({ tab: next }, "", "#" + next);
    }
  }
  window.addEventListener("popstate", () => {
    if ($("#drawer").classList.contains("open")) { closeDrawer(false); return; }
    if (!$("#sheet").hidden) { closeSheet(false); return; }
    const name = (location.hash || "#today").slice(1);
    showTab(TITLES[name] ? name : "today", false);
  });
  /* Another tab/window saved newer data: reload it instead of silently
     overwriting it with this tab's stale in-memory state on next save.
     While a sheet/drawer is open (possible unsaved form), queue the
     reload until the panel closes and say so. */
  function applyExternalReload() {
    if (!pendingExternalReload) return;
    pendingExternalReload = false;
    state = load();
    render();
  }
  window.addEventListener("storage", (ev) => {
    if (ev.key !== KEY) return;
    if (!$("#sheet").hidden || $("#drawer").classList.contains("open")) {
      pendingExternalReload = true;
      toast("Data changed in another tab. It will reload when you close this panel.");
      return;
    }
    state = load();
    render();
    toast("Data updated from another tab.");
  });
  $("#backBtn").addEventListener("click", () => history.back());
  $(".skip").addEventListener("click", (ev) => {
    ev.preventDefault(); $("#main").focus({ preventScroll: true });
  });
  $$("#tabbar .tab").forEach((b) =>
    b.addEventListener("click", () => showTab(b.dataset.tab)));
  $("#quickAddBtn").addEventListener("click", () => openAddPicker());
  /* ---------- hamburger drawer ---------- */
  const DRAWER_ITEMS = [
    ["today", "♥", "Today", "Dashboard and goal rings"],
    ["log", "☰", "Health log", "All entries, newest first"],
    ["trends", "↗", "Trends", "Animated charts and statistics"],
    ["calendar", "▦", "Calendar", "History by day"],
    ["meds", "💊", "Medications", "Schedule, refill and adherence"],
    ["report", "🖨️", "Report & export", "Clinician report, PDF print, CSV"],
    ["custom", "✦", "Custom metrics", "Your own name, unit and range"],
    ["goals", "🎯", "Goals & profile", "Height, water, steps, sleep"],
    ["settings", "⚙️", "Settings", "Units, motion, notifications"],
    ["backup", "🗄️", "Backup & data", "Export, import, erase"],
    ["guide", "?", "User guide", "Complete guide"],
    ["about", "◆", "About & Pro", "FORGE"]
  ];
  function renderDrawer() {
    $("#drawerNav").innerHTML = DRAWER_ITEMS.map(([id, ico, title, sub]) => `
      <button type="button" class="drawer-item ${tab === id ? "active" : ""}" data-drawer="${id}">
        <span class="m-ico" aria-hidden="true">${ico}</span>
        <span>${title}<small>${sub}</small></span></button>`).join("");
    $$("[data-drawer]", $("#drawerNav")).forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.drawer;
      closeDrawer(false);
      if (TITLES[id]) showTab(id);
      else ({ meds: openMeds, report: openReport, custom: openCustomMetrics,
              goals: openGoals, settings: openSettings,
              backup: openBackup, guide: openGuide, about: openAbout })[id]();
    }));
  }
  function openDrawer() {
    renderDrawer();
    $("#drawerScrim").hidden = false;
    const drawer = $("#drawer");
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    $("#menuBtn").setAttribute("aria-expanded", "true");
    history.pushState({ drawer: true }, "", location.hash || "#today");
    $("#drawerClose").focus({ preventScroll: true });
  }
  function closeDrawer(pop) {
    const drawer = $("#drawer");
    if (!drawer.classList.contains("open")) return;
    if (drawer.contains(document.activeElement)) {
      $("#menuBtn").focus({ preventScroll: true });
    }
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    $("#drawerScrim").hidden = true;
    $("#menuBtn").setAttribute("aria-expanded", "false");
    if (pop !== false && history.state && history.state.drawer) history.back();
    if ($("#sheet").hidden) applyExternalReload();
  }
  $("#menuBtn").addEventListener("click", openDrawer);
  $("#drawerClose").addEventListener("click", () => closeDrawer());
  $("#drawerScrim").addEventListener("click", () => closeDrawer());


  /* ---------- sheet ---------- */
  let sheetReturnFocus = null;
  function openSheet(title, html, opts) {
    const replace = !!(opts && opts.replace) && !$("#sheet").hidden;
    if (!replace) sheetReturnFocus = document.activeElement;
    $("#sheetTitle").textContent = title;
    $("#sheetBody").innerHTML = html;
    $("#sheetScrim").hidden = false;
    $("#sheet").hidden = false;
    /* Replacing sheet content in place must not push a phantom history
       entry per refresh, or Back accumulates dead steps. */
    if (replace) history.replaceState({ sheet: title }, "", location.hash || "#today");
    else history.pushState({ sheet: title }, "", location.hash || "#today");
    const first = $("#sheetBody input, #sheetBody select, #sheetBody textarea, #sheetBody button");
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 60);
  }
  function closeSheet(pop) {
    if ($("#sheet").hidden) return;
    /* While a print job is rendering, the adapter reads this area
       lazily: clearing it here would blank the PDF. The shell's
       'done' callback (or afterprint on web) clears it instead. */
    if (!printPending) clearPrintReport();
    $("#sheet").hidden = true;
    $("#sheetScrim").hidden = true;
    $("#sheetBody").innerHTML = "";
    if (pop !== false && history.state && history.state.sheet) history.back();
    const back = sheetReturnFocus && sheetReturnFocus.isConnected
      ? sheetReturnFocus : $("#quickAddBtn");
    if (back && back.focus) back.focus({ preventScroll: true });
    applyExternalReload();
  }
  $("#sheetClose").addEventListener("click", () => closeSheet());
  $("#sheetScrim").addEventListener("click", () => closeSheet());
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { closeDrawer(); closeSheet(); return; }
    if (ev.key !== "Tab") return;
    /* Focus trap for the modal sheet / drawer: Tab must not escape to
       the page behind them. */
    const box = !$("#sheet").hidden ? $("#sheet")
      : $("#drawer").classList.contains("open") ? $("#drawer") : null;
    if (!box) return;
    const focusable = $$("button, input, select, textarea, a[href]", box)
      .filter((el) => !el.hidden && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (ev.shiftKey && (document.activeElement === first ||
        !box.contains(document.activeElement))) {
      ev.preventDefault(); last.focus({ preventScroll: true });
    } else if (!ev.shiftKey && (document.activeElement === last ||
        !box.contains(document.activeElement))) {
      ev.preventDefault(); first.focus({ preventScroll: true });
    }
  });

  /* ---------- render dispatch ---------- */
  function render() {
    applyMotion();
    /* banner buttons bound after each view render below */
    if (tab === "today") renderToday();
    else if (tab === "log") renderLog();
    else if (tab === "trends") renderTrends();
    else if (tab === "calendar") renderCalendar();
    else if (tab === "more") renderMore();
    bindBanners(document);
  }
  const emptyState = (icon, title, body, actionHtml) =>
    `<div class="empty"><span class="e-ico" aria-hidden="true">${icon}</span>
     <h2>${esc(title)}</h2><p>${esc(body)}</p>${actionHtml || ""}</div>`;

  function ring(label, valueText, sub, progress, color) {
    const r = 34, c = 2 * Math.PI * r;
    const off = c * (1 - progress);
    return `<div class="ring-card">
      <div class="ring-wrap"><svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true">
        <circle class="ring-track" cx="42" cy="42" r="${r}"></circle>
        <circle class="ring-val" cx="42" cy="42" r="${r}" stroke="${color}"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${reducedMotion() ? off.toFixed(1) : c.toFixed(1)}"
          data-ring-offset="${off.toFixed(1)}"></circle></svg>
        <div class="ring-center">${esc(valueText)}</div></div>
      <div class="ring-label">${esc(label)}</div><div class="ring-sub">${esc(sub)}</div></div>`;
  }
  function animateRings(root) {
    if (reducedMotion()) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      $$("[data-ring-offset]", root).forEach((el) => {
        el.style.strokeDashoffset = el.dataset.ringOffset;
      });
    }));
  }

  /* ---------- Today ---------- */
  function renderToday() {
    const now = Date.now();
    const todayKey = Core.dateKey(now);
    const totals = Core.dayTotals(state, todayKey);
    const g = state.goals;
    const weight = Core.latest(state, "weight");
    const heart = Core.latest(state, "heart");
    const bp = Core.latest(state, "bp");
    const glucose = Core.latest(state, "glucose");
    const moodToday = Core.entriesOnDay(state, todayKey)
      .filter((e) => e.type === "mood")
      .reduce((best, e) => (!best || e.ts >= best.ts ? e : best), null);
    const bmiVal = weight ? Core.bmi(weight.kg, state.profile.heightCm) : null;
    const schedule = Core.medSchedule(state, todayKey, now);
    const dueCount = schedule.filter((s) => s.status === "due" && s.sample !== true).length;
    const lowMeds = state.medications.filter((m) => m.active && m.sample !== true &&
      Core.refillStatus(m, todayKey).low);
    const hasData = state.entries.length > 0;
    const streak = Core.streakDays(state, "water", todayKey);

    const medHtml = schedule.length ? schedule.slice(0, 50).map((s) => `
      <div class="list-row"><div class="grow">
        <div class="title">💊 ${esc(s.name)}${s.dose ? " · " + esc(s.dose) : ""}</div>
        <div class="muted small">${esc(s.slot)} · ${s.status === "taken" ? "Taken" :
          s.status === "due" ? "Due now" : "Upcoming"}</div></div>
        <span class="badge ${s.status === "due" ? "due" : s.status === "taken" ? "taken" : ""}">
          ${s.status === "taken" ? "Taken" : s.status === "due" ? "Due" : esc(s.slot)}</span>
        ${s.taken ? "" : `<button type="button" class="gold-btn" data-take="${esc(s.medId)}"
          data-slot="${esc(s.slot)}">Mark taken</button>`}
      </div>`).join("")
      : `<p class="muted">No medication slots today. Add medications in More → Medications.</p>`;
    const medMore = schedule.length > 50
      ? `<p class="muted small">Showing the first 50 of ${schedule.length} slots today. ` +
        `Open More → Medications for the full list.</p>` : "";

    $("#view-today").innerHTML = `
    ${corruptBanner()}${sampleBanner()}
    <div class="card hero">
      <div class="date-line">${esc(Core.fmtDate(now))}</div>
      <h2>${hasData ? "Your health, at a glance." : "Welcome to HealthForge."}</h2>
      <p class="muted hero-text">
        ${hasData ? (streak > 1 ? `Water logged ${streak} days in a row. Keep it gentle and steady.`
          : "Small logs, clear trends. Everything stays on this phone.")
          : "Log water, weight, sleep, steps, and readings privately on this phone. No account, no cloud."}
        ${dueCount ? `<strong class="due-text"> ${dueCount} medication slot${dueCount > 1 ? "s" : ""} due.</strong>` : ""}
        ${lowMeds.length ? `<strong class="due-text"> Refill soon: ${lowMeds.map((m) => esc(m.name)).join(", ")}.</strong>` : ""}
      </p>
      <div class="rings">
        ${ring("Water", Math.round(Core.goalProgress(totals.waterMl, g.waterMl) * 100) + "%",
          fmtWater(totals.waterMl) + " of " + fmtWater(g.waterMl),
          Core.goalProgress(totals.waterMl, g.waterMl), "#4db8e8")}
        ${ring("Steps", Math.round(Core.goalProgress(totals.steps, g.steps) * 100) + "%",
          Core.fmtNum(totals.steps) + " of " + Core.fmtNum(g.steps),
          Core.goalProgress(totals.steps, g.steps), "#57c785")}
        ${ring("Sleep", Math.round(Core.goalProgress(totals.sleepH, g.sleepH) * 100) + "%",
          Core.fmtNum(totals.sleepH, 1) + " h of " + Core.fmtNum(g.sleepH, 1) + " h",
          Core.goalProgress(totals.sleepH, g.sleepH), "#9a8cff")}
      </div>
      <div class="btn-row hero-actions">
        <button type="button" class="ghost-btn" data-water="250">+ ${imperial() ? "8 fl oz" : "250 ml"} water</button>
        <button type="button" class="ghost-btn" data-water="500">+ ${imperial() ? "16 fl oz" : "500 ml"} water</button>
        <button type="button" class="primary-btn" data-add="steps">Log steps</button>
      </div>
    </div>

    ${hasData ? "" : `<div class="card">${emptyState("♥", "No entries yet",
      "Add your first reading, or load 30 days of labelled sample data to explore charts first.",
      `<div class="btn-row"><button type="button" class="primary-btn" data-add="water">Add first entry</button>
       <button type="button" class="gold-btn" id="sampleBtn">Load sample data</button></div>`)}
      </div>`}

    <div class="card"><h2>Quick add</h2>
      <div class="quick-grid">
        ${["water", "weight", "sleep", "steps", "heart", "bp", "glucose", "mood"].map((t) =>
          `<button type="button" class="quick" data-add="${t}">
             <span class="q-ico" aria-hidden="true">${TYPE_META[t].icon}</span>${esc(Core.TYPE_LABEL[t])}
           </button>`).join("")}
        ${state.customMetrics.map((m) =>
          `<button type="button" class="quick" data-add-custom="${esc(m.id)}">
             <span class="q-ico" aria-hidden="true">✦</span>${esc(m.name)}
           </button>`).join("")}
      </div>
    </div>

    <div class="grid2">
      <button type="button" class="card metric" data-add="weight">
        <div class="label">⚖️ Weight ${weight ? "· " + esc(Core.fmtDate(weight.ts)) : ""}</div>
        <div class="big">${weight ? esc(fmtWeight(weight.kg)) : "—"}</div>
        <div class="muted small">${bmiVal ? "BMI " + Core.fmtNum(bmiVal, 1) +
          " (general range " + Core.bmiCategory(bmiVal) + ")" :
          state.profile.heightCm ? "Log a weight to see BMI" : "Set height in More → Goals for BMI"}
          ${g.weightKg && weight ? " · target " + esc(fmtWeight(g.weightKg)) : ""}</div>
      </button>
      <button type="button" class="card metric" data-add="heart">
        <div class="label">♥ Heart rate ${heart ? "· " + esc(Core.fmtDate(heart.ts)) : ""}</div>
        <div class="big">${heart ? Core.fmtNum(heart.bpm) + " <small>bpm</small>" : "—"}</div>
        <div class="muted small">${heart ? "Tap to log a new reading" : "Tap to log your first reading"}</div>
      </button>
      <button type="button" class="card metric" data-add="bp">
        <div class="label">🩺 Blood pressure ${bp ? "· " + esc(Core.fmtDate(bp.ts)) : ""}</div>
        <div class="big">${bp ? bp.sys + "/" + bp.dia + " <small>mmHg</small>" : "—"}</div>
        <div class="muted small">${bp && bp.pulse ? "Pulse " + bp.pulse + " bpm" : "Tap to log a reading"}</div>
      </button>
      <button type="button" class="card metric" data-add="glucose">
        <div class="label">🩸 Glucose ${glucose ? "· " + esc(Core.fmtDate(glucose.ts)) : ""}</div>
        <div class="big">${glucose ? Core.fmtNum(glucose.mgdl) + " <small>mg/dL</small>" : "—"}</div>
        <div class="muted small">${glucose ? esc(glucose.context) : "Tap to log a reading"}</div>
      </button>
    </div>

    <div class="card"><h2>How is your mood today?</h2>
      <div class="mood-row">${[1, 2, 3, 4, 5].map((s) =>
        `<button type="button" class="mood-btn ${moodToday && moodToday.score === s ? "picked" : ""}"
           data-mood="${s}" aria-label="Mood ${MOOD_LABELS[s]}"
           aria-pressed="${moodToday && moodToday.score === s ? "true" : "false"}">${MOODS[s]}<small>${MOOD_LABELS[s]}</small></button>`).join("")}
      </div>
      <p class="muted small">${moodToday ? "Logged today at " + esc(Core.fmtTime(moodToday.ts)) +
        ". Tap again to update with a new entry." : "One tap logs it with the current time."}</p>
    </div>

    <div class="card"><h2>💊 Medications today</h2>${medHtml}${medMore}
      <p class="muted small">Reminders show inside the app; background alarms are not guaranteed
        by this shell. Keep a phone alarm for critical medication.</p>
    </div>

    <div class="disclaimer" role="note"><strong>Not medical advice.</strong> ${esc(Core.DISCLAIMER)}</div>`;

    animateRings($("#view-today"));
    bindCommon($("#view-today"));
    const sample = $("#sampleBtn");
    if (sample) sample.addEventListener("click", () => loadSampleData());
    $$("[data-water]", $("#view-today")).forEach((b) => b.addEventListener("click", () => {
      const ok = addEntry({ type: "water", ts: Date.now(), ml: Number(b.dataset.water) });
      savedToast(ok, "Water added: " + fmtWater(Number(b.dataset.water)) + " today " +
        fmtWater(Core.dayTotals(state, todayKey).waterMl) + ".");
    }));
    $$("[data-mood]", $("#view-today")).forEach((b) => b.addEventListener("click", () => {
      const ok = addEntry({ type: "mood", ts: Date.now(), score: Number(b.dataset.mood) });
      savedToast(ok, "Mood logged: " + MOOD_LABELS[Number(b.dataset.mood)] + ".");
    }));
    $$("[data-take]", $("#view-today")).forEach((b) => b.addEventListener("click", () =>
      markTaken(b.dataset.take, b.dataset.slot)));
  }

  /* Sample data is additive and exactly removable: loading it never
     replaces the user's entries, medications, profile, goals or
     settings, and removing it deletes only sample-flagged rows.
     A failed save reverts in memory too, so the screen never shows
     sample data that would vanish on restart. */
  function loadSampleData() {
    const result = Core.addSampleData(state, Date.now());
    if (!result.ok) {
      toast(result.reason === "already"
        ? "Sample data is already loaded. Remove it in More → Backup & data."
        : "Not enough room for sample data at the " +
          Core.fmtNum(Core.LIMITS.entries) + "-entry limit. Your data was kept.");
      return false;
    }
    const previous = state;
    state = result.state;
    if (!save()) { state = previous; toast(FULL_MSG); render(); return false; }
    toast("Sample data added (" + Core.fmtNum(result.addedEntries) +
      " entries). Your own data, goals and settings were kept. " +
      "Remove it any time in More → Backup & data.");
    render();
    return true;
  }
  function removeSampleData() {
    if (!Core.hasSampleData(state)) { toast("No sample data is loaded."); return false; }
    if (!confirm("Remove the labelled sample data? Your own entries, " +
        "medications, profile, goals and settings are kept.")) return false;
    const previous = state;
    const result = Core.removeSampleData(state);
    state = result.state;
    if (!save()) { state = previous; toast(FULL_MSG); render(); return false; }
    toast("Sample data removed (" + Core.fmtNum(result.removedEntries) +
      " entries). Your own data was kept.");
    render();
    return true;
  }

  /* Insert one already-validated entry without re-normalizing the whole
     history (that cost ~60 ms per tap at the 20,000-entry cap). */
  /* At the entry cap a new entry is refused, never added by silently
     deleting the oldest history. Returns false when refused. */
  function insertEntry(e) {
    if (state.entries.length >= Core.LIMITS.entries) return false;
    const last = state.entries[state.entries.length - 1];
    state.entries.push(e);
    if (last && e.ts < last.ts) state.entries.sort((a, b) => a.ts - b.ts);
    return true;
  }
  function addEntry(raw) {
    const e = Core.normalizeEntry(raw);
    if (!e) return false;
    if (!insertEntry(e)) { render(); return "cap"; }
    const ok = save();
    if (!ok) state.entries = state.entries.filter((x) => x.id !== e.id);
    render();
    return ok;
  }
  function markTaken(medId, slot) {
    const med = state.medications.find((m) => m.id === medId);
    if (!med) return;
    const range = Core.dayRange(Core.dateKey(Date.now()));
    const already = state.entries.some((e) => e.type === "medtaken" &&
      e.medId === medId && e.slot === slot && e.ts >= range.start && e.ts < range.end);
    if (already) { toast(med.name + " " + slot + " is already marked taken today."); return; }
    const prevSupply = med.supply;
    const prevEntries = state.entries;
    if (med.supply != null) {
      med.supply = Math.max(0, Math.round((med.supply - med.unitsPerDose) * 100) / 100);
    }
    const e = Core.normalizeEntry({ type: "medtaken", ts: Date.now(), medId,
      name: med.name, dose: med.dose, slot,
      ...(med.sample === true ? { sample: true } : {}) });
    if (!e) { med.supply = prevSupply; return; }
    if (!insertEntry(e)) {
      med.supply = prevSupply; toast(CAP_MSG); render(); return;
    }
    if (!save()) {
      /* Roll back both the entry and the supply decrement: the screen
         must never show a taken dose that vanishes on restart. */
      state.entries = prevEntries.filter((x) => x.id !== e.id);
      med.supply = prevSupply;
      toast(FULL_MSG); render(); return;
    }
    render();
    const refill = Core.refillStatus(med, Core.dateKey(Date.now()));
    toast(med.name + " marked taken." + (refill.tracked
      ? " " + Core.fmtNum(refill.supply, refill.supply % 1 ? 2 : 0) +
        " left" + (refill.low ? " — refill soon." : ".") : ""));
  }
  function bindCommon(root) {
    bindBanners(document); /* direct re-renders bypass render() */
    $$("[data-add]", root).forEach((b) =>
      b.addEventListener("click", () => openAddForm(b.dataset.add)));
    $$("[data-add-custom]", root).forEach((b) =>
      b.addEventListener("click", () => openAddForm("custom:" + b.dataset.addCustom)));
  }

  /* ---------- Log ---------- */
  function renderLog() {
    const filters = ["all", ...Core.TYPES];
    const list = [...state.entries].reverse()
      .filter((e) => logFilter === "all" || e.type === logFilter);
    const shown = list.slice(0, logLimit);
    let lastDay = "";
    const rows = shown.map((e) => {
      const day = Core.fmtDate(e.ts);
      const head = day !== lastDay ? `<h3>${esc(day)}</h3>` : "";
      lastDay = day;
      return head + `<div class="list-row">
        <span aria-hidden="true" class="row-ico">${TYPE_META[e.type].icon}</span>
        <div class="grow"><div class="title">${esc(entrySummary(e))}${e.sample ? ' <span class="badge">Sample</span>' : ""}</div>
          <div class="muted small">${esc(Core.TYPE_LABEL[e.type])} · ${esc(Core.fmtTime(e.ts))}
          ${e.note ? " · " + esc(e.note) : ""}</div></div>
        <button type="button" class="ghost-btn" data-del="${esc(e.id)}"
          aria-label="Delete ${esc(Core.TYPE_LABEL[e.type])} entry">Delete</button></div>`;
    }).join("");
    $("#view-log").innerHTML = `
      ${corruptBanner()}${sampleBanner()}
      <div class="card"><h2>Health log</h2>
        <p class="muted small">${Core.fmtNum(state.entries.length)} entries stored only on this phone.
          ${list.length > shown.length ? "Showing the newest " + Core.fmtNum(shown.length) +
            " of " + Core.fmtNum(list.length) + "." : ""}</p>
        <div class="chips">${filters.map((f) =>
          `<button type="button" class="chip ${logFilter === f ? "active" : ""}" data-filter="${f}">
             ${f === "all" ? "All" : esc(Core.TYPE_LABEL[f])}</button>`).join("")}</div>
        ${list.length ? rows : emptyState("☰", "Nothing here yet",
          logFilter === "all" ? "Your entries will appear here, newest first."
            : "No " + Core.TYPE_LABEL[logFilter] + " entries yet.",
          `<button type="button" class="primary-btn" data-add="${logFilter === "all" ? "water" : logFilter}">Add entry</button>`)}
        ${list.length > shown.length ? `<div class="btn-row">
          <button type="button" class="ghost-btn" id="logMore">Show more entries
            (${Core.fmtNum(list.length - shown.length)} older)</button></div>` : ""}
      </div>
      <div class="disclaimer" role="note"><strong>Not medical advice.</strong> ${esc(Core.DISCLAIMER)}</div>`;
    $$("[data-filter]", $("#view-log")).forEach((b) => b.addEventListener("click", () => {
      logFilter = b.dataset.filter; logLimit = 150; renderLog();
    }));
    const logMore = $("#logMore");
    if (logMore) logMore.addEventListener("click", () => {
      logLimit += 300; renderLog();
    });
    $$("[data-del]", $("#view-log")).forEach((b) => b.addEventListener("click", () => {
      if (!confirm("Delete this entry? This cannot be undone.")) return;
      const gone = state.entries.find((e) => e.id === b.dataset.del);
      const prevEntries = state.entries;
      state.entries = state.entries.filter((e) => e.id !== b.dataset.del);
      let med = null, prevSupply = null;
      if (gone && gone.type === "medtaken") {
        med = state.medications.find((m) => m.id === gone.medId);
        if (med && med.supply != null) {
          prevSupply = med.supply;
          med.supply = Math.min(100000,
            Math.round((med.supply + med.unitsPerDose) * 100) / 100);
        } else med = null;
      }
      if (!save()) {
        state.entries = prevEntries;
        if (med) med.supply = prevSupply;
        toast(FULL_MSG);
      } else {
        toast("Entry deleted." + (med ? " Supply restored for " + med.name + "." : ""));
      }
      renderLog();
    }));
    bindCommon($("#view-log"));
  }

  /* ---------- Trends + animated canvas chart ---------- */
  const TREND_META = {
    weight: { label: "Weight", unit: () => imperial() ? "lb" : "kg",
      convert: (v) => imperial() ? Core.kgToLb(v) : v, digits: 1, bar: false },
    water: { label: "Water / day", unit: () => imperial() ? "fl oz" : "ml",
      convert: (v) => imperial() ? Core.mlToOz(v) : v, digits: 0, bar: true },
    sleep: { label: "Sleep / day", unit: () => "h", convert: (v) => v, digits: 1, bar: true },
    steps: { label: "Steps / day", unit: () => "steps", convert: (v) => v, digits: 0, bar: true },
    heart: { label: "Heart rate", unit: () => "bpm", convert: (v) => v, digits: 0, bar: false },
    bp: { label: "Systolic BP", unit: () => "mmHg", convert: (v) => v, digits: 0, bar: false },
    glucose: { label: "Glucose", unit: () => "mg/dL", convert: (v) => v, digits: 0, bar: false },
    mood: { label: "Mood", unit: () => "/5", convert: (v) => v, digits: 1, bar: true }
  };
  function cancelChart() {
    if (chartAnim) { cancelAnimationFrame(chartAnim); chartAnim = 0; }
  }
  function drawChart(canvas, series, meta, progress) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 46, r: 12, t: 16, b: 30 };
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    const vals = series.filter((p) => p.value != null).map((p) => meta.convert(p.value));
    if (!vals.length) return;
    let min = vals[0], max = vals[0];
    for (const v of vals) { if (v < min) min = v; if (v > max) max = v; }
    if (meta.bar) min = Math.min(0, min);
    const span = (max - min) || 1;
    if (!meta.bar) min -= span * 0.12;
    max += span * 0.12;
    const X = (i) => pad.l + (series.length === 1 ? iw / 2 : (i / (series.length - 1)) * iw);
    const Y = (v) => pad.t + ih - ((v - min) / (max - min)) * ih;
    ctx.strokeStyle = "#2b2b3a"; ctx.fillStyle = "#b8b2a4";
    ctx.font = "11px system-ui"; ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const v = min + ((max - min) * i) / 3, y = Y(v);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillText(Core.fmtNum(v, meta.digits), pad.l - 6, y + 4);
    }
    ctx.textAlign = "center";
    const labelEvery = Math.ceil(series.length / 5);
    series.forEach((p, i) => {
      if (i % labelEvery === 0 || i === series.length - 1) {
        const d = new Date(p.ts);
        ctx.textAlign = i === series.length - 1 ? "right" : i === 0 ? "left" : "center";
        ctx.fillText(new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(d),
          X(i), h - 10);
      }
    });
    const color = (TYPE_META[trendMetric] || TYPE_META.custom).color;
    const shown = Math.max(1, Math.floor(series.length * progress));
    if (meta.bar) {
      const bw = Math.max(3, (iw / series.length) * 0.62);
      series.slice(0, shown).forEach((p, i) => {
        if (p.value == null) return;
        const v = meta.convert(p.value);
        const grad = ctx.createLinearGradient(0, Y(v), 0, pad.t + ih);
        grad.addColorStop(0, color); grad.addColorStop(1, "#c99327");
        ctx.fillStyle = grad;
        const bh = Math.max(2, (pad.t + ih - Y(v)) * progress);
        ctx.beginPath();
        /* roundRect is missing on old WebViews; plain rect fallback. */
        if (ctx.roundRect) ctx.roundRect(X(i) - bw / 2, pad.t + ih - bh, bw, bh, 4);
        else ctx.rect(X(i) - bw / 2, pad.t + ih - bh, bw, bh);
        ctx.fill();
      });
    } else {
      const pts = series.slice(0, shown)
        .map((p, i) => (p.value == null ? null : { x: X(i), y: Y(meta.convert(p.value)) }))
        .filter(Boolean);
      if (pts.length > 1) {
        const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
        grad.addColorStop(0, color + "55"); grad.addColorStop(1, color + "00");
        ctx.beginPath();
        pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.lineTo(pts[pts.length - 1].x, pad.t + ih);
        ctx.lineTo(pts[0].x, pad.t + ih);
        ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
        ctx.beginPath();
        pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.stroke();
      }
      pts.forEach((p) => {
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#f2c14e"; ctx.fill();
        ctx.strokeStyle = "#0b0b0f"; ctx.lineWidth = 2; ctx.stroke();
      });
    }
  }
  function trendMetaFor(key) {
    if (TREND_META[key]) return TREND_META[key];
    const cm = state.customMetrics.find((m) => "custom:" + m.id === key);
    if (!cm) return null;
    return { label: cm.name, unit: () => cm.unit, convert: (v) => v,
      digits: 2, bar: false, customId: cm.id };
  }
  function renderTrends() {
    if (!trendMetaFor(trendMetric)) trendMetric = "weight";
    const meta = trendMetaFor(trendMetric);
    const series = Core.dailySeries(state,
      meta.customId ? "custom" : trendMetric, trendDays,
      Core.dateKey(Date.now()), meta.customId);
    const stats = Core.trendStats(series);
    const conv = (v) => v == null ? "—" : Core.fmtNum(meta.convert(v), meta.digits);
    $("#view-trends").innerHTML = `
      ${corruptBanner()}${sampleBanner()}
      <div class="card"><h2>Trends</h2>
        <p class="muted small">Daily ${meta.bar ? "totals" : "last reading of the day"}.
          Charts are for personal tracking, not diagnosis.</p>
        <div class="chips">${Object.keys(TREND_META).map((m) =>
          `<button type="button" class="chip ${trendMetric === m ? "active" : ""}" data-metric="${m}">
             ${TYPE_META[m].icon} ${esc(TREND_META[m].label)}</button>`).join("")}
          ${state.customMetrics.map((m) =>
          `<button type="button" class="chip ${trendMetric === "custom:" + m.id ? "active" : ""}"
             data-metric="custom:${esc(m.id)}">✦ ${esc(m.name)}</button>`).join("")}</div>
        <div class="chips">${[7, 30, 90].map((d) =>
          `<button type="button" class="chip red ${trendDays === d ? "active" : ""}" data-days="${d}">
             ${d} days</button>`).join("")}</div>
        ${stats.n ? `<canvas class="chart" id="trendChart" role="img"
            aria-label="${esc(meta.label)} chart, ${stats.n} days with data, average ${conv(stats.avg)} ${esc(meta.unit())}"></canvas>
          <div class="stat-grid">
            <div class="stat"><div class="v">${conv(stats.avg)}</div><div class="k">Average ${esc(meta.unit())}</div></div>
            <div class="stat"><div class="v">${conv(stats.min)} – ${conv(stats.max)}</div><div class="k">Range</div></div>
            <div class="stat"><div class="v">${stats.change == null ? "—" :
              (stats.change > 0 ? "+" : "") + conv(stats.change)}</div><div class="k">Change</div></div>
            <div class="stat"><div class="v">${stats.n}</div><div class="k">Days logged</div></div>
          </div>
          <p class="muted small">${stats.slopePerDay == null ? "" :
            "Trend slope: " + (stats.slopePerDay > 0 ? "+" : "") +
            Core.fmtNum(meta.convert(stats.slopePerDay), 2) + " " + esc(meta.unit()) +
            " per day (least-squares fit over logged days)."}</p>`
        : emptyState("↗", "No " + meta.label + " data yet",
            "Log a few days of " + meta.label.toLowerCase() + " and your chart will appear here.",
            (meta.customId
              ? `<button type="button" class="primary-btn" data-add-custom="${esc(meta.customId)}">Add ${esc(meta.label)}</button>`
              : `<button type="button" class="primary-btn" data-add="${trendMetric}">Add ${esc(meta.label)}</button>`))}
      </div>
      <div class="card"><h2>Patterns in your log</h2>
        <p class="muted small">Plain-language correlations over the last 90 days.
          A pattern needs at least ${Core.CORRELATION_MIN_N} paired days before
          HealthForge describes it, and a pattern never proves cause.</p>
        ${Core.correlationInsights(state, 90).map((i) => `
          <div class="list-row"><div class="grow">
            <div class="title">${esc(i.label)}</div>
            <div class="muted small">${esc(i.text)}</div></div>
            <span class="badge">${i.n} paired days</span></div>`).join("")}
      </div>
      <div class="disclaimer" role="note"><strong>Not medical advice.</strong> ${esc(Core.DISCLAIMER)}</div>`;
    $$("[data-metric]", $("#view-trends")).forEach((b) => b.addEventListener("click", () => {
      trendMetric = b.dataset.metric; renderTrends();
    }));
    $$("[data-days]", $("#view-trends")).forEach((b) => b.addEventListener("click", () => {
      trendDays = Number(b.dataset.days); renderTrends();
    }));
    bindCommon($("#view-trends"));
    const canvas = $("#trendChart");
    if (canvas && stats.n) {
      cancelChart();
      if (reducedMotion()) { drawChart(canvas, series, meta, 1); return; }
      const start = performance.now(), dur = 850;
      const step = (t) => {
        const p = Math.min(1, (t - start) / dur);
        drawChart(canvas, series, meta, 1 - Math.pow(1 - p, 3));
        chartAnim = p < 1 ? requestAnimationFrame(step) : 0;
      };
      chartAnim = requestAnimationFrame(step);
    }
  }

  /* ---------- Calendar ---------- */
  function renderCalendar() {
    const { y, m } = calCursor;
    const cells = Core.calendarMatrix(y, m);
    const byDay = Core.entryTypesByDay(state);
    const todayKey = Core.dateKey(Date.now());
    const dayAll = Core.entriesOnDay(state, calSelected).slice().reverse();
    const dayEntries = dayAll.slice(0, 150);
    $("#view-calendar").innerHTML = `
      ${corruptBanner()}${sampleBanner()}
      <div class="card">
        <div class="cal-head">
          <button type="button" class="icon-btn" id="calPrev" aria-label="Previous month">‹</button>
          <h2>${esc(Core.fmtMonth(y, m))}</h2>
          <button type="button" class="icon-btn" id="calNext" aria-label="Next month">›</button>
        </div>
        <div class="cal-grid" role="grid" aria-label="History calendar">
          ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) =>
            `<div class="cal-dow">${d}</div>`).join("")}
          ${cells.map((c) => c == null ? `<div class="cal-day blank"></div>` : `
            <button type="button" class="cal-day ${c.key === todayKey ? "today" : ""}
              ${c.key === calSelected ? "selected" : ""}" data-day="${c.key}"
              aria-label="${esc(Core.fmtDate(Core.keyToTs(c.key)))}${byDay.has(c.key) ?
                ", " + byDay.get(c.key).size + " kinds of entries" : ", no entries"}">
              ${c.day}<span class="dots">${[...(byDay.get(c.key) || [])].slice(0, 6).map((t) =>
                `<span class="dot dot-${t}"></span>`).join("")}</span>
            </button>`).join("")}
        </div>
        <p class="muted small">Dots show kinds of entries: ${Object.keys(TYPE_META).map((t) =>
          `<span class="dot dot-inline dot-${t}"></span> ${esc(Core.TYPE_LABEL[t])}`).join(" · ")}</p>
      </div>
      <div class="card"><h2>${esc(Core.fmtDate(Core.keyToTs(calSelected)))}</h2>
        ${dayEntries.length ? dayEntries.map((e) => `
          <div class="list-row"><span aria-hidden="true" class="row-ico">${TYPE_META[e.type].icon}</span>
            <div class="grow"><div class="title">${esc(entrySummary(e))}</div>
            <div class="muted small">${esc(Core.TYPE_LABEL[e.type])} · ${esc(Core.fmtTime(e.ts))}
            ${e.note ? " · " + esc(e.note) : ""}</div></div></div>`).join("")
          : emptyState("▦", "No entries this day", "Tap + to add a reading for today, or pick another day.")}
        ${dayAll.length > dayEntries.length ? `<p class="muted small">Showing the newest
          ${Core.fmtNum(dayEntries.length)} of ${Core.fmtNum(dayAll.length)} entries this day.
          Use the Log tab to see and delete older entries.</p>` : ""}
      </div>`;
    $("#calPrev").addEventListener("click", () => {
      calCursor = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }; renderCalendar();
    });
    $("#calNext").addEventListener("click", () => {
      calCursor = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }; renderCalendar();
    });
    $$("[data-day]", $("#view-calendar")).forEach((b) => b.addEventListener("click", () => {
      calSelected = b.dataset.day; renderCalendar();
    }));
    bindBanners(document);
  }

  /* ---------- More ---------- */
  function renderMore() {
    const due = Core.medSchedule(state, Core.dateKey(Date.now()), Date.now())
      .filter((s) => s.status === "due" && s.sample !== true).length;
    $("#view-more").innerHTML = `
      ${corruptBanner()}${sampleBanner()}
      <div class="card"><h2>More</h2>
        ${[
          ["meds", "💊", "Medications", state.medications.filter((m) => m.active).length +
            " active" + (due ? " · " + due + " slot(s) due now" : "")],
          ["report", "🖨️", "Report & export",
            "Clinician report (print/PDF), printable file, CSV"],
          ["custom", "✦", "Custom metrics",
            state.customMetrics.length + " defined · your name, unit and range"],
          ["goals", "🎯", "Goals & profile", "Height " + fmtHeight(state.profile.heightCm) +
            " · water " + fmtWater(state.goals.waterMl) + " · " +
            Core.fmtNum(state.goals.steps) + " steps · " +
            Core.fmtNum(state.goals.sleepH, 1) + " h sleep"],
          ["settings", "⚙️", "Settings", (imperial() ? "Imperial" : "Metric") + " units · " +
            (state.settings.reducedMotion ? "reduced motion on" : "animations on")],
          ["backup", "🗄️", "Backup & data", Core.fmtNum(state.entries.length) +
            " entries · local-only · export / import / erase"],
          ["guide", "?", "User guide", "Complete guide, also in GUIDE.md in the project"],
          ["about", "◆", "About & Pro", "FORGE · free features · sponsor path"]
        ].map(([id, ico, title, sub]) => `
          <button type="button" class="menu-item" data-more="${id}">
            <span class="m-ico" aria-hidden="true">${ico}</span>
            <span class="grow">${title}<small>${esc(sub)}</small></span><span aria-hidden="true">›</span>
          </button>`).join("")}
      </div>
      <div class="disclaimer" role="note"><strong>Privacy first.</strong>
        HealthForge has no account, no cloud, and no internet permission. Your health log
        never leaves this phone unless you export a backup yourself.</div>
      <div class="disclaimer" role="note"><strong>Not medical advice.</strong> ${esc(Core.DISCLAIMER)}</div>`;
    $$("[data-more]", $("#view-more")).forEach((b) => b.addEventListener("click", () => {
      ({ meds: openMeds, report: openReport, custom: openCustomMetrics,
         goals: openGoals, settings: openSettings,
         backup: openBackup, guide: openGuide, about: openAbout })[b.dataset.more]();
    }));
  }

  /* ---------- Add-entry forms ---------- */
  function openAddPicker() {
    openSheet("Add a health entry", `
      <div class="quick-grid">${["water", "weight", "sleep", "steps", "heart", "bp", "glucose", "mood"]
        .map((t) => `<button type="button" class="quick" data-add="${t}">
          <span class="q-ico" aria-hidden="true">${TYPE_META[t].icon}</span>${esc(Core.TYPE_LABEL[t])}
        </button>`).join("")}</div>
      ${state.customMetrics.length ? `<h3>Custom metrics</h3>
      <div class="quick-grid">${state.customMetrics.map((m) =>
        `<button type="button" class="quick" data-add-custom="${esc(m.id)}">
          <span class="q-ico" aria-hidden="true">✦</span>${esc(m.name)}</button>`).join("")}</div>` : ""}
      <p class="muted small">Medication slots are marked taken from Today or More → Medications.
        Define your own metrics in More → Custom metrics.</p>`);
    bindCommon($("#sheetBody"));
  }
  const numInput = (id, label, hint, step, value) => `
    <label class="field">${esc(label)}<span class="hint">${esc(hint)}</span>
      <input id="${id}" lang="en" dir="ltr" inputmode="decimal" autocomplete="off"
        step="${step || "any"}" value="${value == null ? "" : esc(value)}"></label>`;
  function dateTimeFields() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    const local = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      "T" + p(d.getHours()) + ":" + p(d.getMinutes());
    return `<label class="field">Date and time
        <span class="hint">Defaults to now. English date format.</span>
        <input id="fWhen" type="datetime-local" lang="en" dir="ltr" value="${local}"></label>
      <label class="field">Note (optional)
        <input id="fNote" lang="en" dir="ltr" maxlength="500" autocomplete="off"
          placeholder="For example: after a walk"></label>`;
  }
  const FIELDS = {
    water: () => numInput("fMl", imperial() ? "Water (fl oz)" : "Water (ml)",
      imperial() ? "1 to 169 fl oz. A glass is about 8 fl oz." : "1 to 5000 ml. A glass is about 250 ml."),
    weight: () => numInput("fKg", imperial() ? "Weight (lb)" : "Weight (kg)",
      (imperial() ? "44 to 882 lb." : "20 to 400 kg.") +
      (state.profile.heightCm ? " BMI uses height " + fmtHeight(state.profile.heightCm) + "."
        : " Set height in More → Goals to see BMI.")),
    sleep: () => numInput("fHours", "Hours slept", "0.1 to 24 hours, for example 7.5.") +
      `<label class="field">Quality (optional)<select id="fQuality" lang="en">
        <option value="">Not rated</option>${[1, 2, 3, 4, 5].map((q) =>
          `<option value="${q}">${q} / 5</option>`).join("")}</select></label>`,
    steps: () => numInput("fCount", "Steps", "0 to 200,000. Manual count; no sensor access.", "1") +
      `<div class="form-grid">${numInput("fMinutes", "Active minutes (optional)", "0 to 1440.", "1")}
        <label class="field">Activity (optional)
          <input id="fActivity" lang="en" dir="ltr" maxlength="60" placeholder="Walk, run, cycle…"></label></div>`,
    heart: () => numInput("fBpm", "Heart rate (bpm)", "25 to 240 beats per minute.", "1"),
    bp: () => `<div class="form-grid">
        ${numInput("fSys", "Systolic (mmHg)", "50 to 300, the top number.", "1")}
        ${numInput("fDia", "Diastolic (mmHg)", "30 to 200, lower than systolic.", "1")}</div>` +
        numInput("fPulse", "Pulse (optional, bpm)", "25 to 240.", "1"),
    glucose: () => numInput("fMgdl", "Glucose (mg/dL)", "20 to 900 mg/dL.", "1") +
      `<label class="field">Context<select id="fContext" lang="en">
        ${["fasting", "before meal", "after meal", "bedtime", "other"].map((c) =>
          `<option value="${c}">${c}</option>`).join("")}</select></label>`,
    mood: () => `<div class="mood-row" id="fMoodRow">${[1, 2, 3, 4, 5].map((s) =>
        `<button type="button" class="mood-btn" data-score="${s}" aria-pressed="false"
           aria-label="Mood ${MOOD_LABELS[s]}">${MOODS[s]}<small>${MOOD_LABELS[s]}</small></button>`).join("")}
      </div><p class="muted small" id="fMoodHint">Choose a mood, then save.</p>`
  };
  function readForm(type) {
    const v = (id) => { const el = $(id); return el ? Core.normalizeDigits(el.value).trim() : ""; };
    const when = v("#fWhen");
    const ts = when ? new Date(when).getTime() : Date.now();
    if (!Number.isFinite(ts)) return { error: "That date and time is not valid." };
    if (ts > Date.now() + Core.FUTURE_TOLERANCE_MS)
      return { error: "That date is in the future. Entries record the past; check the date and save again." };
    const base = { type, ts, note: v("#fNote") };
    const num = (id) => { const s = v(id); return s === "" ? null : Core.strictNum(s); };
    switch (type) {
      case "water": { const n = num("#fMl");
        return { entry: { ...base, ml: n == null ? null : imperial() ? Core.ozToMl(n) : n } }; }
      case "weight": { const n = num("#fKg");
        return { entry: { ...base, kg: n == null ? null : imperial() ? Core.lbToKg(n) : n } }; }
      case "sleep": return { entry: { ...base, hours: num("#fHours"),
        quality: num("#fQuality") } };
      case "steps": return { entry: { ...base, count: num("#fCount"),
        minutes: num("#fMinutes"), activity: v("#fActivity") } };
      case "heart": return { entry: { ...base, bpm: num("#fBpm") } };
      case "bp": return { entry: { ...base, sys: num("#fSys"), dia: num("#fDia"),
        pulse: num("#fPulse") } };
      case "glucose": return { entry: { ...base, mgdl: num("#fMgdl"),
        context: v("#fContext") } };
      case "mood": { const picked = $("#fMoodRow .picked");
        return { entry: { ...base, score: picked ? Number(picked.dataset.score) : null } }; }
      default: {
        if (type.startsWith("custom:")) {
          const cm = state.customMetrics.find((m) => m.id === type.slice(7));
          if (!cm) return { error: "That custom metric no longer exists." };
          return { entry: { type: "custom", ts: base.ts, note: base.note,
            metricId: cm.id, name: cm.name, unit: cm.unit,
            min: cm.min, max: cm.max, value: num("#fCustom") } };
        }
        return { error: "Unknown entry type." };
      }
    }
  }
  function openAddForm(type) {
    const cm = typeof type === "string" && type.startsWith("custom:")
      ? state.customMetrics.find((m) => m.id === type.slice(7)) : null;
    if (!FIELDS[type] && !cm) return openAddPicker();
    const replacing = !$("#sheet").hidden;
    const fieldsHtml = cm
      ? numInput("fCustom", cm.name + " (" + cm.unit + ")",
          "Your range: " + Core.fmtNum(cm.min, 2) + " to " +
          Core.fmtNum(cm.max, 2) + " " + cm.unit + ".")
      : FIELDS[type]();
    openSheet("Add " + (cm ? cm.name : Core.TYPE_LABEL[type].toLowerCase()), `
      <div id="formError"></div>
      <form id="addForm" autocomplete="off" novalidate>
        ${fieldsHtml}${dateTimeFields()}
        <div class="btn-row">
          <button type="button" class="ghost-btn" id="formCancel">Cancel</button>
          <button type="submit" class="primary-btn">Save entry</button>
        </div>
      </form>
      <p class="muted small">Stored only on this phone. ${esc(Core.DISCLAIMER)}</p>`,
      { replace: replacing });
    $$("#fMoodRow .mood-btn").forEach((b) => b.addEventListener("click", () => {
      $$("#fMoodRow .mood-btn").forEach((x) => {
        x.classList.toggle("picked", x === b);
        x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
    }));
    $("#formCancel").addEventListener("click", () => closeSheet());
    $("#addForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const { entry, error } = readForm(type);
      /* Optional fields: an invalid value typed here is a typo to fix,
         not silently omitted (import omits invalid optional fields;
         the form must not). */
      const optionalBad = [["#fMinutes", Core.RANGES.minutes],
        ["#fPulse", Core.RANGES.pulse]].some(([id, range]) => {
          const el = $(id);
          if (!el || Core.normalizeDigits(el.value).trim() === "") return false;
          const n = Core.strictNum(Core.normalizeDigits(el.value).trim());
          return n == null || n < range[0] || n > range[1];
        });
      const normalized = !error && !optionalBad && entry
        ? Core.normalizeEntry(entry) : null;
      if (!normalized) {
        $("#formError").innerHTML = `<div class="error-box" role="alert">
          ${esc(error || "Please check the values and units shown under each field, then save again.")}</div>`;
        return;
      }
      if (!insertEntry(normalized)) {
        $("#formError").innerHTML = `<div class="error-box" role="alert">` +
          esc(CAP_MSG) + `</div>`;
        return;
      }
      const ok = save();
      if (!ok) {
        /* No ghost entry: roll back and keep the form open to retry. */
        state.entries = state.entries.filter((x) => x.id !== normalized.id);
        $("#formError").innerHTML = `<div class="error-box" role="alert">` +
          esc(FULL_MSG) + `</div>`;
        return;
      }
      closeSheet();
      render();
      savedToast(ok, (cm ? cm.name : Core.TYPE_LABEL[type]) + " saved: " + entrySummary(normalized) + ".");
    });
  }

  /* ---------- Medications ---------- */
  function refillText(m) {
    const r = Core.refillStatus(m, Core.dateKey(Date.now()));
    if (!r.tracked) return "supply not tracked";
    return Core.fmtNum(r.supply, r.supply % 1 ? 2 : 0) + " left · about " +
      r.dosesLeft + " doses" +
      (r.refillByKey ? " · refill by about " +
        Core.fmtDate(Core.keyToTs(r.refillByKey)) : "") +
      (r.out ? " · OUT" : r.low ? " · refill soon" : "");
  }
  function openMeds(replace) {
    const schedule = Core.medSchedule(state, Core.dateKey(Date.now()), Date.now());
    const adh = Core.medicationAdherence(state, { now: Date.now() });
    const adhById = new Map(adh.perMed.map((r) => [r.medId, r]));
    openSheet("Medications", `
      <h3>Today's slots</h3>
      ${schedule.length ? schedule.slice(0, 100).map((s) => `
        <div class="list-row"><div class="grow">
          <div class="title">💊 ${esc(s.name)}${s.dose ? " · " + esc(s.dose) : ""}</div>
          <div class="muted small">${esc(s.slot)} · ${s.status}</div></div>
          ${s.taken ? `<span class="badge taken">Taken</span>` :
            `<button type="button" class="gold-btn" data-take="${esc(s.medId)}"
               data-slot="${esc(s.slot)}">Mark taken</button>`}
        </div>`).join("")
        : `<p class="muted">No active medication slots today.</p>`}
      ${schedule.length > 100 ? `<p class="muted small">Showing the first 100 of
        ${schedule.length} slots today.</p>` : ""}
      <h3>Adherence, last 30 days</h3>
      <p class="muted small">${adh.adherencePct == null
        ? "Not enough scheduled slots yet to calculate adherence."
        : Core.fmtNum(adh.adherencePct, 1) + "% taken (" + adh.taken + " of " +
          adh.scheduled + " scheduled slots, " + adh.missed + " missed)."}
        Based on the current schedule and slots already due; past schedule
        edits and pauses are not recorded.${Core.hasSampleData(state)
          ? " Sample medication is excluded from adherence." : ""}</p>
      <h3>Your medications</h3>
      ${state.medications.length ? state.medications.map((m) => {
        const a = adhById.get(m.id);
        return `
        <div class="list-row"><div class="grow">
          <div class="title">${esc(m.name)}${m.dose ? " · " + esc(m.dose) : ""}</div>
          <div class="muted small">${m.times.length ? esc(m.times.join(", ")) : "No times"} ·
            ${m.active ? "active" : "paused"}${m.note ? " · " + esc(m.note) : ""}</div>
          <div class="muted small">Supply: ${esc(refillText(m))}</div>
          <div class="muted small">${a && a.adherencePct != null
            ? "30-day adherence " + Core.fmtNum(a.adherencePct, 1) + "% (" +
              a.taken + "/" + a.scheduled + ", " + a.missed + " missed)"
            : "30-day adherence: not enough data yet"}</div>
          ${a && a.missedSlots.length ? `<div class="muted small">Recent missed:
            ${a.missedSlots.slice(0, 5).map((x) =>
              esc(Core.fmtDate(x.dueTs)) + " " + esc(x.slot)).join(" · ")}</div>` : ""}
          </div>
          <button type="button" class="gold-btn" data-refill="${esc(m.id)}">Refill</button>
          <button type="button" class="ghost-btn" data-toggle-med="${esc(m.id)}">
            ${m.active ? "Pause" : "Resume"}</button>
          <button type="button" class="danger-btn" data-del-med="${esc(m.id)}">Delete</button>
        </div>`; }).join("")
        : emptyState("💊", "No medications yet", "Add one below with its daily times.")}
      <h3>Add a medication</h3>
      <div id="medError"></div>
      <form id="medForm" autocomplete="off" novalidate>
        <label class="field">Name<input id="mName" lang="en" dir="ltr" maxlength="80"
          placeholder="For example: Vitamin D"></label>
        <label class="field">Dose (optional)<input id="mDose" lang="en" dir="ltr" maxlength="60"
          placeholder="For example: 1 tablet, 500 mg"></label>
        <label class="field">Daily times<span class="hint">Comma-separated 24-hour times,
          up to 8, for example 08:00, 20:00.</span>
          <input id="mTimes" lang="en" dir="ltr" inputmode="numeric" placeholder="08:00, 20:00"></label>
        <div class="form-grid">
          <label class="field">Supply on hand (optional)
            <span class="hint">Tablets/units left. Leave empty to not track refill.</span>
            <input id="mSupply" lang="en" dir="ltr" inputmode="decimal" placeholder="30"></label>
          <label class="field">Units per dose
            <span class="hint">For example 1, or 0.5 for half a tablet.</span>
            <input id="mPerDose" lang="en" dir="ltr" inputmode="decimal" value="1"></label>
          <label class="field">Refill reminder at
            <span class="hint">Warn when supply falls to this many units.</span>
            <input id="mThreshold" lang="en" dir="ltr" inputmode="decimal" value="7"></label>
        </div>
        <label class="field">Note (optional)<input id="mNote" lang="en" dir="ltr" maxlength="500"
          placeholder="For example: with food"></label>
        <button type="submit" class="primary-btn wide">Add medication</button>
      </form>
      <div class="disclaimer spaced" role="note"><strong>Reminder limits.</strong>
        Reminders appear inside the app, and as notifications while the app is open if you enable
        them in Settings. This shell cannot guarantee background alarms when the app is closed or
        the phone restarts. Keep a phone alarm for critical medication and follow your
        clinician's instructions.</div>`, { replace: !!replace });
    $$("[data-take]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => {
      markTaken(b.dataset.take, b.dataset.slot);
      openMedsRefresh();
    }));
    $$("[data-toggle-med]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => {
      const med = state.medications.find((m) => m.id === b.dataset.toggleMed);
      if (med) { med.active = !med.active; const ok = save();
        if (!ok) med.active = !med.active;
        savedToast(ok, med.name + (med.active ? " resumed." : " paused."));
        render(); openMedsRefresh(); }
    }));
    $$("[data-del-med]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => {
      if (!confirm("Delete this medication? Past taken entries stay in your log.")) return;
      const prevMeds = state.medications;
      state.medications = state.medications.filter((m) => m.id !== b.dataset.delMed);
      const ok = save();
      if (!ok) state.medications = prevMeds;
      savedToast(ok, "Medication deleted."); render(); openMedsRefresh();
    }));
    $$("[data-refill]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () =>
      openRefill(b.dataset.refill)));
    $("#medForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const times = Core.normalizeDigits($("#mTimes").value)
        .split(/[,\s]+/).map((t) => t.trim()).filter(Boolean)
        .map((t) => { const p = t.split(":"); return p.length === 2
          ? p[0].padStart(2, "0") + ":" + p[1].padStart(2, "0") : t; });
      const numVal = (id) => { const v = Core.normalizeDigits($(id).value).trim();
        return v === "" ? null : Core.strictNum(v); };
      const supply = numVal("#mSupply"), perDose = numVal("#mPerDose"),
        threshold = numVal("#mThreshold");
      const badSupply = (supply != null && (supply < 0 || supply > 100000)) ||
        (perDose != null && (perDose <= 0 || perDose > 100)) ||
        (threshold != null && (threshold < 0 || threshold > 100000)) ||
        ["#mSupply", "#mPerDose", "#mThreshold"].some((id) =>
          Core.normalizeDigits($(id).value).trim() !== "" && numVal(id) == null);
      const med = Core.normalizeMedication({ name: $("#mName").value,
        dose: $("#mDose").value, times, note: $("#mNote").value, active: true,
        supply, unitsPerDose: perDose == null ? 1 : perDose,
        refillThreshold: threshold == null ? 7 : threshold,
        createdAt: Date.now() });
      if (badSupply) {
        $("#medError").innerHTML = `<div class="error-box" role="alert">
          Please check supply (0 to 100,000), units per dose (above 0), and
          the refill reminder level.</div>`;
        return;
      }
      if (!med || (times.length && med.times.length !== new Set(times).size)) {
        $("#medError").innerHTML = `<div class="error-box" role="alert">
          Please add a name and valid 24-hour times such as 08:00, 20:00.</div>`;
        return;
      }
      if (state.medications.length >= Core.LIMITS.medications) {
        $("#medError").innerHTML = `<div class="error-box" role="alert">
          Medication list is full (${Core.LIMITS.medications}). Delete one first.</div>`;
        return;
      }
      state.medications.push(med);
      if (!save()) {
        state.medications = state.medications.filter((m) => m.id !== med.id);
        toast(FULL_MSG); render(); return;
      }
      toast("Medication added: " + med.name + ".");
      render(); openMedsRefresh();
    });
  }
  /* Re-open sheet content in place: replace, never push, history state. */
  function openMedsRefresh() {
    const wasOpen = !$("#sheet").hidden;
    openMeds(wasOpen);
  }

  /* ---------- Refill ---------- */
  function openRefill(medId) {
    const med = state.medications.find((m) => m.id === medId);
    if (!med) return;
    openSheet("Refill " + med.name, `
      <p class="muted">Current supply: ${esc(refillText(med))}.
        Adding a refill increases the tracked supply; marking a dose taken
        decreases it by ${Core.fmtNum(med.unitsPerDose, 2)} unit(s).</p>
      <div id="refillError"></div>
      <form id="refillForm" autocomplete="off" novalidate>
        <label class="field">Units received
          <span class="hint">For example 30 for a pack of 30 tablets.
          Persian and Arabic digits are accepted.</span>
          <input id="rAmount" lang="en" dir="ltr" inputmode="decimal" placeholder="30"></label>
        <label class="field">Or set exact supply (optional)
          <span class="hint">Use after counting what you actually have.
          Leave empty to add the refill above.</span>
          <input id="rExact" lang="en" dir="ltr" inputmode="decimal" placeholder=""></label>
        <div class="btn-row">
          <button type="button" class="ghost-btn" id="refillBack">Back</button>
          <button type="submit" class="primary-btn">Save refill</button>
        </div>
      </form>`, { replace: true });
    $("#refillBack").addEventListener("click", () => openMeds(true));
    $("#refillForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const numVal = (id) => { const v = Core.normalizeDigits($(id).value).trim();
        return v === "" ? null : Core.strictNum(v); };
      const amount = numVal("#rAmount"), exact = numVal("#rExact");
      const bad = (amount == null && exact == null) ||
        (amount != null && (amount <= 0 || amount > 100000)) ||
        (exact != null && (exact < 0 || exact > 100000));
      if (bad) {
        $("#refillError").innerHTML = `<div class="error-box" role="alert">
          Enter units received (above 0) or an exact supply count.</div>`;
        return;
      }
      const prev = med.supply;
      med.supply = exact != null ? exact
        : Math.min(100000, Math.round(((med.supply || 0) + amount) * 100) / 100);
      if (!save()) { med.supply = prev; toast(FULL_MSG); return; }
      toast(med.name + " supply updated: " + refillText(med) + ".");
      render(); openMeds(true);
    });
  }

  /* ---------- Custom metrics ---------- */
  function openCustomMetrics(replace) {
    openSheet("Custom metrics", `
      <p class="muted">Define your own metric with a name, unit and plausible
        range — for example temperature, pain score, or glasses of tea.
        Custom metrics appear in Quick add, Trends, the clinician report
        and CSV export, free and offline like everything else.</p>
      ${state.customMetrics.length ? state.customMetrics.map((m) => `
        <div class="list-row"><div class="grow">
          <div class="title">✦ ${esc(m.name)}</div>
          <div class="muted small">${esc(m.unit)} · range
            ${Core.fmtNum(m.min, 2)} to ${Core.fmtNum(m.max, 2)} ·
            ${Core.fmtNum(state.entries.filter((e) =>
              e.type === "custom" && e.metricId === m.id).length)} entries</div></div>
          <button type="button" class="gold-btn" data-add-custom="${esc(m.id)}">Log</button>
          <button type="button" class="danger-btn" data-del-custom="${esc(m.id)}">Delete</button>
        </div>`).join("")
        : emptyState("✦", "No custom metrics yet", "Add your first one below.")}
      <h3>Add a custom metric</h3>
      <div id="cmError"></div>
      <form id="cmForm" autocomplete="off" novalidate>
        <label class="field">Name<input id="cmName" lang="en" dir="ltr" maxlength="40"
          placeholder="For example: Temperature"></label>
        <label class="field">Unit<input id="cmUnit" lang="en" dir="ltr" maxlength="16"
          placeholder="For example: °C, /10, glasses"></label>
        <div class="form-grid">
          <label class="field">Lowest plausible value
            <input id="cmMin" lang="en" dir="ltr" inputmode="decimal" placeholder="34"></label>
          <label class="field">Highest plausible value
            <input id="cmMax" lang="en" dir="ltr" inputmode="decimal" placeholder="43"></label>
        </div>
        <p class="muted small">The range only catches typos. It is not a
          medical judgement about your readings.</p>
        <button type="submit" class="primary-btn wide">Add custom metric</button>
      </form>`, { replace: !!replace });
    bindCommon($("#sheetBody"));
    $$("[data-del-custom]", $("#sheetBody")).forEach((b) =>
      b.addEventListener("click", () => {
        const cm = state.customMetrics.find((m) => m.id === b.dataset.delCustom);
        if (!cm) return;
        if (!confirm("Delete the " + cm.name + " metric definition? " +
            "Past entries stay in your log, report and CSV with their " +
            "name and unit.")) return;
        const prev = state.customMetrics;
        state.customMetrics = state.customMetrics.filter((m) => m.id !== cm.id);
        if (!save()) { state.customMetrics = prev; toast(FULL_MSG); return; }
        toast(cm.name + " deleted. Past entries were kept.");
        render(); openCustomMetrics(true);
      }));
    $("#cmForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const numVal = (id) => { const v = Core.normalizeDigits($(id).value).trim();
        return v === "" ? null : Core.strictNum(v); };
      const cm = Core.normalizeCustomMetric({ name: $("#cmName").value,
        unit: $("#cmUnit").value, min: numVal("#cmMin"), max: numVal("#cmMax") });
      const fail = (msg) => { $("#cmError").innerHTML =
        `<div class="error-box" role="alert">${esc(msg)}</div>`; };
      if (!cm) return fail("Add a name and unit, and a lowest value below " +
        "the highest value.");
      if (state.customMetrics.some((m) =>
          m.name.toLowerCase() === cm.name.toLowerCase())) {
        return fail("A custom metric with that name already exists.");
      }
      if (state.customMetrics.length >= Core.LIMITS.customMetrics) {
        return fail("Custom metric list is full (" +
          Core.LIMITS.customMetrics + "). Delete one first.");
      }
      state.customMetrics.push(cm);
      if (!save()) {
        state.customMetrics = state.customMetrics.filter((m) => m.id !== cm.id);
        toast(FULL_MSG); return;
      }
      toast("Custom metric added: " + cm.name + ".");
      render(); openCustomMetrics(true);
    });
  }

  /* ---------- Clinician report & CSV export ---------- */
  function saveOutcomeToast(r, okMsg, what) {
    if (r.ok) toast(okMsg);
    else if (r.reason === "timeout")
      toast(what + " could not be confirmed in time, so nothing was " +
        "marked saved. Check the file before relying on it.");
    else if (r.cancelled && r.unconfirmed)
      toast(what + " was cancelled or could not be confirmed, so nothing was marked saved.");
    else if (r.cancelled) toast(what + " was not saved (cancelled).");
    else if (r.busy) toast("Finish the current save first.");
    else if (r.reason === "no-native-save")
      toast(what + " is not available in this Android build, so nothing was saved. Update HealthForge and try again.");
    else if (r.reason === "too-large") toast("This file is too large to save on this device.");
    else if (r.reason === "failed-restored")
      toast(what + " failed; your previous file was restored unchanged.");
    else if (r.reason === "failed-damaged")
      toast(what + " failed and your previous file may have changed. Check it before relying on it.");
    else toast(what + " failed. No new file was saved. Please try again.");
  }
  function openReport() {
    const today = Core.dateKey(Date.now());
    const metricOptions = [
      ...Core.REPORT_METRICS.map((t) => [t, Core.TYPE_LABEL[t]]),
      ["medtaken", "Medication taken"],
      ...state.customMetrics.map((m) => ["custom:" + m.id, "✦ " + m.name]),
      ...[...new Map(state.entries
        .filter((e) => e.type === "custom" &&
          !state.customMetrics.some((m) => m.id === e.metricId))
        .map((e) => [e.metricId, e])).values()]
        .map((e) => ["custom:" + e.metricId, "✦ " + e.name + " (past entries)"])
    ];
    openSheet("Report & export", `
      <p class="muted">A clear summary of your own log to show or send to a
        clinician: chosen metrics, date range, and medication adherence.
        Generated on this phone, offline. It contains health data — share
        it only with people you trust.</p>
      ${Core.hasSampleData(state) ? `<p class="muted"><strong>Sample data is
        excluded</strong> from this report, the CSV export and pattern
        insights.</p>` : ""}
      <div class="chips" role="group" aria-label="Date range presets">
        ${[7, 30, 90, 365].map((d) =>
          `<button type="button" class="chip ${d === 30 ? "active" : ""}"
             data-range-days="${d}">Last ${d} days</button>`).join("")}
      </div>
      <div class="form-grid">
        <label class="field">From<input id="repFrom" type="date" lang="en" dir="ltr"
          value="${Core.addDaysKey(today, -29)}"></label>
        <label class="field">To<input id="repTo" type="date" lang="en" dir="ltr"
          value="${today}"></label>
      </div>
      <h3>Include metrics</h3>
      <div class="check-grid">${metricOptions.map(([id, label]) => `
        <label class="check-item"><input type="checkbox" data-rep-metric="${esc(id)}"
          checked> ${esc(label)}</label>`).join("")}</div>
      <div id="repError"></div>
      <div class="btn-row">
        <button type="button" class="gold-btn" id="repPreviewBtn">Preview report</button>
      </div>
      <div id="repPreview"></div>
      <div class="btn-row">
        <button type="button" class="primary-btn" id="repPrintBtn">Print / Save PDF</button>
        <button type="button" class="ghost-btn" id="repHtmlBtn">Save printable file</button>
        <button type="button" class="ghost-btn" id="repCsvBtn">Export CSV</button>
      </div>
      <p class="muted small">Print / Save PDF opens the system print screen,
        where you can print or save a PDF. The printable file and CSV are
        saved through the system file picker; cancelling saves nothing.
        CSV cells are guarded so notes cannot run as spreadsheet formulas.</p>
      <div class="disclaimer" role="note"><strong>Not medical advice.</strong>
        ${esc(Core.DISCLAIMER)}</div>`);
    const readOpts = () => {
      const fromKey = $("#repFrom").value, toKey = $("#repTo").value;
      const metrics = $$("[data-rep-metric]", $("#sheetBody"))
        .filter((c) => c.checked).map((c) => c.dataset.repMetric);
      const fail = (msg) => { $("#repError").innerHTML =
        `<div class="error-box" role="alert">${esc(msg)}</div>`; return null; };
      if (!Core.keyToTs(fromKey) || !Core.keyToTs(toKey)) {
        return fail("Choose a valid From and To date.");
      }
      if (fromKey > toKey) return fail("The From date is after the To date.");
      const span = Math.round((Core.keyToTs(toKey) - Core.keyToTs(fromKey)) /
        86400000) + 1;
      if (span > Core.LIMITS.reportDays) {
        return fail("Reports cover at most " + Core.LIMITS.reportDays +
          " days. Shorten the range and try again.");
      }
      if (!metrics.length) return fail("Choose at least one metric.");
      $("#repError").innerHTML = "";
      return { fromKey, toKey, metrics, now: Date.now() };
    };
    $$("[data-range-days]", $("#sheetBody")).forEach((b) =>
      b.addEventListener("click", () => {
        $$("[data-range-days]", $("#sheetBody")).forEach((x) =>
          x.classList.toggle("active", x === b));
        const d = Number(b.dataset.rangeDays);
        $("#repTo").value = today;
        $("#repFrom").value = Core.addDaysKey(today, -(d - 1));
      }));
    $("#repPreviewBtn").addEventListener("click", () => {
      const opts = readOpts(); if (!opts) return;
      const report = Core.buildReport(state, opts);
      const num = (v) => v == null ? "—" : Core.fmtNum(v, v % 1 ? 2 : 0);
      $("#repPreview").innerHTML = `
        <h3>${esc(Core.fmtDate(Core.keyToTs(report.fromKey)))} –
          ${esc(Core.fmtDate(Core.keyToTs(report.toKey)))}</h3>
        <div class="table-scroll"><table class="report-table">
          <thead><tr><th>Metric</th><th>Entries</th><th>Average</th>
          <th>Range</th><th>Last</th></tr></thead>
          <tbody>${report.metrics.map((m) => `<tr>
            <td>${esc(m.label)} <span class="muted">(${esc(m.unit)})</span></td>
            <td>${m.entries}</td><td>${num(m.avg)}</td>
            <td>${m.min == null ? "—" : num(m.min) + " – " + num(m.max)}</td>
            <td>${num(m.last)}</td></tr>`).join("")}</tbody></table></div>
        <p class="muted small">${report.adherence.adherencePct == null
          ? "Medication adherence: not enough scheduled slots in this range."
          : "Medication adherence: " +
            Core.fmtNum(report.adherence.adherencePct, 1) + "% taken (" +
            report.adherence.taken + " of " + report.adherence.scheduled +
            " scheduled slots, " + report.adherence.missed + " missed)."}
          Based on the current schedule.</p>
        ${report.sampleExcluded ? `<p class="muted small"><strong>Sample data
          excluded:</strong> ${Core.fmtNum(report.sampleExcluded)} labelled
          sample entries in this range were not included.</p>` : ""}`;
    });
    $("#repPrintBtn").addEventListener("click", () => {
      if (printPending) {
        toast("A print is already in progress. Finish or cancel it first.");
        return;
      }
      const opts = readOpts(); if (!opts) return;
      const report = Core.buildReport(state, opts);
      const area = $("#printReport");
      area.innerHTML = Core.reportHtmlBody(report);
      document.body.classList.add("printing-report");
      const native = window.HealthForgeNative;
      if (native && typeof native.printReport === "function") {
        /* Async bridge (fresh7 N1): the shell reports the real
           outcome via __healthforgePrint. Never block the page
           waiting, and never claim the print screen opened (or
           failed) before the shell actually says so. */
        printPending = true;
        $("#repPrintBtn").disabled = true;
        let confirmed = false;
        window.__healthforgePrint = (outcome) => {
          if (outcome === "started") {
            confirmed = true;
            clearTimeout(printConfirmTimer); printConfirmTimer = 0;
            toast("Opening the system print screen. Choose a printer or Save as PDF.");
          } else if (outcome === "done") {
            window.__healthforgePrint = null;
            endPrint();
          } else { /* failed */
            window.__healthforgePrint = null;
            endPrint();
            toast("The print screen could not be opened. Save the printable file instead.");
          }
        };
        printConfirmTimer = setTimeout(() => {
          /* No confirmation yet is UNKNOWN, not failure: the print
             screen may still appear, and a late 'started'/'done'
             is still honoured above. Say exactly that. */
          if (!confirmed && printPending)
            toast("The print screen has not confirmed yet. If it does not appear, save the printable file instead.");
        }, 15000);
        try {
          native.printReport("HealthForge report " + report.fromKey +
            " to " + report.toKey);
        } catch {
          window.__healthforgePrint = null;
          endPrint();
          toast("The print screen could not be opened. Save the printable file instead.");
        }
        return;
      }
      /* Web: window.print() itself is the dialog; claim nothing
         about the outcome, and clear the report on afterprint. */
      printPending = true;
      const done = () => { window.removeEventListener("afterprint", done); endPrint(); };
      window.addEventListener("afterprint", done);
      try { window.print(); } catch {
        window.removeEventListener("afterprint", done);
        endPrint();
        toast("The print screen could not be opened. Save the printable file instead.");
        return;
      }
      /* Some browsers return from print() only after the dialog and
         never fire afterprint; do not strand the report in the DOM. */
      setTimeout(() => { if (printPending) done(); }, 60000);
    });
    $("#repHtmlBtn").addEventListener("click", () => {
      const opts = readOpts(); if (!opts) return;
      const report = Core.buildReport(state, opts);
      const name = "healthforge-report-" + report.fromKey + "-to-" +
        report.toKey + ".html";
      Core.saveTextFile({ window, document, URL, Blob, setTimeout, clearTimeout },
        name, "text/html", Core.buildReportHtml(report)).then((r) =>
        saveOutcomeToast(r, "Printable report saved. Keep the file private.",
          "Report"));
    });
    $("#repCsvBtn").addEventListener("click", () => {
      const opts = readOpts(); if (!opts) return;
      const csv = Core.buildCsv(state, opts);
      const name = "healthforge-" + csv.fromKey + "-to-" + csv.toKey + ".csv";
      Core.saveTextFile({ window, document, URL, Blob, setTimeout, clearTimeout },
        name, "text/csv", csv.text).then((r) =>
        saveOutcomeToast(r, "CSV exported: " + Core.fmtNum(csv.rows) +
          " rows" + (csv.sampleExcluded ? "; " +
            Core.fmtNum(csv.sampleExcluded) +
            " sample entries excluded" : "") +
          ". Keep the file private.", "CSV export"));
    });
  }

  /* ---------- Goals & profile ---------- */
  function openGoals() {
    const g = state.goals;
    openSheet("Goals & profile", `
      <div id="goalError"></div>
      <form id="goalForm" autocomplete="off" novalidate>
        ${numInput("gHeight", imperial() ? "Height (inches)" : "Height (cm)",
          "Used only for BMI. " + (imperial() ? "31 to 102 in." : "80 to 260 cm.") +
          " Leave empty to skip BMI.",
          "any", state.profile.heightCm == null ? "" :
            imperial() ? Math.round(Core.cmToIn(state.profile.heightCm) * 10) / 10
                       : state.profile.heightCm)}
        <div class="form-grid">
          ${numInput("gWater", imperial() ? "Daily water goal (fl oz)" : "Daily water goal (ml)",
            "A starting point, not a prescription.", "1",
            imperial() ? Math.round(Core.mlToOz(g.waterMl)) : g.waterMl)}
          ${numInput("gSteps", "Daily steps goal", "500 to 100,000.", "1", g.steps)}
          ${numInput("gSleep", "Daily sleep goal (hours)", "3 to 16 hours.", "any", g.sleepH)}
          ${numInput("gWeight", imperial() ? "Target weight (lb, optional)" : "Target weight (kg, optional)",
            "Leave empty for no target.", "any",
            g.weightKg == null ? "" : imperial()
              ? Math.round(Core.kgToLb(g.weightKg) * 10) / 10 : g.weightKg)}
        </div>
        <div class="btn-row">
          <button type="button" class="ghost-btn" id="goalCancel">Cancel</button>
          <button type="submit" class="primary-btn">Save goals</button>
        </div>
      </form>
      <p class="muted small">Defaults are general starting points. Adjust them with professional
        guidance if you have a medical condition.</p>`);
    $("#goalCancel").addEventListener("click", () => closeSheet());
    $("#goalForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      /* Empty means clear/keep; a non-empty typo is an error, never a
         silent clear of height/target or a false "Goals saved." */
      const fields = ["#gHeight", "#gWater", "#gSteps", "#gSleep", "#gWeight"]
        .map((id) => [id, Core.parseNumericField($(id).value)]);
      if (fields.some(([, f]) => f.state === "invalid")) {
        $("#goalError").innerHTML = `<div class="error-box" role="alert">
          One of the values is not a number. Nothing was changed;
          fix it or clear the field, then save again.</div>`;
        return;
      }
      const num = (id) => fields.find(([x]) => x === id)[1].value;
      const heightRaw = num("#gHeight");
      const candidate = Core.normalizeState({ ...state,
        profile: { heightCm: heightRaw == null ? null
          : imperial() ? heightRaw * 2.54 : heightRaw },
        goals: { waterMl: (() => { const n = num("#gWater");
            return n == null ? g.waterMl : imperial() ? Core.ozToMl(n) : n; })(),
          steps: num("#gSteps") ?? g.steps, sleepH: num("#gSleep") ?? g.sleepH,
          weightKg: (() => { const n = num("#gWeight");
            return n == null ? null : imperial() ? Core.lbToKg(n) : n; })() } });
      const badHeight = heightRaw != null && candidate.profile.heightCm == null;
      const badWeight = num("#gWeight") != null && candidate.goals.weightKg == null;
      /* Reject out-of-range goals instead of silently clamping them. */
      const waterRaw = num("#gWater"), stepsRaw = num("#gSteps"), sleepRaw = num("#gSleep");
      const waterMl = waterRaw == null ? null : imperial() ? Core.ozToMl(waterRaw) : waterRaw;
      const badGoals = (waterMl != null && (waterMl < 250 || waterMl > 10000)) ||
        (stepsRaw != null && (stepsRaw < 500 || stepsRaw > 100000)) ||
        (sleepRaw != null && (sleepRaw < 3 || sleepRaw > 16));
      if (badHeight || badWeight || badGoals) {
        $("#goalError").innerHTML = `<div class="error-box" role="alert">
          Please check the ranges: water ${imperial() ? "8 to 338 fl oz" : "250 to 10,000 ml"},
          steps 500 to 100,000, sleep 3 to 16 hours, plus height and target weight.</div>`;
        return;
      }
      const previous = state;
      state = candidate;
      const ok = save();
      if (!ok) { state = previous; toast(FULL_MSG); return; }
      savedToast(ok, "Goals saved."); closeSheet(); render();
    });
  }

  /* ---------- Settings ---------- */
  /* The native shell reports the real permission outcome here
     ("granted" | "denied"); the setting and the checkbox must reflect
     it instead of claiming notifications work when they do not. */
  window.__healthforgeNotifyPermission = (outcome) => {
    const granted = outcome === true || outcome === "granted";
    const status = $("#notifyStatus");
    const box = $("#sNotify");
    if (granted) {
      if (status) status.textContent =
        "System notifications are allowed while the app is open.";
      if (box) closeSheet(); /* save flow complete; denial stays open */
      return;
    }
    if (state.settings.notify) {
      state.settings.notify = false;
      save();
    }
    if (box) box.checked = false;
    if (status) status.textContent =
      "Notification permission was denied, so medication notifications " +
      "are off. In-app due reminders still work.";
    toast("Notification permission denied. In-app reminders still work.");
  };
  function openSettings() {
    const s = state.settings;
    const native = window.HealthForgeNative;
    let initialStatus = "";
    if (native && typeof native.notificationsGranted === "function") {
      try {
        initialStatus = native.notificationsGranted()
          ? "System notifications are allowed while the app is open."
          : "System notification permission is not granted yet. " +
            "Turn notifications on and save to be asked.";
      } catch { initialStatus = ""; }
    } else if ("Notification" in window) {
      initialStatus = Notification.permission === "granted"
        ? "System notifications are allowed while the app is open."
        : Notification.permission === "denied"
          ? "System notifications are blocked by the browser. In-app reminders still work."
          : "System notification permission has not been asked yet.";
    }
    openSheet("Settings", `
      <label class="field">Units<select id="sUnits" lang="en">
        <option value="metric" ${s.units === "metric" ? "selected" : ""}>Metric (kg, ml, cm)</option>
        <option value="imperial" ${s.units === "imperial" ? "selected" : ""}>Imperial (lb, fl oz, in)</option>
      </select><span class="hint">Stored data always uses metric internally; this only changes display and entry.</span></label>
      <div class="switch-row"><div class="grow">Reduced motion
        <small>Turn off animations and chart motion.</small></div>
        <input type="checkbox" id="sMotion" ${s.reducedMotion ? "checked" : ""}
          aria-label="Reduced motion"></div>
      <div class="switch-row"><div class="grow">Medication notifications
        <small>Notify while the app is open when a slot becomes due, where the system allows.
        Background alarms are not guaranteed.</small></div>
        <input type="checkbox" id="sNotify" ${s.notify ? "checked" : ""}
          aria-label="Medication notifications"></div>
      <p class="muted small" id="notifyStatus">${esc(initialStatus)}</p>
      <div class="btn-row"><button type="button" class="primary-btn" id="sSave">Save settings</button></div>`);
    $("#sSave").addEventListener("click", async () => {
      const prevSettings = { ...state.settings };
      const revertSettings = (ok) => {
        if (!ok) { state.settings = prevSettings; applyMotion(); }
        return ok;
      };
      state.settings.units = $("#sUnits").value === "imperial" ? "imperial" : "metric";
      state.settings.reducedMotion = $("#sMotion").checked;
      state.settings.notify = $("#sNotify").checked;
      const wantNotify = state.settings.notify;
      const bridge = window.HealthForgeNative;
      if (wantNotify && bridge && bridge.requestNotifications) {
        /* Keep the sheet open: the shell reports granted/denied through
           __healthforgeNotifyPermission, which updates the checkbox and
           status text to match reality. */
        const status = $("#notifyStatus");
        if (status) status.textContent = "Waiting for system permission…";
        const ok = revertSettings(save());
        applyMotion(); render(); startReminders();
        savedToast(ok, "Settings saved. Checking notification permission…");
        try { bridge.requestNotifications(); }
        catch { window.__healthforgeNotifyPermission("denied"); }
        return;
      }
      if (wantNotify && "Notification" in window &&
          Notification.permission === "default") {
        try { await Notification.requestPermission(); } catch { /* reflected below */ }
      }
      if (wantNotify && "Notification" in window &&
          Notification.permission !== "granted") {
        state.settings.notify = false;
        const box = $("#sNotify"); if (box) box.checked = false;
        const status = $("#notifyStatus");
        if (status) status.textContent =
          "Notification permission was not granted, so medication " +
          "notifications are off. In-app due reminders still work.";
        const ok = revertSettings(save());
        applyMotion(); render(); startReminders();
        savedToast(ok, "Settings saved. Notifications are off because " +
          "permission was not granted; in-app reminders still work.");
        return;
      }
      const ok = revertSettings(save());
      applyMotion(); if (ok) closeSheet(); render(); startReminders();
      savedToast(ok, "Settings saved.");
    });
  }

  /* ---------- Backup & data ---------- */
  function openBackup() {
    const hasSample = Core.hasSampleData(state);
    openSheet("Backup & data", `
      <p>Your data is stored only in this app on this phone.
        ${Core.fmtNum(state.entries.length)} entries,
        ${Core.fmtNum(state.medications.length)} medications and
        ${Core.fmtNum(state.customMetrics.length)} custom metrics.</p>
      <div class="btn-row">
        <button type="button" class="gold-btn" id="exportBtn">Export backup (JSON)</button>
        <button type="button" class="ghost-btn" id="importBtn">Import backup</button>
      </div>
      <p class="muted small">The backup contains your health log in readable JSON. Keep it
        somewhere private. Import replaces all current data after confirmation; invalid
        entries are dropped and files over 16 MB are refused. Export uses the same
        16 MB limit, so an exported backup can always be imported back.</p>
      <h3>Sample data</h3>
      <p class="muted small">${hasSample
        ? "Labelled sample data is loaded. Removing it deletes only the sample " +
          "entries and sample medication; your own data, profile, goals and " +
          "settings are kept."
        : "Add 30 days of labelled sample data to explore charts. It is added " +
          "alongside your own data and never replaces your profile, goals or settings."}</p>
      <div class="btn-row">${hasSample
        ? `<button type="button" class="ghost-btn" id="removeSampleBtn">
             Remove sample data</button>`
        : `<button type="button" class="ghost-btn" id="sampleBtn2">
             Add 30 days of sample data</button>`}</div>
      <h3>Danger zone</h3>
      <div class="btn-row"><button type="button" class="danger-btn" id="eraseBtn">
        Erase all data on this phone</button></div>
      <p class="muted small">Erasing cannot be undone. Export a backup first if you may want
        this log later.</p>`);
    $("#exportBtn").addEventListener("click", () => {
      const name = "healthforge-backup-" + Core.dateKey(Date.now()) + ".json";
      const report = Core.exportBackupReport(state);
      /* Pre-export checks, before any save starts: refuse a backup that
         could not be imported back, and name anything normalization
         would drop so it is never silently left out. */
      if (report.tooLarge) {
        toast("Export refused: this backup would be larger than the 16 MB " +
          "import limit, so HealthForge could not import it back. " +
          "Remove old entries or shorten long notes, then export again.");
        return;
      }
      const dropped = report.droppedEntries + report.droppedMedications +
        (report.droppedCustomMetrics || 0);
      if (dropped && !confirm("Export " + Core.fmtNum(report.entries) +
          " entries, " + Core.fmtNum(report.medications) + " medications and " +
          Core.fmtNum(report.customMetrics) + " custom metrics? " +
          Core.fmtNum(report.droppedEntries) + " entries, " +
          Core.fmtNum(report.droppedMedications) + " medications and " +
          Core.fmtNum(report.droppedCustomMetrics || 0) +
          " custom metrics are invalid or over the limit and would NOT be " +
          "included in this backup.")) return;
      /* Real platform save path; a native failure never falls through
         to a blob download (saves nothing in Android WebView) with a
         false success toast. */
      Core.saveTextFile({ window, document, URL, Blob, setTimeout, clearTimeout },
        name, "application/json", report.text).then((r) => {
        if (r.ok)
          toast("Backup exported: " + Core.fmtNum(report.entries) + " entries, " +
            Core.fmtNum(report.medications) + " medications" +
            (dropped ? "; " + Core.fmtNum(dropped) +
              " invalid or over-limit rows were not included" : "") +
            ". Keep the file private.");
        else if (r.reason === "timeout")
          toast("Export could not be confirmed in time, so nothing was " +
            "marked saved. Check the file before relying on it.");
        else if (r.cancelled && r.unconfirmed)
          toast("Backup was cancelled or could not be confirmed, so nothing was marked saved.");
        else if (r.cancelled) toast("Backup was not saved (cancelled).");
        else if (r.busy) toast("Finish the current save first.");
        else if (r.reason === "no-native-save")
          toast("Export is not available in this Android build, so nothing was saved. Update HealthForge and try again.");
        else if (r.reason === "too-large") toast("This backup is too large to save on this device.");
        else if (r.reason === "failed-restored")
          toast("Export failed; your previous file was restored unchanged.");
        else if (r.reason === "failed-damaged")
          toast("Export failed and your previous file may have changed. Check it before relying on it.");
        else toast("Export failed. No new file was saved. Please try again.");
      });
    });
    $("#importBtn").addEventListener("click", () => $("#importFile").click());
    const sampleBtn = $("#sampleBtn2");
    if (sampleBtn) sampleBtn.addEventListener("click", () => {
      if (loadSampleData()) { closeSheet(); render(); }
    });
    const removeSampleBtn = $("#removeSampleBtn");
    if (removeSampleBtn) removeSampleBtn.addEventListener("click", () => {
      if (removeSampleData()) { closeSheet(); render(); }
    });
    $("#eraseBtn").addEventListener("click", () => {
      if (!confirm("Erase ALL HealthForge data on this phone?")) return;
      if (!confirm("This cannot be undone. Erase everything now?")) return;
      const previous = state;
      state = Core.defaultState();
      let erased = save();
      try {
        /* The preserved unreadable copy holds health data too:
           Erase all must remove it, not leave it behind. */
        localStorage.removeItem(KEY + ".corrupt");
        if (localStorage.getItem(KEY + ".corrupt") !== null) erased = false;
      } catch { erased = false; }
      if (!erased) { state = previous; save(); toast(FULL_MSG); return; }
      corruptRaw = null; clearCorruptBanners();
      toast("All data erased."); closeSheet(); render();
    });
  }
  /* Shell reports via window.__healthforgeSaved, installed per-export
     by Core.saveTextFile with an identity-checked settle. */
  $("#importFile").addEventListener("change", async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    /* file.size pre-check before reading: never load an oversize file
       into memory just to refuse it afterwards. */
    if (!Number.isFinite(file.size) || file.size > Core.LIMITS.importBytes) {
      toast("Backup refused: larger than 16 MB.");
      return;
    }
    let text;
    try { text = await file.text(); }
    catch { toast("Could not read that file."); return; }
    const result = Core.parseBackup(text);
    if (!result.ok) { toast("Import failed: " + result.error); return; }
    if (!confirm("Replace all current data with this backup? " +
        result.state.entries.length + " entries, " +
        result.state.medications.length + " medications" +
        (result.dropped ? ", " + result.dropped + " invalid entries dropped" : "") +
        (result.droppedMeds ? ", " + result.droppedMeds + " invalid medications dropped" : "") +
        (result.droppedCustomMetrics ? ", " + result.droppedCustomMetrics +
          " invalid custom metrics dropped" : "") +
        ".")) return;
    const previous = state;
    state = result.state;
    if (!save()) {
      /* A backup can exceed on-device storage quota even under the 16 MB
         import limit; never claim an import that will vanish on restart. */
      state = previous;
      toast("Import refused: this backup is too large for on-device storage. " +
        "Your current data was kept.");
      return;
    }
    try { localStorage.removeItem(KEY + ".corrupt"); corruptRaw = null; clearCorruptBanners(); }
    catch { /* kept copy remains; banner stays */ }
    closeSheet(); render();
    toast("Backup imported: " + Core.fmtNum(result.state.entries.length) +
      " entries, " + Core.fmtNum(result.state.medications.length) +
      " medications" +
      (result.dropped || result.droppedMeds || result.droppedCustomMetrics
        ? "; " + Core.fmtNum(result.dropped) + " entries, " +
          Core.fmtNum(result.droppedMeds) + " medications and " +
          Core.fmtNum(result.droppedCustomMetrics || 0) +
          " custom metrics were dropped as invalid"
        : "") + ".");
  });

  /* ---------- Guide & About ---------- */
  function openGuide() {
    openSheet("User guide", Guide.map((sec) =>
      `<div class="guide-sec"><h3>${esc(sec.title)}</h3>
       ${sec.body.map((p) => `<p>${esc(p)}</p>`).join("")}</div>`).join(""));
  }
  function openAbout() {
    openSheet("About & Pro", `
      <div class="about-head">
        <img src="icon-192.png" alt="HealthForge icon" width="96" height="96"
          class="about-icon">
        <h3 class="about-name">HealthForge</h3>
        <p class="muted flush">FORGE family · Android</p>
      </div>
      <h3>Free in this release</h3>
      ${Core.FEATURES.map((f) => `<div class="list-row"><span aria-hidden="true">◆</span>
        <div class="grow">${esc(f.label)}</div><span class="badge">Free</span></div>`).join("")}
      <h3>Pro & sponsor</h3>
      <p>A Pro tier is planned architecture only. No Pro checkout is configured in
        this build, so HealthForge will never ask for payment details here. Every
        tracking feature above stays free and complete. To support A.R.J, tap the coffee icon — it opens the official donate page.</p>
      <div class="disclaimer" role="note"><strong>Not medical advice.</strong> ${esc(Core.DISCLAIMER)}</div>
      <p class="muted small">Copyright (c) A.R.J. All rights reserved. Proprietary A.R.J
        license; see LICENSE in the project. Your data stays on this phone: no account,
        no cloud, no internet permission.</p>`);
  }

  /* ---------- Medication reminders (in-app; no zombie timers) ---------- */
  function checkReminders() {
    const schedule = Core.medSchedule(state, Core.dateKey(Date.now()), Date.now());
    for (const s of schedule) {
      const id = Core.dateKey(Date.now()) + "@" + s.medId + "@" + s.slot;
      if (s.status === "due" && s.sample !== true && !notifiedSlots.has(id)) {
        notifiedSlots.add(id);
        if (state.settings.notify && !document.hidden) {
          const title = "HealthForge medication due";
          const body = s.name + (s.dose ? " · " + s.dose : "") + " (" + s.slot + ")";
          try {
            if (window.HealthForgeNative && window.HealthForgeNative.notify) {
              window.HealthForgeNative.notify(title, body);
            } else if ("Notification" in window && Notification.permission === "granted") {
              new Notification(title, { body });
            }
          } catch { /* in-app badge remains the source of truth */ }
        }
        if (tab === "today" || tab === "more") render();
      }
    }
  }
  function startReminders() {
    stopReminders();
    checkReminders();
    reminderTimer = setInterval(checkReminders, 60000);
  }
  function stopReminders() {
    if (reminderTimer) { clearInterval(reminderTimer); reminderTimer = 0; }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { stopReminders(); cancelChart(); }
    else { startReminders(); render(); }
  });
  window.addEventListener("pagehide", () => { stopReminders(); cancelChart(); });
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (tab === "trends") renderTrends(); }, 150);
  });

  /* ---------- init ---------- */
  applyMotion();
  const initial = (location.hash || "#today").slice(1);
  showTab(TITLES[initial] ? initial : "today", false);
  history.replaceState({ tab }, "", "#" + tab);
  startReminders();

  /* ---- Back law (2026-12-17) ----
     Root Back asks Stay/Exit; internal Back is immediate unless a form
     has unsaved edits or an operation is running, then it asks
     Discard/Keep editing. The Android shell calls window.__arjBack()
     before any WebView history step and only falls back to history when
     this returns "back". Exit goes through the native bridge so the
     activity finishes cleanly (no orphaned workers). */
  (function () {
    var CFG = { app: "HealthForge",
      layerSel: "#sheet",
      layerOpen: function () { return !document.getElementById("sheet").hidden || document.getElementById("drawer").classList.contains("open"); },
      closeLayer: function () {
        if (!document.getElementById("sheet").hidden) closeSheet();
        else closeDrawer();
      },
      nonRoot: function () { return tab !== "today"; },
      nonRootViaHistory: true };
    var initial = new WeakMap(), dirty = new Set(), dialog = null;
    function excluded(el) {
      if (!el || !el.matches || !el.matches("input,textarea,select")) return true;
      var t = (el.type || "").toLowerCase();
      if (["search","file","hidden","range","color","button","submit","reset"].indexOf(t) >= 0) return true;
      if (/search/i.test(el.id || "") || /search/i.test(el.className || "")) return true;
      if (CFG.exclude && el.closest(CFG.exclude)) return true;
      return false;
    }
    function val(el) {
      return (el.type === "checkbox" || el.type === "radio") ? String(el.checked) : String(el.value);
    }
    document.addEventListener("focusin", function (e) {
      if (!excluded(e.target) && !initial.has(e.target)) initial.set(e.target, val(e.target));
    }, true);
    function track(e) {
      var el = e.target;
      if (excluded(el)) return;
      if (!initial.has(el)) initial.set(el, el.defaultValue !== undefined && el.type !== "checkbox" && el.type !== "radio" && el.tagName !== "SELECT" ? String(el.defaultValue) : val(el));
      if (val(el) !== initial.get(el)) dirty.add(el); else dirty.delete(el);
    }
    document.addEventListener("input", track, true);
    document.addEventListener("change", track, true);
    function dirtyEls() {
      var out = [];
      dirty.forEach(function (el) {
        if (el.isConnected && val(el) !== initial.get(el) && el.getClientRects().length) out.push(el);
      });
      return out;
    }
    function inLayer(el) { return !!(CFG.layerSel && el.closest(CFG.layerSel)); }
    function closeDialog() { if (dialog) { dialog.remove(); dialog = null; } }
    function showDialog(title, message, stayLabel, actLabel, onAct) {
      closeDialog();
      var wrap = document.createElement("div");
      wrap.className = "arj-back-dialog";
      wrap.setAttribute("role", "alertdialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("aria-label", title);
      wrap.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(5,5,8,.72);box-sizing:border-box";
      var card = document.createElement("div");
      card.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;background:linear-gradient(160deg,#17171d,#0b0b0f);border:1px solid rgba(212,175,55,.55);border-radius:18px;padding:22px;color:#f5f0e6;box-shadow:0 24px 60px rgba(0,0,0,.6);font:inherit";
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.25rem;color:#e8c766";
      var p = document.createElement("p");
      p.textContent = message;
      p.style.cssText = "margin:0 0 20px;line-height:1.5;color:#e9e4d8";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap";
      var stay = document.createElement("button");
      stay.type = "button"; stay.textContent = stayLabel;
      stay.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:1px solid rgba(212,175,55,.7);background:#101014;color:#e8c766;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      var act = document.createElement("button");
      act.type = "button"; act.textContent = actLabel;
      act.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:0;background:linear-gradient(145deg,#e0202e,#8f0f1a);color:#fff;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      stay.addEventListener("click", closeDialog);
      act.addEventListener("click", function () { closeDialog(); onAct(); });
      wrap.addEventListener("click", function (e) { if (e.target === wrap) closeDialog(); });
      row.append(stay, act); card.append(h, p, row); wrap.append(card);
      document.body.append(wrap); dialog = wrap;
      stay.focus();
    }
    function exitApp() {
      var names = ["ChatForgeNative","NoteForgeNative","TaskForgeNative","HealthForgeNative","ArjoNativeSave","ArjNative"];
      for (var i = 0; i < names.length; i++) {
        var b = window[names[i]];
        if (b && typeof b.exitApp === "function") { b.exitApp(); return; }
      }
    }
    function rootExit() {
      var warn = CFG.rootWarn ? CFG.rootWarn() : null;
      var outside = dirtyEls().filter(function (el) { return !inLayer(el); });
      var msg = warn || (outside.length
        ? "You have unsaved text on this screen. Exit " + CFG.app + " and lose it, or stay?"
        : "Exit " + CFG.app + "?");
      showDialog("Exit " + CFG.app + "?", msg, "Stay", "Exit", exitApp);
      return "handled";
    }
    function discardPrompt() {
      showDialog("Discard unsaved changes?",
        "This form has unsaved changes. Discard them and go back, or keep editing?",
        "Keep editing", "Discard", function () {
          dirtyEls().forEach(function (el) { dirty.delete(el); });
          CFG.closeLayer();
        });
      return "handled";
    }
    window.__arjRootExit = rootExit;
    window.__arjBack = function () {
      if (dialog) { closeDialog(); return "handled"; }
      var layerDirty = dirtyEls().filter(inLayer);
      if (CFG.layerOpen() && layerDirty.length) return discardPrompt();
      if (CFG.layerOpen()) {
        if (CFG.viaHistory && CFG.viaHistory()) return "back";
        CFG.closeLayer(); return "handled";
      }
      if (CFG.nonRoot && CFG.nonRoot()) {
        if (CFG.nonRootViaHistory) return "back";
        CFG.goRoot(); return "handled";
      }
      return rootExit();
    };
    /* Same guard for the sheet/modal close controls and Escape: closing
       a dirty form must not silently discard it either. */
    document.addEventListener("click", function (e) {
      if (dialog || !CFG.layerOpen()) return;
      var t = e.target.closest("[data-close],[data-close-sheet],#sheetClose,#modalClose,.sheet-scrim,#modalScrim,#sheetScrim,[aria-label='Close'],[aria-label='Close dialog']");
      if (t && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (dialog) { e.preventDefault(); e.stopPropagation(); closeDialog(); return; }
      if (CFG.layerOpen() && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
  })();
})();
