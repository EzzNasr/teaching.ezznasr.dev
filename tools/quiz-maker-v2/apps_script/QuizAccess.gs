// QuizAccess: opening a locked quiz for one student or one group, for a while.

// -- Quiz access overrides: open a locked quiz for one phone/group, for a while ------
// Layers on top of the global Quizzes lock, the same way Entitlements layer on top of
// the video lock. A quiz that is OPEN globally ignores this entirely. A quiz that is
// LOCKED globally is opened only for a phone holding a live row here. Expiry works
// exactly like video access (blank = never expires; past the date = expired = locked
// again automatically, no manual re-lock needed).
var QUIZ_ACCESS_HEADERS = ["phone", "lesson", "expires_at", "granted_at", "source"];   // still used by Followup.gs

// The table ready for new access, with its rows read once: a whole group is then opened without reading it again per student.
function _quizAccessToWrite_() {
  var table = db_("QuizAccess").prepare();
  return { table: table, rows: table.rows(), zone: table.timeZone() };
}

// Opens a quiz for one phone, or extends the access it has. Access that ends later, or never ends, is not shortened.
// explicitYmd: the last day; else days from today (or from the present end); neither: no end. Call it inside a lock.
function _grantQuizIn_(qa, phone, lesson, explicitYmd, days, source) {
  var today = _todayCairo(), now = _fmt(new Date(), TZ, true);
  var found = qa.rows.filter(function (r) { return _isQuizAccessRow_(r, phone, lesson); })[0];
  var existing = found ? _ymdOf(found.expires_at, qa.zone) : null;
  var target;
  if (explicitYmd) target = explicitYmd;
  else if (days) target = _addDays(existing && existing > today ? existing : today, days);
  else target = "";
  if (found && existing === "") target = "";
  else if (found && existing && target !== "" && existing > target) target = existing;

  var saved = { expires_at: target, granted_at: now, source: source };
  if (found) {
    qa.table.update(found._row, saved);
    Object.assign(found, saved);
  } else {
    saved.phone = phone; saved.lesson = lesson;
    saved._row = qa.table.add(saved);
    qa.rows.push(saved);
  }
  return { lesson: lesson, expires_at: target, extended: !!found };
}
function _isQuizAccessRow_(r, phone, lesson) {
  return _phonesMatch(r.phone, phone) && _canonKey(String(r.lesson).trim().toLowerCase()) === lesson;
}

// The same for one phone. Groups.gs and BulkAccess.gs call it with the spreadsheet as first argument, which is not used.
function _grantQuizRaw(ss, phone, lesson, explicitYmd, days, source) {
  return _grantQuizIn_(_quizAccessToWrite_(), phone, lesson, explicitYmd, days, source);
}

// Does this phone currently hold a live QuizAccess row for this exact lesson?
function _hasActiveQuizAccess(lesson, phone) {
  var table = db_("QuizAccess");
  if (!table.count()) return false;
  var rows = table.need(["phone", "lesson", "expires_at"]).rows(), zone = table.timeZone(), today = _todayCairo();
  return rows.some(function (r) {
    if (!_isQuizAccessRow_(r, phone, lesson)) return false;
    var ymd = _ymdOf(r.expires_at, zone);     // null = an unreadable date: does not count as access
    return ymd !== null && (ymd === "" || ymd >= today);
  });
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
  var g = _withLock(function () { return _grantQuizIn_(_quizAccessToWrite_(), phone, lesson, explicit, days, "manual"); });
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
    var table = db_("QuizAccess");
    if (!table.count()) throw new Error("No matching quiz access to revoke.");
    var rows = table.need(["phone", "lesson"]).rows().filter(function (r) { return _isQuizAccessRow_(r, phone, lesson); });
    if (!rows.length) throw new Error("No matching quiz access to revoke.");
    table.remove(rows.map(function (r) { return r._row; }));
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
    var spelling = _groupSpellings()[key];
    var members = _groupMembers(key);
    if (!members.length) throw new Error("That group has no members yet.");
    var who = _nameLookup(), qa = _quizAccessToWrite_();
    var granted = members.map(function (m) {
      _grantQuizIn_(qa, m.phone, lesson, explicit, days, "group:" + (spelling || payload.group));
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
    var spelling = _groupSpellings()[key];
    var members = _groupMembers(key);
    if (!members.length) throw new Error("That group has no members yet.");
    var table = db_("QuizAccess"), left = table.count() ? table.need(["phone", "lesson"]).rows() : [], gone = [], removed = 0;
    members.forEach(function (m) {
      var his = left.filter(function (r) { return _isQuizAccessRow_(r, m.phone, lesson); });
      if (!his.length) return;
      removed++;
      gone = gone.concat(his.map(function (r) { return r._row; }));
      left = left.filter(function (r) { return his.indexOf(r) === -1; });
    });
    table.remove(gone);
    var forgotQ = _forgetGroupGrants(ss, key, "quiz", lesson);
    return { ok: true, group: spelling || payload.group, lesson: lesson, removed_students: removed, group_rule_removed: forgotQ > 0 };
  });
}
