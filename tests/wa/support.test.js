// node tests/wa/support.test.js : the support number on the phone (tools/wa-sender/lib/support.js, Dec 2026).
const assert = require("assert");
const { Support, DAY_MS, NIGHT_MS } = require("../../tools/wa-sender/lib/support");
const { sessionsFrom } = require("../../tools/wa-sender/lib/sessions");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
(async () => {
  const asked = [], sent = [], logs = []; let state = "connected", queue = [], boom = false, onWa = true, sendFails = false;
  const wa = { state: () => state, exists: async () => onWa, typing: async () => {}, send: async (to, text) => { if (sendFails) throw new Error("socket 201000000002"); sent.push([to, text]); return "W1"; } };
  const s = new Support({ session: "support", wa, log: x => logs.push(x), sleep: async () => {}, now: () => new Date(2026, 11, 25, 14),
    ask: async (n, results) => { asked.push([n, results]); if (boom) throw new Error("network"); const items = queue; queue = []; return { ok: true, items }; } });
  const item = id => ({ id, to: "201000000002", text: "code 482913" });
  state = "connecting"; ok(await s.round() === DAY_MS && asked.length === 0, "not connected: it does not ask, so the server sees the number as offline");
  state = "connected"; ok(await s.round() === DAY_MS && asked.length === 1 && sent.length === 0, "nothing to send");
  queue = [item("a")]; const w = await s.round();
  ok(sent.length === 1 && sent[0][0] === "201000000002" && sent[0][1] === "code 482913", "a code is sent at once, to the number the server gave");
  ok(w < 1000, "and reported straight away");
  await s.round(); ok(JSON.stringify(asked.at(-1)) === JSON.stringify(["support", [{ id: "a", ok: true }]]), "the result goes with the next question");
  await s.round(); ok(asked.at(-1)[1].length === 0, "a delivered result is not repeated");
  queue = [item("a")]; await s.round(); ok(sent.length === 1, "the same id again is never sent twice");
  onWa = false; queue = [item("b")]; await s.round(); ok(sent.length === 1 && /not on WhatsApp/.test(s.results[0].error), "a number without WhatsApp is reported");
  boom = true; await s.round(); await s.round(); ok(s.results.length === 1 && logs.filter(x => /network/.test(x)).length === 1, "no network: the result is kept, the log says it once");
  boom = false; await s.round(); ok(s.results.length === 0 && asked.at(-1)[1][0].id === "b", "and delivered later");
  onWa = true; sendFails = true; queue = [item("c")]; await s.round(); ok(s.results[0].ok === false, "a failed send is reported"); sendFails = false;
  queue = [item("d"), item("e")]; s.stop(); await s.round(); ok(sent.length === 1, "stopping: nothing new is sent");
  ok(!/482913|201000000002/.test(logs.join()), "the log shows neither a number nor a code");
  ok(new Support({ wa, now: () => new Date(2026, 11, 25, 3) }).every() === NIGHT_MS, "slower at night");
  const l = sessionsFrom({ sessions: [{ name: "ezz-main" }, { name: "support", mode: "both", support: true }] }, "/x");
  ok(l[0].support === false && l[0].sends && l[1].support && !l[1].sends && !l[1].receives, "a support number never takes parents' messages and has no inbox");
  const n = sessionsFrom({ sessions: [{ name: "support", mode: "send" }] }, "/x")[0];
  ok(n.support && !n.sends && !n.receives, "the name alone is enough (config.json written by the Quiz Maker app)");
  console.log(pass + " passed");
})().catch(e => { console.error(e); process.exit(1); });
