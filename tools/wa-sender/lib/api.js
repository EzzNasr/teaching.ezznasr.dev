// Talks to the Apps Script /exec URL (FollowupWhatsApp.gs). Plain POST with a text/plain JSON body, like the site does.
// Apps Script answers a POST with a redirect to the result; fetch follows it.
"use strict";

function makeApi(cfg, fetchImpl) {
  const f = fetchImpl || require("./net").phoneFetch;   // not plain fetch: see lib/net.js (dead Google addresses at home)
  async function call(action, extra) {
    const body = JSON.stringify(Object.assign({ action, wa_token: cfg.wa_token }, extra || {}));
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 60000);
    try {
      const res = await f(cfg.api_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, redirect: "follow", signal: ctl.signal });
      const text = await res.text();
      let json;
      try { json = JSON.parse(text); } catch (e) { throw new Error("not JSON (HTTP " + res.status + "): " + text.slice(0, 80)); }
      if (json && json.ok === false && /Unauthorized/.test(json.error || "")) throw new Error("Unauthorized: check wa_token in config.json (fu2_wa_setup shows it)");
      return json;
    } finally { clearTimeout(t); }
  }
  return {
    // sessions: [{name, max}] = the numbers ready now and how many each may take (left out by a single-number phone)
    claim: (max, sessions) => call("admin_fu2_wa_claim", sessions ? { max, sessions } : { max }),
    report: results => call("admin_fu2_wa_report", { results }).then(r => { if (!r || r.ok === false) throw new Error((r && r.error) || "report refused"); return r; }),
    // the inbox (lib/inbox.js): [{session, wa_msg_id, chat, chat_alt, is_group, sender, sender_name, msg_at, text}] -> {ok, stored, dup, refused}
    inbox: messages => call("admin_fu2_wa_inbox", { messages }),
    // password reset codes (lib/support.js): results [{id, ok, error?}] of the last ones -> {ok, items: [{id, to, text}]}
    supportOut: (session, results) => call("admin_fu2_sr_out", { session, results }),
    // one photo / PDF of a message already handed over: {session, wa_msg_id, media_type, media_mime, size, data_b64} or {..., error}
    //   -> {ok} | {ok:false, drop?:true (the server will never take it), error}
    inboxMedia: m => call("admin_fu2_wa_inbox_media", m),
    // a backup of config.json + sessions/ (lib/backup.js): {kind, size, sha256, data_b64, device?} -> {ok, id, name}
    backup: b => call("admin_fu2_wa_backup", b),
    heartbeat: (state, extra) => call("admin_fu2_wa_heartbeat", Object.assign({ state, app: "wa-sender/1" }, extra || {})),
  };
}
module.exports = { makeApi };
