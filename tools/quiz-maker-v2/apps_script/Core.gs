// Core: small things every other file uses. Script Properties, JSON answers, the owner's app token check, Drive folders,
// phone / time / text rules, and the one lock that keeps two requests from writing at the same time (_withLock).

function _props() {
  return PropertiesService.getScriptProperties();
}

function _json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function _requireAdmin(payload) {
  if (typeof p4_tokenAllows === "function" && p4_tokenAllows(payload)) return;
  var expected = _props().getProperty("ADMIN_TOKEN");
  if (!expected || payload.token !== expected) {
    throw new Error("Not authorized.");
  }
}

function _folder(propName) {
  var id = _props().getProperty(propName);
  if (!id) throw new Error(propName + " isn't set in Script Properties.");
  return DriveApp.getFolderById(id);
}

function _md5(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ((b & 0xff) + 0x100).toString(16).slice(1); }).join("");
}

// Serialises the check-then-write so two near-simultaneous requests for the
// same attempt can't both pass the duplicate check. Keep whatever runs inside
// `fn` SHORT (sheet reads/writes only — never Drive file creation), because
// everyone else who needs the lock waits for it.
//
// If the lock can't be had in time the error is marked `retryable`: doPost
// turns that into {ok:false, retryable:true}, and quiz.js / assign.js wait a
// moment and send the SAME record again (safe — the server dedupes on
// client_id). Errors thrown by `fn` itself are never marked retryable.
var LOCK_WAIT_MS = 30000;
var UPLOAD_LOCK_WAIT_MS = 20000;   // quiz/submission uploads: give up sooner so the
                                   // request stops occupying one of Apps Script's
                                   // ~30 concurrent execution slots, and let the
                                   // browser retry with a short random back-off

function _withLock(fn, waitMs) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(waitMs || LOCK_WAIT_MS);
  } catch (e) {
    var busy = new Error("The server is busy right now \u2014 please try again in a moment.");
    busy.retryable = true;
    throw busy;
  }
  try { return fn(); } finally { _unlockSaved(lock); }
}

