// AccessOverview: everything the Access page shows, in one read-only request.

// Everything the access dashboard shows, in one round trip. Read-only.
function handleAdminAccessOverview(payload) {
  _requireAdminAny(payload);
  var ss = _ss();
  var today = _todayCairo();
  var tz = TZ;

  var nameByKey = {};
  _sheetValuesAsObjects(_students()).forEach(function (r) {
    var k = _phoneKey(r.phone);
    if (k && !nameByKey.hasOwnProperty(k)) nameByKey[k] = String(r.display_name == null ? "" : r.display_name);
  });
  function who(phone) {
    var k = _phoneKey(phone);
    return { known: nameByKey.hasOwnProperty(k), name: nameByKey.hasOwnProperty(k) ? nameByKey[k] : "" };
  }

  // Roster for the group picker: every registered student (admin-only endpoint).
  var roster = _sheetValuesAsObjects(_students()).map(function (r) {
    return { phone: String(r.phone == null ? "" : r.phone), name: String(r.display_name == null ? "" : r.display_name),
             year: String(r.year == null ? "" : r.year) };
  }).filter(function (r) { return _phoneKey(r.phone); })
    .sort(function (a, b) { return (a.name || a.phone).toLowerCase() < (b.name || b.phone).toLowerCase() ? -1 : 1; });

  var vSheet = ss.getSheetByName("Videos");
  var videos = _videoRowsForApi(vSheet);

  var qSheet = ss.getSheetByName("Quizzes");
  var quizzes = (qSheet && qSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(qSheet) : []).map(function (r) {
    return { lesson: String(r.lesson || ""), locked: _isLockedCell(r.locked), updated_at: String(r.updated_at || "") };
  });

  var lSheet = ss.getSheetByName("Lessons");
  var lessonLocks = (lSheet && lSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(lSheet) : []).map(function (r) {
    return { lesson: String(r.lesson || ""), locked: _isLockedCell(r.locked), updated_at: String(r.updated_at || "") };
  });

  var gSheet = ss.getSheetByName("Groups");
  var groupsByKey = {};
  _groupMembers(gSheet, "", who).forEach(function (m) {
    var k = _groupKey(m.group);
    if (!groupsByKey[k]) groupsByKey[k] = { group: m.group, members: [] };
    groupsByKey[k].members.push({ phone: m.phone, name: m.name, known_student: m.known_student });
  });
  var groupSpellings = _groupSpellings(gSheet);
  var groups = Object.keys(groupsByKey).map(function (k) {
    var g = groupsByKey[k]; g.group = groupSpellings[k] || g.group; g.grants = _groupGrantsForApi(ss, k); return g;
  }).sort(function (a, b) { return a.group.toLowerCase() < b.group.toLowerCase() ? -1 : 1; });

  var pSheet = ss.getSheetByName("Payments");
  var wallets = typeof pi_walletByPayment_ === "function" ? pi_walletByPayment_(ss) : {};   // PaymentIntake.gs: SMS wallet per payment
  var payRows = (pSheet && pSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(pSheet) : []).map(function (r) {
    return { payment_id: String(r.payment_id || "").trim(), phone: String(r.phone || ""), name: String(r.name || ""),
             scope: String(r.scope || "").trim().toLowerCase(), reference: String(r.reference || ""), note: String(r.note || ""),
             status: String(r.status || "").trim().toLowerCase(), created_at: String(r.created_at || ""),
             decided_at: String(r.decided_at || ""), info: _paymentInfo(r),
             pay_method: String(r.pay_method || ""), wallet: wallets[String(r.payment_id || "").trim()] || "" };
  });
  var statusById = {};
  payRows.forEach(function (p) { if (p.payment_id) statusById[p.payment_id] = p.status; });

  var eSheet = ss.getSheetByName("Entitlements");
  var access = (eSheet && eSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(eSheet) : []).map(function (r) {
    var scope = String(r.scope || "").trim().toLowerCase();
    var ymd = _ymdOf(r.expires_at, tz);
    var pid = _sourcePayment(r.source);
    var pst = pid && statusById.hasOwnProperty(pid) ? statusById[pid] : "";
    if (String(pst).toLowerCase() === "free") pst = "approved";   // free access grants like a sale
    var state, left = null;
    if (pid && pst && pst !== "approved") state = "cancelled";
    else if (ymd === null) state = "invalid";
    else if (ymd === "") state = "active";
    else { left = _daysBetween(today, ymd); state = left >= 0 ? "active" : "expired"; }
    var w = who(r.phone);
    return { phone: String(r.phone || ""), name: w.name, known_student: w.known, scope: scope,
             expires_at: ymd === null ? String(r.expires_at || "") : ymd, granted_at: String(r.granted_at || ""),
             source: String(r.source || ""), payment_id: pid, payment_status: pst, state: state, days_left: left,
             plan: scope.indexOf("#p") === -1 ? undefined : _subscriptionName(scope) };
  });

  var accessByPayment = {};
  access.forEach(function (a) { if (a.payment_id) accessByPayment[a.payment_id] = a; });
  var payments = payRows.map(function (p) {
    var a = accessByPayment[p.payment_id];
    var w = who(p.phone);
    p.known_student = w.known;
    if (!p.name && w.name) p.name = w.name;
    if (a) { p.access_until = a.expires_at === "" ? "never" : a.expires_at; p.access_state = a.state; }
    return p;
  });

  var counts = { pending: 0, active: 0, ending_soon: 0, expired: 0, cancelled: 0, invalid: 0, videos_locked: 0, videos_open: 0, quizzes_locked: 0, lessons_locked: 0, groups: 0 };
  payments.forEach(function (p) { if (p.status === "pending") counts.pending++; });
  access.forEach(function (a) {
    counts[a.state]++;
    if (a.state === "active" && a.days_left !== null && a.days_left <= 7) counts.ending_soon++;
  });
  videos.forEach(function (v) { if (v.locked) counts.videos_locked++; else counts.videos_open++; });
  quizzes.forEach(function (q) { if (q.locked) counts.quizzes_locked++; });
  counts.groups = groups.length;

  // Soft-fail: a GitHub hiccup or a missing GITHUB_REPO property shouldn't take down
  // the whole dashboard. The lesson pickers fall back to whatever Videos/Quizzes
  // already know about when this comes back empty.
  var allLessons = [], tracks = [], lessonsError = "";
  try {
    var got = _allLessonsFromGithub();
    allLessons = got.lessons; tracks = got.tracks;
  } catch (e) {
    lessonsError = String(e.message || e);
  }
  lessonLocks = _withTeacherDefaultLocks_(lessonLocks, allLessons);
  lessonLocks.forEach(function (l) { if (l.locked) counts.lessons_locked++; });

  var qaSheet = ss.getSheetByName("QuizAccess");
  var quizAccess = (qaSheet && qaSheet.getLastRow() >= 2 ? _sheetValuesAsObjects(qaSheet) : []).map(function (r) {
    var ymd = _ymdOf(r.expires_at, tz);
    var state;
    if (ymd === null) state = "invalid";
    else if (ymd === "") state = "active";
    else state = _daysBetween(today, ymd) >= 0 ? "active" : "expired";
    var w = who(r.phone);
    return { phone: String(r.phone || ""), name: w.name, lesson: String(r.lesson || ""),
             expires_at: ymd === null ? String(r.expires_at || "") : ymd, granted_at: String(r.granted_at || ""),
             source: String(r.source || ""), state: state };
  });

  var yearEnds = {};
  Object.keys(GRADE_SCOPE_FOLDERS).forEach(function (base) {
    try { yearEnds[base] = _gradeYearEnd(GRADE_SCOPE_FOLDERS[base]); } catch (e) { yearEnds[base] = ""; }
  });

  return { ok: true, today: today, counts: counts, videos: videos, quizzes: quizzes, groups: groups, roster: roster,
           payments: payments.reverse().slice(0, 500), access: access.reverse().slice(0, 1000),
           all_lessons: allLessons, tracks: tracks, lessons_error: lessonsError,
           quiz_access: quizAccess.reverse().slice(0, 1000), lesson_locks: lessonLocks, year_ends: yearEnds };
}
