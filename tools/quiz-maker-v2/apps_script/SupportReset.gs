// =====================================================================================
// SupportReset.gs  (Dec 2026): "Forgot password" through Platform Technical Support · الدعم الفني
//
// Why: the old reset only asked for the parent's phone number, which classmates often know. Here the person must SEND a
// WhatsApp message from the student's own number or the parent's number on record, so knowing a number is not enough.
//
//   1. The sign-in window calls reset_start {phone} -> a 6-digit code and a secret (`request`) that only that browser keeps.
//   2. The student presses "Open WhatsApp": a ready message with the code, to the support number.
//   3. The request is approved in one of two ways:
//        automatic  the phone app (tools/wa-sender, a session with "support": true) sees the message and reports the
//                   sender's number and the code (admin_fu2_sr_in); it must be the student's or the parent's number.
//        by hand    the owner opens dashboard/support.html, compares the number that wrote with the two shown, approves.
//   4. The same browser (reset_status) then sets a new password (reset_finish). Every older session is signed out.
//
// The number: Script Property SUPPORT_WA, set from dashboard/support.html (admin_fu2_sr_set). NOT SET = this service is off
// and the old parent-number reset keeps working. Set = the old reset is refused (handleResetPassword asks sr_on_()).
// SUPPORT_WA_SESSION = the phone app's session name for that number; empty = approval by hand only.
//
// Never here: staff accounts (is_admin or any role), the same rule as the old reset (R-SEC04). The secret is stored hashed.
// Actions: support_info, reset_start, reset_status, reset_finish (public, routed by Code.gs) and admin_fu2_sr_* below.
// =====================================================================================

var SR_SHEET = "ResetRequests";
var SR_HEADERS = ["id", "code", "phone", "name", "status", "created_at", "created_ms", "decided_ms", "by", "note"];
var SR_NAME_EN = "Platform Technical Support";
var SR_NAME_AR = "الدعم الفني";
var SR_OPEN_MS = 24 * 3600000;      // time to send the message, and again to choose the password once approved
var SR_KEEP_MS = 30 * 86400000;     // rows older than this are deleted
var SR_PER_PHONE_HOUR = 5;
var SR_ALL_HOUR = 60;               // a flood of requests stops here, not in the owner's Telegram
var SR_STAFF_MSG = "This account can't be reset here.";

function sr_wa_() { return String(_props().getProperty("SUPPORT_WA") || "").replace(/\D/g, ""); }
function sr_session_() { return String(_props().getProperty("SUPPORT_WA_SESSION") || "").trim().toLowerCase(); }
function sr_on_() { return !!sr_wa_(); }
function sr_hash_(s) { return _pwHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function sr_sheet_() { return _sheetByName(_dataSs(), SR_SHEET, SR_HEADERS); }
function sr_rows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SR_HEADERS.length).getValues().map(function (v, i) {
    var o = { _row: i + 2 };
    SR_HEADERS.forEach(function (k, j) { o[k] = v[j] === null || v[j] === undefined ? "" : String(v[j]); });
    return o;
  }).filter(function (o) { return o.id; });
}
function sr_write_(sh, row, o) {
  var rng = sh.getRange(row, 1, 1, SR_HEADERS.length);
  rng.setNumberFormat("@");
  rng.setValues([SR_HEADERS.map(function (k) { return o[k] === undefined || o[k] === null ? "" : String(o[k]); })]);
}
/** pending | verified | rejected | used | expired */
function sr_state_(r, now) {
  if (r.status === "pending" && now - (+r.created_ms || 0) > SR_OPEN_MS) return "expired";
  if (r.status === "verified" && now - (+r.decided_ms || 0) > SR_OPEN_MS) return "expired";
  return r.status;
}
function sr_decide_(sh, r, status, by, note) {
  r.status = status; r.decided_ms = String(Date.now()); r.by = by; if (note !== undefined) r.note = note;
  sr_write_(sh, r._row, r);
}
/** The two numbers that may confirm: the student's own, and the parent's when there is a full, different one. */
function sr_numbers_(found) {
  var own = _phoneKey(found.phone), parent = _phoneKey(found.parent_phone || "");
  return parent.length === 10 && parent !== own ? [own, parent] : [own];
}
function sr_bump_(key, max) {
  var c = CacheService.getScriptCache(), n = parseInt(c.get(key) || "0", 10);
  if (n >= max) throw new Error("Too many attempts. Try again in an hour, or write to " + SR_NAME_EN + ".");
  c.put(key, String(n + 1), 3600);
}
function sr_find_(rows, request) {
  var id = request ? sr_hash_(request) : "";
  return id ? rows.filter(function (r) { return p4_safeEq_(r.id, id); })[0] || null : null;
}

// ---- public ---------------------------------------------------------------------------------
function sr_info(resp, payload) { return { ok: true, name_en: SR_NAME_EN, name_ar: SR_NAME_AR, wa: sr_wa_() }; }

/** {phone} -> {request, code, wa, hours} ; {off: true} while no support number is set (the page shows the old form). */
function sr_start(resp, payload) {
  var wa = sr_wa_();
  if (!wa) return { ok: true, off: true };
  if (!payload.phone) throw new Error("Missing phone.");
  return _withLock(function () {
    var found = _findStudentRow(_students(), payload.phone);
    if (!found) throw new Error("No account with this phone number.");
    if (_isStaffRow(found)) throw new Error(SR_STAFF_MSG);
    sr_bump_("rs:" + _phoneKey(found.phone), SR_PER_PHONE_HOUR);
    sr_bump_("rs:all", SR_ALL_HOUR);
    var sh = sr_sheet_(), now = Date.now(), rows = sr_rows_(sh), taken = {}, code = "";
    // oldest rows first: delete the leading ones past their time, so the sheet stays small
    var old = 0; while (old < rows.length && now - (+rows[old].created_ms || 0) > SR_KEEP_MS) old++;
    if (old) { sh.deleteRows(2, old); rows = sr_rows_(sh); }
    rows.forEach(function (r) { if (sr_state_(r, now) === "pending") taken[r.code] = 1; });
    do { code = String(100000 + parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 10), 16) % 900000); } while (taken[code]);
    var request = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    var name = String(found.display_name == null ? "" : found.display_name);
    sr_write_(sh, sh.getLastRow() + 1, { id: sr_hash_(request), code: code, phone: _normalizePhone(found.phone), name: name, status: "pending",
      created_at: _fmt(new Date(), TZ, true), created_ms: now });
    if (!sr_session_()) _notifyAdmin("🔑 <b>طلب تغيير كلمة السر</b>\n" + _esc(name) + " · الكود " + code +
      "\nلما الرسالة توصل على واتساب " + SR_NAME_AR + "، راجع الرقم ووافق من صفحة الدعم الفني.");
    return { ok: true, request: request, code: code, wa: wa, hours: Math.round(SR_OPEN_MS / 3600000) };
  });
}

/** {request} -> {status}. An unknown request reads as expired. */
function sr_status(resp, payload) {
  var r = sr_find_(sr_rows_(_dataSs().getSheetByName(SR_SHEET)), payload.request);
  return { ok: true, status: r ? sr_state_(r, Date.now()) : "expired" };
}

/** {request, new_password_hash} -> the same signed-in answer as login. Works once. */
function sr_finish(resp, payload) {
  var hash = String(payload.new_password_hash || "");
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error("Missing new password.");
  return _withLock(function () {
    var sh = sr_sheet_(), r = sr_find_(sr_rows_(sh), payload.request), state = r ? sr_state_(r, Date.now()) : "expired";
    if (state !== "verified") throw new Error(state === "pending" ? "Your message hasn't been confirmed yet." : "This request has ended. Start again.");
    var sheet = _students(), found = _findStudentRow(sheet, r.phone);
    if (!found || _isStaffRow(found)) throw new Error(SR_STAFF_MSG);
    sr_decide_(sh, r, "used", r.by);
    sheet.getRange(found.row, found.cols.password_hash).setNumberFormat("@").setValue(hash);
    var token = Utilities.getUuid();                 // signs out every older session
    sheet.getRange(found.row, found.cols.session_token).setValue(token);
    var cache = CacheService.getScriptCache(), k = _phoneKey(found.phone);
    cache.remove("lg:" + k); cache.remove("rp:" + k); cache.remove("rs:" + k);
    return { ok: true, student_id: _normalizePhone(found.phone), student_name: String(found.display_name == null ? "" : found.display_name),
      session_token: token, year: String(found.year || ""), parent_phone: _restoreLeadingZero(found.parent_phone || ""), is_admin: false };
  });
}

// ---- the phone app (its own token) ------------------------------------------------------------
/** {session, messages: [{from, code}]} -> {results: ["verified" | "other_number" | "unknown"]} */
function sr_in_(payload) {
  var allowed = fu2_wa_requireSender_(payload), ses = sr_session_(), n = String(payload.session || "").trim().toLowerCase();
  if (!ses || n !== ses || allowed.indexOf(n) === -1) return { ok: false, error: "This number is not the support number." };
  var list = Array.isArray(payload.messages) ? payload.messages.slice(0, 20) : [];
  return _withLock(function () {
    var sh = sr_sheet_(), rows = sr_rows_(sh), now = Date.now();
    return { ok: true, results: list.map(function (m) {
      var code = String((m && m.code) || ""), from = _phoneKey((m && m.from) || "");
      var r = rows.filter(function (x) { return x.code === code && sr_state_(x, now) === "pending"; })[0];
      if (!r) return "unknown";
      var found = _findStudentRow(_students(), r.phone);
      if (found && !_isStaffRow(found) && from.length === 10 && sr_numbers_(found).indexOf(from) !== -1) { sr_decide_(sh, r, "verified", "auto"); return "verified"; }
      r.note = "other_number"; sr_write_(sh, r._row, r);   // stays pending: the owner may look at it
      return "other_number";
    }) };
  });
}

// ---- the owner (dashboard/support.html) ---------------------------------------------------------
function sr_list_() {
  var now = Date.now(), ses = sr_session_(), seen = fu2_wa_seen_(), sheet = _students();
  var rows = sr_rows_(_dataSs().getSheetByName(SR_SHEET)).reverse().slice(0, 60).map(function (r) {
    var st = sr_state_(r, now), o = { id: r.id, name: r.name, status: st, created_at: r.created_at, by: r.by, note: r.note };
    if (st === "pending") {
      var f = _findStudentRow(sheet, r.phone), two = f ? sr_numbers_(f).length > 1 : false;
      o.code = r.code; o.phone = r.phone; o.parent_phone = two ? _restoreLeadingZero(f.parent_phone) : "";
    }
    return o;
  });
  return { ok: true, wa: sr_wa_(), session: ses, session_state: ses && seen && seen.sessions ? String(seen.sessions[ses] || "") : "", rows: rows };
}
/** {id, approve: true|false} */
function sr_decideAction_(payload) {
  return _withLock(function () {
    var sh = sr_sheet_(), r = sr_rows_(sh).filter(function (x) { return x.id === String(payload.id || ""); })[0];
    if (!r || sr_state_(r, Date.now()) !== "pending") throw new Error("This request is no longer waiting.");
    sr_decide_(sh, r, payload.approve === true ? "verified" : "rejected", "owner");
    if (typeof p2_audit === "function") try { p2_audit(payload.token ? "token" : payload.student_id, "admin_fu2_sr_decide", r.phone, "", r.status); } catch (e) {}
    return { ok: true, status: r.status };
  });
}
/** {wa: "01..." | "", session: "support" | ""} */
function sr_setAction_(payload) {
  var raw = String(payload.wa || "").trim(), d = raw.replace(/\D/g, ""), ses = String(payload.session || "").trim().toLowerCase(), p = _props();
  if (/^01[0125]\d{8}$/.test(d)) d = "2" + d;
  if (raw && !/^\d{10,15}$/.test(d)) throw new Error("Enter the full WhatsApp number (11 digits starting with 01).");
  if (ses && !FU2_WA_SESSION_RE.test(ses)) throw new Error("The session name must be lowercase letters, digits, - or _.");
  if (d) p.setProperty("SUPPORT_WA", d); else p.deleteProperty("SUPPORT_WA");
  if (ses) p.setProperty("SUPPORT_WA_SESSION", ses); else p.deleteProperty("SUPPORT_WA_SESSION");
  return sr_list_();
}
function sr_routes_() {
  return {
    admin_fu2_sr_in: fu2_wa_wrap_(sr_in_, false),        // the phone's own token
    admin_fu2_sr_list: fu2_wa_wrap_(sr_list_, true),
    admin_fu2_sr_decide: fu2_wa_wrap_(sr_decideAction_, true),
    admin_fu2_sr_set: fu2_wa_wrap_(sr_setAction_, true),
  };
}
