// Accounts: register, sign in, profile, the older password reset by parent phone, how passwords are stored, and the check
// that a dashboard request comes from the owner, a teacher or an assistant (_requireAdminAny).

// -- Session/admin checks (dashboards) --------------------------------------
// Neither of these is the ADMIN_TOKEN scheme used by upload_attachment
// below — that stays exactly as-is, gating only the desktop app's uploads.
// Dashboards authenticate the same way every student does: phone+password
// via login_student, which hands back a session_token. is_admin is a flag
// only ever set by hand in the Sheet, never by any web-facing action.

function _requireStudentSession(payload) {
  if (!payload.student_id || !payload.session_token) throw new Error("Missing session.");
  var values = _students().getDataRange().getValues();
  var c = _studentCols(values[0]);
  var target = _normalizePhone(payload.student_id);
  for (var i = 1; i < values.length; i++) {
    if (_phonesMatch(values[i][c.phone - 1], target)) {
      if (String(values[i][c.session_token - 1]) === String(payload.session_token)) return true;
      throw new Error("Session expired or invalid — please log in again.");
    }
  }
  throw new Error("No matching student.");
}

function _requireAdminSession(payload) {
  if (!payload.student_id || !payload.session_token) throw new Error("Missing session.");
  var values = _students().getDataRange().getValues();
  var c = _studentCols(values[0]);
  var target = _normalizePhone(payload.student_id);
  for (var i = 1; i < values.length; i++) {
    if (_phonesMatch(values[i][c.phone - 1], target)) {
      var isAdmin = c.is_admin ? _isTruthyFlag(values[i][c.is_admin - 1]) : false;
      var tokenOk = String(values[i][c.session_token - 1]) === String(payload.session_token);
      if (tokenOk && isAdmin) return true;
      // Phase 3 (Phase3_Roles.gs): a valid, non-stale ASSISTANT passes ONLY for an action on P3_STAFF_ALLOW.
      // is_admin stays blank for them, so every other check (and every non-listed action) still refuses.
      if (tokenOk && !isAdmin && typeof p3_assistantAllows === "function" && p3_assistantAllows(values[i], c, payload)) return true;
      if (tokenOk && !isAdmin && typeof p4_teacherAllows === "function" && p4_teacherAllows(values[i], c, payload)) return true;
      throw new Error("Not authorized.");
    }
  }
  throw new Error("Not authorized.");
}

// Returns only the FIRST name: a mistyped digit that lands on a real classmate
// then shows "Welcome back, Sara" (easy to notice: "Not you?") instead of
// handing the full name of a stranger to anyone who types a number.
function handleCheckStudent(payload) {
  if (!payload.phone) throw new Error("Missing phone number.");
  var sheet = _students();
  var found = _findStudentRow(sheet, payload.phone);
  return { ok: true, known: !!found, display_name: found ? _firstName(found.display_name) : null };
}

function handleRegisterStudent(payload) {
  if (!payload.phone || !payload.password_hash) throw new Error("Missing phone or password.");
  // Locked: the row is written by header name at "last row + 1", so two
  // registrations arriving together must not pick the same row (and a
  // double-tap must not create two accounts).
  var res = _withLock(function () {
    var sheet = _students();
    var existing = _findStudentRow(sheet, payload.phone);
    if (existing) throw new Error("An account with that phone number already exists — log in instead.");
    var phone = _canonicalPhone(payload.phone) || String(payload.phone).trim();
    var displayName = String(payload.display_name || phone).trim();
    // Cairo local time, not UTC — new Date().toISOString() is always UTC.
    var createdAt = Utilities.formatDate(new Date(), "Africa/Cairo", "yyyy-MM-dd HH:mm:ss");
    var token = Utilities.getUuid();
    // year ("Senior 1" / "Senior 2") and parent_phone are both asked at
    // registration only, never at login — neither required here so a stale
    // cached auth.js mid-rollout can still register students, just without
    // these on file yet.
    var year = String(payload.year || "");
    var parentPhone = payload.parent_phone ? (_canonicalPhone(payload.parent_phone) || String(payload.parent_phone).trim()) : "";
    // Written by header name with text formatting applied first, so a name
    // like "123" or a phone with a leading 0 is stored exactly as typed.
    // is_admin is always blank on a fresh registration — the flag can only
    // ever be set by hand, directly in the Sheet (see the setup comment at
    // the top of this file), never through any web-facing action.
    _appendByHeader(sheet, {
      phone: phone, password_hash: payload.password_hash, display_name: displayName,
      created_at: createdAt, session_token: token, is_admin: "", year: year, parent_phone: parentPhone,
    });
    return { ok: true, student_id: _normalizePhone(phone), student_name: displayName, session_token: token, year: year, parent_phone: parentPhone, is_admin: false };
  });
  if (res && res.ok) {
    _notifyAdmin("\ud83c\udd95 <b>New student</b>\n\n\ud83d\udc64 " + _esc(res.student_name) + "\n\ud83d\udcf1 " + _esc(res.student_id) +
      (res.year ? "\n\ud83c\udf93 " + _esc(res.year) : ""));
  }
  return res;
}

// Wrong-password limit per account. Without it anyone could script thousands of
// guesses a minute against a phone number (passwords can be as short as 4
// characters). The attempt is counted BEFORE the password is checked, under a
// lock, so a burst of parallel guesses can't all slip through on the same
// count; a correct password clears the counter. "Forgot password?" is not
// affected, so a locked-out student can still get back in.
var LOGIN_MAX_FAILS = 10;
var LOGIN_LOCK_SECONDS = 1800;   // 30 minutes

function _reserveLoginAttempt(phone) {
  var cache = CacheService.getScriptCache();
  var key = "lg:" + _phoneKey(phone);
  _withLock(function () {
    var fails = parseInt(cache.get(key) || "0", 10);
    if (fails >= LOGIN_MAX_FAILS) {
      throw new Error("Too many wrong passwords. Try again in 30 minutes, or tap \"Forgot password?\".");
    }
    cache.put(key, String(fails + 1), LOGIN_LOCK_SECONDS);
  });
  return key;
}

// A staff row: the owner (is_admin), a teacher or an assistant (any role other than blank / "student").
function _isStaffRow(found) {
  if (!found) return false;
  if (found.is_admin) return true;
  var role = String(found.role == null ? "" : found.role).trim().toLowerCase();
  return role !== "" && role !== "student";
}

// -- Staff password storage (R-SEC02) -----------------------------------------------------------------------
// The browser still sends SHA-256(password) as before (nothing changes for cached pages). For a staff row the
// server stores "s2$<rounds>$<salt>$<hex>", where hex = HMAC-SHA256 with the PASSWORD_PEPPER script property,
// applied <rounds> times to "<salt>:<browser hash>". So the stored cell is no longer something you can sign in
// with, and a copy of the sheet without the pepper cannot be checked offline cheaply.
// - A staff row with the old plain value signs in once with it and is upgraded at that moment.
// - Without PASSWORD_PEPPER (fewer than 16 characters) nothing is upgraded, so deploying before the property is
//   set is harmless. Never change or delete the pepper once rows are upgraded: those staff could not sign in.
// - A staff password set by hand in the sheet (the browser hash, as before) is upgraded at the next sign-in.
var PW_STRONG_PREFIX = "s2$";
var PW_ROUNDS = 2000;

function _pwPepper() {
  var p = _props().getProperty("PASSWORD_PEPPER");
  return p && String(p).length >= 16 ? String(p) : "";
}

function _pwHex(bytes) {
  var s = "";
  for (var i = 0; i < bytes.length; i++) s += ("0" + ((bytes[i] + 256) % 256).toString(16)).slice(-2);
  return s;
}

function _pwDerive(clientHash, salt, rounds, pepper) {
  var h = salt + ":" + String(clientHash);
  for (var i = 0; i < rounds; i++) h = _pwHex(Utilities.computeHmacSha256Signature(h, pepper));
  return h;
}

function _pwIsStrong(stored) {
  return String(stored).indexOf(PW_STRONG_PREFIX) === 0;
}

// The strong form of a browser hash, or "" when no pepper is set.
function _pwMakeStrong(clientHash) {
  var pepper = _pwPepper();
  if (!pepper) return "";
  var salt = Utilities.getUuid().replace(/-/g, "");
  return PW_STRONG_PREFIX + PW_ROUNDS + "$" + salt + "$" + _pwDerive(clientHash, salt, PW_ROUNDS, pepper);
}

function _pwMatches(stored, clientHash) {
  stored = String(stored == null ? "" : stored);
  if (!stored) return false;
  if (!_pwIsStrong(stored)) return p4_safeEq_(stored, String(clientHash));
  var parts = stored.split("$");
  var rounds = parseInt(parts[1], 10);
  if (parts.length !== 4 || !(rounds > 0 && rounds <= 100000) || !parts[2]) return false;
  var pepper = _pwPepper();
  if (!pepper) throw new Error("Sign-in for this account is not available right now. Please tell the teacher.");
  return p4_safeEq_(parts[3], _pwDerive(clientHash, parts[2], rounds, pepper));
}

function handleLoginStudent(payload) {
  if (!payload.phone || !payload.password_hash) throw new Error("Missing phone or password.");
  var sheet = _students();
  var found = _findStudentRow(sheet, payload.phone);
  if (!found) throw new Error("No account found for that phone number — register first.");
  var attemptKey = _reserveLoginAttempt(found.phone);
  if (!_pwMatches(found.password_hash, payload.password_hash)) {
    throw new Error("Incorrect password.");
  }
  CacheService.getScriptCache().remove(attemptKey);
  if (_isStaffRow(found) && !_pwIsStrong(found.password_hash)) {
    var strong = _pwMakeStrong(payload.password_hash);
    if (strong) sheet.getRange(found.row, found.cols.password_hash).setNumberFormat("@").setValue(strong);
  }
  // ONE ACTIVE SESSION PER ACCOUNT: every student login issues a fresh token, which
  // signs out whatever device held the old one (its next call fails the token check
  // and video.js shows "signed in on another device"). This is what stops one paid
  // account being shared across a group. Admin accounts keep their existing token so
  // the teacher can use the dashboards on several devices. Accounts registered before
  // the session_token column existed have no token yet, so they get one here either way.
  var token = found.session_token;
  if (!token || !_isTruthyFlag(found.is_admin)) {
    token = Utilities.getUuid();
    sheet.getRange(found.row, found.cols.session_token).setValue(token);
  }
  // student_name is ALWAYS text — a name Sheets had turned into a number
  // ("123") used to reach the browser as a number and crash the widget.
  return { ok: true, student_id: _normalizePhone(found.phone), student_name: String(found.display_name == null ? "" : found.display_name), session_token: token, year: String(found.year || ""), parent_phone: _restoreLeadingZero(found.parent_phone || ""), is_admin: !!found.is_admin };
}

// Backfills year/parent_phone for accounts that predate those columns (or
// only ever registered through the corner-widget flow before it collected
// them). Token-gated the same way the dashboards are — the client already
// holds a valid session_token from login, no password re-entry needed just
// to fill in two fields.
function handleUpdateProfile(payload) {
  _requireStudentSession(payload);
  if (!payload.year || !payload.parent_phone) throw new Error("Missing year or parent phone number.");
  var sheet = _students();
  var found = _findStudentRow(sheet, payload.student_id);
  if (!found) throw new Error("No matching student.");
  var parentPhone = _canonicalPhone(payload.parent_phone) || String(payload.parent_phone).trim();
  sheet.getRange(found.row, found.cols.year).setNumberFormat("@").setValue(String(payload.year));
  sheet.getRange(found.row, found.cols.parent_phone).setNumberFormat("@").setValue(parentPhone);
  return { ok: true, year: String(payload.year), parent_phone: parentPhone };
}

// -- Password reset, verified by the parent's phone number -------------------
// Interim "forgot password" flow (no email/SMS to pay for): the student
// re-types the parent number they registered with, plus a new password
// (hashed in the browser, same as register/login). Changes ONLY the
// password_hash cell and rotates session_token so any old signed-in session
// is dropped. Nothing else on the row, and nothing in QuizResults/Submissions,
// is touched.
var RESET_MAX_FAILS = 5;        // wrong parent numbers allowed per student...
var RESET_LOCK_SECONDS = 3600;  // ...before resets for that student pause for an hour

function handleResetPassword(payload) {
  // Once the support number is set, knowing the parent's number is no longer enough (SupportReset.gs)
  if (typeof sr_on_ === "function" && sr_on_()) {
    throw new Error("Password reset now goes through Platform Technical Support (الدعم الفني). Refresh the page and press \"Forgot password?\" again.");
  }
  if (!payload.phone || !payload.parent_phone || !payload.new_password_hash) {
    throw new Error("Missing phone, parent phone, or new password.");
  }
  if (_normalizePhone(payload.parent_phone).length < 10) {
    throw new Error("Enter the full parent phone number.");
  }

  return _withLock(function () {
    var cache = CacheService.getScriptCache();
    var cacheKey = "rp:" + _phoneKey(payload.phone);
    var fails = parseInt(cache.get(cacheKey) || "0", 10);
    if (fails >= RESET_MAX_FAILS) {
      throw new Error("Too many attempts. Try again in an hour, or ask your teacher.");
    }

    var sheet = _students();
    var found = _findStudentRow(sheet, payload.phone);

    // Staff accounts (the owner, teachers, assistants: any row with is_admin or a role) are never
    // resettable this way: they see other students' data, so they need a stronger check than a
    // phone number. The owner resets a staff password by hand. (R-SEC04)
    if (found && _isStaffRow(found)) throw new Error("This account can't be reset here.");

    var stored = found ? _phoneKey(found.parent_phone) : "";
    var hasParent = stored.length === 10 && stored !== _phoneKey(found.phone);
    if (found && !hasParent) {
      throw new Error("No parent number on file for this account — ask your teacher to reset it.");
    }

    if (!found || stored !== _phoneKey(payload.parent_phone)) {
      cache.put(cacheKey, String(fails + 1), RESET_LOCK_SECONDS);
      throw new Error("Phone number and parent number don't match.");
    }

    sheet.getRange(found.row, found.cols.password_hash).setNumberFormat("@").setValue(String(payload.new_password_hash));
    var token = Utilities.getUuid();                 // signs out any old sessions
    sheet.getRange(found.row, found.cols.session_token).setValue(token);
    cache.remove(cacheKey);
    cache.remove("lg:" + _phoneKey(found.phone));  // a successful reset also lifts a login pause

    return { ok: true, student_id: _normalizePhone(found.phone), student_name: String(found.display_name == null ? "" : found.display_name),
             session_token: token, year: String(found.year || ""), parent_phone: _restoreLeadingZero(found.parent_phone || ""), is_admin: false };
  });
}

function _safeName(s) {
  return String(s || "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);
}

// Same idea as _safeName but for free-text student names specifically:
// lowercased and trimmed so "Ahmed", "ahmed ", "AHMED" all land next to
// each other in Drive's alphabetical listing instead of scattering by
// literal casing/spacing. Doesn't (and can't, without accounts) tell two
// different students with the same name apart — that's what the email
// field already captured in the metadata is for.
function _slugName(s) {
  return String(s || "unnamed")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]+/g, "")
    .slice(0, 40) || "unnamed";
}
