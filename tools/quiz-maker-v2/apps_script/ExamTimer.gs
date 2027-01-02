// ExamTimer: a quiz with a time limit. The server keeps each student's clock, so a refresh or another phone never restarts it.

// A quiz is a timed exam when its content has "time_limit_min" (Quiz Maker: "Time limit"). Each student gets one try:
//   ready   -> the page shows the rules and a Start button; the questions are not sent yet
//   running -> started; the page gets the questions, the time left and the attempt's id
//   over    -> handed in, or the time has passed: nothing can be started or answered again
// The page hands the answers in by itself at zero. Answers that arrive later (a lost connection) are still saved once, and
// the teacher is told how late they were, so two hours of work are never thrown away.
//
// ExamStarts: one row per student and exam. The owner may change it by hand: a larger "minutes" gives more time, and
// deleting the row gives that student a new try.
// Works only while FF_DEFERRED_ANSWERS is on (the server marks the quiz); otherwise it is an ordinary quiz.

var EXAM_MAX_MIN = 600;
var EXAM_LATE_AFTER_MS = 2 * 60000;       // sending itself takes a moment: up to this is "on time"

function exam_minutes_(quiz) {
  var m = Math.round(Number(quiz && quiz.time_limit_min));
  return m > 0 ? Math.min(EXAM_MAX_MIN, m) : 0;
}

// The student's row with its end, or null. The newest one wins.
function exam_row_(table, student, lesson) {
  if (!table.count()) return null;
  var r = table.need(["student_id", "lesson", "attempt_id", "minutes", "started_ms", "submitted_at"]).rows().filter(function (x) {
    return _phonesMatch(x.student_id, student) && _canonKey(String(x.lesson).trim().toLowerCase()) === lesson;
  }).pop();
  if (!r) return null;
  r.ends = Number(r.started_ms) + Number(r.minutes) * 60000;
  return r;
}

/** get_quiz, last step: what this student may see of a timed exam now. Any other quiz passes through unchanged. */
function exam_forPage_(resp, payload) {
  var minutes = resp && !resp.locked && resp.quiz && resp.quiz.deferred ? exam_minutes_(resp.quiz) : 0;
  if (!minutes) return resp;
  var who = _sessionState(payload);
  if (who !== "student" && who !== "admin") {
    var refused = { ok: true, locked: true, need: "login" };
    if (who === "stale") refused.session_replaced = true;
    return refused;
  }
  var row = exam_row_(db_("ExamStarts"), payload.student_id, _lessonPath(payload.lesson_path || payload.lesson));
  var timed = { state: "ready", minutes: minutes, count: resp.quiz.questions.length };
  if (row) {
    var left = row.ends - Date.now();
    timed.submitted = String(row.submitted_at) !== "";
    timed.state = timed.submitted || !(left > 0) ? "over" : "running";
    timed.minutes = Number(row.minutes);
    timed.attempt_id = String(row.attempt_id);
    timed.started_at = new Date(Number(row.started_ms)).toISOString();
    timed.remaining_ms = timed.state === "running" ? left : 0;
  }
  // Time up but not handed in: the page still needs the questions, to send the answers kept on the device.
  if (!row || timed.submitted) resp.quiz.questions = [];
  resp.timed = timed;
  return resp;
}

/** start_exam: starts this student's clock, once. Starting again just returns the clock that is already running. */
function handleStartExam(payload) {
  _requireStudentSession(payload);
  var now = handleGetQuizForPage(payload);
  if (now.locked || !now.timed || now.timed.state !== "ready") return now;
  var lesson = _lessonPath(payload.lesson_path || payload.lesson);
  _withLock(function () {
    var table = db_("ExamStarts").prepare();
    if (exam_row_(table, payload.student_id, lesson)) return;
    var at = new Date();
    table.add({ student_id: _canonicalPhone(payload.student_id), lesson: lesson, attempt_id: Utilities.getUuid(), started_at: _fmt(at, TZ, true),
                minutes: now.timed.minutes, started_ms: at.getTime(), submitted_at: "", late_min: "" });
  });
  return handleGetQuizForPage(payload);
}

/** upload_quiz_result, first step: null for an ordinary quiz, else { lesson, payload } with the server's own times. */
function exam_checkSubmit_(payload) {
  if (!payload || !payload.student_id || !p2_flag("FF_DEFERRED_ANSWERS")) return null;
  var lesson = _lessonPath(payload.lesson_path || payload.lesson), json = _lookupQuizContent(lesson), quiz = null;
  try { quiz = json ? JSON.parse(json) : null; } catch (e) { quiz = null; }
  if (!exam_minutes_(quiz)) return null;
  _requireStudentSession(payload);
  var row = exam_row_(db_("ExamStarts"), payload.student_id, lesson);
  if (!row) throw new Error("Start the exam first.");
  if (String(payload.client_id) !== String(row.attempt_id)) throw new Error("This exam is locked: you can take it only once.");
  var late = Date.now() - row.ends, out = Object.assign({}, payload);
  out.start_time = new Date(Number(row.started_ms)).toISOString();
  out.end_time = new Date().toISOString();
  out.late_min = late > EXAM_LATE_AFTER_MS ? Math.ceil(late / 60000) : 0;
  return { lesson: lesson, payload: out };
}

/** upload_quiz_result, last step: the exam is handed in, so it is locked for this student from now on. */
function exam_handedIn_(exam) {
  _withLock(function () {
    var table = db_("ExamStarts").prepare(), row = exam_row_(table, exam.payload.student_id, exam.lesson);
    if (row && String(row.submitted_at) === "") table.update(row._row, { submitted_at: _fmt(new Date(), TZ, true), late_min: exam.payload.late_min || "" });
  }, UPLOAD_LOCK_WAIT_MS);
}
