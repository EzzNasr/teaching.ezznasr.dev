// Students: the Students tab. Finding a student by phone, sessions, and the rules for a valid phone number.

// The Students tab. Found by a remembered tab id, NOT by position, so adding or
// re-ordering tabs in the spreadsheet can't change which tab is "Students".
// First use pins it: the tab named "Students" if there is one, otherwise the
// first tab (what older versions always used). If the pinned tab has been
// deleted we stop with a clear message rather than silently guess another tab.
function _studentsSheet() {
  var ss = _ss();
  var sheets = ss.getSheets();
  var props = _props();
  var pin = props.getProperty("STUDENTS_TAB_PIN") || "";   // "<spreadsheet id>|<tab id>"
  var parts = pin.split("|");
  if (parts.length === 2 && parts[0] === ss.getId()) {
    for (var i = 0; i < sheets.length; i++) {
      if (String(sheets[i].getSheetId()) === parts[1]) return sheets[i];
    }
    throw new Error("The Students tab is missing from the spreadsheet (it may have been deleted or moved). " +
      "Restore it from a backup, or clear the STUDENTS_TAB_PIN script property to pick a tab again.");
  }
  var sheet = ss.getSheetByName("Students") || sheets[0];
  props.setProperty("STUDENTS_TAB_PIN", ss.getId() + "|" + sheet.getSheetId());
  return sheet;
}

// Reading/writing the Students tab. The header row is created on first use,
// and any of the later-added columns are appended if the tab predates them.
// Nothing here formats cells any more — that used to re-format the ENTIRE
// phone column on every request. Formatting is done by setupSheets() (once)
// and per row by _appendByHeader() when a row is written.
function _students() {
  var sheet = _studentsSheet();
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["phone", "password_hash", "display_name", "created_at", "session_token", "is_admin", "year", "parent_phone"]);
  } else {
    _ensureStudentColumns(sheet);
  }
  return sheet;
}

// Adds session_token/is_admin headers to a Students sheet that predates
// this change, without touching any already-registered rows. Set
// is_admin to TRUE on your own row by hand in the Sheet UI — nothing
// web-facing ever writes that column.
function _ensureStudentColumns(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  // "year" and "parent_phone" added later than session_token/is_admin —
  // same additive pattern: each appends as a new column, never touches
  // existing rows. Blank for anyone who registered before the field
  // existed; the dashboard treats a blank value as "unknown", not a guess.
  ["session_token", "is_admin", "year", "parent_phone"].forEach(function (col) {
    if (headers.indexOf(col) === -1) {
      sheet.getRange(1, sheet.getLastColumn() + 1).setValue(col);
    }
  });
}

// Header name -> 1-based column number for the Students tab, so nothing depends
// on column ORDER (you can insert a "Notes" column, or drag columns around).
// A missing core header is a readable error, never a silent write to the wrong cell.
var STUDENT_CORE_COLS = ["phone", "password_hash", "display_name", "session_token"];

function _studentCols(headers) {
  var c = {};
  headers.forEach(function (h, i) {
    h = String(h).trim();
    if (h !== "" && !c.hasOwnProperty(h)) c[h] = i + 1;     // first occurrence wins
  });
  STUDENT_CORE_COLS.forEach(function (n) {
    if (!c[n]) {
      throw new Error('The Students sheet is missing the "' + n + '" column (renamed or deleted?). ' +
        "Restore it from a backup or put the header back.");
    }
  });
  return c;
}

function _isTruthyFlag(v) {
  return v === true || String(v).toUpperCase() === "TRUE";
}

// -- Phone numbers -------------------------------------------------------------
// Digits only. Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits are
// converted to 0-9 first: a student on an Arabic keyboard types the former, and
// stripping "everything that isn't 0-9" used to leave them with no number at all.
// The stored phone column keeps whatever the student typed, so this is only
// the lenient match key. Mirrored by normalizeDigits() in auth.js.
function _normalizePhone(s) {
  return String(s == null ? "" : s)
    .replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x0660; })
    .replace(/[\u06F0-\u06F9]/g, function (d) { return d.charCodeAt(0) - 0x06F0; })
    .replace(/[^0-9]/g, "");
}

// The one canonical form we STORE for an Egyptian mobile: 01XXXXXXXXX.
// "+20 101 234 5678", "0020 1012345678", "201012345678", "+2001012345678" and
// "1012345678" (leading 0 lost) all become "01012345678". Anything that doesn't
// look like an Egyptian mobile (a landline, a foreign number) is returned as
// plain digits, unchanged. Mirrored by canonicalPhone() in auth.js.
function _canonicalPhone(s) {
  var d = _normalizePhone(s);
  var m = /^(?:0020|20)(0?1\d{9})$/.exec(d);
  if (m) d = m[1];
  if (/^1[0125]\d{8}$/.test(d)) d = "0" + d;
  return d;
}

// An Egyptian mobile stored as a number loses its leading 0 (1012345678).
function _restoreLeadingZero(s) {
  var t = String(s);
  return /^1[0125]\d{8}$/.test(t) ? "0" + t : t;
}

function _firstName(n) {
  return String(n == null ? "" : n).trim().split(/\s+/)[0] || "";
}

// Two phone numbers are the same student when they are identical, or — for
// numbers of 10+ digits — when their LAST 10 digits are equal. That still
// survives the leading-0 drop ("1012345678" vs "01012345678") and a country
// code ("+20…" vs "0…"). A short or partial number (7-9 digits) that merely
// happens to be the tail of someone else's number is no longer treated as
// that person (the old rule did, so a typo could open a stranger's account
// page). Shorter numbers from older accounts must match exactly.
function _phonesMatch(a, b) {
  var da = _normalizePhone(a), db = _normalizePhone(b);
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.length < 10 || db.length < 10) return false;
  return da.slice(-10) === db.slice(-10);
}

// The OLD rule (identical, or one number is the 7+ digit tail of the other). Kept ONLY so
// findPhoneCollisions() can show what changes on your real data.
function _phonesMatchLegacy(a, b) {
  var da = _normalizePhone(a), db = _normalizePhone(b);
  if (!da || !db) return false;
  if (da === db) return true;
  var shorter = da.length <= db.length ? da : db;
  var longer = da.length <= db.length ? db : da;
  return shorter.length >= 7 && longer.slice(-shorter.length) === shorter;
}

// Returns {row, cols, phone, password_hash, display_name, created_at,
// session_token, is_admin, year, parent_phone} for the first matching row
// (1-indexed, header is row 1), or null. `cols` is the header -> column map, so
// callers write with found.cols.password_hash, never a hard-coded number.
function _findStudentRow(sheet, phone) {
  var target = _normalizePhone(phone);
  if (!target) return null;
  var values = sheet.getDataRange().getValues();
  if (!values.length) return null;
  var c = _studentCols(values[0]);
  for (var i = 1; i < values.length; i++) {
    if (_phonesMatch(values[i][c.phone - 1], target)) {
      var row = values[i];
      var get = function (name) { return c[name] ? row[c[name] - 1] : ""; };
      return {
        row: i + 1,
        cols: c,
        phone: get("phone"),
        password_hash: get("password_hash"),
        display_name: get("display_name"),
        created_at: get("created_at"),
        session_token: get("session_token") || null,
        is_admin: _isTruthyFlag(get("is_admin")),
        year: get("year") || null,
        parent_phone: get("parent_phone") || null,
        role: String(get("role") == null ? "" : get("role")).trim().toLowerCase(),
      };
    }
  }
  return null;
}
