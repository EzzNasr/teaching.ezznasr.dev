// QuizAccess: opening a locked quiz for one student or one group, for a while.

// -- Quiz access overrides: open a locked quiz for one phone/group, for a while ------
// Layers on top of the global Quizzes lock, the same way Entitlements layer on top of
// the video lock. A quiz that is OPEN globally ignores this entirely. A quiz that is
// LOCKED globally is opened only for a phone holding a live row here. Expiry works
// exactly like video access (blank = never expires; past the date = expired = locked
// again automatically, no manual re-lock needed).
var QUIZ_ACCESS_HEADERS = ["phone", "lesson", "expires_at", "granted_at", "source"];

function _grantQuizRaw(ss, phone, lesson, explicitYmd, days, source) {
  var sheet = _sheetByName(ss, "QuizAccess", QUIZ_ACCESS_HEADERS);
  _ensureColumns(sheet, QUIZ_ACCESS_HEADERS);
  var c = _needCols(sheet, "QuizAccess", QUIZ_ACCESS_HEADERS);
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo();
  var now = _fmt(new Date(), TZ, true);

  var found = null;
  if (sheet.getLastRow() >= 2) {
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    for (var i = 0; i < values.length; i++) {
      if (_phonesMatch(values[i][c.phone - 1], phone) && _canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) {
        found = { row: i + 2, ymd: _ymdOf(values[i][c.expires_at - 1], tz) };
        break;
      }
    }
  }
  var existing = found ? found.ymd : null;
  var target;
  if (explicitYmd) target = explicitYmd;
  else if (days) target = _addDays(existing && existing > today ? existing : today, days);
  else target = "";
  if (found && existing === "") target = "";
  else if (found && existing && target !== "" && existing > target) target = existing;

  if (found) {
    sheet.getRange(found.row, c.expires_at).setNumberFormat("@").setValue(target);
    sheet.getRange(found.row, c.granted_at).setNumberFormat("@").setValue(now);
    sheet.getRange(found.row, c.source).setNumberFormat("@").setValue(source);
  } else {
    _appendByHeader(sheet, { phone: phone, lesson: lesson, expires_at: target, granted_at: now, source: source });
  }
  return { lesson: lesson, expires_at: target, extended: !!found };
}

// Does this phone currently hold a live QuizAccess row for this exact lesson?
function _hasActiveQuizAccess(lesson, phone) {
  var sheet = _ss().getSheetByName("QuizAccess");
  if (!sheet || sheet.getLastRow() < 2) return false;
  var c = _needCols(sheet, "QuizAccess", ["phone", "lesson", "expires_at"]);
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo();
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (!_phonesMatch(values[i][c.phone - 1], phone)) continue;
    if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) !== lesson) continue;
    var ymd = _ymdOf(values[i][c.expires_at - 1], tz);
    if (ymd === null) continue;               // unreadable date -> doesn't count as access
    if (ymd === "" || ymd >= today) return true;
  }
  return false;
}

// What quiz.js / handleUploadQuizResult actually enforce: locked globally AND (no
// phone given, or that phone has no live override) = locked for this request.
function _quizLockedForStudent(lesson, phone) {
  if (!_isQuizLocked(lesson)) return false;
  if (!phone) return true;
  return !_hasActiveQuizAccess(lesson, phone);
}

function handleAdminGrantQuizAccess(payload) {
  _requireAdminAny(payload);
  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);
  var lesson = _lessonPath(payload.lesson);
  var explicit = payload.expires_at ? _cleanYmd(payload.expires_at) : "";
  var days = explicit || payload.never === true ? 0 : _accessDays(payload);
  var g = _withLock(function () { return _grantQuizRaw(_ss(), phone, lesson, explicit, days, "manual"); });
  var stu = _findStudentRow(_students(), phone);
  return { ok: true, phone: phone, lesson: g.lesson, expires_at: g.expires_at, extended: g.extended,
           known_student: !!stu, name: stu ? String(stu.display_name == null ? "" : stu.display_name) : "" };
}

function handleAdminRevokeQuizAccess(payload) {
  _requireAdminAny(payload);
  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);
  var lesson = _lessonPath(payload.lesson);
  return _withLock(function () {
    var sheet = _ss().getSheetByName("QuizAccess");
    if (!sheet || sheet.getLastRow() < 2) throw new Error("No matching quiz access to revoke.");
    var c = _needCols(sheet, "QuizAccess", ["phone", "lesson"]);
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    var rows = [];
    for (var i = 0; i < values.length; i++) {
      if (_phonesMatch(values[i][c.phone - 1], phone) && _canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) rows.push(i + 2);
    }
    if (!rows.length) throw new Error("No matching quiz access to revoke.");
    rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
    return { ok: true, phone: phone, lesson: lesson, removed: rows.length };
  });
}

// Applies admin_grant_quiz_access to every current member of a group, in one lock.
function handleAdminGroupGrantQuizAccess(payload) {
  _requireAdminAny(payload);
  var key = _groupKey(payload.group);
  var lesson = _lessonPath(payload.lesson);
  var explicit = payload.expires_at ? _cleanYmd(payload.expires_at) : "";
  var days = explicit || payload.never === true ? 0 : _accessDays(payload);

  return _withLock(function () {
    var ss = _ss();
    var gsheet = ss.getSheetByName("Groups");
    var spelling = _groupSpellings(gsheet)[key];
    var members = _groupMembers(gsheet, key);
    if (!members.length) throw new Error("That group has no members yet.");
    var who = _nameLookup(ss);
    var expiresAt = "";
    var granted = members.map(function (m) {
      var g = _grantQuizRaw(ss, m.phone, lesson, explicit, days, "group:" + (spelling || payload.group));
      expiresAt = g.expires_at;
      return { phone: m.phone, name: who(m.phone).name };
    });
    var groupEndsQ = _rememberGroupGrant(ss, key, spelling || payload.group, "quiz", lesson, explicit, days);
    return { ok: true, group: spelling || payload.group, lesson: lesson,
             expires_at: groupEndsQ, granted: granted, count: granted.length };
  });
}

// Applies admin_revoke_quiz_access to every member; a member who doesn't hold this
// override is skipped rather than failing the whole batch.
function handleAdminGroupRevokeQuizAccess(payload) {
  _requireAdminAny(payload);
  var key = _groupKey(payload.group);
  var lesson = _lessonPath(payload.lesson);

  return _withLock(function () {
    var ss = _ss();
    var gsheet = ss.getSheetByName("Groups");
    var spelling = _groupSpellings(gsheet)[key];
    var members = _groupMembers(gsheet, key);
    if (!members.length) throw new Error("That group has no members yet.");
    var qaSheet = ss.getSheetByName("QuizAccess");
    var removed = 0;
    members.forEach(function (m) {
      if (!qaSheet || qaSheet.getLastRow() < 2) return;
      var c = _needCols(qaSheet, "QuizAccess", ["phone", "lesson"]);
      var values = qaSheet.getRange(2, 1, qaSheet.getLastRow() - 1, qaSheet.getLastColumn()).getValues();
      var rows = [];
      for (var i = 0; i < values.length; i++) {
        if (_phonesMatch(values[i][c.phone - 1], m.phone) && _canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) rows.push(i + 2);
      }
      if (!rows.length) return;
      rows.sort(function (a, b) { return b - a; }).forEach(function (r) { qaSheet.deleteRows(r, 1); });
      removed++;
    });
    var forgotQ = _forgetGroupGrants(ss, key, "quiz", lesson);
    return { ok: true, group: spelling || payload.group, lesson: lesson, removed_students: removed, group_rule_removed: forgotQ > 0 };
  });
}
