// =====================================================================================
// SupportReset.gs  (Dec 2026): "Forgot password" through Platform Technical Support · الدعم الفني
//
// Why: the old reset only asked for the parent's phone number, which classmates often know. Here a code goes by WhatsApp to
// a number ON THE ACCOUNT (the student's own or the parent's), so knowing a number is not enough.
//
//   1. The sign-in window calls reset_start {phone, to: "own" | "parent"} -> a secret (`request`) only that browser keeps.
//   2. The spare phone (tools/wa-sender, a session with "support": true) asks admin_fu2_sr_out every few seconds and sends
//      the 6-digit code from the support number. A code nobody took within SR_SEND_MS is never sent late.
//   3. The student types the code and a new password in the same browser (reset_finish). Older sessions are signed out.
//   4. SR_CODES_DAY codes per student per day. After that, or when a code cannot be sent (phone offline, number not on
//      WhatsApp), the student may ask for a MANUAL request (reset_manual): the owner approves or denies it with the buttons
//      of the Telegram notice (sa: / sd:, Code.gs handleTelegramUpdate) or on dashboard/support.html, and the same browser
//      then sets the password. The screen shows a 4-digit request number: the owner calls the number on the account and asks
//      for it, so somebody else's request is not approved by mistake.
//
// The number: Script Property SUPPORT_WA, set from dashboard/support.html (admin_fu2_sr_set). NOT SET = this service is off
// and the old parent-number reset keeps working. Set = the old reset is refused (handleResetPassword asks sr_on_()).
// SUPPORT_WA_SESSION = the phone app's session name for that number; empty = manual requests only.
//
// Never here: staff accounts (is_admin or any role), the same rule as the old reset (R-SEC04). The secret is stored hashed;
// the code is never in an answer to the browser or on the dashboard, and is wiped from the sheet when the request ends.
// Actions: support_info, reset_start, reset_status, reset_manual, reset_finish (public, routed by Code.gs), admin_fu2_sr_*.
// =====================================================================================

var SR_SHEET = "ResetRequests";
var SR_HEADERS = ["id", "code", "phone", "name", "status", "created_at", "created_ms", "decided_ms", "by", "note", "kind", "to", "tries"];
var SR_NAME_EN = "Platform Technical Support";
var SR_NAME_AR = "الدعم الفني";
var SR_CODES_DAY = 2;               // codes per student per day (a code that was never sent does not count)
var SR_MANUAL_DAY = 3;              // manual requests per student per day
var SR_ALL_DAY = 60;                // codes per day from the support number, for the number's own safety
var SR_SEND_MS = 3 * 60000;         // the phone must take a code within this time
var SR_CODE_MS = 15 * 60000;        // a sent code works this long
var SR_TRIES = 5;                   // wrong codes per request
var SR_OPEN_MS = 24 * 3600000;      // a manual request waits this long, and again to choose the password once approved
var SR_KEEP_MS = 30 * 86400000;     // rows older than this are deleted
var SR_PER_PHONE_HOUR = 8;
var SR_ALL_HOUR = 60;               // a flood of requests stops here, not in the owner's Telegram
var SR_ALIVE_SEC = 200;             // no question from the phone for this long = offline
var SR_STAFF_MSG = "This account can't be reset here.";

function sr_wa_() { return String(_props().getProperty("SUPPORT_WA") || "").replace(/\D/g, ""); }
function sr_session_() { return String(_props().getProperty("SUPPORT_WA_SESSION") || "").trim().toLowerCase(); }
function sr_on_() { return !!sr_wa_(); }
function sr_alive_() { return !!sr_session_() && CacheService.getScriptCache().get("rs:alive") === "1"; }
function sr_hash_(s) { return _pwHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function sr_digits_(n) {
  var low = Math.pow(10, n - 1);
  return String(low + parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 10), 16) % (9 * low));
}
function sr_sheet_() {
  var sh = _sheetByName(_dataSs(), SR_SHEET, SR_HEADERS);
  if (sh.getLastColumn() < SR_HEADERS.length) sh.getRange(1, 1, 1, SR_HEADERS.length).setValues([SR_HEADERS]);   // made before the last columns existed
  return sh;
}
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
/** code:   queued -> sending -> sent -> used ; failed (never sent), locked (wrong codes), expired
 *  manual: pending -> verified -> used ; rejected, expired */
function sr_state_(r, now) {
  var age = now - (+r.created_ms || 0), since = now - (+r.decided_ms || 0);
  if (r.status === "queued" && age > SR_SEND_MS) return "failed";
  if ((r.status === "sending" || r.status === "sent") && since > SR_CODE_MS) return "expired";
  if (r.status === "pending" && age > SR_OPEN_MS) return "expired";
  if (r.status === "verified" && since > SR_OPEN_MS) return "expired";
  return r.status;
}
function sr_decide_(sh, r, status, by, note) {
  r.status = status; r.decided_ms = String(Date.now()); r.by = by; if (note !== undefined) r.note = note;
  if (status !== "verified" && status !== "sending" && status !== "sent") r.code = "";
  sr_write_(sh, r._row, r);
}
/** The parent's number when there is a full one that is not the student's own, else "". */
function sr_parent_(found) {
  var own = _phoneKey(found.phone), parent = _phoneKey(found.parent_phone || "");
  return parent.length === 10 && parent !== own ? _normalizePhone(found.parent_phone) : "";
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
/** Today's rows of one kind (one account, or all of them with phone ""). */
function sr_today_(rows, kind, phone) {
  var day = _fmt(new Date(), TZ, false);
  return rows.filter(function (r) { return r.kind === kind && r.created_at.slice(0, 10) === day && (!phone || _phoneKey(r.phone) === _phoneKey(phone)); });
}
function sr_counts_(r, now) { return sr_state_(r, now) !== "failed"; }
/** Why this account cannot get a code by WhatsApp now: "" | "limit" | "offline" | "busy". */
function sr_block_(rows, phone, now) {
  var spent = function (list) { return list.filter(function (r) { return sr_counts_(r, now); }).length; };
  if (spent(sr_today_(rows, "code", phone)) >= SR_CODES_DAY) return "limit";
  if (!sr_alive_()) return "offline";
  return spent(sr_today_(rows, "code", "")) >= SR_ALL_DAY ? "busy" : "";
}
/** The student's row, or an error the student may read. */
function sr_account_(payload) {
  if (!payload.phone) throw new Error("Missing phone.");
  var found = _findStudentRow(_students(), payload.phone);
  if (!found) throw new Error("No account with this phone number.");
  if (_isStaffRow(found)) throw new Error(SR_STAFF_MSG);
  return found;
}
/** Deletes the leading rows past their time (oldest first) and returns the rest. */
function sr_tidy_(sh, now) {
  var rows = sr_rows_(sh), old = 0;
  while (old < rows.length && now - (+rows[old].created_ms || 0) > SR_KEEP_MS) old++;
  if (!old) return rows;
  sh.deleteRows(2, old);
  return sr_rows_(sh);
}
/** Digits with the country code, as WhatsApp needs them; "" when it is not a full number. */
function sr_waNumber_(v) {
  var d = _canonicalPhone(v).replace(/\D/g, "").replace(/^00/, "");
  return /^01[0125]\d{8}$/.test(d) ? "2" + d : /^[1-9]\d{9,14}$/.test(d) ? d : "";
}
/** Adds a row and returns the browser's secret. */
function sr_add_(sh, found, o) {
  var request = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  sr_write_(sh, sh.getLastRow() + 1, Object.assign({ id: sr_hash_(request), phone: _normalizePhone(found.phone),
    name: String(found.display_name == null ? "" : found.display_name), created_at: _fmt(new Date(), TZ, true), created_ms: Date.now() }, o));
  return request;
}

// ---- public ---------------------------------------------------------------------------------
function sr_info(resp, payload) { return { ok: true, name_en: SR_NAME_EN, name_ar: SR_NAME_AR, wa: sr_wa_() }; }

/** {phone, to: "own" | "parent"} -> {request, minutes, left} ; {manual: why} when only a manual request is possible ;
 *  {off: true} while no support number is set (the page shows the old form). */
function sr_start(resp, payload) {
  if (!sr_on_()) return { ok: true, off: true };
  var to = String(payload.to || "");
  if (to !== "own" && to !== "parent") throw new Error("Please refresh the page and try again.");   // a page from before this version
  return _withLock(function () {
    var found = sr_account_(payload), sh = sr_sheet_(), now = Date.now(), rows = sr_tidy_(sh, now);
    var why = sr_block_(rows, found.phone, now);
    if (why) return { ok: true, manual: why };
    var number = sr_waNumber_(to === "own" ? found.phone : sr_parent_(found));
    if (!number) throw new Error(to === "own" ? "This account's number can't get WhatsApp messages. Use the parent's WhatsApp." : "There is no parent's number on this account. Use your own WhatsApp.");
    sr_bump_("rs:" + _phoneKey(found.phone), SR_PER_PHONE_HOUR);
    sr_bump_("rs:all", SR_ALL_HOUR);
    var request = sr_add_(sh, found, { kind: "code", to: to, code: sr_digits_(6), status: "queued", tries: 0 });
    CacheService.getScriptCache().put("rs:work", "1", 600);   // the phone's next question reads the sheet
    var used = sr_today_(rows, "code", found.phone).filter(function (r) { return sr_counts_(r, now); }).length + 1;
    return { ok: true, request: request, minutes: Math.round(SR_CODE_MS / 60000), left: SR_CODES_DAY - used };
  });
}

/** {phone} -> {request, ref, hours}: asks the owner. Only when a code is not possible. */
function sr_manual(resp, payload) {
  if (!sr_on_()) return { ok: true, off: true };
  var info = _withLock(function () {
    var found = sr_account_(payload), sh = sr_sheet_(), now = Date.now(), rows = sr_tidy_(sh, now), mine = sr_today_(rows, "code", found.phone);
    var why = sr_block_(rows, found.phone, now);
    if (!why && mine.some(function (r) { return sr_state_(r, now) === "failed"; })) why = "not_sent";
    if (!why) throw new Error("Ask for a code on WhatsApp first.");
    if (sr_today_(rows, "manual", found.phone).length >= SR_MANUAL_DAY) throw new Error("Too many manual requests today. Please talk to your teacher.");
    sr_bump_("rs:all", SR_ALL_HOUR);
    var taken = {}, ref;
    rows.forEach(function (r) { if (r.kind === "manual" && sr_state_(r, now) === "pending") taken[r.code] = 1; });
    do { ref = sr_digits_(4); } while (taken[ref]);
    var request = sr_add_(sh, found, { kind: "manual", code: ref, status: "pending", note: why });
    return { request: request, ref: ref, why: why, name: String(found.display_name == null ? "" : found.display_name), phone: _restoreLeadingZero(found.phone), parent: sr_parent_(found) ? _restoreLeadingZero(found.parent_phone) : "" };
  });
  var id = sr_hash_(info.request).slice(0, 32);   // Telegram allows 64 bytes in a button
  _notifyAdmin("🔑 <b>طلب يدوي لتغيير كلمة السر</b>\n\n👤 " + _esc(info.name) + "\n📱 الطالب: " + _esc(info.phone) + (info.parent ? "\n👪 ولي الأمر: " + _esc(info.parent) : "") +
    "\n❓ " + sr_whyAr_(info.why) + "\n🔢 رقم الطلب: <b>" + info.ref + "</b>" +
    "\n\nقبل ما توافق: كلّم رقم من الاتنين دول واسأله عن رقم الطلب اللي ظاهر على شاشته. لو مش عارفه، ارفض.", null, null,
    { rows: [[{ text: "✅ Approve", callback_data: "sa:" + id }, { text: "❌ Deny", callback_data: "sd:" + id }]] });
  return { ok: true, request: info.request, ref: info.ref, hours: Math.round(SR_OPEN_MS / 3600000) };
}
function sr_whyAr_(why) {
  return why === "limit" ? "استخدم الكودين بتوع النهارده" : why === "offline" ? "موبايل الدعم الفني مش متصل" : why === "busy" ? "رقم الدعم وصل لحد الرسائل اليومي" : "الكود متبعتش على الواتساب";
}

/** {request} -> {status, note}. An unknown request reads as expired. */
function sr_status(resp, payload) {
  var r = sr_find_(sr_rows_(_dataSs().getSheetByName(SR_SHEET)), payload.request);
  return { ok: true, status: r ? sr_state_(r, Date.now()) : "expired", note: r && r.kind === "code" ? r.note : "" };
}

/** {request, new_password_hash, code (not for a manual request)} -> the same signed-in answer as login. Works once. */
function sr_finish(resp, payload) {
  var hash = String(payload.new_password_hash || "");
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error("Missing new password.");
  return _withLock(function () {
    var sh = sr_sheet_(), r = sr_find_(sr_rows_(sh), payload.request), state = r ? sr_state_(r, Date.now()) : "expired";
    if (r && r.kind === "code") {
      if (state === "queued") throw new Error("The code hasn't been sent yet.");
      if (state === "locked") throw new Error("Too many wrong codes. Start again.");
      if (state !== "sending" && state !== "sent") throw new Error("This code has ended. Start again.");
      if (!p4_safeEq_(r.code, String(payload.code || "").trim())) {
        r.tries = String((+r.tries || 0) + 1);
        if (+r.tries >= SR_TRIES) { sr_decide_(sh, r, "locked", "auto"); throw new Error("Too many wrong codes. Start again."); }
        sr_write_(sh, r._row, r);
        throw new Error("Wrong code. Check the WhatsApp message and try again.");
      }
    } else if (state !== "verified") throw new Error(state === "pending" ? "Your request hasn't been approved yet." : "This request has ended. Start again.");
    var sheet = _students(), found = _findStudentRow(sheet, r.phone);
    if (!found || _isStaffRow(found)) throw new Error(SR_STAFF_MSG);
    sr_decide_(sh, r, "used", r.kind === "code" ? "auto" : r.by);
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
/** The message. The name is typed by whoever registered, so only letters and spaces of it are used (no links, no numbers). */
function sr_text_(r) {
  var name = r.name.replace(/[^A-Za-z\u0621-\u064A\s]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return "كود تغيير كلمة السر" + (name ? " لحساب " + name : "") + " على Handasa: " + r.code +
    "\n\nالكود شغال " + Math.round(SR_CODE_MS / 60000) + " دقيقة. متديش الكود لأي حد، حتى لو قال إنه من الدعم الفني." +
    "\nلو إنت مطلبتش الكود، تجاهل الرسالة وكلمة السر هتفضل زي ما هي.";
}
/** {session, results: [{id, ok, error}]} -> {items: [{id, to, text}]}. Asked every few seconds: it reads the sheet only when
 *  there is something to do. An item is handed out once; it is never handed out again, so no code is ever sent twice. */
function sr_out_(payload) {
  var allowed = fu2_wa_requireSender_(payload), ses = sr_session_(), n = String(payload.session || "").trim().toLowerCase();
  if (!ses || n !== ses || allowed.indexOf(n) === -1) return { ok: false, error: "This number is not the support number." };
  var cache = CacheService.getScriptCache(), results = Array.isArray(payload.results) ? payload.results.slice(0, 20) : [];
  cache.put("rs:alive", "1", SR_ALIVE_SEC);
  if (!results.length && cache.get("rs:work") !== "1") return { ok: true, items: [] };
  return _withLock(function () {
    var sh = sr_sheet_(), rows = sr_rows_(sh), now = Date.now(), items = [];
    results.forEach(function (x) {
      var r = rows.filter(function (y) { return y.kind === "code" && y.id === String((x && x.id) || ""); })[0];
      if (!r || r.status !== "sending") return;
      if (x.ok === true) sr_decide_(sh, r, "sent", "auto");
      else sr_decide_(sh, r, "failed", "auto", /not on WhatsApp/i.test(String(x.error || "")) ? "no_whatsapp" : "not_sent");
    });
    rows.forEach(function (r) {
      if (r.kind !== "code" || r.status !== "queued" || sr_state_(r, now) !== "queued" || items.length >= 5) return;
      var found = _findStudentRow(_students(), r.phone);
      var number = found && !_isStaffRow(found) ? sr_waNumber_(r.to === "parent" ? sr_parent_(found) : found.phone) : "";
      if (!number) return sr_decide_(sh, r, "failed", "auto", "not_sent");
      sr_decide_(sh, r, "sending", "auto");
      items.push({ id: r.id, to: number, text: sr_text_(r) });
    });
    if (!rows.some(function (r) { return r.kind === "code" && sr_state_(r, now) === "queued"; })) cache.remove("rs:work");
    return { ok: true, items: items };
  });
}

// ---- the owner (Telegram, dashboard/support.html) -------------------------------------------------
function sr_list_() {
  var now = Date.now(), ses = sr_session_(), sheet = _students();
  var rows = sr_rows_(_dataSs().getSheetByName(SR_SHEET)).reverse().slice(0, 60).map(function (r) {
    var st = sr_state_(r, now), o = { id: r.id, kind: r.kind, name: r.name, status: st, created_at: r.created_at, by: r.by, note: r.note };
    if (st === "pending") {
      var f = _findStudentRow(sheet, r.phone);
      o.code = r.code; o.phone = r.phone; o.parent_phone = f && sr_parent_(f) ? _restoreLeadingZero(f.parent_phone) : "";
    }
    return o;
  });
  return { ok: true, wa: sr_wa_(), session: ses, online: sr_alive_(), rows: rows };
}
/** Approves or denies one waiting manual request; id = the whole id or its first 32 characters. */
function sr_decideOne_(id, approve, by) {
  return _withLock(function () {
    var sh = sr_sheet_(), r = /^[0-9a-f]{32,64}$/.test(id) ? sr_rows_(sh).filter(function (x) { return x.id.indexOf(id) === 0; })[0] : null;
    if (!r || r.kind !== "manual" || sr_state_(r, Date.now()) !== "pending") throw new Error("This request is no longer waiting.");
    sr_decide_(sh, r, approve ? "verified" : "rejected", "owner");
    if (typeof p2_audit === "function") try { p2_audit(by, "admin_fu2_sr_decide", r.phone, "", r.status); } catch (e) {}
    return r;
  });
}
/** {id, approve: true|false} */
function sr_decideAction_(payload) {
  return { ok: true, status: sr_decideOne_(String(payload.id || ""), payload.approve === true, payload.token ? "token" : payload.student_id).status };
}
/** A tap on Approve / Deny; Code.gs has already checked that the tapper is the owner. Returns the line to show, never throws. */
function sr_decideFromTelegram_(id, approve) {
  try { sr_decideOne_(String(id), approve, "telegram"); return approve ? "✅ اتوافق. الطالب يقدر يختار كلمة سر جديدة دلوقتي من نفس الصفحة." : "❌ اترفض"; }
  catch (e) { return "⚠️ " + (/no longer waiting/.test(String(e && e.message)) ? "الطلب ده مبقاش مستني (اتقرر فيه قبل كده أو وقته خلص)." : String((e && e.message) || e).slice(0, 200)); }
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
    admin_fu2_sr_out: fu2_wa_wrap_(sr_out_, false),      // the phone's own token
    admin_fu2_sr_list: fu2_wa_wrap_(sr_list_, true),
    admin_fu2_sr_decide: fu2_wa_wrap_(sr_decideAction_, true),
    admin_fu2_sr_set: fu2_wa_wrap_(sr_setAction_, true),
  };
}
