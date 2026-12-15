// node tests/wa/inboxwake.test.js : InboxWake.gs (Dec 2026) starts the cloud task only when WhatsApp inbox rows wait.
//  fires 10+ min after a row arrives, not before; 30-min gap between fires; catch-up after 60 min if the rows are still unhandled;
//  no fire without the key; one Telegram alert after 3 failures in a row; Retry-After honoured; status never shows the key.
const assert = require("assert"), path = require("path");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const { load } = require("../../tools/quiz-maker-v2/tests/harness");
const AS = path.join(__dirname, "../../tools/quiz-maker-v2/apps_script");
const env = load(["Code.gs", "FollowupRouter.gs", "FollowupWhatsApp.gs", "InboxWake.gs"].map(f => path.join(AS, f)), { clock: true, props: { WA_MODE: "off" } });
const SECRET = "sk-routine-SECRET-123";
const calls = []; let answer = { code: 200, body: { claude_code_session_id: "s1" }, headers: {} }, boom = false;
env.ctx.UrlFetchApp = { fetch(url, o) { calls.push({ url, o }); if (boom) throw new Error("dns"); const a = answer;
  return { getResponseCode: () => a.code, getContentText: () => JSON.stringify(a.body || {}), getHeaders: () => a.headers || {} }; } };
const alerts = []; env.ctx._notifyAdmin = t => { alerts.push(String(t)); };
let triggers = [];
env.ctx.ScriptApp = { getProjectTriggers: () => triggers, deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
  newTrigger: fn => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => { triggers.push({ fn, n, getHandlerFunction: () => fn }); } }) }) }) };
const at = hm => env.setNow("2026-12-15T" + hm + ":00+02:00");
env.props.WA_INBOX_SESSION = "ezz-personal";
at("08:00");
env.ctx.fu2_wa_setupDevice("ezz-main,ezz-personal");
const tok = env.props.WA_DEVICE_TOKEN;
const upload = id => env.post({ action: "admin_fu2_wa_inbox", wa_token: tok, messages: [{ session: "ezz-personal", wa_msg_id: id, chat: "201012345678", sender: "201012345678", msg_at: Date.now(), text: "Lesson Tuesday 5" }] });
const status = () => env.post({ action: "admin_fu2_iw_status", token: "tok" });
const tick = () => env.ctx.iw_tick();
const markAll = () => { const n = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
  env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: n.rows.map(r => ({ id: r.id, state: "ignored" })) }); };

console.log("InboxWake");
upload("W1");
at("08:15");
ok(tick().why === "token not set" && calls.length === 0, "no key: nothing is fired");
let st = status();
ok(st.ok && st.token_set === false && st.pending_rows === 1, "status: token_set false, one row waiting");
env.props.CLAUDE_ROUTINE_FIRE_TOKEN = SECRET;
at("08:09");   // the row came in at 08:00
ok(tick().fired === false && calls.length === 0, "a row 9 minutes old: not fired");
at("08:10");
const t1 = tick();
ok(t1.fired && calls.length === 1, "10 minutes after it arrived: fired");
const c = calls[0];
ok(c.url === "https://api.anthropic.com/v1/claude_code/routines/trig_015zUkhtbJZJtYk9eWFvDXaD/fire" && c.o.method === "post" && c.o.headers.Authorization === "Bearer " + SECRET &&
  c.o.headers["anthropic-beta"] === "experimental-cc-routine-2026-04-01" && c.o.headers["anthropic-version"] === "2023-06-01" && JSON.parse(c.o.payload).text === "woken by backend: 1 new inbox rows", "the call has the right url, headers and text");
st = status();
ok(st.last_fire_at === "2026-12-15 08:10:00" && st.failures === 0 && /ok/.test(st.last_result), "status: last fire time and result");
ok(JSON.stringify(st).indexOf(SECRET) < 0 && !("token" in st) && JSON.stringify(env.post({ action: "admin_fu2_iw_status" })).indexOf(SECRET) < 0, "status never shows the key");
ok(env.post({ action: "admin_fu2_iw_status" }).ok === false, "status needs the admin token");

console.log("gap and catch-up");
at("08:12"); upload("W2");
at("08:25");
ok(tick().fired === false && /30 min/.test(tick().why) && calls.length === 1, "a new row 13 min old, but the last fire was 15 min ago: wait for the 30-min gap");
at("08:40");
ok(tick().fired && calls.length === 2, "30 minutes after the last fire: fired for the new row");
at("09:10");
ok(tick().fired === false && calls.length === 2, "rows already fired for, 30 min later: not again");
at("09:39");
ok(tick().fired === false && calls.length === 2, "59 minutes later: still not");
at("09:40");
ok(tick().fired && calls.length === 3, "60 minutes later and still unhandled: fired again (catch-up)");
markAll();
at("11:00");
ok(tick().fired === false && tick().why === "nothing waiting" && calls.length === 3, "everything handled: quiet, nothing fired");
at("23:00"); upload("W3"); at("23:11");
ok(tick().fired && calls.length === 4, "no quiet hours: fires at 23:11");
markAll();

console.log("failures");
at("23:50"); upload("W4");
answer = { code: 500, body: {} };
env.setNow("2026-12-16T00:01:00+02:00");
ok(tick().fired === false && status().failures === 1 && calls.length === 5, "a 500: failure counted, no fire recorded");
env.setNow("2026-12-16T00:06:00+02:00"); tick();
ok(status().failures === 2 && alerts.length === 0, "second failure: no alert yet");
boom = true; env.setNow("2026-12-16T00:11:00+02:00"); tick();
ok(status().failures === 3 && alerts.length === 1 && alerts[0].indexOf(SECRET) < 0, "network error = third failure: one alert, no key in it");
env.setNow("2026-12-16T00:16:00+02:00"); tick(); env.setNow("2026-12-16T00:21:00+02:00"); tick();
ok(status().failures === 5 && alerts.length === 1, "more failures: no second alert");
boom = false; answer = { code: 429, body: {}, headers: { "Retry-After": "600" } };
env.setNow("2026-12-16T00:26:00+02:00"); tick(); const n429 = calls.length;
env.setNow("2026-12-16T00:31:00+02:00"); tick();
ok(calls.length === n429, "429 with Retry-After 600: the next tick (5 min later) does not call");
answer = { code: 200, body: { claude_code_session_id: "s2" } };
env.setNow("2026-12-16T00:37:00+02:00");
ok(tick().fired && status().failures === 0, "after Retry-After the fire succeeds: failures reset");
markAll(); env.setNow("2026-12-16T02:00:00+02:00"); upload("W5");
answer = { code: 500, body: {} };
for (const m of ["02:11", "02:16", "02:21"]) { env.setNow("2026-12-16T" + m + ":00+02:00"); tick(); }
ok(alerts.length === 2, "the alert comes again after a success and 3 new failures");
answer = { code: 200, body: {} }; env.setNow("2026-12-16T02:26:00+02:00");
ok(tick().fired === false && status().failures === 4, "HTTP 200 without a session id is not a success");

console.log("installer");
ok(/every 5 minutes/.test(env.ctx.iw_install()) && triggers.length === 1 && triggers[0].fn === "iw_tick" && triggers[0].n === 5, "iw_install: one trigger, every 5 minutes");
env.ctx.iw_install(); ok(triggers.length === 1, "run twice: still one trigger");
ok(env.post({ action: "admin_fu2_iw_install" }).ok === false && env.post({ action: "admin_fu2_iw_tick" }).ok === false, "install / tick actions need the admin token");
const ia = env.post({ action: "admin_fu2_iw_install", token: "tok" });
ok(ia.ok && /every 5 minutes/.test(ia.installed) && triggers.length === 1, "admin_fu2_iw_install: the owner installs the trigger from the app, still one");
ok(env.post({ action: "admin_fu2_iw_tick", token: "tok" }).ok === true, "admin_fu2_iw_tick: the owner runs one tick now");
console.log("\n" + pass + " checks passed");
