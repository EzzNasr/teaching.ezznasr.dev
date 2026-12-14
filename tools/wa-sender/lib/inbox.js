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
//   - photos and PDFs (Dec 2026): of a KEPT message only (listed chat), the file is downloaded (wa.js gives msg.download),
//     at most MEDIA_MAX bytes, into sessions/<name>/inbox-media/ (never inside inbox.json), and handed to the server
//     (admin_fu2_wa_inbox_media) after its text. Only the server's answer deletes the file; at most 7 days / MEDIA_TOTAL_MAX on disk.
"use strict";
const fs = require("fs"), path = require("path");
const { chatKey } = require("./sessions");

const TEXT_MAX = 2000, QUEUE_MAX = 3000, SEEN_DAYS = 7;
const MEDIA_MAX = 5 * 1024 * 1024, MEDIA_TOTAL_MAX = 20 * 1024 * 1024, MEDIA_DAYS = 7, MEDIA_TRIES = 20;
const IMAGE_MIMES = /^image\/(jpeg|png|webp|gif|heic|heif)$/;

/** The message inside the wrappers: disappearing messages, view-once, a document with a caption. */
function unwrap(message) {
  let m = message;
  for (let i = 0; i < 4 && m; i++) {
    const inner = (m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension || m.documentWithCaptionMessage || {}).message;
    if (!inner) break;
    m = inner;
  }
  return m;
}
const num = v => Number(v && v.low != null ? v.low : v) || 0;
/** A photo or a PDF in a Baileys message -> {media_type: "image"|"pdf", media_mime, media_size} ; anything else -> null. */
function mediaOf(message) {
  const m = unwrap(message);
  if (!m) return null;
  if (m.imageMessage) {
    const mime = String(m.imageMessage.mimetype || "image/jpeg").split(";")[0].toLowerCase();
    return IMAGE_MIMES.test(mime) ? { media_type: "image", media_mime: mime, media_size: num(m.imageMessage.fileLength) } : null;
  }
  const d = m.documentMessage;
  if (d && (String(d.mimetype || "").split(";")[0].toLowerCase() === "application/pdf" || /\.pdf$/i.test(d.fileName || ""))) return { media_type: "pdf", media_mime: "application/pdf", media_size: num(d.fileLength) };
  return null;
}

/** The text of a Baileys message, or null when it is not something a person wrote (reaction, edit, delete, receipt...). */
function textOf(message) {
  const m = unwrap(message);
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
  const ts = num(m.messageTimestamp);
  return Object.assign({
    wa_msg_id: String(k.id), chat: chatKey(k.remoteJid) || String(k.remoteJid), chat_alt: chatKey(k.remoteJidAlt || ""),
    is_group: isGroup, sender: chatKey(who) || String(who), sender_name: String(m.pushName || "").slice(0, 80),
    msg_at: ts ? ts * 1000 : Date.now(), text: String(text).slice(0, TEXT_MAX),
  }, mediaOf(m.message) || {});
}
const safeName = id => String(id).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);

class Inbox {
  /** file: sessions/<name>/inbox.json ; chats: the listed chat keys (lib/sessions.js chatKey) */
  constructor(file, chats) {
    this.file = file;
    this.chats = new Set(chats || []);
    this.mediaDir = path.join(path.dirname(file), "inbox-media");
    this.busy = new Set();   // downloads under way (tests wait on them: idle())
    this.data = { items: {}, seen: {}, media: {} };
    try { const d = JSON.parse(fs.readFileSync(file, "utf8")); this.data = { items: d.items || {}, seen: d.seen || {}, media: d.media || {} }; } catch (e) { /* first run */ }
  }
  /** Is this message from a listed chat? (a person's chat matches on its number or its lid id) */
  listed(msg) { return !!msg && (this.chats.has(msg.chat) || (!!msg.chat_alt && this.chats.has(msg.chat_alt))); }
  /** Keeps a listed, new message. -> true when it was kept. */
  offer(msg) {
    if (!this.listed(msg)) return false;
    const id = msg.wa_msg_id;
    if (this.data.items[id] || this.data.seen[id]) return false;
    const item = Object.assign({ kept_at: Date.now() }, msg), download = item.download;
    delete item.download;
    if (item.media_type && (typeof download !== "function" || item.media_size > MEDIA_MAX)) {   // not saved: the text says so
      if (item.media_size > MEDIA_MAX) item.text = (item.text + " (too big to save: " + Math.round(item.media_size / 1048576) + " MB)").slice(0, TEXT_MAX);
      delete item.media_type; delete item.media_mime; delete item.media_size;
    }
    this.data.items[id] = item;
    const ids = Object.keys(this.data.items);
    if (ids.length > QUEUE_MAX) ids.sort((a, b) => this.data.items[a].kept_at - this.data.items[b].kept_at).slice(0, ids.length - QUEUE_MAX).forEach(x => delete this.data.items[x]);
    this.save();
    if (item.media_type) this.fetch(id, item, download);
    return true;
  }
  /** Downloads the photo / PDF of a kept message into inbox-media/. A failure is remembered too (the server is told, so the
   *  calendar task does not wait for a file that never comes). */
  fetch(id, item, download) {
    const p = (async () => {
      let buf = null, error = "";
      try { buf = await download(); } catch (e) { error = "download failed: " + String(e && e.message || e).slice(0, 150); }
      if (!error && (!buf || !buf.length)) error = "download failed: empty";
      if (!error && buf.length > MEDIA_MAX) error = "too big to save (" + Math.round(buf.length / 1048576) + " MB)";
      const e = { media_type: item.media_type, media_mime: item.media_mime, at: Date.now(), tries: 0 };
      if (error) e.error = error;
      else {
        fs.mkdirSync(this.mediaDir, { recursive: true });
        e.file = safeName(id) + (item.media_type === "pdf" ? ".pdf" : "." + (item.media_mime.split("/")[1] || "jpg"));
        fs.writeFileSync(path.join(this.mediaDir, e.file), buf);
        e.size = buf.length;
      }
      this.data.media[id] = e;
      this.pruneMedia();
      this.save();
    })().catch(() => {});
    this.busy.add(p); p.then(() => this.busy.delete(p));
    return p;
  }
  /** Resolves when no download is under way. */
  idle() { return Promise.all([...this.busy]); }
  /** Photos / PDFs whose TEXT the server already has, oldest first: [{wa_msg_id, media_type, media_mime, size?, error?}] */
  pendingMedia(n) {
    return Object.keys(this.data.media).filter(id => !this.data.items[id]).map(id => Object.assign({ wa_msg_id: id }, this.data.media[id]))
      .sort((a, b) => a.at - b.at).slice(0, n || 3);
  }
  mediaSize() { return Object.keys(this.data.media).length; }
  /** The bytes of a pending file (null when the file is gone). */
  readMedia(id) { const e = this.data.media[id]; try { return e && e.file ? fs.readFileSync(path.join(this.mediaDir, e.file)) : null; } catch (x) { return null; } }
  /** The server has it (or will never take it): delete the file. */
  mediaAck(id) { this.dropMedia(id); this.save(); }
  /** One more failed hand-over; after MEDIA_TRIES the file is given up. -> true when given up */
  mediaTried(id) {
    const e = this.data.media[id]; if (!e) return true;
    e.tries = (e.tries || 0) + 1;
    const gone = e.tries >= MEDIA_TRIES; if (gone) this.dropMedia(id);
    this.save(); return gone;
  }
  dropMedia(id) {
    const e = this.data.media[id]; if (!e) return;
    if (e.file) { try { fs.unlinkSync(path.join(this.mediaDir, e.file)); } catch (x) { /* already gone */ } }
    delete this.data.media[id];
  }
  /** At most MEDIA_DAYS old and MEDIA_TOTAL_MAX bytes on disk (the oldest go first). */
  pruneMedia() {
    const cut = Date.now() - MEDIA_DAYS * 86400000, ids = Object.keys(this.data.media).sort((a, b) => this.data.media[b].at - this.data.media[a].at);
    let total = 0;
    ids.forEach(id => { const e = this.data.media[id]; total += e.size || 0; if (e.at < cut || total > MEDIA_TOTAL_MAX) this.dropMedia(id); });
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

module.exports = { Inbox, toInbound, textOf, mediaOf, TEXT_MAX, MEDIA_MAX };
