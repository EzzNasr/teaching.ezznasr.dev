// Password reset codes sent to Platform Technical Support · الدعم الفني (Dec 2026, SupportReset.gs on the server).
// A session with "support": true in config.json reads new messages from ANY chat, but only to look for a reset code: the
// words of the ready message plus a 6-digit code. Everything else is dropped at once: never written to disk, never sent
// to the server, never logged. For a code, the server gets two things: the sender's number and the code. It decides.
// Codes are handed over straight away (the student is waiting), not on the next round; a failed call is tried again.
"use strict";

const WORDS = /(كلمة\s*(السر|المرور)|password|reset)/i;
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const RETRY_MS = 15000, TRIES = 40, MAX_WAITING = 50;

/** The 6-digit code in a reset message, or "" when it is not one. */
function codeOf(text) {
  const t = String(text || "").replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));
  if (t.length > 400 || !WORDS.test(t)) return "";
  const m = /(?:^|\D)(\d{6})(?!\d)/.exec(t);
  return m ? m[1] : "";
}
/** The sender's number: digits only. "" when WhatsApp gave only a hidden (lid) id. */
function numberOf(msg) { return [msg.chat_alt, msg.chat].find(x => /^\d{8,15}$/.test(String(x || ""))) || ""; }

class Support {
  /** o: {session, send(session, messages) -> {ok, results}, log, later?(fn, ms)} */
  constructor(o) { this.o = o; this.waiting = []; this.busy = false; this.later = o.later || ((fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); }); }
  /** A plain message from lib/inbox.js toInbound(). -> true when it held a code */
  offer(msg) {
    if (!msg || msg.is_group) return false;
    const code = codeOf(msg.text);
    if (!code) return false;
    if (this.waiting.length < MAX_WAITING) this.waiting.push({ from: numberOf(msg), code, tries: 0 });
    this.flush();
    return true;
  }
  async flush() {
    if (this.busy || !this.waiting.length) return;
    this.busy = true;
    const batch = this.waiting.slice(0, 20);
    let ok = false;
    try {
      const r = await this.o.send(this.o.session, batch.map(x => ({ from: x.from, code: x.code })));
      ok = true;   // the server answered: a refusal (wrong session name, service off) will not change by asking again
      this.o.log("support: " + (r && r.ok ? (r.results || []).join(", ") : "refused: " + ((r && r.error) || "?")));
    } catch (e) { this.o.log("support later: " + e.message); }
    batch.forEach(x => { x.tries++; });
    this.waiting = this.waiting.filter(x => batch.indexOf(x) === -1 || (!ok && x.tries < TRIES));
    this.busy = false;
    if (this.waiting.length) { if (ok) return this.flush(); this.later(() => this.flush(), RETRY_MS); }
  }
}
module.exports = { Support, codeOf, numberOf };
