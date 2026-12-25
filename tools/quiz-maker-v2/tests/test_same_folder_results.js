// Two grades' lessons with the same folder name (science chapter-1-lesson-1 in Prep 3 and Senior 1): everything that reads saved
// results keeps them apart. New results save the lesson's full path (lesson_path); for older rows Code.gs _examOf_ decides from the
// centre row's key, the student's year and the exam title. Unclear rows are never re-marked, and count as before in follow-up.
//   node tests/test_same_folder_results.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 600))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const W = makeWorld(), { api, post } = W, C = api.env.ctx;
['FollowupRouter.gs', 'FollowupWhatsApp.gs', 'FollowupTeacher.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), C, { filename: f }));
api.env.setNow('2026-11-07T12:00:00+02:00');
const own = p => { C.p4_resetCache_ && C.p4_resetCache_(); const r = post(Object.assign({ token: 'tok' }, W.owner, p)); if (!r.ok) throw new Error(J(p) + ' ' + J(r)); return r; };

const SLUG = 'chapter-1-lesson-1', P3 = 'science/preparatory/grade-3-preparatory/' + SLUG, S1 = 'science/secondary/grade-1-secondary/' + SLUG;
const LONE = 'science/secondary/grade-1-secondary/chapter-9-lesson-9';
C._allLessonsFromGithub = () => ({ lessons: [P3, S1, LONE].map(l => ({ lesson: l, has_quiz: true, has_assignment: true })) });
const Q = [{ qid: '0', q: 'Shared question?', options: ['a', 'b'], correct: 0, marks: 1 }, { qid: '1', q: 'Second?', options: ['a', 'b'], correct: 1, marks: 1 }];
const setQuiz = (lesson, title, qs) => own({ action: 'admin_set_quiz_content', lesson, content_json: J({ title, subject: 'science', lesson: lesson.split('/').pop(), questions: qs || Q }) });
setQuiz(P3, 'Prep Exam'); setQuiz(S1, 'Senior Exam'); setQuiz(LONE, 'Lone Exam');

let n = 300; const S = {};
const add = (name, year) => {
  const phone = '01000000' + (++n);
  const r = post({ action: 'register_student', phone, password_hash: api.H('pw'), display_name: name, year: year || 'Prep 3', parent_phone: '01234567' + n });
  if (!year) setStudent(api, phone, { year: '' });
  own({ action: 'admin_group_add', group: 'All', phone });
  return (S[name] = { phone, student_id: r.student_id, session_token: r.session_token });
};
const ANS = [{ qid: '0', type: 'mcq', question: 'Shared question?', is_correct: true, marks: 1 }, { qid: '1', type: 'mcq', question: 'Second?', is_correct: false, marks: 1 }];
const oldRow = (s, title, key, date) => C._appendByHeader(C._quizResultsSheet(), { student_id: s.phone, name: '', subject: 'science', lesson: SLUG, quiz_title: title,
  date: date || '2026-11-01', start_time: (date || '2026-11-01') + ' 10:00:00', score: 1, total: 2, questions_json: J(ANS), dedupe_key: key || 'k' + Math.random() });
const tab = n => C._sheetValuesAsObjects(C._dataSs().getSheetByName(n)); const rows = () => tab('QuizResults');
const rowOf = s => rows().filter(r => String(r.student_id).slice(-9) === s.phone.slice(-9));

(function setup() {
  try { add('Prep', 'Prep 3'); } catch (e) { t('setup: students in a group', false, e.message); process.exit(1); }
  add('Senior', 'Senior 1'); add('NoYear', ''); add('NewPrep', 'Senior 1'); add('Centre', '');
  oldRow(S.Prep, 'Prep Exam'); oldRow(S.Senior, 'Senior Exam'); oldRow(S.NoYear, 'Some old title'); oldRow(S.Centre, 'Prep Exam', 'centre:x|' + S1 + '|2026-11-01');
})();

// ---- new results keep the full path
const send = (s, extra) => post(Object.assign({ action: 'upload_quiz_result', student_id: s.student_id, session_token: s.session_token, name: 'x', subject: 'science', lesson: SLUG, quiz_title: 'Prep Exam',
  start_time: '2026-11-05T10:00:00Z', end_time: '2026-11-05T10:05:00Z', score: 1, total: 2, questions: ANS, client_id: 'c' + Math.random() }, extra));
let r = send(S.NewPrep, { lesson_path: P3 });
t('a new online result saves the lesson\'s full path', r.ok && rowOf(S.NewPrep)[0].lesson_path === P3 && rowOf(S.NewPrep)[0].lesson === SLUG, J(r) + J(rowOf(S.NewPrep)));
r = send(S.NewPrep, { lesson_path: LONE, client_id: 'odd' });
t('a path that does not fit the lesson is not saved', r.ok && rowOf(S.NewPrep)[1].lesson_path === '', J(rowOf(S.NewPrep)[1]));
{ const sh = C._quizResultsSheet(); sh.deleteRows(sh.getLastRow(), 1); }
r = post({ action: 'upload_submission', student_id: S.NewPrep.student_id, session_token: S.NewPrep.session_token, name: 'x', subject: 'science', lesson: SLUG, lesson_path: P3, submission_type: 'graded',
  score: 1, total: 2, answers: ANS, submitted_time: '2026-11-05T10:00:00Z', client_id: 'h1' });
t('new homework saves it too', r.ok && tab('Submissions').slice(-1)[0].lesson_path === P3, J(r) + J(tab('Submissions')));
r = own({ action: 'admin_centre_record', lesson: LONE, student: S.Senior.phone, date: '2026-11-02', wrong: [] });
t('a centre result saves it too', rowOf(S.Senior).slice(-1)[0].lesson_path === LONE, J(rowOf(S.Senior)));

// ---- re-marking: only this grade's results
setQuiz(P3, 'Prep Exam', [Object.assign({}, Q[0], { marks: 3 }), Q[1]]);
r = own({ action: 'admin_remark_saved', lesson: P3 });
t('dry run: only the two Prep results, one unclear result counted', r.checked === 2 && r.changed === 2 && r.unclear === 1, J(r));
const before = { s: J(rowOf(S.Senior)), n: J(rowOf(S.NoYear)), c: J(rowOf(S.Centre)) };
r = own({ action: 'admin_remark_saved', lesson: P3, apply: true });
t('applied: the Prep scores change', r.changed === 2 && Number(rowOf(S.Prep)[0].score) === 3 && Number(rowOf(S.Prep)[0].total) === 4 && Number(rowOf(S.NewPrep)[0].score) === 3, J(rowOf(S.Prep)));
t('the Senior, unclear and centre results are untouched', J(rowOf(S.Senior)) === before.s && J(rowOf(S.NoYear)) === before.n && J(rowOf(S.Centre)) === before.c);

// ---- follow-up overview
own({ action: 'admin_followup_save_group', group: 'All', current_lesson: P3, review_lessons: [P3, S1] });
r = own({ action: 'admin_followup_overview' });
const f = (s, l) => { const k = Object.keys(r.facts).find(x => x.slice(-9) === s.phone.slice(-9)); return r.facts[k][l]; };
t('follow-up: each grade\'s exam counts for its own lesson only', f(S.Prep, P3).quiz.taken && !f(S.Prep, S1).quiz.taken && f(S.Senior, S1).quiz.taken && !f(S.Senior, P3).quiz.taken, J([f(S.Prep, S1), f(S.Senior, P3)]));
t('follow-up: the saved path wins over the student\'s year; homework too', f(S.NewPrep, P3).quiz.taken && !f(S.NewPrep, S1).quiz.taken && f(S.NewPrep, P3).homework.submitted && !f(S.NewPrep, S1).homework.submitted, J([f(S.NewPrep, P3), f(S.NewPrep, S1)]));
t('follow-up: an unclear result still counts as done (nobody is chased by mistake)', f(S.NoYear, P3).quiz.taken && f(S.NoYear, S1).quiz.taken);

// ---- student summary
r = own({ action: 'admin_student_summary', student: S.Prep.phone, from: '2026-11-01', to: '2026-11-07' });
const ex = l => r.expected.find(e => e.lesson === l);
t('summary: the quiz is linked to its own lesson, the other one is not done', r.quizzes.length === 1 && r.quizzes[0].path === P3 && ex(P3).quiz.done && !ex(S1).quiz.done, J([r.quizzes, r.expected]));

// ---- results page rows
r = own({ action: 'admin_get_all' });
const got = s => r.quiz_results.filter(x => String(x.student_id).slice(-9) === s.phone.slice(-9))[0].lesson_path;
t('results page: every clear row says which lesson it is, the unclear one stays blank', got(S.Prep) === P3 && got(S.Senior) === S1 && got(S.Centre) === S1 && !got(S.NoYear), J([got(S.Prep), got(S.Senior), got(S.Centre), got(S.NoYear)]));

// ---- the student's own review
if (typeof C.p2_get_quiz_review === 'function') {
  C.p2_requireFlag = () => {};
  oldRow(S.Prep, 'Senior Exam', 'c:other', '2026-11-06');
  { const sh = C._quizResultsSheet(), h = C._headerIndex(sh); sh.getRange(sh.getLastRow(), h.lesson_path).setValue(S1); }
  const rev = l => C.p2_get_quiz_review({ student_id: S.Prep.student_id, session_token: S.Prep.session_token, lesson_path: l });
  const a = rev(P3), b = rev(S1);
  t('review without an attempt id opens the attempt of the lesson asked for', a.review.total === 4 && b.review.total === 2, J([a.review.total, b.review.total]));
}
console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
