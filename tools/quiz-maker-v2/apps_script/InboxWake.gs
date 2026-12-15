// =====================================================================================
// InboxWake.gs  (Dec 2026) starts the cloud scheduled task "WhatsApp inbox -> Calendar + Notion" only when new
// WhatsApp inbox rows are waiting, instead of an hourly run that is usually empty (docs/whatsapp/README.md section F).
//
//   iw_tick()      time-driven, every 5 minutes (iw_install makes the trigger, run it once from the editor)
//   iw_routes_()   {admin_fu2_iw_status, admin_fu2_iw_install, admin_fu2_iw_tick}: owner only; merged by fu2_routes_() in FollowupRouter.gs by name
//
// Rules: fire when the inbox session has an unhandled row (calendar_state "", not still waiting for its photo) that
// arrived 10+ minutes ago AND the last successful fire was 30+ minutes ago. A row the last successful fire already
// had (received before it) is only fired for again after 60 minutes (catch-up: the run may have been refused for the
// owner's Claude usage limit). Failures retry on later ticks (429 honours Retry-After); the 3rd failure in a row sends
// ONE Telegram alert, none again until a fire succeeds. No quiet hours.
// The API key is the Script Property CLAUDE_ROUTINE_FIRE_TOKEN. It is never logged and never returned.
// State: Script Properties IW_LAST_FIRE_MS (last SUCCESSFUL fire), IW_LAST_RESULT, IW_FAILURES, IW_ALERTED, IW_RETRY_AFTER_MS.
// =====================================================================================

var IW_ROUTINE_ID = "trig_015zUkhtbJZJtYk9eWFvDXaD";
var IW_FIRE_URL = "https://api.anthropic.com/v1/claude_code/routines/" + IW_ROUTINE_ID + "/fire";
var IW_ROW_AGE_MIN = 10;
var IW_GAP_MIN = 30;
var IW_CATCHUP_MIN = 60;
var IW_ALERT_AFTER = 3;

function iw_prop_(k) { return _props().getProperty(k); }
function iw_num_(k) { var n = parseInt(iw_prop_(k), 10); return isFinite(n) ? n : 0; }
function iw_set_(k, v) { _props().setProperty(k, String(v)); }
function iw_str_(ms) { return _fmt(new Date(ms), TZ, true); }

/** The inbox rows the task has not handled yet (its photo is not still on the way). */
function iw_pending_(nowMs) {
  var ses = fu2_wa_inboxSession_();
  if (!ses) return [];
  var cut = _fmt(new Date(nowMs - FU2_WA_INBOX_MEDIA_WAIT_H * 3600000), TZ, true);
  return fu2_wa_inboxRows_(_dataSs().getSheetByName(FU2_WA_INBOX_SHEET)).filter(function (r) {
    return r.session === ses && r.calendar_state === "" && !fu2_wa_inboxMediaWaiting_(r, cut);
  });
}

/** Pure decision: {fire:bool, rows:n, why}. */
function iw_decide_(nowMs) {
  if (!iw_prop_("CLAUDE_ROUTINE_FIRE_TOKEN")) return { fire: false, rows: 0, why: "token not set" };
  if (nowMs < iw_num_("IW_RETRY_AFTER_MS")) return { fire: false, rows: 0, why: "waiting for Retry-After" };
  var ready = iw_str_(nowMs - IW_ROW_AGE_MIN * 60000);
  var rows = iw_pending_(nowMs).filter(function (r) { return r.received_at <= ready; });
  if (!rows.length) return { fire: false, rows: 0, why: "nothing waiting" };
  var last = iw_num_("IW_LAST_FIRE_MS"), lastStr = last ? iw_str_(last) : "";
  var since = last ? (nowMs - last) / 60000 : Infinity;
  if (since < IW_GAP_MIN) return { fire: false, rows: rows.length, why: "fired less than 30 min ago" };
  var fresh = !last || rows.some(function (r) { return r.received_at > lastStr; });
  if (!fresh && since < IW_CATCHUP_MIN) return { fire: false, rows: rows.length, why: "the last fire already had these rows" };
  return { fire: true, rows: rows.length, why: fresh ? "new rows" : "catch-up" };
}

function iw_fire_(n) {
  var token = iw_prop_("CLAUDE_ROUTINE_FIRE_TOKEN");
  var res;
  try {
    res = UrlFetchApp.fetch(IW_FIRE_URL, {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + token, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01" },
      payload: JSON.stringify({ text: "woken by backend: " + n + " new inbox rows" }),
    });
  } catch (e) { return { ok: false, result: "network error" }; }
  var code = res.getResponseCode(), body = {};
  try { body = JSON.parse(res.getContentText() || "{}"); } catch (e) { body = {}; }
  if (code === 200 && body && body.claude_code_session_id) return { ok: true, result: "ok 200" };
  var out = { ok: false, result: code === 200 ? "http 200 without session id" : "http " + code };
  if (code === 429) {
    var h = res.getHeaders ? res.getHeaders() : {}, ra = 0;
    Object.keys(h || {}).forEach(function (k) { if (String(k).toLowerCase() === "retry-after") ra = parseInt(h[k], 10) || 0; });
    out.retryAfterSec = Math.max(0, Math.min(ra, 3600));
  }
  return out;
}

function iw_tick() {
  var now = Date.now(), d = iw_decide_(now);
  if (!d.fire) return { ok: true, fired: false, why: d.why, rows: d.rows };
  var r = iw_fire_(d.rows);
  iw_set_("IW_LAST_RESULT", iw_str_(now) + " " + r.result);
  if (r.ok) {
    iw_set_("IW_LAST_FIRE_MS", now); iw_set_("IW_FAILURES", 0); iw_set_("IW_ALERTED", ""); iw_set_("IW_RETRY_AFTER_MS", 0);
    return { ok: true, fired: true, why: d.why, rows: d.rows };
  }
  var f = iw_num_("IW_FAILURES") + 1;
  iw_set_("IW_FAILURES", f);
  if (r.retryAfterSec) iw_set_("IW_RETRY_AFTER_MS", now + r.retryAfterSec * 1000);
  if (f >= IW_ALERT_AFTER && !iw_prop_("IW_ALERTED")) {
    iw_set_("IW_ALERTED", "1");
    _notifyAdmin("⚠️ <b>WhatsApp inbox task could not be started</b> (" + f + " failures in a row, last: " + r.result +
      "). " + d.rows + " row(s) wait. Check CLAUDE_ROUTINE_FIRE_TOKEN; no more alerts until a start succeeds.");
  }
  return { ok: true, fired: false, why: "failed: " + r.result, rows: d.rows };
}

function iw_status_() {
  var now = Date.now(), last = iw_num_("IW_LAST_FIRE_MS");
  return { ok: true, token_set: !!iw_prop_("CLAUDE_ROUTINE_FIRE_TOKEN"), last_fire_at: last ? iw_str_(last) : "",
    last_result: iw_prop_("IW_LAST_RESULT") || "", failures: iw_num_("IW_FAILURES"), pending_rows: iw_pending_(now).length };
}

function iw_install() {
  iw_remove();
  ScriptApp.newTrigger("iw_tick").timeBased().everyMinutes(5).create();
  return "iw_tick runs every 5 minutes";
}
function iw_remove() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "iw_tick") ScriptApp.deleteTrigger(t); });
}

function iw_routes_() {
  return {
    admin_fu2_iw_status: function (payload) {
      try { _requireAdminAny(payload || {}); return iw_status_(); }
      catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
    // owner: installs (or re-installs) the 5-minute trigger from the app, so nobody has to open the editor.
    admin_fu2_iw_install: function (payload) {
      try { _requireAdminAny(payload || {}); var m = iw_install(); var st = iw_status_(); st.installed = m; return st; }
      catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
    // owner: runs one tick now (same rules as the trigger: 10 min row age, 30 min gap), for checking it works.
    admin_fu2_iw_tick: function (payload) {
      try { _requireAdminAny(payload || {}); return iw_tick(); }
      catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
  };
}
