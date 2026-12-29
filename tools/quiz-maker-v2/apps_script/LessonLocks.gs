// LessonLocks: locking a whole lesson, and the list of all lessons on the site (read from GitHub).

// -- Lesson lock: lock a whole lesson, with or without a video ---------------------
// A lesson with no row here is OPEN (same convention as the Quizzes gate below).
// Once explicitly gated, a new row starts LOCKED. Locking a lesson forces every one
// of its videos locked too, on top of whatever that video's own "locked" cell says
// (it only ever ADDS restriction — unlocking the lesson does not open a video that
// was locked on its own). This exists so a lesson can be locked before any video
// has been added to it: handleAdminSetVideo's "new videos start locked" rule and
// this combine to mean a freshly-added video to a locked lesson is born locked.
var LESSON_HEADERS = ["lesson", "locked", "updated_at"];
var LESSON_CACHE_SECONDS = 30;
function _lessonCacheKey(lesson) { return "llk:" + _md5(lesson); }

function _findLessonRow(sheet, lesson) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var c = _needCols(sheet, "Lessons", ["lesson", "locked"]);
  var values = sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) {
      return { row: i + 2, cols: c, locked: _isLockedCell(values[i][c.locked - 1]) };
    }
  }
  return null;
}

// Fails closed, same as the video lock and quiz gate: a damaged Lessons tab is
// treated as locked until fixed, rather than quietly opening every lesson.
function _lessonLockedNow(lesson) {
  var sheet = _ss().getSheetByName("Lessons");
  if (!sheet) return _teacherLessonDefaultLocked_(lesson);
  try {
    var found = _findLessonRow(sheet, lesson);
    return found ? !!found.locked : _teacherLessonDefaultLocked_(lesson);
  } catch (e) {
    return true;
  }
}

// 2026-12-07: a lesson with NO row is open, except in a subject another teacher teaches (Students.teacher_scope,
// e.g. Mr. Adam's science): those start LOCKED, so a teacher's new lesson is never free by accident. An explicit
// Lessons row (Open it / Lock it on access.html) always wins. Owner-only subjects keep the old "no row = open".
function _teacherLessonDefaultLocked_(lesson) {
  try {
    var s = typeof p4_subjectOf === "function" ? p4_subjectOf(String(lesson || "")) : "";
    return !!s && _tgTeacherSubjects_().indexOf(s) !== -1;
  } catch (e) { return false; }
}

// For access.html: a teacher-subject lesson with no Lessons row is locked by default (_teacherLessonDefaultLocked_),
// so list it as locked with default_locked:true instead of letting the dashboard say "no lock yet".
function _withTeacherDefaultLocks_(lessonLocks, allLessons) {
  var key = function (x) { try { return _lessonPath(x); } catch (e) { return String(x || ""); } };
  var have = {};
  lessonLocks.forEach(function (l) { have[key(l.lesson)] = 1; });
  var out = lessonLocks.slice();
  (allLessons || []).forEach(function (l) {
    var k = key(l && l.lesson);
    if (!k || have[k] || !_teacherLessonDefaultLocked_(k)) return;
    have[k] = 1;
    out.push({ lesson: String(l.lesson), locked: true, updated_at: "", default_locked: true });
  });
  return out;
}

function _isLessonLocked(rawLesson) {
  var lesson;
  try { lesson = _lessonPath(rawLesson); } catch (e) { return false; }
  var cache = CacheService.getScriptCache();
  var ck = _lessonCacheKey(lesson);
  var hit = cache.get(ck);
  if (hit !== null) return hit === "1";
  var locked = _lessonLockedNow(lesson);
  cache.put(ck, locked ? "1" : "0", LESSON_CACHE_SECONDS);
  return locked;
}

// locked is REQUIRED, same shape as admin_set_quiz_lock.
function handleAdminSetLessonLock(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  if (payload.locked === undefined || payload.locked === null) throw new Error("Missing locked (true or false).");
  var wantLocked = _isLockedCell(payload.locked);

  var result = _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("Lessons");
    var found = sheet ? _findLessonRow(sheet, lesson) : null;
    var now = _fmt(new Date(), TZ, true);
    if (found) {
      sheet.getRange(found.row, found.cols.locked).setValue(wantLocked);
      if (found.cols.updated_at) sheet.getRange(found.row, found.cols.updated_at).setNumberFormat("@").setValue(now);
      return { ok: true, lesson: lesson, locked: wantLocked };
    }
    sheet = _sheetByName(ss, "Lessons", LESSON_HEADERS);
    _ensureColumns(sheet, LESSON_HEADERS);
    _appendByHeader(sheet, { lesson: lesson, locked: wantLocked, updated_at: now });
    return { ok: true, lesson: lesson, locked: wantLocked };
  });
  CacheService.getScriptCache().remove(_lessonCacheKey(lesson));
  // Clear every video slot's cache for this lesson too, since their effective
  // locked state (rec.locked || lesson-locked) may have just changed.
  var cache = CacheService.getScriptCache();
  Object.keys(VIDEO_SLOTS).forEach(function (slot) { cache.remove(_videoCacheKey(lesson, slot)); });
  return result;
}

// -- All lessons on the site, straight from GitHub -----------------------------------
// The Videos/Quizzes sheets only know about a lesson once something toggles its lock,
// so they're useless for "let me pick ANY lesson to gate." This reads the real lesson
// list from the site's GitHub repo instead: one recursive tree call, cached for
// LESSON_LIST_CACHE_SECONDS so repeat dashboard loads don't re-hit GitHub or add
// noticeable delay. Needs Script Properties: GITHUB_REPO ("owner/repo"), optionally
// GITHUB_BRANCH (default "main") and GITHUB_TOKEN (raises the 60/hr anonymous rate
// limit to 5000/hr — recommended, but not required for a public repo).
var LESSON_LIST_CACHE_SECONDS = 600;
var LESSON_EXCLUDE_PREFIXES = ["dashboard/", "tools/", "assets/", "_deleted-lessons/", "icons/", ".git/", "Docs/", "packaged/"];

function _allLessonsFromGithub() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get("all_lessons_v2");
  if (hit !== null) return JSON.parse(hit);

  var props = _props();
  var repo = props.getProperty("GITHUB_REPO");
  if (!repo) throw new Error('Set the GITHUB_REPO Script Property (e.g. "yourname/teaching.ezznasr.dev") to list lessons.');
  var branch = props.getProperty("GITHUB_BRANCH") || "main";
  var token = props.getProperty("GITHUB_TOKEN");

  var headers = { "Accept": "application/vnd.github+json" };
  if (token) headers["Authorization"] = "Bearer " + token;
  var url = "https://api.github.com/repos/" + repo + "/git/trees/" + branch + "?recursive=1";
  var resp = UrlFetchApp.fetch(url, { headers: headers, muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    throw new Error("Couldn't list lessons from GitHub (HTTP " + resp.getResponseCode() + "). Check GITHUB_REPO/GITHUB_BRANCH/GITHUB_TOKEN.");
  }
  var body = JSON.parse(resp.getContentText());
  if (body.truncated) {
    // Repo tree too large for one call — still usable, just possibly incomplete.
  }
  var blobPaths = {};
  (body.tree || []).forEach(function (item) { if (item.type === "blob") blobPaths[item.path] = 1; });

  var lessons = [];
  Object.keys(blobPaths).forEach(function (p) {
    if (!/\/index\.html$/.test(p)) return;
    var dir = p.slice(0, -"/index.html".length);
    if (!dir || dir.indexOf("/") === -1) return;   // top-level index / a track's own landing page
    if (LESSON_EXCLUDE_PREFIXES.some(function (pre) { return dir.indexOf(pre) === 0; })) return;
    // A real lesson folder has a quiz or an assignment page next to its index.
    if (!blobPaths[dir + "/quiz.html"] && !blobPaths[dir + "/assignment.html"]) return;
    lessons.push({ lesson: dir.toLowerCase(), track: dir.split("/")[0].toLowerCase(),
                   has_quiz: !!blobPaths[dir + "/quiz.html"], has_assignment: !!blobPaths[dir + "/assignment.html"] });
  });
  lessons.sort(function (a, b) { return a.lesson < b.lesson ? -1 : 1; });

  var tracks = Object.keys(lessons.reduce(function (acc, l) { acc[l.track] = 1; return acc; }, {})).sort();
  var result = { lessons: lessons, tracks: tracks };
  cache.put("all_lessons_v2", JSON.stringify(result), LESSON_LIST_CACHE_SECONDS);
  return result;
}

// Public: the dashboard calls this to refresh its lesson picker on demand (e.g. a
// "Refresh list" button), bypassing nothing — it shares the same cache as the
// overview call, it just lets the admin force a wait for a fresh GitHub read isn't
// needed since the cache already expires on its own after LESSON_LIST_CACHE_SECONDS.
function handleAdminListLessons(payload) {
  _requireAdminAny(payload);
  var got = _allLessonsFromGithub();
  return { ok: true, lessons: got.lessons, tracks: got.tracks };
}
