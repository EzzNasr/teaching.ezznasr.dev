// Several WhatsApp numbers ("sessions") on one phone. Each has its own folder:
//   sessions/<name>/auth/                the WhatsApp login (Baileys)
//   sessions/<name>/journal.json         what this number sent (lib/journal.js)
//   sessions/<name>/sent-messages.json   recent messages, for WhatsApp's "please resend"
// config.json:
//   { "api_url": "...", "wa_token": "<WA_DEVICE_TOKEN>",
//     "sessions": [ { "name": "ezz-main", "phone_number": "2010...", "daily_cap": 20, "hours": "9-21" }, ... ] }
// daily_cap (default 20) and hours (quiet outside them, default 9-21, the phone's local time) are kept by the phone itself.
// mode (Dec 2026, the inbox): "send" (default, as before), "receive" (never asks for messages to send) or "both".
// inbox_chats: the chats a "receive"/"both" number picks up (lib/inbox.js): phone numbers with the country code, or group /
// lid ids as `npm run chats` prints them. Messages from any other chat never leave the phone.
// support: true, or the name "support" (the Quiz Maker app writes config.json without the flag) (Dec 2026) = this is the الدعم الفني number: it only sends password reset codes (lib/support.js). Its mode, cap and
// hours are ignored: it takes no other message, keeps no inbox, and the server limits the codes.
// An old config (one phone_number, no "sessions") is read as the single session "ezz-main", and its ./auth folder and
// data/journal.json are moved into sessions/ezz-main/ once (the login moves with its files: no new pairing needed).
"use strict";
const fs = require("fs"), path = require("path");

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,29}$/;
const DEFAULT_CAP = 20, DEFAULT_HOURS = "9-21", LEGACY_NAME = "ezz-main";
const MODES = ["send", "receive", "both"], SUPPORT_NAME = "support";

function parseHours(s) {
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(String(s == null ? DEFAULT_HOURS : s).trim());
  const from = m ? +m[1] : 9, to = m ? +m[2] : 21;
  return from >= 0 && to <= 24 && from < to ? { from, to } : { from: 9, to: 21 };
}

/** config.json -> [{name, phone, cap, hours, mode, sends, receives, chats, dir, authDir, journalFile, sentFile, inboxFile}]
 *  (throws on a bad entry). */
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
    const mode = s.mode == null || s.mode === "" ? "send" : String(s.mode).trim().toLowerCase();
    if (MODES.indexOf(mode) < 0) throw new Error("config.json: session \"" + name + "\" mode must be send, receive or both");
    if (s.inbox_chats != null && !Array.isArray(s.inbox_chats)) throw new Error("config.json: session \"" + name + "\" inbox_chats must be a list");
    const support = s.support === true || name === SUPPORT_NAME;
    const chats = (s.inbox_chats || []).map(chatKey).filter(Boolean);
    return { name, phone: String(s.phone_number || "").replace(/\D/g, ""), cap: cap > 0 ? cap : DEFAULT_CAP, hours: parseHours(s.hours),
      mode, sends: mode !== "receive" && !support, receives: mode !== "send" && !support, support, chats,
      dir, authDir: path.join(dir, "auth"), journalFile: path.join(dir, "journal.json"), sentFile: path.join(dir, "sent-messages.json"),
      inboxFile: path.join(dir, "inbox.json") };
  });
}

/** One way to write a chat: a person's number -> its digits ("01012345678" -> "201012345678", "2010...@s.whatsapp.net" -> "2010...");
 *  a group / lid id stays as it is, lowercase ("1203...@g.us", "1234...@lid"). "" when it is neither. */
function chatKey(v) {
  const t = String(v == null ? "" : v).trim().toLowerCase();
  if (!t) return "";
  const m = /^([^@:]+)(?::\d+)?@(s\.whatsapp\.net|c\.us)$/.exec(t);   // a phone jid (":12" = a device suffix)
  const raw = m ? m[1] : (t.indexOf("@") < 0 ? t : "");
  if (raw) {
    const d = raw.replace(/[\s+()-]/g, "");
    if (!/^\d+$/.test(d)) return "";
    if (/^0\d{10}$/.test(d)) return "2" + d;   // an Egyptian 01x... number without the country code
    return d.length >= 8 ? d : "";
  }
  const j = /^([^@:]+)(?::\d+)?@(g\.us|lid)$/.exec(t);
  return j ? j[1] + "@" + j[2] : "";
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

module.exports = { sessionsFrom, migrateLegacy, parseHours, argSession, pick, chatKey, DEFAULT_CAP, LEGACY_NAME, MODES };
