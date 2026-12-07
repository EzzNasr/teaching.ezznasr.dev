// node tests/wa/multi.test.js : several WhatsApp numbers on one phone (docs/plans/auto-approval-and-wa-senders.md, modules B-D).
//  phone side (lib/loop.js, lib/sessions.js) with fakes:
//   - one claim per round for all numbers; each number sends only its own rows, journals its own
//   - each number's daily cap and quiet hours are kept by the phone; a number that is down takes nothing
//   - the old single-number login folder moves to sessions/ezz-main/ (no new pairing)
//  server side (the REAL FollowupWhatsApp.gs on the harness):
//   - the teacher's wa_session is read at claim time; device token + allowed sessions; old WA_SENDER_TOKEN = ezz-main only
//   - not_after -> "expired", never sent; dedupe_key -> second copy skipped; an old 20-column outbox keeps working
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { cycle } = require("../../tools/wa-sender/lib/loop");
const { Journal } = require("../../tools/wa-sender/lib/journal");
const { makeApi } = require("../../tools/wa-sender/lib/api");
const SES = require("../../tools/wa-sender/lib/sessions");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "wam-"));
const sleep = () => Promise.resolve();
const noon = () => new Date(2026, 11, 7, 12, 0, 0), night = () => new Date(2026, 11, 7, 22, 30, 0);

function fakeWa(st = "connected") {
  const sent = [];
  return { sent, st, state() { return this.st; }, async exists() { return true; }, async typing() {}, async send(to, text) { sent.push({ to, text }); return "M" + sent.length; } };
}
function fakeApi(items) {
  const reports = [], beats = [], claims = [];
  return { reports, beats, claims,
    async claim(max, sessions) { claims.push(sessions); const want = {}; (sessions || []).forEach(s => { want[s.name] = s.max; });
      const out = items.filter(it => want[it.session] > 0 && want[it.session]--); out.forEach(x => items.splice(items.indexOf(x), 1));
      return { ok: true, mode: "live", items: out, gap: { min: 1, max: 2 }, wait_sec: out.length ? 0 : 300 }; },
    async report(r) { reports.push(...r); return { ok: true }; },
    async heartbeat(s, extra) { beats.push(Object.assign({ state: s }, extra)); return { ok: true }; } };
}
function two(o = {}) {
  const d = tmpDir();
  return { "ezz-main": { wa: fakeWa(o.a), journal: new Journal(path.join(d, "a.json")), cap: o.capA || 20, hours: { from: 9, to: 21 } },
    "adam-01": { wa: fakeWa(o.b), journal: new Journal(path.join(d, "b.json")), cap: o.capB || 20, hours: { from: 9, to: 21 } } };
}

(async () => {
  console.log("phone: several numbers, one loop");
  {
    const S = two(), api = fakeApi([{ id: "A1", session: "ezz-main", to: "201100000001", text: "a" }, { id: "B1", session: "adam-01", to: "201100000002", text: "b" },
      { id: "A2", session: "ezz-main", to: "201100000003", text: "c" }]);
    const r = await cycle({ api, sessions: S, sleep, now: noon });
    ok(api.claims.length === 1 && api.claims[0].map(s => s.name).join() === "ezz-main,adam-01", "ONE claim for both numbers, naming each ready one");
    ok(r.sent === 3 && S["ezz-main"].wa.sent.length === 2 && S["adam-01"].wa.sent.length === 1, "each number sends only its own rows");
    ok(S["ezz-main"].journal.get("A1").state === "sent" && !S["ezz-main"].journal.get("B1") && S["adam-01"].journal.get("B1").state === "sent", "each number has its own journal");
    ok(api.beats[0].sessions && api.beats[0].sessions["adam-01"] === "connected", "the heartbeat carries every number's state");
    const again = await cycle({ api: fakeApi([{ id: "B1", session: "ezz-main", to: "201100000002", text: "b" }]), sessions: S, sleep, now: noon });
    ok(again.sent === 0, "an id one number already sent is never sent by another");
  }
  {
    const S = two({ capB: 2 }), day = "2026-12-07";
    S["adam-01"].journal.mark("x1", { state: "sent", sent_day: day, reported: true }); S["adam-01"].journal.mark("x2", { state: "sent", sent_day: day, reported: true });
    S["ezz-main"].journal.mark("y1", { state: "sent", sent_day: day, reported: true });
    const api = fakeApi([]);
    await cycle({ api, sessions: S, sleep, now: noon });
    ok(api.claims[0].length === 1 && api.claims[0][0].name === "ezz-main" && api.claims[0][0].max === 5, "a number at its own daily cap takes nothing; the other still does");
    const S2 = two({ capA: 3 }); S2["ezz-main"].journal.mark("y1", { state: "sent", sent_day: day, reported: true });
    const api2 = fakeApi([]); await cycle({ api: api2, sessions: S2, sleep, now: noon });
    ok(api2.claims[0].find(s => s.name === "ezz-main").max === 2, "it asks only for what is left of its cap (3 - 1 = 2)");
    S2["ezz-main"].journal.mark("old", { state: "sent", sent_day: "2026-12-06", reported: true });
    const api3 = fakeApi([]); await cycle({ api: api3, sessions: S2, sleep, now: noon });
    ok(api3.claims[0].find(s => s.name === "ezz-main").max === 2, "yesterday's messages do not count");
  }
  {
    const api = fakeApi([{ id: "A1", session: "ezz-main", to: "201100000001", text: "a" }]), S = two();
    const r = await cycle({ api, sessions: S, sleep, now: night });
    ok(api.claims.length === 0 && /quiet hours/.test(r.why) && r.wait_sec >= 300, "quiet hours (22:30): no claim at all");
  }
  {
    const S = two({ b: "logged_out" }), api = fakeApi([{ id: "B1", session: "adam-01", to: "201100000002", text: "b" }, { id: "A1", session: "ezz-main", to: "201100000001", text: "a" }]);
    await cycle({ api, sessions: S, sleep, now: noon });
    ok(api.claims[0].length === 1 && api.claims[0][0].name === "ezz-main" && api.beats[0].sessions["adam-01"] === "logged_out", "a logged-out number takes nothing and is reported; the other keeps sending");
    ok(S["ezz-main"].wa.sent.length === 1, "ezz-main sent its row");
  }
  {
    const S = two(), api = { reports: [], async claim() { return { ok: true, mode: "live", items: [{ id: "Z", session: "zed-09", to: "201100000005", text: "z" }], gap: { min: 1, max: 2 } }; },
      async report(r) { this.reports.push(...r); return { ok: true }; }, async heartbeat() { return { ok: true }; } };
    await cycle({ api, sessions: S, sleep, now: noon });
    ok(api.reports.length === 1 && api.reports[0].retryable === true && /not on this phone/.test(api.reports[0].error), "a row for a number not on this phone goes straight back, unsent");
  }
  console.log("phone: config and moving the old login");
  {
    const root = tmpDir();
    fs.mkdirSync(path.join(root, "auth")); fs.writeFileSync(path.join(root, "auth", "creds.json"), "{\"registered\":true}");
    fs.mkdirSync(path.join(root, "data")); fs.writeFileSync(path.join(root, "data", "journal.json"), "{\"items\":{}}");
    const legacy = { phone_number: "201000000000" }, list = SES.sessionsFrom(legacy, root);
    ok(list.length === 1 && list[0].name === "ezz-main" && list[0].cap === 20 && list[0].hours.from === 9 && list[0].hours.to === 21, "an old config is the one number ezz-main, cap 20, 9:00-21:00");
    const m = SES.migrateLegacy(legacy, root, list);
    ok(m.name === "ezz-main" && m.moved.join() === "auth,journal.json" && fs.readFileSync(path.join(root, "sessions", "ezz-main", "auth", "creds.json"), "utf8").includes("registered"), "the old login and journal move to sessions/ezz-main/ (no new pairing)");
    ok(!fs.existsSync(path.join(root, "auth")) && SES.migrateLegacy(legacy, root, list).moved.length === 0, "it happens once; a second run changes nothing");
    const multi = SES.sessionsFrom({ sessions: [{ name: "adam-01", phone_number: "2011", daily_cap: 7, hours: "10-18" }, { name: "ezz-main" }] }, root);
    ok(multi[0].cap === 7 && multi[0].hours.from === 10 && multi[0].authDir.endsWith(path.join("sessions", "adam-01", "auth")), "each number has its own folder, cap and hours");
    ok(SES.pick(multi, SES.argSession(["node", "pair.js", "--session", "adam-01"])).name === "adam-01", "npm run pair -- --session adam-01 picks that number");
    let e1 = ""; try { SES.pick(multi, null); } catch (e) { e1 = e.message; }
    ok(/--session/.test(e1), "with several numbers, pair asks which one");
    let e2 = ""; try { SES.sessionsFrom({ sessions: [{ name: "Bad Name" }] }, root); } catch (e) { e2 = e.message; }
    ok(/lowercase/.test(e2), "a bad session name is refused");
  }

  console.log("server: routing, device token, not_after, dedupe (FollowupWhatsApp.gs on the harness)");
  {
    const { load } = require("../../tools/quiz-maker-v2/tests/harness");
    const AS = path.join(__dirname, "../../tools/quiz-maker-v2/apps_script");
    const env = load([path.join(AS, "Code.gs"), path.join(AS, "FollowupRouter.gs"), path.join(AS, "FollowupWhatsApp.gs")], { clock: true, props: { FF_PARENT_LOG: "1", WA_MODE: "live" } });
    env.ctx.UrlFetchApp = { fetch() { return { getResponseCode: () => 200 }; } };
    env.setNow("2026-12-07T12:00:00+02:00");
    // an outbox made before Dec 2026: the old 20 columns and one waiting row
    const old = ["id", "created_at", "created_by", "mode", "group_key", "group", "event", "student_key", "student_phone", "student_name", "to", "text", "log_items", "status", "attempts", "lease_until", "sent_at", "result", "error", "updated_at"];
    const ob = env.getSS("DATA").insertSheet("WaOutbox"); ob.appendRow(old);
    ob.appendRow(["WA-old000000001", "2026-12-06 10:00:00", "admin", "live", "", "Sat", "custom", "01000000009", "01000000009", "Old", "201100000009", "old msg", "[{\"kind\":\"custom\",\"ref\":\"x\"}]", "queued", "0", "", "", "", "", ""]);
    env.ctx.fu2_wa_setup();
    const oldTok = env.props.WA_SENDER_TOKEN;
    env.ctx.fu2_wa_setupDevice("ezz-main,adam-01");
    const devTok = env.props.WA_DEVICE_TOKEN;
    ok(devTok && devTok !== oldTok && env.props.WA_DEVICE_SESSIONS === "ezz-main,adam-01", "fu2_wa_setupDevice makes a device token and its session list");
    // a teacher (a Students row), pointed at adam-01
    env.ctx._students().appendRow(["01000000077", "", "Adam", "", "", "", "", ""]);
    const set = env.ctx.fu2_wa_setTeacherSession("01000000077", "adam-01");
    ok(set.ok && set.session === "adam-01", "fu2_wa_setTeacherSession writes the teacher's wa_session");
    const L = "programming/grade-2/x";
    const mk = (n, extra) => Object.assign({ student_key: "010000001" + n, student_phone: "010000001" + n, name: "S" + n, to: "2011000001" + n, text: "msg " + n, log_items: [{ kind: "homework", ref: L + n }] }, extra || {});
    const q1 = env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sat", items: [mk(1, { dedupe_key: "k1" }), mk(2)] });
    const q2 = env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sun", teacher_id: "01000000077", items: [mk(3), mk(4)] });
    const q3 = env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sat", items: [mk(5, { dedupe_key: "k1" })] });
    const q4 = env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sat", not_after: "2026-12-07T13:00:00+02:00", items: [mk(6)] });
    const q5 = env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sat", not_after: "2026-12-07T11:00:00+02:00", items: [mk(7)] });
    ok(q1.queued === 2 && q2.queued === 2 && q4.queued === 1, "owner and teacher batches queue (teacher_id, not_after carried)");
    ok(q3.queued === 0 && /duplicate/.test(q3.skipped[0].reason), "same dedupe_key again: skipped");
    ok(q5.queued === 0 && /too late/.test(q5.skipped[0].reason), "not_after already passed: not even queued");
    const sh = () => env.getSS("DATA").getSheetByName("WaOutbox"), rows = () => env.ctx.fu2_wa_rows_(sh());
    ok(old.length === 20 && rows().length === 6 && rows()[0].teacher_id === "" && rows()[1].teacher_id === "owner" && rows()[3].teacher_id === env.ctx._phoneKey("01000000077"), "the old outbox gained the new columns; its old row reads them as empty");

    const claimAs = (tok, sessions, max) => env.post(Object.assign({ action: "admin_fu2_wa_claim", wa_token: tok, max: max || 5 }, sessions ? { sessions } : {}));
    // the old token is the ezz-main phone: it never gets the teacher's rows
    const c0 = claimAs(oldTok, null, 3);
    ok(c0.items.length === 3 && c0.items.every(x => x.session === "ezz-main") && c0.items.some(x => x.id === "WA-old000000001"), "the old WA_SENDER_TOKEN still works, as ezz-main only (old row included)");
    env.post({ action: "admin_fu2_wa_report", wa_token: oldTok, results: c0.items.map(x => ({ id: x.id, ok: true, wa_id: "w" })) });
    // the teacher's row is re-pointed BEFORE the claim: it follows the new setting
    env.ctx.fu2_wa_setTeacherSession("01000000077", "");
    const c1 = claimAs(devTok, [{ name: "adam-01", max: 5 }]);
    ok(c1.items.length === 0, "a teacher with no WhatsApp number: the rows wait, never sent from another number");
    env.ctx.fu2_wa_setTeacherSession("01000000077", "adam-01");
    const c2 = claimAs(devTok, [{ name: "adam-01", max: 1 }]);
    ok(c2.items.length === 1 && c2.items[0].session === "adam-01", "re-pointed at adam-01 at claim time; the phone's per-number max (1) is kept");
    ok(rows().find(r => r.id === c2.items[0].id).session === "adam-01", "the row records which number sent it");
    const c3 = claimAs(devTok, [{ name: "zed-09", max: 5 }]);
    ok(c3.items.length === 0 && /no number ready/.test(c3.why), "a session the device is not allowed to run gets nothing");
    // a report from the old (ezz-main) token for adam-01's row changes nothing
    env.post({ action: "admin_fu2_wa_report", wa_token: oldTok, results: [{ id: c2.items[0].id, ok: true }] });
    ok(rows().find(r => r.id === c2.items[0].id).status === "sending", "a phone cannot report another number's row");
    env.post({ action: "admin_fu2_wa_report", wa_token: devTok, results: [{ id: c2.items[0].id, ok: true }] });
    ok(rows().find(r => r.id === c2.items[0].id).status === "sent", "the device reports its own row");
    // not_after passes while the row waits
    env.setNow("2026-12-07T13:30:00+02:00");
    const c4 = claimAs(devTok, [{ name: "ezz-main", max: 5 }, { name: "adam-01", max: 5 }]);
    const exp = rows().filter(r => r.status === "expired");
    ok(exp.length === 1 && exp[0].student_name === "S6" && !c4.items.some(x => x.id === exp[0].id), "past not_after: marked expired, never handed out");
    ok(c4.items.length === 1 && c4.items[0].session === "adam-01", "the rest still goes out");
    const hb = env.post({ action: "admin_fu2_wa_heartbeat", wa_token: devTok, state: "connected", sessions: { "ezz-main": "connected", "adam-01": "logged_out", "zed-09": "connected" } });
    const seen = JSON.parse(env.props.WA_LAST_SEEN);
    ok(hb.ok && seen.sessions["adam-01"] === "logged_out" && !seen.sessions["zed-09"], "the heartbeat keeps each allowed number's state");
    const st = env.post({ action: "admin_fu2_wa_status", token: "tok" });
    ok(st.ok && st.recent.some(r => r.session === "adam-01" && r.teacher_id === env.ctx._phoneKey("01000000077")), "the status page shows teacher and number per row");

    // the phone's real client against the real server, two numbers
    env.setNow("2026-12-07T14:00:00+02:00");
    env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sun", teacher_id: "01000000077", items: [mk(8)] });
    env.post({ action: "admin_fu2_wa_enqueue", token: "tok", event: "parents_hw", group: "Sat", items: [mk(9)] });
    const fetchImpl = async (url, init) => ({ status: 200, text: async () => JSON.stringify(env.post(JSON.parse(init.body))) });
    const api = makeApi({ api_url: "x", wa_token: devTok }, fetchImpl), S = two();
    const r = await cycle({ api, sessions: S, sleep, now: noon });
    ok(r.sent === 2 && S["adam-01"].wa.sent[0].to === "20110000018" && S["ezz-main"].wa.sent[0].to === "20110000019", "end to end: each number sends its own teacher's message");
    ok(rows().filter(x => x.status === "sent").length === 6, "and the server marks them sent");
  }
  console.log("\n" + pass + " multi-number checks passed");
})().catch(e => { console.error("FAIL:", e.message); process.exit(1); });
