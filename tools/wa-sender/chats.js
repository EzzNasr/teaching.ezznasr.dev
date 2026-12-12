// npm run chats -- --session <name> : shows the ids to put in that number's "inbox_chats" (config.json). Sends nothing.
// It lists the groups the number is in, then for 3 minutes prints the chat of every new message that arrives: ask the person
// (or the group) to send any message now and copy the id it prints. A person can be listed by phone number (2010...) or by
// the "@lid" id WhatsApp now uses for some contacts; when both are printed, either one works.
// Stop the sender first (two connections with the same login fight each other); the boot script starts it again by itself.
"use strict";
const fs = require("fs"), path = require("path");
const { sessionsFrom, argSession, pick } = require("./lib/sessions");

async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
  const s = pick(sessionsFrom(cfg, __dirname), argSession(process.argv));
  const wa = await require("./lib/wa").connect({ auth_dir: s.authDir, sent_file: s.sentFile, session: s.name }, m => console.log("  " + m));
  if (!wa.registered()) { console.log(s.name + " is not linked: run npm run pair -- --session " + s.name); process.exit(2); }
  for (let i = 0; i < 30 && wa.state() !== "connected"; i++) await new Promise(r => setTimeout(r, 2000));
  if (wa.state() !== "connected") { console.log("WhatsApp did not connect (state " + wa.state() + ")"); process.exit(1); }
  const listed = new Set(s.chats);
  try {
    const g = await wa.groups();
    console.log("\nGroups of " + s.name + " (" + g.length + "):");
    g.sort((a, b) => a.subject.localeCompare(b.subject)).forEach(x => console.log("  " + (listed.has(x.id) ? "[listed] " : "         ") + x.id + "   " + x.subject));
  } catch (e) { console.log("could not list the groups: " + e.message); }
  console.log("\nWaiting 3 minutes for new messages (send one from the chat you want)...");
  wa.onIncoming(m => {
    const on = listed.has(m.chat) || (m.chat_alt && listed.has(m.chat_alt));
    console.log("  " + (on ? "[listed] " : "         ") + m.chat + (m.chat_alt ? "  or  " + m.chat_alt : "") + "   from " + (m.sender_name || m.sender) + (m.is_group ? " (group)" : ""));
  });
  await new Promise(r => setTimeout(r, 180000));
  wa.stop();
  process.exit(0);
}
main().catch(e => { console.error(e && e.message || e); process.exit(1); });
