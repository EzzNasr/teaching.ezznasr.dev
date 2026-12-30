// The rules the database itself holds, and the main questions the backend asks. All people and numbers are invented.
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { newDb, inside } = require("./_db");
const ask = require("../questions");

let t;
const G1 = "programming/baccalaureate/grade-1-secondary", MATH = "math/preparatory/grade-3-preparatory";
const refused = (sql, how) => assert.rejects(t.run(`savepoint s; ${sql}`), how).then(() => t.run("rollback to s"));

before(async () => {
  t = await newDb();
  await t.run(`
    insert into students (id, phone, display_name, password_hash, role) values
      (1, '01000000001', 'Student One', 'x', 'student'), (2, '01000000002', 'Student Two', 'x', 'student'),
      (3, '01000000003', 'Student Three', null, 'student'), (9, '01000000009', 'Math Teacher', 'x', 'teacher');
    insert into teacher_subjects values (9, 'math');
    insert into lessons (id, path, locked, chapter, term) values
      (1, '${G1}/lesson-a', true, 3, 1), (2, '${G1}/lesson-b', false, 4, 1), (3, '${MATH}/unit-1', null, 1, null);
    insert into lesson_aliases values ('${G1}/old-name', 1);
    insert into payments (id, student_id, lesson_id, scope, status, amount, decided_at) values
      ('p1', 1, null, '${G1}#ch3', 'approved', 250, '2026-11-30 21:30+00'), ('p2', 2, 1, null, 'approved', null, '2026-12-05 10:00+02'),
      ('p3', 3, null, '${MATH}#p1', 'approved', 400, '2026-12-06 10:00+02');
    insert into packages (id, family, name, grade, price, state) values (1, 1, 'Unit one', '${MATH}', 400, 'on');
    insert into package_items (package_id, position, lesson_id, scope) values (1, 1, null, '${MATH}#ch1');
    insert into entitlements (student_id, lesson_id, scope, expires_on, source, payment_id) values
      (1, null, '${G1}#ch3', '2026-12-31', 'payment', 'p1'), (3, null, '${MATH}#p1', null, 'payment', 'p3');
    insert into groups (id, name, teacher_id) values (1, 'Sunday  Group', null), (2, 'Math A', 9);
    insert into group_members (group_id, teacher_key, student_id) values (1, 0, 1), (1, 0, 2), (2, 9, 1);
    insert into group_lessons values (1, 'review', 1, 1);
    insert into group_grants (group_id, kind, lesson_id) values (1, 'access', 1);
    insert into group_requirements (group_id, req_key, mode) values (1, 'quiz', 'off');
    insert into month_plans (id, month, group_id) values (1, '2026-12', 1);
    insert into month_plan_lessons (plan_id, position, lesson_id) values (1, 1, 1);
    insert into followup_done (group_id, kind, session_date) values (1, 'hw', '2026-12-06');
    insert into followup_notifications (group_id, session_date, event) values (1, '2026-12-06', 'hw');
    insert into quiz_results (student_id, lesson_id, taken_on, score, total, attempt_key) values (1, 1, '2026-12-01', 21, 20, 'c:one'), (1, 1, '2026-12-02', 12, 20, 'c:two');
    insert into submissions (student_id, lesson_id, type, attempt_key) values (1, 1, 'graded', 'c:hw');
    insert into written_answers (id, attempt_key, student_id, lesson_id, question_id, max_marks) values (1, 'c:one', 1, 1, 'q1', 5);
    insert into written_photos values (1, 1, 'drive-file-1', 'img-1');
    insert into watch_progress (student_id, lesson_id, pct) values (1, 1, 80);
    insert into lesson_attendance (student_id, lesson_id, mode) values (2, 1, 'center');
    insert into parent_notifications (student_id, kind, ref) values (1, 'quiz', '${G1}/lesson-a');
    insert into monthly_reviews (student_id, month, status) values (1, '2026-11', 'sent');
    insert into requirement_checks (student_id, req_key, month, met) values (1, 'custom_book', '2026-11', true);
    insert into quiz_access (student_id, lesson_id, source) values (2, 1, 'manual');
    insert into sessions (token_hash, student_id) values ('h1', 1);`);
  for (const x of ["students", "lessons", "groups", "month_plans", "written_answers"]) await t.run(`select setval(pg_get_serial_sequence('${x}', 'id'), 100)`);
});
after(() => t.close());

test("the schema covers every table of the converter", async () => {
  const { TABLES } = require("../import/convert");
  const have = (await t.all("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).map(r => r.table_name);
  for (const name of TABLES) assert.ok(have.includes(name), name);
  // filled by the server or by hand, not from a tab
  assert.deepEqual(have.filter(h => !TABLES.includes(h)).sort(), ["app_settings", "reset_requests", "service_tokens", "subjects"]);
});

test("two spellings of one phone are one person", () => inside(t, async () => {
  await refused("insert into students (phone) values ('01000000001')", /students_phone_key/);
  await refused("insert into students (phone) values ('201000000001')", /students_phone_key/);
  await refused("insert into students (phone) values ('12345')", /check constraint/);
}));

test("a phone change follows through to every table", () => inside(t, async () => {
  const about = `select (select count(*) from entitlements e where e.student_id = s.id) + (select count(*) from payments x where x.student_id = s.id)
      + (select count(*) from quiz_results x where x.student_id = s.id) + (select count(*) from submissions x where x.student_id = s.id)
      + (select count(*) from written_answers x where x.student_id = s.id) + (select count(*) from watch_progress x where x.student_id = s.id)
      + (select count(*) from group_members x where x.student_id = s.id) + (select count(*) from parent_notifications x where x.student_id = s.id)
      + (select count(*) from monthly_reviews x where x.student_id = s.id) + (select count(*) from requirement_checks x where x.student_id = s.id) as n
    from students s where s.phone = $1`;
  const n = Number(await t.one(about, ["01000000001"]));
  assert.equal(n, 12);
  await t.run("update students set phone = '01100000001' where id = 1");
  assert.equal(Number(await t.one(about, ["01100000001"])), n);
  assert.equal(await t.one(about, ["01000000001"]), undefined);
  // and no table keeps a phone of its own as the link to a student
  const phones = await t.all("select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public' and column_name like '%phone%' order by 1");
  assert.deepEqual(phones.map(r => r.c), ["pay_txns.from_phone", "reset_requests.phone", "student_edit_log.phone_new", "student_edit_log.phone_old",
    "students.parent_phone", "students.phone", "students.phone_key", "wa_outbox.student_phone"]);
}));

test("a phone cannot be changed to one that belongs to somebody else", () => inside(t, () =>
  refused("update students set phone = '01000000002' where id = 1", /students_phone_key/)));

test("renaming a lesson keeps access, results and the old address", () => inside(t, async () => {
  await t.run(`update lessons set path = '${G1}/new-name' where id = 1; insert into lesson_aliases values ('${G1}/lesson-a', 1)`);
  assert.equal((await t.all(ask.access, [1, `${G1}/new-name`, "2026-12-15"])).length, 1);
  assert.equal(await t.one(`select count(*)::int from quiz_results q join lessons l on l.id = q.lesson_id where l.path = '${G1}/new-name'`), 2);
}));

test("the same attempt sent twice is refused, a second attempt is not", () => inside(t, async () => {
  await refused("insert into quiz_results (student_id, lesson_id, attempt_key) values (1, 1, 'c:one')", /attempt_key/);
  await refused("insert into submissions (student_id, lesson_id, attempt_key) values (1, 1, 'c:hw')", /attempt_key/);
  await t.run("insert into quiz_results (student_id, lesson_id, attempt_key) values (1, 1, 'c:three')");
}));

test("one centre mark per student, lesson and day", () => inside(t, async () => {
  const add = "insert into quiz_results (student_id, lesson_id, taken_on, source, score) values (2, 1, '2026-12-03', 'centre', 9)";
  await t.run(add);
  await refused(add, /one_centre/);
}));

test("one waiting payment per student and thing bought", () => inside(t, async () => {
  const add = (id, st) => `insert into payments (id, student_id, scope, status) values ('${id}', 2, '${G1}#ch4', '${st}')`;
  await t.run(add("p10", "pending"));
  await refused(add("p11", "pending"), /payments_one_pending/);
  await t.run(add("p12", "rejected"));
  await refused(`insert into payments (id, student_id, scope, status) values ('p13', 2, '${G1}#ch4', 'maybe')`, /status_check/);
  await refused(`insert into payments (id, student_id, scope, lesson_id, status) values ('p13', 2, '${G1}#ch4', 1, 'free')`, /check constraint/);
}));

test("one payment message settles one payment", () => inside(t, async () => {
  await t.run("insert into pay_txns (txn_id, status, payment_id) values ('111', 'used', 'p1')");
  await refused("insert into pay_txns (txn_id, status) values ('111', 'unused')", /pay_txns_pkey/);
  await refused("insert into pay_txns (txn_id, status, payment_id) values ('222', 'used', 'p1')", /one_per_payment/);
}));

test("one grant per student and thing; a centre visit may add its own", () => inside(t, async () => {
  const add = src => `insert into entitlements (student_id, lesson_id, source) values (2, 1, '${src}')`;
  await t.run(add("manual"));
  await refused(add("group"), /entitlements_one/);
  await t.run(add("attendance"));
  await refused(add("attendance"), /entitlements_one/);
}));

test("a group's name is the same name whatever the spaces and capitals", () => inside(t, async () => {
  await refused("insert into groups (name) values (' sunday group ')", /name_key/);
}));

test("a student is in one group per teacher", () => inside(t, async () => {
  await t.run("insert into groups (id, name) values (3, 'Friday Group')");
  await refused("insert into group_members (group_id, student_id) values (3, 1)", /student_id_teacher_key/);
  await refused("insert into group_members (group_id, teacher_key, student_id) values (3, 9, 2)", /foreign key/);   // a wrong copy of the teacher
}));

test("giving a group to a teacher moves its members with it", () => inside(t, async () => {
  await t.run("delete from group_members where group_id = 2; update groups set teacher_id = 9 where id = 1");
  assert.equal(await t.one("select count(*)::int from group_members where teacher_key = 9"), 2);
}));

test("deleting a group removes what hangs on it and leaves its students their access and marks", () => inside(t, async () => {
  await t.run("insert into entitlements (student_id, lesson_id, source, source_note) values (2, 1, 'group', 'Sunday Group'); delete from groups where id = 1");
  for (const x of ["group_members", "group_lessons", "group_grants", "group_requirements", "month_plans", "followup_done", "followup_notifications"]) {
    assert.equal(await t.one(`select count(*)::int from ${x} where ${x === "month_plans" ? "true" : "group_id = 1"}`), 0, x);
  }
  assert.equal(await t.one("select count(*)::int from month_plan_lessons"), 0);
  assert.equal(await t.one("select count(*)::int from entitlements where source = 'group'"), 1);
  assert.equal(await t.one("select count(*)::int from quiz_results"), 2);
}));

test("a person with marks or payments cannot be deleted by accident", () => inside(t, () => refused("delete from students where id = 1", /foreign key/)));

test("marks: never more than the question is worth, but a quiz may go above its total", () => inside(t, async () => {
  await refused("update written_answers set awarded = 6 where id = 1", /check constraint/);
  await t.run("update written_answers set awarded = 4.5 where id = 1");
  await refused("insert into written_answers (attempt_key, student_id, lesson_id, question_id) values ('c:one', 1, 1, 'q1')", /attempt_key_question_id/);
}));

test("a photo may arrive before its attempt", () => inside(t, () =>
  t.run("insert into written_answers (attempt_key, student_id, lesson_id, question_id) values ('c:not-sent-yet', 2, 1, 'q1')")));

test("one month plan for everybody, one per group", () => inside(t, async () => {
  await t.run("insert into month_plans (month) values ('2026-12')");
  await refused("insert into month_plans (month) values ('2026-12')", /month_plans/);
  await refused("insert into month_plans (month) values ('2026-13')", /check constraint/);
}));

test("a WhatsApp message is not queued twice, a failed one may be tried again", () => inside(t, async () => {
  const add = (id, st) => `insert into wa_outbox (id, mode, send_to, text, status, dedupe_key) values ('${id}', 'live', '0100', 'hello', '${st}', 'k')`;
  await t.run(add("a", "failed"));
  await t.run(add("b", "sent"));
  await refused(add("c", "queued"), /wa_outbox_once/);
}));

test("attendance: one row per student and lecture, one open request, ids keep their leading zeros", () => inside(t, async () => {
  await t.run(`insert into att_students (id) values ('0600925'), ('600925');
    insert into att_sessions (id, start_at, close_at, status) values ('S1', now(), now(), 'open');
    insert into att_checkins (id, session_id, student_id, at, status, flags) values ('c1', 'S1', '0600925', now(), 'review', '{GEO_FAR,NEW_DEVICE}');
    insert into att_requests (id, student_id, new_device_id, new_secret_hash, status) values ('r1', '0600925', 'D-1', 'h', 'pending')`);
  await refused("insert into att_checkins (id, session_id, student_id, at, status) values ('c2', 'S1', '0600925', now(), 'ok')", /session_id_student_id/);
  await refused("insert into att_requests (id, student_id, new_device_id, new_secret_hash, status) values ('r2', '0600925', 'D-2', 'h2', 'pending')", /one_pending/);
  // a refused attempt may carry an id nobody registered
  await t.run("insert into att_checkins (id, session_id, student_id, at, status) values ('c3', 'S1', '7777777', now(), 'blocked')");
}));

// ---- the questions

const opens = async (student, lesson, today = "2026-12-15") => (await t.all(ask.access, [student, lesson, today])).length > 0;

test("access: a chapter opens its lessons only, until the end of the last day", async () => {
  assert.equal(await opens(1, `${G1}/lesson-a`), true);
  assert.equal(await opens(1, `${G1}/lesson-b`), false);
  assert.equal(await opens(1, `${G1}/lesson-a`, "2026-12-31"), true);
  assert.equal(await opens(1, `${G1}/lesson-a`, "2027-01-01"), false);
});

test("access: a package opens what is in it; one lesson, a folder and * work; other subjects stay closed", () => inside(t, async () => {
  assert.equal(await opens(3, `${MATH}/unit-1`), true);
  assert.equal(await opens(3, `${G1}/lesson-a`), false);
  assert.equal(await opens(2, `${G1}/lesson-b`), false);
  await t.run(`insert into entitlements (student_id, lesson_id, scope, source) values (2, 2, null, 'manual')`);
  assert.equal(await opens(2, `${G1}/lesson-b`), true);
  await t.run(`insert into entitlements (student_id, scope, source) values (2, '${MATH}/*', 'manual')`);
  assert.equal(await opens(2, `${MATH}/unit-1`), true);
  assert.equal(await opens(2, `${G1}/lesson-a`), false);
  await t.run(`insert into entitlements (student_id, scope, source) values (2, '*', 'manual')`);
  assert.equal(await opens(2, `${G1}/lesson-a`), true);
}));

test("access: a payment that was taken back closes what it opened", () => inside(t, async () => {
  await t.run("update payments set status = 'revoked' where id = 'p1'");
  assert.equal(await opens(1, `${G1}/lesson-a`), false);
}));

test("a lesson nobody set is open, but closed when a teacher has the subject", async () => {
  assert.equal(await t.one(ask.locked, [`${G1}/lesson-a`]), true);
  assert.equal(await t.one(ask.locked, [`${G1}/lesson-b`]), false);
  assert.equal(await t.one(ask.locked, [`${MATH}/unit-1`]), true);
});

test("a teacher's own students: his group, and who has something in his subject", async () => {
  assert.deepEqual((await t.all(ask.teacherStudents, [9])).map(r => Number(r.id)), [1, 3]);
});

test("follow-up of a group: attendance, watching, best quiz, homework, parent told", async () => {
  const [one, two] = await t.all(ask.groupFollowup, [1]);
  assert.deepEqual([one.mode, Number(one.watched), Number(one.score), one.homework, one.parent_told], [null, 80, 21, true, true]);
  assert.deepEqual([two.mode, Number(two.watched), two.score, two.homework, two.parent_told], ["center", 0, null, false, false]);
});

test("revenue: by the Cairo month, unpriced counted apart", async () => {
  // p1 was decided at 23:30 Cairo time on 30 November
  assert.deepEqual((await t.all(ask.revenue, ["2026-11"])).map(r => [r.subject, r.sales, Number(r.amount), r.unpriced]), [["programming", 1, 250, 0]]);
  assert.deepEqual((await t.all(ask.revenue, ["2026-12"])).map(r => [r.subject, r.sales, Number(r.amount), r.unpriced]), [["math", 1, 400, 0], ["programming", 1, 0, 1]]);
});
