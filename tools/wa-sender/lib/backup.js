// Backups of the phone (docs/whatsapp/phone-manager-plan.md): config.json + sessions/ (each number's WhatsApp login, sent journal,
// resend store and inbox queue) packed as one .tgz and uploaded to the backend (admin_fu2_wa_backup, the phone's own token),
// which keeps it in a private Google Drive folder. Only the admin token can list or download a backup.
//   - "nightly": the sender makes one itself once a day at 03:10 (phone time), with its WhatsApp connections closed
//   - "prepared" / "manual": `node backup.js --kind prepared` while the sender is stopped (the Quiz Maker app does this)
// A copy taken with the connections closed is exact; a login keeps changing while it runs.
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");

const KINDS = ["nightly", "prepared", "manual"], MAX_BYTES = 25 * 1024 * 1024;
const NIGHTLY_AT = { h: 3, m: 10 }, NIGHTLY_UNTIL_H = 5;

/** -> {file, bytes, sha256, size} : root/config.json + root/sessions packed with the system tar (Termux, Windows 10+, Linux). */
function pack(root, exec) {
  const run = exec || ((cmd, args, opts) => execFileSync(cmd, args, opts));
  const parts = ["config.json", "sessions"].filter(x => fs.existsSync(path.join(root, x)));
  if (!parts.length) throw new Error("nothing to back up (no config.json, no sessions/)");
  // written next to what it packs, by a relative name (GNU tar would read "C:\\..." as a remote host); not in `parts`, so not in itself
  const rel = ".wa-backup-" + process.pid + "-" + Date.now() + ".tgz", file = path.join(root, rel);
  run("tar", ["-czf", rel].concat(parts), { cwd: root, stdio: "ignore" });
  const bytes = fs.readFileSync(file);
  try { fs.unlinkSync(file); } catch (e) {}
  if (bytes.length > MAX_BYTES) throw new Error("backup too big (" + Math.round(bytes.length / 1048576) + " MB)");
  return { bytes, size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

/** Packs and uploads. -> the server's answer {ok, id, name}. */
async function backupNow(api, root, kind, extra) {
  if (KINDS.indexOf(kind) < 0) throw new Error("kind must be " + KINDS.join(", "));
  const p = pack(root, extra && extra.exec);
  const r = await api.backup(Object.assign({ kind, size: p.size, sha256: p.sha256, data_b64: p.bytes.toString("base64") },
    (extra && extra.device) ? { device: extra.device } : {}));
  if (!r || r.ok === false) throw new Error((r && r.error) || "backup refused");
  return Object.assign({ size: p.size, sha256: p.sha256 }, r);
}

const pad = n => String(n).padStart(2, "0");
const dayOf = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
/** Is a nightly backup due? (from 03:10 until 05:00 phone time, once a day; state file remembers the day) */
function nightlyDue(stateFile, d) {
  const h = d.getHours(), m = d.getMinutes();
  if (h < NIGHTLY_AT.h || (h === NIGHTLY_AT.h && m < NIGHTLY_AT.m) || h >= NIGHTLY_UNTIL_H) return false;
  let st = {};
  try { st = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch (e) {}
  return st.nightly_day !== dayOf(d);
}
function markNightly(stateFile, d, result) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ nightly_day: dayOf(d), at: d.toISOString(), result }));
}

module.exports = { pack, backupNow, nightlyDue, markNightly, KINDS, MAX_BYTES };
