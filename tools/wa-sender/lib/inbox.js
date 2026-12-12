// The inbox (Dec 2026): incoming WhatsApp messages from the chats listed for a number ("inbox_chats" in config.json), kept on
// disk until the server has them (FollowupWhatsApp.gs, action admin_fu2_wa_inbox -> the WaInbox sheet). No WhatsApp library
// here: wa.js turns a Baileys message into a plain one with toInbound() below, so this file is tested with fakes
// (tests/wa/inbox.test.js).
//
// Rules it keeps:
//   - a message from a chat that is not listed is dropped at once: it never reaches the disk or the server
//   - a message is kept (sessions/<name>/inbox.json) until the server answers ok, so a restart or a dead network loses nothing
//   - the same WhatsApp message id is taken once (WhatsApp can hand a message over twice); acked ids are remembered 7 days
//   - our own messages, reactions, edits, deletes and old history are not messages for the inbox
"use strict";
const fs = require("fs"), path = require("path");
const { chatKey } = require("./sessions");

const TEXT_MAX = 2000, QUEUE_MAX = 3000, SEEN_DAYS = 7;

/** The text of a Baileys message, or null when it is not something a person wrote (reaction, edit, delete, receipt...). */
function textOf(message) {
  let m = message;
  for (let i = 0; i < 4 && m; i++) {   // wrappers: disappearing messages, view-once, a document with a caption
    const inner = (m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension || m.documentWithCaptionMessage || {}).message;
    if (!inner) break;
    m = inner;
  }
  if (!m) return null;
  if (typeof m.conversation === "string" && m.conversation) return m.conversation;
  if (m.extendedTextMessage && m.extendedTextMessage.text) return m.extendedTextMessage.text;
  const cap = x => (x && x.caption ? " " + x.caption : "");
  if (m.imageMessage) return "[image]" + cap(m.imageMessage);
  if (m.videoMessage) return "[video]" + cap(m.videoMessage);
  if (m.documentMessage) return "[file " + (m.documentMessage.fileName || "") + "]" + cap(m.documentMessage);
  if (m.audioMessage) return m.audioMessage.ptt ? "[voice note]" : "[audio]";
  if (m.stickerMessage) return "[sticker]";
  if (m.locationMessage || m.liveLocationMessage) return "[location]";
  if (m.contactMessage || m.contactsArrayMessage) return "[contact]";
  if (m.pollCreationMessage || m.pollCreationMessageV3) return "[poll] " + ((m.pollCreationMessage || m.pollCreationMessageV3).name || "");
  return null;   // reactionMessage, protocolMessage (delete / edit), senderKeyDistributionMessage, ...
}

/** A Baileys message (messages.upsert) -> {wa_msg_id, chat, chat_alt, is_group, sender, sender_name, msg_at, text} or null. */
function toInbound(m) {
  const k = (m && m.key) || {};
  if (!k.id || !k.remoteJid || k.fromMe) return null;
  if (/@(broadcast|newsletter)$/.test(k.remoteJid)) return null;   // status updates and channels
  const text = textOf(m.message);
  if (text == null) return null;
  const isGroup = /@g\.us$/.test(k.remoteJid);
  const who = isGroup ? (k.participantAlt || k.participant || "") : (k.remoteJidAlt || k.remoteJid);
  const ts = Number((m.messageTimestamp && m.messageTimestamp.low != null) ? m.messageTimestamp.low : m.messageTimestamp) || 0;
  return {
    wa_msg_id: String(k.id), chat: chatKey(k.remoteJid) || String(k.remoteJid), chat_alt: chatKey(k.remoteJidAlt || ""),
    is_group: isGroup, sender: chatKey(who) || String(who), sender_name: String(m.pushName || "").slice(0, 80),
    msg_at: ts ? ts * 1000 : Date.now(), text: String(text).slice(0, TEXT_MAX),
  };
}

class Inbox {
  /** file: sessions/<name>/inbox.json ; chats: the listed chat keys (lib/sessions.js chatKey) */
  constructor(file, chats) {
    this.file = file;
    this.chats = new Set(chats || []);
    this.data = { items: {}, seen: {} };
    try { const d = JSON.parse(fs.readFileSync(file, "utf8")); this.data = { items: d.items || {}, seen: d.seen || {} }; } catch (e) { /* first run */ }
  }
  /** Is this message from a listed chat? (a person's chat matches on its number or its lid id) */
  listed(msg) { return !!msg && (this.chats.has(msg.chat) || (!!msg.chat_alt && this.chats.has(msg.chat_alt))); }
  /** Keeps a listed, new message. -> true when it was kept. */
  offer(msg) {
    if (!this.listed(msg)) return false;
    const id = msg.wa_msg_id;
    if (this.data.items[id] || this.data.seen[id]) return false;
    this.data.items[id] = Object.assign({ kept_at: Date.now() }, msg);
    const ids = Object.keys(this.data.items);
    if (ids.length > QUEUE_MAX) ids.sort((a, b) => this.data.items[a].kept_at - this.data.items[b].kept_at).slice(0, ids.length - QUEUE_MAX).forEach(x => delete this.data.items[x]);
    this.save();
    return true;
  }
  /** Oldest first, at most n. */
  pending(n) {
    return Object.values(this.data.items).sort((a, b) => a.msg_at - b.msg_at || a.kept_at - b.kept_at).slice(0, n || 50);
  }
  size() { return Object.keys(this.data.items).length; }
  /** The server has these: forget them, but remember the ids for a week (a second hand-over is then ignored). */
  ack(ids) {
    const now = Date.now();
    (ids || []).forEach(id => { delete this.data.items[id]; this.data.seen[id] = now; });
    const cut = now - SEEN_DAYS * 86400000;
    Object.keys(this.data.seen).forEach(id => { if (this.data.seen[id] < cut) delete this.data.seen[id]; });
    this.save();
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Inbox, toInbound, textOf, TEXT_MAX };
