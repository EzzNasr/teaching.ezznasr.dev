// CentreExams: results of exams solved on paper and entered by staff, and recalculating saved results after a question's marks
// change.

// -- Centre results: an exam solved on paper at the centre, entered by staff ------------------
// Staff (owner, teachers, assistants) pick one of the synced quizzes (QuizContent), a student, and the questions the
// student got wrong on paper. The server grades it like an online attempt (_p2cGradeOne for the answer texts) and
// writes ONE ordinary QuizResults row, with source "centre" (online rows leave it blank). So every dashboard, the
// follow-up page and the parents' quiz-marks messages (FollowupTeacher.gs) read it exactly like an online attempt.
// Re-entering the same student + exam + date replaces that row (a correction), never adds a second one.
// Scope: the P4 gate (LW on lesson, SP on student) for teachers and scoped assistants; the list is filtered here.
var CENTRE_SOURCE = "centre";
var CENTRE_EXTRA_COLS = ["source", "entered_by", "note", "base_score", "base_total", "written_awarded", "written_max"];

function _centreCtx_(payload) { return typeof p4_ctx === "function" ? p4_ctx(payload) : null; }
function _centreInScope_(ctx, lessonPath) { return !ctx || !p4_isScoped_(ctx) || p4_teacherCovers(ctx, lessonPath); }

function _centreQuiz_(lessonPath) {
  var json = _lookupQuizContent(lessonPath), quiz = null;
  try { quiz = json ? JSON.parse(json) : null; } catch (e) { quiz = null; }
  if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) throw new Error("This exam has no questions on the server yet. Generate it from Quiz Maker first.");
  return quiz;
}

// "mine": the caller's own subjects, so the page can hide other teachers' exams. A teacher or scoped assistant only
// gets their own anyway; the owner's own are the subjects no teacher is assigned to (as on «إيراداتي»).
function _centreMySubjects_(ctx) {
  if (ctx && p4_isScoped_(ctx)) return (ctx.subjects || []).slice();
  var all = P4_SUBJECTS.slice();
  try { if (typeof rev_ownerSubjects_ === "function") { var own = rev_ownerSubjects_(); if (own && own.length) return own; } } catch (e) { /* keep all */ }
  return all;
}

function handleAdminCentreExams(payload) {
  _requireAdminSession(payload);
  var ctx = _centreCtx_(payload), out = [], mySubs = _centreMySubjects_(ctx);
  var sheet = _ss().getSheetByName("QuizContent");
  if (sheet && sheet.getLastRow() >= 2) {
    _sheetValuesAsObjects(sheet).forEach(function (r) {
      var lesson = _canonKey(String(r.lesson || "").trim().toLowerCase());
      if (!lesson || !_centreInScope_(ctx, lesson)) return;
      var q = null;
      try { q = JSON.parse(String(r.content_json || "")); } catch (e) { q = null; }
      if (!q || !Array.isArray(q.questions) || !q.questions.length) return;
      var subject = String(q.subject || p4_subjectOf(lesson) || "").toLowerCase();
      out.push({ lesson: lesson, title: String(q.title || "") || _prettyLesson(lesson), subject: subject,
                 questions: q.questions.length, updated_at: String(r.updated_at || ""), mine: mySubs.indexOf(subject) !== -1 });
    });
  }
  out.sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : (a.title < b.title ? -1 : 1); });
  return { ok: true, exams: out, my_subjects: mySubs };
}

// The exam's questions with their correct answers, numbered 1..n as printed, so staff can check which one was wrong.
function handleAdminCentreExam(payload) {
  _requireAdminSession(payload);
  var lesson = _lessonPath(payload.lesson);
  if (!_centreInScope_(_centreCtx_(payload), lesson)) throw new Error("Not authorized.");
  var quiz = _centreQuiz_(lesson);
  var qs = quiz.questions.map(function (q, i) {
    var e = _p2cGradeOne(q, i, null, 0);
    var o = { n: i + 1, qid: e.qid, type: e.type, prompt: e.question || "", correct_answer: e.correct_answer || "", chapter: e.chapter };
    if (e.type === "written") o.max = e.max; else o.marks = e.marks;
    if (e.is_bonus) o.bonus = true;
    if (Array.isArray(q.options) && e.type !== "match") o.options = q.type === "truefalse" ? ["True", "False"] : q.options;
    return o;
  });
  return { ok: true, exam: { lesson: lesson, title: quiz.title || _prettyLesson(lesson), subject: quiz.subject || p4_subjectOf(lesson) || "", questions: qs } };
}

// Pure: quiz content + the wrong qids + written marks -> the record fields an online attempt would have.
// Bonus questions are the other way round from the rest: a choice / true-false / matching bonus counts only when its qid
// is in bonusRight (ticked as right), and a written bonus is 0 unless marks are typed. They add to the score, never the total.
function _centreGrade_(quiz, wrong, marks, bonusRight) {
  var bad = {}, good = {}, entries = [], base = 0, baseT = 0, wA = 0, wM = 0;
  (wrong || []).forEach(function (x) { bad[String(x)] = true; });
  (bonusRight || []).forEach(function (x) { good[String(x)] = true; });
  marks = marks || {};
  quiz.questions.forEach(function (q, i) {
    var e = _p2cGradeOne(q, i, null, 0), isBad = !!bad[e.qid];
    e.centre = true;
    if (e.type === "written") {
      var m = marks.hasOwnProperty(e.qid) && marks[e.qid] !== "" && marks[e.qid] !== null ? Number(marks[e.qid]) : (isBad || e.is_bonus ? 0 : e.max);
      if (!isFinite(m) || m < 0) throw new Error("Question " + (i + 1) + ": marks must be a number from 0.");
      // Marks above the question's max are allowed: the extra is a bonus. It adds to the score, the total stays the
      // same, so the score can be above the total (e.g. 21/20, 105%).
      e.awarded = Math.round(m * 100) / 100; e.note = ""; e.pending = false; e.image_count = 0; e.your_answer = "[on paper]";
      e.correct = e.awarded >= e.max; e.is_correct = e.correct; e.partial = e.awarded > 0 && e.awarded < e.max;
      if (e.is_bonus) { if (e.awarded > 0) e.bonus = e.awarded; }
      else if (e.awarded > e.max) e.bonus = Math.round((e.awarded - e.max) * 100) / 100;
      wA += e.awarded; if (!e.is_bonus) wM += e.max;
    } else {
      var right = e.is_bonus ? !!good[e.qid] && !isBad : !isBad;
      e.is_correct = right;
      e.your_answer = right ? e.correct_answer : "";
      if (!e.is_bonus) baseT += e.marks;
      if (right) { base += e.marks; if (e.is_bonus) e.bonus = e.marks; }
    }
    entries.push(e);
  });
  var bonus = 0;
  entries.forEach(function (e) { if (e.bonus) bonus += e.bonus; });
  base = Math.round(base * 100) / 100; baseT = Math.round(baseT * 100) / 100;
  return { questions: entries, base_score: base, base_total: baseT, written_awarded: wA, written_max: wM, bonus: Math.round(bonus * 100) / 100,
           score: Math.round((base + wA) * 100) / 100, total: Math.round((baseT + wM) * 100) / 100 };
}

function handleAdminCentreRecord(payload) {
  _requireAdminSession(payload);
  var lesson = _lessonPath(payload.lesson);
  var ctx = _centreCtx_(payload);
  if (!_centreInScope_(ctx, lesson)) throw new Error("Not authorized.");
  var quiz = _centreQuiz_(lesson);
  var phone = _normalizePhone(payload.student);
  if (!phone) throw new Error("Choose a student.");
  var stud = null;
  _sheetValuesAsObjects(_students()).forEach(function (r) { if (!stud && _phonesMatch(r.phone, phone)) stud = r; });
  if (!stud) throw new Error("That student is not registered.");
  var date = String(payload.date || "").trim() || _fmt(new Date(), TZ, false);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date must look like 2026-12-15.");
  if (payload.wrong !== undefined && !Array.isArray(payload.wrong)) throw new Error("wrong must be a list.");
  var known = {};
  quiz.questions.forEach(function (q, i) { known[_p2cQid(q, i)] = true; });
  (payload.wrong || []).forEach(function (x) { if (!known[String(x)]) throw new Error("Question " + x + " is not in this exam."); });
  var marks = payload.marks && typeof payload.marks === "object" ? payload.marks : {};
  Object.keys(marks).forEach(function (k) { if (!known[k]) throw new Error("Question " + k + " is not in this exam."); });
  if (payload.bonus_right !== undefined && !Array.isArray(payload.bonus_right)) throw new Error("bonus_right must be a list.");
  (payload.bonus_right || []).forEach(function (x) { if (!known[String(x)]) throw new Error("Question " + x + " is not in this exam."); });
  var g = _centreGrade_(quiz, payload.wrong, marks, payload.bonus_right);
  var note = String(payload.note == null ? "" : payload.note).slice(0, 500);
  var by = _phoneKey(payload.student_id);
  var slug = String(quiz.lesson || "").trim() || lesson.split("/").pop();
  var subject = String(quiz.subject || p4_subjectOf(lesson) || "").trim();
  var key = "centre:" + _phoneKey(phone) + "|" + lesson + "|" + date;
  var at = date + " " + _fmt(new Date(), TZ, true).slice(11);
  var rec = {
    student_id: phone, name: String(stud.display_name || "").trim(), subject: subject, lesson: slug,
    quiz_title: quiz.title || null, date: date, start_time: at, end_time: at, score: g.score, total: g.total,
    questions_json: JSON.stringify(g.questions), dedupe_key: key, lesson_path: lesson, source: CENTRE_SOURCE, entered_by: by, note: note,
    base_score: g.base_score, base_total: g.base_total, written_awarded: g.written_awarded, written_max: g.written_max,
  };
  var res = _withLock(function () {
    var sheet = _quizResultsSheet();
    _ensureColumns(sheet, CENTRE_EXTRA_COLS);
    var c = _headerIndex(sheet), last = sheet.getLastRow();
    if (last >= 2 && c.dedupe_key) {
      var keys = sheet.getRange(2, c.dedupe_key, last - 1, 1).getValues();
      for (var i = 0; i < keys.length; i++) {
        if (String(keys[i][0]) !== key) continue;
        var row = sheet.getRange(i + 2, 1, 1, sheet.getLastColumn()).getValues()[0];
        Object.keys(c).forEach(function (h) { if (rec.hasOwnProperty(h)) row[c[h] - 1] = rec[h] === null ? "" : rec[h]; });
        sheet.getRange(i + 2, 1, 1, row.length).setValues([row]);
        return { ok: true, updated: true };
      }
    }
    _appendByHeader(sheet, rec);
    return { ok: true, updated: false };
  }, UPLOAD_LOCK_WAIT_MS);
  res.bonus = g.bonus;
  _notifyCentre_(rec, lesson, res, payload);
  res.score = g.score; res.total = g.total; res.date = date; res.name = rec.name;
  res.wrong = g.questions.filter(function (q) { return !q.is_correct && !q.is_bonus; }).map(function (q) { return q.i + 1; });
  return res;
}

// -- Recalculate saved results after a question's marks change ---------------------------------------------
// A saved attempt (online or centre) keeps which questions were right in questions_json. When a question's marks
// change in Quiz Maker, this adds up the choice / true-false / matching part again with today's marks. The written
// part (score - base_score, total - base_total, as graded) stays exactly as it was. A dry run (the default) only
// counts and shows examples; apply: true writes score, total and base_score / base_total under the lock.
// A row whose questions can't be matched to today's exam (a question removed, an old row with no question ids
// and a different length) is skipped and counted, never guessed.

// Pure: today's quiz + one saved row's entries -> { base, baseT, entries, missing } or null when none of its
// questions can be found. Each saved answer is matched to today's question by its text first (question ids are
// positions for questions made in the editor and restart at g1 with every bulk paste, so they shift when questions
// are added, removed or moved), then by id, then by position when the counts agree. A saved answer whose question
// is no longer in the exam keeps the marks it had (missing counts them).
function _remarkNorm_(s) {
  return String(s == null ? "" : s).replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
}
function _remarkType_(t) { return t ? String(t) : "mcq"; }
function _remarkEntries_(quiz, entries) {
  if (!Array.isArray(entries) || !entries.length) return null;
  var qs = quiz.questions, byQid = {}, byText = {}, objIdx = [], used = {};
  qs.forEach(function (q, i) {
    if (!q || q.type === "written") return;
    objIdx.push(i);
    var id = _p2cQid(q, i); (byQid[id] = byQid[id] || []).push(i);
    var tx = _remarkNorm_(q.type ? q.prompt : q.q); if (tx) (byText[tx] = byText[tx] || []).push(i);
  });
  var objCount = entries.filter(function (e) { return !e || e.type !== "written"; }).length;
  var sameLength = objCount === objIdx.length;
  var free = function (list, type) {
    for (var j = 0; list && j < list.length; j++) if (!used[list[j]] && _remarkType_(qs[list[j]].type) === type) return list[j];
    return -1;
  };
  var base = 0, baseT = 0, out = [], matched = 0, missing = 0, ok = -1;
  for (var k = 0; k < entries.length; k++) {
    var e = entries[k] || {};
    if (e.type === "written") { out.push(e); continue; }
    ok++;
    var type = _remarkType_(e.type), tx = _remarkNorm_(e.question), pick = -1;
    if (tx) pick = free(byText[tx], type);
    if (pick < 0 && e.qid !== undefined && e.qid !== null && e.qid !== "") {
      pick = free(byQid[String(e.qid)], type);   // the wording was edited, or the saved answer has no text
    }
    if (pick < 0 && !tx && sameLength && !used[objIdx[ok]] && _remarkType_(qs[objIdx[ok]].type) === type) pick = objIdx[ok];
    var c = Object.assign({}, e), m;
    if (pick < 0) { m = isFinite(Number(e.marks)) && Number(e.marks) > 0 ? Number(e.marks) : 1; missing++; }
    else { used[pick] = true; matched++; m = _p2cMarks(qs[pick]); c.marks = m; if (_p2cIsBonus(qs[pick])) c.is_bonus = true; else delete c.is_bonus; }
    out.push(c);
    if (!c.is_bonus) baseT += m;
    if (e.is_correct) base += m;
  }
  if (!matched) return null;
  return { base: Math.round(base * 100) / 100, baseT: Math.round(baseT * 100) / 100, entries: out, missing: missing };
}

function handleAdminRemarkSaved(payload) {
  _requireAdminSession(payload);
  var lesson = _lessonPath(payload.lesson);
  if (!_centreInScope_(_centreCtx_(payload), lesson)) throw new Error("Not authorized.");
  var quiz = _centreQuiz_(lesson);
  var apply = payload.apply === true;
  var subject = String(quiz.subject || p4_subjectOf(lesson) || "").trim().toLowerCase();
  var slugs = _p2cSlugCandidates(lesson);
  var num = function (v) { return v === "" || v === null || v === undefined ? null : (isFinite(Number(v)) ? Number(v) : null); };
  var r2 = function (x) { return Math.round(x * 100) / 100; };
  var examOf = _examOf_(), years = _studentYears_();
  var run = function () {
    var sheet = _quizResultsSheet(), out = { ok: true, applied: apply, checked: 0, matched: 0, changed: 0, skipped: 0, partial: 0, unclear: 0, examples: [], skipped_examples: [] };
    if (sheet.getLastRow() < 2) return out;
    var c = _headerIndex(sheet);
    if (!c.questions_json || !c.score || !c.total || !c.lesson) return out;
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    values.forEach(function (row, idx) {
      if (slugs.indexOf(String(row[c.lesson - 1]).trim()) === -1) return;
      if (c.subject && subject && String(row[c.subject - 1]).trim().toLowerCase() !== subject) return;
      // Another grade's exam with the same folder name: not this one. Can't tell: counted, never changed.
      var cell = function (h) { return c[h] ? row[c[h] - 1] : ""; };
      var exam = examOf({ subject: subject, lesson: cell("lesson"), quiz_title: cell("quiz_title"), dedupe_key: cell("dedupe_key"), lesson_path: cell("lesson_path") },
        years[_phoneKey(cell("student_id"))]);
      if (exam.unclear) { out.unclear++; return; }
      if (exam.lesson && exam.lesson !== lesson) return;
      out.checked++;
      var got = _remarkEntries_(quiz, _p2cParse(String(row[c.questions_json - 1])));
      var score = num(row[c.score - 1]), total = num(row[c.total - 1]);
      if (!got || score === null || total === null) {
        out.skipped++;
        if (out.skipped_examples.length < 5) out.skipped_examples.push({ name: String(c.name ? row[c.name - 1] : "") || String(row[c.student_id - 1]),
          date: c.date ? String(row[c.date - 1] instanceof Date ? _fmt(row[c.date - 1], TZ, false) : row[c.date - 1]) : "", score: score + "/" + total });
        return;
      }
      out.matched++;
      if (got.missing) out.partial++;
      var bs = c.base_score ? num(row[c.base_score - 1]) : null, bt = c.base_total ? num(row[c.base_total - 1]) : null;
      var graded = bs !== null && bt !== null;          // written answers graded: keep their part as it is
      var ns = r2(got.base + (graded ? score - bs : 0)), nt = r2(got.baseT + (graded ? total - bt : 0));
      if (Math.abs(ns - score) < 1e-9 && Math.abs(nt - total) < 1e-9) return;
      out.changed++;
      if (out.examples.length < 8) out.examples.push({ name: String(c.name ? row[c.name - 1] : "") || String(row[c.student_id - 1]),
        date: c.date ? String(row[c.date - 1] instanceof Date ? _fmt(row[c.date - 1], TZ, false) : row[c.date - 1]) : "",
        source: c.source ? String(row[c.source - 1] || "online") : "online", before: score + "/" + total, after: ns + "/" + nt });
      if (!apply) return;
      var r = idx + 2;
      sheet.getRange(r, c.score).setValue(ns);
      sheet.getRange(r, c.total).setValue(nt);
      if (graded) { sheet.getRange(r, c.base_score).setValue(got.base); sheet.getRange(r, c.base_total).setValue(got.baseT); }
      sheet.getRange(r, c.questions_json).setValue(JSON.stringify(got.entries));
    });
    return out;
  };
  var res = apply ? _withLock(run, UPLOAD_LOCK_WAIT_MS) : run();
  if (apply && res.changed) {
    try { _notifyAdmin("🔁 <b>Marks recalculated</b>\n\n📘 " + _esc(_lessonWithTitle_(_prettyLesson(lesson), quiz.title)) + "\n✏️ " + res.changed +
      " saved result" + (res.changed === 1 ? "" : "s") + " updated", undefined, _tgSubjectOfPayload_({ lesson_path: lesson, subject: subject })); } catch (e) { console.error("remark notify failed: " + e); }
  }
  return res;
}

function _notifyCentre_(rec, lesson, res, payload) {
  try {
    var pct = rec.total ? " (" + Math.round(rec.score / rec.total * 100) + "%)" : "";
    var wrong = JSON.parse(rec.questions_json).filter(function (q) { return !q.is_correct && !q.is_bonus; }).map(function (q) { return q.i + 1; });
    var who = "";
    try { var s = _sheetValuesAsObjects(_students()).filter(function (r) { return _phoneKey(r.phone) === rec.entered_by; })[0]; who = s ? String(s.display_name || "") : ""; } catch (e) { who = ""; }
    _notifyAdmin("🏫 <b>Centre exam " + (res.updated ? "corrected" : "recorded") + "</b>\n\n👤 " + _esc(rec.name || rec.student_id) +
      "\n📘 " + _esc(_lessonWithTitle_(_prettyLesson(lesson), rec.quiz_title)) + "\n🎯 " + rec.score + "/" + rec.total + pct +
      (wrong.length ? "\n❌ Wrong: " + wrong.join(", ") : "\n✅ No mistakes") +
      (res.bonus ? "\n⭐ Bonus +" + res.bonus : "") + (rec.note ? "\n📝 " + _esc(rec.note) : "") +
      (who ? "\n✏️ by " + _esc(who) : ""), undefined, _tgSubjectOfPayload_({ lesson_path: lesson, subject: rec.subject }));
  } catch (err) {
    console.error("notifyCentre failed: " + err);
  }
}
