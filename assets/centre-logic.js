/* ==========================================================================
   centre-logic.js — pure rules for dashboard/centre.html (centre / paper results).
   UMD: global `CentreLogic`, also module.exports. No DOM, no network.

   - kindOf: a "general exam" (lesson slug or title says exam / امتحان, e.g. chapter-1-general-exam, ko-exams)
     or an ordinary lesson quiz.
   - the exam list is filtered by subject ("mine" = the caller's own subjects, from the server) and by kind,
     then grouped by subject and grade, in chapter order.
   - written marks may go above the question's max: the extra is a bonus.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CentreLogic = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SUBJECT_LABELS = { programming: "Programming", english: "English", math: "Math", science: "Science" };
  var KINDS = ["exam", "quiz", "all"];

  function slugOf(lesson) { var p = String(lesson || "").split("/"); return p[p.length - 1] || ""; }

  function kindOf(exam) {
    var slug = slugOf(exam && exam.lesson).toLowerCase(), title = String((exam && exam.title) || "").toLowerCase();
    return /(^|-)exams?(-|$)/.test(slug) || /\bexams?\b/.test(title) || /امتحان/.test(title) ? "exam" : "quiz";
  }

  // "programming/baccalaureate/grade-2-secondary/x" -> "Senior 2"; "science/preparatory/grade-3-preparatory/x" -> "Prep 3"
  function gradeLabel(lesson) {
    var parts = String(lesson || "").toLowerCase().split("/").slice(0, -1);
    for (var i = parts.length - 1; i >= 1; i--) {
      var m = /^grade-(\d+)-(secondary|preparatory|primary)$/.exec(parts[i]);
      if (m) return (m[2] === "secondary" ? "Senior " : m[2] === "preparatory" ? "Prep " : "Primary ") + m[1];
      if (parts[i] === "engineering") return "Engineering";
      if (parts[i] === "other") return "Other";
    }
    return "";
  }

  function subjectLabel(s) { s = String(s || "").toLowerCase(); return SUBJECT_LABELS[s] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : "Other"); }

  function isMine(exam, mySubjects) {
    if (exam && typeof exam.mine === "boolean") return exam.mine;
    if (!mySubjects) return true;                           // an old server: nothing to go by, show it
    return mySubjects.indexOf(String((exam && exam.subject) || "").toLowerCase()) !== -1;
  }

  // The subject choices for the dropdown: "mine" first (when the caller has other teachers' exams too), each subject, "all".
  function subjectChoices(exams, mySubjects) {
    var seen = {}, subs = [], anyOther = false;
    (exams || []).forEach(function (x) {
      var s = String(x.subject || "").toLowerCase();
      if (!seen[s]) { seen[s] = 1; subs.push(s); }
      if (!isMine(x, mySubjects)) anyOther = true;
    });
    subs.sort(function (a, b) { return subjectLabel(a) < subjectLabel(b) ? -1 : 1; });
    var out = [];
    if (anyOther) out.push({ value: "mine", label: "My subjects" });
    subs.forEach(function (s) { out.push({ value: s, label: subjectLabel(s) }); });
    if (subs.length > 1) out.push({ value: "all", label: "All subjects" });
    return out;
  }

  function filter(exams, opts) {
    opts = opts || {};
    var subject = opts.subject || "mine", kind = opts.kind || "all";
    return (exams || []).filter(function (x) {
      if (subject === "mine") { if (!isMine(x, opts.mySubjects)) return false; }
      else if (subject !== "all" && String(x.subject || "").toLowerCase() !== subject) return false;
      return kind === "all" || kindOf(x) === kind;
    });
  }

  // [{label: "Programming · Senior 2", exams: [...]}] in subject, grade, then chapter order (chapter-2 before chapter-10).
  function group(exams) {
    var by = {}, order = [];
    (exams || []).forEach(function (x) {
      var g = gradeLabel(x.lesson), label = subjectLabel(x.subject) + (g ? " · " + g : "");
      if (!by[label]) { by[label] = []; order.push(label); }
      by[label].push(x);
    });
    var cmp = function (a, b) { return a.localeCompare(b, "en", { numeric: true }); };
    order.sort(cmp);
    return order.map(function (label) {
      return { label: label, exams: by[label].slice().sort(function (a, b) { return cmp(slugOf(a.lesson), slugOf(b.lesson)) || cmp(String(a.title), String(b.title)); }) };
    });
  }

  function optionText(exam) {
    var n = Number(exam.questions) || 0;
    return (exam.title || slugOf(exam.lesson)) + " · " + n + (n === 1 ? " question" : " questions");
  }

  // A typed written mark: "" stays "", anything else is a number from 0 up (no upper cap: above max is a bonus).
  function cleanMark(v) {
    if (v === "" || v === null || v === undefined) return "";
    var n = Number(v);
    return isFinite(n) ? Math.max(0, n) : "";
  }

  // A choice / true-false / matching question's worth: its "marks" (from the server), else 1. All or nothing.
  function marksOf(q) { var m = q && q.marks !== undefined && q.marks !== null ? Number(q.marks) : 1; return isFinite(m) && m > 0 ? m : 1; }

  // Same rule as the server: each objective question its marks, written by marks (a wrong written one with no mark = 0).
  // A bonus question (q.bonus) adds what it earns to the score and nothing to the total: a choice / true-false /
  // matching one only when ticked as right (right[qid]), a written one only the marks typed (0 by default).
  function score(questions, wrong, marks, right) {
    var s = 0, t = 0, bonus = 0;
    wrong = wrong || {}; marks = marks || {}; right = right || {};
    (questions || []).forEach(function (q) {
      if (q.type === "written") {
        var has = Object.prototype.hasOwnProperty.call(marks, q.qid) && marks[q.qid] !== "";
        var m = has ? Number(marks[q.qid]) : (wrong[q.qid] || q.bonus ? 0 : q.max);
        if (!isFinite(m)) m = 0;
        s += m;
        if (q.bonus) bonus += m;
        else { t += q.max; if (m > q.max) bonus += m - q.max; }
      } else if (q.bonus) { if (right[q.qid] && !wrong[q.qid]) { s += marksOf(q); bonus += marksOf(q); } }
      else { var w = marksOf(q); t += w; if (!wrong[q.qid]) s += w; }
    });
    var r = function (x) { return Math.round(x * 100) / 100; };
    return { s: r(s), t: r(t), bonus: r(bonus) };
  }

  return { KINDS: KINDS, SUBJECT_LABELS: SUBJECT_LABELS, kindOf: kindOf, gradeLabel: gradeLabel, subjectLabel: subjectLabel, isMine: isMine,
    subjectChoices: subjectChoices, filter: filter, group: group, optionText: optionText, cleanMark: cleanMark, score: score, marksOf: marksOf };
});
