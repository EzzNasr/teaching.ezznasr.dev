// Grading: a teacher marks handwritten answers against a model answer, and the student's total follows.

// Actions:
//   admin_set_written_models  Quiz Maker -> server: model answer + max marks per written question
//   admin_get_written_models  server -> Quiz Maker: read them back so editing a lesson keeps them
//   admin_grading_queue       filtered list of written answers (pending / graded / all)
//   admin_grade_written       set marks + note for one written answer (idempotent regrade)
//   get_written_image         photo bytes (base64), ONLY for an admin or the owning student
//
// Why model answers are in their own tab: the public get_quiz action returns the quiz JSON
// (with correct answers) to every student, so a model answer inside it would leak.
// "WrittenModels" is only ever read by the admin actions in this file.
//
// WrittenAnswers: the rows are made when the photo arrives (WrittenAnswers.gs); awarded is blank until graded.
//   submission_id = the attempt's dedupe_key (QuizResults for kind "quiz", Submissions for
//   kind "homework"); blank kind means "quiz".
//
// Score rule: QuizResults.score/total as submitted by the page cover the AUTO-graded questions
// only. Grading stores that once in base_score/base_total, then always sets
//   score = base_score + sum(awarded of graded written answers)
//   total = base_total + sum(max     of graded written answers)
// so grading the same answer twice, or regrading, always lands on the same number.

// Only read by test_integration_s1_s4.js; the real list is in Tables.gs.
var WA_HEADERS = ["submission_id", "student_id", "lesson", "question_id", "drive_file_id",
                  "awarded", "max", "note", "graded_at"];
var GRADING_QUEUE_LIMIT = 500;
var GRADING_MAX_MODEL_CHARS = 5000;

function _gCanon(l) { var s = String(l == null ? "" : l).trim().toLowerCase(); return typeof p2k_canon === "function" ? p2k_canon(s) : s; }
function _gKind(v) { return String(v || "").trim().toLowerCase() === "homework" ? "homework" : "quiz"; }

// Only for test_centre_results.js and test_p4_s3_people.js, which fill the sheet by hand.
function _gAnswersSheet() {
  db_("WrittenAnswers").prepare();
  return _dataSs().getSheetByName("WrittenAnswers");
}

function _gNum(v) {
  if (v === "" || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

// ---- admin_set_written_models ---------------------------------------------------------
// payload: {lesson, models: [{question_id, max_marks, model_answer, prompt}]}
// Upsert by (lesson, question_id). Never deletes: a question removed from the quiz simply
// stops being referenced, and old grades keep their max.
function handleAdminSetWrittenModels(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  var models = payload.models;
  if (!Array.isArray(models)) throw new Error("models must be a list.");
  var clean = models.map(function (m) {
    var qid = String(m && m.question_id != null ? m.question_id : "").trim();
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(qid)) throw new Error("Invalid question_id.");
    var max = _gNum(m.max_marks);
    if (max === null || max <= 0 || max > 100) throw new Error("max_marks must be between 0 and 100.");
    var ans = String(m.model_answer == null ? "" : m.model_answer);
    if (ans.length > GRADING_MAX_MODEL_CHARS) throw new Error("Model answer is too long.");
    return { question_id: qid, max_marks: max, model_answer: ans, prompt: String(m.prompt == null ? "" : m.prompt).slice(0, 2000) };
  });
  return _withLock(function () {
    var table = db_("WrittenModels").prepare(), existing = {};
    table.rows().forEach(function (r) { existing[_gCanon(r.lesson) + "|" + String(r.question_id).trim()] = r._row; });
    var now = _fmt(new Date(), TZ, true), added = 0, updated = 0;
    clean.forEach(function (m) {
      var key = lesson + "|" + m.question_id;
      var rec = { max_marks: m.max_marks, model_answer: m.model_answer, prompt: m.prompt, updated_at: now };
      if (existing[key]) { table.update(existing[key], rec); updated++; return; }
      rec.lesson = lesson; rec.question_id = m.question_id;
      existing[key] = table.add(rec);
      added++;
    });
    return { ok: true, lesson: lesson, added: added, updated: updated };
  });
}

// ---- admin_get_written_models ---------------------------------------------------------
function handleAdminGetWrittenModels(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson), out = [];
  db_("WrittenModels").objects().forEach(function (r) {
    if (_gCanon(r.lesson) === lesson) out.push({ question_id: String(r.question_id), max_marks: _gNum(r.max_marks), model_answer: String(r.model_answer || ""), prompt: String(r.prompt || "") });
  });
  return { ok: true, lesson: lesson, models: out };
}

function _gModelMap() {
  var out = {};
  db_("WrittenModels").objects().forEach(function (r) {
    out[_gCanon(r.lesson) + "|" + String(r.question_id).trim()] = {
      max: _gNum(r.max_marks), model_answer: String(r.model_answer || ""), prompt: String(r.prompt || "") };
  });
  return out;
}

// ---- admin_grading_queue --------------------------------------------------------------
// payload filters (all optional): year "Senior 1"|"Senior 2", group, lesson, student (a phone),
// status "pending" (default) | "graded" | "all".
function handleAdminGradingQueue(payload) {
  _requireAdminAny(payload);
  var status = String(payload.status || "pending").toLowerCase();
  if (["pending", "graded", "all"].indexOf(status) === -1) throw new Error("Unknown status.");
  var lessonF = payload.lesson ? _gCanon(payload.lesson) : "";
  var yearF = String(payload.year || "").trim();
  var studentF = payload.student ? _normalizePhone(payload.student) : "";   // NOT student_id: with a session, student_id is the ADMIN (adminCall overwrites it)

  var allowed = null;                      // set of phone keys when filtering by group
  if (payload.group) {
    allowed = {};
    var gk = _groupKey(String(payload.group));
    _groupMembers(gk, null).forEach(function (m) { allowed[_phoneKey(m.phone)] = true; });
  }

  var people = {};
  db_("Students").objects().forEach(function (r) {
    var k = _phoneKey(r.phone);
    if (k && !people.hasOwnProperty(k)) people[k] = { name: String(r.display_name || ""), year: String(r.year || "") };
  });

  var models = _gModelMap();
  var items = [], pending = 0, graded = 0;
  db_("WrittenAnswers").objects().forEach(function (r) {
    if (!r.submission_id || !r.question_id) return;
    var pk = _phoneKey(r.student_id), p = people[pk] || { name: "", year: "" };
    var lesson = _gCanon(r.lesson);
    if (lessonF && lesson !== lessonF) return;
    if (yearF && p.year !== yearF) return;
    if (studentF && !_phonesMatch(r.student_id, studentF)) return;
    if (allowed && !allowed[pk]) return;
    var awarded = _gNum(r.awarded);
    var isGraded = awarded !== null;
    if (isGraded) graded++; else pending++;
    if (status === "pending" && isGraded) return;
    if (status === "graded" && !isGraded) return;
    var m = models[lesson + "|" + String(r.question_id).trim()] || {};
    items.push({
      submission_id: String(r.submission_id), kind: _gKind(r.kind),
      student_id: String(r.student_id), name: p.name, year: p.year,
      lesson: lesson, question_id: String(r.question_id),
      prompt: m.prompt || "", model_answer: m.model_answer || "",
      max: m.max != null ? m.max : _gNum(r.max),
      awarded: awarded, note: String(r.note || ""), graded_at: String(r.graded_at || ""),
      has_image: !!String(r.drive_file_id || "").trim(),
      image_count: String(r.drive_file_id || "").split(",").filter(String).length
    });
  });
  items.sort(function (a, b) {
    return a.lesson < b.lesson ? -1 : a.lesson > b.lesson ? 1 :
      a.name < b.name ? -1 : a.name > b.name ? 1 :
      a.submission_id < b.submission_id ? -1 : a.submission_id > b.submission_id ? 1 :
      a.question_id < b.question_id ? -1 : a.question_id > b.question_id ? 1 : 0;
  });
  var truncated = items.length > GRADING_QUEUE_LIMIT;
  return { ok: true, items: items.slice(0, GRADING_QUEUE_LIMIT), truncated: truncated,
           counts: { pending: pending, graded: graded } };
}

// ---- admin_grade_written --------------------------------------------------------------
// payload: {submission_id, question_id, awarded, note?, student?}   (student = the answer's owner, only to disambiguate)
function handleAdminGradeWritten(payload) {
  _requireAdminAny(payload);
  var sid = String(payload.submission_id || "").trim();
  var qid = String(payload.question_id || "").trim();
  if (!sid || !qid) throw new Error("Missing submission_id or question_id.");
  var awarded = _gNum(payload.awarded);
  if (awarded === null || awarded < 0) throw new Error("Marks must be a number, 0 or more.");
  awarded = Math.round(awarded * 100) / 100;
  var note = String(payload.note == null ? "" : payload.note).slice(0, 1000);

  return _withLock(function () {
    var table = db_("WrittenAnswers").prepare(), rows = table.rows();
    var row = rows.filter(function (r) {
      return String(r.submission_id).trim() === sid && String(r.question_id).trim() === qid && (!payload.student || _phonesMatch(r.student_id, payload.student));
    })[0];
    if (!row) throw new Error("Written answer not found.");
    var lesson = _gCanon(row.lesson), kind = _gKind(row.kind);
    var model = _gModelMap()[lesson + "|" + qid];
    var max = model && model.max != null ? model.max : _gNum(row.max);
    if (max === null) throw new Error("No max marks set for this question. Sync the quiz from Quiz Maker first.");
    if (awarded > max) throw new Error("Marks can't be more than " + max + ".");

    var before = { awarded: _gNum(row.awarded), note: String(row.note || "") };
    var grade = { awarded: awarded, max: max, note: note, graded_at: _fmt(new Date(), TZ, true), graded_by: "admin" };
    table.update(row._row, grade);
    Object.assign(row, grade);

    var totals = _gRecomputeTotals(rows, sid, kind);
    _gAudit("grade_written", { submission_id: sid, question_id: qid }, before, { awarded: awarded, note: note }, payload);
    return { ok: true, submission_id: sid, question_id: qid, awarded: awarded, max: max, attempt: totals };
  });
}

// The written questions of one saved quiz attempt that are bonus questions (marked is_bonus in its questions_json).
function _gBonusQids_(kind, sid) {
  var out = {};
  if (kind === "homework") return out;
  try {
    var table = db_("QuizResults");
    var hit = table.rows({ columns: ["dedupe_key"] }).filter(function (r) { return String(r.dedupe_key).trim() === sid; })[0];
    var arr = hit ? JSON.parse(String(table.row(hit._row).questions_json || "[]")) : [];
    (Array.isArray(arr) ? arr : []).forEach(function (q) { if (q && q.is_bonus && q.type === "written") out[String(q.qid != null ? q.qid : q.id)] = true; });
  } catch (e) { /* no bonus info: every written question counts as before */ }
  return out;
}

// Works out one attempt's score again: the part marked automatically + the graded written answers. Doing it twice changes nothing.
// answers = the WrittenAnswers rows.
function _gRecomputeTotals(answers, sid, kind) {
  var sumA = 0, sumM = 0, n = 0, perQ = {}, bonusQ = _gBonusQids_(kind, sid);
  answers.forEach(function (r) {
    if (String(r.submission_id).trim() !== sid || _gKind(r.kind) !== kind) return;
    var a = _gNum(r.awarded), m = _gNum(r.max), qid = String(r.question_id).trim();
    if (a === null || m === null) return;
    sumA += a; if (!bonusQ[qid]) sumM += m; n++;   // a bonus written question adds to the score only
    perQ[qid] = { awarded: a, max: m, note: String(r.note || "") };
  });
  var table = db_(kind === "homework" ? "Submissions" : "QuizResults"), jsonCol = kind === "homework" ? "answers_json" : "questions_json";
  if (kind !== "homework" && table.count()) table.need(["score", "total", jsonCol]);   // before prepare() would add them empty
  table.prepare(["base_score", "base_total", "written_awarded", "written_max"]);
  var hit = table.rows({ columns: ["dedupe_key"] }).filter(function (r) { return String(r.dedupe_key).trim() === sid; })[0];
  if (!hit) return null;   // attempt row not found (written answer exists without an attempt row)

  var row = table.row(hit._row), change = {};
  var baseS = _gNum(row.base_score), baseT = _gNum(row.base_total);
  if (baseS === null) {                                   // first grading of this attempt: remember the auto part
    baseS = change.base_score = _gNum(row.score) || 0;
    baseT = change.base_total = _gNum(row.total) || 0;
  }
  change.score = Math.round((baseS + sumA) * 100) / 100;
  change.total = Math.round((baseT + sumM) * 100) / 100;
  change.written_awarded = sumA;
  change.written_max = sumM;
  // Correct/wrong list: update or append the written entries inside the stored JSON array.
  var arr;
  try { arr = JSON.parse(String(row[jsonCol] || "[]")); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [];
  Object.keys(perQ).forEach(function (qid) {
    var g = perQ[qid], found = false;
    arr.forEach(function (q) {
      if (q && String(q.id != null ? q.id : q.qid) === qid) {
        q.type = "written"; q.awarded = g.awarded; q.max = g.max; q.note = g.note;
        q.correct = g.awarded >= g.max; q.is_correct = q.correct; q.partial = g.awarded > 0 && g.awarded < g.max; q.pending = false; found = true;
      }
    });
    if (!found) arr.push({ id: qid, type: "written", awarded: g.awarded, max: g.max, note: g.note,
                           correct: g.awarded >= g.max, partial: g.awarded > 0 && g.awarded < g.max, pending: false });
  });
  change[jsonCol] = JSON.stringify(arr);
  table.update(row._row, change);
  return { score: baseS + sumA, total: baseT + sumM, graded_written: n };
}

// Only for test_centre_results.js: the old form with a sheet and its columns.
function _gRecomputeAttempt(sheet, cols, sid, kind) { return _gRecomputeTotals(db_("WrittenAnswers").rows(), sid, kind); }

// ---- get_written_image ----------------------------------------------------------------
// payload: {submission_id, question_id} plus EITHER admin credentials (token, or an admin's
// student_id+session_token) OR the owning student's student_id+session_token.
function handleGetWrittenImage(payload) {
  var sid = String(payload.submission_id || "").trim(), qid = String(payload.question_id || "").trim();
  if (!sid || !qid) throw new Error("Missing submission_id or question_id.");
  var isAdmin = false;
  try { _requireAdminAny(payload); isAdmin = true; } catch (e) { isAdmin = false; }
  var hit = db_("WrittenAnswers").objects().filter(function (r) {
    return String(r.submission_id).trim() === sid && String(r.question_id).trim() === qid;
  })[0];
  if (!hit) throw new Error("Not allowed.");                 // same message for "missing" and "not yours"
  if (!isAdmin) {
    _requireStudentSession(payload);
    if (!_phonesMatch(hit.student_id, payload.student_id)) throw new Error("Not allowed.");
  }
  var files = String(hit.drive_file_id || "").split(",").map(function (s) { return s.trim(); }).filter(String);
  var fid = files[Math.max(0, Math.min(files.length - 1, Math.floor(Number(payload.index) || 0)))];   // up to 3 photos per answer
  if (!fid) throw new Error("No photo for this answer.");
  var blob = DriveApp.getFileById(fid).getBlob();
  return { ok: true, content_type: blob.getContentType(), data_base64: Utilities.base64Encode(blob.getBytes()) };
}

// Best-effort audit trail.
function _gAudit(action, ref, before, after, payload) {
  try {
    // Who graded it (the signed-in phone), so the Team page log can say whether a teacher or an assistant did it.
    var who = payload && payload.student_id && !payload.token ? String(payload.student_id) : "admin";
    if (typeof p2_audit === "function") p2_audit(who, action, ref, before, after);
  } catch (e) { /* auditing must never block grading */ }
}

// =====================================================================================
// The entry points Routes.gs calls (_p2Call), named as in docs/contract.md.
// Grading and the queue sit behind FF_GRADING. Authoring (models) and the image fetch do not:
// the Quiz Maker must be able to save model answers before the feature is switched on, and an
// image row only exists once capture (FF_CAMERA) has been on.
// =====================================================================================
function p2_admin_grading_queue(payload) {
  p2_requireFlag("FF_GRADING");
  var res = handleAdminGradingQueue(payload || {});
  (res.items || []).forEach(function (it) { it.student = it.student_id; });   // contract field name
  return res;
}
function p2_admin_grade_written(payload) {
  p2_requireFlag("FF_GRADING");
  return handleAdminGradeWritten(payload || {});
}
function p2_admin_set_written_models(payload) { return handleAdminSetWrittenModels(payload || {}); }
function p2_admin_get_written_models(payload) { return handleAdminGetWrittenModels(payload || {}); }
function p2_get_written_image(payload) { return handleGetWrittenImage(payload || {}); }
