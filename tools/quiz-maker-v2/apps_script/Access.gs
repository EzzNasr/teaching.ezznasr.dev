// Access: who may open which lesson (the Entitlements table), "I paid" requests, and granting or removing access by hand.
// Reads never create a table; that only happens inside the lock of an action that writes.

var ENT_HEADERS = ["phone", "scope", "expires_at", "granted_at", "source"];   // still used by Followup.gs and StudentSummary.gs
var MAX_PENDING_REQUESTS = 5;
var PAY_REQUEST_COLUMNS = ["pay_txn_id", "pay_method"];   // what the student typed on the payment form; added to Payments on first use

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
// lesson's tags (from LessonTags) match — untagged lessons never match.
function _scopeCovers(scope, lesson) {
  if (!scope) return false;
  scope = _canonKey(scope); lesson = _canonKey(lesson);
  if (scope === "*") return true;
  if (scope === lesson) return true;
  if (scope.slice(-2) === "/*") return lesson.indexOf(scope.slice(0, -1)) === 0;
  var hashAt = scope.indexOf("#");
  if (hashAt !== -1) {
    var base = scope.slice(0, hashAt);
    if (lesson.indexOf(base + "/") !== 0) return false;
    if (scope.charAt(hashAt + 1) === "p") return typeof pkg_covers_ === "function" && pkg_covers_(scope.slice(hashAt + 2), lesson);
    var science = SCIENCE_PACKAGES.hasOwnProperty(base);
    var tags = science ? _scienceTags(base, lesson) : _lessonTagsMap()[lesson];
    if (!tags) return false;
    var m = SUB_SCOPE_TAG_RE.exec(scope.slice(hashAt + 1));
    if (!m) return false;
    if (m[1] === "y") return science;
    return m[1] === "ch" ? tags.chapter === Number(m[2]) : tags.term === Number(m[2]);
  }
  return false;
}

// The scope and the status of a saved row, in the form the code compares.
function _rowScope(row) { return _canonKey(String(row.scope).trim().toLowerCase()); }
function _rowStatus(row) { return String(row.status).trim().toLowerCase(); }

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

// {payment_id: "approved" | "rejected" | ...} for every payment. (`ss`, here and below: not used any more, other files still pass it.)
function _paymentStatuses(ss) {
  var map = {}, payments = db_("Payments");
  if (!payments.count()) return map;
  payments.need(["payment_id", "status"]).rows().forEach(function (r) {
    var id = String(r.payment_id).trim();
    // "free" (access given without a sale) grants exactly like "approved"; only revenue tells them apart.
    if (id) { var st = _rowStatus(r); map[id] = st === "free" ? "approved" : st; }
  });
  return map;
}

// {active, expired}: does this phone hold a current entitlement covering the lesson?
// `expired` = the latest end date among covering entitlements that have run out.
// An entitlement that came from a payment only counts while that payment is still
// "approved" (a missing Payments row does not switch it off — only an explicit other status does).
function _accessState(ss, phone, lesson) {
  var out = { active: false, expired: null }, table = db_("Entitlements");
  if (!table.count()) return out;
  var rows = table.need(["phone", "scope", "expires_at"]).rows(), tz = table.timeZone();
  var today = _todayCairo(), statuses = null;
  for (var i = 0; i < rows.length; i++) {
    if (!_phonesMatch(rows[i].phone, phone)) continue;
    if (!_scopeCovers(_rowScope(rows[i]), lesson)) continue;
    var ymd = _ymdOf(rows[i].expires_at, tz);
    if (ymd === null) continue;                       // unreadable date: fail closed
    if (ymd === "" || today <= ymd) {
      var pid = _sourcePayment(rows[i].source);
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
  var payments = db_("Payments");
  if (!payments.count()) return null;
  var mine = payments.need(["phone", "scope", "status"]).rows().filter(function (r) {
    return _phonesMatch(r.phone, phone) && _rowScope(r) === lesson;
  });
  if (!mine.length) return null;
  var st = _rowStatus(mine[mine.length - 1]);
  return st === "pending" || st === "rejected" || st === "revoked" ? st : null;
}

// The Entitlements table ready for new access, with its rows read once: many students are then opened without reading it again.
function _accessToWrite_() {
  var table = db_("Entitlements").prepare();
  return { table: table, rows: table.rows(), zone: table.timeZone() };
}

// INSIDE the lock. Adds or extends one (phone, scope) entitlement and NEVER shortens it.
// explicitYmd wins; else `days` counts from the later of today / the current end date;
// else it never expires. Returns {scope, expires_at, extended}.
function _grantIn_(ent, phone, scope, explicitYmd, days, source) {
  var today = _todayCairo();
  var now = _fmt(new Date(), TZ, true);

  var found = ent.rows.filter(function (r) { return _phonesMatch(r.phone, phone) && _rowScope(r) === scope; })[0];
  var existing = found ? _ymdOf(found.expires_at, ent.zone) : null;      // null = none, or unreadable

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
    var newSource = source, oldSource = String(found.source == null ? "" : found.source).trim();
    if (source === "manual" && oldSource) {
      var oldPid = _sourcePayment(oldSource);
      if (!oldPid) newSource = oldSource;
      else {
        var st = _paymentStatuses();
        if (!st.hasOwnProperty(oldPid) || st[oldPid] === "approved") newSource = oldSource;
      }
    }
    var changes = { expires_at: target, granted_at: now, source: newSource };
    ent.table.update(found._row, changes);
    Object.assign(found, changes);
  } else {
    var added = { phone: phone, scope: scope, expires_at: target, granted_at: now, source: source };
    added._row = ent.table.add(added);
    ent.rows.push(added);
  }
  return { scope: scope, expires_at: target, extended: !!found };
}

// The same for one phone. The first argument is not used: Groups.gs still passes the open spreadsheet.
function _grantRaw(ss, phone, scope, explicitYmd, days, source) {
  return _grantIn_(_accessToWrite_(), phone, scope, explicitYmd, days, source);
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

  if (_accessState(null, phone, lesson).active) return { ok: true, status: "active" };

  var res = _withLock(function () {
    var payments = db_("Payments").prepare(PAY_REQUEST_COLUMNS);
    if (typeof pi_requireTxn_ === "function") pi_requireTxn_(payload);   // PaymentIntake.gs: transaction ID required
    var waiting = payments.rows().filter(function (r) { return _rowStatus(r) === "pending" && _phonesMatch(r.phone, phone); });
    var pending = waiting.length, same = waiting.filter(function (r) { return _rowScope(r) === lesson; })[0];
    var dup = same ? String(same.payment_id) : null;
    if (dup) return { ok: true, status: "pending", duplicate: true, payment_id: dup };   // double-tap / resend
    if (pending >= MAX_PENDING_REQUESTS) {
      throw new Error("You already have " + pending + " requests waiting for approval — please wait until they are reviewed.");
    }
    var id = "p" + Utilities.getUuid().replace(/-/g, "").slice(0, 8);
    var row = payments.add({
      payment_id: id, phone: phone, name: String(found.display_name == null ? "" : found.display_name),
      scope: lesson, reference: reference, note: note, status: "pending",
      created_at: _fmt(new Date(), TZ, true), decided_at: "",
      pay_txn_id: typeof pi_cleanTxnRef_ === "function" ? pi_cleanTxnRef_(payload.txn_id) : "",
      pay_method: typeof pi_cleanMethod_ === "function" ? pi_cleanMethod_(payload.pay_method) : "",
    });
    // Revenue.gs: write today's lesson price into the row's "amount" column (best effort, never blocks).
    if (typeof rev_stampLessonPrice_ === "function") rev_stampLessonPrice_(row);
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
  var g = _withLock(function () { return _grantRaw(null, phone, scope, explicit, days, "manual"); });
  var stu = _findStudentRow(_students(), phone);
  return { ok: true, phone: phone, scope: g.scope, expires_at: g.expires_at, extended: g.extended,
           known_student: !!stu, name: stu ? String(stu.display_name == null ? "" : stu.display_name) : "" };
}

// INSIDE the lock. Marks these payments "revoked" if they were approved (or free). Returns the ids it changed.
function _markPaymentsRevoked(ids) {
  var payments = db_("Payments");
  if (!ids.length || !payments.count()) return [];
  var now = _fmt(new Date(), TZ, true);
  var rows = payments.need(["payment_id", "status", "decided_at"]).rows().filter(function (r) {
    return ids.indexOf(String(r.payment_id).trim()) !== -1 && ["approved", "free"].indexOf(_rowStatus(r)) !== -1;
  });
  payments.updateAll(rows.map(function (r) { return { _row: r._row, status: "revoked", decided_at: now }; }));
  return rows.map(function (r) { return String(r.payment_id).trim(); });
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
    var table = db_("Entitlements");
    if (!table.count()) throw new Error("No matching access to revoke.");
    var hits = table.need(["phone", "scope"]).rows().filter(function (r) {
      return pid ? _sourcePayment(r.source) === pid : _phonesMatch(r.phone, phone) && _rowScope(r) === scope;
    });
    if (!hits.length) throw new Error("No matching access to revoke.");
    table.remove(hits.map(function (r) { return r._row; }));
    var last = hits[hits.length - 1], seenPhone = String(last.phone);
    var marked = _markPaymentsRevoked(hits.map(function (r) { return _sourcePayment(r.source); }).filter(Boolean));
    return { ok: true, removed: hits.length, phone: _canonicalPhone(seenPhone) || seenPhone, scope: _rowScope(last), payments_revoked: marked };
  });
}

function _daysBetween(fromYmd, toYmd) {
  var a = fromYmd.split("-"), b = toYmd.split("-");
  return Math.round((Date.UTC(+b[0], +b[1] - 1, +b[2]) - Date.UTC(+a[0], +a[1] - 1, +a[2])) / 86400000);
}
