// node tests/attendance/device_rules.test.js : the device rules of 2 Dec 2026 (docs/attendance/decisions.md D28), on the emulated backend.
// One test per row of the agreed table:
//  1. a student is not tied to a device: a registered student on a new browser or phone is welcome back, the move is logged
//  2. one browser checks in one student per lecture: a second student from the same key = SAME_DEVICE_TWO_IDS, the only "cheating caught"
//  3. location never refuses and is never "cheating": missing / far = present + Need a look
//  4. a NEW browser right after the same phone fingerprint checked in someone else (<= 3 min, <= 15 m) = POSSIBLE_SAME_PHONE (Need a look,
//     absent until accepted); the same fingerprint on the students' usual browsers = log only, accepted
const assert = require("assert");
const { build } = require("./gas_emulator.js");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const J = o => JSON.parse(JSON.stringify(o));
const A = "adm-secret", HALL = { lat: 31.2, lng: 29.9, acc: 10 };
const near = k => ({ lat: 31.2 + k * 0.00002, lng: 29.9, acc: 10 });   // k * ~2.2 m north of the hall point

function env() {
  const gas = build(); gas.run("att_setup('SS1')");
  gas.ctx.Logger = { log() {} };
  const D = o => J(gas.ctx.att_dispatch_(o));
  const room = D({ action: "att_calibrate_room", token: A, name: "Hall", samples: [HALL] }).room.room_id;
  const start = () => D({ action: "att_start_session", token: A, course: "C" + Math.random(), room_id: room });
  const tk = s => gas.ctx.att_makeTicket_(s.session_id, "", Math.floor(Date.now() / 1000) + 60);
  const sec = k => ("key-" + k).padEnd(20, "x");
  const signup = (s, id, key, fp, geo, name) => D({ action: "att_signup", ticket: tk(s), student_id: id, name: name || "Student " + id, secret: sec(key), fp: fp || "fp-" + key, geo: geo || HALL });
  const attend = (s, id, key, fp, geo) => D({ action: "att_attend", ticket: tk(s), student_id: id, secret: sec(key), fp: fp || "fp-" + key, geo: geo || HALL });
  const live = s => D({ action: "att_live", token: A, session_id: s.session_id });
  const H = gas.run("ATT_HEADERS.AttCheckins"), col = k => H.indexOf(k);
  const rows = s => gas.sheets.AttCheckins._g.slice(1).filter(r => r[col("session_id")] === s.session_id);
  const row = (s, id) => rows(s).find(r => r[col("student_id")] === id);
  const log = code => gas.sheets.AttFlagLog._g.slice(1).filter(r => r[3] === code);
  const flagged = s => D({ action: "att_flagged", token: A, session_id: s.session_id }).rows;
  return { gas, D, start, signup, attend, live, rows, row, col, log, flagged };
}

console.log("1. not tied to a device");
{
  const E = env(), s = E.start();
  ok(E.signup(s, "1001", "a").status === "registered" && E.attend(s, "1001", "a").status === "recorded", "first time: sign up, then check in");
  const s2 = E.start();
  const r = E.attend(s2, "1001", "b");
  ok(r.status === "recorded", "next lecture from a brand-new browser, no sign-up: recorded (was 'device not recognized')");
  ok(E.row(s2, "1001")[E.col("status")] === "ok" && /NEW_DEVICE/.test(E.row(s2, "1001")[E.col("flags")]), "...counted present, with only a 'new device' note (status ok)");
  ok(E.flagged(s2).length === 0 && E.live(s2).flagged === 0, "...nothing in Needs review");
  ok(E.log("DEVICE_MOVED").some(x => x[2] === "1001" && /device=D-/.test(x[4])), "...the move is logged");
  const wb = E.signup(s2, "1001", "c");
  ok(wb.status === "registered" && wb.moved === true && wb.name === "Student 1001", "Sign up again on yet another browser: welcome back, the stored name kept (was 'ID already registered')");
  const s3 = E.start();
  ok(E.attend(s3, "1001", "a").status === "recorded" && !/NEW_DEVICE/.test(E.row(s3, "1001")[E.col("flags")]), "the first browser works again too, without a 'new device' note (a browser they used before is still theirs)");
  // a phone last used by another student (borrowed), not in this lecture
  E.signup(s3, "1002", "d");
  const s4 = E.start();
  ok(E.attend(s4, "1002", "a").status === "recorded" && E.flagged(s4).length === 0, "a borrowed phone (last used by 1001, who is not in this lecture): recorded, nothing to review");
}

console.log("2. one browser, one student per lecture (the only 'cheating caught')");
{
  const E = env(), s = E.start();
  E.signup(s, "2001", "a"); E.signup(s, "2002", "b");
  const s2 = E.start();
  E.attend(s2, "2001", "a");
  const r = E.attend(s2, "2002", "a");
  ok(r.code === "SAME_DEVICE_TWO_IDS", "the browser that checked in 2001 tries 2002: refused");
  const L = E.live(s2);
  ok(L.present === 1 && L.blocked === 1 && L.feed.filter(e => e.k === "bad").length === 1, "projector: 1 attended, 1 cheating caught; 2002 absent until accepted");
  ok(E.flagged(s2).length === 1 && E.flagged(s2)[0].flags === "SAME_DEVICE_TWO_IDS", "Needs review shows it with the reason");
  ok(E.attend(s2, "2001", "a").status === "recorded" && E.rows(s2).filter(x => x[E.col("student_id")] === "2001").length === 1, "the browser's own student repeating is fine (no second row)");
  ok(E.attend(s2, "2002", "b").status === "recorded" && E.live(s2).present === 2 && E.live(s2).blocked === 0, "2002 on their own phone: recorded, replaces the refused attempt");
  const s3 = E.start();
  ok(E.attend(s3, "2002", "a").status === "recorded", "next lecture the same browser can check in 2002 (one student per lecture, not per phone forever)");
}

console.log("3. location never refuses, never 'cheating'");
{
  const E = env(), s = E.start();
  E.signup(s, "3001", "a"); E.signup(s, "3002", "b");
  const s2 = E.start();
  ok(E.attend(s2, "3001", "a", null, { denied: true, reason: "USER_SKIPPED" }).status === "recorded", "no location: recorded");
  ok(E.attend(s2, "3002", "b", null, { lat: 31.25, lng: 29.95, acc: 10 }).status === "recorded", "far from the hall: recorded");
  const L = E.live(s2);
  ok(L.present === 2 && L.flagged === 2 && L.feed.filter(e => e.k === "bad").length === 0, "both present, both 'Need a look', zero 'cheating caught'");
}

console.log("4. possibly the same phone (new browser + same fingerprint just before)");
{
  const E = env(), s = E.start();
  ["4001", "4002", "4003", "4004", "4005"].forEach((id, i) => E.signup(s, id, "k" + i, "fp-" + i));
  const s2 = E.start();
  E.attend(s2, "4001", "k0", "fp-SAME", near(0));
  // friend's second browser (new key for 4002) with the same phone fingerprint, 2 m away, seconds later
  const r = E.attend(s2, "4002", "private-tab", "fp-SAME", near(1));
  ok(r.code === "POSSIBLE_SAME_PHONE", "a new browser for 4002 with 4001's fingerprint, 2 m away, seconds later: refused as 'possibly the same phone'");
  ok(E.row(s2, "4002")[E.col("status")] === "blocked" && E.live(s2).feed.filter(e => e.k === "bad").length === 0, "...saved in Needs review, absent until accepted, NOT counted as cheating");
  // the same fingerprint on the students' USUAL browsers (two phones of the same model): log only, accepted
  E.attend(s2, "4003", "k2", "fp-MODEL", near(3));
  const r3 = E.attend(s2, "4004", "k3", "fp-MODEL", near(4));
  ok(r3.status === "recorded" && E.row(s2, "4004")[E.col("status")] === "ok", "two students on their usual browsers with the same fingerprint, side by side: both recorded, status ok");
  ok(E.log("SAME_PHONE_MULTI_ID").some(x => x[2] === "4004") && !E.flagged(s2).some(x => x.student_id === "4004"), "...it is in the log, not in Needs review");
  // limits: more than 15 m away, or more than 3 minutes later, is not refused
  ok(E.attend(s2, "4005", "new-browser-5", "fp-SAME", near(10)).status === "recorded", "a new browser with that fingerprint 22 m away: recorded (outside 15 m)");
  const s3 = E.start();
  E.attend(s3, "4001", "k0", "fp-SAME", near(0));
  const first = E.row(s3, "4001"); first[E.col("server_utc")] = new Date(Date.now() - 4 * 60000).toISOString();   // 4 minutes ago
  ok(E.attend(s3, "4002", "another-new-browser", "fp-SAME", near(1)).status === "recorded", "the same, 4 minutes later: recorded (outside 3 minutes)");
  const s4 = E.start();
  E.attend(s4, "4001", "k0", "fp-SAME", near(0));
  ok(E.attend(s4, "4002", "third-new-browser", "fp-SAME", { denied: true, reason: "USER_SKIPPED" }).code === "POSSIBLE_SAME_PHONE", "a new browser with that fingerprint and NO location, right after: refused (no location cannot dodge the check)");
  ok(E.attend(s4, "4003", "k2", "fp-SAME", near(1)).status === "recorded", "a student on their USUAL browser is never refused by this rule, even with the same fingerprint");
}

console.log("Telegram and counters follow the split");
{
  const E = env(), s = E.start();
  E.signup(s, "5001", "a"); E.signup(s, "5002", "b"); E.signup(s, "5003", "c");
  const s2 = E.start();
  E.attend(s2, "5001", "a", "fp-X", near(0)); E.attend(s2, "5002", "b", "fp-X", near(1));   // same model nearby: soft
  E.attend(s2, "5003", "new-c", null, near(5));                                             // new device: soft
  E.attend(s2, "5001", "a", null, near(0));
  // a real flag together with a note: Telegram shows only the real flag
  E.signup(s2, "5004", "d"); E.attend(s2, "5004", "new-d", null, { lat: 31.25, lng: 29.95, acc: 10 });
  E.gas.run("att_flushDigest()");
  ok(!E.gas.sent.some(m => /SAME_PHONE_MULTI_ID|NEW_DEVICE/.test(m.text)), "notes (same phone model, new device) never reach Telegram");
  ok(E.gas.sent.some(m => /5004/.test(m.text) && /GEO_FAR/.test(m.text)), "...even next to a real flag, only the real flag is sent (5004: GEO_FAR)");
  ok(E.attend(s2, "5002", "a").status === "recorded" && !E.log("SAME_DEVICE_TWO_IDS").length, "a browser re-sending a student who is ALREADY present changes nothing and is not flagged");
  E.signup(s2, "5005", "e"); E.attend(s2, "5005", "a");                   // same browser, a student not yet present: cheat
  E.gas.run("att_flushDigest()");
  ok(E.gas.sent.some(m => /SAME_DEVICE_TWO_IDS/.test(m.text)), "'cheating caught' does");
  const L = E.live(s2);
  ok(L.present === 4 && L.blocked === 1 && L.feed.filter(e => e.k === "bad").length === 1, "counters: 4 present, 1 cheating caught (5005, absent until accepted)");
}

console.log(`\n${pass} device rule checks passed`);
