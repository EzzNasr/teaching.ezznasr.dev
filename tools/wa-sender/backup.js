// node backup.js --kind prepared|manual : uploads a backup of this phone NOW (docs/whatsapp/phone-manager-plan.md).
// Run it only while the sender is stopped (the Quiz Maker app stops it cleanly first): a running login keeps changing.
// Prints "BACKUP OK <id> <bytes> <sha256>" on success (the app reads that line).
"use strict";
const fs = require("fs"), path = require("path");
const { makeApi } = require("./lib/api");
const { backupNow } = require("./lib/backup");

async function main() {
  const i = process.argv.indexOf("--kind"), kind = i >= 0 ? process.argv[i + 1] : "manual";
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
  const r = await backupNow(makeApi(cfg), __dirname, kind, { device: cfg.device_name });
  console.log("BACKUP OK " + (r.id || "") + " " + r.size + " " + r.sha256);
}
main().catch(e => { console.error("BACKUP FAILED: " + (e && e.message || e)); process.exit(1); });
