// Two grades' exams with the same folder name (science chapter-1-lesson-1 in Prep 3 and Senior 1) on dashboard/my-messages.html.
// QuizResults keeps only subject + folder name, so FollowupTeacher.gs tells them apart when reading: the centre row's own key,
// the student's year, the exam title. What cannot be told apart is left out and counted, never guessed. Saved rows don't change.
//   node tests/test_fu2_same_folder_name.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent, TPHONE } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 500))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const W = makeWorld(), { api, post } = W, C = api.env.ctx;
['FollowupRouter.gs', 'FollowupWhatsApp.gs', 'FollowupTeacher.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), C, { filename: f }));
api.env.setNow('2026-11-07T12:00:00+02:00');
const me = p => { C.p4_resetCache_(); return post(Object.assign({}, p, W.T)); };   // live, every request starts with an empty cache
const own = p => { const r = post(Object.assign({ token: 'tok' }, p)); if (!r.ok) throw new Error(J(p) + ' ' + J(r)); return r; };
C.fu2_wa_setup(); api.env.props.WA_MODE = 'live'; api.env.props.WA_TEST_TO = '201099999999';
const outbox = () => C.fu2_wa_rows_(C._dataSs().getSheetByName('WaOutbox'));

const SLUG = 'chapter-1-lesson-1', P3 = 'math/preparatory/grade-3-preparatory/' + SLUG, S1 = 'math/secondary/grade-1-secondary/' + SLUG;
const quiz = (lesson, title) => own({ action: 'admin_set_quiz_content', lesson, content_json: J({ title, subject: 'math', lesson: lesson.split('/').pop(), questions: [{ id: 'q1', type: 'mcq', question: 'x', options: ['a', 'b'], answer: 0 }] }) });
quiz(P3, 'Prep Exam'); quiz(S1, 'Senior Exam');
let n = 300;
const add = (name, year, scope) => {
  const phone = '01000000' + (++n);
  post({ action: 'register_student', phone, password_hash: api.H('pw'), display_name: name, year: year || 'Prep 3', parent_phone: '01234567' + n });
  if (!year) setStudent(api, phone, { year: '' });
  own({ action: 'admin_grant_access', phone, scope });
  return phone;
};
const qr = C._quizResultsSheet();
const res = (phone, title, score, key) => qr.appendRow([phone, 'x', 'math', SLUG, title, '2026-11-01', '10:00', '', score, 10, '[]', key || 'k' + Math.random()]);
const prep = add('Prep Student', 'Prep 3', P3), sen = add('Senior Student', 'Senior 1', S1);
res(prep, 'Prep Exam', 4); res(sen, 'Senior Exam', 9);
const list = () => me({ action: 'admin_fu2_tq_quizzes' });
const marks = q => me({ action: 'admin_fu2_tq_marks', quiz: q });
const exam = lesson => (list().quizzes || []).find(q => q.lesson === lesson) || { id: 'math|' + lesson };
const names = r => (r.rows || []).map(x => x.name).join();

// ---------------------------------------------------------------- one student in each grade
let r = list();
t('two exams are listed, one taker each, each with its own title', r.quizzes.length === 2 && r.quizzes.every(q => q.takers === 1) &&
  exam(P3).title === 'Prep Exam' && exam(S1).title === 'Senior Exam', J(r.quizzes));
t('each exam shows only its own student and mark', names(marks(exam(P3).id)) === 'Prep Student' && names(marks(exam(S1).id)) === 'Senior Student' && marks(exam(P3).id).rows[0].mark === 4, J([marks(exam(P3).id), marks(exam(S1).id)]));
const Q = { action: 'admin_fu2_tq_queue', template: '{name} {quiz} {mark}', send_to: 'parents' };
r = me(Object.assign({ quiz: exam(P3).id }, Q));
t('sending the Prep exam: one message, right student, right title', r.ok && r.queued === 1 && outbox().length === 1 && outbox()[0].text === 'Prep Student Prep Exam 4', J(outbox().map(x => x.text)) + J(r));
t('the other grade\'s student in the list refuses the request', me(Object.assign({ quiz: exam(P3).id, students: [prep, sen] }, Q)).error === 'Not authorized.' && outbox().length === 1);
t('the contact-log name is the old one, so earlier messages still count as sent', JSON.parse(outbox()[0].log_items)[0].ref === 'quiz-marks-parents:math/' + SLUG &&
  marks(exam(P3).id).rows[0].sent.parents.status === 'queued' && !marks(exam(S1).id).rows[0].sent.parents, outbox()[0].log_items);

// ---------------------------------------------------------------- what decides, and what is left out
const noYear = add('No Year', '', P3), noYearOld = add('No Year Old Title', '', P3), crossed = add('Crossed', 'Senior 1', S1), centre = add('Centre', '', S1), renamed = add('Renamed', 'Senior 1', S1);
res(noYear, 'Prep Exam', 5); res(noYearOld, 'Some old title', 5); res(crossed, 'Prep Exam', 5);
res(centre, 'Prep Exam', 5, 'centre:x|' + S1 + '|2026-11-01'); res(renamed, 'Some old title', 5);
const before = J(api.rows('QuizResults'));
t('no year: a title only one exam has decides', names(marks(exam(P3).id)) === 'No Year,Prep Student', names(marks(exam(P3).id)));
t('a renamed exam goes by the year; a centre row by its own full path', names(marks(exam(S1).id)) === 'Centre,Renamed,Senior Student', names(marks(exam(S1).id)));
t('unclear (no year + old title; year and title disagree): counted, not listed', list().unclear === 2 && marks(exam(P3).id).left_out.unclear === 2 && marks(exam(S1).id).left_out.unclear === 2, J([list().unclear, marks(exam(P3).id).left_out]));
r = me(Object.assign({ quiz: exam(S1).id }, Q, { dry_run: true, audience: 'students' }));
t('and never sent; every message names the right exam', r.ok && r.preview.map(p => p.text).join() === 'Senior Student Senior Exam 9,Centre Senior Exam 5,Renamed Senior Exam 5', J(r));
t('saved results are not changed', J(api.rows('QuizResults')) === before);

// ---------------------------------------------------------------- "hasn't solved it yet"
const waiting = add('Waiting', 'Senior 1', S1);
r = me({ action: 'admin_fu2_tq_marks', kind: 'unsolved', quiz: S1 });
t('reminder: solved the other grade\'s exam by title and year apart -> unclear, left out and counted', names(r) === 'Waiting' && r.left_out.unclear === 1 && r.expected === 3, J(r));
setStudent(api, crossed, { year: 'Prep 3' }); own({ action: 'admin_grant_access', phone: crossed, scope: P3 });
r = me({ action: 'admin_fu2_tq_marks', kind: 'unsolved', quiz: P3 });
t('reminder: with the year corrected it counts as solved', !names(r).includes('Crossed') && r.left_out.unclear === 0, J(r));
const both = add('Both', 'Senior 1', S1);
res(both, 'x', 5, 'centre:x|' + P3 + '|2026-11-01');
t('reminder: a result that is surely the other grade\'s exam does not count as solving this one', names(me({ action: 'admin_fu2_tq_marks', kind: 'unsolved', quiz: S1 })) === 'Both,Waiting');

// ---------------------------------------------------------------- same title too (programming chapter 3 lesson 1 is like this)
quiz(P3, 'Same'); quiz(S1, 'Same');
const twin = add('Twin', 'Prep 3', P3), twinNo = add('Twin No Year', '', P3);
res(twin, 'Same', 6); res(twinNo, 'Same', 6);
t('same folder and same title: the year decides, no year is left out', names(marks(exam(P3).id)).includes('Twin') && !names(marks(exam(P3).id)).includes('Twin No Year') && !names(marks(exam(S1).id)).includes('Twin'), names(marks(exam(P3).id)));

console.log('\n' + passes + ' passed, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
