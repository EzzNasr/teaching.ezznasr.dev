// Password reset codes sent FROM Platform Technical Support · الدعم الفني (Dec 2026, SupportReset.gs on the server).
// A session with "support": true in config.json does one thing: every few seconds it asks the server for reset codes and
// sends each one at once (the student is waiting), outside the slow loop of lib/loop.js. It takes no part in the parents'
// messages and reads no incoming message.
//   - the server hands each code out once; this file also remembers the ids it took, so a code is never sent twice
//   - while WhatsApp is not connected it does not ask, so the server knows the number is offline and tells the student
//   - the result of each send goes back with the next question; a lost network keeps it for later
//   - the log never shows a number or a code
"use strict";

const DAY_MS = 15000, NIGHT_MS = 45000;   // how often it asks (night = 1:00-7:00); each question is one Apps Script run
const NEXT_MS = 400, GAP_MIN_MS = 2000, GAP_MAX_MS = 5000, TYPING_MS = 1200;

class Support {
  /** o: {session, wa {state, exists, typing, send}, ask(session, results) -> {ok, items: [{id, to, text}]}, log, now?, sleep?} */
  constructor(o) {
    this.o = o; this.results = []; this.taken = new Set(); this.stopped = false; this.timer = null; this.lastError = "";
    this.sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    this.now = o.now || (() => new Date());
  }
  start() { this.next(0); return this; }
  stop() { this.stopped = true; clearTimeout(this.timer); }
  next(ms) { if (!this.stopped) this.timer = setTimeout(() => { this.round().then(w => this.next(w)); }, ms); }
  every() { const h = this.now().getHours(); return h >= 1 && h < 7 ? NIGHT_MS : DAY_MS; }

  /** One question to the server and the codes it gave. Never throws. -> ms until the next one */
  async round() {
    const { wa, ask, log, session } = this.o;
    if (wa.state() !== "connected") return this.every();
    const reporting = this.results.slice();
    let r;
    try { r = await ask(session, reporting); }
    catch (e) { this.problem("later: " + e.message); return this.every(); }
    if (!r || r.ok === false) { this.problem("refused: " + ((r && r.error) || "?")); return this.every(); }
    this.lastError = "";
    this.results = this.results.filter(x => reporting.indexOf(x) === -1);
    let first = true;
    for (const it of r.items || []) {
      if (this.stopped) break;
      if (this.taken.has(it.id)) continue;
      this.taken.add(it.id);
      if (!first) await this.sleep(GAP_MIN_MS + Math.random() * (GAP_MAX_MS - GAP_MIN_MS));
      first = false;
      let res;
      try {
        if (!(await wa.exists(it.to))) res = { ok: false, error: "this number is not on WhatsApp" };
        else { await wa.typing(it.to, TYPING_MS); await wa.send(it.to, it.text); res = { ok: true }; }
      } catch (e) { res = { ok: false, error: "send failed" }; log("support: send error: " + String((e && e.name) || "Error")); }
      this.results.push(Object.assign({ id: it.id }, res));
      log("support: " + (res.ok ? "a reset code was sent" : "a reset code was not sent (" + res.error + ")"));
    }
    if (this.taken.size > 500) this.taken = new Set(Array.from(this.taken).slice(-200));
    return this.results.length ? NEXT_MS : this.every();   // report straight away: the student's page is waiting for it
  }
  problem(s) { if (s !== this.lastError) this.o.log("support " + s); this.lastError = s; }   // once, not every 15 seconds
}
module.exports = { Support, DAY_MS, NIGHT_MS };
