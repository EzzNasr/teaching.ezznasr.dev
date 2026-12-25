// node tests/wa/support.test.js : the support number on the phone (tools/wa-sender/lib/support.js, Dec 2026).
const assert = require("assert");
const { Support, codeOf, numberOf } = require("../../tools/wa-sender/lib/support");
const { sessionsFrom } = require("../../tools/wa-sender/lib/sessions");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const msg = (text, o) => Object.assign({ text, chat: "201000000002", chat_alt: "", is_group: false }, o);
const tick = () => new Promise(r => setImmediate(r));
(async () => {
  ok(codeOf("طلب تغيير كلمة السر في Handasa\nالكود: 482913") === "482913", "the ready message gives its code");
  ok(codeOf("كلمة السر ٤٨٢٩١٣") === "482913", "Arabic digits are read");
  ok(codeOf("My number is 482913") === "" && codeOf("كلمة السر 01012345678") === "" && codeOf("نسيت كلمة السر") === "", "other numbers, phone numbers and no code are not codes");
  ok(numberOf(msg("", { chat: "9876@lid", chat_alt: "201000000002" })) === "201000000002" && numberOf(msg("", { chat: "9876@lid" })) === "", "the real number behind a hidden id, or none");
  const calls = [], logs = [], later = []; let boom = false;
  const s = new Support({ session: "support", send: async (n, m) => { calls.push([n, m]); if (boom) throw new Error("network"); return { ok: true, results: ["verified"] }; }, log: x => logs.push(x), later: fn => later.push(fn) });
  ok(!s.offer(msg("ازيك يا مستر، عندي سؤال خاص")) && !s.offer(msg("كلمة السر 482913", { is_group: true })) && calls.length === 0 && logs.length === 0, "private chats and groups: nothing sent, nothing logged");
  s.offer(msg("كلمة السر 482913")); await tick();
  ok(calls.length === 1 && JSON.stringify(calls[0]) === JSON.stringify(["support", [{ from: "201000000002", code: "482913" }]]), "only the number and the code go to the server, at once");
  ok(!logs.join().includes("482913") && !logs.join().includes("201000000002"), "the log shows neither");
  boom = true; s.offer(msg("reset 111222")); await tick();
  ok(s.waiting.length === 1 && later.length === 1, "no network: kept in memory and tried again");
  boom = false; await later[0](); ok(s.waiting.length === 0 && calls.length === 3, "sent on the next try");
  const l = sessionsFrom({ sessions: [{ name: "ezz-main" }, { name: "support", mode: "receive", support: true }] }, "/x");
  ok(l[0].support === false && l[1].support === true && !l[1].sends, "config: support is off unless set");
  console.log(pass + " passed");
})().catch(e => { console.error(e); process.exit(1); });
