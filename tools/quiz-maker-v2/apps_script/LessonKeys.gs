// LessonKeys: which lesson a saved row belongs to. Lessons that were renamed keep their history through the alias list, and two
// lessons with the same folder name in different grades are kept apart.

// ---- lesson key aliases -----------------------------------------------------------------------
// Commit f58d9b7 renamed three Senior 2 folders. Grants, locks and results written under the old
// keys must keep working, so every key read from a sheet or a request goes through _canonKey.
// Mirror of assets/lesson-aliases.json. Full-path keys and bare slugs.
var _G2 = "programming/baccalaureate/grade-2-secondary/";
var LESSON_ALIASES = (function () {
  var pairs = [
    ["lesson-1-development-of-information-technology-and-social-transformation", "chapter-1-lesson-1-development-of-information-technology-and-social-transformation"],
    ["lesson-2-how-ai-works", "chapter-1-lesson-2-how-ai-works"],
    ["chaper-1-lesson-3-ai-in-daily-life-and-industry", "chapter-1-lesson-3-ai-in-daily-life-and-industry"]
  ];
  var m = {};
  pairs.forEach(function (p) { m[_G2 + p[0]] = _G2 + p[1]; m[p[0]] = _G2 + p[1]; });
  return m;
})();

// Old/typo'd key -> current key. Anything else (wildcards, "#ch1" scopes, "*", unknown keys) is unchanged.
function _canonKey(k) {
  return Object.prototype.hasOwnProperty.call(LESSON_ALIASES, k) ? LESSON_ALIASES[k] : k;
}

// ---- which lesson a saved result belongs to ---------------------------------------------------
// QuizResults / Submissions keep the subject and the bare folder name in "lesson", and two grades can have the same one
// (science chapter-1-lesson-1 in Prep 3 and in Senior 1). New rows also save the full path in lesson_path. Older rows are
// decided when reading and never rewritten: a centre row carries the full path in its dedupe_key; else the student's year
// picks the grade, and an exam title only one of them has must agree with it (or decides alone when the year does not
// say). Anything else is "unclear": never guessed.
// grade folder in the lesson path -> Students.year (the list in assets/auth.js)
var GRADE_YEARS = { "grade-3-preparatory": "prep 3", "grade-1-secondary": "senior 1", "grade-2-secondary": "senior 2", "grade-3-secondary": "senior 3" };
function _gradeYearOf_(lesson) {
  var want = "";
  String(lesson).split("/").forEach(function (seg) { if (GRADE_YEARS.hasOwnProperty(seg)) want = GRADE_YEARS[seg]; });
  return want;
}
function _resultKey_(v) { return _canonKey(String(v == null ? "" : v).trim().toLowerCase().replace(/^\/+|\/+$/g, "")); }

/** The full path the page sent with a result, or "" when it does not fit the row's own subject and lesson. */
function _rowLessonPath_(payload) {
  var p = "";
  try { p = payload.lesson_path ? _lessonPath(payload.lesson_path) : ""; } catch (e) { return ""; }
  var subject = String(payload.subject || "").trim().toLowerCase();
  if (p.indexOf("/") === -1 || (subject && _firstSegment(p) !== subject)) return "";
  return _lastSegment(p) === _lastSegment(_resultKey_(payload.lesson)) ? p : "";
}

/**
 * -> function(row {student_id, subject, lesson, quiz_title, dedupe_key, lesson_path}, year) -> {lesson: full path | "", slug, unclear}
 * lesson "" and not unclear = only one lesson has this name. year = Students.year. extra = lesson paths known besides the
 * quizzes on the server; left out, the site's own lesson list is used (skipped when GitHub is down).
 */
function _examOf_(extra) {
  var sh = _ss().getSheetByName("QuizContent"), cols = _readColumns(sh, ["lesson"], [], "QuizContent"), by = {}, rowOf = {}, seen = {}, titles = null;
  var add = function (l) {
    if (l.indexOf("/") === -1 || seen.hasOwnProperty(l)) return false;
    seen[l] = true;
    var key = _firstSegment(l) + "|" + _lastSegment(l);
    (by[key] = by[key] || []).push(l);
    return true;
  };
  for (var i = 0; i < cols.n; i++) { var p = _resultKey_(cols.col.lesson[i]); if (add(p)) rowOf[p] = i; }
  if (!extra) { try { extra = _allLessonsFromGithub().lessons.map(function (l) { return l.lesson; }); } catch (e) { extra = []; } }
  extra.forEach(function (l) { add(_resultKey_(l)); });
  var norm = function (t) { return String(t == null ? "" : t).replace(/\s+/g, " ").trim().toLowerCase(); };
  var titleOf = function (path) {
    if (!titles) {   // the big column, read once and only when two exams really share a name
      titles = {};
      var json = _readColumns(sh, ["content_json"], [], "QuizContent").col.content_json || [];
      Object.keys(by).forEach(function (k) { if (by[k].length > 1) by[k].forEach(function (p) { try { titles[p] = String(JSON.parse(String(json[rowOf[p]] || "")).title || "").trim(); } catch (e) { titles[p] = ""; } }); });
    }
    return titles[path];
  };
  var examOf = function (r, year) {
    var l = _resultKey_(r.lesson), full = l.indexOf("/") !== -1, slug = _lastSegment(l);
    var all = by[(String(r.subject || "").trim().toLowerCase() || (full ? _firstSegment(l) : "")) + "|" + slug] || [];
    if (all.length < 2) return { lesson: "", slug: slug, unclear: false };
    if (full) return { lesson: l, slug: slug, unclear: false };
    var centre = /^centre:[^|]*\|([^|]+)\|/.exec(String(r.dedupe_key || ""));
    var saved = [_resultKey_(r.lesson_path), centre ? _resultKey_(centre[1]) : ""].filter(function (p) { return p && all.indexOf(p) !== -1; })[0];
    if (saved) return { lesson: saved, slug: slug, unclear: false };
    year = String(year == null ? "" : year).trim().toLowerCase();
    var y = all.filter(function (p) { return year && _gradeYearOf_(p) === year; });
    var ti = norm(r.quiz_title), t = ti ? all.filter(function (p) { return norm(titleOf(p)) === ti; }) : [];
    var pick = y.length === 1 ? (t.length === 1 && t[0] !== y[0] ? "" : y[0]) : t.length === 1 && (!y.length || y.indexOf(t[0]) !== -1) ? t[0] : "";
    return { lesson: pick, slug: slug, unclear: !pick };
  };
  examOf.titleOf = titleOf;
  examOf.shared = function (path) { return (by[_firstSegment(path) + "|" + _lastSegment(path)] || []).length > 1; };
  return examOf;
}
/** {phoneKey: Students.year} */
function _studentYears_() {
  var c = _readColumns(_students(), ["phone"], ["year"], "Students"), out = {};
  for (var i = 0; i < c.n; i++) { var k = _phoneKey(c.col.phone[i]); if (k && !out[k]) out[k] = String(c.col.year[i] == null ? "" : c.col.year[i]).trim(); }
  return out;
}


/**
 * Phase2_Keys.gs  (S1)  — paste into Apps Script as its own file, next to Code.gs.
 *
 * admin_migrate_lesson_keys
 *   Rewrites old/typo'd lesson keys (see LESSON_ALIASES in Code.gs) to the current ones in the
 *   access tabs. DRY RUN BY DEFAULT: nothing changes unless the request has  apply: true.
 *   Safe to run twice (second run finds nothing). QuizResults / Submissions are never touched:
 *   they keep their history under the old bare slug and are matched through the alias map.
 *
 *   Before changing a tab it copies it to "bak_<Tab>_<yyyymmdd>_<n>".
 *   A Lessons / Videos / Quizzes row whose current key already has a row is NOT renamed (that
 *   would create a duplicate); it is listed under "conflicts" for you to resolve by hand.
 *
 *   Request:  { action: "admin_migrate_lesson_keys", token | session, apply?: true }
 *   Reply:    { ok, dry_run, changes: [{tab, column, row, from, to}], conflicts: [...],
 *               tabs_changed: [...], backups: [...] }
 */

var MIGRATE_TARGETS = [
  { tab: "Entitlements", column: "scope" },
  { tab: "QuizAccess", column: "lesson" },
  { tab: "Attendance", column: "lesson" },
  { tab: "WatchProgress", column: "lesson" },
  { tab: "Lessons", column: "lesson", unique: true },
  { tab: "Videos", column: "lesson", unique: true, alsoKey: "slot" },
  { tab: "Quizzes", column: "lesson", unique: true },
  { tab: "GroupSettings", column: "current_lesson" },
  { tab: "GroupSettings", column: "review_lessons", json: true },
  { tab: "GroupSettings", column: "hw_lessons", json: true },
  { tab: "GroupSettings", column: "quiz_lessons", json: true }
];

function handleAdminMigrateLessonKeys(payload) {
  _requireAdminAny(payload);
  var apply = payload.apply === true;
  return _withLock(function () {
    var ss = _ss();
    var changes = [], conflicts = [], plans = {};   // plans[tab] = [{col, row, to}]

    MIGRATE_TARGETS.forEach(function (t) {
      var sheet = ss.getSheetByName(t.tab);
      if (!sheet || sheet.getLastRow() < 2) return;
      var idx = _headerIndex(sheet);
      if (!idx[t.column]) return;
      var n = sheet.getLastRow() - 1;
      var col = sheet.getRange(2, idx[t.column], n, 1).getValues().map(function (r) { return r[0]; });
      var keyCol = t.alsoKey && idx[t.alsoKey]
        ? sheet.getRange(2, idx[t.alsoKey], n, 1).getValues().map(function (r) { return String(r[0]).trim().toLowerCase(); })
        : null;

      // rows already holding a current key (for the duplicate check)
      var have = {};
      if (t.unique) col.forEach(function (v, i) {
        have[String(v).trim().toLowerCase() + "|" + (keyCol ? keyCol[i] : "")] = true;
      });

      col.forEach(function (raw, i) {
        var from = String(raw == null ? "" : raw), to;
        if (t.json) {
          var arr; try { arr = JSON.parse(from || "[]"); } catch (e) { return; }
          if (!Array.isArray(arr)) return;
          var seen = {}, out = [], moved = false;
          arr.forEach(function (x) {
            var c = _canonKey(String(x).trim().toLowerCase());
            if (c !== String(x).trim().toLowerCase()) moved = true;
            if (!seen[c]) { seen[c] = 1; out.push(c); }
          });
          if (!moved) return;
          to = JSON.stringify(out);
        } else {
          var low = from.trim().toLowerCase();
          to = _canonKey(low);
          if (to === low) return;
          if (t.unique && have[to + "|" + (keyCol ? keyCol[i] : "")]) {
            conflicts.push({ tab: t.tab, column: t.column, row: i + 2, from: from, to: to,
                             why: "a row for the current key already exists" });
            return;
          }
        }
        changes.push({ tab: t.tab, column: t.column, row: i + 2, from: from, to: to });
        (plans[t.tab] = plans[t.tab] || []).push({ col: idx[t.column], row: i + 2, to: to });
      });
    });

    var backups = [], tabsChanged = Object.keys(plans);
    if (apply && tabsChanged.length) {
      var stamp = _todayCairo().replace(/-/g, "") + "_" + (Date.now() % 100000);
      tabsChanged.forEach(function (tab) {
        var src = ss.getSheetByName(tab);
        var bak = ss.insertSheet("bak_" + tab + "_" + stamp);
        var vals = src.getDataRange().getValues();
        bak.getRange(1, 1, vals.length, vals[0].length).setValues(vals);
        backups.push(bak.getName());
      });
      tabsChanged.forEach(function (tab) {
        var sheet = ss.getSheetByName(tab);
        plans[tab].forEach(function (p) { sheet.getRange(p.row, p.col).setValue(p.to); });
      });
    }
    return { ok: true, dry_run: !apply, changes: changes, conflicts: conflicts,
             tabs_changed: apply ? tabsChanged : [], backups: backups };
  });
}


// =====================================================================================
// Integration glue (S5, Oct 21): the contract surface from docs/contract.md section 2 and 4.
// S1 built the resolver inside Code.gs (_canonKey / LESSON_ALIASES). The contract wants it here
// too, with no load-order dependence, so this is a literal MIRROR of that map. tests R-001b and
// test_keys.js fail if the three copies (this, Code.gs, assets/lesson-aliases.json) differ.
// =====================================================================================
var P2_LESSON_ALIASES = {
  "programming/baccalaureate/grade-2-secondary/lesson-1-development-of-information-technology-and-social-transformation": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-1-development-of-information-technology-and-social-transformation",
  "programming/baccalaureate/grade-2-secondary/lesson-2-how-ai-works": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works",
  "programming/baccalaureate/grade-2-secondary/chaper-1-lesson-3-ai-in-daily-life-and-industry": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-3-ai-in-daily-life-and-industry",
  "lesson-1-development-of-information-technology-and-social-transformation": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-1-development-of-information-technology-and-social-transformation",
  "lesson-2-how-ai-works": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works",
  "chaper-1-lesson-3-ai-in-daily-life-and-industry": "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-3-ai-in-daily-life-and-industry"
};

// Canonical full key for a full key or bare slug in the alias map; anything else comes back unchanged.
function p2k_canon(key) {
  var s = key == null ? "" : String(key);
  return Object.prototype.hasOwnProperty.call(P2_LESSON_ALIASES, s) ? P2_LESSON_ALIASES[s] : s;
}
// Every spelling that means this lesson, canonical first.
function p2k_aliases(key) {
  var c = p2k_canon(key), out = [c];
  Object.keys(P2_LESSON_ALIASES).forEach(function (a) { if (P2_LESSON_ALIASES[a] === c && out.indexOf(a) === -1) out.push(a); });
  return out;
}
function p2k_same(a, b) { return p2k_canon(a) === p2k_canon(b); }

// Contract wrapper: {dry_run?:true} (default true; dry_run:false applies). S1's native {apply:true} still works.
// Adds the contract field names next to S1's, and writes one AuditLog row per applied run.
function p2_admin_migrate_lesson_keys(payload) {
  payload = payload || {};
  var apply = payload.dry_run === false || payload.apply === true;
  var res = handleAdminMigrateLessonKeys(Object.assign({}, payload, { apply: apply }));
  (res.changes || []).forEach(function (c) { c.field = c.column; c.before = c.from; c.after = c.to; });
  res.backup_tab = (res.backups && res.backups[0]) || "";
  if (apply && res.changes && res.changes.length) {
    p2_audit(payload.student_id || "token", "migrate_lesson_keys", { tabs: res.tabs_changed },
             { changes: res.changes.length }, { backups: res.backups });
  }
  return res;
}
