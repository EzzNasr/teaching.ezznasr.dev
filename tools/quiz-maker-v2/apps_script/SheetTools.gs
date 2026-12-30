// SheetTools: opening the spreadsheets, finding tabs and columns by name, and appending rows without Sheets changing the
// values (Plain Text cells, the 50,000 character limit).

// Right under a Sheets cell's ~50,000-character cap — used to decide
// whether a text submission fits inline in the Submissions sheet or needs
// a truncated preview (full text always still lives in the Drive JSON).
var TEXT_CELL_LIMIT = 49000;

var TZ = "Africa/Cairo";

// Columns written as Plain Text so Sheets never reinterprets them
// (dates -> Date cells, phone digits -> numbers with the leading 0 lost).
var TEXT_COLS = { student_id: 1, date: 1, start_time: 1, end_time: 1, submitted_time: 1 };
var TIME_COLS = { start_time: 1, end_time: 1, submitted_time: 1 };

// Every column whose content must be stored EXACTLY as typed. When a row is
// written these cells are set to Plain Text first, so Sheets can't turn "123"
// into a number, "01111111111" into 1111111111, "1/2" into a date, or a note
// that starts with "=" / "+" / "-" / "@" into a formula. Numeric columns
// (score, total) and the JSON columns are deliberately NOT listed.
var PLAIN_TEXT_HEADERS = {
  // Students
  phone: 1, password_hash: 1, display_name: 1, created_at: 1, session_token: 1, year: 1, parent_phone: 1,
  // QuizResults + Submissions
  student_id: 1, name: 1, subject: 1, lesson: 1, quiz_title: 1, submission_type: 1,
  text: 1, url: 1, note: 1, file_id: 1, file_name: 1,
  date: 1, start_time: 1, end_time: 1, submitted_time: 1, dedupe_key: 1,
  // Videos ("locked" is deliberately NOT here: it is a TRUE/FALSE cell)
  slot: 1, embed_url: 1, updated_at: 1,
  // PayTxns + Payments (PaymentIntake.gs): IDs like 026… and phones must keep their leading 0
  txn_id: 1, from_phone: 1, pay_txn_id: 1,
  // Entitlements + Payments (phone/name/scope-like text must never be reinterpreted)
  scope: 1, expires_at: 1, granted_at: 1, source: 1,
  payment_id: 1, reference: 1, status: 1, decided_at: 1,
  // Groups
  group: 1, added_at: 1,
  // GroupGrants
  group_key: 1, kind: 1, target: 1,
  // Attendance + WatchProgress + GroupSettings + FollowupTemplates ("18:00" must not become a time cell)
  mode: 1, marked_at: 1, first_at: 1, time: 1,
  current_lesson: 1, review_lessons: 1, hw_lessons: 1, quiz_lessons: 1, watch_deadline_override: 1, hw_deadline_override: 1,
  key: 1, body: 1,
};
// Of those, the ones that hold phone numbers (a leading 0 is easily lost).
var PHONE_HEADERS = { phone: 1, parent_phone: 1, student_id: 1 };

// "yyyy-MM-dd" or "yyyy-MM-dd HH:mm:ss" in a time zone. Utilities.formatDate is a call to Google and takes milliseconds, and a
// page may convert thousands of dates. So Google is asked only how far the zone is from UTC, twice per 8 days, and the rest is
// arithmetic. In the 8 days when the clocks change, and for very old dates, Google converts the date itself.
var ZONE_OFFSETS_ = {};
var ZONE_STEP_MS_ = 8 * 86400000;
function _fmt(d, tz, withTime) {
  var ms = d instanceof Date ? d.getTime() : NaN, step = Math.floor(ms / ZONE_STEP_MS_);
  if (ms >= 946684800000) {                                                          // from the year 2000 on
    var offset = _zoneOffset(step, tz);
    if (offset !== null && offset === _zoneOffset(step + 1, tz)) {
      var s = new Date(ms + offset).toISOString();
      return withTime ? s.slice(0, 10) + " " + s.slice(11, 19) : s.slice(0, 10);
    }
  }
  return Utilities.formatDate(d, tz, withTime ? "yyyy-MM-dd HH:mm:ss" : "yyyy-MM-dd");
}

// Milliseconds between the zone's clock and UTC at the start of an 8-day step, or null when Google's answer is not readable.
function _zoneOffset(step, tz) {
  var key = tz + "|" + step;
  if (!ZONE_OFFSETS_.hasOwnProperty(key)) {
    var at = step * ZONE_STEP_MS_, local = Utilities.formatDate(new Date(at), tz, "yyyy-MM-dd HH:mm:ss");
    var utc = Date.parse(String(local).replace(" ", "T") + "Z");
    ZONE_OFFSETS_[key] = isNaN(utc) ? null : utc - at;
  }
  return ZONE_OFFSETS_[key];
}

// Any timestamp (browser ISO string, Date cell, or already-formatted text)
// -> "yyyy-MM-dd HH:mm:ss" in Cairo time. Anything unparseable is returned
// as-is rather than guessed at.
function _cairoTime(v) {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof Date) return _fmt(v, TZ, true);
  var s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    var d = new Date(s);
    if (!isNaN(d.getTime())) return _fmt(d, TZ, true);
  }
  return s;
}

function _cairoDate(v) {
  var t = _cairoTime(v);
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : "";
}

// Last 10 digits — survives a dropped leading 0 or a +20 prefix, so the same
// student always lands on the same duplicate key.
function _phoneKey(s) {
  return _normalizePhone(s).slice(-10);
}

// -- Students / QuizResults / Submissions sheets -----------------------------
// One spreadsheet (STUDENTS_SHEET_ID) holds three tabs: the original
// Students tab (first tab, whatever it's named — untouched reference so
// existing rows are never orphaned), plus QuizResults and Submissions
// (created automatically on first use). Dashboards read QuizResults/
// Submissions directly — Code.gs never needs to open individual Drive
// JSON files to answer a dashboard query.

// Opening a spreadsheet is slow, and one request asks for it many times: each one is opened once per request.
var OPEN_BOOKS_ = {};
function _openBook(id) {
  if (!OPEN_BOOKS_[id]) OPEN_BOOKS_[id] = SpreadsheetApp.openById(id);
  return OPEN_BOOKS_[id];
}

function _ss() {
  var id = _props().getProperty("STUDENTS_SHEET_ID");
  if (!id) throw new Error("STUDENTS_SHEET_ID isn't set in Script Properties.");
  return _openBook(id);
}

// QuizResults/Submissions grow every time a student takes a quiz or
// submits homework — each row can carry a sizeable questions_json/
// answers_json blob. SpreadsheetApp.openById() has to load the whole
// workbook, so once that data piles up, EVERY action gets slower —
// including a plain login/check_student that only ever touches the
// Students tab. DATA_SHEET_ID lets those two tabs live in their own
// spreadsheet instead, so opening the (small, fast) Students file for
// login never drags the (large, ever-growing) quiz data along with it.
//
// This is optional and backward-compatible: if DATA_SHEET_ID isn't set
// in Script Properties, QuizResults/Submissions just stay in the
// Students spreadsheet, exactly like before — nothing breaks if you
// don't migrate. See DEPLOY.md for the one-time migration steps.
function _dataSs() {
  var id = _props().getProperty("DATA_SHEET_ID");
  return id ? _openBook(id) : _ss();
}

// Creates the tab (with header row) on first use if it doesn't exist yet.
function _sheetByName(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
}

function _quizResultsSheet() {
  var sheet = _sheetByName(_dataSs(), "QuizResults", [
    "student_id", "name", "subject", "lesson", "quiz_title",
    "date", "start_time", "end_time", "score", "total", "questions_json",
    "dedupe_key", "lesson_path",
  ]);
  _ensureColumns(sheet, ["dedupe_key", "lesson_path"]);
  return sheet;
}

function _submissionsSheet() {
  var sheet = _sheetByName(_dataSs(), "Submissions", [
    "student_id", "name", "subject", "lesson", "submission_type",
    "text", "text_truncated", "url", "note", "file_id", "file_name",
    "date", "submitted_time", "score", "total", "answers_json", "dedupe_key", "lesson_path",
  ]);
  _ensureColumns(sheet, ["score", "total", "answers_json", "dedupe_key", "lesson_path"]);
  return sheet;
}

// Appends any missing header to a sheet that predates it, without touching
// already-written rows — same additive pattern as _ensureStudentColumns.
function _ensureColumns(sheet, cols) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  cols.forEach(function (col) {
    if (headers.indexOf(col) === -1) {
      sheet.getRange(1, sheet.getLastColumn() + 1).setValue(col);
      headers.push(col);
    }
  });
}

function _headerIndex(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var idx = {};
  headers.forEach(function (h, i) { if (h !== "" && !idx.hasOwnProperty(h)) idx[h] = i + 1; }); // 1-based, FIRST occurrence
  return idx;
}

// Writes one row by header NAME (so column order never matters), with every
// PLAIN_TEXT_HEADERS cell forced to Plain Text first (one API call, whatever
// the column count). Returns the 1-based row number it wrote.
function _appendByHeader(sheet, rec) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var seenH = {};
  var row = headers.map(function (h) {
    if (h === "" || seenH[h]) return "";       // a repeated header name is never filled twice
    seenH[h] = true;
    return rec.hasOwnProperty(h) && rec[h] !== null && rec[h] !== undefined ? rec[h] : "";
  });
  var r = sheet.getLastRow() + 1;
  // appendRow() used to add rows on demand; writing straight to getLastRow()+1
  // does not — it throws once the row is past the sheet's grid (tidySheets()
  // trims the grid to data + 20 spare rows, and a new sheet only has 1000).
  if (r > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), Math.max(50, r - sheet.getMaxRows()));
  _setPlainTextFormats(sheet, r, headers);
  sheet.getRange(r, 1, 1, headers.length).setValues([row]);
  return r;
}

// Forces the PLAIN_TEXT_HEADERS cells of one row to Plain Text ("@") in a
// single call, BEFORE a value is written into them.
function _setPlainTextFormats(sheet, row, headers) {
  var cells = [], seen = {};
  headers.forEach(function (h, i) {
    if (PLAIN_TEXT_HEADERS[h] && !seen[h]) { seen[h] = true; cells.push(_colLetter(i + 1) + row); }
  });
  if (cells.length) sheet.getRangeList(cells).setNumberFormat("@");
}

function _colLetter(n) {
  var s = "";
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Candidate keys for "have we already stored this?". The FIRST one is what
// gets stored. With a client_id it's exact. Without one (a page still
// running the old cached JS) a quiz falls back to student+lesson+start time
// (identical on any re-send of the same attempt), and a submission to
// student+lesson+type+content hash inside a ~2-4 minute window.
function _quizKeys(p) {
  if (p.client_id) return ["c:" + String(p.client_id).slice(0, 100)];
  return ["q:" + [_phoneKey(p.student_id), p.subject, p.lesson, p.start_time].join("|")];
}

function _submissionKeys(p) {
  if (p.client_id) return ["c:" + String(p.client_id).slice(0, 100)];
  var content = p.submission_type === "graded" ? JSON.stringify(p.answers || [])
    : p.submission_type === "url" ? (p.url || "")
    : p.submission_type === "file" ? ((p.filename || "") + ":" + String((p.data_base64 || "").length))
    : (p.text || "");
  var base = ["s", _phoneKey(p.student_id), p.subject, p.lesson, p.submission_type, _md5(content)].join("|");
  var t = new Date(p.submitted_time).getTime();
  if (isNaN(t)) return [base];
  var bucket = Math.floor(t / 120000);
  return [base + "|" + bucket, base + "|" + (bucket - 1)];
}

// One cell coming OUT to the dashboards. Date cells (Sheets auto-converted
// them at some point) become readable Cairo text instead of a JSON ISO
// timestamp; ISO strings in time columns get the same treatment. Text columns
// always leave as TEXT, even if Sheets turned the value into a number: a name
// typed as "123" reaches the site as "123", not the number 123 (which used to
// crash the sign-in widget), and a phone that lost its leading 0 gets it back.
function _cellOut(header, v, sheetTz) {
  if (v instanceof Date) {
    if (header === "date") return _fmt(v, sheetTz, false);
    if (header === "created_at") return _fmt(v, sheetTz, true);
    return _fmt(v, TZ, true);
  }
  if (typeof v === "string" && TIME_COLS[header]) return _cairoTime(v);
  if (PLAIN_TEXT_HEADERS[header] && (typeof v === "number" || typeof v === "boolean")) {
    return PHONE_HEADERS[header] ? _restoreLeadingZero(String(v)) : String(v);
  }
  if (PHONE_HEADERS[header] && typeof v === "string") return _restoreLeadingZero(v.trim());
  return v;
}

// Shared by both dashboard-facing actions: turns a sheet's rows into
// [{header: value}, ...] using row 1 as keys.
function _sheetValuesAsObjects(sheet) {
  return _valuesAsObjects(sheet.getDataRange().getValues(), sheet.getParent().getSpreadsheetTimeZone() || TZ);
}
function _valuesAsObjects(values, sheetTz) {
  if (values.length < 2) return [];
  var headers = values[0];
  return values.slice(1).map(function (row) {
    var obj = {};
    headers.forEach(function (h, i) {
      if (h === "") return;
      var v = _cellOut(h, row[i], sheetTz);
      if (!obj.hasOwnProperty(h) || obj[h] === "" || obj[h] === null) obj[h] = v;
    });
    return obj;
  });
}

// Google may write changes to the sheet later. They must be in it before the next request gets the lock and reads.
function _unlockSaved(lock) {
  try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
}
