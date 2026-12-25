// =====================================================================================
// FollowupWhatsApp.gs  (WhatsApp sender, phase 1: one tap queues, the spare phone sends)
// Decisions and setup: docs/whatsapp/README.md (in the repo).
//
// The follow-up page composes the parent messages exactly as it always has (FollowupTemplates in the browser) and, with one
// tap, QUEUES them here instead of opening wa.me one by one. A spare Android phone at home (Termux + Node + Baileys,
// tools/wa-sender/) asks for queued messages, sends them slowly from its own WhatsApp number, and reports back. Only a
// reported success writes the parent contact log (ParentNotifications), the same entry the "I sent it" button writes.
//
// Safety, in order of importance:
//   1. OFF by default. Script Property WA_MODE = "off" | "test" | "live". In "test" every message goes to WA_TEST_TO (the
//      owner's own number) with a [TEST] header naming the real recipient, and nothing is logged as contacted.
//   2. Nothing is ever sent twice by the server: an item is handed out once ("sending" with a lease). If the phone goes
//      silent mid-send, the item becomes "unknown" (never re-queued automatically) and the owner is told on Telegram.
//      The phone itself journals every attempt before sending (tools/wa-sender/lib/journal.js).
//   3. Enqueue is idempotent: the same student + the same contact items while one is queued / sending / sent in the last
//      7 days is skipped, and so is anything already in the contact log. (Test mode: only queued / sending / unknown block,
//      so the owner can send the same test again.)
//   4. Pace and limits are the server's: sending hours (WA_HOURS, default 9-21 Alex time), a daily cap (WA_DAILY_CAP,
//      default 60), and a random 25-75 s gap between messages that the phone must respect.
//   4b. Per batch "send_to" (Nov 2026): "test" queues the batch as TEST rows even while WA_MODE is live (they go to
//      WA_TEST_TO, nothing is logged). The monthly report batch defaults to "test"; "parents" only takes effect in live.
//   5. The phone has its OWN token (WA_SENDER_TOKEN, field wa_token), never the admin token: it can only claim, report and
//      say "I am alive". A stolen phone cannot read or change anything else.
//   6. Several WhatsApp numbers on one phone (Dec 2026, docs/plans/auto-approval-and-wa-senders.md modules B-D):
//      - each row carries teacher_id ("owner" today); the WhatsApp session (number) that sends it is looked up AT CLAIM TIME
//        from the teacher's `wa_session` column on the Students sheet (owner: WA_OWNER_SESSION, default "ezz-main"), so
//        re-pointing a teacher moves the messages already waiting. The chosen session is written to the row's `session`.
//      - the phone signs in with WA_DEVICE_TOKEN and may run only the sessions in WA_DEVICE_SESSIONS ("ezz-main,adam-01").
//        The old WA_SENDER_TOKEN keeps working as a device that runs "ezz-main" only.
//      - not_after (ms): a row still queued after it is marked "expired" and never sent. dedupe_key: a second row with the
//        same key (same mode) is skipped while the first is queued / sending / unknown / sent.
//      - the phone enforces each number's daily cap and quiet hours itself; it tells the claim how many each may take.
//
// Actions (all routed by FollowupRouter.gs, admin_fu2_* prefix, so Code.gs needs no change):
//   page  (owner only, _requireAdminAny):  admin_fu2_wa_status, admin_fu2_wa_enqueue, admin_fu2_wa_cancel
//   teachers queue their own quiz marks through FollowupTeacher.gs (admin_fu2_tq_*), which calls fu2_wa_enqueue_ itself
//   phone (wa_token):                      admin_fu2_wa_claim, admin_fu2_wa_report, admin_fu2_wa_heartbeat, admin_fu2_wa_inbox,
//                                          admin_fu2_wa_inbox_media
//   the inbox (owner, the calendar task):  admin_fu2_wa_inbox_new, admin_fu2_wa_inbox_mark, admin_fu2_wa_inbox_media_get
//                                          (section "the inbox" below)
//   phone backups / the app's phone manager: admin_fu2_wa_backup (phone), admin_fu2_wa_backup_list, admin_fu2_wa_backup_get,
//                                          admin_fu2_wa_setup_device, admin_fu2_wa_set_teacher_session, admin_fu2_wa_revoke_old_sender (owner)
// Editor functions: fu2_wa_setup, fu2_wa_modeOff, fu2_wa_modeTest, fu2_wa_modeLive, fu2_wa_installTrigger, fu2_wa_removeTrigger,
//                   fu2_wa_watchdog (hourly trigger; also sends the inbox email, fu2_wa_inboxDigest).
// New sheets: WaOutbox, WaInbox (Dec 2026). No existing sheet or column is touched.
// =====================================================================================

var FU2_WA_SHEET = "WaOutbox";
var FU2_WA_HEADERS = ["id", "created_at", "created_by", "mode", "group_key", "group", "event", "student_key", "student_phone", "student_name",
  "to", "text", "log_items", "status", "attempts", "lease_until", "sent_at", "result", "error", "updated_at",
  "teacher_id", "session", "not_after", "dedupe_key"];   // these four were added in Dec 2026: older rows read them as ""
var FU2_WA_DEFAULT_SESSION = "ezz-main";
var FU2_WA_SESSION_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;
var FU2_WA_EVENTS = { parents_watch: 1, parents_hw: 1, monthly: 1, custom: 1, quiz_marks: 1, quiz_unsolved: 1 };   // quiz_*: FollowupTeacher.gs (phase B2)
var FU2_WA_LEASE_MS = 15 * 60 * 1000;          // a claimed item must be reported within 15 minutes
var FU2_WA_CLAIM_MAX = 5;                      // items per claim (the phone sends them one by one with the gap)
var FU2_WA_DEDUPE_DAYS = 7;
var FU2_WA_TEXT_MAX = 1500;
var FU2_WA_MAX_ATTEMPTS = 3;
var FU2_WA_SILENT_ALERT_MIN = 90;              // queued work + no heartbeat for this long, during sending hours -> Telegram

// ---------------------------------------------------------------------------------------------
// settings (Script Properties)
// ---------------------------------------------------------------------------------------------
function fu2_wa_mode_() { var m = String(_props().getProperty("WA_MODE") || "off").trim().toLowerCase(); return m === "test" || m === "live" ? m : "off"; }
function fu2_wa_int_(k, d, lo, hi) { var n = parseInt(_props().getProperty(k), 10); return isFinite(n) && n >= lo && n <= hi ? n : d; }
function fu2_wa_hours_() {
  var m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(String(_props().getProperty("WA_HOURS") || "9-21").trim());
  var from = m ? +m[1] : 9, to = m ? +m[2] : 21;
  if (!(from >= 0 && to <= 24 && from < to)) { from = 9; to = 21; }
  return { from: from, to: to };
}
function fu2_wa_cfg_() {
  return { mode: fu2_wa_mode_(), cap: fu2_wa_int_("WA_DAILY_CAP", 60, 1, 500), hours: fu2_wa_hours_(),
    gap: { min: fu2_wa_int_("WA_MIN_GAP_SEC", 25, 5, 600), max: fu2_wa_int_("WA_MAX_GAP_SEC", 75, 10, 1200) },
    testTo: _normalizePhone(_props().getProperty("WA_TEST_TO") || ""), configured: !!(_props().getProperty("WA_SENDER_TOKEN") || _props().getProperty("WA_DEVICE_TOKEN")) };
}
function fu2_wa_nowStr_() { return _fmt(new Date(), TZ, true); }
function fu2_wa_today_() { return _fmt(new Date(), TZ, false); }
function fu2_wa_hourNow_() { return parseInt(fu2_wa_nowStr_().slice(11, 13), 10); }
function fu2_wa_inHours_(cfg) { var h = fu2_wa_hourNow_(); return h >= cfg.hours.from && h < cfg.hours.to; }

// ---------------------------------------------------------------------------------------------
// the WaOutbox sheet
// ---------------------------------------------------------------------------------------------
function fu2_wa_sheet_() {
  var sh = _sheetByName(_dataSs(), FU2_WA_SHEET, FU2_WA_HEADERS);
  _ensureColumns(sh, FU2_WA_HEADERS);   // a sheet made before Dec 2026 gains the four new columns at the end
  return sh;
}
function fu2_wa_rows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  var w = Math.min(FU2_WA_HEADERS.length, sh.getLastColumn());   // an old sheet may not have the new columns yet
  var v = sh.getRange(1, 1, sh.getLastRow(), w).getValues(), out = [];
  for (var i = 1; i < v.length; i++) {
    var o = { _row: i + 1 };
    FU2_WA_HEADERS.forEach(function (k, j) { var x = j < w ? v[i][j] : ""; o[k] = x === null || x === undefined ? "" : (x instanceof Date ? _fmt(x, TZ, true) : String(x)); });
    if (o.id) out.push(o);
  }
  return out;
}
// Every cell is written as plain text, so a phone number never turns into a number and a date never into a date cell.
function fu2_wa_write_(sh, row, o) {
  var vals = FU2_WA_HEADERS.map(function (k) { return o[k] === undefined || o[k] === null ? "" : String(o[k]); });
  var rng = sh.getRange(row, 1, 1, vals.length); rng.setNumberFormat("@"); rng.setValues([vals]);
}
function fu2_wa_append_(sh, o) { fu2_wa_write_(sh, sh.getLastRow() + 1, o); }
function fu2_wa_items_(r) { try { var a = JSON.parse(r.log_items || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
// The number + the text with its spacing tidied: two rows with the same key are the same WhatsApp message.
function fu2_wa_sameKey_(to, text) { return _normalizePhone(to) + "|" + String(text == null ? "" : text).replace(/\s+/g, " ").trim(); }
function fu2_wa_itemsKey_(items) {
  return items.map(function (it) { return String(it.kind).toLowerCase() + ":" + String(it.ref).toLowerCase(); }).sort().join("|");
}
function fu2_wa_public_(r) {
  return { id: r.id, created_at: r.created_at, mode: r.mode, group: r.group, event: r.event, student_name: r.student_name,
    teacher_id: r.teacher_id || "owner", session: r.session, to: r.to, status: r.status, attempts: +r.attempts || 0, sent_at: r.sent_at, error: r.error, preview: String(r.text || "").slice(0, 80) };
}
function fu2_wa_sentToday_(rows) { var d = fu2_wa_today_(); return rows.filter(function (r) { return r.status === "sent" && String(r.sent_at).slice(0, 10) === d; }).length; }

// ---------------------------------------------------------------------------------------------
// phone authentication
// ---------------------------------------------------------------------------------------------
function fu2_wa_sameToken_(want, got) {
  if (!want || got.length !== want.length) return false;
  var diff = 0; for (var i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
/** -> the sessions this phone may run. WA_DEVICE_TOKEN: the WA_DEVICE_SESSIONS list; the old WA_SENDER_TOKEN: "ezz-main" only. */
function fu2_wa_requireSender_(payload) {
  var p = _props(), got = String((payload && payload.wa_token) || "");
  if (fu2_wa_sameToken_(String(p.getProperty("WA_DEVICE_TOKEN") || ""), got)) return fu2_wa_deviceSessions_();
  if (fu2_wa_sameToken_(String(p.getProperty("WA_SENDER_TOKEN") || ""), got)) return [fu2_wa_ownerSession_()];
  throw new Error("Unauthorized");
}
function fu2_wa_list_(s) {
  return String(s || "").split(",").map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return FU2_WA_SESSION_RE.test(x); });
}
function fu2_wa_deviceSessions_() { var l = fu2_wa_list_(_props().getProperty("WA_DEVICE_SESSIONS")); return l.length ? l : [fu2_wa_ownerSession_()]; }
function fu2_wa_ownerSession_() { var l = fu2_wa_list_(_props().getProperty("WA_OWNER_SESSION")); return l[0] || FU2_WA_DEFAULT_SESSION; }

// ---------------------------------------------------------------------------------------------
// routing: teacher -> WhatsApp session (read at claim time)
// ---------------------------------------------------------------------------------------------
/** {teacher_id -> session} for every teacher row with a wa_session. teacher_id = the teacher's phone key. */
function fu2_wa_teacherSessions_() {
  var out = {};
  try {
    var v = _students().getDataRange().getValues(), h = v[0].map(function (x) { return String(x).trim(); });
    var cs = h.indexOf("wa_session"), cp = h.indexOf("phone");
    if (cs < 0 || cp < 0) return out;
    for (var i = 1; i < v.length; i++) {
      var s = fu2_wa_list_(v[i][cs])[0], k = _phoneKey(v[i][cp]);
      if (s && k) out[k] = s;
    }
  } catch (e) { console.error("wa teacherSessions: " + e); }
  return out;
}
/** "" when the teacher has no WhatsApp number set: the row waits (it is never sent from somebody else's number). */
function fu2_wa_sessionOf_(teacherId, map) {
  var t = String(teacherId || "").trim();
  if (!t || t === "owner") return fu2_wa_ownerSession_();
  return map[_phoneKey(t)] || "";
}
function fu2_wa_seen_() { try { return JSON.parse(_props().getProperty("WA_LAST_SEEN") || "null"); } catch (e) { return null; } }

// ---------------------------------------------------------------------------------------------
// page actions (owner only)
// ---------------------------------------------------------------------------------------------
function fu2_wa_status_(payload) {
  var cfg = fu2_wa_cfg_(), rows = fu2_wa_rows_(_dataSs().getSheetByName(FU2_WA_SHEET));
  var by = {}; rows.forEach(function (r) { by[r.status] = (by[r.status] || 0) + 1; });
  return { ok: true, mode: cfg.mode, configured: cfg.configured, test_to: cfg.mode === "test" ? cfg.testTo : "",
    hours: cfg.hours, cap: cfg.cap, sent_today: fu2_wa_sentToday_(rows), counts: by, phone: fu2_wa_seen_(),
    last_backup: (function () { var b = fu2_wa_backups_(); return b.length ? b[b.length - 1] : null; })(),
    recent: rows.slice(-30).reverse().map(fu2_wa_public_) };
}

// The mode one batch is queued in: WA_MODE, except that "send_to":"test" (the monthly batch's default) keeps it in test.
function fu2_wa_batchMode_(cfg, payload, event) {
  var to = String(payload.send_to || "").trim().toLowerCase();
  if (!to) to = event === "monthly" ? "test" : "";
  if (to && to !== "test" && to !== "parents") throw new Error('send_to must be "test" or "parents".');
  return cfg.mode === "live" && to !== "test" ? "live" : "test";
}

/** {group, group_key, event, send_to?, items:[{student_key, student_phone, name, to, text, log_items:[{kind, ref}]}]} -> {mode, queued, skipped[]} */
function fu2_wa_enqueue_(payload) {
  var cfg = fu2_wa_cfg_();
  if (cfg.mode === "off") throw new Error("WhatsApp sending is switched off (WA_MODE).");
  if (!cfg.configured) throw new Error("The WhatsApp phone is not set up yet (run fu2_wa_setup).");
  var event = String(payload.event || "").trim();
  if (!FU2_WA_EVENTS.hasOwnProperty(event)) throw new Error("Unknown event: " + event);
  var mode = fu2_wa_batchMode_(cfg, payload, event);
  if (mode === "test" && cfg.testTo.length < 11) throw new Error("Test mode needs WA_TEST_TO (your own number with the country code).");
  var list = Array.isArray(payload.items) ? payload.items : [];
  if (!list.length) throw new Error("Nothing to send.");
  if (list.length > 200) throw new Error("Too many messages at once.");
  var group = String(payload.group || "").slice(0, 100), groupKey = String(payload.group_key || "").slice(0, 100), who = fu2_wa_who_(payload);
  // owner only today (phase B2 lets a teacher queue their own students): a teacher_id must be a phone, "owner" otherwise
  var teacherId = String(payload.teacher_id || "owner").trim();
  if (teacherId !== "owner") { teacherId = _phoneKey(teacherId); if (teacherId.length < 10) throw new Error("teacher_id must be \"owner\" or the teacher's phone."); }
  var batchNotAfter = fu2_wa_notAfter_(payload.not_after);
  var logged = fu2_wa_loggedMap_();
  return _withLock(function () {
    var sh = fu2_wa_sheet_(), rows = fu2_wa_rows_(sh), now = new Date(), nowStr = fu2_wa_nowStr_(), since = _fmt(new Date(now.getTime() - FU2_WA_DEDUPE_DAYS * 86400000), TZ, true);
    var recent = {}, keys = {}, same = {};
    rows.forEach(function (r) {
      // Owner rule 2026-12-16: the exact same text to the same number is never queued twice (waiting, in flight, or sent
      // in the last FU2_WA_DEDUPE_DAYS, live only), whatever its log refs say. A double tap once queued 4 parents twice.
      if (r.mode === mode && (r.status === "queued" || r.status === "sending" || r.status === "unknown" || (r.status === "sent" && r.sent_at >= since && mode === "live")))
        same[fu2_wa_sameKey_(r.to, r.text)] = r.status;
      if (r.dedupe_key && r.mode === mode && (r.status === "queued" || r.status === "sending" || r.status === "unknown" || r.status === "sent")) keys[r.dedupe_key] = r.status;
      // test mode: an already-SENT test does not block sending the same student again (the owner re-tests freely);
      // one still waiting or in flight does, so a double tap never queues two
      if ((r.status === "queued" || r.status === "sending" || r.status === "unknown" || (r.status === "sent" && r.sent_at >= since && mode === "live")) && r.mode === mode)
        recent[r.student_key + "#" + fu2_wa_itemsKey_(fu2_wa_items_(r))] = r.status;
    });
    var queued = 0, skipped = [], queuedBy = {};
    list.forEach(function (it) {
      var label = String(it.label || "").slice(0, 20);   // optional: who the message is for ("parent" / "student"), echoed back
      var name = String(it.name || "").slice(0, 80), key = _phoneKey(it.student_key || it.student_phone || "");
      var to = _normalizePhone(it.to || ""), text = String(it.text || "").trim();
      var items = (Array.isArray(it.log_items) ? it.log_items : []).map(function (x) { return { kind: String(x.kind || "").toLowerCase(), ref: String(x.ref || "").toLowerCase().slice(0, 200) }; })
        .filter(function (x) { return x.kind && x.ref; });
      var dk = String(it.dedupe_key || "").trim().slice(0, 200), na = it.not_after !== undefined && it.not_after !== "" ? fu2_wa_notAfter_(it.not_after) : batchNotAfter;
      var why = "";
      if (key.length < 10) why = "no student phone";
      else if (dk && keys[dk]) why = "duplicate (" + keys[dk] + ")";
      else if (na && +na <= now.getTime()) why = "too late (not_after has passed)";
      else if (!/^[1-9]\d{10,14}$/.test(to)) why = "parent number is not a full international number";
      else if (!text) why = "empty message";
      else if (same[fu2_wa_sameKey_(to, text)]) why = "same message already " + same[fu2_wa_sameKey_(to, text)];
      else if (text.length > FU2_WA_TEXT_MAX) why = "message too long";
      else if (!items.length) why = "nothing to log";
      else if (recent[key + "#" + fu2_wa_itemsKey_(items)]) why = "already " + recent[key + "#" + fu2_wa_itemsKey_(items)];
      else if (mode === "live" && items.every(function (x) { return logged[key + "|" + x.kind + "|" + x.ref]; })) why = "already contacted";
      if (why) { skipped.push(label ? { name: name, to: label, reason: why } : { name: name, reason: why }); return; }
      var row = { id: "WA-" + String(Utilities.getUuid()).replace(/-/g, "").slice(0, 12), created_at: nowStr, created_by: who, mode: mode,
        group_key: groupKey, group: group, event: event, student_key: key, student_phone: _normalizePhone(it.student_phone || ""), student_name: name,
        to: to, text: text, log_items: JSON.stringify(items), status: "queued", attempts: 0, lease_until: "", sent_at: "", result: "", error: "", updated_at: nowStr,
        teacher_id: teacherId, session: "", not_after: na, dedupe_key: dk };
      fu2_wa_append_(sh, row); recent[key + "#" + fu2_wa_itemsKey_(items)] = "queued"; same[fu2_wa_sameKey_(to, text)] = "queued"; if (dk) keys[dk] = "queued"; queued++;
      if (label) queuedBy[label] = (queuedBy[label] || 0) + 1;
    });
    return { ok: true, mode: mode, queued: queued, queued_by: queuedBy, skipped: skipped };
  });
}
/** not_after as epoch ms (string), from ms or any date string Date.parse reads; "" = no limit. */
function fu2_wa_notAfter_(v) {
  if (v === undefined || v === null || v === "") return "";
  var ms = typeof v === "number" || /^\d{12,14}$/.test(String(v)) ? +v : Date.parse(String(v));
  if (!isFinite(ms) || ms <= 0) throw new Error("not_after is not a date.");
  return String(Math.round(ms));
}
/** queued rows past not_after -> "expired" (never sent). Call inside the lock. Returns how many. */
function fu2_wa_expire_(sh, rows, nowMs, nowStr) {
  var n = 0;
  rows.forEach(function (r) {
    if (r.status === "queued" && +r.not_after && +r.not_after <= nowMs) {
      r.status = "expired"; r.error = "not sent before " + _fmt(new Date(+r.not_after), TZ, true); r.updated_at = nowStr; fu2_wa_write_(sh, r._row, r); n++;
    }
  });
  return n;
}
function fu2_wa_who_(payload) { try { return payload.token ? "admin" : String(_normalizePhone(payload.student_id || "") || "admin"); } catch (e) { return "admin"; } }
// "phoneKey|kind|ref" -> true for every ParentNotifications entry (the contact log).
function fu2_wa_loggedMap_() {
  var out = {};
  try {
    var ss = _ss(), sh = ss.getSheetByName("ParentNotifications");
    if (!sh || sh.getLastRow() < 2) return out;
    var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), h = v[0];
    var cs = h.indexOf("student"), ck = h.indexOf("kind"), cr = h.indexOf("ref");
    for (var i = 1; i < v.length; i++) out[_phoneKey(v[i][cs]) + "|" + String(v[i][ck]).toLowerCase() + "|" + String(v[i][cr]).toLowerCase()] = true;
  } catch (e) { console.error("wa loggedMap: " + e); }
  return out;
}

/** {id} cancels one queued item, {all:true} every queued item. Items already handed to the phone cannot be cancelled. */
function fu2_wa_cancel_(payload) {
  return _withLock(function () {
    var sh = fu2_wa_sheet_(), n = 0, nowStr = fu2_wa_nowStr_();
    fu2_wa_rows_(sh).forEach(function (r) {
      if (r.status !== "queued" || !(payload.all === true || r.id === String(payload.id || ""))) return;
      r.status = "cancelled"; r.updated_at = nowStr; fu2_wa_write_(sh, r._row, r); n++;
    });
    return { ok: true, cancelled: n };
  });
}

// ---------------------------------------------------------------------------------------------
// phone actions (wa_token)
// ---------------------------------------------------------------------------------------------
/** {max, sessions?:[{name, max}]} -> {mode, items:[{id, to, text, session}], gap:{min,max}, wait_sec, why}. Hands each item out once.
 *  `sessions` = the numbers that are connected and may still send today (the phone keeps each number's cap and quiet hours);
 *  without it (an older phone) every allowed session may take up to `max`. */
function fu2_wa_claim_(payload) {
  var allowed = fu2_wa_requireSender_(payload);
  fu2_wa_touch_(payload, "claim");
  var cfg = fu2_wa_cfg_(), base = { ok: true, mode: cfg.mode, gap: cfg.gap, items: [] };
  if (cfg.mode === "off") return Object.assign(base, { why: "off", wait_sec: 600 });
  if (!fu2_wa_inHours_(cfg)) return Object.assign(base, { why: "outside sending hours " + cfg.hours.from + "-" + cfg.hours.to, wait_sec: 900 });
  if (cfg.mode === "test" && cfg.testTo.length < 11) return Object.assign(base, { why: "WA_TEST_TO missing", wait_sec: 900 });
  var want = Math.max(1, Math.min(FU2_WA_CLAIM_MAX, parseInt(payload.max, 10) || FU2_WA_CLAIM_MAX));
  var room = {};   // session -> how many it may take now
  if (Array.isArray(payload.sessions)) payload.sessions.forEach(function (s) {
    var n = fu2_wa_list_(s && s.name)[0], m = parseInt(s && s.max, 10);
    if (n && allowed.indexOf(n) !== -1 && m > 0) room[n] = Math.min(FU2_WA_CLAIM_MAX, m);
  });
  else allowed.forEach(function (n) { room[n] = want; });
  if (!Object.keys(room).length) return Object.assign(base, { why: "no number ready on the phone", wait_sec: 300 });
  var teachers = fu2_wa_teacherSessions_();
  return _withLock(function () {
    var sh = fu2_wa_sheet_(), rows = fu2_wa_rows_(sh), nowMs = Date.now(), nowStr = fu2_wa_nowStr_();
    fu2_wa_expire_(sh, rows, nowMs, nowStr);
    var left = cfg.cap - fu2_wa_sentToday_(rows) - rows.filter(function (r) { return r.status === "sending"; }).length;
    if (left <= 0) return Object.assign(base, { why: "daily cap " + cfg.cap + " reached", wait_sec: 1800 });
    var out = [];
    // live also hands out TEST rows (a batch queued with send_to "test"); they still go to WA_TEST_TO only
    var testOk = cfg.testTo.length >= 11;
    var limit = Math.min(want, left);
    rows.filter(function (r) { return r.status === "queued" && (r.mode === cfg.mode || (cfg.mode === "live" && r.mode === "test" && testOk)); }).forEach(function (r) {
      if (out.length >= limit) return;
      var ses = fu2_wa_sessionOf_(r.teacher_id, teachers);
      if (!ses || !(room[ses] > 0)) return;   // that number is not on this phone, not ready, or the teacher has none yet
      room[ses]--;
      r.session = ses; r.status = "sending"; r.attempts = (+r.attempts || 0) + 1; r.lease_until = String(nowMs + FU2_WA_LEASE_MS); r.updated_at = nowStr;
      fu2_wa_write_(sh, r._row, r);
      var to = r.to, text = r.text;
      if (r.mode !== "live") { to = cfg.testTo; text = "[TEST] → " + (r.student_name || "?") + " · " + r.to + "\n\n" + text; }
      out.push({ id: r.id, to: to, text: text, session: ses });
    });
    return Object.assign(base, { items: out, wait_sec: out.length ? 0 : 300, why: out.length ? "" : "queue empty" });
  });
}

/** {results:[{id, ok, wa_id?, error?, retryable?}]} -> marks sent / queued again / failed; a live success writes the contact log. */
function fu2_wa_report_(payload) {
  var allowed = fu2_wa_requireSender_(payload);
  fu2_wa_touch_(payload, "report");
  var results = Array.isArray(payload.results) ? payload.results.slice(0, 50) : [], toLog = [], failed = [];
  var res = _withLock(function () {
    var sh = fu2_wa_sheet_(), rows = fu2_wa_rows_(sh), byId = {}, nowStr = fu2_wa_nowStr_(), n = 0;
    rows.forEach(function (r) { byId[r.id] = r; });
    results.forEach(function (x) {
      var r = byId[String(x && x.id || "")];
      if (!r || (r.status !== "sending" && r.status !== "unknown")) return;   // a late or repeated report changes nothing
      if (allowed.indexOf(r.session || fu2_wa_ownerSession_()) === -1) return;   // another phone's row
      if (x.ok === true) {
        r.status = "sent"; r.sent_at = nowStr; r.result = String(x.wa_id || "").slice(0, 100); r.error = "";
        if (r.mode === "live") toLog.push(r);
      } else {
        r.error = String(x.error || "failed").slice(0, 300);
        r.status = x.retryable === true && (+r.attempts || 0) < FU2_WA_MAX_ATTEMPTS ? "queued" : "failed";
        if (r.status === "failed") failed.push(r);
      }
      r.lease_until = ""; r.updated_at = nowStr; fu2_wa_write_(sh, r._row, r); n++;
    });
    return { ok: true, updated: n };
  });
  // The contact log has its own lock, so it is written after ours is released.
  var admin = _props().getProperty("ADMIN_TOKEN"), logErr = 0;
  toLog.forEach(function (r) {
    fu2_wa_items_(r).forEach(function (it) {
      // a monthly report: mark the month "sent" (saves the requirements snapshot and writes the same contact-log entry)
      if (it.kind === "monthly" && typeof p2_admin_monthly_review === "function") {
        try { p2_admin_monthly_review({ token: admin, op: "mark", month: it.ref, student: r.student_phone || r.student_key, group: r.group_key || "", status: "sent", note: "WhatsApp (phone) " + r.id }); return; }
        catch (e) { console.error("wa monthly mark " + r.id + ": " + e); }   // falls through to the plain contact log
      }
      try { p2_admin_log_parent_notification({ token: admin, student: r.student_phone || r.student_key, kind: it.kind, ref: it.ref, note: "WhatsApp (phone) " + r.id }); }
      catch (e) { logErr++; console.error("wa log " + r.id + ": " + e); }
    });
  });
  if (failed.length) fu2_wa_alert_("⚠️ <b>WhatsApp: " + failed.length + " message" + (failed.length === 1 ? "" : "s") + " not sent</b>\n" +
    failed.slice(0, 5).map(function (r) { return "• " + _esc(r.student_name || r.student_key) + ": " + _esc(r.error); }).join("\n"));
  if (logErr) res.log_errors = logErr;
  return res;
}

/** {state:"connected"|"connecting"|"logged_out"|..., app?, battery?} : the phone says it is alive. */
function fu2_wa_heartbeat_(payload) {
  var allowed = fu2_wa_requireSender_(payload);
  var prev = fu2_wa_seen_() || {}, s = fu2_wa_touch_(payload, "heartbeat"), was = prev.sessions || {};
  if (s.sessions) Object.keys(s.sessions).forEach(function (n) {
    if (allowed.indexOf(n) === -1) { delete s.sessions[n]; return; }
    if (s.sessions[n] === "logged_out" && was[n] !== "logged_out")
      fu2_wa_alert_("📵 <b>WhatsApp number " + _esc(n) + " is logged out</b>\nOpen WhatsApp on that number's phone, then run <code>npm run pair -- --session " + _esc(n) + "</code> in Termux to link it again.");
  });
  else if (s.state === "logged_out" && prev.state !== "logged_out")
    fu2_wa_alert_("📵 <b>WhatsApp phone is logged out</b>\nOpen WhatsApp on the spare phone, then run <code>npm run pair</code> in Termux to link it again.");
  try { _props().setProperty("WA_LAST_SEEN", JSON.stringify(s)); } catch (e) {}
  return { ok: true, mode: fu2_wa_mode_() };
}
function fu2_wa_touch_(payload, what) {
  var s = { at: fu2_wa_nowStr_(), ms: Date.now(), what: what, state: String(payload.state || "").slice(0, 30) || "connected",
    app: String(payload.app || "").slice(0, 40), battery: isFinite(+payload.battery) ? +payload.battery : null };
  var prev = fu2_wa_seen_();
  if (what !== "heartbeat") { if (prev && prev.state) s.state = prev.state; if (prev && prev.sessions) s.sessions = prev.sessions; }
  else if (payload.sessions && typeof payload.sessions === "object" && !Array.isArray(payload.sessions)) {
    s.sessions = {};
    Object.keys(payload.sessions).slice(0, 20).forEach(function (n) { var k = fu2_wa_list_(n)[0]; if (k) s.sessions[k] = String(payload.sessions[n] || "").slice(0, 30); });
  }
  try { _props().setProperty("WA_LAST_SEEN", JSON.stringify(s)); } catch (e) {}
  return s;
}
function fu2_wa_alert_(html) { try { _notifyAdmin(html); } catch (e) { console.error("wa alert: " + e); } }

// ---------------------------------------------------------------------------------------------
// hourly watchdog (trigger): stuck items and a silent phone
// ---------------------------------------------------------------------------------------------
function fu2_wa_watchdog() {
  var inbox = null;   // the inbox email goes out whatever WA_MODE is
  try { inbox = fu2_wa_inboxDigest(); } catch (e) { console.error("wa inbox digest: " + e); inbox = { ok: false, why: String(e && e.message || e) }; }
  try { fu2_wa_backupWatch_(); } catch (e) { console.error("wa backup watch: " + e); }
  var cfg = fu2_wa_cfg_(); if (cfg.mode === "off") return { ok: true, mode: "off", inbox: inbox };
  var stuck = [];
  var r0 = _withLock(function () {
    var sh = fu2_wa_sheet_(), now = Date.now(), nowStr = fu2_wa_nowStr_(), queued = 0, rows = fu2_wa_rows_(sh);
    fu2_wa_expire_(sh, rows, now, nowStr);
    rows.forEach(function (r) {
      if (r.status === "queued") queued++;
      if (r.status === "sending" && +r.lease_until && +r.lease_until < now) {   // handed out, never reported: maybe sent, maybe not
        r.status = "unknown"; r.updated_at = nowStr; r.error = "the phone did not report back; check the chat before sending again";
        fu2_wa_write_(sh, r._row, r); stuck.push(r);
      }
    });
    return { queued: queued };
  });
  if (stuck.length) fu2_wa_alert_("❓ <b>WhatsApp: " + stuck.length + " message" + (stuck.length === 1 ? "" : "s") + " with no report</b>\n" +
    "The phone took them but never said whether they went out. Check the chats before sending again:\n" +
    stuck.slice(0, 5).map(function (r) { return "• " + _esc(r.student_name || r.student_key); }).join("\n"));
  var seen = fu2_wa_seen_(), quietMin = seen && seen.ms ? (Date.now() - seen.ms) / 60000 : Infinity, nag = _props().getProperty("WA_SILENT_NAG") || "";
  if (r0.queued && fu2_wa_inHours_(cfg) && quietMin > FU2_WA_SILENT_ALERT_MIN && nag !== fu2_wa_today_()) {
    fu2_wa_alert_("📴 <b>WhatsApp phone is silent</b> (" + (isFinite(quietMin) ? Math.round(quietMin) + " min" : "never seen") + ")\n" + r0.queued +
      " message" + (r0.queued === 1 ? " is" : "s are") + " waiting. Check that the phone is on, charging and on Wi-Fi, and that Termux is running.");
    _props().setProperty("WA_SILENT_NAG", fu2_wa_today_());
  }
  return { ok: true, stuck: stuck.length, queued: r0.queued, inbox: inbox };
}
function fu2_wa_installTrigger() {
  fu2_wa_removeTrigger();
  ScriptApp.newTrigger("fu2_wa_watchdog").timeBased().everyHours(1).create();
  return "fu2_wa_watchdog runs every hour";
}
function fu2_wa_removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "fu2_wa_watchdog") ScriptApp.deleteTrigger(t); });
}

// ---------------------------------------------------------------------------------------------
// editor functions (setup and the mode switch)
// ---------------------------------------------------------------------------------------------
/** Creates the phone's token (once) and the WaOutbox sheet; leaves the mode OFF. The log shows what to put in the phone's config. */
function fu2_wa_setup() {
  var p = _props(), tok = p.getProperty("WA_SENDER_TOKEN");
  if (!tok) { tok = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""); p.setProperty("WA_SENDER_TOKEN", tok); }
  if (!p.getProperty("WA_MODE")) p.setProperty("WA_MODE", "off");
  fu2_wa_sheet_();
  var msg = "WhatsApp sender ready. Put these in tools/wa-sender/config.json on the phone:\n  api_url: (the /exec URL)\n  wa_token: " + tok +
    "\nMode is " + fu2_wa_mode_() + ". Set WA_TEST_TO (your own number, e.g. 2010xxxxxxxx), then run fu2_wa_modeTest.";
  Logger.log(msg);
  return { ok: true, mode: fu2_wa_mode_() };
}
/** One phone, several numbers: creates WA_DEVICE_TOKEN (once) and sets the sessions it may run, e.g. "ezz-main,adam-01".
 *  The old WA_SENDER_TOKEN keeps working (as "ezz-main") until it is deleted from the script properties. */
function fu2_wa_setupDevice(sessionsCsv) {
  var list = fu2_wa_list_(sessionsCsv || fu2_wa_ownerSession_());
  if (!list.length) throw new Error("Give the session names, e.g. \"ezz-main,adam-01\" (lowercase letters, digits, - and _).");
  var p = _props(), tok = p.getProperty("WA_DEVICE_TOKEN");
  if (!tok) { tok = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""); p.setProperty("WA_DEVICE_TOKEN", tok); }
  p.setProperty("WA_DEVICE_SESSIONS", list.join(","));
  if (!p.getProperty("WA_MODE")) p.setProperty("WA_MODE", "off");
  fu2_wa_sheet_();
  Logger.log("Device token (wa_token in tools/wa-sender/config.json): " + tok + "\nSessions on this phone: " + list.join(", "));
  return { ok: true, sessions: list };
}
/** Points one teacher's messages at a WhatsApp session (adds the wa_session column to Students when missing). "" = none. */
function fu2_wa_setTeacherSession(phone, session) {
  var s = String(session || "").trim().toLowerCase();
  if (s && !FU2_WA_SESSION_RE.test(s)) throw new Error("Session name: lowercase letters, digits, - and _ (e.g. adam-01).");
  return _withLock(function () {
    var sh = _students(), col = p4t_ensureCol_(sh, "wa_session");
    var v = sh.getDataRange().getValues(), cp = v[0].map(function (x) { return String(x).trim(); }).indexOf("phone"), k = _phoneKey(phone);
    for (var i = 1; i < v.length; i++) if (_phoneKey(v[i][cp]) === k && k) {
      sh.getRange(i + 1, col).setNumberFormat("@").setValue(s);
      Logger.log("wa_session of " + phone + " = " + (s || "(none)"));
      return { ok: true, row: i + 1, session: s };
    }
    throw new Error("No account with that phone number.");
  });
}
function fu2_wa_setMode_(m) { _props().setProperty("WA_MODE", m); Logger.log("WA_MODE = " + m); return m; }
function fu2_wa_modeOff() { return fu2_wa_setMode_("off"); }
function fu2_wa_modeTest() { return fu2_wa_setMode_("test"); }
function fu2_wa_modeLive() { return fu2_wa_setMode_("live"); }
// Editor helpers (the Script Properties page holds only 50): send at any hour for a test, then back to WA_HOURS' default 9-21.
function fu2_wa_hoursAllDay() { _props().setProperty("WA_HOURS", "0-24"); Logger.log("WA_HOURS = 0-24 (run fu2_wa_hoursNormal after the test)"); }
function fu2_wa_hoursNormal() { _props().deleteProperty("WA_HOURS"); Logger.log("WA_HOURS removed: sending hours are 9-21 again"); }
/** Turns the inbox on for the owner's personal number; the hourly email goes to the account that runs the script. */
function fu2_wa_inboxOn() {
  _props().setProperty("WA_INBOX_SESSION", "ezz-personal");
  if (!_props().getProperty("WA_INBOX_EMAIL")) _props().setProperty("WA_INBOX_EMAIL", Session.getEffectiveUser().getEmail());
  Logger.log("inbox on: WA_INBOX_SESSION = ezz-personal, email to " + _props().getProperty("WA_INBOX_EMAIL") + ". Now run fu2_wa_inboxDigest once to allow Gmail.");
}

// ---------------------------------------------------------------------------------------------
// the inbox (Dec 2026): incoming messages of ONE number (the owner's personal number) -> WaInbox -> calendar -> hourly email
// ---------------------------------------------------------------------------------------------
// The phone keeps only the chats listed for that number (tools/wa-sender/lib/inbox.js) and hands them over once a round
// (admin_fu2_wa_inbox, the phone's own token). WA_INBOX_SESSION names the one session whose messages are taken; any other
// session's messages are refused (counted, never written). Not set = the inbox is off and the phone keeps its messages.
// A scheduled Claude task (docs/whatsapp/README.md section F) reads new rows (admin_fu2_wa_inbox_new, admin token), adds private
// calendar events and records what it did (admin_fu2_wa_inbox_mark). The hourly watchdog then emails the owner ONE summary of
// the rows handled since the last email (WA_INBOX_EMAIL), and nothing in an hour with no calendar change.
// No page action reads WaInbox. Rows older than FU2_WA_INBOX_KEEP_DAYS are deleted.
// Photos / PDFs (Dec 2026): the text row says media_type (image|pdf) when the phone is fetching the file; the phone then
// uploads it (admin_fu2_wa_inbox_media, phone token) into a private Drive folder of the owner (WA_INBOX_MEDIA_FOLDER_ID, made on
// first use, never shared) -> media_id. inbox_new holds such a row back up to FU2_WA_INBOX_MEDIA_WAIT_H hours until its file
// (or media_note: why there is none) arrives. The task reads the file with admin_fu2_wa_inbox_media_get (admin token, base64).
// The 90-day prune trashes the files of the rows it deletes.
var FU2_WA_INBOX_SHEET = "WaInbox";
var FU2_WA_INBOX_HEADERS = ["id", "received_at", "session", "chat", "chat_alt", "is_group", "sender", "sender_name", "msg_at", "text",
  "wa_msg_id", "calendar_state", "event_title", "event_when", "event_id", "note", "handled_at", "emailed_at",
  "notion_state", "notion_title", "notion_url",   // Dec 2026: the same task also adds a card to the owner's Notion "Topics" (📥 Inbox)
  "media_type", "media_mime", "media_id", "media_note"];   // Dec 2026: a photo / PDF of the message (section comment above)
var FU2_WA_INBOX_MEDIA_MAX = 6 * 1024 * 1024;   // the phone keeps at most 5 MB
var FU2_WA_INBOX_MEDIA_WAIT_H = 2;
var FU2_WA_INBOX_MEDIA_MIMES = { image: /^image\/(jpeg|png|webp|gif|heic|heif)$/, pdf: /^application\/pdf$/ };
var FU2_WA_NOTION_STATES = { added: 1, updated: 1, none: 1 };
var FU2_WA_INBOX_STATES = { added: 1, updated: 1, asked: 1, ignored: 1 };
var FU2_WA_INBOX_KEEP_DAYS = 90;
var FU2_WA_INBOX_BATCH = 50;

function fu2_wa_inboxSession_() { return fu2_wa_list_(_props().getProperty("WA_INBOX_SESSION"))[0] || ""; }
function fu2_wa_clip_(v, n) { return String(v == null ? "" : v).slice(0, n); }
function fu2_wa_inboxSheet_() {
  var sh = _sheetByName(_dataSs(), FU2_WA_INBOX_SHEET, FU2_WA_INBOX_HEADERS);
  _ensureColumns(sh, FU2_WA_INBOX_HEADERS);
  return sh;
}
function fu2_wa_inboxRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  var w = Math.min(FU2_WA_INBOX_HEADERS.length, sh.getLastColumn());
  var v = sh.getRange(1, 1, sh.getLastRow(), w).getValues(), out = [];
  for (var i = 1; i < v.length; i++) {
    var o = { _row: i + 1 };
    FU2_WA_INBOX_HEADERS.forEach(function (k, j) { var x = j < w ? v[i][j] : ""; o[k] = x === null || x === undefined ? "" : (x instanceof Date ? _fmt(x, TZ, true) : String(x)); });
    if (o.id) out.push(o);
  }
  return out;
}
function fu2_wa_inboxVals_(o) { return FU2_WA_INBOX_HEADERS.map(function (k) { return o[k] === undefined || o[k] === null ? "" : String(o[k]); }); }
function fu2_wa_inboxWrite_(sh, row, o) {
  var rng = sh.getRange(row, 1, 1, FU2_WA_INBOX_HEADERS.length); rng.setNumberFormat("@"); rng.setValues([fu2_wa_inboxVals_(o)]);
}
function fu2_wa_inboxPublic_(r) {
  return { id: r.id, received_at: r.received_at, msg_at: r.msg_at, chat: r.chat, chat_alt: r.chat_alt, is_group: r.is_group === "yes",
    sender: r.sender, sender_name: r.sender_name, text: r.text, calendar_state: r.calendar_state, event_title: r.event_title,
    event_when: r.event_when, event_id: r.event_id, note: r.note, notion_state: r.notion_state, notion_title: r.notion_title, notion_url: r.notion_url,
    media_type: r.media_type, has_media: !!r.media_id, media_note: r.media_note };
}
function fu2_wa_inboxMediaWaiting_(r, cut) { return !!r.media_type && !r.media_id && !r.media_note && r.received_at >= cut; }

/** phone: {messages:[{session, wa_msg_id, chat, chat_alt, is_group, sender, sender_name, msg_at, text}]} -> {stored, dup, refused} */
function fu2_wa_inbox_(payload) {
  var allowed = fu2_wa_requireSender_(payload), ses = fu2_wa_inboxSession_();
  if (!ses) return { ok: false, error: "The inbox is off (WA_INBOX_SESSION is not set)." };
  var list = Array.isArray(payload.messages) ? payload.messages.slice(0, FU2_WA_INBOX_BATCH) : [];
  return _withLock(function () {
    var sh = fu2_wa_inboxSheet_(), have = {}, nowStr = fu2_wa_nowStr_(), add = [], dup = 0, refused = 0;
    fu2_wa_inboxRows_(sh).forEach(function (r) { have[r.session + "|" + r.wa_msg_id] = 1; });
    list.forEach(function (m) {
      var n = fu2_wa_list_(m && m.session)[0], id = fu2_wa_clip_(m && m.wa_msg_id, 100);
      if (!n || n !== ses || allowed.indexOf(n) === -1 || !id) { refused++; return; }   // another number's chats never land here
      if (have[n + "|" + id]) { dup++; return; }
      have[n + "|" + id] = 1;
      var at = +m.msg_at;
      add.push({ id: "IN-" + String(Utilities.getUuid()).replace(/-/g, "").slice(0, 12), received_at: nowStr, session: n,
        chat: fu2_wa_clip_(m.chat, 100), chat_alt: fu2_wa_clip_(m.chat_alt, 100), is_group: m.is_group === true ? "yes" : "",
        sender: fu2_wa_clip_(m.sender, 100), sender_name: fu2_wa_clip_(m.sender_name, 80),
        msg_at: isFinite(at) && at > 0 ? _fmt(new Date(at), TZ, true) : "", text: fu2_wa_clip_(m.text, 2000), wa_msg_id: id,
        media_type: FU2_WA_INBOX_MEDIA_MIMES[String(m.media_type || "")] ? String(m.media_type) : "" });
    });
    if (add.length) {
      var rng = sh.getRange(sh.getLastRow() + 1, 1, add.length, FU2_WA_INBOX_HEADERS.length);
      rng.setNumberFormat("@"); rng.setValues(add.map(fu2_wa_inboxVals_));   // plain text: a message starting with "=" stays text
    }
    return { ok: true, stored: add.length, dup: dup, refused: refused };
  });
}

/** owner: {limit?, include_asked?} -> {session, rows:[...], more} : rows the calendar task has not handled yet, oldest first. */
function fu2_wa_inboxNew_(payload) {
  var ses = fu2_wa_inboxSession_(), lim = Math.max(1, Math.min(200, parseInt(payload.limit, 10) || 100)), asked = payload.include_asked === true;
  var cut = _fmt(new Date(Date.now() - FU2_WA_INBOX_MEDIA_WAIT_H * 3600000), TZ, true), waiting = 0;
  var rows = fu2_wa_inboxRows_(_dataSs().getSheetByName(FU2_WA_INBOX_SHEET)).filter(function (r) {
    if (!(ses && r.session === ses && (r.calendar_state === "" || (asked && r.calendar_state === "asked")))) return false;
    if (fu2_wa_inboxMediaWaiting_(r, cut)) { waiting++; return false; }   // its photo is still on the way: next hour
    return true;
  });
  return { ok: true, session: ses, rows: rows.slice(0, lim).map(fu2_wa_inboxPublic_), more: rows.length > lim, waiting_media: waiting };
}

function fu2_wa_inboxMediaFolder_() { return fu2_wa_privateFolder_("WA_INBOX_MEDIA_FOLDER_ID", "Handasa WhatsApp inbox photos (private)"); }

/** phone: {session, wa_msg_id, media_type: image|pdf, media_mime, size, data_b64} or {session, wa_msg_id, media_type, error}
 *  -> {ok, media_id?} | {ok:false, drop:true, error} when the server will never take it (the phone then deletes its file). */
function fu2_wa_inboxMedia_(payload) {
  var allowed = fu2_wa_requireSender_(payload), ses = fu2_wa_inboxSession_();
  if (!ses) return { ok: false, error: "The inbox is off (WA_INBOX_SESSION is not set)." };
  var n = fu2_wa_list_(payload.session)[0], wid = fu2_wa_clip_(payload.wa_msg_id, 100), type = String(payload.media_type || "");
  if (!n || n !== ses || allowed.indexOf(n) === -1 || !wid) return { ok: false, drop: true, error: "not a message of the inbox number" };
  if (!FU2_WA_INBOX_MEDIA_MIMES[type]) return { ok: false, drop: true, error: "media_type must be image or pdf" };
  var find = function () { return fu2_wa_inboxRows_(_dataSs().getSheetByName(FU2_WA_INBOX_SHEET)).filter(function (r) { return r.session === n && r.wa_msg_id === wid; })[0]; };
  var row = find();
  if (!row) return { ok: false, drop: true, error: "no such message" };
  if (row.media_id || row.media_note) return { ok: true, dup: true, media_id: row.media_id };
  var note = "", file = null, mime = String(payload.media_mime || "").toLowerCase();
  if (payload.error) note = fu2_wa_clip_(payload.error, 200);
  else {
    if (!FU2_WA_INBOX_MEDIA_MIMES[type].test(mime)) return { ok: false, drop: true, error: "media_mime does not fit media_type" };
    var b64 = String(payload.data_b64 || "");
    if (!b64) return { ok: false, error: "data_b64 is empty." };
    var bytes = Utilities.base64Decode(b64);
    if (bytes.length > FU2_WA_INBOX_MEDIA_MAX) return { ok: false, drop: true, error: "file too big." };
    if (+payload.size !== bytes.length) return { ok: false, error: "size does not match (upload cut off?)." };
    var ext = type === "pdf" ? "pdf" : (mime.split("/")[1] || "jpg");
    file = fu2_wa_inboxMediaFolder_().createFile(Utilities.newBlob(bytes, mime, "wa-inbox_" + row.id + "." + ext));   // outside the lock
  }
  return _withLock(function () {
    var sh = fu2_wa_inboxSheet_(), r = fu2_wa_inboxRows_(sh).filter(function (x) { return x.id === row.id; })[0];
    if (!r || r.media_id || r.media_note) {   // deleted or done meanwhile
      if (file) { try { file.setTrashed(true); } catch (e) { console.error("wa inbox media trash: " + e); } }
      return r ? { ok: true, dup: true, media_id: r.media_id } : { ok: false, drop: true, error: "no such message" };
    }
    r.media_type = type;
    if (file) { r.media_id = file.getId(); r.media_mime = mime; } else r.media_note = note || "not saved";
    fu2_wa_inboxWrite_(sh, r._row, r);
    return { ok: true, media_id: r.media_id };
  });
}

/** owner: {id} (a WaInbox row id) -> {id, media_type, mime, name, size, data_b64}. Only a file the inbox stored can be read. */
function fu2_wa_inboxMediaGet_(payload) {
  var id = String(payload.id || "");
  var r = fu2_wa_inboxRows_(_dataSs().getSheetByName(FU2_WA_INBOX_SHEET)).filter(function (x) { return x.id === id; })[0];
  if (!r) throw new Error("No such inbox row.");
  if (!r.media_id) throw new Error(r.media_note ? "No file: " + r.media_note : "This row has no photo or PDF.");
  var f = DriveApp.getFileById(r.media_id), bytes = f.getBlob().getBytes();
  return { ok: true, id: id, media_type: r.media_type, mime: r.media_mime, name: f.getName(), size: bytes.length, data_b64: Utilities.base64Encode(bytes) };
}

/** owner: {marks:[{id, state: added|updated|asked|ignored, event_title?, event_when?, event_id?, note?,
 *                  notion_state?: added|updated|none, notion_title?, notion_url?}]} -> {updated, missing} */
function fu2_wa_inboxMark_(payload) {
  var marks = Array.isArray(payload.marks) ? payload.marks.slice(0, 200) : [];
  marks.forEach(function (m) {
    if (!m || !FU2_WA_INBOX_STATES[String(m.state || "")]) throw new Error("state must be added, updated, asked or ignored (" + (m && m.id) + ").");
    if (m.notion_state != null && m.notion_state !== "" && !FU2_WA_NOTION_STATES[String(m.notion_state)]) throw new Error("notion_state must be added, updated or none (" + m.id + ").");
    if (m.notion_url && !/^https:\/\/([a-z0-9-]+\.)*notion\.(so|com)\//.test(String(m.notion_url))) throw new Error("notion_url must be a Notion link (" + m.id + ").");
  });
  return _withLock(function () {
    var sh = fu2_wa_inboxSheet_(), byId = {}, nowStr = fu2_wa_nowStr_(), n = 0, missing = [];
    fu2_wa_inboxRows_(sh).forEach(function (r) { byId[r.id] = r; });
    marks.forEach(function (m) {
      var r = byId[String(m.id || "")];
      if (!r) { missing.push(String(m.id || "")); return; }
      r.calendar_state = String(m.state);
      ["event_title", "event_when", "event_id"].forEach(function (k) { if (m[k] != null) r[k] = fu2_wa_clip_(m[k], 200); });
      if (m.note != null) r.note = fu2_wa_clip_(m.note, 500);
      if (m.notion_state != null) r.notion_state = String(m.notion_state);
      if (m.notion_title != null) r.notion_title = fu2_wa_clip_(m.notion_title, 200);
      if (m.notion_url != null) r.notion_url = fu2_wa_clip_(m.notion_url, 300);
      r.handled_at = nowStr; r.emailed_at = "";
      fu2_wa_inboxWrite_(sh, r._row, r); n++;
    });
    return { ok: true, updated: n, missing: missing };
  });
}

/** Hourly (from fu2_wa_watchdog): ONE email to the owner about the calendar AND Notion changes since the last email; none when there are none.
 *  Also deletes rows older than FU2_WA_INBOX_KEEP_DAYS. Runs whatever WA_MODE is (the inbox does not send anything). */
function fu2_wa_inboxDigest() {
  if (!_dataSs().getSheetByName(FU2_WA_INBOX_SHEET)) return { ok: true, sent: false, why: "no inbox yet" };
  var cut = _fmt(new Date(Date.now() - FU2_WA_INBOX_KEEP_DAYS * 86400000), TZ, true);
  var todo = _withLock(function () {
    var sh = fu2_wa_inboxSheet_(), rows = fu2_wa_inboxRows_(sh), old = 0;
    while (old < rows.length && rows[old].received_at && rows[old].received_at < cut) old++;   // appended in order: the old ones are on top
    if (old) {
      rows.slice(0, old).forEach(function (r) { if (r.media_id) { try { DriveApp.getFileById(r.media_id).setTrashed(true); } catch (e) { console.error("wa inbox media trash " + r.media_id + ": " + e); } } });
      sh.deleteRows(2, rows[old - 1]._row - 1); rows = fu2_wa_inboxRows_(sh);
    }
    return rows.filter(function (r) { return r.handled_at && !r.emailed_at; });
  });
  if (!todo.length) return { ok: true, sent: false, why: "nothing new" };
  var by = { added: [], updated: [], asked: [], ignored: [] };
  todo.forEach(function (r) { (by[r.calendar_state] || by.ignored).push(r); });
  var notion = todo.filter(function (r) { return r.notion_state === "added" || r.notion_state === "updated"; });
  var changes = by.added.length + by.updated.length + by.asked.length + notion.length, sent = false, why = "";
  if (changes) {
    var to = String(_props().getProperty("WA_INBOX_EMAIL") || "").trim();
    if (!to) { try { to = Session.getEffectiveUser().getEmail(); } catch (e) { to = ""; } }
    if (!to) return { ok: false, sent: false, why: "WA_INBOX_EMAIL is not set" };
    if (MailApp.getRemainingDailyQuota() < 1) return { ok: false, sent: false, why: "Gmail daily quota used up; it goes next hour" };
    var line = function (r) {
      return "<li><b>" + _esc(r.event_title || "(no title)") + "</b>" + (r.event_when ? " · " + _esc(r.event_when) : "") +
        "<br><small>" + _esc(r.sender_name || r.sender) + " · " + _esc(r.msg_at || r.received_at) + ": " + _esc(String(r.text).slice(0, 200)) +
        (r.note ? "<br>" + _esc(r.note) : "") + "</small></li>";
    };
    var nline = function (r) {
      var t = _esc(r.notion_title || r.event_title || "(no title)");
      return "<li>" + (r.notion_state === "updated" ? "updated: " : "") + (r.notion_url ? '<a href="' + _esc(r.notion_url) + '">' + t + "</a>" : "<b>" + t + "</b>") +
        (r.event_when ? " · " + _esc(r.event_when) : "") + "<br><small>" + _esc(r.sender_name || r.sender) + ": " + _esc(String(r.text).slice(0, 200)) + "</small></li>";
    };
    var part = function (title, list) { return list.length ? "<h3>" + title + " (" + list.length + ")</h3><ul>" + list.map(line).join("") + "</ul>" : ""; };
    var subj = [by.added.length ? by.added.length + " added" : "", by.updated.length ? by.updated.length + " updated" : "",
      by.asked.length ? by.asked.length + " waiting for your answer" : "", notion.length ? notion.length + " in Notion" : ""].filter(String).join(", ");
    MailApp.sendEmail({ to: to, subject: "WhatsApp inbox: " + subj, name: "Handasa WhatsApp inbox",
      htmlBody: (by.added.length + by.updated.length + by.asked.length ? "<h2>Calendar</h2>" : "") +
        part("Added", by.added) + part("Updated", by.updated) + part("Waiting for your answer", by.asked) +
        (notion.length ? "<h2>Notion (📥 Inbox)</h2><ul>" + notion.map(nline).join("") + "</ul>" : "") +
        (by.ignored.length ? "<p><small>" + by.ignored.length + " other message" + (by.ignored.length === 1 ? "" : "s") + " had nothing for the calendar.</small></p>" : "") });
    sent = true;
  } else why = "only messages with nothing for the calendar";
  var ids = {}; todo.forEach(function (r) { ids[r.id] = r.handled_at; });
  _withLock(function () {   // a row marked again while the email went out keeps its new state for the next email
    var sh = fu2_wa_inboxSheet_(), nowStr = fu2_wa_nowStr_();
    fu2_wa_inboxRows_(sh).forEach(function (r) { if (ids[r.id] && ids[r.id] === r.handled_at && !r.emailed_at) { r.emailed_at = nowStr; fu2_wa_inboxWrite_(sh, r._row, r); } });
  });
  return { ok: true, sent: sent, rows: todo.length, why: why };
}

// ---------------------------------------------------------------------------------------------
// phone backups + the Quiz Maker app's phone manager (Dec 2026, docs/whatsapp/phone-manager-plan.md)
// ---------------------------------------------------------------------------------------------
// The phone uploads a .tgz of config.json + sessions/ (its WhatsApp logins, journals, inbox queues): nightly by itself, or
// "prepared" / "manual" when the app asks. It is stored in a private Drive folder of the owner (WA_BACKUP_FOLDER_ID, made on
// first use, never shared). The index lives in WA_BACKUPS (newest last). The phone's token can only UPLOAD; listing and
// downloading need the admin token (a stolen phone token must never give away the logins).
var FU2_WA_BACKUP_KEEP = { nightly: 14, prepared: 3, manual: 5 };
var FU2_WA_BACKUP_MAX_BYTES = 25 * 1024 * 1024;
var FU2_WA_BACKUP_ALERT_H = 48;

function fu2_wa_backups_() { try { var a = JSON.parse(_props().getProperty("WA_BACKUPS") || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function fu2_wa_backupFolder_() { return fu2_wa_privateFolder_("WA_BACKUP_FOLDER_ID", "Handasa WhatsApp phone backups (private)"); }
/** A Drive folder of the owner, made on first use (its id in the script property `prop`); never shared. */
function fu2_wa_privateFolder_(prop, name) {
  var p = _props(), id = p.getProperty(prop);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { console.error("wa folder " + prop + " " + id + ": " + e); } }
  var f = DriveApp.createFolder(name);
  p.setProperty(prop, f.getId());
  return f;
}

/** phone: {kind: nightly|prepared|manual, size, sha256, data_b64, device?} -> {id, name} */
function fu2_wa_backup_(payload) {
  var allowed = fu2_wa_requireSender_(payload);
  var kind = String(payload.kind || "");
  if (!FU2_WA_BACKUP_KEEP[kind]) throw new Error("kind must be nightly, prepared or manual.");
  var b64 = String(payload.data_b64 || ""), sha = String(payload.sha256 || "").toLowerCase();
  if (!b64) throw new Error("data_b64 is empty.");
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("sha256 is missing.");
  var bytes = Utilities.base64Decode(b64);
  if (bytes.length > FU2_WA_BACKUP_MAX_BYTES) throw new Error("backup too big.");
  if (+payload.size && +payload.size !== bytes.length) throw new Error("size does not match (upload cut off?).");
  var device = fu2_wa_list_(payload.device)[0] || "phone", stamp = _fmt(new Date(), TZ, true).replace(/[-: ]/g, "").replace(/^(\d{8})(\d{4}).*/, "$1-$2");
  var name = "wa-backup_" + device + "_" + kind + "_" + stamp + ".tgz";
  var file = fu2_wa_backupFolder_().createFile(Utilities.newBlob(bytes, "application/gzip", name));
  var entry = { id: file.getId(), name: name, kind: kind, device: device, at: fu2_wa_nowStr_(), ms: Date.now(), size: bytes.length, sha256: sha, sessions: allowed };
  return _withLock(function () {
    var list = fu2_wa_backups_().concat([entry]), keep = [], n = {};
    for (var i = list.length - 1; i >= 0; i--) {   // newest first: keep the last N of each kind, trash the rest
      var e = list[i]; n[e.kind] = (n[e.kind] || 0) + 1;
      if (n[e.kind] <= (FU2_WA_BACKUP_KEEP[e.kind] || 3)) keep.unshift(e);
      else { try { DriveApp.getFileById(e.id).setTrashed(true); } catch (x) { console.error("wa backup trash " + e.id + ": " + x); } }
    }
    _props().setProperty("WA_BACKUPS", JSON.stringify(keep));
    return { ok: true, id: entry.id, name: name, kind: kind };
  });
}
/** owner: -> {backups:[...newest first], folder_id} */
function fu2_wa_backupList_(payload) {
  return { ok: true, backups: fu2_wa_backups_().slice().reverse(), folder_id: _props().getProperty("WA_BACKUP_FOLDER_ID") || "" };
}
/** owner: {id} -> {name, kind, size, sha256, data_b64}. Only a file in the index can be read. */
function fu2_wa_backupGet_(payload) {
  var id = String(payload.id || ""), e = fu2_wa_backups_().filter(function (x) { return x.id === id; })[0];
  if (!e) throw new Error("No such backup.");
  var bytes = DriveApp.getFileById(id).getBlob().getBytes();
  return { ok: true, id: id, name: e.name, kind: e.kind, size: e.size, sha256: e.sha256, data_b64: Utilities.base64Encode(bytes) };
}
/** owner: {sessions: "ezz-main,sherif-01,..." | [..], rotate?} -> {token, sessions}. The app writes the token into the phone's
 *  config.json. rotate: a new token (the old one stops at once; the phone needs "Save to phone" again). */
function fu2_wa_setupDeviceAction_(payload) {
  var s = Array.isArray(payload.sessions) ? payload.sessions.join(",") : String(payload.sessions || "");
  if (payload.rotate === true) _props().deleteProperty("WA_DEVICE_TOKEN");
  var r = fu2_wa_setupDevice(s);
  return { ok: true, token: _props().getProperty("WA_DEVICE_TOKEN"), sessions: r.sessions };
}
/** owner: {} -> removes WA_SENDER_TOKEN, the first phone's key (Y7 Prime, Nov 2026). That phone is then refused, so its
 *  "logged out" heartbeats stop alerting. Only the multi-number device key (WA_DEVICE_TOKEN) is accepted afterwards. */
function fu2_wa_revokeOldSenderAction_(payload) {
  var had = !!_props().getProperty("WA_SENDER_TOKEN");
  _props().deleteProperty("WA_SENDER_TOKEN");
  return { ok: true, removed: had, device_token_set: !!_props().getProperty("WA_DEVICE_TOKEN") };
}
/** owner: {phone, session} -> fu2_wa_setTeacherSession */
function fu2_wa_setTeacherSessionAction_(payload) {
  var r = fu2_wa_setTeacherSession(String(payload.phone || ""), String(payload.session == null ? "" : payload.session));
  return { ok: true, row: r.row, session: r.session };
}
/** From the hourly watchdog: Telegram once a day when the phone is alive but no backup arrived for FU2_WA_BACKUP_ALERT_H hours. */
function fu2_wa_backupWatch_() {
  var list = fu2_wa_backups_(); if (!list.length) return;   // backups not set up yet
  var last = list[list.length - 1], ageH = (Date.now() - (+last.ms || 0)) / 3600000;
  var seen = fu2_wa_seen_(), alive = seen && seen.ms && Date.now() - seen.ms < 24 * 3600000;
  if (!alive || ageH < FU2_WA_BACKUP_ALERT_H || _props().getProperty("WA_BACKUP_NAG") === fu2_wa_today_()) return;
  fu2_wa_alert_("💾 <b>WhatsApp phone: no backup for " + Math.round(ageH) + " hours</b>\nThe phone is alive but its nightly backup " +
    "has not arrived since " + _esc(last.at) + ". Check data/sender.log on the phone (\"nightly backup\").");
  _props().setProperty("WA_BACKUP_NAG", fu2_wa_today_());
}

// ---------------------------------------------------------------------------------------------
// route map for FollowupRouter.gs
// ---------------------------------------------------------------------------------------------
function fu2_wa_wrap_(fn, admin) {
  return function (payload) {
    try {
      payload = payload || {};
      if (admin) _requireAdminAny(payload);
      return fn(payload);
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  };
}
function fu2_wa_routes_() {
  return {
    admin_fu2_wa_status: fu2_wa_wrap_(fu2_wa_status_, true),
    admin_fu2_wa_enqueue: fu2_wa_wrap_(fu2_wa_enqueue_, true),
    admin_fu2_wa_cancel: fu2_wa_wrap_(fu2_wa_cancel_, true),
    admin_fu2_wa_claim: fu2_wa_wrap_(fu2_wa_claim_, false),
    admin_fu2_wa_report: fu2_wa_wrap_(fu2_wa_report_, false),
    admin_fu2_wa_heartbeat: fu2_wa_wrap_(fu2_wa_heartbeat_, false),
    admin_fu2_wa_inbox: fu2_wa_wrap_(fu2_wa_inbox_, false),
    admin_fu2_wa_inbox_new: fu2_wa_wrap_(fu2_wa_inboxNew_, true),
    admin_fu2_wa_inbox_mark: fu2_wa_wrap_(fu2_wa_inboxMark_, true),
    admin_fu2_wa_inbox_media: fu2_wa_wrap_(fu2_wa_inboxMedia_, false),
    admin_fu2_wa_inbox_media_get: fu2_wa_wrap_(fu2_wa_inboxMediaGet_, true),
    admin_fu2_wa_backup: fu2_wa_wrap_(fu2_wa_backup_, false),
    admin_fu2_wa_backup_list: fu2_wa_wrap_(fu2_wa_backupList_, true),
    admin_fu2_wa_backup_get: fu2_wa_wrap_(fu2_wa_backupGet_, true),
    admin_fu2_wa_setup_device: fu2_wa_wrap_(fu2_wa_setupDeviceAction_, true),
    admin_fu2_wa_set_teacher_session: fu2_wa_wrap_(fu2_wa_setTeacherSessionAction_, true),
    admin_fu2_wa_revoke_old_sender: fu2_wa_wrap_(fu2_wa_revokeOldSenderAction_, true),
    admin_fu2_wa_claude_key_set: fu2_wa_wrap_(ck_setAction_, true),
    admin_fu2_wa_claude_key_status: fu2_wa_wrap_(ck_statusAction_, true),
  };
}

// =====================================================================================
// The Claude inbox task key  (Dec 2026)
//
// Saves the key that lets the backend start the cloud task "WhatsApp inbox -> Calendar + Notion" (Anthropic's API
// trigger for a scheduled task, docs/whatsapp/README.md section F). The key is made once on claude.ai (the task's edit
// dialog: Add trigger > API > Generate token) and pasted into the Quiz Maker app (tab "WhatsApp phone", owner only),
// which calls these two actions. The Apps Script settings page only shows 50 Script Properties, so this is the way in.
//
//   admin_fu2_wa_claude_key_set     owner: {key} saves it, {clear:true} removes it -> the status below
//   admin_fu2_wa_claude_key_status  owner: {} -> {ok, set, ends_with, saved_at}  (never the key itself)
//
// Routed through fu2_wa_routes_() below. Neither action is in P4_ACTIONS or P3_STAFF_ALLOW, so a
// teacher token or an assistant session is refused: only the ADMIN_TOKEN (the owner's app) or the owner's session.
// =====================================================================================

var CK_PROP = "CLAUDE_ROUTINE_FIRE_TOKEN";
var CK_PROP_AT = "CLAUDE_ROUTINE_FIRE_TOKEN_SAVED_AT";

function ck_status_() {
  var k = _props().getProperty(CK_PROP) || "";
  return { ok: true, set: !!k, ends_with: k ? k.slice(-4) : "", saved_at: k ? (_props().getProperty(CK_PROP_AT) || "") : "" };
}

function ck_setAction_(payload) {
  if (payload.clear === true) {
    _props().deleteProperty(CK_PROP);
    _props().deleteProperty(CK_PROP_AT);
    return ck_status_();
  }
  var key = String(payload.key == null ? "" : payload.key).trim();
  if (!/^sk-ant-[A-Za-z0-9_\-]{16,400}$/.test(key)) {
    throw new Error("That does not look like the task's key (it starts with sk-ant-). Copy it again from claude.ai.");
  }
  _props().setProperty(CK_PROP, key);
  _props().setProperty(CK_PROP_AT, _fmt(new Date(), TZ, true));
  return ck_status_();
}

function ck_statusAction_(payload) { return ck_status_(); }
