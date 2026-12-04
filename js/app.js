(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const app = $("#app");
  const APP_VERSION = "170"; // keep in step with ?v= in index.html and VERSION in sw.js
  // Feedback is e-mailed via FormSubmit (formsubmit.co). After activation the address can be
  // replaced by the random alias FormSubmit sends. Leave empty to hide the feedback form.
  const FEEDBACK_TO = "johnyaj.sap@gmail.com";
  // Ko-fi page name (ko-fi.com/<name>). Leave empty to hide the support buttons.
  const KOFI = "annaos";
  const kofiBtn = (cls = "btn ghost sm") => KOFI
    ? `<a class="${cls} kofi coffee-tip" data-tip="☕ Buy me a coffee!" title="Buy me a coffee on Ko-fi" href="https://ko-fi.com/${encodeURIComponent(KOFI)}" target="_blank" rel="noopener"><span class="cup" aria-hidden="true"><i></i><i></i><i></i>☕</span> Støt DanskKlar</a>` : "";

  // ---------- Storage ----------
  const KEY = "pd2-trainer-v1";
  const today = () => new Date().toISOString().slice(0, 10);
  const blank = () => ({ exam: "pd2", xp: 0, xpDay: { date: today(), xp: 0 }, streak: 0, lastDay: null, badges: [], reading: {}, writing: {}, speaking: { sessions: 0, seconds: 0, done: {} }, words: { best: 0 }, games: { best: {}, played: {} }, vocab: { b: {}, h: {}, dir: "da", say: false }, grammar: {}, mistakes: { reading: {}, grammar: {} }, exams: [], plan: { date: "" }, today: { date: "" } });
  // Fills in what older saves (or a file / the cloud) may be missing.
  function fixState(x) {
    const s = Object.assign(blank(), x);
    if (!PD2.EXAMS[s.exam]) s.exam = "pd2";
    s.games = Object.assign({ best: {}, played: {} }, s.games); // older saves
    s.vocab = Object.assign({ b: {}, h: {}, dir: "da", say: false }, s.vocab);
    s.grammar = s.grammar || {};
    s.mistakes = Object.assign({ reading: {}, grammar: {} }, s.mistakes);
    s.exams = s.exams || [];
    s.plan = Object.assign({ date: "" }, s.plan);
    s.today = s.today || { date: "" };
    s.words = s.words || { best: 0 };
    if (s.words.best !== undefined && s.words.pd2 === undefined) s.words.pd2 = s.words.best; // older saves
    return s;
  }
  let S = blank();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) S = JSON.parse(raw);
  } catch (e) { /* storage blocked: progress lives in memory only */ }
  S = fixState(S);
  const EX = () => PD2.EXAMS[S.exam];
  // Find an item by id in the current exam, or switch to the exam that has it (e.g. a shared link).
  function findItem(list, id) {
    const here = (EX()[list] || []).find(x => x.id === id);
    if (here) return here;
    for (const k of Object.keys(PD2.EXAMS)) {
      const it = (PD2.EXAMS[k][list] || []).find(x => x.id === id);
      if (it) { S.exam = k; save(); renderStats(); return it; }
    }
    return null;
  }
  const META = () => PD2.EXAM_META[S.exam];
  const wordBest = () => (S.words[S.exam] || 0);
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
    try { cloudChanged(); } catch (e) { /* cloud sync not ready yet */ }
  };

  // ---------- Merge two saves (two devices: the cloud or a backup file) ----------
  // Nothing is lost: scores and counters keep the highest value, lists are joined, saved words are
  // joined by word (the newest edit wins, deleted words stay deleted), dates keep the latest.
  // a = this device, b = the other one.
  const isDay = v => typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v);
  const clone = v => (v == null || typeof v !== "object" ? v : JSON.parse(JSON.stringify(v)));
  function mergeVal(x, y) {
    if (x === undefined || x === null) return clone(y);
    if (y === undefined || y === null) return clone(x);
    if (Array.isArray(x) && Array.isArray(y)) {
      const seen = new Set(), out = [];
      for (const v of x.concat(y)) { const k = typeof v === "object" ? JSON.stringify(v) : String(v); if (!seen.has(k)) { seen.add(k); out.push(clone(v)); } }
      return out;
    }
    if (typeof x === "object" && typeof y === "object" && !Array.isArray(x) && !Array.isArray(y)) {
      const o = {};
      for (const k of new Set(Object.keys(x).concat(Object.keys(y)))) o[k] = mergeVal(x[k], y[k]);
      return o;
    }
    if (typeof x === "number" && typeof y === "number") return Math.max(x, y);
    if (typeof x === "boolean" && typeof y === "boolean") return x || y;
    if (typeof x === "string" && typeof y === "string") return isDay(x) && isDay(y) ? (x > y ? x : y) : (y.length > x.length ? y : x);
    return clone(x);
  }
  function mergeWords(A, B, tombs) {
    const map = new Map(), stamp = w => w.u || w.t || Date.parse(w.d || "") || 0;
    for (const w of (A || []).concat(B || [])) {
      if (!w || !w.da) continue;
      const k = w.da.toLowerCase(), o = map.get(k);
      if (!o) { map.set(k, clone(w)); continue; }
      const [nw, old] = stamp(w) > stamp(o) ? [clone(w), o] : [o, w];
      for (const f of Object.keys(old)) if (nw[f] === undefined || nw[f] === "") nw[f] = old[f];
      nw.ok = Math.max(o.ok || 0, w.ok || 0) || undefined; nw.bad = Math.max(o.bad || 0, w.bad || 0) || undefined;
      nw.t = Math.min(o.t || Infinity, w.t || Infinity); if (nw.t === Infinity) delete nw.t;
      map.set(k, nw);
    }
    return [...map.entries()].filter(([k, w]) => !(tombs[k] && tombs[k] >= (w.u || w.t || 0)))
      .map(([, w]) => w).sort((a, b) => (b.t || Date.parse(b.d || "") || 0) - (a.t || Date.parse(a.d || "") || 0));
  }
  function mergeState(a, b) {
    a = fixState(a); b = fixState(b);
    const m = mergeVal(a, b);
    m.exam = a.exam;
    m.plan = a.plan && a.plan.date ? clone(a.plan) : clone(b.plan);
    m.vocab.dir = a.vocab.dir; m.vocab.say = a.vocab.say;
    const da = a.lastDay || "", db = b.lastDay || "";
    m.lastDay = (da > db ? da : db) || null;
    m.streak = da === db ? Math.max(a.streak || 0, b.streak || 0) : (da > db ? a.streak : b.streak) || 0;
    const xa = a.xpDay || {}, xb = b.xpDay || {};
    m.xpDay = xa.date === xb.date ? { date: xa.date, xp: Math.max(xa.xp || 0, xb.xp || 0) } : clone((xa.date || "") > (xb.date || "") ? xa : xb);
    // Games where a lower score is better (fewest moves / tries).
    for (const k of Object.keys(m.games.best)) {
      const g = typeof gameInfo === "function" && gameInfo(k.split(":")[0]), va = a.games.best[k], vb = b.games.best[k];
      if (g && g.lower && va !== undefined && vb !== undefined) m.games.best[k] = Math.min(va, vb);
    }
    const tombs = {}, cut = Date.now() - 180 * 864e5;
    [a.nbDel, b.nbDel].forEach(t => Object.entries(t || {}).forEach(([k, v]) => { if (v > cut) tombs[k] = Math.max(tombs[k] || 0, v); }));
    m.nbDel = tombs;
    m.notebook = mergeWords(a.notebook, b.notebook, tombs);
    return m;
  }

  // ---------- Helpers ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const norm = s => String(s).toLowerCase().replace(/[.,!?"'’”“\-–]/g, " ").replace(/\s+/g, " ").trim();
  const countWords = t => (t.trim().match(/[A-Za-zÆØÅæøåÄÖÜäöüé0-9]+(?:[-'][A-Za-zÆØÅæøå0-9]+)*/g) || []).length;

  // Paragraphs, **bold**, and [[n]] gap markers.
  function fmtText(text, gap) {
    return text.split(/\n\s*\n/).map(p => {
      let h = esc(p).replace(/\n/g, "<br>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/\[\[(\d+)\]\]/g, (_, n) => gap ? gap(+n) : "____");
      return `<p>${h}</p>`;
    }).join("");
  }

  // ---------- Gamification ----------
  const LEVELS = ["Nybegynder", "Øvede", "Ordsamler", "Sætningsbygger", "Læsehest", "Skrivekarl", "Snakkemester", "Danskekspert", "Prøveklar", "Dansk legende"];
  const XP_PER_LEVEL = 150;
  const level = () => Math.floor(S.xp / XP_PER_LEVEL) + 1;
  const levelName = l => LEVELS[Math.min(l - 1, LEVELS.length - 1)];
  const DAILY_GOAL = 60;

  const BADGES = [
    { id: "first_read", ico: "📖", name: "Første læsning" },
    { id: "perfect", ico: "💯", name: "Fejlfri" },
    { id: "exam2020", ico: "🏛️", name: "Alle rigtige læseprøver" },
    { id: "first_write", ico: "✍️", name: "Første tekst" },
    { id: "wordsmith", ico: "🖋️", name: "Ordsmed (150+ ord)" },
    { id: "first_speak", ico: "🎤", name: "Første tale" },
    { id: "dialog", ico: "💬", name: "Samtalepartner" },
    { id: "allround", ico: "🌈", name: "Alsidig" },
    { id: "hunter", ico: "⚡", name: "Ordjæger (15+)" },
    { id: "streak3", ico: "🔥", name: "3 dage i træk" },
    { id: "streak7", ico: "🚀", name: "7 dage i træk" },
    { id: "level5", ico: "👑", name: "Niveau 5" },
    { id: "gamer", ico: "🎮", name: "Spilleglad (5 spil)" },
    { id: "ordle", ico: "🔤", name: "Ordle-mester" },
    { id: "builder", ico: "🧩", name: "Ordstilling uden fejl" },
    { id: "template", ico: "📋", name: "Skabelon udenad" },
    { id: "vocab100", ico: "📚", name: "100 ord lært" },
    { id: "vocab1000", ico: "🎓", name: "1.000 ord lært" },
    { id: "grammar", ico: "📐", name: "Alle grammatiklektioner" }
  ];

  function touchDay() {
    const d = today();
    if (S.xpDay.date !== d) S.xpDay = { date: d, xp: 0 };
    if (S.lastDay === d) return;
    const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    S.streak = S.lastDay === y ? S.streak + 1 : 1;
    S.lastDay = d;
    if (S.streak >= 3) award("streak3");
    if (S.streak >= 7) award("streak7");
  }

  // What was practised today (used by the study plan).
  function bump(kind) {
    const d = today();
    if (S.today.date !== d) S.today = { date: d };
    S.today[kind] = (S.today[kind] || 0) + 1;
    save();
  }
  const todayCount = kind => (S.today.date === today() ? S.today[kind] || 0 : 0);

  function addXP(n, why) {
    if (n <= 0) return;
    touchDay();
    const before = level();
    S.xp += n;
    S.xpDay.xp += n;
    S.xpLog = S.xpLog || {};
    S.xpLog[today()] = (S.xpLog[today()] || 0) + n;
    const keys = Object.keys(S.xpLog).sort(); if (keys.length > 120) keys.slice(0, keys.length - 120).forEach(k => delete S.xpLog[k]);
    toast(`+${n} XP${why ? " · " + why : ""}`);
    if (level() > before) {
      toast(`🎉 Niveau ${level()}: ${levelName(level())}!`, true);
      confetti();
    }
    if (level() >= 5) award("level5");
    const r = Object.keys(S.reading).length, w = Object.keys(S.writing).some(k => S.writing[k].best), s = S.speaking.sessions;
    if (r && w && s) award("allround");
    save();
    renderStats();
  }

  function award(id) {
    if (S.badges.includes(id)) return;
    S.badges.push(id);
    const b = BADGES.find(x => x.id === id);
    toast(`${b.ico} Nyt badge: ${b.name}`, true);
    confetti();
    save();
  }

  function toast(msg, gold) {
    const t = document.createElement("div");
    t.className = "toast" + (gold ? " gold" : "");
    t.textContent = msg;
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), 3100);
  }

  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const c = $("#confetti"), ctx = c.getContext("2d");
    c.width = innerWidth; c.height = innerHeight;
    const colors = ["#c8102e", "#ffffff", "#fbbf24", "#2563eb", "#059669", "#7c3aed"];
    const ps = Array.from({ length: 140 }, () => ({
      x: c.width / 2 + (Math.random() - .5) * 200, y: c.height * .35,
      vx: (Math.random() - .5) * 14, vy: Math.random() * -12 - 4,
      s: Math.random() * 7 + 4, r: Math.random() * 6, vr: (Math.random() - .5) * .3, col: colors[Math.floor(Math.random() * colors.length)]
    }));
    let f = 0;
    (function tick() {
      ctx.clearRect(0, 0, c.width, c.height);
      ps.forEach(p => {
        p.x += p.vx; p.y += p.vy; p.vy += .35; p.vx *= .99; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col;
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
      });
      if (++f < 150) requestAnimationFrame(tick); else ctx.clearRect(0, 0, c.width, c.height);
    })();
  }

  function examButtons() {
    return Object.keys(PD2.EXAMS).sort().map(k => {
      const m = PD2.EXAM_META[k];
      return `<button type="button" data-exam="${k}" aria-pressed="${k === S.exam}" title="${esc(m.full)} (niveau ${m.cefr})">${m.name}</button>`;
    }).join("");
  }
  function setExam(k) {
    if (!PD2.EXAMS[k] || k === S.exam) return;
    S.exam = k; save();
    toast(`Du træner nu ${PD2.EXAM_META[k].full} (${PD2.EXAM_META[k].cefr})`);
    // An item from the old exam does not exist in the new one, so go up to its list.
    const parts = (location.hash.replace(/^#\/?/, "") || "").split("/");
    const target = parts[0] && parts.length > 1 ? "#/" + parts[0] : null;
    renderStats();
    if (target && target !== location.hash) location.hash = target; else route();
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-exam]");
    if (b) setExam(b.dataset.exam);
  });

  function renderStats() {
    $("#topstats").innerHTML = `
      <span class="examsw" role="group" aria-label="Vælg prøve">${examButtons()}</span>
      <span class="pill" title="Dage i træk">🔥 ${S.streak}</span>
      <span class="pill" title="Niveau ${level()}">⭐ ${S.xp} XP</span>
      ${KOFI ? `<a class="pill kofi-pill coffee-tip" data-tip="☕ Buy me a coffee!" href="https://ko-fi.com/${encodeURIComponent(KOFI)}" target="_blank" rel="noopener" title="Buy me a coffee on Ko-fi" aria-label="Støt DanskKlar på Ko-fi"><span class="cup" aria-hidden="true"><i></i><i></i><i></i>☕</span><span class="kofi-txt"> Støt</span></a>` : ""}
      <button class="pill settings-pill" id="setBtn" data-settings aria-haspopup="menu" aria-expanded="false" title="Indstillinger · tema, hjælp">⚙️<span class="set-txt"> Indstillinger</span></button>`;
  }
  // The settings entries, used by the ⚙️ menu and by the #/settings page.
  function settingsItems() {
    const item = (href, ico, label, extra = "") => `<a role="menuitem" class="set-item" href="${href}" ${extra}><span class="set-ico">${ico}</span><span>${label}</span></a>`;
    return `
      ${FB ? `<div class="set-sec">Konto</div>
      <a role="menuitem" class="set-item" href="#/konto"><span class="set-ico">☁️</span><span>${cloud.user ? `Synkroniseret <span class="small muted">· ${esc(cloud.user.email || "din konto")}</span>` : "Log ind og synkroniser <span class=\"small muted\">· valgfrit</span>"}</span></a>` : ""}
      <div class="set-sec">Udseende</div>
      <button role="menuitem" class="set-item" data-theme-pick><span class="set-ico">🎨</span><span>Tema <span class="small muted">· ${esc((THEMES.find(t => t[0] === curTheme()) || THEMES[0])[1])}</span></span></button>
      <button role="menuitem" class="set-item" data-lang-pick><span class="set-ico">🌐</span><span>Sprog / Language <span class="small muted">· ${esc((UI_LANGS.find(l => l[0] === (window.DK_LANG ? DK_LANG.lang : "da")) || UI_LANGS[0])[2])}</span></span></button>
      <button role="menuitem" class="set-item" data-text-pick><span class="set-ico">🔠</span><span>Tekststørrelse og skrift</span></button>
      <a role="menuitem" class="set-item" href="#/progress"><span class="set-ico">📊</span><span>Min fremgang</span></a>
      <a role="menuitem" class="set-item" href="#/mineord"><span class="set-ico">📒</span><span>Mine ord – dine gemte ord</span></a>

      <a role="menuitem" class="set-item" href="#/news"><span class="set-ico">📰</span><span>Dagens nyheder</span></a>
      <button role="menuitem" class="set-item" data-reminder><span class="set-ico">⏰</span><span>Daglig påmindelse i kalenderen</span></button>
      <div class="set-sec">Hjælp</div>
      ${item("#/format", "🗂️", "Prøvens opbygning")}
      ${item("#/tips", "💡", "Tips og tricks til prøven")}
      ${item("#/klar", "🎯", "Er jeg klar?")}
      ${item("#/help", "❓", '<span lang="en">Help – all features (English)</span>')}
      ${item("#/feedback", "⭐", "Bedøm / giv feedback")}
      <div class="set-sec">Appen</div>
      <button role="menuitem" class="set-item" data-share><span class="set-ico">📤</span><span>Del DanskKlar</span></button>
      ${item("#/backup", "💾", "Gem / hent fremskridt")}
      ${item("#/about", "ℹ️", `Om ${esc(META().name)}-prøven`)}
      ${item("#/legal", "⚖️", "Privatliv og vilkår")}
      <div class="set-ver small muted">DanskKlar · version ${APP_VERSION}</div>`;
  }
  // ⚙️ Settings as a normal page. Works everywhere, also in the iPad/iPhone home-screen app,
  // where the status bar can cover the ⚙️ button in the top bar.
  function settingsPage() {
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>⚙️ Indstillinger</h1>
      <div class="card set-page">${settingsItems()}</div>`;
  }
  // ⚙️ Settings menu (top right): theme, help and the other app links.
  function settingsMenu() {
    const old = $("#setMenu");
    if (old) { closeSettings(); return; }
    const m = document.createElement("div");
    m.id = "setMenu"; m.className = "set-menu"; m.setAttribute("role", "menu");
    m.innerHTML = settingsItems();
    document.body.appendChild(m);
    const b = $("#setBtn");
    if (b) {
      b.setAttribute("aria-expanded", "true");
      const r = b.getBoundingClientRect();
      m.style.top = Math.round(r.bottom + 8) + "px";
      const wdt = m.offsetWidth, left = Math.min(Math.max(8, r.right - wdt), innerWidth - wdt - 8);
      m.style.left = Math.max(8, Math.round(left)) + "px"; m.style.right = "auto";
    }
    m.addEventListener("click", e => { if (e.target.closest(".set-item")) setTimeout(closeSettings, 0); });
    const f = $(".set-item", m); if (f) f.focus();
  }
  function closeSettings() {
    const m = $("#setMenu"); if (m) m.remove();
    const b = $("#setBtn"); if (b) b.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("click", e => {
    if (e.target.closest("[data-settings]")) {
      e.preventDefault();
      // In the iPad/iPhone home-screen app a full page is easier to use than the small pop-up menu.
      if (document.documentElement.classList.contains("ios-app")) { closeSettings(); location.hash = "#/settings"; } else settingsMenu();
      return;
    }
    if ($("#setMenu") && !e.target.closest("#setMenu")) closeSettings();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSettings(); });
  window.addEventListener("hashchange", closeSettings);

  // ---------- Timers (cleared on navigation) ----------
  let cleanups = [];
  const onLeave = fn => cleanups.push(fn);
  // Interval timers are tagged so a view can stop its clocks without dropping recorder cleanups.
  function every(ms, fn) {
    const id = setInterval(fn, ms);
    const stop = () => clearInterval(id);
    stop.isTimer = true;
    cleanups.push(stop);
    return id;
  }
  function clearTimers() {
    const keep = [];
    cleanups.forEach(fn => { if (fn.isTimer) fn(); else keep.push(fn); });
    cleanups = keep;
  }

  // ---------- Speech ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let daVoice = null;
  function pickVoice() {
    if (!("speechSynthesis" in window)) return;
    const vs = speechSynthesis.getVoices();
    daVoice = vs.find(v => /^da(-|_|$)/i.test(v.lang)) || null;
  }
  if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function speak(text, onend, rate) {
    if (!("speechSynthesis" in window)) { onend && onend(); return false; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "da-DK"; u.rate = rate || 0.92;
    if (daVoice) u.voice = daVoice;
    if (onend) u.onend = onend;
    speechSynthesis.speak(u);
    return true;
  }

  // Everything said in the current exercise (for the speech check at the end).
  let SPOKEN = "";
  // Microphone recorder + live transcript
  function makeRecorder(transcriptEl) {
    let rec = null, chunks = [], stream = null, recog = null, finalText = "", url = null;
    const api = {
      active: false,
      get text() { return finalText.trim(); },
      async start() {
        finalText = ""; chunks = [];
        if (url) { URL.revokeObjectURL(url); url = null; }
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          rec = new MediaRecorder(stream);
          rec.ondataavailable = e => e.data.size && chunks.push(e.data);
          rec.start();
        } catch (e) {
          toast("Mikrofonen kunne ikke startes – du kan stadig øve uden optagelse.");
          rec = null;
        }
        if (SR) {
          recog = new SR();
          recog.lang = "da-DK"; recog.continuous = true; recog.interimResults = true;
          recog.onresult = ev => {
            let interim = "";
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const r = ev.results[i];
              if (r.isFinal) finalText += r[0].transcript + " "; else interim += r[0].transcript;
            }
            if (transcriptEl) transcriptEl.innerHTML = esc(finalText) + (interim ? `<i>${esc(interim)}</i>` : "") || "<i>Lytter …</i>";
          };
          recog.onend = () => { if (api.active) { try { recog.start(); } catch (e) { /* already running */ } } };
          try { recog.start(); } catch (e) { recog = null; }
        }
        if (transcriptEl) transcriptEl.innerHTML = SR ? "<i>Lytter … tal dansk!</i>" : "<i>Live-tekst virker kun i Chrome/Edge. Optagelsen kører stadig.</i>";
        api.active = true;
      },
      stop() {
        return new Promise(res => {
          api.active = false;
          SPOKEN += " " + finalText;
          if (recog) { try { recog.stop(); } catch (e) { /* ignore */ } recog = null; }
          if (!rec) { res(null); return; }
          rec.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            url = chunks.length ? URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || "audio/webm" })) : null;
            res(url);
          };
          rec.stop();
        });
      }
    };
    onLeave(() => { if (api.active) api.stop(); });
    return api;
  }

  // ---------- Router ----------
  const routes = [
    [/^\/?$/, home],
    [/^\/start$/, startScreen],
    [/^\/reading$/, readingList],
    [/^\/reading\/([\w-]+)$/, readingItem],
    [/^\/writing$/, writingList],
    [/^\/writing\/skabeloner(?:\/(\w+))?$/, templatesPage],
    [/^\/saetninger$/, sentenceBankPage],
    [/^\/laesetraener(?:\/(o[345]))?$/, readTrainer],
    [/^\/laesetraener\/spil\/(\w+)$/, readGame],
    [/^\/writing\/([\w-]+)$/, writingItem],
    [/^\/speaking$/, speakingList],
    [/^\/speaking\/sim(?:\/(\w+))?$/, speakingSim],
    [/^\/speaking\/mono\/([\w-]+)$/, speakingMono],
    [/^\/speaking\/dialog\/([\w-]+)$/, speakingDialog],
    [/^\/speaking\/picture\/([\w-]+)(?:\/(\d))?$/, speakingPicture],
    [/^\/speaking\/billede\/([\w-]+)\/(\d)$/, pictureStudy],
    [/^\/speaking\/topic\/([\w-]+)$/, speakingTopic],
    [/^\/words$/, wordsGame],
    [/^\/games$/, gamesHub],
    [/^\/games\/vocab\/(\d+)$/, n => vocabGame().setPage(+n - 1)],
    [/^\/games\/(\w+)$/, gameRoute],
    [/^\/grammar$/, grammarList],
    [/^\/grammar\/drill\/(\w+)$/, drillPage],
    [/^\/grammar\/([\w-]+)$/, grammarLesson],
    [/^\/ordbog$/, dictionaryPage],
    [/^\/ordlister(?:\/(\w+))?(?:\/(quiz))?$/, wordlistPage],
    [/^\/tal(?:\/(\w+))?$/, numbersPage],
    [/^\/exam$/, examPage],
    [/^\/plan$/, planPage],
    [/^\/klar$/, klarPage],
    [/^\/tips$/, tipsPage],
    [/^\/format(?:\/(pd[123]))?$/, formatPage],
    [/^\/mistakes$/, mistakesPage],
    [/^\/about$/, about],
    [/^\/legal$/, legalPage],
    [/^\/review$/, reviewPage],
    [/^\/help$/, helpPage],
    [/^\/settings$/, settingsPage],
    [/^\/konto$/, kontoPage],
    [/^\/mineord(?:\/(quiz))?$/, q => (q && nb().length ? nbQuiz() : notebookPage())],
    [/^\/progress$/, progressPage],
    [/^\/lyt(?:\/(\d))?$/, listenList],
    [/^\/lyt\/w\/([\w-]+)$/, listenItem],
    [/^\/lyt-r$/, listenReadingList],
    [/^\/lyt\/r\/([\w-]+)$/, listenReadingItem],
    [/^\/news$/, newsPage],
    [/^\/fvu(?:\/(\d))?$/, fvuPage],
    [/^\/pd3guide$/, pd3GuidePage],
    [/^\/backup$/, backupPage],
    [/^\/feedback(?:\/([1-5]))?$/, feedbackPage]
  ];
  let lastPath = "/";
  function route() {
    try { cloudBeforeRoute(); } catch (e) { /* cloud not set up */ }
    cleanups.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
    cleanups = [];
    SPOKEN = "";
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    const path = location.hash.replace(/^#/, "") || "/";
    if (!path.startsWith("/feedback")) lastPath = path;
    const section = path.split("/")[1] || "";
    const navSection = section === "words" ? "games" : section;
    $$(".nav a").forEach(a => a.classList.toggle("active", a.dataset.nav === navSection));
    document.body.classList.toggle("starting", section === "start");
    document.body.classList.toggle("fvu-mode", section === "fvu"); // FVU is separate from PD1-PD3: hide the PD tabs and exam switch
    for (const [re, fn] of routes) {
      const m = path.match(re);
      if (m) { fn(...m.slice(1)); window.scrollTo(0, 0); app.focus({ preventScroll: true }); return; }
    }
    home();
  }
  addEventListener("hashchange", route);

  // ---------- Install as app (PWA) ----------
  let installPrompt = null;
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Home-screen app on iPhone/iPad: the status bar sits on top of the page, so the top bar needs more room.
  if (isIOS() && isStandalone()) document.documentElement.classList.add("ios-app");
  addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    installPrompt = e;
    $$("[data-install]").forEach(b => b.hidden = false);
  });
  addEventListener("appinstalled", () => {
    installPrompt = null;
    $$("[data-install]").forEach(b => b.hidden = true);
    toast("📲 DanskKlar er installeret!", true);
  });
  // Shown when the browser offers installation, or on iPhone/iPad where it is done from the Share menu.
  function installButton() {
    if (isStandalone()) return "";
    const show = installPrompt || isIOS();
    return `<button type="button" class="btn ghost sm" data-install ${show ? "" : "hidden"}>📲 Installér app</button>`;
  }
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-install]");
    if (!b) return;
    if (installPrompt) {
      installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === "accepted") installPrompt = null;
      return;
    }
    const box = b.parentElement.parentElement.querySelector(".install-help");
    if (box) { box.remove(); return; }
    const help = document.createElement("div");
    help.className = "install-help";
    help.innerHTML = `<b>Sådan installerer du DanskKlar på iPhone og iPad</b>
      <ol><li>Tryk på <b>Del</b>-knappen (firkanten med pilen) nederst i Safari.</li>
      <li>Vælg <b>Føj til hjemmeskærm</b>.</li>
      <li>Tryk på <b>Tilføj</b>. Nu ligger DanskKlar på din hjemmeskærm.</li></ol>`;
    b.parentElement.after(help);
  });
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { /* app still works online */ }));
  }

  // ---------- Start: choose exam ----------
  // Shown when the app is opened (once per browser session) and from "Skift prøve".
  const CHOSEN = "pd-chosen";
  function markChosen() { try { sessionStorage.setItem(CHOSEN, "1"); } catch (e) { /* ignore */ } }
  function hasChosen() { try { return sessionStorage.getItem(CHOSEN) === "1"; } catch (e) { return false; } }

  function startScreen() {
    const icons = { pd1: "🌱", pd2: "🌿", pd3: "🌳" };
    const cards = Object.keys(PD2.EXAMS).sort().map(k => {
      const m = PD2.EXAM_META[k], E = PD2.EXAMS[k];
      const items = E.READING.concat(E.WRITING, E.SPEAKING_MONO, E.SPEAKING_DIALOG, E.SPEAKING_PICTURE || []);
      const done = items.filter(x => S.reading[x.id] || (S.writing[x.id] && S.writing[x.id].best) || S.speaking.done[x.id]).length;
      const last = k === S.exam && S.examPicked;
      return `<button type="button" class="exam-card ${k}" data-start="${k}">
        <span class="ec-top"><span class="ec-ico" aria-hidden="true">${icons[k] || "📘"}</span><span class="ec-cefr">Niveau ${m.cefr}</span></span>
        <span class="ec-name">${m.name}</span>
        <span class="ec-full">${esc(m.full)}</span>
        <span class="ec-tag">${esc(m.tagline)}</span>
        <span class="bar"><i style="width:${items.length ? done / items.length * 100 : 0}%"></i></span>
        <span class="ec-prog">${done}/${items.length} øvelser klaret${last ? " · <b>sidst brugt</b>" : ""}</span>
      </button>`;
    }).join("");
    app.innerHTML = `
      <section class="start">
        <div class="start-head">
          <span class="flag big" aria-hidden="true"></span>
          <h1>Velkommen til DanskKlar</h1>
          <p class="muted">Hvilken prøve vil du træne til? Du kan altid skifte senere.</p>
        </div>
        <div class="exam-cards">${cards}</div>
        <a class="card plan-banner start-fvu" href="#/fvu" data-fvu-start><span class="pb-ico">📗</span><span class="pb-meta"><b>FVU-dansk trin 1–4</b>
          <span class="small muted">Eksempelopgaver i læsning og stavning · flere kommer snart</span></span><span class="pill">Ny</span></a>
        <p class="small muted start-foot">Ved du ikke, hvilken prøve du skal til? PD1 er den letteste og PD3 den sværeste. Spørg din sprogskole.</p>
        <div><div class="start-install">${installButton()}</div></div>
      </section>`;
    $("[data-fvu-start]").onclick = () => markChosen();
    $$("[data-start]").forEach(b => b.onclick = () => {
      const k = b.dataset.start;
      markChosen();
      S.exam = k; S.examPicked = true; save(); renderStats();
      location.hash = "#/";
    });
  }

  // ---------- Home ----------
  const TIPS = [
    "Læs spørgsmålene først – så ved du, hvad du skal kigge efter i teksten.",
    "Ved \"find sætningen\": læs sætningen efter hullet. Den afslører ofte svaret (fx \"Derfor …\" eller \"Men …\").",
    "Ved udfyld-hullerne: tjek ordklassen. Står der \"lidt ___ end\", skal der være et adjektiv i komparativ (mindre/større).",
    "Brug bindeord som fordi, derfor, selvom og desuden. Det giver point for kohæsion.",
    "Husk inversion: \"I weekenden spiser jeg …\" – verbet står på plads 2.",
    "Svar på ALLE punkter i skriveopgaven. Instruktionen skal være fulgt.",
    "Til mundtlig: det er okay at sige \"Det ved jeg ikke helt, men jeg tror …\". Bliv ved med at tale!",
    "Skriv en hilsen og en afslutning i mails: \"Kære …\" og \"Venlig hilsen\"."
  ];

  function readingProgress() {
    const done = EX().READING.filter(r => S.reading[r.id]).length;
    return [done, EX().READING.length];
  }
  function writingProgress() {
    const done = EX().WRITING.filter(w => S.writing[w.id] && S.writing[w.id].best).length;
    return [done, EX().WRITING.length];
  }
  function speakingProgress() {
    const items = EX().SPEAKING_MONO.concat(EX().SPEAKING_DIALOG, EX().SPEAKING_PICTURE || []);
    return [items.filter(x => S.speaking.done[x.id]).length, items.length];
  }

  function home() {
    touchDay(); save(); renderStats();
    const l = level(), into = S.xp % XP_PER_LEVEL, pct = into / XP_PER_LEVEL;
    const C = 2 * Math.PI * 52;
    const goalPct = Math.min(1, S.xpDay.xp / DAILY_GOAL);
    const [rd, rt] = readingProgress(), [wd, wt] = writingProgress(), [sd, st] = speakingProgress();
    const tip = TIPS[new Date().getDate() % TIPS.length];
    setTimeout(fillNewsBanner);
    app.innerHTML = `
      <section class="hero">
        <div style="position:relative;z-index:1">
          <h1>Hej! Klar til ${META().name}? 🇩🇰</h1>
          <p>Træn de tre dele af ${META().full} (niveau ${META().cefr}): læsning, skrivning og tale. Saml XP, hold din streak og lås badges op.</p>
          <div class="examsw big" role="group" aria-label="Vælg prøve">${examButtons()}</div>
          <div class="row">
            <span class="pill">🔥 ${S.streak} ${S.streak === 1 ? "dag" : "dage"} i træk</span>
            <span class="pill">🎯 Dagens mål: ${S.xpDay.xp}/${DAILY_GOAL} XP ${goalPct >= 1 ? "✅" : ""}</span>
          </div>
        </div>
        <div class="ring" role="img" aria-label="Niveau ${l}, ${into} af ${XP_PER_LEVEL} XP">
          <svg width="120" height="120" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="12"/>
            <circle cx="60" cy="60" r="52" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round"
              stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/>
          </svg>
          <div class="lbl"><div>Niv. ${l}<small>${esc(levelName(l))}</small></div></div>
        </div>
      </section>

      ${(() => { const due = srsDueCount(); return `<a class="card plan-banner review-banner" href="#/review">
        <span class="pb-ico">🔁</span><span class="pb-meta"><b>Dagens repetition</b>
        <span class="small muted">${due ? `${due} kort klar: dine fejl, svære ord og nye ord` : "Lær nye ord fra listen over de 3000 hyppigste"}</span></span>
        <span class="pill">${due ? due : "Start"}</span></a>`; })()}
      ${FB ? `<a class="card plan-banner" href="#/konto"><span class="pb-ico">☁️</span><span class="pb-meta"><b>${cloud.user ? "Synkroniseret" : "Log ind og synkroniser"}</b>
        <span class="small muted">${cloud.user ? esc(cloud.user.email || "") + " – dit fremskridt og Mine ord følger med på alle dine enheder" : "Valgfrit: brug appen på både telefon og computer – dit fremskridt og Mine ord følger med"}</span></span><span class="pill">${cloud.user ? "✓" : "Ny"}</span></a>` : ""}
      <a class="card plan-banner" href="#/mineord"><span class="pb-ico">📒</span><span class="pb-meta"><b>Mine ord</b>
        <span class="small muted">${nb().length ? `${nb().length} gemte ord – se dem, og øv dem` : "Gem nye ord og betydningen med 📝 Nyt ord, mens du øver"}</span></span><span class="pill">${nb().length || "Ny"}</span></a>
      <a class="card plan-banner news-banner" href="#/news" id="newsBanner" hidden></a>
      <a class="card plan-banner" href="#/tal"><span class="pb-ico">🔢</span><span class="pb-meta"><b>Tal og klokken</b>
        <span class="small muted">Hør tallene 1-100, klokken og hvor lang tid på dansk</span></span><span class="pill">Ny</span></a>
      ${S.exam === "pd3" && PD2.PD3_GUIDE ? `<a class="card plan-banner" href="#/pd3guide"><span class="pb-ico">🧭</span><span class="pb-meta"><b>PD3-guide: strategier og ordlister</b>
        <span class="small muted">Sådan griber du læsning, skrivning og mundtlig an – plus bindeord og faste vendinger</span></span><span class="pill">Ny</span></a>` : ""}
      ${(() => { const st = planStatus(); return `<a class="card plan-banner" href="#/plan">
        <span class="pb-ico">📅</span><span class="pb-meta"><b>${esc(countdownText())}</b>
        <span class="small muted">${S.plan.date ? `Dagens plan: ${st.done}/${st.items.length} klaret` : "Lav en prøveplan med opgaver til hver dag"}</span></span>
        <span class="bar pb-bar"><i style="width:${st.items.length ? st.done / st.items.length * 100 : 0}%"></i></span></a>`; })()}
      ${(() => { const p = readiness(), w = p.slice().sort((a, b) => a.level - b.level)[0]; return `<a class="card plan-banner" href="#/klar"><span class="pb-ico">🎯</span><span class="pb-meta"><b>Er jeg klar?</b>
        <span class="small muted">${p.some(x => x.level >= 0) ? `${p.map(x => LVL[x.level][0]).join(" ")} · øv mest: ${esc(w.name)}` : "Se, hvor du står i læsning, skrivning og tale"}</span></span><span class="pill">Ny</span></a>`; })()}
      <a class="card plan-banner" href="#/format"><span class="pb-ico">🗂️</span><span class="pb-meta"><b>Prøvens opbygning</b>
        <span class="small muted">Alle dele af prøven – læsning, skrivning og tale – med et eksempel på hver</span></span><span class="pill">Ny</span></a>
      <a class="card plan-banner" href="#/tips"><span class="pb-ico">💡</span><span class="pb-meta"><b>Tips og tricks til prøven</b>
        <span class="small muted">Sådan klarer du læsning, skrivning og den mundtlige prøve – og prøvedagen</span></span><span class="pill">Ny</span></a>

      <div class="grid grid-3" style="margin-top:20px">
        ${taskCard("read", "#/reading", "📖", "Læsning", META().readingIntro.split(". ")[0].replace(/\.$/, "") + ".", rd, rt, "opgaver løst")}
        ${taskCard("write", "#/writing", "✍️", "Skrivning", META().writingIntro, wd, wt, "tekster bedømt")}
        ${taskCard("speak", "#/speaking", "🗣️", "Tale", "Monolog og dialog med timer, optagelse og oplæsning.", sd, st, "emner øvet")}
      </div>

      <div class="grid grid-2" style="margin-top:16px">
        ${true ? `<a class="task read" href="#/exam">
          <span class="emoji">📝</span>
          <h2>Prøvesimulering</h2>
          <p class="muted" style="margin:0">Tag en hel skriftlig prøve med tid og få et anslået resultat.${(() => { const e = S.exams.find(x => (x.exam || "pd2") === S.exam); return e ? ` Sidst: <b>${e.score}/${e.total}</b> (${esc(e.grade)}).` : ""; })()}</p>
        </a>` : ""}
        <a class="task read" href="#/ordbog">
          <span class="emoji">🔎</span>
          <h2>Ordbog</h2>
          <p class="muted" style="margin:0">Slå danske og engelske ord op – med udtale – og gem svære ord til Ordtræneren.</p>
        </a>
        <a class="task write" href="#/mistakes">
          <span class="emoji">❌</span>
          <h2>Mine fejl</h2>
          <p class="muted" style="margin:0">${mistakeCount() ? `Du har <b>${mistakeCount()}</b> fejl at øve. Lav dem igen, til de sidder.` : "Her samles dine forkerte svar, så du kan øve dem igen."}</p>
        </a>
        <a class="task words" href="#/games/vocab">
          <span class="emoji">📚</span>
          <h2>Ordtræner</h2>
          <p class="muted" style="margin:0">Lær over 5.000 ord fra prøverne. Du har lært <b>${vLearnedCount()}</b> ord.</p>
        </a>
        <a class="task read" href="#/grammar">
          <span class="emoji">📐</span>
          <h2>Grammatik</h2>
          <p class="muted" style="margin:0">${PD2.GRAMMAR.length} korte lektioner for begyndere: ordstilling, inversion, spørgsmål, bindeord, tillægsord og verber – med øvelser.</p>
        </a>
        <a class="task words" href="#/games">
          <span class="emoji">🎮</span>
          <h2>Spil & leg</h2>
          <p class="muted" style="margin:0">${GAMES.length} sjove spil: Ordtræner, Ordjagt, Vendespil, Ordle, En eller et?, Byg sætningen, Lyt og skriv, Bøj verbet og Talemåder.</p>
        </a>
        <div class="card">
          <h3>💡 Dagens tip</h3>
          <p style="margin:0">${esc(tip)}</p>
        </div>
      </div>

      <section style="margin-top:24px">
        <h2>🏅 Badges <span class="muted small">${S.badges.length}/${BADGES.length}</span></h2>
        <div class="badges">
          ${BADGES.map(b => `<div class="badge ${S.badges.includes(b.id) ? "got" : ""}"><span class="b-ico">${b.ico}</span>${esc(b.name)}</div>`).join("")}
        </div>
      </section>

      ${FEEDBACK_TO && !S.rated && !S.rateHide && S.xp >= 50 ? `<div class="card rate-card" id="rateCard">
        <div><b>⭐ Hvad synes du om DanskKlar?</b><div class="small muted">Tryk på en stjerne – det tager kun et øjeblik.</div></div>
        <div class="stars">${[1, 2, 3, 4, 5].map(n => `<a class="star-btn" href="#/feedback/${n}" aria-label="${n} stjerne${n > 1 ? "r" : ""}">★</a>`).join("")}</div>
        <button class="btn ghost sm" id="rateHide">Ikke nu</button></div>` : ""}

      <p style="margin-top:24px" class="row">
        <a class="btn ghost sm" href="#/start">🔁 Skift prøve</a>
        ${installButton()}
        <a class="btn ghost sm" href="#/about">ℹ️ Om ${META().name}-prøven</a>
        ${FEEDBACK_TO ? `<a class="btn ghost sm" href="#/feedback">⭐ Bedøm / giv feedback</a>` : ""}
        ${kofiBtn()}
        <a class="btn ghost sm" href="#/progress">📊 Min fremgang</a>
        <a class="btn ghost sm" href="#/help" lang="en">❓ Help (English)</a>
        <a class="btn ghost sm" href="#/backup">💾 Gem/hent fremskridt</a>
        <button class="btn ghost sm" data-share>📤 Del DanskKlar</button>
        <a class="btn ghost sm" href="#/legal">⚖️ Privatliv og vilkår</a>
        <span class="spacer"></span>
        <button class="btn ghost sm" id="reset">Nulstil fremskridt</button>
      </p>
      <p class="small muted" style="text-align:right;margin-top:6px">DanskKlar version ${APP_VERSION}</p>`;
    const rh = $("#rateHide");
    if (rh) rh.onclick = () => { S.rateHide = true; save(); $("#rateCard").remove(); };
    // Two-step button instead of confirm(): dialogs are blocked in some embedded viewers.
    $("#reset").onclick = e => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Sikker? Klik igen for at slette alt"; return; }
      S = blank(); save(); route(); renderStats();
    };
  }

  function taskCard(cls, href, emoji, title, desc, done, total, unit) {
    return `<a class="task ${cls}" href="${href}">
      <span class="emoji">${emoji}</span>
      <h2>${title}</h2>
      <p class="muted">${desc}</p>
      <div class="bar"><i style="width:${total ? (done / total) * 100 : 0}%"></i></div>
      <p class="small muted" style="margin:6px 0 0">${done}/${total} ${unit}</p>
    </a>`;
  }

  // ---------- Reading ----------
  // Shared by the lists and "Prøvens opbygning": the task number ("Opgave 3", "Delprøve 2A") and
  // the writing task type ("Klage", "Opslag / efterlysning" …).
  const taskHead = t => (t.match(/^(Opgave \d+|Delprøve \d[A-Z]?)/) || [""])[0];
  const W_CATS = [[/diagram/i, "2A · diagram og vurdering"], [/(holdninger|forslag|faktorer|eksempler) og (vurdering|diskussion)/i, "2B · holdninger og forslag"], [/klage/i, "Klage"], [/ansøgning/i, "Ansøgning"], [/jobannonce/i, "Jobannonce"], [/invitation/i, "Invitation"], [/anmeldelse|anbefaling/i, "Anmeldelse / anbefaling"], [/takkebrev/i, "Takkebrev"], [/opslag|efterlysning|værelse|lejlighed/i, "Opslag / efterlysning"], [/læserbrev|indlæg|debat|argument/i, "Læserbrev / debatindlæg"], [/sammenlign/i, "Sammenligning"], [/sms/i, "Sms"], [/e-?mail|mail/i, "E-mail"], [/annonce/i, "Annonce"], [/tekst|artikel/i, "Kort tekst"]];
  const wCat = w => { const t = (w.kind || "") + " " + w.title; const c = W_CATS.find(([re]) => re.test(t)); return c ? c[1] : (w.kind || "").replace(/^Prøveopgave · /, "").replace(/ · .*$/, "") || "Andre opgaver"; };
  const bareTitle = x => x.title.replace(/^(Opgave \d+|Delprøve \d[A-Z]?)\s*[–-]\s*/, "");
  function topicLabel(x, all) {
    const b = bareTitle(x);
    if (all.filter(y => bareTitle(y) === b).length < 3) return b;
    const hs = (x.sections || []).map(sc => sc.heading).filter(h => h && all.filter(y => (y.sections || []).some(sc => sc.heading === h)).length < 3);
    if (hs.length) return hs.slice(0, 2).join(" · ");
    const cards = (x.sections || []).flatMap(sc => sc.cards || []).map(c => c.title.replace(/^[A-Z]\s*[–-]?\s*/, "")).filter(t => t.length > 2);
    return cards.length ? cards.slice(0, 3).join(" · ") + (cards.length > 3 ? " …" : "") : b;
  }
  // A compact row in the "by task type" lists: set badge, what the text is about, stars, score.
  const miniRow = (href, badge, label, extra, score) => `<a class="mini-row" href="${href}"><span class="mr-badge">${badge}</span><span class="mr-text"><span class="mr-label">${label}</span>${extra ? `<span class="mr-extra">${extra}</span>` : ""}</span>${score}</a>`;
  const LIST_VIEW = "dk-list-view";
  const viewSwitch = (route, v) => `<div class="chips view-switch" role="tablist"><span class="small muted">Vis efter:</span>
    <a class="chip ${v === "type" ? "on" : ""}" href="#/${route}" data-view="type" role="tab" aria-selected="${v === "type"}">🗂️ Opgavetype</a>
    <a class="chip ${v === "set" ? "on" : ""}" href="#/${route}" data-view="set" role="tab" aria-selected="${v === "set"}">📚 Sæt</a></div>`;
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-view]"); if (!b) return;
    e.preventDefault(); setPref(LIST_VIEW, b.dataset.view); route();
  });

  function readingList() {
    const groups = {};
    const practice = S.exam === "pd2" ? "Ekstra øvelser" : `Øvelser på ${META().name}-niveau`;
    EX().READING.forEach(r => { const g = r.group || practice; (groups[g] = groups[g] || []).push(r); });
    const rank = items => items[0].real ? 0 : items[0].group ? 1 : 2;
    const ordered = Object.entries(groups).sort((a, b) => rank(a[1]) - rank(b[1]));
    const view = pref(LIST_VIEW, "type");
    const itemHtml = (r, typeView) => {
      const res = S.reading[r.id];
      const sc = res ? `<span class="score-badge ${res.best === res.total ? "full" : ""}">${res.best}/${res.total}</span>` : `<span class="score-badge">Ny</span>`;
      const title = typeView && taskHead(r.title) ? r.title.replace(/^(Opgave \d+|Delprøve \d[A-Z]?)\s*[–-]\s*/, "") : r.title;
      return `<a class="list-item" href="#/reading/${r.id}">
        <span class="ico">${r.real ? "🏛️" : r.group ? "📝" : "📰"}</span>
        <span class="meta"><b>${esc(title)}</b>${typeView && r.group ? `<span class="small">${r.real ? `<span class="tag real">${esc(r.set ? "Sæt " + r.set : "Rigtig prøve")}</span>` : esc(r.group)}</span>` : ""}<span class="small muted">${esc(r.kind)}${r.minutes ? ` · ca. ${r.minutes} min` : ""} · <span class="stars">${"★".repeat(r.level || 1)}${"☆".repeat(3 - (r.level || 1))}</span></span></span>
        ${sc}
      </a>`;
    };
    // 🗂️ By task type: the parts of the exam → each task type → all texts of that type.
    const typeView = () => {
      const F = (typeof FMT !== "undefined" && FMT[S.exam]) || { read: [["Læsning", "", null]] };
      const used = new Set();
      const row = (r, items) => {
        const res = S.reading[r.id];
        const sc = res ? `<span class="score-badge ${res.best === res.total ? "full" : ""}">${res.best}/${res.total}</span>` : `<span class="score-badge">Ny</span>`;
        const badge = r.real ? (r.set ? `🏛️ Sæt ${r.set}` : "🏛️ Prøve") : r.group ? `📝 ${esc(r.group.replace(/ – .*$/, ""))}` : "📰";
        return miniRow(`#/reading/${r.id}`, badge, esc(topicLabel(r, items)), `<span class="stars">${"★".repeat(r.level || 1)}${"☆".repeat(3 - (r.level || 1))}</span>`, sc);
      };
      const typeGroup = (label, items, open) => { const done = items.filter(r => S.reading[r.id]).length; return `<details class="fmt list-type" ${open ? "open" : ""}><summary><b>${esc(label)}</b><span class="cnt">${items.length} ${items.length === 1 ? "tekst" : "tekster"}</span>${done ? `<span class="cnt ok">✓ ${done} løst</span>` : ""}</summary>
        <div class="mini-rows">${items.map(r => row(r, items)).join("")}</div></details>`; };
      const commonKind = rs => { const c = {}; rs.forEach(r => { const k = (r.kind || "").replace(/^(Delprøve \d · |Læseforståelse \d · )/, ""); c[k] = (c[k] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; };
      const parts = F.read.map(([t, min, re]) => {
        const items = EX().READING.filter(r => !used.has(r) && (re ? re.test(r.title) : true));
        items.forEach(r => used.add(r));
        if (!items.length) return "";
        const byHead = new Map();
        items.forEach(r => { const h = taskHead(r.title) || (r.kind || "Andre opgaver"); if (!byHead.has(h)) byHead.set(h, []); byHead.get(h).push(r); });
        const heads = [...byHead.entries()].sort((a, b) => a[0].localeCompare(b[0], "da", { numeric: true }));
        return `<details class="fmt fmt-read" open><summary><b>📖 ${esc(t)}</b>${min ? `<span class="pill">${esc(min)}</span>` : ""}</summary>
          ${heads.map(([h, rs]) => typeGroup(taskHead(rs[0].title) ? `${h} – ${commonKind(rs)}` : h, rs, heads.length === 1)).join("")}</details>`;
      }).join("");
      const rest = EX().READING.filter(r => !used.has(r));
      return parts + (rest.length ? `<details class="fmt fmt-extra" open><summary><b>📰 Ekstra øvelser</b></summary>${typeGroup("Andre læseopgaver", rest, true)}</details>` : "");
    };
    app.innerHTML = `
      <h1>📖 Læsning <span class="tag">${META().name} · ${META().cefr}</span></h1>
      <p class="muted">${esc(META().readingIntro)}</p>
      ${PD2.READ_TRAINER && S.exam === "pd2" ? `<a class="task read tool-card" href="#/laesetraener" style="display:block;margin:12px 0 4px">
        <span class="emoji">💪</span><h2>Læsetræner – Delprøve 2 (Opgave 3, 4, 5)</h2>
        <p class="muted" style="margin:0">Træn opgavetyperne i små, lette trin – med hint, forklaring, hurtige spil og tips og tricks.</p></a>` : ""}
      ${PD2.LISTEN_R && EX().READING.some(r => PD2.LISTEN_R[r.id]) ? `<a class="task read tool-card" href="#/lyt-r" style="display:block;margin:12px 0 4px">
        <span class="emoji">🎧</span><h2>Lyt til læseteksterne</h2>
        <p class="muted" style="margin:0">Hør teksterne langsomt, sætning for sætning, med grammatik og engelsk oversættelse.</p></a>` : ""}
      ${viewSwitch("reading", view)}
      ${view === "type" ? `<div class="fmt-tree list-tree">${typeView()}</div>` : ordered.map(([g, items]) => `
        <h2 style="margin-top:24px">${items[0].real ? '<span class="tag real">Rigtig prøve</span> ' : ""}${esc(g)}</h2>
        <div class="stack">
          ${items.map(r => itemHtml(r, false)).join("")}
        </div>`).join("")}`;
  }

  // 🇬🇧 A small button on every paragraph (and every card) of a reading text: the paragraph in English in a pop-up.
  // The English comes from the sentence-by-sentence translations of the text (the "Lyt til teksten" lessons);
  // a paragraph they do not cover is translated online (MyMemory).
  const paraKey = t => String(t || "").toLowerCase().replace(/…/g, " ").replace(/[^a-zæøåäöüé0-9]+/g, " ").trim();
  function paraEnLocal(rid, text) {
    const L = PD2.LISTEN_R && PD2.LISTEN_R[rid];
    if (!L) return "";
    const k = paraKey(text);
    if (!k) return "";
    const out = []; let cover = 0;
    for (const l of L.lines) {
      const parts = String(l.da || "").split("…").map(paraKey).filter(x => x.length > 2);
      if (parts.length && parts.every(x => k.includes(x))) { out.push(l.en); cover += parts.reduce((a, x) => a + x.length, 0); }
    }
    return cover >= k.length * 0.5 ? out.join(" ") : "";
  }
  function addParaEn(rid, gapAnswer) {
    const box = $(".reader .text");
    if (!box) return;
    $$("p, .mini-card", box).forEach(el => {
      if (el.closest(".instruction, .bankbox, .src-credit, .note, .freq-words, details") || el.querySelector(".para-en")) return;
      const txt = (el.innerText || "").trim();
      if (txt.length < 25) return;
      const b = document.createElement("button");
      b.type = "button"; b.className = "para-en no-tr"; b.title = "Vis afsnittet på engelsk"; b.setAttribute("aria-label", "Vis afsnittet på engelsk");
      b.textContent = "🇬🇧";
      b.onclick = async e => {
        e.preventDefault(); e.stopPropagation();
        // Two copies: one to show (gaps as "…"), one with the answers filled in to find the sentences.
        const show = el.cloneNode(true), match = el.cloneNode(true);
        [show, match].forEach(c => { $$(".para-en, .gap-label", c).forEach(x => x.remove()); $$(".example-fill", c).forEach(x => { x.textContent = " " + x.textContent + " "; }); });
        $$("select.gap, input.gap", show).forEach(x => x.replaceWith(" … "));
        $$("select.gap, input.gap", match).forEach(x => x.replaceWith(" " + ((gapAnswer && gapAnswer(+String(x.dataset.key || "").replace(/^g/, ""))) || "") + " "));
        const da = (show.innerText || show.textContent || "").replace(/\s+/g, " ").trim();
        let en = paraEnLocal(rid, (match.innerText || match.textContent || "").replace(/\s+/g, " "));
        // An unanswered gap: the English would give the missing word away, so it is shown on request.
        const spoiler = $$("select.gap:not([disabled]), input.gap:not([disabled])", el).length > 0;
        const out = `<div class="para-en-out" lang="en">${en ? esc(en) : "⏳ Oversætter …"}</div>`;
        openEnPop("🇬🇧 Afsnittet på engelsk", `<p class="small muted" data-keep>${esc(da)}</p>${spoiler ? `<details class="para-spoil"><summary>👀 Vis oversættelsen – den afslører de manglende ord</summary>${out}</details>` : out}`, true);
        if (!en) {
          en = await nbSentEnOnline(da.replace(/\(\d+\)/g, "…").slice(0, 480));
          const o = $(".para-en-out"); if (o) o.textContent = en || "Oversættelsen kunne ikke hentes. Brug knappen 🇬🇧 EN øverst i teksten.";
        }
      };
      el.classList.add("has-para-en");
      el.appendChild(b);
    });
  }

  // exam (optional): { header: () => html, done: (score, total) => {} } – used by the mock exam.
  // Credit line under every task from a real exam: where it comes from and who owns it.
  function examCredit(r) {
    const k = Object.keys(PD2.EXAMS).find(x => (PD2.EXAMS[x].READING || []).includes(r)) || S.exam;
    const m = PD2.EXAM_META[k] || META();
    return `Fra ${m.full}${r.set ? `, sæt ${r.set}` : ""} – offentliggjort af myndighederne som øvemateriale. Ophavsretten tilhører prøvens ophavsmænd og de nævnte kilder.`;
  }
  // ---------- Reading: "Forstå og husk" – understand the text and remember it (PD2 and PD3) ----------
  // 1 the text in simple English · 2 sentence by sentence · 3 how to find the answers · 4 things to remember.
  // Built from the reading lessons (PD2.LISTEN_R), the explanations (PD2.WHY) and the task itself.
  // Plain Danish for the "Derfor" explanations shown in "Forstå og husk".
  const PLAIN_DA = [
    [/\bhar inversion\b/gi, "har verbet først"], [/\(inversion\)/gi, "(verbet før personen)"], [/\binversion\b/gi, "verbet først"],
    [/\bhovedsætning\w*/gi, "almindelig sætning"], [/\bledsætning\w*/gi, "at/fordi/når-del"],
    [/\binfinitiv\w*/gi, "grundform"], [/\bførnutid\w*/gi, "har-form"], [/\bnutid\w*/gi, "nu-form"], [/\bdatid\w*/gi, "fortid"],
    [/\badjektiv\w*/gi, "beskrivende ord"], [/\bsubstantiv\w*/gi, "navneord"], [/\bi flertal\b/gi, "for flere"], [/\bflertal\w*/gi, "flere"],
    [/\badverbi\w*/gi, "lille ord"], [/\bsubjekt\w*/gi, "personen"], [/\bpronomen\w*/gi, "lille ord (jeg, du …)"],
    [/\bpassiv(?:-s|form|en)?\b/gi, "-s-form"], [/\bkomparativ\w*/gi, "'mere'-form"], [/\bsuperlativ\w*/gi, "'mest'-form"],
  ];
  const plainDa = s => PLAIN_DA.reduce((t, [re, to]) => t.replace(re, to), s || "");
  function readingTip(r) {
    const q = r.questions[0] || {}, sent = q.type === "gaps" && (q.bank || []).some(b => (b.text || "").length > 25);
    const head = ((r.sections || [])[0] || {}).heading || "";
    if (q.type === "short") return "Read the question first and find its key word (fx «gåtur», «ridning»). Look only in the right part of the text. The text often uses another word with the same meaning. Write a short answer – just the name or the number.";
    if (q.type === "match" && /interview/i.test(head + r.title)) return "Look at the question word: «hvor længe» = time, «hvad» = a thing, «hvorfor» = a reason, «arbejder du alene» = ja/nej + who. Then find the part that answers exactly that.";
    if (q.type === "match" && /annonce/i.test(head + r.title)) return "For each line, find the ad where the missing words fit. Look for words with the same meaning: «frisørkursus» = «lær alt om klipning».";
    if (q.type === "match") return "Find the key word in each question and look for the same idea (not always the same word) in the text.";
    if (sent) return "Read the sentence before AND after the gap. The missing sentence must fit both. Small words like «men», «derfor», «og det» help you.";
    if (q.type === "gaps") return "Look at the words just before and after the gap. Do you need a verb, a describing word or a linking word? Check the ending: -t after et-words and «det er», -e after «den/det/de».";
    if (q.type === "mc") return "The right answer uses other words than the text. First remove the answers that are clearly wrong.";
    if (q.type === "tf") return "Rigtigt = the text says it. Forkert = the text says the opposite. Står ikke i teksten = the text does not talk about it.";
    return "Read the questions first, then find the key words in the text.";
  }
  function readingLearn(r) {
    const L = PD2.LISTEN_R && PD2.LISTEN_R[r.id];
    if (!L) return "";
    const lines = L.lines, W = (PD2.WHY && PD2.WHY[r.id]) || {}, E = (PD2.READING_EN && PD2.READING_EN[r.id]) || {};
    const paras = []; lines.forEach((l, i) => { if (i === 0 || l.p) paras.push([]); paras[paras.length - 1].push(l.en || ""); });
    const why = k => W[k] ? `<div class="cmp-notes"><div>💡 ${esc(plainDa(W[k].da))}</div>${W[k].en ? `<div class="muted" lang="en">${esc(plain(W[k].en))}</div>` : ""}</div>` : "";
    // Show a short answer with the spelling used in the text (names with capital letters).
    const src = [r.text || ""].concat((r.sections || []).flatMap(x => (x.cards || []).flatMap(c => [c.title, c.sub, c.body]))).join(" \n ");
    const niceAns = a => a.split(/ og /).map(part => { const m = src.match(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")); return m ? m[0] : part; }).join(" og ").replace(/^\p{Ll}/u, x => x.toUpperCase());
    const cardOf = letter => { for (const s of r.sections || []) for (const c of s.cards || []) if (c.title === letter || (c.title || "").startsWith(letter + " –")) return c.title; return letter; };
    const ans = [];
    r.questions.forEach((q, qi) => {
      const e = (E.questions || [])[qi] || {};
      if (q.type === "gaps") Object.entries(q.answers).forEach(([n, a]) => {
        const k = [].concat(a)[0], b = (q.bank || []).find(x => x.key === k), txt = b ? (b.text && b.text !== k ? `${k}: ${b.text}` : b.text || k) : k;
        ans.push(`<li class="cmp"><div class="cmp-da">(${esc(n)}) ✔ ${esc(txt)}</div>${why("g" + n)}</li>`);
      });
      else if (q.type === "match") q.items.forEach((it, ii) => {
        if (it.example) return;
        const en = (e.items || [])[ii];
        ans.push(`<li class="cmp"><div class="cmp-da">${it.n !== undefined ? esc(it.n) + ". " : ""}${esc(it.text)} → ✔ ${esc(cardOf(it.answer))}</div>${en ? `<div class="cmp-en" lang="en">${esc(en)}</div>` : ""}${why(`m${qi}-${ii}`)}</li>`);
      });
      else {
        const c = q.type === "mc" ? [].concat(q.answer).map(x => q.options[x]).join(" / ") : q.type === "tf" ? { R: "Rigtigt", F: "Forkert", S: "Står ikke i teksten" }[q.answer] : niceAns((q.accept || [""])[0]);
        ans.push(`<li class="cmp"><div class="cmp-da">${q.n !== undefined ? esc(q.n) + ". " : ""}${esc(q.q || "")}</div>${e.q ? `<div class="cmp-en" lang="en">${esc(e.q)}</div>` : ""}<div style="margin-top:4px">✔ <b>${esc(c)}</b></div>${why("q" + qi)}</li>`);
      }
    });
    // Words to learn: the harder words of the text, once each, with the sentence they come from.
    const seen = new Set(), words = [];
    lines.forEach(l => (l.words || []).forEach(([d, m]) => { const k = d.toLowerCase(); if (!seen.has(k) && d.length >= 5) { seen.add(k); words.push([d, m, l.da, l.en || ""]); } }));
    const spread = (a, n) => a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.floor(i * a.length / n)]);
    const learn = spread(words, 16);
    const step = (n, ico, title, sub, body, open) => `<details class="mstep"${open ? " open" : ""}><summary><span class="mstep-n">${n}</span> ${ico} <b>${title}</b> <span class="small muted">${sub}</span></summary><div class="mstep-body">${body}</div></details>`;
    return `<div class="card" id="learnCard"><h3 style="margin-top:0">🧠 Forstå og husk</h3>
      <p class="small muted" style="margin-top:0">Forstå teksten på engelsk, så sætning for sætning på dansk. Se så, hvordan du finder svarene – og husk ordene.</p>
      <div class="msteps">
      ${step(1, "🇬🇧", "Teksten på engelsk", "– enkle sætninger", `<div class="model" lang="en">${paras.map(p => esc(p.join(" ").trim())).filter(Boolean).join("\n\n")}</div>`, true)}
      ${step(2, "🔍", "Sætning for sætning", `– dansk → engelsk (${lines.length} sætninger)`, `<ol class="cmp-list">${lines.map(l => `<li class="cmp${l.p ? " cmp-p" : ""}"><div class="cmp-da">🇩🇰 ${esc(l.da)}</div>${l.en ? `<div class="cmp-en" lang="en">🇬🇧 ${esc(l.en)}</div>` : ""}${l.note || (l.words && l.words.length) ? `<div class="cmp-notes" lang="en">${l.note ? `<div>💡 ${esc(plain(l.note))}</div>` : ""}${l.words && l.words.length ? `<div class="cmp-words">${l.words.map(([a, b]) => `<span><b>${esc(a)}</b> = ${esc(b)}</span>`).join("")}</div>` : ""}</div>` : ""}</li>`).join("")}</ol>`, false)}
      ${ans.length ? step(3, "🎯", "Sådan finder du svarene", "– viser svarene", `<ol class="cmp-list">${ans.join("")}</ol>`, false) : ""}
      ${step(ans.length ? 4 : 3, "✅", "Husk", "– det vigtigste fra denne opgave", `<ul class="husk" lang="en">
          <li><b>How to solve this type of task:</b> ${esc(readingTip(r))}</li>
          ${learn.length ? `<li><b>Words to learn (${learn.length}):</b><div class="cmp-words" style="margin-top:6px">${learn.map(([d, m]) => `<span><b>${esc(d)}</b> = ${esc(m)}</span>`).join("")}</div>
            <button class="btn ghost sm" id="learnSave" style="margin-top:8px">📝 Gem ordene i Mine ord</button></li>` : ""}
          <li><b>Next time:</b> read the questions first, then the text. Do not stop at a word you don't know – read on. Use the time: about ${r.minutes || 15} minutes for this task.</li>
        </ul>`, true)}
      </div></div>`;
  }
  function readingLearnWords(r) {
    const L = PD2.LISTEN_R && PD2.LISTEN_R[r.id], seen = new Set(), out = [];
    (L ? L.lines : []).forEach(l => (l.words || []).forEach(([d, m]) => { const k = d.toLowerCase(); if (!seen.has(k) && d.length >= 5) { seen.add(k); out.push({ da: d, en: m, ex: l.da, exEn: l.en || "" }); } }));
    return out.length <= 16 ? out : Array.from({ length: 16 }, (_, i) => out[Math.floor(i * out.length / 16)]);
  }
  function readingItem(id, exam) {
    const r = findItem("READING", id);
    if (!r) return readingList();
    const answers = {}; // key -> value
    let checked = false;
    const gapQ = r.questions.find(q => q.type === "gaps");
    const exampleKeys = gapQ ? Object.values(gapQ.example || {}) : [];
    const gapOptions = gapQ && gapQ.bank ? gapQ.bank.map(b => b.key).filter(k => !exampleKeys.includes(k)) : [];

    // Three kinds of gap task: one shared word/sentence bank (bank), own A-D choices per gap (choices),
    // or an open gap where you write one word yourself (open; answers are lists of accepted words).
    const gapHtml = n => {
      if (!gapQ) return "____";
      if (gapQ.example && gapQ.example[n] !== undefined) return `<span class="gap-label">(${n})</span><span class="example-fill">${esc(gapQ.example[n])}</span>`;
      if (gapQ.open) return `<span class="gap-label">(${n})</span><input class="gap open" data-key="g${n}" aria-label="Hul ${n}" autocomplete="off" autocapitalize="off" spellcheck="false">`;
      const opts = gapQ.choices ? gapQ.choices[n] : gapOptions;
      return `<span class="gap-label">(${n})</span><select class="gap" data-key="g${n}" aria-label="Hul ${n}"><option value="">…</option>${opts.map(o => `<option>${esc(o)}</option>`).join("")}</select>`;
    };

    const sectionsHtml = (r.sections || []).map(sec => `
      <h3 class="sec-h">${esc(sec.heading)}</h3>
      <div class="mini-cards">${sec.cards.map(c => `
        <div class="mini-card"><h4>${esc(c.title)}</h4>${c.sub ? `<div class="sub">${esc(c.sub)}</div>` : ""}${esc(c.body)}${c.facts ? `<div class="facts">${esc(c.facts)}</div>` : ""}</div>`).join("")}
      </div>${sec.source ? `<p class="small muted" style="margin-top:8px">${esc(sec.source)}</p>` : ""}`).join("");

    // Gap tasks: the word/sentence bank sits above the text so it stays in view while choosing.
    const solo = r.questions.every(q => q.type === "gaps");
    const learnOk = !exam && !/^pd1-/.test(r.id) && !!(PD2.LISTEN_R && PD2.LISTEN_R[r.id]);
    const bankHtml = gapQ && gapQ.bank ? `<div class="bankbox ${gapQ.bank.every(b => b.key === b.text) ? "" : "sentences"}">
        <b class="small">${gapQ.bank.every(b => b.key === b.text) ? "Ord i rammen" : "Sætninger"}</b>
        ${gapQ.bank.every(b => b.key === b.text)
          ? `<div class="bank used" id="bank">${gapQ.bank.map(b => `<span data-w="${esc(b.key)}" class="${exampleKeys.includes(b.key) ? "used" : ""}">${esc(b.text)}</span>`).join("")}</div>`
          : `<div class="sentence-bank">${gapQ.bank.map(b => `<div><b>${esc(b.key)}</b>${esc(b.text)}${exampleKeys.includes(b.key) ? ' <span class="tag">eksempel</span>' : ""}</div>`).join("")}</div>`}
      </div>` : "";

    let qn = 0;
    const qHtml = r.questions.map((q, qi) => {
      if (q.type === "gaps") return `<div class="fb" id="fb-gaps"></div>`;
      if (q.type === "match") {
        return `<div class="q"><div class="qtext">${esc(q.q)}</div><div class="match">
          ${q.items.map((it, ii) => `<div class="mrow">
            <span>${it.n !== undefined ? `<span class="num">${it.n}</span>` : ""}${esc(it.text)}</span>
            ${it.example ? `<span class="example-fill" style="text-align:center">${esc(it.answer)}</span>` :
              `<select data-key="m${qi}-${ii}" aria-label="Svar"><option value="">…</option>${q.options.map(o => `<option>${esc(o)}</option>`).join("")}</select>`}
          </div><div class="fb" id="fb-m${qi}-${ii}"></div>`).join("")}
        </div></div>`;
      }
      qn++;
      const num = q.n !== undefined ? q.n : qn;
      const head = `<div class="qtext"><span class="num">${num}</span>${esc(q.q)} ${q.extra ? '<span class="tag">ekstra</span>' : ""}</div>`;
      if (q.type === "mc") {
        return `<div class="q">${head}<div class="choices">${q.options.map((o, oi) =>
          `<button class="choice" data-key="q${qi}" data-val="${oi}"><span class="key">${"abc"[oi] || oi + 1}</span>${esc(o)}</button>`).join("")}</div><div class="fb" id="fb-q${qi}"></div></div>`;
      }
      if (q.type === "tf") {
        return `<div class="q">${head}<div class="tf">${[["R", "Rigtigt"], ["F", "Forkert"], ["S", "Står ikke i teksten"]].map(([v, l]) =>
          `<button class="choice" data-key="q${qi}" data-val="${v}">${l}</button>`).join("")}</div><div class="fb" id="fb-q${qi}"></div></div>`;
      }
      if (q.type === "short") {
        return `<div class="q">${head}<input class="short" data-key="q${qi}" autocomplete="off" placeholder="Skriv dit svar …"><div class="fb" id="fb-q${qi}"></div></div>`;
      }
      return "";
    }).join("");

    app.innerHTML = `
      ${exam ? exam.header() : `<a class="back" href="#/reading">← Alle læseopgaver</a>`}
      <div class="row"><h1 style="margin:0">${esc(r.title)}</h1></div>
      <p class="muted">${r.real ? `<span class="tag real">Rigtig prøve · ${esc(r.group.replace("PD2 ", ""))}</span> ` : ""}${esc(r.kind)}</p>
      ${exam ? "" : `<div class="row" style="margin-bottom:16px">
        ${r.minutes ? `<button class="btn ghost sm" id="timerBtn">⏱️ Start prøvetid (${r.minutes} min)</button><span class="timer" id="timer"></span>` : ""}
        ${PD2.LISTEN_R && PD2.LISTEN_R[r.id] ? `<a class="btn ghost sm" href="#/lyt/r/${r.id}">🎧 Lyt til teksten</a>` : ""}
        ${(() => { const k = PD2.READ_TRAINER && S.exam === "pd2" && (/udfyld hullerne/i.test(r.kind) ? "o3" : /find sætningen|sæt sætninger/i.test(r.kind) ? "o4" : /match spørgsmål|spørgsmål og svar|interview/i.test(r.kind + " " + r.title) ? "o5" : ""); return k ? `<a class="btn ghost sm" href="#/laesetraener/${k}">💪 Træn opgavetypen</a>` : ""; })()}
        ${learnOk ? `<button class="btn ghost sm" id="learnBtn">🧠 Forstå og husk</button>` : ""}
      </div>`}
      <div class="reader ${solo ? "solo" : ""}">
        <div class="card text">
          ${r.instruction ? `<div class="instruction">${esc(r.instruction)}</div>` : ""}
          ${exam ? "" : readingEnBtn(r, "text")}
          ${exam ? "" : freqWordsBox(r)}
          ${r.note ? `<p class="note" style="margin-top:10px">${esc(r.note)}</p>` : ""}
          ${bankHtml}
          <div style="margin-top:14px">${r.text ? fmtText(r.text, gapHtml) : ""}${sectionsHtml}</div>
          ${r.real ? `<p class="small muted src-credit">${esc(examCredit(r))}</p>` : ""}
        </div>
        <div class="card">
          ${solo ? "" : `<div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Spørgsmål</h2>${exam ? "" : readingEnBtn(r, "q")}</div>`}
          ${qHtml}
          <div class="row" style="margin-top:18px">
            <button class="btn read" id="check">${exam ? "Aflevér og gå videre →" : "Tjek svar"}</button>
            <button class="btn ghost" id="retry" hidden>Prøv igen</button>
          </div>
          <div id="result" style="margin-top:16px"></div>
        </div>
      </div>
      <div id="learnBox"></div>`;

    // Interactions
    $$(".choice[data-key]").forEach(b => b.onclick = () => {
      if (checked) return;
      const k = b.dataset.key;
      answers[k] = b.dataset.val;
      $$(`.choice[data-key="${k}"]`).forEach(x => x.classList.toggle("sel", x === b));
    });
    $$("select[data-key], input.short, input.gap").forEach(el => el.oninput = () => {
      answers[el.dataset.key] = el.value;
      if (el.classList.contains("gap")) markBank();
    });
    function markBank() {
      const bank = $("#bank");
      if (!bank) return;
      const used = new Set(exampleKeys.concat($$("select.gap").map(s => s.value).filter(Boolean)));
      bank.classList.add("used");
      $$("span", bank).forEach(s => s.classList.toggle("used", used.has(s.dataset.w)));
    }

    const timerBtn = $("#timerBtn");
    if (timerBtn) timerBtn.onclick = () => {
      let left = r.minutes * 60;
      timerBtn.disabled = true;
      const t = $("#timer");
      t.textContent = fmtTime(left);
      every(1000, () => {
        left--;
        t.textContent = left > 0 ? fmtTime(left) : "Tiden er gået!";
        t.classList.toggle("low", left < 120);
        if (left === 0) toast("⏰ Tiden er gået – tjek dine svar!");
      });
    };

    $$(".freq-words [data-say]").forEach(b => b.onclick = () => speak(b.dataset.say));
    // "Derfor": a short explanation shown under each answer after checking.
    if (!exam) addParaEn(r.id, n => {
      // the answer of gap n, only used to find the matching sentences (never shown)
      if (!gapQ || !gapQ.answers || gapQ.answers[n] === undefined) return "";
      const a = [].concat(gapQ.answers[n])[0], b = (gapQ.bank || []).find(x => x.key === a);
      return b ? b.text : String(a);
    });
    const W = (PD2.WHY && PD2.WHY[r.id]) || {};
    const why = key => W[key] ? `<div class="why">💡 <b>Derfor:</b> ${esc(W[key].da)}${W[key].en ? `<span class="why-en" lang="en">${esc(W[key].en)}</span>` : ""}</div>` : "";
    $("#check").onclick = () => {
      checked = true;
      let score = 0, total = 0, mainScore = 0, mainTotal = 0;
      const tally = (ok, extra) => { total++; if (ok) score++; if (!extra) { mainTotal++; if (ok) mainScore++; } };
      const wrongItems = []; // for "Mine fejl"
      r.questions.forEach((q, qi) => {
        if (q.type === "gaps") {
          let wrong = [];
          Object.entries(q.answers).forEach(([n, a]) => {
            const sel = $(`[data-key="g${n}"]`);
            const ok = q.open ? [].concat(a).some(x => norm(x) === norm(sel.value)) : [].concat(a).includes(sel.value); // an array = several accepted answers
            sel.classList.add(ok ? "ok" : "bad"); sel.disabled = true;
            if (!ok) { wrong.push(`(${n}) ${[].concat(a)[0]}`); wrongItems.push({ q: `Hul ${n}`, a: [].concat(a)[0], mine: sel.value, w: "g" + n }); }
            tally(ok);
          });
          const fb = $("#fb-gaps");
          fb.className = "fb " + (wrong.length ? "bad" : "ok");
          fb.textContent = wrong.length ? "Rigtige svar: " + wrong.join(", ") : "Alle huller er rigtige!";
          const gw = Object.keys(q.answers).filter(n => W["g" + n]);
          if (gw.length) fb.insertAdjacentHTML("afterend", `<details class="why-list" ${wrong.length ? "open" : ""}><summary>💡 Derfor – forklaring til hvert hul</summary>${gw.map(n => {
            const ok = $(`[data-key="g${n}"]`).classList.contains("ok");
            return `<div class="why-row ${ok ? "ok" : "bad"}"><b>(${n}) ${esc([].concat(q.answers[n])[0])}</b> ${ok ? "✓" : "✗"}${why("g" + n)}</div>`;
          }).join("")}</details>`);
        } else if (q.type === "match") {
          q.items.forEach((it, ii) => {
            if (it.example) return;
            const sel = $(`select[data-key="m${qi}-${ii}"]`);
            const ok = sel.value === it.answer;
            sel.classList.add(ok ? "ok" : "bad"); sel.disabled = true;
            const fb = $(`#fb-m${qi}-${ii}`);
            if (!ok) { fb.className = "fb bad"; fb.textContent = `Rigtigt svar: ${it.answer}`; wrongItems.push({ q: (it.n !== undefined ? it.n + ". " : "") + it.text, a: it.answer, mine: sel.value, w: `m${qi}-${ii}` }); }
            fb.insertAdjacentHTML("beforeend", why(`m${qi}-${ii}`));
            tally(ok);
          });
        } else {
          const v = answers["q" + qi];
          const fb = $(`#fb-q${qi}`);
          let ok, correctText;
          if (q.type === "mc") { const ans = [].concat(q.answer); ok = ans.some(x => String(v) === String(x)); correctText = ans.map(x => q.options[x]).join(" / "); }
          else if (q.type === "tf") { ok = v === q.answer; correctText = { R: "Rigtigt", F: "Forkert", S: "Står ikke i teksten" }[q.answer]; }
          else { ok = !!v && q.accept.some(a => norm(v) === norm(a)); correctText = q.accept[0].replace(/\b\p{L}/u, c => c.toUpperCase()); }
          if (q.type === "short") { const inp = $(`input[data-key="q${qi}"]`); inp.classList.add(ok ? "ok" : "bad"); inp.disabled = true; }
          $$(`.choice[data-key="q${qi}"]`).forEach(b => {
            const isAns = q.type === "mc" ? [].concat(q.answer).includes(+b.dataset.val) : b.dataset.val === q.answer;
            if (isAns) b.classList.add("ok"); else if (b.classList.contains("sel")) b.classList.add("bad");
          });
          fb.className = "fb " + (ok ? "ok" : "bad");
          fb.textContent = ok ? "✓ Rigtigt" : `✗ Rigtigt svar: ${correctText}`;
          fb.insertAdjacentHTML("beforeend", why("q" + qi));
          const mine = v === undefined || v === "" ? "" : q.type === "mc" ? q.options[+v] : q.type === "tf" ? { R: "Rigtigt", F: "Forkert", S: "Står ikke i teksten" }[v] : String(v);
          if (!ok) wrongItems.push({ q: (q.n !== undefined ? q.n + ". " : "") + q.q, a: correctText, mine, w: "q" + qi });
          tally(ok, q.extra);
        }
      });

      if (wrongItems.length) S.mistakes.reading[r.id] = { date: today(), items: wrongItems.slice(0, 15) };
      else delete S.mistakes.reading[r.id];
      bump("reading");
      if (exam) { save(); exam.done(mainScore, mainTotal, wrongItems); return; }
      const prev = S.reading[r.id];
      const isNewBest = !prev || score > prev.best;
      S.reading[r.id] = { best: Math.max(score, prev ? prev.best : 0), total };
      touchDay();
      award("first_read");
      if (score === total) { award("perfect"); confetti(); }
      const xp = isNewBest ? score * 10 - (prev ? prev.best * 10 : 0) + 10 : 5;
      addXP(xp, isNewBest ? "læsning" : "repetition");
      const real = PD2.EXAMS.pd2.READING.filter(x => x.group && x.group.startsWith("PD2"));
      if (real.every(x => S.reading[x.id])) award("exam2020");
      save();

      const pct = score / total;
      const msg = pct === 1 ? "Perfekt! 🎉" : pct >= .8 ? "Rigtig flot! 💪" : pct >= .5 ? "Godt gået – læs fejlene igennem. 👍" : "Godt forsøg! Prøv igen. 🌱";
      $("#result").innerHTML = `<div class="result">
        <div class="big">${score}/${total}</div>
        ${mainTotal !== total ? `<p class="small muted">Prøvespørgsmål: ${mainScore}/${mainTotal} · ekstra: ${score - mainScore}/${total - mainTotal}</p>` : ""}
        <p style="margin:0;font-weight:800">${msg}</p>
        ${learnOk ? `<button class="btn read sm" id="learnFromResult" style="margin-top:10px">🧠 Forstå og husk teksten</button>` : ""}</div>`;
      if (learnOk) $("#learnFromResult").onclick = () => { if (!$("#learnBox").innerHTML) openLearn(); else $("#learnBox").scrollIntoView({ behavior: "smooth", block: "start" }); };
      $("#check").hidden = true;
      $("#retry").hidden = false;
      $("#result").scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    $("#retry").onclick = () => readingItem(id);
    // 🧠 Forstå og husk: opens below the task; also offered in the result after checking.
    const openLearn = () => {
      const box = $("#learnBox"), btn = $("#learnBtn");
      if (box.innerHTML) { box.innerHTML = ""; if (btn) btn.textContent = "🧠 Forstå og husk"; return; }
      box.innerHTML = readingLearn(r);
      if (btn) btn.textContent = "🙈 Skjul Forstå og husk";
      const sv = $("#learnSave");
      if (sv) sv.onclick = () => {
        const ws = readingLearnWords(r).filter(w => !nbHas(w.da));
        ws.reverse().forEach(w => nbAdd(w));
        sv.disabled = true; sv.textContent = ws.length ? `✓ ${ws.length} ord gemt i Mine ord` : "✓ Ordene er allerede i Mine ord";
      };
      box.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    if (learnOk) $("#learnBtn").onclick = openLearn;
  }

  // ---------- Writing ----------
  // EN buttons open a pop-up with an English translation (writing tasks, model answers, reading tasks).
  const taskEnBtn = w => PD2.TASK_EN && PD2.TASK_EN[w.id]
    ? `<button class="btn ghost sm task-en-btn" data-task-en="${esc(w.id)}" aria-haspopup="dialog">🇬🇧 EN</button>` : "";
  const allWriting = () => Object.values(PD2.EXAMS).flatMap(e => e.WRITING);
  function openEnPop(title, bodyHtml, plain) {
    closeTaskEn();
    const box = document.createElement("div");
    box.className = "pop-overlay"; box.id = "taskEnPop";
    box.innerHTML = `<div class="pop" role="dialog" aria-modal="true" aria-label="${plain ? esc(title) : "English translation"}"${plain ? "" : ' lang="en"'}>
        <button class="pop-x" aria-label="${plain ? "Luk" : "Close"}">✕</button>
        <h3>${plain ? "" : "🇬🇧 "}${esc(title)}</h3>${bodyHtml}
        <div class="row" style="justify-content:flex-end"><button class="btn write sm pop-ok">OK</button></div>
      </div>`;
    document.body.appendChild(box);
    box.onclick = e => { if (e.target === box || e.target.closest(".pop-x,.pop-ok")) closeTaskEn(); };
    $(".pop-ok", box).focus();
  }
  const enParas = t => t.split(/\n\s*\n/).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  function showTaskEn(id) {
    const w = allWriting().find(x => x.id === id), t = PD2.TASK_EN[id];
    if (t) openEnPop(`${w ? w.title : "Task"} – in English`, `<p>${esc(t.s)}</p>
        <h4>You must write about:</h4><ul>${t.p.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`);
  }
  function showModelEn(id) {
    const w = allWriting().find(x => x.id === id), en = PD2.MODEL_EN && PD2.MODEL_EN[id];
    if (en) openEnPop(`${w ? w.title : ""} – model answer in English`, `<div class="pop-model">${enParas(en)}</div>`);
  }
  // ---------- Model answer in 4 steps: simple English → Danish → sentence by sentence → things to remember ----------
  // Built from the sentence-by-sentence lessons in PD2.LISTEN (da, en, note, words). The "↔" hints compare
  // Danish with English using a few safe patterns (word order, ikke-placement, -ing, have/be, -s passive).
  const CMP_SUBJ = "jeg|du|han|hun|vi|I|de|man|det|der|den";
  const CMP_EN_SUBJ = { jeg: "I", du: "you", han: "he", hun: "she", vi: "we", I: "you", de: "they", man: "you", det: "it", der: "there", den: "it" };
  const CMP_HAVE = [["har travlt", "be busy"], ["har det godt", "be well"], ["har det fint", "be fine"], ["har det bedre", "feel better"], ["har ret", "be right"], ["har lyst til", "feel like"], ["har åbent", "be open"], ["har fri", "be off (work)"], ["har brug for", "need"], ["har fødselsdag", "it is … birthday"], ["har svært ved", "find it hard to"]];
  const CMP_LINK = ["fordi", "men", "derfor", "desuden", "derudover", "også", "for det første", "for det andet", "for det tredje", "til sidst", "først", "bagefter", "hvis", "når", "selvom", "endelig", "alligevel", "heldigvis", "desværre", "så"];
  const CMP_END = /^(med venlig hilsen|venlig hilsen|mange hilsner|mange hilsener|kærlig hilsen|de bedste hilsner|hilsen|kh|vh)\b/i;
  // Plain words for the sentence notes in the model answer steps: no grammar terms.
  const capM = (m, t) => /^[A-Z]/.test(m) ? t[0].toUpperCase() + t.slice(1) : t;
  const PLAIN = [
    [/\bsubject line\b/gi, "'Emne' line (the title of the e-mail)"],
    [/\b(?:the |a )?passive(?: form)? with 'blive'(?: \+ verb form after har| \+ (?:past )?participle)?/gi, m => capM(m, "'blive' + verb form (= is …-ed)")],
    [/\b(?:the |a )?passive(?:-like)?(?: verb)?(?: form)?(?: with)? -s(?: form)?\b/gi, m => capM(m, "the -s form (= is …-ed)")],
    [/\b(?:the |a )?passive(?:-like)?(?: verb)?(?: form)?\b/gi, m => capM(m, "the 'is …-ed' form")],
    [/\b(?:an )?indirect questions?\b/gi, m => capM(m, "a question inside a sentence")],
    [/\binversion after ([^:.]+):/gi, (m, a) => capM(m, `after ${a} the verb comes first:`)],
    [/\binversion after\b/gi, m => capM(m, "the verb comes first after")],
    [/\b(gives|has|causes|with) inversion\b/gi, (m, v) => v.toLowerCase() === "with" ? "with the verb first" : "puts the verb first"],
    [/\binversion:/gi, m => capM(m, "verb first:")], [/\binver(?:sion|ted)\b/gi, m => capM(m, "verb first")],
    [/\bsubordinate clauses?\b|\bsub-clauses?\b/gi, "at/fordi/når part"], [/\bsubordinate\b/gi, "at/fordi/når"],
    [/\bmain clauses\b/gi, "normal sentences"], [/\bmain clause\b/gi, "normal sentence"],
    [/(\S+)-clause\b/g, "$1 part"], [/\bclauses\b/gi, "parts"], [/\bclause\b/gi, "part"],
    [/\b(?:the )?(?:present perfect(?: tense)?|perfect tense|perfect)\b(?! (?:for|match|fit|place|time|way|day))/gi, m => capM(m, "the 'har' form (has done)")],
    [/\bpast participles?\b|\bparticiples?\b/gi, "verb form after har"],
    [/\bpast tense\b/gi, m => capM(m, "past form")], [/\bpresent[- ]tense\b/gi, m => capM(m, "now form")],
    [/\b(in )?the infinitive\b/gi, (m, a) => a ? "in the basic form" : "the basic form"], [/\binfinitives?\b/gi, "basic verb"],
    [/\bmodal verbs?\b/gi, "helper verb"], [/\bmodal\b/gi, "helper"], [/\bauxiliary\b/gi, "helper"],
    [/\b(?:dummy )?subjects?\b/gi, "person"],
    [/\bobject form\b/gi, "'me/him' form"], [/\b(?:the |an )?objects?\b/gi, m => capM(m, "the word after the verb")],
    [/\badverbs\b/gi, "small words (ikke, også …)"], [/\badverb\b/gi, "small word"],
    [/\bprepositions?\b/gi, "small word (i, på, til …)"], [/\bconjunctions?\b/gi, "linking word"],
    [/\bimperatives\b/gi, "order forms"], [/\bimperative\b/gi, "order form"],
    [/\bis reflexive\b/gi, "goes with mig/dig/sig"], [/\breflexive\b/gi, "mig/dig/sig"],
    [/\b(?:definite plural|plural definite)\b/gi, "'the' form for more than one"], [/\bindefinite\b/gi, "without 'the'"], [/\bdefinite\b/gi, "'the'"],
    [/\b(?:definite |indefinite )?articles?\b/gi, "'a/the' word"],
    [/\bplural nouns\b/gi, "words for more than one"], [/\bthe plural of\b/gi, "more than one"], [/\bplural\b/gi, "more than one"], [/\bsingular\b/gi, "one"],
    [/\bgenitive\b/gi, "owner"], [/\bpossessive\b/gi, "owner"],
    [/\bcomparatives?\b/gi, m => capM(m, "'more' form")], [/\bsuperlatives?\b/gi, m => capM(m, "'most' form")],
    [/\bnouns\b/gi, "naming words"], [/\bnoun\b/gi, "naming word"], [/\badjectives\b/gi, "describing words"], [/\badjective\b/gi, "describing word"],
    [/\bpronouns?\b/gi, "word like jeg/du/han"], [/\bneuter\b/gi, "et-"], [/\bcommon gender\b/gi, "en-"],
    [/\binformal\b/gi, "friendly"], [/\bformal\b/gi, "polite"], [/\bV2\b/g, "verb second"],
  ];
  const plain = s => PLAIN.reduce((t, [re, to]) => t.replace(re, to), s || "")
    .replace(/\ba (at\/)/g, "an $1").replace(/\ban (at\/)/g, "an $1").replace(/\bthe the\b/gi, "the").replace(/verb first, verb second/g, "verb first").replace(/\(has done\) tense/g, "(has done)").replace(/\b(an?|the) (the|an?) /gi, "$1 ").replace(/\b([Aa]) the\b/g, "$1");
  function cmpAnalyse(l) {
    const da = l.da, en = l.en || "", note = l.note || "", tags = [];
    const fronted = /\?\s*$/.test(da) ? null : da.match(/^([A-ZÆØÅ][^,:;!?]*?)\s+(\p{L}+)\s+(jeg|du|han|hun|vi|I|man)\b/u);
    const clauseFirst = da.match(new RegExp(`^(Hvis|Når|Da|Selvom|Fordi|Efter at|Før|Inden|Mens)\\b[^,]*,\\s+(?:så\\s+)?(\\p{L}+)\\s+(${CMP_SUBJ})\\b`, "u"));
    const noteHasOrder = /verb (comes|is) (before|next|second)|before the subject|inversion|→\s*\p{L}+ (jeg|du|han|hun|vi|de|man|det)/iu.test(note);
    if (clauseFirst) {
      tags.push({ k: "order", t: `↔ The «${clauseFirst[1].toLowerCase()}» part comes first, so the verb «${clauseFirst[2]}» comes next, before «${clauseFirst[3]}». English puts “${CMP_EN_SUBJ[clauseFirst[3]] || clauseFirst[3]}” first.`, ex: `${clauseFirst[2]} ${clauseFirst[3]}` });
    } else if (fronted && !/^(jeg|du|han|hun|vi|de|man|og|men|eller|for|tak|kære|hej|hvis|når|da|selvom|fordi|at)\b/i.test(fronted[1]) && !/\b(jeg|du|han|hun|vi|de|man|og|eller)$/i.test(fronted[1]) && !/^(og|eller|men|som|at|end|til|med|for|på|i|af|fra|om|ved|hos|mod|med)$/i.test(fronted[2]) && fronted[1].split(/\s+/).length <= 5) {
      tags.push({ k: "order", t: `↔ The sentence starts with «${fronted[1]}», so the verb «${fronted[2]}» comes before «${fronted[3]}». English puts “${CMP_EN_SUBJ[fronted[3]] || fronted[3]}” first.`, ex: `${fronted[1]} ${fronted[2]} ${fronted[3]}` });
    }
    if (noteHasOrder && tags.length && tags[tags.length - 1].k === "order") tags[tags.length - 1].quiet = true;
    const adv = da.match(new RegExp(`\\b(at|fordi|hvis|når|selvom|om|så|hvor|som)\\s+(${CMP_SUBJ}|[A-ZÆØÅ]\\p{L}+)\\s+(ikke|aldrig|altid|også|gerne|kun|allerede|tit|ofte|snart|stadig)\\s+(\\p{L}+)`, "u"));
    if (adv) tags.push({ k: "ikke", t: `↔ After «${adv[1]}», the word «${adv[3]}» comes BEFORE the verb «${adv[4]}». In a normal sentence it comes after the verb: «jeg kan ${adv[3]}».`, ex: `${adv[1]} ${adv[2]} ${adv[3]} ${adv[4]}`, quiet: /before the verb/i.test(note) });
    const ing = da.match(/\b(til|for|om|af|på|med|ved|uden|end)\s+at\s+(\p{L}+)/u);
    if (ing && /\b\p{L}{2,}ing\b/u.test(en)) tags.push({ k: "ing", t: `↔ English “…-ing” = Danish «${ing[1]} at ${ing[2]}». Danish has no -ing.`, ex: `${ing[1]} at ${ing[2]}`, quiet: /-ing/.test(note) });
    else if (/\b(am|are|is|'m|'re)\s+\p{L}+ing\b/u.test(en) && !/\b(going to)\b/.test(en)) tags.push({ k: "cont", t: "↔ English “I am writing” = Danish «jeg skriver». Danish has no -ing.", quiet: /-ing/.test(note) });
    const hv = CMP_HAVE.find(([d]) => da.toLowerCase().includes(d));
    if (hv) tags.push({ k: "have", t: `↔ Danish says «${hv[0]}» (with “har”). English says “${hv[1]}”.`, ex: hv[0] });
    const pas = da.match(/\b(kan|skal|må|bør|vil|kunne|skulle)\s+(\p{L}{3,}es)\b/u) || da.match(/\b(søges|udlejes|sælges|tilbydes|efterlyses|anbefales|ønskes)\b/u);
    if (pas && !/^(mødes|ses|synes|findes|færdes|lykkes|trives|skændes|enes|længes|skilles|samles)$/.test(pas[pas.length - 1])) tags.push({ k: "pas", t: `↔ «${pas[pas.length - 1]}»: an -s at the end means “is …-ed” (søges = is wanted).`, ex: pas[pas.length - 1], quiet: /passive/i.test(note) });
    return tags;
  }
  function modelLines(w) {
    const L = PD2.LISTEN && PD2.LISTEN[w.id];
    if (L) return L.lines;
    // Fallback: split the Danish and English texts into sentences and pair them when they line up.
    const split = t => t.split(/\n\s*\n/).flatMap(p => p.split(/(?<=[.!?])\s+|\n/).map((s, i) => ({ s: s.trim(), p: i === 0 })).filter(x => x.s));
    const da = split(w.model || ""), en = split((PD2.MODEL_EN && PD2.MODEL_EN[w.id]) || "");
    return da.map((x, i) => ({ da: x.s, en: da.length === en.length ? en[i].s : "", p: x.p }));
  }
  function modelSteps(w, tpl) {
    const lines = modelLines(w);
    const paras = key => { const out = []; lines.forEach((l, i) => { if (i === 0 || l.p) out.push([]); out[out.length - 1].push(l[key] || ""); }); return out.map(p => p.join(" ").trim()).filter(Boolean); };
    const enP = paras("en"), all = lines.map(l => ({ l, tags: cmpAnalyse(l) }));
    // Things to remember: the start and end, the patterns found in this answer, linking words, phrases, the task check.
    const husk = [];
    const first = lines[0] && lines[0].da, endIdx = lines.findIndex(l => CMP_END.test(l.da.trim()));
    const greet = lines.find(l => /^(kære|hej|hejsa|goddag|til)\b/i.test(l.da.trim()));
    if (greet || endIdx >= 0) husk.push(`<b>Start and end:</b> ${greet ? `start with «${esc(greet.da)}»` : ""}${greet && endIdx >= 0 ? " · " : ""}${endIdx >= 0 ? `end with «${esc(lines[endIdx].da)}» + your name` : ""}. No comma after the name.`);
    else if (first && countWords(first) <= 8) husk.push(`<b>Start:</b> a short headline, like «${esc(first)}».`);
    const by = k => all.flatMap(x => x.tags.filter(t => t.k === k).map(t => t.ex)).filter(Boolean);
    const exs = a => a.slice(0, 3).map(e => `«${esc(e)}»`).join(", ");
    const o = by("order"); if (o.length) husk.push(`<b>Verb first after a start word:</b> if you start with «Derfor», «I dag», «Desuden» or a «hvis/når» part, put the verb before jeg/du/vi (here: ${exs(o)}).`);
    const ik = by("ikke"); if (ik.length) husk.push(`<b>After «at», «fordi», «hvis»:</b> put ikke / også / gerne BEFORE the verb (${exs(ik)}). In a normal sentence it comes after: «jeg kan ikke».`);
    const ing = by("ing"); if (ing.length || all.some(x => x.tags.some(t => t.k === "cont"))) husk.push(`<b>No -ing in Danish:</b> “I am writing” = «jeg skriver»; “looking forward to hearing” = «glæder mig til at høre»${ing.length ? ` (${exs(ing)})` : ""}.`);
    const hv = by("have"); if (hv.length) husk.push(`<b>Danish says «har» where English says “be”:</b> ${exs(hv)}.`);
    const ps = by("pas"); if (ps.length) husk.push(`<b>-s at the end = “is …-ed”:</b> ${exs(ps)}.`);
    const low = " " + w.model.toLowerCase().replace(/[.,!?:;]/g, " ") + " ";
    const links = CMP_LINK.filter(x => low.includes(` ${x} `));
    if (links.length) husk.push(`<b>Linking words used:</b> ${links.map(x => `«${esc(x)}»`).join(", ")} – use them in your own text too. They give points.`);
    const ph = (w.phrases || []).filter(p => low.includes(" " + p.toLowerCase().replace(/[.,!?:;…]/g, " ").trim().split(/\s+/).slice(0, 2).join(" "))).slice(0, 5);
    if (ph.length) husk.push(`<b>Phrases to learn by heart:</b> ${ph.map(p => `«${esc(p)}»`).join(" · ")}`);
    husk.push(`<b>Check before you hand in:</b> answer all ${(w.points || []).length} points · write ${w.minWords ? `${w.minWords}–${w.maxWords || ""} words` : "enough words"} (this answer: ${countWords(w.model)}) · big letter at the start and full stop at the end of every sentence.`);
    const step = (n, ico, title, sub, body, open) => `<details class="mstep"${open ? " open" : ""}><summary><span class="mstep-n">${n}</span> ${ico} <b>${title}</b> <span class="small muted">${sub}</span></summary><div class="mstep-body">${body}</div></details>`;
    return `<div class="msteps">
      ${step(1, "🇬🇧", "Først på engelsk", "– enkle sætninger", `<div class="model" lang="en">${enP.map(p => esc(p)).join("\n\n")}</div>`, true)}
      ${step(2, "🇩🇰", "Så på dansk", `– det samme modelsvar (${countWords(w.model)} ord)`, `${tpl ? `<p class="small muted">Følger skabelonen <b>${esc(tpl.name)}</b>. <mark class="fixed">Markeret</mark> = faste vendinger, som du kan lære udenad.</p>` : ""}<div class="model">${tpl ? markFixed(w.model, tpl) : esc(w.model)}</div>`, true)}
      ${step(3, "🔍", "Sætning for sætning", "– engelsk → dansk, og hvad der ændrer sig", `<ol class="cmp-list">${all.map(({ l, tags }) => `<li class="cmp${l.p ? " cmp-p" : ""}">
          ${l.en ? `<div class="cmp-en" lang="en">🇬🇧 ${esc(l.en)}</div>` : ""}<div class="cmp-da">🇩🇰 ${esc(l.da)}</div>
          ${l.note || tags.some(t => !t.quiet) || (l.words && l.words.length) ? `<div class="cmp-notes" lang="en">${l.note ? `<div>💡 ${esc(plain(l.note))}</div>` : ""}${tags.filter(t => !t.quiet).map(t => `<div class="cmp-tag">${esc(t.t)}</div>`).join("")}${l.words && l.words.length ? `<div class="cmp-words">${l.words.map(([a, b]) => `<span><b>${esc(a)}</b> = ${esc(b)}</span>`).join("")}</div>` : ""}</div>` : ""}
        </li>`).join("")}</ol>`, false)}
      ${step(4, "✅", "Husk", "– det vigtigste fra dette svar", `<ul class="husk" lang="en">${husk.map(h => `<li>${h}</li>`).join("")}</ul>`, true)}
    </div>`;
  }
  // Reading: part "text" = instruction + text/sections, part "q" = the questions.
  function showReadingEn(id, part) {
    const r = Object.values(PD2.EXAMS).flatMap(e => e.READING).find(x => x.id === id), t = PD2.READING_EN && PD2.READING_EN[id];
    if (!r || !t) return;
    const gapsEn = s => esc(s).replace(/\[\[(\d+)\]\]/g, '<b class="gap-en">($1) ____</b>');
    if (part === "text") {
      const secs = (t.sections || []).map(sec => `<h4>${esc(sec.heading || "")}</h4>${(sec.cards || []).map(c =>
        `<div class="pop-card"><b>${esc(c.title || "")}</b>${c.sub ? `<div class="small muted">${esc(c.sub)}</div>` : ""}<div>${esc(c.body || "")}</div>${c.facts ? `<div class="small">${esc(c.facts)}</div>` : ""}</div>`).join("")}`).join("");
      const text = t.text ? t.text.split(/\n\s*\n/).map(p => `<p>${gapsEn(p).replace(/\n/g, "<br>")}</p>`).join("") : "";
      openEnPop(`${t.title || r.title} – text in English`, `${t.instruction ? `<p class="pop-instr">${esc(t.instruction)}</p>` : ""}${text}${secs}`);
    } else {
      let qn = 0;
      const items = r.questions.map((q, i) => {
        const e = (t.questions || [])[i] || {};
        if (q.type === "gaps") return "";
        if (q.type === "match") return `<li class="pop-q"><b>${esc(e.q || "")}</b><ul>${(e.items || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul></li>`;
        qn++;
        const num = q.n !== undefined ? q.n : qn;
        const opts = e.options ? `<ol type="a">${e.options.map(o => `<li>${esc(o)}</li>`).join("")}</ol>`
          : q.type === "tf" ? `<div class="small muted">True / False / Not in the text</div>` : "";
        return `<li class="pop-q" value="${num}">${esc(e.q || "")}${opts}</li>`;
      }).join("");
      openEnPop(`${t.title || r.title} – questions in English`, items ? `<ol class="pop-qs">${items}</ol>` : `<p>${esc(t.instruction || "")}</p>`);
    }
  }
  const readingEnBtn = (r, part) => PD2.READING_EN && PD2.READING_EN[r.id]
    ? `<button class="btn ghost sm task-en-btn" data-reading-en="${esc(r.id)}" data-part="${part}" aria-haspopup="dialog">🇬🇧 EN</button>` : "";
  function closeTaskEn() { const b = $("#taskEnPop"); if (b) b.remove(); }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-task-en],[data-model-en],[data-reading-en]");
    if (!b) return;
    e.preventDefault();
    if (b.dataset.taskEn) showTaskEn(b.dataset.taskEn);
    else if (b.dataset.modelEn) showModelEn(b.dataset.modelEn);
    else showReadingEn(b.dataset.readingEn, b.dataset.part);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeTaskEn(); });
  window.addEventListener("hashchange", closeTaskEn);

  function writingList() {
    // Tasks from the newest exam (recalled by learners) first, then the numbered sets.
    const by = d => EX().WRITING.filter(w => w.delprove === d).sort((a, b) => (b.recalled ? 1 : 0) - (a.recalled ? 1 : 0));
    const item = w => {
      const res = S.writing[w.id];
      const sc = res && res.best ? `<span class="score-badge full">${res.best}</span>` : res && res.draft ? `<span class="score-badge">Kladde</span>` : `<span class="score-badge">Ny</span>`;
      return `<a class="list-item" href="#/writing/${w.id}">
        <span class="ico">${w.real ? "🏛️" : w.delprove === 1 ? "✉️" : "📝"}</span>
        <span class="meta"><b>${esc(w.title)}</b>${w.real ? ' <span class="tag real">Rigtig prøve</span>' : w.recalled ? ` <span class="tag real">Fra prøven ${esc(w.recalled)}</span>` : ""}<span class="small muted">${esc(w.kind)} · ${w.minWords}-${w.maxWords} ord</span></span>${sc}</a>`;
    };
    const view = pref(LIST_VIEW, "type");
    const partLabel = d => ((typeof FMT !== "undefined" && FMT[S.exam] && FMT[S.exam].parts) || {})[d] || META().writingParts[d];
    const typeView = d => {
      const cats = new Map();
      by(d).forEach(w => { const c = wCat(w); if (!cats.has(c)) cats.set(c, []); cats.get(c).push(w); });
      return [...cats.entries()].sort((a, b) => b[1].filter(w => w.real || w.recalled).length - a[1].filter(w => w.real || w.recalled).length || b[1].length - a[1].length)
        .map(([c, ws]) => { const done = ws.filter(w => S.writing[w.id] && S.writing[w.id].best).length; return `<details class="fmt list-type"><summary><b>${esc(c)}</b><span class="cnt">${ws.length} ${ws.length === 1 ? "opgave" : "opgaver"}</span>${done ? `<span class="cnt ok">✓ ${done} bedømt</span>` : ""}</summary>
          <div class="mini-rows">${ws.map(w => {
            const res = S.writing[w.id];
            const sc = res && res.best ? `<span class="score-badge full">${res.best}</span>` : res && res.draft ? `<span class="score-badge">Kladde</span>` : `<span class="score-badge">Ny</span>`;
            const badge = w.recalled ? `🆕 ${esc(w.recalled)}` : w.real ? (w.set ? `🏛️ Sæt ${w.set}` : "🏛️ Prøve") : "✉️ Øvelse";
            const label = w.title.replace(/\s*\((Sæt \d+|[a-zæøå.\- ]*\d{4})\)\s*$/i, "").replace(/^(A|B|2A|2B|Delprøve \d):\s*/, "");
            return miniRow(`#/writing/${w.id}`, badge, esc(label), `${w.minWords}–${w.maxWords} ord`, sc);
          }).join("")}</div></details>`; }).join("");
    };
    app.innerHTML = `
      <h1>✍️ Skrivning <span class="tag">${META().name} · ${META().cefr}</span></h1>
      <p class="muted">Skriv din tekst, få live-feedback fra skrivecoachen, og bedøm dig selv med de samme kriterier som censor bruger.
      Ordantallene er vejledende øvemål. Følg altid instruktionen på din egen prøve.</p>
      ${EX().WRITING.some(w => w.tpl) ? `<a class="task write tpl-link tool-card" href="#/writing/skabeloner">
        <span class="emoji">📋</span>
        <h2>Skabeloner – lær dem udenad</h2>
        <p class="muted" style="margin:0">Én fast start, faste afsnit og én fast slutning til hver teksttype: ${esc(Object.values(PD2.TEMPLATES).filter(t => EX().WRITING.some(w => w.tpl === t.id)).map(t => t.name.toLowerCase()).join(", "))}. Lær dem, så skriver du hurtigere og sikrere til prøven.</p>
      </a>` : ""}
      ${PD2.SENTENCE_BANK && S.exam !== "pd1" ? `<a class="task write tpl-link tool-card" href="#/saetninger">
        <span class="emoji">💬</span>
        <h2>Sætningsbank – sætninger til alle opgaver</h2>
        <p class="muted" style="margin:0">Korte sætninger, du kan bruge igen og igen: «Der er lyst og hyggeligt.», «Der er gode naboer.», «Fordelen er, at …», «Jeg synes, at …, fordi …» og mange flere.</p>
      </a>` : ""}
      ${PD2.LISTEN && EX().WRITING.some(w => PD2.LISTEN[w.id]) ? `<div class="grid grid-2 listen-cards">${[1, 2].map(d => `<a class="task write tool-card" href="#/lyt/${d}">
        <span class="emoji">🎧</span><h2>Lyt til modelsvar · Delprøve ${d}</h2>
        <p class="muted" style="margin:0">Hør modelsvarene langsomt, sætning for sætning, med grammatik og engelsk oversættelse.</p></a>`).join("")}</div>` : ""}
      ${viewSwitch("writing", view)}
      ${view === "type" ? `<div class="fmt-tree list-tree">${[1, 2].map(d => `<details class="fmt fmt-write" open><summary><b>✍️ ${esc(partLabel(d))}</b></summary>${typeView(d)}</details>`).join("")}</div>`
        : [1, 2].map(d => `
        <h2 style="margin-top:22px">${esc(META().writingParts[d])}</h2>
        <div class="stack">${by(d).map(item).join("")}</div>`).join("")}`;
  }

  const GREET = /^\s*(hej|kære|til|goddag|dav|hejsa)\b/i;
  const CLOSE = /(hilsen|mvh|kh\b|knus|vh\b)/i;
  const isLetter = w => /mail|klage|ansøgning|brev|afbud/i.test(w.kind + " " + w.title);

  // ---------- Grammatik-tjek: typical learner mistakes found with simple rules ----------
  const G_SUBJ = "jeg|du|han|hun|vi|de|man|det|den|der";
  const G_FIN = "er|har|kan|vil|skal|må|bør|var|havde|kunne|ville|skulle|måtte|gør|gjorde|kommer|kom|bliver|blev|går|gik|får|fik|ved|vidste|tror|synes|bor|arbejder";
  const G_ADV = "ikke|aldrig|altid|også|gerne|tit|ofte|bare|kun|allerede|stadig|nok|egentlig|faktisk|heller ikke";
  const G_SUB = "fordi|hvis|når|selvom|selv om|mens|eftersom|da|om|at|hvor|hvad|hvorfor|hvordan|hvornår|som";
  const G_FRONT = "i dag|i går|i morgen|i aften|i weekenden|i sommer|i vinter|nu|derfor|så|bagefter|desværre|heldigvis|senere|først|til sidst|tit|ofte|normalt|om morgenen|om aftenen|om eftermiddagen|om dagen|om lørdagen|om søndagen|næste uge|næste år|sidste år|sidste uge|for to år siden|efter arbejde|efter skole|i danmark|hjemme|måske|desuden|alligevel|endelig";
  const ET_NOUNS = "hus|barn|job|arbejde|år|problem|værelse|køkken|kursus|firma|møde|sted|spørgsmål|billede|hotel|tog|land|sprog|liv|område|tilbud|kort|brev|vindue|bord|bad|badeværelse|toilet|praktiksted|forslag|svar|øjeblik|hold|bibliotek|museum|supermarked|center|apartment|teater|loppemarked|opslag|fællesskab|venskab";
  const EN_NOUNS = "bil|lejlighed|dag|uge|skole|by|familie|mand|kvinde|ven|veninde|mail|e-mail|klage|invitation|restaurant|butik|time|aften|morgen|nabo|kollega|chef|lærer|ting|tur|fest|have|cykel|telefon|stol|seng|computer|bog|film|pris|plads|uddannelse|praktik|ansøgning|annonce|dato|adresse|ferie|weekend|kat|hund|stue|sofa";
  const ADJ_T = "stor|god|ny|dejlig|fin|flot|sjov|hyggelig|billig|dyr|lang|kort|varm|kold|rolig|travl|venlig|smuk|pæn|stille|grøn|rød|lys|mørk";
  function grammarIssues(text) {
    const out = [], seen = new Set();
    const add = (re, fn) => { let m; re.lastIndex = 0; while ((m = re.exec(text))) { const r = fn(m); if (!r) continue; const sub = r.sub || m[0], at = m.index + m[0].indexOf(sub); if (!seen.has(at)) { seen.add(at); out.push(Object.assign({ at, len: sub.length, text: sub }, r)); } } };
    // 1. Ledsætning: subjekt + ikke/altid … før verbet (fordi jeg har ikke → fordi jeg ikke har)
    add(new RegExp(`\\b(${G_SUB})\\s+(${G_SUBJ})\\s+(${G_FIN})\\s+(${G_ADV})\\b`, "gi"), m => ({
      fix: `${m[1]} ${m[2]} ${m[4]} ${m[3]}`, da: `Efter «${m[1].toLowerCase()}» er det en ledsætning: «${m[4]}» skal stå før verbet.`, en: `In a subordinate clause the adverb comes before the verb.` }));
    // 2. Hovedsætning: Jeg ikke har → Jeg har ikke
    add(new RegExp(`(?:^|[.!?]\\s+|\\n)((${G_SUBJ})\\s+(${G_ADV})\\s+(${G_FIN}))\\b`, "gi"), m => ({
      sub: m[1], fix: `${m[2]} ${m[4]} ${m[3]}`, da: `I en hovedsætning står verbet først: «${m[2]} ${m[4]} ${m[3]}».`, en: `In a main clause the verb comes before ikke/altid etc.` }));
    // 3. Manglende inversion: I dag jeg skal → I dag skal jeg
    add(new RegExp(`(?:^|[.!?]\\s+|\\n)(${G_FRONT}),?\\s+(${G_SUBJ})\\s+(${G_FIN}|\\p{L}+(?:er|ede|te))\\b`, "giu"), m => {
      if (/^(så|da)$/i.test(m[1]) && /^(det|der)$/i.test(m[2])) return null;
      return { sub: m[0].replace(/^[.!?\s]+/, ""), fix: `${m[1]} ${m[3]} ${m[2]}`, da: `Når sætningen starter med «${m[1]}», kommer verbet før subjektet (inversion): «${m[1]} ${m[3]} ${m[2]}».`, en: `After a fronted time word or adverb, the verb comes second (before the subject).` };
    });
    // 4. en/et
    add(new RegExp(`\\b(en)\\s+(${ET_NOUNS})\\b`, "gi"), m => ({ fix: `et ${m[2]}`, da: `«${m[2]}» er et et-ord: et ${m[2]}.`, en: `"${m[2]}" takes et.` }));
    add(new RegExp(`\\b(et)\\s+(${EN_NOUNS})\\b`, "gi"), m => ({ fix: `en ${m[2]}`, da: `«${m[2]}» er et en-ord: en ${m[2]}.`, en: `"${m[2]}" takes en.` }));
    add(new RegExp(`\\ben\\s+(${ADJ_T})\\s+(${ET_NOUNS})\\b`, "giu"), m => ({ fix: `et ${m[1]}t ${m[2]}`, da: `«${m[2]}» er et et-ord, og tillægsordet får -t: et ${m[1]}t ${m[2]}.`, en: `"${m[2]}" takes et, and the adjective takes -t.` }));
    add(new RegExp(`\\bet\\s+(${ADJ_T})\\s+(\\p{L}+)`, "giu"), m => ({ fix: `et ${m[1]}t ${m[2]}`, da: `Efter «et» får tillægsordet -t: et ${m[1]}t ${m[2]}.`, en: `After "et" the adjective takes -t.` }));
    add(new RegExp(`\\ben\\s+(${ADJ_T})t\\s+(\\p{L}+)`, "giu"), m => ({ fix: `en ${m[1]} ${m[2]}`, da: `Efter «en» har tillægsordet ingen endelse: en ${m[1]} ${m[2]}.`, en: `After "en" the adjective has no ending.` }));
    // 5. Modalverbum + at (jeg kan at svømme → jeg kan svømme)
    add(/\b(kan|vil|skal|må|bør|kunne|ville|skulle|måtte)\s+at\s+(\p{L}+)/giu, m => ({ fix: `${m[1]} ${m[2]}`, da: `Efter «${m[1]}» kommer verbet uden «at».`, en: `No "at" after a modal verb (kan, vil, skal …).` }));
    // 6. siden + antal år (siden 3 år → i 3 år)
    add(/\bsiden\s+(\d+|et|to|tre|fire|fem|seks|syv|otte|ni|ti)\s+(år|måneder|uger|dage)\b/gi, m => ({ fix: `i ${m[1]} ${m[2]}`, da: `Om en periode siger man «i ${m[1]} ${m[2]}» (eller «for ${m[1]} ${m[2]} siden»).`, en: `Use "i ... år" for a period, not "siden".` }));
    // 7. lyst at → lyst til at; glad i at
    add(/\blyst\s+at\b/gi, () => ({ fix: "lyst til at", da: "Man har «lyst til at» gøre noget.", en: `"have lyst til at" = want to.` }));
    add(/\binteresseret for\b/gi, () => ({ fix: "interesseret i", da: "Man er «interesseret i» noget.", en: `"interested in" = interesseret i.` }));
    // 8. Stort bogstav efter punktum
    add(/[.!?]\s+([a-zæøå])/g, m => {
      const before = text.slice(Math.max(0, m.index - 12), m.index + 1);
      if (/(\b(kl|kr|pr|ca|fx|evt|nr|tlf|mv|osv|etc|dvs|jf|vedr|pga|ift|mht|inkl|st|th|tv|sal|mr|mrs|d|f\.eks|bl\.a|m\.v|o\.l|e\.l|p\.t|s\.u|a\.s|aps|j\.p)|\d)\.$/i.test(before)) return null;
      return { fix: m[0].slice(0, -1) + m[1].toUpperCase(), da: "Efter punktum starter en ny sætning med stort bogstav.", en: "Capital letter after a full stop." };
    });
    return out.sort((a, b) => a.at - b.at);
  }
  // Text with the found mistakes underlined.
  function grammarMarked(text, issues) {
    let html = "", pos = 0;
    issues.forEach((g, i) => {
      if (g.at < pos) return;
      html += esc(text.slice(pos, g.at)) + `<mark class="gerr" title="${esc(g.da)}">${esc(text.slice(g.at, g.at + g.len))}<sup>${i + 1}</sup></mark>`;
      pos = g.at + g.len;
    });
    return (html + esc(text.slice(pos))).replace(/\n/g, "<br>");
  }

  // ---------- 🔤 Stavekontrol (offline) ----------
  // Every Danish word form the app knows: exam texts, model answers, the listening lessons, the word lists
  // and all forms of the 500 verbs and 250 adjectives (~23,000 forms) + common endings and compounds.
  // Words not found are shown as "check the spelling", with the closest known word as a suggestion.
  let LEX = null;
  function lexicon() {
    if (LEX) return LEX;
    const set = new Set(), add = t => (String(t || "").toLowerCase().match(/[a-zæøåéü]+/g) || []).forEach(w => set.add(w));
    Object.values(PD2.EXAMS).forEach(E => ["READING", "WRITING", "SPEAKING_MONO", "SPEAKING_DIALOG", "SPEAKING_PICTURE", "SPEAKING_TOPIC"].forEach(k => add(JSON.stringify(E[k] || []))));
    [PD2.LISTEN, PD2.LISTEN_R].forEach(src => Object.values(src || {}).forEach(L => (L.lines || []).forEach(l => add(l.da))));
    (PD2.FREQ || []).forEach(f => add(f[0]));
    (PD2.GLOSSARY_RAW || "").split("\n").forEach(l => add(l.split("=")[0]));
    (PD2.VERBS || []).forEach(v => v.slice(0, 6).forEach(add));
    (PD2.ADJS || []).forEach(v => v.slice(0, 5).forEach(add));
    Object.values(PD2.TEMPLATES || {}).forEach(t => add(JSON.stringify(t)));
    return (LEX = set);
  }
  // Wrong past tense of irregular verbs: skrivede → skrev, gåede → gik, spisede → spiste.
  let WRONG_PAST = null;
  function wrongPast() {
    if (WRONG_PAST) return WRONG_PAST;
    const m = new Map(), L = lexicon();
    (PD2.VERBS || []).forEach(v => {
      const inf = v[0], past = String(v[2] || "").split(/[\/,]/)[0].trim(), stem = v[5] && v[5] !== "-" ? v[5] : inf.replace(/e$/, "");
      if (!past || /\s/.test(inf)) return;
      [stem + "ede", stem + "te", stem + "ed", inf + "de", inf + "dede", inf + "ede"].forEach(f => {
        if (f !== past && !String(v[2]).includes(f) && f.length > 3 && !m.has(f)) m.set(f, past);
      });
    });
    // Forms that are also real words (e.g. a noun) are left alone.
    // Forms found in the app's correct texts (or allowed double forms) are left alone.
    ["lærede", "turde", "kunne", "skulle", "ville", "måtte", "burde"].forEach(f => m.delete(f));
    for (const [f] of m) if (L.has(f)) m.delete(f);
    return (WRONG_PAST = m);
  }
  const SP_OK = "dk-spell-ok";
  const spellOk = () => new Set(pref(SP_OK).split(",").filter(Boolean));
  const SP_ENDS = ["erne", "ende", "ede", "este", "ene", "ere", "est", "en", "et", "ne", "er", "te", "de", "e", "s", "t", "r", "n"];
  function knownWord(w, deep) {
    const L = lexicon();
    if (L.has(w)) return true;
    for (const e of SP_ENDS) if (w.length - e.length >= 3 && w.endsWith(e) && L.has(w.slice(0, -e.length))) return true;
    // Compounds: sundhed + s + plejerske, arbejds + plads …
    if (!deep && w.length >= 7) for (let i = 3; i <= w.length - 3; i++) {
      if (!L.has(w.slice(0, i))) continue;
      const b = w.slice(i);
      if (knownWord(b, true) || (/^[se]/.test(b) && b.length > 3 && knownWord(b.slice(1), true))) return true;
    }
    return false;
  }
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let low = i;
      for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); low = Math.min(low, cur[j]); }
      if (low > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  const spCache = new Map();
  function spellSuggest(w) {
    if (spCache.has(w)) return spCache.get(w);
    const fm = freqMap(); let best = null, bd = 3;
    for (const c of lexicon()) {
      if (c[0] !== w[0] || Math.abs(c.length - w.length) > 2) continue;
      const d = lev(w, c, 2);
      if (d < bd || (d === bd && best && fm.has(c) && !fm.has(best))) { bd = d; best = c; }
    }
    const r = bd <= 2 ? best : null;
    spCache.set(w, r);
    return r;
  }
  // Unknown words in a text: [{ w, fix }]. Names (capital letter inside a sentence) and the word being typed are skipped.
  function spellIssues(text) {
    const ok = spellOk(), mine = new Set(nb().map(x => x.da.toLowerCase())), out = [], seen = new Set();
    const re = /[A-Za-zÆØÅæøåéü]+/g; let m;
    const typing = /[A-Za-zÆØÅæøå]$/.test(text);
    while ((m = re.exec(text))) {
      const raw = m[0], w = raw.toLowerCase();
      if (typing && m.index + raw.length === text.length) continue;
      if (w.length < 3 || seen.has(w) || ok.has(w) || mine.has(w)) continue;
      const before = text.slice(0, m.index).trimEnd();
      if (/^[A-ZÆØÅ]/.test(raw) && before && !/[.!?:\n]$/.test(before)) continue; // a name
      seen.add(w);
      const wp = wrongPast().get(w);
      if (wp) out.push({ w, raw, fix: wp, why: "datid" });
      else if (!knownWord(w)) out.push({ w, raw, fix: spellSuggest(w) });
      if (out.length >= 12) break;
    }
    return out;
  }

  // 📝 Has each point of the task been written about? Looks for the important words of the point in the text.
  const PT_STOP = new Set("hvad hvor hvordan hvorfor hvilke hvilken hvornår hvem dine dit din jeres deres eller også gerne kunne skal skriv skrive fortæl fortælle beskriv beskrive giver eksempel eksempler eventuelt mindst nogle noget andre anden andet være have dette denne disse både mellem efter inden under over med uden mener synes tror hvis fordi derfor".split(" "));
  const pointKeys = p => (p.toLowerCase().match(/[a-zæøå]+/g) || []).filter(t => t.length >= 4 && !PT_STOP.has(t));
  function missingPoints(text, w, ticks) {
    const low = text.toLowerCase();
    return w.points.map((p, i) => ({ p, i })).filter(({ p, i }) => {
      if ((ticks || []).includes(i)) return false;
      const k = pointKeys(p);
      return k.length && !k.some(x => low.includes(x.slice(0, Math.max(4, x.length - 2))));
    });
  }

  function analyse(text, w) {
    const words = countWords(text);
    const sentences = text.split(/[.!?]+(?:\s|$)/).map(s => s.trim()).filter(s => countWords(s) > 0);
    const paras = text.split(/\n\s*\n/).filter(p => p.trim()).length;
    const lower = " " + text.toLowerCase().replace(/[^a-zæøå\s]/g, " ").replace(/\s+/g, " ") + " ";
    const conns = PD2.CONNECTORS.filter(c => lower.includes(" " + c + " "));
    const capErr = (text.match(/[.!?]\s+[a-zæøå]/g) || []).length;
    const jegStarts = sentences.filter(s => /^jeg\b/i.test(s)).length;
    const avg = sentences.length ? words / sentences.length : 0;
    const checks = [];
    const inRange = words >= w.minWords && words <= w.maxWords;
    checks.push([inRange ? "ok" : words < w.minWords ? "warn" : "warn", inRange ? `Ordantal: ${words} – perfekt!` : words < w.minWords ? `Ordantal: ${words} – skriv mindst ${w.minWords}.` : `Ordantal: ${words} – lidt for langt (mål: ${w.maxWords}).`]);
    if (isLetter(w)) {
      checks.push([GREET.test(text) ? "ok" : "warn", GREET.test(text) ? "Du starter med en hilsen." : "Start med en hilsen, fx \"Kære …\" eller \"Hej …\"."]);
      checks.push([CLOSE.test(text.slice(-80)) ? "ok" : "warn", CLOSE.test(text.slice(-80)) ? "Du slutter med en hilsen." : "Slut af med fx \"Venlig hilsen\" og dit navn."]);
    }
    checks.push([conns.length >= 4 ? "ok" : "warn", conns.length >= 4 ? `Godt med bindeord (${conns.length} forskellige).` : `Brug flere bindeord (${conns.length} fundet). Prøv fordi, derfor, selvom, desuden.`]);
    if (words > 40) {
      checks.push([paras >= 3 ? "ok" : "warn", paras >= 3 ? `${paras} afsnit – god struktur.` : "Del teksten op i afsnit (lav en tom linje mellem afsnit)."]);
      checks.push([capErr === 0 ? "ok" : "warn", capErr === 0 ? "Store bogstaver efter punktum ser fine ud." : `${capErr} sted(er) mangler stort bogstav efter punktum.`]);
      if (sentences.length >= 4) checks.push([jegStarts / sentences.length <= .4 ? "ok" : "warn", jegStarts / sentences.length <= .4 ? "God variation i sætningsstarter." : "Mange sætninger starter med \"Jeg\". Prøv inversion: \"I weekenden spiser jeg …\"."]);
      checks.push([avg <= 22 ? "ok" : "warn", avg <= 22 ? `Sætningslængde: ca. ${Math.round(avg)} ord – fint.` : "Dine sætninger er meget lange. Del nogle af dem op."]);
    }
    const tpl = w.tpl && PD2.TEMPLATES[w.tpl];
    if (tpl && words > 20) {
      const low = text.toLowerCase(), used = tpl.marks.filter(m => low.includes(m.toLowerCase())).length;
      const enough = used >= Math.ceil(tpl.marks.length * 0.6);
      checks.push([enough ? "ok" : "warn", enough ? `Skabelonen: du bruger ${used} af ${tpl.marks.length} faste vendinger.` : `Skabelonen: ${used} af ${tpl.marks.length} faste vendinger. Tryk på "Vis skabelon" og brug den faste start og slutning.`]);
    }
    return { words, conns, checks };
  }

  const RUBRIC = {
    1: [["Instruktionen fulgt", "instr"], ["Pragmatisk færdighed", "s"], ["Diskursiv færdighed", "s"], ["Ordvalg", "s"], ["Syntaks", "s"], ["Morfologi", "s"], ["Retskrivning", "s"]],
    2: [["Instruktionen fulgt", "instr"], ["Pragmatisk færdighed", "s"], ["Retorisk organisering", "s"], ["Kohærens", "s"], ["Kohæsion", "s"], ["Ordvalg", "s"], ["Syntaks", "s"], ["Morfologi", "s"], ["Retskrivning", "s"]]
  };
  const RUBRIC_HELP = {
    "Pragmatisk færdighed": "Når teksten sit formål? Passer tonen til modtageren?",
    "Diskursiv færdighed": "Hænger teksten sammen, og er den let at følge?",
    "Retorisk organisering": "Indledning, midte og afslutning? Afsnit?",
    "Kohærens": "Er der en rød tråd i indholdet?",
    "Kohæsion": "Bruger du bindeord og henvisninger (den, det, derfor)?",
    "Ordvalg": "Passende og varierede ord?",
    "Syntaks": "Ordstilling: inversion, ledsætninger, placering af ikke.",
    "Morfologi": "Bøjning: en/et, flertal, verbernes tider.",
    "Retskrivning": "Stavning og tegnsætning."
  };
  const SCALE = ["Ringe", "Acceptabel", "God", "Særdeles god"];
  const INSTR = [["Nej", 0], ["Delvis", 1.5], ["Ja", 3]];
  function toGrade(a) {
    if (a >= 2.75) return "12"; if (a >= 2.3) return "10"; if (a >= 1.8) return "7";
    if (a >= 1.3) return "4"; if (a >= 0.9) return "02"; if (a >= 0.4) return "00"; return "-3";
  }

  function writingItem(id) {
    const w = findItem("WRITING", id);
    if (!w) return writingList();
    const st = S.writing[w.id] = S.writing[w.id] || { draft: "", ticks: [] };
    st.ticks = st.ticks || [];
    app.innerHTML = `
      <a class="back" href="#/writing">← Alle skriveopgaver</a>
      <h1>${esc(w.title)}</h1>
      <p class="muted">${w.real ? `<span class="tag real">Rigtig prøveopgave${w.set ? ` · Sæt ${w.set}` : ""}</span> ` : w.recalled ? `<span class="tag real">Fra prøven ${esc(w.recalled)}</span> ` : ""}<span class="tag">Delprøve ${w.delprove}</span> ${esc(w.kind)} · mål: ${w.minWords}-${w.maxWords} ord</p>
      <div class="writer">
        <div class="stack">
          <div class="card">
            <div class="instruction" style="background:var(--write-soft)">${esc(w.situation)}</div>
            ${w.image ? `<figure class="photo task-chart"><img src="${esc(w.image)}" alt="${esc(w.imageAlt || "Diagram til opgaven")}" loading="lazy"></figure>` : ""}
            ${w.recalled ? `<p class="small muted src-credit">Opgaven er fra den skriftlige prøve ${esc(w.recalled)}, genskabt efter hukommelsen af en kursist – ordlyden kan være lidt anderledes end på prøven. Modelsvaret er skrevet af DanskKlar.</p>` : ""}
            ${w.real ? `<p class="small muted src-credit">Opgaven er fra ${esc(PD2.EXAM_META[S.exam].full)}${w.set ? `, sæt ${w.set}` : ""} – offentliggjort af myndighederne som øvemateriale. Modelsvaret er skrevet af DanskKlar.</p>` : ""}
            <h3 style="margin-top:14px">Du skal skrive om:</h3>
            ${w.points.map((p, i) => `<label class="tick"><input type="checkbox" data-tick="${i}" ${st.ticks.includes(i) ? "checked" : ""}> <span>${esc(p)}</span></label>`).join("")}
            ${taskEnBtn(w)}
          </div>
          <div class="card">
            <div class="row" style="margin-bottom:8px">
              <b id="wc">0 ord</b><span class="spacer"></span>
              <button class="btn ghost sm" id="wtimer">⏱️ Start ${META().writingMinutes || 30} min</button><span class="timer" id="wtime"></span>
            </div>
            <div class="wordbar" style="margin-bottom:12px"><div class="zone" id="zone"></div><div class="fill" id="fill"></div></div>
            <textarea class="editor" id="editor" spellcheck="true" lang="da" placeholder="Skriv din tekst her …">${esc(st.draft || "")}</textarea>
            <div class="row" style="margin-top:12px">
              <button class="btn write" id="grade">Bedøm min tekst</button>
              ${w.tpl ? `<button class="btn ghost" id="showTpl">📋 Vis skabelon</button>` : ""}
              <button class="btn ghost" id="showModel">👀 Vis modelsvar</button>
              <span class="spacer"></span>
              <span class="small muted" id="saved"></span>
            </div>
          </div>
          <div id="tplBox"></div>
          <div id="gradeBox"></div>
          <div id="modelBox"></div>
        </div>
        <div class="stack">
          <div class="card">
            <h3>🧑‍🏫 Skrivecoach</h3>
            <ul class="checks" id="checks"></ul>
          </div>
          <div class="card">
            <h3>🔍 Grammatik-tjek</h3>
            <p class="small muted" style="margin-top:-4px">Finder typiske fejl: ordstilling, ikke-placering, inversion, en/et og mere. Det finder ikke alle fejl.</p>
            <div id="gram"></div>
          </div>
          <div class="card">
            <h3>🔤 Stavning</h3>
            <p class="small muted" style="margin-top:-4px">Ord, appen ikke kender. Tryk på et forslag for at rette ordet.</p>
            <div id="spell"></div>
          </div>
          <div class="card">
            <h3>🔗 Bindeord du har brugt</h3>
            <div class="chips" id="conns"></div>
          </div>
          <div class="card">
            <h3>💬 Nyttige vendinger</h3>
            <p class="small muted">Klik for at indsætte i teksten.</p>
            <div class="chips">${w.phrases.map(p => `<button class="chip" data-phrase="${esc(p)}">${esc(p)}</button>`).join("")}</div>
            ${PD2.SENTENCE_BANK && S.exam !== "pd1" ? `<p class="small" style="margin:10px 0 0"><a href="#/saetninger">💬 Flere sætninger i Sætningsbanken →</a></p>` : ""}
          </div>
        </div>
      </div>`;

    const ed = $("#editor");
    const zone = $("#zone"), fill = $("#fill");
    const maxScale = w.maxWords * 1.25;
    zone.style.left = (w.minWords / maxScale * 100) + "%";
    zone.style.width = ((w.maxWords - w.minWords) / maxScale * 100) + "%";
    let saveT, spellT;
    function update() {
      const a = analyse(ed.value, w);
      $("#wc").textContent = `${a.words} ord`;
      fill.style.width = Math.min(100, a.words / maxScale * 100) + "%";
      if (a.words >= 50) missingPoints(ed.value, w, st.ticks).forEach(({ p }) => a.checks.push(["warn", `Har du husket dette punkt? «${p}»`]));
      $("#checks").innerHTML = a.checks.map(([k, t]) => `<li><span class="i">${k === "ok" ? "✅" : "💡"}</span><span>${esc(t)}</span></li>`).join("");
      clearTimeout(spellT);
      spellT = setTimeout(() => {
        const box = $("#spell"); if (!box) return;
        const sp = countWords(ed.value) ? spellIssues(ed.value) : [];
        box.innerHTML = !countWords(ed.value) ? `<p class="small muted" style="margin:0">Begynd at skrive …</p>`
          : sp.length ? `<div class="spell-list">${sp.map(x => `<div class="spell-row no-tr"><b>${esc(x.raw)}</b>${x.fix ? ` → <button class="chip" data-sp-fix="${esc(x.fix)}" data-sp-w="${esc(x.raw)}">${esc(x.fix)}?</button>${x.why ? ` <span class="small muted">– uregelmæssig datid</span>` : ""}` : ` <span class="small muted">– tjek stavningen</span>`}
              <button class="spell-ok small" data-sp-ok="${esc(x.w)}" title="Ordet er rigtigt – spørg ikke igen">✓ rigtigt</button></div>`).join("")}</div>`
          : `<p class="small" style="margin:0">✅ Appen kender alle dine ord.</p>`;
        $$("[data-sp-fix]", box).forEach(b => b.onclick = () => {
          const from = b.dataset.spW, to = /^[A-ZÆØÅ]/.test(from) ? b.dataset.spFix[0].toUpperCase() + b.dataset.spFix.slice(1) : b.dataset.spFix;
          ed.value = ed.value.replace(new RegExp(`(^|[^A-Za-zÆØÅæøå])${reEsc(from)}(?![A-Za-zÆØÅæøå])`), `$1${to}`); update();
        });
        $$("[data-sp-ok]", box).forEach(b => b.onclick = () => { const o = spellOk(); o.add(b.dataset.spOk); setPref(SP_OK, [...o].slice(-300).join(",")); update(); });
      }, 600);
      const gi = grammarIssues(ed.value);
      $("#gram").innerHTML = !countWords(ed.value) ? `<p class="small muted" style="margin:0">Begynd at skrive …</p>`
        : gi.length ? `<ol class="gram-issues">${gi.slice(0, 12).map(g => `<li><b class="no-tr">«${esc(g.text.trim())}»</b> → <b class="good no-tr">${esc(g.fix)}</b><div class="small">${esc(g.da)}</div><div class="small muted" lang="en">${esc(g.en)}</div></li>`).join("")}</ol>
          <details class="small"><summary>Vis fejlene i din tekst</summary><div class="gram-marked">${grammarMarked(ed.value, gi)}</div></details>`
        : `<p class="small" style="margin:0">✅ Ingen typiske fejl fundet.</p>`;
      $("#conns").innerHTML = PD2.CONNECTORS.slice(0, 16).map(c => `<span class="chip ${a.conns.includes(c) ? "on" : ""}">${esc(c)}</span>`).join("");
      clearTimeout(saveT);
      saveT = setTimeout(() => { st.draft = ed.value; save(); const sv = $("#saved"); if (sv) sv.textContent = "Kladde gemt ✓"; }, 500);
    }
    ed.oninput = update;
    update();
    onLeave(() => { clearTimeout(saveT); st.draft = ed.value; save(); });

    $$("[data-tick]").forEach(cb => cb.onchange = () => {
      const i = +cb.dataset.tick;
      st.ticks = cb.checked ? [...new Set(st.ticks.concat(i))] : st.ticks.filter(x => x !== i);
      save();
    });
    $$("[data-phrase]").forEach(b => b.onclick = () => {
      const p = b.dataset.phrase, s = ed.selectionStart, e = ed.selectionEnd;
      const before = ed.value.slice(0, s);
      const pad = before && !/\s$/.test(before) ? " " : "";
      ed.value = before + pad + p + " " + ed.value.slice(e);
      ed.focus();
      ed.selectionStart = ed.selectionEnd = s + pad.length + p.length + 1;
      update();
    });

    $("#wtimer").onclick = () => {
      let left = (META().writingMinutes || 30) * 60;
      $("#wtimer").disabled = true;
      every(1000, () => {
        left--;
        const t = $("#wtime");
        t.textContent = left > 0 ? fmtTime(left) : "Tiden er gået!";
        t.classList.toggle("low", left < 300);
      });
    };

    const tpl = w.tpl && PD2.TEMPLATES[w.tpl];
    // Sample answer and template are hidden until asked for; the buttons toggle them.
    $("#showModel").onclick = e => {
      const box = $("#modelBox"), b = e.currentTarget;
      if (box.innerHTML) { box.innerHTML = ""; b.textContent = "👀 Vis modelsvar"; return; }
      if (/^pd1-/.test(w.id)) {
        box.innerHTML = `<div class="card"><h3>Modelsvar <span class="muted small">(${countWords(w.model)} ord)</span></h3>
          ${PD2.MODEL_EN && PD2.MODEL_EN[w.id] ? `<div class="row" style="margin-bottom:10px"><button class="btn ghost sm" data-model-en="${esc(w.id)}" aria-haspopup="dialog">🇬🇧 EN</button></div>` : ""}
          <div class="model">${tpl ? markFixed(w.model, tpl) : esc(w.model)}</div></div>`;
        b.textContent = "🙈 Skjul modelsvar";
        return;
      }
      box.innerHTML = `<div class="card"><div class="row" style="margin-bottom:6px"><h3 style="margin:0">Modelsvar i 4 trin</h3><span class="spacer"></span>${PD2.LISTEN && PD2.LISTEN[w.id] ? `<a class="btn ghost sm" href="#/lyt/w/${esc(w.id)}">🎧 Lyt</a>` : ""}</div>
        <p class="small muted" style="margin-top:0">Først enkelt engelsk, så det samme på dansk. Derefter sætning for sætning: hvad der ændrer sig fra engelsk til dansk – og til sidst det, du skal huske.</p>
        ${modelSteps(w, tpl)}</div>`;
      b.textContent = "🙈 Skjul modelsvar";
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    const tb = $("#showTpl");
    if (tb) tb.onclick = () => {
      const box = $("#tplBox");
      if (box.innerHTML) { box.innerHTML = ""; tb.textContent = "📋 Vis skabelon"; return; }
      box.innerHTML = `<div class="card">
        <h3>${tpl.ico} Skabelon: ${esc(tpl.name)}</h3>
        <p class="small muted">Det markerede er fast – det skriver du hver gang. <span class="ph">Det i felterne</span> udfylder du selv.</p>
        <div class="model tpl">${skeletonHtml(tpl)}</div>
        <p class="small" style="margin-top:10px">💡 ${esc(tpl.tip)}</p>
        ${PD2.TPL_GUIDE && PD2.TPL_GUIDE[tpl.id] ? `<details class="mstep" style="margin-top:10px"><summary>🧩 <b>Modeltekst</b> <span class="small muted">– hvad, eksempel og gode ord og udtryk</span></summary><div class="mstep-body">${tplGuideHtml(tpl.id)}</div></details>` : ""}
        <div class="row" style="margin-top:10px">
          <button class="btn write sm" id="useTpl">✍️ Indsæt skabelonen i teksten</button>
          <a class="btn ghost sm" href="#/writing/skabeloner/${tpl.id}">🧠 Lær den udenad</a>
        </div></div>`;
      tb.textContent = "🙈 Skjul skabelon";
      $("#useTpl").onclick = e => {
        const b = e.currentTarget;
        if (ed.value.trim() && !b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Din tekst bliver erstattet – klik igen"; return; }
        ed.value = tpl.skeleton.replace(/\[[^\]]*\]/g, "…");
        update(); ed.focus(); ed.selectionStart = ed.selectionEnd = 0;
        ed.scrollIntoView({ behavior: "smooth", block: "center" });
      };
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };

    $("#grade").onclick = () => {
      const words = countWords(ed.value);
      if (words < 15) { toast("Skriv lidt mere, før du bedømmer teksten."); return; }
      const rows = RUBRIC[w.delprove];
      const vals = {};
      const allTicked = st.ticks.length === w.points.length;
      vals[0] = allTicked ? 3 : st.ticks.length ? 1.5 : null;
      $("#gradeBox").innerHTML = `<div class="card">
        <h3>📋 Bedøm dig selv – som censor</h3>
        <p class="small muted">Læs din tekst igen og vær ærlig. Kriterierne er de samme som på censors bedømmerark.</p>
        <div class="rubric">${rows.map(([name, kind], i) => `
          <div class="rrow"><div><b>${esc(name)}</b>${RUBRIC_HELP[name] ? `<div class="small muted">${esc(RUBRIC_HELP[name])}</div>` : ""}</div>
          <div class="seg" data-row="${i}">${(kind === "instr" ? INSTR : SCALE.map((l, v) => [l, v])).map(([l, v]) =>
            `<button data-v="${v}" class="${vals[i] === v ? "on" : ""}">${esc(l)}</button>`).join("")}</div></div>`).join("")}
        </div>
        <div class="row" style="margin-top:14px"><button class="btn write" id="calc">Beregn karakter</button></div>
        <div id="gradeOut"></div>
      </div>`;
      $$(".seg").forEach(seg => $$("button", seg).forEach(b => b.onclick = () => {
        vals[+seg.dataset.row] = +b.dataset.v;
        $$("button", seg).forEach(x => x.classList.toggle("on", x === b));
      }));
      $("#calc").onclick = () => {
        bump("writing");
        const filled = rows.map((_, i) => vals[i]);
        if (filled.some(v => v === undefined || v === null)) { toast("Vælg en vurdering i alle rækker."); return; }
        const instr = filled[0], rest = filled.slice(1);
        let avg = rest.reduce((a, b) => a + b, 0) / rest.length;
        if (instr < 3) avg = Math.min(avg, instr === 0 ? 0.5 : 1.8); // instructions not followed caps the grade
        const g = toGrade(avg);
        $("#gradeOut").innerHTML = `<div class="result" style="margin-top:14px"><div class="grade">${g}</div>
          <p style="margin:6px 0 0;font-weight:800">Dit skøn på 7-trins-skalaen</p>
          <p class="small muted" style="margin:4px 0 0">Kun et groft skøn – få gerne din lærer til at læse teksten.</p></div>`;
        const first = !st.best;
        st.best = g; st.words = words; st.draft = ed.value; save();
        award("first_write");
        if (words >= 150) award("wordsmith");
        addXP(first ? 40 + Math.min(40, Math.floor(words / 5)) : 10, "skrivning");
        if (+g >= 7 || g === "12" || g === "10") confetti();
      };
      $("#gradeBox").scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }

  // ---------- Speaking ----------
  // ----- 🖼️ Every oral picture on its own: gallery items and a study page per picture -----
  // PD2: SPEAKING_PICTURE (img or emoji scene, sample answers in PD2.ORAL_SAMPLES). PD3: SPEAKING_TOPIC (file, alt, questions with answers).
  function oralPictures() {
    const out = [];
    (EX().SPEAKING_PICTURE || []).forEach(t => t.pictures.forEach((pc, i) => out.push({ kind: "picture", t, i, src: pc.img, scene: pc.scene, alt: pc.alt || "", words: pc.words || [], title: t.title, set: t.set, real: t.real })));
    const best = {};
    (EX().SPEAKING_TOPIC || []).forEach(t => { const k = t.title.toLowerCase() + "|" + (t.year || ""); if (!best[k] || t.pictures.length > best[k].pictures.length) best[k] = t; });
    Object.values(best).sort((a, b) => (a.set || 99) - (b.set || 99) || a.title.localeCompare(b.title, "da"))
      .forEach(t => t.pictures.forEach((pc, i) => out.push({ kind: "topic", t, i, src: pc.file || pc.img, alt: pc.alt || "", words: pc.words || [], title: t.title, set: t.set, real: t.real !== false })));
    return out;
  }
  const picKey = x => `${x.t.id}:${x.i}`;
  function pictureStudy(id, idx) {
    idx = +idx;
    const all = oralPictures(), n = all.findIndex(x => x.t.id === id && x.i === idx);
    if (n < 0) { location.hash = "#/speaking"; return; }
    const x = all[n], t = x.t;
    S.picLearned = S.picLearned || {};
    const SA = (PD2.ORAL_SAMPLES || {})[t.id], SE = (PD2.ORAL_SAMPLES_EN || {})[t.id] || {};
    const en = v => v ? `<div class="small muted" lang="en" style="margin-top:3px">🇬🇧 ${esc(v)}</div>` : "";
    const say = v => `<button class="btn ghost sm" data-ps="${esc(v)}" aria-label="Lyt">🔊</button>`;
    const img = x.src ? `<figure class="photo" style="margin:0"><img src="${esc(x.src)}" alt="${esc(x.alt || x.title)}"></figure>`
      : `<div class="picture" role="img" aria-label="${esc(x.title)}">${esc(x.scene || "").replace(/\n/g, "<br>")}</div>`;
    // 1) description: PD2 sample, or the PD3 picture text
    const desc = x.kind === "picture" ? (SA && SA.d && SA.d[x.i]) : x.alt;
    const descEn = x.kind === "picture" ? (SE.d || [])[x.i] : "";
    // 2) examiner questions with answers
    let qa = [];
    if (x.kind === "picture") qa = t.interview.map((q, i) => ({ q, a: SA && SA.q && SA.q[i], en: (SE.q || [])[i] }));
    else {
      ["A", "B"].forEach(l => { const f = t.first && t.first[l]; if (f && f.q) { qa.push({ q: f.q, a: f.answer }); if (f.follow) qa.push({ q: f.follow, a: f.followAnswer }); } });
      if (t.second && t.second.q) { qa.push({ q: t.second.q, a: t.second.answer }); if (t.second.follow) qa.push({ q: t.second.follow, a: t.second.followAnswer }); }
    }
    // 3) discussion (PD2)
    const talk = x.kind === "picture" ? (t.talk || []).map((l, i) => ({ who: l.who === "partner" ? "👤 Partner" : "🧑‍🏫 Eksaminator", say: l.say, a: SA && SA.t && SA.t[i], en: (SE.t || [])[i] })) : [];
    const phr = (PD2.SENTENCE_BANK || []).find(c => c.oral);
    const prev = all[n - 1], next = all[n + 1], learned = !!S.picLearned[picKey(x)];
    const practice = x.kind === "picture" ? `#/speaking/picture/${t.id}/${x.i}` : `#/speaking/topic/${t.id}`;
    app.innerHTML = `<a class="back" href="#/speaking">← Tale · alle billeder</a>
      <h1 style="margin-bottom:4px">🖼️ ${esc(x.title)} <span class="tag">Billede ${x.i + 1} af ${t.pictures.length}</span>${x.set ? ` <span class="tag real">Sæt ${x.set}</span>` : ""}</h1>
      <p class="small muted" style="margin-top:0">Billede ${n + 1} af ${all.length} i alt</p>
      <div class="ps-grid">
        <div class="card">${img}
          ${x.words.length ? `<p style="margin:10px 0 4px"><b>💡 Ord til billedet</b></p><div class="chips no-tr" data-keep>${x.words.map(w => `<span class="chip">${esc(w)}</span>`).join("")}</div>` : ""}
          <div class="row" style="margin-top:12px">
            <button class="btn ${learned ? "ok-btn" : "ghost"}" id="psLearn">${learned ? "✓ Jeg kan det" : "☐ Marker som lært"}</button>
            <a class="btn speak" href="${practice}">🎙️ Øv med dette billede</a>
          </div>
        </div>
        <div class="stack">
          <details class="card ps-sec" open><summary><h2 style="display:inline;margin:0">1. 🖼️ Beskriv billedet</h2></summary>
            ${desc ? `<div class="why no-tr" data-keep style="margin-top:8px">${esc(desc)} ${say(desc)}${en(descEn)}</div>` : `<p class="muted small">Brug sætningerne nedenfor til at beskrive billedet.</p>`}
          </details>
          ${qa.length ? `<details class="card ps-sec"><summary><h2 style="display:inline;margin:0">2. ❓ Eksaminator spørger</h2> <span class="small muted">(${qa.length})</span></summary>
            <ol class="ps-list">${qa.map(o => `<li><b class="no-tr" data-keep>🧑‍🏫 ${esc(o.q)}</b>${o.a ? `<div class="no-tr" data-keep style="margin-top:4px">🙂 ${esc(o.a)} ${say(o.a)}</div>${en(o.en)}` : ""}</li>`).join("")}</ol></details>` : ""}
          ${talk.length ? `<details class="card ps-sec"><summary><h2 style="display:inline;margin:0">3. 💬 Samtale</h2> <span class="small muted">(${talk.length})</span></summary>
            <ol class="ps-list">${talk.map(o => `<li><b class="no-tr" data-keep>${o.who}: ${esc(o.say)}</b>${o.a ? `<div class="no-tr" data-keep style="margin-top:4px">🙂 ${esc(o.a)} ${say(o.a)}</div>${en(o.en)}` : ""}</li>`).join("")}</ol></details>` : ""}
          ${phr ? `<details class="card ps-sec"><summary><h2 style="display:inline;margin:0">🧩 Sætninger til alle billeder</h2></summary>
            <ul class="small no-tr" data-keep style="margin:8px 0 0;padding-left:18px">${phr.items.map(([da, e]) => `<li>${esc(da)} <span class="muted" lang="en">– ${esc(e)}</span></li>`).join("")}</ul></details>` : ""}
        </div>
      </div>
      <div class="row" style="justify-content:space-between;margin-top:16px">
        ${prev ? `<a class="btn ghost" href="#/speaking/billede/${prev.t.id}/${prev.i}">← Forrige billede</a>` : "<span></span>"}
        ${next ? `<a class="btn read" href="#/speaking/billede/${next.t.id}/${next.i}">Næste billede →</a>` : ""}
      </div>`;
    $$("[data-ps]").forEach(b => b.onclick = () => speak(b.dataset.ps, null, 0.85));
    $("#psLearn").onclick = () => {
      const k = picKey(x);
      if (S.picLearned[k]) delete S.picLearned[k]; else S.picLearned[k] = 1;
      save(); pictureStudy(id, idx);
    };
  }

  function speakingList() {
    const mono = EX().SPEAKING_MONO, dia = EX().SPEAKING_DIALOG, pics = EX().SPEAKING_PICTURE || [];
    const done = id => S.speaking.done[id] ? '<span class="score-badge full">✓</span>' : "";
    const realTag = p => p.real ? ` <span class="tag real">Emne fra prøven${p.set ? ` · Sæt ${p.set}` : ""}</span>` : "";
    const monoItem = m => `<a class="list-item" href="#/speaking/mono/${m.id}">
        <span class="ico">🎤</span><span class="meta"><b>${esc(m.title)}</b>${m.fill ? `<span class="small">${esc(m.fill)}</span>` : ""}<span class="small muted">${m.points.length} stikord · ${m.followUp.length} spørgsmål</span></span>${done(m.id)}</a>`;
    const listTopics = mono.filter(m => m.list);
    const monoList = mono.filter(m => !m.list).map(monoItem).join("") + (listTopics.length ? `
        <h3 style="margin:18px 0 6px">📋 Emneliste – vælg selv emne</h3>
        <p class="small muted" style="margin:0 0 8px">Til prøven vælger du ét emne fra listen og fortæller om dit eget liv. Udfyld de tomme pladser med dit eget job, kursus eller land.</p>
        ${listTopics.map(monoItem).join("")}` : "");
    const picList = pics.map(p => `<a class="list-item" href="#/speaking/picture/${p.id}">
        <span class="ico">🖼️</span><span class="meta"><b>${esc(p.title)}</b>${realTag(p)}<span class="small muted">Billede · ${p.interview.length} spørgsmål · samtale</span></span>${done(p.id)}</a>`).join("");
    const diaList = dia.map(d => `<a class="list-item" href="#/speaking/dialog/${d.id}">
        <span class="ico">💬</span><span class="meta"><b>${esc(d.title)}</b><span class="small muted">${d.lines.length} replikker</span></span>${done(d.id)}</a>`).join("");
    // The same exam topic can come from two data files (the "Arbejde" collection and a full exam set).
    // Keep one per title + year: the most complete one, preferring the "Arbejde" collection on a tie.
    const richness = t => t.pictures.length * 10 + ["A", "B"].filter(l => t.first[l] && t.first[l].q).length * 5 + (t.second && t.second.q ? 5 : 0) + (/^pd3-o-/.test(t.id) ? 1 : 0);
    const best = {};
    (EX().SPEAKING_TOPIC || []).forEach(t => { const k = t.title.toLowerCase() + "|" + (t.year || ""); if (!best[k] || richness(t) > richness(best[k])) best[k] = t; });
    const topics = Object.values(best).sort((a, b) => (a.set || 99) - (b.set || 99) || a.title.localeCompare(b.title, "da"));
    const topicList = topics.map(p => `<a class="list-item" href="#/speaking/topic/${p.id}">
        <span class="ico">🖼️</span><span class="meta"><b>${esc(p.title)}</b>${p.set ? ` <span class="tag real">Sæt ${p.set}</span>` : ""}<span class="small muted">${p.pictures.length} billede${p.pictures.length > 1 ? "r" : ""} · obligatoriske spørgsmål · ${[p.first.A, p.first.B, p.second].some(x => x && x.answer) ? "modelsvar" : "samtale"}</span></span>${done(p.id)}</a>`).join("");
    const topicSection = topics.length ? `
        <h2 style="margin-top:24px">Delprøve 2 · Samtale ud fra billeder <span class="tag real">Rigtige prøveemner</span></h2>
        <p class="small muted">Som til prøven: Du får to billeder om et emne, beskriver kort situationerne og svarer på to obligatoriske spørgsmål med opfølgende spørgsmål (ca. 4½ minut). Emner fra tidligere PD3-prøver om arbejde – med modelsvar.</p>
        <div class="grid grid-2">${topicList}</div>` : "";
    const examFormat = pics.length > 0;
    // Tabs: presentation · pictures · role play – each on its own
    const tab = ["mono", "pics", "dia"].includes(pref("dk-tale-tab", "pics")) ? pref("dk-tale-tab", "pics") : "pics";
    const P = oralPictures();
    S.picLearned = S.picLearned || {};
    const nLearned = P.filter(x => S.picLearned[picKey(x)]).length;
    const onlyNew = pref("dk-pic-filter", "all") === "new";
    const gallery = P.filter(x => !onlyNew || !S.picLearned[picKey(x)]).map(x => `<a class="pic-card" href="#/speaking/billede/${x.t.id}/${x.i}">
        <span class="pic-thumb">${x.src ? `<img src="${esc(x.src)}" alt="" loading="lazy">` : `<span class="pic-scene">${esc((x.scene || "").split("\n")[0])}</span>`}</span>
        <span class="pic-meta"><b>${esc(x.title)}</b><span class="small muted">Billede ${x.i + 1}${x.set ? ` · Sæt ${x.set}` : ""}</span></span>
        ${S.picLearned[picKey(x)] ? `<span class="pic-ok">✓</span>` : ""}</a>`).join("");
    const tabBtn = (k, label) => `<button class="chip ${tab === k ? "on" : ""}" data-taletab="${k}">${label}</button>`;
    const monoSec = `<p class="small muted">${examFormat ? "Som til prøven: Præsenter et emne i ca. 1½ minut ud fra dine egne stikord. Derefter stiller eksaminator opfølgende spørgsmål (ca. 3½ minut)." : "Forbered dig, tal om emnet, og svar på opfølgende spørgsmål."}</p>
        <div class="grid grid-2">${monoList}</div>`;
    const picSec = `<div class="row" style="align-items:center;justify-content:space-between;margin-bottom:8px">
          <p class="small muted" style="margin:0">Hvert billede for sig: se billedet, læs beskrivelsen, spørgsmålene og samtalen, og marker det som lært. <b>${nLearned} af ${P.length}</b> lært.</p>
          <span class="chips"><button class="chip ${onlyNew ? "" : "on"}" data-picf="all">Alle</button><button class="chip ${onlyNew ? "on" : ""}" data-picf="new">Ikke lært endnu</button></span></div>
        <div class="pic-gallery">${gallery || `<p class="muted">🎉 Du har lært alle billederne!</p>`}</div>
        ${pics.length ? `<details class="card" style="margin-top:18px"><summary><b>🎬 Hele opgaver – som til prøven</b> <span class="small muted">(${pics.length} emner med to billeder, spørgsmål og samtale)</span></summary>
          <div class="grid grid-2" style="margin-top:10px">${picList}</div></details>` : ""}
        ${topicSection ? `<details class="card" style="margin-top:12px"><summary><b>🎬 Hele opgaver – som til prøven</b></summary>${topicSection}</details>` : ""}`;
    const diaSec = `<p class="small muted">Eksaminator siger en replik. Du svarer. I skal blive enige.</p><div class="grid grid-2">${diaList}</div>`;
    app.innerHTML = `
      <h1>🗣️ Tale <span class="tag">${META().name} · ${META().cefr}</span></h1>
      <div class="grid grid-2" style="margin:10px 0 16px">
        ${pics.length ? `<a class="task speak" href="#/speaking/sim"><span class="emoji">🎬</span><h2>Mundtlig prøvesimulering</h2>
          <p class="muted small" style="margin:0">Begge delprøver lige efter hinanden.</p></a>` : ""}
        <a class="task speak" href="#/games/repeat"><span class="emoji">🗣️</span><h2>Sig det efter</h2>
          <p class="muted small" style="margin:0">Hør en sætning, sig den højt, og se hvad appen forstod.</p></a>
      </div>
      <div class="chips tale-tabs">${tabBtn("mono", "🎤 Præsentation")}${tabBtn("pics", `🖼️ Billeder (${P.length})`)}${dia.length ? tabBtn("dia", "💬 Rollespil") : ""}</div>
      <div class="card" style="margin-top:12px">
        <h2 style="margin-top:0">${tab === "mono" ? (examFormat ? "Delprøve 1 · Præsentation og interview" : "Præsentation og samtale") : tab === "pics" ? (examFormat ? "Delprøve 2 · Billeder" : "Billeder") : "Rollespil"}</h2>
        ${tab === "mono" ? monoSec : tab === "pics" ? picSec : diaSec}
      </div>
      <div class="card" style="margin-top:16px;text-align:center">
        <h2>🎲 Træk et emne</h2>
        <div class="wheel" id="wheel">Klar?</div>
        <button class="btn speak" id="spin">Træk et tilfældigt emne</button>
      </div>
      <p class="muted small" style="margin-top:14px">Appen kan læse spørgsmål op på dansk, optage dig og skrive det, du siger. Live-tekst virker bedst i Chrome eller Edge. I alt har du øvet ${S.speaking.sessions} gange og talt i ${Math.round(S.speaking.seconds / 60)} minutter.</p>`;
    $$("[data-taletab]").forEach(b => b.onclick = () => { setPref("dk-tale-tab", b.dataset.taletab); speakingList(); });
    $$("[data-picf]").forEach(b => b.onclick = () => { setPref("dk-pic-filter", b.dataset.picf); speakingList(); });
    $("#spin").onclick = () => {
      const wheel = $("#wheel"), btn = $("#spin");
      btn.disabled = true; wheel.classList.add("spin");
      let i = 0;
      const pool = mono.map(m => ["mono", m]).concat(pics.map(p => ["picture", p]));
      const [kind, pick] = pool[Math.floor(Math.random() * pool.length)];
      const id = setInterval(() => {
        wheel.textContent = pool[i++ % pool.length][1].title;
        if (i > 14) {
          clearInterval(id); wheel.classList.remove("spin"); wheel.textContent = "🎯 " + pick.title;
          setTimeout(() => { location.hash = `#/speaking/${kind}/${pick.id}`; }, 900);
        }
      }, 90);
      onLeave(() => clearInterval(id));
    };
  }

  // Oral self-assessment, using the criteria on the PD2 oral grading sheet.
  const Q4 = [["Ringe", 0], ["Acceptabel", 1], ["God", 2], ["Særdeles god", 3]];
  const ADQ = [["Ikke adækvat", 0], ["Delvis adækvat", 1], ["Stort set adækvat", 2], ["Adækvat", 3]];
  const REP = [["Ikke mulig", 0], ["Megen", 1], ["Nogen", 2], ["Ingen", 3]];
  const ORAL_RUBRIC = {
    1: [
      ["Opbygning og sammenhæng", "Har præsentationen en begyndelse, en midte og en slutning?", Q4],
      ["Udtale", "Er du let at forstå?", Q4],
      ["Besvarer spørgsmål", "Svarer du på det, eksaminator spørger om, og forklarer du nok?", ADQ],
      ["Reparation", "Hvor meget skal lytteren gætte, hvad du mener? (Ingen = let at forstå)", REP],
      ["Ordvalg", "Passende og varierede ord?", ADQ],
      ["Syntaks", "Ordstilling: inversion, ledsætninger, placering af ikke.", Q4],
      ["Morfologi", "Bøjning: en/et, flertal, verbernes tider.", Q4]
    ],
    2: [
      ["Beskrivelse af billedet", "Fik du beskrevet personer, sted og handling?", [["Ikke dækkende", 0], ["Nogenlunde", 1.5], ["Dækkende", 3]]],
      ["Besvarer spørgsmål", "Udtrykker og begrunder du dine synspunkter?", ADQ],
      ["Forstår samtalepartneren", "Hvor tit skulle du have spørgsmålet gentaget?", REP],
      ["Holder samtalen i gang", "Stiller du selv spørgsmål og bygger videre på det, den anden siger?", [["Slet ikke", 0], ["Stort set ikke", 1], ["Nogenlunde", 2], ["I høj grad", 3]]],
      ["Ordvalg", "Passende og varierede ord?", ADQ],
      ["Syntaks", "Ordstilling: inversion, ledsætninger, placering af ikke.", Q4],
      ["Morfologi", "Bøjning: en/et, flertal, verbernes tider.", Q4],
      ["Udtale", "Er du let at forstå?", Q4]
    ]
  };
  function oralRubric(part) {
    const rows = ORAL_RUBRIC[part], vals = {};
    const box = document.createElement("div");
    box.className = "oral-rubric";
    box.innerHTML = `<h3 style="margin-top:20px">📋 Bedøm dig selv – som censor</h3>
      <p class="small muted">Lyt til din optagelse, og vær ærlig. Kriterierne er de samme som på censors bedømmerark til den mundtlige prøve.</p>
      <div class="rubric" style="text-align:left">${rows.map(([name, help, opts], i) => `
        <div class="rrow"><div><b>${esc(name)}</b><div class="small muted">${esc(help)}</div></div>
        <div class="seg" data-row="${i}">${opts.map(([l, v]) => `<button type="button" data-v="${v}">${esc(l)}</button>`).join("")}</div></div>`).join("")}
      </div>
      <div class="row" style="justify-content:center;margin-top:14px"><button type="button" class="btn speak" data-calc>Beregn karakter</button></div>
      <div data-out></div>`;
    $$(".seg", box).forEach(seg => $$("button", seg).forEach(b => b.onclick = () => {
      vals[+seg.dataset.row] = +b.dataset.v;
      $$("button", seg).forEach(x => x.classList.toggle("on", x === b));
    }));
    $("[data-calc]", box).onclick = () => {
      if (rows.some((_, i) => vals[i] === undefined)) { toast("Vælg en vurdering i alle rækker."); return; }
      const avg = rows.reduce((a, _, i) => a + vals[i], 0) / rows.length;
      const g = toGrade(avg);
      $("[data-out]", box).innerHTML = `<div class="result" style="margin-top:14px"><div class="grade" style="color:var(--speak)">${g}</div>
        <p style="margin:6px 0 0;font-weight:800">Dit skøn på 7-trins-skalaen</p>
        <p class="small muted" style="margin:4px 0 0">Kun et groft skøn – øv gerne med en lærer eller en ven.</p></div>`;
      if (["12", "10", "7"].includes(g)) confetti();
    };
    return box;
  }

  // 🗣️ Speech check shown after a speaking exercise (needs live captions: Chrome/Edge).
  function speechCheckCard(seconds) {
    const text = SPOKEN.replace(/\s+/g, " ").trim(), words = countWords(text);
    if (!SR) return `<div class="card speech-check"><h3>🗣️ Tjek af din tale</h3><p class="small muted" style="margin:0">Åbn appen i Chrome eller Edge, så kan den skrive, hvad du siger, og give dig feedback på din tale.</p></div>`;
    if (words < 5) return `<div class="card speech-check"><h3>🗣️ Tjek af din tale</h3><p class="small muted" style="margin:0">Appen hørte ikke nok tale til et tjek. Tal tydeligt og tæt på mikrofonen næste gang.</p></div>`;
    const wpm = seconds > 5 ? Math.round(words / (seconds / 60)) : 0;
    const fillers = (text.toLowerCase().match(/\b(øh+m*|ehm+|hmm+|æh+)\b/g) || []).length;
    const low = " " + text.toLowerCase() + " ", conns = PD2.CONNECTORS.filter(c => low.includes(" " + c + " "));
    const gi = grammarIssues(text).filter(g => !/stort bogstav/.test(g.da));
    const tip = !wpm ? "" : wpm < 70 ? "Du taler lidt langsomt. Prøv at holde talen i gang – det er ok at lave små fejl." : wpm > 150 ? "Du taler hurtigt. Sæt farten lidt ned, så censor kan følge med." : "God taletempo.";
    return `<div class="card speech-check"><h3>🗣️ Tjek af din tale</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <span class="pill">💬 ${words} ord</span>${wpm ? `<span class="pill">🏃 ${wpm} ord/min</span>` : ""}
        <span class="pill">🔗 ${conns.length} bindeord</span><span class="pill">${fillers ? `😶 ${fillers} × øh` : "✅ ingen øh"}</span></div>
      ${tip ? `<p class="small" style="margin:0 0 6px">🏃 ${tip}</p>` : ""}
      <p class="small" style="margin:0 0 6px">${conns.length >= 3 ? `🔗 Fint – du brugte ${conns.slice(0, 5).map(c => `«${esc(c)}»`).join(", ")}.` : "🔗 Brug flere bindeord: fordi, men, derfor, selvom, for eksempel."}</p>
      ${gi.length ? `<p class="small" style="margin:8px 0 4px"><b>Mulige fejl i det, du sagde:</b></p><ol class="gram-issues">${gi.slice(0, 6).map(g => `<li><b class="no-tr">«${esc(g.text.trim())}»</b> → <b class="good no-tr">${esc(g.fix)}</b><div class="small">${esc(g.da)}</div></li>`).join("")}</ol>`
        : `<p class="small" style="margin:0">✅ Ingen typiske grammatikfejl hørt.</p>`}
      <p class="small muted" style="margin:8px 0 0">Talegenkendelsen er ikke perfekt – nogle "fejl" kan skyldes, at den hørte forkert.</p></div>`;
  }
  function finishSpeaking(id, seconds, isDialog) {
    setTimeout(() => { const st = $(".stage"); if (st && !$(".speech-check")) st.insertAdjacentHTML("beforeend", speechCheckCard(seconds)); }, 0);
    S.speaking.sessions++;
    bump("speaking");
    S.speaking.seconds += Math.round(seconds);
    const first = !S.speaking.done[id];
    S.speaking.done[id] = true;
    award("first_speak");
    if (isDialog) award("dialog");
    addXP(first ? 50 : 20, "tale");
    confetti();
  }

  function speakingMono(id) {
    const m = findItem("SPEAKING_MONO", id);
    if (!m) return speakingList();
    let prepMin = 3, talkMin = (META().talkSeconds || 180) / 60;
    const fmtMin = v => String(v).replace(".5", ",5");
    const FQ = { opklarende: "Opklarende spørgsmål", uddybende: "Uddybende spørgsmål", begrundelse: "Begrund dit svar", generalisering: "Generelt spørgsmål" };
    const qText = f => typeof f === "string" ? f : f.q;
    let phase = "setup", qi = 0, talked = 0;
    const steps = ["Forbered", "Tal", "Spørgsmål", "Feedback"];
    let rec = null, audioUrl = null, transcript = "";

    function shell(inner, stepIdx) {
      app.innerHTML = `
        <a class="back" href="#/speaking">← Alle taleopgaver</a>
        <h1>🎤 ${esc(m.title)}</h1>
        <div class="card stage">
          <div class="steps">${steps.map((s, i) => `<span class="${i === stepIdx ? "on" : i < stepIdx ? "done" : ""}">${i + 1}. ${s}</span>`).join("")}</div>
          ${inner}
        </div>`;
    }

    function setup() {
      shell(`
        <span class="phase">Klar, parat …</span>
        <h2 style="margin-top:12px">Du skal tale om: ${esc(m.title)}</h2>
        ${m.fill ? `<p class="small" style="margin-top:-4px">📋 Fra emnelisten: <b>${esc(m.fill)}</b> – udfyld selv.</p>` : ""}
        <ul class="points-list">${m.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul>
        <div class="row" style="justify-content:center;margin:18px 0;gap:24px">
          <span>Forberedelse: <span class="stepper"><button data-a="prep" data-d="-1" aria-label="Mindre">−</button><b id="prep">${prepMin}</b> min<button data-a="prep" data-d="1" aria-label="Mere">+</button></span></span>
          <span>Taletid: <span class="stepper"><button data-a="talk" data-d="-1" aria-label="Mindre">−</button><b id="talk">${fmtMin(talkMin)}</b> min<button data-a="talk" data-d="1" aria-label="Mere">+</button></span></span>
        </div>
        ${META().talkSeconds ? `<p class="small muted">Til prøven: præsentation i ca. 1½ minut. Du må bruge stikord, men ikke læse op fra en tekst.</p>` : ""}
        <button class="btn speak" id="go">Start forberedelse</button>
        <button class="btn ghost" id="skip">Spring over – tal nu</button>`, 0);
      $$(".stepper button").forEach(b => b.onclick = () => {
        if (b.dataset.a === "prep") prepMin = Math.max(0, Math.min(15, prepMin + +b.dataset.d));
        else talkMin = Math.max(0.5, Math.min(10, talkMin + b.dataset.d * 0.5));
        $("#prep").textContent = prepMin; $("#talk").textContent = fmtMin(talkMin);
      });
      $("#go").onclick = prep;
      $("#skip").onclick = talk;
    }

    function prep() {
      let left = prepMin * 60;
      shell(`
        <span class="phase">Forberedelse</span>
        <div class="clock" id="clock">${fmtTime(left)}</div>
        <ul class="points-list">${m.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul>
        <p class="small muted" style="margin-top:12px">Skriv stikord – ikke hele sætninger.</p>
        <textarea class="editor" id="notes" style="min-height:120px;max-width:560px" placeholder="Mine stikord …"></textarea>
        <div style="margin-top:12px"><button class="btn speak" id="ready">Jeg er klar – start taletid</button></div>`, 0);
      if (left === 0) return talk();
      every(1000, () => {
        left--;
        const c = $("#clock"); if (c) c.textContent = fmtTime(left);
        if (left <= 0) talk();
      });
      $("#ready").onclick = talk;
    }

    let notes = "";
    async function talk() {
      if (phase === "talk") return;
      const n = $("#notes"); if (n) notes = n.value;
      clearTimers();
      phase = "talk";
      let left = talkMin * 60;
      const start = Date.now();
      shell(`
        <span class="phase">Tal om emnet</span>
        <div class="clock" id="clock">${fmtTime(left)}</div>
        ${notes ? `<div class="note" style="max-width:560px;margin:0 auto 12px;text-align:left;white-space:pre-wrap">${esc(notes)}</div>` : `<ul class="points-list">${m.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul>`}
        <div class="transcript" id="tr" style="max-width:560px;margin:12px auto"></div>
        <button class="btn rec on" id="stop">⏹ Færdig</button>`, 1);
      rec = makeRecorder($("#tr"));
      await rec.start();
      every(1000, () => {
        left--;
        const c = $("#clock");
        if (c) { c.textContent = fmtTime(Math.abs(left)); c.classList.toggle("timer", true); c.classList.toggle("low", left < 0); }
        if (left === 0) toast("⏰ Taletiden er gået – afslut din sidste sætning.");
      });
      $("#stop").onclick = async () => {
        talked += (Date.now() - start) / 1000;
        clearTimers();
        audioUrl = await rec.stop();
        transcript = rec.text;
        followUps();
      };
    }

    function followUps() {
      phase = "follow";
      const f = m.followUp[qi], q = qText(f);
      shell(`
        <span class="phase">${f.t ? esc(FQ[f.t]) : "Eksaminator spørger"}</span>
        <div class="dots" style="margin:12px 0">${m.followUp.map((_, i) => `<i class="${i <= qi ? "on" : ""}"></i>`).join("")}</div>
        <div class="bubble">🧑‍🏫 ${esc(q)}</div>
        <div class="row" style="justify-content:center;margin-top:16px">
          <button class="btn ghost sm" id="say">🔊 Hør igen</button>
        </div>
        <div class="transcript" id="tr" style="max-width:560px;margin:12px auto"><i>Tryk på mikrofonen og svar.</i></div>
        <div class="row" style="justify-content:center">
          <button class="btn rec" id="mic">🎙️ Svar</button>
          <button class="btn speak" id="next">${qi < m.followUp.length - 1 ? "Næste spørgsmål →" : "Afslut"}</button>
        </div>`, 2);
      speak(q);
      $("#say").onclick = () => speak(q);
      let r2 = null, t0 = 0;
      $("#mic").onclick = async () => {
        const b = $("#mic");
        if (!r2) { r2 = makeRecorder($("#tr")); await r2.start(); t0 = Date.now(); b.classList.add("on"); b.textContent = "⏹ Stop"; }
        else { talked += (Date.now() - t0) / 1000; await r2.stop(); r2 = null; b.classList.remove("on"); b.textContent = "🎙️ Svar igen"; }
      };
      $("#next").onclick = async () => {
        if (r2) { talked += (Date.now() - t0) / 1000; await r2.stop(); }
        if (qi < m.followUp.length - 1) { qi++; followUps(); } else feedback();
      };
    }

    function feedback() {
      phase = "done";
      const words = countWords(transcript);
      const wpm = talked > 0 && words ? Math.round(words / (talked / 60)) : 0;
      shell(`
        <span class="phase">Godt klaret! 🎉</span>
        <h2 style="margin-top:12px">Din præstation</h2>
        <div class="row" style="justify-content:center;gap:12px;margin:10px 0 16px">
          <span class="pill">⏱️ ${fmtTime(talked)} talt</span>
          ${words ? `<span class="pill">💬 ${words} ord</span><span class="pill">🏃 ${wpm} ord/min</span>` : ""}
        </div>
        ${audioUrl ? `<p><b>Hør din monolog:</b></p><audio controls src="${audioUrl}" style="width:100%;max-width:480px"></audio>` : ""}
        ${transcript ? `<details class="info" style="max-width:560px;margin:14px auto;text-align:left"><summary>Læs hvad du sagde</summary><div class="transcript">${esc(transcript)}</div></details>` : ""}
        <h3 style="margin-top:18px">Hvordan gik det?</h3>
        <div class="rate" id="rate">${["😟", "😐", "🙂", "😄", "🤩"].map((e, i) => `<button data-r="${i}" aria-label="${i + 1} af 5">${e}</button>`).join("")}</div>
        <ul class="points-list small" style="margin-top:14px">
          <li>Talte jeg om alle stikord?</li>
          <li>Brugte jeg bindeord som fordi, men, derfor?</li>
          <li>Gav jeg eksempler fra mit eget liv?</li>
          <li>Holdt jeg mig i gang, også når jeg manglede et ord?</li>
        </ul>
        <div class="row" style="justify-content:center;margin-top:16px">
          <button class="btn speak" id="again">Øv igen</button>
          <a class="btn ghost" href="#/speaking">Nyt emne</a>
        </div>`, 3);
      finishSpeaking(m.id, talked);
      $$("#rate button").forEach(b => b.onclick = () => $$("#rate button").forEach(x => x.classList.toggle("on", +x.dataset.r <= +b.dataset.r)));
      $("#again").onclick = () => speakingMono(id);
      $(".stage").appendChild(oralRubric(1));
      simNext("mono", m.id);
    }

    setup();
  }

  // Delprøve 2: look at a picture (½ min), describe it, answer questions, then talk with a partner.
  function speakingPicture(id, startPic) {
    const p = findItem("SPEAKING_PICTURE", id);
    if (!p) return speakingList();
    const steps = ["Se billedet", "Beskriv", "Spørgsmål", "Samtale", "Feedback"];
    let pic = null, talked = 0, qi = 0, ti = 0, rec = null, t0 = 0, audioUrl = null;
    // 💡 Sample answers (PD2.ORAL_SAMPLES[id] = { d: [per picture], q: [per question], t: [per discussion line] })
    const SA = PD2.ORAL_SAMPLES && PD2.ORAL_SAMPLES[p.id];
    const SE = (PD2.ORAL_SAMPLES_EN && PD2.ORAL_SAMPLES_EN[p.id]) || {};
    const enOf = (k, i) => (SE[k] || [])[i] || "";
    const enLine = t => t ? `<span class="small muted" lang="en" style="display:block;margin-top:4px">🇬🇧 ${esc(t)}</span>` : "";
    const exBtn = (txt, en) => txt ? `<div style="max-width:560px;margin:10px auto 0;text-align:center"><button class="btn ghost sm" id="exBtn">💡 Se et eksempel</button>
        <div id="exBox" hidden class="why no-tr" data-keep style="text-align:left;margin-top:8px">${esc(txt)} <button class="btn ghost sm" id="exSay" aria-label="Lyt">🔊</button>${enLine(en)}</div></div>` : "";
    const exWire = txt => { const b = $("#exBtn"); if (!b) return; b.onclick = () => { const x = $("#exBox"); x.hidden = !x.hidden; b.textContent = x.hidden ? "💡 Se et eksempel" : "🙈 Skjul eksemplet"; }; $("#exSay").onclick = () => speak(txt, null, 0.85); };
    function wholeSample() {
      if (!SA) return;
      const who = l => l.who === "partner" ? "👤 Partner" : "🧑‍🏫 Eksaminator";
      openEnPop(`💡 Eksempel – ${p.title}`, `<div class="no-tr" data-keep>
        <h4>1. Beskriv billedet</h4>${p.pictures.map((_, i) => SA.d && SA.d[i] ? `<p><b>Billede ${i + 1}:</b> ${esc(SA.d[i])}${enLine(enOf("d", i))}</p>` : "").join("")}
        <h4>2. Eksaminator spørger</h4>${p.interview.map((q, i) => `<p><b>🧑‍🏫 ${esc(q)}</b><br>🙂 ${esc((SA.q || [])[i] || "")}${enLine(enOf("q", i))}</p>`).join("")}
        <h4>3. Samtale</h4>${p.talk.map((l, i) => `<p><b>${who(l)}: ${esc(l.say)}</b><br>🙂 ${esc((SA.t || [])[i] || "")}${enLine(enOf("t", i))}</p>`).join("")}</div>`, true);
    }
    const oralPhrases = () => { const c = (PD2.SENTENCE_BANK || []).find(x => x.oral); return c ? `<details class="info" style="margin-top:14px"><summary>🧩 Sætninger til alle billeder</summary><ul class="small no-tr" data-keep style="margin:8px 0 0;padding-left:18px">${c.items.map(([da, en]) => `<li>${esc(da)} <span class="muted" lang="en">– ${esc(en)}</span></li>`).join("")}</ul></details>` : ""; };

    function shell(inner, stepIdx) {
      app.innerHTML = `
        <a class="back" href="#/speaking">← Alle taleopgaver</a>
        <h1>🖼️ ${esc(p.title)}${p.real ? ` <span class="tag real">Emne fra prøven${p.set ? ` · Sæt ${p.set}` : ""}</span>` : ""}</h1>
        <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px" id="pl">
          <div class="card stage">
            <div class="steps">${steps.map((s, i) => `<span class="${i === stepIdx ? "on" : i < stepIdx ? "done" : ""}">${i + 1}. ${s}</span>`).join("")}</div>
            ${inner}
          </div>
          <div class="card">
            <h3>💬 Nyttige vendinger</h3>
            <div class="chips">${p.phrases.map(x => `<span class="chip">${esc(x)}</span>`).join("")}</div>
            ${SA ? `<button class="btn ghost sm" id="wholeEx" style="margin-top:12px">📄 Hele eksempelsamtalen</button>` : ""}
            ${oralPhrases()}
            ${pic ? `<details class="info" style="margin-top:14px"><summary>💡 Ord du kan bruge om billedet</summary><div class="chips">${pic.words.map(w => `<span class="chip">${esc(w)}</span>`).join("")}</div></details>` : ""}
          </div>
        </div>`;
      if (innerWidth < 900) $("#pl").style.gridTemplateColumns = "1fr";
      const we = $("#wholeEx"); if (we) we.onclick = wholeSample;
    }
    const picture = () => pic.img
      ? `<figure class="photo"><img src="${esc(pic.img)}" alt="${esc(pic.alt || "Billede til opgaven")}"><figcaption>${esc(pic.credit || "")}</figcaption></figure>`
      : `<div class="picture" role="img" aria-label="Billede til opgaven">${esc(pic.scene).replace(/\n/g, "<br>")}</div>`;

    // A mic button that records one answer; returns the transcript when stopped.
    function micControls(onNext, nextLabel) {
      const mic = $("#mic");
      mic.onclick = async () => {
        if (!rec) { rec = makeRecorder($("#tr")); await rec.start(); t0 = Date.now(); mic.classList.add("on"); mic.textContent = "⏹ Stop"; }
        else { talked += (Date.now() - t0) / 1000; const u = await rec.stop(); if (u) audioUrl = u; rec = null; mic.classList.remove("on"); mic.textContent = "🎙️ Svar igen"; }
      };
      $("#next").textContent = nextLabel;
      $("#next").onclick = async () => {
        if (rec) { talked += (Date.now() - t0) / 1000; const u = await rec.stop(); if (u) audioUrl = u; rec = null; }
        onNext();
      };
    }
    const answerBox = `<div class="transcript" id="tr" style="max-width:560px;margin:14px auto"><i>Tryk på mikrofonen og svar.</i></div>
      <div class="row" style="justify-content:center"><button class="btn rec" id="mic">🎙️ Svar</button><button class="btn speak" id="next"></button></div>`;

    function choose() {
      shell(`
        <span class="phase">Emne: ${esc(p.title)}</span>
        <p style="max-width:560px;margin:14px auto">Til prøven får hver prøvedeltager sit eget billede. Vælg et billede. Du får ½ minut til at se på det, før samtalen begynder.</p>
        <div class="row" style="justify-content:center">${p.pictures.map((_, i) => `<button class="btn speak" data-pic="${i}">Billede ${i + 1}</button>`).join("")}</div>`, 0);
      $$("[data-pic]").forEach(b => b.onclick = () => { pic = p.pictures[+b.dataset.pic]; look(); });
    }
    function look() {
      let left = 30;
      shell(`
        <span class="phase">Se på billedet</span>
        <div class="clock" id="clock" style="font-size:2.4rem">${fmtTime(left)}</div>
        ${picture()}
        <p class="small muted">Tænk over: Hvem? Hvor? Hvad laver de? Hvordan har de det?</p>
        <button class="btn speak" id="ready">Jeg er klar</button>`, 0);
      every(1000, () => { left--; const c = $("#clock"); if (c) c.textContent = fmtTime(Math.max(0, left)); if (left <= 0) describe(); });
      $("#ready").onclick = describe;
    }
    function describe() {
      clearTimers();
      const q = "Vil du beskrive billedet? Hvad kan du se?";
      shell(`
        <span class="phase">Beskriv billedet</span>
        ${picture()}
        <div class="bubble">🧑‍🏫 ${esc(q)}</div>
        ${exBtn(SA && SA.d && SA.d[p.pictures.indexOf(pic)], enOf("d", p.pictures.indexOf(pic)))}
        ${answerBox}`, 1);
      exWire(SA && SA.d && SA.d[p.pictures.indexOf(pic)]);
      speak(q);
      micControls(() => { qi = 0; interview(); }, "Videre til spørgsmål →");
    }
    function interview() {
      const q = p.interview[qi];
      shell(`
        <span class="phase">Eksaminator spørger</span>
        ${picture()}
        <div class="dots" style="margin:12px 0">${p.interview.map((_, i) => `<i class="${i <= qi ? "on" : ""}"></i>`).join("")}</div>
        <div class="bubble">🧑‍🏫 ${esc(q)}</div>
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost sm" id="say">🔊 Hør igen</button></div>
        ${exBtn(SA && SA.q && SA.q[qi], enOf("q", qi))}
        ${answerBox}`, 2);
      exWire(SA && SA.q && SA.q[qi]);
      speak(q);
      $("#say").onclick = () => speak(q);
      micControls(() => { if (qi < p.interview.length - 1) { qi++; interview(); } else { ti = 0; talk(); } },
        qi < p.interview.length - 1 ? "Næste spørgsmål →" : "Videre til samtalen →");
    }
    function talk() {
      const line = p.talk[ti];
      const who = line.who === "partner" ? "👤 Din samtalepartner" : "🧑‍🏫 Eksaminator";
      shell(`
        <span class="phase">Samtale med en anden prøvedeltager</span>
        <p class="small muted" style="max-width:560px;margin:10px auto">Til prøven taler du med den anden prøvedeltager. Svar, giv din mening med en begrundelse, og stil gerne et spørgsmål tilbage.</p>
        <div class="dots" style="margin:12px 0">${p.talk.map((_, i) => `<i class="${i <= ti ? "on" : ""}"></i>`).join("")}</div>
        <div class="bubble"><span class="small muted">${who}</span><br>${esc(line.say)}</div>
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost sm" id="say">🔊 Hør igen</button></div>
        ${exBtn(SA && SA.t && SA.t[ti], enOf("t", ti))}
        ${answerBox}`, 3);
      exWire(SA && SA.t && SA.t[ti]);
      speak(line.say);
      $("#say").onclick = () => speak(line.say);
      micControls(() => { if (ti < p.talk.length - 1) { ti++; talk(); } else feedback(); },
        ti < p.talk.length - 1 ? "Næste →" : "Afslut");
    }
    function feedback() {
      shell(`
        <span class="phase">Godt klaret! 🎉</span>
        <div class="row" style="justify-content:center;gap:12px;margin:12px 0 16px"><span class="pill">⏱️ ${fmtTime(talked)} talt</span></div>
        ${audioUrl ? `<p><b>Hør dit sidste svar:</b></p><audio controls src="${audioUrl}" style="width:100%;max-width:480px"></audio>` : ""}
        <ul class="points-list small" style="margin-top:14px">
          <li>Beskrev jeg både personer, sted og hvad der sker?</li>
          <li>Begrundede jeg mine meninger med "fordi …"?</li>
          <li>Stillede jeg selv spørgsmål til min samtalepartner?</li>
          <li>Gik jeg fra mine egne erfaringer til mere generelle synspunkter?</li>
        </ul>
        <div class="row" style="justify-content:center;margin-top:16px">
          <button class="btn speak" id="again">Øv igen</button>
          ${SA ? `<button class="btn ghost" id="wholeEx2">📄 Se hele eksemplet</button>` : ""}
          <a class="btn ghost" href="#/speaking">Nyt emne</a>
        </div>`, 4);
      finishSpeaking(p.id, talked, true);
      if ($("#wholeEx2")) $("#wholeEx2").onclick = wholeSample;
      $("#again").onclick = () => speakingPicture(id);
      $(".stage").appendChild(oralRubric(2));
      simNext("pic", p.id);
    }
    if (startPic !== undefined && p.pictures[+startPic]) { pic = p.pictures[+startPic]; look(); } else choose();
  }

  // ---------- PD3 mundtlig delprøve 2: samtale om et emne ud fra to billeder (rigtige prøveemner) ----------
  // Data: PD2.EXAMS.pd3.SPEAKING_TOPIC (js/data-pd3-oral.js). The examiner shows two pictures, asks for a
  // short description, then the first obligatory question (A or B) + follow-up and the second one + follow-up.
  function modelHtml(txt) {
    return String(txt || "").split(/\n\n+/).map(par => {
      const lines = par.split("\n");
      const items = lines.filter(l => /^\s*[-•→]\s*/.test(l));
      if (items.length && items.length >= lines.length - 1) {
        const head = lines.find(l => !/^\s*[-•→]\s*/.test(l));
        return `${head ? `<p><b>${esc(head)}</b></p>` : ""}<ul>${items.map(l => `<li>${esc(l.replace(/^\s*[-•→]\s*/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p>${esc(par).replace(/\n/g, "<br>")}</p>`;
    }).join("");
  }
  function speakingTopic(id) {
    const p = findItem("SPEAKING_TOPIC", id);
    if (!p) return speakingList();
    const steps = ["Se billederne", "Beskriv", "1. spørgsmål", "2. spørgsmål", "Færdig"];
    const letters = ["A", "B"].filter(l => p.first[l] && p.first[l].q);
    let talked = 0, rec = null, t0 = 0, audioUrl = null, letter = letters[Math.floor(Math.random() * letters.length)] || "A";
    const pics = () => `<div class="topic-pics">${p.pictures.map(x => `<figure class="photo"><img src="${esc(x.file)}" alt="${esc(x.alt || x.caption || "Billede til emnet")}" loading="lazy">${x.caption ? `<figcaption><b>${esc(x.caption)}</b></figcaption>` : ""}</figure>`).join("")}</div>
      <p class="small muted src-credit">Billeder og eksaminators spørgsmål fra Prøve i Dansk 3${p.set ? `, sæt ${p.set}` : ""} – offentliggjort som øvemateriale. Modelsvarene er skrevet af DanskKlar.</p>`;
    const model = (txt, label = "💡 Vis modelsvar") => txt ? `<details class="model-ans"><summary>${label}</summary><div class="model">${modelHtml(txt)}</div></details>` : "";
    function shell(inner, stepIdx) {
      app.innerHTML = `
        <a class="back" href="#/speaking">← Alle taleopgaver</a>
        <h1>🖼️ ${esc(p.title)} <span class="tag real">Emne fra prøven${p.session ? ` · ${esc(p.session)}` : ""}</span></h1>
        <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px" id="pl">
          <div class="card stage">
            <div class="steps">${steps.map((s, i) => `<span class="${i === stepIdx ? "on" : i < stepIdx ? "done" : ""}">${i + 1}. ${s}</span>`).join("")}</div>
            ${inner}
          </div>
          <div class="card">
            <h3>💬 Nyttige vendinger</h3>
            <div class="chips">${PD3_TOPIC_PHRASES.map(x => `<span class="chip">${esc(x)}</span>`).join("")}</div>
            <details class="info" style="margin-top:14px"><summary>💡 Ord du kan bruge om billederne</summary>
              <div class="chips">${p.pictures.flatMap(x => x.words || []).map(w => `<span class="chip">${esc(w)}</span>`).join("")}</div></details>
            <p class="small muted" style="margin-top:14px">Til prøven trækker du et af tre emner. Delprøve 2 varer ca. 4½ minut. Svar med en mening, en begrundelse og et eksempel – og se gerne sagen fra flere sider.</p>
          </div>
        </div>`;
      if (innerWidth < 900) $("#pl").style.gridTemplateColumns = "1fr";
    }
    const answerBox = `<div class="transcript" id="tr" style="max-width:560px;margin:14px auto"><i>Tryk på mikrofonen og svar.</i></div>
      <div class="row" style="justify-content:center"><button class="btn rec" id="mic">🎙️ Svar</button><button class="btn speak" id="next"></button></div>`;
    function micControls(onNext, nextLabel) {
      const mic = $("#mic");
      mic.onclick = async () => {
        if (!rec) { rec = makeRecorder($("#tr")); await rec.start(); t0 = Date.now(); mic.classList.add("on"); mic.textContent = "⏹ Stop"; }
        else { talked += (Date.now() - t0) / 1000; const u = await rec.stop(); if (u) audioUrl = u; rec = null; mic.classList.remove("on"); mic.textContent = "🎙️ Svar igen"; }
      };
      $("#next").textContent = nextLabel;
      $("#next").onclick = async () => {
        if (rec) { talked += (Date.now() - t0) / 1000; const u = await rec.stop(); if (u) audioUrl = u; rec = null; }
        onNext();
      };
    }
    function ask(phase, stepIdx, q, answer, next, nextLabel, extra = "") {
      shell(`
        <span class="phase">${phase}</span>
        ${extra}
        <div class="bubble">🧑‍🏫 ${esc(q)}</div>
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost sm" id="say">🔊 Hør igen</button></div>
        ${answerBox}
        ${model(answer)}
        <details class="info" style="margin-top:10px"><summary>🖼️ Se billederne igen</summary>${pics()}</details>`, stepIdx);
      speak(q);
      $("#say").onclick = () => speak(q);
      micControls(next, nextLabel);
    }
    function look() {
      let left = 10;
      const intro = p.intro || `Her er der to billeder til emnet '${p.title}'.`;
      shell(`
        <span class="phase">Se på billederne</span>
        <div class="bubble">🧑‍🏫 ${esc(intro)} Du har nu ca. 10 sekunder til at kigge på billederne.</div>
        <div class="clock" id="clock" style="font-size:2.4rem">${fmtTime(left)}</div>
        ${pics()}
        <button class="btn speak" id="ready">Jeg er klar</button>`, 0);
      speak(intro + " Du har nu ca. 10 sekunder til at kigge på billederne.");
      every(1000, () => { left--; const c = $("#clock"); if (c) c.textContent = fmtTime(Math.max(0, left)); if (left <= 0) describe(); });
      $("#ready").onclick = describe;
    }
    function describe() {
      clearTimers();
      const q = "Vil du godt beskrive kort, hvad der sker i de to situationer?";
      shell(`
        <span class="phase">Beskriv billederne</span>
        ${pics()}
        <div class="bubble">🧑‍🏫 ${esc(q)}</div>
        ${answerBox}`, 1);
      speak(q);
      micControls(first, "Videre til 1. spørgsmål →");
    }
    function first() {
      const f = p.first[letter];
      const other = letter === "A" ? "B" : "A";
      ask(`Første obligatoriske spørgsmål · ${letter}`, 2, f.q, f.answer, () => firstFollow(), f.follow ? "Opfølgende spørgsmål →" : "Videre →",
        (p.first[other] && p.first[other].q ? `<p class="small muted">Eksaminator vælger spørgsmål A eller B. <button class="btn ghost sm" id="swap">Prøv spørgsmål ${other} i stedet</button></p>` : "") +
        (f.lead ? `<p class="small muted">Eksaminator indleder: <i>${esc(f.lead)}</i></p>` : ""));
      const sw = $("#swap"); if (sw) sw.onclick = () => { letter = other; first(); };
    }
    function firstFollow() {
      const f = p.first[letter];
      if (!f.follow) return second();
      ask("Opfølgende spørgsmål", 2, f.follow, f.followAnswer, second, "Videre til 2. spørgsmål →");
    }
    function second() {
      if (!p.second || !p.second.q) return done();
      ask("Andet obligatoriske spørgsmål", 3, p.second.q, p.second.answer, () => p.second.follow ? secondFollow() : done(), p.second.follow ? "Opfølgende spørgsmål →" : "Afslut");
    }
    function secondFollow() {
      ask("Opfølgende spørgsmål", 3, p.second.follow, p.second.followAnswer, done, "Afslut");
    }
    function done() {
      speak("Tak, så er prøven forbi.");
      const all = [["Første obligatoriske spørgsmål A", p.first.A], ["Første obligatoriske spørgsmål B", p.first.B], ["Andet obligatoriske spørgsmål", p.second]]
        .filter(x => x[1] && x[1].q);
      shell(`
        <span class="phase">Tak, så er prøven forbi. 🎉</span>
        <div class="row" style="justify-content:center;gap:12px;margin:12px 0 16px"><span class="pill">⏱️ ${fmtTime(talked)} talt</span></div>
        ${audioUrl ? `<p><b>Hør dit sidste svar:</b></p><audio controls src="${audioUrl}" style="width:100%;max-width:480px"></audio>` : ""}
        <ul class="points-list small" style="margin-top:14px;text-align:left">
          <li>Gav jeg min mening og begrundede den med "fordi …" og et eksempel?</li>
          <li>Så jeg sagen fra flere sider (fordele og ulemper)?</li>
          <li>Gik jeg fra billederne til mere generelle synspunkter om samfundet?</li>
          <li>Brugte jeg forbinderord som "desuden", "derimod" og "alt i alt"?</li>
        </ul>
        <div class="topic-review">${all.map(([h, x]) => `<div class="card"><h3>${h}</h3><p><b>${esc(x.q)}</b></p>${model(x.answer, "💡 Modelsvar")}
          ${x.follow ? `<p style="margin-top:10px"><b>Opfølgende:</b> ${esc(x.follow)}</p>${model(x.followAnswer, "💡 Modelsvar")}` : ""}</div>`).join("")}
          ${p.conclusion ? `<div class="card"><h3>Konklusion</h3><div class="model">${modelHtml(p.conclusion)}</div></div>` : ""}</div>
        <p class="small muted">Modelsvarene er skrevet af DanskKlar som eksempler – brug dem som inspiration, ikke som facitliste.</p>
        <div class="row" style="justify-content:center;margin-top:16px">
          <button class="btn speak" id="again">Øv igen</button>
          <a class="btn ghost" href="#/speaking">Nyt emne</a>
        </div>`, 4);
      finishSpeaking(p.id, talked, true);
      $("#again").onclick = () => speakingTopic(id);
    }
    look();
  }
  const PD3_TOPIC_PHRASES = ["På det ene billede kan man se …", "Det andet billede viser …", "Jeg tror, at det skyldes, at …", "En fordel er, at … En ulempe er derimod, at …", "Det kommer an på …", "Set fra arbejdsgiverens side …", "Alt i alt mener jeg, at …"];

  function speakingDialog(id) {
    const d = findItem("SPEAKING_DIALOG", id);
    if (!d) return speakingList();
    let i = -1, talked = 0, rec = null, t0 = 0;
    const log = [];

    function render() {
      app.innerHTML = `
        <a class="back" href="#/speaking">← Alle taleopgaver</a>
        <h1>💬 ${esc(d.title)}</h1>
        <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px" id="dl">
          <div class="card stage">
            ${i < 0 ? `
              <span class="phase">Situationen</span>
              <p style="font-size:1.1rem;font-weight:700;max-width:560px;margin:14px auto">${esc(d.situation)}</p>
              <button class="btn speak" id="start">Start samtalen</button>` :
              i >= d.lines.length ? `
              <span class="phase">Samtalen er slut 🎉</span>
              <p style="margin-top:12px">Du har svaret på ${d.lines.length} replikker og talt i ${fmtTime(talked)}.</p>
              <p class="small muted">Tip: Prøv igen og giv længere svar med en begrundelse – "… fordi …".</p>
              <div class="row" style="justify-content:center"><button class="btn speak" id="again">Øv igen</button><a class="btn ghost" href="#/speaking">Ny opgave</a></div>` : `
              <div class="dots" style="margin-bottom:14px">${d.lines.map((_, k) => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</div>
              <div class="bubble">🧑‍🏫 ${esc(d.lines[i])}</div>
              <div class="row" style="justify-content:center;margin-top:12px"><button class="btn ghost sm" id="say">🔊 Hør igen</button></div>
              <div class="transcript" id="tr" style="max-width:560px;margin:14px auto"><i>Tryk på mikrofonen og svar.</i></div>
              <div class="row" style="justify-content:center">
                <button class="btn rec" id="mic">🎙️ Svar</button>
                <button class="btn speak" id="next">${i < d.lines.length - 1 ? "Næste replik →" : "Afslut"}</button>
              </div>`}
            ${log.length ? `<details class="info" style="max-width:560px;margin:18px auto 0;text-align:left"><summary>Samtalen indtil nu</summary>
              ${log.map(([q, a]) => `<div class="bubble small" style="margin:8px 0">${esc(q)}</div>${a ? `<div class="bubble me small" style="margin:8px 0">${esc(a)}</div>` : ""}`).join("")}</details>` : ""}
          </div>
          <div class="card">
            <h3>💬 Nyttige vendinger</h3>
            <div class="chips">${d.phrases.map(p => `<span class="chip">${esc(p)}</span>`).join("")}</div>
            <p class="small muted" style="margin-top:12px">Husk: spørg også eksaminator om hans eller hendes mening – "Hvad synes du?"</p>
          </div>
        </div>`;
      if (innerWidth < 900) $("#dl").style.gridTemplateColumns = "1fr";
      const st = $("#start"); if (st) st.onclick = () => { i = 0; render(); speak(d.lines[0]); };
      const ag = $("#again"); if (ag) ag.onclick = () => speakingDialog(id);
      const say = $("#say"); if (say) say.onclick = () => speak(d.lines[i]);
      const mic = $("#mic");
      if (mic) mic.onclick = async () => {
        if (!rec) { rec = makeRecorder($("#tr")); await rec.start(); t0 = Date.now(); mic.classList.add("on"); mic.textContent = "⏹ Stop"; }
        else { talked += (Date.now() - t0) / 1000; await rec.stop(); mic.classList.remove("on"); mic.textContent = "🎙️ Svar igen"; }
      };
      const nx = $("#next");
      if (nx) nx.onclick = async () => {
        let ans = "";
        if (rec) { if (rec.active) { talked += (Date.now() - t0) / 1000; await rec.stop(); } ans = rec.text; rec = null; }
        log.push([d.lines[i], ans]);
        i++;
        render();
        if (i < d.lines.length) speak(d.lines[i]);
        else finishSpeaking(d.id, talked, true);
      };
    }
    render();
  }

  // ---------- Words game ----------
  function wordsGame() {
    let dir = "da";
    function intro() {
      app.innerHTML = `
        <a class="back" href="#/games">← Alle spil</a>
        <h1>⚡ Ordjagt</h1>
        <p class="muted">Ord fra ${META().name}-opgaverne. Du har 60 sekunder – svar rigtigt i træk for at få combo-bonus!</p>
        <div class="card stage">
          <div class="word-big">🏆 ${wordBest()}</div>
          <p class="muted">Din rekord</p>
          <div class="row" style="justify-content:center;margin:12px 0">
            <button class="chip ${dir === "da" ? "on" : ""}" data-dir="da">Dansk → engelsk</button>
            <button class="chip ${dir === "en" ? "on" : ""}" data-dir="en">Engelsk → dansk</button>
          </div>
          <button class="btn words" id="go">Start!</button>
        </div>`;
      $$("[data-dir]").forEach(b => b.onclick = () => { dir = b.dataset.dir; intro(); });
      $("#go").onclick = play;
    }
    function play() {
      let left = 60, score = 0, combo = 0, deck = shuffle(EX().WORDS), idx = 0, locked = false;
      app.innerHTML = `
        <h1>⚡ Ordjagt</h1>
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">⏱️ <span id="t">60</span>s</span><span class="pill">✅ <span id="s">0</span></span></div>
          <div class="word-big" id="w"></div>
          <div class="combo" id="c"></div>
          <div class="answers" id="a"></div>
        </div>`;
      function next() {
        if (idx >= deck.length) { deck = shuffle(EX().WORDS); idx = 0; }
        const [da, en] = deck[idx++];
        const [ask, ans] = dir === "da" ? [da, en] : [en, da];
        const pool = shuffle(EX().WORDS.filter(w => w[0] !== da)).slice(0, 3).map(w => dir === "da" ? w[1] : w[0]);
        const opts = shuffle(pool.concat(ans));
        $("#w").textContent = ask;
        $("#w").lang = dir === "da" ? "da" : "en";
        $("#a").lang = dir === "da" ? "en" : "da";
        $("#a").innerHTML = opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("");
        locked = false;
        $$("#a .choice").forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === ans;
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$("#a .choice").find(x => x.dataset.o === ans).classList.add("ok");
          if (ok) { combo++; score += combo >= 3 ? 2 : 1; } else combo = 0;
          $("#s").textContent = score;
          $("#c").textContent = combo >= 3 ? `🔥 Combo x${combo} – dobbelt point!` : "";
          setTimeout(next, ok ? 280 : 900);
        });
      }
      next();
      every(1000, () => {
        left--;
        const t = $("#t"); if (t) t.textContent = left;
        if (left <= 0) done();
      });
      function done() {
        clearTimers();
        const record = score > wordBest();
        if (record) S.words[S.exam] = score;
        if (score >= 15) award("hunter");
        markPlayed("words");
        addXP(score * 2, "ordjagt");
        if (record && score > 0) confetti();
        app.innerHTML = `
          <h1>⚡ Ordjagt</h1>
          <div class="card stage">
            <div class="word-big">${score}</div>
            <p style="font-weight:800">${record ? "🏆 Ny rekord!" : `Rekord: ${wordBest()}`}</p>
            <div class="row" style="justify-content:center"><button class="btn words" id="again">Spil igen</button><a class="btn ghost" href="#/games">Alle spil</a></div>
          </div>`;
        $("#again").onclick = play;
      }
    }
    intro();
  }

  // ---------- Exam preparation: study plan, my mistakes, mock exam, oral simulation ----------
  // The official point-to-grade table is set per exam after the exam, so this is only an estimate.
  const GRADES = [[0.9, "12"], [0.78, "10"], [0.62, "7"], [0.5, "4"], [0.4, "02"], [0.2, "00"], [0, "-3"]];
  const estGrade = pct => GRADES.find(([p]) => pct >= p)[1];
  const dayNo = d => Math.round(new Date(d + "T00:00:00").getTime() / 864e5);
  const daysUntil = d => (d ? dayNo(d) - dayNo(today()) : null);
  const findAny = (list, id) => { for (const k of Object.keys(PD2.EXAMS)) { const x = (PD2.EXAMS[k][list] || []).find(i => i.id === id); if (x) return x; } return null; };
  const mistakeCount = () => Object.keys(S.mistakes.reading).length + Object.keys(S.mistakes.grammar).length + Object.keys(S.vocab.h).length;

  // ----- Min prøveplan -----
  function planItems() {
    const days = daysUntil(S.plan.date), idx = dayNo(today());
    const items = [];
    const pick = (list, isDone) => list.find(x => !isDone(x)) || list[idx % list.length];
    if (days !== null && days >= 1 && days <= 14 && days % 3 === 1)
      items.push({ ico: "📝", text: "Prøvesimulering: hele den skriftlige prøve", kind: "exam", href: "#/exam" });
    const r = pick(EX().READING, x => S.reading[x.id]);
    if (r) items.push({ ico: "📖", text: `Læs: ${r.title}`, kind: "reading", href: `#/reading/${r.id}` });
    items.push({ ico: "📚", text: "Ordtræner: én runde (10 ord)", kind: "vocab", href: "#/games/vocab" });
    const g = pick(PD2.GRAMMAR, x => { const b = gramBest(x.id); return b && b.score === b.total; });
    items.push({ ico: "📐", text: `Grammatik: ${g.title}`, kind: "grammar", href: `#/grammar/${g.id}` });
    const mono = EX().SPEAKING_MONO.map(m => ({ x: m, href: `#/speaking/mono/${m.id}` }));
    const pics = (EX().SPEAKING_PICTURE || []).map(p => ({ x: p, href: `#/speaking/picture/${p.id}` }));
    const sp = pick(idx % 2 ? pics.concat(mono) : mono.concat(pics), s => S.speaking.done[s.x.id]);
    if (sp) items.push({ ico: "🗣️", text: `Tal: ${sp.x.title}`, kind: "speaking", href: sp.href });
    if (idx % 2 === 0) {
      const w = pick(EX().WRITING, x => S.writing[x.id] && S.writing[x.id].best);
      if (w) items.push({ ico: "✍️", text: `Skriv og bedøm: ${w.title}`, kind: "writing", href: `#/writing/${w.id}` });
    }
    if (mistakeCount()) items.push({ ico: "❌", text: "Gennemgå dine fejl", kind: "mistakes", href: "#/mistakes" });
    items.forEach(it => { it.done = todayCount(it.kind) > 0; });
    return items;
  }
  // ----- 📅 Plan dag for dag: everything still to practise, spread over the days until the exam -----
  // Units: reading sets (max 5 tasks), writing tasks, speaking tasks, grammar lessons. Undone units are spread
  // evenly over the practice days; the last two weeks get mock exams, the day before the exam is a light review
  // day. Today's list is fixed once it is shown (so finishing it does not pull in tomorrow's tasks); anything
  // not done moves to the following days by itself.
  // A realistic day: one of each (about 1–1½ hours).
  const PLAN_CAP = { reading: 1, writing: 1, speaking: 1, grammar: 1 };
  const addDay = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const DOW = ["søn", "man", "tir", "ons", "tor", "fre", "lør"];
  const dayLabel = d => { const x = new Date(d + "T12:00:00"); return `${DOW[x.getDay()]}. ${x.getDate()}/${x.getMonth() + 1}`; };
  function planUnits() {
    const E = EX(), units = [], groups = new Map();
    E.READING.forEach(r => { const g = r.group || "Ekstra læseopgaver"; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
    for (const [g, rs] of groups) for (let i = 0; i < rs.length; i += 5) {
      const part = rs.slice(i, i + 5), tasks = part.map(r => ({ href: `#/reading/${r.id}`, done: !!S.reading[r.id], label: r.title }));
      units.push({ key: "r:" + part[0].id, cat: "reading", ico: "📖", title: g.replace(/^Rigtig prøve\s*/, "") + (rs.length > 5 ? ` (del ${i / 5 + 1})` : ""), tasks, href: (tasks.find(t => !t.done) || tasks[0]).href, done: tasks.every(t => t.done) });
    }
    E.WRITING.forEach(w => { const s = S.writing[w.id]; units.push({ key: "w:" + w.id, cat: "writing", ico: "✍️", title: w.title, href: `#/writing/${w.id}`, done: !!(s && (s.best || countWords(s.draft || "") > 30)) }); });
    [["SPEAKING_MONO", "mono"], ["SPEAKING_PICTURE", "picture"], ["SPEAKING_DIALOG", "dialog"], ["SPEAKING_TOPIC", "topic"]].forEach(([list, r]) =>
      (E[list] || []).forEach(x => units.push({ key: "s:" + x.id, cat: "speaking", ico: "🗣️", title: x.title || x.topic || "Mundtlig opgave", href: `#/speaking/${r}/${x.id}`, done: !!S.speaking.done[x.id] })));
    PD2.GRAMMAR.forEach(g => { const b = gramBest(g.id); units.push({ key: "g:" + g.id, cat: "grammar", ico: g.ico || "📐", title: g.title, href: `#/grammar/${g.id}`, done: !!(b && b.score === b.total) }); });
    return units;
  }
  function planSchedule() {
    const left = daysUntil(S.plan.date);
    if (left === null || left < 1) return null;
    const per = S.plan.perWeek || 7, t0 = today();
    const isRest = d => { const w = new Date(d + "T12:00:00").getDay(); return per === 6 ? w === 0 : per === 5 ? w === 0 || w === 6 : false; };
    const days = [];
    for (let i = 0; i < left; i++) { const date = addDay(t0, i); days.push({ date, i, type: i === left - 1 && left > 1 ? "review" : isRest(date) ? "rest" : "study", units: [] }); }
    const study = days.filter(d => d.type === "study");
    // Mock exams: in the last 14 days, every third practice day counted back from the end (max 4).
    const late = study.filter(d => d.i >= left - 15), nMock = Math.min(4, Math.max(1, mockSets().length), Math.floor(late.length / 3));
    for (let k = 0; k < nMock; k++) { const d = late[late.length - 1 - k * 3]; if (d) d.mock = true; }
    const all = planUnits(), byKey = new Map(all.map(u => [u.key, u]));
    // Today's list stays as it was first shown today.
    const fr = S.plan.day && S.plan.day.date === t0 && S.plan.day.exam === S.exam ? S.plan.day.keys : null;
    let pool = all.filter(u => !u.done && !(fr && fr.includes(u.key)));
    const dropped = {};
    for (const cat of Object.keys(PLAN_CAP)) {
      const L = pool.filter(u => u.cat === cat);
      // Reading and writing are part of the mock exam, so mock days get none of those.
      const slots = study.filter(d => !(fr && d.i === 0) && !(d.mock && (cat === "reading" || cat === "writing")));
      if (!slots.length) { dropped[cat] = L.length; continue; }
      const fit = Math.min(L.length, slots.length * PLAN_CAP[cat]);
      L.slice(0, fit).forEach((u, j) => slots[Math.min(slots.length - 1, Math.floor(j * slots.length / fit))].units.push(u));
      dropped[cat] = L.length - fit;
    }
    if (fr) days[0].units = fr.map(k => byKey.get(k)).filter(Boolean);
    else if (days[0].type === "study") { S.plan.day = { date: t0, exam: S.exam, keys: days[0].units.map(u => u.key) }; save(); }
    const left2 = cat => all.filter(u => u.cat === cat && !u.done).length;
    return { days, study: study.length, mocks: nMock, dropped: Object.values(dropped).reduce((a, b) => a + b, 0),
      remain: { reading: left2("reading"), writing: left2("writing"), speaking: left2("speaking"), grammar: left2("grammar") } };
  }
  function planOverview(sch) {
    const r = sch.remain, n = (v, one, many) => `${v} ${v === 1 ? one : many}`;
    return `<div class="card plan-over">
      <h2 style="margin-top:0">Din plan frem til prøven</h2>
      <p style="margin:0 0 6px">Du har <b>${n(sch.study, "øvedag", "øvedage")}</b>${sch.mocks ? ` med <b>${n(sch.mocks, "prøvesimulering", "prøvesimuleringer")}</b> til sidst` : ""}. Tilbage at øve:</p>
      <div class="plan-chips"><span class="pill">📖 ${n(r.reading, "læsesæt", "læsesæt")}</span><span class="pill">✍️ ${n(r.writing, "skriveopgave", "skriveopgaver")}</span><span class="pill">🗣️ ${n(r.speaking, "taleopgave", "taleopgaver")}</span><span class="pill">📐 ${n(r.grammar, "grammatiklektion", "grammatiklektioner")}</span></div>
      <p class="small muted" style="margin:8px 0 0">Hver øvedag: ét læsesæt, én skriveopgave, én taleopgave og lidt grammatik – ca. 1–1½ time. De rigtige prøvesæt kommer først.${sch.dropped ? ` <b>${sch.dropped}</b> opgaver er der ikke plads til – dem kan du tage som ekstra, hvis du har mere tid.` : " Du når det hele før prøven."}</p>
    </div>`;
  }
  function planDaysHtml(sch) {
    const line = d => d.type === "rest" ? `<span class="muted">😴 Fridag</span>` : d.type === "review" ? `<span>🧘 Let dag: gennemgå dine fejl og Mine ord – og sov godt</span>`
      : [d.mock ? "📝 Prøvesimulering" : ""].concat(d.units.map(u => `${u.ico} ${esc(u.title)}`)).filter(Boolean).join(" · ") || `<span class="muted">🔁 Repetition og det, du mangler</span>`;
    const row = d => `<div class="plan-day ${d.type} ${d.mock ? "mock" : ""}"><b>${dayLabel(d.date)}</b><span>${line(d)}</span></div>`;
    const rest = sch.days.slice(1), first = rest.slice(0, 6), more = rest.slice(6);
    return `<h2 style="margin-top:22px">De næste dage</h2>
      <div class="card plan-days">${first.map(row).join("")}
        ${more.length ? `<details><summary>Se hele planen (${more.length} dage mere)</summary>${more.map(row).join("")}</details>` : ""}
        <div class="plan-day exam"><b>${dayLabel(S.plan.date)}</b><span>🍀 Prøvedag – held og lykke!</span></div></div>`;
  }
  // Today's items (also used for the banner on the home page).
  function planTodayItems(sch) {
    const d = sch.days[0], items = [];
    if (d.type === "rest") return [{ ico: "😴", text: "Fridag – lav gerne Dagens repetition", kind: "vocab", href: "#/review", done: todayCount("vocab") > 0 }];
    if (d.type === "review") return [
      { ico: "❌", text: "Gennemgå dine fejl", href: "#/mistakes", done: todayCount("mistakes") > 0 },
      { ico: "📒", text: "Øv Mine ord", href: "#/games/mineord", done: !!S.games.played.mineord && todayCount("vocab") > 0 },
      { ico: "🔁", text: "Dagens repetition", href: "#/review", done: todayCount("vocab") > 0 }];
    if (d.mock) items.push({ ico: "📝", text: "Prøvesimulering: hele den skriftlige prøve", href: "#/exam", done: todayCount("exam") > 0 });
    d.units.forEach(u => items.push({ ico: u.ico, text: u.cat === "reading" ? `Læs: ${u.title}` : u.cat === "writing" ? `Skriv og bedøm: ${u.title}` : u.cat === "speaking" ? `Tal: ${u.title}` : `Grammatik: ${u.title}`, href: u.href, done: u.done, tasks: u.tasks }));
    items.push({ ico: "🔁", text: "Dagens repetition (10 min)", href: "#/review", done: todayCount("vocab") > 0 });
    return items;
  }
  function planStatus() {
    const sch = planSchedule(), items = sch ? planTodayItems(sch) : planItems(), done = items.filter(i => i.done).length;
    if (done === items.length && items.length) {
      S.plan.log = S.plan.log || {};
      if (!S.plan.log[today()]) { S.plan.log[today()] = true; save(); addXP(30, "dagens plan"); }
    }
    return { items, done };
  }
  const countdownText = () => {
    const d = daysUntil(S.plan.date);
    if (d === null) return "Sæt din prøvedato";
    if (d > 1) return `${d} dage til prøven`;
    if (d === 1) return "Prøven er i morgen!";
    if (d === 0) return "I dag er prøvedagen – held og lykke! 🍀";
    return "Prøven er overstået – sæt en ny dato";
  };

  function planPage() {
    const d = daysUntil(S.plan.date);
    const { items, done } = planStatus();
    const tip = d === null ? "Sæt din prøvedato, så tilpasser planen sig, jo tættere du kommer på prøven."
      : d > 30 ? "Fokus nu: ordforråd og grammatik. Små daglige skridt giver mest."
      : d > 7 ? "Øv alle tre dele hver uge, og skriv mindst to tekster om ugen."
      : d >= 1 ? "Sidste uge: lav prøvesimuleringer, gennemgå dine fejl, og sov godt."
      : "";
    const sch = planSchedule();
    const log = S.plan.log || {};
    const week = Array.from({ length: 7 }, (_, i) => { const t = new Date(Date.now() - (6 - i) * 864e5).toISOString().slice(0, 10); return { t, ok: !!log[t] }; });
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>📅 Min prøveplan <span class="tag">${META().name}</span></h1>
      <div class="card stage">
        <div class="word-big" style="font-size:clamp(1.6rem,6vw,2.4rem)">${esc(countdownText())}</div>
        <label class="row" style="justify-content:center;gap:8px">Min prøvedato:
          <input type="date" id="planDate" value="${esc(S.plan.date)}" class="short" style="width:auto;padding:6px 10px"></label>
        <label class="row" style="justify-content:center;gap:8px;margin-top:8px">Jeg øver:
          <select id="planPer" class="short" style="width:auto;padding:6px 10px">${[[7, "alle 7 dage om ugen"], [6, "6 dage (fri om søndagen)"], [5, "5 dage (fri i weekenden)"]].map(([v, t]) => `<option value="${v}" ${(S.plan.perWeek || 7) === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${tip ? `<p class="muted" style="margin-bottom:0">💡 ${esc(tip)}</p>` : ""}
      </div>
      ${sch ? planOverview(sch) : ""}
      <h2 style="margin-top:22px">I dag <span class="muted small">${done}/${items.length} klaret</span></h2>
      <div class="bar" style="margin-bottom:12px"><i style="width:${items.length ? done / items.length * 100 : 0}%"></i></div>
      <div class="stack">${items.map(it => `<a class="list-item plan-item ${it.done ? "done" : ""}" href="${it.href}">
          <span class="ico">${it.ico}</span><span class="meta"><b>${esc(it.text)}</b>${it.tasks ? `<span class="small muted">${it.tasks.filter(t => t.done).length}/${it.tasks.length} opgaver løst</span>` : ""}</span>
          <span class="score-badge ${it.done ? "full" : ""}">${it.done ? "✓" : "Start"}</span></a>`).join("")}</div>
      ${done === items.length && items.length ? `<p class="card" style="margin-top:12px;font-weight:800">🎉 Dagens plan er klaret! Kom igen i morgen.</p>` : ""}
      ${sch ? planDaysHtml(sch) : ""}
      <h2 style="margin-top:22px">De sidste 7 dage</h2>
      <div class="week">${week.map(w => `<span class="${w.ok ? "ok" : ""}" title="${w.t}">${["S", "M", "T", "O", "T", "F", "L"][new Date(w.t + "T00:00:00").getDay()]}</span>`).join("")}</div>
      <p class="small muted">${sch ? "Alle prøvesæt og opgaver, du ikke har lavet endnu, er fordelt på dagene frem til prøven. Opgaverne bliver krydset af automatisk, når du laver dem. Når du springer en dag over, flytter opgaverne automatisk til de næste dage." : "Planen ændrer sig hver dag og vælger opgaver, du ikke har lavet endnu. Opgaverne bliver krydset af automatisk, når du laver dem."}</p>`;
    $("#planDate").onchange = e => { S.plan.date = e.target.value; S.plan.day = null; save(); planPage(); };
    $("#planPer").onchange = e => { S.plan.perWeek = +e.target.value; S.plan.day = null; save(); planPage(); };
  }

  // ---------- 🎯 Er jeg klar? ----------
  // A rough readiness check per part of the exam, from what the learner has done in the app, with the
  // weakest spot and a direct link to practise it. Only an estimate – the real exam decides.
  const G7 = [12, 10, 7, 4, 2, 0, -3];
  const g7num = g => (g === "02" ? 2 : g === "00" ? 0 : +g);
  const g7str = n => { const g = G7.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)); return g === 2 ? "02" : g === 0 ? "00" : String(g); };
  function readiness() {
    const E = EX(), pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
    // Reading
    const rd = E.READING.filter(r => S.reading[r.id]), rs = rd.reduce((a, r) => a + S.reading[r.id].best, 0), rt = rd.reduce((a, r) => a + S.reading[r.id].total, 0);
    const types = {};
    rd.forEach(r => { const k = (r.kind || "Læsning").replace(/^Delprøve \d · /, ""), t = types[k] = types[k] || { s: 0, t: 0, worst: null }; const x = S.reading[r.id]; t.s += x.best; t.t += x.total; if (!t.worst || x.best / x.total < S.reading[t.worst.id].best / S.reading[t.worst.id].total) t.worst = r; });
    const weakType = Object.entries(types).map(([k, v]) => ({ k, p: pct(v.s, v.t), r: v.worst })).sort((a, b) => a.p - b.p)[0];
    const mocks = S.exams.filter(e => (e.exam || "pd2") === S.exam).slice(0, 3), mockPct = mocks.length ? Math.round(mocks.reduce((a, e) => a + e.score / e.total, 0) / mocks.length * 100) : null;
    const rPct = mockPct !== null && rd.length < 5 ? mockPct : pct(rs, rt), nextR = E.READING.find(r => !S.reading[r.id]);
    const reading = { ico: "📖", name: "Læsning", have: rd.length >= 3 || mocks.length,
      level: rd.length >= 3 || mocks.length ? (rPct >= 75 ? 2 : rPct >= 55 ? 1 : 0) : -1,
      lines: [`${rd.length} af ${E.READING.length} læseopgaver løst · ${pct(rs, rt)} % rigtige`].concat(mocks.length ? [`Prøvesimuleringer: ${mockPct} % i gennemsnit (${mocks.length})`] : []),
      grade: rd.length >= 3 ? estGrade(rPct / 100) : null,
      todo: weakType && weakType.p < 80 ? { text: `Svagest: ${weakType.k} (${weakType.p} %). Lav opgaven igen, og læs forklaringerne.`, href: `#/reading/${weakType.r.id}` }
        : nextR ? { text: "Løs flere læseopgaver – helst et helt prøvesæt med tid.", href: `#/reading/${nextR.id}` } : null };
    // Writing
    const wg = E.WRITING.filter(w => S.writing[w.id] && S.writing[w.id].best), avgW = wg.length ? wg.reduce((a, w) => a + g7num(S.writing[w.id].best), 0) / wg.length : null;
    const wDrafts = E.WRITING.filter(w => S.writing[w.id] && countWords(S.writing[w.id].draft || "") > 30).length, nextW = E.WRITING.find(w => !(S.writing[w.id] && S.writing[w.id].best));
    const writing = { ico: "✍️", name: "Skrivning", have: wg.length > 0,
      level: wg.length ? (avgW >= 7 && wg.length >= 4 ? 2 : avgW >= 4 ? 1 : 0) : -1,
      lines: [`${wDrafts} tekster skrevet · ${wg.length} bedømt`].concat(wg.length ? [`Dit skøn i gennemsnit: ${g7str(avgW)}`] : []),
      grade: wg.length ? g7str(avgW) : null,
      todo: wg.length < 4 && nextW ? { text: "Skriv flere tekster, og bedøm dem bagefter – mindst 2 om ugen.", href: `#/writing/${nextW.id}` }
        : avgW !== null && avgW < 7 ? { text: "Brug skabelonerne – de faste vendinger giver struktur og points.", href: "#/writing/skabeloner" } : nextW ? { text: "Skriv en tekst mere med tid på.", href: `#/writing/${nextW.id}` } : null };
    // Speaking
    const sp = ["SPEAKING_MONO", "SPEAKING_PICTURE", "SPEAKING_DIALOG", "SPEAKING_TOPIC"].flatMap(k => E[k] || []), spDone = sp.filter(x => S.speaking.done[x.id]).length, mins = Math.round(S.speaking.seconds / 60);
    const nextS = sp.find(x => !S.speaking.done[x.id]);
    const speaking = { ico: "🗣️", name: "Tale", have: spDone > 0,
      level: spDone ? (spDone >= 10 && mins >= 45 ? 2 : spDone >= 4 ? 1 : 0) : -1,
      lines: [`${spDone} af ${sp.length} emner øvet · ${mins} minutters tale`],
      todo: spDone < 10 ? { text: "Øv et emne mere: tal højt med timer, og optag dig selv.", href: "#/speaking" } : { text: "Prøv den mundtlige simulering – som til prøven.", href: "#/speaking/sim" } };
    // Words and grammar
    const gl = PD2.GRAMMAR.map(g => ({ g, b: gramBest(g.id) })), full = gl.filter(x => x.b && x.b.score === x.b.total).length;
    const weakG = gl.filter(x => x.b).sort((a, b) => a.b.score / a.b.total - b.b.score / b.b.total)[0], nextG = gl.find(x => !x.b);
    const vl = vLearnedCount(), mw = nb().length;
    const grammar = { ico: "📐", name: "Grammatik og ord", have: gl.some(x => x.b) || vl > 0,
      level: gl.some(x => x.b) || vl ? (full >= gl.length * 0.8 && vl >= 300 ? 2 : full >= 3 || vl >= 100 ? 1 : 0) : -1,
      lines: [`${full} af ${gl.length} grammatiklektioner klaret · ${vl} ord lært${mw ? ` · ${mw} i Mine ord` : ""}`],
      todo: weakG && weakG.b.score < weakG.b.total ? { text: `Øv igen: ${weakG.g.title}.`, href: `#/grammar/${weakG.g.id}` }
        : nextG ? { text: `Næste lektion: ${nextG.g.title}.`, href: `#/grammar/${nextG.g.id}` } : { text: "Lær nye ord i Ordtræneren hver dag.", href: "#/games/vocab" } };
    return [reading, writing, speaking, grammar];
  }
  const LVL = { "-1": ["⚪", "Ikke startet"], 0: ["🔴", "Øv mere"], 1: ["🟡", "På vej"], 2: ["🟢", "Klar"] };
  function klarPage() {
    const parts = readiness(), started = parts.filter(p => p.level >= 0), d = daysUntil(S.plan.date);
    const worst = parts.slice().sort((a, b) => a.level - b.level)[0];
    const all2 = started.length === parts.length && parts.every(p => p.level === 2);
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>🎯 Er jeg klar? <span class="tag">${META().name}</span></h1>
      <p class="muted">Et skøn ud fra det, du har øvet i appen${d !== null && d >= 0 ? ` · ${esc(countdownText())}` : ""}. Jo mere du øver, jo bedre bliver skønnet.</p>
      <div class="card stage klar-top">
        <div class="word-big" style="font-size:clamp(1.5rem,6vw,2.2rem)">${all2 ? "🟢 Du er godt på vej til prøven!" : !started.length ? "⚪ Begynd at øve, så kan vi se, hvor du står" : `${LVL[worst.level][0]} Øv mest: ${esc(worst.name)}`}</div>
        ${worst.todo && !all2 ? `<a class="btn write" href="${worst.todo.href}">▶ ${esc(worst.todo.text)}</a>` : ""}
      </div>
      <div class="grid grid-2" style="margin-top:14px">${parts.map(p => `<div class="card klar-part lvl${p.level}">
          <div class="row" style="justify-content:space-between"><h2 style="margin:0">${p.ico} ${esc(p.name)}</h2><span class="pill">${LVL[p.level][0]} ${LVL[p.level][1]}</span></div>
          ${p.grade ? `<p style="margin:8px 0 4px">Skønnet karakter: <b class="klar-grade">${esc(p.grade)}</b></p>` : ""}
          ${p.lines.map(l => `<p class="small muted" style="margin:4px 0">${esc(l)}</p>`).join("")}
          ${p.todo ? `<a class="btn ghost sm" href="${p.todo.href}" style="margin-top:8px">${esc(p.todo.text)}</a>` : ""}
        </div>`).join("")}</div>
      <div class="row" style="margin-top:16px"><a class="btn read" href="#/exam">📝 Tag en prøvesimulering</a><a class="btn ghost" href="#/plan">📅 Min prøveplan</a><a class="btn ghost" href="#/tips">💡 Tips til prøven</a></div>
      <p class="small muted" style="margin-top:12px">Skønnet er kun vejledende. Karaktererne for skrivning er dine egne skøn fra "Bedøm min tekst". Den rigtige prøve bedømmes af censorer.</p>`;
  }

  // ---------- 🗂️ Prøvens opbygning: the exam format as an outline, with an example of every part ----------
  // Built from the real exam sets in the app, so every task type links to a real example.
  const FMT = {
    pd1: { readTotal: "ca. 40 min", read: [["Læsning – opslag, annoncer, sms og huller", "ca. 40 min", null]], write: ["✍️ Skrivning", "ca. 1 time"],
      oral: [["Delprøve 1 · Præsentation", "Du fortæller kort om dig selv eller et emne fra hverdagen. Bagefter stiller eksaminator et par spørgsmål.", "SPEAKING_MONO", "mono"],
             ["Delprøve 2 · Samtale", "En kort samtale med eksaminator om en hverdagssituation, fx at købe ind eller lave en aftale.", "SPEAKING_DIALOG", "dialog"]] },
    pd2: { readTotal: "1½ time", read: [["Læseforståelse 1 · opgave 1–2", "30 min", /^Opgave [12]\b/], ["Læseforståelse 2 · opgave 3–5", "60 min", /^Opgave [345]\b/]], write: ["✍️ Skrivning", "1½ time"],
      oral: [["Delprøve 1 · Præsentation af et emne", "Du vælger et emne fra emnelisten og fortæller om dit eget liv (ca. 1½ minut). Bagefter stiller eksaminator opklarende, uddybende og generelle spørgsmål.", "SPEAKING_MONO", "mono"],
             ["Delprøve 2 · Samtale ud fra billeder", "Du får to billeder om et emne. Du beskriver dem, sammenligner og fortæller, hvad du selv mener – i en samtale med eksaminator.", "SPEAKING_PICTURE", "picture"]] },
    pd3: { readTotal: "1½ time", parts: { 1: "Delprøve 1 · e-mail (fx til en ven)", 2: "Delprøve 2 · argumenterende tekst – vælg 2A eller 2B" }, read: [["Læseforståelse 1 · delprøve 1", "ca. 25 min", /^Delprøve 1\b/], ["Læseforståelse 2 · delprøve 2–3", "ca. 65 min", /^Delprøve [23]/]], write: ["✍️ Skrivning", "ca. 2 timer"],
      oral: [["Mundtlig prøve · Emne med billeder", "Du får et emne med billeder. Du svarer på de obligatoriske spørgsmål (A og B), giver din mening og diskuterer emnet med eksaminator.", "SPEAKING_TOPIC", "topic"],
             ["Øvelse · Monolog og dialog", "Øv at tale sammenhængende om et emne og at deltage i en samtale.", "SPEAKING_MONO", "mono"]] }
  };
  function formatPage(k) {
    k = PD2.EXAMS[k] ? k : S.exam;
    const E = PD2.EXAMS[k], F = FMT[k], M = PD2.EXAM_META[k];
    // A complete real set as the reference; every task type links to it, plus a count of other examples.
    const real = E.READING.filter(r => r.real), sets = {};
    real.forEach(r => (sets[r.group] = sets[r.group] || []).push(r));
    const ref = Object.values(sets).sort((a, b) => b.length - a.length || (a[0].set || 99) - (b[0].set || 99))[0] || E.READING;
    const head = t => (t.match(/^(Opgave \d+|Delprøve \d[A-Z]?)/) || [t])[0];
    const nQ = r => r.questions.reduce((a, q) => a + (q.type === "gaps" ? Object.keys(q.answers).length : q.type === "match" ? q.items.filter(i => !i.example).length : 1), 0);
    // A label that says what the text is about: the title, or the section headings when the title is generic.
    const bare = x => x.title.replace(/^(Opgave \d+|Delprøve \d[A-Z]?)\s*[–-]\s*/, "");
    const possLabel = (x, all) => {
      const b = bare(x);
      if (all.filter(y => bare(y) === b).length < 3) return b;
      const hs = (x.sections || []).map(sc => sc.heading).filter(h => h && all.filter(y => (y.sections || []).some(sc => sc.heading === h)).length < 3);
      if (hs.length) return hs.join(" · ");
      const cards = (x.sections || []).flatMap(sc => sc.cards || []).map(c => c.title.replace(/^[A-Z]\s*[–-]?\s*/, "")).filter(t => t.length > 2);
      return cards.length ? cards.slice(0, 4).join(" · ") + (cards.length > 4 ? " …" : "") : b;
    };
    const task = r => {
      const all = (real.length ? real : E.READING).filter(x => head(x.title) === head(r.title));
      return `<li><b>${esc(head(r.title) !== r.title ? head(r.title) : r.title)}</b> – ${esc((r.kind || "").replace(/^(Delprøve \d · |Læseforståelse \d · )/, ""))} <span class="small muted">· ${nQ(r)} spørgsmål${r.minutes ? ` · ca. ${r.minutes} min` : ""}</span>
        <div class="small">Eksempel: <a href="#/reading/${r.id}">${esc(r.title)}</a></div>
        ${all.length > 1 ? `<div class="small muted fmt-line">🎲 Muligheder, fx: ${[...new Set(all.map(x => possLabel(x, all).split(" · ")[0]))].slice(0, 4).map(esc).join(", ")}${all.length > 4 ? ` (+${all.length - 4} flere)` : ""}</div>` : ""}</li>`;
    };
    const readHtml = F.read.map(([t, min, re]) => `<details class="fmt"><summary><b>${esc(t)}</b> <span class="pill">${esc(min)}</span></summary>
      <ul class="fmt-list">${ref.filter(r => !re || re.test(r.title)).map(task).join("")}</ul></details>`).join("");
    // Writing: the task types seen in the exams, each linked to an example, and the fixed phrases (templates).
    const W = E.WRITING, part = d => {
      const all = W.filter(w => w.delprove === d), exam = all.filter(w => w.real || w.recalled), ws = exam.length ? exam : all;
      const CATS = [[/diagram/i, "2A · diagram og vurdering"], [/(holdninger|forslag|faktorer|eksempler) og (vurdering|diskussion)/i, "2B · holdninger og forslag"], [/klage/i, "Klage"], [/ansøgning/i, "Ansøgning"], [/jobannonce/i, "Jobannonce"], [/invitation/i, "Invitation"], [/anmeldelse|anbefaling/i, "Anmeldelse / anbefaling"], [/takkebrev/i, "Takkebrev"], [/opslag|efterlysning|værelse|lejlighed/i, "Opslag / efterlysning"], [/læserbrev|indlæg|debat|argument/i, "Læserbrev / debatindlæg"], [/sammenlign/i, "Sammenligning"], [/sms/i, "Sms"], [/e-?mail|mail/i, "E-mail"], [/annonce/i, "Annonce"], [/tekst|artikel/i, "Kort tekst"]];
      const catOf = w => { const t = (w.kind || "") + " " + w.title; const c = CATS.find(([re]) => re.test(t)); return c ? c[1] : (w.kind || "").replace(/^Prøveopgave · /, "").replace(/ · .*$/, ""); };
      const byKind = new Map(), cnt = {};
      ws.slice().reverse().forEach(w => { const kd = catOf(w); cnt[kd] = (cnt[kd] || 0) + 1; if (!byKind.has(kd)) byKind.set(kd, w); }); // newest example first
      const mins = ws.map(w => w.minWords), maxs = ws.map(w => w.maxWords);
      const words = ws.length ? (d === 2 && new Set(mins).size === 1 && mins[0] >= 100 ? `mindst ${mins[0]} ord` : `${Math.min(...mins)}–${Math.max(...maxs)} ord`) : "";
      const tpls = [...new Set(ws.map(w => w.tpl).filter(Boolean))].map(id => PD2.TEMPLATES[id]).filter(Boolean);
      const topics = [...new Set(ws.map(w => w.title.replace(/^(A|B|2A|2B|Delprøve \d):\s*/, "").replace(/\s*\((Sæt \d+|[a-zæøå.\- ]*\d{4})\)\s*$/i, "")))].filter(t => !/^en e-mail( til (en|dine) (ven|veninde|venner))?$/i.test(t));
      return `<details class="fmt"><summary><b>${esc((F.parts && F.parts[d]) || M.writingParts[d] || "Delprøve " + d)}</b> <span class="pill">${esc(words)}</span>${k === "pd2" && d === 1 ? ` <span class="pill">vælg A eller B</span>` : ""}</summary>
        <p class="small" style="margin:6px 0">🎲 Muligheder – opgavetyper fra prøverne (tallet = antal gange). Tryk for et eksempel:</p>
        ${topics.length > 2 ? `<div class="small muted fmt-line"><span>Emner, fx:</span> ${topics.slice(-5).reverse().map(esc).join(", ")}${topics.length > 5 ? ` (+${topics.length - 5} flere)` : ""}</div>` : ""}
        <div class="chips" style="margin-top:6px">${[...byKind.entries()].sort((a, b) => cnt[b[0]] - cnt[a[0]]).map(([kd, w]) => `<a class="chip" href="#/writing/${w.id}">${esc(kd)} <span class="muted">${cnt[kd]}</span></a>`).join("")}</div>

        ${tpls.length ? `<details class="fmt fmt-sub"><summary><b>📋 Faste sætninger</b> <span class="small muted">(skabeloner – lær dem udenad)</span></summary>
          ${tpls.map(t => `<div class="fmt-tpl"><b>${t.ico || ""} ${esc(t.name)}</b> <span class="small muted">${esc(t.use || "")}</span>
            <div class="chips">${(t.marks || []).map(m => `<span class="chip no-tr" data-keep>${esc(m)}</span>`).join("")}</div></div>`).join("")}
          <a class="small" href="#/writing/skabeloner">Se alle skabeloner →</a></details>` : ""}
      </details>`;
    };
    const oralHtml = F.oral.map(([t, d, list, route]) => { const xs = E[list] || []; return xs.length ? `<details class="fmt"><summary><b>${esc(t)}</b></summary>
      <p class="small" style="margin:6px 0">${esc(d)}</p>
      <div class="small">Eksempel: <a href="#/speaking/${route}/${xs[0].id}">${esc(xs[0].title || xs[0].topic || "Øv nu")}</a></div>
      <div class="small muted fmt-line">🎲 Muligheder, fx: ${[...new Set(xs.map(x => x.title || x.topic || ""))].slice(0, 5).map(esc).join(", ")}${xs.length > 5 ? ` (+${xs.length - 5} flere)` : ""}</div></details>` : ""; }).join("");
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>🗂️ Prøvens opbygning</h1>
      <p class="muted">Sådan er prøven bygget op – med et eksempel på hver del. Tryk på en overskrift for at åbne eller lukke den.</p>
      <div class="chips" role="tablist" style="margin-bottom:12px">${["pd1", "pd2", "pd3"].map(x => `<a class="chip ${x === k ? "on" : ""}" href="#/format/${x}" role="tab" aria-selected="${x === k}">${esc(PD2.EXAM_META[x].name)}</a>`).join("")}</div>
      <div class="fmt-tree">
        <h2 style="margin:4px 0 0">${esc(M.full || M.name)}</h2>
        <details class="fmt fmt-read" open><summary><b>📖 Læsning</b> <span class="pill">${esc(F.readTotal)}</span> <span class="small muted">· skriftlig prøve</span></summary>${readHtml}</details>
        <details class="fmt fmt-write" open><summary><b>${esc(F.write[0])}</b> <span class="pill">${esc(F.write[1])}</span> <span class="small muted">· skriftlig prøve</span></summary>${[1, 2].map(part).join("")}</details>
        <details class="fmt fmt-talk" open><summary><b>🗣️ Tale</b> <span class="small muted">· mundtlig prøve</span></summary>${oralHtml}</details>
      </div>
      <p class="small muted" style="margin-top:10px">Tiderne er vejledende, og formatet kan ændre sig lidt fra prøve til prøve. Tjek altid din indkaldelse og dit sprogcenter.</p>
      <div class="row" style="margin-top:12px"><a class="btn read" href="#/exam">📝 Prøvesimulering</a><a class="btn ghost" href="#/tips">💡 Tips til prøven</a><a class="btn ghost" href="#/plan">📅 Min prøveplan</a></div>`;
  }

  // ---------- 💡 Tips og tricks til prøven ----------
  const EXAM_TIPS = [
    ["📅", "Ugerne før prøven", [
      ["Lær formatet at kende: lav mindst 2–3 prøvesimuleringer med tid, så du ved, hvor lang tid hver del tager.", "Get to know the format: do at least 2–3 timed mock exams so you know how long each part takes."],
      ["Lær skabelonerne til skrivning udenad – især start og slutning. Så bruger du ikke tid på dem til prøven.", "Learn the writing templates by heart – especially the opening and closing – so you don't spend time on them in the exam."],
      ["Øv lidt hver dag i stedet for meget én dag. 30–60 minutter dagligt giver mest.", "Practise a little every day instead of a lot on one day. 30–60 minutes a day works best."],
      ["Skriv nye ord ned (📒 Mine ord), og gentag dem. Ordforråd hjælper i alle dele af prøven.", "Save new words (📒 My words) and repeat them. Vocabulary helps in every part of the exam."],
      ["Gennemgå dine fejl (❌ Mine fejl). Man lærer mest af det, man svarede forkert på.", "Go through your mistakes (❌ My mistakes). You learn most from what you got wrong."]]],
    ["📖", "Læsning", [
      ["Læs spørgsmålet først – så ved du, hvad du skal lede efter i teksten.", "Read the question first – then you know what to look for in the text."],
      ["Du behøver ikke forstå alle ord. Led efter nøgleord, tal, navne og datoer.", "You don't need to understand every word. Look for key words, numbers, names and dates."],
      ["Pas på fælder: det samme ord i spørgsmålet og i teksten betyder ikke altid, at det er svaret. Tjek, at hele svaret passer.", "Watch out for traps: the same word in the question and the text doesn't always mean it's the answer. Check that the whole answer fits."],
      ["Ved huller: læs sætningen før og efter hullet. Passer ordet både i betydning og grammatik (en/et, flertal, tid)?", "For gaps: read the sentence before and after the gap. Does the word fit both the meaning and the grammar (en/et, plural, tense)?"],
      ["Ved \"hvem siger hvad\" og overskrifter: den første sætning i hvert afsnit fortæller ofte mest.", "For \"who says what\" and headings: the first sentence of each paragraph often tells you most."],
      ["Brug ikke for lang tid på ét spørgsmål. Spring over, og kom tilbage til sidst.", "Don't spend too long on one question. Skip it and come back at the end."],
      ["Svar på alle spørgsmål – et tomt felt giver aldrig point.", "Answer every question – an empty answer never gets points."],
      ["Ved korte svar: skriv kort og præcist, og stav ordene fra teksten rigtigt.", "For short answers: write briefly and precisely, and spell the words from the text correctly."]]],
    ["✍️", "Skrivning", [
      ["Læs opgaven to gange, og skriv om ALLE punkterne. Hvis du glemmer et punkt, kan det koste meget.", "Read the task twice and write about ALL the points. Forgetting a point can cost a lot."],
      ["Brug 5 minutter på at planlægge: ét afsnit til hvert punkt.", "Spend 5 minutes planning: one paragraph for each point."],
      ["Passer tonen til modtageren? Ven = uformel (Hej …, Kærlig hilsen). Firma eller kommune = formel (Kære …, Med venlig hilsen).", "Does the tone fit the reader? Friend = informal (Hej …, Kærlig hilsen). Company or council = formal (Kære …, Med venlig hilsen)."],
      ["Korte, korrekte sætninger er bedre end lange med fejl.", "Short, correct sentences are better than long ones with mistakes."],
      ["Brug bindeord: fordi, derfor, men, selvom, desuden, til sidst.", "Use linking words: fordi, derfor, men, selvom, desuden, til sidst."],
      ["Husk inversion: \"I weekenden spiser jeg …\" – verbet står på plads 2.", "Remember inversion: \"I weekenden spiser jeg …\" – the verb is in position 2."],
      ["Hold dig inden for ordantallet.", "Stay within the word count."],
      ["Brug de sidste 10 minutter på at læse korrektur: verber, en/et, stort bogstav efter punktum.", "Use the last 10 minutes to proofread: verbs, en/et, capital letters after full stops."]]],
    ["🗣️", "Mundtlig prøve", [
      ["Forbered dine emner: lav en lille liste med 3–4 punkter og et eksempel fra dit eget liv til hvert emne.", "Prepare your topics: make a short list of 3–4 points and an example from your own life for each topic."],
      ["Sig hvorfor: \"Jeg synes, at …, fordi …\". Eksempler og grunde giver de bedste svar.", "Say why: \"Jeg synes, at …, fordi …\". Examples and reasons make the best answers."],
      ["Forstår du ikke spørgsmålet? Spørg: \"Undskyld, kan du sige det igen?\" – det er helt i orden.", "Don't understand the question? Ask: \"Undskyld, kan du sige det igen?\" – that's completely fine."],
      ["Brug tid-købende vendinger: \"Det er et godt spørgsmål …\", \"Lad mig tænke …\".", "Use phrases that buy time: \"Det er et godt spørgsmål …\", \"Lad mig tænke …\"."],
      ["Ved billeder: beskriv først, hvad du ser (\"På billedet kan man se …\"), og fortæl så, hvad du selv mener.", "With pictures: first describe what you see (\"På billedet kan man se …\"), then say what you think."],
      ["I samtalen: stil også spørgsmål tilbage, og svar på det, den anden siger.", "In the conversation: ask questions back, and respond to what the other person says."],
      ["Det er okay at rette dig selv. Tal roligt, og hold øjenkontakt.", "It's okay to correct yourself. Speak calmly and keep eye contact."]]],
    ["🍀", "På prøvedagen", [
      ["Tjek din indkaldelse: tid, sted og hvad du skal have med – fx billed-ID.", "Check your exam letter: time, place and what to bring – e.g. photo ID."],
      ["Kom i god tid, gerne 30 minutter før.", "Arrive early, ideally 30 minutes before."],
      ["Sov godt, spis morgenmad, og tag vand med.", "Sleep well, eat breakfast and bring water."],
      ["Se på uret undervejs, så du når alle opgaverne.", "Keep an eye on the clock so you get through all the tasks."],
      ["Er du nervøs? Træk vejret dybt tre gange. Du har øvet dig – du kan det!", "Nervous? Take three deep breaths. You have practised – you can do it!"]]]
  ];
  // ----- 💬 Sætningsbank: generic sentences for all writing tasks (PD2; PD3 also gets the advanced ones) -----
  // ----- 💪 Læsetræner: Delprøve 2 (Opgave 3, 4, 5) in small steps -----
  function readTrainer(kind) {
    const T = PD2.READ_TRAINER;
    if (!T) { location.hash = "#/reading"; return; }
    S.readTrainer = S.readTrainer || {};
    const how = k => `<ol class="rt-how">${T[k].how.map(([da, en]) => `<li><span>${esc(da)}</span><span class="small muted" lang="en">${esc(en)}</span></li>`).join("")}</ol>`;
    if (!kind || !T[kind]) {
      app.innerHTML = `<a class="back" href="#/reading">← Alle læseopgaver</a>
        <h1>💪 Læsetræner – Delprøve 2</h1>
        <p class="muted">Opgave 3, 4 og 5 i små, lette trin. Én kort opgave ad gangen, et hint, hvis du har brug for det, og en forklaring bagefter. Fejl kommer igen til sidst.</p>
        <div class="stack">${["o3", "o4", "o5"].map(k => `<div class="card">
          <h2 style="margin-top:0">${esc(T[k].title)} <span class="small muted" lang="en">${esc(T[k].en)}</span></h2>
          <p style="margin:0 0 4px"><b>Sådan gør du:</b></p>${how(k)}
          <div class="row" style="margin-top:10px"><a class="btn read" href="#/laesetraener/${k}">▶ Start (10 opgaver)</a>
          ${S.readTrainer[k] ? `<span class="pill">🏆 ${S.readTrainer[k]}/10</span>` : ""}</div></div>`).join("")}</div>
        ${PD2.READ_GAMES ? `<h2 style="margin-top:22px">🎮 Hurtige spil</h2>
        <p class="muted small" style="margin-top:-4px">Træn de små ting, der gør opgaverne lettere. 10 hurtige spørgsmål.</p>
        <div class="grid grid-2 rtGames">${Object.entries(PD2.READ_GAMES).map(([id, g]) => `<a class="task read" href="#/laesetraener/spil/${id}">
          <span class="emoji">${g.ico}</span><h2>${esc(g.title)}</h2><p class="muted small" lang="en" style="margin:0">${esc(g.en)}</p>
          ${S.readGames && S.readGames[id] ? `<span class="pill" style="margin-top:8px">🏆 ${S.readGames[id]}/10</span>` : ""}</a>`).join("")}</div>` : ""}
        ${PD2.READ_TIPS ? `<h2 style="margin-top:22px">💡 Tips og tricks</h2>
        <div class="stack">${PD2.READ_TIPS.map((t, i) => `<details class="card" ${i === 0 ? "open" : ""}><summary><b>${esc(t.title)}</b> <span class="small muted" lang="en">${esc(t.en)}</span></summary>
          <ol class="rt-how" style="margin-top:8px">${t.items.map(([da, en]) => `<li><span>${esc(da)}</span><span class="small muted" lang="en">${esc(en)}</span></li>`).join("")}</ol></details>`).join("")}</div>` : ""}`;
      return;
    }
    const D = T[kind], ROUND = 10;
    let picks = shuffle(D.items).slice(0, ROUND), n = 0, score = 0;
    const again = [];
    function show() {
      if (n >= picks.length && again.length) picks = picks.concat(again.splice(0));
      if (n >= picks.length) return done();
      const it = picks[n], repeat = n >= ROUND, right = it.o[0], opts = shuffle(it.o);
      const gap = `<span class="rt-gap">___</span>`;
      const task = kind === "o3" ? `<p class="rt-text no-tr" data-keep>${esc(it.t).replace("___", gap)}</p><p class="muted small">Hvilket ord passer i hullet?</p>`
        : kind === "o4" ? `<p class="rt-text no-tr" data-keep>${esc(it.b)} ${gap} ${esc(it.f)}</p><p class="muted small">Hvilken sætning passer i hullet?</p>`
        : `<p class="rt-text no-tr" data-keep>❓ <b>${esc(it.q)}</b></p><p class="muted small">Hvilket svar passer til spørgsmålet?</p>`;
      app.innerHTML = `<a class="back" href="#/laesetraener">← Læsetræner</a>
        <h1 style="margin-bottom:6px">💪 ${esc(D.title)}</h1>
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${repeat ? "🔁 Igen" : `${n + 1}/${ROUND}`}</span><span class="pill">✅ ${score}</span></div>
          ${task}
          <div class="answers no-tr" data-keep>${opts.map(o => `<button class="choice rt-choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
          <button class="btn ghost sm" id="rtHint" style="margin-top:10px">💡 Hint</button>
          <div id="rtHintBox"></div>
          <div id="after" class="quiz-after"></div>
        </div>`;
      $("#rtHint").onclick = () => { $("#rtHintBox").innerHTML = `<div class="why" style="margin-top:8px">${how(kind)}</div>`; $("#rtHint").hidden = true; };
      let locked = false;
      $$(".rt-choice").forEach(b => b.onclick = () => {
        if (locked) return; locked = true;
        const ok = b.dataset.o === right;
        b.classList.add(ok ? "ok" : "bad");
        if (!ok) $$(".rt-choice").find(x => x.dataset.o === right).classList.add("ok");
        if (!repeat && ok) score++;
        if (!ok && !repeat) again.push(it);
        const full = kind === "o3" ? it.t.replace("___", right) : kind === "o4" ? `${it.b} ${right} ${it.f}` : `${it.q} – ${right}`;
        $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."}</p>
          <p class="small no-tr" data-keep><b>${esc(full)}</b></p>
          <div class="why">💡 <span lang="en">${esc(it.why)}</span></div>
          ${!ok && !repeat ? `<p class="small muted">Opgaven kommer igen til sidst.</p>` : ""}
          <div class="row" style="margin-top:8px"><button class="btn ghost sm" id="rtSay">🔊 Lyt</button><button class="btn read" id="nx">Næste →</button></div>`;
        $("#rtSay").onclick = () => speak(full, null, 0.85);
        $("#nx").focus();
        $("#nx").onclick = () => { n++; show(); };
      });
    }
    function done() {
      const best = Math.max(score, S.readTrainer[kind] || 0);
      S.readTrainer[kind] = best; save();
      addXP(score * 2, "læsetræner");
      if (score === ROUND) confetti();
      app.innerHTML = `<a class="back" href="#/laesetraener">← Læsetræner</a>
        <div class="card stage"><div class="word-big">${score}/${ROUND}</div>
          <p style="font-weight:800">${score === ROUND ? "🎉 Alle rigtige!" : score >= 7 ? "Rigtig flot! 💪" : "Godt forsøg – prøv igen. 🌱"}</p>
          <div class="row" style="justify-content:center"><a class="btn read" href="#/laesetraener/${kind}" id="rtAgain">🔁 Igen</a><a class="btn ghost" href="#/laesetraener">Andre opgavetyper</a><a class="btn ghost" href="#/reading">📖 Til læseopgaverne</a></div></div>`;
      $("#rtAgain").onclick = e => { e.preventDefault(); readTrainer(kind); };
    }
    show();
  }

  // ----- 🎮 Quick games for Delprøve 2 (signal words, question words, word class in a gap) -----
  function readGame(id) {
    const G = PD2.READ_GAMES && PD2.READ_GAMES[id];
    if (!G) { location.hash = "#/laesetraener"; return; }
    S.readGames = S.readGames || {};
    const ROUND = Math.min(10, G.items.length);
    let picks = shuffle(G.items).slice(0, ROUND), n = 0, score = 0, streak = 0;
    const again = [];
    function show() {
      if (n >= picks.length && again.length) picks = picks.concat(again.splice(0));
      if (n >= picks.length) return done();
      const [shown, right, why] = picks[n], repeat = n >= ROUND;
      const opts = shuffle([right].concat(shuffle(G.pool.filter(x => x !== right)).slice(0, 2)));
      app.innerHTML = `<a class="back" href="#/laesetraener">← Læsetræner</a>
        <h1 style="margin-bottom:6px">${G.ico} ${esc(G.title)}</h1>
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${repeat ? "🔁 Igen" : `${n + 1}/${ROUND}`}</span><span class="pill">🔥 ${streak}</span><span class="pill">✅ ${score}</span></div>
          <p class="rt-text no-tr" data-keep style="text-align:center;font-size:1.35rem"><b>${esc(shown).replace("___", `<span class="rt-gap">___</span>`)}</b></p>
          <p class="muted small" style="text-align:center">${esc(G.q)}</p>
          <div class="answers">${opts.map(o => `<button class="choice rt-choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
          <div id="after" class="quiz-after"></div>
        </div>`;
      let locked = false;
      $$(".rt-choice").forEach(b => b.onclick = () => {
        if (locked) return; locked = true;
        const ok = b.dataset.o === right;
        b.classList.add(ok ? "ok" : "bad");
        if (!ok) $$(".rt-choice").find(x => x.dataset.o === right).classList.add("ok");
        if (!repeat) { if (ok) { score++; streak++; } else { streak = 0; again.push(picks[n]); } }
        $("#after").innerHTML = `<p>${ok ? (streak >= 3 ? `🔥 ${streak} i træk!` : "✅ Rigtigt!") : "❌ Ikke helt."}</p>
          <div class="why">💡 <span lang="en">${esc(why)}</span></div>
          <div class="row" style="margin-top:8px"><button class="btn read" id="nx">Næste →</button></div>`;
        $("#nx").focus();
        $("#nx").onclick = () => { n++; show(); };
      });
    }
    function done() {
      S.readGames[id] = Math.max(score, S.readGames[id] || 0); save();
      addXP(score * 2, "læsespil");
      if (score === ROUND) confetti();
      app.innerHTML = `<a class="back" href="#/laesetraener">← Læsetræner</a>
        <div class="card stage"><div class="word-big">${score}/${ROUND}</div>
          <p style="font-weight:800">${score === ROUND ? "🎉 Alle rigtige!" : score >= 7 ? "Rigtig flot! 💪" : "Godt forsøg – prøv igen. 🌱"}</p>
          <div class="row" style="justify-content:center"><a class="btn read" href="#/laesetraener/spil/${id}" id="rgAgain">🔁 Igen</a><a class="btn ghost" href="#/laesetraener">Andre spil og tips</a></div></div>`;
      $("#rgAgain").onclick = e => { e.preventDefault(); readGame(id); };
    }
    show();
  }

  function sentenceBankPage() {
    const pd3 = S.exam === "pd3";
    const cats = (PD2.SENTENCE_BANK || []).map(c => ({ ...c, items: c.items.filter(it => it[2] !== "pd3" || pd3) })).filter(c => c.items.length);
    const total = cats.reduce((a, c) => a + c.items.length, 0);
    app.innerHTML = `<a class="back" href="#/writing">← Alle skriveopgaver</a>
      <h1>💬 Sætningsbank <span class="tag">${META().name}</span></h1>
      <p class="muted">${total} korte sætninger, som du kan bruge i næsten alle skriveopgaver. Skift kun ordene, så de passer til din opgave. Tryk 🔊 for at høre sætningen og 📝 for at gemme den i Mine ord.</p>
      <input class="nb-in" id="sbSearch" type="search" placeholder="Søg, fx «lyst», «naboer», «fordel» …" autocomplete="off" style="width:100%;margin:4px 0 12px">
      <div class="stack" id="sbList">${cats.map((c, ci) => `<details class="card sb-cat" ${ci < 2 ? "open" : ""}><summary><h2 style="display:inline;margin:0">${c.ico} ${esc(c.title)}</h2> <span class="small muted" lang="en">${esc(c.en)}</span></summary>
        <ul class="sb-list">${c.items.map(([da, en, lv]) => `<li class="sb-item" data-q="${esc((da + " " + en).toLowerCase())}">
          <span class="sb-da no-tr" data-keep>${esc(da)}${lv === "pd3" ? ` <span class="tag">PD3</span>` : ""}</span>
          <span class="sb-en small muted" lang="en">${esc(en)}</span>
          <span class="sb-btns"><button class="btn ghost sm" data-sbsay="${esc(da)}" aria-label="Lyt">🔊</button><button class="btn ghost sm" data-sbsave="${esc(da)}" data-en="${esc(en)}" aria-label="Gem i Mine ord">📝</button></span>
        </li>`).join("")}</ul></details>`).join("")}</div>
      <p class="small muted" style="margin-top:14px">De samme sætninger står i modelsvarene og skabelonerne. <a href="#/writing/skabeloner">📋 Se skabelonerne</a></p>`;
    $$("[data-sbsay]").forEach(b => b.onclick = () => speak(b.dataset.sbsay.replace(/…/g, ""), null, 0.85));
    $$("[data-sbsave]").forEach(b => {
      if (nbHas(b.dataset.sbsave)) { b.textContent = "✓"; b.disabled = true; }
      b.onclick = () => { if (!nbHas(b.dataset.sbsave)) nbAdd({ da: b.dataset.sbsave, en: b.dataset.en }); b.textContent = "✓"; b.disabled = true; toast("📝 Gemt i Mine ord"); };
    });
    $("#sbSearch").oninput = e => {
      const q = e.target.value.trim().toLowerCase();
      $$(".sb-item").forEach(li => { li.hidden = !!q && !li.dataset.q.includes(q); });
      $$(".sb-cat").forEach(d => { const any = $$(".sb-item", d).some(li => !li.hidden); d.hidden = !any; if (q && any) d.open = true; });
    };
  }

  function tipsPage() {
    const c = MOCK_CFG[S.exam];
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>💡 Tips og tricks til prøven <span class="tag">${META().name}</span></h1>
      <p class="muted">Gode råd til at bestå ${esc(PD2.EXAM_META[S.exam].full)}. Tryk på en overskrift for at se tipsene.</p>
      ${c ? `<div class="card"><h2 style="margin-top:0">Sådan ser den skriftlige prøve ud</h2>
        <table class="simple"><tr><th>Del</th><th>Indhold</th><th>Tid</th></tr>${c.rows.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</table>
        <p class="small muted" style="margin:8px 0 0">Tiderne er vejledende – tjek altid din indkaldelse og dit sprogcenter.</p></div>` : ""}
      <div class="stack tips" style="margin-top:14px">${EXAM_TIPS.map(([ico, title, list], i) => `<details class="card" ${i === 0 ? "open" : ""}><summary><h2 style="display:inline;margin:0">${ico} ${esc(title)}</h2></summary>
        <ol class="tip-list">${list.map(([da, en]) => `<li><span>${esc(da)}</span><span class="small muted" lang="en">${esc(en)}</span></li>`).join("")}</ol></details>`).join("")}</div>
      <div class="row" style="margin-top:16px"><a class="btn read" href="#/format">🗂️ Prøvens opbygning</a><a class="btn write" href="#/klar">🎯 Er jeg klar?</a><a class="btn read" href="#/exam">📝 Prøvesimulering</a>${S.exam === "pd3" && PD2.PD3_GUIDE ? `<a class="btn ghost" href="#/pd3guide">🧭 PD3-guide</a>` : ""}<a class="btn ghost" href="#/writing/skabeloner">📋 Skabeloner</a></div>`;
  }

  // ----- Mine fejl -----
  function mistakesPage() {
    bump("mistakes");
    const rd = Object.entries(S.mistakes.reading).map(([id, m]) => ({ r: findAny("READING", id), m })).filter(x => x.r);
    const gr = Object.entries(S.mistakes.grammar).map(([id, m]) => ({ g: PD2.GRAMMAR.find(x => x.id === id), m })).filter(x => x.g);
    const hard = Object.keys(S.vocab.h).length;
    const list = (items, id) => id ? `<ol class="wrong-list">${items.map(it => wrongRow(id, it)).join("")}</ol>` : `<ul class="mistakes">${items.map(it => `<li><span>${esc(it.q)}</span> <b>→ ${esc(it.a)}</b></li>`).join("")}</ul>`;
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>❌ Mine fejl</h1>
      <p class="muted">Her samles de spørgsmål, du har svaret forkert på. Lav opgaven igen – når du får alt rigtigt, forsvinder den fra listen.</p>
      ${!rd.length && !gr.length && !hard ? `<div class="card stage"><div class="word-big">🎉</div><p style="font-weight:800">Ingen fejl lige nu. Flot!</p></div>` : ""}
      ${rd.length ? `<h2>📖 Læsning <span class="muted small">${rd.length} opgaver</span></h2>
        <div class="stack">${rd.map(({ r, m }) => `<div class="card">
          <div class="row"><b>${esc(r.title)}</b>${r.group ? `<span class="tag">${esc(r.group)}</span>` : ""}<span class="spacer"></span>
          <a class="btn read sm" href="#/reading/${r.id}">Prøv igen</a></div>${list(m.items, r.id)}</div>`).join("")}</div>` : ""}
      ${gr.length ? `<h2 style="margin-top:20px">📐 Grammatik <span class="muted small">${gr.length} lektioner</span></h2>
        <div class="stack">${gr.map(({ g, m }) => `<div class="card">
          <div class="row"><b>${g.ico} ${esc(g.title)}</b><span class="spacer"></span><a class="btn write sm" href="#/grammar/${g.id}">Prøv igen</a></div>${list(m.items)}</div>`).join("")}</div>` : ""}
      ${hard ? `<h2 style="margin-top:20px">📚 Svære ord</h2>
        <div class="card row"><span><b>${hard}</b> ord, du har svaret forkert på i Ordtræneren.</span><span class="spacer"></span>
        <a class="btn words sm" href="#/games/vocab">Øv de svære ord</a></div>` : ""}
      ${rd.length || gr.length ? `<p style="margin-top:20px"><button class="btn ghost sm" id="clearMistakes">Ryd listen</button></p>` : ""}`;
    const c = $("#clearMistakes");
    if (c) c.onclick = () => {
      if (!c.dataset.armed) { c.dataset.armed = "1"; c.textContent = "Sikker? Klik igen"; return; }
      S.mistakes = { reading: {}, grammar: {} }; save(); mistakesPage();
    };
  }

  // ----- Prøvesimulering (mock written exam: PD1, PD2, PD3) -----
  let MOCK = null;
  // Per exam: which parts the reading is split into (minutes) and the writing time.
  const MOCK_CFG = {
    pd1: { min: { d1: 40, w: 60 }, names: { d1: "Læsning", w: "Skriftlig fremstilling" }, part: () => "d1",
      rows: [["Læsning", "Opslag, annoncer, sms og huller", "ca. 40 min"], ["Skriftlig fremstilling", "En kort besked + en kort tekst", "ca. 1 time"]] },
    pd2: { min: { d1: 30, d2: 60, w: 90 }, names: { d1: "Læseforståelse 1", d2: "Læseforståelse 2", w: "Skriftlig fremstilling" }, part: i => (i < 2 ? "d1" : "d2"),
      rows: [["Læseforståelse 1", "Opgave 1-2", "30 min"], ["Læseforståelse 2", "Opgave 3-5", "60 min"], ["Skriftlig fremstilling", "Delprøve 1 (A eller B) + delprøve 2", "1½ time"]] },
    pd3: { min: { d1: 60, w: 120 }, names: { d1: "Læseforståelse", w: "Skriftlig fremstilling" }, part: () => "d1",
      rows: [["Læseforståelse", "4 opgaver: ord, sætninger, huller og spørgsmål", "ca. 1 time"], ["Skriftlig fremstilling", "Delprøve 1 (klage eller ansøgning) + delprøve 2 (argumenterende tekst)", "ca. 2 timer"]] }
  };
  const mockCfg = () => MOCK_CFG[(MOCK && MOCK.exam) || S.exam] || MOCK_CFG.pd2;
  function mockSets(k = S.exam) {
    const E = PD2.EXAMS[k];
    if (k === "pd2") {
      const g = {};
      E.READING.filter(r => r.real).forEach(r => (g[r.group] = g[r.group] || []).push(r));
      return Object.entries(g).filter(([, rs]) => rs.length >= 5).map(([name, rs]) => {
        const reading = rs.slice().sort((a, b) => a.id.localeCompare(b.id));
        const wp = reading[0].id.replace(/^p/, "w").replace(/-\d+$/, "");
        const writing = E.WRITING.filter(w => new RegExp(`^${wp}[abc]$`).test(w.id));
        return { name, reading, writing };
      });
    }
    // PD1/PD3: each reading group is a set; tasks without a group form one more set.
    // Writing: all delprøve 1 tasks to choose from + one delprøve 2 task (picked when the set is started).
    const g = {};
    E.READING.forEach(r => { const n = r.group || `${PD2.EXAM_META[k].name} · øvesæt`; (g[n] = g[n] || []).push(r); });
    const d1 = E.WRITING.filter(w => w.delprove === 1), d2 = E.WRITING.filter(w => w.delprove === 2);
    return Object.entries(g).map(([name, reading]) => ({ name, reading, writing: d1.slice(0, 2), d2pool: d2 }));
  }
  function mockClock() {
    const el = $("#mockClock");
    if (!el || !MOCK) return;
    const st = MOCK.steps[MOCK.step], part = st && st.part;
    if (!part || !MOCK.start[part]) return;
    const left = mockCfg().min[part] * 60 - (Date.now() - MOCK.start[part]) / 1000;
    el.textContent = left >= 0 ? `⏱️ ${fmtTime(left)} tilbage` : `⏰ +${fmtTime(-left)} over tiden`;
    el.classList.toggle("over", left < 0);
    el.classList.toggle("low", left >= 0 && left < 300);
  }
  function mockHeader() {
    const st = MOCK.steps[MOCK.step];
    const readSteps = MOCK.steps.filter(s => s.type === "reading"), k = readSteps.indexOf(st);
    return `<div class="mock-bar">
      <b>📝 Prøvesimulering · ${esc(MOCK.set.name)}</b>
      <span class="pill">${mockCfg().names[st.part]}${k >= 0 ? ` · opgave ${k + 1}/${readSteps.length}` : ""}</span>
      <span class="pill" id="mockClock"></span><span class="spacer"></span>
      <button class="btn ghost sm" id="mockQuit">Afbryd</button></div>`;
  }
  function mockBind() {
    mockClock();
    const q = $("#mockQuit");
    if (q) q.onclick = () => {
      if (!q.dataset.armed) { q.dataset.armed = "1"; q.textContent = "Sikker? Klik igen"; return; }
      MOCK = null; examPage();
    };
  }
  function mockStep() {
    const st = MOCK.steps[MOCK.step];
    if (st.part && !MOCK.start[st.part]) MOCK.start[st.part] = Date.now();
    if (!MOCK.ticking) { MOCK.ticking = true; every(1000, mockClock); onLeave(() => { if (MOCK) MOCK.ticking = false; }); }
    if (st.type === "reading") {
      readingItem(st.id, {
        header: mockHeader,
        done: (score, total, wrong) => {
          MOCK.results.push({ id: st.id, part: st.part, score, total, wrong: wrong || [] });
          if (!MOCK.steps[MOCK.step + 1] || MOCK.steps[MOCK.step + 1].part !== st.part) MOCK.end[st.part] = Date.now();
          MOCK.step++; mockStep(); window.scrollTo(0, 0);
        }
      });
      mockBind();
    } else if (st.type === "writing") mockWriting();
    else mockResult();
  }
  function mockWriting() {
    const d1 = MOCK.set.writing.filter(w => w.delprove === 1), d2 = MOCK.set.writing.find(w => w.delprove === 2);
    MOCK.texts = MOCK.texts || { choice: d1[0] && d1[0].id, t1: "", t2: "" };
    const task = w => `<div class="instruction" style="background:var(--write-soft)">${esc(w.situation)}</div>${w.image ? `<figure class="photo task-chart"><img src="${esc(w.image)}" alt="${esc(w.imageAlt || "Diagram til opgaven")}" loading="lazy"></figure>` : ""}
      <ul class="points-list small">${w.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul>${taskEnBtn(w)}`;
    app.innerHTML = `${mockHeader()}
      <h1>✍️ Skriftlig fremstilling</h1>
      <p class="muted">Du har ${mockCfg().min.w >= 120 ? `${mockCfg().min.w / 60} timer` : mockCfg().min.w === 90 ? "1½ time" : "1 time"} til begge delprøver. Vælg en opgave i delprøve 1, og skriv derefter delprøve 2. Til den rigtige prøve skriver du i hånden – og du må bruge ordbøger.</p>
      <div class="card">
        <h2>Delprøve 1</h2>
        <div class="row" style="margin-bottom:10px">${d1.map(w => `<button class="chip ${MOCK.texts.choice === w.id ? "on" : ""}" data-choose="${w.id}">${esc(w.title)}</button>`).join("")}</div>
        ${d1.filter(w => w.id === MOCK.texts.choice).map(task).join("")}
        <textarea class="editor" id="mw1" lang="da" spellcheck="false" placeholder="Skriv din tekst her …">${esc(MOCK.texts.t1)}</textarea>
        <p class="small muted" id="mw1c"></p>
      </div>
      ${d2 ? `<div class="card" style="margin-top:16px">
        <h2>Delprøve 2: ${esc(d2.title)}</h2>${task(d2)}
        <textarea class="editor" id="mw2" lang="da" spellcheck="false" placeholder="Skriv din e-mail her …">${esc(MOCK.texts.t2)}</textarea>
        <p class="small muted" id="mw2c"></p>
      </div>` : ""}
      <div class="row" style="margin-top:16px"><button class="btn write" id="mwDone">Aflevér og se resultatet →</button></div>`;
    mockBind();
    const w1 = d1.find(w => w.id === MOCK.texts.choice);
    const count = () => {
      MOCK.texts.t1 = $("#mw1").value; if ($("#mw2")) MOCK.texts.t2 = $("#mw2").value;
      $("#mw1c").textContent = `${countWords(MOCK.texts.t1)} ord (mål: ${w1.minWords}-${w1.maxWords})`;
      if (d2) $("#mw2c").textContent = `${countWords(MOCK.texts.t2)} ord (mindst ${d2.minWords})`;
    };
    $$("#mw1, #mw2").forEach(t => t.oninput = count);
    count();
    $$("[data-choose]").forEach(b => b.onclick = () => { count(); MOCK.texts.choice = b.dataset.choose; mockWriting(); });
    $("#mwDone").onclick = () => { count(); MOCK.end.w = Date.now(); MOCK.step++; mockStep(); window.scrollTo(0, 0); };
  }
  // One wrong answer: the question, what you answered, the right answer and the explanation (💡 Derfor).
  function wrongRow(id, it) {
    const W = (PD2.WHY && PD2.WHY[id]) || {}, x = it.w && W[it.w];
    return `<li class="wrong-row"><div><b>${esc(it.q)}</b></div>
      <div class="small">${it.mine ? `<span class="wr-mine">✗ Dit svar: ${esc(it.mine)}</span> · ` : `<span class="wr-mine">✗ Intet svar</span> · `}<span class="wr-ok">✓ Rigtigt: ${esc(it.a)}</span></div>
      ${x ? `<div class="why">💡 <b>Derfor:</b> ${esc(x.da)}${x.en ? `<span class="why-en" lang="en">${esc(x.en)}</span>` : ""}</div>` : ""}</li>`;
  }
  function mockResult() {
    const res = MOCK.results, score = res.reduce((a, r) => a + r.score, 0), total = res.reduce((a, r) => a + r.total, 0);
    const pct = total ? score / total : 0, grade = estGrade(pct);
    const used = p => MOCK.start[p] && MOCK.end[p] ? Math.round((MOCK.end[p] - MOCK.start[p]) / 60000) : null;
    if (!MOCK.saved) {
      MOCK.saved = true;
      S.exams.unshift({ date: today(), exam: MOCK.exam, set: MOCK.set.name, score, total, grade, writing: MOCK.withWriting });
      S.exams = S.exams.slice(0, 20);
      bump("exam"); addXP(50, "prøvesimulering"); save();
      if (+grade >= 7 || grade === "10" || grade === "12") confetti();
    }
    const written = MOCK.withWriting ? [[MOCK.texts.choice, MOCK.texts.t1], [(MOCK.set.writing.find(w => w.delprove === 2) || {}).id, MOCK.texts.t2]]
      .filter(([id]) => id).map(([id, text]) => ({ w: Object.values(PD2.EXAMS).flatMap(e => e.WRITING).find(x => x.id === id), text })) : [];
    app.innerHTML = `
      <a class="back" href="#/exam">← Prøvesimulering</a>
      <h1>📝 Dit resultat · ${esc(MOCK.set.name)}</h1>
      <div class="card stage">
        <div class="word-big">${score}/${total}</div>
        <p style="font-weight:800;margin:0">Læseforståelse · anslået karakter: <span class="grade-pill ${["02", "00", "-3"].includes(grade) && grade !== "02" ? "fail" : ""}">${grade}</span></p>
        <p class="small muted">Karakteren er et skøn. Til den rigtige prøve fastsættes omregningen fra point til karakter for hver prøve. 02 eller derover er bestået.</p>
      </div>
      <div class="card" style="margin-top:16px">
        <table class="simple"><tr><th>Opgave</th><th>Point</th></tr>
          ${res.map(r => `<tr><td>${esc(findAny("READING", r.id).title)}</td><td><b>${r.score}</b>/${r.total}</td></tr>`).join("")}
        </table>
        <p class="small muted" style="margin-bottom:0">Tid brugt: ${["d1", "d2"].map(p => used(p) !== null ? `${mockCfg().names[p]} ${used(p)} af ${mockCfg().min[p]} min` : "").filter(Boolean).join(" · ")}</p>
      </div>
      ${res.some(r => r.wrong && r.wrong.length) ? `<div class="card" style="margin-top:16px">
        <h2 style="margin-top:0">❌ Gennemgå dine fejl</h2>
        <p class="small muted">Her kan du se, hvad du svarede forkert, det rigtige svar – og hvorfor.</p>
        ${res.filter(r => r.wrong && r.wrong.length).map(r => `<details class="wrong-task" open><summary><b>${esc(findAny("READING", r.id).title)}</b> <span class="small muted">· ${r.wrong.length} forkert${r.wrong.length > 1 ? "e" : ""}</span></summary>
          <ol class="wrong-list">${r.wrong.map(it => wrongRow(r.id, it)).join("")}</ol>
          <a class="btn ghost sm" href="#/reading/${r.id}">Lav opgaven igen</a></details>`).join("")}
      </div>` : res.length ? `<p class="card" style="margin-top:16px;font-weight:800">🎉 Ingen fejl i læsningen – flot!</p>` : ""}
      ${written.map(({ w, text }) => {
        const a = analyse(text, w);
        return `<div class="card" style="margin-top:16px">
          <h3>✍️ ${esc(w.title)}</h3>
          <ul class="checks">${a.checks.map(([k, t]) => `<li><span class="i">${k === "ok" ? "✅" : "💡"}</span><span>${esc(t)}</span></li>`).join("")}</ul>
          <button class="btn write sm" data-assess="${w.id}">Bedøm teksten og se modelsvaret →</button>
        </div>`;
      }).join("")}
      <div class="row" style="margin-top:16px">
        <button class="btn read" id="mockAgain">Ny prøvesimulering</button>
        <a class="btn ghost" href="#/mistakes">Se dine fejl</a>
      </div>`;
    $$("[data-assess]").forEach(b => b.onclick = () => {
      const id = b.dataset.assess, text = written.find(x => x.w.id === id).text;
      S.writing[id] = Object.assign(S.writing[id] || { ticks: [] }, { draft: text }); save();
      location.hash = `#/writing/${id}`;
    });
    $("#mockAgain").onclick = () => { MOCK = null; examPage(); };
  }
  function examPage() {
    if (MOCK && MOCK.steps[MOCK.step]) return mockStep();
    const sets = mockSets(), cfg = mockCfg(), M = META();
    const mine = S.exams.filter(e => (e.exam || "pd2") === S.exam);
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>📝 Prøvesimulering</h1>
      <div class="examsw big" role="group" aria-label="Vælg prøve" style="margin-bottom:12px">${examButtons()}</div>
      <p class="muted">Tag en hel skriftlig ${esc(M.name)}-prøve under prøvelignende forhold: med tid, uden facit undervejs og med et anslået resultat til sidst.${S.exam !== "pd2" ? ` <span class="small">${esc(M.name)}-simuleringen bruger appens øvesæt i prøvens format.</span>` : ""}</p>
      <div class="card">
        <table class="simple"><tr><th>Del</th><th>Opgaver</th><th>Tid</th></tr>
          ${cfg.rows.map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td></tr>`).join("")}
        </table>
        <label class="row" style="margin-top:14px;gap:8px">Prøvesæt:
          <select id="mockSet" class="short" style="width:auto;padding:8px">
            <option value="">🎲 Tilfældigt</option>${sets.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join("")}
          </select></label>
        <label class="tick" style="margin-top:8px"><input type="checkbox" id="mockWrite" checked> <span>Med skriftlig fremstilling (hele prøven)</span></label>
        <p class="small muted">Tip: Sæt dig et roligt sted, sluk telefonen, og lad være med at kigge i bøger under læseforståelsen – ligesom til prøven.</p>
        <button class="btn read" id="mockStart">Start prøven</button>
      </div>
      ${mine.length ? `<h2 style="margin-top:22px">Dine tidligere simuleringer</h2>
        <div class="card"><table class="simple"><tr><th>Dato</th><th>Prøvesæt</th><th>Point</th><th>Karakter</th></tr>
        ${mine.map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.set)}</td><td>${e.score}/${e.total}</td><td><b>${esc(e.grade)}</b></td></tr>`).join("")}</table></div>` : ""}`;
    $("#mockStart").onclick = () => {
      const v = $("#mockSet").value, base = v === "" ? sets[Math.floor(Math.random() * sets.length)] : sets[+v];
      const set = base.d2pool ? Object.assign({}, base, { writing: base.writing.concat(base.d2pool.length ? [base.d2pool[Math.floor(Math.random() * base.d2pool.length)]] : []) }) : base;
      const withWriting = $("#mockWrite").checked && set.writing.length > 0;
      const steps = set.reading.map((r, i) => ({ type: "reading", id: r.id, part: cfg.part(i) }));
      if (withWriting) steps.push({ type: "writing", part: "w" });
      steps.push({ type: "result" });
      MOCK = { exam: S.exam, set, withWriting, steps, step: 0, results: [], start: {}, end: {} };
      mockStep(); window.scrollTo(0, 0);
    };
  }

  // ----- Mundtlig prøvesimulering -----
  let SIM = null;
  function speakingSim(arg) {
    const pics = EX().SPEAKING_PICTURE || [], monos = EX().SPEAKING_MONO;
    if (arg === "done") {
      app.innerHTML = `<a class="back" href="#/speaking">← Alle taleopgaver</a>
        <div class="card stage"><div class="word-big">🎉</div>
        <h1>Du har gennemført en hel mundtlig prøve!</h1>
        <ul class="points-list" style="text-align:left;max-width:520px;margin:12px auto">
          <li>Talte du sammenhængende i ca. 1½ minut i delprøve 1?</li>
          <li>Svarede du på eksaminators spørgsmål med eksempler og begrundelser?</li>
          <li>Beskrev du billedet og sagde din mening i delprøve 2?</li>
          <li>Stillede du også spørgsmål i samtalen?</li>
        </ul>
        <div class="row" style="justify-content:center"><a class="btn speak" href="#/speaking/sim">Ny simulering</a><a class="btn ghost" href="#/speaking">Alle taleopgaver</a></div></div>`;
      return;
    }
    if (!pics.length) {
      app.innerHTML = `<a class="back" href="#/speaking">← Alle taleopgaver</a><h1>🎬 Mundtlig prøvesimulering</h1>
        <div class="card"><p>Simuleringen bruger PD2-prøvens to delprøver. Skift til PD2 for at prøve den.</p></div>`;
      return;
    }
    const rnd = a => a[Math.floor(Math.random() * a.length)];
    const real = pics.filter(p => p.real);
    let mono = rnd(monos), pic = rnd(real.length ? real : pics);
    const draw = () => {
      app.innerHTML = `<a class="back" href="#/speaking">← Alle taleopgaver</a>
        <h1>🎬 Mundtlig prøvesimulering</h1>
        <p class="muted">Gennemfør begge delprøver lige efter hinanden – som til den rigtige prøve. Find et roligt sted, og sig svarene højt.</p>
        <div class="card">
          <table class="simple"><tr><th>Delprøve</th><th>Indhold</th><th>Emne</th></tr>
            <tr><td>1</td><td>Præsentation af et emne (ca. 1½ min.) og spørgsmål fra eksaminator</td><td><b>${esc(mono.title)}</b></td></tr>
            <tr><td>2</td><td>Beskriv et billede, svar på spørgsmål, og tal med den anden deltager</td><td><b>${esc(pic.title)}</b></td></tr>
          </table>
          <div class="row" style="margin-top:14px"><button class="btn speak" id="simStart">Start delprøve 1</button><button class="btn ghost" id="simShuffle">🎲 Andre emner</button></div>
          <p class="small muted">Til den rigtige prøve vælger og forbereder du selv emnet til delprøve 1 hjemmefra.</p>
        </div>`;
      $("#simShuffle").onclick = () => { mono = rnd(monos); pic = rnd(real.length ? real : pics); draw(); };
      $("#simStart").onclick = () => { SIM = { step: 1, mono: mono.id, pic: pic.id }; location.hash = `#/speaking/mono/${mono.id}`; };
    };
    draw();
  }
  function simNext(kind, id) {
    if (!SIM) return;
    const box = document.createElement("div");
    box.className = "sim-next";
    if (kind === "mono" && SIM.step === 1 && SIM.mono === id) {
      const p = findAny("SPEAKING_PICTURE", SIM.pic);
      box.innerHTML = `<b>🎬 Delprøve 1 er færdig.</b> Næste: delprøve 2 – billede og samtale om "${esc(p.title)}".
        <button class="btn speak sm" id="simGo">Videre til delprøve 2 →</button>`;
      $(".stage").prepend(box);
      $("#simGo").onclick = () => { SIM.step = 2; location.hash = `#/speaking/picture/${SIM.pic}`; };
    } else if (kind === "pic" && SIM.step === 2 && SIM.pic === id) {
      box.innerHTML = `<b>🎬 Delprøve 2 er færdig.</b> <button class="btn speak sm" id="simGo">Afslut prøvesimuleringen →</button>`;
      $(".stage").prepend(box);
      $("#simGo").onclick = () => { SIM = null; addXP(40, "mundtlig simulering"); location.hash = "#/speaking/sim/done"; };
    }
  }

  // ---------- Ordbog (Danish-English dictionary built from the hover glossary) ----------
  let dictCache = null;
  function dictEntries() {
    if (dictCache) return dictCache;
    const seen = new Set();
    dictCache = PD2.GLOSSARY_RAW.split("\n").map(l => { const i = l.indexOf("="); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null; })
      .filter(e => e && e[0].length > 1 && !/^\(a name|^\((a )?name/i.test(e[1]) && !seen.has(e[0]) && seen.add(e[0]))
      .map(([da, en]) => ({ da, en, enL: en.toLowerCase() }));
    return dictCache;
  }
  // Lets you type "ae", "oe", "aa" for æ, ø, å.
  const dkFold = s => s.toLowerCase().trim().replace(/ae/g, "æ").replace(/oe/g, "ø").replace(/aa/g, "å");
  function dictSearch(q) {
    q = q.toLowerCase().trim();
    if (!q) return [];
    const qs = [...new Set([q, dkFold(q)])], ranked = [];
    const enWord = new RegExp(`(^|[^a-z])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`);
    dictEntries().forEach(e => {
      let r = 0;
      if (qs.includes(e.da)) r = 100;
      else if (qs.some(x => e.da.startsWith(x))) r = 80 - Math.min(30, e.da.length);
      else if (enWord.test(e.enL)) r = 60 - Math.min(30, e.enL.length / 2);
      else if (qs.some(x => x.length > 2 && e.da.includes(x))) r = 30;
      else if (q.length > 2 && e.enL.includes(q)) r = 20;
      if (r) ranked.push([r, e]);
    });
    return ranked.sort((a, b) => b[0] - a[0] || a[1].da.length - b[1].da.length).slice(0, 60).map(x => x[1]);
  }
  function dictionaryPage() {
    app.innerHTML = `
      <h1>🔎 Ordbog <span class="tag">dansk ⇄ engelsk</span></h1>
      <p class="muted">Søg på et dansk eller et engelsk ord. Ordbogen har ${fmtN(dictEntries().length)} ord og bøjninger fra prøveteksterne og appen. Tryk 🔊 for at høre ordet, og ⭐ for at øve det i Ordtræneren.</p>
      <div class="card">
        <input class="short dict-search" id="dq" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Skriv et ord, fx hus, arbejde eller house …" aria-label="Søg i ordbogen">
        <p class="small muted" style="margin:8px 0 0">Tip: Du kan skrive ae, oe og aa i stedet for æ, ø og å.</p>
      </div>
      <div id="dres" class="card dict-res" style="margin-top:14px" hidden></div>`;
    const inp = $("#dq"), out = $("#dres");
    const render = () => {
      const q = inp.value, res = dictSearch(q);
      try { sessionStorage.setItem("dict-q", q); } catch (e) { /* ignore */ }
      out.hidden = !q.trim();
      if (!q.trim()) return;
      out.innerHTML = res.length ? res.map(e => `<div class="vrow">
          <button class="say" data-say="${esc(e.da)}" aria-label="Hør ${esc(e.da)}">🔊</button>
          <b class="no-tr">${esc(e.da)}</b><span lang="en">${esc(e.en)}</span>
          <button class="star ${S.vocab.h[e.da] ? "on" : ""}" data-star="${esc(e.da)}" title="Øv ordet i Ordtræneren">⭐</button></div>`).join("")
        : `<p class="muted" style="margin:0">Ingen ord fundet for "${esc(q)}". Prøv grundformen, fx "spise" i stedet for "spiste".</p>`;
      $$("[data-say]", out).forEach(b => b.onclick = () => speak(b.dataset.say));
      $$("[data-star]", out).forEach(b => b.onclick = () => {
        const w = b.dataset.star;
        if (S.vocab.h[w]) delete S.vocab.h[w]; else { S.vocab.h[w] = 1; toast(`⭐ "${w}" er føjet til dine svære ord`); }
        b.classList.toggle("on", !!S.vocab.h[w]); save();
      });
    };
    let t;
    inp.oninput = () => { clearTimeout(t); t = setTimeout(render, 120); };
    try { inp.value = sessionStorage.getItem("dict-q") || ""; } catch (e) { /* ignore */ }
    render();
    inp.focus();
  }

  // ---------- Ordlister: verber, adjektiver og de 3000 hyppigste ord (for alle prøver) ----------
  const WL = {
    verber: { ico: "🔤", name: "500 verber", en: "500 common verbs" },
    adj: { ico: "🎨", name: "250 adjektiver", en: "250 common adjectives" },
    ord: { ico: "📈", name: "3000 hyppigste ord", en: "3000 most frequent words" }
  };
  const VGROUP = { b1: "-ede (gruppe 1)", b2: "-te (gruppe 2)", uv: "uregelmæssig" };
  const wlData = k => (k === "verber" ? PD2.VERBS : k === "adj" ? PD2.ADJS : PD2.FREQ) || [];
  const foldQ = s => dkFold(String(s).toLowerCase());

  // Link the 3000-word list to the reading texts.
  let FREQ_MAP = null, TEXT_INDEX = null;
  const freqMap = () => FREQ_MAP || (FREQ_MAP = new Map((PD2.FREQ || []).map((w, i) => [w[0].toLowerCase(), { rank: i + 1, en: w[1], w: w[0] }])));
  const readingWords = r => {
    const parts = [r.text || ""].concat((r.sections || []).flatMap(sec => [sec.heading || ""].concat((sec.cards || []).flatMap(c => [c.title, c.sub, c.body, c.facts]))));
    return new Set((parts.join(" ").toLowerCase().match(/[a-zæøåéü]+/g) || []));
  };
  function textIndex() {
    if (TEXT_INDEX) return TEXT_INDEX;
    TEXT_INDEX = new Map();
    Object.entries(PD2.EXAMS).forEach(([k, e]) => e.READING.forEach(r => readingWords(r).forEach(w => {
      if (!freqMap().has(w)) return;
      (TEXT_INDEX.get(w) || TEXT_INDEX.set(w, []).get(w)).push({ k, r });
    })));
    return TEXT_INDEX;
  }
  // "Vigtige ord" box in a reading task: the frequent-list words found in the text (very basic words left out).
  function freqWordsBox(r) {
    if (!PD2.FREQ) return "";
    const found = [...readingWords(r)].map(w => freqMap().get(w)).filter(x => x && x.rank > 150).sort((a, b) => a.rank - b.rank);
    if (!found.length) return "";
    return `<details class="freq-words"><summary>📈 ${found.length} vigtige ord i teksten <span class="small muted">(fra de 3000 hyppigste)</span></summary>
      <div class="fw-list">${found.map(x => `<span class="fw"><button class="say" data-say="${esc(x.w)}" aria-label="Hør ${esc(x.w)}">🔊</button><b class="no-tr">${esc(x.w)}</b> <span lang="en">${esc(x.en)}</span> <small>#${x.rank}</small></span>`).join("")}</div>
      <p class="small muted" style="margin:8px 0 0">Tallet er ordets plads på listen over de hyppigste ord. Øv dem under <a href="#/ordlister/ord">📚 Ordlister</a>.</p></details>`;
  }

  function wordlistPage(kind, quiz) {
    kind = WL[kind] ? kind : "verber";
    if (quiz) return wordlistQuiz(kind);
    const data = wlData(kind);
    let filter = "alle", shown = 100;
    app.innerHTML = `
      <h1>📚 Ordlister <span class="tag">for alle prøver</span></h1>
      <p class="muted">De vigtigste ord at kunne: 500 verber med alle former, 250 adjektiver med bøjning og de 3000 ord, der bruges mest på dansk. Søg, lyt med 🔊, og øv dig med quizzen.</p>
      <a class="card plan-banner" href="#/tal"><span class="pb-ico">🔢</span><span class="pb-meta"><b>Tal og klokken</b><span class="small muted">Hør tallene 1-100, klokken (halv to, kvart i tre) og hvor lang tid (halvanden time)</span></span><span class="pill">Ny</span></a>
      <a class="card plan-banner" href="#/mineord"><span class="pb-ico">📒</span><span class="pb-meta"><b>Mine ord</b><span class="small muted">Dine egne gemte ord og deres betydning</span></span><span class="pill">${nb().length}</span></a>
      <div class="chips wl-tabs" role="tablist">${Object.entries(WL).map(([k, w]) => `<a class="chip ${k === kind ? "on" : ""}" role="tab" aria-selected="${k === kind}" href="#/ordlister/${k}">${w.ico} ${esc(w.name)}</a>`).join("")}</div>
      <div class="card" style="margin-top:12px">
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <input class="short dict-search" id="wq" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Søg på dansk eller engelsk …" aria-label="Søg i listen" style="flex:1;min-width:200px">
          <a class="btn write" href="#/ordlister/${kind}/quiz">🎯 Øv med quiz</a>
        </div>
        ${kind === "verber" ? `<div class="chips" style="margin-top:10px">${[["alle", "Alle"], ...Object.entries(VGROUP)].map(([k, l]) => `<button class="chip ${k === "alle" ? "on" : ""}" data-vf="${k}">${esc(l)}</button>`).join("")}</div>` : ""}
        <p class="small muted" style="margin:8px 0 0" id="wcount"></p>
      </div>
      <div class="card wl-card" style="margin-top:12px"><div class="wl-scroll" id="wlist"></div>
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost" id="wmore" hidden>Vis flere</button></div></div>
      ${kind === "verber" ? `<p class="small muted">Bøjningsgrupper: <b>-ede</b> (arbejde → arbejdede), <b>-te</b> (spise → spiste) og <b>uregelmæssige</b> verber (gå → gik), som man skal lære udenad. Verber med <i>er</i> i førnutid (er gået) handler om bevægelse eller forandring.</p>` : ""}
      ${kind === "adj" ? `<p class="small muted">n-form: en stor bil · t-form: et stort hus · e-form: den store bil / store biler. Komparativ og superlativ: større – størst, eller mere/mest foran lange ord.</p>` : ""}`;
    const head = {
      verber: ["Navneform", "Nutid", "Datid", "Førnutid", "Førdatid", "Bydeform", "Gruppe", "Engelsk"],
      adj: ["n-form", "t-form", "e-form", "Komparativ", "Superlativ", "Engelsk"],
      ord: ["#", "Ord", "Engelsk", "I læsetekster"]
    }[kind];
    const rows = () => {
      const q = foldQ($("#wq").value.trim());
      return data.map((r, i) => ({ r, i })).filter(({ r }) =>
        (kind !== "verber" || filter === "alle" || r[6] === filter) &&
        (!q || r.some(c => foldQ(c).includes(q))));
    };
    const cell = (r, i) => kind === "ord"
      ? `<td class="muted">${i + 1}</td><td><button class="say" data-say="${esc(r[0])}" aria-label="Hør ${esc(r[0])}">🔊</button> <b>${esc(r[0])}</b></td><td lang="en">${esc(r[1])}</td><td>${(() => { const t = textIndex().get(r[0].toLowerCase()); return t ? `<button class="wl-texts" data-texts="${esc(r[0].toLowerCase())}">${t.length} ${t.length === 1 ? "tekst" : "tekster"}</button>` : `<span class="muted">–</span>`; })()}</td>`
      : kind === "verber"
        ? `<td><button class="say" data-say="at ${esc(r[0])}" aria-label="Hør ${esc(r[0])}">🔊</button> <b>${esc(r[0])}</b></td>${r.slice(1, 6).map(c => `<td>${esc(c)}</td>`).join("")}<td><span class="tag ${r[6] === "uv" ? "real" : ""}">${esc(r[6])}</span></td><td lang="en">${esc(r[7] || "")}</td>`
        : `<td><button class="say" data-say="${esc(r[0])}" aria-label="Hør ${esc(r[0])}">🔊</button> <b>${esc(r[0])}</b></td>${r.slice(1, 5).map(c => `<td>${esc(c)}</td>`).join("")}<td lang="en">${esc(r[5] || "")}</td>`;
    const draw = () => {
      const list = rows();
      $("#wcount").textContent = `${fmtN(list.length)} af ${fmtN(data.length)} ord`;
      $("#wlist").innerHTML = list.length ? `<table class="simple wl-table wl-${kind}"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead>
        <tbody>${list.slice(0, shown).map(({ r, i }) => `<tr>${cell(r, i)}</tr>`).join("")}</tbody></table>`
        : `<p class="muted">Ingen ord fundet.</p>`;
      $("#wmore").hidden = list.length <= shown;
      $$("#wlist [data-say]").forEach(b => b.onclick = () => speak(b.dataset.say));
      $$("#wlist [data-texts]").forEach(b => b.onclick = () => {
        const w = b.dataset.texts, list = textIndex().get(w) || [];
        openEnPop(`«${w}» i læseteksterne`, `<ul>${list.slice(0, 40).map(({ k, r }) => `<li><a href="#/reading/${esc(r.id)}" data-exam="${k}">${esc(PD2.EXAM_META[k].name)} · ${esc(r.group ? r.group.replace(/^PD2 /, "") + " · " : "")}${esc(r.title)}</a></li>`).join("")}</ul>${list.length > 40 ? `<p class="small muted">… og ${list.length - 40} mere.</p>` : ""}`, true);
        $$("#taskEnPop [data-exam]").forEach(a => a.onclick = () => { if (S.exam !== a.dataset.exam) { S.exam = a.dataset.exam; save(); renderStats(); } closeTaskEn(); });
      });
    };
    let t;
    $("#wq").oninput = () => { clearTimeout(t); shown = 100; t = setTimeout(draw, 120); };
    $("#wmore").onclick = () => { shown += 200; draw(); };
    $$("[data-vf]").forEach(b => b.onclick = () => { filter = b.dataset.vf; shown = 100; $$("[data-vf]").forEach(x => x.classList.toggle("on", x === b)); draw(); });
    draw();
  }

  // Quiz: verbs and adjectives = write the form; frequent words = choose the English meaning.
  function wordlistQuiz(kind) {
    const data = wlData(kind), ROUND = 10;
    S.wl = S.wl || {};
    let n = 0, score = 0, range = S.wl.range || 500;
    const VF = [[1, "nutid", "i dag: jeg …"], [2, "datid", "i går: jeg …"], [3, "førnutid", "jeg har / er …"]];
    const AF = [[1, "t-form", "et … hus"], [2, "e-form", "den … bil / … biler"], [3, "komparativ", "mere … / -ere"], [4, "superlativ", "mest … / -est"]];
    const pick = a => a[Math.floor(Math.random() * a.length)];
    function makeQ() {
      if (kind === "ord") {
        const pool = data.slice(Math.max(0, range - 500), range), r = pick(pool);
        const opts = shuffle([r[1], ...shuffle(pool.filter(x => x[1] !== r[1])).slice(0, 3).map(x => x[1])]);
        return { kind: "mc", da: r[0], opts, answer: r[1], srs: ["w:" + r[0], { t: "w", w: r[0] }] };
      }
      if (kind === "verber") {
        const r = pick(data), [i, name, hint] = pick(VF);
        const ans = r[i].split(/\s*\/\s*/).map(a => a.replace(/^(har|er|har\/er)\s+/, ""));
        return { kind: "type", prompt: `<b>at ${esc(r[0])}</b> <span class="muted small" lang="en">(${esc(r[7] || "")})</span><br>Skriv <b>${name}</b> <span class="muted small">– ${esc(hint)}</span>`, accept: [r[i], ...ans], show: r[i], say: r[i], srs: [`v:${r[0]}:${i}`, { t: "v", inf: r[0], name, a: r[i] }] };
      }
      let r, f;
      do { r = pick(data); f = pick(AF); } while (!r[f[0]] || r[f[0]] === "-");
      const forms = r[f[0]].split(/\s*\/\s*/);
      return { kind: "type", prompt: `<b>${esc(r[0])}</b> <span class="muted small" lang="en">(${esc(r[5] || "")})</span><br>Skriv <b>${f[1]}</b> <span class="muted small">– ${esc(f[2])}</span>`, accept: forms.concat(forms.map(x => x.replace(/^mere |^mest /, ""))), show: r[f[0]], say: forms[0] };
    }
    function show() {
      const q = makeQ();
      app.innerHTML = `<a class="back" href="#/ordlister/${kind}">← ${esc(WL[kind].name)}</a>
        <h1>🎯 Quiz: ${esc(WL[kind].name)}</h1>
        ${kind === "ord" ? `<div class="chips" style="margin-bottom:10px">${[500, 1000, 1500, 2000, 2500, 3000].filter(x => x <= Math.max(500, data.length + 499)).map(x => `<button class="chip ${x === range ? "on" : ""}" data-range="${x}">${x - 499}-${x}</button>`).join("")}</div>` : ""}
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUND}</span><span class="pill">✅ ${score}</span></div>
          ${q.kind === "mc"
            ? `<div class="word-big no-tr">${esc(q.da)}</div><button class="btn ghost sm" id="qsay">🔊 Hør</button>
               <div class="answers" style="margin-top:12px">${q.opts.map(o => `<button class="choice" lang="en" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>`
            : `<div class="drill-q no-tr">${q.prompt}</div>
               <input class="short" id="qin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Skriv svaret …" aria-label="Dit svar">
               <div class="row" style="justify-content:center;margin-top:10px"><button class="btn write" id="qchk">Tjek</button></div>`}
          <div id="qfb" class="quiz-after"></div>
        </div>`;
      $$("[data-range]").forEach(b => b.onclick = () => { range = +b.dataset.range; S.wl.range = range; save(); n = 0; score = 0; show(); });
      const done = ok => {
        if (ok) score++;
        else if (q.srs) srsAdd(q.srs[0], q.srs[1]);
        $("#qfb").innerHTML = `<p>${ok ? "✅ Rigtigt!" : `❌ Det rigtige svar er: <b>${esc(q.kind === "mc" ? q.answer : q.show)}</b>`}</p>
          <button class="btn write" id="qnext">${n + 1 < ROUND ? "Næste →" : "Se resultat"}</button>`;
        if (q.say) speak(q.say);
        $("#qnext").focus();
        $("#qnext").onclick = () => { n++; if (n < ROUND) show(); else finish(); };
      };
      if (q.kind === "mc") {
        $("#qsay").onclick = () => speak(q.da);
        let locked = false;
        $$(".choice").forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === q.answer;
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".choice").find(x => x.dataset.o === q.answer).classList.add("ok");
          done(ok);
        });
      } else {
        const inp = $("#qin");
        inp.focus();
        const chk = () => {
          if ($("#qchk").disabled) return;
          $("#qchk").disabled = true; inp.disabled = true;
          const v = norm(inp.value);
          done(q.accept.some(a => norm(a) === v));
        };
        $("#qchk").onclick = chk;
        inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); chk(); } };
      }
    }
    function finish() {
      S.wl[kind] = Math.max(S.wl[kind] || 0, score); save();
      addXP(score * 2, "ordliste");
      if (score === ROUND) confetti();
      app.innerHTML = `<a class="back" href="#/ordlister/${kind}">← ${esc(WL[kind].name)}</a>
        <h1>🎯 Quiz: ${esc(WL[kind].name)}</h1>
        <div class="card stage"><div class="word-big">${score}/${ROUND}</div>
          <p style="font-weight:800">${score === ROUND ? "🎉 Perfekt!" : score >= 7 ? "👏 Flot!" : "Øvelse gør mester – prøv en runde til."}</p>
          <div class="row" style="justify-content:center"><button class="btn write" id="qagain">Ny runde</button><a class="btn ghost" href="#/ordlister/${kind}">Til listen</a></div></div>`;
      $("#qagain").onclick = () => { n = 0; score = 0; show(); };
      $("#qagain").focus();
    }
    if (!data.length) { app.innerHTML = `<p class="muted">Listen er ikke indlæst.</p>`; return; }
    show();
  }

  // ---------- Grammatik ----------
  const GP = { S: "subjekt", V: "verbum", O: "objekt", A: "tid / sted", N: "ikke, altid …", C: "bindeord / spørgeord" };
  // "[S|Jeg] [V|spiser]" → colour-coded spans.
  const gramHtml = s => esc(s).replace(/\[([SVOANC])\|([^\]]+)\]/g, (_, k, t) => `<span class="gp ${k}" title="${GP[k]}">${t}</span>`);
  const gramLegend = () => `<div class="gp-legend">${Object.entries(GP).map(([k, n]) => `<span class="gp ${k}">${n}</span>`).join("")}</div>`;
  const gramBest = id => S.grammar[id];
  // English hints in brackets, e.g. "(because)" or "billig (cheap)", are marked as English.
  const enParens = s => esc(s).replace(/\(([^)]*)\)/g, '(<span lang="en">$1</span>)');

  function grammarList() {
    const L = PD2.GRAMMAR;
    app.innerHTML = `
      <h1>📐 Grammatik <span class="tag">for begyndere</span></h1>
      <p class="muted">Korte lektioner om, hvordan man bygger danske sætninger: subjekt og verbum, inversion, spørgsmål, bindeord, navneord, tillægsord og meget mere. Hver lektion har forklaringer på dansk og engelsk, farvede eksempler og øvelser.</p>
      <div class="card"><b class="small">Farverne i eksemplerne</b>${gramLegend()}</div>
      <h2 style="margin-top:22px">🏋️ Øvebank – træn så meget du vil</h2>
      <p class="muted small" style="margin-top:-4px">Nye opgaver hver gang: byg sætninger, flyt ikke, vælg bindeord og bøj ord. Med forklaring og farver efter hvert svar.</p>
      <div class="grid grid-2 drills">${Object.entries(DRILL_INFO).map(([k, d]) => `<a class="task read" href="#/grammar/drill/${k}">
          <span class="emoji">${d.ico}</span><h2>${esc(d.name)}</h2>
          <p class="muted small" lang="en" style="margin:0">${esc(d.en)}</p>
          ${S.drills && S.drills[k] ? `<span class="pill" style="margin-top:8px">🏆 ${S.drills[k]}/10</span>` : ""}</a>`).join("")}</div>
      <h2 style="margin-top:22px">📚 Lektioner</h2>
      <div class="stack" style="margin-top:8px">
        ${L.map((g, i) => {
          const b = gramBest(g.id);
          return `<a class="list-item" href="#/grammar/${g.id}">
            <span class="ico">${g.ico}</span>
            <span class="meta"><b>${i + 1}. ${esc(g.title)}</b><span class="small muted" lang="en">${esc(g.en)}</span></span>
            ${b ? `<span class="score-badge ${b.score === b.total ? "full" : ""}">${b.score}/${b.total}</span>` : `<span class="score-badge">Ny</span>`}
          </a>`;
        }).join("")}
      </div>`;
  }

  function grammarLesson(id) {
    const L = PD2.GRAMMAR, idx = L.findIndex(g => g.id === id), g = L[idx];
    if (!g) return grammarList();
    const prev = L[idx - 1], next = L[idx + 1];
    const exs = g.ex.map(e => e.t === "mc" ? Object.assign({}, e, { opts: shuffle(e.o.map((o, i) => ({ o, ok: i === e.a }))) }) : e);
    app.innerHTML = `
      <a class="back" href="#/grammar">← Alle lektioner</a>
      <h1>${g.ico} ${esc(g.title)}</h1>
      <p class="muted" lang="en" style="margin-top:-6px">${esc(g.en)}</p>
      <div class="card">
        <p style="margin-top:0">${esc(g.intro)}</p>
        <p class="small muted" lang="en" style="margin-bottom:0">🇬🇧 ${esc(g.introEn)}</p>
      </div>
      ${g.rules.map(r => `<div class="card gram-rule">
        <h2>${esc(r.h)}</h2>
        <p>${esc(r.da)}</p>
        <p class="small muted" lang="en">🇬🇧 ${esc(r.en)}</p>
        ${r.ex ? `<div class="gram-ex">${r.ex.map(([da, en]) => `<div class="gram-line"><button class="say" data-say="${esc(da.replace(/\[[A-Z]\|([^\]]+)\]/g, "$1"))}" aria-label="Hør sætningen">🔊</button><div><div class="gram-da">${gramHtml(da)}</div><div class="small muted" lang="en">${esc(en)}</div></div></div>`).join("")}</div>` : ""}
        ${r.table ? `<div class="table-wrap"><table class="simple gram-table"><tr>${r.table.head.map(h => `<th>${esc(h)}</th>`).join("")}</tr>${r.table.rows.map(row => `<tr>${row.map((c, ci) => r.table.head[ci] === "English" ? `<td lang="en">${esc(c)}</td>` : `<td>${enParens(c)}</td>`).join("")}</tr>`).join("")}</table></div>` : ""}
      </div>`).join("")}
      ${g.rules.some(r => r.ex) ? `<div class="card"><b class="small">Farverne</b>${gramLegend()}</div>` : ""}
      <h2 style="margin-top:24px">✏️ Øv dig</h2>
      <div class="card"><div class="gram-exs">${exs.map((e, i) => exHtml(e, i)).join("")}</div></div>
      <div id="gramRes"></div>
      <div class="row" style="margin-top:16px">
        ${prev ? `<a class="btn ghost sm" href="#/grammar/${prev.id}">← ${esc(prev.title)}</a>` : ""}
        <span class="spacer"></span>
        ${next ? `<a class="btn ghost sm" href="#/grammar/${next.id}">${esc(next.title)} →</a>` : ""}
      </div>`;

    function exHtml(e, i) {
      const q = (e.en ? `<span lang="en">${esc(e.q)}</span>` : enParens(e.q || "")).replace(/___/g, '<span class="blank">____</span>');
      if (e.t === "mc") return `<div class="q" data-ex="${i}"><div class="qtext"><span class="num">${i + 1}</span>${q}</div>
        <div class="choices gram-choices">${e.opts.map((o, k) => `<button class="choice no-tr" data-k="${k}">${esc(o.o)}</button>`).join("")}</div><div class="gram-fb"></div></div>`;
      if (e.t === "type") return `<div class="q" data-ex="${i}"><div class="qtext"><span class="num">${i + 1}</span>${q}</div>
        <div class="row"><input class="short gram-in" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Dit svar" style="max-width:320px"><button class="btn ghost sm" data-chk>Tjek</button></div><div class="gram-fb"></div></div>`;
      return `<div class="q" data-ex="${i}"><div class="qtext"><span class="num">${i + 1}</span>Byg sætningen: <span class="muted" lang="en">${esc(e.en)}</span>${e.hint ? ` <span class="small muted">· ${esc(e.hint)}</span>` : ""}</div>
        <div class="tiles answer" data-ans></div><div class="tiles" data-bank></div>
        <div class="row"><button class="btn ghost sm" data-chk disabled>Tjek</button><button class="btn ghost sm" data-clr>Ryd</button></div><div class="gram-fb"></div></div>`;
    }

    const done = {};
    function mark(i, ok, html) {
      if (done[i] !== undefined) return;
      done[i] = ok;
      const box = $(`[data-ex="${i}"] .gram-fb`);
      box.innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} ${html || ""}</p>${exs[i].why ? `<p class="small muted" lang="en">💡 ${esc(exs[i].why)}</p>` : ""}`;
      if (Object.keys(done).length === exs.length) finish();
    }
    exs.forEach((e, i) => {
      const root = $(`[data-ex="${i}"]`);
      if (e.t === "mc") {
        $$(".choice", root).forEach(b => b.onclick = () => {
          if (done[i] !== undefined) return;
          const o = e.opts[+b.dataset.k];
          b.classList.add(o.ok ? "ok" : "bad");
          if (!o.ok) $$(".choice", root).find(x => e.opts[+x.dataset.k].ok).classList.add("ok");
          mark(i, o.ok);
        });
      } else if (e.t === "type") {
        const inp = $(".gram-in", root);
        const check = () => {
          if (done[i] !== undefined || !inp.value.trim()) return;
          const ok = e.a.some(a => norm(a) === norm(inp.value));
          inp.classList.add(ok ? "ok" : "bad");
          inp.disabled = true;
          mark(i, ok, ok ? "" : `Svaret er: <b>${esc(e.a[0])}</b>`);
        };
        $("[data-chk]", root).onclick = check;
        inp.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); check(); } };
      } else {
        const words = e.da.replace(/[.,!?]/g, "").split(/\s+/).filter(Boolean);
        words[0] = words[0].toLowerCase();
        let tiles = words.map((w, k) => ({ w, k }));
        for (let k = 0; k < 6; k++) { tiles = shuffle(tiles); if (tiles.some((t, j) => t.k !== j)) break; }
        const placed = [], ans = $("[data-ans]", root), bank = $("[data-bank]", root), chk = $("[data-chk]", root);
        const draw = () => {
          ans.innerHTML = placed.map((t, k) => `<button class="tile" data-p="${k}">${esc(t.w)}</button>`).join("");
          bank.innerHTML = tiles.map((t, k) => placed.includes(t) ? "" : `<button class="tile" data-b="${k}">${esc(t.w)}</button>`).join("");
          $$("[data-p]", ans).forEach(b => b.onclick = () => { if (done[i] === undefined) { placed.splice(+b.dataset.p, 1); draw(); } });
          $$("[data-b]", bank).forEach(b => b.onclick = () => { if (done[i] === undefined) { placed.push(tiles[+b.dataset.b]); draw(); } });
          chk.disabled = placed.length !== tiles.length || done[i] !== undefined;
        };
        draw();
        $("[data-clr]", root).onclick = () => { if (done[i] === undefined) { placed.length = 0; draw(); } };
        chk.onclick = () => {
          const mine = norm(placed.map(t => t.w).join(" "));
          const ok = [e.da].concat(e.alt || []).some(a => norm(a) === mine);
          ans.classList.add(ok ? "ok" : "bad");
          chk.disabled = true;
          mark(i, ok, `<b>${esc(e.da)}</b>`);
        };
      }
    });
    $$("[data-say]").forEach(b => b.onclick = () => speak(b.dataset.say));

    function finish() {
      const score = Object.values(done).filter(Boolean).length, total = exs.length;
      const wrongs = exs.map((e, i) => done[i] ? null : { q: e.q || e.da, a: e.t === "mc" ? e.o[e.a] : e.t === "type" ? e.a[0] : e.da }).filter(Boolean);
      if (wrongs.length) S.mistakes.grammar[g.id] = { date: today(), items: wrongs }; else delete S.mistakes.grammar[g.id];
      bump("grammar");
      const old = gramBest(g.id);
      if (!old || score > old.score) S.grammar[g.id] = { score, total };
      save();
      addXP(score * 2, "grammatik");
      if (score === total) confetti();
      if (PD2.GRAMMAR.every(x => gramBest(x.id))) award("grammar");
      $("#gramRes").innerHTML = `<div class="card stage" style="margin-top:16px">
        <div class="word-big">${score}/${total}</div>
        <p style="font-weight:800">${score === total ? "🎉 Perfekt!" : score >= total * 0.75 ? "👏 Flot klaret!" : "Læs reglerne igen, og prøv en gang til."}</p>
        <div class="row" style="justify-content:center">
          <button class="btn write" id="gramAgain">Prøv igen</button>
          ${next ? `<a class="btn ghost" href="#/grammar/${next.id}">Næste lektion →</a>` : `<a class="btn ghost" href="#/grammar">Alle lektioner</a>`}
        </div></div>`;
      $("#gramAgain").onclick = () => { grammarLesson(g.id); window.scrollTo(0, 0); };
    }
  }

  // ---------- Øvebank: endless generated grammar drills ----------
  const DRILL_INFO = {
    inversion: { ico: "🔄", name: "Inversion: verbet på plads 2", en: "Inversion: the verb in second place",
      rule: "Når sætningen begynder med fx en tid (i dag, i går, om morgenen) eller derfor/heldigvis, kommer verbet lige efter – og så subjektet.",
      ruleEn: "When the sentence starts with a time (i dag, i går …) or derfor/heldigvis, the verb comes next – then the subject." },
    adverb: { ico: "🚫", name: "Ikke, altid, aldrig …", en: "Where to put ikke, altid, aldrig …",
      rule: "Hovedsætning: verbum + ikke. Med inversion: verbum + subjekt + ikke. Efter fordi, at, hvis …: subjekt + ikke + verbum.",
      ruleEn: "Main clause: verb + ikke. With inversion: verb + subject + ikke. After fordi, at, hvis …: subject + ikke + verb." },
    conj: { ico: "🔗", name: "Bindeord", en: "Conjunctions",
      rule: "og, men, eller, så, for binder to hovedsætninger. fordi, selvom, hvis, når, da, mens, at, om starter en ledsætning.",
      ruleEn: "og, men, eller, så, for join two main clauses. fordi, selvom, hvis, når, da, mens, at, om start a subordinate clause." },
    adj: { ico: "🎨", name: "Tillægsord: stor, stort, store", en: "Adjective endings",
      rule: "en + tillægsord (en stor bil). et + tillægsord + t (et stort hus). den/det + tillægsord + e (den store bil, det store hus).",
      ruleEn: "en-words: no ending. et-words: add -t. After den/det: add -e." },
    verb: { ico: "⏰", name: "Verbets tid: nu, i går, har …", en: "Verb tenses",
      rule: "Nu → nutid (spiser). I går → datid (spiste). har/er + førnutid (har spist, er gået).",
      ruleEn: "Now → present (spiser). Yesterday → past (spiste). har/er + past participle (har spist, er gået)." }
  };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const pickOne = a => a[Math.floor(Math.random() * a.length)];
  const restRole = r => /^(til|på|hjemme|ind)\b/.test(r) ? "A" : "O";

  function drillQuestion(type) {
    const D = PD2.DRILLS;
    const [subj, subjEn] = pickOne(D.subjects), act = pickOne(D.acts);
    const [, pres, past, aux, part, rest, actEn] = act;
    const R = restRole(rest);
    if (type === "inversion") {
      const isPast = Math.random() < .35;
      const [start, startEn] = pickOne(isPast ? D.pastStarters : D.nowStarters), verb = isPast ? past : pres;
      return {
        kind: "order",
        prompt: `Skriv sætningen, så den begynder med <b>»${esc(cap(start))}«</b>:<div class="drill-base">${esc(cap(subj))} ${esc(verb)} ${esc(rest)}.</div>`,
        chunks: [start, verb, subj, rest], answers: [[start, verb, subj, rest]],
        markup: `[A|${cap(start)}] [V|${verb}] [S|${subj}] [${R}|${rest}].`,
        en: `${cap(startEn)} ${subjEn} ${isPast ? "(past) " : ""}${actEn}.`
      };
    }
    if (type === "adverb") {
      const pattern = pickOne(["main", "inv", "sub"]);
      const [adv, advEn] = pattern === "sub" ? pickOne(D.adverbs.slice(0, 3)) : pickOne(D.adverbs);
      if (pattern === "main") return {
        kind: "order",
        prompt: `Sæt <b>»${esc(adv)}«</b> ind på den rigtige plads:<div class="drill-base">${esc(cap(subj))} ${esc(pres)} ${esc(rest)}.</div>`,
        chunks: [subj, pres, adv, rest], answers: [[subj, pres, adv, rest]],
        markup: `[S|${cap(subj)}] [V|${pres}] [N|${adv}] [${R}|${rest}].`, en: `${cap(subjEn)} ${advEn} ${actEn}.`
      };
      if (pattern === "inv") {
        const [start, startEn] = pickOne(D.nowStarters.filter(s => s[0] !== "derfor" && s[0] !== "heldigvis"));
        return {
          kind: "order",
          prompt: `Begynd med <b>»${esc(cap(start))}«</b>, og sæt <b>»${esc(adv)}«</b> ind:<div class="drill-base">${esc(cap(subj))} ${esc(pres)} ${esc(rest)}.</div>`,
          chunks: [start, pres, subj, adv, rest], answers: [[start, pres, subj, adv, rest]],
          markup: `[A|${cap(start)}] [V|${pres}] [S|${subj}] [N|${adv}] [${R}|${rest}].`, en: `${cap(startEn)} ${subjEn} ${advEn} ${actEn}.`
        };
      }
      const [main, mainEn] = pickOne(D.becauseMain);
      return {
        kind: "order",
        prompt: `Gør sætningen færdig med <b>»fordi«</b>:<div class="drill-base">${esc(main)}, … (${esc(subj)} ${esc(pres)} ${esc(adv)} ${esc(rest)})</div>`,
        lead: `${main},`,
        chunks: ["fordi", subj, adv, pres, rest], answers: [["fordi", subj, adv, pres, rest]],
        markup: `${main}, [C|fordi] [S|${subj}] [N|${adv}] [V|${pres}] [${R}|${rest}].`, en: `${mainEn}, because ${subjEn} ${advEn} ${actEn}.`
      };
    }
    if (type === "conj") {
      const [s, a, en] = pickOne(D.conj);
      const capd = /^___/.test(s), norm1 = a.toLowerCase();
      const opts = shuffle([norm1].concat(shuffle(D.conjWords.filter(w => w !== norm1)).slice(0, 3))).map(w => capd ? cap(w) : w);
      return {
        kind: "mc", prompt: `Vælg det bindeord, der passer:<div class="drill-base">${esc(s).replace("___", '<span class="blank">____</span>')}</div>`,
        options: opts, answer: a,
        markup: s.replace("___", `[C|${a}]`), en, why: `${a} =`, whyEn: D.conjEn[norm1]
      };
    }
    if (type === "adj") {
      const [base, tForm, eForm, adjEn] = pickOne(D.adjs), [g, noun, nounEn] = pickOne(D.adjNouns);
      const def = Math.random() < .45, art = def ? (g === "en" ? "den" : "det") : g;
      const answer = def ? eForm : g === "et" ? tForm : base;
      return {
        kind: "mc", prompt: `Skriv tillægsordet <b>»${esc(base)}«</b> i den rigtige form:<div class="drill-base">${art} <span class="blank">____</span> ${esc(noun)}</div>`,
        options: shuffle([...new Set([base, tForm, eForm])]), answer,
        markup: `[O|${art} ${answer} ${noun}]`, en: `${def ? "the" : "a"} ${adjEn} ${nounEn}`,
        why: def ? `Efter ${art} får tillægsordet altid -e.` : g === "et" ? `${noun} er et et-ord, så tillægsordet får -t.` : `${noun} er et en-ord, så tillægsordet har ingen endelse.`
      };
    }
    // verb tenses
    const tense = pickOne(["now", "past", "perfect"]);
    const options = shuffle([...new Set([pres, past, part])]);
    if (tense === "now") return {
      kind: "mc", prompt: `Vælg den rigtige form af <b>»at ${esc(act[0])}«</b>:<div class="drill-base">Nu <span class="blank">____</span> ${esc(subj)} ${esc(rest)}.</div>`,
      options, answer: pres, markup: `[A|Nu] [V|${pres}] [S|${subj}] [${R}|${rest}].`, en: `Now ${subjEn} ${actEn}.`, why: "Nu → nutid (-r)."
    };
    if (tense === "past") return {
      kind: "mc", prompt: `Vælg den rigtige form af <b>»at ${esc(act[0])}«</b>:<div class="drill-base">I går <span class="blank">____</span> ${esc(subj)} ${esc(rest)}.</div>`,
      options, answer: past, markup: `[A|I går] [V|${past}] [S|${subj}] [${R}|${rest}].`, en: `Yesterday ${subjEn} (past) ${actEn}.`, why: "I går → datid."
    };
    return {
      kind: "mc", prompt: `Vælg den rigtige form af <b>»at ${esc(act[0])}«</b>:<div class="drill-base">${esc(cap(subj))} ${aux} <span class="blank">____</span> ${esc(rest)}.</div>`,
      options, answer: part, markup: `[S|${cap(subj)}] [V|${aux} ${part}] [${R}|${rest}].`, en: `${cap(subjEn)} ${aux === "er" ? "has" : "has/have"} (done): ${actEn}.`, why: `${aux} + førnutid: ${aux} ${part}.`
    };
  }

  function drillPage(type) {
    const info = DRILL_INFO[type];
    if (!info) return grammarList();
    const ROUND = 10;
    let n = 0, score = 0, streak = 0;
    S.drills = S.drills || {};
    function show() {
      const q = drillQuestion(type);
      app.innerHTML = `
        <a class="back" href="#/grammar">← Grammatik</a>
        <h1>${info.ico} ${esc(info.name)}</h1>
        <details class="card drill-rule"><summary><b>💡 Reglen</b> <span class="muted small">(tryk for at vise)</span></summary>
          <p>${esc(info.rule)}</p><p class="small muted" lang="en">🇬🇧 ${esc(info.ruleEn)}</p>${gramLegend()}</details>
        <div class="card stage" style="margin-top:12px">
          <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUND}</span><span class="pill">✅ ${score}${streak >= 3 ? ` · 🔥 ${streak}` : ""}</span></div>
          <div class="drill-q">${q.prompt}</div>
          <div id="dw"></div>
          <div id="dfb" class="quiz-after"></div>
        </div>`;
      const fb = ok => {
        if (ok) { score++; streak++; } else streak = 0;
        $("#dfb").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt. Sådan skal det være:"}</p>
          <p class="gram-da">${gramHtml(q.markup)}</p>
          <p class="small muted" lang="en">${esc(q.en)}</p>
          ${q.why ? `<p class="small">💡 ${esc(q.why)}${q.whyEn ? ` <span lang="en">${esc(q.whyEn)}</span>` : ""}</p>` : ""}
          <button class="btn write" id="dnext">${n + 1 < ROUND ? "Næste →" : "Se resultat"}</button>`;
        $("#dnext").focus();
        $("#dnext").onclick = () => { n++; if (n < ROUND) show(); else finish(); };
      };
      const w = $("#dw");
      if (q.kind === "mc") {
        w.innerHTML = `<div class="answers no-tr">${q.options.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>`;
        let locked = false;
        $$(".choice", w).forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === q.answer;
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".choice", w).find(x => x.dataset.o === q.answer).classList.add("ok");
          fb(ok);
        });
      } else {
        let tiles = q.chunks.map((t, i) => ({ t, i }));
        for (let k = 0; k < 6; k++) { tiles = shuffle(tiles); if (tiles.some((x, j) => x.i !== j)) break; }
        const placed = [];
        w.innerHTML = `${q.lead ? `<p class="drill-lead">${esc(q.lead)}</p>` : ""}<div class="tiles answer" id="dans"></div><div class="tiles" id="dbank"></div>
          <div class="row" style="justify-content:center;margin-top:10px"><button class="btn write" id="dchk" disabled>Tjek</button><button class="btn ghost" id="dclr">Ryd</button></div>`;
        let done = false;
        const draw = () => {
          $("#dans").innerHTML = placed.map((x, k) => `<button class="tile" data-p="${k}">${esc(x.t)}</button>`).join("");
          $("#dbank").innerHTML = tiles.map((x, k) => placed.includes(x) ? "" : `<button class="tile" data-b="${k}">${esc(x.t)}</button>`).join("");
          $$("#dans .tile").forEach(b => b.onclick = () => { if (!done) { placed.splice(+b.dataset.p, 1); draw(); } });
          $$("#dbank .tile").forEach(b => b.onclick = () => { if (!done) { placed.push(tiles[+b.dataset.b]); draw(); } });
          $("#dchk").disabled = done || placed.length !== tiles.length;
        };
        draw();
        $("#dclr").onclick = () => { if (!done) { placed.length = 0; draw(); } };
        $("#dchk").onclick = () => {
          done = true;
          const mine = norm(placed.map(x => x.t).join(" "));
          const ok = q.answers.some(a => norm(a.join(" ")) === mine);
          $("#dans").classList.add(ok ? "ok" : "bad");
          $("#dchk").disabled = true;
          fb(ok);
        };
      }
    }
    function finish() {
      const best = S.drills[type] || 0;
      if (score > best) S.drills[type] = score;
      bump("grammar"); save();
      addXP(score * 2, "øvebank");
      if (score === ROUND) confetti();
      app.innerHTML = `<a class="back" href="#/grammar">← Grammatik</a>
        <h1>${info.ico} ${esc(info.name)}</h1>
        <div class="card stage"><div class="word-big">${score}/${ROUND}</div>
          <p style="font-weight:800">${score === ROUND ? "🎉 Perfekt!" : score >= 7 ? "👏 Flot!" : "Øvelse gør mester – prøv en runde til."}${score > best && best ? " 🏆 Ny rekord!" : ""}</p>
          <div class="row" style="justify-content:center"><button class="btn write" id="dagain">Ny runde</button><a class="btn ghost" href="#/grammar">Grammatik</a></div></div>`;
      $("#dagain").onclick = () => { n = 0; score = 0; streak = 0; show(); };
      $("#dagain").focus();
    }
    show();
  }

  // ---------- Skabeloner (writing templates) ----------
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Escapes the text and highlights the template's fixed phrases.
  function markFixed(text, tpl) {
    const re = new RegExp(tpl.marks.map(m => reEsc(esc(m))).sort((a, b) => b.length - a.length).join("|"), "g");
    return esc(text).replace(re, m => `<mark class="fixed">${m}</mark>`);
  }
  const skeletonHtml = tpl => markFixed(tpl.skeleton, tpl).replace(/\[([^\]]*)\]/g, '<span class="ph">$1</span>');

  // 🧩 Modeltekst: a text type in three columns – Hvad? / Eksempel / Gode ord og udtryk (PD2.TPL_GUIDE).
  function tplGuideHtml(id) {
    const G = PD2.TPL_GUIDE && PD2.TPL_GUIDE[id];
    if (!G) return "";
    return `<div class="mt-guide">
      ${G.task ? `<p class="small muted" style="margin:0 0 8px">Eksempel på opgave: <span class="no-tr">${esc(G.task)}</span></p>` : ""}
      <div class="mt-row mt-head"><div>Hvad?</div><div>Eksempel</div><div>Gode ord og udtryk</div></div>
      ${G.rows.map(([hvad, en, eks, ord]) => `<div class="mt-row">
        <div class="mt-hvad"><b class="no-tr">${esc(hvad)}</b>${en ? `<span class="small muted" lang="en">${esc(en)}</span>` : ""}</div>
        <div class="mt-eks no-tr">${esc(eks).replace(/\n/g, "<br>")}</div>
        <div class="mt-ord no-tr"><ul>${ord.map(o => `<li>${esc(o)}</li>`).join("")}</ul></div>
      </div>`).join("")}
    </div>`;
  }
  function templatesPage(openId) {
    // A link to another exam's template (e.g. shared) switches to that exam.
    if (openId && !EX().WRITING.some(w => w.tpl === openId)) {
      const k = Object.keys(PD2.EXAMS).find(x => PD2.EXAMS[x].WRITING.some(w => w.tpl === openId));
      if (k) { S.exam = k; save(); renderStats(); }
    }
    // Only the templates used by the chosen exam's writing tasks.
    const tasks = EX().WRITING, T = {};
    Object.values(PD2.TEMPLATES).forEach(t => { if (tasks.some(w => w.tpl === t.id)) T[t.id] = t; });
    app.innerHTML = `
      <a class="back" href="#/writing">← Alle skriveopgaver</a>
      <h1>📋 Skabeloner til skrivning <span class="tag">${META().name} · ${META().cefr}</span></h1>
      <div class="card">
        <p style="margin-top:0">Til prøven skal du begynde og afslutte teksten på en passende måde. Lær én fast skabelon til hver teksttype, så har du altid starten, afsnittene og slutningen klar – og kan bruge tiden på indholdet.</p>
        <ol class="small" style="margin-bottom:0">
          <li>Tryk på <b>Vis skabelon</b> og læs den højt (🔊).</li>
          <li>Øv de faste vendinger med <b>🧠 Lær udenad</b>, indtil du kan dem.</li>
          <li>Skriv en af opgaverne og brug skabelonen. Modelsvarene følger skabelonen ord for ord.</li>
        </ol>
        <p class="small muted" style="margin-bottom:0">Skabelonerne passer til ${META().name}. Skift prøve øverst for at se skabelonerne til de andre prøver.</p>
        ${PD2.SENTENCE_BANK && S.exam !== "pd1" ? `<p class="small" style="margin:8px 0 0"><a href="#/saetninger">💬 Sætningsbank</a> med sætninger, du kan bruge i alle teksttyper.</p>` : ""}
      </div>
      <div class="stack" style="margin-top:16px">
        ${Object.values(T).map(t => {
          const ts = tasks.filter(w => w.tpl === t.id);
          return `<div class="card tpl-card" id="tpl-${t.id}">
            <h2 style="margin:0 0 4px">${t.ico} ${esc(t.name)}</h2>
            <p class="muted small" style="margin:0 0 8px">${esc(t.use)}</p>
            <div class="chips">${ts.map(w => `<a class="chip" href="#/writing/${w.id}">${esc(w.title)}</a>`).join("")}</div>
            <div class="row" style="margin-top:12px">
              ${PD2.TPL_GUIDE && PD2.TPL_GUIDE[t.id] ? `<button class="btn ghost sm" data-guide="${t.id}">🧩 Modeltekst</button>` : ""}
              <button class="btn ghost sm" data-show="${t.id}">📋 Vis skabelon</button>
              <button class="btn ghost sm" data-say="${t.id}">🔊 Læs op</button>
              <button class="btn write sm" data-learn="${t.id}">🧠 Lær udenad</button>
            </div>
            <div class="tpl-body" data-body="${t.id}"></div>
          </div>`;
        }).join("")}
      </div>`;
    const body = id => $(`[data-body="${id}"]`);
    function show(id) {
      const t = T[id], b = body(id);
      if (b.dataset.mode === "show") { b.innerHTML = ""; b.dataset.mode = ""; return; }
      b.dataset.mode = "show";
      b.innerHTML = `<p class="small muted" style="margin-top:12px"><mark class="fixed">Markeret</mark> = fast, lær det udenad. <span class="ph">Felter</span> = udfyld selv.</p>
        <div class="model tpl">${skeletonHtml(t)}</div><p class="small" style="margin-top:10px">💡 ${esc(t.tip)}</p>`;
    }
    function learn(id, level) {
      const t = T[id], b = body(id);
      level = level || 1;
      b.dataset.mode = "learn";
      let k = 0;
      const lines = t.marks.map(m => {
        let wi = 0;
        return m.split(/(\s+)/).map(tok => {
          const mm = tok.match(/^([^A-Za-zÆØÅæøå]*)([A-Za-zÆØÅæøå-]{2,})([^A-Za-zÆØÅæøå]*)$/);
          if (!mm) return esc(tok);
          const hide = level === 3 || (level === 2 ? wi % 3 !== 2 : wi % 3 === 1);
          wi++;
          if (!hide) return esc(tok);
          return `${esc(mm[1])}<input class="cl no-tr" data-a="${esc(mm[2])}" data-k="${k++}" size="${Math.max(3, mm[2].length)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Manglende ord">${esc(mm[3])}`;
        }).join("");
      });
      b.innerHTML = `<div class="row" style="margin-top:12px">
          ${[[1, "Let"], [2, "Mellem"], [3, "Svær"]].map(([l, n]) => `<button class="chip ${l === level ? "on" : ""}" data-lvl="${l}">${n}</button>`).join("")}
          <span class="small muted">Skriv de ord, der mangler.</span>
        </div>
        <div class="cloze">${lines.map(l => `<p class="cloze-line">${l}</p>`).join("")}</div>
        <div class="row"><button class="btn write sm" data-check>Tjek</button><span class="cl-res" aria-live="polite"></span></div>`;
      $$("[data-lvl]", b).forEach(c => c.onclick = () => learn(id, +c.dataset.lvl));
      const ins = $$("input.cl", b);
      ins.forEach((inp, i) => inp.onkeydown = e => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (ins[i + 1]) ins[i + 1].focus(); else $("[data-check]", b).click();
      });
      if (ins[0]) ins[0].focus({ preventScroll: true });
      let rewarded = false;
      $("[data-check]", b).onclick = () => {
        let ok = 0;
        ins.forEach(inp => {
          const good = inp.value.trim().toLowerCase() === inp.dataset.a.toLowerCase();
          inp.classList.toggle("ok", good); inp.classList.toggle("bad", !good);
          const nx = inp.nextElementSibling;
          if (nx && nx.classList.contains("cl-ans")) nx.remove();
          if (!good) inp.insertAdjacentHTML("afterend", `<span class="cl-ans">${esc(inp.dataset.a)}</span>`);
          if (good) ok++;
        });
        $(".cl-res", b).textContent = ok === ins.length ? `🎉 Alle ${ok} rigtige!` : `${ok} af ${ins.length} rigtige. Prøv igen!`;
        if (!rewarded && ok) { rewarded = true; addXP(Math.min(25, ok), "skabelon"); }
        if (ok === ins.length && level === 3) { award("template"); confetti(); }
      };
    }
    $$("[data-show]").forEach(x => x.onclick = () => show(x.dataset.show));
    $$("[data-guide]").forEach(x => x.onclick = () => {
      const b = body(x.dataset.guide);
      if (b.dataset.mode === "guide") { b.innerHTML = ""; b.dataset.mode = ""; return; }
      b.dataset.mode = "guide"; b.innerHTML = `<div style="margin-top:12px">${tplGuideHtml(x.dataset.guide)}</div>`;
    });
    $$("[data-learn]").forEach(x => x.onclick = () => learn(x.dataset.learn));
    $$("[data-say]").forEach(x => x.onclick = () => speak(T[x.dataset.say].skeleton.replace(/\[[^\]]*\]/g, ", ")));
    if (openId && T[openId]) {
      learn(openId);
      $(`#tpl-${openId}`).scrollIntoView({ block: "start" });
    }
  }

  // ---------- Games ("Spil & leg") ----------
  const GD = () => PD2.GAMES;
  const lines = txt => txt.split("\n").map(l => l.trim()).filter(Boolean);
  const NOUNS = () => lines(GD().NOUNS).map(l => { const [w, en] = l.split("="); const [g, ...n] = w.split(" "); return { g, w: n.join(" "), en }; });
  const VERBS = () => lines(GD().VERBS).map(l => l.split("|"));
  const ORDLE = () => lines(GD().ORDLE).map(l => l.split("="));
  // perExam: the content (and so the record) depends on the chosen exam. lower: fewer is better.
  const GAMES = [
    { id: "smaaord", ico: "🧲", name: "Små ord: til, af, på …", desc: "De små ord, alle blander sammen: til, af, på, i, om, for, med, hos. Vælg det rigtige ord, og lær reglen.", unit: "rigtige" },
    { id: "mineord", ico: "📒", name: "Mine ord-quiz", desc: "Øv de ord, du selv har gemt i Mine ord: vælg den rigtige betydning. Ord, du tager fejl af, kommer igen.", unit: "rigtige" },
    { id: "vocab", ico: "📚", name: "Ordtræner", desc: "Lær over 5.000 danske ord: vælg den rigtige engelske betydning. Ord, du har svært ved, kommer igen, indtil du kan dem.", unit: "ord lært" },
    { id: "words", href: "#/words", ico: "⚡", name: "Ordjagt", desc: "60 sekunder. Hvor mange ord kan du nå?", perExam: true, unit: "point" },
    { id: "memory", ico: "🃏", name: "Vendespil", desc: "Vend kortene og find parrene: det danske ord og den engelske betydning.", perExam: true, lower: true, unit: "træk" },
    { id: "ordle", ico: "🔤", name: "Ordle", desc: "Gæt et dansk ord på fem bogstaver. Du har seks forsøg.", unit: "vundet" },
    { id: "gender", ico: "🎯", name: "En eller et?", desc: "Hurtigt nu: hedder det en eller et? Du har 45 sekunder.", unit: "point" },
    { id: "order", ico: "🧩", name: "Byg sætningen", desc: "Sæt ordene i den rigtige rækkefølge. Husk: verbet står på plads 2!", perExam: true, unit: "rigtige" },
    { id: "dictation", ico: "🎧", name: "Lyt og skriv", desc: "Hør en sætning og skriv den. Træner både lytning og stavning.", perExam: true, unit: "%" },
    { id: "verbs", ico: "🔁", name: "Bøj verbet", desc: "Nutid, datid og førnutid af de vigtigste verber.", unit: "rigtige" },
    { id: "verbrace", ico: "⏱️", name: "Bøj verbet på tid", desc: "60 sekunder med de 500 vigtigste verber. Hvor mange former kan du nå?", unit: "rigtige" },
    { id: "verbmatch", ico: "🔗", name: "Find parret", desc: "Match verbet med dets datid: gå – gik, spise – spiste.", lower: true, unit: "forsøg" },
    { id: "repeat", ico: "🗣️", name: "Sig det efter", desc: "Udtaletræning: hør en sætning, sig den højt, og se hvilke ord appen forstod.", perExam: true, unit: "%" },
    { id: "listen", ico: "👂", name: "Lyt og vælg", desc: "Hør et af de 3000 hyppigste ord: vælg betydningen, find stavningen eller skriv det.", unit: "rigtige" },
    { id: "idioms", ico: "💬", name: "Talemåder", desc: "Hvad betyder \"Der er ingen ko på isen\"? Lær sjove danske udtryk.", unit: "rigtige" }
  ];
  const gameInfo = id => GAMES.find(g => g.id === id);
  const bestKey = id => (gameInfo(id).perExam ? id + ":" + S.exam : id);
  const gameBest = id => (id === "words" ? wordBest() || undefined : id === "vocab" ? vLearnedCount() || undefined : S.games.best[bestKey(id)]);
  const gameHead = g => `<a class="back" href="#/games">← Alle spil</a><h1>${g.ico} ${g.name}</h1>`;

  function markPlayed(id) {
    S.games.played[id] = (S.games.played[id] || 0) + 1;
    if (Object.keys(S.games.played).length >= 5) award("gamer");
    save();
  }
  // Saves the score; returns true when it beats the old record.
  function recordGame(id, score) {
    const g = gameInfo(id), k = bestKey(id), old = S.games.best[k];
    const better = old === undefined || (g.lower ? score < old : score > old);
    if (better) S.games.best[k] = score;
    markPlayed(id);
    return better && old !== undefined;
  }
  function gameOver(g, big, line, again, extra) {
    app.innerHTML = `${gameHead(g)}
      <div class="card stage">
        <div class="word-big">${big}</div>
        <p style="font-weight:800">${line}</p>
        ${extra || ""}
        <div class="row" style="justify-content:center;margin-top:12px"><button class="btn words" id="again">Spil igen</button><a class="btn ghost" href="#/games">Alle spil</a></div>
      </div>`;
    $("#again").onclick = again;
    $("#again").focus();
  }
  const recordLine = (rec, id) => rec ? "🏆 Ny rekord!" : (gameBest(id) !== undefined ? `Rekord: ${gameBest(id)} ${gameInfo(id).unit}` : "");

  function gamesHub() {
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>🎮 Spil & leg</h1>
      <p class="muted">Sjove små spil, der træner ordforråd, grammatik, lytning og stavning. Alle spil giver XP. Spillene med ${META().name}-ikonet følger den prøve, du har valgt.</p>
      <div class="grid grid-2 games">
        ${GAMES.map(g => {
          const b = gameBest(g.id);
          return `<a class="task words" href="${g.href || "#/games/" + g.id}">
            <span class="emoji">${g.ico}</span>
            <h2>${g.name}</h2>
            <p class="muted">${esc(g.desc)}</p>
            <span class="row">${g.perExam ? `<span class="pill">${META().name}</span>` : ""}${b !== undefined ? `<span class="pill">🏆 ${b} ${g.unit}</span>` : ""}</span>
          </a>`;
        }).join("")}
      </div>`;
  }

  function gameRoute(id) {
    const fn = { vocab: () => vocabGame().home(), memory: memoryGame, ordle: ordleGame, gender: genderGame, order: orderGame, dictation: dictationGame, verbs: verbsGame, verbrace: verbRaceGame, verbmatch: verbMatchGame, listen: listenGame, repeat: repeatGame, idioms: idiomsGame, mineord: myWordsGame, smaaord: smaaGame }[id];
    (fn || gamesHub)();
  }

  // Shared multiple-choice round used by Bøj verbet and Talemåder.
  // makeQ(n) returns { prompt, options, answer, after }.
  function quiz(g, rounds, makeQ, onDone) {
    let n = 0, score = 0;
    function show() {
      const q = makeQ(n);
      app.innerHTML = `${gameHead(g)}
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${rounds}</span><span class="pill">✅ ${score}</span></div>
          ${q.prompt}
          <div class="answers${q.noTr ? " no-tr" : ""}"${q.lang ? ` lang="${q.lang}"` : ""}>${q.options.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
          <div id="after" class="quiz-after"></div>
        </div>`;
      let locked = false;
      $$(".answers .choice").forEach(b => b.onclick = () => {
        if (locked) return;
        locked = true;
        const ok = b.dataset.o === q.answer;
        b.classList.add(ok ? "ok" : "bad");
        if (!ok) $$(".answers .choice").find(x => x.dataset.o === q.answer).classList.add("ok");
        if (ok) score++;
        $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} ${q.after}</p>
          <button class="btn words" id="nx">${n + 1 < rounds ? "Næste →" : "Se resultat"}</button>`;
        $("#nx").focus();
        $("#nx").onclick = () => { n++; if (n < rounds) show(); else onDone(score); };
      });
    }
    show();
  }

  // 📚 Ordtræner: every word in the hover dictionary as a multiple-choice drill,
  // ordered so the words used most in the exam texts come first.
  const VOCAB_SET = 50, LEARNED = 3, VOCAB_ROUND = 10;
  let vocabCache = null;
  const meaningOf = v => v.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  function vocabList() {
    if (vocabCache) return vocabCache;
    const freq = new Map();
    (JSON.stringify(PD2.EXAMS).toLowerCase().match(/[a-zæøåé]+(?:-[a-zæøåé]+)*/g) || []).forEach(t => freq.set(t, (freq.get(t) || 0) + 1));
    const seen = new Set(), list = [];
    PD2.GLOSSARY_RAW.split("\n").forEach((line, i) => {
      const k = line.indexOf("=");
      if (k < 1) return;
      const w = line.slice(0, k).trim(), v = line.slice(k + 1).trim(), m = meaningOf(v);
      // Skip names, English titles, and entries whose "meaning" is the word itself.
      if (seen.has(w) || w.length < 2 || !/^[a-zæøåé][a-zæøåé-]*$/.test(w) || /^\(/.test(v) || /a name|english/i.test(v) || !m || m.toLowerCase() === w) return;
      seen.add(w);
      list.push({ w, v, m, f: freq.get(w) || 0, i });
    });
    list.sort((a, b) => b.f - a.f || a.i - b.i);
    list.forEach((x, n) => { x.n = n; });
    return (vocabCache = list);
  }
  const vBox = w => S.vocab.b[w] || 0;
  const vLearned = w => vBox(w) >= LEARNED;
  const vLearnedCount = () => Object.values(S.vocab.b).filter(b => b >= LEARNED).length;
  const vSets = () => { const l = vocabList(), out = []; for (let i = 0; i < l.length; i += VOCAB_SET) out.push(l.slice(i, i + VOCAB_SET)); return out; };
  const fmtN = n => n.toLocaleString("da-DK");

  function vocabGame() {
    const g = gameInfo("vocab");
    function home() {
      const sets = vSets(), total = vocabList().length, learned = vLearnedCount();
      const hard = Object.keys(S.vocab.h).length;
      const next = sets.findIndex(s => s.some(x => !vLearned(x.w)));
      app.innerHTML = `${gameHead(g)}
        <p class="muted">Vælg den rigtige betydning. Et ord er <b>lært</b>, når du har svaret rigtigt ${LEARNED} gange i træk. Ord, du svarer forkert på, kommer på listen over svære ord, indtil du kan dem. Ordene i sæt 1 er dem, der bruges mest i prøveteksterne.</p>
        <div class="card stage">
          <div class="word-big">${fmtN(learned)} <span class="muted" style="font-size:.45em">/ ${fmtN(total)} ord lært</span></div>
          <div class="bar" style="max-width:520px;margin:0 auto 14px"><i style="width:${learned / total * 100}%"></i></div>
          <div class="row" style="justify-content:center;margin-bottom:12px">
            <button class="chip ${S.vocab.dir === "da" ? "on" : ""}" data-vdir="da">Dansk → engelsk</button>
            <button class="chip ${S.vocab.dir === "en" ? "on" : ""}" data-vdir="en">Engelsk → dansk</button>
            <button class="chip ${S.vocab.say ? "on" : ""}" id="vsay">🔊 Læs ordene op</button>
          </div>
          <div class="row" style="justify-content:center">
            ${next >= 0 ? `<button class="btn words" data-play="set:${next}">▶ Fortsæt med sæt ${next + 1}</button>` : ""}
            <button class="btn ghost" data-play="hard" ${hard ? "" : "disabled"}>🔁 Svære ord (${hard})</button>
            <button class="btn ghost" data-play="review" ${learned >= 4 ? "" : "disabled"}>🎲 Gentag lærte ord</button>
          </div>
        </div>
        <h2 style="margin-top:22px">Ordsæt <span class="muted small">${sets.length} sæt à ${VOCAB_SET} ord</span></h2>
        <p class="small muted">Tryk på et sæt for at se og høre ordene, før du øver dem.</p>
        <div class="vsets">${sets.map((s, i) => {
          const d = s.filter(x => vLearned(x.w)).length;
          return `<a class="vset ${d === s.length ? "done" : ""}" href="#/games/vocab/${i + 1}">
            <b>Sæt ${i + 1}</b><span class="small muted no-tr">${esc(s[0].w)} …</span>
            <span class="bar"><i style="width:${d / s.length * 100}%"></i></span><span class="small">${d}/${s.length}</span></a>`;
        }).join("")}</div>`;
      $$("[data-vdir]").forEach(b => b.onclick = () => { S.vocab.dir = b.dataset.vdir; save(); home(); });
      $("#vsay").onclick = () => { S.vocab.say = !S.vocab.say; save(); home(); };
      $$("[data-play]").forEach(b => b.onclick = () => play(b.dataset.play));
    }
    function setPage(si) {
      const s = vSets()[si];
      if (!s) return home();
      const d = s.filter(x => vLearned(x.w)).length;
      app.innerHTML = `<a class="back" href="#/games/vocab">← Ordtræner</a>
        <h1>📚 Sæt ${si + 1} <span class="tag">${d}/${s.length} lært</span></h1>
        <p class="muted">Læs ordene og tryk på 🔊 for at høre dem. Når du er klar, så start øvelsen.</p>
        <div class="row" style="margin-bottom:14px"><button class="btn words" data-play="set:${si}">▶ Øv sæt ${si + 1}</button>
          ${si > 0 ? `<a class="btn ghost sm" href="#/games/vocab/${si}">← Sæt ${si}</a>` : ""}
          ${si + 1 < vSets().length ? `<a class="btn ghost sm" href="#/games/vocab/${si + 2}">Sæt ${si + 2} →</a>` : ""}</div>
        <div class="card vlist">${s.map(x => `<div class="vrow">
            <button class="say" data-say="${esc(x.w)}" aria-label="Hør ${esc(x.w)}">🔊</button>
            <b class="no-tr">${esc(x.w)}</b>
            <span lang="en">${esc(x.v)}</span>
            <span class="vmark">${vLearned(x.w) ? "✅" : vBox(x.w) ? "•".repeat(vBox(x.w)) : ""}</span>
          </div>`).join("")}</div>`;
      $$("[data-say]").forEach(b => b.onclick = () => speak(b.dataset.say));
      $$("[data-play]").forEach(b => b.onclick = () => play(b.dataset.play));
    }
    function pickWords(kind) {
      const all = vocabList();
      if (kind === "hard") return shuffle(all.filter(x => S.vocab.h[x.w])).slice(0, VOCAB_ROUND);
      if (kind === "review") return shuffle(all.filter(x => vLearned(x.w))).slice(0, VOCAB_ROUND);
      // Mostly words already in progress (so they come back until learned), plus a few new ones.
      const s = vSets()[+kind.split(":")[1]] || [];
      const busy = shuffle(s.filter(x => vBox(x.w) > 0 && !vLearned(x.w))).sort((a, b) => vBox(b.w) - vBox(a.w)).slice(0, 7);
      const fresh = shuffle(s.filter(x => !vBox(x.w)));
      const done = shuffle(s.filter(x => vLearned(x.w)));
      return shuffle(busy.concat(fresh).slice(0, VOCAB_ROUND).concat(done).slice(0, VOCAB_ROUND));
    }
    // Three wrong options of similar frequency, never with the same meaning as the answer.
    function distractors(x) {
      const all = vocabList(), out = [], used = new Set([x.m.toLowerCase()]);
      for (let tries = 0; out.length < 3 && tries < 200; tries++) {
        const span = tries < 60 ? 300 : all.length;
        const y = all[Math.max(0, Math.min(all.length - 1, x.n + Math.floor((Math.random() - 0.5) * 2 * span)))];
        if (y === x || used.has(y.m.toLowerCase()) || out.some(o => o.w === y.w)) continue;
        used.add(y.m.toLowerCase());
        out.push(y);
      }
      return out;
    }
    function play(kind) {
      const words = pickWords(kind);
      if (!words.length) { toast("Der er ingen ord at øve her endnu."); return home(); }
      const dir = S.vocab.dir, results = [];
      let n = 0, score = 0, locked = false, cur, advance = null;
      const before = vLearnedCount();
      const onKey = e => {
        if (!$("#vq")) return;
        if (/^[1-4]$/.test(e.key) && !locked) { const b = $$("#vq .choice")[+e.key - 1]; if (b) b.click(); }
        else if (e.key === "Enter" && advance) { e.preventDefault(); advance(); }
      };
      document.addEventListener("keydown", onKey);
      onLeave(() => document.removeEventListener("keydown", onKey));
      function show() {
        cur = words[n];
        const opts = shuffle([cur].concat(distractors(cur)));
        locked = false; advance = null;
        app.innerHTML = `${gameHead(g)}
          <div class="card stage no-tr" id="vq">
            <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${words.length}</span><span class="pill">✅ ${score}</span></div>
            <div class="word-big" ${dir === "en" ? 'lang="en"' : ""}>${esc(dir === "da" ? cur.w : cur.m)}</div>
            ${dir === "da" ? `<button class="btn ghost sm" id="vhear">🔊 Hør ordet</button>` : ""}
            <p class="muted small">${dir === "da" ? "Hvad betyder ordet på engelsk?" : "Hvad hedder det på dansk?"}</p>
            <div class="answers"${dir === "da" ? ' lang="en"' : ""}>${opts.map((o, i) => `<button class="choice" data-w="${esc(o.w)}"><span class="key">${i + 1}</span>${esc(dir === "da" ? o.m : o.w)}</button>`).join("")}</div>
            <div id="vfb" class="quiz-after"></div>
          </div>`;
        const hear = $("#vhear"); if (hear) hear.onclick = () => speak(cur.w);
        if (dir === "da" && S.vocab.say) speak(cur.w);
        $$("#vq .choice").forEach(b => b.onclick = () => answer(b, opts));
      }
      function answer(b, opts) {
        if (locked) return;
        locked = true;
        const pick = opts.find(o => o.w === b.dataset.w), ok = pick === cur;
        b.classList.add(ok ? "ok" : "bad");
        if (!ok) $(`#vq .choice[data-w="${CSS.escape(cur.w)}"]`).classList.add("ok");
        if (ok) {
          score++;
          S.vocab.b[cur.w] = vBox(cur.w) + 1;
          if (vLearned(cur.w)) delete S.vocab.h[cur.w];
        } else {
          S.vocab.b[cur.w] = 0;
          S.vocab.h[cur.w] = 1;
        }
        save();
        results.push({ x: cur, ok });
        if (dir === "en" && S.vocab.say) speak(cur.w);
        advance = () => { advance = null; n++; if (n < words.length) show(); else finish(); };
        $("#vfb").innerHTML = `<p>${ok ? "✅" : "❌"} <b>${esc(cur.w)}</b> = <span lang="en">${esc(cur.v)}</span>${vLearned(cur.w) ? " · <b>lært!</b> ⭐" : ""}</p>
          ${ok ? "" : `<button class="btn words" id="vnext">Næste →</button>`}`;
        if (ok) { const at = n; setTimeout(() => { if (advance && n === at && $("#vq")) advance(); }, 1100); }
        else { $("#vnext").onclick = () => advance && advance(); $("#vnext").focus(); }
      }
      function finish() {
        document.removeEventListener("keydown", onKey);
        const now = vLearnedCount(), gained = Math.max(0, now - before);
        markPlayed("vocab");
        bump("vocab");
        addXP(score + gained * 2, "ordtræner");
        if (now >= 100) award("vocab100");
        if (now >= 1000) award("vocab1000");
        if (score === words.length) confetti();
        app.innerHTML = `${gameHead(g)}
          <div class="card stage">
            <div class="word-big">${score}/${words.length}</div>
            <p style="font-weight:800">${gained ? `⭐ ${gained} nye ord lært!` : score === words.length ? "Fejlfrit!" : "Godt øvet – ordene kommer igen."} I alt ${fmtN(now)} ord lært.</p>
            <div class="vlist small" style="text-align:left;max-width:620px;margin:12px auto">${results.map(r => `<div class="vrow">
              <button class="say" data-say="${esc(r.x.w)}" aria-label="Hør ${esc(r.x.w)}">🔊</button>
              <b class="no-tr">${esc(r.x.w)}</b><span lang="en">${esc(r.x.v)}</span><span class="vmark">${r.ok ? "✅" : "❌"}</span></div>`).join("")}</div>
            <div class="row" style="justify-content:center;margin-top:12px">
              <button class="btn words" id="again">Næste runde</button>
              <button class="btn ghost" id="vhome">Alle ordsæt</button>
            </div>
          </div>`;
        $$("[data-say]").forEach(x => x.onclick = () => speak(x.dataset.say));
        $("#again").onclick = () => play(kind);
        $("#vhome").onclick = () => { if (location.hash === "#/games/vocab") home(); else location.hash = "#/games/vocab"; };
        $("#again").focus();
      }
      show();
    }
    return { home, setPage };
  }

  // 🃏 Vendespil
  function memoryGame() {
    const g = gameInfo("memory"), PAIRS = 6;
    function start() {
      const pairs = shuffle(EX().WORDS).slice(0, PAIRS);
      const cards = shuffle(pairs.flatMap(([da, en], i) => [{ i, t: da, lang: "da" }, { i, t: en, lang: "en" }]));
      let first = null, lock = false, moves = 0, found = 0;
      app.innerHTML = `${gameHead(g)}
        <p class="muted">Vend to kort ad gangen. Find det danske ord og dets engelske betydning – med så få træk som muligt.</p>
        <div class="row" style="justify-content:center;margin-bottom:12px"><span class="pill">🔄 <span id="mv">0</span> træk</span><span class="pill">✅ <span id="fd">0</span>/${PAIRS} par</span></div>
        <div class="memory">${cards.map(c => `<button class="mcard" data-i="${c.i}" aria-label="Skjult kort"><span class="front no-tr" lang="${c.lang}">${esc(c.t)}</span></button>`).join("")}</div>`;
      $$(".mcard").forEach(b => b.onclick = () => {
        if (lock || b.classList.contains("up")) return;
        b.classList.add("up");
        b.setAttribute("aria-label", b.textContent);
        if (!first) { first = b; return; }
        moves++;
        $("#mv").textContent = moves;
        if (first.dataset.i === b.dataset.i) {
          first.classList.add("done"); b.classList.add("done");
          first = null; found++;
          $("#fd").textContent = found;
          if (found === PAIRS) setTimeout(() => finish(moves, pairs), 600);
        } else {
          lock = true;
          const a = first; first = null;
          setTimeout(() => { a.classList.remove("up"); b.classList.remove("up"); a.setAttribute("aria-label", "Skjult kort"); b.setAttribute("aria-label", "Skjult kort"); lock = false; }, 900);
        }
      });
    }
    function finish(moves, pairs) {
      if (!$(".memory")) return; // left the game meanwhile
      const rec = recordGame("memory", moves);
      addXP(Math.max(5, 30 - (moves - PAIRS) * 2), "vendespil");
      if (rec) confetti();
      gameOver(g, `${moves} træk`, recordLine(rec, "memory"), start,
        `<div class="chips" style="justify-content:center">${pairs.map(([da, en]) => `<span class="chip">${esc(da)} = <span lang="en">${esc(en)}</span></span>`).join("")}</div>`);
    }
    start();
  }

  // 🔤 Ordle
  function ordleGame() {
    const g = gameInfo("ordle"), KB = ["qwertyuiopå", "asdfghjklæø", "zxcvbnm"];
    let target, en, rows, cur, over;
    function start() {
      const list = ORDLE();
      [target, en] = list[Math.floor(Math.random() * list.length)];
      rows = []; cur = ""; over = false;
      app.innerHTML = `${gameHead(g)}
        <p class="muted">Gæt et dansk ord på fem bogstaver. Efter hvert gæt viser farverne, hvor tæt du er: <b class="okey">grøn</b> = rigtigt bogstav på rigtigt sted, <b class="nkey">gul</b> = bogstavet er med, men et andet sted, grå = bogstavet er ikke med.</p>
        <div class="ordle no-tr" id="board" aria-live="polite"></div>
        <div class="ordle-msg" id="omsg"></div>
        <div class="kb no-tr" id="kb"></div>`;
      draw();
    }
    function mark(guess) {
      const res = Array(5).fill("no"), t = [...target], used = Array(5).fill(false), gs = [...guess];
      gs.forEach((c, i) => { if (c === t[i]) { res[i] = "hit"; used[i] = true; } });
      gs.forEach((c, i) => {
        if (res[i] === "hit") return;
        const j = t.findIndex((x, k) => !used[k] && x === c);
        if (j >= 0) { res[i] = "near"; used[j] = true; }
      });
      return res;
    }
    function draw() {
      const all = over ? rows : rows.concat([{ w: cur, r: null }]);
      let html = "";
      for (let i = 0; i < 6; i++) {
        const row = all[i] || { w: "", r: null }, ch = [...row.w];
        html += `<div class="orow">${[0, 1, 2, 3, 4].map(k => `<span class="otile ${row.r ? row.r[k] : ch[k] ? "typed" : ""}">${ch[k] ? esc(ch[k].toUpperCase()) : ""}</span>`).join("")}</div>`;
      }
      $("#board").innerHTML = html;
      const state = {};
      rows.forEach(r => [...r.w].forEach((c, k) => {
        const s = r.r[k];
        state[c] = state[c] === "hit" || s === "hit" ? "hit" : state[c] === "near" || s === "near" ? "near" : "no";
      }));
      $("#kb").innerHTML = KB.map((line, li) => `<div class="kbrow">
        ${li === 2 ? `<button class="kkey wide" data-key="enter">Gæt</button>` : ""}
        ${[...line].map(c => `<button class="kkey ${state[c] || ""}" data-key="${c}">${c.toUpperCase()}</button>`).join("")}
        ${li === 2 ? `<button class="kkey wide" data-key="back" aria-label="Slet">⌫</button>` : ""}</div>`).join("");
      $$("#kb .kkey").forEach(b => b.onclick = () => press(b.dataset.key));
    }
    function msg(t) { $("#omsg").innerHTML = t; }
    function press(k) {
      if (over || !$("#board")) return;
      msg("");
      if (k === "back") cur = cur.slice(0, -1);
      else if (k === "enter") {
        if (cur.length < 5) { msg("Ordet skal have fem bogstaver."); return; }
        rows.push({ w: cur, r: mark(cur) });
        const won = cur === target;
        cur = "";
        if (won || rows.length === 6) return end(won);
      } else if (cur.length < 5) cur += k;
      draw();
    }
    function end(won) {
      over = true;
      draw();
      markPlayed("ordle");
      if (won) {
        S.games.best.ordle = (S.games.best.ordle || 0) + 1;
        save();
        award("ordle");
        addXP(30 - (rows.length - 1) * 4, "ordle");
        confetti();
      }
      msg(`${won ? ["🤯 Genialt!", "🌟 Fantastisk!", "🎉 Flot!", "👏 Godt gået!", "😅 Det var tæt på!", "😮‍💨 Puha, i sidste forsøg!"][rows.length - 1] : "😢 Ikke denne gang."}
        Ordet var <b>${esc(target.toUpperCase())}</b> <span lang="en">(${esc(en)})</span>.
        <div class="row" style="justify-content:center;margin-top:10px"><button class="btn words" id="again">Nyt ord</button><a class="btn ghost" href="#/games">Alle spil</a></div>`);
      $("#again").onclick = start;
    }
    const onKey = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || !$("#board")) return;
      const k = e.key.toLowerCase();
      if (k === "enter") { e.preventDefault(); press("enter"); }
      else if (k === "backspace") press("back");
      else if (/^[a-zæøå]$/.test(k)) press(k);
    };
    document.addEventListener("keydown", onKey);
    onLeave(() => document.removeEventListener("keydown", onKey));
    start();
  }

  // 🎯 En eller et?
  function genderGame() {
    const g = gameInfo("gender"), SECS = 45;
    function intro() {
      app.innerHTML = `${gameHead(g)}
        <div class="card stage">
          <div class="word-big">🏆 ${gameBest("gender") || 0}</div>
          <p class="muted">Din rekord</p>
          <p>Du har ${SECS} sekunder. Tryk <b>en</b> eller <b>et</b> – eller brug piletasterne ← og →. Tre rigtige i træk giver dobbelt point.</p>
          <button class="btn words" id="go">Start!</button>
        </div>`;
      $("#go").onclick = play;
    }
    function play() {
      let left = SECS, score = 0, combo = 0, deck = shuffle(NOUNS()), idx = 0, locked = false, cur;
      app.innerHTML = `${gameHead(g)}
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">⏱️ <span id="t">${SECS}</span>s</span><span class="pill">✅ <span id="s">0</span></span></div>
          <div class="word-big" id="w"></div>
          <div class="combo" id="c"></div>
          <div class="answers"><button class="choice" data-g="en">en</button><button class="choice" data-g="et">et</button></div>
          <p class="small muted" id="fb" style="min-height:1.6em;margin-top:12px"></p>
        </div>`;
      function next() {
        if (idx >= deck.length) { deck = shuffle(NOUNS()); idx = 0; }
        cur = deck[idx++];
        $("#w").textContent = cur.w;
        $$(".answers .choice").forEach(b => b.classList.remove("ok", "bad"));
        locked = false;
      }
      function pick(gg) {
        if (locked || left <= 0) return;
        locked = true;
        const ok = gg === cur.g;
        $(`.choice[data-g="${gg}"]`).classList.add(ok ? "ok" : "bad");
        if (!ok) $(`.choice[data-g="${cur.g}"]`).classList.add("ok");
        if (ok) { combo++; score += combo >= 3 ? 2 : 1; } else combo = 0;
        $("#s").textContent = score;
        $("#c").textContent = combo >= 3 ? `🔥 Combo x${combo} – dobbelt point!` : "";
        $("#fb").innerHTML = `${ok ? "✅" : "❌"} ${cur.g} ${esc(cur.w)} – <span lang="en">${esc(cur.en)}</span>`;
        setTimeout(next, ok ? 300 : 1000);
      }
      $$(".answers .choice").forEach(b => b.onclick = () => pick(b.dataset.g));
      const onKey = e => { if (e.key === "ArrowLeft") pick("en"); else if (e.key === "ArrowRight") pick("et"); };
      document.addEventListener("keydown", onKey);
      onLeave(() => document.removeEventListener("keydown", onKey));
      next();
      every(1000, () => {
        left--;
        const t = $("#t"); if (t) t.textContent = left;
        if (left <= 0) done();
      });
      function done() {
        clearTimers();
        document.removeEventListener("keydown", onKey);
        const rec = recordGame("gender", score);
        addXP(score * 2, "en eller et");
        if (rec) confetti();
        gameOver(g, score, recordLine(rec, "gender"), play,
          `<p class="small muted">Tip: De fleste danske navneord (ca. 75 %) er en-ord. Lær altid ordet sammen med en eller et.</p>`);
      }
    }
    intro();
  }

  // 🧩 Byg sætningen
  function orderGame() {
    const g = gameInfo("order"), ROUNDS = 6;
    let list, n, score;
    const clean = s => s.replace(/[.,!?]/g, "").split(/\s+/).filter(Boolean);
    function start() {
      list = shuffle(GD().ORDER[S.exam] || GD().ORDER.pd2).slice(0, ROUNDS);
      n = 0; score = 0;
      show();
    }
    function show() {
      const s = list[n], words = clean(s.da);
      words[0] = words[0].toLowerCase();
      let tiles = words.map((w, i) => ({ w, i }));
      for (let k = 0; k < 6; k++) { tiles = shuffle(tiles); if (tiles.some((t, i) => t.i !== i)) break; }
      const placed = [];
      app.innerHTML = `${gameHead(g)}
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUNDS}</span><span class="pill">✅ ${score}</span></div>
          <p class="muted">Tryk på ordene i den rigtige rækkefølge. Tryk på et ord i sætningen for at fjerne det igen.</p>
          <div class="tiles answer" id="ans" aria-label="Din sætning"></div>
          <div class="tiles" id="bank"></div>
          <div class="row" style="justify-content:center;margin-top:12px"><button class="btn words" id="chk" disabled>Tjek</button><button class="btn ghost" id="clr">Ryd</button></div>
          <div id="after" class="quiz-after"></div>
        </div>`;
      function draw() {
        $("#ans").innerHTML = placed.map((t, k) => `<button class="tile" data-k="${k}">${esc(t.w)}</button>`).join("");
        $("#bank").innerHTML = tiles.map((t, k) => placed.includes(t) ? "" : `<button class="tile" data-b="${k}">${esc(t.w)}</button>`).join("");
        $$("#ans .tile").forEach(b => b.onclick = () => { placed.splice(+b.dataset.k, 1); draw(); });
        $$("#bank .tile").forEach(b => b.onclick = () => { placed.push(tiles[+b.dataset.b]); draw(); });
        $("#chk").disabled = placed.length !== tiles.length;
      }
      draw();
      $("#clr").onclick = () => { placed.length = 0; draw(); };
      $("#chk").onclick = () => {
        const mine = norm(placed.map(t => t.w).join(" "));
        const ok = [s.da].concat(s.alt || []).some(a => norm(a) === mine);
        if (ok) score++;
        $("#ans").classList.add(ok ? "ok" : "bad");
        $$("#ans .tile, #bank .tile").forEach(b => b.disabled = true);
        $("#chk").remove(); $("#clr").remove();
        $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt. Sådan kan det skrives:"}</p>
          <p class="big-sentence">${esc(s.da)}</p>
          ${s.alt && !ok ? `<p class="small muted">Eller: ${s.alt.map(esc).join(" / ")}</p>` : ""}
          <p class="small muted" lang="en">${esc(s.en)}</p>
          <button class="btn words" id="nx">${n + 1 < ROUNDS ? "Næste →" : "Se resultat"}</button>`;
        $("#nx").focus();
        $("#nx").onclick = () => { n++; if (n < ROUNDS) show(); else finish(); };
      };
    }
    function finish() {
      const rec = recordGame("order", score);
      addXP(score * 5, "byg sætningen");
      if (score === ROUNDS) { award("builder"); confetti(); }
      gameOver(g, `${score}/${ROUNDS}`, recordLine(rec, "order"), start,
        `<p class="small muted">Husk reglen: I en hovedsætning står verbet altid på plads 2 – også når sætningen begynder med fx "I dag" eller "Om morgenen".</p>`);
    }
    start();
  }

  // 🎧 Lyt og skriv
  function dictationGame() {
    const g = gameInfo("dictation"), ROUNDS = 5;
    let list, n, total;
    const toks = s => norm(s).split(" ").filter(Boolean);
    function start() {
      list = shuffle(GD().DICTATION[S.exam] || GD().DICTATION.pd2).slice(0, ROUNDS);
      n = 0; total = 0;
      show();
    }
    function show() {
      const s = list[n];
      const canSpeak = "speechSynthesis" in window;
      app.innerHTML = `${gameHead(g)}
        <div class="card stage">
          <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUNDS}</span><span class="pill">🎯 ${Math.round(total / Math.max(1, n) * 100)} %</span></div>
          <div class="row" style="justify-content:center;margin:12px 0"><button class="btn words" id="play">🔊 Hør sætningen</button><button class="btn ghost" id="slow">🐢 Langsomt</button></div>
          ${!canSpeak ? `<p class="small muted">Din browser kan ikke læse op. Tryk på "Vis sætningen" og øv dig i at skrive den af.</p>`
            : !daVoice ? `<p class="small muted">Tip: Hvis udtalen lyder forkert, har din enhed måske ingen dansk stemme. Den kan tit tilføjes under sprogindstillingerne.</p>` : ""}
          <input class="short dict" id="inp" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Skriv det, du hører …" aria-label="Skriv sætningen">
          <div class="row" style="justify-content:center;margin-top:12px"><button class="btn words" id="chk">Tjek</button><button class="btn ghost sm" id="reveal">Vis sætningen</button></div>
          <div id="after" class="quiz-after"></div>
        </div>`;
      $("#play").onclick = () => speak(s.da);
      $("#slow").onclick = () => speak(s.da, null, 0.6);
      $("#inp").focus();
      setTimeout(() => { if ($("#inp")) speak(s.da); }, 400);
      let checked = false;
      const check = given => {
        if (checked) return;
        checked = true;
        const want = toks(s.da), got = toks(given);
        // Longest common subsequence: which words of the sentence were written correctly.
        const L = Array.from({ length: want.length + 1 }, () => Array(got.length + 1).fill(0));
        for (let i = want.length - 1; i >= 0; i--) for (let j = got.length - 1; j >= 0; j--)
          L[i][j] = want[i] === got[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
        const hit = new Set();
        for (let i = 0, j = 0; i < want.length && j < got.length;) {
          if (want[i] === got[j]) { hit.add(i); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
        }
        const extra = Math.max(0, got.length - hit.size);
        const part = Math.max(0, (hit.size - extra * 0.5) / want.length);
        total += part;
        const shown = s.da.split(/\s+/);
        $("#inp").disabled = true;
        $("#inp").classList.add(part === 1 ? "ok" : "bad");
        $("#chk").remove(); $("#reveal").remove();
        $("#after").innerHTML = `<p>${part === 1 ? "✅ Helt rigtigt!" : `Du fik ${hit.size} af ${want.length} ord rigtigt.`}</p>
          <p class="big-sentence">${shown.map((w, i) => `<span class="dw ${hit.has(i) ? "ok" : "miss"}">${esc(w)}</span>`).join(" ")}</p>
          <p class="small muted" lang="en">${esc(s.en)}</p>
          <button class="btn words" id="nx">${n + 1 < ROUNDS ? "Næste →" : "Se resultat"}</button>`;
        $("#nx").focus();
        $("#nx").onclick = () => { n++; if (n < ROUNDS) show(); else finish(); };
      };
      $("#chk").onclick = () => check($("#inp").value);
      $("#reveal").onclick = () => check("");
      $("#inp").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); check($("#inp").value); } };
    }
    function finish() {
      const pct = Math.round(total / ROUNDS * 100);
      const rec = recordGame("dictation", pct);
      addXP(Math.round(pct / 4), "lyt og skriv");
      if (rec || pct === 100) confetti();
      gameOver(g, `${pct} %`, recordLine(rec, "dictation"), start);
    }
    start();
  }

  // 🔁 Bøj verbet
  function verbsGame() {
    const g = gameInfo("verbs"), ROUNDS = 10;
    const TENSES = [null, ["nutid", "I dag …"], ["datid", "I går …"], ["førnutid", "Jeg har/er …"]];
    function start() {
      const verbs = shuffle(VERBS()).slice(0, ROUNDS);
      quiz(g, ROUNDS, n => {
        const v = verbs[n], t = 1 + Math.floor(Math.random() * 3), answer = v[t];
        const inf = v[0].replace(/^at /, ""), stem = inf.replace(/e$/, "");
        const wrong = {
          1: [stem + "er", inf, v[2]],
          2: [stem + "ede", stem + "te", inf + "de", v[1]],
          3: ["har " + stem + "et", "har " + stem + "t", v[3].startsWith("har") ? v[3].replace(/^har/, "er") : v[3].replace(/^er/, "har"), "har " + v[2]]
        }[t];
        const options = shuffle([answer].concat(shuffle(wrong.filter((w, i, a) => w !== answer && a.indexOf(w) === i)).slice(0, 3)));
        return {
          prompt: `<div class="word-big">${esc(v[0])}</div><p>Hvad er <b>${TENSES[t][0]}</b>? <span class="muted">(${TENSES[t][1]})</span></p>`,
          options, answer, noTr: true, // hovering an option would give the answer away
          after: `<b>${esc(v[0])} – ${esc(v[1])} – ${esc(v[2])} – ${esc(v[3])}</b> <span class="muted" lang="en">(${esc(v[4])})</span>`
        };
      }, score => {
        const rec = recordGame("verbs", score);
        addXP(score * 3, "bøj verbet");
        if (rec || score === ROUNDS) confetti();
        gameOver(g, `${score}/${ROUNDS}`, recordLine(rec, "verbs"), start,
          `<p class="small muted">Mange af de vigtigste verber er uregelmæssige. Lær dem i rækker: gå – går – gik – er gået.</p>`);
      });
    }
    start();
  }

  // ⏱️ Bøj verbet på tid: 60 seconds with the 500 verbs from Ordlister.
  function verbRaceGame() {
    const g = gameInfo("verbrace"), SECS = 60;
    const FORMS = [[1, "nutid", "i dag: jeg …"], [2, "datid", "i går: jeg …"], [3, "førnutid", "jeg har/er …"]];
    const V = (PD2.VERBS || []).filter(v => !/\s/.test(v[0]));
    function start() {
      let score = 0, asked = 0, end = Date.now() + SECS * 1000, done = false;
      const tick = () => {
        const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)), el = $("#vrt");
        if (el) { el.textContent = `⏱️ ${left}`; el.classList.toggle("low", left <= 10); }
        if (!left && !done) { done = true; finish(); }
      };
      function next() {
        if (done) return;
        const v = V[Math.floor(Math.random() * V.length)], [i, name, hint] = FORMS[Math.floor(Math.random() * 3)];
        const answer = v[i], others = V.filter(x => x !== v && x[6] === v[6]);
        const stem = v[0].replace(/e$/, "");
        const fakes = {
          1: [v[0], stem + "ede", v[2]],
          2: [stem + "ede", stem + "te", v[1], v[0] + "de"].filter(x => x !== answer),
          3: ["har " + stem + "et", "har " + v[2], answer.startsWith("har") ? answer.replace(/^har/, "er") : answer.replace(/^er/, "har"), "har " + stem + "t"].filter(x => x !== answer)
        }[i];
        const options = shuffle([answer, ...shuffle([...new Set(fakes)]).slice(0, 3)]);
        asked++;
        app.innerHTML = `${gameHead(g)}
          <div class="card stage">
            <div class="row" style="justify-content:space-between"><span class="pill timer" id="vrt"></span><span class="pill">✅ ${score}</span></div>
            <div class="word-big no-tr">${esc(v[0])}</div>
            <p>Hvad er <b>${name}</b>? <span class="muted">(${hint})</span></p>
            <div class="answers no-tr">${options.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
          </div>`;
        tick();
        let locked = false;
        $$(".answers .choice").forEach(b => b.onclick = () => {
          if (locked || done) return; locked = true;
          const ok = b.dataset.o === answer;
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".answers .choice").find(x => x.dataset.o === answer).classList.add("ok");
          if (ok) score++; else srsAdd(`v:${v[0]}:${i}`, { t: "v", inf: v[0], name, a: answer });
          setTimeout(next, ok ? 250 : 900);
        });
      }
      function finish() {
        const rec = recordGame("verbrace", score);
        addXP(score * 2, "bøj verbet på tid");
        if (rec) confetti();
        gameOver(g, `${score}`, `${score} rigtige af ${asked} på ${SECS} sekunder. ${recordLine(rec, "verbrace")}`, start,
          `<p class="small muted">Se alle 500 verber med bøjning under <a href="#/ordlister/verber">📚 Ordlister</a>.</p>`);
      }
      every(250, tick);
      next();
    }
    start();
  }

  // 🔗 Find parret: match each infinitive with its past tense (datid).
  function verbMatchGame() {
    const g = gameInfo("verbmatch"), PAIRS = 6;
    const V = (PD2.VERBS || []).filter(v => !/\s/.test(v[0]));
    function start() {
      const irregular = V.filter(v => v[6] === "uv"), pick = shuffle(irregular).slice(0, 4).concat(shuffle(V.filter(v => v[6] !== "uv")).slice(0, PAIRS - 4));
      const left = shuffle(pick.map((v, i) => ({ i, t: v[0] }))), right = shuffle(pick.map((v, i) => ({ i, t: v[2] })));
      let sel = null, found = 0, moves = 0;
      const t0 = Date.now();
      app.innerHTML = `${gameHead(g)}
        <p class="muted">Tryk på et verbum i navneform og derefter på dets datid.</p>
        <div class="card"><div class="match-cols no-tr">
          <div>${left.map(x => `<button class="choice mcard" data-side="l" data-i="${x.i}">${esc(x.t)}</button>`).join("")}</div>
          <div>${right.map(x => `<button class="choice mcard" data-side="r" data-i="${x.i}">${esc(x.t)}</button>`).join("")}</div>
        </div><p class="small muted" id="vmstat" style="margin-bottom:0"></p></div>`;
      const stat = () => { $("#vmstat").textContent = `${found}/${PAIRS} par · ${moves} forsøg`; };
      stat();
      $$(".mcard").forEach(b => b.onclick = () => {
        if (b.disabled) return;
        if (!sel || sel.dataset.side === b.dataset.side) { $$(".mcard.sel").forEach(x => x.classList.remove("sel")); sel = b; b.classList.add("sel"); return; }
        moves++;
        if (sel.dataset.i === b.dataset.i) {
          [sel, b].forEach(x => { x.classList.remove("sel"); x.classList.add("ok"); x.disabled = true; });
          const v = pick[+b.dataset.i]; speak(`${v[0]}, ${v[2]}`);
          found++;
        } else {
          const a = sel; [a, b].forEach(x => x.classList.add("bad"));
          setTimeout(() => [a, b].forEach(x => x.classList.remove("bad", "sel")), 600);
        }
        sel = null; stat();
        if (found === PAIRS) {
          const secs = Math.round((Date.now() - t0) / 1000), rec = recordGame("verbmatch", moves);
          addXP(20, "find parret");
          if (rec || moves === PAIRS) confetti();
          setTimeout(() => gameOver(g, `${moves} forsøg`, `${secs} sekunder. ${recordLine(rec, "verbmatch")}`, start,
            `<div class="small" style="text-align:left;max-width:420px;margin:8px auto">${pick.map(v => `<div class="no-tr"><b>${esc(v[0])}</b> – ${esc(v[1])} – <b>${esc(v[2])}</b> – ${esc(v[3])} <span class="muted" lang="en">(${esc(v[7] || "")})</span></div>`).join("")}</div>`), 500);
        }
      });
    }
    start();
  }

  // 👂 Lyt og vælg: hear a frequent word, then choose its meaning, choose the right spelling, or write it.
  function listenGame() {
    const g = gameInfo("listen"), ROUNDS = 10;
    const F = (PD2.FREQ || []).filter(w => w[0].length > 1 && !/\s/.test(w[0]));
    S.wl = S.wl || {};
    function start() {
      const range = S.wl.listenRange || 1000, pool = F.slice(Math.max(0, range - 1000), range);
      let n = 0, score = 0;
      function show() {
        const w = pool[Math.floor(Math.random() * pool.length)], mode = ["meaning", "spelling", "write"][n % 3];
        const sim = pool.filter(x => x !== w && x[0][0] === w[0][0] && Math.abs(x[0].length - w[0].length) <= 2);
        const opts = mode === "meaning" ? shuffle([w[1], ...shuffle(pool.filter(x => x[1] !== w[1])).slice(0, 3).map(x => x[1])])
          : mode === "spelling" ? shuffle([w[0], ...shuffle((sim.length >= 3 ? sim : pool.filter(x => x !== w))).slice(0, 3).map(x => x[0])]) : [];
        app.innerHTML = `${gameHead(g)}
          <div class="chips" style="margin-bottom:10px">${[1000, 2000, 3000].map(x => `<button class="chip ${x === range ? "on" : ""}" data-lr="${x}">Ord ${x - 999}-${x}</button>`).join("")}</div>
          <div class="card stage">
            <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUNDS}</span><span class="pill">✅ ${score}</span></div>
            <button class="btn words" id="lplay" style="font-size:1.4rem">🔊 Hør ordet</button>
            <button class="btn ghost sm" id="lslow">🐢 Langsomt</button>
            <p style="margin-top:12px">${mode === "meaning" ? "Hvad betyder ordet?" : mode === "spelling" ? "Hvilket ord hørte du?" : "Skriv det ord, du hører."}</p>
            ${mode === "write" ? `<input class="short" id="lin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Skriv ordet …"><div class="row" style="justify-content:center;margin-top:10px"><button class="btn words" id="lchk">Tjek</button></div>`
              : `<div class="answers no-tr"${mode === "meaning" ? ' lang="en"' : ""}>${opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>`}
            <div id="after" class="quiz-after"></div>
          </div>`;
        $$("[data-lr]").forEach(b => b.onclick = () => { S.wl.listenRange = +b.dataset.lr; save(); start(); });
        const play = rate => speak(w[0], null, rate);
        $("#lplay").onclick = () => play(); $("#lslow").onclick = () => play(0.6);
        setTimeout(play, 250);
        const answer = mode === "meaning" ? w[1] : w[0];
        const done = ok => {
          if (ok) score++; else srsAdd("w:" + w[0], { t: "w", w: w[0] });
          $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} <b class="no-tr">${esc(w[0])}</b> = <span lang="en">${esc(w[1])}</span></p>
            <button class="btn words" id="nx">${n + 1 < ROUNDS ? "Næste →" : "Se resultat"}</button>`;
          $("#nx").focus();
          $("#nx").onclick = () => { n++; if (n < ROUNDS) show(); else finish(); };
        };
        if (mode === "write") {
          const inp = $("#lin"); inp.focus();
          const chk = () => { if ($("#lchk").disabled) return; $("#lchk").disabled = true; inp.disabled = true; const ok = norm(inp.value) === norm(w[0]); inp.classList.add(ok ? "ok" : "bad"); done(ok); };
          $("#lchk").onclick = chk; inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); chk(); } };
        } else {
          let locked = false;
          $$(".answers .choice").forEach(b => b.onclick = () => {
            if (locked) return; locked = true;
            const ok = b.dataset.o === answer;
            b.classList.add(ok ? "ok" : "bad");
            if (!ok) $$(".answers .choice").find(x => x.dataset.o === answer).classList.add("ok");
            done(ok);
          });
        }
      }
      function finish() {
        const rec = recordGame("listen", score);
        addXP(score * 2, "lyt og vælg");
        if (rec || score === ROUNDS) confetti();
        gameOver(g, `${score}/${ROUNDS}`, recordLine(rec, "listen"), start,
          `<p class="small muted">Ordene er fra listen over de 3000 hyppigste ord. Se hele listen under <a href="#/ordlister/ord">📚 Ordlister</a>.</p>`);
      }
      show();
    }
    if (!("speechSynthesis" in window)) { app.innerHTML = `${gameHead(g)}<div class="card"><p>Din browser kan ikke læse tekst højt. Prøv Chrome, Edge eller Safari.</p></div>`; return; }
    start();
  }

  // 🗣️ Sig det efter: hear a sentence, say it, and see which words the app understood.
  function repeatGame() {
    const g = gameInfo("repeat"), ROUNDS = 5;
    if (!SR || !("speechSynthesis" in window)) {
      app.innerHTML = `${gameHead(g)}<div class="card"><p>Udtaletræning kræver tale-genkendelse. Åbn DanskKlar i <b>Chrome</b> eller <b>Edge</b> (på computer eller Android) og giv adgang til mikrofonen.</p></div>`;
      return;
    }
    const toks = s => norm(s).split(" ").filter(Boolean);
    function start() {
      const list = shuffle(GD().DICTATION[S.exam] || GD().DICTATION.pd2).slice(0, ROUNDS);
      let n = 0, total = 0;
      function show() {
        const s = list[n].da || String(list[n]), en = list[n].en || "";
        let recog = null, heard = "";
        app.innerHTML = `${gameHead(g)}
          <div class="card stage">
            <div class="row" style="justify-content:space-between"><span class="pill">${n + 1}/${ROUNDS}</span><span class="pill">🎯 ${n ? Math.round(total / n) : 0} %</span></div>
            <p class="drill-q no-tr" id="rsent">${esc(s)}</p>
            ${en ? `<p class="small muted" lang="en" style="margin-top:-6px">${esc(en)}</p>` : ""}
            <div class="row" style="justify-content:center"><button class="btn ghost" id="rplay">🔊 Hør</button><button class="btn ghost sm" id="rslow">🐢 Langsomt</button></div>
            <p class="muted small">Lyt, og sig så sætningen højt.</p>
            <button class="btn rec" id="rmic">🎙️ Sig det</button>
            <div class="transcript" id="rheard" style="margin:12px auto;max-width:560px"></div>
            <div id="rfb" class="quiz-after"></div>
          </div>`;
        $("#rplay").onclick = () => speak(s); $("#rslow").onclick = () => speak(s, null, 0.65);
        setTimeout(() => speak(s), 250);
        const stop = () => { if (recog) { try { recog.stop(); } catch (e) { /* ignore */ } } };
        onLeave(stop);
        $("#rmic").onclick = () => {
          const b = $("#rmic");
          if (recog) { stop(); return; }
          speechSynthesis.cancel();
          heard = "";
          recog = new SR(); recog.lang = "da-DK"; recog.interimResults = true; recog.continuous = false;
          recog.onresult = ev => { heard = [...ev.results].map(r => r[0].transcript).join(" "); $("#rheard").textContent = heard; };
          recog.onend = () => { recog = null; b.classList.remove("on"); b.textContent = "🎙️ Prøv igen"; grade(); };
          recog.onerror = () => {};
          try { recog.start(); b.classList.add("on"); b.textContent = "⏹ Stop"; $("#rheard").innerHTML = "<i>Lytter …</i>"; } catch (e) { recog = null; }
        };
        function grade() {
          if (!heard.trim()) { $("#rheard").innerHTML = "<i>Jeg hørte ikke noget – prøv igen, lidt tættere på mikrofonen.</i>"; return; }
          const want = toks(s), got = toks(heard), pool = got.slice();
          let hit = 0;
          const marked = s.split(/(\s+)/).map(w => {
            if (!w.trim()) return w;
            const k = norm(w), i = pool.indexOf(k);
            if (k && i >= 0) { pool.splice(i, 1); hit++; return `<span class="say-ok">${esc(w)}</span>`; }
            return k ? `<span class="say-bad" title="Øv dette ord">${esc(w)}</span>` : esc(w);
          }).join("");
          const pct = Math.round(hit / Math.max(1, want.length) * 100);
          $("#rsent").innerHTML = marked;
          $("#rfb").innerHTML = `<p>${pct >= 90 ? "🎉 Flot udtale!" : pct >= 70 ? "👍 Godt – øv de røde ord." : "Prøv igen, og lyt efter de røde ord."} <b>${pct} %</b></p>
            <div class="row" style="justify-content:center"><button class="btn words" id="rnext">${n + 1 < ROUNDS ? "Næste sætning →" : "Se resultat"}</button></div>`;
          $("#rnext").onclick = () => { total += pct; n++; if (n < ROUNDS) show(); else finish(); };
        }
      }
      function finish() {
        const avg = Math.round(total / ROUNDS), rec = recordGame("repeat", avg);
        addXP(Math.round(avg / 5), "sig det efter");
        if (rec || avg >= 90) confetti();
        gameOver(g, `${avg} %`, recordLine(rec, "repeat"), start, `<p class="small muted">Grønne ord blev forstået. Røde ord kan skyldes udtalen – eller at talegenkendelsen hørte forkert.</p>`);
      }
      show();
    }
    start();
  }

  // 📒 Mine ord-quiz: the learner's own saved words. Show the word (or its meaning, or only the sound)
  // and pick the right answer from four. Wrong words come back at the end of the round, and each word
  // keeps a small score (ok/bad) so the hard ones are asked more often.
  function myWordsGame() {
    const g = gameInfo("mineord");
    const words = () => nb().filter(w => w.da && w.en);
    const mode = () => pref("dk-mw-mode", "da");
    // How many words a round has: 10, 20 or all saved words (each once).
    const len = () => pref("dk-mw-len", "10");
    const roundsFor = (W, l = len()) => l === "all" ? W.length : Math.min(+l || 10, Math.max(5, W.length));
    function home() {
      const W = words(), all = nb().length;
      if (W.length < 1) {
        app.innerHTML = `${gameHead(g)}<div class="card stage"><div class="word-big">📒</div>
          <p>${all ? "Du har ingen gemte ord med en betydning endnu." : "Du har ikke gemt nogen ord endnu."}</p>
          <p class="muted">Gem ord, mens du øver: <b>dobbeltklik eller tryk og hold på et ord</b> i en tekst, eller tryk på <b>📝 Nyt ord</b>. Så kan du spille med dem her.</p>
          <div class="row" style="justify-content:center"><a class="btn read" href="#/reading">📖 Til læseopgaverne</a><a class="btn ghost" href="#/mineord">📒 Mine ord</a></div></div>`;
        return;
      }
      const hard = W.filter(w => (w.bad || 0) > (w.ok || 0)).length;
      app.innerHTML = `${gameHead(g)}
        <p class="muted"><span>Du har ${W.length} ord at øve.</span> ${hard ? `<span>${hard} af dem tager du ofte fejl af.</span> ` : ""}<span>Ord, du har svært ved, kommer oftere.</span>
          ${all > W.length ? `<br><span class="small"><span>${all - W.length} ord mangler en betydning – skriv den under</span> <a href="#/mineord">📒 Mine ord</a></span>` : ""}</p>
        <div class="card stage">
          <p style="font-weight:800;margin-top:0">Hvordan vil du øve?</p>
          <div class="answers mw-modes">
            <button class="choice ${mode() === "da" ? "ok" : ""}" data-mw="da">🇩🇰 → 🇬🇧 Se det danske ord – vælg betydningen</button>
            <button class="choice ${mode() === "en" ? "ok" : ""}" data-mw="en">🇬🇧 → 🇩🇰 Se betydningen – vælg det danske ord</button>
            <button class="choice ${mode() === "ear" ? "ok" : ""}" data-mw="ear">👂 Hør ordet – vælg betydningen</button>
          </div>
          <p style="font-weight:800;margin:14px 0 6px">Hvor mange ord?</p>
          <div class="chips" style="justify-content:center">
            <button class="chip ${len() === "10" ? "on" : ""}" data-mwlen="10">10 ord</button>
            ${W.length > 10 ? `<button class="chip ${len() === "20" ? "on" : ""}" data-mwlen="20">20 ord</button>` : ""}
            <button class="chip ${len() === "all" ? "on" : ""}" data-mwlen="all">Alle mine ord (${W.length})</button>
          </div>
          <button class="btn words" id="mwGo" style="margin-top:12px">▶ Start (${roundsFor(W)} ord)</button>
          <p class="small muted" style="margin-bottom:0">Du kan stoppe når som helst med ⏹ Stop.</p>
        </div>`;
      $$("[data-mwlen]").forEach(b => b.onclick = () => { setPref("dk-mw-len", b.dataset.mwlen); $$("[data-mwlen]").forEach(x => x.classList.toggle("on", x === b)); $("#mwGo").textContent = `▶ Start (${roundsFor(W)} ord)`; });
      $$("[data-mw]").forEach(b => b.onclick = () => { setPref("dk-mw-mode", b.dataset.mw); $$("[data-mw]").forEach(x => x.classList.toggle("ok", x === b)); });
      $("#mwGo").onclick = play;
    }
    function play() {
      const W = words(), M = mode(), ALL = len() === "all", ROUNDS = roundsFor(W);
      // Weakest words first (more wrong than right, or never asked), a little shuffled.
      const weight = w => (w.ok || 0) - 2 * (w.bad || 0) + Math.random() * 1.5;
      // "All": every saved word once, in random order.
      let picks = ALL ? [] : W.slice().sort((a, b) => weight(a) - weight(b)).slice(0, ROUNDS);
      while (picks.length < ROUNDS) picks = picks.concat(shuffle(W).slice(0, ROUNDS - picks.length));
      picks = shuffle(picks);
      const F = (PD2.FREQ || []).filter(f => f[1] && !/\s/.test(f[0]));
      const others = (w, key) => {
        const pool = shuffle(W.filter(x => x !== w).map(x => x[key])), out = [];
        const right = w[key].toLowerCase();
        for (const o of pool.concat(shuffle(F.slice(0, 1500)).slice(0, 40).map(f => key === "en" ? f[1] : f[0])))
          if (out.length < 3 && o && o.toLowerCase() !== right && !out.some(x => x.toLowerCase() === o.toLowerCase())) out.push(o);
        return out;
      };
      let n = 0, score = 0, first = true, asked = 0;
      const missed = [], again = [];
      const hl = (sent, w) => esc(sent).replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"), "<mark>$1</mark>");
      function show() {
        if (n >= picks.length && again.length) { picks = picks.concat(again.splice(0)); first = false; }
        if (n >= picks.length) return done();
        const w = picks[n], ask = M === "en" ? "da" : "en", opts = shuffle([w[ask]].concat(others(w, ask)));
        const repeat = n >= ROUNDS;
        app.innerHTML = `${gameHead(g)}
          <div class="card stage">
            <div class="row" style="justify-content:space-between"><span class="pill">${repeat ? "🔁 Igen" : `${n + 1}/${ROUNDS}`}</span><span class="pill">✅ ${score}</span><button class="btn ghost sm" id="mwStop">⏹ Stop</button></div>
            ${M === "en" ? `<p class="mw-q" lang="en">${esc(w.en)}</p><p class="muted">Hvad hedder det på dansk?</p>`
              : M === "ear" ? `<button class="btn read" id="mwSay" style="margin:18px auto">🔊 Hør ordet igen</button><p class="muted">Hvad betyder ordet?</p>`
              : `<div class="word-big" data-keep>${esc(w.da)}</div><button class="btn ghost sm" id="mwSay">🔊 Lyt</button><p class="muted">Hvad betyder ordet?</p>`}
            <div class="answers no-tr" ${ask === "en" ? 'lang="en"' : "data-keep"}>${opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
            <div id="after" class="quiz-after"></div>
          </div>`;
        $("#mwStop").onclick = () => done(true);
        const say = () => speak(w.da, null, 0.8);
        if ($("#mwSay")) $("#mwSay").onclick = say;
        if (M === "ear") say();
        let locked = false;
        $$(".answers .choice").forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === w[ask];
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".answers .choice").find(x => x.dataset.o === w[ask]).classList.add("ok");
          if (!repeat) { asked++; if (ok) { score++; w.ok = (w.ok || 0) + 1; } else { w.bad = (w.bad || 0) + 1; missed.push(w); } save(); }
          if (!ok && !repeat) again.push(w);
          $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} <b data-keep>${esc(w.da)}</b> = <span lang="en">${esc(w.en)}</span></p>
            ${w.ex ? `<p class="small mw-sent" data-keep>${hl(w.ex, w.da)}</p>${w.exEn ? `<p class="small muted" lang="en">🇬🇧 ${esc(w.exEn)}</p>` : ""}` : ""}
            ${!ok && !repeat ? `<p class="small muted">Ordet kommer igen til sidst.</p>` : ""}
            <button class="btn words" id="nx">Næste →</button>`;
          if (M !== "ear") say();
          $("#nx").focus();
          $("#nx").onclick = () => { n++; show(); };
        });
      }
      function done(stopped) {
        const total = stopped ? asked : ROUNDS;
        const rec = recordGame("mineord", score);
        addXP(score * 3, "Mine ord-quiz");
        if (rec || (score === total && total)) confetti();
        const uniq = [...new Set(missed)];
        gameOver(g, `${score}/${total}`, score === total && total ? "🎉 Alle rigtige!" : recordLine(rec, "mineord"), play,
          `${uniq.length ? `<div class="mw-missed"><p class="small" style="font-weight:800">Øv disse ord igen:</p>${uniq.map(w => `<div class="small"><b data-keep>${esc(w.da)}</b> = <span lang="en">${esc(w.en)}</span></div>`).join("")}</div>` : ""}
           <p class="small"><a href="#/mineord">📒 Mine ord</a> · <a href="#/games/mineord" id="mwHome">Skift måde at øve på</a></p>`);
        $("#mwHome").onclick = e => { e.preventDefault(); home(); };
      }
      show();
    }
    home();
  }

  // 🧲 Små ord: choose the right little word (til, af, på, i, om, for …) in a sentence, then see the rule.
  // Wrong sentences come back at the end; sentences you often get wrong are asked more often.
  function smaaGame() {
    const g = gameInfo("smaaord"), L = PD2.SMAAORD || [], CATS = PD2.SMAAORD_CATS || {};
    S.games.smaa = S.games.smaa || {};
    const cat = () => pref("dk-smaa-cat", "alle");
    function home() {
      app.innerHTML = `${gameHead(g)}
        <p class="muted">Små ord som <b>til, af, på, i, om, for, med</b> og <b>hos</b> er svære, fordi de ikke altid svarer til engelsk eller dit eget sprog. Vælg det rigtige ord i sætningen – og lær reglen bagefter.</p>
        <div class="card stage">
          <p style="font-weight:800;margin-top:0">Hvad vil du øve?</p>
          <div class="chips" style="justify-content:center">${[["alle", "🎲 Alle"]].concat(Object.entries(CATS)).map(([k, t]) => `<button class="chip ${cat() === k ? "on" : ""}" data-sc="${k}">${esc(t)}</button>`).join("")}</div>
          <button class="btn words" id="smGo" style="margin-top:14px">▶ Start (10 sætninger)</button>
        </div>
        <details class="card" style="margin-top:14px"><summary><b>📘 Reglerne – alle mønstre</b></summary>
          ${Object.entries(CATS).map(([k, t]) => `<h3>${esc(t)}</h3><div class="smaa-rules">${[...new Map(L.filter(x => x[0] === k).map(x => [x[4], x])).values()].map(x => `<div><b data-keep>${esc(x[4])}</b> <span class="small muted" lang="en">= ${esc(x[5])}</span><div class="small">${esc(x[7])}</div></div>`).join("")}</div>`).join("")}
        </details>`;
      $$("[data-sc]").forEach(b => b.onclick = () => { setPref("dk-smaa-cat", b.dataset.sc); $$("[data-sc]").forEach(x => x.classList.toggle("on", x === b)); });
      $("#smGo").onclick = play;
    }
    function play() {
      const c = cat(), ROUNDS = 10, st = S.games.smaa;
      const pool = L.map((x, i) => i).filter(i => c === "alle" || L[i][0] === c);
      const w = i => { const r = st[i] || {}; return (r.ok || 0) - 2 * (r.bad || 0) + Math.random() * 2; };
      let picks = shuffle(pool.sort((a, b) => w(a) - w(b)).slice(0, ROUNDS));
      let n = 0, score = 0;
      const again = [], missed = [];
      function show() {
        if (n >= picks.length && again.length) picks = picks.concat(again.splice(0));
        if (n >= picks.length) return done();
        const i = picks[n], x = L[i], repeat = n >= ROUNDS, opts = shuffle([x[2]].concat(x[3]));
        app.innerHTML = `${gameHead(g)}
          <div class="card stage">
            <div class="row" style="justify-content:space-between"><span class="pill">${repeat ? "🔁 Igen" : `${n + 1}/${ROUNDS}`}</span><span class="pill">${esc(CATS[x[0]] || "")}</span><span class="pill">✅ ${score}</span></div>
            <p class="smaa-q" data-keep>${esc(x[1]).replace("___", '<span class="smaa-gap">____</span>')}</p>
            <div class="answers smaa-opts no-tr" data-keep>${opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
            <div id="after" class="quiz-after"></div>
          </div>`;
        let locked = false;
        $$(".smaa-opts .choice").forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === x[2], r = st[i] = st[i] || {};
          b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".smaa-opts .choice").find(y => y.dataset.o === x[2]).classList.add("ok");
          if (!repeat) { if (ok) { score++; r.ok = (r.ok || 0) + 1; } else { r.bad = (r.bad || 0) + 1; again.push(i); missed.push(i); } save(); }
          const full = x[1].replace("___", x[2]);
          $(".smaa-q").innerHTML = esc(x[1]).replace("___", `<b class="smaa-ans ${ok ? "ok" : "bad"}">${esc(x[2])}</b>`);
          $("#after").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} <b data-keep>${esc(x[4])}</b> <span lang="en">= ${esc(x[5])}</span></p>
            <p class="small">💡 ${esc(x[7])}</p>
            <p class="small muted" lang="en">🇬🇧 ${esc(x[6])}</p>
            ${!ok && !repeat ? `<p class="small muted">Sætningen kommer igen til sidst.</p>` : ""}
            <div class="row" style="justify-content:center"><button class="btn ghost sm" id="smSay">🔊 Lyt</button><button class="btn ghost sm" id="smSave">📒 Gem i Mine ord</button><button class="btn words" id="nx">Næste →</button></div>`;
          $("#smSay").onclick = () => speak(full, null, 0.85);
          $("#smSave").onclick = e => {
            if (!nbHas(x[4])) nbAdd({ da: x[4], en: x[5], ex: full, exEn: x[6] });
            e.currentTarget.textContent = "✓ Gemt"; e.currentTarget.disabled = true;
          };
          speak(full, null, 0.85);
          $("#nx").focus();
          $("#nx").onclick = () => { n++; show(); };
        });
      }
      function done() {
        const rec = recordGame("smaaord", score);
        addXP(score * 3, "små ord");
        if (rec || score === ROUNDS) confetti();
        const uniq = [...new Set(missed)];
        gameOver(g, `${score}/${ROUNDS}`, score === ROUNDS ? "🎉 Alle rigtige!" : recordLine(rec, "smaaord"), play,
          `${uniq.length ? `<div class="mw-missed"><p class="small" style="font-weight:800">Øv disse igen:</p>${uniq.map(i => `<div class="small"><b data-keep>${esc(L[i][4])}</b> = <span lang="en">${esc(L[i][5])}</span></div>`).join("")}</div>` : ""}
           <p class="small"><a href="#/games/smaaord" id="smHome">Vælg et andet emne</a></p>`);
        $("#smHome").onclick = e => { e.preventDefault(); home(); };
      }
      show();
    }
    home();
  }

  // 💬 Talemåder
  function idiomsGame() {
    const g = gameInfo("idioms"), ROUNDS = 8;
    function start() {
      const all = GD().IDIOMS, picks = shuffle(all).slice(0, ROUNDS);
      quiz(g, ROUNDS, n => {
        const d = picks[n];
        const others = shuffle(all.filter(x => x !== d)).slice(0, 2).map(x => x.en);
        return {
          prompt: `<p class="idiom">"${esc(d.da)}"</p><p class="muted">Hvad betyder det?</p>`,
          options: shuffle([d.en].concat(others)), answer: d.en, lang: "en",
          after: `<span class="muted">Ordret:</span> <i lang="en">${esc(d.lit)}</i>`
        };
      }, score => {
        const rec = recordGame("idioms", score);
        addXP(score * 3, "talemåder");
        if (rec || score === ROUNDS) confetti();
        gameOver(g, `${score}/${ROUNDS}`, recordLine(rec, "idioms"), start,
          `<p class="small muted">Prøv at bruge en talemåde i din næste mundtlige øvelse – det imponerer!</p>`);
      });
    }
    start();
  }

  // ---------- About ----------
  // ---------- Feedback ----------
  const STAR_WORDS = ["", "Dårlig", "Ikke så god", "OK", "God", "Fantastisk"];
  function feedbackPage(preStars) {
    if (!FEEDBACK_TO) { location.hash = "#/"; return; }
    const from = lastPath;
    let stars = +preStars || 0;
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>💬 Feedback og bedømmelse</h1>
      <p class="muted">Giv appen stjerner, og fortæl os gerne, hvad der er godt, eller hvad der kan blive bedre. Har du fundet en fejl eller en forkert oversættelse? Skriv gerne på dansk eller engelsk.</p>
      <form class="card stack fb-form" id="fbForm">
        <div><b>Hvad synes du om DanskKlar?</b>
          <div class="stars" role="radiogroup" aria-label="Bedømmelse">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="star-btn" role="radio" data-star="${n}" aria-label="${n} stjerne${n > 1 ? "r" : ""}">★</button>`).join("")}
          <span class="small muted" id="starTxt"></span></div></div>
        <label>Hvad drejer det sig om?
          <select id="fbType"><option>💡 Idé / ønske</option><option>🐞 Fejl i appen</option><option>📝 Fejl i en opgave eller oversættelse</option><option>❤️ Ros</option><option>Andet</option></select></label>
        <label>Din besked <span class="muted small" id="msgReq">(påkrævet)</span>
          <textarea id="fbMsg" rows="6" maxlength="4000" placeholder="Skriv her …"></textarea></label>
        <label>Dit navn <span class="muted small">(valgfrit)</span><input id="fbName" autocomplete="name" maxlength="100"></label>
        <label>Din e-mail <span class="muted small">(valgfrit – hvis du vil have svar)</span><input id="fbMail" type="email" autocomplete="email" maxlength="200"></label>
        <input type="checkbox" id="fbBot" tabindex="-1" autocomplete="off" style="display:none">
        <div class="row"><button class="btn write" id="fbSend" type="submit">Send feedback</button><span class="small muted" id="fbStatus" role="status"></span></div>
        <p class="small muted">Vi sender kun det, du skriver her, plus hvilken prøve og side du kom fra. Se <a href="#/legal">privatlivspolitikken</a>.</p>
      </form>`;
    const drawStars = () => {
      $$(".star-btn").forEach(b => { const on = +b.dataset.star <= stars; b.classList.toggle("on", on); b.setAttribute("aria-checked", +b.dataset.star === stars); });
      $("#starTxt").textContent = stars ? `${stars}/5 – ${STAR_WORDS[stars]}` : "Tryk på en stjerne";
      $("#msgReq").textContent = stars ? "(valgfrit)" : "(påkrævet, hvis du ikke giver stjerner)";
      if (stars && !$("#fbMsg").value.trim() && $("#fbType").selectedIndex === 0) $("#fbType").value = stars >= 4 ? "❤️ Ros" : "💡 Idé / ønske";
    };
    $$(".star-btn").forEach(b => b.onclick = () => { stars = +b.dataset.star; drawStars(); });
    drawStars();
    $("#fbForm").onsubmit = async e => {
      e.preventDefault();
      const msg = $("#fbMsg").value.trim(), st = $("#fbStatus"), btn = $("#fbSend");
      if (!msg && !stars) { st.textContent = "Giv stjerner eller skriv en besked først."; return; }
      if ($("#fbBot").checked) return;
      btn.disabled = true; st.textContent = "Sender …";
      try {
        const mail = $("#fbMail").value.trim(), body = {
          _subject: stars ? `DanskKlar bedømmelse: ${"★".repeat(stars)}${"☆".repeat(5 - stars)} (${stars}/5)` : `DanskKlar feedback: ${$("#fbType").value}`,
          _template: "table", _captcha: "false",
          Stjerner: stars ? `${"★".repeat(stars)}${"☆".repeat(5 - stars)} ${stars}/5 – ${STAR_WORDS[stars]}` : "(ingen)",
          Navn: $("#fbName").value.trim() || "(ikke oplyst)", Emne: $("#fbType").value, Besked: msg || "(ingen besked)",
          Prøve: S.exam.toUpperCase(), Side: "#" + from, Version: APP_VERSION
        };
        if (mail) { body.email = mail; body._replyto = mail; }
        const res = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(FEEDBACK_TO)}`, {
          method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body)
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || String(j.success) === "false") throw new Error(j.message || res.status);
        if (stars) { S.rated = stars; save(); }
        app.innerHTML = `<a class="back" href="#/">← Forside</a><div class="card stage" style="margin-top:16px">
          <div class="word-big">🙏</div><p style="font-weight:800">Tak for din feedback!</p>
          <p class="muted">Den er sendt. Vi læser alle beskeder.</p>
          ${KOFI ? `<p class="small muted">Kan du lide appen? DanskKlar er gratis og uden reklamer – du kan give en kop kaffe, hvis du har lyst.</p>` : ""}
          <div class="row" style="justify-content:center"><a class="btn write" href="#/">Til forsiden</a>${kofiBtn("btn ghost")}</div></div>`;
      } catch (err) {
        btn.disabled = false;
        st.textContent = navigator.onLine === false ? "Du er offline – prøv igen, når du har internet." : "Det lykkedes ikke at sende. Prøv igen om lidt.";
      }
    };
  }

  // ---------- 🔢 Tal og klokken (numbers 1-100, clock times and durations) ----------
  const ONES = ["nul", "en", "to", "tre", "fire", "fem", "seks", "syv", "otte", "ni", "ti", "elleve", "tolv", "tretten", "fjorten", "femten", "seksten", "sytten", "atten", "nitten"];
  const TENS = { 20: "tyve", 30: "tredive", 40: "fyrre", 50: "halvtreds", 60: "tres", 70: "halvfjerds", 80: "firs", 90: "halvfems" };
  const TENS_WHY = { 50: "halvtreds = 2½ × 20", 60: "tres = 3 × 20", 70: "halvfjerds = 3½ × 20", 80: "firs = 4 × 20", 90: "halvfems = 4½ × 20" };
  function numDa(n) {
    if (n < 20) return ONES[n];
    if (n === 100) return "hundrede";
    const t = n - n % 10, u = n % 10;
    return u ? `${ONES[u]}og${TENS[t]}` : TENS[t];
  }
  const hourWord = h => (h === 1 ? "et" : numDa(h));
  // Everyday clock time (12-hour), e.g. 1:30 -> "halv to", 1:45 -> "kvart i to".
  function clockDa(h24, m) {
    const h = ((h24 + 11) % 12) + 1, nx = (h % 12) + 1, H = hourWord(h), N = hourWord(nx);
    const map = { 0: `klokken ${H}`, 5: `fem minutter over ${H}`, 10: `ti minutter over ${H}`, 15: `kvart over ${H}`, 20: `tyve minutter over ${H}`,
      25: `fem minutter i halv ${N}`, 30: `halv ${N}`, 35: `fem minutter over halv ${N}`, 40: `tyve minutter i ${N}`, 45: `kvart i ${N}`, 50: `ti minutter i ${N}`, 55: `fem minutter i ${N}` };
    return map[m];
  }
  function clockEn(h24, m) {
    const h = ((h24 + 11) % 12) + 1, nx = (h % 12) + 1;
    const map = { 0: `${h} o'clock`, 5: `five past ${h}`, 10: `ten past ${h}`, 15: `quarter past ${h}`, 20: `twenty past ${h}`, 25: `twenty-five past ${h}`,
      30: `half past ${h}`, 35: `twenty-five to ${nx}`, 40: `twenty to ${nx}`, 45: `quarter to ${nx}`, 50: `ten to ${nx}`, 55: `five to ${nx}` };
    return map[m];
  }
  const digitalDa = (h24, m) => `klokken ${hourWord(h24) === "et" ? "et" : numDa(h24)}${m ? " " + (m < 10 ? "nul " + numDa(m) : numDa(m)) : ""}`;
  // Durations, e.g. 1 h 30 min -> "halvanden time" / "en time og tredive minutter".
  function durationDa(h, m) {
    const hrs = h === 0 ? "" : h === 1 ? "en time" : `${numDa(h)} timer`;
    const mins = m === 0 ? "" : m === 1 ? "et minut" : `${numDa(m)} minutter`;
    const plain = [hrs, mins].filter(Boolean).join(" og ");
    const alt = [];
    if (h === 0 && m === 15) alt.push("et kvarter");
    if (h === 0 && m === 30) alt.push("en halv time");
    if (h === 0 && m === 45) alt.push("tre kvarter");
    if (h === 1 && m === 30) alt.push("halvanden time");
    if (h > 1 && m === 30) alt.push(`${numDa(h)} en halv time`);
    if (h > 0 && m === 15) alt.push(`${hrs} og et kvarter`);
    if (h > 0 && m === 45) alt.push(`${hrs} og tre kvarter`);
    return { plain, alt };
  }
  const durationEn = (h, m) => [h ? `${h} hour${h > 1 ? "s" : ""}` : "", m ? `${m} minutes` : ""].filter(Boolean).join(" ");
  function sayDa(text, rate) { speakQueue([{ text, lang: "da", rate: rate || 0.6 }]); }
  function numbersPage(tab) {
    tab = tab || "tal";
    const tabs = [["tal", "🔢 Tal 1-100"], ["klokken", "🕐 Klokken"], ["tid", "⏳ Hvor lang tid?"], ["quiz", "🎯 Quiz"]];
    const head = `<a class="back" href="#/ordlister">← Ordlister</a>
      <h1>🔢 Tal og klokken</h1>
      <p class="muted">Tryk på et tal eller et klokkeslæt for at høre det langsomt på dansk.</p>
      <div class="row num-tabs">${tabs.map(([k, t]) => `<a class="btn ${k === tab ? "write" : "ghost"} sm" href="#/tal/${k}">${t}</a>`).join("")}</div>`;
    let body = "";
    if (tab === "tal") {
      body = `<div class="card"><p class="small muted" lang="en">💡 21-99: say the ones first, then "og", then the tens – <b>enogtyve</b> (one-and-twenty). The tens from 50 count in twenties: ${Object.values(TENS_WHY).map(esc).join(" · ")}.</p>
        <div class="row" style="margin:6px 0 12px"><button class="btn write sm" id="numAll">▶ Læs 1-100 op</button><button class="btn ghost sm" id="numStop">⏹ Stop</button></div>
        <div class="num-grid">${Array.from({ length: 100 }, (_, i) => i + 1).map(n => `<button class="num-cell" data-n="${n}"><b>${n}</b><span data-keep>${numDa(n)}</span></button>`).join("")}</div></div>`;
    } else if (tab === "klokken") {
      const hours = Array.from({ length: 24 }, (_, i) => i), mins = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
      body = `<div class="card">
          <div class="row" style="align-items:center;gap:10px">
            <label>Time <select id="ckH">${hours.map(h => `<option value="${h}" ${h === 13 ? "selected" : ""}>${String(h).padStart(2, "0")}</option>`).join("")}</select></label>
            <label>Minutter <select id="ckM">${mins.map(m => `<option value="${m}" ${m === 30 ? "selected" : ""}>${String(m).padStart(2, "0")}</option>`).join("")}</select></label>
          </div>
          <div id="ckOut" class="ck-out"></div></div>
        <div class="card"><h2>Sådan siger man klokken</h2>
          <p class="small muted" lang="en">In daily speech Danes use the 12-hour clock. Careful: <b>halv to</b> means 1:30 (half an hour before two), not 2:30!</p>
          <div class="stack">${[[1, 0], [1, 5], [1, 15], [1, 25], [1, 30], [1, 35], [1, 45], [1, 50], [7, 20], [8, 40]].map(([h, m]) => `<button class="list-item ck-ex" data-h="${h}" data-m="${m}">
            <span class="ico">🕐</span><span class="meta"><b>${h}:${String(m).padStart(2, "0")} – <span data-keep>${clockDa(h, m)}</span></b><span class="small muted" lang="en">${clockEn(h, m)}</span></span><span>🔊</span></button>`).join("")}</div>
          <p class="small muted" style="margin-top:10px" lang="en">Formal and on the radio, TV, train stations and in e-mails Danes use the 24-hour clock: 13.30 = <b>klokken tretten tredive</b>, 08.05 = <b>klokken otte nul fem</b>.</p></div>`;
    } else if (tab === "tid") {
      const ex = [[0, 15], [0, 30], [0, 45], [1, 0], [1, 15], [1, 30], [1, 45], [2, 0], [2, 30], [3, 15]];
      body = `<div class="card">
          <div class="row" style="align-items:center;gap:10px">
            <label>Timer <select id="duH">${Array.from({ length: 13 }, (_, i) => `<option ${i === 1 ? "selected" : ""}>${i}</option>`).join("")}</select></label>
            <label>Minutter <select id="duM">${[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map(m => `<option ${m === 30 ? "selected" : ""}>${m}</option>`).join("")}</select></label>
          </div>
          <div id="duOut" class="ck-out"></div></div>
        <div class="card"><h2>Eksempler</h2><div class="stack">${ex.map(([h, m]) => { const d = durationDa(h, m); return `<button class="list-item du-ex" data-h="${h}" data-m="${m}">
            <span class="ico">⏳</span><span class="meta"><b data-keep>${esc(d.alt[0] || d.plain)}</b><span class="small muted"><span lang="en">${durationEn(h, m)}</span>${d.alt.length ? ` · også: <span data-keep>${esc(d.plain)}</span>` : ""}</span></span><span>🔊</span></button>`; }).join("")}</div>
          <p class="small muted" style="margin-top:10px" lang="en">Useful: <b>et kvarter</b> = 15 minutes, <b>en halv time</b> = 30 minutes, <b>tre kvarter</b> = 45 minutes, <b>halvanden time</b> = 1½ hours. "Time" (hour) is <b>en time – to timer</b>; "minut" is <b>et minut – to minutter</b>.</p></div>`;
    } else {
      body = `<div class="card stage" id="nq"></div>`;
    }
    app.innerHTML = head + body;
    if (tab === "tal") {
      $$(".num-cell").forEach(b => b.onclick = () => sayDa(String(numDa(+b.dataset.n)), 0.55));
      let stopAll = null;
      $("#numAll").onclick = () => { if (stopAll) stopAll(); stopAll = speakQueue(Array.from({ length: 100 }, (_, i) => ({ text: numDa(i + 1), lang: "da", rate: 0.6, gap: 450, n: i + 1 })), it => { $$(".num-cell").forEach(c => c.classList.toggle("on", +c.dataset.n === it.n)); }); };
      $("#numStop").onclick = () => { if (stopAll) stopAll(); stopAll = null; $$(".num-cell").forEach(c => c.classList.remove("on")); };
      window.addEventListener("hashchange", function off() { if (stopAll) stopAll(); window.removeEventListener("hashchange", off); });
    } else if (tab === "klokken") {
      const show = () => {
        const h = +$("#ckH").value, m = +$("#ckM").value, da = clockDa(h, m), dg = digitalDa(h, m);
        $("#ckOut").innerHTML = `<div class="ck-big">${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}</div>
          <p><b data-keep>${esc(da)}</b> <button class="btn ghost sm" data-say="${esc(da)}">🔊</button><br><span class="small muted" lang="en">${clockEn(h, m)} (everyday Danish)</span></p>
          <p><b data-keep>${esc(dg)}</b> <button class="btn ghost sm" data-say="${esc(dg)}">🔊</button><br><span class="small muted" lang="en">24-hour clock (formal)</span></p>`;
        $$("#ckOut [data-say]").forEach(b => b.onclick = () => sayDa(b.dataset.say));
      };
      $("#ckH").onchange = show; $("#ckM").onchange = show; show();
      $$(".ck-ex").forEach(b => b.onclick = () => sayDa(clockDa(+b.dataset.h, +b.dataset.m)));
    } else if (tab === "tid") {
      const show = () => {
        const h = +$("#duH").value, m = +$("#duM").value;
        if (!h && !m) { $("#duOut").innerHTML = ""; return; }
        const d = durationDa(h, m), all = d.alt.concat(d.plain);
        $("#duOut").innerHTML = `<div class="ck-big">${durationEn(h, m)}</div>${all.map(t => `<p><b data-keep>${esc(t)}</b> <button class="btn ghost sm" data-say="${esc(t)}">🔊</button></p>`).join("")}`;
        $$("#duOut [data-say]").forEach(b => b.onclick = () => sayDa(b.dataset.say));
      };
      $("#duH").onchange = show; $("#duM").onchange = show; show();
      $$(".du-ex").forEach(b => b.onclick = () => { const d = durationDa(+b.dataset.h, +b.dataset.m); sayDa(d.alt[0] || d.plain); });
    } else numbersQuiz();
  }
  // Listening quiz: hear a number, a clock time or a duration and pick the right answer.
  function numbersQuiz() {
    let score = 0, round = 0;
    const rnd = n => Math.floor(Math.random() * n);
    const next = () => {
      if (round === 10) { $("#nq").innerHTML = `<h2>Færdig! ${score}/10 rigtige</h2><button class="btn write" id="nqAgain">Prøv igen</button>`; $("#nqAgain").onclick = () => { score = 0; round = 0; next(); }; if (score >= 7) addXP(score, "tal"); return; }
      round++;
      const kind = rnd(3); let say, right, opts;
      if (kind === 0) { const n = 21 + rnd(79); say = numDa(n); right = String(n); const pool = new Set([right]); while (pool.size < 4) { const x = n + [-10, 10, -1, 1, 20, -20][rnd(6)]; if (x > 0 && x <= 100) pool.add(String(x)); } opts = [...pool]; }
      else if (kind === 1) { const h = 1 + rnd(12), m = [0, 15, 25, 30, 35, 45][rnd(6)]; say = clockDa(h, m); const fmt = (a, b) => `${a}:${String(b).padStart(2, "0")}`; right = fmt(h, m); const nx = (h % 12) + 1, pv = ((h + 10) % 12) + 1; opts = [...new Set([right, fmt(nx, m), fmt(h, (m + 30) % 60), fmt(pv, m)])]; }
      else { const h = rnd(3), m = [15, 30, 45][rnd(3)]; const d = durationDa(h, m); say = d.alt[0] || d.plain; right = durationEn(h, m); opts = [...new Set([right, durationEn(h + 1, m), durationEn(h, (m + 15) % 60 || 15), durationEn(Math.max(0, h - 1) + (h ? 0 : 1), m)])]; }
      opts.sort(() => Math.random() - 0.5);
      $("#nq").innerHTML = `<span class="phase">Spørgsmål ${round}/10 · ${["Tal", "Klokken", "Hvor lang tid?"][kind]}</span>
        <button class="btn write" id="nqSay" style="margin:14px auto;display:block">🔊 Hør igen</button>
        <div class="choices" style="max-width:420px;margin:0 auto">${opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>
        <div id="nqFb" class="small" style="margin-top:10px;min-height:1.4em"></div>`;
      const hear = () => sayDa(say, 0.6); hear(); $("#nqSay").onclick = hear;
      $$("#nq .choice").forEach(b => b.onclick = () => {
        const ok = b.dataset.o === right; if (ok) score++;
        $$("#nq .choice").forEach(x => { x.disabled = true; if (x.dataset.o === right) x.classList.add("ok"); else if (x === b) x.classList.add("bad"); });
        $("#nqFb").innerHTML = `${ok ? "✅ Rigtigt!" : "❌ Det var:"} <b data-keep>${esc(say)}</b> = ${esc(right)}`;
        setTimeout(next, 1800);
      });
    };
    next();
  }

  // ---------- 🎧 Lyt til modelsvar (data: PD2.LISTEN in js/listen-pd2.js) ----------
  // Each model answer is read slowly sentence by sentence: the Danish sentence, a short grammar tip in English
  // and the English translation.
  let enVoice = null;
  function pickEnVoice() {
    if (!("speechSynthesis" in window)) return;
    const vs = speechSynthesis.getVoices();
    enVoice = vs.find(v => /^en(-|_)GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
  }
  if ("speechSynthesis" in window) { pickEnVoice(); speechSynthesis.addEventListener && speechSynthesis.addEventListener("voiceschanged", pickEnVoice); }
  const LISTEN_PREF = "dk-listen";
  const listenPrefs = () => { try { return Object.assign({ speed: 0.5, notes: true, trans: true, en: false }, JSON.parse(localStorage.getItem(LISTEN_PREF) || "{}")); } catch (e) { return { speed: 0.5, notes: true, trans: true, en: false }; } };
  const saveListenPrefs = o => { try { localStorage.setItem(LISTEN_PREF, JSON.stringify(o)); } catch (e) { /* ignore */ } };
  // Play a list of utterances one after another; returns a stop function.
  function speakQueue(items, onItem, onDone) {
    if (!("speechSynthesis" in window)) { toast("Din browser kan ikke læse op."); onDone && onDone(); return () => {}; }
    let i = 0, stopped = false;
    speechSynthesis.cancel();
    const next = () => {
      if (stopped) return;
      if (i >= items.length) { onDone && onDone(); return; }
      const it = items[i++];
      if (it.pause) { setTimeout(next, it.pause); return; }
      onItem && onItem(it);
      const u = new SpeechSynthesisUtterance(it.text);
      u.lang = it.lang === "en" ? "en-GB" : "da-DK";
      const v = it.lang === "en" ? enVoice : daVoice; if (v) u.voice = v;
      u.rate = it.rate || 1;
      u.onend = () => setTimeout(next, it.gap || 250);
      u.onerror = () => setTimeout(next, 50);
      speechSynthesis.speak(u);
    };
    next();
    return () => { stopped = true; speechSynthesis.cancel(); };
  }
  function listenList(part) {
    const d = +part || 1;
    const items = EX().WRITING.filter(w => w.delprove === d && PD2.LISTEN && PD2.LISTEN[w.id]);
    app.innerHTML = `<a class="back" href="#/writing">← Skrivning</a>
      <h1>🎧 Lyt til modelsvar</h1>
      <p class="muted">Vælg en opgave. Appen læser modelsvaret langsomt op sætning for sætning, forklarer grammatikken og siger sætningen på engelsk.</p>
      <div class="row listen-tabs">${[1, 2].map(x => `<a class="btn ${x === d ? "write" : "ghost"} sm" href="#/lyt/${x}">Delprøve ${x}</a>`).join("")}</div>
      <h2 style="margin-top:14px">${esc(META().writingParts[d] || "Delprøve " + d)}</h2>
      <div class="stack">${items.map(w => `<a class="list-item" href="#/lyt/w/${w.id}"><span class="ico">🎧</span>
        <span class="meta"><b>${esc(w.title)}</b><span class="small muted">${PD2.LISTEN[w.id].lines.length} sætninger · ${countWords(listenText(w.id))} ord</span></span>${S.listened && S.listened[w.id] ? '<span class="score-badge full">✓</span>' : ""}</a>`).join("") || `<p class="muted">Ingen opgaver endnu.</p>`}</div>`;
  }
  function listenText(id, key = "da") {
    const L = PD2.LISTEN[id]; let out = "";
    L.lines.forEach((l, i) => { out += (i === 0 ? "" : l.p ? "\n\n" : " ") + l[key]; });
    return out;
  }
  function listenItem(id) {
    const w = findItem("WRITING", id);
    let L = PD2.LISTEN && PD2.LISTEN[id];
    if (!w || !L) { location.hash = "#/lyt"; return; }
    // First the task (Danish, then English), then the model answer.
    const t = (PD2.TASK_EN || {})[id] || {};
    const pts = w.points || [];
    const intro = [{ da: "Opgaven.", en: "The task.", p: true, task: true }]
      .concat(w.situation ? [{ da: w.situation, en: t.s || "", task: true }] : [])
      .concat(pts.length ? [{ da: "Du skal skrive om:", en: "You must write about:", task: true }] : [])
      .concat(pts.map((x, i) => ({ da: x, en: (t.p || [])[i] || "", task: true })))
      .concat([{ da: "Her er modelsvaret.", en: "Here is the model answer.", p: true, task: true }]);
    L = { lines: intro.concat(L.lines) };
    listenPlayer(L, id, `<a class="back" href="#/lyt/${w.delprove}">← Alle modelsvar · Delprøve ${w.delprove}</a>
      <h1>🎧 ${esc(w.title)}</h1>
      <details class="info"><summary>📄 Opgaven</summary><div class="instruction" style="background:var(--write-soft)">${esc(w.situation)}</div>
        ${w.points && w.points.length ? `<ul>${w.points.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</details>`,
      "Modelsvarene er skrevet enkelt af DanskKlar.");
  }
  // 🎧 Reading texts (data: PD2.LISTEN_R in js/listen-reading-pd2.js); gaps are read with the right words filled in.
  function listenReadingList() {
    const items = EX().READING.filter(r => PD2.LISTEN_R && PD2.LISTEN_R[r.id]);
    const groups = {};
    items.forEach(r => { const g = r.group || "Øvelser"; (groups[g] = groups[g] || []).push(r); });
    app.innerHTML = `<a class="back" href="#/reading">← Læsning</a>
      <h1>🎧 Lyt til læseteksterne</h1>
      <p class="muted">Appen læser teksten langsomt op sætning for sætning, forklarer grammatikken og siger sætningen på engelsk. Tip: Løs opgaven først – i hulteksterne bliver de rigtige ord læst op.</p>
      ${Object.entries(groups).map(([g, rs]) => `<h2 style="margin-top:18px">${esc(g)}</h2><div class="stack">${rs.map(r => `<a class="list-item" href="#/lyt/r/${r.id}"><span class="ico">🎧</span>
        <span class="meta"><b>${esc(r.title)}</b><span class="small muted">${PD2.LISTEN_R[r.id].lines.length} sætninger</span></span>${S.listened && S.listened[r.id] ? '<span class="score-badge full">✓</span>' : ""}</a>`).join("")}</div>`).join("") || `<p class="muted">Kommer snart.</p>`}`;
  }
  function listenReadingItem(id) {
    const r = findItem("READING", id);
    const L = PD2.LISTEN_R && PD2.LISTEN_R[id];
    if (!r || !L) { location.hash = "#/lyt-r"; return; }
    const gaps = (r.questions || []).some(q => q.type === "gaps");
    listenPlayer(L, id, `<a class="back" href="#/lyt-r">← Alle læsetekster</a>
      <h1>🎧 ${esc(r.title)}</h1>
      <p class="row"><a class="btn ghost sm" href="#/reading/${r.id}">📖 Gå til opgaven</a>${gaps ? '<span class="small muted">Hullerne er udfyldt med de rigtige ord – løs gerne opgaven først.</span>' : ""}</p>`,
      "Forklaringerne er skrevet af DanskKlar. Teksten er fra prøven.");
  }
  function listenPlayer(L, id, headHtml, footNote) {
    let pr = listenPrefs(), cur = 0, stop = null, playing = false;
    app.innerHTML = `${headHtml}
      <div class="card listen-player">
        <div class="row" style="justify-content:center;gap:8px">
          <button class="btn ghost" id="lPrev" aria-label="Forrige sætning">⏮</button>
          <button class="btn write" id="lPlay">▶ Afspil</button>
          <button class="btn ghost" id="lNext" aria-label="Næste sætning">⏭</button>
        </div>
        <div class="row listen-opts">
          <label class="chip-toggle">🐢 <select id="lSpeed" aria-label="Hastighed">${[[0.5, "Meget langsomt"], [0.65, "Langsomt"], [0.9, "Normalt"]].map(([v, t]) => `<option value="${v}" ${+pr.speed === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          ${[["notes", "📐 Grammatik"], ["trans", "🗣️ Sig oversættelsen"], ["en", "🇬🇧 Vis engelsk"]].map(([k, t]) => `<label class="chip-toggle"><input type="checkbox" data-opt="${k}" ${pr[k] ? "checked" : ""}> ${t}</label>`).join("")}
        </div>
        <div class="small muted" id="lNow" style="text-align:center;min-height:1.4em"></div>
      </div>
      <p class="small muted lhint">Tryk på ➕ ved et ord for at gemme ordet og betydningen i <a href="#/mineord">📒 Mine ord</a>. Med 📝 Gem et ord kan du gemme et andet ord fra sætningen.</p>
      <div class="card listen-text ${pr.en ? "show-en" : ""}" id="lText">${L.lines.map((l, i) => `${l.p && i ? '<div class="lpara"></div>' : ""}<div class="lline ${l.task ? "ltask" : ""}" data-i="${i}">
          <div class="lda" data-keep>${esc(l.da)}</div>
          <div class="len" lang="en">${esc(l.en || "")}</div>
          ${l.note || (l.words && l.words.length) ? `<div class="lnote">${l.note ? `<span lang="en">📐 ${esc(l.note)}</span>` : ""}${(l.words || []).map(([a, b], j) => `<button type="button" class="lword ${nbHas(a) ? "saved" : ""}" data-nb-add="${i}:${j}" title="Gem i Mine ord"><span class="lw-ico" aria-hidden="true">${nbHas(a) ? "✓" : "➕"}</span> <b data-keep>${esc(a)}</b> <span lang="en">= ${esc(b)}</span></button>`).join("")}</div>` : ""}
          <button type="button" class="lsave" data-nb-line="${i}" title="Gem et andet ord fra sætningen">📝 Gem et ord</button>
        </div>`).join("")}</div>
      <p class="small muted">${esc(footNote)} Oplæsningen bruger din browsers stemmer – i Chrome og Edge er der som regel en dansk og en engelsk stemme.</p>`;
    const mark = i => { $$(".lline").forEach(x => x.classList.toggle("on", +x.dataset.i === i)); const el = $(`.lline[data-i="${i}"]`); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); };
    // Each sentence: the Danish sentence slowly, then the grammar explanation and the English translation.
    const queueFor = i => {
      const l = L.lines[i], r = +pr.speed || 0.5, q = [{ text: l.da, lang: "da", rate: r, label: l.task ? "📄 Opgaven" : "🇩🇰 Sætningen" }];
      if (l.task) { if (l.en) q.push({ pause: 400 }, { text: l.en, lang: "en", rate: 0.88, label: "🇬🇧 På engelsk" }); q.push({ pause: 900 }); return q; }
      if (pr.notes && l.note) q.push({ pause: 500 }, { text: l.note, lang: "en", rate: 0.88, label: "📐 Grammatik" });
      if (pr.trans && l.en) q.push({ pause: 400 }, { text: l.en, lang: "en", rate: 0.88, label: "🇬🇧 På engelsk" });
      q.push({ pause: 1200 });
      return q;
    };
    const setBtn = () => { const b = $("#lPlay"); if (b) b.textContent = playing ? "⏸ Pause" : "▶ Afspil"; };
    const halt = () => { if (stop) stop(); stop = null; playing = false; setBtn(); const n = $("#lNow"); if (n) n.textContent = ""; };
    const playFrom = i => {
      halt(); cur = Math.max(0, Math.min(L.lines.length - 1, i)); playing = true; setBtn(); mark(cur);
      stop = speakQueue(queueFor(cur), it => { const n = $("#lNow"); if (n) n.textContent = it.label || ""; }, () => {
        if (!playing) return;
        if (cur < L.lines.length - 1) playFrom(cur + 1);
        else { halt(); S.listened = S.listened || {}; if (!S.listened[id]) { S.listened[id] = true; addXP(10, "lyt"); } save(); toast("Færdig! 🎧"); }
      });
    };
    $("#lPlay").onclick = () => playing ? halt() : playFrom(cur);
    $("#lPrev").onclick = () => playFrom(cur - 1);
    $("#lNext").onclick = () => playFrom(cur + 1);
    $$(".lline").forEach(x => x.onclick = e => { if (e.target.closest(".lword,.lsave") || String(getSelection() || "").trim()) return; playFrom(+x.dataset.i); });
    // 📒 Save the hard words (one tap) or any other word from the sentence in Mine ord.
    $$("[data-nb-add]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      const [i, j] = b.dataset.nbAdd.split(":").map(Number), l = L.lines[i], [da, en] = l.words[j];
      if (nbHas(da)) { toast(`✓ "${da}" er allerede i Mine ord.`); return; }
      nbAdd({ da, en, ex: l.da, exEn: l.en || "" });
      b.classList.add("saved"); $(".lw-ico", b).textContent = "✓";
      toast(`📝 Gemt i Mine ord: ${da}`);
    });
    $$("[data-nb-line]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      const l = L.lines[+b.dataset.nbLine], sel = String(getSelection() || "").trim();
      nbForm(sel && l.da.includes(sel) ? nbClean(sel) : "", -1, l.da, l.en || "");
    });
    $("#lSpeed").onchange = e => { pr.speed = +e.target.value; saveListenPrefs(pr); };
    $$("[data-opt]").forEach(c => c.onchange = () => { pr[c.dataset.opt] = c.checked; saveListenPrefs(pr); $("#lText").classList.toggle("show-en", pr.en); });
    mark(0);
    // Stop speaking when the user leaves the page.
    const leave = () => { halt(); window.removeEventListener("hashchange", leave); };
    window.addEventListener("hashchange", leave);
  }

  // ---------- 🧭 PD3-guide (strategies + word lists, data in js/pd3-guide.js) ----------
  function pd3GuidePage() {
    const G = PD2.PD3_GUIDE;
    if (!G) { location.hash = "#/"; return; }
    const tbl = (rows, cols) => `<div class="table-wrap"><table class="simple guide-tbl"><tr>${cols.map(c => `<th>${c}</th>`).join("")}</tr>
      ${rows.map(r => `<tr>${r.map((c, i) => `<td${i === 0 ? ' class="da"' : i === 1 ? ' lang="en"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
    const sec = (id, title, body, open) => `<details class="card guide-sec" id="g-${id}"${open ? " open" : ""}><summary><h2>${title}</h2></summary>${body}</details>`;
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>🧭 PD3-guide</h1>
      <p class="muted">Strategier til alle dele af Prøve i Dansk 3 – og ordlister med bindeord, forbinderord og faste vendinger til argumentation. Forklaringerne er på engelsk, eksemplerne på dansk.</p>
      <div class="row guide-jump">${G.sections.map(x => `<a class="btn ghost sm" href="#/pd3guide" data-jump="g-${x.id}">${x.icon} ${esc(x.title.split(" – ")[0])}</a>`).join("")}
        <a class="btn ghost sm" href="#/pd3guide" data-jump="g-words">📚 Ordlister</a></div>
      ${sec("overview", "📋 Prøven kort", `<ul lang="en">${G.overview.map(t => `<li>${esc(t)}</li>`).join("")}</ul>`, true)}
      ${G.sections.map(x => sec(x.id, `${x.icon} ${esc(x.title)}`, x.parts.map(pt => `<h3 lang="en">${esc(pt.h)}</h3><ul lang="en">${pt.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul>`).join(""))).join("")}
      ${G.templates && G.templates.length ? sec("templates", "🧱 Skabeloner", G.templates.map(t => `<h3>${esc(t.h)}</h3><p class="guide-da">${esc(t.da)}</p>`).join("")) : ""}
      ${G.examples && G.examples.length ? sec("examples", "📝 Eksempler på punkt 3", G.examples.map(t => `<h3>${esc(t.h)}</h3><div class="model">${modelHtml(t.da)}</div>`).join("")) : ""}
      <div id="g-words"></div>
      ${sec("conj", "🔗 Konjunktioner (bindeord)", tbl(G.conjunctions, ["Dansk", "English", "Eksempel"]))}
      ${sec("conn", "➡️ Forbinderord", `<p class="small muted" lang="en">Remember inversion: when a connector starts the sentence, the verb comes before the subject (Desuden <b>er</b> det billigt).</p>` + tbl(G.connectors, ["Dansk", "English", "Eksempel"]))}
      ${sec("phr", "💬 Faste vendinger til argumentation", tbl(G.phrases, ["Dansk", "English"]))}
      ${sec("vocab", `📚 Svære ord (${G.vocab.length})`, tbl(G.vocab, ["Dansk", "English"]))}
      <p class="small muted">Skrevet af DanskKlar med idéer fra en guide, som kursister har delt. Tjek altid de officielle regler for prøven.</p>`;
    $$("[data-jump]").forEach(a => a.onclick = e => {
      e.preventDefault();
      const t = document.getElementById(a.dataset.jump);
      if (t) { if (t.tagName === "DETAILS") t.open = true; t.scrollIntoView({ behavior: "smooth", block: "start" }); }
    });
  }

  // ---------- 📗 FVU-dansk trin 1–4 (sample tasks in js/fvu.js) ----------
  function fvuPage(trin) {
    S.fvu = S.fvu || {};
    const soon = `<div class="card soon-note"><b>🚧 Flere opgaver kommer snart</b><p class="small muted" style="margin:4px 0 0">Det her er eksempelopgaver, som DanskKlar selv har lavet i samme stil som FVU-prøverne – ikke officielle prøveopgaver. Vi opdaterer med flere tekster og opgaver til hvert trin.</p></div>`;
    if (!trin) {
      app.innerHTML = `<a class="back" href="#/start">← Vælg prøve</a>
        <h1>📗 FVU-dansk trin 1–4</h1>
        <p class="muted">FVU-dansk (forberedende voksenundervisning) har fire trin. Trin 1 er det letteste, og trin 4 det sværeste. Hvert sæt har en tekst med spørgsmål og nogle opgaver i stavning og sprog.</p>
        ${soon}
        <div class="grid grid-2" style="margin-top:16px">${PD2.FVU.map(t => {
          const r = S.fvu[t.trin], total = t.qs.length + t.lang.length;
          return `<a class="card fvu-card" href="#/fvu/${t.trin}">
            <span class="fvu-trin">Trin ${t.trin}</span>
            <b>${esc(t.texts[0].title)}</b>
            <span class="small muted">${esc(t.level)}</span>
            <span class="bar"><i style="width:${r ? r.best / total * 100 : 0}%"></i></span>
            <span class="small muted">${r ? `Bedste resultat: ${r.best}/${total}` : `${total} spørgsmål`}</span></a>`;
        }).join("")}</div>`;
      return;
    }
    const t = PD2.FVU.find(x => x.trin === +trin);
    if (!t) { location.hash = "#/fvu"; return; }
    const all = t.qs.concat(t.lang);
    const qHtml = (list, off) => list.map((q, i) => `<div class="q" data-q="${off + i}">
        <div class="qtext"><span class="num">${off + i + 1}</span>${esc(q.q)}</div>
        <div class="choices">${q.o.map((o, j) => `<button type="button" class="choice" data-o="${j}"><span class="key">${"ABC"[j]}</span><span>${esc(o)}</span></button>`).join("")}</div>
        <div class="why" hidden><b>Derfor:</b> ${esc(q.why)}</div></div>`).join("");
    app.innerHTML = `<a class="back" href="#/fvu">← Alle trin</a>
      <h1>📗 FVU-dansk trin ${t.trin}</h1>
      <p class="muted"><span>${esc(t.level)}</span> · <span>Læs teksten, og vælg det rigtige svar.</span></p>
      <div class="grid grid-2 fvu-grid">
        <div class="card">${t.texts.map(x => `<h2>${esc(x.title)}</h2><div class="text fvu-text">${x.body.split("\n\n").map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</div>`).join("")}</div>
        <div class="card"><h2>📖 Læsning</h2>${qHtml(t.qs, 0)}
          <h2 style="margin-top:18px">✏️ Stavning og sprog</h2>${qHtml(t.lang, t.qs.length)}
          <div class="row" style="margin-top:14px"><button class="btn write" id="fvuCheck">Tjek svar</button><span id="fvuRes" class="score-badge" hidden></span></div>
        </div>
      </div>
      ${soon}
      <div class="row" style="margin-top:12px">${t.trin > 1 ? `<a class="btn ghost sm" href="#/fvu/${t.trin - 1}">← Trin ${t.trin - 1}</a>` : ""}<span class="spacer"></span>${t.trin < PD2.FVU.length ? `<a class="btn ghost sm" href="#/fvu/${t.trin + 1}">Trin ${t.trin + 1} →</a>` : ""}</div>`;
    const pick = {};
    let checked = false;
    $$(".fvu-grid .q").forEach(qe => qe.querySelectorAll(".choice").forEach(b => b.onclick = () => {
      if (checked) return;
      qe.querySelectorAll(".choice").forEach(x => x.classList.toggle("sel", x === b));
      pick[qe.dataset.q] = +b.dataset.o;
    }));
    $("#fvuCheck").onclick = () => {
      if (checked) { fvuPage(trin); return; }
      if (Object.keys(pick).length < all.length && !confirm("Du har ikke svaret på alle spørgsmål. Vil du tjekke alligevel?")) return;
      checked = true;
      let score = 0;
      $$(".fvu-grid .q").forEach(qe => {
        const i = +qe.dataset.q, q = all[i];
        qe.querySelectorAll(".choice").forEach(x => {
          const o = +x.dataset.o;
          x.classList.remove("sel");
          if (o === q.a) x.classList.add("ok"); else if (o === pick[i]) x.classList.add("bad");
        });
        if (pick[i] === q.a) score++;
        qe.querySelector(".why").hidden = false;
      });
      const prev = S.fvu[t.trin];
      if (!prev || score > prev.best) S.fvu[t.trin] = { best: score };
      save();
      addXP(score * 2, `FVU trin ${t.trin}`);
      const res = $("#fvuRes"); res.hidden = false; res.textContent = `${score}/${all.length} rigtige`;
      $("#fvuCheck").textContent = "Prøv igen";
    };
  }

  // ---------- 📰 Dagens nyheder ----------
  // news.json is refreshed a few times a day by .github/workflows/news.yml (DR's public RSS feed,
  // English by machine translation). The visitor's browser only loads the file from this site.
  let NEWS = null, newsAt = 0;
  function loadNews() {
    if (NEWS && Date.now() - newsAt < 30 * 60000) return Promise.resolve(NEWS);
    return fetch("news.json?h=" + Math.floor(Date.now() / 36e5), { cache: "no-cache" })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(d => { NEWS = d && Array.isArray(d.items) ? d : { items: [] }; newsAt = Date.now(); return NEWS; });
  }
  const newsEnOn = () => { try { return localStorage.getItem("dk-news-en") === "1"; } catch (e) { return false; } };
  function newsAgo(iso) {
    if (!iso) return "";
    const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (min < 60) return min <= 1 ? "lige nu" : `for ${min} min. siden`;
    const h = Math.round(min / 60);
    if (h < 24) return h === 1 ? "for 1 time siden" : `for ${h} timer siden`;
    return h < 48 ? "i går" : new Date(iso).toLocaleDateString("da-DK", { day: "numeric", month: "long" });
  }
  function fillNewsBanner() {
    loadNews().then(d => {
      const b = $("#newsBanner"), top = d.items[0];
      if (!b || !top) return;
      b.innerHTML = `<span class="pb-ico">📰</span><span class="pb-meta"><b>Dagens nyheder</b>
        <span class="small muted news-top" data-keep>${esc(top.da.title)}</span></span><span class="pill">${d.items.length}</span>`;
      b.hidden = false;
    }).catch(() => { /* no news yet: keep the banner hidden */ });
  }
  function newsPage() {
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>📰 Dagens nyheder</h1>
      <p class="muted">Korte nyheder på dansk fra DR. Læs dem højt, og peg på et ord for at se, hvad det betyder.</p>
      <div id="newsBox"><div class="card"><p class="muted">Henter nyheder …</p></div></div>`;
    loadNews().then(d => {
      const box = $("#newsBox"); if (!box) return;
      if (!d.items.length) { box.innerHTML = `<div class="card"><p>Der er ingen nyheder lige nu. Prøv igen senere.</p></div>`; return; }
      const en = newsEnOn(), upd = d.updated ? new Date(d.updated) : null;
      box.innerHTML = `<div class="row news-tools">
          <button class="btn ghost sm" id="newsEn" aria-pressed="${en}">🇬🇧 ${en ? "Skjul engelsk" : "Vis engelsk"}</button>
          ${upd ? `<span class="small muted">Opdateret ${upd.toLocaleDateString("da-DK", { day: "numeric", month: "long" })} kl. ${upd.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })}</span>` : ""}
        </div>
        <div class="news-list ${en ? "show-en" : ""}">${d.items.map((it, i) => `<article class="card news-item">
          <div class="small muted">${esc(it.source || "DR")}${it.date ? " · " + esc(newsAgo(it.date)) : ""}</div>
          <h3 data-keep>${esc(it.da.title)}</h3>
          ${it.da.desc ? `<p data-keep>${esc(it.da.desc)}</p>` : ""}
          <div class="news-en" lang="en">${it.en ? `<b>${esc(it.en.title)}</b>${it.en.desc ? `<br>${esc(it.en.desc)}` : ""}` : `<i>English translation not available yet.</i>`}</div>
          <div class="row"><button class="btn ghost sm" data-news-say="${i}">🔊 Læs op</button>
            <a class="btn ghost sm" href="${esc(it.link)}" target="_blank" rel="noopener">Læs hele artiklen ↗</a></div>
        </article>`).join("")}</div>
        <p class="small muted">Nyhederne kommer fra de offentlige RSS-feeds hos DR (dr.dk) og evt. TV 2, og rettighederne tilhører dem. DanskKlar viser kun overskriften og en kort tekst og linker til hele artikler. Den engelske tekst er maskinoversat og kan indeholde fejl.</p>`;
      $("#newsEn").onclick = () => {
        const on = !newsEnOn();
        try { localStorage.setItem("dk-news-en", on ? "1" : "0"); } catch (e) { /* ignore */ }
        $(".news-list").classList.toggle("show-en", on);
        $("#newsEn").setAttribute("aria-pressed", on);
        $("#newsEn").textContent = "🇬🇧 " + (on ? "Skjul engelsk" : "Vis engelsk");
      };
      $$("[data-news-say]").forEach(b => b.onclick = () => {
        const it = d.items[+b.dataset.newsSay];
        if (!speak(it.da.title + ". " + (it.da.desc || ""))) toast("Din browser kan ikke læse op.");
      });
    }).catch(() => {
      const box = $("#newsBox");
      if (box) box.innerHTML = `<div class="card"><p>Nyhederne kunne ikke hentes. Tjek din internetforbindelse og prøv igen.</p></div>`;
    });
  }

  // ---------- Dagens repetition (spaced repetition) ----------
  // Cards come from: words you starred/got wrong, verb forms you missed, and your reading/grammar mistakes.
  // Each card has a box 1-5; a right answer moves it up (seen again after 1, 3, 7, 14, 30 days), a wrong one back to box 1.
  const SRS_DAYS = [0, 1, 3, 7, 14, 30];
  const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  function srs() { S.srs = S.srs || { items: {}, newIdx: 150, done: {} }; return S.srs; }
  function srsAdd(key, data) {
    const s = srs();
    if (!s.items[key]) s.items[key] = Object.assign({ box: 1, due: today() }, data);
    else { s.items[key].box = 1; s.items[key].due = today(); }
  }
  // Collect cards from the rest of the app (cheap; run when the review opens).
  function srsSync() {
    Object.keys(S.vocab.h || {}).forEach(w => { if (!srs().items["w:" + w]) srsAdd("w:" + w, { t: "w", w }); });
    Object.entries(S.mistakes.reading || {}).forEach(([id, m]) => (m.items || []).forEach(it => { const k = `r:${id}:${it.q}`; if (!srs().items[k]) srsAdd(k, { t: "r", id, q: it.q, a: it.a }); }));
    Object.entries(S.mistakes.grammar || {}).forEach(([id, m]) => (m.items || []).forEach(it => { const k = `g:${id}:${it.q}`; if (!srs().items[k]) srsAdd(k, { t: "g", id, q: it.q, a: it.a }); }));
  }
  const srsDue = () => Object.entries(srs().items).filter(([, c]) => c.due <= today()).map(([k, c]) => Object.assign({ k }, c));
  const srsDueCount = () => { srsSync(); return srsDue().length; };
  const enOf = w => { const f = freqMap().get(w.toLowerCase()); return f ? f.en : (PD2.translate && PD2.translate(w)) || ""; };

  function reviewPage() {
    srsSync();
    const s = srs(), SIZE = 20;
    let cards = shuffle(srsDue()).slice(0, SIZE);
    // Top up with new words from the frequency list so there is always something to learn.
    const NEW = Math.max(0, 8 - cards.length), F = PD2.FREQ || [];
    for (let i = 0; i < NEW && s.newIdx < F.length; i++, s.newIdx++) {
      const w = F[s.newIdx][0];
      if (/\s/.test(w) || s.items["w:" + w]) { i--; continue; }
      srsAdd("w:" + w, { t: "w", w, fresh: true }); cards.push(Object.assign({ k: "w:" + w }, s.items["w:" + w]));
    }
    save();
    let n = 0, right = 0;
    const again = [];
    if (!cards.length) {
      app.innerHTML = `<a class="back" href="#/">← Forside</a><h1>🔁 Dagens repetition</h1><div class="card stage"><div class="word-big">✅</div><p>Du er færdig for i dag! Kom igen i morgen.</p><a class="btn write" href="#/">Til forsiden</a></div>`;
      return;
    }
    function grade(c, ok) {
      const it = s.items[c.k]; if (!it) return;
      delete it.fresh;
      if (ok) { it.box = Math.min(5, (it.box || 1) + 1); it.due = addDays(today(), SRS_DAYS[it.box]); right++; }
      else { it.box = 1; it.due = addDays(today(), 1); if (!c.again) again.push(Object.assign({}, c, { again: true })); }
      save();
    }
    function show() {
      if (n >= cards.length && again.length) cards = cards.concat(again.splice(0));
      if (n >= cards.length) return finish();
      const c = cards[n], total = cards.length;
      let body = "";
      const head = `<a class="back" href="#/">← Forside</a><h1>🔁 Dagens repetition</h1>
        <div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="pill">${n + 1}/${total}</span><span class="pill">✅ ${right}</span></div>`;
      if (c.t === "w") {
        const en = enOf(c.w) || "?";
        const pool = (PD2.FREQ || []).filter(x => x[1] !== en);
        const opts = shuffle([en, ...shuffle(pool).slice(0, 3).map(x => x[1])]);
        body = `<div class="card stage">${c.fresh ? `<span class="tag">Nyt ord</span>` : `<span class="tag">Ord · boks ${c.box}</span>`}
          <div class="word-big no-tr">${esc(c.w)}</div><button class="btn ghost sm" id="rsay">🔊 Hør</button>
          <p>Hvad betyder ordet?</p><div class="answers" lang="en">${opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div><div id="rfb" class="quiz-after"></div></div>`;
        app.innerHTML = head + body;
        $("#rsay").onclick = () => speak(c.w); speak(c.w);
        let locked = false;
        $$(".choice").forEach(b => b.onclick = () => {
          if (locked) return; locked = true;
          const ok = b.dataset.o === en; b.classList.add(ok ? "ok" : "bad");
          if (!ok) $$(".choice").find(x => x.dataset.o === en).classList.add("ok");
          grade(c, ok); next(ok, `<b class="no-tr">${esc(c.w)}</b> = <span lang="en">${esc(en)}</span>`);
        });
      } else if (c.t === "v") {
        body = `<div class="card stage"><span class="tag">Verbum · boks ${c.box}</span>
          <div class="word-big no-tr">at ${esc(c.inf)}</div><p>Skriv <b>${esc(c.name)}</b></p>
          <input class="short" id="rin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Skriv svaret …">
          <div class="row" style="justify-content:center;margin-top:10px"><button class="btn write" id="rchk">Tjek</button></div><div id="rfb" class="quiz-after"></div></div>`;
        app.innerHTML = head + body;
        const inp = $("#rin"); inp.focus();
        const chk = () => {
          if ($("#rchk").disabled) return; $("#rchk").disabled = true; inp.disabled = true;
          const v = norm(inp.value), ok = [c.a, c.a.replace(/^(har|er|har\/er)\s+/, "")].some(a => norm(a) === v);
          inp.classList.add(ok ? "ok" : "bad"); grade(c, ok); next(ok, `<b class="no-tr">${esc(c.inf)} → ${esc(c.a)}</b>`); speak(c.a);
        };
        $("#rchk").onclick = chk; inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); chk(); } };
      } else {
        // Reading/grammar mistake: recall the answer, then rate yourself.
        const src = c.t === "r" ? (findAny("READING", c.id) || {}).title : ((PD2.GRAMMAR || []).find(g => g.id === c.id) || {}).title;
        body = `<div class="card stage"><span class="tag">${c.t === "r" ? "📖 Fejl i læsning" : "📐 Fejl i grammatik"} · boks ${c.box}</span>
          <p class="small muted">${esc(src || "")}</p><p style="font-weight:800;font-size:1.1rem" class="no-tr">${esc(c.q)}</p>
          <p class="muted">Tænk på svaret – tryk så for at se det.</p>
          <button class="btn write" id="rshow">Vis svaret</button><div id="rfb" class="quiz-after"></div></div>`;
        app.innerHTML = head + body;
        $("#rshow").onclick = () => {
          $("#rshow").remove();
          $("#rfb").innerHTML = `<p>Svar: <b class="no-tr">${esc(c.a)}</b></p><p class="small muted">Vidste du det?</p>
            <div class="row" style="justify-content:center"><button class="btn write" id="rgood">✅ Ja</button><button class="btn ghost" id="rbad">❌ Nej</button></div>`;
          $("#rgood").onclick = () => { grade(c, true); n++; show(); };
          $("#rbad").onclick = () => { grade(c, false); n++; show(); };
        };
      }
    }
    function next(ok, info) {
      $("#rfb").innerHTML = `<p>${ok ? "✅ Rigtigt!" : "❌ Ikke helt."} ${info}</p><button class="btn write" id="rnext">Næste →</button>`;
      $("#rnext").focus(); $("#rnext").onclick = () => { n++; show(); };
    }
    function finish() {
      s.done[today()] = (s.done[today()] || 0) + n;
      bump("vocab"); addXP(right * 2 + 10, "dagens repetition"); save();
      const left = srsDue().length;
      confetti();
      app.innerHTML = `<a class="back" href="#/">← Forside</a><h1>🔁 Dagens repetition</h1>
        <div class="card stage"><div class="word-big">${right}/${n}</div><p style="font-weight:800">Godt arbejde! 💪</p>
          <p class="muted">${left ? `Der er ${left} kort mere klar.` : "Du er færdig for i dag. Kom igen i morgen – så kommer de næste ord og dine fejl igen på det rigtige tidspunkt."}</p>
          <div class="row" style="justify-content:center">${left ? `<button class="btn write" id="rmore">Fortsæt</button>` : ""}<a class="btn ghost" href="#/">Til forsiden</a></div></div>`;
      if (left) $("#rmore").onclick = reviewPage;
    }
    show();
  }

  // ---------- Gem og hent fremskridt (backup) ----------
  function backupPage() {
    app.innerHTML = `<a class="back" href="#/">← Forside</a><h1>💾 Gem og hent dit fremskridt</h1>
      <p class="muted">Dit fremskridt gemmes i denne browser. Gem det som en fil, så kan du hente det på en anden telefon eller computer – uden login.</p>
      ${FB ? `<a class="card plan-banner" href="#/konto"><span class="pb-ico">☁️</span><span class="pb-meta"><b>Nemmere: log ind og synkroniser</b><span class="small muted">${cloud.user ? "Du er logget ind – dit fremskridt synkroniseres automatisk." : "Valgfrit. Så følger dit fremskridt og Mine ord med på alle dine enheder."}</span></span></a>` : ""}
      <div class="card"><h2>1. Gem en fil</h2><p>Filen indeholder dine point, svar, kladder, fejl, Mine ord og indstillinger.</p>
        <div class="row"><button class="btn write" id="bdl">💾 Download min fil</button>${navigator.canShare ? `<button class="btn ghost" id="bshare">📤 Del filen</button>` : ""}</div>
        <p class="small muted" style="margin:8px 0 0">Send filen til dig selv (e-mail, WhatsApp, iCloud Drive, Google Drive …), og hent den på den anden enhed.</p></div>
      <div class="card" style="margin-top:14px"><h2>2. Hent en fil</h2><p>Vælg en fil, du har gemt før. Du kan <b>flette</b> den med det, der allerede er her (intet går tabt), eller <b>erstatte</b> alt.</p>
        <input type="file" id="bfile" accept="application/json,.json">
        <p class="small" id="bmsg" role="status"></p></div>`;
    const backupBlob = () => new Blob([JSON.stringify({ app: "DanskKlar", version: APP_VERSION, saved: new Date().toISOString(), data: S }, null, 1)], { type: "application/json" });
    if ($("#bshare")) $("#bshare").onclick = async () => {
      const f = new File([backupBlob()], `danskklar-fremskridt-${today()}.json`, { type: "application/json" });
      try {
        if (navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: "DanskKlar – mit fremskridt" });
        else $("#bdl").click();
      } catch (e) { if (e && e.name !== "AbortError") $("#bdl").click(); }
    };
    $("#bdl").onclick = () => {
      const blob = backupBlob();
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `danskklar-fremskridt-${today()}.json`;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast("💾 Filen er gemt");
    };
    $("#bfile").onchange = async e => {
      const f = e.target.files[0], msg = $("#bmsg");
      if (!f) return;
      try {
        const j = JSON.parse(await f.text()), d = j && j.app === "DanskKlar" ? j.data : null;
        if (!d || typeof d !== "object" || typeof d.xp !== "number" || !d.reading) throw new Error("bad");
        msg.innerHTML = `Filen er fra ${esc((j.saved || "").slice(0, 10))} med ${d.xp} XP og ${(d.notebook || []).length} ord i Mine ord.
          <span class="row" style="margin-top:8px"><button class="btn write sm" id="bmerge">🔀 Flet med det, der er her (anbefalet)</button><button class="btn ghost sm" id="bok">Erstat alt</button></span>`;
        $("#bmerge").onclick = () => { S = fixState(mergeState(S, d)); save(); location.hash = "#/"; location.reload(); };
        $("#bok").onclick = () => { if (!confirm("Erstat alt dit fremskridt i denne browser med filen?")) return; S = fixState(d); save(); location.hash = "#/"; location.reload(); };
      } catch (err) { msg.textContent = "Filen kunne ikke læses. Vælg en fil, du har gemt fra DanskKlar."; }
    };
  }

  // ---------- Help (English overview of all features) ----------
  const HELP = [
    ["Getting started", [
      ["🎯", "Choose your exam", "Pick PD1, PD2 or PD3 at the top. Reading, writing, speaking and the mock exam follow the exam you choose. You can switch at any time.", "#/start"],
      ["🇬🇧", "Hover translation", "Point at (or double-click / tap) any Danish word to see it in English. Use the 🇬🇧 button at the top to turn it on or off.", ""],
      ["⚙️", "Settings", "Top right: change the theme (the colour changes automatically every day; a colour you pick lasts for the day, while Mørk, Midnat and Høj kontrast stay until you change them), text size and a reading-friendly font, and find help, feedback and more. The ☕ Støt button next to it opens Ko-fi.", ""],
      ["🌐", "English interface", "Settings ⚙️ → Sprog / Language → English shows menus, buttons and explanations in English. Exam texts, tasks and model answers always stay in Danish.", ""],
      ["⭐", "XP, streak and badges", "You earn XP for everything you practise. Practise every day to keep your 🔥 streak and unlock badges on the home page.", "#/"],
      ["📱", "Install as an app", "On your phone, use \"Add to Home Screen\" (or the install button on the home page). The app also works offline.", "#/"]
    ]],
    ["Reading – 📖 Læsning", [
      ["🏛️", "Real past exams", "PD2 has 23 numbered sets (Sæt 1–23) from real exams, plus practice sets for PD1, PD2 and PD3. Start the exam timer if you want real exam conditions.", "#/reading"],
      ["🇬🇧", "EN buttons", "Each reading task has an EN button that shows the instruction, the text and the questions in English.", "#/reading"],
      ["💡", "Explanations (Derfor)", "After \"Tjek svar\", every answer shows why it is correct, with the words from the text that prove it – in Danish and English.", "#/reading"],
      ["📈", "Important words", "Each text lists the words from the 3000 most frequent Danish words that appear in it, with English and audio.", "#/reading"]
    ]],
    ["Writing – ✍️ Skrivning", [
      ["📝", "Real exam tasks", "Write the real writing tasks with a word counter and timer. Your draft is saved automatically.", "#/writing"],
      ["🔍", "Grammar check", "The coach underlines typical mistakes as you type: word order after fordi/hvis/når, the place of ikke, inversion, en/et and more – with the correction.", "#/writing"],
      ["👀", "Model answers", "See a model answer, with an English translation (side by side or EN pop-up).", "#/writing"],
      ["🧠", "Templates", "Fixed openings and endings for e-mails, complaints, applications, invitations and more – learn them by heart.", "#/writing/skabeloner"],
      ["📋", "Self-assessment", "Rate your text with the examiners' criteria and get an estimated grade.", "#/writing"]
    ]],
    ["Speaking – 🗣️ Tale", [
      ["🎤", "Presentation and picture tasks", "Practise the oral exam with real topics and pictures, the examiner's questions, a timer and recording of yourself.", "#/speaking"],
      ["🎬", "Oral exam simulation", "Go through a whole oral exam step by step.", "#/speaking/sim"],
      ["🗣️", "Speech check", "After a speaking exercise you see your words per minute, filler words (øh), linking words and possible grammar mistakes in what you said (Chrome/Edge).", "#/speaking"],
      ["🎙️", "Pronunciation – Sig det efter", "Hear a sentence, say it, and see which words the app understood.", "#/games/repeat"]
    ]],
    ["Exam preparation", [
      ["📝", "Mock exam", "Take a full written exam (PD1, PD2 or PD3) with time limits and get an estimated grade.", "#/exam"],
      ["📅", "Study plan", "Set your exam date and get a small plan for every day.", "#/plan"],
      ["🔁", "Daily review", "Spaced repetition of your mistakes, hard words, verb forms and new words – each card comes back at the right time.", "#/review"],
      ["❌", "My mistakes", "All your wrong answers in one place, so you can practise them again.", "#/mistakes"],
      ["📊", "My progress", "XP per day, your strong and weak reading task types, which exam sets you have done, and your review cards.", "#/progress"],
      ["🧭", "PD3 guide", "For PD3: strategies for reading, writing and the oral exam, writing templates, and word lists (conjunctions, connectors, phrases for arguing, hard words). Shown on the home page when PD3 is selected.", "#/pd3guide"],
      ["📗", "FVU-dansk trin 1–4", "Sample reading and spelling tasks for the four FVU-dansk levels (trin 1 easiest, trin 4 hardest), with answers explained. These are DanskKlar's own practice tasks, not official tests – more are coming soon. It is separate from PD1–PD3: choose it on the start screen (🔁 Skift prøve).", "#/fvu"],
      ["🔢", "Numbers and time", "Hear the Danish numbers 1-100 (with the tricky 50-90), clock times (halv to = 1:30, kvart i tre = 2:45) and durations (halvanden time = 1½ hours), plus a listening quiz. On the home page and under Ordlister.", "#/tal"],
      ["📰", "Today's news", "Short Danish news headlines from DR, updated a few times a day. Tap 🇬🇧 Vis engelsk for an English translation, 🔊 to hear it read aloud, and point at any word for its meaning. Find it on the home page or in ⚙️ Settings.", "#/news"],
      ["⏰", "Daily reminder", "Settings ⚙️ → Daily reminder adds a 15-minute practice reminder at 19:00 to your phone's calendar.", ""]
    ]],
    ["Grammar and words", [
      ["📐", "Grammar lessons", "Short beginner lessons on sentence building, inversion, questions, conjunctions, nouns, adjectives and verbs – with colour-coded examples.", "#/grammar"],
      ["🏋️", "Practice bank", "Endless new exercises: build sentences, place ikke, choose conjunctions and inflect words.", "#/grammar"],
      ["🔎", "Dictionary", "Danish ⇄ English dictionary with audio. Star words to practise them.", "#/ordbog"],
      ["📚", "Word lists", "500 verbs with all forms, 250 adjectives and the 3000 most frequent words – with English, audio, quizzes and links to the reading texts.", "#/ordlister"]
    ]],
    ["Games – 🎮 Spil", [
      ["📚", "Word trainer", "Learn thousands of words: choose the English meaning. Words you find hard come back.", "#/games/vocab"],
      ["👂", "Listening", "\"Lyt og vælg\" (hear a word and choose) and \"Lyt og skriv\" (dictation).", "#/games/listen"],
      ["⏱️", "Verb games", "\"Bøj verbet\", \"Bøj verbet på tid\" (60 seconds) and \"Find parret\" (match the verb with its past tense).", "#/games/verbrace"],
      ["🎯", "More games", "En eller et?, Byg sætningen, Ordle, Vendespil, Ordjagt and Talemåder.", "#/games"]
    ]],
    ["Your data and contact", [
      ["💾", "Save / load progress", "Your progress is stored only in this browser. Download it as a file and load it on a new phone or computer – no login needed.", "#/backup"],
      ["⭐", "Feedback and rating", "Found a mistake or have an idea? Rate the app and send us a message.", "#/feedback"],
      ["📤", "Share", "Send DanskKlar to a friend who is preparing for the exam.", "#/about"],
      ["⚖️", "Privacy and terms", "No cookies, no tracking, no ads. Read the privacy policy, terms and copyright.", "#/legal"]
    ]]
  ];
  function helpPage() {
    app.innerHTML = `<div lang="en">
      <a class="back" href="#/">← Home</a>
      <h1>❓ Help – what can DanskKlar do?</h1>
      <p class="muted">DanskKlar is a free app for practising the Danish language exams Prøve i Dansk 1, 2 and 3. Here is everything it can do. Tap a feature to open it.</p>
      <div class="chips help-toc">${HELP.map(([h], i) => `<a class="chip" href="#/help" data-hj="h${i}">${esc(h)}</a>`).join("")}</div>
      ${HELP.map(([h, items], i) => `<h2 id="h${i}" class="help-h">${esc(h)}</h2>
        <div class="grid grid-2 help-grid">${items.map(([ico, t, d, href]) => `<${href ? `a href="${href}"` : "div"} class="card help-item">
          <span class="help-ico">${ico}</span><span><b>${esc(t)}</b><span class="small muted">${esc(d)}</span></span></${href ? "a" : "div"}>`).join("")}</div>`).join("")}
      <div class="card" style="margin-top:20px"><b>Still stuck?</b> <span class="muted">Write to us with the <a href="#/feedback">feedback form</a> – in English or Danish.</span></div>
    </div>`;
    $$("[data-hj]").forEach(a => a.onclick = e => { e.preventDefault(); const t = document.getElementById(a.dataset.hj); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); });
  }

  // ---------- Tema (look and feel) ----------
  const THEMES = [
    ["daily", "Ny farve hver dag", "Standard · skifter automatisk hver dag", ["#2563eb", "#c8102e", "#15803d", "#7c3aed"]],
    ["nordic", "Nordisk blå", "Lys og rolig · følger telefonens mørke tilstand", ["#f5f8fc", "#ffffff", "#2563eb", "#38bdf8"]],
    ["red", "Dansk rød", "Den klassiske danske røde", ["#fbf7f2", "#ffffff", "#c8102e", "#e2475f"]],
    ["green", "Skovgrøn", "Frisk og naturlig", ["#f3f8f3", "#ffffff", "#15803d", "#34b46c"]],
    ["lavender", "Lavendel", "Blød og venlig lilla", ["#f7f5fc", "#ffffff", "#7c3aed", "#a78bfa"]],
    ["ocean", "Hav", "Roligt turkis som Vesterhavet", ["#f2f9f8", "#ffffff", "#0f766e", "#2dd4bf"]],
    ["sunset", "Solnedgang", "Varm orange og rav", ["#fdf8f3", "#ffffff", "#c2410c", "#f59e0b"]],
    ["rose", "Rosa", "Lys og blød pink", ["#fdf6f9", "#ffffff", "#be185d", "#f472b6"]],
    ["paper", "Papir", "Varme papirfarver – rart til lange tekster", ["#f6f0e4", "#fffaf0", "#8a5a2b", "#c08a4f"]],
    ["contrast", "Høj kontrast", "Sort på hvidt med tydelige kanter – nemmere at læse", ["#ffffff", "#000000", "#0033a0", "#6b6b6b"]],
    ["dark", "Mørk", "Behageligt om aftenen", ["#15131a", "#1f1c25", "#2563eb", "#7aa2ff"]],
    ["midnight", "Midnat", "Mørk natteblå", ["#0b1324", "#15203a", "#3b82f6", "#38bdf8"]]
  ];
  const THEME_MAP = { nordic: ["nordic", ""], red: ["red", "light"], green: ["green", "light"], lavender: ["lavender", "light"], ocean: ["ocean", "light"], sunset: ["sunset", "light"], rose: ["rose", "light"], paper: ["paper", "light"], contrast: ["contrast", "light"], dark: ["nordic", "dark"], midnight: ["midnight", "dark"] };
  // 🎲 "daily" (the default) cycles through the light themes, one per day, and follows the phone's dark mode.
  const DAILY_SKINS = ["nordic", "red", "green", "lavender", "ocean", "sunset", "rose", "paper"];
  const themeDay = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
  const todaysSkin = () => DAILY_SKINS[themeDay() % DAILY_SKINS.length];
  // The colour changes by itself every day. A colour picked by hand is saved as "red@<day>" and only
  // lasts that day; Mørk, Midnat and Høj kontrast are comfort/readability choices and stay until changed.
  const KEEP_THEMES = ["dark", "midnight", "contrast"];
  const curTheme = () => {
    try {
      const [t, d] = (localStorage.getItem("dk-theme3") || "daily").split("@");
      return d && +d !== themeDay() ? "daily" : t;
    } catch (e) { return "daily"; }
  };
  function applyTheme(t, save) {
    const daily = t === "daily", r = document.documentElement;
    const m = daily ? [todaysSkin(), ""] : THEME_MAP[t] || THEME_MAP.nordic;
    r.setAttribute("data-skin", m[0]);
    if (m[1]) r.setAttribute("data-theme", m[1]); else r.removeAttribute("data-theme");
    if (save) try { localStorage.setItem("dk-theme3", daily || KEEP_THEMES.includes(t) ? t : `${t}@${themeDay()}`); } catch (e) { /* ignore */ }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = (THEMES.find(x => x[0] === (daily ? m[0] : t)) || THEMES[1])[3][m[1] === "dark" ? 0 : 2];
  }
  function themePicker() {
    const cur = curTheme();
    openEnPop("🎨 Vælg tema", `<p class="small muted" style="margin-top:-4px">Farven skifter automatisk hver dag. Vælger du en farve, gælder den resten af dagen. Mørk, Midnat og Høj kontrast bliver, til du skifter.</p>
      <div class="theme-grid">${THEMES.map(([id, name, desc, c]) => `<button class="theme-opt ${id === cur ? "on" : ""}" data-theme-set="${id}">
        <span class="theme-swatch">${c.map(x => `<i style="background:${x}"></i>`).join("")}</span>
        <b>${esc(name)}</b><span class="small muted">${esc(desc)}</span></button>`).join("")}</div>`, true);
    $$("[data-theme-set]").forEach(b => b.onclick = () => {
      applyTheme(b.dataset.themeSet, true);
      $$("[data-theme-set]").forEach(x => x.classList.toggle("on", x === b));
      if (location.hash === "#/settings") settingsPage();
    });
  }
  document.addEventListener("click", e => { if (e.target.closest("[data-theme-pick]")) { e.preventDefault(); themePicker(); } });
  applyTheme(curTheme());
  // A new day while the app stays open: pick up the next daily colour when the user comes back.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) applyTheme(curTheme()); });

  // ---------- 📊 Min fremgang ----------
  function progressPage() {
    const E = EX(), M = META();
    const rd = E.READING.filter(r => S.reading[r.id]), pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
    const rScore = rd.reduce((a, r) => a + S.reading[r.id].best, 0), rTotal = rd.reduce((a, r) => a + S.reading[r.id].total, 0);
    const wDone = E.WRITING.filter(w => S.writing[w.id] && (S.writing[w.id].best || countWords(S.writing[w.id].draft || "") > 30)).length;
    const exams = S.exams.filter(e => (e.exam || "pd2") === S.exam);
    const cards = Object.values((S.srs && S.srs.items) || {}), boxes = [1, 2, 3, 4, 5].map(b => cards.filter(c => (c.box || 1) === b).length);
    // XP the last 14 days
    const log = S.xpLog || {}, days = [...Array(14)].map((_, i) => addDays(today(), i - 13)), maxXp = Math.max(30, ...days.map(d => log[d] || 0));
    // Reading by task type
    const types = {};
    rd.forEach(r => { const k = (r.kind || "").replace(/^Delprøve \d · /, ""), t = types[k] = types[k] || { s: 0, t: 0, n: 0 }; t.s += S.reading[r.id].best; t.t += S.reading[r.id].total; t.n++; });
    const typeRows = Object.entries(types).map(([k, v]) => [k, pct(v.s, v.t), v.n]).sort((a, b) => a[1] - b[1]);
    // PD2 sets
    const sets = {};
    E.READING.filter(r => r.set).forEach(r => { const x = sets[r.set] = sets[r.set] || { s: 0, t: 0, done: 0, n: 0 }; x.n++; if (S.reading[r.id]) { x.done++; x.s += S.reading[r.id].best; x.t += S.reading[r.id].total; } });
    const tile = (ico, big, label) => `<div class="card prog-tile"><span class="prog-ico">${ico}</span><b>${big}</b><span class="small muted">${label}</span></div>`;
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>📊 Min fremgang <span class="tag">${esc(M.name)}</span></h1>
      <div class="grid prog-tiles">
        ${tile("⭐", `${S.xp} XP`, `Niveau ${level()} · ${esc(levelName(level()))}`)}
        ${tile("🔥", S.streak, "dage i træk")}
        ${tile("📖", `${rd.length}/${E.READING.length}`, `læseopgaver · ${pct(rScore, rTotal)} % rigtige`)}
        ${tile("✍️", `${wDone}/${E.WRITING.length}`, "skriveopgaver")}
        ${tile("📚", vLearnedCount(), "ord lært i Ordtræneren")}
        ${tile("🔁", cards.length, `kort i repetition · ${boxes[4]} kan du`)}
      </div>
      <div class="card" style="margin-top:16px"><h2>XP de sidste 14 dage</h2>
        <div class="xp-chart" role="img" aria-label="XP per dag">${days.map(d => { const v = log[d] || 0; return `<div class="xp-col" title="${d}: ${v} XP"><span class="xp-val">${v || ""}</span><i style="height:${Math.round(v / maxXp * 100)}%"></i><span class="xp-day">${+d.slice(8)}</span></div>`; }).join("")}</div>
        ${!Object.keys(log).length ? `<p class="small muted" style="margin:8px 0 0">Grafen fyldes op, efterhånden som du øver dig.</p>` : ""}</div>
      <div class="card" style="margin-top:16px"><h2>Læsning: hvor er du stærk og svag?</h2>
        ${typeRows.length ? typeRows.map(([k, p, n], i) => `<div class="prog-row"><span>${i === 0 && typeRows.length > 1 && p < 80 ? "🎯 " : ""}${esc(k)} <span class="small muted">(${n})</span></span><span class="prog-bar"><i style="width:${p}%;background:${p >= 80 ? "var(--ok)" : p >= 50 ? "var(--gold)" : "var(--bad)"}"></i></span><b>${p} %</b></div>`).join("")
          + (typeRows[0] && typeRows[0][1] < 80 ? `<p class="small" style="margin:10px 0 0">🎯 Øv mest: <b>${esc(typeRows[0][0])}</b>. Læs forklaringerne (💡 Derfor) efter hver opgave.</p>` : "")
          : `<p class="muted" style="margin:0">Løs nogle læseopgaver, så kan du se, hvilke opgavetyper du er bedst til.</p>`}</div>
      ${Object.keys(sets).length ? `<div class="card" style="margin-top:16px"><h2>Prøvesæt</h2>
        <div class="set-grid">${Object.entries(sets).sort((a, b) => a[0] - b[0]).map(([n, x]) => `<a class="set-cell ${x.done === x.n ? "done" : x.done ? "part" : ""}" href="#/reading" title="Sæt ${n}: ${x.done}/${x.n} opgaver${x.t ? ` · ${pct(x.s, x.t)} %` : ""}"><b>${n}</b><span>${x.t ? pct(x.s, x.t) + "%" : "–"}</span></a>`).join("")}</div>
        <p class="small muted" style="margin:8px 0 0">Grøn = alle opgaver løst · gul = delvist · tallet er dine rigtige svar i procent.</p></div>` : ""}
      <div class="card" style="margin-top:16px"><h2>Repetition</h2>
        <div class="prog-row"><span>Boks 1–5</span><span class="box-bars">${boxes.map((b, i) => `<span title="Boks ${i + 1}: ${b} kort"><i style="height:${Math.round(b / Math.max(1, ...boxes) * 100)}%"></i><small>${i + 1}</small></span>`).join("")}</span><b>${cards.length}</b></div>
        <p class="small muted" style="margin:6px 0 0">Kort i boks 5 kan du rigtig godt. <a href="#/review">Start dagens repetition →</a></p></div>
      ${exams.length ? `<div class="card" style="margin-top:16px"><h2>Prøvesimuleringer</h2><table class="simple"><tr><th>Dato</th><th>Sæt</th><th>Point</th><th>Karakter</th></tr>${exams.slice(0, 8).map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.set)}</td><td>${e.score}/${e.total}</td><td><b>${esc(e.grade)}</b></td></tr>`).join("")}</table></div>` : ""}
      <p class="small muted" style="margin-top:14px">Fremgangen gemmes i denne browser. <a href="#/backup">💾 Gem en kopi</a></p>`;
  }

  // ---------- Tekststørrelse og læsevenlig skrift ----------
  const SIZES = [["", "Normal", "A"], ["l", "Stor", "A"], ["xl", "Ekstra stor", "A"]];
  const pref = (k, d = "") => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
  const setPref = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* ignore */ } };
  function textPicker() {
    const draw = () => {
      const z = pref("dk-size"), rf = pref("dk-readfont") === "1";
      openEnPop("🔠 Tekststørrelse og skrift", `<p class="small muted" style="margin-top:-4px">Gør teksten større eller lettere at læse. Gemmes i denne browser.</p>
        <div class="size-row">${SIZES.map(([id, name, a], i) => `<button class="theme-opt size-opt ${id === z ? "on" : ""}" data-size-set="${id}"><span style="font-size:${1 + i * 0.25}rem;font-weight:900">${a}</span><span class="small">${name}</span></button>`).join("")}</div>
        <label class="tick" style="margin-top:12px"><input type="checkbox" id="rfont" ${rf ? "checked" : ""}> <span><b>Læsevenlig skrift</b><br><span class="small muted">Mere luft mellem bogstaver og linjer – godt ved ordblindhed.</span></span></label>`, true);
      $$("[data-size-set]").forEach(b => b.onclick = () => { setPref("dk-size", b.dataset.sizeSet); applyText(); draw(); });
      $("#rfont").onchange = e => { setPref("dk-readfont", e.target.checked ? "1" : ""); applyText(); };
    };
    draw();
  }
  function applyText() {
    const r = document.documentElement, z = pref("dk-size");
    if (z) r.setAttribute("data-size", z); else r.removeAttribute("data-size");
    if (pref("dk-readfont") === "1") r.setAttribute("data-readfont", "1"); else r.removeAttribute("data-readfont");
  }

  // ---------- 🌐 Interface language ----------
  const UI_LANGS = [
    ["da", "🇩🇰", "Dansk", "Standard – godt, når du vil vænne dig til dansk", "da"],
    ["en", "🇬🇧", "English", "Easier for beginners", "en"],
    ["es", "🇪🇸", "Español", "Más fácil para principiantes", "es"],
    ["uk", "🇺🇦", "Українська", "Легше для початківців", "uk"],
    ["pl", "🇵🇱", "Polski", "Łatwiej dla początkujących", "pl"],
    ["ro", "🇷🇴", "Română", "Mai ușor pentru începători", "ro"],
    ["tr", "🇹🇷", "Türkçe", "Yeni başlayanlar için daha kolay", "tr"]
  ];
  function langPicker() {
    const cur = window.DK_LANG ? DK_LANG.lang : "da";
    openEnPop("🌐 Sprog / Language", `<div data-keep>
      <p class="small muted" style="margin-top:-4px">Vælg sproget for menuer, knapper og forklaringer. Prøveteksterne og opgaverne er altid på dansk.<br><span lang="en">Choose the language of menus, buttons and explanations. The exam texts and tasks always stay in Danish.</span></p>
      <div class="theme-grid">${UI_LANGS.map(([id, f, name, d, hl]) => `<button class="theme-opt ${id === cur ? "on" : ""}" data-lang-set="${id}" lang="${hl}"><span style="font-size:1.6rem">${f}</span><b>${name}</b><span class="small muted">${d}</span></button>`).join("")}</div></div>`, true);
    $$("[data-lang-set]").forEach(b => b.onclick = () => { if (b.dataset.langSet !== cur && window.DK_LANG) DK_LANG.set(b.dataset.langSet); else closeTaskEn(); });
  }

  // ---------- Daglig påmindelse (calendar file) ----------
  function reminderFile() {
    const d = new Date(), pad = n => String(n).padStart(2, "0");
    const t = new Date(d.getTime() + 86400000), day = `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}`;
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DanskKlar//DA", "BEGIN:VEVENT",
      `UID:danskklar-${Date.now()}@danskklar.com`, `DTSTAMP:${d.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
      `DTSTART:${day}T190000`, `DTEND:${day}T191500`, "RRULE:FREQ=DAILY",
      "SUMMARY:🇩🇰 15 minutters dansk med DanskKlar", "DESCRIPTION:Dagens repetition og en opgave: https://danskklar.com/#/review", "URL:https://danskklar.com/#/review",
      "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Tid til dansk!", "TRIGGER:PT0M", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" })); a.download = "danskklar-paamindelse.ics";
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    openEnPop("⏰ Daglig påmindelse", `<p>Åbn filen <b>danskklar-paamindelse.ics</b>, og tilføj den til din kalender (iPhone, Android, Outlook eller Google Kalender).</p>
      <p>Du får en påmindelse <b>hver dag kl. 19.00</b> om at øve 15 minutter. Du kan ændre tidspunktet i din kalender bagefter.</p>`, true);
  }
  document.addEventListener("click", e => {
    if (e.target.closest("[data-lang-pick]")) { e.preventDefault(); langPicker(); }
    else if (e.target.closest("[data-text-pick]")) { e.preventDefault(); textPicker(); }
    else if (e.target.closest("[data-reminder]")) { e.preventDefault(); reminderFile(); }
  });

  // ---------- Del appen ----------
  const SHARE_URL = "https://danskklar.com/";
  const SHARE_TEXT = "DanskKlar – gratis app til at øve Prøve i Dansk 1, 2 og 3: læsning, skrivning, tale, grammatik og ord.";
  const shareRow = () => {
    const u = encodeURIComponent(SHARE_URL), t = encodeURIComponent(SHARE_TEXT);
    return `<div class="row share-row">
      ${navigator.share ? `<button class="btn write sm" data-share>📤 Del …</button>` : ""}
      <a class="btn ghost sm" href="https://wa.me/?text=${t}%20${u}" target="_blank" rel="noopener">💬 WhatsApp</a>
      <a class="btn ghost sm" href="https://www.facebook.com/sharer/sharer.php?u=${u}" target="_blank" rel="noopener">📘 Facebook</a>
      <a class="btn ghost sm" href="mailto:?subject=${encodeURIComponent("Øv dansk med DanskKlar")}&body=${t}%0A%0A${u}">✉️ E-mail</a>
      <button class="btn ghost sm" data-copylink>🔗 Kopiér link</button></div>`;
  };
  async function copyLink() {
    try { await navigator.clipboard.writeText(SHARE_URL); toast("🔗 Linket er kopieret"); }
    catch (e) { prompt("Kopiér linket:", SHARE_URL); }
  }
  async function shareApp() {
    if (navigator.share) {
      try { await navigator.share({ title: "DanskKlar", text: SHARE_TEXT, url: SHARE_URL }); } catch (e) { /* cancelled */ }
      return;
    }
    openEnPop("Del DanskKlar", `<p>Send linket til en ven, der skal til Prøve i Dansk:</p>${shareRow()}`, true);
  }
  document.addEventListener("click", e => {
    if (e.target.closest("[data-share]")) { e.preventDefault(); shareApp(); }
    else if (e.target.closest("[data-copylink]")) { e.preventDefault(); copyLink(); }
  });

  // ---------- Privatliv, vilkår og ophavsret ----------
  const LEGAL_UPDATED = "8. oktober 2026";
  // Name of the private person behind DanskKlar (data controller). Empty = "the private person behind DanskKlar".
  const LEGAL_OWNER = "";
  function legalPage() {
    const en = t => `<p class="small muted" lang="en">🇬🇧 ${t}</p>`;
    const mail = FEEDBACK_TO ? `<a href="mailto:${esc(FEEDBACK_TO)}">${esc(FEEDBACK_TO)}</a>` : "";
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>⚖️ Privatliv, vilkår og ophavsret</h1>
      <p class="muted">Senest opdateret: ${LEGAL_UPDATED}</p>
      <nav class="chips legal-toc" aria-label="Indhold">
        <a class="chip" href="#/legal" data-jump="lg-om">Hvem står bag</a><a class="chip" href="#/legal" data-jump="lg-priv">Privatlivspolitik</a>
        <a class="chip" href="#/legal" data-jump="lg-cookies">Cookies</a><a class="chip" href="#/legal" data-jump="lg-vilkaar">Vilkår</a>
        <a class="chip" href="#/legal" data-jump="lg-ophav">Ophavsret</a><a class="chip" href="#/legal" data-jump="lg-ai">AI og indhold</a>
        <a class="chip" href="#/legal" data-jump="lg-a11y">Tilgængelighed</a><a class="chip" href="#/legal" data-jump="lg-kontakt">Kontakt</a></nav>
      <div class="stack legal">
        <div class="card" id="lg-om"><h2>Hvem står bag DanskKlar?</h2>
          <p>DanskKlar (danskklar.com) er et gratis privat projekt, der hjælper med at øve til Prøve i Dansk 1, 2 og 3. Der er ingen reklamer, ingen betalte funktioner, og du skal ikke oprette en konto. Frivillige bidrag via Ko-fi bruges kun til at dække udgifter (fx domæne) og til at lave flere øvelser – alt indhold er gratis for alle, uanset om man giver noget.</p>
          <p>DanskKlar er <b>ikke</b> en officiel side og har ingen forbindelse til Styrelsen for International Rekruttering og Integration (SIRI), Uddannelses- og Forskningsministeriet, sprogcentrene eller andre, der laver eller afholder prøverne.</p>
          ${en("DanskKlar is a free private project to practise for the Danish language exams PD1–PD3. No ads, no paid features, no accounts. Voluntary Ko-fi contributions only cover costs (e.g. the domain) and new exercises; all content stays free for everyone. It is not an official site and is not affiliated with SIRI, the Ministry or any language school.")}</div>

        <div class="card" id="lg-priv"><h2>Privatlivspolitik</h2>
          <h3>Dataansvarlig</h3>
          <p>Dataansvarlig for de få oplysninger, DanskKlar modtager (kun feedback, som du selv sender), er ${LEGAL_OWNER ? `<b>${esc(LEGAL_OWNER)}</b>, privatperson og ejer af DanskKlar` : "privatpersonen bag DanskKlar"}${FEEDBACK_TO ? `, e-mail ${mail}` : ""}.</p>
          <h3>Dine data bliver på din enhed</h3>
          <p>Dit fremskridt (XP, svar, kladder, fejl, prøveplan, ord du har lært, indstillinger) gemmes kun i din egen browser (localStorage) på din enhed. Det bliver ikke sendt til os eller andre. Du kan slette det når som helst med <b>Nulstil fremskridt</b> på forsiden eller ved at rydde browserens data for danskklar.com. Med <b>💾 Gem/hent fremskridt</b> kan du selv gemme det som en fil på din enhed – filen bliver ikke sendt til os.</p>
          <h3>Vi indsamler ikke data om dig</h3>
          <p>Vi bruger ingen statistik- eller sporingsværktøjer, ingen reklamenetværk og ingen sociale-medie-knapper, der sporer dig. Skrifttypen ligger på vores egen server, så din browser ikke kontakter Google for at hente den.</p>
          <h3>Feedback og bedømmelse</h3>
          <p>Hvis du sender feedback eller en bedømmelse, sendes det, du skriver (stjerner, emne, besked og – hvis du vil – navn og e-mail), sammen med valgt prøve, den side du kom fra og appens version, til os som en e-mail. Det sker gennem tjenesten <b>FormSubmit</b> (formsubmit.co), som videresender beskeden; den kan blive behandlet på servere uden for EU. Vi bruger kun oplysningerne til at forbedre appen og til at svare dig, hvis du har skrevet din e-mail. Grundlaget er dit samtykke, når du trykker <i>Send</i> (GDPR art. 6, stk. 1, litra a). Vi sletter beskederne, når de ikke længere er relevante, og senest efter 2 år. Skriv ikke følsomme personoplysninger i beskeden.</p>
          <h3>Tale og mikrofon</h3>
          <p>Når du optager dig selv i taleøvelserne, bliver lydoptagelsen kun i din browser og bliver ikke gemt eller sendt til os. <b>Live-tekst</b> (tale til tekst) bruger browserens indbyggede talegenkendelse; i fx Chrome og Edge kan lyden blive sendt til browserproducentens (Google/Microsoft) server for at blive lavet om til tekst. Oplæsning af tekst bruger browserens egne stemmer. Mikrofonen bruges kun, når du selv trykker på optag.</p>
          ${FB ? `<h3>Valgfrit login og synkronisering</h3>
          <p>Du kan bruge hele appen uden login. Vælger du at logge ind (med Google eller et login-link på e-mail), gemmer vi din <b>e-mailadresse</b> (og dit navn, hvis du bruger Google) og en kopi af dit <b>fremskridt i appen</b> (point, svar, kladder, fejl, Mine ord og indstillinger), så det kan synkroniseres mellem dine enheder. Det sker hos <b>Google Firebase</b> (Google Ireland Ltd.), og data opbevares i EU. Grundlaget er dit samtykke, når du logger ind (GDPR art. 6, stk. 1, litra a). Du kan til enhver tid logge ud og <b>slette din konto og alle dine data</b> under ☁️ Log ind og synkroniser. Inaktive konti slettes senest efter 3 år.</p>` : ""}
          <h3>Oversættelse af sætninger i Mine ord</h3>
          <p>Når du gemmer et ord i <b>📒 Mine ord</b>, bliver sætningen oversat til engelsk. De fleste sætninger fra opgaverne har appen selv en oversættelse af. Ellers – fx når du selv skriver en sætning – sendes kun selve sætningen til den gratis oversættelsestjeneste <b>MyMemory</b> (mymemory.translated.net). Der sendes ingen navne, e-mail eller andre oplysninger om dig. Skriv ikke personlige oplysninger i sætningen.</p>
          <h3>Links til andre sider</h3>
          <p>Knappen <b>☕ Støt DanskKlar</b> åbner Ko-fi (ko-fi.com) i et nyt vindue. Først når du klikker, gælder Ko-fis egne vilkår og privatlivspolitik. Betalinger håndteres af Ko-fi og deres betalingsudbydere – vi ser ikke dine betalingsoplysninger. Siden hostes på GitHub Pages, og domænet går gennem Cloudflare; som alle webservere kan de registrere tekniske oplysninger som IP-adresse i deres logfiler for at levere og beskytte siden.</p>
          <h3>Modtagere og databehandlere</h3>
          <ul>
            <li><b>FormSubmit</b> (formsubmit.co) – videresender feedback som e-mail.</li>
            <li><b>Google (Gmail)</b> – e-mailkontoen, som feedback modtages i.</li>
            <li><b>GitHub Pages</b> (GitHub Inc.) – hosting af appens filer.</li>
            <li><b>Cloudflare</b> – domæne (DNS) og beskyttelse af siden.</li>
            ${FB ? `<li><b>Google Firebase</b> (Google Ireland Ltd., EU) – valgfrit login og synkronisering af dit fremskridt.</li>` : ""}
            <li><b>MyMemory</b> (Translated srl, Italien) – oversætter sætninger i Mine ord, som appen ikke selv har en oversættelse af.</li>
          </ul>
          <p>Nogle af dem er placeret i USA. Overførsel sker på grundlag af EU-Kommissionens standardkontraktbestemmelser og/eller EU-U.S. Data Privacy Framework, som tjenesterne selv angiver. Vi sælger eller deler aldrig oplysninger med andre.</p>
          <h3>Børn</h3>
          <p>Alle kan bruge DanskKlar uden at give personoplysninger. Er du under 15 år, så spørg en forælder, før du skriver dit navn eller din e-mail i feedback-formularen.</p>
          <h3>Sikkerhed</h3>
          <p>Siden bruger kun krypteret forbindelse (HTTPS). Da dit fremskridt kun ligger i din browser, er det beskyttet af din egen enhed – brug ikke DanskKlar på en delt computer, hvis du ikke vil have, at andre ser dine svar.</p>
          <h3>Dine rettigheder</h3>
          <p>Du har ret til at få indsigt i, rette og slette de oplysninger, du har sendt til os, til at få dem udleveret (dataportabilitet), til at gøre indsigelse og til at trække dit samtykke tilbage. Vi svarer senest inden for 1 måned. Skriv til os (se Kontakt). Du kan også klage til <a href="https://www.datatilsynet.dk" target="_blank" rel="noopener">Datatilsynet</a>.</p>
          ${en("Data controller: " + (LEGAL_OWNER || "the private person behind DanskKlar") + (FEEDBACK_TO ? " (" + FEEDBACK_TO + ")" : "") + ". Recipients/processors: FormSubmit, Google (Gmail), GitHub Pages, Cloudflare, MyMemory (translates sentences saved in My words that the app has no translation for – only the sentence is sent) – some in the USA, under EU standard contractual clauses / the EU-US Data Privacy Framework; we never sell or share data. Under-15s should ask a parent before entering their name or e-mail. HTTPS only. You may also request a copy of your data and object; we reply within 1 month.")}
          ${en("Your progress is stored only in your own browser (localStorage) and never sent to us. We use no analytics, tracking or ads, and the font is self-hosted. Feedback/ratings you choose to send (and your name/e-mail if you add them) are e-mailed to us via FormSubmit, possibly processed outside the EU, based on your consent; we use them only to improve the app or reply, and delete them within 2 years. Voice recordings stay in your browser; live captions use the browser's speech recognition, which in Chrome/Edge may send audio to Google/Microsoft. The Ko-fi button opens ko-fi.com, which has its own terms; we never see payment details. Hosting is GitHub Pages behind Cloudflare, which may log technical data such as IP addresses. You may request access, correction or deletion and complain to Datatilsynet.")}</div>

        <div class="card" id="lg-cookies"><h2>Cookies</h2>
          <p>DanskKlar bruger <b>ingen cookies</b>. Appen gemmer kun dit eget fremskridt og dine indstillinger lokalt i browseren (localStorage/sessionStorage), og det er nødvendigt for, at appen virker. Derfor er der ingen cookie-banner.</p>
          <p>Når appen er installeret eller har været brugt, gemmer browseren også appens filer (service worker), så den virker uden internet.</p>
          ${en("No cookies are used. Only your own progress and settings are kept in local browser storage, which the app needs to work, plus an offline copy of the app's files.")}</div>

        <div class="card" id="lg-vilkaar"><h2>Vilkår for brug</h2>
          <ul>
            <li>DanskKlar er gratis og må bruges til personlig forberedelse og i undervisning.</li>
            <li>Indholdet er lavet med omhu, men vi kan ikke garantere, at alt er korrekt eller opdateret. Modelsvar, skabeloner, oversættelser, karakterer og vurderinger er vejledende og <b>ikke</b> en officiel bedømmelse. Tjek altid de gældende regler for prøven hos dit sprogcenter eller på uim.dk.</li>
            <li>Brug af appen sker på eget ansvar. Vi er ikke ansvarlige for resultatet af en prøve eller for tab af fremskridt, der kun er gemt i din browser.</li>
            <li>Appen kan blive ændret, sat på pause eller lukket uden varsel.</li>
            <li>Bidrag via Ko-fi er frivillige gaver og giver ikke ret til ydelser.</li>
            <li>Det er ikke tilladt at kopiere DanskKlars eget indhold til kommercielle formål uden tilladelse.</li>
            <li>Feedback, du sender, må vi bruge til at rette fejl og forbedre appen – uden at offentliggøre dit navn.</li>
            <li>Brug ikke appen til at forsøge at snyde ved en prøve. Ved prøven gælder prøvens egne regler.</li>
            <li>Vi kan opdatere disse vilkår og privatlivspolitikken. Datoen øverst viser den seneste ændring; væsentlige ændringer bliver nævnt i appen.</li>
            <li>Dansk ret gælder, og eventuelle tvister afgøres ved de danske domstole. Det ændrer ikke ved dine rettigheder som forbruger efter lovgivningen i dit eget land.</li>
          </ul>
          ${en("Feedback may be used to improve the app without publishing your name. Do not use the app to cheat in an exam. These terms may be updated (see the date at the top). Danish law applies; Danish courts decide disputes, without limiting your consumer rights in your own country.")}
          ${en("Free for personal study and teaching. Content is made with care but without guarantee; model answers, translations and grade estimates are guidance only, not an official assessment. Use at your own risk; we are not liable for exam results or lost local progress. The app may change or close without notice. Ko-fi contributions are voluntary gifts. DanskKlar's own content may not be reused commercially without permission.")}</div>

        <div class="card" id="lg-ophav"><h2>Ophavsret</h2>
          <p><b>Nyheder:</b> Siden 📰 Dagens nyheder viser overskrifter og korte tekster fra de offentlige RSS-feeds hos DR (og evt. TV 2) med link til hele artiklen. Rettighederne tilhører DR/TV 2. Teksterne hentes og maskinoversættes automatisk til engelsk (MyMemory) et par gange om dagen, før de lægges på siden. Din browser henter kun filen fra danskklar.com, og der sendes ingen oplysninger om dig.</p>
          <p><b>Tidligere prøveopgaver:</b> Opgaverne mærket <b>Rigtig prøve</b> stammer fra tidligere Prøve i Dansk-prøver, som myndighederne har offentliggjort som øvemateriale. Ophavsretten tilhører prøvernes ophavsmænd. Det gælder også eksaminators spørgsmål til de mundtlige emner og de officielle svar (rettenøgler), som bruges til at rette dine svar. Tegningerne til de mundtlige opgaver er lavet til prøverne (de fleste af Niels Roland), og læseteksterne har de kilder, der står ved hver opgave. De bruges her gratis og kun til øvebrug – de ligger aldrig bag betaling, og frivillige bidrag via Ko-fi er ikke betaling for dem.</p>
          <p><b>PD3-guiden</b> bygger på idéer fra en guide, som kursister har delt. Teksten er skrevet helt om af DanskKlar, og ordlisterne er almindeligt ordforråd.</p>
          <p><b>PD3-modultests:</b> Sættene i stil med DU3-modultests indeholder nye tekster skrevet til DanskKlar – de er ikke kopier af forlagets materiale.</p>
          <p><b>DanskKlars eget indhold</b> – modelsvar, "Derfor"-forklaringer, FVU-eksempelopgaver, skabeloner, oversættelser, øvesæt, grammatik, øvebank, spil, ordtræner, ordbog og appens kode og design – © ${new Date().getFullYear()} DanskKlar.</p>
          <p><b>Skrifttype:</b> Nunito, SIL Open Font License 1.1.</p>
          <p><b>Er du rettighedshaver?</b> Hvis du mener, at noget materiale ikke må være her, så skriv til os (se Kontakt) med en beskrivelse af materialet. Så fjerner vi det hurtigst muligt.</p>
          <p class="small"><a href="#/about">Se også Kilder og ophavsret under Om prøven →</a></p>
          ${en("Tasks marked “Rigtig prøve” are past Prøve i Dansk exams published by the authorities as practice material; copyright stays with their makers (this includes the examiners' oral questions and the official answer keys used for checking; illustrations mostly by Niels Roland; reading texts credited per task), used here free of charge for practice only – never behind payment, and Ko-fi contributions are not payment for them. The PD3 module-test-style sets contain new texts written for DanskKlar, and the PD3 guide is DanskKlar's own rewrite of ideas from a guide shared by learners. All other content, including all model answers and explanations, and the app itself © DanskKlar. News on the 📰 page are headlines and short teasers from DR's (or TV 2's) public RSS feeds with a link to the full article; rights stay with them, and the English is machine-translated before publishing here, so no data about you is sent. Font: Nunito (SIL OFL 1.1). Rights holders can contact us and we will remove material promptly.")}</div>

        <div class="card" id="lg-ai"><h2>AI og indhold</h2>
          <p>En del af DanskKlars indhold – fx modelsvar, oversættelser, forklaringer og øvesæt – er lavet med hjælp fra AI-værktøjer og derefter gennemgået. Der kan alligevel være fejl. Finder du en, så <a href="#/feedback">skriv til os</a>, så retter vi den. Vurderingen af dine tekster i appen er automatiske tjek af fx længde og bindeord – ikke en bedømmelse fra en censor.</p>
          ${en("Parts of the content (model answers, translations, explanations, practice sets) were made with the help of AI tools and then reviewed; mistakes can still occur – please report them. The writing feedback is an automatic check (length, linking words etc.), not an examiner's assessment.")}</div>

        <div class="card" id="lg-a11y"><h2>Tilgængelighed</h2>
          <p>Vi vil gerne have, at alle kan bruge DanskKlar. Appen kan bruges med tastatur, virker på telefon og computer, følger mørk tilstand og har engelsk oversættelse og oplæsning. Opgavebilleder fra de rigtige prøver har ikke altid en fuld tekstbeskrivelse. Har du problemer med at bruge appen, så <a href="#/feedback">skriv til os</a>.</p>
          ${en("We aim for everyone to be able to use DanskKlar: keyboard use, phone and desktop, dark mode, English translations and read-aloud. Pictures from the real exams do not always have a full text description. Please tell us about any accessibility problems.")}</div>

        <div class="card" id="lg-kontakt"><h2>Kontakt</h2>
          <p>Spørgsmål om privatliv, ophavsret eller appen: ${FEEDBACK_TO ? `brug <a href="#/feedback">feedback-formularen</a> eller skriv til ${mail}` : `<a href="https://github.com/johnymaliyil/Danishlearningapp/issues" target="_blank" rel="noopener">skriv til os her</a>`}.</p>
          ${en("Questions about privacy, copyright or the app: use the feedback form" + (FEEDBACK_TO ? " or e-mail " + FEEDBACK_TO : "") + ".")}</div>
      </div>`;
    $$(".legal-toc [data-jump]").forEach(a => a.onclick = e => { e.preventDefault(); const t = document.getElementById(a.dataset.jump); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); });
  }

  function about() {
    app.innerHTML = `
      <a class="back" href="#/">← Forside</a>
      <h1>ℹ️ Om ${esc(META().full)}</h1>
      <div class="examsw big" role="group" aria-label="Vælg prøve" style="margin-bottom:16px">${examButtons()}</div>
      <div class="stack">
        <div class="card">${META().about}</div>
        <div class="card">
          <h2>Niveauerne</h2>
          <table class="simple">
            <tr><th>Prøve</th><th>Niveau (CEFR)</th><th>Kort sagt</th></tr>
            ${Object.keys(PD2.EXAM_META).sort().map(k => `<tr><td><b>${PD2.EXAM_META[k].name}</b></td><td>${PD2.EXAM_META[k].cefr}</td><td>${esc(PD2.EXAM_META[k].tagline)}</td></tr>`).join("")}
          </table>
        </div>
        <div class="card">
          <h2>🗣️ Mundtlig prøve</h2>
          <p>Taleøvelserne i appen træner både at tale sammenhængende om et emne og at føre en dialog. Tjek de præcise regler og tider for din egen prøve hos din sprogskole.</p>
        </div>
        ${S.exam === "pd2" ? `<div class="card" id="proevedagen">
          <h2>📅 Prøvedagen</h2>
          <ul class="points-list">
            <li>Tag gyldigt billed-ID med, fx pas, kørekort eller opholdskort.</li>
            <li>Kom i god tid – gerne en halv time før.</li>
            <li>Den skriftlige prøve skrives i hånden på papir. Tag en kuglepen med, og øv dig i at skrive i hånden.</li>
            <li>Til læseforståelse er der ingen hjælpemidler. Til skriftlig fremstilling må du bruge ordbøger.</li>
            <li>Sluk mobiltelefonen.</li>
          </ul>
          <h3>⏱️ Tidsplan for den skriftlige prøve</h3>
          <table class="simple"><tr><th>Del</th><th>Opgaver</th><th>Tid</th><th>Hjælpemidler</th></tr>
            <tr><td>Læseforståelse 1</td><td>1-2</td><td>30 min</td><td>Ingen</td></tr>
            <tr><td>Læseforståelse 2</td><td>3-5</td><td>60 min</td><td>Ingen</td></tr>
            <tr><td>Skriftlig fremstilling</td><td>Delprøve 1 + 2</td><td>1½ time</td><td>Ordbøger</td></tr>
          </table>
          <h3>🎯 Gode råd</h3>
          <ul class="points-list">
            <li><b>Læsning:</b> Læs spørgsmålene først. Brug ikke for lang tid på ét spørgsmål, og svar på alle – der er ingen minuspoint for forkerte svar. I opgave 1 skal svaret være kort og præcist.</li>
            <li><b>Skrivning:</b> Brug 5 minutter på at planlægge. Svar på alle punkterne i opgaven. Brug din skabelon til start og slutning. Tæl ordene, og læs teksten igennem til sidst.</li>
            <li><b>Mundtlig:</b> Forbered dit emne hjemme med stikord – ikke en tekst, du læser op. Tal roligt, giv eksempler, og stil også spørgsmål til den anden deltager.</li>
          </ul>
          <h3>⚠️ Typiske fejl</h3>
          <ul class="points-list">
            <li>Teksten mangler en hilsen i starten eller slutningen.</li>
            <li>Et af punkterne i skriveopgaven er glemt.</li>
            <li>For få ord i e-mailen (mindst 100).</li>
            <li>Verbet står ikke på plads 2: "I dag jeg arbejder" i stedet for "I dag arbejder jeg".</li>
            <li>For lange svar i læseopgave 1, med ekstra ord, der ikke hører til svaret.</li>
          </ul>
          <div class="row" style="margin-top:12px">
            <a class="btn read sm" href="#/exam">📝 Prøvesimulering</a>
            <a class="btn speak sm" href="#/speaking/sim">🎬 Mundtlig simulering</a>
            <a class="btn ghost sm" href="#/plan">📅 Min prøveplan</a>
          </div>
        </div>` : ""}
        ${KOFI ? `<div class="card" id="stoet"><h2>☕ Støt DanskKlar</h2>
          <p>DanskKlar er gratis og uden reklamer. Hvis appen hjælper dig, kan du give en kop kaffe på Ko-fi – det hjælper med at betale for domænet og med at lave flere opgaver. Det er helt frivilligt.</p>
          <p>${kofiBtn("btn write")}</p></div>` : ""}
        <div class="card" id="del"><h2>📤 Del DanskKlar</h2>
          <p>Kender du andre, der skal til Prøve i Dansk? Send dem et link – appen er gratis.</p>
          ${shareRow()}</div>
        <div class="card" id="kilder">
          <h2>📚 Kilder og ophavsret</h2>
          <p>Opgaverne, der er mærket <b>Rigtig prøve</b>, kommer fra tidligere prøver i Prøve i Dansk, som de danske myndigheder har offentliggjort som øvemateriale. Ophavsretten tilhører dem, der har lavet prøverne. Tegningerne til de mundtlige opgaver er lavet af <b>Niels Roland</b>, og teksterne i læseopgaverne har deres egne kilder, som står ved hver opgave.</p>
          <p>Alt andet er lavet til DanskKlar: modelsvar, forklaringer, skabeloner, oversættelser, øvesæt, grammatik, spil og ordtræner.</p>
          <p>DanskKlar er gratis, uden reklamer og bruges kun til at øve sig til prøverne. Er du rettighedshaver og ønsker, at noget bliver fjernet, så <a href="https://github.com/johnymaliyil/Danishlearningapp/issues" target="_blank" rel="noopener">skriv til os her</a>. Så fjerner vi det hurtigst muligt.</p>
          <p class="small muted" lang="en">🇬🇧 Tasks marked "Rigtig prøve" come from past Prøve i Dansk exams that the Danish authorities have published as practice material; the copyright belongs to their makers. The oral illustrations are by Niels Roland, and the reading texts keep their own sources, listed with each task. Everything else (model answers, templates, translations, practice sets, grammar, games and the word trainer) was made for DanskKlar. DanskKlar is free and non-commercial. If you are a rights holder and want something removed, please contact us via the link above and it will be taken down promptly.</p>
        </div>
        <p class="small muted">DanskKlar er et uofficielt øveprogram og har ingen forbindelse til de myndigheder, der afholder prøverne. Læs mere under <a href="#/legal">⚖️ Privatliv, vilkår og ophavsret</a>.</p>
      </div>`;
  }

  // ---------- 📒 Mine ord: the learner's own word notebook ----------
  // A "📝 Nyt ord" button on every page opens a small form: the Danish word (pre-filled with the text the
  // user marked) and its meaning (suggested from the dictionary, can be changed). Words are kept in
  // S.notebook, so they are part of the backup file, and can be looked up, practised and exported on #/mineord.
  const nb = () => (S.notebook = S.notebook || []);
  let nbSel = "", nbSelAt = 0;
  document.addEventListener("selectionchange", () => {
    const sel = getSelection(), t = sel ? sel.toString().trim() : "";
    if (t && t.length <= 60 && !(sel.anchorNode && sel.anchorNode.parentElement && sel.anchorNode.parentElement.closest(".pop-overlay"))) { nbSel = t; nbSelAt = Date.now(); }
  });
  const nbClean = t => t.replace(/^[^A-Za-zÆØÅæøåÄÖÜäöüÉé0-9]+|[^A-Za-zÆØÅæøåÄÖÜäöüÉé0-9]+$/g, "");
  const nbHas = w => nb().some(x => x.da.toLowerCase() === String(w).toLowerCase());
  // Remember deleted words, so a sync with another device does not bring them back.
  const nbDelMark = w => { S.nbDel = S.nbDel || {}; S.nbDel[w.da.toLowerCase()] = Date.now(); };
  // English for the saved sentence: first from the app's own sentence translations (the listening
  // lessons cover the reading texts and model answers), else a free machine translation (MyMemory).
  let NB_SENT = null;
  const nbKey = t => String(t || "").toLowerCase().replace(/[^a-zæøåäöüé0-9]+/g, " ").trim();
  function nbSentEnLocal(ex) {
    if (!ex) return "";
    if (!NB_SENT) {
      NB_SENT = new Map();
      [PD2.LISTEN, PD2.LISTEN_R].forEach(src => Object.values(src || {}).forEach(L => (L.lines || []).forEach(l => { if (l.da && l.en && !l.task) NB_SENT.set(nbKey(l.da), l.en); })));
    }
    const k = nbKey(ex);
    if (NB_SENT.has(k)) return NB_SENT.get(k);
    // The saved sentence can be a bit longer or shorter than a lesson line: join the lines it is made of.
    if (k.length < 8) return "";
    const parts = [];
    for (const [d, e] of NB_SENT) if (d.length > 5 && k.includes(d)) parts.push([k.indexOf(d), d.length, e]);
    parts.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    let end = 0, cover = 0; const out = [];
    for (const [i, len, e] of parts) if (i >= end) { out.push(e); end = i + len; cover += len; }
    return cover >= k.length * 0.7 ? out.join(" ") : "";
  }
  async function nbSentEnOnline(ex) {
    try {
      const r = await fetch("https://api.mymemory.translated.net/get?" + new URLSearchParams({ q: ex.slice(0, 450), langpair: "da|en" }));
      const j = await r.json(), t = ((j && j.responseData && j.responseData.translatedText) || "").trim();
      return !t || /^(MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID)/i.test(t) || t.toLowerCase() === ex.toLowerCase() ? "" : t;
    } catch (e) { return ""; }
  }
  // Fills in exEn for one entry (if missing). Returns true when something changed.
  const nbBusy = new WeakSet();
  async function nbFillEn(entry, online = true) {
    if (!entry || !entry.ex || entry.exEn || nbBusy.has(entry)) return false;
    nbBusy.add(entry);
    try { return await nbFillEn2(entry, online); } finally { nbBusy.delete(entry); }
  }
  async function nbFillEn2(entry, online) {
    let t = nbSentEnLocal(entry.ex);
    if (!t && online && navigator.onLine !== false) t = await nbSentEnOnline(entry.ex);
    if (!t) return false;
    entry.exEn = t; save(); return true;
  }
  function nbAdd(entry) {
    const h = location.hash.replace(/^#\/?/, ""), title = ((app.querySelector("h1") || {}).textContent || "").trim();
    const now = Date.now();
    nb().unshift(Object.assign(entry, { d: today(), t: now, u: now, src: h.startsWith("mineord") ? "" : h, title: title.slice(0, 70) }));
    if (S.nbDel) delete S.nbDel[entry.da.toLowerCase()];
    save();
    nbFillEn(entry);
  }
  function nbForm(pre = "", editIdx = -1, ex0 = "", exEn0 = "") {
    const cur = editIdx >= 0 ? nb()[editIdx] : null;
    const da0 = cur ? cur.da : pre, en0 = cur ? cur.en : (pre ? enOf(pre) : "");
    openEnPop(cur ? "✏️ Ret ordet" : "📝 Gem et nyt ord", `
      <label class="nb-lbl">Dansk ord eller udtryk<input id="nbDa" class="nb-in" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(da0)}"></label>
      <label class="nb-lbl">Betydning <span class="small muted">· på engelsk eller dit eget sprog</span><input id="nbEn" class="nb-in" autocomplete="off" value="${esc(en0)}"></label>
      <label class="nb-lbl">Sætning eller note <span class="small muted">· kan udelades</span><input id="nbEx" class="nb-in" autocomplete="off" value="${esc(cur ? cur.ex || "" : ex0)}"></label>
      <label class="nb-lbl">Sætningen på engelsk <span class="small muted">· udfyldes automatisk, hvis du lader feltet stå tomt</span><input id="nbExEn" class="nb-in" autocomplete="off" lang="en" value="${esc(cur ? cur.exEn || "" : exEn0 || nbSentEnLocal(ex0))}"></label>
      <div class="row" style="margin-top:6px"><button class="btn write" id="nbSave">💾 Gem ordet</button>${cur ? "" : `<a class="btn ghost sm" href="#/mineord">📒 Mine ord (${nb().length})</a>`}</div>`, true);
    const da = $("#nbDa"), en = $("#nbEn");
    let auto = !cur && !!en0;
    en.oninput = () => { auto = false; };
    da.oninput = () => { if (!en.value || auto) { const s = enOf(da.value.trim()); en.value = s; auto = !!s; } };
    const doSave = () => {
      const w = da.value.trim();
      if (!w) { da.focus(); toast("Skriv det danske ord først."); return; }
      const entry = { da: w, en: en.value.trim(), ex: $("#nbEx").value.trim(), exEn: $("#nbExEn").value.trim() };
      // A changed sentence with the old translation left in: translate the new sentence instead.
      if (cur && entry.ex !== (cur.ex || "") && entry.exEn === (cur.exEn || "")) entry.exEn = "";
      const L = nb(), dup = L.findIndex((x, i) => i !== editIdx && x.da.toLowerCase() === w.toLowerCase());
      entry.u = Date.now();
      if (cur) Object.assign(cur, entry);
      else if (dup >= 0) Object.assign(L[dup], entry);
      else nbAdd(entry);
      nbFillEn(cur || (dup >= 0 ? L[dup] : entry)).then(ch => { if (ch && location.hash === "#/mineord") notebookPage(); });
      save(); closeTaskEn();
      toast(cur ? "✏️ Ordet er rettet." : `📝 Gemt i Mine ord: ${w}`);
      if (location.hash === "#/mineord") notebookPage();
    };
    $("#nbSave").onclick = doSave;
    [da, en, $("#nbEx"), $("#nbExEn")].forEach(i => i.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); doSave(); } }));
    setTimeout(() => (da.value ? en : da).focus(), 50);
  }
  // The floating button (hidden on the start screen).
  const nbFab = document.createElement("button");
  nbFab.type = "button"; nbFab.id = "nbFab"; nbFab.className = "nb-fab";
  nbFab.title = "Gem et nyt ord og betydningen i Mine ord";
  nbFab.innerHTML = `📝<span class="nb-fab-txt"> Nyt ord</span>`;
  nbFab.onclick = () => nbForm(Date.now() - nbSelAt < 20000 ? nbClean(nbSel) : "");
  document.body.appendChild(nbFab);
  document.addEventListener("click", e => { if (e.target.closest("[data-nb-new]")) { e.preventDefault(); nbForm(); } });

  // ✨ Mark a word = save it. Double-click (computer) or select (press and hold on phone/iPad) a Danish
  // word in an exercise: it is saved in Mine ord at once with its meaning and the sentence, and a small
  // bubble says so with "Fortryd" (undo) and ✏️. Can be switched to "ask first" on the Mine ord page.
  const NB_AUTO = "dk-nb-auto";
  const nbAutoOn = () => pref(NB_AUTO, "1") === "1";
  // Meaning of a word or a bent form of it (danskerne → dansker, arbejdede → arbejde …).
  function nbMeaning(w) {
    const lw = w.toLowerCase();
    let m = enOf(w) || enOf(lw);
    if (m || /\s/.test(lw)) return m;
    const ends = ["erne", "ene", "ende", "ede", "en", "et", "er", "te", "es", "e", "r", "s", "t", "n"];
    for (const e of ends) {
      if (lw.length - e.length < 3 || !lw.endsWith(e)) continue;
      const stem = lw.slice(0, -e.length);
      for (const c of [stem, stem + "e", stem.replace(/(.)\1$/, "$1"), stem.replace(/(.)\1$/, "$1") + "e"]) { m = enOf(c); if (m) return m; }
    }
    return "";
  }
  const NB_ZONE_SKIP = "input, textarea, select, button, a, .nav, .topbar, .pop-overlay, .set-page, .nb-list, .nb-card, .nb-bubble, .site-foot, [lang='en'], .len, .lnote";
  const nbBub = document.createElement("div");
  nbBub.className = "nb-bubble"; nbBub.hidden = true; nbBub.setAttribute("role", "status");
  document.body.appendChild(nbBub);
  let nbLast = null, nbTimer = null, nbDown = false, nbHideT = null;
  const nbHide = () => { nbBub.hidden = true; };
  document.addEventListener("pointerdown", e => { nbDown = true; if (!e.target.closest(".nb-bubble")) nbHide(); }, true);
  document.addEventListener("pointerup", () => { nbDown = false; nbQueue(); }, true);
  document.addEventListener("selectionchange", nbQueue);
  addEventListener("hashchange", () => { nbHide(); nbLast = null; });
  function nbQueue() { clearTimeout(nbTimer); nbTimer = setTimeout(nbPicked, 650); }
  function nbPicked() {
    if (nbDown) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const raw = sel.toString().replace(/\s+/g, " ").trim(), w = nbClean(raw);
    if (!w || w.length > 40 || w.split(" ").length > 3 || !/[A-Za-zÆØÅæøå]/.test(w) || /\d/.test(w)) return;
    const node = sel.anchorNode, el = node && (node.nodeType === 3 ? node.parentElement : node);
    if (!el || !el.closest("#app") || el.closest(NB_ZONE_SKIP)) return;
    const h = location.hash.replace(/^#\/?/, "");
    if (/^(mineord|settings|backup|legal|feedback|help)/.test(h)) return;
    // The sentence around the word, as the example.
    const block = el.closest("p, li, .lda, .text, .qtext, td, h1, h2, h3, h4, div") || el;
    const full = (block.textContent || "").replace(/\s+/g, " ").trim();
    const sent = (full.length <= 220 ? full : full.split(/(?<=[.!?])\s+(?=[A-ZÆØÅ"“”])/).find(x => x.includes(w)) || "").trim().slice(0, 220);
    const en = nbMeaning(w), rect = sel.getRangeAt(0).getBoundingClientRect();
    if (nbAutoOn()) {
      const L = nb();
      // Still adjusting the same selection (iPad handles): update the word just saved instead of adding one more.
      if (nbLast && Date.now() - nbLast.t < 5000 && nbLast.block === block && L.includes(nbLast.e) && (w.includes(nbLast.e.da) || nbLast.e.da.includes(w))) {
        Object.assign(nbLast.e, { da: w, en, ex: sent }); nbLast.t = Date.now(); save();
      } else if (nbHas(w)) {
        nbShow(rect, `✓ <b>${esc(w)}</b> er allerede i Mine ord`, null); return;
      } else {
        nbAdd({ da: w, en, ex: sent });
        nbLast = { e: nb()[0], t: Date.now(), block };
      }
      nbShow(rect, `✓ Gemt: <b data-keep>${esc(w)}</b>${en ? ` <span>= ${esc(en)}</span>` : ""}`, nbLast.e);
    } else {
      if (nbHas(w)) { nbShow(rect, `✓ <b>${esc(w)}</b> er allerede i Mine ord`, null); return; }
      nbShow(rect, `<b data-keep>${esc(w)}</b>${en ? ` <span>= ${esc(en)}</span>` : ""}`, null, () => { nbAdd({ da: w, en, ex: sent }); nbLast = { e: nb()[0], t: Date.now(), block }; toast(`📝 Gemt i Mine ord: ${w}`); if (!en) nbForm("", 0); });
    }
  }
  function nbShow(rect, html, entry, onSave) {
    nbBub.innerHTML = `<span class="nb-b-txt">${html}</span>
      ${onSave ? `<button type="button" class="nb-b-btn" data-b="save">➕ Gem</button>` : ""}
      ${entry ? `<button type="button" class="nb-b-btn" data-b="edit" title="Ret">✏️</button><button type="button" class="nb-b-btn" data-b="undo">↩️ Fortryd</button>` : ""}
      ${entry && !entry.en ? `<span class="nb-b-hint">Ingen betydning fundet – tryk ✏️ og skriv den.</span>` : ""}`;
    nbBub.hidden = false;
    const bw = nbBub.offsetWidth, bh = nbBub.offsetHeight;
    let top = rect.bottom + 12; if (top + bh > innerHeight - 90) top = Math.max(8, rect.top - bh - 54);
    nbBub.style.left = Math.max(8, Math.min(rect.left + rect.width / 2 - bw / 2, innerWidth - bw - 8)) + "px";
    nbBub.style.top = top + "px";
    nbBub.onclick = e => {
      const b = e.target.closest("[data-b]"); if (!b) return;
      if (b.dataset.b === "save" && onSave) onSave();
      if (b.dataset.b === "edit" && entry) { const i = nb().indexOf(entry); if (i >= 0) nbForm("", i); }
      if (b.dataset.b === "undo" && entry) { const i = nb().indexOf(entry); if (i >= 0) { nbDelMark(entry); nb().splice(i, 1); save(); toast("↩️ Ordet er fjernet igen."); } nbLast = null; }
      nbHide();
    };
    clearTimeout(nbHideT); nbHideT = setTimeout(nbHide, 7000);
  }

  // A small .xlsx writer (one sheet, text cells, bold header) – a real Excel file, so ø/æ/å and the
  // columns come out right in every Excel language. Files are stored uncompressed in the zip.
  function xlsxBlob(rows, sheet) {
    const x = v => String(v == null ? "" : v).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
    const col = i => String.fromCharCode(65 + i);
    const widths = rows[0].map((_, i) => Math.min(70, Math.max(10, ...rows.map(r => String(r[i] || "").length + 2))));
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"${ri ? ' s="2"' : ' s="1"'}><is><t xml:space="preserve">${x(v)}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;
    const files = {
      "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
      "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
      "xl/worksheets/sheet1.xml": sheetXml
    };
    const enc = new TextEncoder(), crcT = xlsxBlob.t || (xlsxBlob.t = [...Array(256)].map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
    const crc = d => { let c = 0xffffffff; for (const b of d) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const parts = [], central = []; let off = 0;
    const u16 = (v, n) => { v.push(n & 255, (n >>> 8) & 255); }, u32 = (v, n) => { v.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255); };
    for (const [name, text] of Object.entries(files)) {
      const nm = enc.encode(name), data = enc.encode(text), c = crc(data), h = [];
      u32(h, 0x04034b50); u16(h, 20); u16(h, 0x0800); u16(h, 0); u16(h, 0); u16(h, 0x21); u32(h, c); u32(h, data.length); u32(h, data.length); u16(h, nm.length); u16(h, 0);
      parts.push(new Uint8Array(h), nm, data);
      const ce = []; u32(ce, 0x02014b50); u16(ce, 20); u16(ce, 20); u16(ce, 0x0800); u16(ce, 0); u16(ce, 0); u16(ce, 0x21); u32(ce, c); u32(ce, data.length); u32(ce, data.length); u16(ce, nm.length); u16(ce, 0); u16(ce, 0); u16(ce, 0); u16(ce, 0); u32(ce, 0); u32(ce, off);
      central.push(new Uint8Array(ce), nm);
      off += h.length + nm.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0), e = [], n = Object.keys(files).length;
    u32(e, 0x06054b50); u16(e, 0); u16(e, 0); u16(e, n); u16(e, n); u32(e, csize); u32(e, off); u16(e, 0);
    return new Blob([...parts, ...central, new Uint8Array(e)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  function notebookPage() {
    const L = nb();
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>📒 Mine ord <span class="tag">${L.length}</span></h1>
      <p class="muted">Dine egne nye ord og deres betydning. Tryk på <b>📝 Nyt ord</b> nederst på skærmen, når du møder et nyt ord i en opgave – så kan du se ordene her og øve dem senere. Eller endnu nemmere: <b>dobbeltklik eller tryk og hold på et ord</b> i teksten – så gemmes det med det samme.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn write" data-nb-new>➕ Tilføj et ord</button>
        ${L.length ? `<a class="btn words" href="#/games/mineord">🎮 Mine ord-quiz</a>
        <button class="btn read" id="nbQuiz">🃏 Øv mine ord</button>
        <button class="btn ghost sm" id="nbCopy">📋 Kopiér listen</button>
        <button class="btn ghost sm" id="nbCsv">⬇️ Download til Excel</button>` : ""}
      </div>
      <label class="tick" style="margin-top:12px"><input type="checkbox" id="nbAuto" ${nbAutoOn() ? "checked" : ""}> <span><b>Gem automatisk, når jeg markerer et ord</b><br><span class="small muted">Dobbeltklik på et ord (computer), eller tryk og hold på ordet (iPad/telefon) – så gemmes ordet, betydningen og sætningen med det samme. Slået fra: du får en knap ➕ Gem i stedet.</span></span></label>
      ${L.length ? `<input id="nbQ" class="nb-in" type="search" placeholder="🔎 Søg i mine ord" style="margin:14px 0 0">
      <div class="card nb-list">${L.map((w, i) => `<div class="nb-row" data-nb-k="${esc((w.da + " " + w.en + " " + (w.ex || "") + " " + (w.exEn || "")).toLowerCase())}">
          <button class="say" data-nb-say="${i}" aria-label="Lyt til ordet" title="Lyt">🔊</button>
          <div class="nb-txt" data-keep><b>${esc(w.da)}</b> <span class="nb-en">= ${esc(w.en || "…")}</span>
            ${w.ex ? `<div class="small">${esc(w.ex)}</div>` : ""}
            ${w.exEn ? `<div class="small nb-exen" lang="en">🇬🇧 ${esc(w.exEn)}</div>` : ""}
            <div class="small muted">${esc(w.d || "")}${w.src ? ` · <a href="#/${esc(w.src)}">${esc(w.title || "Opgaven")}</a>` : ""}</div></div>
          <button class="nb-act" data-nb-edit="${i}" aria-label="Ret" title="Ret">✏️</button>
          <button class="nb-act" data-nb-del="${i}" aria-label="Slet" title="Slet">🗑️</button></div>`).join("")}
        <p class="muted nb-none" hidden>Ingen ord passer til søgningen.</p></div>
      <p class="small muted" style="margin-top:10px">Ordene gemmes i denne browser og kommer med, når du gemmer en fil under <a href="#/backup">💾 Gem / hent fremskridt</a>.</p>`
      : `<div class="card" style="margin-top:14px"><p style="margin:0">Du har ikke gemt nogen ord endnu. Prøv at åbne en læseopgave og tryk på <b>📝 Nyt ord</b>.</p></div>`}`;
    $("#nbAuto").onchange = e => setPref(NB_AUTO, e.target.checked ? "1" : "0");
    // Older words without the sentence in English: fill them in quietly.
    const missing = L.filter(w => w.ex && !w.exEn);
    if (missing.length) (async () => { let ch = false; for (const w of missing.slice(0, 15)) ch = (await nbFillEn(w)) || ch; if (ch && location.hash === "#/mineord") notebookPage(); })();
    if (!L.length) return;
    $("#nbQ").oninput = e => {
      const q = e.target.value.trim().toLowerCase(); let n = 0;
      $$(".nb-row").forEach(r => { const on = !q || r.dataset.nbK.includes(q); r.hidden = !on; n += on; });
      $(".nb-none").hidden = n > 0;
    };
    $$("[data-nb-say]").forEach(b => b.onclick = () => { if (!speak(L[+b.dataset.nbSay].da, null, 0.8)) toast("Din browser kan ikke læse op."); });
    $$("[data-nb-edit]").forEach(b => b.onclick = () => nbForm("", +b.dataset.nbEdit));
    $$("[data-nb-del]").forEach(b => b.onclick = () => {
      const w = L[+b.dataset.nbDel];
      if (confirm(`Slet "${w.da}" fra Mine ord?`)) { nbDelMark(w); L.splice(+b.dataset.nbDel, 1); save(); notebookPage(); }
    });
    const asText = () => L.map(w => `${w.da} = ${w.en}${w.ex ? `\n   ${w.ex}` : ""}${w.exEn ? `\n   ${w.exEn}` : ""}`).join("\n");
    $("#nbCopy").onclick = () => {
      const t = asText();
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast("📋 Listen er kopieret."), () => openEnPop("📋 Mine ord", `<textarea class="nb-in" rows="12" readonly>${esc(t)}</textarea>`, true));
    };
    $("#nbCsv").onclick = async () => {
      const b = $("#nbCsv"), old = b.textContent;
      b.disabled = true; b.textContent = "⏳ Oversætter sætningerne …";
      // Translate the sentences that are still missing (at most 60 per download).
      for (const w of L.filter(x => x.ex && !x.exEn).slice(0, 60)) await nbFillEn(w);
      const rows = [["Dansk", "Betydning", "Sætning", "Sætningen på engelsk", "Dato", "Opgave"], ...L.map(w => [w.da, w.en, w.ex, w.exEn, w.d, w.title])];
      const a = document.createElement("a");
      a.href = URL.createObjectURL(xlsxBlob(rows, "Mine ord")); a.download = "mine-ord-danskklar.xlsx";
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      b.disabled = false; b.textContent = old;
      if (location.hash === "#/mineord") notebookPage();
    };
    $("#nbQuiz").onclick = () => { location.hash = "#/mineord/quiz"; };
  }

  // 🃏 Flashcards: see the Danish word, think of the meaning, then turn the card.
  function nbQuiz() {
    const L = nb();
    let cards = shuffle(L.map((w, i) => i)), n = 0, known = 0;
    const again = [];
    const head = `<a class="back" href="#/mineord">← Mine ord</a><h1>🃏 Øv mine ord</h1>`;
    function show() {
      if (n >= cards.length && again.length) cards = cards.concat(again.splice(0));
      if (n >= cards.length) {
        app.innerHTML = `${head}<div class="card stage"><div class="word-big">🎉</div><p>Du kunne <b>${known}</b> af ${L.length} ord første gang.</p>
          <div class="row" style="justify-content:center"><button class="btn read" id="nbAgain">🔁 Øv igen</button><a class="btn ghost" href="#/mineord">📒 Mine ord</a></div></div>`;
        $("#nbAgain").onclick = nbQuiz;
        if (known) { addXP(Math.min(20, known), "Mine ord"); renderStats(); save(); };
        return;
      }
      const w = L[cards[n]];
      app.innerHTML = `${head}<div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="pill">${n + 1}/${cards.length}</span><span class="pill">✅ ${known}</span></div>
        <div class="card stage nb-card"><div class="word-big" data-keep>${esc(w.da)}</div>
          <button class="btn ghost sm" id="nbSay">🔊 Lyt</button>
          <p class="muted" id="nbAsk">Hvad betyder ordet?</p>
          <div id="nbAns" data-keep hidden><p class="nb-ans">${esc(w.en || "…")}</p>${w.ex ? `<p class="small muted">${esc(w.ex)}</p>` : ""}</div>
          <div class="row" style="justify-content:center" id="nbBtns"><button class="btn write" id="nbShow">👀 Vis betydningen</button></div></div>`;
      $("#nbSay").onclick = () => speak(w.da, null, 0.8);
      $("#nbShow").onclick = () => {
        $("#nbAns").hidden = false; $("#nbAsk").hidden = true;
        $("#nbBtns").innerHTML = `<button class="btn read" id="nbYes">✅ Det kunne jeg</button><button class="btn ghost" id="nbNo">🔁 Øv igen</button>`;
        $("#nbYes").onclick = () => { if (n < L.length) known++; n++; show(); };
        $("#nbNo").onclick = () => { again.push(cards[n]); n++; show(); };
      };
    }
    show();
  }

  // ---------- ☁️ Valgfrit login og synkronisering (Firebase) ----------
  // Optional: the app works fully without it. A user who logs in (Google, or a login link by e-mail)
  // gets the progress and Mine ord kept in sync on all devices. The whole save is one Firestore document
  // users/{uid}; every write is read-merge-write in a transaction, so two devices never overwrite each
  // other. Turned on by filling in PD2.FIREBASE in js/cloud-config.js – until then nothing is loaded.
  const FB = PD2.FIREBASE && PD2.FIREBASE.apiKey ? PD2.FIREBASE : null;
  const FB_VER = "10.12.2";
  const cloud = { user: null, ready: false, loading: null, auth: null, db: null, pushT: null, lastPull: 0, pending: null, status: "", busy: false };
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("net")); document.head.appendChild(s); });
  function cloudLoad() {
    if (!FB) return Promise.reject(new Error("off"));
    return cloud.loading || (cloud.loading = (async () => {
      const base = `https://www.gstatic.com/firebasejs/${FB_VER}/`;
      if (!window.firebase) await loadScript(base + "firebase-app-compat.js");
      await Promise.all([loadScript(base + "firebase-auth-compat.js"), loadScript(base + "firebase-firestore-compat.js")]);
      if (!firebase.apps.length) firebase.initializeApp(FB);
      cloud.auth = firebase.auth(); cloud.db = firebase.firestore();
      try { cloud.auth.languageCode = "da"; } catch (e) { /* ignore */ }
      if (cloud.auth.isSignInWithEmailLink(location.href)) await cloudFinishLink(location.href, true);
      try { await cloud.auth.getRedirectResult(); } catch (e) { cloudErr(e); }
      await new Promise(res => cloud.auth.onAuthStateChanged(u => {
        const was = cloud.user && cloud.user.uid;
        cloud.user = u;
        if (u) { setPref("dk-cloud", "1"); if (was !== u.uid) cloudPull(true); }
        cloudPaint(); res();
      }));
    })().catch(e => { cloud.loading = null; throw e; }));
  }
  const cloudRef = () => cloud.db.collection("users").doc(cloud.user.uid);
  const clock = () => new Date().toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
  function cloudStatus(t) { cloud.status = t; const el = $("#cloudStatus"); if (el) el.textContent = t; }
  function cloudErr(e) {
    const c = (e && e.code) || "", msg = {
      "auth/popup-closed-by-user": "Login blev afbrudt.", "auth/cancelled-popup-request": "Login blev afbrudt.",
      "auth/invalid-email": "E-mailadressen ser forkert ud.", "auth/invalid-action-code": "Linket er brugt eller for gammelt. Bed om et nyt.",
      "auth/expired-action-code": "Linket er for gammelt. Bed om et nyt.", "auth/network-request-failed": "Ingen internetforbindelse.",
      "auth/too-many-requests": "For mange forsøg. Vent lidt, og prøv igen.", "auth/requires-recent-login": "Log ud og ind igen, og prøv så igen.",
      "auth/unauthorized-domain": "Login er ikke sat op til denne adresse endnu.", "unavailable": "Ingen forbindelse til serveren – prøver igen senere."
    }[c] || "Noget gik galt. Prøv igen om lidt.";
    cloudStatus("⚠️ " + msg);
    if (!/closed-by-user|cancelled-popup/.test(c)) toast("⚠️ " + msg);
  }
  // Merge the cloud copy into this device and write the result back – in one transaction.
  async function cloudSync() {
    if (!cloud.user || cloud.busy) return;
    cloud.busy = true; clearTimeout(cloud.pushT);
    try {
      const mine = JSON.parse(JSON.stringify(S));
      const merged = await cloud.db.runTransaction(async tx => {
        const snap = await tx.get(cloudRef()), d = snap.exists ? snap.data() : null;
        const remote = d && d.data ? JSON.parse(d.data) : null;
        const m = remote ? mergeState(mine, remote) : fixState(mine), txt = JSON.stringify(m);
        if (txt.length > 950000) throw Object.assign(new Error("big"), { code: "big" });
        if (!d || d.data !== txt) tx.set(cloudRef(), { data: txt, updated: Date.now(), app: APP_VERSION });
        return m;
      });
      cloud.ready = true;
      // Changes from the other device: use them now, or – in the middle of an exercise – on the next page.
      if (JSON.stringify(merged) !== JSON.stringify(mine)) { cloud.pending = merged; cloudApply(); }
      cloudStatus(`✅ Synkroniseret kl. ${clock()}`);
    } catch (e) {
      if (e && e.code === "big") cloudStatus("⚠️ Dit fremskridt er for stort til at blive gemt i skyen. Gem en fil i stedet.");
      else cloudErr(e);
    } finally { cloud.busy = false; cloud.lastPull = Date.now(); }
  }
  const cloudPull = () => { cloudStatus("⏳ Synkroniserer …"); return cloudSync(); };
  const QUIET_PAGES = /^#?\/?(|start|reading|writing|speaking|games|grammar|ordlister|progress|mineord|konto|backup|settings|help|about|legal|news|review|plan|mistakes|lyt|lyt-r|tal|fvu|pd3guide)$/;
  function cloudApply(force) {
    if (!cloud.pending) return;
    const h = location.hash.replace(/^#\/?/, "");
    if (!force && !QUIET_PAGES.test(h)) return; // wait until the user leaves the exercise
    const m = cloud.pending; cloud.pending = null;
    S = fixState(mergeState(S, m));
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
    renderStats();
    if (!force) route();
  }
  // Called by route() before a page is drawn.
  function cloudBeforeRoute() { if (cloud.pending) cloudApply(true); }
  function cloudChanged() {
    if (!cloud.user || !cloud.ready) return;
    clearTimeout(cloud.pushT);
    cloud.pushT = setTimeout(cloudSync, 15000);
  }
  document.addEventListener("visibilitychange", () => {
    if (!cloud.user) return;
    if (document.hidden) { if (cloud.pushT) cloudSync(); }
    else if (Date.now() - cloud.lastPull > 30000) cloudSync();
  });
  async function cloudGoogle() {
    try {
      await cloudLoad();
      const p = new firebase.auth.GoogleAuthProvider();
      try { await cloud.auth.signInWithPopup(p); }
      catch (e) { if (/popup-blocked|operation-not-supported/.test(e.code || "")) await cloud.auth.signInWithRedirect(p); else throw e; }
    } catch (e) { cloudErr(e); }
  }
  async function cloudSendLink(email) {
    try {
      await cloudLoad();
      await cloud.auth.sendSignInLinkToEmail(email, { url: location.origin + location.pathname + "?login=1", handleCodeInApp: true });
      setPref("dk-cloud-email", email);
      cloudStatus(`📧 Vi har sendt et login-link til ${email}. Åbn mailen, og tryk på linket.`);
      toast("📧 Login-linket er sendt");
    } catch (e) { cloudErr(e); }
  }
  async function cloudFinishLink(link, landing) {
    try {
      if (!cloud.auth.isSignInWithEmailLink(link)) { toast("Det ligner ikke et login-link fra DanskKlar."); return; }
      let email = pref("dk-cloud-email");
      if (!email) email = (prompt("Skriv den e-mailadresse, du fik linket til:") || "").trim();
      if (!email) return;
      await cloud.auth.signInWithEmailLink(email, link);
      setPref("dk-cloud-email", "");
      toast("✅ Du er logget ind");
    } catch (e) { cloudErr(e); }
    finally { if (landing) history.replaceState(null, "", location.pathname + "#/konto"); }
  }
  async function cloudLogout() {
    if (!cloud.auth) return;
    if (cloud.pushT) await cloudSync();
    await cloud.auth.signOut(); setPref("dk-cloud", ""); cloud.ready = false;
    toast("Du er logget ud. Dit fremskridt er stadig på denne enhed.");
    cloudPaint();
  }
  async function cloudDelete() {
    if (!cloud.user || !confirm("Slet din konto og alle dine data i skyen?\n\nDit fremskridt på denne enhed bliver ikke slettet.")) return;
    try {
      await cloudRef().delete();
      await cloud.user.delete();
      setPref("dk-cloud", ""); cloud.ready = false;
      toast("🗑️ Din konto og dine data i skyen er slettet.");
    } catch (e) {
      if (e && e.code === "auth/requires-recent-login") { toast("Dine data i skyen er slettet. Log ind igen for at slette selve kontoen."); await cloud.auth.signOut(); setPref("dk-cloud", ""); }
      else cloudErr(e);
    }
    cloudPaint();
  }
  function cloudPaint() { const h = location.hash; if (h === "#/konto") kontoPage(); else if (h === "" || h === "#/" || h === "#/settings") route(); }
  function kontoPage() {
    if (!FB) { app.innerHTML = `<a class="back" href="#/">← Forside</a><h1>☁️ Log ind</h1><div class="card"><p>Login er ikke slået til endnu. Du kan flytte dit fremskridt med en fil under <a href="#/backup">💾 Gem / hent fremskridt</a>.</p></div>`; return; }
    const u = cloud.user;
    app.innerHTML = `<a class="back" href="#/">← Forside</a>
      <h1>☁️ ${u ? "Din konto" : "Log ind og synkroniser"}</h1>
      ${u ? `<div class="card">
          <p style="margin-top:0">Du er logget ind som <b>${esc(u.email || u.displayName || "dig")}</b>.</p>
          <p class="small muted">Dit fremskridt, dine prøveresultater og 📒 Mine ord synkroniseres automatisk mellem alle de enheder, hvor du er logget ind. Log ind med den samme konto på din telefon og din computer.</p>
          <p id="cloudStatus" role="status" style="font-weight:700">${esc(cloud.status || "")}</p>
          <div class="row"><button class="btn write" id="cSync">🔄 Synkroniser nu</button><button class="btn ghost" id="cOut">Log ud</button></div>
        </div>
        <div class="card" style="margin-top:14px"><h2>Slet konto</h2>
          <p class="small">Sletter din konto og alle dine data i skyen. Fremskridtet på denne enhed bliver ikke slettet.</p>
          <button class="btn ghost sm" id="cDel">🗑️ Slet min konto og mine data</button></div>`
      : `<p class="muted">Helt valgfrit – appen virker også uden login. Logger du ind, følger dit fremskridt, dine prøveresultater og 📒 Mine ord med på <b>alle dine enheder</b> (fx telefon og computer). Det du allerede har øvet, bliver flettet sammen – intet går tabt.</p>
        <div class="card">
          <button class="btn write" id="cGoogle" style="width:100%">Fortsæt med Google</button>
          <p class="small muted" style="text-align:center;margin:12px 0">eller få et login-link på e-mail (ingen adgangskode)</p>
          <div class="row"><input id="cEmail" class="nb-in" type="email" autocomplete="email" placeholder="din@email.dk" style="flex:1;min-width:200px"><button class="btn read" id="cSend">📧 Send login-link</button></div>
          <p id="cloudStatus" role="status" class="small" style="font-weight:700">${esc(cloud.status || "")}</p>
          <details class="small"><summary>Bruger du appen fra hjemmeskærmen på iPhone/iPad?</summary>
            <p>Linket i mailen åbner Safari, ikke appen. Tryk og hold på linket i mailen, vælg <b>Kopiér</b>, og sæt det ind her:</p>
            <div class="row"><input id="cLink" class="nb-in" placeholder="Sæt login-linket ind her" style="flex:1;min-width:200px"><button class="btn ghost sm" id="cUse">Log ind</button></div></details>
        </div>
        <p class="small muted" style="margin-top:12px">Vi gemmer kun din e-mailadresse og dit fremskridt i appen – i Googles Firebase-tjeneste i EU. Du kan til enhver tid logge ud eller slette din konto og dine data. Læs mere under <a href="#/legal">⚖️ Privatliv</a>.</p>`}`;
    if (u) {
      $("#cSync").onclick = cloudPull; $("#cOut").onclick = cloudLogout; $("#cDel").onclick = cloudDelete;
      return;
    }
    $("#cGoogle").onclick = cloudGoogle;
    const send = () => { const e = $("#cEmail").value.trim(); if (!/^\S+@\S+\.\S+$/.test(e)) { toast("Skriv din e-mailadresse."); $("#cEmail").focus(); return; } cloudSendLink(e); };
    $("#cSend").onclick = send;
    $("#cEmail").addEventListener("keydown", e => { if (e.key === "Enter") send(); });
    $("#cUse").onclick = async () => { const l = $("#cLink").value.trim(); if (!l) return; await cloudLoad().catch(cloudErr); if (cloud.auth) cloudFinishLink(l); };
    if (!cloud.auth) { cloudStatus("⏳ Indlæser …"); cloudLoad().then(() => { if (!cloud.user) cloudStatus(""); }).catch(() => cloudStatus("⚠️ Ingen internetforbindelse – login kræver internet.")); }
  }

  // ---------- ← Tilbage at the bottom of every page ----------
  // Mirrors the page's own "← …" link at the top (so it goes to the same place), plus "↑ Til toppen".
  // Kept up to date while exercises and games redraw the page. Not shown on the home and start pages.
  const bottomBack = $("#bottomBack");
  function paintBottomBack() {
    if (!bottomBack) return;
    const h = location.hash.replace(/^#\/?/, "");
    const top = app.querySelector("a.back");
    if (h === "" || h === "start") { bottomBack.hidden = true; return; }
    const href = top ? top.getAttribute("href") : "#/", label = top ? top.textContent.trim() : "← Forside";
    const key = href + "|" + label;
    if (bottomBack.dataset.k !== key) {
      bottomBack.dataset.k = key;
      bottomBack.innerHTML = `<a class="btn ghost" href="${esc(href)}">${esc(/^←/.test(label) ? label : "← " + label)}</a><button type="button" class="btn ghost" data-totop>↑ Til toppen</button>`;
      bottomBack.querySelector("[data-totop]").onclick = () => { window.scrollTo({ top: 0, behavior: "smooth" }); app.focus({ preventScroll: true }); };
    }
    bottomBack.hidden = false;
  }
  let bbT = null;
  new MutationObserver(() => { clearTimeout(bbT); bbT = setTimeout(paintBottomBack, 60); }).observe(app, { childList: true, subtree: true });
  addEventListener("hashchange", () => setTimeout(paintBottomBack, 80));
  addEventListener("resize", () => { clearTimeout(bbT); bbT = setTimeout(paintBottomBack, 200); });

  // ---------- Boot ----------
  $("#footYear").textContent = new Date().getFullYear();
  // Footer shortcuts to a section of the legal page.
  $$(".site-foot [data-legal]").forEach(l => l.onclick = e => {
    e.preventDefault();
    const go = () => { const t = document.getElementById(l.dataset.legal); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); };
    if (location.hash === "#/legal") go(); else { location.hash = "#/legal"; setTimeout(go, 80); }
  });
  touchDay(); save(); renderStats();
  const opening = location.hash.replace(/^#\/?/, "");
  if (!hasChosen() && opening === "") location.replace("#/start");
  else markChosen();
  route();
  luckSplash();
  if (FB && (pref("dk-cloud") === "1" || /[?&](oobCode|login)=/.test(location.search))) cloudLoad().then(() => { if (/[?&]oobCode=/.test(location.search) || location.hash === "#/konto") cloudPaint(); }).catch(() => { /* offline: try again next time */ });

  // 🍀 A short animated "Held og lykke!" greeting, once per visit (browser tab session).
  // It never blocks clicks, fades out by itself and can be tapped away.
  function luckSplash() {
    if (onceThisVisit("dk-luck")) return;
    const subs = ["Du kan godt!", "Øvelse gør mester.", "Et skridt ad gangen – du klarer det!", "Hver dag lidt bedre.", "Tro på dig selv!"];
    splash("🍀", "Held og lykke!", subs[Math.floor(Math.random() * subs.length)], ["🍀", "⭐", "🇩🇰", "✨", "🍀", "💪", "⭐", "✨"], 3200);
  }

  // 🙏 "Tak for i dag!" when someone is about to leave. Browsers do not let a page show its own
  // message while a tab closes, so on computers we show it when the mouse heads for the tab bar or
  // the close button (after at least 15 seconds on the site, once per visit). Not shown on phones.
  const arrived = Date.now();
  if (window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches) {
    document.addEventListener("mouseout", e => {
      if (e.relatedTarget || e.clientY > 0 || Date.now() - arrived < 15000 || document.querySelector(".luck")) return;
      if (onceThisVisit("dk-bye")) return;
      const xp = S.xpDay && S.xpDay.date === today() ? S.xpDay.xp : 0;
      splash("🙏", "Tak for i dag!", xp > 0 ? `Du har fået ${xp} XP i dag – flot arbejde! Vi ses snart igen 👋` : "Tak fordi du øver dansk med DanskKlar. Vi ses snart igen 👋",
        ["💙", "⭐", "🇩🇰", "✨", "👋", "💙", "⭐", "✨"], 5000);
    });
  }

  function onceThisVisit(key) {
    try { if (sessionStorage.getItem(key)) return true; sessionStorage.setItem(key, "1"); } catch (e) { /* show anyway */ }
    return false;
  }
  function splash(icon, title, sub, bits, ms) {
    const el = document.createElement("div");
    el.className = "luck no-tr"; el.setAttribute("role", "status"); el.setAttribute("lang", "da");
    el.innerHTML = `<div class="luck-card"><div class="luck-clover" aria-hidden="true">${icon}</div>
        <div class="luck-title">${esc(title)}</div><div class="luck-sub">${esc(sub)}</div></div>
      ${bits.map((b, i) => `<span class="luck-bit" aria-hidden="true" style="--i:${i};--x:${Math.round((i - 3.5) * 13)}vw">${b}</span>`).join("")}`;
    document.body.appendChild(el);
    const bye = () => { el.classList.add("out"); setTimeout(() => el.remove(), 600); };
    el.querySelector(".luck-card").addEventListener("click", bye);
    setTimeout(bye, ms);
  }
})();
