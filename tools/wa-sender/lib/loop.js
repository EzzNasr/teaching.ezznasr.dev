// The sending loop, with no WhatsApp library in it (wa.js is passed in), so it is tested in CI with fakes
// (tests/wa/sender.test.js). One call of cycle() = one round: deliver old reports, heartbeat, claim, send, report.
//
// Rules it keeps:
//   - write the journal BEFORE sending; an id already in the journal is never sent again
//   - wait the server's random gap between two messages, plus a short "typing..." pause that grows with the text
//   - a number that is not on WhatsApp is a final failure; a network / socket error is retryable
//   - if WhatsApp is not connected, do not claim (the server would hold the items for 15 minutes for nothing)
//   - several WhatsApp numbers ("sessions") on one phone (Dec 2026): ONE claim per round for all of them (Apps Script quota).
//     The claim says which numbers are ready and how many each may take; each number keeps its own daily cap and quiet hours
//     (counted from its own journal), whatever the server asks. A number that is not ready simply takes nothing.
//   - the inbox (Dec 2026, lib/inbox.js): a number with mode "receive" or "both" has an inbox; what it kept goes to the server
//     in ONE call a round (only when there is something), even while that number is disconnected. Only the server's ok
//     forgets a message. A "receive" number never takes part in a claim. While a number receives, a round is at most 5 minutes.
//     Then the photos / PDFs whose text the server has: one call each, at most INBOX_MEDIA_ROUND a round.
//   - a clean stop (ctx.stopping, set on SIGTERM by sender.js): the message being sent is finished and reported, the rest of the
//     claim goes back to the queue untouched, and no gap is waited.
"use strict";

function rand(a, b) { return a + Math.random() * (b - a); }
const TEST_POLL_SEC = 10;
// LIVE gaps are spread wider than the server's 25-75 s (owner, 2026-12-25). Five items with four 190 s gaps still end inside the
// server's 15-minute hold (FU2_WA_LEASE_MS); do not raise this without raising that.
const LIVE_GAP_MAX_SEC = 190;
// The owner's line at the end of every parents' message (2026-12-25): a saved number is less likely to be taken for spam.
// The support number's reset codes do not come through here.
const SAVE_LINE = "ما تنساش تسجل الرقم علشان نقدر نبعت لك كل الـ Updates في المستقبل";
/** The text as it goes out: the owner's line added once. */
function withSaveLine(text) { const t = String(text == null ? "" : text); return t.indexOf(SAVE_LINE) >= 0 ? t : t.replace(/\s+$/, "") + "\n\n" + SAVE_LINE; }
const INBOX_BATCH = 50, INBOX_MEDIA_ROUND = 3, INBOX_WAIT_SEC = 300, INBOX_OFF_RETRY_MS = 30 * 60000;

const DEFAULT_SESSION = "ezz-main";
const pad = n => String(n).padStart(2, "0");
/** Local calendar day "YYYY-MM-DD" (the phone's own clock and time zone). */
function dayOf(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
/** hours: {from, to} in local hours, e.g. {from: 9, to: 21}; missing = any time. */
function inHours(hours, d) { if (!hours) return true; const h = d.getHours(); return h >= hours.from && h < hours.to; }
/** Messages this session's journal says went out today. */
function sentToday(journal, d) {
  const day = dayOf(d);
  return Object.values(journal.data.items).filter(x => x.state === "sent" && x.sent_day === day).length;
}
/** The sessions this round runs: o.sessions = {name: {wa, journal, cap?, hours?, sends?, inbox?}}, or the old single o.wa + o.journal.
 *  sends: false = receive only (never claims); inbox: an Inbox (lib/inbox.js) for a number that receives. */
function sessionsOf(o) { return o.sessions || { [o.session || DEFAULT_SESSION]: { wa: o.wa, journal: o.journal } }; }

/** api: {claim(max, sessions), report(results), heartbeat(state, extra)} ; wa: {state(), exists(to), send(to, text), typing(to, ms)} ;
 *  journal: Journal. Several numbers: o.sessions = {name: {wa, journal, cap, hours}} (see sessionsOf). */
async function cycle(o) {
  const out = await round(o), S = sessionsOf(o);
  if (Object.keys(S).some(n => S[n].inbox)) out.wait_sec = Math.min(out.wait_sec, INBOX_WAIT_SEC);
  return out;
}

/** Step 1b: the kept inbox messages of every number, in one call. Never throws. */
async function sendInbox(o, S, names, out) {
  const { api, log = () => {} } = o, ctx = o.ctx || {};
  const boxes = names.filter(n => S[n].inbox && S[n].inbox.size());
  if (!boxes.length || !api.inbox) return;
  if (ctx.inboxOffUntil && Date.now() < ctx.inboxOffUntil) return;   // the server said the inbox is off: ask again later
  const batch = [];
  boxes.forEach(n => S[n].inbox.pending(INBOX_BATCH).forEach(m => { if (batch.length < INBOX_BATCH) batch.push({ n, m }); }));
  let r;
  try { r = await api.inbox(batch.map(x => { const c = Object.assign({ session: x.n }, x.m); delete c.kept_at; return c; })); }
  catch (e) { log("inbox later: " + e.message); return; }
  if (!r || r.ok === false) { log("inbox refused: " + ((r && r.error) || "?") + " (kept on the phone, trying again in 30 min)"); ctx.inboxOffUntil = Date.now() + INBOX_OFF_RETRY_MS; return; }
  ctx.inboxOffUntil = 0;
  boxes.forEach(n => S[n].inbox.ack(batch.filter(x => x.n === n).map(x => x.m.wa_msg_id)));
  out.inbox = batch.length;
  log("inbox: " + batch.length + " message" + (batch.length === 1 ? "" : "s") + " handed to the server" + (r.stored != null ? " (" + r.stored + " new)" : ""));
}

/** Step 1c: the kept photos / PDFs (lib/inbox.js), one call each, only after their text was handed over. Never throws. */
async function sendInboxMedia(o, S, names, out) {
  const { api, log = () => {} } = o, ctx = o.ctx || {};
  if (!api.inboxMedia || (ctx.inboxOffUntil && Date.now() < ctx.inboxOffUntil)) return;
  let left = INBOX_MEDIA_ROUND;
  for (const n of names) {
    const box = S[n].inbox;
    if (!box || !box.mediaSize()) continue;
    for (const m of box.pendingMedia(left)) {
      const body = { session: n, wa_msg_id: m.wa_msg_id, media_type: m.media_type, media_mime: m.media_mime };
      if (m.error) body.error = m.error;
      else {
        const buf = box.readMedia(m.wa_msg_id);
        if (!buf) body.error = "the file was lost on the phone";
        else { body.size = buf.length; body.data_b64 = buf.toString("base64"); }
      }
      left--;
      let r;
      try { r = await api.inboxMedia(body); } catch (e) { log("inbox photo later: " + e.message); return; }
      if (r && r.ok) { box.mediaAck(m.wa_msg_id); out.inbox_media = (out.inbox_media || 0) + 1; log("inbox: a " + m.media_type + " handed to the server" + (body.error ? " (not saved: " + body.error + ")" : "")); }
      else if (r && r.drop) { box.mediaAck(m.wa_msg_id); log("inbox: the server will not take a " + m.media_type + ": " + (r.error || "?")); }
      else if (box.mediaTried(m.wa_msg_id)) log("inbox: gave up a " + m.media_type + " after many tries: " + ((r && r.error) || "?"));
      if (left <= 0) return;
    }
  }
}

async function round(o) {
  const { api, log = () => {}, sleep = (ms, c) => new Promise(r => {   // the gap between messages ends early on a clean stop
    const t0 = Date.now(), iv = setInterval(() => { if (Date.now() - t0 >= ms || (c && c.stopping)) { clearInterval(iv); r(); } }, 250);
  }), now = () => new Date() } = o;
  const out = { sent: 0, failed: 0, reported: 0, wait_sec: 60, why: "" };
  const S = sessionsOf(o), names = Object.keys(S), multi = !!o.sessions;

  // 1. results the server never got (network down last time, or a restart right after sending)
  const pending = [];
  names.forEach(n => {
    const journal = S[n].journal;
    journal.unreported().forEach(x => pending.push(Object.assign({ journal }, x)));
    journal.interrupted().forEach(id => {   // stopped mid-send: we do not know whether it went out, so never resend it
      journal.mark(id, { state: "failed", reported: false, error: "the phone restarted while sending; check the chat before sending again" });
      pending.push(Object.assign({ id, journal }, journal.get(id)));
    });
  });
  if (pending.length) {
    try {
      await api.report(pending.map(x => x.state === "sent" ? { id: x.id, ok: true, wa_id: x.wa_id || "" }
        : { id: x.id, ok: false, error: x.error || "failed", retryable: x.state === "retry" }));
      pending.forEach(x => { if (x.state === "retry") { delete x.journal.data.items[x.id]; x.journal.save(); } else x.journal.mark(x.id, { reported: true }); });
      out.reported += pending.length;
    } catch (e) { log("report later: " + e.message); out.why = "server unreachable"; return out; }
  }

  // 1b. the inbox
  await sendInbox(o, S, names, out);
  await sendInboxMedia(o, S, names, out);

  // 2. alive?
  // (the heartbeat goes at most every 4 minutes, or when a state changes, so fast test-mode polling stays one call a round)
  const states = {}; names.forEach(n => { states[n] = S[n].wa.state(); });
  const anyUp = names.some(n => states[n] === "connected");
  const state = names.length === 1 ? states[names[0]] : (anyUp ? "connected" : states[names[0]]);
  const sig = JSON.stringify(states), ctx = o.ctx || {}, nowMs = Date.now();
  if (!o.ctx || sig !== ctx.lastState || !(nowMs - (ctx.lastBeat || 0) < 240000)) {
    try { await (multi ? api.heartbeat(state, { sessions: states }) : api.heartbeat(state)); ctx.lastBeat = nowMs; ctx.lastState = sig; }
    catch (e) { log("heartbeat failed: " + e.message); }
  }
  if (!anyUp) { out.why = "WhatsApp " + state; out.wait_sec = 30; return out; }

  // which numbers may send now, and how many each (their own cap and quiet hours)
  const t = now(), ready = [], notes = [];
  names.forEach(n => {
    const s = S[n];
    if (s.sends === false) return notes.push(n + " receive only");
    if (states[n] !== "connected") return notes.push(n + " " + states[n]);
    if (!inHours(s.hours, t)) return notes.push(n + " quiet hours");
    const left = s.cap ? s.cap - sentToday(s.journal, t) : 5;
    if (left <= 0) return notes.push(n + " daily cap " + s.cap + " reached");
    ready.push({ name: n, max: Math.min(5, left) });
  });
  if (!ready.length) { out.why = notes.join(", "); out.wait_sec = 900; return out; }

  // 3. work
  let claim;
  try { claim = await (multi ? api.claim(5, ready) : api.claim(5)); } catch (e) { log("claim failed: " + e.message); out.why = "server unreachable"; out.wait_sec = 120; return out; }
  if (!claim || claim.ok === false) { out.why = (claim && claim.error) || "claim refused"; out.wait_sec = 600; return out; }
  const items = claim.items || [];
  let gap = claim.gap || { min: 25, max: 75 };
  out.wait_sec = items.length ? 5 : (claim.wait_sec || 300); out.why = claim.why || "";
  // TEST mode: everything goes to the owner's own test number, so react at once: look again every TEST_POLL_SEC and
  // send 5-10 s apart. LIVE keeps the server's 5-minute checks and shortest gap, with a wider spread, because real parents get those.
  if (claim.mode === "test") {
    if (!items.length) out.wait_sec = o.testPollSec || TEST_POLL_SEC;
    gap = { min: Math.min(gap.min, 5), max: Math.min(gap.max, 10) };
  } else if (claim.mode === "live") gap = { min: gap.min, max: Math.max(gap.max, LIVE_GAP_MAX_SEC) };

  const seenAll = id => names.some(n => S[n].journal.get(id));
  const down = {}, bounced = [];
  let first = true;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (seenAll(it.id)) { log("skip " + it.id + ": already in the journal"); continue; }   // handed out twice? never send twice
    if (o.ctx && o.ctx.stopping) {   // a clean stop (SIGTERM): nothing new is started, the rest goes back to the queue untouched
      bounced.push({ id: it.id, ok: false, error: "not attempted: the sender was stopping", retryable: true });
      continue;
    }
    const name = it.session || (names.length === 1 ? names[0] : DEFAULT_SESSION), s = S[name];
    if (!s || down[name] || s.wa.state() !== "connected") {   // not on this phone / that number dropped: back to the queue, untouched
      bounced.push({ id: it.id, ok: false, error: "not attempted: WhatsApp " + (s ? "disconnected" : "number " + name + " is not on this phone"), retryable: true });
      continue;
    }
    const wa = s.wa, journal = s.journal, text = withSaveLine(it.text);
    if (!first) await sleep(rand(gap.min, gap.max) * 1000, o.ctx);
    if (o.ctx && o.ctx.stopping) { bounced.push({ id: it.id, ok: false, error: "not attempted: the sender was stopping", retryable: true }); continue; }
    first = false;
    journal.mark(it.id, { state: "attempt", to: it.to, reported: false });
    let res;
    try {
      if (!(await wa.exists(it.to))) res = { ok: false, error: "this number is not on WhatsApp", retryable: false };
      else {
        await wa.typing(it.to, Math.min(8000, 1500 + text.length * 25));
        const id = await wa.send(it.to, text);
        res = { ok: true, wa_id: id || "" };
      }
    } catch (e) { res = { ok: false, error: String(e && e.message || e).slice(0, 200), retryable: true }; }
    journal.mark(it.id, res.ok ? { state: "sent", wa_id: res.wa_id, reported: false, sent_day: dayOf(now()) } : { state: res.retryable ? "retry" : "failed", error: res.error, reported: false });
    if (res.ok) out.sent++; else out.failed++;
    log((res.ok ? "sent " : "not sent ") + it.id + (multi ? " [" + name + "]" : "") + (res.ok ? "" : ": " + res.error));
    try {
      await api.report([Object.assign({ id: it.id }, res)]);
      journal.mark(it.id, { reported: true });
      out.reported++;
    } catch (e) { log("report later " + it.id + ": " + e.message); }
    // a retryable failure is the server's to re-queue; drop it from the journal so the next hand-out is allowed
    if (!res.ok && res.retryable && journal.get(it.id).reported) { delete journal.data.items[it.id]; journal.save(); }
    if (!res.ok && res.retryable && wa.state() !== "connected") down[name] = true;   // the socket dropped: this number's rest goes back
  }
  // the next batch keeps the same distance as two messages inside one (it used to start 5 s later)
  if (claim.mode === "live" && out.sent) out.wait_sec = Math.round(rand(gap.min, gap.max));
  if (bounced.length) { try { await api.report(bounced); } catch (e) { log("could not return " + bounced.length + " items: " + e.message); } }
  return out;
}

module.exports = { cycle, dayOf, inHours, sentToday, withSaveLine, SAVE_LINE, LIVE_GAP_MAX_SEC, DEFAULT_SESSION };
