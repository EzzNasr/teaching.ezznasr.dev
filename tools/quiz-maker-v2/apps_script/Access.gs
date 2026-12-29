// Access: who may open which lesson (the Entitlements tab), "I paid" requests, and granting or removing access by hand.

// -- Access: entitlements, "I paid" requests, approvals ------------------------
// See the "Access" note at the top of this file. Reads never create a tab; tabs
// and columns are only created inside the lock of an action that writes.

var ENT_HEADERS = ["phone", "scope", "expires_at", "granted_at", "source"];
var PAYMENT_HEADERS = ["payment_id", "phone", "name", "scope", "reference", "note", "status", "created_at", "decided_at"];
var MAX_PENDING_REQUESTS = 5;

// One lesson path, "some/folder/*" (everything under it), "*" (everything), or a
// subscription scope ("<grade folder>#chN" / "<grade folder>#tN").
function _normalizeScope(raw) {
  var s = String(raw == null ? "" : raw).trim().toLowerCase()
    .replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+/, "");
  if (s === "*") return "*";
  var hashAt = s.indexOf("#");
  if (hashAt !== -1) {
    var base = s.slice(0, hashAt), tag = s.slice(hashAt + 1);
    if (!GRADE_SCOPE_FOLDERS.hasOwnProperty(base)) {
      throw new Error("Subscription scopes are only valid for the grade 1 or grade 2 baccalaureate folders, the science grades and Prep 3 Math.");
    }
    var m = SUB_SCOPE_TAG_RE.exec(tag);
    if (!m || (m[1] === "y" && !SCIENCE_PACKAGES.hasOwnProperty(base))) throw new Error('Subscription scope must end in "#ch<N>" or "#t<N>".');
    return base + "#" + m[1] + Number(m[2]);   // drops any leading zeros
  }
  if (/\/\*$/.test(s)) return _lessonPath(s.replace(/\/\*$/, "")) + "/*";
  return _lessonPath(s);
}

// Does a stored scope cover this lesson? "a/b/*" covers "a/b/x" but NOT "a/bx" or "a/b"
// itself. A "#ch"/"#t" scope covers a lesson under its grade folder only if the
// lesson's tags (from LessonTags, via `ss`) match — untagged lessons never match.
function _scopeCovers(scope, lesson, ss) {
  if (!scope) return false;
  scope = _canonKey(scope); lesson = _canonKey(lesson);
  if (scope === "*") return true;
  if (scope === lesson) return true;
  if (scope.slice(-2) === "/*") return lesson.indexOf(scope.slice(0, -1)) === 0;
  var hashAt = scope.indexOf("#");
  if (hashAt !== -1 && ss) {
    var base = scope.slice(0, hashAt);
    if (lesson.indexOf(base + "/") !== 0) return false;
    if (scope.charAt(hashAt + 1) === "p") return typeof pkg_covers_ === "function" && pkg_covers_(ss, scope.slice(hashAt + 2), lesson);
    var science = SCIENCE_PACKAGES.hasOwnProperty(base);
    var tags = science ? _scienceTags(base, lesson) : _lessonTagsMap(ss)[lesson];
    if (!tags) return false;
    var m = SUB_SCOPE_TAG_RE.exec(scope.slice(hashAt + 1));
    if (!m) return false;
    if (m[1] === "y") return science;
    return m[1] === "ch" ? tags.chapter === Number(m[2]) : tags.term === Number(m[2]);
  }
  return false;
}

function _todayCairo() { return _fmt(new Date(), TZ, false); }

// Pure string/UTC arithmetic on "yyyy-MM-dd" — no time-zone surprises.
function _addDays(ymd, n) {
  var p = ymd.split("-");
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2);
}

function _cleanYmd(v) {
  var s = String(v == null ? "" : v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || _addDays(s, 0) !== s) throw new Error('Dates must look like 2026-12-31.');
  return s;
}

// A sheet cell -> "yyyy-MM-dd", "" (blank), or null (unreadable). Sheets turns a date typed
// by hand into a Date cell, so both are understood.
function _ymdOf(v, tz) {
  if (v instanceof Date) return _fmt(v, tz || TZ, false);
  var s = String(v == null ? "" : v).trim();
  if (s === "") return "";
  var m = /^(\d{4}-\d{2}-\d{2})(?:[ T].*)?$/.exec(s);
  return m ? m[1] : null;
}

// days from the request, else the DEFAULT_ACCESS_DAYS Script Property, else 0 (= never expires).
function _accessDays(payload) {
  if (payload.days !== undefined && payload.days !== null && payload.days !== "") {
    var n = Number(payload.days);
    if (!isFinite(n) || n !== Math.floor(n) || n < 1 || n > 3650) throw new Error("days must be a whole number from 1 to 3650.");
    return n;
  }
  var d = parseInt(_props().getProperty("DEFAULT_ACCESS_DAYS") || "", 10);
  return d > 0 ? d : 0;
}

// The payment id behind an entitlement made by approving a request ("payment:p3fa91c2d"), else "".
function _sourcePayment(source) {
  var m = /^payment:(\S+)$/.exec(String(source == null ? "" : source).trim());
  return m ? m[1] : "";
}

// {payment_id: "approved" | "rejected" | ...} for every row of the Payments tab.
function _paymentStatuses(ss) {
  var map = {};
  var sheet = ss.getSheetByName("Payments");
  if (!sheet || sheet.getLastRow() < 2) return map;
  var c = _needCols(sheet, "Payments", ["payment_id", "status"]);
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var id = String(r[c.payment_id - 1]).trim();
    // "free" (access given without a sale) grants exactly like "approved"; only revenue tells them apart.
    if (id) { var st = String(r[c.status - 1]).trim().toLowerCase(); map[id] = st === "free" ? "approved" : st; }
  });
  return map;
}

// {active, expired}: does this phone hold a current entitlement covering the lesson?
// `expired` = the latest end date among covering entitlements that have run out.
// An entitlement that came from a payment only counts while that payment is still
// "approved" (a missing Payments row does not switch it off — only an explicit other status does).
function _accessState(ss, phone, lesson) {
  var out = { active: false, expired: null };
  var sheet = ss.getSheetByName("Entitlements");
  if (!sheet || sheet.getLastRow() < 2) return out;
  var c = _needCols(sheet, "Entitlements", ["phone", "scope", "expires_at"]);
  var srcCol = _headerIndex(sheet)["source"] || 0;
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo();
  var statuses = null;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (!_phonesMatch(values[i][c.phone - 1], phone)) continue;
    if (!_scopeCovers(_canonKey(String(values[i][c.scope - 1]).trim().toLowerCase()), lesson, ss)) continue;
    var ymd = _ymdOf(values[i][c.expires_at - 1], tz);
    if (ymd === null) continue;                       // unreadable date: fail closed
    if (ymd === "" || today <= ymd) {
      var pid = srcCol ? _sourcePayment(values[i][srcCol - 1]) : "";
      if (pid) {
        if (statuses === null) statuses = _paymentStatuses(ss);
        if (statuses.hasOwnProperty(pid) && statuses[pid] !== "approved") continue;   // payment cancelled
      }
      out.active = true;
      return out;
    }
    if (!out.expired || ymd > out.expired) out.expired = ymd;
  }
  return out;
}

// "pending" / "rejected" / "revoked" for this student's most recent request for exactly this lesson.
function _latestRequest(ss, phone, lesson) {
  var sheet = ss.getSheetByName("Payments");
  if (!sheet || sheet.getLastRow() < 2) return null;
  var c = _needCols(sheet, "Payments", ["phone", "scope", "status"]);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (!_phonesMatch(values[i][c.phone - 1], phone)) continue;
    if (_canonKey(String(values[i][c.scope - 1]).trim().toLowerCase()) !== lesson) continue;
    var st = String(values[i][c.status - 1]).trim().toLowerCase();
    return st === "pending" || st === "rejected" || st === "revoked" ? st : null;
  }
  return null;
}

// INSIDE the lock. Adds or extends one (phone, scope) entitlement and NEVER shortens it.
// explicitYmd wins; else `days` counts from the later of today / the current end date;
// else it never expires. Returns {scope, expires_at, extended}.
function _grantRaw(ss, phone, scope, explicitYmd, days, source) {
  var sheet = _sheetByName(ss, "Entitlements", ENT_HEADERS);
  _ensureColumns(sheet, ENT_HEADERS);
  var c = _needCols(sheet, "Entitlements", ENT_HEADERS);
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo();
  var now = _fmt(new Date(), TZ, true);

  var found = null;
  if (sheet.getLastRow() >= 2) {
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    for (var i = 0; i < values.length; i++) {
      if (_phonesMatch(values[i][c.phone - 1], phone) && _canonKey(String(values[i][c.scope - 1]).trim().toLowerCase()) === scope) {
        found = { row: i + 2, ymd: _ymdOf(values[i][c.expires_at - 1], tz),      // null = unreadable
                  source: String(values[i][c.source - 1] == null ? "" : values[i][c.source - 1]).trim() };
        break;
      }
    }
  }
  var existing = found ? found.ymd : null;

  var target;
  if (explicitYmd) target = explicitYmd;
  else if (days) target = _addDays(existing && existing > today ? existing : today, days);
  else target = "";
  if (found && existing === "") target = "";                                  // already forever: keep it
  else if (found && existing && target !== "" && existing > target) target = existing;   // never shorten

  if (found) {
    // Extending by hand keeps the link to the payment behind the access (so cancelling that payment
    // still switches it off) — unless that payment was already cancelled: then the teacher is
    // deliberately switching it back on, and it becomes a manual grant. A hand-typed source stays as typed.
    var newSource = source;
    if (source === "manual" && found.source) {
      var oldPid = _sourcePayment(found.source);
      if (!oldPid) newSource = found.source;
      else {
        var st = _paymentStatuses(ss);
        if (!st.hasOwnProperty(oldPid) || st[oldPid] === "approved") newSource = found.source;
      }
    }
    sheet.getRange(found.row, c.expires_at).setNumberFormat("@").setValue(target);
    sheet.getRange(found.row, c.granted_at).setNumberFormat("@").setValue(now);
    sheet.getRange(found.row, c.source).setNumberFormat("@").setValue(newSource);
  } else {
    _appendByHeader(sheet, { phone: phone, scope: scope, expires_at: target, granted_at: now, source: source });
  }
  return { scope: scope, expires_at: target, extended: !!found };
}

// The student's "I paid" button. Adds a PENDING row only — nothing unlocks until
// an admin approves it.
function handleRequestAccess(payload) {
  _requireStudentSession(payload);
  var lesson = _lessonPath(payload.lesson);
  var reference = String(payload.reference == null ? "" : payload.reference).trim().slice(0, 200);
  if (!reference) throw new Error("Enter the payment reference (or the phone number you paid from).");
  var note = String(payload.note == null ? "" : payload.note).trim().slice(0, 500);
  var found = _findStudentRow(_students(), payload.student_id);
  if (!found) throw new Error("No matching student.");
  var phone = _canonicalPhone(found.phone) || String(found.phone);

  var ss = _ss();
  if (_accessState(ss, phone, lesson).active) return { ok: true, status: "active" };

  var res = _withLock(function () {
    var sheet = _sheetByName(ss, "Payments", PAYMENT_HEADERS);
    _ensureColumns(sheet, PAYMENT_HEADERS);
    if (typeof pi_requireTxn_ === "function") pi_requireTxn_(payload);   // PaymentIntake.gs: transaction ID required
    if (typeof pi_ensurePayCols_ === "function") pi_ensurePayCols_(sheet);   // PaymentIntake.gs: pay_txn_id column
    var pending = 0, dup = null;
    if (sheet.getLastRow() >= 2) {
      var c = _needCols(sheet, "Payments", PAYMENT_HEADERS);
      sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
        if (String(r[c.status - 1]).trim().toLowerCase() !== "pending" || !_phonesMatch(r[c.phone - 1], phone)) return;
        pending++;
        if (!dup && _canonKey(String(r[c.scope - 1]).trim().toLowerCase()) === lesson) dup = String(r[c.payment_id - 1]);
      });
    }
    if (dup) return { ok: true, status: "pending", duplicate: true, payment_id: dup };   // double-tap / resend
    if (pending >= MAX_PENDING_REQUESTS) {
      throw new Error("You already have " + pending + " requests waiting for approval — please wait until they are reviewed.");
    }
    var id = "p" + Utilities.getUuid().replace(/-/g, "").slice(0, 8);
    _appendByHeader(sheet, {
      payment_id: id, phone: phone, name: String(found.display_name == null ? "" : found.display_name),
      scope: lesson, reference: reference, note: note, status: "pending",
      created_at: _fmt(new Date(), TZ, true), decided_at: "",
      pay_txn_id: typeof pi_cleanTxnRef_ === "function" ? pi_cleanTxnRef_(payload.txn_id) : "",
      pay_method: typeof pi_cleanMethod_ === "function" ? pi_cleanMethod_(payload.pay_method) : "",
    });
    // Revenue.gs: write today's lesson price into the row's "amount" column (best effort, never blocks).
    if (typeof rev_stampLessonPrice_ === "function") rev_stampLessonPrice_(sheet, id);
    return { ok: true, status: "pending", payment_id: id };
  });
  if (res && res.ok && res.status === "pending" && !res.duplicate) {
    var lessonPrice = typeof rev_lessonPrice_ === "function" ? rev_lessonPrice_() : null;
    _notifyAdmin("\ud83d\udcb3 <b>Payment request</b>\n\n\ud83d\udc64 " + _esc(found.display_name) + "\n\ud83d\udcf1 " + _esc(phone) +
      "\n\ud83d\udcd8 " + _esc(_prettyLesson(lesson)) + _paymentInfoLines({ scope: lesson, amount: lessonPrice }) +
      _payProofLines({ reference: reference, pay_txn_id: typeof pi_cleanTxnRef_ === "function" ? pi_cleanTxnRef_(payload.txn_id) : "", pay_method: typeof pi_cleanMethod_ === "function" ? pi_cleanMethod_(payload.pay_method) : "" }), res.payment_id);
    var auto = typeof pi_onNewRequest_ === "function" ? pi_onNewRequest_(res.payment_id) : null;   // PaymentIntake.gs: is the SMS already here?
    if (auto && auto.result === "approved") res.auto_approved = true;
  }
  return res;
}

// Unlock by hand with no request (cash in person, a mistake to fix). The phone may be
// typed any way (+20…, 0020…, missing leading 0). Works even for someone who has not
// registered yet — `known_student` tells you whether that number has an account.
function handleAdminGrantAccess(payload) {
  _requireAdminAny(payload);
  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);
  var scope = _normalizeScope(payload.scope);
  var explicit = payload.expires_at ? _cleanYmd(payload.expires_at) : "";
  var days = explicit || payload.never === true ? 0 : _accessDays(payload);
  var g = _withLock(function () { return _grantRaw(_ss(), phone, scope, explicit, days, "manual"); });
  var stu = _findStudentRow(_students(), phone);
  return { ok: true, phone: phone, scope: g.scope, expires_at: g.expires_at, extended: g.extended,
           known_student: !!stu, name: stu ? String(stu.display_name == null ? "" : stu.display_name) : "" };
}

// Ends access: deletes the matching entitlement row(s) and marks the payment behind
// each one "revoked". By {phone, scope} (exactly that grant — other scopes the student
// holds are untouched) or by {payment_id} (whatever that payment granted).
function handleAdminRevokeAccess(payload) {
  _requireAdminAny(payload);
  var pid = String(payload.payment_id == null ? "" : payload.payment_id).trim();
  var phone = "", scope = "";
  if (!pid) {
    if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
    phone = _canonicalPhone(payload.phone);
    scope = _normalizeScope(payload.scope);
  }
  return _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("Entitlements");
    if (!sheet || sheet.getLastRow() < 2) throw new Error("No matching access to revoke.");
    var c = _needCols(sheet, "Entitlements", ["phone", "scope"]);
    var srcCol = _headerIndex(sheet)["source"] || 0;
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    var rows = [], pays = [], seenScope = "", seenPhone = "";
    for (var i = 0; i < values.length; i++) {
      var src = srcCol ? _sourcePayment(values[i][srcCol - 1]) : "";
      var rowScope = _canonKey(String(values[i][c.scope - 1]).trim().toLowerCase());
      var hit = pid ? src === pid : (_phonesMatch(values[i][c.phone - 1], phone) && rowScope === scope);
      if (!hit) continue;
      rows.push(i + 2);
      if (src) pays.push(src);
      seenScope = rowScope; seenPhone = String(values[i][c.phone - 1]);
    }
    if (!rows.length) throw new Error("No matching access to revoke.");
    rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });

    var marked = [];
    var pSheet = pays.length ? ss.getSheetByName("Payments") : null;
    if (pSheet && pSheet.getLastRow() >= 2) {
      var pc = _needCols(pSheet, "Payments", ["payment_id", "status", "decided_at"]);
      var pv = pSheet.getRange(2, 1, pSheet.getLastRow() - 1, pSheet.getLastColumn()).getValues();
      var now = _fmt(new Date(), TZ, true);
      for (var k = 0; k < pv.length; k++) {
        var id = String(pv[k][pc.payment_id - 1]).trim();
        if (pays.indexOf(id) === -1 || String(pv[k][pc.status - 1]).trim().toLowerCase().replace(/^free$/, "approved") !== "approved") continue;
        pSheet.getRange(k + 2, pc.status).setNumberFormat("@").setValue("revoked");
        pSheet.getRange(k + 2, pc.decided_at).setNumberFormat("@").setValue(now);
        marked.push(id);
      }
    }
    return { ok: true, removed: rows.length, phone: _canonicalPhone(seenPhone) || seenPhone, scope: seenScope, payments_revoked: marked };
  });
}

function _daysBetween(fromYmd, toYmd) {
  var a = fromYmd.split("-"), b = toYmd.split("-");
  return Math.round((Date.UTC(+b[0], +b[1] - 1, +b[2]) - Date.UTC(+a[0], +a[1] - 1, +a[2])) / 86400000);
}
