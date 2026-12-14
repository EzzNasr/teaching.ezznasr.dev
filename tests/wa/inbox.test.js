// node tests/wa/inbox.test.js : the WhatsApp inbox (Dec 2026, docs/whatsapp/README.md section F).
//  phone side (lib/sessions.js, lib/inbox.js, lib/loop.js) with fakes, no WhatsApp library:
//   - mode send / receive / both; inbox_chats written as numbers, 01x numbers, jids, groups, lids
//   - only listed chats are kept (a person matches on number OR lid); own messages, reactions, edits, status are not messages
//   - kept on disk until the server says ok; the same WhatsApp id once; a receive-only number never claims
//  server side (the REAL FollowupWhatsApp.gs on the harness):
//   - only WA_INBOX_SESSION is taken; off when unset; phone token needed; duplicates skipped; text stays text
//   - inbox_new / inbox_mark need the admin token; the hourly email goes out only after a calendar change, once,
//     even with WA_MODE off; quota and missing address keep the rows for the next hour; rows older than 90 days go
//  photos / PDFs (Dec 2026): only a kept message's file is downloaded, capped, kept in files until the server's answer, sent after
//   its text; the server stores it in a private folder, holds the row back until it arrives, gives it to the admin only, prunes it
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { cycle } = require("../../tools/wa-sender/lib/loop");
const { Journal } = require("../../tools/wa-sender/lib/journal");
const { Inbox, toInbound, textOf, mediaOf } = require("../../tools/wa-sender/lib/inbox");
const SES = require("../../tools/wa-sender/lib/sessions");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "wai-"));
const sleep = () => Promise.resolve();
const noon = () => new Date(2026, 11, 13, 12, 0, 0);

function fakeWa(st = "connected") {
  const sent = [];
  return { sent, st, state() { return this.st; }, async exists() { return true; }, async typing() {}, async send(to, text) { sent.push({ to, text }); return "M" + sent.length; } };
}
function fakeApi(o = {}) {
  const claims = [], inboxCalls = [], mediaCalls = [];
  return { claims, inboxCalls, mediaCalls,
    async inboxMedia(m) { mediaCalls.push(m); if (o.mediaThrows) throw new Error("network down"); return o.mediaAnswer || { ok: true }; },
    async claim(max, sessions) { claims.push(sessions); return { ok: true, mode: "live", items: [], gap: { min: 1, max: 2 }, wait_sec: 300 }; },
    async report() { return { ok: true }; },
    async heartbeat() { return { ok: true }; },
    async inbox(messages) { inboxCalls.push(messages); if (o.inboxThrows) throw new Error("network down"); return o.inboxAnswer || { ok: true, stored: messages.length }; } };
}
const bmsg = (id, jid, text, extra) => Object.assign({ key: Object.assign({ id, remoteJid: jid, fromMe: false }, (extra && extra.key) || {}),
  message: (extra && extra.message) || { conversation: text }, pushName: "Sara", messageTimestamp: 1765620000 }, extra && extra.top);

(async () => {
  console.log("phone: settings");
  {
    const root = tmpDir();
    const list = SES.sessionsFrom({ sessions: [
      { name: "ezz-main" },
      { name: "ezz-personal", mode: "receive", inbox_chats: ["01012345678", "+20 111 222 3333", "201000000009@s.whatsapp.net", "120363000000000001@g.us", "98765432101234@lid", "nonsense"] },
      { name: "adam-01", mode: "BOTH" }] }, root);
    ok(list[0].mode === "send" && list[0].sends && !list[0].receives, "no mode = send, exactly as before");
    ok(list[1].mode === "receive" && !list[1].sends && list[1].receives && /inbox\.json$/.test(list[1].inboxFile), "receive: no sending, an inbox file of its own");
    ok(list[2].sends && list[2].receives, "both: sends and receives");
    ok(list[1].chats.join() === "201012345678,201112223333,201000000009,120363000000000001@g.us,98765432101234@lid", "chats: 01x numbers get the 20, jids become numbers, groups and lids stay, nonsense is dropped");
    let e = ""; try { SES.sessionsFrom({ sessions: [{ name: "x1", mode: "listen" }] }, root); } catch (er) { e = er.message; }
    ok(/send, receive or both/.test(e), "a wrong mode is refused");
    e = ""; try { SES.sessionsFrom({ sessions: [{ name: "x1", inbox_chats: "2010" }] }, root); } catch (er) { e = er.message; }
    ok(/must be a list/.test(e), "inbox_chats must be a list");
  }

  console.log("phone: what counts as a message");
  {
    const a = toInbound(bmsg("A1", "201012345678@s.whatsapp.net", "See you Tuesday at 5"));
    ok(a && a.chat === "201012345678" && a.sender === "201012345678" && a.text === "See you Tuesday at 5" && a.msg_at === 1765620000000 && !a.is_group, "a person's text: chat, sender, time, text");
    const l = toInbound(bmsg("A2", "98765432101234@lid", "hi", { key: { remoteJidAlt: "201012345678@s.whatsapp.net" } }));
    ok(l.chat === "98765432101234@lid" && l.chat_alt === "201012345678" && l.sender === "201012345678", "a lid chat also carries the real number");
    const g = toInbound(bmsg("A3", "120363000000000001@g.us", "meeting moved", { key: { participant: "555@lid", participantAlt: "201099999999@s.whatsapp.net" } }));
    ok(g.is_group && g.chat === "120363000000000001@g.us" && g.sender === "201099999999", "a group message: the group is the chat, the person is the sender");
    ok(toInbound(bmsg("A4", "201012345678@s.whatsapp.net", "mine", { key: { fromMe: true } })) === null, "my own message is not taken");
    ok(toInbound(bmsg("A5", "status@broadcast", "story")) === null, "status updates are not taken");
    ok(toInbound(bmsg("A6", "201012345678@s.whatsapp.net", "", { message: { reactionMessage: { text: "👍" } } })) === null, "a reaction is not a message");
    ok(toInbound(bmsg("A7", "201012345678@s.whatsapp.net", "", { message: { protocolMessage: { type: 0 } } })) === null, "a delete / edit is not a message");
    ok(textOf({ ephemeralMessage: { message: { extendedTextMessage: { text: "disappearing" } } } }) === "disappearing", "disappearing messages are unwrapped");
    ok(textOf({ imageMessage: { caption: "the timetable" } }) === "[image] the timetable" && textOf({ audioMessage: { ptt: true } }) === "[voice note]", "media becomes a label (+ caption)");
    ok(toInbound(bmsg("A8", "201012345678@s.whatsapp.net", "x".repeat(5000))).text.length === 2000, "a long text is cut at 2000");
  }

  console.log("phone: the inbox file");
  {
    const d = tmpDir(), f = path.join(d, "inbox.json");
    const box = new Inbox(f, ["201012345678", "120363000000000001@g.us"]);
    const m = id => toInbound(bmsg(id, "201012345678@s.whatsapp.net", "msg " + id));
    ok(box.offer(m("B1")) && box.offer(toInbound(bmsg("B2", "98765432101234@lid", "x", { key: { remoteJidAlt: "201012345678@s.whatsapp.net" } }))), "a listed person is kept, by number or by lid");
    ok(!box.offer(toInbound(bmsg("B3", "201055555555@s.whatsapp.net", "private"))), "an unlisted chat is not kept");
    ok(!fs.readFileSync(f, "utf8").includes("private"), "and it never reaches the disk");
    ok(!box.offer(m("B1")) && box.size() === 2, "the same WhatsApp id is kept once");
    const again = new Inbox(f, ["201012345678"]);
    ok(again.size() === 2 && again.pending(10)[0].wa_msg_id === "B1", "kept messages survive a restart");
    again.ack(["B1", "B2"]);
    ok(again.size() === 0 && !again.offer(m("B1")), "after the server's ok they are gone, and a second hand-over is ignored");
  }

  console.log("phone: the round");
  {
    const d = tmpDir();
    const personal = new Inbox(path.join(d, "p.json"), ["201012345678"]);
    personal.offer(toInbound(bmsg("C1", "201012345678@s.whatsapp.net", "one")));
    personal.offer(toInbound(bmsg("C2", "201012345678@s.whatsapp.net", "two")));
    const S = {
      "ezz-main": { wa: fakeWa(), journal: new Journal(path.join(d, "a.json")), cap: 20, hours: { from: 9, to: 21 } },
      "ezz-personal": { wa: fakeWa("connecting"), journal: new Journal(path.join(d, "b.json")), cap: 20, hours: { from: 9, to: 21 }, sends: false, inbox: personal },
    };
    const api = fakeApi(), ctx = {};
    const r = await cycle({ api, sessions: S, sleep, now: noon, ctx });
    ok(api.inboxCalls.length === 1 && api.inboxCalls[0].length === 2 && api.inboxCalls[0].every(x => x.session === "ezz-personal" && !("kept_at" in x)), "ONE inbox call with what was kept, even while that number is disconnected");
    ok(personal.size() === 0 && r.inbox === 2, "the server's ok empties the phone's inbox");
    ok(api.claims.length === 1 && api.claims[0].map(s => s.name).join() === "ezz-main", "a receive-only number never takes part in a claim");
    ok(r.wait_sec <= 300, "while a number receives, a round is at most 5 minutes");
    await cycle({ api, sessions: S, sleep, now: noon, ctx });
    ok(api.inboxCalls.length === 1, "nothing kept: no inbox call at all");

    personal.offer(toInbound(bmsg("C3", "201012345678@s.whatsapp.net", "three")));
    const down = fakeApi({ inboxThrows: true });
    await cycle({ api: down, sessions: S, sleep, now: noon, ctx });
    ok(personal.size() === 1, "network down: the message stays on the phone");
    const off = fakeApi({ inboxAnswer: { ok: false, error: "The inbox is off" } }), ctx2 = {};
    await cycle({ api: off, sessions: S, sleep, now: noon, ctx: ctx2 });
    await cycle({ api: off, sessions: S, sleep, now: noon, ctx: ctx2 });
    ok(personal.size() === 1 && off.inboxCalls.length === 1, "server says the inbox is off: kept, and not asked again every round");

    const onlyRecv = { "ezz-personal": S["ezz-personal"] };
    S["ezz-personal"].wa.st = "connected";
    const api3 = fakeApi(); await cycle({ api: api3, sessions: onlyRecv, sleep, now: noon, ctx: {} });
    ok(api3.claims.length === 0 && api3.inboxCalls.length === 1, "a phone with only a receive number never claims, but still hands over its inbox");
    const S4 = { "ezz-main": { wa: fakeWa(), journal: new Journal(path.join(d, "c.json")), cap: 20, hours: { from: 9, to: 21 } } };
    const r4 = await cycle({ api: fakeApi(), sessions: S4, sleep, now: noon });
    ok(r4.wait_sec === 300 && !r4.inbox, "a send-only phone behaves exactly as before");
  }

  console.log("phone: photos and PDFs");
  {
    const img = (id, jid, extra) => toInbound(bmsg(id, jid, "", Object.assign({ message: { imageMessage: { caption: "exam dates", mimetype: "image/jpeg", fileLength: { low: 1000, high: 0 } } } }, extra || {})));
    const a = img("P1", "201012345678@s.whatsapp.net");
    ok(a.media_type === "image" && a.media_mime === "image/jpeg" && a.media_size === 1000 && a.text === "[image] exam dates", "a photo: its type, mime and size, the text keeps its label");
    ok(mediaOf({ documentWithCaptionMessage: { message: { documentMessage: { mimetype: "application/pdf", fileName: "plan.pdf", fileLength: 5 } } } }).media_type === "pdf", "a PDF (also with a caption) counts");
    ok(mediaOf({ documentMessage: { mimetype: "application/zip", fileName: "x.zip" } }) === null && mediaOf({ videoMessage: {} }) === null && mediaOf({ conversation: "hi" }) === null, "a zip, a video, a text: no file");
    const d = tmpDir(), f = path.join(d, "inbox.json"), box = new Inbox(f, ["201012345678"]);
    const bytes = Buffer.from("jpeg bytes"); let downloads = 0;
    const withDl = (m, fn) => Object.assign(m, { download: fn || (async () => { downloads++; return bytes; }) });
    ok(!box.offer(withDl(img("P0", "201055555555@s.whatsapp.net"))) && downloads === 0, "an unlisted chat's photo is never downloaded");
    ok(box.offer(withDl(a)), "a listed chat's photo is kept");
    await box.idle();
    ok(downloads === 1 && fs.readdirSync(path.join(d, "inbox-media")).join() === "P1.jpeg", "and its file is downloaded next to the queue");
    const j = fs.readFileSync(f, "utf8");
    ok(!j.includes(bytes.toString("base64")) && !j.includes("download") && j.length < 2000, "inbox.json stays small: no file inside, no function");
    ok(box.pendingMedia().length === 0, "the file waits until the server has the text");
    const big = img("P2", "201012345678@s.whatsapp.net", { message: { imageMessage: { mimetype: "image/png", fileLength: 9 * 1048576 } } });
    box.offer(withDl(big)); await box.idle();
    ok(downloads === 1 && !box.data.items.P2.media_type && /too big to save: 9 MB/.test(box.data.items.P2.text), "over 5 MB: not downloaded, the text says so");
    box.offer(withDl(img("P3", "201012345678@s.whatsapp.net"), async () => { throw new Error("gone from the server"); })); await box.idle();
    ok(/download failed/.test(box.data.media.P3.error), "a failed download is remembered (the server is told)");

    const S = { "ezz-personal": { wa: fakeWa(), journal: new Journal(path.join(d, "j.json")), sends: false, inbox: box } };
    const down = fakeApi({ mediaThrows: true });
    await cycle({ api: down, sessions: S, sleep, now: noon, ctx: {} });
    ok(down.inboxCalls[0].find(x => x.wa_msg_id === "P1").media_type === "image" && down.mediaCalls.length === 1 && box.mediaSize() === 2, "text first, then the file; network down: the file stays");
    const api = fakeApi(), r = await cycle({ api, sessions: S, sleep, now: noon, ctx: {} });
    const p1 = api.mediaCalls.find(x => x.wa_msg_id === "P1"), p3 = api.mediaCalls.find(x => x.wa_msg_id === "P3");
    ok(p1 && p1.session === "ezz-personal" && Buffer.from(p1.data_b64, "base64").equals(bytes) && p1.size === bytes.length && p1.media_mime === "image/jpeg", "the file goes up with its session, id, mime and size");
    ok(p3 && /download failed/.test(p3.error) && !p3.data_b64, "a failed one goes up as a note");
    ok(r.inbox_media === 2 && box.mediaSize() === 0 && !fs.readdirSync(path.join(d, "inbox-media")).length, "after the server's ok the files are deleted");
    box.offer(withDl(img("P4", "201012345678@s.whatsapp.net"))); await box.idle();
    await cycle({ api: fakeApi({ mediaAnswer: { ok: false, drop: true, error: "no such message" } }), sessions: S, sleep, now: noon, ctx: {} });
    ok(box.mediaSize() === 0, "the server will never take it: dropped");
    box.offer(withDl(img("P5", "201012345678@s.whatsapp.net"))); await box.idle();
    const busy = fakeApi({ mediaAnswer: { ok: false, error: "Server busy" } });
    for (let i = 0; i < 20; i++) await cycle({ api: busy, sessions: S, sleep, now: noon, ctx: {} });
    ok(box.mediaSize() === 0 && busy.mediaCalls.length === 20, "a file the server keeps refusing is given up after 20 tries");
  }

  console.log("server: WaInbox (FollowupWhatsApp.gs on the harness)");
  {
    const { load } = require("../../tools/quiz-maker-v2/tests/harness");
    const AS = path.join(__dirname, "../../tools/quiz-maker-v2/apps_script");
    const env = load([path.join(AS, "Code.gs"), path.join(AS, "FollowupRouter.gs"), path.join(AS, "FollowupWhatsApp.gs")], { clock: true, props: { WA_MODE: "off" } });
    env.ctx.UrlFetchApp = { fetch() { return { getResponseCode: () => 200 }; } };
    const mails = []; let quota = 100;
    env.ctx.MailApp = { getRemainingDailyQuota: () => quota, sendEmail(o) { mails.push(o); quota--; } };
    env.setNow("2026-12-13T12:00:00+02:00");
    env.ctx.fu2_wa_setupDevice("ezz-main,sherif-01,adam-01,ezz-personal");
    const tok = env.props.WA_DEVICE_TOKEN;
    const msg = (id, session, text) => ({ session, wa_msg_id: id, chat: "201012345678", chat_alt: "", is_group: false, sender: "201012345678", sender_name: "Sara", msg_at: Date.parse("2026-12-13T11:58:00+02:00"), text });
    const up = (messages, t) => env.post({ action: "admin_fu2_wa_inbox", wa_token: t || tok, messages });

    const r0 = up([msg("D1", "ezz-personal", "hi")]);
    ok(r0.ok === false && /off/.test(r0.error) && !env.getSS("DATA").getSheetByName("WaInbox"), "WA_INBOX_SESSION unset: the inbox is off, nothing is written");
    env.props.WA_INBOX_SESSION = "ezz-personal";
    ok(up([msg("D1", "ezz-personal", "x")], "bad").ok === false, "a wrong phone token is refused");
    const r1 = up([msg("D1", "ezz-personal", "Lesson on Tuesday 17:00"), msg("D2", "ezz-personal", "=SUM(A1)"), msg("D3", "ezz-main", "a parent's reply")]);
    ok(r1.ok && r1.stored === 2 && r1.refused === 1, "only the inbox number's messages are stored; another number's are refused");
    const sh = () => env.getSS("DATA").getSheetByName("WaInbox"), rows = () => env.ctx.fu2_wa_inboxRows_(sh());
    ok(rows().length === 2 && rows()[0].session === "ezz-personal" && rows()[0].msg_at === "2026-12-13 11:58:00" && rows()[0].calendar_state === "", "rows: session, message time (Cairo), not handled yet");
    ok(rows()[1].text === "=SUM(A1)", "a text that looks like a formula stays text");
    const r2 = up([msg("D1", "ezz-personal", "Lesson on Tuesday 17:00")]);
    ok(r2.ok && r2.stored === 0 && r2.dup === 1 && rows().length === 2, "the same WhatsApp id twice: stored once");

    ok(env.post({ action: "admin_fu2_wa_inbox_new" }).ok === false && env.post({ action: "admin_fu2_wa_inbox_new", wa_token: tok }).ok === false, "inbox_new needs the admin token (the phone's is not enough)");
    const n1 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    ok(n1.ok && n1.rows.length === 2 && n1.rows[0].text === "Lesson on Tuesday 17:00" && n1.session === "ezz-personal", "inbox_new: the rows not handled yet, oldest first");
    ok(env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n1.rows[0].id, state: "maybe" }] }).ok === false, "a wrong state is refused");
    ok(env.post({ action: "admin_fu2_wa_inbox_mark", marks: [{ id: n1.rows[0].id, state: "added" }] }).ok === false, "inbox_mark needs the admin token");

    ok(env.ctx.fu2_wa_watchdog().inbox.why === "nothing new" && mails.length === 0, "nothing handled: no email");
    const m1 = env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [
      { id: n1.rows[0].id, state: "added", event_title: "Lesson with Sara", event_when: "Tue 16 Dec 17:00", event_id: "ev1" },
      { id: n1.rows[1].id, state: "ignored" }, { id: "IN-nope", state: "added" }] });
    ok(m1.ok && m1.updated === 2 && m1.missing[0] === "IN-nope", "inbox_mark records what the calendar task did");
    const n2 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    ok(n2.rows.length === 0, "handled rows are not handed out again");

    delete env.props.WA_INBOX_EMAIL;
    const w0 = env.ctx.fu2_wa_watchdog();
    ok(w0.inbox.sent === false && /WA_INBOX_EMAIL/.test(w0.inbox.why) && mails.length === 0, "no address: no email, the rows wait");
    env.props.WA_INBOX_EMAIL = "owner@example.com";
    quota = 0;
    ok(env.ctx.fu2_wa_watchdog().inbox.sent === false && mails.length === 0, "Gmail quota used up: no email, the rows wait");
    quota = 100;
    const w1 = env.ctx.fu2_wa_watchdog();
    ok(w1.mode === "off" && w1.inbox.sent === true && mails.length === 1, "one email, even with WA_MODE off");
    ok(mails[0].to === "owner@example.com" && /1 added/.test(mails[0].subject) && /Lesson with Sara/.test(mails[0].htmlBody) && /1 other message/.test(mails[0].htmlBody), "the email lists the change and counts the rest");
    ok(env.ctx.fu2_wa_watchdog().inbox.sent === false && mails.length === 1, "the next hour, with no change: no email");

    up([msg("D4", "ezz-personal", "ok thanks")]);
    const n3 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n3.rows[0].id, state: "ignored" }] });
    const w2 = env.ctx.fu2_wa_watchdog();
    ok(w2.inbox.sent === false && mails.length === 1 && rows().every(r => r.emailed_at), "only messages with nothing for the calendar: no email, and they are not counted again");
    up([msg("D5", "ezz-personal", "Friday or Saturday?")]);
    const n4 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n4.rows[0].id, state: "asked", note: "Asked on Telegram" }] });
    ok(env.post({ action: "admin_fu2_wa_inbox_new", token: "tok", include_asked: true }).rows.length === 1 && env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" }).rows.length === 0, "an asked row comes back only with include_asked");
    env.ctx.fu2_wa_watchdog();
    ok(mails.length === 2 && /1 waiting for your answer/.test(mails[1].subject), "a date waiting for my answer is in the email too");

    up([msg("D7", "ezz-personal", "Quiz on Sunday, bring calculators")]);
    const n5 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    ok(env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n5.rows[0].id, state: "added", notion_state: "maybe" }] }).ok === false, "a wrong notion_state is refused");
    ok(env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n5.rows[0].id, state: "added", notion_state: "added", notion_url: "https://evil.example/x" }] }).ok === false, "a notion_url that is not a Notion link is refused");
    const m5 = env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n5.rows[0].id, state: "added", event_title: "Quiz", event_when: "Sun 21 Dec (all day)",
      notion_state: "added", notion_title: "Quiz - bring calculators", notion_url: "https://www.notion.so/abc123" }] });
    ok(m5.ok && rows().find(r => r.wa_msg_id === "D7").notion_url === "https://www.notion.so/abc123", "inbox_mark records the Notion card too");
    env.ctx.fu2_wa_watchdog();
    ok(mails.length === 3 && /1 added/.test(mails[2].subject) && /1 in Notion/.test(mails[2].subject) && /Notion \(📥 Inbox\)/.test(mails[2].htmlBody) &&
      /href="https:\/\/www\.notion\.so\/abc123"/.test(mails[2].htmlBody), "the email lists the calendar change AND the Notion card, with its link");
    up([msg("D8", "ezz-personal", "remember the forms")]);
    const n6 = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: [{ id: n6.rows[0].id, state: "ignored", notion_state: "added", notion_title: "Forms", notion_url: "https://www.notion.so/def" }] });
    ok(env.ctx.fu2_wa_watchdog().inbox.sent === true && mails.length === 4 && /1 in Notion/.test(mails[3].subject), "a Notion card alone (no calendar change) is emailed too");

    // photos / PDFs
    const nb = env.ctx.Utilities.newBlob;
    env.ctx.Utilities.newBlob = (b, m, n) => Object.assign(nb(b, m, n), { getBytes: () => b });
    env.ctx.DriveApp.createFolder = n => ({ getId: () => "folder-media", getName: () => n, createFile: b => env.ctx.DriveApp.getFolderById("folder-media").createFile(b) });
    const pic = Buffer.from("fake jpeg");
    const media = (id, extra) => env.post(Object.assign({ action: "admin_fu2_wa_inbox_media", wa_token: tok, session: "ezz-personal", wa_msg_id: id, media_type: "image",
      media_mime: "image/jpeg", size: pic.length, data_b64: pic.toString("base64") }, extra || {}));
    up([Object.assign(msg("E1", "ezz-personal", "[image] the timetable"), { media_type: "image" }), Object.assign(msg("E2", "ezz-personal", "[file plan.pdf]"), { media_type: "pdf" })]);
    ok(rows().find(r => r.wa_msg_id === "E1").media_type === "image" && !rows().find(r => r.wa_msg_id === "E1").media_id, "a photo's text row says a file is coming");
    const w1n = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    ok(w1n.rows.length === 0 && w1n.waiting_media === 2, "inbox_new holds the row back while its file is on the way");
    ok(media("E1", { wa_token: "bad" }).ok === false && !rows().find(r => r.wa_msg_id === "E1").media_id, "the upload needs the phone token");
    const x1 = media("E1", { session: "ezz-main" }), x2 = media("E9"), x3 = media("E1", { media_mime: "text/html" }), x4 = media("E1", { size: 3 });
    ok(x1.drop && x2.drop && x3.drop && x4.ok === false && !x4.drop, "another number / unknown message / wrong type: refused for good; a cut-off upload: try again");
    const files0 = env.drive.files.length, u1 = media("E1");
    ok(u1.ok && u1.media_id && env.drive.files.length === files0 + 1 && env.props.WA_INBOX_MEDIA_FOLDER_ID && !env.drive.files.slice(-1)[0].sharing, "the photo lands in a private Drive folder made on first use, not shared");
    ok(env.drive.createdWhileLocked === 0, "the Drive file is made outside the lock");
    ok(media("E1").dup === true && env.drive.files.length === files0 + 1, "the same photo twice: stored once");
    ok(media("E2", { media_type: "pdf", media_mime: "application/pdf", error: "download failed: gone" }).ok && rows().find(r => r.wa_msg_id === "E2").media_note === "download failed: gone", "a file the phone could not get: the row gets the reason");
    const w2n = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    const e1 = w2n.rows.find(r => r.text === "[image] the timetable"), e2 = w2n.rows.find(r => r.text === "[file plan.pdf]");
    ok(e1 && e1.has_media && e1.media_type === "image" && e2 && !e2.has_media && /gone/.test(e2.media_note) && w2n.waiting_media === 0, "then both rows come out: one with its photo, one with the reason");
    ok(env.post({ action: "admin_fu2_wa_inbox_media_get", wa_token: tok, id: e1.id }).ok === false, "the phone token can NOT read a photo");
    const g1 = env.post({ action: "admin_fu2_wa_inbox_media_get", token: "tok", id: e1.id });
    ok(g1.ok && Buffer.from(g1.data_b64, "base64").equals(pic) && g1.mime === "image/jpeg" && /\.jpeg$/.test(g1.name), "the admin reads the exact bytes with the mime");
    ok(env.post({ action: "admin_fu2_wa_inbox_media_get", token: "tok", id: e2.id }).ok === false && env.post({ action: "admin_fu2_wa_inbox_media_get", token: "tok", id: "IN-nope" }).ok === false, "no file / unknown row: refused");
    up([Object.assign(msg("E3", "ezz-personal", "[image]"), { media_type: "image" })]);
    env.setNow("2026-12-13T14:30:00+02:00");
    const w3n = env.post({ action: "admin_fu2_wa_inbox_new", token: "tok" });
    ok(w3n.rows.some(r => r.text === "[image]" && !r.has_media), "a file that never comes: after 2 hours the row goes out without it");
    env.post({ action: "admin_fu2_wa_inbox_mark", token: "tok", marks: w3n.rows.map(r => ({ id: r.id, state: "ignored" })) });

    env.setNow("2027-03-20T12:00:00+02:00");
    up([msg("D6", "ezz-personal", "new one")]);
    env.ctx.fu2_wa_watchdog();
    ok(rows().length === 1 && rows()[0].wa_msg_id === "D6", "rows older than 90 days are deleted");
    ok(env.drive.files.find(f => f.id === u1.media_id).trashed, "and their photos go to the Drive trash");
  }

  console.log("\n" + pass + " inbox checks passed");
})().catch(e => { console.error(e); process.exit(1); });
