// Quizzes: a lesson's quiz. Locking it, saving its questions, and giving them to a student who may open it.

// -- Quiz gate: lock/unlock a lesson's quiz, separate from its video ---------------
// A lesson with no row here is OPEN (unchanged behaviour). Once explicitly gated,
// a new row starts LOCKED.

var QUIZ_CACHE_SECONDS = 30;
function _quizCacheKey(lesson) { return "qlk:" + _md5(lesson); }

function _findQuizRow(table, lesson) {
  if (!table.count()) return null;
  return table.need(["lesson", "locked"]).rows().filter(function (r) {
    return _canonKey(String(r.lesson).trim().toLowerCase()) === lesson;
  }).map(function (r) {
    return { row: r._row, locked: _isLockedCell(r.locked), dated: r.hasOwnProperty("updated_at") };
  })[0] || null;
}

// True/false, straight from the sheet — used by admin_set_quiz_lock and the dashboard,
// where a fresh answer matters more than saving a read. A damaged Quizzes tab (a
// renamed/deleted column) FAILS CLOSED, same as the video lock and entitlements: the
// quiz is treated as locked until the sheet is fixed, rather than quietly opening it.
function _quizLockedNow(lesson) {
  var table = db_("Quizzes");
  if (!table.exists()) return false;
  try {
    var found = _findQuizRow(table, lesson);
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
    var table = db_("Quizzes"), found = _findQuizRow(table, lesson), now = _fmt(new Date(), TZ, true);
    if (found) table.update(found.row, found.dated ? { locked: wantLocked, updated_at: now } : { locked: wantLocked });
    else table.add({ lesson: lesson, locked: wantLocked, updated_at: now });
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
var QUIZ_CONTENT_CACHE_SECONDS = 30;
function _quizContentCacheKey(lesson) { return "qct:" + _md5(lesson); }

// The lesson's quiz as { _row, lesson }, or null. Looks at the lesson names only: the questions of all quizzes are a lot of text.
function _findQuizContentRow(table, lesson) {
  if (!table.count()) return null;
  return table.need(["lesson", "content_json"]).rows({ columns: ["lesson"] }).filter(function (r) {
    return _canonKey(String(r.lesson).trim().toLowerCase()) === lesson;
  })[0] || null;
}

function _lookupQuizContent(lesson) {
  var cache = CacheService.getScriptCache();
  var ck = _quizContentCacheKey(lesson);
  var hit = cache.get(ck);
  if (hit !== null) return hit === "" ? null : hit;
  var table = db_("QuizContent"), found = _findQuizContentRow(table, lesson), quiz = found && table.whole(found);
  var json = quiz ? String(quiz.content_json || "") : null;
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

// An editor that does not know about time limits (the web page for teachers, an older Quiz Maker) sends a quiz without the
// field: the exam keeps the limit it has. Sending 0 removes it.
function _keepTimeLimit_(json, saved) {
  var old = null, quiz = JSON.parse(json);
  try { old = JSON.parse(String(saved.content_json)); } catch (e) { return json; }
  if (!old || !old.time_limit_min || !quiz || quiz.time_limit_min !== undefined) return json;
  quiz.time_limit_min = old.time_limit_min;
  return JSON.stringify(quiz);
}

function handleAdminSetQuizContent(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  if (!payload.content_json) throw new Error("Missing content_json.");
  var json = _safeQuizContentJson(String(payload.content_json)); // throws on malformed input, before anything is written

  var result = _withLock(function () {
    var table = db_("QuizContent"), found = _findQuizContentRow(table, lesson), now = _fmt(new Date(), TZ, true);
    if (found) json = _keepTimeLimit_(json, table.whole(found));
    if (found) table.update(found._row, table.has("updated_at") ? { content_json: json, updated_at: now } : { content_json: json });
    else table.add({ lesson: lesson, content_json: json, updated_at: now });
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
