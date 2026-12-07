// Several WhatsApp numbers ("sessions") on one phone. Each has its own folder:
//   sessions/<name>/auth/                the WhatsApp login (Baileys)
//   sessions/<name>/journal.json         what this number sent (lib/journal.js)
//   sessions/<name>/sent-messages.json   recent messages, for WhatsApp's "please resend"
// config.json:
//   { "api_url": "...", "wa_token": "<WA_DEVICE_TOKEN>",
//     "sessions": [ { "name": "ezz-main", "phone_number": "2010...", "daily_cap": 20, "hours": "9-21" }, ... ] }
// daily_cap (default 20) and hours (quiet outside them, default 9-21, the phone's local time) are kept by the phone itself.
// An old config (one phone_number, no "sessions") is read as the single session "ezz-main", and its ./auth folder and
// data/journal.json are moved into sessions/ezz-main/ once (the login moves with its files: no new pairing needed).
"use strict";
const fs = require("fs"), path = require("path");

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;
const DEFAULT_CAP = 20, DEFAULT_HOURS = "9-21", LEGACY_NAME = "ezz-main";

function parseHours(s) {
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(String(s == null ? DEFAULT_HOURS : s).trim());
  const from = m ? +m[1] : 9, to = m ? +m[2] : 21;
  return from >= 0 && to <= 24 && from < to ? { from, to } : { from: 9, to: 21 };
}

/** config.json -> [{name, phone, cap, hours, dir, authDir, journalFile, sentFile}] (throws on a bad entry). */
function sessionsFrom(cfg, root) {
  const list = Array.isArray(cfg.sessions) && cfg.sessions.length ? cfg.sessions
    : [{ name: LEGACY_NAME, phone_number: cfg.phone_number }];
  const seen = new Set();
  return list.map(s => {
    const name = String(s.name || "").trim().toLowerCase();
    if (!NAME_RE.test(name)) throw new Error("config.json: session name \"" + s.name + "\" must be lowercase letters, digits, - or _");
    if (seen.has(name)) throw new Error("config.json: session \"" + name + "\" is listed twice");
    seen.add(name);
    const cap = parseInt(s.daily_cap, 10), dir = path.join(root, "sessions", name);
    return { name, phone: String(s.phone_number || "").replace(/\D/g, ""), cap: cap > 0 ? cap : DEFAULT_CAP, hours: parseHours(s.hours),
      dir, authDir: path.join(dir, "auth"), journalFile: path.join(dir, "journal.json"), sentFile: path.join(dir, "sent-messages.json") };
  });
}

/** Moves the single-number files (./auth or cfg.auth_dir, data/journal.json, data/sent-messages.json) into sessions/ezz-main/
 *  (or the first session when there is no ezz-main). Runs only when that session has no login yet; never overwrites.
 *  Returns {name, moved:[...]}. */
function migrateLegacy(cfg, root, list) {
  const name = (list.find(s => s.name === LEGACY_NAME) || list[0]).name;
  const dir = path.join(root, "sessions", name), moved = [];
  const oldAuth = path.resolve(root, cfg.auth_dir || "auth"), newAuth = path.join(dir, "auth");
  if (!fs.existsSync(oldAuth) || fs.existsSync(newAuth)) return { name, moved };
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(oldAuth, newAuth); moved.push("auth");
  [["journal.json", "journal.json"], ["sent-messages.json", "sent-messages.json"]].forEach(([a, b]) => {
    const from = path.join(root, "data", a), to = path.join(dir, b);
    if (fs.existsSync(from) && !fs.existsSync(to)) { fs.renameSync(from, to); moved.push(a); }
  });
  return { name, moved };
}

/** `--session adam-01` from argv, or null. */
function argSession(argv) {
  const i = argv.indexOf("--session");
  const v = i >= 0 ? argv[i + 1] : (argv.find(a => a.startsWith("--session=")) || "").slice(10);
  return v ? String(v).trim().toLowerCase() : null;
}

/** Picks one session for pair / selftest: --session name, or the only one. */
function pick(list, name) {
  if (!name) { if (list.length === 1) return list[0]; throw new Error("Several numbers in config.json: add --session <name> (" + list.map(s => s.name).join(", ") + ")"); }
  const s = list.find(x => x.name === name);
  if (!s) throw new Error("No session \"" + name + "\" in config.json (add it to \"sessions\" first)");
  return s;
}

module.exports = { sessionsFrom, migrateLegacy, parseHours, argSession, pick, DEFAULT_CAP, LEGACY_NAME };
