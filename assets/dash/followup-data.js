/* Follow-up page: groups, students, what was already sent to parents and each student's actions. */
(function (Followup) {
  "use strict";

  var L = Followup.L, NONE_TAB = Followup.NONE_TAB, NEG_SESSION = Followup.NEG_SESSION, STATE = Followup.STATE,
      el = Followup.el, clone = Followup.clone, pkOf = Followup.pkOf, lessonSlug = Followup.lessonSlug,
      lessonNo = Followup.lessonNo, pretty = Followup.pretty, yearOfStudent = Followup.yearOfStudent,
      yearOfLesson = Followup.yearOfLesson, yearRank = Followup.yearRank, yearLabel = Followup.yearLabel,
      lessonYear = Followup.lessonYear, offYear = Followup.offYear, deadlinesFor = Followup.deadlinesFor,
      dlState = Followup.dlState, reqOn = Followup.reqOn, watchPct = Followup.watchPct,
      summaryFor = Followup.summaryFor, parentCheck = Followup.parentCheck;

  Followup.allGroups = allGroups; Followup.groupByKey = groupByKey; Followup.lessonInfo = lessonInfo;
  Followup.currentGroup = currentGroup; Followup.studentOf = studentOf; Followup.flag = flag;
  Followup.logItems = logItems; Followup.logOf = logOf; Followup.loggedFor = loggedFor;
  Followup.groupOptGroups = groupOptGroups; Followup.yearPass = yearPass;
  Followup.visibleMembers = visibleMembers; Followup.visibleGroups = visibleGroups;
  Followup.visibleTabKeys = visibleTabKeys; Followup.everyone = everyone;
  Followup.lessonsForYear = lessonsForYear; Followup.lessonGroupLabel = lessonGroupLabel;
  Followup.ratio = ratio; Followup.makeRow = makeRow; Followup.computeView = computeView;

  // ---- data access -----------------------------------------------------------------------------
  function allGroups() { return (STATE.data && STATE.data.groups) || []; }
  function groupByKey(k) { return allGroups().filter(function (g) { return g.key === k; })[0] || null; }
  function lessonInfo(path) {
    var d = STATE.data; if (!path) return null;
    if (d.lessons && d.lessons[path]) return d.lessons[path];
    var a = (d.all_lessons || []).filter(function (x) { return x.path === path; })[0];
    return a ? { path: path, slug: lessonSlug(path), has_video: true, has_quiz: true, has_assignment: true, lesson_locked: a.lesson_locked, video_locked: a.video_locked, quiz_locked: a.quiz_locked } : null;
  }
  // The "group" the logic library sees. Unclassified borrows another group's lesson roles (local only).
  function currentGroup() {
    var d = STATE.data;
    if (STATE.tab === NONE_TAB) {
      var b = groupByKey(STATE.borrow) || allGroups()[0] || null;
      var s = b ? clone(b.settings) : { weekday: null, time: "", current_lesson: "", review_lessons: [], hw_lessons: null, quiz_lessons: null, note: "", parents_contacted: false, watch_deadline_override: "", hw_deadline_override: "" };
      return { group: "طلاب غير مصنفين", key: NONE_TAB, unclassified: true, borrowed: b, settings: s, members: (d.unclassified || []) };
    }
    return groupByKey(STATE.tab) || allGroups()[0] || null;
  }
  function studentOf(m) {
    var k = pkOf(m.phone), s = STATE.data.students[k] || {};
    return Object.assign({ phone: m.phone, name: m.name }, s, { key: k, name: m.name || s.name });
  }
  function flag(n) { return !!(STATE.data && STATE.data.flags && STATE.data.flags[n]); }
  var KIND_LABEL = { homework: "واجب", quiz: "كويز", monthly: "شهري", custom: "رسالة" };
  Followup.KIND_LABEL = KIND_LABEL;
  // what a parent message is logged as (kinds: quiz, homework, monthly, custom)
  function logKind(a) {
    var k = String(a.kind || ""), l = String(a.lesson || "");
    if (/^homework_/.test(k)) return { kind: "homework", ref: l };
    if (/^quiz_/.test(k)) return { kind: "quiz", ref: l };
    return { kind: "custom", ref: "watch:" + l };
  }
  function logItems(a) { return a.kind === "combined" ? (a.issues || []).map(logKind) : [logKind(a)]; }
  function logOf(pk) { return ((STATE.data && STATE.data.parent_log) || {})[pk] || []; }
  function loggedFor(pk, it) { var ref = String(it.ref).toLowerCase(); return logOf(pk).some(function (n) { return n.kind === it.kind && String(n.ref).toLowerCase() === ref; }); }
  // Parent contact per student. Derived once per render from parent_log by FollowupLogic (pure, tested).
  //   state: "pending" (a due problem with no log entry) | "contacted" | "none" (nothing to contact about).  FF_PARENT_LOG off -> always "none".
  function contactOf(st, ac) {
    var lg = logOf(st.key), none = { state: "none", severity: 0, sum: { contacted_week: false, contacted_month: false, last_sent_at: "", last_kind: "", count: 0 } };
    if (!flag("FF_PARENT_LOG") || !L().contactSummary) return none;
    var issues = []; ac.dueNeg.forEach(function (a) { logItems(a).forEach(function (it) { issues.push(it); }); });
    var sum = L().contactSummary(lg, STATE.data.today, STATE.data.week);
    return { state: L().contactState(issues, lg, sum), severity: ac.dueNeg.length, sum: sum };
  }
  var CONTACT_FILTERS = [["all", "الكل"], ["pending", "⭕ لم يتم التواصل"], ["contacted", "✅ تم التواصل"]];
  Followup.CONTACT_FILTERS = CONTACT_FILTERS;
  // a group's year = the year of its members (mixed / unknown shown as their own groups in the menus)
  var YG_LABEL = { mixed: "مختلط", unknown: "بدون سنة" };
  function groupYearKey(g) {
    var c = {};
    (g.members || []).forEach(function (m) { var y = yearOfStudent(studentOf(m)); if (y) c[y] = 1; });
    var ys = Object.keys(c);
    return ys.length > 1 ? "mixed" : ys[0] || "unknown";
  }
  function groupOptGroups(groups) {
    var by = {};
    groups.forEach(function (g) { (by[groupYearKey(g)] = by[groupYearKey(g)] || []).push(g); });
    var ys = Object.keys(by).filter(function (k) { return !YG_LABEL[k]; }).sort(function (a, b) { return yearRank(a) - yearRank(b); });
    return ys.concat(["mixed", "unknown"]).filter(function (k) { return by[k]; }).map(function (k) {
      return el("optgroup", { label: YG_LABEL[k] || yearLabel(k), "data-year-group": k }, by[k].map(function (g) { return el("option", { value: g.key }, [g.group]); }));
    });
  }

  // ---- global year filter: who / which groups are visible ---------------------------------------
  function yearPass(m) { return STATE.year === "all" || yearOfStudent(studentOf(m)) === STATE.year; }
  function visibleMembers(g) { return (g.members || []).filter(yearPass); }
  function visibleGroups() { return allGroups().filter(function (g) { return STATE.year === "all" || visibleMembers(g).length > 0; }); }
  function visibleTabKeys() {
    var keys = visibleGroups().map(function (g) { return g.key; }), d = STATE.data;
    if (STATE.year === "all" || ((d && d.unclassified) || []).some(yearPass)) keys.push(NONE_TAB);
    return keys;
  }
  function everyone() {   // unique students across all groups + unclassified
    var seen = {}, out = [];
    allGroups().forEach(function (g) { g.members.forEach(add); });
    ((STATE.data && STATE.data.unclassified) || []).forEach(add);
    function add(m) { var k = pkOf(m.phone); if (!seen[k]) { seen[k] = 1; out.push(m); } }
    return out;
  }
  function lessonsForYear(all) {
    var list = (all || []).slice();
    list = list.filter(function (l) { return !offYear(l.path); });
    function num(p, re) { var m = re.exec(lessonSlug(p)); return m ? +m[1] : 999; }
    list.sort(function (a, b) {
      return yearRank(yearOfLesson(a.path)) - yearRank(yearOfLesson(b.path)) ||
        num(a.path, /chapter-(\d+)/i) - num(b.path, /chapter-(\d+)/i) ||
        num(a.path, /lesson-(\d+)/i) - num(b.path, /lesson-(\d+)/i) ||
        a.path.localeCompare(b.path);
    });
    return list;
  }
  function lessonGroupLabel(p) {
    var y = yearOfLesson(p), c = /chapter-(\d+)/i.exec(lessonSlug(p));
    if (!y) return "دروس عامة";
    var one = lessonYear();
    return (one ? "" : yearLabel(y)) + (c ? (one ? "" : " · ") + "الفصل " + c[1] : (one ? "دروس السنة" : ""));
  }

  // ---- per-student actions (what the buttons are) ----------------------------------------------
  function ratio(q) { return q && q.total ? q.score / q.total * 100 : 0; }
  function buildActions(st, g, summary, dl, check) {
    var d = STATE.data, v = summary.verdicts || {}, cur = g.settings.current_lesson, facts = (d.facts[st.key] || {});
    var reviews = Followup.allOf(g.settings);
    var neg = [], pos = [];
    var multi = reviews.length > 1;
    var cf = facts[cur] || {};
    var blocked = !!summary.needsAttendance && reqOn(g, "attendance");
    var watchOver = dl.watch ? dlState(dl.watch) === "overdue" : true;
    var hwOver = dl.hw ? dlState(dl.hw) === "overdue" : true;

    var sv = reqOn(g, "watch") ? v.session : null;   // a disabled requirement gives no verdict and no button
    if (sv && cur) {
      var ss = sv.state;
      if (NEG_SESSION[ss]) {
        neg.push({ kind: ss === "session_unfinished" ? "session_unfinished" : "session_unwatched", lesson: cur, verdict: sv, label: "▶ المشاهدة", due: watchOver, session: true, blocked: blocked, chip: ss });
      } else if (ss === "session_done" || (ss === "optional" && (cf.watch_pct || 0) >= watchPct(g))) {
        pos.push({ kind: "session_done", lesson: cur, verdict: sv, label: "✅ أنهى المشاهدة", due: true, session: true, blocked: blocked });
      }
    }
    if (blocked && sv && cur && !neg.some(function (a) { return a.session; })) {
      neg.push({ kind: "session_unwatched", lesson: cur, verdict: sv, label: "▶ المشاهدة", due: false, session: true, blocked: true, stub: true });
    }
    (reqOn(g, "homework") ? (v.homework || []) : []).forEach(function (h) {
      var tag = multi ? " · " + (lessonNo(h.lesson) || pretty(h.lesson)) : "";
      if (h.state === "homework_missing") neg.push({ kind: "homework_missing", lesson: h.lesson, verdict: h, label: "📝 الواجب" + tag, due: h.due !== undefined ? !!h.due : hwOver });
      else if (h.state === "homework_done") pos.push({ kind: "homework_done", lesson: h.lesson, verdict: h, label: "🌟 شكر على الواجب" + tag, due: true });
    });
    (reqOn(g, "quiz") ? (v.quiz || []) : []).forEach(function (q) {
      var tag = multi ? " · " + (lessonNo(q.lesson) || pretty(q.lesson)) : "";
      if (q.state === "quiz_absent") neg.push({ kind: "quiz_absent", lesson: q.lesson, verdict: q, label: "❓ الكويز (غائب)" + tag, due: q.due !== undefined ? !!q.due : true, warn: true });
      else if (q.state === "quiz_taken") {
        var qf = (facts[q.lesson] || {}).quiz;
        if (ratio(qf) >= d.settings.praise_quiz_pct) pos.push({ kind: "quiz_praise", lesson: q.lesson, verdict: q, label: "👏 كويز ممتاز" + tag, due: true });
        else pos.push({ kind: "quiz_mark", lesson: q.lesson, verdict: q, label: "📊 نتيجة الكويز" + tag, due: true });
      }
    });
    var noPhone = check.level === "missing";
    neg.concat(pos).forEach(function (a) {
      a.disabled = noPhone || !!a.blocked;
      a.reason = noPhone ? "لا رقم ولي أمر" : (a.blocked ? "حدد الحضور أولًا" : (a.due ? "" : "لسه بدري"));
    });
    var dueNeg = neg.filter(function (a) { return a.due && !a.disabled; });
    var open = neg.filter(function (a) { return !a.blocked; });
    var primary = null, singles = [];
    if (dueNeg.length >= 2) { primary = { kind: "combined", lesson: cur, label: "💬 رسالة مجمّعة لولي الأمر (" + dueNeg.length + ")", due: true, disabled: noPhone, reason: noPhone ? "لا رقم ولي أمر" : "", issues: dueNeg }; singles = neg; }
    else if (neg.length) { primary = Object.assign({ primary: true }, dueNeg[0] || neg[0]); singles = []; if (neg.length > 1) singles = neg.filter(function (a) { return a !== (dueNeg[0] || neg[0]); }); }
    return { neg: neg, pos: pos, dueNeg: dueNeg, primary: primary, singles: singles, noPhone: noPhone, hasDue: dueNeg.length > 0, openCount: open.length };
  }

  // ---- group view (computed once per render) ---------------------------------------------------
  // one student row of a group view (also used by the walk-through for students the year filter hides)
  function makeRow(g, m, dl) {
    var st = studentOf(m), sm = summaryFor(st, g), ck = parentCheck(st);
    var ac = buildActions(st, g, sm, dl, ck);
    var v = sm.verdicts || {};
    var tags = {
      unmarked: !!sm.needsAttendance && reqOn(g, "attendance"),
      noparent: ck.level !== "ok",
      late: ac.hasDue,
      unwatched: reqOn(g, "watch") && !!(v.session && NEG_SESSION[v.session.state]),
      hwmissing: reqOn(g, "homework") && (v.homework || []).some(function (h) { return h.state === "homework_missing"; }),
      quizabsent: reqOn(g, "quiz") && (v.quiz || []).some(function (q) { return q.state === "quiz_absent"; }),
      notnotified: flag("FF_PARENT_LOG") && ac.dueNeg.some(function (a) { return logItems(a).some(function (it) { return !loggedFor(st.key, it); }); }),
    };
    return { st: st, sm: sm, ck: ck, ac: ac, tags: tags, contact: contactOf(st, ac) };
  }
  function computeView(g) {
    var dl = deadlinesFor(g);
    var rows = visibleMembers(g).map(function (m) { return makeRow(g, m, dl); });
    var counts = { unmarked: 0, unwatched: 0, hwmissing: 0, quizabsent: 0, noparent: 0, late: 0 };
    rows.forEach(function (r) { Object.keys(counts).forEach(function (k) { if (r.tags[k]) counts[k]++; }); });
    var cur = g.settings.current_lesson, anyTrack = false;
    rows.forEach(function (r) { var f = ((STATE.data.facts[r.st.key] || {})[cur]); if (f && f.watch_pct !== null && f.watch_pct !== undefined) anyTrack = true; });
    var cc = L().contactCounts ? L().contactCounts(rows.map(function (r) { return r.contact.state; })) : { pending: 0, contacted: 0, none: 0, total: 0 };
    return { dl: dl, rows: rows, counts: counts, cc: cc, noTracking: !!cur && rows.length > 0 && !anyTrack, g: g };
  }
})(window.FollowupPage = window.FollowupPage || {});
