// Quizzes: a lesson's quiz. Locking it, saving its questions, and giving them to a student who may open it.

// -- Quiz gate: lock/unlock a lesson's quiz, separate from its video ---------------
// A lesson with no row here is OPEN (unchanged behaviour). Once explicitly gated,
// a new row starts LOCKED. See the "Quiz gate" note at the top of this file.

var QUIZ_HEADERS = ["lesson", "locked", "updated_at"];
var QUIZ_CACHE_SECONDS = 30;
function _quizCacheKey(lesson) { return "qlk:" + _md5(lesson); }

function _findQuizRow(sheet, lesson) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var c = _needCols(sheet, "Quizzes", ["lesson", "locked"]);
  var values = sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) {
      return { row: i + 2, cols: c, locked: _isLockedCell(values[i][c.locked - 1]) };
    }
  }
  return null;
}

// True/false, straight from the sheet — used by admin_set_quiz_lock and the dashboard,
// where a fresh answer matters more than saving a read. A damaged Quizzes tab (a
// renamed/deleted column) FAILS CLOSED, same as the video lock and entitlements: the
// quiz is treated as locked until the sheet is fixed, rather than quietly opening it.
function _quizLockedNow(lesson) {
  var sheet = _ss().getSheetByName("Quizzes");
  if (!sheet) return false;
  try {
    var found = _findQuizRow(sheet, lesson);
    return !!(found && found.locked);
  } catch (e) {
    return true;
  }
}

// Cached briefly — this is called on every quiz SUBMISSION, so a class finishing
// together shouldn't cost one sheet read each. admin_set_quiz_lock clears the entry
// at once; a lock flipped by hand in the Sheet can take up to this long to apply.
function _isQuizLocked(rawLesson) {
  var lesson;
  try { lesson = _lessonPath(rawLesson); } catch (e) { return false; }   // an unrecognisable lesson can't be "locked"
  var cache = CacheService.getScriptCache();
  var ck = _quizCacheKey(lesson);
  var hit = cache.get(ck);
  if (hit !== null) return hit === "1";
  var locked = _quizLockedNow(lesson);
  cache.put(ck, locked ? "1" : "0", QUIZ_CACHE_SECONDS);
  return locked;
}

// Public. What quiz.js checks before showing the quiz at all. student_id is optional
// (an anonymous check just sees the global lock); passing it also picks up a group's
// or student's timed override, so a student in an "open early" group sees it as open.
function handleGetQuizState(payload) {
  var lesson = _lessonPath(payload.lesson);
  var lockedGlobally = _isQuizLocked(lesson);
  var locked = payload.student_id ? _quizLockedForStudent(lesson, payload.student_id) : lockedGlobally;
  return { ok: true, lesson: lesson, locked: locked, locked_globally: lockedGlobally };
}

// locked is REQUIRED (this toggles one thing, unlike admin_set_video's partial updates).
function handleAdminSetQuizLock(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  if (payload.locked === undefined || payload.locked === null) throw new Error("Missing locked (true or false).");
  var wantLocked = _isLockedCell(payload.locked);

  var result = _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("Quizzes");
    var found = sheet ? _findQuizRow(sheet, lesson) : null;
    var now = _fmt(new Date(), TZ, true);
    if (found) {
      sheet.getRange(found.row, found.cols.locked).setValue(wantLocked);
      if (found.cols.updated_at) sheet.getRange(found.row, found.cols.updated_at).setNumberFormat("@").setValue(now);
      return { ok: true, lesson: lesson, locked: wantLocked };
    }
    sheet = _sheetByName(ss, "Quizzes", QUIZ_HEADERS);
    _ensureColumns(sheet, QUIZ_HEADERS);
    _appendByHeader(sheet, { lesson: lesson, locked: wantLocked, updated_at: now });
    return { ok: true, lesson: lesson, locked: wantLocked };
  });
  CacheService.getScriptCache().remove(_quizCacheKey(lesson));
  return result;
}

// -- Quiz content: the actual questions/answers, served only when unlocked --------
// Historically the quiz's full question+answer JSON was baked straight into
// quiz.html by the desktop Quiz Maker, so the quiz-lock above only ever hid the
// UI — the real content sat in the page source for anyone to read regardless of
// lock state. This mirrors what get_video already does for videos: the content
// lives here instead, and get_quiz only puts it in a response when this viewer
// is actually allowed to see it. A locked (or not-yet-synced) quiz never has its
// questions leave the server.
var QUIZ_CONTENT_HEADERS = ["lesson", "content_json", "updated_at"];
var QUIZ_CONTENT_CACHE_SECONDS = 30;
function _quizContentCacheKey(lesson) { return "qct:" + _md5(lesson); }

function _findQuizContentRow(sheet, lesson) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var c = _needCols(sheet, "QuizContent", ["lesson", "content_json"]);
  var values = sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) {
      return { row: i + 2, cols: c, content_json: String(values[i][c.content_json - 1] || "") };
    }
  }
  return null;
}

function _lookupQuizContent(lesson) {
  var cache = CacheService.getScriptCache();
  var ck = _quizContentCacheKey(lesson);
  var hit = cache.get(ck);
  if (hit !== null) return hit === "" ? null : hit;
  var sheet = _ss().getSheetByName("QuizContent");
  var found = sheet ? _findQuizContentRow(sheet, lesson) : null;
  var json = found ? found.content_json : null;
  // Cache stores "" for "nothing synced yet" so that case doesn't re-read every time either.
  cache.put(ck, json || "", QUIZ_CONTENT_CACHE_SECONDS);
  return json;
}

// Public. What quiz.js now actually loads the quiz from — replaces reading the
// questions out of the page's own embedded JSON. locked:true means exactly what
// get_quiz_state's locked meant, computed the same way (global lock plus any
// per-student QuizAccess override), except this also withholds the questions
// themselves rather than just telling the page to show a "locked" screen.
function handleGetQuiz(payload) {
  var gateLesson = payload.lesson_path || payload.lesson;   // same convention as handleUploadQuizResult above
  var lesson = _lessonPath(gateLesson);
  if (_isQuizLocked(lesson)) {
    // Opened for some students only: a phone number is not proof of who is asking, the live sign-in is.
    if (_quizLockedForStudent(lesson, payload.student_id)) return { ok: true, locked: true };
    var who = _sessionState(payload);
    if (who !== "student" && who !== "admin") {
      var refused = { ok: true, locked: true, need: "login" };
      if (who === "stale") refused.session_replaced = true;   // the page says "signed in on another device"
      return refused;
    }
  }
  var json = _lookupQuizContent(lesson);
  if (!json) return { ok: true, locked: false, quiz: null }; // this lesson hasn't been synced to the server yet
  try {
    return { ok: true, locked: false, quiz: JSON.parse(json) };
  } catch (e) {
    return { ok: true, locked: false, quiz: null };
  }
}

// content_json: the full quiz object (subject/lesson/title/questions, with
// correct answers) as a JSON string. Kept in sync by the desktop Quiz Maker the
// same way admin_set_video keeps a video's URL in sync — called every time a
// lesson's quiz is generated or edited, so this is always what get_quiz reads.
// R-SEC07: question text is HTML (for example <code>def</code>). Only plain formatting tags are kept, with no
// attributes; whole blocks such as <script> or <svg> are removed with their content; any other tag is removed and
// its text kept; a "<" left over that could start a tag becomes "&lt;". The pages run their own allow-list too
// (safeHtml in quiz.js / assign.js): this copy keeps the stored content clean for every reader.
var RICH_TEXT_TAGS = ["b", "strong", "i", "em", "u", "s", "code", "pre", "kbd", "sub", "sup", "br", "p", "span",
  "small", "mark", "ul", "ol", "li", "blockquote"];

function _safeRichText(s) {
  var t = String(s == null ? "" : s);
  t = t.replace(/<!--[\s\S]*?(-->|$)/g, "");
  t = t.replace(/<(script|style|iframe|frame|object|embed|template|noscript|textarea|svg|math|title|xmp|noembed|noframes|select|head)\b[\s\S]*?(<\/\1\s*>|$)/gi, "");
  t = t.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, function (all, close, name) {
    name = name.toLowerCase();
    return RICH_TEXT_TAGS.indexOf(name) === -1 ? "" : "<" + close + name + ">";
  });
  var keep = new RegExp("<(?!\\/?(?:" + RICH_TEXT_TAGS.join("|") + ")>)(?=[a-zA-Z\\/!?])", "g");
  return t.replace(keep, "&lt;");
}

// The quiz fields the pages show as HTML: an MCQ's "q" and every other type's "prompt". Returns the JSON text,
// re-written only when something had to be removed (so ordinary saves keep the Quiz Maker's exact text).
function _safeQuizContentJson(json) {
  var obj = JSON.parse(json);
  var changed = false;
  if (obj && Array.isArray(obj.questions)) {
    obj.questions.forEach(function (q) {
      if (!q || typeof q !== "object") return;
      ["q", "prompt"].forEach(function (k) {
        if (typeof q[k] !== "string") return;
        var clean = _safeRichText(q[k]);
        if (clean !== q[k]) { q[k] = clean; changed = true; }
      });
    });
  }
  return changed ? JSON.stringify(obj) : json;
}

function handleAdminSetQuizContent(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  if (!payload.content_json) throw new Error("Missing content_json.");
  var json = _safeQuizContentJson(String(payload.content_json)); // throws on malformed input, before anything is written

  var result = _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("QuizContent");
    var found = sheet ? _findQuizContentRow(sheet, lesson) : null;
    var now = _fmt(new Date(), TZ, true);
    if (found) {
      sheet.getRange(found.row, found.cols.content_json).setValue(json);
      if (found.cols.updated_at) sheet.getRange(found.row, found.cols.updated_at).setNumberFormat("@").setValue(now);
      return { ok: true, lesson: lesson };
    }
    sheet = _sheetByName(ss, "QuizContent", QUIZ_CONTENT_HEADERS);
    _ensureColumns(sheet, QUIZ_CONTENT_HEADERS);
    _appendByHeader(sheet, { lesson: lesson, content_json: json, updated_at: now });
    return { ok: true, lesson: lesson };
  });
  CacheService.getScriptCache().remove(_quizContentCacheKey(lesson));
  return result;
}

// Admin-only: read a lesson's stored quiz content regardless of lock state,
// so the desktop Quiz Maker can reload it for editing even while the quiz is
// currently locked (the public get_quiz withholds content whenever locked —
// that's the whole point of it, but an admin reopening their own lesson to
// edit it needs the real thing either way).
function handleAdminGetQuizContent(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  var json = _lookupQuizContent(lesson);
  if (!json) return { ok: true, quiz: null };
  try {
    return { ok: true, quiz: JSON.parse(json) };
  } catch (e) {
    return { ok: true, quiz: null };
  }
}
