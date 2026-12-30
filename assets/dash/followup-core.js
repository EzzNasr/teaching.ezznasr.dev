/* Follow-up page (dashboard/followup.html): page state, building elements, lesson names, school years and times.

   The page is the files assets/dash/followup-*.js, loaded in the order followup.html lists them. They share
   window.FollowupPage. They rely on window.FollowupLogic (assets/followup-logic.js) and window.FollowupTemplates
   (assets/followup-templates.js); what the page assumes those return is all in followup-adapters.js.

   ?mock=1  -> loads dashboard/_fixtures/followup-overview.json, fakes the write actions in memory and skips
               sign-in. Nothing real is read or written.
   Otherwise the page calls the server through AuthEngine.adminCall, like the lesson access page.
   The page never sends anything itself: the only way out is a wa.me link the owner taps. */
(function (Followup) {
  "use strict";

  Followup.el = el; Followup.$ = $; Followup.clear = clear; Followup.clone = clone; Followup.pkOf = pkOf;
  Followup.lessonSlug = lessonSlug; Followup.lessonNo = lessonNo; Followup.pretty = pretty;
  Followup.titleCase = titleCase; Followup.lessonTitle = lessonTitle; Followup.lessonLabel = lessonLabel;
  Followup.lessonChip = lessonChip; Followup.loadTitles = loadTitles; Followup.yearOfStudent = yearOfStudent;
  Followup.yearOfLesson = yearOfLesson; Followup.yearRank = yearRank; Followup.yearLabel = yearLabel;
  Followup.lessonYear = lessonYear; Followup.offYear = offYear; Followup.yearKeys = yearKeys;
  Followup.setYear = setYear; Followup.cairo = cairo; Followup.hhmm = hhmm; Followup.timeAr = timeAr;
  Followup.tt = tt; Followup.fmtTime12 = fmtTime12; Followup.tzLabel = tzLabel; Followup.wallOf = wallOf;
  Followup.weekdayOfYmd = weekdayOfYmd; Followup.dayWord = dayWord; Followup.whenText = whenText;
  Followup.dmOf = dmOf; Followup.weekOfYmd = weekOfYmd; Followup.nowD = nowD;

  var MOCK = /[?&]mock=1\b/.test(location.search);
  Followup.MOCK = MOCK;
  var L = function () { return window.FollowupLogic || {}; };
  Followup.L = L;
  var T = function () { return window.FollowupTemplates || {}; };
  Followup.T = T;

  var DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  Followup.DAYS_AR = DAYS_AR;
  var NONE_TAB = "__none";
  Followup.NONE_TAB = NONE_TAB;
  var TODAY_TAB = "__today";
  Followup.TODAY_TAB = TODAY_TAB;   // the "what to do now" inbox, only when window.FollowupEvents is loaded
  var TZ_LABEL = "Alex";       // every time zone a person reads says this (owner decision); overview.tz_label wins when present
  var NEG_SESSION = { session_unwatched: 1, session_locked: 1, session_unfinished: 1 };
  Followup.NEG_SESSION = NEG_SESSION;

  var STATE = {
    session: null, data: null, fetchedAt: 0, loading: false,
    tab: null, open: null, filter: "all", q: "",
    contact: "all",          // parent-contact filter: "all" | "pending" (not contacted) | "contacted"   (kept in the URL hash: cf=)
    sort: "default",         // "default" | "nc" = not-contacted first, then most problems (kept in the URL hash: sort=nc)
    hashRead: false,
    borrow: null,            // unclassified tab: group key whose lesson roles are used (local only)
    adding: {},              // group key -> true while the blank "add lesson" picker is shown
    editTime: {},            // group key -> true while the weekday/time editor is shown
    lessonQ: {},             // lesson-picker search text, by picker id
    sheetClose: null, view: null,
    year: "all",             // global year filter: "all" or a year key (see "year" below; persisted in localStorage)
    step: null,              // event key shown in the hero card instead of the group's phase (deep link / "also waiting" tap)
    focus: null,             // {keys:{pk:1}, label} narrows the student list to one event's students (walk-through fallback)
  };
  Followup.STATE = STATE;
  Followup.TITLES = {};           // lesson path -> real lesson name (assets/lesson-titles.json, built by tools/seo/seo_build.py)
  try { STATE.year = localStorage.getItem("fu-year") || "all"; } catch (e) {}   // load() drops a year that is not on the bar

  // ---- tiny DOM helpers ------------------------------------------------------------------------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") n.className = v;
      else if (k === "value") n.value = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.indexOf("on") === 0 && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === "object" && c.nodeType ? c : document.createTextNode(String(c)));
    });
    return n;
  }
  function $(id) { return document.getElementById(id); }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pkOf(phone) {
    var f = L().phoneKey;
    return f ? f(phone) : String(phone || "").replace(/\D/g, "").slice(-10);
  }
  function lessonSlug(p) { return String(p || "").split("/").pop(); }
  function lessonNo(p) {
    var slug = lessonSlug(p), c = /chapter-(\d+)/i.exec(slug), m = /lesson-(\d+)/i.exec(slug);
    if (!m) return "";
    return (c ? "الفصل " + c[1] + " · " : "") + "الدرس " + m[1];
  }
  function pretty(p) { return lessonTitle(p); }

  // ---- lesson names (never show the folder slug when a real name is known) -----------------------
  function titleCase(t) { return t.replace(/\b([a-z])([a-z]*)/g, function (_, a, b) { return a.toUpperCase() + b; }); }
  // "Chapter 2 Lesson 1 – Personal information" -> "Personal information"
  function stripNumbering(t) { return String(t || "").replace(/^\s*(chapter\s*\d+\s*)?lesson\s*\d+\s*[\u2013\u2014:\-]*\s*/i, "").trim(); }
  function lessonTitle(p) {
    if (!p) return "";
    var t = Followup.TITLES[p];
    if (t) return stripNumbering(t) || t;
    var slug = lessonSlug(p).replace(/^chapter-\d+-/i, "").replace(/^lesson-\d+-?/i, "");   // unknown lesson: tidy the slug
    return titleCase(slug.replace(/-/g, " ").trim());
  }
  // "Ch 2 · L1 — Personal information"
  function lessonLabel(p) {
    if (!p) return "";
    var slug = lessonSlug(p), c = /chapter-(\d+)/i.exec(slug), m = /lesson-(\d+)/i.exec(slug);
    var num = (c ? "Ch " + c[1] + (m ? " · " : "") : "") + (m ? "L" + m[1] : "");
    var t = lessonTitle(p);
    return num && t ? num + " \u2014 " + t : (t || num);
  }
  function lessonChip(p) { return el("span", { class: "fu-lname", dir: "ltr", title: lessonSlug(p) }, [lessonLabel(p)]); }
  function loadTitles() {
    return fetch("/assets/lesson-titles.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { Followup.TITLES = j || {}; }, function () { Followup.TITLES = {}; });
  }

  // ---- year ---------------------------------------------------------------------------------------
  // Keys: "1" "2" "3" = Senior N, "p3" = Prep 3, "eng" / "other" = the sign-up choices that are not a school year.
  function yearKey(label) {   // a label from assets/grades.js -> its key
    var m = /^(Prep|Senior) (\d+)$/.exec(label);
    return m ? (m[1] === "Prep" ? "p" : "") + m[2] : label === "Engineering Student" ? "eng" : label === "Other" ? "other" : "";
  }
  function yearOfStudent(st) {
    var t = String((st && st.year) || "").trim().replace(/[\u0661-\u0663]/g, function (c) { return String(c.charCodeAt(0) - 0x660); });
    var k = yearKey(t); if (k) return k;
    var m = /(^|\D)([123])(\D|$)/.exec(t);
    return m ? m[2] : "";
  }
  function yearOfLesson(p) { return yearKey(window.Grades.ofPath(p)); }   // "" = a lesson for every year
  function yearRank(k) { return k === "eng" ? 200 : k === "other" ? 201 : k.charAt(0) === "p" ? +k.slice(1) : k ? 100 + +k : 900; }
  function yearLabel(k) {
    return k === "all" ? "الكل" : k === "eng" ? "طلاب هندسة" : k === "other" ? "سنة تانية" : k.charAt(0) === "p" ? "بريب " + k.slice(1) : "سينيور " + k;
  }
  // The school year the lessons are narrowed to; "" when every lesson stays (all / engineering / other).
  function lessonYear() { return /^p?\d+$/.test(STATE.year) ? STATE.year : ""; }
  function offYear(p) { var y = yearOfLesson(p), want = lessonYear(); return !!(p && y && want && y !== want); }
  // The years on the bar. A teacher: the ones his subjects have lessons in. The owner: also his students' years.
  function yearKeys() {
    var paths = Object.keys(Followup.TITLES).concat((STATE.data.all_lessons || []).map(function (l) { return l.path; }));
    var scope = window.StaffGuard ? window.StaffGuard.STATE.scope : [], keys = window.Grades.tabs(paths, scope).map(yearKey);
    if (!window.Grades.isScoped(scope) || !paths.length) Followup.everyone().forEach(function (m) { keys.push(yearOfStudent(Followup.studentOf(m))); });
    return keys.filter(function (k, i) { return k && keys.indexOf(k) === i; }).sort(function (a, b) { return yearRank(a) - yearRank(b); });
  }
  function setYear(k) {
    STATE.year = k; STATE.open = null; STATE.filter = "all"; STATE.q = "";
    try { localStorage.setItem("fu-year", k); } catch (e) {}
    if (STATE.data) {
      var tabs = Followup.visibleTabKeys();
      if (tabs.length && tabs.indexOf(STATE.tab) < 0 && STATE.tab !== TODAY_TAB) STATE.tab = tabs[0];   // nothing visible: keep the tab so switching back restores it
      if (STATE.borrow && Followup.visibleGroups().every(function (g) { return g.key !== STATE.borrow; })) STATE.borrow = (Followup.visibleGroups()[0] || {}).key || null;
      Followup.writeHash(); Followup.renderYearBar(); Followup.renderTabs(); Followup.renderPage(); window.scrollTo(0, 0);
      Followup.checkYearLessons();
    }
  }

  // ---- Cairo time -----------------------------------------------------------------------------
  function cairo(date) {
    var parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return { h: +o.hour % 24, m: +o.minute };
  }
  function hhmm(date) { var c = cairo(date); return String(c.h).padStart(2, "0") + ":" + String(c.m).padStart(2, "0"); }
  function timeAr(t) {
    var m = /^(\d{2}):(\d{2})$/.exec(t || ""); if (!m) return "";
    var h = +m[1], ap = h >= 12 ? "م" : "ص";
    return ((h % 12) || 12) + ":" + m[2] + " " + ap;
  }
  // Display is 12-hour, storage stays "HH:MM". lang "ar" -> ص/م, else AM/PM. "" for bad input.
  // Arabic / English (assets/i18n.js): screen words built here from pieces (day + time) are made in the chosen language.
  function I18N() { return typeof window !== "undefined" && window.I18n ? window.I18n : null; }
  function tt(s) { return I18N() ? I18N().t(s) : s; }
  function fmtTime12(t, lang) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t == null ? "" : t).trim()); if (!m) return "";
    var H = +m[1]; if (H > 23 || +m[2] > 59) return "";
    var ar = lang === "ar" && !(typeof window !== "undefined" && window.I18n && window.I18n.lang() === "en");   // self-contained: tests lift this function out
    return ((H % 12) || 12) + ":" + m[2] + " " + (H >= 12 ? (ar ? "م" : "PM") : (ar ? "ص" : "AM"));
  }
  function tzLabel() { return (STATE.data && STATE.data.tz_label) || TZ_LABEL; }
  // ISO instant -> {ymd, hhmm} on the Alex wall clock
  function wallOf(iso) {
    var d = iso instanceof Date ? iso : new Date(iso); if (isNaN(d)) return null;
    var c = cairo(d), ymd = L().cairoToday ? L().cairoToday(d) : d.toISOString().slice(0, 10);
    return { ymd: ymd, hhmm: String(c.h).padStart(2, "0") + ":" + String(c.m).padStart(2, "0"), date: d };
  }
  function weekdayOfYmd(ymd) { var p = String(ymd).split("-").map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); }
  // "النهارده" / "بكرة" / "امبارح" / "الخميس"  (day word only, for short lines)
  function dayWord(ymd) {
    if (!ymd) return "";
    var today = L().cairoToday ? L().cairoToday(nowD()) : "", add = function (n) { var p = today.split("-").map(Number), t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return t.toISOString().slice(0, 10); };
    if (today && ymd === today) return tt("النهارده");
    if (today && ymd === add(1)) return tt("بكرة");
    if (today && ymd === add(-1)) return tt("امبارح");
    return tt(DAYS_AR[weekdayOfYmd(ymd)]);
  }
  // "الخميس 4:00 م Alex"
  function whenText(iso, withTz) {
    var w = wallOf(iso); if (!w) return "";
    return dayWord(w.ymd) + " " + fmtTime12(w.hhmm, "ar") + (withTz === false ? "" : " " + tzLabel());
  }
  function dmOf(v) { var m = /(\d{4})-(\d{2})-(\d{2})/.exec(String(v || "")); return m ? (+m[3]) + "/" + (+m[2]) : ""; }
  function weekOfYmd(ymd) {
    var p = ymd.split("-").map(Number), dow = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(), back = (dow + 1) % 7;
    function add(n) { var t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return t.getUTCFullYear() + "-" + String(t.getUTCMonth() + 1).padStart(2, "0") + "-" + String(t.getUTCDate()).padStart(2, "0"); }
    return { start: add(-back), end: add(-back + 6) };
  }
  function nowD() {
    var d = STATE.data;
    var base = d && d.now ? Date.parse(d.now) : Date.now();
    return new Date(base + (d ? Date.now() - STATE.fetchedAt : 0));
  }
})(window.FollowupPage = window.FollowupPage || {});
