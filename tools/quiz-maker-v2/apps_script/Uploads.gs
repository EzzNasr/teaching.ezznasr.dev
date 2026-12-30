// Uploads: homework and quiz results arriving from a student. The file is written to Drive first, then the row under the lock,
// and the same upload sent twice is saved once.

// ---- Upload handlers: slow work OUTSIDE the lock ----------------------------
// Order for both uploads (a class finishing together used to queue behind one
// lock that also covered Drive file creation, and the last students timed out):
//   1. quick duplicate look, NO lock  -> a re-sent copy stops here, no Drive files
//   2. create the Drive file(s)       -> slow, many students at once, NO lock
//   3. lock: check again, write row   -> a few sheet calls, then released
// If step 3 finds the attempt was saved in the meantime, or fails (lock busy),
// the Drive files just made are trashed so retries never leave stray copies.
// Step 1 only reads: a missing tab or column is only ever created inside the lock (two requests adding the same header column at
// once is what produced the repeated-column sheets repairLayout() fixes).

// The table, or null when its spreadsheet can't be opened just now (the steps under the lock then try again).
function _peekTable(name) {
  try { return db_(name); } catch (e) { return null; }
}

// Is one of these keys already saved? Reads only the dedupe_key column.
function _alreadySaved(table, keys) {
  return table.rows({ columns: ["dedupe_key"] }).some(function (r) { return r.dedupe_key && keys.indexOf(String(r.dedupe_key)) !== -1; });
}

function _seenBeforeLock(table, keys) {
  try { return !!table && _alreadySaved(table, keys); } catch (e) { return false; }
}

// Inside the lock: adds the row unless the same attempt was saved in the meantime. Returns false when it was.
function _addOnce(table, keys, rec) {
  if (!table.exists()) table.prepare();      // no tab a moment ago: another request may have made it since
  if (_alreadySaved(table, keys)) return false;
  table.add(rec);
  return true;
}

function _trashQuietly(files) {
  files.forEach(function (f) { try { f.setTrashed(true); } catch (e) { /* best effort */ } });
}

function handleUploadSubmission(payload) {
  // No admin token required — this is the public "hand in your work" path.
  // student_id IS required (confirmed assign.js always sends it as of the
  // login rollout) — rejecting outright here beats silently accepting an
  // orphaned row nothing can ever match back to a student.
  if (!payload.student_id) throw new Error("Missing student_id — please sign in and try again.");
  // P4-S1 (plan 0.3): a session_token, when sent, must belong to student_id. A payload with NO token
  // is a record queued in a student's browser before this change; it keeps working until the Script
  // Property P4_LEGACY_UPLOADS is set to "0" (about 14 days after deploy).
  if (payload.session_token || _props().getProperty("P4_LEGACY_UPLOADS") === "0") _requireStudentSession(payload);

  var keys = _submissionKeys(payload);
  var table = _peekTable("Submissions");
  // Checked BEFORE any Drive file is created, so a re-sent copy leaves
  // no orphan files behind either.
  if (_seenBeforeLock(table, keys)) return { ok: true, duplicate: true };

  var made = [];   // Drive files created by THIS request (trashed again if the row isn't written)
  try {
    var folder = _folder("SUBMISSIONS_FOLDER_ID");
    var now = new Date();
    var timestamp = Utilities.formatDate(now, "UTC", "yyyyMMdd'T'HHmmss'Z'");
    // subject/lesson/name first so Drive's own alphabetical listing groups
    // one lesson's submissions together, then by student, then chronologically
    // for repeats — timestamp-first was fighting Drive's "date modified"
    // column, which already sorts by time for free.
    var stem = _safeName(payload.subject) + "--" + _safeName(payload.lesson) + "--" +
      _slugName(payload.name) + "--" + timestamp;

    var fileId = null;
    if (payload.submission_type === "file") {
      if (!payload.data_base64 || !payload.filename) throw new Error("Missing file data.");
      var bytes = Utilities.base64Decode(payload.data_base64);
      var blob = Utilities.newBlob(bytes, payload.mime_type || "application/octet-stream", payload.filename);
      blob.setName(stem + "--" + payload.filename);
      var file = folder.createFile(blob);
      made.push(file);
      fileId = file.getId();
    }

    // Cairo wall-clock text. Falls back to "now" if the browser sent no
    // usable time.
    var submittedAt = _cairoTime(payload.submitted_time) || _fmt(now, TZ, true);
    var dateStr = _cairoDate(submittedAt) || _fmt(now, TZ, false);

    var meta = {
      subject: payload.subject || null,
      lesson: payload.lesson || null,
      // student_id (v2 login) — required, checked above.
      student_id: payload.student_id,
      name: payload.name || null,
      email: payload.email || null,
      date: dateStr,
      submitted_time: submittedAt,
      submission_type: payload.submission_type || null,
      text: payload.text || null,
      url: payload.url || null,
      note: payload.note || null,
      file_id: fileId,
      file_name: payload.filename || null,
      // Graded assignments (submission_type: "graded") only — deterministic
      // score computed client-side in assign.js at submit time.
      score: typeof payload.score === "number" ? payload.score : null,
      total: typeof payload.total === "number" ? payload.total : null,
      answers: Array.isArray(payload.answers) ? payload.answers : null,
      // How restoreAllFromDrive() knows this attempt again.
      dedupe_keys: keys, lesson_path: _rowLessonPath_(payload),
    };
    // Written (handwritten) answers are teacher-graded and join score/total only once graded. A page cached
    // from before that rule still counts them as zero marks, so score/total is recomputed here from the
    // auto-graded answers alone (a no-op for current pages).
    if (payload.submission_type === "graded" && meta.answers && meta.answers.length) {
      var autoAns = meta.answers.filter(function (a) { return a && a.type !== "written"; });
      if (autoAns.length) {
        meta.total = autoAns.length;
        meta.score = autoAns.filter(function (a) { return a.is_correct === true; }).length;
      }
    }
    var metaBlob = Utilities.newBlob(JSON.stringify(meta, null, 2), "application/json", stem + "--meta.json");
    made.push(folder.createFile(metaBlob));

    // Mirror into the Submissions sheet — this is what the dashboards
    // actually query. The Drive JSON above stays as the durable per-attempt
    // record with the full, untruncated text.
    var fullText = meta.text || "";
    var truncated = fullText.length > TEXT_CELL_LIMIT;
    var cellText = truncated ? fullText.slice(0, TEXT_CELL_LIMIT) : fullText;

    var result = _withLock(function () {
      var saved = _addOnce(table || db_("Submissions"), keys, {
        student_id: meta.student_id, name: meta.name, subject: meta.subject, lesson: meta.lesson,
        submission_type: meta.submission_type, text: cellText, text_truncated: truncated,
        url: meta.url, note: meta.note, file_id: meta.file_id, file_name: meta.file_name,
        date: meta.date, submitted_time: meta.submitted_time, score: meta.score, total: meta.total,
        answers_json: JSON.stringify(meta.answers || []), dedupe_key: keys[0],
        lesson_path: _rowLessonPath_(payload),
      });
      return saved ? { ok: true, file_id: fileId } : { ok: true, duplicate: true };
    }, UPLOAD_LOCK_WAIT_MS);

    if (result.duplicate) _trashQuietly(made);   // saved by a parallel request while we worked
    _notifySubmission(payload, result);
    return result;
  } catch (err) {
    _trashQuietly(made);                          // no row was written — don't leave the files behind
    throw err;
  }
}

function handleUploadQuizResult(payload) {
  // No admin token required — same trust model as assignment submissions,
  // this is just "record my score", not a privileged action. student_id
  // IS required though (confirmed quiz.js always sends it as of the login
  // rollout) — same reasoning as handleUploadSubmission above.
  if (!payload.student_id) throw new Error("Missing student_id — please sign in and try again.");
  // P4-S1 (plan 0.3): same rule as handleUploadSubmission. A session_token, when sent, must validate;
  // no token is accepted only while P4_LEGACY_UPLOADS is not "0".
  if (payload.session_token || _props().getProperty("P4_LEGACY_UPLOADS") === "0") _requireStudentSession(payload);
  // Bug fix (found alongside the video-lock pipeline fix): quiz.js's embedded
  // quiz data only ever carried the bare lesson SLUG (e.g. "functions"), never
  // the full subject/[group/]slug path the Quizzes sheet is actually keyed by
  // (the same convention as admin_set_quiz_lock, admin_set_lesson_lock,
  // admin_set_video, and admin_list_lessons — see _lessonPath). That meant
  // this check NEVER matched a real Quizzes row for ANY lesson, so a locked
  // quiz always looked open at submission time too. quiz.js now also sends
  // lesson_path (derived from the page URL, same way video.js already does)
  // specifically for this check; lesson_path is a payload field, kept
  // separate from payload.lesson (the bare slug) since QuizResults/dashboards
  // already store/read that field as the slug — changing its meaning would
  // break existing rows. Falls back to payload.lesson for any client that
  // hasn't picked up the quiz.js fix yet (fails toward the OLD, broken-open
  // behavior in that case, not toward newly locking out a stale client).
  var gateLesson = payload.lesson_path || payload.lesson;
  if (_quizLockedForStudent(_lessonPath(gateLesson), payload.student_id)) throw new Error("This quiz is locked.");

  var keys = _quizKeys(payload);
  var table = _peekTable("QuizResults");
  if (_seenBeforeLock(table, keys)) return { ok: true, duplicate: true };

  var made = [];
  try {
    var folder = _folder("QUIZ_RESULTS_FOLDER_ID");
    var now = new Date();
    var timestamp = Utilities.formatDate(now, "UTC", "yyyyMMdd'T'HHmmss'Z'");
    var stem = _safeName(payload.subject) + "--" + _safeName(payload.lesson) + "--" +
      _slugName(payload.name) + "--" + timestamp;

    var startAt = _cairoTime(payload.start_time);
    var endAt = _cairoTime(payload.end_time);

    var record = {
      subject: payload.subject || null,
      lesson: payload.lesson || null,
      quiz_title: payload.quiz_title || null,
      // student_id (v2 login) — required, checked above.
      student_id: payload.student_id,
      name: payload.name || null,
      email: payload.email || null,
      date: _cairoDate(startAt) || payload.date || _fmt(now, TZ, false),
      start_time: startAt || null,
      end_time: endAt || null,
      score: typeof payload.score === "number" ? payload.score : null,
      total: typeof payload.total === "number" ? payload.total : null,
      // v2 record shape: every question answered (with per-question
      // "chapter"), not just the misses — lets grading aggregate by chapter.
      // Falls back to the old wrong-only array if an un-migrated quiz.js is
      // still live somewhere mid-rollout.
      questions: Array.isArray(payload.questions) ? payload.questions : null,
      // Kept for backward compatibility with pre-v2 quiz.js during rollout;
      // not populated going forward once every page is on the new engine.
      wrong_questions: Array.isArray(payload.wrong_questions) ? payload.wrong_questions : [],
      dedupe_keys: keys, lesson_path: _rowLessonPath_(payload),   // how restoreAllFromDrive() knows this attempt again
    };

    var blob = Utilities.newBlob(JSON.stringify(record, null, 2), "application/json", stem + "--quiz-result.json");
    made.push(folder.createFile(blob));

    // Mirror into the QuizResults sheet — this is what the dashboards
    // query; the Drive JSON above stays as the durable per-attempt record.
    var result = _withLock(function () {
      var saved = _addOnce(table || db_("QuizResults"), keys, {
        student_id: record.student_id, name: record.name, subject: record.subject, lesson: record.lesson,
        quiz_title: record.quiz_title, date: record.date, start_time: record.start_time, end_time: record.end_time,
        score: record.score, total: record.total,
        questions_json: JSON.stringify(record.questions || record.wrong_questions || []),
        dedupe_key: keys[0], lesson_path: _rowLessonPath_(payload),
      });
      return saved ? { ok: true } : { ok: true, duplicate: true };
    }, UPLOAD_LOCK_WAIT_MS);

    if (result.duplicate) _trashQuietly(made);
    _notifyQuiz(payload, result);
    return result;
  } catch (err) {
    _trashQuietly(made);
    throw err;
  }
}
