// WhatsApp phase B2 (FollowupTeacher.gs): a teacher queues their own students' quiz marks, through the REAL doPost
// (P4 permission gate + FollowupRouter + the outbox in FollowupWhatsApp.gs).
//  - who: the owner, or a teacher by dashboard session; never an assistant, a student, a desktop token or nobody
//  - a teacher sees only quizzes of their subjects and only their linked students' marks (latest attempt)
//  - teacher A can never read or queue for teacher B's students or quizzes: one foreign key refuses the whole request
//  - dry run renders the template ({name} {mark} {out_of} {percent} {quiz} {teacher} {date}); queue writes event quiz_marks,
//    teacher_id = the teacher, the parent's number built server side; TEST by default (WA_TEST_TO), even in live mode
//  - the row is sent only from the teacher's own number (wa_session); with none set it waits
//   node tests/test_fu2_teacher_marks.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent, colEnsure, S1PHONE, S2PHONE, TPHONE, TOKEN } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 500))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const NA = r => !!r && r.ok === false && r.error === 'Not authorized.';

const W = makeWorld();
const { api, post } = W;
['FollowupRouter.gs', 'FollowupWhatsApp.gs', 'FollowupTeacher.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), api.env.ctx, { filename: f }));
api.env.setNow('2026-11-07T12:00:00+02:00');   // inside the default 9-21 sending hours
const C = api.env.ctx;
const as = (who, p) => post(Object.assign({}, p, who));

// A second teacher (programming) who owns S2 through group G-OTHER.
const BPHONE = '01000000121';
const rb = post({ action: 'register_student', phone: BPHONE, password_hash: api.H('pw'), display_name: 'Ms Hoda', year: 'Senior 2', parent_phone: '' });
const B = { student_id: rb.student_id, session_token: rb.session_token };
const bRow = setStudent(api, BPHONE, { role: 'teacher', teacher_scope: 'programming' });
api.tab('GroupOwners').appendRow(['G-OTHER', api.tab('Students').get(bRow, colEnsure(api.tab('Students'), 'phone')), '2026-10-30']);

// Quiz results. S2 took only teacher B's quiz, so S2 is teacher B's student, not teacher A's (P4: taking a teacher's quiz links
// a student to that teacher).
const M1 = 'math/test-course/lesson-1', PR = 'programming/test-course/lesson-1';
const qr = C._quizResultsSheet();
const res = (phone, name, subject, lesson, title, date, start, score, total) =>
  qr.appendRow([phone, name, subject, lesson, title, date, start, '', score, total, '[]', 'k' + Math.random()]);
res(S1PHONE, 'Owned Student', 'math', M1, 'Quiz 1', '2026-11-01', '10:00', 3, 10);
res(S1PHONE, 'Owned Student', 'math', M1, 'Quiz 1', '2026-11-02', '10:00', 7, 10);   // latest attempt wins
res(S2PHONE, 'Foreign Student', 'programming', PR, 'Loops quiz', '2026-11-03', '10:00', 5, 10);
const QM = 'math|' + M1, QP = 'programming|' + PR;
const outbox = () => C.fu2_wa_rows_(C._dataSs().getSheetByName('WaOutbox'));
C.fu2_wa_setup();

// ---------------------------------------------------------------- who may call
const list = { action: 'admin_fu2_tq_quizzes' };
let r = as(W.T, list);
t('teacher A (session) lists quizzes', r.ok === true, J(r));
t('refused: scoped assistant', NA(as(W.A, list)));
t('refused: legacy assistant', as(W.L, list).ok === false);
t('refused: a student', as(W.S1, list).ok === false);
t('refused: the desktop teacher token', NA(post(Object.assign({ token: TOKEN }, list))));
t('refused: no credentials', post(list).ok === false);
t('the owner page action admin_fu2_wa_enqueue stays owner only', NA(as(W.T, { action: 'admin_fu2_wa_enqueue', event: 'quiz_marks', items: [] })));

// ---------------------------------------------------------------- what each teacher sees
t('teacher A: only the math quiz, 1 taker (not teacher B\'s student)', r.quizzes.length === 1 && r.quizzes[0].id === QM && r.quizzes[0].takers === 1 && r.quizzes[0].title === 'Quiz 1', J(r.quizzes));
t('teacher A: no WhatsApp number set yet', r.wa && r.wa.ready === false && r.wa.mode === 'off', J(r.wa));
const rB = as(B, list);
t('teacher B: only the programming quiz', rB.ok && rB.quizzes.length === 1 && rB.quizzes[0].id === QP, J(rB));
const rO = as(W.owner, list);
t('owner: both quizzes, every taker', rO.ok && rO.quizzes.length === 2 && rO.quizzes.find(q => q.id === QP).takers === 1, J(rO));
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: QM });
t('teacher A marks: one row, the latest attempt, no phone numbers', r.ok && r.rows.length === 1 && r.rows[0].mark === 7 && r.rows[0].out_of === 10 &&
  r.rows[0].percent === 70 && r.rows[0].has_parent === true && !J(r).includes('1234567890'), J(r));
t('teacher A cannot read teacher B\'s quiz', NA(as(W.T, { action: 'admin_fu2_tq_marks', quiz: QP })));
t('teacher B cannot read teacher A\'s quiz', NA(as(B, { action: 'admin_fu2_tq_marks', quiz: QM })));
t('an unknown quiz is refused', NA(as(W.T, { action: 'admin_fu2_tq_marks', quiz: 'math|nope' })));

// ---------------------------------------------------------------- dry run (preview)
const TPL = 'درجة {name} 🌟 في {quiz}: {mark} من {out_of} ({percent}) ✅ - {teacher} {unknown}';
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, dry_run: true });
t('preview renders every placeholder, emojis kept, unknown ones stay as typed', r.ok && r.preview.length === 1 && r.preview[0].to === 'parent' &&
  r.preview[0].text === 'درجة Owned Student 🌟 في Quiz 1: 7 من 10 (70%) ✅ - Mr Samy {unknown}', J(r));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: '👨‍👩‍👧 ❤️ 👍🏽 {name} � x�', dry_run: true });
t('joined / variation / skin-tone emojis pass through; half emojis are dropped', r.ok && r.preview[0].text === '👨‍👩‍👧 ❤️ 👍🏽 Owned Student  x', J(r));

// ---------------------------------------------------------------- the saved message (seeded default, per teacher)
r = as(W.T, list);
t('seeded default message with emojis, marked as default', r.is_default === true && r.template === r.default_template && /🌟/.test(r.template) && /{mark}/.test(r.template), J(r.template));
r = as(W.T, { action: 'admin_fu2_tq_template', template: 'رسالتي 🎉 {name}: {mark}/{out_of}' });
t('teacher A saves their own message', r.ok && r.is_default === false && r.template === 'رسالتي 🎉 {name}: {mark}/{out_of}', J(r));
t('it comes back on the next visit', as(W.T, list).template === 'رسالتي 🎉 {name}: {mark}/{out_of}');
t('teacher B still has the default (one message per teacher)', as(B, list).is_default === true);
t('the assistant cannot change it', NA(as(W.A, { action: 'admin_fu2_tq_template', template: 'x' })));
t('an empty message is not saved', /Write the message/.test(as(W.T, { action: 'admin_fu2_tq_template', template: ' ' }).error || ''));
r = as(W.T, { action: 'admin_fu2_tq_template', reset: true });
t('reset goes back to the default', r.ok && r.is_default === true && as(W.T, list).is_default === true, J(r));
t('preview writes nothing', outbox().length === 0);
t('empty template refused', /Write the message/.test(as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: '  ', dry_run: true }).error || ''));
t('too long template refused', /too long/.test(as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: 'x'.repeat(801), dry_run: true }).error || ''));

// ---------------------------------------------------------------- cross-teacher queueing (the key rule)
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, students: [S1PHONE, S2PHONE], dry_run: true });
t('teacher A + teacher B\'s student in the list -> whole request refused', NA(r), J(r));
api.env.props.WA_MODE = 'test'; api.env.props.WA_TEST_TO = '201099999999';
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, students: [S2PHONE] });
t('teacher A cannot queue for teacher B\'s student', NA(r) && outbox().length === 0, J(r));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QP, template: TPL });
t('teacher A cannot queue teacher B\'s quiz', NA(r) && outbox().length === 0, J(r));
r = as(W.A, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL });
t('teacher A\'s assistant cannot queue', NA(r) && outbox().length === 0, J(r));

// ---------------------------------------------------------------- queue (TEST mode)
api.env.props.WA_MODE = 'off';
t('WA_MODE off: queue refused', /switched off/.test(as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL }).error || ''));
api.env.props.WA_MODE = 'live';
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL });
t('live mode, no send_to: queued as TEST (test first by default)', r.ok && r.queued === 1 && r.mode === 'test', J(r));
let rows = outbox();
const row = rows[0] || {};
t('row: event quiz_marks, teacher_id = teacher A, parent number built server side', rows.length === 1 && row.event === 'quiz_marks' &&
  row.teacher_id === C._phoneKey(TPHONE) && row.to === '201234567890' && row.student_key === C._phoneKey(S1PHONE), J(row));
t('row: text rendered, contact log item is a custom quiz-marks ref', /7 من 10/.test(row.text) && JSON.parse(row.log_items)[0].kind === 'custom' &&
  /^quiz-marks-parents:math\//.test(JSON.parse(row.log_items)[0].ref), row.log_items);
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL });
t('a double tap does not queue twice', r.ok && r.queued === 0 && /already/.test((r.skipped[0] || {}).reason || ''), J(r));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, audience: 'students' });
t("audience students: one more row, to the student's own number", r.ok && r.queued === 1 && outbox()[1].to === '20' + S1PHONE.slice(1) &&
  /^quiz-marks-students:/.test(JSON.parse(outbox()[1].log_items)[0].ref), J(r));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, audience: 'both' });
t('audience both after both were sent: nothing new (2 skipped)', r.ok && r.queued === 0 && r.skipped.length === 2, J(r));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, audience: 'both', dry_run: true });
t('audience both: preview has a parent and a student message', r.ok && r.preview.length === 2 && r.preview.map(p => p.to).join() === 'parent,student', J(r));
t('bad audience / send_to refused', /audience/.test(as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, audience: 'x' }).error || '') &&
  /send_to/.test(as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, send_to: 'everyone' }).error || ''));
r = as(W.owner, { action: 'admin_fu2_tq_queue', quiz: QP, template: 'Hi {name}', send_to: 'test' });
t('owner may queue any quiz; teacher_id = owner', r.ok && r.queued === 1 && outbox()[2].teacher_id === 'owner', J(r));
r = as(B, { action: 'admin_fu2_tq_queue', quiz: QP, template: 'Hi {name}' });
t('teacher B on the same quiz: the same parent is not messaged twice', r.ok && r.queued === 0 && /already/.test((r.skipped[0] || {}).reason || ''), J(r));
t("teacher B's rows would carry teacher B's id", C.fu2_tq_teacherId_({ kind: 'teacher', id: BPHONE }) === C._phoneKey(BPHONE));

// ---------------------------------------------------------------- routing: sent only from the teacher's own number
const tok = C.fu2_wa_setupDevice('ezz-main,adam-01');
const DT = api.env.props.WA_DEVICE_TOKEN;
const claim = () => post({ action: 'admin_fu2_wa_claim', wa_token: DT, sessions: [{ name: 'ezz-main', max: 5 }, { name: 'adam-01', max: 5 }] });
let c = claim();
t('claim: only the owner\'s row goes out; teacher rows wait (no wa_session)', c.ok && c.items.length === 1 && outbox().filter(x => x.teacher_id !== 'owner').every(x => x.status === 'queued'), J(c));
t('test mode: the owner\'s quiz_marks row goes to WA_TEST_TO', c.items[0] && c.items[0].to === '201099999999', J(c.items));
setStudent(api, TPHONE, { wa_session: 'adam-01' });
t('teacher A now shows a WhatsApp number', as(W.T, list).wa.ready === true);
c = claim();
t("after wa_session: teacher A's two rows (parent + student) go out on adam-01, to the test number", c.ok && c.items.length === 2 &&
  c.items.every(x => x.session === 'adam-01' && x.to === '201099999999'), J(c));
t('emojis reach the phone unchanged (claim text = rendered text, no broken pairs)', c.items.every(x => x.text.endsWith(outbox()[0].text) && x.text.includes('🌟') && x.text.includes('✅') &&
  !/[�-�](?![�-�])/.test(x.text)), J(c.items.map(x => x.text)));

// ---------------------------------------------------------------- who already got this quiz's message
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: QM });
t('marks: test-mode rows do not count as sent', r.ok && r.rows.every(x => !x.sent.parents && !x.sent.students), J(r.rows));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, send_to: 'parents' });
t('live send queued for the parent, counted as a parent message', r.ok && r.queued === 1 && r.mode === 'live' && r.queued_by.parent === 1 && !r.queued_by.student, J(r));
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: QM });
const s1 = (r.rows.filter(x => x.student_key === C._phoneKey(S1PHONE))[0] || {}).sent || {};
t('marks: a live message waiting in the queue shows as queued', s1.parents && s1.parents.status === 'queued' && !s1.students, J(s1));
const wsh = C._dataSs().getSheetByName(C.FU2_WA_SHEET);
C.fu2_wa_rows_(wsh).filter(x => x.mode === 'live').forEach(x => { x.status = 'sent'; x.sent_at = '2026-12-20 10:00:00'; C.fu2_wa_write_(wsh, x._row, x); });
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: QM });
const s2 = (r.rows.filter(x => x.student_key === C._phoneKey(S1PHONE))[0] || {}).sent || {};
t('marks: once the phone sent it, it shows as sent with the time', s2.parents && s2.parents.status === 'sent' && s2.parents.at === '2026-12-20 10:00:00', J(s2));
const pn = C._sheetByName(C._ss(), 'ParentNotifications', ['student', 'kind', 'ref']);
C._appendByHeader(pn, { student: S1PHONE, kind: 'custom', ref: JSON.parse(outbox().filter(x => x.mode === 'live')[0].log_items)[0].ref.replace('parents', 'students') });
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: QM });
const s3 = (r.rows.filter(x => x.student_key === C._phoneKey(S1PHONE))[0] || {}).sent || {};
t('marks: a contact logged by hand counts as sent', s3.students && s3.students.status === 'sent', J(s3));
r = as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, send_to: 'parents', audience: 'both' });
t('both: says who each queued and skipped message is for', r.ok && r.queued === 0 && r.skipped.length === 2 && r.skipped.every(x => x.to === 'parent' || x.to === 'student'), J(r));
t('a sent message is not queued again', /already/.test(((as(W.T, { action: 'admin_fu2_tq_queue', quiz: QM, template: TPL, send_to: 'parents' }).skipped || [])[0] || {}).reason || ''));

t('cleanup: a lone half emoji is dropped, whole ones kept', C.fu2_tq_clean_('a' + String.fromCharCode(0xD83C) + 'b ' + String.fromCharCode(0xDF1F) + 'c 🌟') === 'ab c 🌟');

console.log('\n' + passes + ' passed, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
