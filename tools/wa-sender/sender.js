// npm start : the WhatsApp sender. Runs forever on the spare phone (Termux), see docs/whatsapp/README.md.
// Every round: deliver old reports, say "alive", ask the server for queued messages, send them slowly, report each one.
// The server decides WHAT (mode, which number sends which row, gap); each number's own daily cap and quiet hours are kept here.
// Several numbers (config.json "sessions", see lib/sessions.js): one connection each, ONE loop and one claim per round for all.
// A number with mode "receive" / "both" also keeps the new messages of its listed chats (lib/inbox.js) for the server.
"use strict";
const fs = require("fs"), path = require("path");
const { Journal } = require("./lib/journal");
const { makeApi } = require("./lib/api");
const { cycle } = require("./lib/loop");
const { sessionsFrom, migrateLegacy } = require("./lib/sessions");
const { Inbox } = require("./lib/inbox");
const { Support } = require("./lib/support");
const { backupNow, nightlyDue, markNightly } = require("./lib/backup");
// SIGTERM = a clean stop: the message being sent is finished and reported, the rest goes back to the queue (lib/loop.js).
// Once a day at 03:10 (phone time) the sender closes its WhatsApp connections, uploads a nightly backup (lib/backup.js) and
// exits; termux/start-wa-sender.sh starts it again 30 s later.

function loadConfig() {
  const file = path.join(__dirname, "config.json");
  if (!fs.existsSync(file)) { console.error("config.json is missing: copy config.example.json and fill it in"); process.exit(2); }
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(cfg.api_url || "")) { console.error("config.json: api_url must be the /exec URL"); process.exit(2); }
  if (!/^[0-9a-f]{32,}$/.test(cfg.wa_token || "")) { console.error("config.json: wa_token is missing (run fu2_wa_setupDevice in Apps Script)"); process.exit(2); }
  try { cfg._sessions = sessionsFrom(cfg, __dirname); } catch (e) { console.error(e.message); process.exit(2); }
  return cfg;
}
function log(s) { console.log(new Date().toISOString().replace("T", " ").slice(0, 19) + "  " + s); }

async function main() {
  const cfg = loadConfig();
  const api = makeApi(cfg);
  const mig = migrateLegacy(cfg, __dirname, cfg._sessions);   // the old single-number files -> sessions/ezz-main/
  if (mig.moved.length) log("moved the old login into sessions/" + mig.name + "/: " + mig.moved.join(", "));
  const sessions = {}, supports = [];
  for (const s of cfg._sessions) {
    const wa = await require("./lib/wa").connect({ auth_dir: s.authDir, sent_file: s.sentFile, session: s.name }, m => log("[" + s.name + "] " + m));
    if (!wa.registered()) log("[" + s.name + "] not linked yet: run `npm run pair -- --session " + s.name + "` (the others keep sending)");
    const inbox = s.receives ? new Inbox(s.inboxFile, s.chats) : null;
    if (inbox) wa.onIncoming(m => { if (inbox.offer(m)) log("[" + s.name + "] inbox: kept a message from " + (m.chat_alt || m.chat)); });
    if (s.support) {
      supports.push(new Support({ session: s.name, wa, ask: api.supportOut, log: m => log("[" + s.name + "] " + m) }).start());
      log("[" + s.name + "] support number: sends password reset codes only, reads nothing");
    }
    sessions[s.name] = { wa, journal: new Journal(s.journalFile), cap: s.cap, hours: s.hours, sends: s.sends, inbox };
    if (s.sends) log("[" + s.name + "] daily cap " + s.cap + ", sends " + s.hours.from + ":00-" + s.hours.to + ":00");
    else if (!s.support) log("[" + s.name + "] receive only (never sends)");
    if (inbox) log("[" + s.name + "] inbox: " + s.chats.length + " chat" + (s.chats.length === 1 ? "" : "s") + " listed, " + inbox.size() + " message(s) waiting for the server" + (s.chats.length ? "" : " (none listed: nothing is kept)"));
  }
  const all = Object.values(sessions);
  // the first round waits (up to 60 s) for the sockets instead of reporting "connecting" and sleeping
  for (let i = 0; i < 30 && all.some(s => s.wa.registered() && s.wa.state() !== "connected"); i++) await new Promise(res => setTimeout(res, 2000));
  let rounds = 0, lastWhy = null;
  const ctx = {};   // loop.js keeps the heartbeat timing here
  let inRound = false;
  const stopNow = why => { log("stopping (" + why + ")"); supports.forEach(s => s.stop()); all.forEach(s => s.wa.stop()); setTimeout(() => process.exit(0), 1500); };
  process.on("SIGTERM", () => {
    if (ctx.stopping) return;
    ctx.stopping = true;
    supports.forEach(s => s.stop());
    if (inRound) log("stop asked: finishing the message being sent first"); else stopNow("asked");
  });
  const stateFile = path.join(__dirname, "data", "backup-state.json");
  for (;;) {
    let r;
    inRound = true;
    try { r = await cycle({ api, sessions, log, ctx }); } catch (e) { log("round failed: " + (e && e.stack || e)); r = { wait_sec: 60 }; }
    inRound = false;
    if (ctx.stopping) return stopNow("asked");
    if (nightlyDue(stateFile, new Date())) {
      log("nightly backup: closing the WhatsApp connections");
      supports.forEach(s => s.stop());
      all.forEach(s => s.wa.stop());
      await new Promise(res => setTimeout(res, 3000));   // let the login files settle
      let res;
      try { res = await backupNow(api, __dirname, "nightly", { device: cfg.device_name }); log("nightly backup uploaded (" + Math.round(res.size / 1024) + " KB)"); }
      catch (e) { res = { error: e.message }; log("nightly backup FAILED: " + e.message); }
      markNightly(stateFile, new Date(), res.error ? "failed: " + res.error : "ok");
      log("restarting after the backup");
      return setTimeout(() => process.exit(0), 500);
    }
    if (r.sent || r.failed) log("round: " + r.sent + " sent, " + r.failed + " not sent");
    else if ((r.why || "") !== lastWhy || rounds % 12 === 0) log("idle: " + (r.why || "nothing to do"));   // every change, plus now and then
    lastWhy = r.why || "";
    if (++rounds % 500 === 0) all.forEach(s => s.journal.prune(30));
    const wait = Math.max(5, Math.min(1800, r.wait_sec || 60));
    for (let t = 0; t < wait * 4 && !ctx.stopping; t++) await new Promise(res => setTimeout(res, 250));   // a stop ends the wait
    if (ctx.stopping) return stopNow("asked");
  }
}
main().catch(e => { log("fatal: " + (e && e.stack || e)); process.exit(1); });
