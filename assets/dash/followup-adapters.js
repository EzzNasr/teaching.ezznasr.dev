/* Follow-up page: the one place that talks to followup-logic.js, and countdown words. */
(function (Followup) {
  "use strict";

  var L = Followup.L, T = Followup.T, STATE = Followup.STATE, nowD = Followup.nowD;

  Followup.deadlinesFor = deadlinesFor; Followup.dlState = dlState; Followup.reqOn = reqOn;
  Followup.watchPct = watchPct; Followup.summaryFor = summaryFor; Followup.parentCheck = parentCheck;
  Followup.composeMsg = composeMsg; Followup.fmtCountdown = fmtCountdown; Followup.dlTileText = dlTileText;

  // ===========================================================================================
  // ADAPTERS — the only place that knows how the libraries' loosely-specified shapes look.
  //   groupDeadlines(settings, now, app, overview) -> {session|next, watch, hw}  each a Date / ISO string (the deadline instant)
  //   deadlineState(now, deadline)  -> "upcoming" | "today" | "overdue"
  //   deadlineWhen(now, deadline)   -> Arabic phrase (النهارده / بكرة / يوم …)
  //   studentSummary(student, group, overview) -> {verdicts, issues, praises, needsAttendance, microChips, primaryAction}
  //   compose(summary, kind, ctx)   -> string (or {text, missing}); template overrides come in as ctx.templates
  //   buildContext({student, group, lesson, verdict, facts, deadlines, now}) -> placeholder map
  // ===========================================================================================
  function pick(o, names) {
    if (!o) return null;
    for (var i = 0; i < names.length; i++) if (o[names[i]] !== undefined && o[names[i]] !== null) return o[names[i]];
    return null;
  }
  function toDate(x) {
    if (!x) return null;
    if (x instanceof Date) return x;
    if (typeof x === "object") return toDate(pick(x, ["at", "date", "ts", "end", "iso"]));
    var d = new Date(x); return isNaN(d) ? null : d;
  }
  function deadlinesFor(g) {
    var raw = null;
    try { if (L().groupDeadlines && g.settings && g.settings.weekday !== null && g.settings.weekday !== undefined) raw = L().groupDeadlines(g.settings, nowD(), STATE.data && STATE.data.settings, STATE.data); } catch (e) { raw = null; }
    var o = {
      raw: raw,
      next: toDate(pick(raw, ["session", "next", "nextSession", "next_session"])),
      watch: toDate(pick(raw, ["watch", "watchDeadline", "watch_deadline"])),
      hw: toDate(pick(raw, ["hw", "homework", "hwDeadline", "hw_deadline"])),
    };
    return o;
  }
  function dlState(d) {
    if (!d) return "none";
    try { return L().deadlineState(nowD(), d); } catch (e) { return d < nowD() ? "overdue" : "upcoming"; }
  }
  function dlWhen(d) {
    if (!d) return "";
    try { return L().deadlineWhen(nowD(), d) || ""; } catch (e) { return ""; }
  }
  // ---- requirements: groups[].requirements / unclassified_requirements. Missing = today's rules. ----
  function reqOf(g) {
    var d = STATE.data || {};
    if (g && g.requirements) return g.requirements;
    if (g && g.unclassified) return (g.borrowed && g.borrowed.requirements) || d.unclassified_requirements || {};
    return {};
  }
  function reqOn(g, key) { var r = reqOf(g)[key]; return !(r && r.enabled === false); }
  function watchPct(g) {
    var r = reqOf(g).watch, p = r && r.rule ? Number(r.rule.pct) : NaN;
    return (p >= 1 && p <= 100) ? p : ((STATE.data && STATE.data.settings && STATE.data.settings.watch_done_pct) || 80);
  }
  // the overview the logic library sees for this group: same object unless the group has its own watch threshold
  function ovFor(g) {
    var d = STATE.data, p = watchPct(g);
    if (!d || !d.settings || d.settings.watch_done_pct === p) return d;
    return Object.assign({}, d, { settings: Object.assign({}, d.settings, { watch_done_pct: p }) });
  }
  function summaryFor(st, g) {
    var s = null;
    try { s = L().studentSummary(st, g, ovFor(g)); } catch (e) { console.error("studentSummary failed", e); }
    return s || { verdicts: {}, issues: [], praises: [], needsAttendance: false, microChips: [], primaryAction: null };
  }
  function parentCheck(st) {
    try { return L().checkParentPhone(st.parent_phone, st.phone); } catch (e) { return { ok: false, level: "missing", reason: "", wa: "" }; }
  }
  function composeMsg(summary, kind, ctx) {
    var t = T();
    var ov = STATE.data && STATE.data.templates || {};
    if (t.setTemplates) t.setTemplates(ov); else if (t.setOverrides) t.setOverrides(ov);
    if (t.setLessonTitles) t.setLessonTitles(Followup.TITLES);
    var c = Object.assign({ templates: ov }, ctx);
    var r = t.compose(summary, kind, c);
    var text = typeof r === "string" ? r : (r && r.text) || "";
    var missing = (r && r.missing) || [];
    if (typeof r === "string") (text.match(/\{[a-z_]+\}/gi) || []).forEach(function (m) { if (missing.indexOf(m) < 0) missing.push(m); });
    return { text: text, missing: missing };
  }

  // ---- words -----------------------------------------------------------------------------------
  function fmtCountdown(next) {
    if (!next) return "";
    var mins = Math.round((next - nowD()) / 60000);
    if (mins < 1) return "دلوقتي";
    if (mins < 60) return "بعد " + mins + " دقيقة";
    if (mins < 60 * 24) return "بعد " + Math.round(mins / 60) + " ساعة";
    var d = Math.round(mins / 1440);
    return d === 1 ? "بعد يوم" : "بعد " + d + " أيام";
  }
  function dlTileText(state, d) {
    if (state === "overdue") return "انتهى ❗";
    if (state === "today") return "النهارده ⏰";
    if (state === "upcoming") return dlWhen(d) || "لسه بدري";
    return "—";
  }
})(window.FollowupPage = window.FollowupPage || {});
