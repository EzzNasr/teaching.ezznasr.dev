// The converter from old tabs to the new tables, fed with invented exports: clean ones, dirty ones and broken ones.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const c = require("../import/clean");
const { parseCsv, toTab } = require("../import/read");
const { convert, toSql } = require("../import/convert");
const { main } = require("../import/run");
const { newDb } = require("./_db");
const ask = require("../questions");

const G1 = "programming/baccalaureate/grade-1-secondary", G2 = "programming/baccalaureate/grade-2-secondary";
const OLD = `${G2}/lesson-2-how-ai-works`, NEW = `${G2}/chapter-1-lesson-2-how-ai-works`;
const aliases = { _comment: "x", [OLD]: NEW, "lesson-2-how-ai-works": NEW };
const lessons = [`${G1}/functions`, `${G2}/functions`, `${G1}/loops`, NEW];

const tabs = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toTab(typeof v === "string" ? parseCsv(v) : v)]));
const go = (o, options = {}) => convert(tabs(o), { aliases, lessons, ...options });
const why = (out, tab, how) => out.report.rows.filter(r => r.tab === tab && r.how === how).map(r => `${r.row}: ${r.reason}`);
const STUDENTS = [["phone", "password_hash", "display_name", "year", "role", "teacher_scope", "assistant_of", "is_admin", "session_token"],
  ["1000000001", "h1", "Student One", "Senior 1", "", "", "", "", "token-1"],
  ["01000000002", "h2", "Student Two", "Senior 2"],
  ["01000000009", "h9", "Teacher Nine", "", "teacher", "math, english"],
  ["01000000008", "h8", "Helper", "", "assistant", "", "1000000009"]];

// ---- single cells

test("phones: lost zero, country code, Arabic digits, signs", () => {
  for (const x of ["1000000001", 1000000001, "01000000001", "+20 100 000 0001", "00201000000001", "٠١٠٠٠٠٠٠٠٠١", "'01000000001", "1000000001.0"]) assert.equal(c.phone(x), "01000000001", String(x));
  assert.equal(c.phone(""), null);
  assert.equal(c.phone("+971500000001"), "971500000001");
  for (const x of ["1.0E+09", "12345", "no phone"]) assert.throws(() => c.phone(x), c.Bad, x);
});

test("dates: every form in the tabs becomes the right moment, summer and winter", () => {
  const iso = (v, first) => new Date(c.when(v, first).ms).toISOString();
  assert.equal(iso("2026-12-01 18:30:00"), "2026-12-01T16:30:00.000Z");
  assert.equal(iso("2026-07-01 18:30:00"), "2026-07-01T15:30:00.000Z");
  assert.equal(iso("2026-07-01T18:30:00+03:00"), "2026-07-01T15:30:00.000Z");
  assert.equal(iso("2026-12-01T16:30:00.000Z"), "2026-12-01T16:30:00.000Z");
  assert.equal(iso("31/12/2026 6:05 PM"), "2026-12-31T16:05:00.000Z");
  assert.equal(iso("12/31/2026"), "2026-12-30T22:00:00.000Z");
  assert.equal(iso("1/2/2026", true), "2026-01-31T22:00:00.000Z");
  assert.equal(iso("1/2/2026", false), "2026-01-01T22:00:00.000Z");
  assert.equal(iso("1796142600000"), new Date(1796142600000).toISOString());
  assert.equal(iso("46357.75"), "2026-12-01T16:00:00.000Z");
  assert.equal(iso("Tue Dec 01 2026 18:30:00 GMT+0200 (Eastern European Standard Time)"), "2026-12-01T16:30:00.000Z");
  assert.equal(c.when("2026-12-31T23:30:00Z").day, "2027-01-01");          // the day in Cairo
  for (const x of ["1/2/2026", "2026-02-30", "soon", "2026-12-01 25:00"]) assert.throws(() => c.when(x), c.Bad, x);
});

test("the hour that happens twice, and the one that does not exist, still give one moment", () => {
  // Cairo 2026: clocks go back at the end of 29 October and forward at the start of 24 April
  assert.equal(new Date(c.when("2026-10-29 23:30:00").ms).toISOString(), "2026-10-29T20:30:00.000Z");
  assert.ok(Number.isFinite(c.when("2026-04-24 00:30:00").ms));
});

test("TRUE and FALSE as text; anything else is not guessed", () => {
  assert.deepEqual(["TRUE", true, "false", "0", "", "Yes"].map(c.bool), [true, true, false, false, null, true]);
  assert.throws(() => c.bool("maybe"), c.Bad);
});

test("CSV: quotes, commas and line breaks inside a cell, a cut-off file", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""\nz",2\r\n'), [["a", "b"], ['x, "y"\nz', "2"]]);
  assert.throws(() => parseCsv('a,b\n"cut'), /cut off/);
});

// ---- rows

test("every row is placed, merged, left out or rejected, and the report says which", () => {
  const out = go({ Students: [...STUDENTS, ["phone", "password_hash", "display_name", "year", "role", "teacher_scope", "assistant_of", "is_admin", "session_token"], [], ["+201000000001", "other", "Again"], ["123", "h", "Short"], ["01000000007", "h", "Odd", "", "boss"]] });
  assert.deepEqual(out.report.tabs.Students, { rows: 9, placed: 4, merged: 1, skipped: 2, rejected: 2, notes: 0, phones_repaired: 1 });
  assert.deepEqual(why(out, "Students", "rejected"), ['9: "123" is not a phone number', '10: role: "boss" is not one of student, assistant, teacher']);
  assert.match(why(out, "Students", "merged")[0], /^8: the same phone/);
  const helper = out.tables.students.find(s => s.display_name === "Helper"), teacher = out.tables.students.find(s => s.role === "teacher");
  assert.equal(helper.assistant_of, teacher.id);
  assert.equal(out.tables.students[0].password_hash, "h1");              // the first row is the one that signs in today
  assert.ok(!JSON.stringify(out.tables.sessions).includes("token-1"));   // a session is kept as a hash
});

test("an assistant whose teacher is missing loses his rights instead of becoming the owner's assistant", () => {
  const out = go({ Students: [STUDENTS[0], ["01000000008", "h8", "Helper", "", "assistant", "", "01099999999"]] });
  assert.equal(out.tables.students[0].role, "student");
  assert.match(why(out, "Students", "note")[0], /made a plain student/);
});

test("a header twice in the first row: the second column fills the gaps of the first", () => {
  const out = go({ Lessons: [["lesson", "locked", "locked", "updated_at"], [`${G1}/loops`, "", "FALSE", ""], [`${G1}/functions`, "TRUE", "FALSE", ""]] });
  assert.deepEqual(out.tables.lessons.map(l => l.locked), [false, true]);
});

test("a lock that cannot be read stays locked", () => {
  const out = go({ Lessons: "lesson,locked\n" + `${G1}/loops,\n${G1}/functions,perhaps\n` });
  assert.deepEqual(out.tables.lessons.map(l => l.locked), [true, true]);
});

test("unknown tabs and columns are named, not dropped in silence", () => {
  const out = go({ Lessons: `lesson,locked,colour\n${G1}/loops,TRUE,red\n`, "Copy of Payments": "a\n1\n" });
  assert.deepEqual(out.report.unknown_tabs, ["Copy of Payments"]);
  assert.deepEqual(out.report.unused_columns, [{ tab: "Lessons", column: "colour" }]);
  assert.ok(out.report.missing_tabs.includes("Students"));
});

test("renamed lessons arrive under their new address, the old one is remembered", () => {
  const out = go({ Lessons: `lesson,locked\n${OLD},TRUE\n${NEW},FALSE\n`, Entitlements: `phone,scope,expires_at,granted_at,source\n1000000001,${OLD},,,manual\n` });
  assert.equal(out.tables.lessons.length, 1);
  assert.equal(out.tables.lessons[0].path, NEW);
  assert.equal(out.report.tabs.Lessons.merged, 1);
  assert.equal(out.tables.entitlements[0].lesson_id, out.tables.lessons[0].id);
  assert.deepEqual(out.tables.lesson_aliases.map(a => a.old_path), [OLD, "lesson-2-how-ai-works"]);
});

test("an end date nobody can read never becomes 'for ever'", () => {
  const out = go({ Entitlements: `phone,scope,expires_at,granted_at,source\n01000000001,${G1}/loops,next week,,manual\n01000000002,${G1}/loops,3/4/2026,,manual\n` });
  assert.equal(out.tables.entitlements.length, 0);
  assert.equal(out.report.tabs.Entitlements.rejected, 2);
  assert.equal(out.tables.students.length, 0);                            // a rejected row leaves no half-made person behind
});

test("two grants for the same thing: the longer one that works is kept; a centre visit stays apart", () => {
  const out = go({
    Payments: `payment_id,phone,scope,status\np1,01000000001,${G1}/loops,revoked\n`,
    Entitlements: `phone,scope,expires_at,source\n01000000001,${G1}/loops,,payment:p1\n1000000001,${G1}/loops,2026-12-31,manual\n01000000001,${G1}/loops,2026-12-05,attendance\n01000000001,${G1}/loops,2026-12-01,group:A\n`
  });
  assert.deepEqual(out.tables.entitlements.map(e => [e.source, e.expires_on]), [["manual", "2026-12-31"], ["attendance", "2026-12-05"]]);
  assert.equal(out.report.tabs.Entitlements.merged, 2);
});

test("a grant whose payment is not there keeps working and is noted", () => {
  const out = go({ Entitlements: `phone,scope,expires_at,source\n01000000001,${G1}#ch3,,payment:p404\n` });
  assert.deepEqual([out.tables.entitlements[0].payment_id, out.tables.entitlements[0].source_note], [null, "p404"]);
  assert.match(why(out, "Entitlements", "note")[0], /p404 is not in the list/);
});

test("payments: the price in a subscription's note becomes the amount; a doubled number is for a person to decide", () => {
  const out = go({ Payments: "payment_id,phone,scope,note,status,amount\n" +
    `p1,01000000001,${G1}#ch3,Senior 1 Programming · Chapter 3 · 250 EGP,approved,\np2,01000000001,${G1}/loops,paid 50 EGP,approved,\np3,01000000002,${G1}/loops,,approved,50 EGP\n` +
    `p3,01000000002,${G1}/loops,,approved,50 EGP\np3,01000000001,${G1}/loops,,approved,50\np4,01000000001,${G1}#ch4,,pending,\np5,01000000001,${G1}#ch4,,pending,\n` });
  assert.deepEqual(out.tables.payments.map(p => p.amount), [250, null, 50, null]);
  assert.deepEqual([out.report.tabs.Payments.merged, out.report.tabs.Payments.rejected], [1, 2]);
  assert.deepEqual([out.report.totals.revenue_approved, out.report.totals.payments_unpriced], [300, 1]);
});

test("a row rejected late does not block the good row after it", () => {
  const out = go({ PayTxns: "txn_id,status,wallet\n000123,unused,bank\n123,unused,vf\n" });
  assert.deepEqual([out.report.tabs.PayTxns.rejected, out.report.tabs.PayTxns.placed], [1, 1]);
  assert.equal(out.tables.pay_txns[0].txn_id, "123");
});

test("groups: spellings meet, a doubled member is merged, two groups of one teacher are reported, an empty group is left behind", () => {
  const out = go({
    Students: STUDENTS,
    Groups: "group,phone,name,added_at\nSunday A,1000000001,One,\nsunday  a,01000000001,One,\nMath,01000000001,One,\nFriday,01000000001,One,\nSunday A,01055555555,New Face,\n",
    GroupOwners: "group,owner_id,created_at\nMATH,1000000009,\nGone,01000000009,\n",
    GroupSettings: `group_key,group,weekday,time,current_lesson,review_lessons,hw_lessons,quiz_lessons\nsunday a,Sunday A,0,1899-12-30 16:30:00,${G1}/loops,"[""${G1}/loops"",""${OLD}""]",[],\ngone,Gone,1,,,,,\n`,
    NotifySettings: "group_key,enabled,hour,snooze_until\nsunday a,TRUE,9,\nsunday a,FALSE,18,2026-12-31\n"
  });
  assert.deepEqual(out.tables.groups.map(g => g.name).sort(), ["Friday", "Math", "Sunday A"]);
  const sun = out.tables.groups.find(g => g.name === "Sunday A");
  assert.deepEqual([sun.weekday, sun.session_time, sun.hw_own_list, sun.quiz_own_list, sun.notify_enabled, sun.notify_hour, sun.snooze_until], [0, "16:30", true, false, false, 18, "2026-12-31"]);
  assert.equal(out.tables.group_lessons.length, 2);
  assert.equal(out.report.tabs.Groups.merged, 1);
  assert.match(why(out, "Groups", "rejected")[0], /^5: already in "Sunday A"/);
  assert.match(why(out, "GroupSettings", "skipped")[0], /no members any more/);
  assert.deepEqual(out.tables.students.filter(s => !s.password_hash).map(s => s.display_name), ["New Face"]);
});

test("results: a repeat is merged, another mark for the same attempt is reported, an unclear lesson is not guessed", () => {
  const out = go({ Students: STUDENTS, QuizResults: "student_id,name,subject,lesson,start_time,date,score,total,questions_json,dedupe_key,lesson_path,source\n" +
    `1000000001,One,programming,functions,2026-12-01 18:00:00,2026-12-01,9,10,[],c:1,,\n` +            // two grades have it: the student's year decides
    `01000000001,One,programming,functions,2026-12-01 18:00:00,2026-12-01,9,10,[],c:1,,\n` +
    `01000000001,One,programming,functions,2026-12-01 18:00:00,2026-12-01,7,10,[],c:1,,\n` +
    `01000000001,One,programming,functions,2026-12-01T16:00:00Z,2026-12-01,9,10,[],,,\n` +              // an old row without a key
    `01066666666,Six,programming,functions,2026-12-01 18:00:00,2026-12-01,9,10,"{cut",c:2,,\n` +         // no year known
    `01000000002,Two,programming,,,2026-12-02,21,20,,centre:1000000002|${OLD}|2026-12-02,,centre\n` });
  assert.deepEqual([out.report.tabs.QuizResults.placed, out.report.tabs.QuizResults.merged, out.report.tabs.QuizResults.rejected], [3, 2, 1]);
  const at = id => (out.tables.lessons.find(l => l.id === id) || {}).path;
  assert.deepEqual(out.tables.quiz_results.map(q => at(q.lesson_id)), [`${G1}/functions`, undefined, NEW]);
  assert.deepEqual(why(out, "QuizResults", "note"), ['6: lesson: which lesson "functions" is cannot be told: kept with its short name only', "6: questions_json: damaged JSON, left empty"]);
});

test("without the site's lesson list no short name is resolved", () => {
  const out = go({ Students: STUDENTS, QuizResults: "student_id,subject,lesson,score,total\n01000000001,programming,loops,1,2\n" }, { lessons: null });
  assert.equal(out.tables.quiz_results[0].lesson_id, null);
});

test("homework cut short in the sheet is on the list of texts to fetch from Drive", () => {
  const out = go({ Submissions: `student_id,lesson,submission_type,text,text_truncated,dedupe_key,lesson_path\n01000000001,loops,text,long...,TRUE,c:9,${G1}/loops\n` });
  assert.equal(out.tables.submissions[0].text_truncated, true);
  assert.match(why(out, "Submissions", "note")[0], /full text is in the Drive folder/);
});

test("months turned into dates by the spreadsheet, and an unread tick", () => {
  const out = go({ RequirementChecks: "student_key,req_key,month,met\n1000000001,custom_book,2026-11,TRUE\n1000000001,custom_book,2026-12-01,\n1000000001,custom_book,winter,TRUE\n" });
  assert.deepEqual(out.tables.requirement_checks.map(x => [x.month, x.met]), [["2026-11", true], ["2026-12", null]]);
  assert.equal(out.report.tabs.RequirementChecks.rejected, 1);
});

test("open password resets stay behind, a waiting WhatsApp message is reported so it is not sent twice", () => {
  const out = go({ ResetRequests: "id,code,phone,status\nx,123456,01000000001,sent\n",
    WaOutbox: "id,mode,to,text,status,teacher_id,not_after\nWA-1,live,01000000001,hello,queued,owner,1796142600000\nWA-2,live,01000000001,hello,sent,owner,1796142600000\n" });
  assert.equal(out.report.tabs.ResetRequests.skipped, 1);
  assert.match(why(out, "WaOutbox", "rejected")[0], /sent twice/);
  assert.equal(out.tables.wa_outbox.length, 1);
});

test("attendance: ids keep their zeros, test data stays behind, a check-in without its lecture is reported", () => {
  const out = go({
    AttUsers: "user_id,name,pw_hash,status\nU-0000000A,Doctor A,h,active\nU-0000000D,DEMO Doctor,h2,active\n",
    AttStudents: "student_id,name,device_id,status\n0600925,Zed,D-1,active\n99990001,Test,D-2,active\n",
    AttDevices: "device_id,student_id,secret_hash,fp_hash,bound_at,status\nD-1,0600925,s1,f,2026-12-01T08:00:00.000Z,revoked\nD-1,0600925,s1,f,2026-12-02T08:00:00.000Z,active\n",
    AttSessions: "session_id,course,room_id,start_utc,close_utc,status,owner_user_id,owner_name\nS1,Logic,,2026-12-01T08:00:00.000Z,2026-12-01T08:10:00.000Z,closed,,\nST,ATT-TEST,,2026-12-01T08:00:00.000Z,2026-12-01T08:10:00.000Z,closed,,\n",
    AttCheckins: "checkin_id,session_id,student_id,device_id,server_utc,flags,status,reviewed_by\nc1,S1,0600925,D-1,2026-12-01T08:01:00.000Z,SAME_DEVICE_TWO_IDS,blocked,\nc2,S1,0600925,D-1,2026-12-01T08:02:00.000Z,\"GEO_WEAK,NEW_DEVICE\",ok,\nc3,S9,0600925,D-1,2026-12-01T08:02:00.000Z,,ok,\n"
  });
  assert.deepEqual(out.tables.att_students.map(s => s.id), ["0600925"]);
  assert.deepEqual(out.tables.att_users.map(u => u.name), ["Doctor A"]);
  assert.equal(out.tables.att_devices[0].status, "active");
  assert.deepEqual(out.tables.att_checkins.map(x => [x.id, x.flags]), [["c2", "{GEO_WEAK,NEW_DEVICE}"]]);
  assert.match(why(out, "AttCheckins", "rejected")[0], /S9 is not in AttSessions/);
  assert.equal(out.tables.att_sessions[0].owner_id, "ADMIN");
});

// ---- all of it, into a real database

const EVERYTHING = {
  Students: STUDENTS, Lessons: `lesson,locked,updated_at\n${G1}/loops,TRUE,2026-11-01 10:00:00\n${OLD},FALSE,\n`, Quizzes: `lesson,locked,updated_at\n${G1}/loops,FALSE,\n`,
  LessonTags: `lesson,chapter,term,updated_at\n${G1}/loops,3,1,\n`, LessonRequirements: `lesson,quiz_required,homework_required,due_override,updated_at\n${G1}/loops,FALSE,TRUE,2026-12-20,\n`,
  QuizContent: [["lesson", "content_json", "updated_at"], [`${G1}/loops`, '{"b":1, "a":"it\'s \\\\ fine \u0645"}', ""]],
  Videos: `lesson,slot,embed_url,locked,updated_at,title\n${G1}/loops,lesson,https://video.example/1,TRUE,,Part 1\n${G1}/loops,lesson-2,https://video.example/2,FALSE,,\n`,
  Attachments: [["lesson", "items_json", "updated_at", "updated_by"], [`${G1}/loops`, JSON.stringify([{ title: "Sheet", drive_file_id: "invented-id-1", type: "pdf", section: "quiz" }]), "", "owner"]],
  WrittenModels: `lesson,question_id,max_marks,model_answer,prompt,updated_at\n${G1}/loops,q1,5,because,why,\n`,
  Packages: [["id", "package", "name", "grade", "price", "lessons", "pay_info", "state"], [1, 1, "Old", G1, 200, JSON.stringify([`${G1}/loops`]), "", "replaced"], [2, 1, "New", G1, 250, JSON.stringify([`${G1}#ch3`]), "", "on"]],
  SubCards: `grade,key,name,price,pay_info,state\n${G1},ch3,,275,,on\n`,
  Payments: `payment_id,phone,name,scope,reference,note,status,created_at,decided_at,pay_txn_id,pay_method,amount\np1,1000000001,One,${G1}#p1,,,approved,2026-12-01 10:00:00,2026-12-01 11:00:00,0055,vf,200\n`,
  PayTxns: "txn_id,source,wallet,direction,amount,balance_after,chain,received_at,logged_at,status,payment_id,note,raw_text\n0055,phone,vf,in,200,900,ok,1/12 10:01,2026-12-01 10:01:00,used,p1,,you got 200\n",
  Entitlements: `phone,scope,expires_at,granted_at,source\n1000000001,${G1}#p1,2026-12-31,2026-12-01 11:00:00,payment:p1\n`, ExamStarts: `student_id,lesson,attempt_id,started_at,minutes,started_ms,submitted_at,late_min\n1000000001,${G1},exam-attempt-1,2026-12-01 12:00:00,120,1796119200000,2026-12-01 13:40:00,\n`, QuizAccess: `phone,lesson,expires_at,granted_at,source\n1000000001,${G1}/loops,,,attendance\n`,
  Groups: "group,phone,name,added_at\nSunday,1000000001,One,2026-11-01 10:00:00\nMath,01000000002,Two,\n", GroupOwners: "group,owner_id,created_at\nMath,01000000009,2026-11-01 10:00:00\n",
  GroupSettings: `group_key,group,weekday,time,review_lessons\nsunday,Sunday,0,16:30,"[""${G1}/loops""]"\n`, GroupGrants: `group_key,group,kind,target,expires_at,granted_at\nsunday,Sunday,access,${G1}#ch3,,\n`,
  NotifySettings: "group_key,enabled,hour,snooze_until\nsunday,TRUE,17,\n", FollowupTemplates: "key,body,updated_at\nwatch,Please watch,\nwatch:1000000009,My own text,\n",
  Attendance: `lesson,phone,mode,marked_at\n${G1}/loops,1000000001,center,2026-12-06 16:30:00\n`, WatchProgress: `phone,lesson,pct,duration_s,first_at,updated_at,parts\n1000000001,${G1}/loops,40,600,,,\n01000000001,${G1}/loops,85.5,600,,,"{""v1"":[85.5,600]}"\n`,
  ParentNotifications: `student,kind,ref,sent_at,by,note\n1000000001,quiz,${OLD},2026-12-02 12:00:00,token,\n`, MonthlyReviews: 'student,month,status,sent_at,note,requirements_json\n1000000001,2026-11,sent,,,"{""quiz"":true}"\n',
  TeacherTelegram: "teacher_id,chat_id,linked_at\n01000000009,111,\n01000000009,222,\n", StudentEditLog: "ts,actor_kind,actor_id,student_old,student_new,field,old_value,new_value\n2026-12-01 10:00:00,owner,,01000000001,01000000001,name,Uno,One\n",
  QuizResults: `student_id,name,subject,lesson,quiz_title,date,start_time,end_time,score,total,questions_json,dedupe_key,lesson_path\n1000000001,One,programming,loops,Loops,2026-12-02,2026-12-02 17:00:00,2026-12-02 17:10:00,21,20,"[{""q"":""a""}]",c:1,${G1}/loops\n`,
  Submissions: `student_id,name,subject,lesson,submission_type,text,text_truncated,date,submitted_time,score,total,answers_json,dedupe_key,lesson_path\n1000000001,One,programming,loops,graded,,FALSE,2026-12-02,2026-12-02 18:00:00,4,5,[],c:2,${G1}/loops\n`,
  WrittenAnswers: `submission_id,student_id,lesson,question_id,drive_file_id,awarded,max,note,graded_at,kind,graded_by,uploaded_at,image_ids\nc:1,1000000001,${G1}/loops,q1,"file-a,file-b",3.5,5,good,,,owner,,"i1,i2"\n`,
  AuditLog: "at,who,action,target,before,after\n2026-12-01T10:00:00+02:00,token,set_lock,loops,,TRUE\n", Requirements: "key,label_ar,label_en,kind,scope,enabled,in_monthly_report,weight,rule_json,sort,edited\ncustom_book,,Book,manual,per_month,TRUE,TRUE,2,,10,TRUE\n",
  GroupRequirements: "group_key,req_key,mode,in_monthly_report,rule_json\nsunday,quiz,off,,\nsunday,watch,inherit,,\n", RequirementChecks: "student_key,req_key,month,met,note\n1000000001,custom_book,2026-11,TRUE,\n",
  MonthLessons: `month,group_key,lessons_json\n2026-11,*,"[{""lesson"":""${G1}/loops"",""homework"":false,""quiz"":true}]"\n2026-11,sunday,[]\n`,
  FollowupNotifications: "group_key,group,session_date,event,fired_at,count\nsunday,Sunday,2026-12-06,hw,2026-12-05 16:00:00,3\n", FollowupDone: "group_key,kind,session_date,marked_at,by\nsunday,hw,2026-12-06,2026-12-05 17:00:00,telegram\n",
  WaOutbox: "id,created_at,mode,group_key,group,event,student_key,student_phone,student_name,to,text,log_items,status,attempts,teacher_id,session,dedupe_key\nWA-1,2026-12-01 10:00:00,live,sunday,Sunday,parents_hw,1000000001,01000000001,One,01000000077,Hello,[],sent,1,1000000009,main,k1\n",
  WaInbox: "id,received_at,session,chat,is_group,sender,msg_at,text,wa_msg_id,calendar_state\nIN-1,2026-12-01 10:00:00,main,c,yes,s,2026-12-01 09:59:00,hi,m1,added\n",
  AttUsers: "user_id,name,pw_hash,status\nU-0000000A,Doctor A,h,active\n", AttStudents: "student_id,name,device_id,created_at,status\n0600925,Zed,D-1,2026-12-01T08:00:00.000Z,active\n",
  AttDevices: "device_id,student_id,secret_hash,fp_hash,bound_at,status\nD-1,0600925,s1,f,2026-12-01T08:00:00.000Z,active\n", AttRooms: "room_id,name,lat,lng,samples,calibrated_at,owner_user_id\nRM-1,Hall 1,30.1,31.2,5,,U-0000000A\n",
  AttSessions: "session_id,course,room_id,start_utc,close_utc,status,hall_lat,hall_lng,owner_user_id\nS1,Logic,RM-1,2026-12-01T08:00:00.000Z,2026-12-01T08:10:00.000Z,closed,30.1,31.2,U-0000000A\n",
  AttRequests: "req_id,student_id,new_device_id,new_secret_hash,fp_match,status,session_id,owner_user_id\nR-1,0600925,D-2,s2,false,pending,S1,U-0000000A\n",
  AttCheckins: "checkin_id,session_id,student_id,device_id,server_utc,lat,lng,flags,status,review_status,reviewed_by\nc1,S1,0600925,D-1,2026-12-01T08:01:00.000Z,30.1,31.2,,ok,accepted,ADMIN\n",
  AttFlagLog: "ts_utc,session_id,student_id,code,detail\n2026-12-01T08:01:00.000Z,S1,0600925,GEO_FAR,x\n", ResetRequests: "id,status\nx,sent\n"
};

test("every tab, loaded into the real schema: counts match and the questions give the right answers", async () => {
  const { tables, report } = go(EVERYTHING);
  assert.deepEqual(report.rows.filter(r => r.how === "rejected"), []);
  assert.deepEqual([report.missing_tabs, report.unknown_tabs, report.unused_columns], [[], [], []]);
  for (const [name, rows] of Object.entries(tables)) assert.ok(rows.length, `${name} has no example here`);

  const t = await newDb();
  try {
    await t.run(toSql(tables));
    for (const [name, rows] of Object.entries(tables)) assert.equal(await t.one(`select count(*)::int from ${name}`), rows.length + (name === "att_users" ? 1 : 0), name);
    const one = tables.students[0].id;
    assert.equal((await t.all(ask.access, [one, `${G1}/loops`, "2026-12-31"])).length, 1);      // through the package version he bought
    assert.deepEqual((await t.all(ask.revenue, ["2026-12"])).map(r => [r.subject, Number(r.amount)]), [["programming", 200]]);
    const [row] = await t.all(ask.groupFollowup, [tables.groups.find(g => g.name === "Sunday").id]);
    assert.deepEqual([row.mode, Number(row.watched), Number(row.score), row.homework], ["center", 85.5, 21, true]);
    assert.deepEqual((await t.all(ask.teacherStudents, [tables.students[2].id])).map(r => r.display_name), ["Student Two"]);
    assert.equal(await t.one("select content::text from quiz_contents"), EVERYTHING.QuizContent[1][1]);        // letter for letter
    assert.equal(await t.one("select ref from parent_notifications"), NEW);
    assert.equal(await t.one("select chat_id from teacher_telegram"), "222");
    assert.equal(new Date(await t.one("select started_at from quiz_results")).toISOString(), "2026-12-02T15:00:00.000Z");
    await t.run("insert into students (phone) values ('01000000055')");                       // numbering goes on after the import
  } finally { await t.close(); }
});

test("a messy export still loads: what cannot be placed is in the report, not in the way", async () => {
  const messy = { ...EVERYTHING };
  for (const [name, v] of Object.entries(EVERYTHING)) {
    const rows = typeof v === "string" ? parseCsv(v) : v, junk = rows[0].map(() => "???");
    messy[name] = [...rows, rows[0], [], junk, rows[1], rows[1].map((x, i) => (i ? "" : x))];     // header again, blank, nonsense, a repeat, half a row
  }
  const { tables, report } = go(messy);
  for (const [name, k] of Object.entries(report.tabs)) {
    assert.equal(k.placed + k.merged + k.skipped + k.rejected, k.rows, name);
    assert.ok(k.skipped >= 2, name);
  }
  assert.ok(report.rows.filter(r => r.how === "rejected").length > 40);
  const t = await newDb();
  try { await t.run(toSql(tables)); } finally { await t.close(); }
});

test("the load is all or nothing: a row lost on the way stops it", async () => {
  const { tables } = go(EVERYTHING), t = await newDb();
  try {
    await assert.rejects(t.run(toSql(tables).replace("  if (select count(*) from students) <> 4", "  if (select count(*) from students) <> 5")), /students should have/);
    await t.run("rollback");
    assert.equal(await t.one("select count(*)::int from students"), 0);
  } finally { await t.close(); }
});

test("the command: writes the three files, says 1 when something needs a decision, refuses folders inside the repository", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "import-test-")), log = console.log, table = console.table, err = console.error;
  console.log = console.table = console.error = () => {};
  try {
    fs.mkdirSync(path.join(dir, "in"));
    fs.writeFileSync(path.join(dir, "in", "Students.csv"), "phone,password_hash,display_name\n1000000001,h,One\n12,h,Bad\n");
    fs.writeFileSync(path.join(dir, "in", "Lessons.json"), JSON.stringify([{ lesson: OLD, locked: true }]));
    assert.equal(main([path.join(dir, "in"), path.join(dir, "out")]), 1);
    assert.match(fs.readFileSync(path.join(dir, "out", "report.csv"), "utf8"), /Students,3,rejected/);
    assert.match(fs.readFileSync(path.join(dir, "out", "load.sql"), "utf8"), /chapter-1-lesson-2-how-ai-works/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "out", "summary.json"), "utf8")).new_tables.students, 1);
    assert.equal(main([path.join(dir, "in"), __dirname]), 2);
    assert.equal(main([]), 2);
  } finally { console.log = log; console.table = table; console.error = err; fs.rmSync(dir, { recursive: true }); }
});
