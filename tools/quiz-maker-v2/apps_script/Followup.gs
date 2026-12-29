// Followup: the follow-up page. One round trip of raw facts per group (the rules for "late" and "done" live in
// assets/followup-events.js), attendance, group settings and message templates.

// -- Follow-up dashboard -----------------------------------------------------------
// See the "Follow-up dashboard" note at the top of this file. The overview returns RAW
// FACTS; every verdict ("hasn't watched", "homework missing"...) is decided in the page's
// followup-logic.js so the rules can change without redeploying this file.
var ATTENDANCE_HEADERS = ["lesson", "phone", "mode", "marked_at"];
// parts (lessons in several parts only): {"<video id>": [pct, duration_s]}; pct is then the whole lesson, weighted by length.
var WATCH_HEADERS = ["phone", "lesson", "pct", "duration_s", "first_at", "updated_at", "parts"];
var GROUPSETTINGS_HEADERS = ["group_key", "group", "weekday", "time", "current_lesson", "review_lessons", "note",
                             "parents_contacted", "watch_deadline_override", "hw_deadline_override", "updated_at",
                             "hw_lessons", "quiz_lessons"];   // Oct 22: homework and quiz lessons chosen separately; blank cell = follow review_lessons
var FOLLOWUP_TEMPLATE_HEADERS = ["key", "body", "updated_at"];
var ATTENDANCE_MODES = { center: 1, online: 1 };
var ATTENDANCE_SOURCE = "attendance";
var MAX_ATTENDANCE_ITEMS = 500;
var MAX_REVIEW_LESSONS = 5;
var MAX_TEMPLATE_KEYS = 30;
var MAX_TEMPLATE_BODY = 4000;
var MAX_GROUP_NOTE = 2000;
var WATCH_THROTTLE_SECONDS = 10;
var FOLLOWUP_TEMPLATE_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

// Script Properties FOLLOWUP_WATCH_DONE_PCT / FOLLOWUP_PRAISE_QUIZ_PCT / FOLLOWUP_WATCH_DAYS_BEFORE /
// FOLLOWUP_HW_DAYS_BEFORE override these defaults; anything unreadable falls back to the default.
function _followupSettings() {
  function num(prop, dflt, lo, hi) {
    var n = parseFloat(_props().getProperty(prop));
    return isFinite(n) && n >= lo && n <= hi ? n : dflt;
  }
  return {
    watch_done_pct: num("FOLLOWUP_WATCH_DONE_PCT", 80, 1, 100),
    praise_quiz_pct: num("FOLLOWUP_PRAISE_QUIZ_PCT", 90, 1, 100),
    watch_days_before: num("FOLLOWUP_WATCH_DAYS_BEFORE", 3, 0, 30),
    hw_days_before: num("FOLLOWUP_HW_DAYS_BEFORE", 1, 0, 30),
  };
}

// The tab, created on first use. A second request creating it at the same moment is harmless.
function _followupSheet(ss, name, headers) {
  try { return _sheetByName(ss, name, headers); }
  catch (e) {
    var again = ss.getSheetByName(name);
    if (again) return again;
    throw e;
  }
}

// Reads a few COLUMNS of a sheet (one range call each) instead of the whole grid —
// QuizResults/Submissions rows carry big JSON blobs that the overview never needs.
// Returns {n: rowCount, col: {name: [values]}}; an optional column that is missing reads as "".
function _readColumns(sheet, required, optional, tabName) {
  var out = { n: 0, col: {} };
  if (!sheet || sheet.getLastRow() < 2) return out;
  var idx = _needCols(sheet, tabName, required);
  var n = sheet.getLastRow() - 1;
  out.n = n;
  required.concat(optional || []).forEach(function (name) {
    if (!idx[name]) {
      var blanks = [];
      for (var i = 0; i < n; i++) blanks.push("");
      out.col[name] = blanks;
      return;
    }
    out.col[name] = sheet.getRange(2, idx[name], n, 1).getValues().map(function (r) { return r[0]; });
  });
  return out;
}

function _lastSegment(path) {
  var parts = String(path).split("/");
  return parts[parts.length - 1];
}

function _firstSegment(path) {
  return String(path).split("/")[0];
}

// "yyyy-MM-ddTHH:mm:ss+03:00" for a moment, using Cairo's real offset (+02:00 / +03:00).
function _cairoIso(d) {
  var local = _fmt(d, TZ, true);                       // "yyyy-MM-dd HH:mm:ss" in Cairo
  var p = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(local);
  var asUtc = Date.UTC(+p[1], +p[2] - 1, +p[3], +p[4], +p[5], +p[6]);
  var mins = Math.round((asUtc - d.getTime()) / 60000 / 15) * 15;
  var sign = mins < 0 ? "-" : "+";
  mins = Math.abs(mins);
  return local.replace(" ", "T") + sign + ("0" + Math.floor(mins / 60)).slice(-2) + ":" + ("0" + (mins % 60)).slice(-2);
}

// "HH:MM" from a GroupSettings cell (Sheets may have turned it into a time cell), else "".
function _hhmmOf(v) {
  if (v instanceof Date) return _fmt(v, TZ, true).slice(11, 16);
  var s = String(v == null ? "" : v).trim();
  var m = /^(?:\d{4}-\d{2}-\d{2}[ T])?(\d{1,2}):(\d{2})/.exec(s);
  if (!m || +m[1] > 23 || +m[2] > 59) return "";
  return ("0" + m[1]).slice(-2) + ":" + m[2];
}

function _jsonArrayOfPaths(v) {
  var arr;
  try { arr = JSON.parse(String(v == null ? "" : v) || "[]"); } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  var out = [];
  arr.forEach(function (x) {
    try { var p = _lessonPath(x); if (out.indexOf(p) === -1) out.push(p); } catch (e) { /* skip a damaged entry */ }
  });
  return out;
}

// {group_key: settings} from the GroupSettings tab. Missing = defaults (weekday null = not set yet).
function _emptyGroupSettings() {
  return { weekday: null, time: "", current_lesson: "", review_lessons: [], hw_lessons: null, quiz_lessons: null, note: "", parents_contacted: false,
           watch_deadline_override: "", hw_deadline_override: "" };
}

function _groupSettingsFromRow(r) {
  var s = _emptyGroupSettings();
  var wd = String(r.weekday == null ? "" : r.weekday).trim();
  if (/^[0-6]$/.test(wd)) s.weekday = +wd;
  s.time = _hhmmOf(r.time);
  try { s.current_lesson = r.current_lesson ? _lessonPath(r.current_lesson) : ""; } catch (e) { s.current_lesson = ""; }
  s.review_lessons = _jsonArrayOfPaths(r.review_lessons);
  // blank cell = never split = follows review_lessons (null); "[]" = explicitly none
  s.hw_lessons = String(r.hw_lessons == null ? "" : r.hw_lessons).trim() === "" ? null : _jsonArrayOfPaths(r.hw_lessons);
  s.quiz_lessons = String(r.quiz_lessons == null ? "" : r.quiz_lessons).trim() === "" ? null : _jsonArrayOfPaths(r.quiz_lessons);
  s.note = String(r.note == null ? "" : r.note);
  s.parents_contacted = _isTruthyFlag(r.parents_contacted);
  var wo = _ymdOf(r.watch_deadline_override), ho = _ymdOf(r.hw_deadline_override);
  s.watch_deadline_override = wo || "";
  s.hw_deadline_override = ho || "";
  return s;
}

// ---- access, evaluated in memory (mirrors _accessState / _hasActiveQuizAccess) ------------------
// {byPhone: {phoneKey: [{scope, ymd, pid, source}]}}. A damaged tab reads as "no access" (fails closed).
function _entitlementIndex(ss) {
  var idx = { byPhone: {} };
  var sheet = ss.getSheetByName("Entitlements");
  if (!sheet || sheet.getLastRow() < 2) return idx;
  var c;
  try { c = _needCols(sheet, "Entitlements", ["phone", "scope", "expires_at"]); } catch (e) { return idx; }
  var srcCol = _headerIndex(sheet)["source"] || 0;
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var k = _phoneKey(r[c.phone - 1]);
    if (!k) return;
    var src = srcCol ? String(r[srcCol - 1] == null ? "" : r[srcCol - 1]).trim() : "";
    (idx.byPhone[k] = idx.byPhone[k] || []).push({
      scope: _canonKey(String(r[c.scope - 1]).trim().toLowerCase()), ymd: _ymdOf(r[c.expires_at - 1], tz),
      pid: _sourcePayment(src), source: src });
  });
  return idx;
}

function _entitlementCovers(idx, statuses, key, lesson, ss, today) {
  var rows = idx.byPhone[key] || [];
  for (var i = 0; i < rows.length; i++) {
    var e = rows[i];
    if (e.ymd === null) continue;                                   // unreadable date: fail closed
    if (!(e.ymd === "" || today <= e.ymd)) continue;
    if (!_scopeCovers(e.scope, lesson, ss)) continue;
    if (e.pid && statuses.hasOwnProperty(e.pid) && statuses[e.pid] !== "approved") continue;   // payment cancelled
    return true;
  }
  return false;
}

// {phoneKey: {lesson: true}} of live QuizAccess rows (exact lesson, like _hasActiveQuizAccess).
function _quizAccessIndex(ss) {
  var map = {};
  var sheet = ss.getSheetByName("QuizAccess");
  if (!sheet || sheet.getLastRow() < 2) return map;
  var c;
  try { c = _needCols(sheet, "QuizAccess", ["phone", "lesson", "expires_at"]); } catch (e) { return map; }
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo();
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var k = _phoneKey(r[c.phone - 1]);
    if (!k) return;
    var ymd = _ymdOf(r[c.expires_at - 1], tz);
    if (ymd === null || !(ymd === "" || ymd >= today)) return;
    (map[k] = map[k] || {})[_canonKey(String(r[c.lesson - 1]).trim().toLowerCase())] = true;
  });
  return map;
}

// Locks as the student sees them: {lessons: {path: bool}, videos: {path: {locked}}, quizzes: {path: bool}}
// plus "damaged" flags (a broken tab locks everything, same as _lessonLockedNow / _quizLockedNow).
function _lockIndex(ss) {
  var out = { lessons: {}, lessonsDamaged: false, videos: {}, videosDamaged: false, quizzes: {}, quizzesDamaged: false };
  function eachRow(tab, need, fn, flag) {
    var sheet = ss.getSheetByName(tab);
    if (!sheet || sheet.getLastRow() < 2) return;
    var c;
    try { c = _needCols(sheet, tab, need); } catch (e) { out[flag] = true; return; }
    sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) { fn(r, c); });
  }
  eachRow("Lessons", ["lesson", "locked"], function (r, c) {
    var l = _canonKey(String(r[c.lesson - 1]).trim().toLowerCase());
    if (l && !out.lessons.hasOwnProperty(l)) out.lessons[l] = _isLockedCell(r[c.locked - 1]);
  }, "lessonsDamaged");
  eachRow("Videos", ["lesson", "slot", "embed_url", "locked"], function (r, c) {
    if (String(r[c.slot - 1]).trim().toLowerCase() !== "lesson") return;
    var l = _canonKey(String(r[c.lesson - 1]).trim().toLowerCase());
    if (l && !out.videos.hasOwnProperty(l)) out.videos[l] = { has: !!String(r[c.embed_url - 1]).trim(), locked: _isLockedCell(r[c.locked - 1]) };
  }, "videosDamaged");
  eachRow("Quizzes", ["lesson", "locked"], function (r, c) {
    var l = _canonKey(String(r[c.lesson - 1]).trim().toLowerCase());
    if (l && !out.quizzes.hasOwnProperty(l)) out.quizzes[l] = _isLockedCell(r[c.locked - 1]);
  }, "quizzesDamaged");
  return out;
}

function _lessonLockState(locks, path) {
  var lessonLocked = locks.lessonsDamaged || (locks.lessons.hasOwnProperty(path) && locks.lessons[path]);
  var v = locks.videos[path];
  var videoRec = v && v.has ? v : null;                               // like _lookupVideo: no URL = no video
  var videoLocked = locks.videosDamaged || !!(videoRec && videoRec.locked) || !!lessonLocked;
  var quizLocked = locks.quizzesDamaged || (locks.quizzes.hasOwnProperty(path) && locks.quizzes[path]);
  return { has_video: !!videoRec, lesson_locked: !!lessonLocked, video_locked: videoLocked, quiz_locked: !!quizLocked };
}

// ---- admin_followup_overview ----------------------------------------------------------------------
function handleAdminFollowupOverview(payload) {
  _requireAdminAny(payload);
  var ss = _ss();
  var dataSs = _dataSs();
  var now = new Date();
  var today = _fmt(now, TZ, false);
  var settings = _followupSettings();

  // The four tabs appear in the spreadsheet the first time the page is opened.
  var gsSheet = _followupSheet(ss, "GroupSettings", GROUPSETTINGS_HEADERS);
  var attSheet = _followupSheet(ss, "Attendance", ATTENDANCE_HEADERS);
  var watchSheet = _followupSheet(ss, "WatchProgress", WATCH_HEADERS);
  var tplSheet = _followupSheet(ss, "FollowupTemplates", FOLLOWUP_TEMPLATE_HEADERS);

  // Students (registered), keyed by phone key. Admin accounts are not "students".
  var students = {}, registeredOrder = [];
  _sheetValuesAsObjects(_students()).forEach(function (r) {
    var k = _phoneKey(r.phone);
    if (!k || students.hasOwnProperty(k)) return;
    students[k] = { phone: _restoreLeadingZero(String(r.phone == null ? "" : r.phone).trim()),
                    name: String(r.display_name == null ? "" : r.display_name).trim(),
                    year: String(r.year == null ? "" : r.year).trim(),
                    parent_phone: _restoreLeadingZero(String(r.parent_phone == null ? "" : r.parent_phone).trim()),
                    _admin: _isTruthyFlag(r.is_admin) };
    registeredOrder.push(k);
  });

  // Groups + their settings.
  var gSheet = ss.getSheetByName("Groups");
  var spellings = _groupSpellings(gSheet);
  var byKey = {}, inGroup = {};
  (gSheet && gSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(gSheet) : []).forEach(function (m) {
    var gk = _groupKey(m.group), pk = _phoneKey(m.phone);
    if (!gk || !pk) return;
    var g = byKey[gk] = byKey[gk] || { group: spellings[gk] || String(m.group), key: gk, members: [], seen: {} };
    if (g.seen[pk]) return;
    g.seen[pk] = true;
    inGroup[pk] = true;
    var gName = String(m.name == null ? "" : m.name).trim();
    if (!students.hasOwnProperty(pk)) {
      students[pk] = { phone: _restoreLeadingZero(String(m.phone).trim()), name: gName, year: "", parent_phone: "", _admin: false };
    }
    g.members.push({ phone: students[pk].phone, name: students[pk].name || gName });
  });
  var settingsByKey = {};
  _sheetValuesAsObjects(gsSheet).forEach(function (r) {
    var k = _groupKey(r.group_key || r.group);
    if (k && !settingsByKey.hasOwnProperty(k)) settingsByKey[k] = _groupSettingsFromRow(r);
  });
  var groups = Object.keys(byKey).sort(function (a, b) {
    return byKey[a].group.toLowerCase() < byKey[b].group.toLowerCase() ? -1 : 1;
  }).map(function (k) {
    var g = byKey[k];
    return { group: g.group, key: k, settings: settingsByKey[k] || _emptyGroupSettings(), members: g.members };
  });

  var unclassified = [];
  registeredOrder.forEach(function (k) {
    if (inGroup[k] || students[k]._admin) return;
    unclassified.push({ phone: students[k].phone, name: students[k].name });
  });
  unclassified.sort(function (a, b) { return (a.name || a.phone).toLowerCase() < (b.name || b.phone).toLowerCase() ? -1 : 1; });

  // Which students get facts: every group member and every unclassified student.
  var factKeys = [];
  groups.forEach(function (g) { g.members.forEach(function (m) { var k = _phoneKey(m.phone); if (factKeys.indexOf(k) === -1) factKeys.push(k); }); });
  unclassified.forEach(function (u) { var k = _phoneKey(u.phone); if (factKeys.indexOf(k) === -1) factKeys.push(k); });
  var studentsOut = {};
  factKeys.forEach(function (k) {
    var s = students[k];
    studentsOut[k] = { phone: s.phone, name: s.name, year: s.year, parent_phone: s.parent_phone };
  });

  // Lessons in use, and the whole lesson list (soft-fails when GitHub is down).
  var used = [];
  groups.forEach(function (g) {
    var s = g.settings;
    [s.current_lesson].concat(s.review_lessons, s.hw_lessons || [], s.quiz_lessons || []).forEach(function (l) { if (l && used.indexOf(l) === -1) used.push(l); });
  });
  var allLessons = [], lessonsError = "", ghFlags = {};
  try {
    allLessons = _allLessonsFromGithub().lessons;
    allLessons.forEach(function (l) { ghFlags[l.lesson] = l; });
  } catch (e) {
    lessonsError = String(e.message || e);
  }

  var locks = _lockIndex(ss);
  var lessonsOut = {};
  var subjectSlugPaths = {};
  function noteSlug(path) {
    var k = _firstSegment(path) + "|" + _lastSegment(path);
    var arr = subjectSlugPaths[k] = subjectSlugPaths[k] || [];
    if (arr.indexOf(path) === -1) arr.push(path);
  }
  allLessons.forEach(function (l) { noteSlug(l.lesson); });
  used.forEach(function (path) {
    noteSlug(path);
    var st = _lessonLockState(locks, path);
    var gh = ghFlags[path];
    lessonsOut[path] = { path: path, subject: _firstSegment(path), slug: _lastSegment(path),
                         has_video: st.has_video,
                         has_quiz: gh ? gh.has_quiz : true,           // unknown (GitHub down / brand-new lesson): assume yes
                         has_assignment: gh ? gh.has_assignment : true,
                         lesson_locked: st.lesson_locked, video_locked: st.video_locked, quiz_locked: st.quiz_locked };
  });
  var slugCollisions = [];
  used.forEach(function (path) {
    var arr = subjectSlugPaths[_firstSegment(path) + "|" + _lastSegment(path)];
    if (arr.length > 1) {
      lessonsOut[path].slug_collision = true;
      if (!slugCollisions.some(function (c) { return c.slug === _lastSegment(path) && c.subject === _firstSegment(path); })) {
        slugCollisions.push({ subject: _firstSegment(path), slug: _lastSegment(path), paths: arr.slice() });
      }
    }
  });
  var allLessonsOut = allLessons.map(function (l) {
    var st = _lessonLockState(locks, l.lesson);
    return { path: l.lesson, lesson_locked: st.lesson_locked, video_locked: st.video_locked, quiz_locked: st.quiz_locked };
  });

  // Per-student facts. Everything below is loaded once and looked up in memory.
  var facts = {};
  if (used.length && factKeys.length) {
    var ent = _entitlementIndex(ss);
    var statuses = _paymentStatuses(ss);
    var qaccess = _quizAccessIndex(ss);

    var att = {};     // phoneKey|lesson -> mode
    var aCols = _readColumns(attSheet, ["lesson", "phone", "mode"], [], "Attendance");
    for (var i = 0; i < aCols.n; i++) {
      var am = String(aCols.col.mode[i]).trim().toLowerCase();
      if (ATTENDANCE_MODES.hasOwnProperty(am)) att[_phoneKey(aCols.col.phone[i]) + "|" + _canonKey(String(aCols.col.lesson[i]).trim().toLowerCase())] = am;
    }
    var wp = {};      // phoneKey|lesson -> pct
    var wCols = _readColumns(watchSheet, ["phone", "lesson", "pct"], [], "WatchProgress");
    for (i = 0; i < wCols.n; i++) {
      var pct = parseFloat(wCols.col.pct[i]);
      if (!isFinite(pct)) continue;
      var wk = _phoneKey(wCols.col.phone[i]) + "|" + _canonKey(String(wCols.col.lesson[i]).trim().toLowerCase());
      if (!wp.hasOwnProperty(wk) || pct > wp[wk]) wp[wk] = pct;
    }

    var usedSlugs = {};
    used.forEach(function (p) { usedSlugs[_lastSegment(p)] = true; });
    var mismatch = {};
    var quizBy = {}, hwBy = {};      // phoneKey|slug -> [{subject, exam, ...}]; exam = which of two same-named lessons ("" = the only one, or can't tell)
    var examOf = _examOf_(allLessons.map(function (l) { return l.lesson; }).concat(used));
    var tell = used.some(examOf.shared);   // the columns that tell two lessons apart are read only when a lesson in use shares its name
    var examIn = function (cols, i, pk) {
      return !tell ? "" : examOf({ subject: cols.subject[i], lesson: cols.lesson[i], quiz_title: cols.quiz_title ? cols.quiz_title[i] : "", dedupe_key: cols.dedupe_key[i], lesson_path: cols.lesson_path[i] },
        (students[pk] || {}).year).lesson;
    };
    function slugOfCell(v) { return _lastSegment(_canonKey(String(v == null ? "" : v).trim().toLowerCase().replace(/\/+$/, ""))); }

    var qrSheet = dataSs.getSheetByName("QuizResults");
    var qCols = _readColumns(qrSheet, ["student_id", "lesson"], ["subject", "date", "start_time", "score", "total"].concat(tell ? ["quiz_title", "dedupe_key", "lesson_path"] : []), "QuizResults");
    for (i = 0; i < qCols.n; i++) {
      var qs = slugOfCell(qCols.col.lesson[i]);
      if (!usedSlugs[qs]) continue;
      var qk = _phoneKey(qCols.col.student_id[i]) + "|" + qs;
      (quizBy[qk] = quizBy[qk] || []).push({ idx: i, exam: examIn(qCols.col, i, _phoneKey(qCols.col.student_id[i])), subject: String(qCols.col.subject[i] || "").trim().toLowerCase(),
        at: _cairoDate(qCols.col.date[i]), time: _cairoTime(qCols.col.start_time[i]),
        score: qCols.col.score[i], total: qCols.col.total[i] });
    }
    var sbSheet = dataSs.getSheetByName("Submissions");
    var sCols = _readColumns(sbSheet, ["student_id", "lesson"], ["subject", "date", "score", "total"].concat(tell ? ["dedupe_key", "lesson_path"] : []), "Submissions");
    for (i = 0; i < sCols.n; i++) {
      var hSlug = slugOfCell(sCols.col.lesson[i]);
      if (!usedSlugs[hSlug]) continue;
      var sk = _phoneKey(sCols.col.student_id[i]) + "|" + hSlug;
      (hwBy[sk] = hwBy[sk] || []).push({ idx: i, exam: examIn(sCols.col, i, _phoneKey(sCols.col.student_id[i])), subject: String(sCols.col.subject[i] || "").trim().toLowerCase(),
        at: _cairoDate(sCols.col.date[i]), score: sCols.col.score[i], total: sCols.col.total[i] });
    }
    function matching(rows, lessonPath, source) {
      var subj = _firstSegment(lessonPath), out = [];
      (rows || []).forEach(function (r) {
        if (r.exam && r.exam !== lessonPath) return;   // the other grade's lesson with the same folder name
        if (r.subject === "" || r.subject === subj) { out.push(r); return; }
        var mk = source + "|" + lessonPath + "|" + r.subject;
        mismatch[mk] = (mismatch[mk] || 0) + 1;
      });
      return out;
    }
    function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }

    factKeys.forEach(function (k) {
      var perLesson = facts[k] = {};
      used.forEach(function (path) {
        var st = _lessonLockState(locks, path), slug = _lastSegment(path);
        var canWatch = !st.video_locked || _entitlementCovers(ent, statuses, k, path, ss, today);
        var quizOpen = !st.quiz_locked || !!(qaccess[k] && qaccess[k][path]);
        var mode = att.hasOwnProperty(k + "|" + path) ? att[k + "|" + path] : null;
        var watch = wp.hasOwnProperty(k + "|" + path) ? wp[k + "|" + path] : null;

        var qrows = matching(quizBy[k + "|" + slug], path, "quiz");
        var quiz = { taken: false };
        if (qrows.length) {
          var best = qrows[0];
          qrows.forEach(function (r) {
            var a = (r.at + " " + r.time), b = (best.at + " " + best.time);
            if (a > b || (a === b && r.idx > best.idx)) best = r;
          });
          quiz = { taken: true, score: num(best.score), total: num(best.total), at: best.at, attempts: qrows.length };
        }
        var hrows = matching(hwBy[k + "|" + slug], path, "homework");
        var hw = { submitted: false };
        if (hrows.length) {
          var hb = hrows[0];
          hrows.forEach(function (r) {
            if (r.at > hb.at || (r.at === hb.at && r.idx > hb.idx)) hb = r;
          });
          hw = { submitted: true, at: hb.at, score: num(hb.score), total: num(hb.total) };
        }
        perLesson[path] = { can_watch: canWatch, attendance: mode, watch_pct: watch, quiz: quiz, quiz_open: quizOpen, homework: hw };
      });
    });

    var joinMismatches = Object.keys(mismatch).map(function (mk) {
      var p = mk.split("|");
      return { source: p[0], lesson: p[1], subject_expected: _firstSegment(p[1]), subject_seen: p[2], rows: mismatch[mk] };
    }).slice(0, 30);
  }

  var templates = {};
  if (typeof p4_tplView_ === "function") {
    // Phase 4: a teacher sees their own templates over the owner's; the owner sees exactly what they saw before.
    templates = p4_tplView_(_sheetValuesAsObjects(tplSheet), (typeof p4_tplSuffix_ === "function") ? p4_tplSuffix_(payload) : "");
  } else {
    _sheetValuesAsObjects(tplSheet).forEach(function (r) {
      var key = String(r.key || "").trim();
      var body = String(r.body == null ? "" : r.body);
      if (key && body.trim() !== "" && !templates.hasOwnProperty(key)) templates[key] = body;
    });
  }

  return { ok: true, today: today, now: _cairoIso(now), settings: settings, groups: groups, unclassified: unclassified,
           students: studentsOut, lessons: lessonsOut, all_lessons: allLessonsOut, lessons_error: lessonsError,
           slug_collisions: slugCollisions, join_mismatches: joinMismatches || [], facts: facts, templates: templates };
}

// ---- admin_followup_set_attendance --------------------------------------------------------------
// One upsert into Attendance per student, plus (center) the free video + quiz rows, or (online / clear)
// the removal of ONLY the rows this feature made. Rows from payments, manual grants, group grants
// ("a/b/*") and "*" are never touched: _grantRaw (overwrites a row's source) and
// handleAdminRevokeAccess (deletes every row for phone+scope) are deliberately not used here.
function handleAdminFollowupSetAttendance(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  if (!Array.isArray(payload.items) || !payload.items.length) throw new Error("items must be a non-empty list.");
  if (payload.items.length > MAX_ATTENDANCE_ITEMS) throw new Error("Too many students in one request (max " + MAX_ATTENDANCE_ITEMS + ").");
  var grant = payload.grant !== false;
  var wanted = {}, order = [];
  payload.items.forEach(function (it) {
    var mode = String(it && it.mode != null ? it.mode : "").trim().toLowerCase();
    if (mode !== "" && !ATTENDANCE_MODES.hasOwnProperty(mode)) throw new Error('mode must be "center", "online" or "".');
    var digits = _normalizePhone(it && it.phone);
    if (digits.length < 10) throw new Error("Every item needs a full phone number.");
    var k = _phoneKey(digits);
    if (!wanted.hasOwnProperty(k)) order.push(k);
    wanted[k] = { phone: _canonicalPhone(digits) || digits, mode: mode };
  });

  return _withLock(function () {
    var ss = _ss();
    var now = _fmt(new Date(), TZ, true);

    // 1. Attendance rows.
    var aSheet = _followupSheet(ss, "Attendance", ATTENDANCE_HEADERS);
    _ensureColumns(aSheet, ATTENDANCE_HEADERS);
    var ac = _needCols(aSheet, "Attendance", ATTENDANCE_HEADERS);
    var rowOf = {}, deleteAtt = [];
    if (aSheet.getLastRow() >= 2) {
      aSheet.getRange(2, 1, aSheet.getLastRow() - 1, aSheet.getLastColumn()).getValues().forEach(function (r, i) {
        if (_canonKey(String(r[ac.lesson - 1]).trim().toLowerCase()) !== lesson) return;
        var k = _phoneKey(r[ac.phone - 1]);
        if (!wanted.hasOwnProperty(k)) return;
        if (rowOf.hasOwnProperty(k)) deleteAtt.push(i + 2);        // a duplicate row from a hand edit
        else rowOf[k] = i + 2;
      });
    }
    var clearRows = [];
    order.forEach(function (k) {
      var w = wanted[k];
      if (w.mode === "") { if (rowOf.hasOwnProperty(k)) clearRows.push(rowOf[k]); return; }
      if (rowOf.hasOwnProperty(k)) {
        aSheet.getRange(rowOf[k], ac.mode).setNumberFormat("@").setValue(w.mode);
        aSheet.getRange(rowOf[k], ac.marked_at).setNumberFormat("@").setValue(now);
      } else {
        _appendByHeader(aSheet, { lesson: lesson, phone: w.phone, mode: w.mode, marked_at: now });
      }
    });
    deleteAtt.concat(clearRows).sort(function (a, b) { return b - a; }).forEach(function (r) { aSheet.deleteRows(r, 1); });

    // 2. Free access for center students; take it back for online / cleared ones.
    var today = _todayCairo();
    var eSheet = _sheetByName(ss, "Entitlements", ENT_HEADERS);
    _ensureColumns(eSheet, ENT_HEADERS);
    var qSheet = _sheetByName(ss, "QuizAccess", QUIZ_ACCESS_HEADERS);
    _ensureColumns(qSheet, QUIZ_ACCESS_HEADERS);
    var ec = _needCols(eSheet, "Entitlements", ENT_HEADERS), qc = _needCols(qSheet, "QuizAccess", QUIZ_ACCESS_HEADERS);

    var undo = {};     // phoneKeys whose attendance rows go
    var give = {};     // phoneKeys that should get the free access
    order.forEach(function (k) {
      if (wanted[k].mode === "center") { if (grant) give[k] = true; }
      else undo[k] = true;
    });

    var delEnt = [], delQuiz = [];
    if (Object.keys(undo).length) {
      if (eSheet.getLastRow() >= 2) {
        eSheet.getRange(2, 1, eSheet.getLastRow() - 1, eSheet.getLastColumn()).getValues().forEach(function (r, i) {
          if (String(r[ec.source - 1]).trim() !== ATTENDANCE_SOURCE) return;
          if (_canonKey(String(r[ec.scope - 1]).trim().toLowerCase()) !== lesson) return;
          if (undo[_phoneKey(r[ec.phone - 1])]) delEnt.push(i + 2);
        });
      }
      if (qSheet.getLastRow() >= 2) {
        qSheet.getRange(2, 1, qSheet.getLastRow() - 1, qSheet.getLastColumn()).getValues().forEach(function (r, i) {
          if (String(r[qc.source - 1]).trim() !== ATTENDANCE_SOURCE) return;
          if (_canonKey(String(r[qc.lesson - 1]).trim().toLowerCase()) !== lesson) return;
          if (undo[_phoneKey(r[qc.phone - 1])]) delQuiz.push(i + 2);
        });
      }
      delEnt.sort(function (a, b) { return b - a; }).forEach(function (r) { eSheet.deleteRows(r, 1); });
      delQuiz.sort(function (a, b) { return b - a; }).forEach(function (r) { qSheet.deleteRows(r, 1); });
    }

    if (Object.keys(give).length) {
      var ent = _entitlementIndex(ss), statuses = _paymentStatuses(ss), qidx = _quizAccessIndex(ss);
      order.forEach(function (k) {
        if (!give[k]) return;
        if (!_entitlementCovers(ent, statuses, k, lesson, ss, today)) {
          _appendByHeader(eSheet, { phone: wanted[k].phone, scope: lesson, expires_at: "", granted_at: now, source: ATTENDANCE_SOURCE });
        }
        if (!(qidx[k] && qidx[k][lesson])) {
          _appendByHeader(qSheet, { phone: wanted[k].phone, lesson: lesson, expires_at: "", granted_at: now, source: ATTENDANCE_SOURCE });
        }
      });
    }

    // 3. Fresh values for the students just touched.
    var ent2 = _entitlementIndex(ss), statuses2 = _paymentStatuses(ss), qidx2 = _quizAccessIndex(ss);
    var locks = _lockIndex(ss), st = _lessonLockState(locks, lesson);
    var results = order.map(function (k) {
      return { phone: wanted[k].phone, mode: wanted[k].mode,
               can_watch: !st.video_locked || _entitlementCovers(ent2, statuses2, k, lesson, ss, today),
               quiz_open: !st.quiz_locked || !!(qidx2[k] && qidx2[k][lesson]) };
    });
    return { ok: true, results: results };
  });
}

// ---- admin_followup_save_group -----------------------------------------------------------------
function _checkOverrideYmd(v, label) {
  var s = String(v == null ? "" : v).trim();
  if (s === "") return "";
  try { return _cleanYmd(s); } catch (e) { throw new Error(label + " must be empty or look like 2026-12-31."); }
}

function handleAdminFollowupSaveGroup(payload) {
  _requireAdminAny(payload);
  var gkey = _groupKey(payload.group);
  if (!gkey) throw new Error("Missing group.");

  var weekday = null;
  var wd = payload.weekday;
  if (wd !== undefined && wd !== null && String(wd).trim() !== "") {
    if (!/^[0-6]$/.test(String(wd).trim())) throw new Error("weekday must be a whole number from 0 (Sunday) to 6 (Saturday).");
    weekday = +String(wd).trim();
  }
  var time = String(payload.time == null ? "" : payload.time).trim();
  if (time !== "") {
    if (!/^\d{2}:\d{2}$/.test(time) || +time.slice(0, 2) > 23 || +time.slice(3) > 59) throw new Error('time must look like "18:00".');
  }
  var current = String(payload.current_lesson == null ? "" : payload.current_lesson).trim() === "" ? "" : _lessonPath(payload.current_lesson);
  var review = [];
  if (payload.review_lessons !== undefined && payload.review_lessons !== null && payload.review_lessons !== "") {
    if (!Array.isArray(payload.review_lessons)) throw new Error("review_lessons must be a list of lesson paths.");
    if (payload.review_lessons.length > MAX_REVIEW_LESSONS) throw new Error("At most " + MAX_REVIEW_LESSONS + " homework & quiz lessons per group.");
    payload.review_lessons.forEach(function (l) { var p = _lessonPath(l); if (review.indexOf(p) === -1) review.push(p); });
  }
  // hw_lessons / quiz_lessons: absent or null = follow review_lessons (stored blank); an array (even empty) = that exact list.
  function _splitList(v, label) {
    if (v === undefined || v === null || v === "") return null;
    if (!Array.isArray(v)) throw new Error(label + " must be a list of lesson paths.");
    if (v.length > MAX_REVIEW_LESSONS) throw new Error("At most " + MAX_REVIEW_LESSONS + " " + label + " per group.");
    var o = []; v.forEach(function (l) { var p = _lessonPath(l); if (o.indexOf(p) === -1) o.push(p); }); return o;
  }
  var hwLessons = _splitList(payload.hw_lessons, "homework lessons"), quizLessons = _splitList(payload.quiz_lessons, "quiz lessons");
  if (hwLessons || quizLessons) {   // a split group: review_lessons is always the union, so older readers still see every lesson
    (hwLessons || review).concat(quizLessons || review).forEach(function (p) { if (review.indexOf(p) === -1) review.push(p); });
    if (review.length > MAX_REVIEW_LESSONS * 2) throw new Error("Too many lessons for one group.");
  }
  var note = String(payload.note == null ? "" : payload.note);
  if (note.length > MAX_GROUP_NOTE) throw new Error("The group note is too long (max " + MAX_GROUP_NOTE + " characters).");
  var contacted = payload.parents_contacted === true || String(payload.parents_contacted).toUpperCase() === "TRUE";
  var watchOverride = _checkOverrideYmd(payload.watch_deadline_override, "The watch deadline override");
  var hwOverride = _checkOverrideYmd(payload.hw_deadline_override, "The homework deadline override");

  // Soft check against the real lesson list: a typo should be noticed, but GitHub being down must not block saving.
  var warnings = [];
  var wanted = (current ? [current] : []).concat(review, hwLessons || [], quizLessons || []);
  if (wanted.length) {
    try {
      var known = {};
      _allLessonsFromGithub().lessons.forEach(function (l) { known[l.lesson] = true; });
      wanted.forEach(function (l) { if (!known[l]) warnings.push("Lesson not found on the site: " + l); });
    } catch (e) {
      warnings.push("Couldn't check the lessons against GitHub: " + String(e.message || e));
    }
  }

  return _withLock(function () {
    var ss = _ss();
    var spellings = _groupSpellings(ss.getSheetByName("Groups"));
    if (!spellings.hasOwnProperty(gkey)) throw new Error("No such group.");
    var sheet = _followupSheet(ss, "GroupSettings", GROUPSETTINGS_HEADERS);
    _ensureColumns(sheet, GROUPSETTINGS_HEADERS);
    var c = _needCols(sheet, "GroupSettings", GROUPSETTINGS_HEADERS);
    var rec = { group_key: gkey, group: spellings[gkey], weekday: weekday === null ? "" : weekday, time: time,
                current_lesson: current, review_lessons: JSON.stringify(review), hw_lessons: hwLessons === null ? "" : JSON.stringify(hwLessons), quiz_lessons: quizLessons === null ? "" : JSON.stringify(quizLessons), note: note, parents_contacted: contacted,
                watch_deadline_override: watchOverride, hw_deadline_override: hwOverride, updated_at: _fmt(new Date(), TZ, true) };
    var row = 0;
    if (sheet.getLastRow() >= 2) {
      var keys = sheet.getRange(2, c.group_key, sheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < keys.length; i++) if (_groupKey(keys[i][0]) === gkey) { row = i + 2; break; }
    }
    if (row) {
      GROUPSETTINGS_HEADERS.forEach(function (h) {
        sheet.getRange(row, c[h]).setNumberFormat(PLAIN_TEXT_HEADERS[h] ? "@" : "General").setValue(rec[h]);
      });
    } else {
      _appendByHeader(sheet, rec);
    }
    var out = { ok: true, settings: { weekday: weekday, time: time, current_lesson: current, review_lessons: review, hw_lessons: hwLessons, quiz_lessons: quizLessons, note: note,
                parents_contacted: contacted, watch_deadline_override: watchOverride, hw_deadline_override: hwOverride } };
    if (warnings.length) out.warnings = warnings;
    return out;
  });
}

// ---- admin_followup_save_templates -------------------------------------------------------------
function handleAdminFollowupSaveTemplates(payload) {
  _requireAdminAny(payload);
  // Phase 4: a teacher's templates are stored under their own key suffix (":<id>"); the owner's stay as they were.
  var sfx = (typeof p4_tplSuffix_ === "function") ? p4_tplSuffix_(payload) : "";
  if (sfx === null) throw new Error("Not authorized.");
  var t = payload.templates;
  if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error("templates must be an object of {key: body}.");
  var keys = Object.keys(t);
  if (keys.length > MAX_TEMPLATE_KEYS) throw new Error("Too many templates in one save (max " + MAX_TEMPLATE_KEYS + ").");
  keys.forEach(function (k) {
    if (!FOLLOWUP_TEMPLATE_KEY_RE.test(k)) throw new Error('Template key "' + k + '" is not valid (lower-case letters, digits and _).');
    var b = t[k];
    if (b !== null && typeof b !== "string") throw new Error('Template "' + k + '" must be text (or null to reset it).');
    if (b && b.length > MAX_TEMPLATE_BODY) throw new Error('Template "' + k + '" is too long (max ' + MAX_TEMPLATE_BODY + " characters).");
  });

  return _withLock(function () {
    var ss = _ss();
    var sheet = _followupSheet(ss, "FollowupTemplates", FOLLOWUP_TEMPLATE_HEADERS);
    _ensureColumns(sheet, FOLLOWUP_TEMPLATE_HEADERS);
    var c = _needCols(sheet, "FollowupTemplates", FOLLOWUP_TEMPLATE_HEADERS);
    var now = _fmt(new Date(), TZ, true);
    var rowOf = {};
    if (sheet.getLastRow() >= 2) {
      sheet.getRange(2, c.key, sheet.getLastRow() - 1, 1).getValues().forEach(function (r, i) {
        var k = String(r[0]).trim();
        if (k && !rowOf.hasOwnProperty(k)) rowOf[k] = i + 2;
      });
    }
    var toDelete = [];
    keys.forEach(function (k) {
      var body = t[k];
      var sk = k + sfx;   // Phase 4: "" for the owner (unchanged), ":<id>" for a teacher
      if (body === null || String(body).trim() === "") { if (rowOf.hasOwnProperty(sk)) toDelete.push(rowOf[sk]); return; }
      if (rowOf.hasOwnProperty(sk)) {
        sheet.getRange(rowOf[sk], c.body).setNumberFormat("@").setValue(body);
        sheet.getRange(rowOf[sk], c.updated_at).setNumberFormat("@").setValue(now);
      } else {
        _appendByHeader(sheet, { key: sk, body: body, updated_at: now });
      }
    });
    toDelete.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });

    var saved = {};
    if (typeof p4_tplView_ === "function") {
      saved = p4_tplView_(_sheetValuesAsObjects(sheet), sfx);
    } else {
      _sheetValuesAsObjects(sheet).forEach(function (r) {
        var k = String(r.key || "").trim(), b = String(r.body == null ? "" : r.body);
        if (k && b.trim() !== "" && !saved.hasOwnProperty(k)) saved[k] = b;
      });
    }
    return { ok: true, templates: saved };
  });
}

// The whole lesson's {pct, dur} from its parts' [pct, duration]. A part never opened has no known length yet,
// so it counts as an average one: finishing part 1 of 2 is 50 %, never "watched".
function _combineParts(ids, seen) {
  var known = 0, sum = 0;
  ids.forEach(function (id) { if (seen[id] && seen[id][1] > 0) { known++; sum += seen[id][1]; } });
  var avg = known ? sum / known : 1, done = 0, total = 0;
  ids.forEach(function (id) {
    var len = seen[id] && seen[id][1] > 0 ? seen[id][1] : avg;
    total += len;
    done += len * (seen[id] ? seen[id][0] : 0) / 100;
  });
  return { pct: Math.round(done / total * 1000) / 10, dur: Math.round(sum) };
}
