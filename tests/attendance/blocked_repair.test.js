// node tests/attendance/blocked_repair.test.js : after the 46-students-flagged lecture (2026-11-18, docs/attendance/decisions.md D22, D23),
// on the emulated backend:
//  - D22/D28 a refused check-in (since D28 only: one browser checks in a second student in the same lecture) is SAVED (status
//    "blocked") in Needs review, absent until accepted; Accept all; a real check-in from the student's own phone replaces it
//  - D23 the incident: a scrambled phone list (one column of AttDevices sorted) refuses EVERY returning student;
//    att_checkDevices() says so, att_repairDevices(true) fixes it, att_recoverRefused() brings the lost lecture into Needs review;
//    IDs that lost a leading zero are detected and renamed
const assert = require("assert");
const { build } = require("./gas_emulator.js");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const J = o => JSON.parse(JSON.stringify(o));
const A = "adm-secret", HALL = { lat: 31.2, lng: 29.9, acc: 10 };

function env(n) {
  const gas = build(); gas.run("att_setup('SS1')");
  gas.ctx.Logger = { log() {} };
  const D = o => J(gas.ctx.att_dispatch_(o));
  const room = D({ action: "att_calibrate_room", token: A, name: "Hall", samples: [HALL] }).room.room_id;
  const start = () => D({ action: "att_start_session", token: A, course: "C" + Math.random(), room_id: room });
  const tk = s => gas.ctx.att_makeTicket_(s.session_id, "", Math.floor(Date.now() / 1000) + 60);
  const id = i => String(20250000 + i), sec = i => ("p" + i + "x").repeat(8);
  const signup = (s, i, idOverride) => D({ action: "att_signup", ticket: tk(s), student_id: idOverride || id(i), name: "Student " + i, secret: sec(i), fp: "f" + i, geo: HALL });
  const attend = (s, i, idOverride) => D({ action: "att_attend", ticket: tk(s), student_id: idOverride || id(i), secret: sec(i), fp: "f" + i, geo: HALL });
  const live = s => D({ action: "att_live", token: A, session_id: s.session_id });
  const rowsOf = s => gas.sheets.AttCheckins._g.filter((r, k) => k > 0 && r[1] === s.session_id);
  const H = gas.run("ATT_HEADERS.AttCheckins"), col = k => H.indexOf(k);
  return { gas, D, start, tk, id, sec, signup, attend, live, rowsOf, col, n };
}

console.log("D22 + D28: a refused check-in is saved, absent until accepted");
{
  const E = env(), s = E.start();
  [1, 2, 3].forEach(i => { E.signup(s, i); E.attend(s, i); });
  ok(E.live(s).present === 3, "three students check in normally");
  const s2 = E.start();   // a new lecture
  ok(E.attend(s2, 1).status === "recorded", "student 1 checks in on their own phone");
  const friend = E.attend(s2, 1, E.id(2));   // then student 1's phone checks in student 2
  ok(friend.code === "SAME_DEVICE_TWO_IDS", "the same browser then checks in student 2: refused (D28, the only 'cheating caught')");
  const row = E.rowsOf(s2).find(r => r[2] === E.id(2));
  ok(row && row[E.col("status")] === "blocked" && row[E.col("flags")] === "SAME_DEVICE_TWO_IDS" && row[E.col("lat")] !== "", "...and SAVED for student 2: status blocked, the reason, the location");
  let L = E.live(s2);
  ok(L.present === 1 && L.blocked === 1 && L.flagged === 1 && L.feed.filter(e => e.k === "bad").length === 1, "projector: 1 attended, 1 needs a look, 1 cheating caught (the blocked attempt is absent until accepted)");
  const fl = E.D({ action: "att_flagged", token: A, session_id: s2.session_id }).rows;
  ok(fl.length === 1 && fl[0].student_id === E.id(2) && fl[0].name === "Student 2" && fl[0].status === "blocked", "Needs review lists it with the student's real name and ID");
  ok(E.D({ action: "att_roster", token: A }).blocked.some(m => m[1] === E.id(2)), "roster lists it as blocked (the grid shows '?', counted absent)");
  ok(/"absent \(phone did not match, waiting for review\)"$/.test(E.D({ action: "att_export", token: A, session_id: s2.session_id }).csv.split("\r\n").find(l => l.startsWith(E.id(2)))), "lecture CSV: absent, waiting for review");
  ok(E.attend(s2, 2).status === "recorded", "student 2 then checks in from their OWN phone: recorded");
  const r2 = E.rowsOf(s2).filter(r => r[2] === E.id(2));
  ok(r2.length === 1 && r2[0][E.col("status")] === "ok" && r2[0][E.col("flags")] === "" && r2[0][E.col("device_id")] === "D-" + E.gas.ctx.att_sha256Hex_(E.sec(2)).slice(0, 16), "...the same row now holds the real check-in (one row, status ok)");
  ok(E.live(s2).present === 2 && E.live(s2).blocked === 0, "...and counts as present");
  E.attend(s2, 3, E.id(2));
  ok(E.rowsOf(s2).filter(r => r[2] === E.id(2)).length === 1 && E.rowsOf(s2).find(r => r[2] === E.id(2))[E.col("status")] === "ok", "another browser later sending student 2 (already present) changes nothing");

  const s3 = E.start();
  E.attend(s3, 1); E.attend(s3, 1, E.id(3));
  const cid = E.D({ action: "att_flagged", token: A, session_id: s3.session_id }).rows[0].checkin_id;
  ok(E.D({ action: "att_review", token: A, checkin_id: cid, decision: "accepted" }).ok && E.live(s3).present === 2, "Accept: the blocked attempt counts as present");
  ok(E.D({ action: "att_review", token: A, checkin_id: cid, decision: "rejected" }).ok && E.live(s3).present === 1, "Reject: absent again");
  ok(E.D({ action: "att_manual_checkin", token: A, session_id: s3.session_id, student_id: E.id(3), reason: "OTHER", note: "seen" }).overrode_reject === true && E.live(s3).present === 2, "Mark present by hand also overrides it");

  // D28: a sign-up from a phone last used by someone else is a new student on a borrowed phone, not a refusal
  const s4 = E.start();
  const nb = E.D({ action: "att_signup", ticket: E.tk(s4), student_id: "20259999", name: "New Person", secret: E.sec(1), fp: "f1", geo: HALL });
  ok(nb.ok && nb.status === "registered" && E.gas.sheets.AttStudents._g.some(r => r[0] === "20259999" && r[1] === "New Person"), "sign-up from a phone last used by another student: registered (D28)");
  ok(E.attend(s4, 1, "20259999").status === "recorded" && E.D({ action: "att_flagged", token: A, session_id: s4.session_id }).rows.length === 0, "...and the check-in is recorded, nothing to review");
}

console.log("D22: Accept all for one lecture");
{
  const E = env(), s = E.start();
  [1, 2, 3, 4, 5].forEach(i => E.signup(s, i));
  const s2 = E.start();
  E.attend(s2, 1);
  [2, 3, 4, 5].forEach(i => E.attend(s2, 1, E.id(i)));   // one browser then tries four more students
  ok(E.live(s2).blocked === 4 && E.live(s2).present === 1, "four blocked attempts, only the browser's own student present");
  ok(E.D({ action: "att_review_bulk", session_id: s2.session_id }).code === "UNAUTHORIZED", "Accept all needs a signed-in caller");
  const b = E.D({ action: "att_review_bulk", token: A, session_id: s2.session_id });
  ok(b.ok && b.accepted === 4 && E.live(s2).present === 5 && E.live(s2).flagged === 4, "Accept all: 4 accepted, 5 present (they still show as looked unusual)");
  ok(E.D({ action: "att_review_bulk", token: A, session_id: s2.session_id }).accepted === 0, "running it again changes nothing (already decided)");
}

console.log("D28: a scrambled phone list no longer refuses anyone");
{
  const E = env(), s = E.start(), N = 12;
  for (let i = 1; i <= N; i++) { E.signup(s, i); E.attend(s, i); }
  ok(E.live(s).present === N, N + " students registered and checked in last week");
  // Someone sorts ONLY the student_id column of AttDevices: every phone now points at another student's ID.
  const g = E.gas.sheets.AttDevices._g, sc = E.gas.run("ATT_HEADERS.AttDevices").indexOf("student_id"), ids = g.slice(1).map(r => r[sc]).reverse();
  g.slice(1).forEach((r, k) => { r[sc] = ids[k]; });
  for (let i = 1; i <= N; i++) E.gas.run(`att_cdel_("att:d:" + att_sha256Hex_(${JSON.stringify(E.sec(i))}))`);
  const s2 = E.start(), st = [];
  for (let i = 1; i <= N; i++) st.push(E.attend(s2, i).status);
  ok(st.every(c => c === "recorded") && E.live(s2).present === N && E.live(s2).blocked === 0, "the next lecture: every student is still recorded (before D28 all " + N + " were refused)");
  ok(E.live(s2).feed.filter(e => e.k === "bad").length === 0, "...and nobody is shown as cheating");
  ok(E.gas.run("att_checkDevices()").verdict === "phone records look consistent", "att_checkDevices: a key owned by someone else is normal since D28, not damage");

  // a device_id column sorted instead: still detected and repaired (the hash column is what phones send, so it is the truth)
  const dc = E.gas.run("ATT_HEADERS.AttDevices").indexOf("device_id"), dids = g.slice(1).map(r => r[dc]).reverse();
  g.slice(1).forEach((r, k) => { r[dc] = dids[k]; });
  ok(E.gas.run("att_checkDevices()").device_id_vs_fingerprint.length === N && E.gas.run("att_repairDevices(true)").fixes.length === N && E.gas.run("att_checkDevices()").verdict === "phone records look consistent", "a sorted device_id column is detected and repaired");
}

console.log("D23: bringing a lecture lost before D22 back");
{
  const E = env(), s = E.start();
  for (let i = 1; i <= 5; i++) E.signup(s, i);
  const s2 = E.start(), log = E.gas.sheets.AttFlagLog;
  // the flag log of the real lecture: refusals only, nothing saved (what the old code wrote)
  for (let i = 1; i <= 5; i++) log.appendRow([new Date().toISOString(), s2.session_id, E.id(i), "DEVICE_ID_CONFLICT", "device D-x;owner=" + E.id(6 - i)]);
  log.appendRow([new Date().toISOString(), s2.session_id, E.id(1), "DEVICE_ID_CONFLICT", "again"]);   // the same student tapped twice
  log.appendRow([new Date().toISOString(), s2.session_id, E.id(2), "GEO_FAR", "dist_m=300"]);          // not a refusal
  const dry = E.gas.run(`att_recoverRefused(${JSON.stringify(s2.session_id)})`);
  ok(!dry.applied && dry.students.length === 5 && E.rowsOf(s2).length === 0, "att_recoverRefused(id): reports 5 students (one row each, refusals only) and writes nothing");
  ok(E.gas.run("att_recoverRefused()").session_id === s2.session_id, "without an id it picks the most recent lecture with refusals");
  E.gas.run(`att_recoverRefused(${JSON.stringify(s2.session_id)}, true)`);
  ok(E.rowsOf(s2).length === 5 && E.D({ action: "att_flagged", token: A, session_id: s2.session_id }).rows.every(r => r.status === "blocked" && /Recovered/.test(r.review_note)), "with true: 5 blocked rows in Needs review, marked as recovered");
  ok(E.D({ action: "att_review_bulk", token: A, session_id: s2.session_id }).accepted === 5 && E.live(s2).present === 5, "Accept all: the 5 students count as present in that lecture");
  ok(E.gas.run(`att_recoverRefused(${JSON.stringify(s2.session_id)}, true)`).students.length === 0, "running it again adds nothing");
}

console.log("D23: IDs that lost their leading zero");
{
  const E = env(), s = E.start();
  E.signup(s, 1, "0212345"); E.signup(s, 2, "0212346");
  // what a sheet column that is no longer plain text does: "0212345" becomes the number 212345
  ["AttStudents", "AttDevices"].forEach(t => { const c = E.gas.run(`ATT_HEADERS.${t}`).indexOf("student_id"); E.gas.sheets[t]._g.forEach((r, k) => { if (k > 0) r[c] = Number(r[c]); }); });
  for (let i = 1; i <= 2; i++) E.gas.run(`att_cdel_("att:d:" + att_sha256Hex_(${JSON.stringify(E.sec(i))}))`);
  const pre = E.gas.run("att_checkDevices()");
  ok(pre.numeric_id_cells.AttStudents === 2, "att_checkDevices sees the 2 IDs stored as numbers");
  const s2 = E.start();
  ok(E.attend(s2, 1, "0212345").status === "recorded", "the student's own phone: the lost zero is healed and the check-in recorded (D27)");
  ok(E.gas.sheets.AttStudents._g.some(r => r[0] === "0212345") && E.gas.sheets.AttFlagLog._g.some(r => r[3] === "ID_HEALED"), "the stored ID has its zero back, and the heal is logged");
  // without the heal the student would be asked to sign up again; the editor rename fixes it without waiting
  E.gas.run("att_healTyped_ = function () { return false; };");
  ok(E.attend(s2, 2, "0212346").code === "UNKNOWN_STUDENT", "(without the heal: the full ID is unknown, the page would ask them to sign up again)");
  const ren = E.gas.run('att_renameStudents({"212346": "0212346"}, true)');
  ok(ren.applied && E.gas.sheets.AttStudents._g.some(r => r[0] === "0212346"), "att_renameStudents: its stored ID gets its zero back");
  for (let i = 1; i <= 2; i++) E.gas.run(`att_cdel_("att:d:" + att_sha256Hex_(${JSON.stringify(E.sec(i))}))`);
  ok(E.attend(E.start(), 2, "0212346").status === "recorded", "that student checks in again");
}

console.log("D23: a changed header row");
{
  const E = env(), s = E.start();
  // Someone swaps two header labels in AttDevices (row 1 only; the data stays where it is).
  const h = E.gas.sheets.AttDevices._g[0]; [h[0], h[1]] = [h[1], h[0]];   // "device_id" <-> "student_id"
  const s2 = E.start(), res = [];
  for (let i = 1; i <= 5; i++) res.push([E.signup(s2, i).ok, E.attend(s2, i).status]);
  ok(res.every(r => r[0] === true && r[1] === "recorded"), "students still sign up and check in (since D28 a phone record never refuses anyone)");
  ok(E.live(s2).present === 5 && E.live(s2).blocked === 0, "5 attended, nothing blocked");
  const chk = E.gas.run("att_checkDevices()");
  ok(/COLUMN HEADERS CHANGED in AttDevices/.test(chk.verdict) && chk.headers_changed.length === 1 && chk.headers_changed[0].found.startsWith("student_id,device_id"), "att_checkDevices: 'COLUMN HEADERS CHANGED in AttDevices', with what row 1 should be");
  const before = JSON.stringify(E.gas.sheets.AttDevices._g);
  const r = E.gas.run("att_repairDevices(true)");
  ok(r.refused === true && r.applied === false && JSON.stringify(E.gas.sheets.AttDevices._g) === before, "att_repairDevices(true) REFUSES and writes nothing while the headers are wrong (it would write into the wrong columns)");
  ok(E.gas.run("att_repairLeadingZeros(true)").refused === true, "att_repairLeadingZeros refuses too");
  [h[0], h[1]] = [h[1], h[0]];   // the headers are put back
  for (let i = 1; i <= 5; i++) E.gas.run(`att_cdel_("att:d:" + att_sha256Hex_(${JSON.stringify(E.sec(i))}))`);
  ok(E.gas.run("att_checkDevices()").verdict === "phone records look consistent", "headers back: the check says consistent (no data had to change)");
  const s3 = E.start();
  for (let i = 1; i <= 5; i++) E.attend(s3, i);
  ok(E.live(s3).present === 5 && E.rowsOf(s3).every(x => !/NEW_DEVICE/.test(x[E.col("flags")])), "the next lecture: each student on their own phone, no 'new device' note");
}

console.log(`\n${pass} blocked / repair checks passed`);
