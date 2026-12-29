// Results: a student's own results, and the owner's list of all students and results.

// -- Dashboards ---------------------------------------------------------

function handleGetMyResults(payload) {
  _requireStudentSession(payload);
  var target = _normalizePhone(payload.student_id);

  var quizRows = _sheetValuesAsObjects(_quizResultsSheet())
    .filter(function (r) { return _phonesMatch(r.student_id, target); });
  var subRows = _sheetValuesAsObjects(_submissionsSheet())
    .filter(function (r) { return _phonesMatch(r.student_id, target); });

  return { ok: true, quiz_results: quizRows, submissions: subRows };
}

function handleAdminGetAll(payload) {
  _requireAdminSession(payload);

  var studentRows = _sheetValuesAsObjects(_students()).map(function (r) {
    return { phone: r.phone, display_name: r.display_name, created_at: r.created_at, year: r.year || "", parent_phone: r.parent_phone || "",
             status: String(r.status || "").trim().toLowerCase() };
  });

  // Two grades' lessons can share a folder name: tell the page which one each row is ("" = can't tell).
  var examOf = _examOf_(), years = {};
  studentRows.forEach(function (s) { var k = _phoneKey(s.phone); if (k && !years[k]) years[k] = s.year; });
  var withPath = function (r) {
    var e = examOf(r, years[_phoneKey(r.student_id)]);
    if (e.lesson || e.unclear) r.lesson_path = e.lesson;
    return r;
  };

  return {
    ok: true,
    students: studentRows,
    quiz_results: _sheetValuesAsObjects(_quizResultsSheet()).map(withPath),
    submissions: _sheetValuesAsObjects(_submissionsSheet()).map(withPath),
    attribution: _adminAttributionForOwner_(payload),
  };
}

// The owner's main dashboard only: which teacher has which student, per subject. Teachers never get it
// (they already see only their own students), so it is left out for them. Any error: left out, page as before.
function _adminAttributionForOwner_(payload) {
  try {
    var ctx = typeof p4_ctxFor_ === "function" ? p4_ctxFor_(payload) : null;
    if (!ctx || ctx.kind !== "owner") return undefined;
    return p4_attribution_();
  } catch (e) { return undefined; }
}

// Owner only (not on any assistant/teacher allow list). A label for counting:
// it never changes login or access. "" = a current student.
var STUDENT_STATUSES = ["", "archived", "managerial", "other"];

function handleAdminSetStudentStatus(payload) {
  _requireAdminSession(payload);
  var status = String(payload.status || "").trim().toLowerCase();
  if (STUDENT_STATUSES.indexOf(status) === -1) throw new Error("Unknown status.");
  return _withLock(function () {
    var sheet = _students();
    _ensureColumns(sheet, ["status"]);
    var found = _findStudentRow(sheet, payload.target);
    if (!found) throw new Error("No matching student.");
    sheet.getRange(found.row, found.cols.status).setValue(status);
    return { ok: true, status: status };
  });
}
