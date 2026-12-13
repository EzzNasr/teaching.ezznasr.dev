// npm run pair -- --session <name> : links one WhatsApp number (a "session" in config.json) to this phone, once per number.
// It prints an 8-character code. Then, on the phone that holds that number: WhatsApp > Settings (⋮) > Linked devices >
// Link a device > "Link with phone number instead" > type the code. When it says "linked", press Ctrl+C.
// With only one number in config.json, --session can be left out. Stop the sender first (two connections fight).
"use strict";
const fs = require("fs"), path = require("path");
const { sessionsFrom, migrateLegacy, argSession, pick } = require("./lib/sessions");

async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
  const list = sessionsFrom(cfg, __dirname), s = pick(list, argSession(process.argv));
  migrateLegacy(cfg, __dirname, list);   // an old ./auth login becomes the first session's, not re-paired
  const phone = s.phone;
  if (!/^[1-9]\d{10,14}$/.test(phone)) { console.error("config.json: phone_number of " + s.name + " must be its WhatsApp number with the country code, e.g. 2010xxxxxxxx"); process.exit(2); }
  const wa = await require("./lib/wa").connect({ auth_dir: s.authDir, sent_file: s.sentFile, session: s.name }, m => console.log(m));
  if (wa.registered()) { console.log(s.name + " is already linked. To link again, delete sessions/" + s.name + "/auth first."); }
  else {
    await new Promise(r => setTimeout(r, 3000));   // let the socket open before asking for a code
    const code = await wa.pairingCode(phone);
    console.log("\n   Pairing code for " + s.name + " (" + phone + "):  " + String(code).replace(/(.{4})(.{4})/, "$1-$2") + "\n");
    console.log("WhatsApp > ⋮ > Linked devices > Link a device > Link with phone number instead > type the code.");
  }
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (wa.state() === "connected") {   // exits by itself (the Quiz Maker app runs this over SSH); 8 s lets the login files settle
      console.log("\nLinked and connected."); clearInterval(iv);
      setTimeout(() => { wa.stop(); process.exit(0); }, 8000);
    }
    else if (Date.now() - t0 > 180000) { console.log("No link after 3 minutes. Run npm run pair -- --session " + s.name + " again."); clearInterval(iv); wa.stop(); process.exit(1); }
  }, 2000);
}
main().catch(e => { console.error(e && e.message || e); process.exit(1); });
