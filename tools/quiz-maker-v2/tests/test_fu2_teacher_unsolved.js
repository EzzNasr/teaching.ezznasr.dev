// "Hasn't solved it yet" on dashboard/my-messages.html: the admin_fu2_tq_* actions with kind:"unsolved" (FollowupTeacher.gs),
// through the REAL doPost (P4 gate + FollowupRouter + outbox).
//  - the quiz list comes from QuizContent, so a quiz nobody has solved is on it
//  - who is listed: the caller's current students, in the lesson's grade, with live access to the lesson, who can open the
//    quiz now and have no result for it (online, centre, old lesson name)
//  - one student who is not the caller's refuses the whole request; one who just solved it is only skipped
//  - its own saved message, no mark fields; test first; event quiz_unsolved; "already texted" is apart from the marks message
//   node tests/test_fu2_teacher_unsolved.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent, S1PHONE, S2PHONE, TPHONE, TOKEN } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 500))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const NA = r => !!r && r.ok === false && r.error === 'Not authorized.';

const W = makeWorld();
const { api, post } = W;
['FollowupRouter.gs', 'FollowupWhatsApp.gs', 'FollowupTeacher.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), api.env.ctx, { filename: f }));
api.env.setNow('2026-11-07T12:00:00+02:00');
const C = api.env.ctx, U = { kind: 'unsolved' };
const as = (who, p) => post(Object.assign({}, p, who));
const own = p => { const r = post(Object.assign({ token: 'tok' }, p)); if (!r.ok) throw new Error(J(p) + ' ' + J(r)); return r; };
const outbox = () => C.fu2_wa_rows_(C._dataSs().getSheetByName('WaOutbox'));
C.fu2_wa_setup();

const G2 = 'math/secondary/grade-2-secondary', L1 = G2 + '/chapter-1-lesson-1', L2 = G2 + '/chapter-1-lesson-2', PR = 'programming/test-course/lesson-1';
const quiz = (lesson, title) => own({ action: 'admin_set_quiz_content', lesson, content_json: J({ title, subject: lesson.split('/')[0], lesson: lesson.split('/').pop(), questions: [{ id: 'q1', type: 'mcq', question: 'x', options: ['a', 'b'], answer: 0 }] }) });
quiz(L1, 'Quiz One'); quiz(L2, 'Quiz Two'); quiz(PR, 'Loops');

// Students: everyone is Senior 2 with a parent number unless said otherwise.
let n = 200;
const add = (name, fields, access) => {
  const phone = '01000000' + (++n);
  post({ action: 'register_student', phone, password_hash: api.H('pw'), display_name: name, year: 'Senior 2', parent_phone: '01234567' + n });
  if (fields) setStudent(api, phone, fields);
  if (access !== null) own({ action: 'admin_grant_access', phone, scope: access || L1 });
  return phone;
};
const P = {
  lesson: add('A Lesson'), whole: add('B Whole Grade', null, G2 + '/*'), solved: add('C Solved'), centre: add('D Centre'),
  otherQuiz: add('E Other Quiz'), none: add('F No Access', null, L2), grade: add('G Other Grade', { year: 'Senior 1' }), noYear: add('H No Year', { year: '' }),
  archived: add('I Archived', { status: 'archived' }), assistant: add('J Assistant', { role: 'assistant' }), cancelled: add('K Cancelled', null, null),
  expired: add('L Expired', null, null), noParent: add('M No Parent', { parent_phone: '' }), blankSubject: add('N Blank Subject')
};
const qr = C._quizResultsSheet();
const res = (phone, subject, lesson) => qr.appendRow([phone, 'x', subject, lesson, 'Quiz', '2026-11-01', '10:00', '', 5, 10, '[]', 'k' + Math.random()]);
res(P.solved, 'math', 'chapter-1-lesson-1'); res(P.centre, 'Math', L1); res(P.otherQuiz, 'math', 'chapter-1-lesson-2'); res(P.blankSubject, '', 'chapter-1-lesson-1');
res(P.whole, 'science', 'chapter-1-lesson-1');   // the same folder name in another subject is another quiz
api.tab('Payments').appendRow(['PAY-X', P.cancelled, 'K', L1, 'r', '', 'rejected', '2026-10-29 10:00:00', '']);
const ent = api.tab('Entitlements');
C._appendByHeader(ent, { phone: P.cancelled, scope: L1, expires_at: '', source: 'payment:PAY-X' });
C._appendByHeader(ent, { phone: P.expired, scope: L1, expires_at: '2026-11-01', source: 'admin' });
const names = r => (r.rows || []).map(x => x.name.charAt(0)).join('');
const list = Object.assign({ action: 'admin_fu2_tq_quizzes' }, U), show = q => Object.assign({ action: 'admin_fu2_tq_marks', quiz: q === undefined ? L1 : q }, U);

// ---------------------------------------------------------------- who may call
let r = as(W.T, list);
t('teacher lists the quizzes on the server, nobody needs to have solved them', r.ok && r.kind === 'unsolved' && J(r.quizzes.map(q => q.id)) === J([L1, L2]) && r.quizzes[0].title === 'Quiz One', J(r));
t('owner lists every subject', as(W.owner, list).quizzes.length === 3);
[['assistant', W.A], ['legacy assistant', W.L], ['student', W.S1], ['desktop token', { token: TOKEN }], ['nobody', {}]].forEach(([who, c]) =>
  t('refused: ' + who, [list, show(), Object.assign({ action: 'admin_fu2_tq_queue', quiz: L1, template: 'x' }, U), Object.assign({ action: 'admin_fu2_tq_template', reset: true }, U)].every(p => as(c, p).ok === false)));
t('an unknown kind is refused', /kind must be/.test(as(W.T, { action: 'admin_fu2_tq_marks', quiz: L1, kind: 'x' }).error || ''));
t('no kind is still the marks screen', (x => x.kind === 'marks' && x.quizzes.some(q => q.takers))(as(W.T, { action: 'admin_fu2_tq_quizzes' })));

// ---------------------------------------------------------------- the rule
r = as(W.T, show());
t('listed: access to the lesson or its grade, no result for this quiz', r.ok && names(r) === 'ABEM', J(r));
t('counts: 7 should solve it (4 left); one other grade and one without a year are reported, not listed', r.expected === 7 && r.left_out.other_grade === 1 && r.left_out.no_year === 1, J(r));
t('the link is the quiz page; no parent number leaves the server', r.quiz.link === 'https://teaching.ezznasr.dev/' + L1 + '/quiz' && !J(r).includes('01234567'), J(r.quiz));
t('a student without a parent number is marked', r.rows.find(x => x.name === 'M No Parent').has_parent === false);
t('a quiz nobody opened: F is on it', names(as(W.T, show(L2))) === 'BF', J(as(W.T, show(L2))));
t("another subject's quiz, an unknown one and a bad key are refused", [PR, G2 + '/nope', '../x', ''].every(q => NA(as(W.T, show(q)))));
t('the owner sees the same list', names(as(W.owner, show())) === 'ABEM');
t('lesson_open: a teacher subject starts locked, an opened lesson says so', r.lesson_open === false && (own({ action: 'admin_set_lesson_lock', lesson: L1, locked: false }), as(W.T, show()).lesson_open === true));
own({ action: 'admin_set_quiz_lock', lesson: L1, locked: true });
own({ action: 'admin_grant_quiz_access', lesson: L1, phone: P.lesson });
r = as(W.T, show());
t('quiz locked: only those it is open for', r.quiz_locked === true && names(r) === 'A', J(r));
own({ action: 'admin_set_quiz_lock', lesson: L1, locked: false });
own({ action: 'admin_grant_access', phone: P.none, scope: 'programming/*' });
own({ action: 'admin_grant_access', phone: P.grade, scope: '*' });
t('a wide grant never brings in another grade', names(as(W.T, show())) === 'ABEM');

// ---------------------------------------------------------------- the message
const Q = Object.assign({ action: 'admin_fu2_tq_queue', quiz: L1, template: '{name} | {quiz} | {link} | {teacher} {x}' }, U);
r = as(W.T, Object.assign({}, Q, { students: [P.lesson], dry_run: true }));
t('preview: name, quiz, link, teacher; nothing written', r.ok && r.preview.length === 1 && r.preview[0].text === 'A Lesson | Quiz One | https://teaching.ezznasr.dev/' + L1 + '/quiz | Mr Samy {x}' && !outbox().length, J(r));
t('mark fields are refused', ['{mark}', '{out_of}', '{percent}', '{date}'].every(f => /no mark yet/.test(as(W.T, Object.assign({}, Q, { template: 'x ' + f, dry_run: true })).error || '')));
const tpl = p => as(W.T, Object.assign({ action: 'admin_fu2_tq_template' }, p));
r = as(W.T, list);
t('its own default: quiz name and link, no mark', r.is_default && /\{quiz\}/.test(r.template) && /\{link\}/.test(r.template) && !/\{mark\}/.test(r.template));
tpl({ template: 'marks mine {mark}' }); tpl({ kind: 'unsolved', template: 'reminder mine {quiz}' });
t('saved apart from the marks message', as(W.T, list).template === 'reminder mine {quiz}' && as(W.T, { action: 'admin_fu2_tq_quizzes' }).template === 'marks mine {mark}');
t('reset touches only its own', tpl({ kind: 'unsolved', reset: true }).is_default && as(W.T, { action: 'admin_fu2_tq_quizzes' }).template === 'marks mine {mark}');
t('a mark field is not saved', /no mark yet/.test(tpl({ kind: 'unsolved', template: '{mark}' }).error || ''));

// ---------------------------------------------------------------- queue
api.env.props.WA_MODE = 'live'; api.env.props.WA_TEST_TO = '201099999999';
t("one student who isn't the caller's refuses the whole request", NA(as(W.T, Object.assign({}, Q, { students: [P.lesson, S2PHONE] }))) && NA(as(W.T, Object.assign({}, Q, { students: ['01999999999'] }))) && !outbox().length);
r = as(W.T, Object.assign({}, Q, { students: [P.lesson, P.solved] }));
t('test first by default; one who solved it meanwhile is skipped, not refused', r.ok && r.mode === 'test' && r.queued === 1 && r.skipped.length === 1 && r.skipped[0].name === 'C Solved', J(r));
let row = outbox()[0];
t('row: event quiz_unsolved, the teacher, the parent number built here, its own log ref', row.event === 'quiz_unsolved' && row.teacher_id === C._phoneKey(TPHONE) && row.to === '20' + '01234567201'.slice(1) &&
  JSON.parse(row.log_items)[0].ref === 'quiz-unsolved-parents:' + L1, J(row));
t('test rows do not count as texted', as(W.T, show()).rows.every(x => !x.sent.parents));
r = as(W.T, Object.assign({}, Q, { send_to: 'parents', audience: 'both' }));
t('everyone, both: 4 students, 3 parents (one has no number)', r.ok && r.mode === 'live' && r.queued === 7 && r.queued_by.parent === 3 && r.queued_by.student === 4 && r.skipped.length === 1, J(r));
r = as(W.T, show());
t('now shown as queued', r.rows.find(x => x.name === 'A Lesson').sent.parents.status === 'queued' && r.rows.find(x => x.name === 'M No Parent').sent.students.status === 'queued', J(r.rows));
r = as(W.T, Object.assign({}, Q, { send_to: 'parents', template: 'another text {name}' }));
t('a second reminder about the same quiz is not queued', r.ok && r.queued === 0 && r.skipped.length === 4, J(r));
res(P.lesson, 'math', 'chapter-1-lesson-1');
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: 'math|chapter-1-lesson-1' });
t('the reminder does not count as the marks message', r.ok && r.rows.find(x => x.name === 'A Lesson') && !r.rows.find(x => x.name === 'A Lesson').sent.parents, J(r));
t('solved: off the list', names(as(W.T, show())) === 'BEM');
t('owner: teacher_id owner', as(W.owner, Object.assign({}, Q, { quiz: L2, students: [P.none] })).queued === 1 && outbox().pop().teacher_id === 'owner');

console.log('\n' + passes + ' passed, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
