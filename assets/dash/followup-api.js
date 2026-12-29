/* Follow-up page: calling the server, and the pretend server used with ?mock=1. */
(function (Followup) {
  "use strict";

  var MOCK = Followup.MOCK, L = Followup.L, STATE = Followup.STATE, clone = Followup.clone, pkOf = Followup.pkOf,
      lessonSlug = Followup.lessonSlug, weekOfYmd = Followup.weekOfYmd;

  Followup.api = api; Followup.errText = errText;

  // ---- api -------------------------------------------------------------------------------------
  var MK = { base: null, data: null, baseCan: {}, req: {}, log: {}, month: {}, sum: null, mplans: {} };
  function mockLoad() {
    var p = MK.data ? Promise.resolve() : fetch("_fixtures/followup-overview.json", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("fixture " + r.status); return r.json();
    }).then(function (j) { MK.data = applyScenario(j); MK.log = clone(MK.data.parent_log || {}); })
      .then(function () { return fetch("_fixtures/student-summary.json", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { MK.sum = j; }, function () {}); });
    return p;
  }
  // MOCK ONLY. ?mock=1&scenario=<name> deep-merges fixture._v2_scenarios[name] over the fixture
  // (now, today, facts, groups by key, ...). ?mock=1&now=<iso> overrides the clock. The live page never reads these.
  function qsParam(n) { var m = new RegExp("[?&]" + n + "=([^&#]*)").exec(location.search); return m ? decodeURIComponent(m[1]) : ""; }
  function deepMerge(a, b) {
    if (!b || typeof b !== "object" || Array.isArray(b)) return b;
    var o = (a && typeof a === "object" && !Array.isArray(a)) ? a : {};
    Object.keys(b).forEach(function (k) { o[k] = deepMerge(o[k], b[k]); });
    return o;
  }
  function applyScenario(j) {
    var name = qsParam("scenario"), sc = name && j._v2_scenarios && j._v2_scenarios[name];
    if (sc) {
      sc = clone(sc);
      var groups = sc.groups; delete sc.groups;
      deepMerge(j, sc);
      Object.keys(groups || {}).forEach(function (k) {
        var g = j.groups.filter(function (x) { return x.key === k; })[0];
        if (g) deepMerge(g, groups[k]);
      });
      j._scenario = name;
    }
    var now = qsParam("now");
    if (now && !isNaN(Date.parse(now))) { j.now = now; if (L().cairoToday) j.today = L().cairoToday(new Date(now)); }
    delete j._v2_scenarios;
    return j;
  }
  function mockOverview() {
    var d = clone(MK.data), used = {};
    d.groups.forEach(function (g) {
      if (g.settings.current_lesson) used[g.settings.current_lesson] = 1;
      Followup.allOf(g.settings).forEach(function (r) { used[r] = 1; });
    });
    Object.keys(used).forEach(function (p) {
      if (!d.lessons[p]) {
        var a = (d.all_lessons || []).filter(function (x) { return x.path === p; })[0] || {};
        d.lessons[p] = { path: p, subject: p.split("/")[0], slug: lessonSlug(p), has_video: true, has_quiz: true, has_assignment: true,
          lesson_locked: !!a.lesson_locked, video_locked: !!a.video_locked, quiz_locked: !!a.quiz_locked };
      }
      Object.keys(d.students).forEach(function (k) {
        d.facts[k] = d.facts[k] || {};
        if (!d.facts[k][p]) d.facts[k][p] = { can_watch: true, attendance: null, watch_pct: null, quiz: { taken: false }, quiz_open: true, homework: { submitted: false } };
      });
    });
    d.flags = d.flags || { FF_PARENT_LOG: true, FF_MONTHLY: true };   // MOCK ONLY: the live page never assumes a flag, it uses overview.flags from the server
    d.week = weekOfYmd(d.today);
    Object.keys(d.lessons).forEach(function (pth) {
      var r = MK.req[pth] || {};
      d.lessons[pth].quiz_required = r.quiz_required !== false; d.lessons[pth].homework_required = r.homework_required !== false; d.lessons[pth].due_override = r.due_override || "";
    });
    d.parent_log = clone(MK.log);
    return d;
  }
  function mockSummary(st, i, from, to) {
    var o = clone(MK.sum || { totals: {}, quizzes: [], homework: [], expected: [], attendance: [], watch: [], video_access: [], written: { pending: 0, graded: 0, awarded: 0, max: 0, items: [] }, notifications: [] });
    o.ok = true; o.student = { phone: st.phone, name: st.name, year: st.year || "", parent_phone: st.parent_phone || "" };
    o.groups = MK.data.groups.filter(function (g) { return g.members.some(function (m) { return pkOf(m.phone) === pkOf(st.phone); }); }).map(function (g) { return { group: g.group, key: g.key }; });
    o.range = { from: from, to: to };
    if (o.totals.quiz_avg_pct != null) o.totals.quiz_avg_pct = Math.max(30, o.totals.quiz_avg_pct - i * 7);
    o.totals.homework_missed = (o.totals.homework_missed || 0) + (i % 3 === 0 ? 1 : 0);
    o.notifications = (MK.log[pkOf(st.phone)] || []).map(function (n) { return { student: st.phone, kind: n.kind, ref: n.ref, sent_at: n.sent_at, by: "mock", note: n.note || "" }; });
    return o;
  }
  function mockApi(payload) {
    try { (window.__fuMockCalls = window.__fuMockCalls || []).push(clone(payload)); } catch (e) {}   // MOCK ONLY: lets tests read the payloads
    return mockLoad().then(function () {
      var a = payload.action, d = MK.data;
      if (a === "admin_followup_overview") return mockOverview();
      if (a === "admin_followup_set_attendance") {
        var out = [], nCenter = payload.items.filter(function (it) { return it.mode === "center"; }).length;
        if (payload.grant !== false && nCenter > 1 && payload.week_confirm !== weekOfYmd(d.today).start) return { ok: false, error: "Bulk center needs this week's confirmation (week_confirm = " + weekOfYmd(d.today).start + ")." };
        payload.items.forEach(function (it) {
          var k = pkOf(it.phone); d.facts[k] = d.facts[k] || {};
          var f = d.facts[k][payload.lesson] = d.facts[k][payload.lesson] || { can_watch: true, attendance: null, watch_pct: null, quiz: { taken: false }, quiz_open: true, homework: { submitted: false } };
          var bk = k + "|" + payload.lesson;
          if (!(bk in MK.baseCan)) MK.baseCan[bk] = { w: f.can_watch, q: f.quiz_open };
          f.attendance = it.mode || null;
          if (it.mode === "center") { f.can_watch = true; f.quiz_open = true; }
          else { f.can_watch = MK.baseCan[bk].w; f.quiz_open = MK.baseCan[bk].q; }
          out.push({ phone: it.phone, mode: it.mode, can_watch: f.can_watch, quiz_open: f.quiz_open });
        });
        return { ok: true, results: out };
      }
      if (a === "admin_followup_save_group") {
        var g = d.groups.filter(function (x) { return x.group === payload.group; })[0];
        if (!g) return { ok: false, error: "Group not found." };
        ["weekday", "time", "current_lesson", "review_lessons", "hw_lessons", "quiz_lessons", "note", "parents_contacted", "watch_deadline_override", "hw_deadline_override"].forEach(function (k) { if (k in payload) g.settings[k] = payload[k]; });
        return { ok: true, settings: clone(g.settings) };
      }
      if (a === "admin_set_requirement") {
        var lk = String(payload.lesson || "").toLowerCase(), cur = MK.req[lk] || { quiz_required: true, homework_required: true, due_override: "" };
        ["quiz_required", "homework_required", "due_override"].forEach(function (k) { if (k in payload) cur[k] = payload[k]; });
        MK.req[lk] = cur; return { ok: true, requirement: Object.assign({ lesson: lk }, cur) };
      }
      if (a === "admin_log_parent_notification") {
        var kinds = { quiz: 1, homework: 1, monthly: 1, custom: 1 };
        if (!kinds[payload.kind]) return { ok: false, error: 'kind must be "quiz", "homework", "monthly" or "custom".' };
        var pk = pkOf(payload.student), ref = String(payload.ref || "").toLowerCase(), arr = MK.log[pk] = MK.log[pk] || [];
        var hit = arr.filter(function (n) { return n.kind === payload.kind && n.ref === ref; })[0];
        var stamp = d.today + " 12:00:00";
        if (hit) { if ("note" in payload) hit.note = payload.note; return { ok: true, created: false, notification: clone(hit) }; }   // like the backend: an edit keeps the original sent_at
        var nn = { kind: payload.kind, ref: ref || (payload.kind === "custom" ? "custom-" + Date.now() : ""), sent_at: stamp, note: payload.note || "" };
        arr.unshift(nn); return { ok: true, created: true, notification: clone(nn) };
      }
      if (a === "admin_group_add") {
        var gname = String(payload.group || "").trim(); if (!gname) return { ok: false, error: "Missing group." };
        var gk = gname.toLowerCase(), grp = d.groups.filter(function (x) { return x.key === gk; })[0];
        if (!grp) { grp = { group: gname, key: gk, settings: { weekday: null, time: "", current_lesson: "", review_lessons: [], hw_lessons: null, quiz_lessons: null, note: "", parents_contacted: false, watch_deadline_override: "", hw_deadline_override: "" }, members: [] }; d.groups.push(grp); }
        var u = d.unclassified.filter(function (x) { return pkOf(x.phone) === pkOf(payload.phone); })[0];
        var nm = u ? u.name : ((d.students[pkOf(payload.phone)] || {}).name || payload.phone);
        d.unclassified = d.unclassified.filter(function (x) { return pkOf(x.phone) !== pkOf(payload.phone); });
        if (!grp.members.some(function (x) { return pkOf(x.phone) === pkOf(payload.phone); })) grp.members.push({ phone: payload.phone, name: nm });
        return { ok: true };
      }
      if (a === "admin_monthly_review") {
        if (payload.op === "mark") {
          var mk = pkOf(payload.student) + "|" + payload.month; MK.month[mk] = { status: payload.status, sent_at: payload.status === "sent" ? d.today + " 12:00:00" : "", note: payload.note || "" };
          if (payload.status === "sent") { var pk2 = pkOf(payload.student); (MK.log[pk2] = MK.log[pk2] || []).unshift({ kind: "monthly", ref: payload.month, sent_at: d.today + " 12:00:00", note: payload.note || "" }); }
          return { ok: true, review: Object.assign({ student: payload.student, month: payload.month }, MK.month[mk]) };
        }
        var grp2 = d.groups.filter(function (x) { return x.group === payload.group; })[0];
        var members = payload.student ? [{ phone: payload.student }] : (grp2 ? grp2.members : []);
        var rng = { from: payload.month + "-01", to: payload.month + "-" + (payload.month === d.today.slice(0, 7) ? d.today.slice(8) : "28") };
        return { ok: true, month: payload.month, range: rng, closed: payload.month !== d.today.slice(0, 7), reviews: members.map(function (m, i) {
          var st = Object.assign({ phone: m.phone, name: m.name }, d.students[pkOf(m.phone)] || {}), sum = mockSummary(st, i, rng.from, rng.to);
          var row = MK.month[pkOf(m.phone) + "|" + payload.month] || { status: "pending", sent_at: "", note: "" };
          var mpl = MK.mplans[payload.month] || { general: null, groups: {} }, gk0 = grp2 ? grp2.key : "";
          sum.month_plan = { source: mpl.groups[gk0] ? "group" : mpl.general ? "general" : "none", group: gk0 };
          return { student: sum.student, summary: sum, review: row };
        }) };
      }
      if (a === "admin_student_summary") {
        var sk = pkOf(payload.student), st2 = d.students[sk]; if (!st2) return { ok: false, error: "Student not found." };
        return mockSummary(st2, 0, payload.from || d.today.slice(0, 8) + "01", payload.to || d.today);
      }
      // ---- WhatsApp phone (FollowupWhatsApp.gs), faked only with &wa=1 in the address ----
      // (&wa=live fakes a live phone: the monthly send then offers "to the parents"; a monthly batch still defaults to test)
      var waQ = /[?&]wa=(1|live)(&|$)/.exec(location.search), waLive = !!(waQ && waQ[1] === "live");
      if (a === "admin_fu2_wa_status") return waQ ? { ok: true, mode: waLive ? "live" : "test", configured: true } : { ok: false, error: "Unknown action: " + a };
      if (a === "admin_fu2_wa_enqueue") {
        if (!waQ) return { ok: false, error: "Unknown action: " + a };
        var toTest = payload.send_to === "test" || (!payload.send_to && payload.event === "monthly");
        return { ok: true, mode: waLive && !toTest ? "live" : "test", queued: (payload.items || []).length, skipped: [] };
      }
      // ---- the month's required lessons (Requirements.gs req_month_*), in memory ----
      if (a === "admin_req_month_get" || a === "admin_req_month_save") {
        if (/[?&]oldserver=1(&|$)/.test(location.search)) return { ok: false, error: "Unknown action: " + a };   // MOCK ONLY: a server without Requirements.gs month lists
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.month || "")) return { ok: false, error: "month must be yyyy-MM." };
        var mp0 = MK.mplans[payload.month] = MK.mplans[payload.month] || { general: null, groups: {} }, names = {};
        d.groups.forEach(function (x) { names[x.key] = x.group; });
        if (a === "admin_req_month_save") {
          var gk1 = payload.group ? String(payload.group).trim().replace(/\s+/g, " ").toLowerCase() : "";
          if (gk1 && !names[gk1]) return { ok: false, error: "Unknown group." };
          var rec = payload.clear === true ? null : { lessons: clone(payload.lessons || []).map(function (l) { return { lesson: String(l.lesson).toLowerCase(), homework: l.homework !== false, quiz: l.quiz !== false }; }), updated_at: d.today, by: "mock" };
          if (gk1) { if (rec) mp0.groups[gk1] = rec; else delete mp0.groups[gk1]; } else mp0.general = rec;
        }
        var eff0 = {};
        Object.keys(names).forEach(function (k) { eff0[k] = mp0.groups[k] ? { source: "group", lessons: clone(mp0.groups[k].lessons) } : mp0.general ? { source: "general", lessons: clone(mp0.general.lessons) } : { source: "none", lessons: [] }; });
        return { ok: true, month: payload.month, general: clone(mp0.general), groups: clone(mp0.groups), effective: eff0, group_names: names };
      }
      // ---- next-step and notification actions, faked in memory ----
      if (a === "admin_fu2_mark_done") {
        var gd = d.groups.filter(function (x) { return x.key === payload.group || x.group === payload.group; })[0];
        if (!gd) return { ok: false, error: "Missing group." };
        if (["watch", "hw", "advance"].indexOf(payload.kind) < 0) return { ok: false, error: "Unknown kind." };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.session_date || "")) return { ok: false, error: "Invalid session date." };
        gd.done = gd.done || []; var tok = payload.kind + "|" + payload.session_date;
        if (gd.done.indexOf(tok) < 0) gd.done.push(tok);
        return { ok: true, done: clone(gd.done) };
      }
      if (a === "admin_fu2_notify_settings_get") {
        var gs0 = {}; d.groups.forEach(function (x) { gs0[x.key] = clone(x.notify || { enabled: true, hour: 16, snooze_until: "" }); });
        return { ok: true, groups: gs0 };
      }
      if (a === "admin_fu2_notify_settings_save") {
        var gn = d.groups.filter(function (x) { return x.key === payload.group || x.group === payload.group; })[0];
        if (!gn) return { ok: false, error: "Missing group." };
        var cur2 = gn.notify = gn.notify || { enabled: true, hour: 16, snooze_until: "" };
        if ("hour" in payload) { var hh = Number(payload.hour); if (isNaN(hh) || hh < 0 || hh > 23 || hh !== Math.floor(hh)) return { ok: false, error: "Hour must be 0 to 23." }; cur2.hour = hh; }
        if ("enabled" in payload) cur2.enabled = !!payload.enabled;
        if ("snooze_until" in payload) { var su = String(payload.snooze_until || ""); if (su && !/^\d{4}-\d{2}-\d{2}$/.test(su)) return { ok: false, error: "Snooze must be a date (yyyy-MM-dd) or empty." }; cur2.snooze_until = su; }
        return { ok: true, settings: clone(cur2) };
      }
      if (a === "admin_followup_save_templates") {
        d.templates = d.templates || {};
        Object.keys(payload.templates).forEach(function (k) { var v = payload.templates[k]; if (v) d.templates[k] = v; else delete d.templates[k]; });
        return { ok: true, templates: clone(d.templates) };
      }
      return { ok: false, error: "Unknown action" };
    });
  }
  function api(payload) {
    var p;
    if (MOCK) p = mockApi(payload);
    else if (!window.AuthEngine || typeof window.AuthEngine.adminCall !== "function") p = Promise.reject(new Error("الصفحة محتاجة أحدث assets/auth.js — شغّل Sync site assets في Quiz Maker."));
    else p = window.AuthEngine.adminCall(STATE.session, payload);
    return p.then(function (res) {
      if (res && res.ok === false) throw new Error(res.error || "حصل خطأ");
      return res;
    });
  }
  function errText(err) {
    var m = (err && err.message) || "حصل خطأ، جرّب تاني.";
    if (m === "Not authorized.") m = "الحساب ده مسجّل دخول بس مش أدمن. فعّل is_admin = TRUE في شيت Students.";
    var fm = /Feature disabled: (FF_[A-Z_]+)/.exec(m);
    if (fm) m = "الميزة دي متوقفة على السيرفر. افتح Apps Script ← Project Settings ← Script Properties وضيف " + fm[1] + " = 1، وبعدين اضغط تحديث.";
    return m;
  }
})(window.FollowupPage = window.FollowupPage || {});
