/* ===========================================================================
 * AttendanceAll.gs: the whole attendance backend in ONE file.
 * Merged from: Attendance.gs, AttSetup.gs, AttFlags.gs, AttTelegram.gs.
 * Add it to the SAME Apps Script project as Code.gs (Code.gs needs only the one att_route_ hook line).
 * Multi-user (MASTER_PLAN_ATTENDANCE_MULTIUSER, Session 2): accounts + login live in the last section of this file,
 * which MUST be added to the same project. After pasting both files run att_migrate() ONCE, then att_selfTest().
 * Telegram: uses its OWN bot (ATT_TG_* Script Properties), never the main site's bot.
 * =========================================================================== */

// Attendance spreadsheet. Used when the ATT_SHEET_ID script property is not set yet.
var ATT_DEFAULT_SHEET_ID = "19RYNRfY9JisKs27YhqwXFEL0AuTFrXsiVPfaWzZ1_5w";

/** Run from the editor's function dropdown for the first-time setup. */
function runSetup() { return att_setup(ATT_DEFAULT_SHEET_ID); }



/* ############################################################
 * ### from Attendance.gs
 * ############################################################ */
/* Attendance.gs — Session 1 (backend core). Implements MASTER-SPEC §2–§4. Entry point: att_dispatch_(payload).
 * Depends only through the §5 interface on: att_runFlags_(ctx) and att_notify_(event,data)  (AttStubs.gs until S2 lands).
 * All sheet values are written as text (see AttSetup.gs); numbers are re-parsed with Number() on read.
 */
var ATT_C = {
  WINDOW_SEC: 10, GRACE_SEC: 3, TICKET_SEC: 240, SESSION_MIN: 5,   // TICKET_SEC is FROZEN: change it in contract/att_config.js, here, the emulator and the test vectors together
  GEO_RADIUS_M: 100, GEO_WEAK_ACC_M: 150, ID_REGEX: /^[0-9]{4,12}$/,
  NAME_MAX: 60, TOKEN_LEN: 16, CACHE_SEC: 60, LOCK_MS: 25000, DUP_START_MS: 20000,
  // Late grace (decision 2026-11-04, docs/attendance/decisions.md): a check-in whose QR was scanned while the session was open is still
  // accepted up to this long after its ticket expires / the session closes, so a student stuck in a busy-server retry loop is not lost.
  // NEW tickets are never issued after close. The student page uses the same value for how long it keeps retrying.
  LATE_GRACE_SEC: 120,
  // "+2 minutes" (2026-11-16, decisions D15): the lecturer or the admin can push the close time back, up to SESSION_MAX_MIN after the start.
  EXTEND_SEC: 120, SESSION_MAX_MIN: 15,
  // D28 (2026-12-02): "possibly the same phone" = a new browser for the student, the same phone fingerprint as another student's check-in
  // in this lecture, within SAME_PHONE_SEC and (when both have a location) SAME_PHONE_M.
  SAME_PHONE_SEC: 180, SAME_PHONE_M: 15,
  // student page (plan section 3). The server does not use these; they are kept here so both sides stay identical (tests/attendance/multiuser.test.js compares them)
  GEO_HIGH_TIMEOUT_MS: 20000, GEO_LOW_TIMEOUT_MS: 10000, GEO_MAX_AGE_MS: 60000, GEO_SKIP_AFTER_FAILS: 1, SUBMIT_WATCHDOG_MS: 30000,
  // multi-user (plan section 4.5)
  ADMIN_ID: "ADMIN", ADMIN_NAME: "Admin", USER_TOKEN_TTL_SEC: 12 * 3600, LOGIN_MAX_FAILS: 10, LOGIN_WINDOW_SEC: 300, LOGIN_LOCK_SEC: 300,
};
var ATT_SS_ = null; // per-execution spreadsheet handle

/* ───────── generic helpers ───────── */
function att_ok_(o) { o = o || {}; o.ok = true; return o; }
function att_err_(code, msg) { return { ok: false, error: msg || code, code: code }; }
function att_hex_(bytes) {
  return bytes.map(function (b) { var v = (b + 256) % 256; return (v < 16 ? "0" : "") + v.toString(16); }).join("");
}
function att_hmacHex_(key, msg) { return att_hex_(Utilities.computeHmacSha256Signature(String(msg), String(key))); }
function att_sha256Hex_(s) { return att_hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function att_eq_(a, b) {
  a = String(a); b = String(b); if (a.length !== b.length) return false;
  var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
function att_masterSecret_() {
  var s = PropertiesService.getScriptProperties().getProperty("ATT_MASTER_SECRET");
  if (!s) throw new Error("ATT_MASTER_SECRET missing - run att_setup()");
  return s;
}
function att_adminToken_() {
  var t = (typeof ADMIN_TOKEN !== "undefined") ? ADMIN_TOKEN : PropertiesService.getScriptProperties().getProperty("ADMIN_TOKEN");
  return t ? String(t) : "";
}
function att_iso_(d) { return (d || new Date()).toISOString(); }
function att_num_(v) { return (v === "" || v == null || isNaN(Number(v))) ? null : Number(v); }
function att_safeNotify_(event, data) { try { if (att_isDemoEvent_(data)) return; att_notify_(event, data); } catch (e) { console.error("notify " + event + ": " + e); } }   // demo lectures never notify (att_seedDemo)

/* ───────── crypto (§2) ───────── */
function att_sessionKey_(sessionId, master) { return att_hmacHex_(master || att_masterSecret_(), "key:" + sessionId); }
function att_token_(sessionKey, sessionId, win) { return att_hmacHex_(sessionKey, sessionId + ":" + win).slice(0, ATT_C.TOKEN_LEN); }
function att_tokenOk_(sessionKey, sessionId, token, epochSec) {
  token = String(token || "").toLowerCase();
  var w = Math.floor(epochSec / ATT_C.WINDOW_SEC);
  if (att_eq_(token, att_token_(sessionKey, sessionId, w))) return true;
  // The whole previous window is accepted too (2026-11-16, decisions D16): a scanned code works for 10 to 20 s, so a phone that needs a few
  // seconds to open the page is not told "QR expired". It used to be only the first GRACE_SEC of the next window (3 to 13 s).
  if (att_eq_(token, att_token_(sessionKey, sessionId, w - 1))) return true;
  return false;
}
function att_makeTicket_(sessionId, deviceId, expSec, master) {
  var body = JSON.stringify({ s: sessionId, d: deviceId, e: expSec });
  var b64 = Utilities.base64EncodeWebSafe(body, Utilities.Charset.UTF_8).replace(/=+$/, "");
  var sig = att_hmacHex_(master || att_masterSecret_(), "tk:" + sessionId + ":" + deviceId + ":" + expSec).slice(0, 24);
  return b64 + "." + sig;
}
/** Returns {s,d,e} for a valid, unexpired ticket, else null. graceSec (optional) keeps it valid that long past its expiry (late grace). */
function att_checkTicket_(ticket, master, nowSec, graceSec) {
  try {
    var parts = String(ticket || "").split(".");
    if (parts.length !== 2 || !parts[0]) return null;
    var padded = parts[0] + ["", "===", "==", "="][parts[0].length % 4];
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString());
    if (typeof o.s !== "string" || typeof o.d !== "string" || typeof o.e !== "number") return null;
    var sig = att_hmacHex_(master || att_masterSecret_(), "tk:" + o.s + ":" + o.d + ":" + o.e).slice(0, 24);
    if (!att_eq_(sig, parts[1])) return null;
    if (o.e + (graceSec > 0 ? graceSec : 0) <= (nowSec != null ? nowSec : Math.floor(Date.now() / 1000))) return null;
    return o;
  } catch (e) { return null; }
}

/* ───────── sheets / cache / lock ───────── */
function att_ss_() {
  if (ATT_SS_) return ATT_SS_;
  var id = PropertiesService.getScriptProperties().getProperty("ATT_SHEET_ID") || ATT_DEFAULT_SHEET_ID;
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error("No spreadsheet: run att_setup('<spreadsheetId>') or bind the script to the sheet");
  return (ATT_SS_ = ss);
}
function att_sheet_(name) {
  var sh = att_ss_().getSheetByName(name);
  if (!sh) throw new Error("Missing tab " + name + " - run att_setup()");
  return sh;
}
function att_rows_(name) {
  var sh = att_sheet_(name), n = sh.getLastRow(), keys = ATT_HEADERS[name];
  if (n < 2) return [];
  // A tab that has not been through att_migrate() yet has fewer columns than ATT_HEADERS: read what exists, the new columns read as "".
  var cols = Math.max(1, Math.min(keys.length, sh.getLastColumn() || keys.length));
  var v = sh.getRange(1, 1, n, cols).getValues(), h = v[0], out = [];
  for (var i = 1; i < v.length; i++) {
    var o = { _row: i + 1 };
    keys.forEach(function (k) { o[k] = ""; });
    for (var j = 0; j < h.length; j++) o[h[j]] = v[i][j] === null ? "" : (typeof v[i][j] === "string" ? v[i][j] : String(v[i][j]));
    out.push(o);
  }
  return out;
}
/** One row of a tab as an object (same shape as att_rows_). */
function att_rowAt_(name, rowNo) {
  var sh = att_sheet_(name), keys = ATT_HEADERS[name], cols = Math.max(1, Math.min(keys.length, sh.getLastColumn() || keys.length));
  var v = sh.getRange(rowNo, 1, 1, cols).getValues()[0], o = { _row: rowNo };
  keys.forEach(function (k, j) { o[k] = (j < cols && v[j] != null) ? String(v[j]) : ""; });
  return o;
}
/* Every value is written as PLAIN TEXT (2026-11-20, decisions D26). appendRow lets Google Sheets guess each cell's type: on a row the
 * setup's plain-text format does not cover, "0600925004" becomes the number 600925004 (the zero is gone), so the phone registered
 * seconds earlier no longer matched the ID the student typed. That refused all 22 students of the 18 Nov lecture (46 times) as
 * "registered to another student". Now the row is formatted as text first and the values are written as strings.
 * The write lands on getLastRow() + 1, which is only safe while one execution writes at a time: under the script lock (every
 * att_withLock_ caller), or under the user lock (the flag log, see att_logFlag_). */
function att_writeRowText_(sh, values) {
  var r = sh.getLastRow() + 1, max = sh.getMaxRows();
  if (r > max) sh.insertRowsAfter(max, Math.max(50, r - max));
  sh.getRange(r, 1, 1, values.length).setNumberFormat("@").setValues([values.map(function (v) { return v == null ? "" : String(v); })]);
}
function att_append_(name, obj) {
  var sh = att_sheet_(name), values = ATT_HEADERS[name].map(function (k) { return obj[k] == null ? "" : obj[k]; });
  var locked = false; try { locked = LockService.getScriptLock().hasLock(); } catch (e) { locked = false; }
  if (locked) att_writeRowText_(sh, values);
  else sh.appendRow(values.map(function (v) { return v == null ? "" : String(v); }));   // only a caller without any lock (should not happen); appendRow cannot overwrite another row
}
function att_update_(name, row, obj) {
  var sh = att_sheet_(name), h = ATT_HEADERS[name];
  Object.keys(obj).forEach(function (k) {
    var c = h.indexOf(k);
    if (c >= 0) sh.getRange(row, c + 1).setNumberFormat("@").setValue(obj[k] == null ? "" : String(obj[k]));
  });
}
function att_cget_(k) { try { var v = CacheService.getScriptCache().get(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function att_cput_(k, o) { try { CacheService.getScriptCache().put(k, JSON.stringify(o), ATT_C.CACHE_SEC); } catch (e) {} }
function att_cdel_(k) { try { CacheService.getScriptCache().remove(k); } catch (e) {} }
function att_withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(ATT_C.LOCK_MS)) return att_err_("BUSY", "Server busy, try again");
  try { return fn(); } finally { att_unlockSaved_(lock); }
}
// Google may write changes to the sheet later. They must be in it before the next request gets the lock and reads.
function att_unlockSaved_(lock) { try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); } }
/** A check-in the teacher rejected (Needs review / History) counts as ABSENT everywhere: totals, roster, CSV, live counter, Telegram
 *  summary (2026-11-16, decisions D20). The row is kept, so the decision can still be changed back to Accepted. */
function att_isRejected_(r) { return !!r && String(r.review_status || "") === "rejected"; }
/** A check-in whose phone did not match the student (status "blocked", D22) counts as ABSENT until the teacher accepts it. */
function att_isBlockedOpen_(r) { return !!r && String(r.status || "") === "blocked" && String(r.review_status || "") !== "accepted"; }
/** Not counted as present: rejected, or blocked and not accepted yet. */
function att_isAbsent_(r) { return att_isRejected_(r) || att_isBlockedOpen_(r); }
/** Shown in Needs review: an unusual check-in (status review) or a blocked one. */
function att_isFlaggedRow_(r) { return !!r && (r.status === "review" || r.status === "blocked"); }
var ATT_HARD_FLAGS_ = { DEVICE_UNKNOWN: 1, ID_BOUND_OTHER_DEVICE: 1, DEVICE_ID_CONFLICT: 1, DEVICE_BOUND_OTHER_ID: 1, SAME_DEVICE_TWO_IDS: 1, POSSIBLE_SAME_PHONE: 1 };
/** D28: the only "cheating caught" (projector counter, red feed line): one browser key checked in two students in one lecture. */
var ATT_CHEAT_CODES_ = { SAME_DEVICE_TWO_IDS: 1 };
function att_clean_(o) { var c = {}; Object.keys(o).forEach(function (k) { if (k !== "_row") c[k] = o[k]; }); return c; }

function att_getSession_(id) {
  id = String(id || ""); if (!id) return null;
  var c = att_cget_("att:s:" + id); if (c) return c;
  var r = att_rows_("AttSessions").filter(function (x) { return x.session_id === id; })[0];
  if (!r) return null;
  r = att_clean_(r); r.hall_lat = att_num_(r.hall_lat); r.hall_lng = att_num_(r.hall_lng);
  att_cput_("att:s:" + id, r); return r;
}
function att_getRoom_(id) {
  id = String(id || ""); if (!id) return null;
  var c = att_cget_("att:r:" + id); if (c) return c;
  var r = att_rows_("AttRooms").filter(function (x) { return x.room_id === id; })[0];
  if (!r) return null;
  r = att_clean_(r); r.lat = att_num_(r.lat); r.lng = att_num_(r.lng); r.samples = att_num_(r.samples);
  att_cput_("att:r:" + id, r); return r;
}
/** Device row by secret hash (prefers an active row). */
function att_getDevice_(hash) {
  var c = att_cget_("att:d:" + hash); if (c) return c;
  var rows = att_rows_("AttDevices").filter(function (x) { return x.secret_hash === hash; });
  if (!rows.length) return null;
  var r = rows.filter(function (x) { return x.status === "active"; })[0] || rows[0];
  r = att_clean_(r); att_cput_("att:d:" + hash, r); return r;
}
/** Student's display name (cached 60 s). Returns "" when unknown. */
function att_studentName_(sid) {
  var c = att_cget_("att:n:" + sid); if (c && typeof c.n === "string") return c.n;
  var r = att_rows_("AttStudents").filter(function (x) { return x.student_id === sid; })[0];
  if (!r) return "";
  att_cput_("att:n:" + sid, { n: r.name || "" }); return r.name || "";
}
function att_studentExists_(sid) {
  return att_rows_("AttStudents").some(function (x) { return x.student_id === sid; });
}
/** When the session stops taking new scans: its close_utc (moved by "+2 minutes"); start + SESSION_MIN for a row without one. */
function att_endMs_(s) {
  var c = Date.parse(s.close_utc);
  return isFinite(c) ? c : Date.parse(s.start_utc) + ATT_C.SESSION_MIN * 60000;
}
function att_isOpen_(s, nowMs) {
  return s.status === "open" && nowMs <= att_endMs_(s);
}
/** Still accepting check-ins from tickets issued while it was open: open, or closed (by time or by the teacher) less than LATE_GRACE_SEC ago. */
function att_acceptsLate_(s, nowMs) {
  if (s.status !== "open" && !isFinite(Date.parse(s.close_utc))) return false;
  return nowMs <= att_endMs_(s) + ATT_C.LATE_GRACE_SEC * 1000;
}
/** Rows of a tab from row `fromRow` (1-based, >= 2) to the end, same object shape as att_rows_. Only the first `nCols` columns are read. */
function att_rowsFrom_(name, fromRow, nCols) {
  var sh = att_sheet_(name), last = sh.getLastRow(), keys = ATT_HEADERS[name], out = [];
  fromRow = Math.max(2, fromRow);
  if (last < fromRow) return out;
  var cols = Math.max(1, Math.min(nCols || keys.length, keys.length, sh.getLastColumn() || keys.length));
  var v = sh.getRange(fromRow, 1, last - fromRow + 1, cols).getValues();
  for (var i = 0; i < v.length; i++) {
    var o = { _row: fromRow + i };
    for (var j = 0; j < keys.length; j++) o[keys[j]] = (j < cols && v[i][j] != null) ? String(v[i][j]) : "";
    out.push(o);
  }
  return out;
}
function att_haversine_(lat1, lng1, lat2, lng2) {
  var R = 6371000, rad = Math.PI / 180, dLa = (lat2 - lat1) * rad, dLo = (lng2 - lng1) * rad;
  var a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function att_logFlag_(sessionId, studentId, code, detail) {
  // Outside the check-in lock (it is a log line); a short separate lock keeps two log lines from landing on the same row (D26).
  try {
    var row = ATT_HEADERS.AttFlagLog.map(function (k) { return { ts_utc: att_iso_(), session_id: sessionId, student_id: studentId, code: code, detail: detail || "" }[k]; });
    var held = false; try { held = LockService.getScriptLock().hasLock(); } catch (e0) { held = false; }
    if (held) return att_writeRowText_(att_sheet_("AttFlagLog"), row);
    var ul = LockService.getUserLock();
    if (!ul.tryLock(5000)) { att_sheet_("AttFlagLog").appendRow(row.map(String)); return; }   // never lose the line
    try { att_writeRowText_(att_sheet_("AttFlagLog"), row); } finally { att_unlockSaved_(ul); }
  } catch (e) { console.error("flaglog: " + e); }
}

/* ───────── multi-user scoping (plan §4.7) ───────── */
function att_adminUser_() { return { user_id: ATT_C.ADMIN_ID, name: ATT_C.ADMIN_NAME, role: "admin" }; }
function att_has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function att_unauthorized_() { return att_err_("UNAUTHORIZED", "Unauthorized"); }
/** Owner of a session / room / request row. Legacy rows (blank owner) belong to the admin. */
function att_ownerOf_(row) { var o = row ? String(row.owner_user_id == null ? "" : row.owner_user_id) : ""; return o || ATT_C.ADMIN_ID; }
/** Admin sees everything; a teacher sees only what they own. */
function att_canSee_(u, ownerId) { return !!u && (u.role === "admin" || att_ownerOf_({ owner_user_id: ownerId }) === u.user_id); }
/** Whose rows a list action covers: a teacher is FORCED to their own id; the admin may narrow with p.user_id (null = everyone). */
function att_effOwner_(p, u) {
  if (!u || u.role !== "admin") return u ? u.user_id : ATT_C.ADMIN_ID;
  var f = String((p && p.user_id) || ""); return f || null;
}
/** {s} for a session the caller may see; {err} otherwise (NO_SESSION, or UNAUTHORIZED for a foreign id). */
function att_scopeSession_(u, id) {
  var s = att_getSession_(id); if (!s) return { err: att_err_("NO_SESSION") };
  if (!att_canSee_(u, s.owner_user_id)) return { err: att_unauthorized_() };
  return { s: s };
}
/** Set of session ids owned by ownerId (optionally one course). */
function att_ownedSessionIds_(ownerId, course) {
  var set = {};
  att_rows_("AttSessions").forEach(function (r) { if (att_ownerOf_(r) === ownerId && (!course || r.course === course)) set[r.session_id] = 1; });
  return set;
}

/* ───────── dispatcher ───────── */
function att_dispatch_(p) {
  p = p || {};
  var a = String(p.action || "");
  try {
    // Student actions are open and handled first, so they never depend on the accounts section.
    var STUDENT = { att_ticket: att_ticketAction_, att_signup: att_signup_, att_attend: att_attend_, att_change_device: att_changeDevice_, att_status: att_status_ };
    if (att_has_(STUDENT, a)) return STUDENT[a](p);
    if (a === "att_login") return att_login_(p);
    // Signed-in callers (teacher or admin). Every one of these filters by owner inside (a teacher only ever gets their own rows).
    var SCOPED = { att_me: att_me_, att_start_session: att_startSession_, att_close_session: att_closeSession_, att_extend_session: att_extendSession_, att_live: att_live_, att_rooms: att_rooms_,
      att_calibrate_room: att_calibrateRoom_, att_requests: att_requests_, att_decide_request: att_decideRequest_, att_flagged: att_flagged_, att_export: att_export_, att_roster: att_roster_,
      att_sessions: att_sessionsList_, att_session_detail: att_sessionDetail_, att_review: att_review_, att_review_bulk: att_reviewBulk_, att_manual_checkin: att_manualCheckin_ };
    var ADMIN_ONLY = { att_user_create: att_userCreate_, att_users: att_users_, att_user_update: att_userUpdate_, att_user_reset: att_userReset_, att_overview: att_overview_ };
    var fn = att_has_(SCOPED, a) ? SCOPED[a] : (att_has_(ADMIN_ONLY, a) ? ADMIN_ONLY[a] : null);
    if (!fn) return att_err_("UNKNOWN_ACTION");
    var au = att_auth_(p);
    if (!au.ok) return au.err;
    if (att_has_(ADMIN_ONLY, a) && au.user.role !== "admin") return att_err_("FORBIDDEN", "Admin only");
    return fn(p, au.user);   // the caller is passed as an argument, never read from the payload (a client cannot spoof it)
  } catch (e) {
    console.error(a + ": " + (e && e.stack || e));
    return att_err_("SERVER_ERROR", "Server error");
  }
}

/* ───────── student actions ───────── */
function att_ticketAction_(p) {
  var s = att_getSession_(p.session_id); if (!s) return att_err_("NO_SESSION");
  var now = Date.now();
  if (!att_isOpen_(s, now)) return att_err_("SESSION_CLOSED");
  if (!att_tokenOk_(att_sessionKey_(s.session_id), s.session_id, p.token, Math.floor(now / 1000))) return att_err_("TOKEN_EXPIRED");
  // The ticket must not outlive the session (plan section 3): capped by the close time as well as the 240 s TTL.
  var nowSec = Math.floor(now / 1000), exp = nowSec + ATT_C.TICKET_SEC;
  exp = Math.min(exp, Math.floor(att_endMs_(s) / 1000));
  if (exp <= nowSec) return att_err_("SESSION_CLOSED");
  // The request carries no device id, so d is "" (see HANDOFF-1).
  return att_ok_({ ticket: att_makeTicket_(s.session_id, "", exp), expires_at: exp * 1000, close_utc: s.close_utc, server_utc: att_iso_() });
}

function att_signup_(p) {
  var t = att_checkTicket_(p.ticket, null, null, ATT_C.LATE_GRACE_SEC); if (!t) return att_err_("TICKET_EXPIRED");   // grace: the page chains sign-up -> attend in one retry loop
  var sid = String(p.student_id || "").trim();
  if (!ATT_C.ID_REGEX.test(sid)) return att_err_("BAD_ID");
  var secret = String(p.secret || ""); if (secret.length < 8) return att_err_("BAD_REQUEST", "Missing device secret");
  var name = String(p.name || "").replace(/\s+/g, " ").trim().slice(0, ATT_C.NAME_MAX);
  var hash = att_sha256Hex_(secret), deviceId = "D-" + hash.slice(0, 16), nowIso = att_iso_(), fp = String(p.fp || "");
  // D27 heal first (a stored ID that lost its leading zeros), then the device rules of D28.
  att_healTyped_(t.s, sid, att_getDevice_(hash));
  // D28 (2026-12-02): a student is NOT tied to one device. A registered ID signing up again (a new browser, a new phone, cleared data)
  // is simply "welcome back": this browser becomes the student's current device, and the move is logged. Only a NEW ID needs a name.
  var res = att_withLock_(function () {
    var studs = att_rows_("AttStudents"), devs = att_rows_("AttDevices");
    var stRow = studs.filter(function (x) { return x.student_id === sid; })[0];
    if (stRow) {
      var b = att_bindDevice_(devs, studs, sid, hash, deviceId, fp, nowIso);
      return att_ok_({ status: "registered", name: stRow.name || name, dup: !b.changed, moved: b.moved, claimed: !stRow.device_id, _from: b.from });
    }
    if (name.length < 2) return att_err_("NAME_REQUIRED", "Name is required");
    att_append_("AttStudents", { student_id: sid, name: name, device_id: deviceId, created_at: nowIso, status: "active" });
    var b2 = att_bindDevice_(devs, [], sid, hash, deviceId, fp, nowIso);
    return att_ok_({ status: "registered", name: name, _from: b2.from });
  });
  if (res.ok) {
    att_cdel_("att:d:" + hash); att_cdel_("att:n:" + sid);
    if (res._from) att_logFlag_(t.s, sid, "DEVICE_MOVED", res._from);   // a log line, never a flag
  }
  delete res._from;
  return res;
}

/** D28: makes this browser key the student's current device. Inside the lock. The key's row (any status) now belongs to sid and is
 *  active; the student's row points at it. Returns {changed, moved, from}: moved = the student had another device, or the key was
 *  last used by another student; from = what the move log line says ("" for a first device). */
function att_bindDevice_(devs, studs, sid, hash, deviceId, fp, nowIso) {
  var rows = devs.filter(function (x) { return x.secret_hash === hash; });
  var row = rows.filter(function (x) { return x.status === "active"; })[0] || rows[0];
  var prevOwner = row ? row.student_id : "", changed = false;
  if (row) {
    if (row.student_id !== sid || row.status !== "active") { att_update_("AttDevices", row._row, { student_id: sid, status: "active", bound_at: nowIso, fp_hash: fp }); changed = true; }
  } else {
    att_append_("AttDevices", { device_id: deviceId, student_id: sid, secret_hash: hash, fp_hash: fp, bound_at: nowIso, status: "active" });
    changed = true;
  }
  var st = studs.filter(function (x) { return x.student_id === sid; })[0], prevDev = st ? String(st.device_id || "") : "";
  if (st && prevDev !== deviceId) { att_update_("AttStudents", st._row, { device_id: deviceId }); changed = true; }
  var from = [];
  if (prevDev && prevDev !== deviceId) from.push("device=" + prevDev);
  if (prevOwner && prevOwner !== sid) from.push("key_last_used_by=" + prevOwner);
  return { changed: changed, moved: from.length > 0, from: from.join(";") };
}

/** D27 + D28: the typed ID is a stored one with its leading zeros back ("0600925004" vs 600925004). Healed when this browser's key
 *  belongs to that record, or when nobody holds the full ID (the zero was lost by the sheet, D26). */
function att_healTyped_(sessionId, sid, dev) {
  try {
    if (att_studentExists_(sid) || sid.charAt(0) !== "0") return false;
    var stripped = sid.replace(/^0+/, "");
    if (dev && dev.student_id === stripped) return att_healId_(sessionId, stripped, sid);
    if (att_studentExists_(stripped)) return att_healId_(sessionId, stripped, sid);
  } catch (e) { console.error("healTyped: " + e); }
  return false;
}

/** D27 (2026-11-20): the stored ID is the typed one minus its leading zeros, which only the D26 damage produces ("0600925004" stored
 *  as 600925004). */
function att_sameIdButZeros_(stored, typed) {
  stored = String(stored || ""); typed = String(typed || "");
  return ATT_C.ID_REGEX.test(typed) && typed.charAt(0) === "0" && stored !== "" && stored.charAt(0) !== "0" && typed.replace(/^0+/, "") === stored;
}
/** Gives the full ID back everywhere when the student's OWN registered phone (proved by its secret) sends the ID with its leading
 *  zeros and nobody else holds that ID. Logged as ID_HEALED (a log line, never a flag). Returns true when healed. */
function att_healId_(sessionId, from, to) {
  if (att_studentExists_(to)) return false;
  var r = att_renameStudents((function () { var m = {}; m[from] = to; return m; })(), true);
  if (!r || !r.applied) return false;
  att_logFlag_(sessionId, to, "ID_HEALED", "from=" + from);
  return true;
}

/** Suspected cheating is SAVED (2026-11-18, decisions D22), not only logged: a check-in whose phone did not match the student
 *  becomes an AttCheckins row with status "blocked" and the reason in flags. It shows in Needs review with the student's ID, counts as
 *  ABSENT until the teacher accepts it, and is replaced by a normal check-in if the student then checks in from their own phone.
 *  Nothing is written when this student already has a row in this lecture (the attempt stays in the flag log only).
 *  typedName (sign-up only): kept in review_note so an accepted unregistered student can be added with their name. */
function att_saveBlocked_(sessionId, sid, code, deviceId, geo, dist, fp, typedName) {
  if (!sessionId || !ATT_C.ID_REGEX.test(String(sid || ""))) return null;
  var g = geo || { denied: true, reason: "" };
  return att_withLock_(function () {
    var cur = att_rows_("AttCheckins").filter(function (r) { return r.session_id === sessionId && r.student_id === sid; })[0];
    if (cur) return att_ok_({ saved: false });
    att_append_("AttCheckins", { checkin_id: Utilities.getUuid(), session_id: sessionId, student_id: sid, device_id: deviceId || "UNKNOWN", server_utc: att_iso_(),
      lat: g.denied ? "" : g.lat, lng: g.denied ? "" : g.lng, acc: g.denied ? "" : g.acc, dist_m: dist == null ? "" : Math.round(dist * 10) / 10,
      fp_hash: fp || "", flags: code, status: "blocked", geo_reason: g.denied ? (g.reason || "") : "",
      review_status: "", review_note: typedName ? ("Typed name: " + typedName).slice(0, 200) : "", reviewed_by: "", reviewed_at: "" });
    return att_ok_({ saved: true });
  });
}

/** A finite number within +-lim, else null ("" / null / booleans are NOT numbers). */
function att_coord_(v, lim) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  var n = Number(v); return (isFinite(n) && Math.abs(n) <= lim) ? n : null;
}
/** Failure reason of a missing/denied fix. A missing or unknown reason (old clients) is treated as PERMISSION_DENIED (plan §4.1). */
function att_geoReason_(r) {
  r = String(r == null ? "" : r).trim().toUpperCase();
  return att_has_(ATTF_GEO_REASON_FLAG, r) ? r : "PERMISSION_DENIED";
}
/** -> {lat,lng,acc} for a usable fix, else {denied:true, reason}. */
function att_normGeo_(g) {
  var lat = g ? att_coord_(g.lat, 90) : null, lng = g ? att_coord_(g.lng, 180) : null;
  if (g && g.denied !== true && lat !== null && lng !== null) {
    var acc = Number(g.acc); return { lat: lat, lng: lng, acc: isFinite(acc) && acc >= 0 ? acc : 0 };
  }
  return { denied: true, reason: att_geoReason_(g && g.reason) };
}
/** Diagnostics sent by the student page (plan §4.1). Whitelisted and bounded: it only ever ends up in a log line. */
function att_normDiag_(d) {
  if (!d || typeof d !== "object") return null;
  var perm = String(d.perm || "").toLowerCase(); if (["granted", "prompt", "denied", "unknown"].indexOf(perm) < 0) perm = "unknown";
  var n = Math.floor(Number(d.attempts)); if (!isFinite(n) || n < 0) n = 0;
  function b(v) { return (v === true || v === "true") ? "1" : (v === false || v === "false") ? "0" : "?"; }
  var fail = d.fail_reason ? att_geoReason_(d.fail_reason) : "";   // S1 extra: the real failure behind a USER_SKIPPED check-in
  return { perm: perm, attempts: Math.min(n, 99), online: b(d.online), inapp: b(d.inapp), fail: fail, noprompt: b(d.noprompt) };   // noprompt 1 = the browser refused without asking (location off for the browser on the phone)
}
/** AttFlagLog.detail for a flag. The three location-failure flags carry the reason + diagnostics so the NEXT case is diagnosable. */
function att_flagDetail_(code, dist, geo, diag) {
  if (code === "GEO_DENIED" || code === "GEO_UNAVAILABLE" || code === "GEO_SKIPPED") {
    return "reason=" + (geo.denied ? geo.reason : "") + (diag ? ";perm=" + diag.perm + ";att=" + diag.attempts + ";online=" + diag.online + ";inapp=" + diag.inapp + ";noprompt=" + diag.noprompt + (diag.fail ? ";fail=" + diag.fail : "") : ";diag=none");
  }
  return dist == null ? "" : "dist_m=" + Math.round(dist);
}

function att_attend_(p) {
  // Late grace: a ticket (issued only while the session was open) still counts LATE_GRACE_SEC past its expiry / the close.
  var t = att_checkTicket_(p.ticket, null, null, ATT_C.LATE_GRACE_SEC); if (!t) return att_err_("TICKET_EXPIRED");
  var s = att_getSession_(t.s); if (!s) return att_err_("NO_SESSION");
  if (!att_acceptsLate_(s, Date.now())) return att_err_("SESSION_CLOSED");
  var sid = String(p.student_id || "").trim(), secret = String(p.secret || "");
  if (!ATT_C.ID_REGEX.test(sid)) return att_err_("BAD_ID");
  if (secret.length < 8) return att_err_("BAD_REQUEST", "Missing device secret");
  var hash = att_sha256Hex_(secret), deviceId = "D-" + hash.slice(0, 16), dev = att_getDevice_(hash);
  if (att_healTyped_(s.session_id, sid, dev)) dev = att_getDevice_(hash);   // D27
  // A student who never registered is simply new: tell the page to register, no flag, no log, no Telegram.
  if (!att_studentExists_(sid)) return att_err_("UNKNOWN_STUDENT");
  // D28: no device refusals any more. newKey = this browser is not this student's known device (a new browser or phone, or a borrowed one).
  var newKey = !dev || dev.student_id !== sid || dev.status !== "active";
  var geo = att_normGeo_(p.geo), diag = att_normDiag_(p.diag), fp = String(p.fp || ""), serverUtc = att_iso_(), nowMs = Date.parse(serverUtc);
  var hall = (s.hall_lat != null && s.hall_lng != null) ? { lat: s.hall_lat, lng: s.hall_lng } : null;
  var dist = (!geo.denied && hall) ? att_haversine_(geo.lat, geo.lng, hall.lat, hall.lng) : null;

  // priors read OUTSIDE the lock (keeps the critical section short); flags are pure.
  var all0 = att_rows_("AttCheckins"), from = all0.length + 2 - 20;   // inside the lock only rows from `from` on are re-read (20-row margin for deletions)
  var mine0 = all0.filter(function (r) { return r._row < from && r.session_id === s.session_id && r.student_id === sid; })[0] || null;
  var lecture = all0.filter(function (r) { return r.session_id === s.session_id; });
  var present = lecture.filter(function (r) { return r.student_id === sid && r.status !== "blocked"; })[0];
  if (!present) {
    // Rule 2 (sure): this browser key already checked in ANOTHER student in this lecture.
    var other = lecture.filter(function (r) { return r.device_id === deviceId && r.student_id !== sid && r.status !== "blocked"; })[0];
    if (other) return att_refuse_(s, sid, "SAME_DEVICE_TWO_IDS", "device " + deviceId + ";owner=" + other.student_id, deviceId, geo, dist, fp);
    // Rule 4 (not sure, so not "cheating"): a NEW browser for this student, right after the same phone (same fingerprint) checked in
    // another student here: within 3 minutes and, when both have a location, within 15 m.
    if (newKey && fp && fp !== "na") {
      var twin = lecture.filter(function (r) {
        if (r.student_id === sid || r.status === "blocked" || r.fp_hash !== fp) return false;
        var dt = Math.abs(nowMs - Date.parse(r.server_utc)); if (!(dt <= ATT_C.SAME_PHONE_SEC * 1000)) return false;
        var la = att_num_(r.lat), lo = att_num_(r.lng);
        return geo.denied || la === null || lo === null || att_haversine_(geo.lat, geo.lng, la, lo) <= ATT_C.SAME_PHONE_M;
      })[0];
      if (twin) return att_refuse_(s, sid, "POSSIBLE_SAME_PHONE", "fp;other=" + twin.student_id + ";sec=" + Math.round(Math.abs(nowMs - Date.parse(twin.server_utc)) / 1000), deviceId, geo, dist, fp);
    }
  }
  var priors = all0.filter(function (r) { return r.session_id === s.session_id || r.student_id === sid; }).map(function (r) {
    return { checkin_id: r.checkin_id, session_id: r.session_id, student_id: r.student_id, device_id: r.device_id, server_utc: r.server_utc,
      lat: att_num_(r.lat), lng: att_num_(r.lng), acc: att_num_(r.acc), dist_m: att_num_(r.dist_m), fp_hash: r.fp_hash,
      flags: r.flags ? r.flags.split(",") : [], status: r.status };
  });
  function flagsFor(pr) {
    var f;
    try { f = att_runFlags_({ session: s, student_id: sid, device_id: deviceId, fp: fp, geo: geo, serverUtc: serverUtc, hall: hall, priorCheckins: pr }) || []; }
    catch (e) { console.error("runFlags: " + e); f = []; }
    if (newKey) f.push("NEW_DEVICE");   // a note for the lecture detail; soft: never "Need a look", never Telegram
    return f;
  }
  var flags = flagsFor(priors);
  var status = att_flagsToStatus_(flags);

  var res = att_withLock_(function () {
    // Short critical section: the history was read above; here only the rows appended since (by check-ins running at the same time)
    // are read, plus this student's own earlier row if there is one. Check-in rows are only ever appended, never moved.
    var cur = null, hit = 0;
    function same(r) { return r.session_id === s.session_id && r.student_id === sid; }
    var fresh = att_rowsFrom_("AttCheckins", from, 4);   // A checkin_id, B session_id, C student_id, D device_id
    if (mine0) { var r0 = att_rowAt_("AttCheckins", mine0._row); if (same(r0)) cur = r0; }
    if (!cur) {
      for (var k = 0; k < fresh.length && !hit; k++) if (same(fresh[k])) hit = fresh[k]._row;
      if (!hit && mine0) {   // the earlier row moved (rows deleted by hand meanwhile): fall back to a full scan of the key columns
        var sh = att_sheet_("AttCheckins"), n = sh.getLastRow(), v = n >= 2 ? sh.getRange(2, 1, n - 1, 3).getValues() : [];
        for (var i = 0; i < v.length && !hit; i++) if (String(v[i][1]) === s.session_id && String(v[i][2]) === sid) hit = i + 2;
      }
      if (hit) cur = att_rowAt_("AttCheckins", hit);
    }
    // Rule 2 again, for two IDs sent from one browser at the same moment (rows added since the read above).
    if ((!cur || cur.status === "blocked") && fresh.some(function (r) { return r.session_id === s.session_id && r.device_id === deviceId && r.student_id !== sid; })) {
      var fr = fresh.filter(function (r) { return r.session_id === s.session_id && r.device_id === deviceId && r.student_id !== sid; })[0], fstat = att_rowAt_("AttCheckins", fr._row).status;
      if (fstat !== "blocked") return att_err_("SAME_DEVICE_TWO_IDS", "owner=" + fr.student_id);
    }
    var moved = "";
    if (newKey) moved = att_bindDevice_(att_rows_("AttDevices"), att_rows_("AttStudents"), sid, hash, deviceId, fp, serverUtc).from;
    if (cur && cur.status === "blocked") {
      // A check-in that now passes replaces the suspect attempt (D22). Counted normally from now on.
      att_update_("AttCheckins", cur._row, { device_id: deviceId, server_utc: serverUtc, lat: geo.denied ? "" : geo.lat, lng: geo.denied ? "" : geo.lng,
        acc: geo.denied ? "" : geo.acc, dist_m: dist == null ? "" : Math.round(dist * 10) / 10, fp_hash: fp, flags: flags.join(","), status: status,
        geo_reason: geo.denied ? geo.reason : "", review_status: "", review_note: "", reviewed_by: "", reviewed_at: "" });
      return att_ok_({ status: "recorded", server_utc: serverUtc, replaced: true, _moved: moved });
    }
    if (cur) {
      // Upgrade rule (plan §4.3): a record WITHOUT coordinates is completed by a later attempt WITH valid coordinates, so one bad first
      // attempt can be corrected. A good fix is never downgraded; any other repeat changes nothing. The recorded time stays the first one.
      // A row the instructor entered by hand (device MANUAL) is the instructor's decision and is left as it is.
      if (!geo.denied && cur.device_id !== "MANUAL" && att_num_(cur.lat) === null && att_num_(cur.lng) === null) {
        var f2 = flagsFor(priors.filter(function (x) { return x.checkin_id !== cur.checkin_id; })), st2 = att_flagsToStatus_(f2);   // the row being repaired must not count as its own "prior"
        att_update_("AttCheckins", cur._row, { lat: geo.lat, lng: geo.lng, acc: geo.acc, dist_m: dist == null ? "" : Math.round(dist * 10) / 10,
          fp_hash: fp, flags: f2.join(","), status: st2, geo_reason: "" });
        return att_ok_({ status: "recorded", server_utc: cur.server_utc, dup: true, upgraded: true, _flags: f2, _status: st2, _was: cur.geo_reason, _moved: moved });
      }
      return att_ok_({ status: "recorded", server_utc: cur.server_utc, dup: true, _moved: moved });
    }
    att_append_("AttCheckins", { checkin_id: Utilities.getUuid(), session_id: s.session_id, student_id: sid, device_id: deviceId, server_utc: serverUtc,
      lat: geo.denied ? "" : geo.lat, lng: geo.denied ? "" : geo.lng, acc: geo.denied ? "" : geo.acc, dist_m: dist == null ? "" : Math.round(dist * 10) / 10,
      fp_hash: fp, flags: flags.join(","), status: status, geo_reason: geo.denied ? geo.reason : "" });
    return att_ok_({ status: "recorded", server_utc: serverUtc, _moved: moved });
  });
  if (!res.ok && res.code === "SAME_DEVICE_TWO_IDS") return att_refuse_(s, sid, "SAME_DEVICE_TWO_IDS", "device " + deviceId + ";" + (res.error || ""), deviceId, geo, dist, fp);
  if (!res.ok) return res;
  if (newKey) { att_cdel_("att:d:" + hash); if (res._moved) att_logFlag_(s.session_id, sid, "DEVICE_MOVED", res._moved); }
  var outFlags = res.upgraded ? res._flags : flags, outStatus = res.upgraded ? res._status : status;
  if (res.upgraded) att_logFlag_(s.session_id, sid, "GEO_UPGRADED", "was=" + (res._was || "-") + ";dist_m=" + (dist == null ? "" : Math.round(dist)) + ";acc=" + Math.round(geo.acc));   // log only: not a check-in flag
  if ((!res.dup || res.upgraded || res.replaced) && outFlags.length) {
    outFlags.forEach(function (f) { if (f !== "NEW_DEVICE") att_logFlag_(s.session_id, sid, f, att_flagDetail_(f, dist, geo, diag)); });
    att_safeNotify_("flag", { session_id: s.session_id, student_id: sid, flags: outFlags, status: outStatus, owner_name: s.owner_name || "" });
  }
  var out = { status: "recorded", server_utc: res.server_utc, name: att_studentName_(sid) };   // flags are NEVER returned
  if (res.upgraded) out.upgraded = true;
  return att_ok_(out);
}

/** D28: a refused check-in. Logged, saved in Needs review as "blocked" (absent until the teacher accepts, D22), Telegram told, and
 *  the page gets the code. SAME_DEVICE_TWO_IDS is "cheating caught"; POSSIBLE_SAME_PHONE is only "Need a look". */
function att_refuse_(s, sid, code, detail, deviceId, geo, dist, fp) {
  att_logFlag_(s.session_id, sid, code, detail);
  try { att_saveBlocked_(s.session_id, sid, code, deviceId, geo, dist, fp, ""); } catch (e) { console.error("saveBlocked: " + e); }
  att_safeNotify_("flag", { session_id: s.session_id, student_id: sid, flags: [code], hard: code === "SAME_DEVICE_TWO_IDS", owner_name: s.owner_name || "" });
  return att_err_(code);
}

function att_changeDevice_(p) {
  var t = att_checkTicket_(p.ticket); if (!t) return att_err_("TICKET_EXPIRED");
  var sid = String(p.student_id || "").trim(), secret = String(p.new_secret || "");
  if (!ATT_C.ID_REGEX.test(sid)) return att_err_("BAD_ID");
  if (secret.length < 8) return att_err_("BAD_REQUEST", "Missing device secret");
  var hash = att_sha256Hex_(secret), fp = String(p.fp || ""), nowIso = att_iso_();
  var ses = att_getSession_(t.s), owner = att_ownerOf_(ses), ownerName = (ses && ses.owner_name) || (owner === ATT_C.ADMIN_ID ? ATT_C.ADMIN_NAME : "");   // the request is owned by whoever owns the session the student scanned
  var res = att_withLock_(function () {
    var st = att_rows_("AttStudents").filter(function (x) { return x.student_id === sid; })[0];
    if (!st) return att_err_("UNKNOWN_STUDENT");
    var devs = att_rows_("AttDevices");
    var active = devs.filter(function (d) { return d.student_id === sid && d.status === "active"; })[0];
    if (devs.some(function (d) { return d.secret_hash === hash && d.status === "active" && d.student_id !== sid; })) return att_err_("DEVICE_BOUND_OTHER_ID");
    if (active && active.secret_hash === hash) return att_err_("DEVICE_ALREADY_ACTIVE");
    var reqs = att_rows_("AttRequests");
    var pend = reqs.filter(function (r) { return r.student_id === sid && r.status === "pending"; })[0];
    if (pend) {
      // Goes to the teacher whose session the student scanned MOST RECENTLY (plan decision 2): a request left with an absent teacher is re-routed.
      if (pend.session_id !== t.s || att_ownerOf_(pend) !== owner) att_update_("AttRequests", pend._row, { session_id: t.s, owner_user_id: owner });
      return att_ok_({ status: "pending", req_id: pend.req_id });
    }
    var rid = "R-" + Utilities.getUuid().replace(/-/g, "").slice(0, 10);
    var match = !!(active && active.fp_hash && active.fp_hash === fp);
    att_append_("AttRequests", { req_id: rid, student_id: sid, new_device_id: "D-" + hash.slice(0, 16), new_secret_hash: hash, new_fp_hash: fp,
      fp_match: match ? "true" : "false", status: "pending", created_at: nowIso, decided_at: "", session_id: t.s, owner_user_id: owner });
    return att_ok_({ status: "pending", req_id: rid, _new: true, _match: match });
  });
  if (res.ok && res._new) { att_safeNotify_("device_request", { req_id: res.req_id, student_id: sid, fp_match: res._match, session_id: t.s, owner_name: ownerName }); }
  if (res.ok) { delete res._new; delete res._match; }
  return res;
}

function att_status_(p) {
  var s = att_getSession_(p.session_id); if (!s) return att_err_("NO_SESSION");
  var now = Date.now();
  return att_ok_({ close_utc: s.close_utc, server_utc: att_iso_(new Date(now)), status: att_isOpen_(s, now) ? "open" : "closed" });
}

/* ───────── admin actions ───────── */
function att_startSession_(p, u) {
  u = u || att_adminUser_();
  var room = null;
  if (p.room_id) {
    room = att_getRoom_(p.room_id); if (!room) return att_err_("NO_ROOM");
    if (!att_canSee_(u, room.owner_user_id)) return att_unauthorized_();   // rooms are private per teacher (plan decision 3)
  }
  var course = String(p.course || "").slice(0, 100), roomId = room ? room.room_id : "";
  var start = new Date(), close = new Date(start.getTime() + ATT_C.SESSION_MIN * 60000);
  var sid = "S-" + start.getTime().toString(36).toUpperCase() + Utilities.getUuid().slice(0, 4).toUpperCase();
  var s = { session_id: sid, course: course, room_id: roomId, start_utc: att_iso_(start), close_utc: att_iso_(close),
    status: "open", hall_lat: room ? room.lat : "", hall_lng: room ? room.lng : "", owner_user_id: u.user_id, owner_name: u.name };
  var existing = null;
  att_withLock_(function () {
    // A double tap or a client retry within 20 s must not create a second session. The twin must be THIS owner's: two teachers can run the same course at once.
    existing = att_rows_("AttSessions").filter(function (r) {
      return r.status === "open" && r.course === course && r.room_id === roomId && att_ownerOf_(r) === u.user_id && start.getTime() - Date.parse(r.start_utc) < ATT_C.DUP_START_MS;
    }).pop() || null;
    if (!existing) att_append_("AttSessions", s);
    return true;
  });
  if (existing) {
    return att_ok_({ session_id: existing.session_id, session_key: att_sessionKey_(existing.session_id), start_utc: existing.start_utc, close_utc: existing.close_utc });
  }
  s.hall_lat = att_num_(s.hall_lat); s.hall_lng = att_num_(s.hall_lng); att_cput_("att:s:" + sid, s);
  att_safeNotify_("session_start", { session_id: sid, course: s.course, room: room ? room.name : "", start_utc: s.start_utc, close_utc: s.close_utc, owner_name: u.name });
  return att_ok_({ session_id: sid, session_key: att_sessionKey_(sid), start_utc: s.start_utc, close_utc: s.close_utc });
}

/** ownerId = count only that owner's pending device requests; null = all (admin). */
function att_counts_(sessionId, ownerId) {
  var rows = att_rows_("AttCheckins").filter(function (r) { return r.session_id === sessionId; });
  var pending = att_rows_("AttRequests").filter(function (r) { return r.status === "pending" && (ownerId == null || att_ownerOf_(r) === ownerId); }).length;
  var rejected = rows.filter(att_isRejected_).length, absent = rows.filter(att_isAbsent_).length;
  return { rows: rows, present: rows.length - absent, rejected: rejected, blocked: rows.filter(att_isBlockedOpen_).length,
    flagged: rows.filter(att_isFlaggedRow_).length, pending: pending };
}

function att_closeSession_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, p.session_id); if (sc.err) return sc.err;
  var s = sc.s;
  if (s.status !== "closed") {
    var row = att_rows_("AttSessions").filter(function (x) { return x.session_id === s.session_id; })[0];
    var nowIso = att_iso_(new Date(Math.min(Date.now(), att_endMs_(s))));   // ended by hand after the time ran out: the close time stays the real one
    att_withLock_(function () { att_update_("AttSessions", row._row, { status: "closed", close_utc: nowIso }); return true; });
    s.status = "closed"; s.close_utc = nowIso; att_cput_("att:s:" + s.session_id, s);
  }
  var c = att_counts_(s.session_id, att_ownerOf_(s)), summary = { present: c.present, rejected: c.rejected, flagged: c.flagged, pending: c.pending };
  att_safeNotify_("session_close", { session_id: s.session_id, course: s.course, summary: summary, owner_name: s.owner_name || "" });
  return att_ok_({ summary: summary });
}

/** att_extend_session {session_id}: "+2 minutes". The owner (or the admin) pushes the close time back by EXTEND_SEC, counted from the
 *  current close time, or from now when the time has just run out (still inside the late grace). Never past SESSION_MAX_MIN after the
 *  start, never for a session the teacher ended. Students who scan after this get the new close time; a page that was already open
 *  asks att_status when its own countdown ends and tells the student to scan again. */
function att_extendSession_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, p.session_id); if (sc.err) return sc.err;
  var id = sc.s.session_id, out = null;
  var res = att_withLock_(function () {
    var row = att_rows_("AttSessions").filter(function (x) { return x.session_id === id; })[0];
    if (!row) return att_err_("NO_SESSION");
    var now = Date.now(), end = att_endMs_(row), max = Date.parse(row.start_utc) + ATT_C.SESSION_MAX_MIN * 60000;
    if (row.status !== "open" || now > end + ATT_C.LATE_GRACE_SEC * 1000) return att_err_("SESSION_CLOSED", "This attendance has already ended");
    if (end >= max) return att_err_("MAX_REACHED", "Attendance cannot stay open longer than " + ATT_C.SESSION_MAX_MIN + " minutes");
    var close = att_iso_(new Date(Math.min(Math.max(end, now) + ATT_C.EXTEND_SEC * 1000, max)));
    att_update_("AttSessions", row._row, { close_utc: close });
    out = att_clean_(row); out.close_utc = close; out.hall_lat = att_num_(out.hall_lat); out.hall_lng = att_num_(out.hall_lng);
    return att_ok_({ close_utc: close, server_utc: att_iso_(), can_extend: Date.parse(close) < max });
  });
  if (res.ok && out) att_cput_("att:s:" + id, out);
  return res;
}

/** Admin activity feed for one session, newest first: registrations (yellow), check-ins (green), attempted cheating (red).
 *  Cheating events are masked HERE: only {l: first letter of the name, d: last 2 digits of the ID} ever leave the server. */
function att_feed_(sessionId, u) {
  var s = sessionId ? att_getSession_(sessionId) : null; if (!s) return [];
  var scoped = !!u && u.role !== "admin";
  var names = {}; att_rows_("AttStudents").forEach(function (x) { names[x.student_id] = x; });
  var ev = [], here = {};
  att_rows_("AttCheckins").forEach(function (r) {
    if (r.session_id !== sessionId || att_isAbsent_(r)) return;
    here[r.student_id] = 1;
    ev.push({ t: r.server_utc, k: "att", n: (names[r.student_id] || {}).name || "", id: r.student_id });
  });
  Object.keys(names).forEach(function (id) {
    var x = names[id];
    if (!x.created_at || x.created_at < s.start_utc) return;
    // Registrations are not tied to a session in the sheet, so only the ones that also checked in HERE are shown, for teachers AND the
    // admin (2026-11-19, D25): a projector left open used to count every sign-up made anywhere later that day as "New sign-ups".
    if (!here[id]) return;
    ev.push({ t: x.created_at, k: "reg", n: x.name, id: id });
  });
  att_rows_("AttFlagLog").forEach(function (r) {
    if (r.session_id !== sessionId || !att_has_(ATT_CHEAT_CODES_, r.code)) return;   // D28: only sure cheating; everything else is "Need a look" or a log line   // log lines, not incidents   // GEO_UPGRADED is a log line, not an incident
    var m = /owner=(\d+)/.exec(r.detail || ""), who = m ? m[1] : r.student_id, nm = (names[who] || {}).name || "";
    if (!nm) { var n2 = /;n=(.)/.exec(r.detail || ""); nm = n2 ? n2[1] : ""; }
    ev.push({ t: r.ts_utc, k: "bad", l: nm ? nm.charAt(0).toUpperCase() : "?", d: String(who).slice(-2) });
  });
  ev.sort(function (a, b) { return a.t < b.t ? 1 : a.t > b.t ? -1 : 0; });
  return ev.slice(0, 80);
}

function att_live_(p, u) {
  u = u || att_adminUser_();
  var sid = String(p.session_id || ""), s0 = sid ? att_getSession_(sid) : null;
  if (s0 && !att_canSee_(u, s0.owner_user_id)) return att_unauthorized_();
  var admin = u.role === "admin";
  var c = att_counts_(sid, admin ? null : u.user_id);
  var active = {}; att_rows_("AttStudents").forEach(function (x) { if (x.status === "active") active[x.student_id] = 1; });
  var registered;
  if (admin) registered = Object.keys(active).length;
  else {   // a teacher's "registered" = active students who have checked in to any of THEIR sessions
    var mine = att_ownedSessionIds_(u.user_id), seen = {};
    att_rows_("AttCheckins").forEach(function (r) { if (mine[r.session_id] && active[r.student_id]) seen[r.student_id] = 1; });
    registered = Object.keys(seen).length;
  }
  var recent = c.rows.slice(-10).reverse().map(function (r) { return { student_id: r.student_id, server_utc: r.server_utc, status: r.status }; });
  return att_ok_({ registered: registered, present: c.present, rejected: c.rejected, blocked: c.blocked, flagged: c.flagged, pending: c.pending, recent: recent, feed: att_feed_(sid, u) });
}

function att_rooms_(p, u) {
  var owner = att_effOwner_(p, u || att_adminUser_());
  return att_ok_({ rooms: att_rows_("AttRooms").filter(function (r) { return owner == null || att_ownerOf_(r) === owner; }).map(function (r) {
    return { room_id: r.room_id, name: r.name, lat: att_num_(r.lat), lng: att_num_(r.lng), samples: att_num_(r.samples), calibrated_at: r.calibrated_at, owner_user_id: att_ownerOf_(r) };
  }) });
}

/** Pure: accuracy-weighted (1/acc) mean of samples. Returns {lat,lng,n} or null. */
function att_average_(samples) {
  var sw = 0, la = 0, lo = 0, n = 0;
  (samples || []).forEach(function (x) {
    var lat = Number(x && x.lat), lng = Number(x && x.lng), acc = Number(x && x.acc);
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    var w = 1 / Math.max(isFinite(acc) && acc > 0 ? acc : 100, 1);
    sw += w; la += lat * w; lo += lng * w; n++;
  });
  return n ? { lat: la / sw, lng: lo / sw, n: n } : null;
}

function att_calibrateRoom_(p, u) {
  u = u || att_adminUser_();
  var name = String(p.name || "").trim().slice(0, 60); if (!name) return att_err_("BAD_REQUEST", "Room name required");
  var avg = att_average_(p.samples); if (!avg) return att_err_("BAD_REQUEST", "No valid samples");
  var room = null;
  var res = att_withLock_(function () {
    // a room name is unique PER OWNER: two teachers may each have a "Hall 1"
    var ex = att_rows_("AttRooms").filter(function (r) { return r.name === name && att_ownerOf_(r) === u.user_id; })[0], nowIso = att_iso_();
    if (ex) { att_update_("AttRooms", ex._row, { lat: avg.lat, lng: avg.lng, samples: avg.n, calibrated_at: nowIso }); room = { room_id: ex.room_id }; }
    else { room = { room_id: "RM-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8) }; att_append_("AttRooms", { room_id: room.room_id, name: name, lat: avg.lat, lng: avg.lng, samples: avg.n, calibrated_at: nowIso, owner_user_id: u.user_id }); }
    room.name = name; room.lat = avg.lat; room.lng = avg.lng; room.samples = avg.n; room.calibrated_at = nowIso; room.owner_user_id = u.user_id;
    return att_ok_({ room: room });
  });
  if (res.ok) att_cdel_("att:r:" + room.room_id);
  return res;
}

function att_requests_(p, u) {
  var owner = att_effOwner_(p, u || att_adminUser_());
  var rows = att_rows_("AttRequests").filter(function (r) { return owner == null || att_ownerOf_(r) === owner; }).reverse().map(function (r) {
    var o = att_clean_(r); delete o.new_secret_hash; o.fp_match = (o.fp_match === "true"); o.owner_user_id = att_ownerOf_(r); return o;
  });
  return att_ok_({ requests: rows });
}

/** Shared by the web action and the Telegram callback. */
function att_decide_(reqId, approve) {
  var res = att_withLock_(function () {
    var r = att_rows_("AttRequests").filter(function (x) { return x.req_id === reqId; })[0];
    if (!r) return att_err_("NO_REQUEST");
    if (r.status !== "pending") return att_err_("ALREADY_DECIDED");
    var nowIso = att_iso_(), drop = [];
    if (approve) {
      var devs = att_rows_("AttDevices");
      if (devs.some(function (d) { return d.secret_hash === r.new_secret_hash && d.status === "active" && d.student_id !== r.student_id; })) return att_err_("DEVICE_BOUND_OTHER_ID");
      devs.forEach(function (d) {
        if (d.student_id === r.student_id && d.status === "active" && d.secret_hash !== r.new_secret_hash) { att_update_("AttDevices", d._row, { status: "revoked" }); drop.push(d.secret_hash); }
      });
      var same = devs.filter(function (d) { return d.secret_hash === r.new_secret_hash && d.student_id === r.student_id; })[0];
      if (same) att_update_("AttDevices", same._row, { status: "active", bound_at: nowIso, fp_hash: r.new_fp_hash });
      else att_append_("AttDevices", { device_id: r.new_device_id, student_id: r.student_id, secret_hash: r.new_secret_hash, fp_hash: r.new_fp_hash, bound_at: nowIso, status: "active" });
      var st = att_rows_("AttStudents").filter(function (x) { return x.student_id === r.student_id; })[0];
      if (st) att_update_("AttStudents", st._row, { device_id: r.new_device_id });
      drop.push(r.new_secret_hash);
    }
    att_update_("AttRequests", r._row, { status: approve ? "approved" : "denied", decided_at: nowIso });
    drop.forEach(function (h) { att_cdel_("att:d:" + h); });
    return att_ok_({ student_id: r.student_id, status: approve ? "approved" : "denied" });
  });
  return res;
}
function att_decideRequest_(p, u) {
  u = u || att_adminUser_();
  var d = String(p.decision || ""); if (d !== "approve" && d !== "deny") return att_err_("BAD_REQUEST", "decision must be approve|deny");
  var id = String(p.req_id || ""), r0 = att_rows_("AttRequests").filter(function (x) { return x.req_id === id; })[0];
  if (r0 && !att_canSee_(u, att_ownerOf_(r0))) return att_unauthorized_();   // a teacher decides only requests routed to them; the admin decides any
  var r = att_decide_(id, d === "approve");
  return r.ok ? att_ok_({}) : r;
}
/** Interface for AttTelegram.gs (att_decideFromTelegram_ lives there and returns the verdict text).
 *  decision = "approve" | "deny". Returns {ok:true,...} or {ok:false,code}; double decisions -> ALREADY_DECIDED. */
function att_applyDecision_(reqId, decision) { return att_decide_(String(reqId || ""), decision === "approve"); }

function att_flagged_(p, u) {
  u = u || att_adminUser_();
  var sid = String(p.session_id || ""), s0 = sid ? att_getSession_(sid) : null;
  if (s0 && !att_canSee_(u, s0.owner_user_id)) return att_unauthorized_();
  var owner = att_effOwner_(p, u), vis = owner == null ? null : att_ownedSessionIds_(owner);
  var names = {}; att_rows_("AttStudents").forEach(function (s) { names[s.student_id] = s.name; });
  var rows = att_rows_("AttCheckins").filter(function (r) { return att_isFlaggedRow_(r) && (!sid || r.session_id === sid) && (!vis || vis[r.session_id]); })
    .reverse().map(function (r) { var o = att_clean_(r); o.name = names[r.student_id] || ""; return o; });
  return att_ok_({ rows: rows });
}

/** Roster: every student, the lectures (sessions) shown, and who checked in to which one and when.
 *  p.course (optional) filters sessions; p.limit = how many of the latest sessions (default 30, max 200).
 *  A TEACHER gets only the sessions they own, and as students only those who checked in to those sessions (plan §4.7);
 *  the admin gets everything (and may narrow with p.user_id).
 *  Returns {students:[{student_id,name}], sessions:[{session_id,course,room_id,start_utc,status}] oldest->newest,
 *           marks:[[session_id,student_id,server_utc,status]], courses:[...all distinct courses]} */
function att_roster_(p, u) {
  u = u || att_adminUser_();
  var owner = att_effOwner_(p, u);
  var limit = Math.min(Math.max(parseInt(p.limit, 10) || 30, 1), 200), course = String(p.course || "");
  var all = att_rows_("AttSessions").filter(function (x) { return owner == null || att_ownerOf_(x) === owner; }), seen = {}, courses = [];
  all.forEach(function (x) { if (x.course && !seen[x.course]) { seen[x.course] = 1; courses.push(x.course); } });
  courses.sort();
  var sessions = all.filter(function (x) { return !course || x.course === course; })
    .sort(function (a, b) { return Date.parse(a.start_utc) - Date.parse(b.start_utc); });
  var scopeIds = {}; sessions.forEach(function (x) { scopeIds[x.session_id] = 1; });   // every session of the (course) scope, not just the visible window
  sessions = sessions.slice(Math.max(0, sessions.length - limit));
  var inSet = {}; sessions.forEach(function (x) { inSet[x.session_id] = 1; });
  var checkins = att_rows_("AttCheckins");
  var marks = checkins.filter(function (r) { return inSet[r.session_id] && !att_isAbsent_(r); })
    .map(function (r) { return [r.session_id, r.student_id, r.server_utc, r.status]; });
  var rejected = checkins.filter(function (r) { return inSet[r.session_id] && att_isRejected_(r); })
    .map(function (r) { return [r.session_id, r.student_id, r.server_utc, r.review_note || ""]; });
  var blocked = checkins.filter(function (r) { return inSet[r.session_id] && att_isBlockedOpen_(r); })
    .map(function (r) { return [r.session_id, r.student_id, r.server_utc, r.flags || ""]; });
  var known = null;
  if (owner != null) { known = {}; checkins.forEach(function (r) { if (scopeIds[r.session_id]) known[r.student_id] = 1; }); }
  var students = att_rows_("AttStudents").filter(function (x) { return x.status === "active" && (known === null || known[x.student_id]); })
    .map(function (x) { return { student_id: x.student_id, name: x.name }; });
  return att_ok_({
    students: students,
    sessions: sessions.map(function (x) { return { session_id: x.session_id, course: x.course, room_id: x.room_id, start_utc: x.start_utc, status: x.status, owner_user_id: att_ownerOf_(x), owner_name: x.owner_name || "" }; }),
    marks: marks, rejected: rejected, blocked: blocked, courses: courses });
}

function att_csvCell_(v) {
  var s = String(v == null ? "" : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function att_export_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, String(p.session_id || "")); if (sc.err) return sc.err;
  var sid = sc.s.session_id;
  var names = {}; att_rows_("AttStudents").forEach(function (s) { names[s.student_id] = s.name; });
  var lines = [["student_id", "name", "server_utc", "status", "flags", "dist_m", "acc", "geo_reason", "review_status", "review_note", "attendance"].join(",")];
  att_rows_("AttCheckins").filter(function (r) { return r.session_id === sid; }).forEach(function (r) {
    lines.push([r.student_id, names[r.student_id] || "", r.server_utc, r.status, r.flags, r.dist_m, r.acc, r.geo_reason, r.review_status, r.review_note, att_isRejected_(r) ? "absent (rejected)" : att_isBlockedOpen_(r) ? "absent (phone did not match, waiting for review)" : "present"].map(att_csvCell_).join(","));
  });
  return att_ok_({ csv: lines.join("\r\n") });
}

/* ───────── session history, overview, review (plan §4.6) ───────── */
var ATT_GEO_FLAGS_ = ["GEO_DENIED", "GEO_UNAVAILABLE", "GEO_SKIPPED", "GEO_FAR", "GEO_WEAK"];

/** {present, rejected, flagged, unreviewed, geo:{GEO_*: n}} for a list of AttCheckins rows. present leaves out rejected check-ins (D20);
 *  flagged still counts them (it is what looked unusual); unreviewed = flagged (status review) with no review decision yet. */
function att_tally_(rows) {
  var t = att_newBucket_(); delete t.sessions;
  rows.forEach(function (r) {
    if (att_isRejected_(r)) t.rejected++; else if (att_isBlockedOpen_(r)) t.blocked++; else t.present++;
    if (att_isFlaggedRow_(r)) { t.flagged++; if (!r.review_status) t.unreviewed++; }
    String(r.flags || "").split(",").forEach(function (c) { if (c && att_has_(t.geo, c)) t.geo[c]++; });
  });
  return t;
}
function att_newBucket_() {
  var b = { sessions: 0, present: 0, rejected: 0, blocked: 0, flagged: 0, unreviewed: 0, geo: {} };
  ATT_GEO_FLAGS_.forEach(function (c) { b.geo[c] = 0; });
  return b;
}
function att_bucketAdd_(b, t) {
  b.sessions++; b.present += t.present; b.rejected += t.rejected; b.blocked += t.blocked; b.flagged += t.flagged; b.unreviewed += t.unreviewed;
  ATT_GEO_FLAGS_.forEach(function (c) { b.geo[c] += t.geo[c]; });
}
function att_groupBySession_(rows) {
  var m = {}; rows.forEach(function (r) { (m[r.session_id] = m[r.session_id] || []).push(r); }); return m;
}
/** p.from / p.to: ISO date ("2026-10-27") or date-time. A date-only `to` covers that whole UTC day. Days are UTC days. -> {from,to} ms (null = open) or {err}. */
function att_range_(p) {
  function one(v, endOfDay) {
    if (v === undefined || v === null || v === "") return null;
    var s = String(v).trim(), ms = Date.parse(s);
    if (!isFinite(ms)) return NaN;
    return (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(s)) ? ms + 86400000 - 1 : ms;
  }
  var f = one(p && p.from, false), t = one(p && p.to, true);
  if ((f !== null && isNaN(f)) || (t !== null && isNaN(t))) return { err: att_err_("BAD_REQUEST", "from/to must be ISO dates") };
  return { from: f, to: t };
}
function att_inRange_(s, rg) {
  var ms = Date.parse(s.start_utc);
  return !((rg.from !== null && ms < rg.from) || (rg.to !== null && ms > rg.to));
}
function att_sessKey_(s) { return s.start_utc + "|" + s.session_id; }

/** att_sessions {from?,to?,user_id?,course?,limit,cursor?}: newest first. A teacher is forced to their own sessions; the admin may filter by user_id. */
function att_sessionsList_(p, u) {
  u = u || att_adminUser_();
  var rg = att_range_(p); if (rg.err) return rg.err;
  var owner = att_effOwner_(p, u), course = String(p.course || ""), limit = Math.min(Math.max(parseInt(p.limit, 10) || 30, 1), 200);
  var list = att_rows_("AttSessions").filter(function (s) { return (owner == null || att_ownerOf_(s) === owner) && (!course || s.course === course) && att_inRange_(s, rg); });
  list.sort(function (a, b) { var x = att_sessKey_(a), y = att_sessKey_(b); return x < y ? 1 : x > y ? -1 : 0; });
  var cur = String(p.cursor || "");
  if (cur) list = list.filter(function (s) { return att_sessKey_(s) < cur; });   // keyset paging: stable while new sessions are being added
  var page = list.slice(0, limit), more = list.length > limit;
  var by = att_groupBySession_(att_rows_("AttCheckins")), names = att_userNames_(), rooms = {};
  att_rows_("AttRooms").forEach(function (r) { rooms[r.room_id] = r.name; });
  return att_ok_({
    sessions: page.map(function (s) {
      var t = att_tally_(by[s.session_id] || []), o = att_ownerOf_(s);
      return { session_id: s.session_id, course: s.course, room_id: s.room_id, room_name: rooms[s.room_id] || "", start_utc: s.start_utc, close_utc: s.close_utc, status: s.status,
        owner_user_id: o, owner_name: names[o] || s.owner_name || "", present: t.present, rejected: t.rejected, blocked: t.blocked, flagged: t.flagged, unreviewed: t.unreviewed, geo: t.geo };
    }),
    next_cursor: more ? att_sessKey_(page[page.length - 1]) : null });
}

/** att_session_detail {session_id}: every check-in of one session with flags, distance, accuracy, geo_reason and review state. */
function att_sessionDetail_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, String(p.session_id || "")); if (sc.err) return sc.err;
  var s = sc.s, names = att_userNames_(), stu = {}, rooms = {};
  att_rows_("AttStudents").forEach(function (x) { stu[x.student_id] = x.name; });
  att_rows_("AttRooms").forEach(function (r) { rooms[r.room_id] = r.name; });
  var rows = att_rows_("AttCheckins").filter(function (r) { return r.session_id === s.session_id; });
  rows.sort(function (a, b) { return a.server_utc < b.server_utc ? -1 : a.server_utc > b.server_utc ? 1 : 0; });
  var o = att_ownerOf_(s), t = att_tally_(rows);
  return att_ok_({
    session: { session_id: s.session_id, course: s.course, room_id: s.room_id, room_name: rooms[s.room_id] || "", start_utc: s.start_utc, close_utc: s.close_utc, status: s.status,
      owner_user_id: o, owner_name: names[o] || s.owner_name || "" },
    summary: t,
    checkins: rows.map(function (r) {
      return { checkin_id: r.checkin_id, student_id: r.student_id, name: stu[r.student_id] || "", server_utc: r.server_utc, lat: att_num_(r.lat), lng: att_num_(r.lng), acc: att_num_(r.acc),
        dist_m: att_num_(r.dist_m), flags: r.flags, status: r.status, geo_reason: r.geo_reason, review_status: r.review_status, review_note: r.review_note,
        reviewed_by: r.reviewed_by, reviewed_by_name: r.reviewed_by ? (names[r.reviewed_by] || "") : "", reviewed_at: r.reviewed_at };
    }) });
}

/** att_review {checkin_id, decision:"accepted|rejected", note}: stores reviewer + time. Can be changed later (last decision wins). */
function att_review_(p, u) {
  u = u || att_adminUser_();
  var dec = String(p.decision || ""); if (dec !== "accepted" && dec !== "rejected") return att_err_("BAD_REQUEST", "decision must be accepted|rejected");
  var id = String(p.checkin_id || ""), note = String(p.note == null ? "" : p.note).replace(/\s+/g, " ").trim().slice(0, 500);
  return att_withLock_(function () {
    var r = att_rows_("AttCheckins").filter(function (x) { return x.checkin_id === id; })[0];
    if (!r) return att_err_("NO_CHECKIN");
    var s = att_getSession_(r.session_id);
    if (!att_canSee_(u, s ? s.owner_user_id : ATT_C.ADMIN_ID)) return att_unauthorized_();   // an orphan check-in (no session row) is admin-only
    var now = att_iso_();
    att_addTypedStudent_(r, dec);
    att_update_("AttCheckins", r._row, { review_status: dec, review_note: note, reviewed_by: u.user_id, reviewed_at: now });
    return att_ok_({ checkin_id: id, review_status: dec, review_note: note, reviewed_by: u.user_id, reviewed_by_name: u.name, reviewed_at: now });
  });
}

/** Accepting a blocked attempt for an ID that never registered (a sign-up from a phone bound to someone else) adds that student,
 *  with the name they typed and no phone, like a hand entry. Their own phone can still be signed up later. Call inside the lock. */
function att_addTypedStudent_(r, dec) {
  if (dec !== "accepted" || r.status !== "blocked" || att_studentExists_(r.student_id)) return;
  var m = /^Typed name: (.+)$/.exec(String(r.review_note || "")), name = m ? m[1].slice(0, ATT_C.NAME_MAX) : "";
  att_append_("AttStudents", { student_id: r.student_id, name: name, device_id: "", created_at: att_iso_(), status: "active" });
  att_cdel_("att:n:" + r.student_id);
}

/** att_review_bulk {session_id}: "Accept all" for one lecture. Accepts every flagged or blocked check-in of that lecture that has no
 *  decision yet (rows already decided are left as they are). For a lecture where the system misfired. */
function att_reviewBulk_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, String(p.session_id || "")); if (sc.err) return sc.err;
  var sid = sc.s.session_id, note = String(p.note == null ? "" : p.note).replace(/\s+/g, " ").trim().slice(0, 500) || "Accepted with Accept all";
  return att_withLock_(function () {
    var rows = att_rows_("AttCheckins").filter(function (r) { return r.session_id === sid && att_isFlaggedRow_(r) && !r.review_status; }), now = att_iso_();
    rows.forEach(function (r) {
      att_addTypedStudent_(r, "accepted");
      att_update_("AttCheckins", r._row, { review_status: "accepted", review_note: note, reviewed_by: u.user_id, reviewed_at: now });
    });
    return att_ok_({ accepted: rows.length });
  });
}

/* ───────── manual entry (2026-11-04, docs/attendance/decisions.md D9) ───────── */
var ATT_MANUAL_REASONS_ = { NO_PHONE: "No phone / phone not working", PAGE_ERROR: "Check-in page failed", OTHER: "Other" };
/** att_manual_checkin {session_id, student_id, reason: NO_PHONE|PAGE_ERROR|OTHER, note?, name?}: the instructor marks a student present
 *  by hand, from the dashboard. Any session the caller owns, open or already closed (it can be done after the lecture).
 *  Stored as a normal AttCheckins row (no new columns): device_id MANUAL, flags MANUAL, status ok, no location, and the review columns
 *  record who entered it, when and why. Already checked in -> nothing is written (status "already").
 *  A student who never registered needs a name: a student row WITHOUT a device is created, and their own phone can still be signed up
 *  later (att_signup_ binds the first phone to such a row). */
function att_manualCheckin_(p, u) {
  u = u || att_adminUser_();
  var sc = att_scopeSession_(u, String(p.session_id || "")); if (sc.err) return sc.err;
  var s = sc.s, sid = String(p.student_id || "").trim();
  if (!ATT_C.ID_REGEX.test(sid)) return att_err_("BAD_ID", "Enter a valid student ID (4-12 digits)");
  var reason = String(p.reason || "").trim().toUpperCase();
  if (!att_has_(ATT_MANUAL_REASONS_, reason)) return att_err_("BAD_REQUEST", "reason must be NO_PHONE|PAGE_ERROR|OTHER");
  var note = String(p.note == null ? "" : p.note).replace(/\s+/g, " ").trim().slice(0, 300);
  if (reason === "OTHER" && !note) return att_err_("NOTE_REQUIRED", "Write the reason");
  var name = String(p.name == null ? "" : p.name).replace(/\s+/g, " ").trim().slice(0, ATT_C.NAME_MAX);
  var res = att_withLock_(function () {
    var cur = att_rows_("AttCheckins").filter(function (r) { return r.session_id === s.session_id && r.student_id === sid; })[0];
    if (cur && att_isAbsent_(cur)) {
      var what = att_isRejected_(cur) ? "rejected" : "blocked: phone did not match";
      var when = att_iso_(), was = cur.review_note ? " (was " + what + ": " + cur.review_note + ")" : " (was " + what + ")";
      att_update_("AttCheckins", cur._row, { review_status: "accepted", reviewed_by: u.user_id, reviewed_at: when,
        review_note: ("Manual entry: " + ATT_MANUAL_REASONS_[reason] + (note ? " - " + note : "") + was).slice(0, 500) });
      return att_ok_({ status: "recorded", server_utc: cur.server_utc, name: att_studentName_(sid), overrode_reject: true });
    }
    if (cur) return att_ok_({ status: "already", server_utc: cur.server_utc, manual: cur.device_id === "MANUAL", name: att_studentName_(sid) });
    var st = att_rows_("AttStudents").filter(function (x) { return x.student_id === sid; })[0], created = false, nowIso = att_iso_();
    if (!st) {
      if (name.length < 2) return att_err_("NAME_REQUIRED", "This ID is not registered yet: type the student's name");
      att_append_("AttStudents", { student_id: sid, name: name, device_id: "", created_at: nowIso, status: "active" });
      created = true;
    }
    att_append_("AttCheckins", { checkin_id: Utilities.getUuid(), session_id: s.session_id, student_id: sid, device_id: "MANUAL", server_utc: nowIso,
      lat: "", lng: "", acc: "", dist_m: "", fp_hash: "", flags: "MANUAL", status: "ok", geo_reason: "",
      review_status: "accepted", review_note: "Manual entry: " + ATT_MANUAL_REASONS_[reason] + (note ? " - " + note : ""), reviewed_by: u.user_id, reviewed_at: nowIso });
    return att_ok_({ status: "recorded", server_utc: nowIso, name: st ? (st.name || "") : name, new_student: created });
  });
  if (res.ok && res.new_student) att_cdel_("att:n:" + sid);
  return res;
}

/** att_overview {from?,to?} (admin): totals, per user and per UTC day: sessions, present, flagged, GEO_* counts, unreviewed. */
function att_overview_(p) {
  var rg = att_range_(p); if (rg.err) return rg.err;
  var names = att_userNames_(), status = {}; status[ATT_C.ADMIN_ID] = "active";
  att_rows_("AttUsers").forEach(function (r) { status[r.user_id] = r.status; });
  var by = att_groupBySession_(att_rows_("AttCheckins")), totals = att_newBucket_(), users = {}, days = {};
  Object.keys(names).forEach(function (id) { users[id] = att_newBucket_(); });   // every account is listed, even with 0 sessions
  att_rows_("AttSessions").forEach(function (s) {
    if (!att_inRange_(s, rg)) return;
    var t = att_tally_(by[s.session_id] || []), o = att_ownerOf_(s), d = String(s.start_utc).slice(0, 10);
    if (!users[o]) { users[o] = att_newBucket_(); names[o] = s.owner_name || o; }
    if (!days[d]) days[d] = att_newBucket_();
    att_bucketAdd_(totals, t); att_bucketAdd_(users[o], t); att_bucketAdd_(days[d], t);
  });
  var byUser = Object.keys(users).map(function (id) { var b = users[id]; b.user_id = id; b.name = names[id] || id; b.status = status[id] || "active"; return b; });
  byUser.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  var byDay = Object.keys(days).sort().reverse().map(function (d) { var b = days[d]; b.day = d; return b; });
  return att_ok_({ range: { from: p.from || null, to: p.to || null }, totals: totals, by_user: byUser, by_day: byDay });
}

/* ───────── phone records: check and repair (2026-11-18, decisions D23). Run from the editor. ───────── */
/** Read-only. Logs and returns what is wrong with the link between phones and student IDs:
 *  - devices whose device_id does not match their own fingerprint (a column of AttDevices was sorted or shifted by hand)
 *  - active devices whose owner differs from AttStudents (the student row says this device belongs to someone else)
 *  - IDs that look like they lost a leading zero (AttStudents holds "212345" while phones send "0212345")
 *  - ID cells the sheet turned into numbers (a column that is no longer plain text)
 *  - for the last few lectures: check-ins, and the refusals in the flag log by reason. */
/** Tabs whose header row is not exactly ATT_HEADERS (2026-11-19, D23): the code READS by header name but WRITES by column position,
 *  so an edited, moved or sorted header row makes every write land in the wrong column. [{tab, expected, found}] */
function att_headerProblems_(tabs) {
  var out = [];
  (tabs || Object.keys(ATT_HEADERS)).forEach(function (t) {
    var sh = att_ss_().getSheetByName(t); if (!sh) { out.push({ tab: t, expected: ATT_HEADERS[t].join(","), found: "(tab missing)" }); return; }
    var h = ATT_HEADERS[t], got = sh.getRange(1, 1, 1, h.length).getValues()[0].map(function (v) { return String(v == null ? "" : v).trim(); });
    if (got.join(",") !== h.join(",")) out.push({ tab: t, expected: h.join(","), found: got.join(",") });
  });
  return out;
}

function att_checkDevices() {
  var studs = att_rows_("AttStudents"), devs = att_rows_("AttDevices"), log = att_rows_("AttFlagLog"), sess = att_rows_("AttSessions"), chk = att_rows_("AttCheckins");
  var ownerByDev = {}; studs.forEach(function (x) { if (x.device_id) ownerByDev[x.device_id] = x.student_id; });
  var known = {}; studs.forEach(function (x) { known[x.student_id] = 1; });
  var out = { headers_changed: att_headerProblems_(), students: studs.length, devices: devs.length, active_devices: 0, device_id_vs_fingerprint: [], owner_mismatch: [], lost_leading_zero: [], numeric_id_cells: {}, lectures: [] };
  devs.forEach(function (d) {
    if (d.status === "active") out.active_devices++;
    if (d.secret_hash && d.device_id !== "D-" + String(d.secret_hash).slice(0, 16)) out.device_id_vs_fingerprint.push({ row: d._row, device_id: d.device_id, student_id: d.student_id });
    var o = ownerByDev["D-" + String(d.secret_hash).slice(0, 16)];
    if (d.status === "active" && o && o !== d.student_id) out.owner_mismatch.push({ row: d._row, device_says: d.student_id, students_tab_says: o });
  });
  var seen = {};
  log.forEach(function (l) {
    var typed = String(l.student_id || ""), m = /owner=(\d+)/.exec(l.detail || ""), owner = m ? m[1] : "";
    if (ATT_HARD_FLAGS_[l.code] && /^0\d/.test(typed) && (owner === typed.replace(/^0+/, "") || known[typed.replace(/^0+/, "")]) && !seen[typed]) { seen[typed] = 1; out.lost_leading_zero.push({ typed: typed, stored: typed.replace(/^0+/, "") }); }
  });
  ["AttStudents", "AttDevices", "AttCheckins", "AttFlagLog", "AttRequests"].forEach(function (tab) {
    var sh = att_sheet_(tab), n = sh.getLastRow(), col = ATT_HEADERS[tab].indexOf("student_id") + 1, k = 0;
    if (n >= 2) sh.getRange(2, col, n - 1, 1).getValues().forEach(function (v) { if (typeof v[0] === "number") k++; });
    out.numeric_id_cells[tab] = k;
  });
  sess.slice(-5).forEach(function (x) {
    var refusals = {}, people = {};
    log.forEach(function (l) { if (l.session_id === x.session_id && ATT_HARD_FLAGS_[l.code]) { refusals[l.code] = (refusals[l.code] || 0) + 1; people[l.student_id] = 1; } });
    out.lectures.push({ session_id: x.session_id, course: x.course, start_utc: x.start_utc, owner: x.owner_name || att_ownerOf_(x),
      checkins: chk.filter(function (r) { return r.session_id === x.session_id; }).length, refusals: refusals, refused_students: Object.keys(people).length });
  });
  out.owner_mismatch_note = "since D28 a browser key belongs to whoever used it last, so owner_mismatch is normal and not counted as damage";
  var verdict = out.headers_changed.length ? "COLUMN HEADERS CHANGED in " + out.headers_changed.map(function (x) { return x.tab; }).join(", ") +
      ": put row 1 of each back exactly as 'expected' below (do not move data), then run att_checkDevices() again. The repairs refuse to run until then."
    : out.device_id_vs_fingerprint.length ? "PHONE RECORDS DAMAGED (run att_repairDevices() to see the repair, att_repairDevices(true) to apply it)"
    : out.lost_leading_zero.length ? "IDS LOST THEIR LEADING ZERO (run att_repairLeadingZeros() to see the repair)" : "phone records look consistent";
  out.verdict = verdict;
  Logger.log(verdict + "\n" + JSON.stringify(out, null, 1));
  return out;
}

/** Rebuilds the owner of every device from its fingerprint: device_id = "D-" + the first 16 characters of secret_hash (that is how
 *  sign-up creates it), and student_id = the student whose AttStudents row names that device. Rows the students tab does not name
 *  (old phones replaced by a phone change) are left alone. att_repairDevices() only reports; att_repairDevices(true) writes. */
function att_repairDevices(apply) {
  var hp = att_headerProblems_(["AttStudents", "AttDevices"]);
  if (hp.length) { Logger.log("REFUSED: column headers changed in " + hp.map(function (x) { return x.tab; }).join(", ") + ". Run att_checkDevices() and fix the headers first. " + JSON.stringify(hp, null, 1)); return { applied: false, refused: true, headers_changed: hp, fixes: [] }; }
  var studs = att_rows_("AttStudents"), devs = att_rows_("AttDevices"), ownerByDev = {}, fixes = [];
  studs.forEach(function (x) { if (x.device_id) ownerByDev[x.device_id] = x.student_id; });
  devs.forEach(function (d) {
    if (!d.secret_hash) return;
    var id = "D-" + String(d.secret_hash).slice(0, 16), upd = {};
    if (d.device_id !== id) upd.device_id = id;   // D28: the owner is whoever used the key last, so only the id column is repaired
    if (Object.keys(upd).length) fixes.push({ row: d._row, was: { device_id: d.device_id, student_id: d.student_id }, set: upd, hash: d.secret_hash });
  });
  if (apply && fixes.length) {
    att_withLock_(function () { fixes.forEach(function (f) { att_update_("AttDevices", f.row, f.set); att_cdel_("att:d:" + f.hash); }); return true; });
  }
  var msg = (apply ? "Repaired " : "Would repair ") + fixes.length + " device row(s)" + (apply ? "." : ". Run att_repairDevices(true) to apply (take a copy of the sheet first: att_backupNow()).");
  Logger.log(msg + "\n" + JSON.stringify(fixes.slice(0, 80), null, 1));
  return { applied: !!apply, fixes: fixes };
}

/** IDs stored without their leading zero (seen in the flag log: phones sent "0212345", the sheet holds "212345"): renames the stored ID
 *  everywhere (AttStudents, AttDevices, AttCheckins, AttRequests) and makes the ID columns plain text again. Only reports unless apply. */
function att_repairLeadingZeros(apply) {
  var hp = att_headerProblems_(["AttStudents", "AttDevices", "AttCheckins", "AttRequests"]);
  if (hp.length) { Logger.log("REFUSED: column headers changed in " + hp.map(function (x) { return x.tab; }).join(", ") + ". Run att_checkDevices() and fix the headers first."); return { applied: false, refused: true, headers_changed: hp, ids: [], changes: [] }; }
  var found = att_checkDevices().lost_leading_zero, map = {};
  found.forEach(function (x) { map[x.stored] = x.typed; });
  var changes = [];
  ["AttStudents", "AttDevices", "AttCheckins", "AttRequests"].forEach(function (tab) {
    att_rows_(tab).forEach(function (r) { if (map[r.student_id]) changes.push({ tab: tab, row: r._row, from: r.student_id, to: map[r.student_id] }); });
  });
  if (apply) {
    att_ensureTabs_();   // ID columns back to plain text first, so the zero is kept
    att_withLock_(function () { changes.forEach(function (c) { att_update_(c.tab, c.row, { student_id: c.to }); att_cdel_("att:n:" + c.from); att_cdel_("att:n:" + c.to); }); return true; });
  }
  Logger.log((apply ? "Renamed " : "Would rename ") + changes.length + " cell(s) for " + found.length + " ID(s)" + (apply ? "." : ". Run att_repairLeadingZeros(true) to apply.") + "\n" + JSON.stringify(changes.slice(0, 80), null, 1));
  return { applied: !!apply, ids: found, changes: changes };
}

/** Renames student IDs everywhere they appear (AttStudents, AttDevices, AttCheckins, AttRequests, AttFlagLog), for IDs the sheet
 *  stored wrongly (D26). map = {"600925004": "0600925004", ...}. Refuses an ID that already exists under the new name, and refuses
 *  while the header rows are changed. Only reports unless apply is true. */
function att_renameStudents(map, apply) {
  map = map || {};
  var tabs = ["AttStudents", "AttDevices", "AttCheckins", "AttRequests", "AttFlagLog"], hp = att_headerProblems_(tabs);
  if (hp.length) { Logger.log("REFUSED: column headers changed in " + hp.map(function (x) { return x.tab; }).join(", ")); return { applied: false, refused: true, headers_changed: hp, changes: [] }; }
  var have = {}; att_rows_("AttStudents").forEach(function (x) { have[x.student_id] = 1; });
  var bad = Object.keys(map).filter(function (k) { return !ATT_C.ID_REGEX.test(String(map[k])) || (have[map[k]] && map[k] !== k); });
  if (bad.length) { Logger.log("REFUSED: these new IDs are invalid or already taken: " + bad.map(function (k) { return k + " -> " + map[k]; }).join(", ")); return { applied: false, refused: true, bad: bad, changes: [] }; }
  var changes = [];
  tabs.forEach(function (tab) { att_rows_(tab).forEach(function (r) { if (att_has_(map, r.student_id)) changes.push({ tab: tab, row: r._row, from: r.student_id, to: map[r.student_id] }); }); });
  if (apply && changes.length) {
    att_withLock_(function () { changes.forEach(function (c) { att_update_(c.tab, c.row, { student_id: c.to }); att_cdel_("att:n:" + c.from); att_cdel_("att:n:" + c.to); }); return true; });
    att_rows_("AttDevices").forEach(function (d) { if (d.secret_hash) att_cdel_("att:d:" + d.secret_hash); });
  }
  Logger.log((apply ? "Renamed " : "Would rename ") + Object.keys(map).length + " ID(s) in " + changes.length + " cell(s)" + (apply ? "." : ". Run again with true to apply.") + "\n" +
    Object.keys(map).map(function (k) { return k + " -> " + map[k]; }).join("\n"));
  return { applied: !!apply, map: map, changes: changes };
}
/** The likely repair for the 18 Nov lecture (D26): every student created on `day` (Cairo date, "2026-11-18") whose ID has `digits`
 *  digits gets a leading 0 back. CONFIRM the real IDs first (ask the students or the faculty list). Only reports unless apply. */
function att_addLeadingZero(day, digits, apply) {
  var map = {}, d = String(day || ""), n = Number(digits) || 9;
  att_rows_("AttStudents").forEach(function (x) {
    var created = Date.parse(x.created_at), cairo = isFinite(created) ? Utilities.formatDate(new Date(created), "Africa/Cairo", "yyyy-MM-dd") : "";
    if (cairo === d && new RegExp("^[1-9]\\d{" + (n - 1) + "}$").test(x.student_id)) map[x.student_id] = "0" + x.student_id;
  });
  return att_renameStudents(map, apply);
}

/* ── Editor buttons (the Run button cannot pass arguments). They act on the MOST RECENT lecture that has refusals in the flag log,
 *    and log which lecture that is before doing anything: run them right after a misfired lecture, not weeks later. ── */
/** The lecture behind them: {session_id, course, start_utc, owner_name, day (Cairo date)} or null. */
function att_latestRefusedLecture_() {
  var last = null; att_rows_("AttFlagLog").forEach(function (l) { if (ATT_HARD_FLAGS_[l.code]) last = l.session_id; });
  var s = last ? att_rows_("AttSessions").filter(function (x) { return x.session_id === last; })[0] : null;
  if (!s) return null;
  return { session_id: s.session_id, course: s.course, start_utc: s.start_utc, owner_name: s.owner_name || "", day: Utilities.formatDate(new Date(Date.parse(s.start_utc)), "Africa/Cairo", "yyyy-MM-dd") };
}
/** Recovers the refusals of the latest such lecture into Needs review AND accepts them (a lecture where the system misfired, D26).
 *  Each student counts as present in that lecture; the review note says why. Safe to run twice (nothing is added the second time). */
function att_recoverAndAcceptLatest() {
  var L = att_latestRefusedLecture_();
  if (!L) { Logger.log("No lecture with refusals."); return null; }
  var rec = att_recoverRefused(L.session_id, true);
  var acc = att_reviewBulk_({ session_id: L.session_id, note: "Accepted: refused by a system fault (IDs stored as numbers, D26), recovered from the flag log" }, att_adminUser_());
  Logger.log("Lecture: " + L.course + " · " + L.owner_name + " · " + L.start_utc + " (" + L.session_id + ")\nRecovered " + rec.students.length + " student(s); accepted " + (acc.ok ? acc.accepted : "0 (" + acc.code + ")") + ".");
  return { lecture: L, recovered: rec.students.length, accepted: acc.ok ? acc.accepted : 0 };
}
/** Preview: which IDs created on that lecture's day (9 digits, no leading 0) would get their 0 back. Writes nothing. */
function att_addLeadingZeroPreview() { var L = att_latestRefusedLecture_(); if (!L) { Logger.log("No lecture with refusals."); return null; } Logger.log("Lecture day " + L.day + " (" + L.course + ")"); return att_addLeadingZero(L.day, 9, false); }
/** Apply the same. Only after the real IDs were confirmed to start with 0. */
function att_addLeadingZeroApply() { var L = att_latestRefusedLecture_(); if (!L) { Logger.log("No lecture with refusals."); return null; } Logger.log("Lecture day " + L.day + " (" + L.course + ")"); return att_addLeadingZero(L.day, 9, true); }

/** Turns the refusals of one lecture (flag log only, from before D22) into blocked check-ins in Needs review, so the teacher can
 *  Accept them (one by one, or Accept all) instead of entering every student by hand. One row per student who has none yet.
 *  sessionId: the lecture; leave it out for the most recent lecture that has refusals. Only reports unless apply is true. */
function att_recoverRefused(sessionId, apply) {
  var log = att_rows_("AttFlagLog"), sess = att_rows_("AttSessions");
  if (!sessionId) {
    var last = null; log.forEach(function (l) { if (ATT_HARD_FLAGS_[l.code]) last = l.session_id; });
    sessionId = last;
  }
  var s = sess.filter(function (x) { return x.session_id === sessionId; })[0];
  if (!s) { Logger.log("No lecture with refusals found" + (sessionId ? " for " + sessionId : "")); return { applied: false, students: [] }; }
  var have = {}; att_rows_("AttCheckins").forEach(function (r) { if (r.session_id === sessionId) have[r.student_id] = 1; });
  var todo = {}, list = [];
  log.forEach(function (l) {
    if (l.session_id !== sessionId || !ATT_HARD_FLAGS_[l.code] || have[l.student_id] || todo[l.student_id] || !ATT_C.ID_REGEX.test(String(l.student_id || ""))) return;
    todo[l.student_id] = 1; list.push({ student_id: l.student_id, code: l.code, at: l.ts_utc });
  });
  if (apply && list.length) {
    att_withLock_(function () {
      list.forEach(function (x) {
        att_append_("AttCheckins", { checkin_id: Utilities.getUuid(), session_id: sessionId, student_id: x.student_id, device_id: "UNKNOWN", server_utc: x.at,
          lat: "", lng: "", acc: "", dist_m: "", fp_hash: "", flags: x.code, status: "blocked", geo_reason: "",
          review_status: "", review_note: "Recovered from the flag log", reviewed_by: "", reviewed_at: "" });
      });
      return true;
    });
  }
  Logger.log((apply ? "Recovered " : "Would recover ") + list.length + " student(s) of " + (s.course || "") + " " + s.start_utc + " (" + sessionId + ")" +
    (apply ? ". They are in Needs review: Accept them, or use Accept all." : ". Run att_recoverRefused(\"" + sessionId + "\", true) to apply."));
  return { applied: !!apply, session_id: sessionId, students: list };
}

/* ───────── nightly backup (2026-11-16, decisions D18) ───────── */
var ATT_BACKUP_FOLDER_ = "Attendance backups", ATT_BACKUP_PREFIX_ = "Attendance backup ", ATT_BACKUP_KEEP_ = 14;
/** Copies the attendance spreadsheet into the Drive folder "Attendance backups" (made on first use) as "Attendance backup 2026-11-16 0300",
 *  then moves all but the newest ATT_BACKUP_KEEP_ copies to the bin. Run by the daily trigger; safe to run by hand at any time. */
function att_backupNow() {
  var id = PropertiesService.getScriptProperties().getProperty("ATT_SHEET_ID") || ATT_DEFAULT_SHEET_ID;
  var it = DriveApp.getFoldersByName(ATT_BACKUP_FOLDER_), folder = it.hasNext() ? it.next() : DriveApp.createFolder(ATT_BACKUP_FOLDER_);
  var name = ATT_BACKUP_PREFIX_ + Utilities.formatDate(new Date(), "Africa/Cairo", "yyyy-MM-dd HHmm");
  DriveApp.getFileById(id).makeCopy(name, folder);
  var old = [], files = folder.getFiles();
  while (files.hasNext()) { var f = files.next(); if (String(f.getName()).indexOf(ATT_BACKUP_PREFIX_) === 0) old.push(f); }
  old.sort(function (a, b) { return a.getName() < b.getName() ? 1 : a.getName() > b.getName() ? -1 : 0; });   // newest first (the name carries the date)
  var removed = 0;
  for (var i = ATT_BACKUP_KEEP_; i < old.length; i++) { old[i].setTrashed(true); removed++; }
  var msg = "Backup saved: " + name + " (kept " + Math.min(old.length, ATT_BACKUP_KEEP_) + ", binned " + removed + ")";
  console.log(msg); return msg;
}
/** Run ONCE from the editor (asks for Drive access): a backup every night at about 03:00 Cairo time, and one right now as a check. */
function att_installBackup() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "att_backupNow") { ScriptApp.deleteTrigger(t); removed++; } });
  ScriptApp.newTrigger("att_backupNow").timeBased().atHour(3).everyDays(1).inTimezone("Africa/Cairo").create();
  return "Nightly backup installed (replaced " + removed + "). " + att_backupNow();
}

/* ═════════ tests (run from the editor) ═════════ */
function att_selfTest() {
  var out = [], allOk = true;
  function chk(name, got, want) { var ok = (got === want); if (!ok) allOk = false; out.push((ok ? "PASS " : "FAIL ") + name + (ok ? "" : "  got=" + got + " want=" + want)); }
  var M = "MASTER1", sk = att_sessionKey_("S-TEST", M);
  chk("sessionKey vector", sk, "30720e548ab67b904aaf2c32c6a98b7d7b4dcf1595213b25c93d1b1f5caa0eba");
  chk("token vector", att_token_(sk, "S-TEST", 170000000), "a592d194c472b486");
  var tk = att_makeTicket_("S-TEST", "DEV1", 1700000090, M);
  chk("ticket sig vector", tk.split(".")[1], "41804657c2188b49246700f0");
  chk("ticket roundtrip", JSON.stringify(att_checkTicket_(tk, M, 1700000000)), JSON.stringify({ s: "S-TEST", d: "DEV1", e: 1700000090 }));
  chk("ticket expired", att_checkTicket_(tk, M, 1700000090), null);
  chk("ticket tampered", att_checkTicket_(tk.slice(0, -1) + (tk.slice(-1) === "0" ? "1" : "0"), M, 1700000000), null);
  var e = 1700000000, w = Math.floor(e / 10); // e%10 == 0 -> grace applies
  chk("token current window", att_tokenOk_(sk, "S-TEST", att_token_(sk, "S-TEST", w), e), true);
  chk("token previous in grace (t%10=0)", att_tokenOk_(sk, "S-TEST", att_token_(sk, "S-TEST", w - 1), e), true);
  chk("token previous in grace edge (t%10=2)", att_tokenOk_(sk, "S-TEST", att_token_(sk, "S-TEST", w - 1), e + 2), true);
  chk("token previous window still accepted late in the next one (t%10=9)", att_tokenOk_(sk, "S-TEST", att_token_(sk, "S-TEST", w - 1), e + 9), true);
  chk("token two windows old rejected", att_tokenOk_(sk, "S-TEST", att_token_(sk, "S-TEST", w - 2), e), false);
  chk("hex of signed bytes", att_hex_([-1, 0, 15, 127, -128]), "ff000f7f80");
  chk("haversine ~111.2km/deg", Math.round(att_haversine_(0, 0, 1, 0) / 1000), 111);
  var av = att_average_([{ lat: 30, lng: 31, acc: 10 }, { lat: 30.0003, lng: 31.0003, acc: 30 }]);
  chk("calibrate weights 1/acc", Math.round(av.lat * 1e6), Math.round((30 * 0.1 + 30.0003 * (1 / 30)) / (0.1 + 1 / 30) * 1e6));
  chk("csv injection guard", att_csvCell_("=1+1"), "'=1+1");
  chk("csv quoting", att_csvCell_('a,"b"'), '"a,""b"""');
  // multi-user accounts section - pure checks
  chk("password canon", att_pwCanon_(" abcde-fghjk "), "ABCDEFGHJK");
  chk("password hash vector", att_pwHash_("abcde-fghjk-lmnpq-rstuv", M), "9934611ad4750b316e07335598a2a5f21bd02e474a37fbbc352c85b09e584e75");
  var gp = att_genPassword_();
  chk("generated password shape", /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/.test(gp), true);
  var ut = att_userTokenMake_("U-1", "abcd1234", 1700000100, M);
  chk("user token roundtrip", JSON.stringify(att_userTokenCheck_(ut, M, 1700000000)), JSON.stringify({ u: "U-1", r: "teacher", e: 1700000100, v: "abcd1234" }));
  chk("user token expired", att_userTokenCheck_(ut, M, 1700000100), null);
  chk("user token wrong key", att_userTokenCheck_(ut, "OTHER", 1700000000), null);
  chk("user token tampered", att_userTokenCheck_(ut.slice(0, -1) + (ut.slice(-1) === "0" ? "1" : "0"), M, 1700000000), null);
  chk("geo reason TIMEOUT -> GEO_UNAVAILABLE", att_geoFlagForReason_("TIMEOUT"), "GEO_UNAVAILABLE");
  chk("geo reason USER_SKIPPED -> GEO_SKIPPED", att_geoFlagForReason_("USER_SKIPPED"), "GEO_SKIPPED");
  chk("geo reason missing -> GEO_DENIED", att_geoFlagForReason_(undefined), "GEO_DENIED");
  chk("normGeo bad coords -> denied", JSON.stringify(att_normGeo_({ lat: 200, lng: 1 })), JSON.stringify({ denied: true, reason: "PERMISSION_DENIED" }));
  chk("owner of a legacy row is ADMIN", att_ownerOf_({ owner_user_id: "" }), "ADMIN");
  chk("teacher cannot see another owner", att_canSee_({ user_id: "U-1", role: "teacher" }, "U-2"), false);
  chk("admin sees any owner", att_canSee_(att_adminUser_(), "U-2"), true);
  Logger.log(out.join("\n") + "\n=> " + (allOk ? "ALL PASS" : "SOME FAIL"));
  return allOk;
}

/** Scripted end-to-end run through att_dispatch_ against the configured sheet. Test rows use IDs 9999xxxx and course ATT-TEST; remove with att_cleanupTest(). */
function att_scriptedRun() {
  var A = att_adminToken_(), out = [], allOk = true;
  function chk(name, cond) { if (!cond) allOk = false; out.push((cond ? "PASS " : "FAIL ") + name); }
  function D(o) { return att_dispatch_(o); }
  var room = D({ action: "att_calibrate_room", token: A, name: "ATT-TEST-ROOM", samples: [{ lat: 31.2001, lng: 29.9187, acc: 10 }, { lat: 31.2002, lng: 29.9188, acc: 20 }] });
  chk("calibrate", room.ok);
  var s = D({ action: "att_start_session", token: A, course: "ATT-TEST", room_id: room.room.room_id });
  chk("start session", s.ok && s.session_key.length === 64);
  function ticket() {
    var tok = att_token_(s.session_key, s.session_id, Math.floor(Date.now() / 10000));
    var t = D({ action: "att_ticket", session_id: s.session_id, token: tok }); return t.ticket;
  }
  chk("ticket with bad token", D({ action: "att_ticket", session_id: s.session_id, token: "0000000000000000" }).code === "TOKEN_EXPIRED");
  chk("ticket unknown session", D({ action: "att_ticket", session_id: "S-NOPE", token: "x" }).code === "NO_SESSION");
  var near = { lat: 31.2001, lng: 29.9187, acc: 15 }, SA = "secretAAAAAAAA", SB = "secretBBBBBBBB", SC = "secretCCCCCCCC";
  chk("signup A", D({ action: "att_signup", ticket: ticket(), student_id: "99990001", name: "Test One", secret: SA, fp: "fpA", geo: near }).status === "registered");
  chk("signup B", D({ action: "att_signup", ticket: ticket(), student_id: "99990002", name: "Test Two", secret: SB, fp: "fpB", geo: near }).status === "registered");
  chk("bad id", D({ action: "att_signup", ticket: ticket(), student_id: "12", name: "Test", secret: SC }).code === "BAD_ID");
  var wb = D({ action: "att_signup", ticket: ticket(), student_id: "99990001", name: "Test", secret: SC });
  chk("registered ID on a new browser = welcome back, device moved (D28, was ID_TAKEN)", wb.status === "registered" && wb.moved === true && wb.name === "Test One");
  chk("new ID on a phone last used by another student = registered (D28, was DEVICE_BOUND_OTHER_ID)", D({ action: "att_signup", ticket: ticket(), student_id: "99990003", name: "Test Three", secret: SA }).status === "registered");
  chk("bad ticket", D({ action: "att_signup", ticket: "x.y", student_id: "99990009", name: "Test", secret: SC }).code === "TICKET_EXPIRED");
  chk("signup needs a name", D({ action: "att_signup", ticket: ticket(), student_id: "99990005", secret: "secretEEEEEEEE" }).code === "NAME_REQUIRED");
  chk("never-registered ID is UNKNOWN_STUDENT (not a device flag)", D({ action: "att_attend", ticket: ticket(), student_id: "99990006", secret: "secretFFFFFFFF", fp: "x", geo: near }).code === "UNKNOWN_STUDENT");
  chk("...and nothing was logged for it", att_rows_("AttFlagLog").filter(function (x) { return x.student_id === "99990006"; }).length === 0);
  chk("start session twice in a row = same session", D({ action: "att_start_session", token: A, course: "ATT-TEST", room_id: room.room.room_id }).session_id === s.session_id);
  var r1 = D({ action: "att_attend", ticket: ticket(), student_id: "99990001", secret: SA, fp: "fpA", geo: near });
  chk("attend A (returns name, no flags)", r1.status === "recorded" && r1.flags === undefined && r1.name === "Test One");
  var r2 = D({ action: "att_attend", ticket: ticket(), student_id: "99990001", secret: SA, fp: "fpA", geo: near });
  chk("attend A again = recorded, same time", r2.status === "recorded" && r2.server_utc === r1.server_utc);
  // D28: the only refusal that is "cheating caught": one browser checks in a second student in the same lecture.
  chk("same browser, second student = SAME_DEVICE_TWO_IDS", D({ action: "att_attend", ticket: ticket(), student_id: "99990002", secret: SA, fp: "fpA", geo: near }).code === "SAME_DEVICE_TWO_IDS");
  chk("attend B on its own phone (no location) replaces the refused attempt", D({ action: "att_attend", ticket: ticket(), student_id: "99990002", secret: SB, fp: "fpB", geo: { denied: true } }).status === "recorded");
  // D28: a registered student on a NEW browser is welcome back, no teacher approval.
  chk("signup C", D({ action: "att_signup", ticket: ticket(), student_id: "99990004", name: "Test Four", secret: "secretHHHHHHHH", fp: "fpH", geo: near }).status === "registered");
  var mv = D({ action: "att_attend", ticket: ticket(), student_id: "99990004", secret: "secretIIIIIIII", fp: "fpI", geo: near });
  chk("C from a new browser is recorded (device moved)", mv.status === "recorded" && att_rows_("AttFlagLog").some(function (x) { return x.student_id === "99990004" && x.code === "DEVICE_MOVED"; }));
  // D28: a new browser right after the same phone (same fingerprint) checked in someone else nearby = "possibly the same phone".
  chk("signup D", D({ action: "att_signup", ticket: ticket(), student_id: "99990005", name: "Test Five", secret: "secretJJJJJJJJ", fp: "fpJ", geo: near }).status === "registered");
  chk("D from a new browser with A's fingerprint right after = POSSIBLE_SAME_PHONE", D({ action: "att_attend", ticket: ticket(), student_id: "99990005", secret: "secretKKKKKKKK", fp: "fpA", geo: near }).code === "POSSIBLE_SAME_PHONE");
  // Old pages can still send a phone-change request; it still works.
  var cd = D({ action: "att_change_device", ticket: ticket(), student_id: "99990001", new_secret: SC, fp: "fpC" });
  chk("change device pending (old pages)", cd.status === "pending" && !!cd.req_id);
  chk("change device idempotent", D({ action: "att_change_device", ticket: ticket(), student_id: "99990001", new_secret: SC, fp: "fpC" }).req_id === cd.req_id);
  var reqs = D({ action: "att_requests", token: A });
  chk("requests lists pending (no secret hash)", reqs.ok && reqs.requests.some(function (x) { return x.req_id === cd.req_id && x.status === "pending" && x.new_secret_hash === undefined; }));
  chk("approve", D({ action: "att_decide_request", token: A, req_id: cd.req_id, decision: "approve" }).ok);
  chk("decide twice", D({ action: "att_decide_request", token: A, req_id: cd.req_id, decision: "approve" }).code === "ALREADY_DECIDED");
  chk("admin auth", D({ action: "att_live", token: "wrong", session_id: s.session_id }).code === "UNAUTHORIZED");
  var live = D({ action: "att_live", token: A, session_id: s.session_id });
  chk("live present=3, 1 waiting (no duplicate row)", live.ok && live.present === 3 && live.blocked === 1 && live.registered >= 3);
  chk("status open", D({ action: "att_status", session_id: s.session_id }).status === "open");
  var exp = D({ action: "att_export", token: A, session_id: s.session_id }).csv.split("\r\n");
  chk("export", exp.length === 5 && exp.some(function (l) { return /^99990005,.*,blocked,/.test(l); }));   // A, B, C, and D's attempt saved as "possibly the same phone" (D28)
  chk("flagged ok", D({ action: "att_flagged", token: A, session_id: s.session_id }).ok);
  var cl = D({ action: "att_close_session", token: A, session_id: s.session_id });
  chk("close", cl.ok && cl.summary.present === 3);
  // multi-user: two throw-away teachers (names start with ATT-TEST, removed by att_cleanupTest)
  var u1 = D({ action: "att_user_create", token: A, name: "ATT-TEST-T1" }), u2 = D({ action: "att_user_create", token: A, name: "ATT-TEST-T2" });
  chk("create two teachers", u1.ok && u2.ok && u1.password !== u2.password);
  var l1 = D({ action: "att_login", password: u1.password }), l2 = D({ action: "att_login", password: u2.password });
  chk("both teachers log in", l1.ok && l2.ok && l1.user.role === "teacher");
  var tr = D({ action: "att_calibrate_room", token: l1.token, name: "ATT-TEST-ROOM", samples: [{ lat: 31.2, lng: 29.9, acc: 10 }] });
  var ts = D({ action: "att_start_session", token: l1.token, course: "ATT-TEST", room_id: tr.room.room_id });
  chk("teacher 1 starts a session in their own room", tr.ok && ts.ok);
  chk("teacher 2 cannot use teacher 1's room", D({ action: "att_start_session", token: l2.token, course: "ATT-TEST", room_id: tr.room.room_id }).code === "UNAUTHORIZED");
  chk("teacher 2 cannot read teacher 1's session", D({ action: "att_session_detail", token: l2.token, session_id: ts.session_id }).code === "UNAUTHORIZED" && D({ action: "att_live", token: l2.token, session_id: ts.session_id }).code === "UNAUTHORIZED");
  chk("teacher 2's list is empty of it", D({ action: "att_sessions", token: l2.token }).sessions.every(function (x) { return x.session_id !== ts.session_id; }));
  chk("teacher cannot use admin actions", D({ action: "att_users", token: l1.token }).code === "FORBIDDEN");
  chk("admin sees the teacher's session", D({ action: "att_sessions", token: A }).sessions.some(function (x) { return x.session_id === ts.session_id && x.owner_name === "ATT-TEST-T1"; }));
  chk("no new ticket after close", !ticket());
  // Late grace: a ticket issued while the session was open still counts for LATE_GRACE_SEC after the close (busy-server retries).
  var lateTk = att_makeTicket_(s.session_id, "", Math.floor(Date.now() / 1000) + 60);
  chk("attend within the late grace after close is still accepted", D({ action: "att_attend", ticket: lateTk, student_id: "99990002", secret: SB, fp: "fpB", geo: near }).status === "recorded");
  chk("...and adds no second row", att_rows_("AttCheckins").filter(function (x) { return x.session_id === s.session_id && x.student_id === "99990002"; }).length === 1);
  // Manual entry (D9): the teacher marks a student present from the dashboard, also after the close.
  chk("manual: an unregistered ID needs a name", D({ action: "att_manual_checkin", token: A, session_id: s.session_id, student_id: "99990007", reason: "NO_PHONE" }).code === "NAME_REQUIRED");
  var mm = D({ action: "att_manual_checkin", token: A, session_id: s.session_id, student_id: "99990007", reason: "NO_PHONE", name: "Test Manual" });
  chk("manual: recorded after the close, new student created", mm.status === "recorded" && mm.new_student === true);
  chk("manual: already present by phone = nothing written", D({ action: "att_manual_checkin", token: A, session_id: s.session_id, student_id: "99990002", reason: "PAGE_ERROR" }).status === "already");
  chk("manual: another teacher is refused", D({ action: "att_manual_checkin", token: l2.token, session_id: ts.session_id, student_id: "99990007", reason: "NO_PHONE" }).code === "UNAUTHORIZED");
  var mrow = att_rows_("AttCheckins").filter(function (x) { return x.session_id === s.session_id && x.student_id === "99990007"; });
  chk("manual: one MANUAL row, status ok, accepted", mrow.length === 1 && mrow[0].flags === "MANUAL" && mrow[0].status === "ok" && mrow[0].review_status === "accepted");
  chk("manual: the student can still sign up on their own phone", D({ action: "att_signup", ticket: lateTk, student_id: "99990007", name: "Test Manual", secret: "secretGGGGGGGG", fp: "fpG" }).claimed === true);
  Logger.log(out.join("\n") + "\n=> " + (allOk ? "ALL PASS" : "SOME FAIL") + "  (clean up with att_cleanupTest())");
  return allOk;
}

/** Load test against the DEPLOYED web app (deploy this code as a New version first). Run from the editor:
 *    att_loadTest()          70 returning students tap Save at the same moment (a normal lecture)
 *    att_loadTestFirstDay()  70 NEW students sign up and check in at the same moment (the first lecture: the heaviest case)
 *  Every student is sent at once over HTTP (UrlFetchApp.fetchAll). Anyone who gets BUSY / a server error / a non-JSON answer (Google's
 *  concurrency limit) is sent again in the next round after a short wait, the way the student page retries, until all are recorded
 *  or the session's 5 minutes + LATE_GRACE_SEC run out. The log shows every round, the worst wait, and PASS/FAIL.
 *  Rows use course ATT-TEST and IDs 9998xxxx: run att_cleanupTest() afterwards.
 *  URL: the students' /exec URL (Script Property ATT_LOADTEST_URL, else ATT_WEBAPP_URL, else ATT_DEFAULT_WEBAPP_URL - the same one as
 *  contract/att_config.js). NOT ScriptApp.getService().getUrl(): run from the editor that is the /dev URL, which answers 401 to anyone
 *  without the editor's sign-in (the Nov 4 run: 1120 x NOT_JSON_401, nothing reached the server). */
function att_loadTest(n) { return att_loadRun_(n || 70, false); }
function att_loadTestFirstDay(n) { return att_loadRun_(n || 70, true); }
function att_loadUrl_() {
  var p = PropertiesService.getScriptProperties();
  return p.getProperty("ATT_LOADTEST_URL") || p.getProperty("ATT_WEBAPP_URL") || ATT_DEFAULT_WEBAPP_URL;
}
function att_loadRun_(N, firstDay) {
  var A = att_adminToken_(), url = att_loadUrl_();
  // Preflight: one harmless request. Anything but a JSON answer means the URL is wrong (401 = /dev URL, 404 = old deployment id): stop now.
  var pre = UrlFetchApp.fetch(url, { method: "post", contentType: "text/plain;charset=utf-8", muteHttpExceptions: true, followRedirects: true,
    payload: JSON.stringify({ action: "att_status", session_id: "S-LOADTEST-PREFLIGHT" }) }), preOk = false;
  try { preOk = JSON.parse(pre.getContentText()).code === "NO_SESSION"; } catch (e) { preOk = false; }
  if (!preOk) {
    var msg = "loadtest STOPPED before starting: " + url + " answered HTTP " + pre.getResponseCode() + " (not the attendance JSON). " +
      "Use the students' /exec URL (the API_URL in contract/att_config.js): set Script Property ATT_LOADTEST_URL to it, and check the web app " +
      "is deployed with 'Execute as: Me' and 'Who has access: Anyone'. Nothing was written.";
    Logger.log(msg); return false;
  }
  var geo = { lat: 31.2, lng: 29.9, acc: 10 }, t0 = Date.now(), log = [];
  // Each student stands at a slightly different spot (within ~20 m of the hall), like a real class. Identical coordinates for
  // everyone would flag every check-in IDENTICAL_COORDS, which a real lecture does not do.
  function at(i) { return { lat: 31.2 + ((i * 37) % 100 - 50) * 0.000003, lng: 29.9 + ((i * 53) % 100 - 50) * 0.000003, acc: 8 + (i % 13) }; }
  // Every line is also written as it happens, so a run stopped by the 6-minute limit still shows how far it got.
  function note(line) { log.push(line); console.log(line); }
  note("url: " + url);
  var room = att_dispatch_({ action: "att_calibrate_room", token: A, name: "ATT-TEST-ROOM", samples: [geo] });
  var s = att_dispatch_({ action: "att_start_session", token: A, course: "ATT-TEST", room_id: room.room.room_id });
  // stop at the session close + grace, or before Apps Script's 6-minute limit for this run, whichever comes first
  var deadline = Math.min(Date.parse(s.close_utc) + ATT_C.LATE_GRACE_SEC * 1000, t0 + 330000);
  function tk() { return att_makeTicket_(s.session_id, "", Math.floor(Date.now() / 1000) + 60); }
  // The scan step (2026-11-16): every student first trades the QR code that is on the screen RIGHT NOW for a ticket over HTTP, exactly
  // like a phone opening the link, and uses that ticket afterwards. A "QR expired" answer under load is counted (the number the first
  // demo could not give) and that student scans again in the next round, as a real student would.
  var sKey = att_sessionKey_(s.session_id), tickets = [], expiredScans = 0;
  function qrNow() { return att_token_(sKey, s.session_id, Math.floor(Date.now() / 1000 / ATT_C.WINDOW_SEC)); }
  function sid(i) { return String(99980000 + i); }
  if (!firstDay) {   // returning students: register them directly first (not timed)
    for (var i = 0; i < N; i++) {
      var r = att_dispatch_({ action: "att_signup", ticket: tk(), student_id: sid(i), name: "Load " + i, secret: "loadtest-secret-" + i, fp: "lt" + i, geo: at(i) });
      if (!r.ok) throw new Error("signup " + i + ": " + r.code);
    }
  }
  // step per student: "scan" -> "signup" (first day only) -> "attend" -> done
  var step = [], doneAt = [], tStart = Date.now();
  for (var j = 0; j < N; j++) step.push("scan");
  var round = 0, codes = {}, retried = {};
  while (Date.now() < deadline) {
    var idx = []; for (var q = 0; q < N; q++) if (step[q] !== "done") idx.push(q);
    if (!idx.length) break;
    round++;
    var reqs = idx.map(function (k) {
      var body = step[k] === "scan" ? { action: "att_ticket", session_id: s.session_id, token: qrNow() }
        : step[k] === "signup"
        ? { action: "att_signup", ticket: tickets[k], student_id: sid(k), name: "Load " + k, secret: "loadtest-secret-" + k, fp: "lt" + k, geo: at(k) }
        : { action: "att_attend", ticket: tickets[k], student_id: sid(k), secret: "loadtest-secret-" + k, fp: "lt" + k, geo: at(k) };
      return { url: url, method: "post", contentType: "text/plain;charset=utf-8", muteHttpExceptions: true, followRedirects: true, payload: JSON.stringify(body) };
    });
    var rs = Date.now(), resp = UrlFetchApp.fetchAll(reqs), rc = {};
    resp.forEach(function (x, m) {
      var k = idx[m], o = null;
      try { o = JSON.parse(x.getContentText()); } catch (e) { o = { ok: false, code: "NOT_JSON_" + x.getResponseCode() }; }
      if (step[k] === "scan") {
        if (o.ok && o.ticket) { tickets[k] = o.ticket; step[k] = firstDay ? "signup" : "attend"; rc.scanned = (rc.scanned || 0) + 1; return; }
        if (o.code === "TOKEN_EXPIRED") { expiredScans++; rc.QR_EXPIRED = (rc.QR_EXPIRED || 0) + 1; retried[k] = 1; return; }   // scans again next round
      }
      if (o.ok && step[k] === "signup") { step[k] = "attend"; rc.signed_up = (rc.signed_up || 0) + 1; return; }
      if (o.ok && o.status === "recorded") { step[k] = "done"; doneAt[k] = Date.now() - tStart; rc.recorded = (rc.recorded || 0) + 1; return; }
      var c = o.code || "?"; rc[c] = (rc[c] || 0) + 1; codes[c] = (codes[c] || 0) + 1; retried[k] = 1;
      if (!/^(BUSY|SERVER_ERROR|NOT_JSON_.*|\?)$/.test(c)) step[k] = "done-failed:" + c;   // a definite refusal is not retried (and fails the test)
    });
    note("round " + round + ": sent " + reqs.length + " in " + ((Date.now() - rs) / 1000).toFixed(1) + " s -> " + JSON.stringify(rc));
    var keys = Object.keys(rc);
    if (keys.length && keys.every(function (c) { return /^NOT_JSON_40[134]$/.test(c); })) { note("every answer was " + keys.join("/") + ": wrong URL or access setting, stopping (see att_loadUrl_)"); break; }
    if (step.some(function (x) { return x !== "done" && x.indexOf("done-failed") !== 0; })) Utilities.sleep(2000 + Math.floor(Math.random() * 2000));   // like the page: wait, then retry
    if (step.every(function (x) { return x === "done" || x.indexOf("done-failed") === 0; })) break;
  }
  var rows = att_rows_("AttCheckins").filter(function (r) { return r.session_id === s.session_id; }), uniq = {};
  rows.forEach(function (r) { uniq[r.student_id] = 1; });
  var okN = step.filter(function (x) { return x === "done"; }).length, times = doneAt.filter(function (x) { return x != null; }).sort(function (a, b) { return a - b; });
  var pct = function (p) { return times.length ? (times[Math.min(times.length - 1, Math.floor(p * times.length))] / 1000).toFixed(1) + " s" : "-"; };
  var pass = okN === N && rows.length === N && Object.keys(uniq).length === N;
  log.push((firstDay ? "FIRST DAY (sign-up + check-in)" : "check-in") + ": recorded " + okN + "/" + N + ", rows " + rows.length + ", unique " + Object.keys(uniq).length +
    ", needed a retry " + Object.keys(retried).length + ", QR expired on scan " + expiredScans + ", errors seen " + JSON.stringify(codes));
  log.push("time until recorded: median " + pct(0.5) + ", 90% " + pct(0.9) + ", slowest " + pct(1) + "  (total " + ((Date.now() - t0) / 1000).toFixed(0) + " s)");
  log.push("=> " + (pass ? "PASS" : "FAIL") + "   then run att_cleanupTest()");
  Logger.log(log.join("\n"));
  return pass;
}

/** Deletes everything created by att_scriptedRun / att_loadTest (course ATT-TEST, room ATT-TEST-ROOM, IDs 9998xxxx/9999xxxx). */
function att_cleanupTest() {
  var tests = att_rows_("AttSessions").filter(function (r) { return r.course === "ATT-TEST"; }).map(function (r) { return r.session_id; });
  var isTestId = function (id) { return /^999[89]\d{4}$/.test(id); };
  var spec = { AttCheckins: function (r) { return tests.indexOf(r.session_id) >= 0; }, AttFlagLog: function (r) { return tests.indexOf(r.session_id) >= 0 || isTestId(r.student_id); },
    AttSessions: function (r) { return r.course === "ATT-TEST"; }, AttRooms: function (r) { return r.name === "ATT-TEST-ROOM"; },
    AttRequests: function (r) { return isTestId(r.student_id); }, AttDevices: function (r) { return isTestId(r.student_id); }, AttStudents: function (r) { return isTestId(r.student_id); } };
  var counts = {};
  att_rows_("AttUsers").forEach(function (u) { if (/^ATT-TEST/.test(u.name)) att_cdel_("att:u:" + u.user_id); });
  spec.AttUsers = function (r) { return /^ATT-TEST/.test(r.name); };
  att_withLock_(function () {
    Object.keys(spec).forEach(function (tab) {
      var rows = att_rows_(tab).filter(spec[tab]).reverse(); counts[tab] = rows.length;
      rows.forEach(function (r) { att_sheet_(tab).deleteRow(r._row); });
    });
    return true;
  });
  Logger.log("cleanup: " + JSON.stringify(counts));
  return counts;
}

/* ═════════ demo data (2026-11-04, docs/attendance/demo-data.md) ═════════
 * att_seedDemo()   fills the LIVE sheet with three weeks of sample data so every screen of the dashboard has something to show:
 *                  2 demo teachers (passwords in the log), 3 rooms, 14 past lectures, 30 students, every location flag, same phone
 *                  for two students, identical locations, REPEATED, a cheating attempt, a fixed first attempt, accepted / rejected /
 *                  undecided reviews, hand entries, phone-change requests (2 pending, 1 approved, 1 denied).
 * att_demoLive()   a live lecture: uses the newest OPEN demo lecture (start one on the dashboard as the demo teacher) or opens one,
 *                  then 13 sample students check in over about 40 s through the real check-in code (one far away, one new,
 *                  one cheating attempt). Watch the projector screen while it runs.
 * att_clearDemo()  removes every demo row (and nothing else). att_seedDemo() calls it first, so it can be re-run.
 * Markers: teachers and courses start with "DEMO ", rooms with "DEMO ", student IDs are 9997xxxx. Demo lectures never send Telegram.
 * Run outside lecture hours; the whole seed is written in one locked batch. */
var ATT_DEMO_P_ = "DEMO ";
function att_isDemoId_(id) { return /^9997\d{4}$/.test(String(id)); }
function att_isDemoText_(s) { return String(s || "").indexOf(ATT_DEMO_P_) === 0; }
/** True when a notification belongs to a demo lecture (att_safeNotify_ drops those). */
function att_isDemoEvent_(data) {
  if (!data) return false;
  if (att_isDemoText_(data.course) || att_isDemoText_(data.owner_name) || att_isDemoId_(data.student_id)) return true;
  var s = data.session_id ? att_getSession_(data.session_id) : null;
  return !!s && (att_isDemoText_(s.course) || att_isDemoText_(s.owner_name));
}
var ATT_DEMO_NAMES_ = ["Mona Ali", "Omar Hassan", "Nour Samir", "Youssef Adel", "Salma Kamal", "Karim Fathy", "Hana Mostafa", "Ahmed Tarek",
  "Laila Ibrahim", "Mostafa Nabil", "Farida Sherif", "Ziad Ehab", "Malak Hossam", "Seif Ashraf", "Jana Wael", "Hamza Magdy",
  "Rana Yasser", "Adham Sameh", "Nada Emad", "Marwan Gamal", "Habiba Reda", "Khaled Osama", "Yara Mahmoud", "Ali Fawzy",
  "Mariam Saad", "Tarek Hany", "Dina Khalil", "Bassel Amr", "Sara Medhat", "Omar Zaki"];
function att_demoId_(i) { return String(99970101 + i); }
function att_demoSecret_(id) { return "demo-phone-secret-" + id; }   // demo only: lets att_demoLive check in as the seeded students

function att_seedDemo() {
  var A = att_adminToken_(); if (!A) throw new Error("ADMIN_TOKEN missing");
  att_clearDemo();
  var x = 20261104; function rnd() { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }
  function iso(ms) { return new Date(ms).toISOString(); }
  var now = Date.now(), DAY = 86400000;
  // teachers go through the real account code (hashed passwords); everything else is built here and written in one batch
  var c1 = att_dispatch_({ action: "att_user_create", token: A, name: ATT_DEMO_P_ + "Dr Hossam Eldein" });
  var c2 = att_dispatch_({ action: "att_user_create", token: A, name: ATT_DEMO_P_ + "Eng. Mariam Fouad" });
  if (!c1.ok || !c2.ok) throw new Error("could not create the demo teachers: " + (c1.code || c2.code));
  var T = [c1.user, c2.user];
  var out = { AttRooms: [], AttSessions: [], AttStudents: [], AttDevices: [], AttCheckins: [], AttFlagLog: [], AttRequests: [] };
  function room(owner, name, lat, lng) {
    var r = { room_id: "RM-D" + att_hex_(att_randBytes_(3)).toUpperCase(), name: ATT_DEMO_P_ + name, lat: lat, lng: lng, samples: 10,
      calibrated_at: iso(now - 30 * DAY), owner_user_id: owner.user_id };
    out.AttRooms.push(r); return r;
  }
  var hallB = room(T[0], "Hall B", 31.20695, 29.92440), lab3 = room(T[0], "Lab 3", 31.20652, 29.92502), hallA = room(T[1], "Hall A", 31.20730, 29.92390);
  var S = ATT_DEMO_NAMES_.map(function (n, i) {
    var id = att_demoId_(i), h = att_sha256Hex_(att_demoSecret_(id));
    return { id: id, name: n, hash: h, dev: "D-" + h.slice(0, 16), fp: "demo-fp-" + i, rate: i % 7 === 3 ? 0.45 : i % 5 === 1 ? 0.7 : 0.93, joined: false };
  });
  var byId = {}; S.forEach(function (s) { byId[s.id] = s; });
  function sid(i) { return att_demoId_(i); }
  var PLAN = [   // owner, course, room, days ago, Cairo hour, cohort first..last
    [0, "Web Programming", hallB, 23, 9, 0, 23], [0, "Computer Networks", lab3, 22, 11, 8, 27], [1, "Data Structures", hallA, 21, 13, 16, 29],
    [0, "Web Programming", hallB, 20, 9, 0, 23], [0, "Web Programming", hallB, 16, 9, 0, 23], [0, "Computer Networks", lab3, 15, 11, 8, 27],
    [1, "Data Structures", hallA, 14, 13, 16, 29], [0, "Web Programming", hallB, 13, 9, 0, 23], [0, "Web Programming", hallB, 9, 9, 0, 23],
    [0, "Computer Networks", lab3, 8, 11, 8, 27], [1, "Data Structures", hallA, 7, 13, 16, 29], [0, "Web Programming", hallB, 6, 9, 0, 23],
    [0, "Computer Networks", lab3, 1, 11, 8, 27], [0, "Web Programming", hallB, 2, 9, 0, 23]];
  // lecture -> student index -> what happens instead of a normal check-in
  var SPECIAL = { 3: { 2: "far", 9: "far" }, 4: { 2: "far", 9: "present" }, 5: { 9: "present" }, 6: { 17: "present" },
    7: { 5: "denied", 8: "skipped", 2: "far" }, 9: { 11: "unavailable", 14: "weak" }, 10: { 19: "upgrade" }, 11: { 1: "far", 2: "far" },
    12: { 13: "same3", 16: "same3", 18: "same3", 25: "absent", 10: "present" },
    13: { 0: "present", 4: "samephone", 7: "cheat", 22: "absent", 2: "present" } };
  var sessions = [];
  PLAN.forEach(function (L, li) {
    var owner = T[L[0]], rm = L[2], start = new Date(now - L[3] * DAY); start.setUTCHours(L[4] - 2, 0, 0, 0); start = start.getTime();
    var ses = { session_id: "S-D" + start.toString(36).toUpperCase() + att_hex_(att_randBytes_(2)).toUpperCase(), course: ATT_DEMO_P_ + L[1], room_id: rm.room_id,
      start_utc: iso(start), close_utc: iso(start + ATT_C.SESSION_MIN * 60000), status: "closed", hall_lat: rm.lat, hall_lng: rm.lng,
      owner_user_id: owner.user_id, owner_name: owner.name };
    out.AttSessions.push(ses); sessions.push(ses);
    var sp = SPECIAL[li] || {}, k = 0, hall = { lat: rm.lat, lng: rm.lng }, ident = { lat: rm.lat + 0.00004, lng: rm.lng - 0.00003, acc: 10 };
    for (var i = L[5]; i <= L[6]; i++) {
      var s = S[i], what = sp[i];
      if (what === "absent" || (!what && rnd() > s.rate)) continue;
      var t = start + 20000 + (k++) * 7000 + Math.round(rnd() * 4000);
      if (what === "cheat") {   // the phone of student 4 used to check in student 7: refused, logged, red in the live feed
        out.AttFlagLog.push({ ts_utc: iso(t), session_id: ses.session_id, student_id: s.id, code: "DEVICE_ID_CONFLICT", detail: "device " + S[4].dev + ";owner=" + S[4].id });
        continue;
      }
      if (!s.joined) {
        out.AttStudents.push({ student_id: s.id, name: s.name, device_id: s.dev, created_at: iso(t - 4000), status: "active" });
        out.AttDevices.push({ device_id: s.dev, student_id: s.id, secret_hash: s.hash, fp_hash: s.fp, bound_at: iso(t - 4000), status: "active" });
        s.joined = true;
      }
      var g = { lat: rm.lat + (rnd() - 0.5) * 0.00018, lng: rm.lng + (rnd() - 0.5) * 0.00018, acc: 6 + Math.round(rnd() * 18) }, fp = s.fp;
      if (what === "far") g = { lat: rm.lat + 0.0042, lng: rm.lng + 0.0011, acc: 15 };
      else if (what === "denied") g = { denied: true, reason: "PERMISSION_DENIED" };
      else if (what === "skipped") g = { denied: true, reason: "USER_SKIPPED" };
      else if (what === "unavailable") g = { denied: true, reason: "TIMEOUT" };
      else if (what === "weak") g = { lat: rm.lat + 0.0003, lng: rm.lng, acc: 320 };
      else if (what === "same3") g = ident;
      else if (what === "samephone") { fp = S[0].fp; g = { lat: rm.lat + 0.00001, lng: rm.lng + 0.00001, acc: 9 }; t = Date.parse(out.AttCheckins.filter(function (c) { return c.session_id === ses.session_id && c.student_id === S[0].id; })[0].server_utc) + 9000; }
      if (li === 13 && i === 0) g = { lat: rm.lat, lng: rm.lng, acc: 9 };
      var geo = att_normGeo_(g), dist = geo.denied ? null : att_haversine_(geo.lat, geo.lng, hall.lat, hall.lng);
      var priors = out.AttCheckins.filter(function (c) { return c.session_id === ses.session_id || c.student_id === s.id; }).map(function (c) {
        return { session_id: c.session_id, student_id: c.student_id, server_utc: c.server_utc, lat: att_num_(c.lat), lng: att_num_(c.lng), acc: att_num_(c.acc), fp_hash: c.fp_hash, flags: c.flags ? c.flags.split(",") : [], status: c.status };
      });
      var flags = att_runFlags_({ session: ses, student_id: s.id, device_id: s.dev, fp: fp, geo: geo, serverUtc: iso(t), hall: hall, priorCheckins: priors }) || [];
      var row = { checkin_id: Utilities.getUuid(), session_id: ses.session_id, student_id: s.id, device_id: s.dev, server_utc: iso(t),
        lat: geo.denied ? "" : geo.lat, lng: geo.denied ? "" : geo.lng, acc: geo.denied ? "" : geo.acc, dist_m: dist == null ? "" : Math.round(dist * 10) / 10,
        fp_hash: fp, flags: flags.join(","), status: att_flagsToStatus_(flags), geo_reason: geo.denied ? geo.reason : "", review_status: "", review_note: "", reviewed_by: "", reviewed_at: "" };
      if (what === "upgrade") {   // first attempt without a location, fixed a few seconds later by a second attempt with one (plan section 4.3)
        out.AttFlagLog.push({ ts_utc: iso(t + 8000), session_id: ses.session_id, student_id: s.id, code: "GEO_UPGRADED", detail: "was=TIMEOUT;dist_m=" + Math.round(dist) + ";acc=" + Math.round(geo.acc) });
      }
      out.AttCheckins.push(row);
      flags.forEach(function (f) { out.AttFlagLog.push({ ts_utc: iso(t), session_id: ses.session_id, student_id: s.id, code: f, detail: att_flagDetail_(f, dist, geo, null) }); });
    }
  });
  function lect(li) { return sessions[li]; }
  function rowOf(li, i) { return out.AttCheckins.filter(function (c) { return c.session_id === lect(li).session_id && c.student_id === sid(i); })[0]; }
  function decide(li, i, dec, note) {
    var r = rowOf(li, i); if (!r) return;
    r.review_status = dec; r.review_note = note; r.reviewed_by = lect(li).owner_user_id; r.reviewed_at = iso(Date.parse(r.server_utc) + 3 * 3600000);
  }
  decide(7, 5, "accepted", "Location blocked in phone settings; I saw her in class");
  decide(7, 8, "rejected", "Not in the hall");
  decide(4, 2, "accepted", "Was in the lab next door, came over");
  // hand entries (same shape as att_manualCheckin_)
  function manual(li, id, name, reason, note) {
    var ses = lect(li), t = Date.parse(ses.start_utc) + 4 * 60000 + Math.round(rnd() * 30000), owner = ses.owner_user_id;
    if (name) out.AttStudents.push({ student_id: id, name: name, device_id: "", created_at: iso(t), status: "active" });
    out.AttCheckins.push({ checkin_id: Utilities.getUuid(), session_id: ses.session_id, student_id: id, device_id: "MANUAL", server_utc: iso(t), lat: "", lng: "", acc: "", dist_m: "",
      fp_hash: "", flags: "MANUAL", status: "ok", geo_reason: "", review_status: "accepted", review_note: "Manual entry: " + ATT_MANUAL_REASONS_[reason] + (note ? " - " + note : ""), reviewed_by: owner, reviewed_at: iso(t) });
  }
  manual(13, sid(22), S[22].joined ? "" : S[22].name, "NO_PHONE", "");
  manual(13, "99970199", "Nourhan Adel", "PAGE_ERROR", "page froze on her phone");
  manual(12, sid(25), S[25].joined ? "" : S[25].name, "OTHER", "came in late with the TA, saw him");
  // phone-change requests: approved (lecture 5), denied (lecture 6), two pending (newest lectures)
  function request(li, i, newSecret, fp, status) {
    var ses = lect(li), s = S[i], h = att_sha256Hex_(newSecret), t = Date.parse(ses.start_utc) + 3 * 60000;
    out.AttRequests.push({ req_id: "R-D" + att_hex_(att_randBytes_(4)), student_id: s.id, new_device_id: "D-" + h.slice(0, 16), new_secret_hash: h, new_fp_hash: fp,
      fp_match: fp === s.fp ? "true" : "false", status: status, created_at: iso(t), decided_at: status === "pending" ? "" : iso(t + 600000), session_id: ses.session_id, owner_user_id: ses.owner_user_id });
    if (status === "approved") {
      out.AttDevices.forEach(function (d) { if (d.student_id === s.id) d.status = "revoked"; });
      out.AttDevices.push({ device_id: "D-" + h.slice(0, 16), student_id: s.id, secret_hash: h, fp_hash: fp, bound_at: iso(t + 600000), status: "active" });
      out.AttStudents.forEach(function (x) { if (x.student_id === s.id) x.device_id = "D-" + h.slice(0, 16); });
      s.hash = h; s.dev = "D-" + h.slice(0, 16);
    }
  }
  request(5, 9, att_demoSecret_(sid(9)) + "-new", S[9].fp, "approved");
  request(6, 17, "demo-newphone-18", "demo-fp-other-phone", "denied");
  request(12, 10, "demo-newphone-11", "demo-fp-unknown-model", "pending");
  request(13, 2, "demo-newphone-03", S[2].fp, "pending");
  // one batch per tab, inside the project lock
  var counts = {};
  var res = att_withLock_(function () {
    Object.keys(out).forEach(function (tab) {
      var rows = out[tab]; counts[tab] = rows.length; if (!rows.length) return;
      var h = ATT_HEADERS[tab], sh = att_sheet_(tab);
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, h.length).setValues(rows.map(function (o) { return h.map(function (k) { return o[k] == null ? "" : o[k]; }); }));
    });
    return att_ok_({});
  });
  if (!res.ok) throw new Error("demo seed: " + res.code + " (the sheet is busy; try again outside lecture hours)");
  var teachers = [{ name: c1.user.name, password: c1.password }, { name: c2.user.name, password: c2.password }];
  Logger.log("Demo data written: " + JSON.stringify(counts) + "\nSign in to /attend/admin/ as a demo teacher:\n" +
    teachers.map(function (t) { return "  " + t.name + ": " + t.password; }).join("\n") +
    "\n(or with the admin token to see both). A live lecture: start one as " + c1.user.name + ", then run att_demoLive().\nRemove everything with att_clearDemo().");
  return { teachers: teachers, counts: counts };
}

/** att_demoLive(): 13 sample students check in to the newest open demo lecture (opens one for the first demo teacher if none is open). */
function att_demoLive() {
  var users = att_rows_("AttUsers").filter(function (u) { return att_isDemoText_(u.name) && u.status === "active"; });
  if (!users.length) throw new Error("No demo data: run att_seedDemo() first");
  var now = Date.now(), open = att_rows_("AttSessions").filter(function (r) { return att_isDemoText_(r.course) && att_isOpen_({ status: r.status, start_utc: r.start_utc }, now); }).pop();
  var sesId = open ? open.session_id : null;
  if (!sesId) {
    var u = { user_id: users[0].user_id, name: users[0].name, role: "teacher" };
    var rm = att_rows_("AttRooms").filter(function (r) { return r.owner_user_id === u.user_id; })[0];
    var st = att_startSession_({ course: ATT_DEMO_P_ + "Web Programming", room_id: rm ? rm.room_id : "" }, u);
    if (!st.ok) throw new Error("could not open a demo lecture: " + st.code);
    sesId = st.session_id;
  }
  var s = att_getSession_(sesId), hall = { lat: s.hall_lat, lng: s.hall_lng };
  var devs = {}; att_rows_("AttDevices").forEach(function (d) { if (att_isDemoId_(d.student_id) && d.status === "active") devs[d.student_id] = d; });
  function ready(i) { var id = att_demoId_(i); return devs[id] && devs[id].secret_hash === att_sha256Hex_(att_demoSecret_(id)); }
  function as(i) { return { id: att_demoId_(i), secret: att_demoSecret_(att_demoId_(i)), fp: "demo-fp-" + i }; }
  var plan = [];
  for (var i = 0; i < ATT_DEMO_NAMES_.length && plan.length < 10; i++) if (i !== 23 && i !== 26 && ready(i)) plan.push(as(i));
  plan.push({ id: "99970161", name: "Ola Sobhy", signup: true, secret: att_demoSecret_("99970161"), fp: "demo-fp-live" });   // a new student
  if (ready(26)) { var f = as(26); f.far = true; plan.push(f); }                                                             // outside the hall
  var c = as(plan[2] ? Number(plan[2].id) - 99970101 : 0); c.id = att_demoId_(23); plan.push(c);                             // someone else's phone
  var log = [];
  plan.forEach(function (p) {
    Utilities.sleep(2000 + Math.round(Math.random() * 2000));
    var tk = att_makeTicket_(sesId, "", Math.floor(Date.now() / 1000) + 60);
    var g = p.far ? { lat: hall.lat + 0.0042, lng: hall.lng, acc: 15 } : { lat: hall.lat + (Math.random() - 0.5) * 0.00018, lng: hall.lng + (Math.random() - 0.5) * 0.00018, acc: 8 + Math.round(Math.random() * 15) };
    if (p.signup) att_dispatch_({ action: "att_signup", ticket: tk, student_id: p.id, name: p.name, secret: p.secret, fp: p.fp, geo: g });
    var r = att_dispatch_({ action: "att_attend", ticket: tk, student_id: p.id, secret: p.secret, fp: p.fp, geo: g, diag: { perm: "granted", attempts: 1, online: true, inapp: false } });
    log.push(p.id + " " + (r.ok ? r.status : r.code));
  });
  Logger.log("att_demoLive on " + sesId + ":\n" + log.join("\n"));
  return { session_id: sesId, results: log };
}

/** Removes every demo row: demo teachers (and their rooms, lectures and requests), students 9997xxxx with their devices,
 *  check-ins and flag-log lines. Real data is never touched. Returns the number of rows removed per tab. */
function att_clearDemo() {
  var users = {}; att_rows_("AttUsers").forEach(function (u) { if (att_isDemoText_(u.name)) users[u.user_id] = 1; });
  var sess = {}; att_rows_("AttSessions").forEach(function (s) { if (users[att_ownerOf_(s)] || att_isDemoText_(s.course)) sess[s.session_id] = 1; });
  var spec = {
    AttCheckins: function (r) { return sess[r.session_id] || att_isDemoId_(r.student_id); },
    AttFlagLog: function (r) { return sess[r.session_id] || att_isDemoId_(r.student_id); },
    AttRequests: function (r) { return att_isDemoId_(r.student_id) || users[att_ownerOf_(r)]; },
    AttDevices: function (r) { return att_isDemoId_(r.student_id); },
    AttStudents: function (r) { return att_isDemoId_(r.student_id); },
    AttSessions: function (r) { return sess[r.session_id]; },
    AttRooms: function (r) { return users[att_ownerOf_(r)] || att_isDemoText_(r.name); },
    AttUsers: function (r) { return users[r.user_id]; } };
  var counts = {}, drop = [];
  var res = att_withLock_(function () {
    Object.keys(spec).forEach(function (tab) {
      var rows = att_rows_(tab).filter(spec[tab]).map(function (r) {
        if (tab === "AttDevices") drop.push("att:d:" + r.secret_hash);
        if (tab === "AttStudents") drop.push("att:n:" + r.student_id);
        if (tab === "AttSessions") drop.push("att:s:" + r.session_id);
        if (tab === "AttUsers") drop.push("att:u:" + r.user_id);
        return r._row;
      }).sort(function (a, b) { return b - a; });
      counts[tab] = rows.length;
      // delete runs of neighbouring rows in one call (the seed writes them together), from the bottom up
      var sh = att_sheet_(tab);
      for (var i = 0; i < rows.length;) {
        var j = i; while (j + 1 < rows.length && rows[j + 1] === rows[j] - 1) j++;
        sh.deleteRows(rows[j], j - i + 1); i = j + 1;
      }
    });
    return att_ok_({});
  });
  if (!res.ok) throw new Error("demo clear: " + res.code + " (the sheet is busy; try again)");
  drop.forEach(att_cdel_);
  Logger.log("Demo data removed: " + JSON.stringify(counts));
  return counts;
}


/* ############################################################
 * ### from AttSetup.gs
 * ############################################################ */
/* AttSetup.gs — Session 1, extended by Session 2 (multi-user). Creates the 8 attendance tabs (idempotent) and ATT_MASTER_SECRET.
 * Run att_setup() once from the Apps Script editor. UPGRADING from the single-admin version: run att_migrate() once
 * (adds the new columns at the END of the existing tabs, creates AttUsers, labels legacy rows owner ADMIN; safe to re-run).
 * Standalone (non-container-bound) project? Run att_setup("<spreadsheetId>") once; it is stored as ATT_SHEET_ID.
 */
var ATT_HEADERS = {
  AttStudents: ["student_id", "name", "device_id", "created_at", "status"],
  AttDevices: ["device_id", "student_id", "secret_hash", "fp_hash", "bound_at", "status"],
  AttRequests: ["req_id", "student_id", "new_device_id", "new_secret_hash", "new_fp_hash", "fp_match", "status", "created_at", "decided_at", "session_id", "owner_user_id"],
  AttRooms: ["room_id", "name", "lat", "lng", "samples", "calibrated_at", "owner_user_id"],
  AttSessions: ["session_id", "course", "room_id", "start_utc", "close_utc", "status", "hall_lat", "hall_lng", "owner_user_id", "owner_name"],
  AttCheckins: ["checkin_id", "session_id", "student_id", "device_id", "server_utc", "lat", "lng", "acc", "dist_m", "fp_hash", "flags", "status", "geo_reason", "review_status", "review_note", "reviewed_by", "reviewed_at"],
  AttFlagLog: ["ts_utc", "session_id", "student_id", "code", "detail"],
  AttUsers: ["user_id", "name", "pw_hash", "status", "created_at", "last_login"],
};

/** Creates missing tabs, appends missing columns to older tabs (existing data is never rewritten or reordered; a tab whose headers
 *  CONFLICT is refused, not overwritten) and makes sure ATT_MASTER_SECRET exists. Returns the per-tab report. */
function att_ensureTabs_() {
  var ss = att_ss_(), report = [];
  Object.keys(ATT_HEADERS).forEach(function (name) {
    var h = ATT_HEADERS[name], sh = ss.getSheetByName(name), created = false;
    if (!sh) { sh = ss.insertSheet(name); created = true; }
    var cur = sh.getLastRow() >= 1 ? sh.getRange(1, 1, 1, Math.max(h.length, sh.getLastColumn())).getValues()[0] : [];
    var have = cur.length; while (have > 0 && (cur[have - 1] === "" || cur[have - 1] == null)) have--;
    for (var i = 0; i < have && i < h.length; i++) {
      if (cur[i] !== h[i]) throw new Error("Tab " + name + " exists with different headers; fix or rename it manually (not overwritten).");
    }
    var added = 0;
    if (have < h.length) { sh.getRange(1, have + 1, 1, h.length - have).setValues([h.slice(have)]); added = h.length - have; }
    // Plain-text columns: keeps ISO timestamps and IDs with leading zeros exactly as written.
    sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), h.length).setNumberFormat("@");
    sh.setFrozenRows(1);
    report.push(name + (created ? " (created)" : added ? " (+" + added + " column" + (added === 1 ? "" : "s") + ")" : " (ok)"));
  });
  return report;
}

function att_setup(sheetId) {
  var props = PropertiesService.getScriptProperties();
  sheetId = sheetId || ATT_DEFAULT_SHEET_ID;
  if (sheetId) props.setProperty("ATT_SHEET_ID", String(sheetId));
  var report = att_ensureTabs_();
  var secretMade = false;
  if (!props.getProperty("ATT_MASTER_SECRET")) {
    // 2 UUIDv4 (CSPRNG-backed) -> 64 hex chars
    var s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    props.setProperty("ATT_MASTER_SECRET", s);
    secretMade = true;
  }
  var adminOk = !!props.getProperty("ADMIN_TOKEN") || typeof ADMIN_TOKEN !== "undefined";
  Logger.log("att_setup: " + report.join(", ") + " | ATT_MASTER_SECRET " + (secretMade ? "created" : "already set") +
    " | ADMIN_TOKEN " + (adminOk ? "found" : "NOT FOUND (admin actions will fail)"));
  return { ok: true, tabs: report, secret_created: secretMade, admin_token_found: adminOk };
}

/** Writes `val` into every blank cell of one column. One read + one write. Returns how many cells were filled. */
function att_backfillCol_(tab, col, val) {
  var sh = att_sheet_(tab), n = sh.getLastRow(); if (n < 2) return 0;
  var rng = sh.getRange(2, ATT_HEADERS[tab].indexOf(col) + 1, n - 1, 1), v = rng.getValues(), cnt = 0;
  for (var i = 0; i < v.length; i++) { if (v[i][0] === "" || v[i][0] == null) { v[i][0] = val; cnt++; } }
  if (cnt) rng.setValues(v);
  return cnt;
}

/** ONE-TIME upgrade to multi-user (plan §6 step 1). IDEMPOTENT: re-running changes nothing. Appends the new columns, creates AttUsers,
 *  gives every legacy room / session / request to the admin (owner_user_id "ADMIN", owner_name "Admin"). Never deletes or reorders data. */
function att_migrate(sheetId) {
  var props = PropertiesService.getScriptProperties();
  var setup = att_setup(sheetId || props.getProperty("ATT_SHEET_ID") || undefined);
  var filled = {
    AttRooms: att_backfillCol_("AttRooms", "owner_user_id", ATT_C.ADMIN_ID),
    AttSessions: att_backfillCol_("AttSessions", "owner_user_id", ATT_C.ADMIN_ID) + att_backfillCol_("AttSessions", "owner_name", ATT_C.ADMIN_NAME),
    AttRequests: att_backfillCol_("AttRequests", "owner_user_id", ATT_C.ADMIN_ID),
  };
  Logger.log("att_migrate: " + setup.tabs.join(", ") + " | legacy cells labelled ADMIN: " + JSON.stringify(filled));
  return { ok: true, tabs: setup.tabs, backfilled: filled };
}


/* ############################################################
 * ### from AttFlags.gs
 * ############################################################ */
/**
 * AttFlags.gs — Session 2 (flag engine). MASTER-SPEC §5.
 *
 * PURE: no Apps Script globals, no sheet access, no side effects. Runs unchanged in
 * Node (see the module.exports guard at the bottom) and in Apps Script V8.
 *
 *   att_runFlags_(ctx) -> string[]   (codes only, never shown to students)
 *
 *   ctx = {
 *     session:        {session_id, ...} | "session-id-string",
 *     student_id:     string,
 *     device_id:      string,                       (not used by any current flag)
 *     fp:             string (fp_hash hex),
 *     geo:            {lat,lng,acc} | {denied:true, reason?},   reason -> flag: see ATTF_GEO_REASON_FLAG
 *     serverUtc:      ISO string of THIS check-in (server clock),
 *     hall:           {lat,lng},
 *     priorCheckins:  AttCheckins rows (objects keyed by the §3 headers) — MUST contain
 *                     every row of this session AND every row of this student from any
 *                     session. Extra rows are ignored (filtered here).
 *   }
 *
 * Extra helpers (additive, optional for other files):
 *   att_haversineM_(lat1,lng1,lat2,lng2) -> metres   (S1 can reuse it for AttCheckins.dist_m)
 *   att_flagsToStatus_(flags)            -> "ok" | "review"   (§5: review unless only GEO_WEAK)
 */

var ATTF_CFG = {
  GEO_RADIUS_M: 100,        // GEO_FAR when (dist - acc) > this
  GEO_WEAK_ACC_M: 150,      // GEO_WEAK when acc > this
  SAME_PHONE_MAX_M: 10,     // SAME_PHONE_MULTI_ID: <= 10 m apart
  SAME_PHONE_MAX_SEC: 60,   //                      <= 60 s apart
  IDENTICAL_MIN_IDS: 3,     // IDENTICAL_COORDS: >= 3 distinct IDs
  IDENTICAL_DECIMALS: 6,    //                   identical to 6 decimals
  REPEATED_MIN: 3,          // REPEATED: >= 3 prior flagged (review) check-ins, ever
  // student page (plan section 3); not used by the engine, kept identical to ATT_C and contract/att_config.js
  GEO_HIGH_TIMEOUT_MS: 20000, GEO_LOW_TIMEOUT_MS: 10000, GEO_MAX_AGE_MS: 60000, GEO_SKIP_AFTER_FAILS: 1, SUBMIT_WATCHDOG_MS: 30000
};
// Why a location fix is missing -> the flag it earns (plan §4.2). All of them are "review"; GEO_WEAK stays the only soft flag.
var ATTF_GEO_REASON_FLAG = {
  PERMISSION_DENIED: "GEO_DENIED",
  POSITION_UNAVAILABLE: "GEO_UNAVAILABLE", TIMEOUT: "GEO_UNAVAILABLE", UNSUPPORTED: "GEO_UNAVAILABLE", INSECURE_CONTEXT: "GEO_UNAVAILABLE",
  USER_SKIPPED: "GEO_SKIPPED"
};
/** A missing or unknown reason (old clients) counts as PERMISSION_DENIED. */
function att_geoFlagForReason_(reason) {
  var r = String(reason === undefined || reason === null ? "" : reason).trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(ATTF_GEO_REASON_FLAG, r) ? ATTF_GEO_REASON_FLAG[r] : "GEO_DENIED";
}
var ATTF_EARTH_R_M = 6371008.8; // mean Earth radius

/** Great-circle distance in metres. */
function att_haversineM_(lat1, lng1, lat2, lng2) {
  var rad = Math.PI / 180;
  var dLat = (lat2 - lat1) * rad;
  var dLng = (lng2 - lng1) * rad;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * ATTF_EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Flags that never make a check-in "review" (Need a look): a weak signal, a phone fingerprint shared with a student nearby (log only,
 *  D28: two phones of the same model look identical), and a check-in from a new browser (a note, D28). */
var ATTF_SOFT = { GEO_WEAK: 1, SAME_PHONE_MULTI_ID: 1, NEW_DEVICE: 1 };
/** "ok" unless any flag outside ATTF_SOFT is present (§5, D28). */
function att_flagsToStatus_(flags) {
  for (var i = 0; i < (flags || []).length; i++) {
    if (!Object.prototype.hasOwnProperty.call(ATTF_SOFT, flags[i])) return "review";
  }
  return "ok";
}

// ---------- internals (prefix attf_) ----------

function attf_num_(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return NaN;
  var n = Number(v);
  return isFinite(n) ? n : NaN;
}

/** Normalise a geo-ish object ({lat,lng,acc}) -> {ok,lat,lng,acc}. Missing acc counts as 0. */
function attf_geo_(g) {
  if (!g || g.denied) return { ok: false };
  var lat = attf_num_(g.lat), lng = attf_num_(g.lng), acc = attf_num_(g.acc);
  if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return { ok: false };
  if (isNaN(acc) || acc < 0) acc = 0;
  return { ok: true, lat: lat, lng: lng, acc: acc };
}

/** Distances are compared at millimetre resolution so exact-boundary values (100.0 m) are stable. */
function attf_mm_(m) { return Math.round(m * 1000) / 1000; }

function attf_coordKey_(g) {
  var d = ATTF_CFG.IDENTICAL_DECIMALS;
  return g.lat.toFixed(d) + "|" + g.lng.toFixed(d) + "|" + g.acc.toFixed(d);
}

function attf_flagCodes_(row) {
  var f = row && row.flags;
  if (Array.isArray(f)) return f.map(String);
  return String(f === undefined || f === null ? "" : f).split(/[\s,;|]+/).filter(Boolean);
}

/** A prior check-in counts as "flagged" when its status is review (or, lacking status, a non-soft flag). */
function attf_isFlagged_(row) {
  if (row && row.status !== undefined && row.status !== null && String(row.status) !== "") {
    return String(row.status) === "review";
  }
  return att_flagsToStatus_(attf_flagCodes_(row)) === "review";
}

// ---------- the engine ----------

function att_runFlags_(ctx) {
  ctx = ctx || {};
  var flags = [];
  var student = String(ctx.student_id === undefined || ctx.student_id === null ? "" : ctx.student_id);
  var sid = ctx.session && typeof ctx.session === "object" ? ctx.session.session_id : ctx.session;
  sid = sid === undefined || sid === null ? "" : String(sid);
  var priors = Array.isArray(ctx.priorCheckins) ? ctx.priorCheckins : [];
  var g = attf_geo_(ctx.geo);
  var hall = attf_geo_(ctx.hall && { lat: ctx.hall.lat, lng: ctx.hall.lng, acc: 0 });

  // --- geo ---
  if (!g.ok) {
    flags.push(att_geoFlagForReason_(ctx.geo && ctx.geo.reason)); // {denied:true, reason}, missing, or unusable coordinates (no reason -> GEO_DENIED)
  } else {
    if (hall.ok) {
      var dist = att_haversineM_(g.lat, g.lng, hall.lat, hall.lng);
      if (attf_mm_(dist - g.acc) > ATTF_CFG.GEO_RADIUS_M) flags.push("GEO_FAR");
    }
    if (g.acc > ATTF_CFG.GEO_WEAK_ACC_M) flags.push("GEO_WEAK");
  }

  // --- same-session cross-student flags ---
  var sameSession = sid ? priors.filter(function (p) { return p && String(p.session_id) === sid; }) : [];

  // SAME_PHONE_MULTI_ID: another ID, same fp_hash, <=10 m apart, <=60 s apart.
  // Needs usable coordinates on both rows (distance cannot be judged otherwise).
  var fp = ctx.fp === undefined || ctx.fp === null ? "" : String(ctx.fp);
  var nowMs = Date.parse(ctx.serverUtc);
  if (g.ok && fp && !isNaN(nowMs)) {
    for (var i = 0; i < sameSession.length; i++) {
      var p = sameSession[i];
      if (String(p.student_id) === student) continue;
      if (String(p.fp_hash === undefined || p.fp_hash === null ? "" : p.fp_hash) !== fp) continue;
      var pg = attf_geo_(p);
      var pMs = Date.parse(p.server_utc);
      if (!pg.ok || isNaN(pMs)) continue;
      if (Math.abs(nowMs - pMs) > ATTF_CFG.SAME_PHONE_MAX_SEC * 1000) continue;
      if (attf_mm_(att_haversineM_(g.lat, g.lng, pg.lat, pg.lng)) > ATTF_CFG.SAME_PHONE_MAX_M) continue;
      flags.push("SAME_PHONE_MULTI_ID");
      break;
    }
  }

  // IDENTICAL_COORDS: >=3 distinct IDs (counting this one) with identical lat/lng/acc to 6 decimals.
  if (g.ok) {
    var key = attf_coordKey_(g);
    var ids = {};
    ids[student] = true;
    for (var j = 0; j < sameSession.length; j++) {
      var q = sameSession[j];
      var qg = attf_geo_(q);
      if (qg.ok && attf_coordKey_(qg) === key) ids[String(q.student_id)] = true;
    }
    if (Object.keys(ids).length >= ATTF_CFG.IDENTICAL_MIN_IDS) flags.push("IDENTICAL_COORDS");
  }

  // --- history: REPEATED (>=3 prior flagged check-ins for this student, any session) ---
  var flaggedBefore = 0;
  for (var k = 0; k < priors.length; k++) {
    var r = priors[k];
    if (r && String(r.student_id) === student && attf_isFlagged_(r)) flaggedBefore++;
  }
  if (flaggedBefore >= ATTF_CFG.REPEATED_MIN) flags.push("REPEATED");

  return flags;
}

// Node test hook. `module` does not exist in Apps Script, so this is inert there.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    att_runFlags_: att_runFlags_,
    att_haversineM_: att_haversineM_,
    att_flagsToStatus_: att_flagsToStatus_,
    ATTF_SOFT: ATTF_SOFT,
    att_geoFlagForReason_: att_geoFlagForReason_,
    ATTF_CFG: ATTF_CFG
  };
}


/* ############################################################
 * ### from AttTelegram.gs
 * ############################################################ */
/**
 * AttTelegram.gs: attendance notifications on a SEPARATE Telegram bot.
 *
 * Fully self-contained: it does NOT use the main site's bot or any Code.gs Telegram helper.
 * Script Properties used (all new, all attendance-only):
 *   ATT_TG_BOT_TOKEN   token of the NEW bot (from @BotFather)
 *   ATT_TG_ADMIN_IDS   chat id(s) allowed to receive messages and tap buttons, comma separated
 *   ATT_TG_SECRET      webhook secret (att_setupTelegram() creates it)
 *   ATT_WEBAPP_URL     optional; defaults to ATT_DEFAULT_WEBAPP_URL
 *
 * Public surface:
 *   att_notify_(event, data)   session_start | session_close | device_request | flag | digest (never throws)
 *   att_route_(e, payload)     the ONE hook Code.gs.doPost calls; returns an output or null
 *   att_setupTelegram()        run once: creates the secret and reports what is missing
 *   att_setWebhook()           run once: points the new bot at the web app
 *   att_flushDigest(), att_installTrigger(), att_testTelegram()
 */

// Same web app your site already uses. Override with the ATT_WEBAPP_URL property if you ever redeploy to a new URL.
var ATT_DEFAULT_WEBAPP_URL = "https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec";

var ATTT_QUEUE_KEY = "att_flag_queue";
var ATTT_QUEUE_MAX = 200;           // newest kept if exceeded
var ATTT_QUEUE_TTL_SEC = 3600;
var ATTT_DIGEST_MAX_LINES = 25;
var ATTT_TRIGGER_FN = "att_flushDigest";
var ATTT_NOTIFY_SOFT_FLAGS = false; // false: a check-in whose ONLY flag is GEO_WEAK never reaches Telegram
var ATTT_TZ = "Africa/Cairo";

// ---------- small helpers ----------

function attt_e_(v) {
  return String(v === undefined || v === null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function attt_prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ""; }
function attt_adminIds_() { return attt_prop_("ATT_TG_ADMIN_IDS").split(",").map(function (x) { return x.trim(); }).filter(Boolean); }
function attt_json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** Raw call to the NEW bot's API. */
function attt_call_(method, body) {
  var token = attt_prop_("ATT_TG_BOT_TOKEN");
  if (!token) { attt_log_("ATT_TG_BOT_TOKEN is not set (attendance Telegram disabled)"); return null; }
  var r = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "post", contentType: "application/json", payload: JSON.stringify(body || {}), muteHttpExceptions: true });
  try { var o = JSON.parse(r.getContentText()); if (!o.ok) attt_log_("telegram " + method + " failed: " + r.getContentText().slice(0, 200)); return o; } catch (e) { return null; }
}

function attt_log_(msg) {
  try { if (typeof Logger !== "undefined") Logger.log(msg); } catch (e) { /* ignore */ }
}

function attt_bool_(v) {
  var s = String(v === undefined || v === null ? "" : v).toLowerCase();
  return s === "true" || s === "yes" || s === "1" || s === "y";
}

/** "HH:mm" in Cairo (display only). Falls back to the raw value. */
function attt_time_(iso) {
  try {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || "");
    return Utilities.formatDate(d, ATTT_TZ, "HH:mm");
  } catch (e) { return String(iso || ""); }
}

function attt_codes_(flags) {
  if (Array.isArray(flags)) return flags.map(String).filter(Boolean);
  return String(flags === undefined || flags === null ? "" : flags).split(/[\s,;|]+/).filter(Boolean);
}

/** Sends to every id in ATT_TG_ADMIN_IDS via the new bot. replyMarkup optional (inline keyboard object). */
function attt_send_(html, replyMarkup) {
  attt_adminIds_().forEach(function (id) {
    var body = { chat_id: id, text: html, parse_mode: "HTML" };
    if (replyMarkup) body.reply_markup = replyMarkup;
    attt_call_("sendMessage", body);
  });
}

// ---------- formatters (all dynamic text goes through _esc) ----------

function attt_fmtSessionStart_(d) {
  var lines = ["🟢 <b>Attendance session started</b>"];
  if (d.course) lines.push("Course: " + attt_e_(d.course));
  if (d.room || d.room_id) lines.push("Room: " + attt_e_(d.room || d.room_id));
  if (d.owner_name) lines.push("Owner: " + attt_e_(d.owner_name));
  if (d.session_id) lines.push("Session: <code>" + attt_e_(d.session_id) + "</code>");
  if (d.close_utc) lines.push("Check-in closes: " + attt_e_(attt_time_(d.close_utc)) + " (Cairo)");
  return lines.join("\n");
}

function attt_fmtSessionClose_(d) {
  var lines = ["🔴 <b>Attendance session closed</b>"];
  if (d.course) lines.push("Course: " + attt_e_(d.course));
  if (d.owner_name) lines.push("Owner: " + attt_e_(d.owner_name));
  if (d.session_id) lines.push("Session: <code>" + attt_e_(d.session_id) + "</code>");
  var s = d.summary || d;
  lines.push("Present: <b>" + attt_e_(s.present === undefined ? "?" : s.present) + "</b>" +
             " · Flagged: <b>" + attt_e_(s.flagged === undefined ? "?" : s.flagged) + "</b>" +
             " · Pending requests: <b>" + attt_e_(s.pending === undefined ? "?" : s.pending) + "</b>");
  return lines.join("\n");
}

function attt_fmtDeviceRequest_(d) {
  var hint;
  if (d.fp_match === undefined || d.fp_match === null || d.fp_match === "") {
    hint = "ℹ️ Fingerprint comparison unavailable.";
  } else if (attt_bool_(d.fp_match)) {
    hint = "✅ Fingerprint matches the old device — likely same phone.";
  } else {
    hint = "⚠️ Fingerprint differs from the old device — verify before approving.";
  }
  var lines = ["📱 <b>Device change request</b>"];
  lines.push("Student: <code>" + attt_e_(d.student_id) + "</code>" + (d.name ? " (" + attt_e_(d.name) + ")" : ""));
  lines.push("Request: <code>" + attt_e_(d.req_id) + "</code>");
  if (d.owner_name) lines.push("Owner: " + attt_e_(d.owner_name));
  lines.push(hint);
  return lines.join("\n");
}

function attt_fmtDigest_(d) {
  var items = d.items || [];
  // merge by session + student
  var merged = {}, order = [];
  items.forEach(function (it) {
    var k = String(it.s) + "\u0000" + String(it.id);
    if (!merged[k]) { merged[k] = { s: it.s, id: it.id, o: it.o || "", codes: [], n: 0 }; order.push(k); }
    merged[k].n++;
    attt_codes_(it.f).forEach(function (c) { if (merged[k].codes.indexOf(c) < 0) merged[k].codes.push(c); });
  });
  var lines = ["🚩 <b>Flag digest</b> — " + order.length + " student" + (order.length === 1 ? "" : "s") +
               ", " + items.length + " check-in" + (items.length === 1 ? "" : "s")];
  order.slice(0, ATTT_DIGEST_MAX_LINES).forEach(function (k) {
    var m = merged[k];
    lines.push("• <code>" + attt_e_(m.id) + "</code> — " + attt_e_(m.codes.join(", ")) +
               (m.s || m.o ? " <i>(" + attt_e_([m.s, m.o].filter(Boolean).join(" · ")) + ")</i>" : ""));
  });
  if (order.length > ATTT_DIGEST_MAX_LINES) lines.push("… and " + (order.length - ATTT_DIGEST_MAX_LINES) + " more (see AttFlagLog).");
  return lines.join("\n");
}

// ---------- flag queue (CacheService) ----------

// The flag queue uses the USER lock, not the script lock (2026-11-04, docs/attendance/decisions.md F5). The web app executes as the
// owner, so every request shares this one user lock, but it is a different lock from the script lock that check-ins and every
// Code.gs quiz/homework submission queue on. Before, each flagged check-in queued for the script lock a second time (up to 3 s), so a
// burst of flagged check-ins halved check-in throughput. Still best effort: if the lock is not had in time the queue is updated anyway.
function attt_withLock_(fn) {
  var lock = null, got = false;
  try { lock = LockService.getUserLock(); got = lock.tryLock(3000); } catch (e) { got = false; }
  try { return fn(); } // best effort even if the lock was not obtained
  finally { if (got) { try { lock.releaseLock(); } catch (e) { /* ignore */ } } }
}

function attt_enqueueFlag_(d) {
  var codes = attt_codes_(d.flags);
  if (!codes.length) return;
  if (!ATTT_NOTIFY_SOFT_FLAGS) codes = codes.filter(function (c) { return !Object.prototype.hasOwnProperty.call(ATTF_SOFT, c); });   // D28: notes never reach Telegram
  if (!codes.length) return;
  var item = { t: Date.now(), s: d.session_id || "", id: d.student_id || "", f: codes, o: d.owner_name || "" };
  if (d.dist_m !== undefined && d.dist_m !== null && d.dist_m !== "") item.d = d.dist_m;
  attt_withLock_(function () {
    var cache = CacheService.getScriptCache();
    var q = [];
    try { q = JSON.parse(cache.get(ATTT_QUEUE_KEY) || "[]"); } catch (e) { q = []; }
    q.push(item);
    if (q.length > ATTT_QUEUE_MAX) q = q.slice(q.length - ATTT_QUEUE_MAX);
    cache.put(ATTT_QUEUE_KEY, JSON.stringify(q), ATTT_QUEUE_TTL_SEC);
  });
}

function attt_drainQueue_() {
  return attt_withLock_(function () {
    var cache = CacheService.getScriptCache();
    var q = [];
    try { q = JSON.parse(cache.get(ATTT_QUEUE_KEY) || "[]"); } catch (e) { q = []; }
    if (q.length) cache.remove(ATTT_QUEUE_KEY);
    return q;
  });
}

// ---------- public API ----------

/** Never throws. Call outside the attendance lock. */
function att_notify_(event, data) {
  try {
    data = data || {};
    switch (String(event)) {
      case "session_start":
        attt_send_(attt_fmtSessionStart_(data));
        break;
      case "session_close":
        try { att_flushDigest(); } catch (e1) { attt_log_("att_notify_ pre-close flush failed: " + e1); }
        attt_send_(attt_fmtSessionClose_(data));
        break;
      case "device_request":
        attt_send_(attt_fmtDeviceRequest_(data), {
          inline_keyboard: [[
            { text: "✅ Approve", callback_data: "ad:" + data.req_id },
            { text: "❌ Deny", callback_data: "dd:" + data.req_id }
          ]]
        });
        break;
      case "flag":
        attt_enqueueFlag_(data);
        break;
      case "digest":
        if ((data.items || []).length) attt_send_(attt_fmtDigest_(data));
        break;
      default:
        attt_log_("att_notify_: unknown event " + event);
    }
  } catch (e) {
    attt_log_("att_notify_(" + event + ") failed: " + e);
  }
}

/** Time-trigger target. Sends one digest if anything is queued; returns the number of queued check-ins. */
function att_flushDigest() {
  var items = attt_drainQueue_();
  if (!items || !items.length) return 0;
  att_notify_("digest", { items: items });
  return items.length;
}

/** Run once from the editor (needs authorisation). Idempotent: replaces any existing flush trigger. */
function att_installTrigger() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === ATTT_TRIGGER_FN) { ScriptApp.deleteTrigger(t); removed++; }
  });
  // Apps Script recurring triggers cannot be shorter than 1 minute (everyMinutes accepts 1, 5, 10, 15, 30).
  ScriptApp.newTrigger(ATTT_TRIGGER_FN).timeBased().everyMinutes(1).create();
  return "Installed " + ATTT_TRIGGER_FN + " every 1 minute (replaced " + removed + " old trigger(s)).";
}

/** Plain-text verdict for editMessageText (no parse_mode, so no escaping). */
function att_decideFromTelegram_(reqId, approve) {
  var decision = approve ? "approve" : "deny";
  try {
    var res = att_applyDecision_(String(reqId), decision);
    if (res && res.ok === false) {
      return "\u26a0\ufe0f Request " + reqId + " not " + (approve ? "approved" : "denied") + ": " + (res.error || res.code || "unknown error");
    }
    return (approve ? "\u2705 Approved" : "\u274c Denied") + " device change " + reqId;
  } catch (e) {
    attt_log_("att_decideFromTelegram_ failed: " + e);
    return "\u26a0\ufe0f Could not " + decision + " request " + reqId + ": " + (e && e.message ? e.message : e);
  }
}

/** Webhook for the NEW bot. URL must carry ?att_tg=<ATT_TG_SECRET>; tapper must be in ATT_TG_ADMIN_IDS. */
function att_handleTelegram_(e, update) {
  try {
    var secret = attt_prop_("ATT_TG_SECRET");
    if (!secret || !e || !e.parameter || e.parameter.att_tg !== secret) return attt_json_({ ok: true });
    var cq = update && update.callback_query;
    if (!cq || !cq.from || !cq.data) return attt_json_({ ok: true });
    if (attt_adminIds_().indexOf(String(cq.from.id)) === -1) return attt_json_({ ok: true });
    var m = /^(ad|dd):(\S+)$/.exec(String(cq.data));
    if (!m) return attt_json_({ ok: true });
    // Apps Script answers POSTs with a redirect, Telegram retries; handle each update_id once.
    var seenKey = "attu:" + update.update_id, cache = CacheService.getScriptCache();
    if (cache.get(seenKey)) return attt_json_({ ok: true });
    cache.put(seenKey, "1", 21600);
    attt_call_("answerCallbackQuery", { callback_query_id: cq.id });   // clear the spinner first
    var approve = m[1] === "ad", verdict = att_decideFromTelegram_(m[2], approve);
    var chatId = cq.message && cq.message.chat ? cq.message.chat.id : cq.from.id;
    if (cq.message) {
      attt_call_("editMessageText", { chat_id: chatId, message_id: cq.message.message_id,
        text: String(cq.message.text || "") + "\n\n" + verdict, entities: cq.message.entities || [] });
    } else {
      attt_call_("sendMessage", { chat_id: chatId, text: verdict });
    }
  } catch (err) { attt_log_("att_handleTelegram_ failed: " + err); }
  return attt_json_({ ok: true });
}

/** The single hook for Code.gs.doPost: returns an output for attendance traffic, null for everything else. */
function att_route_(e, payload) {
  try {
    if (e && e.parameter && e.parameter.att_tg !== undefined) return att_handleTelegram_(e, payload);
    if (payload && String(payload.action || "").indexOf("att_") === 0) return attt_json_(att_dispatch_(payload));
  } catch (err) { attt_log_("att_route_ failed: " + err); return attt_json_({ ok: false, error: "Server error", code: "SERVER_ERROR" }); }
  return null;
}

/** Run once: creates ATT_TG_SECRET and tells you what is still missing. */
function att_setupTelegram() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty("ATT_TG_SECRET")) p.setProperty("ATT_TG_SECRET", (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""));
  var missing = ["ATT_TG_BOT_TOKEN", "ATT_TG_ADMIN_IDS"].filter(function (k) { return !p.getProperty(k); });
  var msg = missing.length ? "STILL MISSING Script Properties: " + missing.join(", ") : "Telegram properties OK. Next: run att_setWebhook()";
  Logger.log("att_setupTelegram: " + msg);
  return msg;
}

/** Run once after deploying: points the NEW bot's webhook at the web app (tapping Approve/Deny then works). */
function att_setWebhook() {
  var secret = attt_prop_("ATT_TG_SECRET");
  if (!secret) throw new Error("Run att_setupTelegram() first");
  var base = attt_prop_("ATT_WEBAPP_URL") || ATT_DEFAULT_WEBAPP_URL;
  var res = attt_call_("setWebhook", { url: base + "?att_tg=" + secret, allowed_updates: ["callback_query"], drop_pending_updates: true });
  Logger.log("att_setWebhook: " + JSON.stringify(res));
  return res;
}

/** Shows what Telegram thinks the webhook is (pending count, last error). */
function att_webhookInfo() {
  var r = attt_call_("getWebhookInfo", {});
  Logger.log("att_webhookInfo: " + JSON.stringify(r));
  return r;
}

/** Dev helper (run from the editor): sample request with buttons + sample flag digest. */
function att_testTelegram() {
  att_notify_("device_request", { req_id: "R-TEST", student_id: "20240001", name: "Test Student", fp_match: true });
  att_notify_("flag", { session_id: "S-TEST", student_id: "20240002", flags: ["GEO_FAR", "REPEATED"], dist_m: 312 });
  att_notify_("flag", { session_id: "S-TEST", student_id: "20240003", flags: ["GEO_DENIED"] });
  return "sent; digest flushed " + att_flushDigest() + " queued check-in(s)";
}

/* ===========================================================================
 * ATTENDANCE MULTI-USER ACCOUNTS (merged from the former AttUsers.gs; one file now): accounts and authentication (Session 2, MASTER_PLAN_ATTENDANCE_MULTIUSER §4.4-§4.6).
 * Lives in AttendanceAll.gs: the Apps Script project is just Code.gs + AttendanceAll.gs. No Code.gs change is needed
 * (att_route_ already sends every att_* action to att_dispatch_).
 *
 * Public surface:
 *   att_login_(p)            {password}            -> {ok, token, user, expires_at}   (public)
 *   att_me_(p, u)            any signed-in caller  -> {ok, user}
 *   att_userCreate_(p, u)    admin  {name}         -> {ok, user, password}            (password shown ONCE)
 *   att_users_(p, u)         admin                 -> {ok, users}                      (never includes hashes)
 *   att_userUpdate_(p, u)    admin  {user_id, name?, status?}
 *   att_userReset_(p, u)     admin  {user_id}      -> {ok, user, password}            (new password shown ONCE)
 *   att_auth_(p)             internal: {ok:true, user} | {ok:false, err}
 *
 * Token  = "u1." + base64url({u,r,e,v}) + "." + HMAC(master, "ut:" + payload).slice(0,32)
 *          u = user_id, r = role (always "teacher": a signed token can NEVER grant admin), e = expiry (epoch s), v = first 8 hex of pw_hash
 *          (v makes a password reset kill that user's old tokens). TTL 12 h.
 * pw_hash = HMAC-SHA256(ATT_MASTER_SECRET, canonical password). Passwords are system-generated (20 chars from a 32-symbol
 *          alphabet = 100 bits, shown as XXXXX-XXXXX-XXXXX-XXXXX); the canonical form is upper-case letters/digits only,
 *          so typing it in lower case or without the dashes still works.
 * The raw ADMIN_TOKEN keeps working in the same `token` field and resolves to role "admin" (backward compatible).
 * =========================================================================== */

var ATTU_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols, no 0/O/1/I
var ATTU_PW_LEN = 20;

/* ───────── passwords ───────── */
function att_pwCanon_(pw) { return String(pw == null ? "" : pw).toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function att_pwHash_(pw, master) { return att_hmacHex_(master || att_masterSecret_(), att_pwCanon_(pw)); }
/** Random bytes from UUIDv4 (CSPRNG-backed). The 2 fixed nibbles of each UUID (version, variant) are skipped. */
function att_randBytes_(n) {
  var out = [];
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, "");
    hex = hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);   // drop the version + variant nibbles -> 30 random hex digits
    for (var i = 0; i + 1 < hex.length && out.length < n; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
  }
  return out;
}
/** 20 random symbols, shown in groups of 5: "K7M2Q-XH9TD-3WPRA-6NBYE". */
function att_genPassword_() {
  var b = att_randBytes_(ATTU_PW_LEN), s = "";
  for (var i = 0; i < b.length; i++) s += ATTU_ALPHABET.charAt(b[i] % 32);   // 256 % 32 == 0: no modulo bias
  return s.replace(/(.{5})(?=.)/g, "$1-");
}

/* ───────── signed user tokens ───────── */
function att_userTokenMake_(userId, pv, expSec, master) {
  var body = JSON.stringify({ u: String(userId), r: "teacher", e: expSec, v: String(pv || "") });
  var b64 = Utilities.base64EncodeWebSafe(body, Utilities.Charset.UTF_8).replace(/=+$/, "");
  return "u1." + b64 + "." + att_hmacHex_(master || att_masterSecret_(), "ut:" + b64).slice(0, 32);
}
/** {u,r,e,v} for a validly signed, unexpired token, else null. */
function att_userTokenCheck_(token, master, nowSec) {
  try {
    var parts = String(token || "").split(".");
    if (parts.length !== 3 || parts[0] !== "u1" || !parts[1]) return null;
    var sig = att_hmacHex_(master || att_masterSecret_(), "ut:" + parts[1]).slice(0, 32);
    if (!att_eq_(sig, parts[2])) return null;
    var padded = parts[1] + ["", "===", "==", "="][parts[1].length % 4];
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString());
    if (typeof o.u !== "string" || !o.u || typeof o.e !== "number") return null;
    if (o.e <= (nowSec != null ? nowSec : Math.floor(Date.now() / 1000))) return null;
    return o;
  } catch (e) { return null; }
}

/* ───────── user rows ───────── */
function att_userPublic_(r) { return { user_id: r.user_id, name: r.name, status: r.status, created_at: r.created_at, last_login: r.last_login }; }
/** {name,status,pv} for a user id (cached CACHE_SEC), or null. This is the "still active?" check made on EVERY call. */
function att_userState_(id) {
  id = String(id || ""); if (!id) return null;
  var c = att_cget_("att:u:" + id); if (c) return c;
  var r = att_rows_("AttUsers").filter(function (x) { return x.user_id === id; })[0];
  if (!r) return null;
  var st = { name: r.name, status: r.status, pv: String(r.pw_hash || "").slice(0, 8) };
  att_cput_("att:u:" + id, st); return st;
}
/** user_id -> display name for every account (+ the built-in admin). */
function att_userNames_() {
  var m = {}; m[ATT_C.ADMIN_ID] = ATT_C.ADMIN_NAME;
  att_rows_("AttUsers").forEach(function (r) { m[r.user_id] = r.name; });
  return m;
}

/* ───────── auth ───────── */
/** Resolves p.token to a caller. Never throws for bad input.
 *  -> {ok:true, user:{user_id,name,role}} | {ok:false, err:{ok:false, code}} (UNAUTHORIZED | USER_DISABLED) */
function att_auth_(p) {
  var t = String((p && p.token) || "");
  if (!t) return { ok: false, err: att_err_("UNAUTHORIZED", "Unauthorized") };
  var at = att_adminToken_();
  if (at && att_eq_(t, at)) return { ok: true, user: att_adminUser_() };
  var o = att_userTokenCheck_(t);
  if (!o) return { ok: false, err: att_err_("UNAUTHORIZED", "Unauthorized") };
  var st = att_userState_(o.u);
  if (!st) return { ok: false, err: att_err_("UNAUTHORIZED", "Unauthorized") };
  if (st.status !== "active") return { ok: false, err: att_err_("USER_DISABLED", "This account is disabled") };
  if (String(o.v || "") !== st.pv) return { ok: false, err: att_err_("UNAUTHORIZED", "Session expired, sign in again") };   // password was reset
  return { ok: true, user: { user_id: o.u, name: st.name, role: "teacher" } };
}

/** Login throttle. Apps Script exposes no client IP, so the lock is GLOBAL (plan §4.5, accepted trade-off). */
function att_loginLocked_() {
  var l = att_cget_("att:lock");
  if (!l) return 0;
  var left = Math.ceil((l.until - Date.now()) / 1000);
  return left > 0 ? left : 0;
}
function att_loginFail_() {
  var now = Date.now(), f = att_cget_("att:lf");
  if (!f || now - f.t0 > ATT_C.LOGIN_WINDOW_SEC * 1000) f = { n: 0, t0: now };
  f.n++;
  if (f.n >= ATT_C.LOGIN_MAX_FAILS) {
    try { CacheService.getScriptCache().put("att:lock", JSON.stringify({ until: now + ATT_C.LOGIN_LOCK_SEC * 1000 }), ATT_C.LOGIN_LOCK_SEC); } catch (e) {}
    att_cdel_("att:lf");
    return;
  }
  var ttl = Math.max(1, ATT_C.LOGIN_WINDOW_SEC - Math.floor((now - f.t0) / 1000));
  try { CacheService.getScriptCache().put("att:lf", JSON.stringify(f), ttl); } catch (e) {}
}

/** "u-1a2b3c4d", "1A2B3C4D" -> "U-1A2B3C4D"; anything else -> "". */
function att_userIdCanon_(v) {
  var m = /^(?:U-?)?([0-9A-F]{8})$/.exec(String(v == null ? "" : v).toUpperCase().replace(/\s+/g, ""));
  return m ? "U-" + m[1] : "";
}
/** Sign-in with the teacher ID + password (2026-11-16, decisions D17). Wrong passwords are counted PER ID, so nobody can lock every
 *  teacher out by typing rubbish: only the account whose ID is being guessed pauses (LOGIN_MAX_FAILS in LOGIN_WINDOW_SEC -> LOGIN_LOCK_SEC). */
function att_loginById_(p) {
  var bad = att_err_("BAD_PASSWORD", "Wrong ID or password");
  var id = att_userIdCanon_(p.user_id); if (!id) return bad;
  var lk = att_cget_("att:lock:" + id), left = lk ? Math.ceil((lk.until - Date.now()) / 1000) : 0;
  if (left > 0) { var e = att_err_("LOCKED", "Too many failed attempts for this ID. Try again in " + Math.ceil(left / 60) + " min."); e.retry_after_sec = left; return e; }
  var u = att_rows_("AttUsers").filter(function (x) { return x.user_id === id; })[0];
  if (!u) return bad;   // an ID that does not exist has nothing to lock
  var canon = att_pwCanon_(p.password), h = canon.length >= 8 ? att_pwHash_(canon) : "";
  if (!h || !att_eq_(h, String(u.pw_hash || ""))) {
    var now = Date.now(), f = att_cget_("att:lf:" + id), c = CacheService.getScriptCache();
    if (!f || now - f.t0 > ATT_C.LOGIN_WINDOW_SEC * 1000) f = { n: 0, t0: now };
    f.n++;
    try {
      if (f.n >= ATT_C.LOGIN_MAX_FAILS) { c.put("att:lock:" + id, JSON.stringify({ until: now + ATT_C.LOGIN_LOCK_SEC * 1000 }), ATT_C.LOGIN_LOCK_SEC); c.remove("att:lf:" + id); }
      else c.put("att:lf:" + id, JSON.stringify(f), Math.max(1, ATT_C.LOGIN_WINDOW_SEC - Math.floor((now - f.t0) / 1000)));
    } catch (e2) {}
    return bad;
  }
  if (u.status !== "active") return att_err_("USER_DISABLED", "This account is disabled");
  att_cdel_("att:lf:" + id);
  att_withLock_(function () { att_update_("AttUsers", u._row, { last_login: att_iso_() }); return true; });
  var exp = Math.floor(Date.now() / 1000) + ATT_C.USER_TOKEN_TTL_SEC;
  return att_ok_({ token: att_userTokenMake_(u.user_id, h.slice(0, 8), exp), user: { user_id: u.user_id, name: u.name, role: "teacher" }, expires_at: exp * 1000 });
}

function att_login_(p) {
  // With an ID: counted per ID. Without one (a dashboard page cached from before 2026-11-16): the old password-only path and its shared lock-out.
  if (p && p.user_id != null && String(p.user_id) !== "") return att_loginById_(p);
  var left = att_loginLocked_();
  if (left) { var lk = att_err_("LOCKED", "Too many failed attempts. Try again in " + Math.ceil(left / 60) + " min."); lk.retry_after_sec = left; return lk; }
  var canon = att_pwCanon_(p && p.password);
  if (canon.length < 8) { att_loginFail_(); return att_err_("BAD_PASSWORD", "Wrong password"); }
  var h = att_pwHash_(canon), match = null;
  att_rows_("AttUsers").forEach(function (u) { if (att_eq_(h, String(u.pw_hash || "")) && !match) match = u; });   // compares ALL rows: no early exit
  if (!match) { att_loginFail_(); return att_err_("BAD_PASSWORD", "Wrong password"); }
  if (match.status !== "active") return att_err_("USER_DISABLED", "This account is disabled");
  att_withLock_(function () { att_update_("AttUsers", match._row, { last_login: att_iso_() }); return true; });
  var exp = Math.floor(Date.now() / 1000) + ATT_C.USER_TOKEN_TTL_SEC;
  return att_ok_({ token: att_userTokenMake_(match.user_id, h.slice(0, 8), exp), user: { user_id: match.user_id, name: match.name, role: "teacher" }, expires_at: exp * 1000 });
}

function att_me_(p, u) { return att_ok_({ user: { user_id: u.user_id, name: u.name, role: u.role } }); }

/* ───────── admin: user management ───────── */
function att_cleanName_(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, ATT_C.NAME_MAX); }

function att_userCreate_(p, u) {
  var name = att_cleanName_(p.name);
  if (name.length < 2) return att_err_("BAD_REQUEST", "Name is required");
  if (name.toLowerCase() === ATT_C.ADMIN_NAME.toLowerCase()) return att_err_("BAD_REQUEST", "That name is reserved");
  var out = null;
  var res = att_withLock_(function () {
    var rows = att_rows_("AttUsers"), taken = {}, ids = {}, pw, h;
    rows.forEach(function (r) { taken[r.pw_hash] = 1; ids[r.user_id] = 1; });
    do { pw = att_genPassword_(); h = att_pwHash_(pw); } while (taken[h]);
    var id; do { id = "U-" + att_hex_(att_randBytes_(4)).toUpperCase(); } while (ids[id]);
    var row = { user_id: id, name: name, pw_hash: h, status: "active", created_at: att_iso_(), last_login: "" };
    att_append_("AttUsers", row);
    out = { user: att_userPublic_(row), password: pw };
    return att_ok_(out);
  });
  return res;
}

function att_users_() {
  var rows = att_rows_("AttUsers").map(att_userPublic_);
  rows.sort(function (a, b) { return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0; });
  return att_ok_({ users: rows });
}

function att_userUpdate_(p) {
  var id = String(p.user_id || ""), upd = {};
  if (p.name !== undefined) {
    var name = att_cleanName_(p.name);
    if (name.length < 2) return att_err_("BAD_REQUEST", "Name is required");
    if (name.toLowerCase() === ATT_C.ADMIN_NAME.toLowerCase()) return att_err_("BAD_REQUEST", "That name is reserved");
    upd.name = name;
  }
  if (p.status !== undefined) {
    var st = String(p.status);
    if (st !== "active" && st !== "disabled") return att_err_("BAD_REQUEST", "status must be active|disabled");
    upd.status = st;
  }
  if (!Object.keys(upd).length) return att_err_("BAD_REQUEST", "Nothing to update");
  var res = att_withLock_(function () {
    var r = att_rows_("AttUsers").filter(function (x) { return x.user_id === id; })[0];
    if (!r) return att_err_("NO_USER");
    att_update_("AttUsers", r._row, upd);
    var o = att_userPublic_(r); Object.keys(upd).forEach(function (k) { o[k] = upd[k]; });
    return att_ok_({ user: o });
  });
  if (res.ok) att_cdel_("att:u:" + id);   // script cache is shared by every execution: a disabled user is out immediately
  return res;
}

function att_userReset_(p) {
  var id = String(p.user_id || ""), pw = null;
  var res = att_withLock_(function () {
    var rows = att_rows_("AttUsers"), r = rows.filter(function (x) { return x.user_id === id; })[0];
    if (!r) return att_err_("NO_USER");
    var taken = {}; rows.forEach(function (x) { taken[x.pw_hash] = 1; });
    var h; do { pw = att_genPassword_(); h = att_pwHash_(pw); } while (taken[h]);
    att_update_("AttUsers", r._row, { pw_hash: h });
    return att_ok_({ user: att_userPublic_(r), password: pw });
  });
  if (res.ok) att_cdel_("att:u:" + id);
  return res;
}
