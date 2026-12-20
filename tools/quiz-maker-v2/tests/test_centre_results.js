// Centre (paper) results: staff record an exam a student solved on paper, through the REAL doPost (P4 gate + router).
//  - who: owner, teacher (own subjects + own students), scoped assistant (teacher's scope), legacy assistant; never a student / nobody
//  - the exam list and one exam (with correct answers, numbered as printed) come from QuizContent
//  - the wrong questions + written marks are graded like an online attempt and stored as ONE ordinary QuizResults row,
//    source "centre", so the dashboards and parents' quiz-marks messages read it like any attempt
//  - same student + exam + date again replaces the row; a Telegram message goes out
//   node tests/test_centre_results.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, S1PHONE, S2PHONE } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 500))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const NA = r => !!r && r.ok === false && /Not authorized/.test(r.error || '');

const W = makeWorld();
const { api, post } = W;
['FollowupRouter.gs', 'FollowupWhatsApp.gs', 'FollowupTeacher.gs', 'Revenue.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), api.env.ctx, { filename: f }));
const C = api.env.ctx;
const as = (who, p) => post(Object.assign({}, p, who));
const M1 = W.lessons.math, PR = W.lessons.programming;

const QUIZ = { subject: 'math', lesson: 'lesson-1', title: 'Paper exam 1', questions: [
  { q: 'Legacy 1+1?', options: ['1', '2'], correct: 1 },
  { type: 'truefalse', prompt: 'Sky is blue', correct: true },
  { type: 'mcq', prompt: 'Pick primes', options: ['2', '3', '4'], correct: [0, 1] },
  { type: 'match', prompt: 'Match', rows: [{ label: 'a', correct: 'x' }], options: ['x', 'y'] },
  { type: 'written', qid: 'w5', prompt: 'Prove it', max_marks: 4 },
] };
let r = post({ action: 'admin_set_quiz_content', token: 'tok', lesson: M1, content_json: J(QUIZ) });
t('setup: math exam synced', r.ok, J(r));
post({ action: 'admin_set_quiz_content', token: 'tok', lesson: PR, content_json: J({ subject: 'programming', lesson: 'lesson-1', title: 'Loops', questions: [{ q: 'x', options: ['a', 'b'], correct: 0 }] }) });

// ---------------------------------------------------------------- who may call
const list = { action: 'admin_centre_exams' };
r = as(W.owner, list);
t('owner lists both exams', (r.exams || []).length === 2, J(r));
const byLesson = x => (r.exams || []).filter(e => e.lesson === x)[0] || {};
t("owner: the teacher's math is not \"mine\", programming is; my_subjects has no math", byLesson(M1).mine === false && byLesson(PR).mine === true &&
  Array.isArray(r.my_subjects) && r.my_subjects.indexOf('math') === -1 && r.my_subjects.indexOf('programming') !== -1, J(r));
r = as(W.T, list);
t('teacher sees only math', r.ok && r.exams.length === 1 && r.exams[0].lesson === M1 && r.exams[0].questions === 5 && r.exams[0].title === 'Paper exam 1', J(r));
t('teacher: math is "mine", my_subjects = [math]', r.exams[0].mine === true && J(r.my_subjects) === J(['math']), J(r));
r = as(W.A, list);
t('scoped assistant sees the teacher\'s math only', r.ok && r.exams.length === 1 && r.exams[0].lesson === M1, J(r));
t('legacy assistant sees both', (as(W.L, list).exams || []).length === 2);
t('refused: student', as(W.S1, list).ok === false);
t('refused: nobody', post(list).ok === false);

r = as(W.T, { action: 'admin_centre_exam', lesson: M1 });
const qs = (r.exam || {}).questions || [];
t('exam: 5 numbered questions with correct answers', r.ok && qs.length === 5 && qs[0].n === 1 && qs[0].correct_answer === '2' &&
  qs[1].correct_answer === 'True' && qs[2].correct_answer === '2, 3' && qs[4].type === 'written' && qs[4].max === 4 && qs[4].qid === 'w5', J(r));
t('teacher cannot open the programming exam', NA(as(W.T, { action: 'admin_centre_exam', lesson: PR })));
t('student cannot open an exam', as(W.S1, { action: 'admin_centre_exam', lesson: M1 }).ok === false);

// ---------------------------------------------------------------- record
const rec = { action: 'admin_centre_record', lesson: M1, student: S1PHONE, date: '2026-12-14', wrong: ['1', '2'], marks: { w5: 3 }, note: 'Good effort' };
const sentBefore = api.fetches.length;
r = as(W.T, rec);
t('teacher records for own student: 2/4 MCQ + 3/4 written = 5/8', r.ok && r.updated === false && r.score === 5 && r.total === 8 && J(r.wrong) === '[2,3,5]', J(r));
const rows = () => C._sheetValuesAsObjects(C._quizResultsSheet()).filter(x => String(x.source) === 'centre');
let row = rows()[0] || {};
const qj = JSON.parse(row.questions_json || '[]');
t('row looks like an online attempt (subject, lesson slug, title, date)', row.subject === 'math' && row.lesson === 'lesson-1' &&
  row.quiz_title === 'Paper exam 1' && row.date === '2026-12-14' && row.name === 'Owned Student' && Number(row.score) === 5 && Number(row.total) === 8, J(row));
t('row is marked centre, with who and the note', row.source === 'centre' && String(row.entered_by) === C._phoneKey(W.phones.T) && row.note === 'Good effort', J(row));
t('entries: wrong ones not correct, correct answer kept; others correct', qj.length === 5 && qj[1].is_correct === false && qj[1].correct_answer === 'True' &&
  qj[1].your_answer === '' && qj[0].is_correct === true && qj[0].your_answer === '2' && qj[2].is_correct === false && qj[3].is_correct === true, J(qj));
t('written entry shaped like a graded one (R-DASH-WRITTEN-1): awarded/max, partial, not pending', qj[4].type === 'written' && qj[4].awarded === 3 &&
  qj[4].max === 4 && qj[4].partial === true && qj[4].pending === false && qj[4].is_correct === false, J(qj[4]));
t('base / written columns filled like a graded attempt', Number(row.base_score) === 2 && Number(row.base_total) === 4 && Number(row.written_awarded) === 3 && Number(row.written_max) === 4, J(row));
const tg = api.fetches.slice(sentBefore).map(f => J(f.body)).join(' ');
t('Telegram message sent', /Centre exam recorded/.test(tg) && /Wrong: 2, 3/.test(tg), tg.slice(0, 300));

r = as(W.A, Object.assign({}, rec, { wrong: [], marks: {} }));
t('same student/exam/date again (assistant) replaces the row: full marks', r.ok && r.updated === true && r.score === 8 && rows().length === 1, J(r));
r = as(W.L, Object.assign({}, rec, { date: '2026-12-15', wrong: ['w5'], marks: {} }));
t('another date adds a second row; a wrong written question with no mark = 0', r.ok && r.updated === false && r.score === 4 && rows().length === 2, J(r));

t('teacher cannot record for a foreign student', NA(as(W.T, Object.assign({}, rec, { student: S2PHONE }))));
t('teacher cannot record the programming exam', NA(as(W.T, Object.assign({}, rec, { lesson: PR }))));
t('student cannot record', as(W.S1, rec).ok === false);
t('unknown question refused', /not in this exam/.test(as(W.owner, Object.assign({}, rec, { wrong: ['9'] })).error || ''));
const tgBefore = api.fetches.length;
r = as(W.owner, Object.assign({}, rec, { date: '2026-12-16', wrong: [], marks: { w5: 5.5 } }));
t('marks above max are a bonus: 4/4 MCQ + 5.5/4 written = 9.5/8', r.ok && r.score === 9.5 && r.total === 8 && r.bonus === 1.5 && J(r.wrong) === '[]', J(r));
row = rows().filter(x => x.date === '2026-12-16')[0] || {};
const wq = JSON.parse(row.questions_json || '[]')[4] || {};
t('bonus entry: awarded above max, correct, not partial, bonus noted', wq.awarded === 5.5 && wq.max === 4 && wq.is_correct === true && wq.partial === false && wq.bonus === 1.5 &&
  Number(row.score) === 9.5 && Number(row.total) === 8 && Number(row.written_awarded) === 5.5 && Number(row.written_max) === 4, J(wq) + J(row));
t('Telegram shows the bonus', /Bonus \+1\.5/.test(api.fetches.slice(tgBefore).map(f => J(f.body)).join(' ')));
t('negative marks still refused', /from 0/.test(as(W.owner, Object.assign({}, rec, { marks: { w5: -1 } })).error || ''));
t('bad date refused', /Date must/.test(as(W.owner, Object.assign({}, rec, { date: '14/12' })).error || ''));
t('unregistered student refused', /not registered/.test(as(W.owner, Object.assign({}, rec, { student: '01099999999' })).error || ''));
t('an exam with no content refused', /no questions/.test(as(W.owner, Object.assign({}, rec, { lesson: 'math/test-course/none' })).error || ''));

// ---------------------------------------------------------------- read like any attempt
r = as(W.S1, { action: 'get_my_results' });
t('student dashboard gets the centre rows', r.ok && r.quiz_results.filter(x => x.source === 'centre').length === 3, J(r).slice(0, 300));
r = as(W.T, { action: 'admin_fu2_tq_marks', quiz: 'math|lesson-1' });
t("parents' quiz-marks page lists the centre mark", r.ok && r.rows.length === 1 && r.rows[0].out_of === 8, J(r));

// ---------------------------------------------------------------- marks per question, and recalculating saved results
const SHEET = C._quizResultsSheet();
const addRow = (key, score, total, entries) => C._appendByHeader(SHEET, { student_id: S1PHONE, name: 'Owned Student', subject: 'math', lesson: 'lesson-1',
  date: '2026-12-01', score: score, total: total, questions_json: J(entries), dedupe_key: key });
// an online attempt from the old page (no question ids, same length), written answer still waiting: 3/4
addRow('c:old-online', 3, 4, [{ type: 'mcq', is_correct: true }, { type: 'truefalse', is_correct: false }, { type: 'mcq', is_correct: true },
  { type: 'match', is_correct: true }, { type: 'written', pending: true }]);
addRow('c:bad-shape', 1, 3, [{ type: 'mcq', is_correct: true }, { type: 'mcq', is_correct: false }, { type: 'mcq', is_correct: false }]);
const QUIZ2 = JSON.parse(J(QUIZ)); QUIZ2.questions[0].marks = 2; QUIZ2.questions[2].marks = 1.5;
post({ action: 'admin_set_quiz_content', token: 'tok', lesson: M1, content_json: J(QUIZ2) });
r = as(W.owner, { action: 'admin_centre_exam', lesson: M1 });
t('exam questions carry their marks', r.ok && r.exam.questions[0].marks === 2 && r.exam.questions[2].marks === 1.5 && r.exam.questions[1].marks === 1 && r.exam.questions[4].marks === undefined, J(r.exam.questions.map(q => q.marks)));
const byKey = k => C._sheetValuesAsObjects(SHEET).filter(x => x.dedupe_key === k)[0] || {};
const snap = () => J(C._sheetValuesAsObjects(SHEET).map(x => [x.score, x.total, x.base_score, x.base_total]));
const before = snap();
r = as(W.owner, { action: 'admin_remark_saved', lesson: M1 });
t('dry run: counts and examples, writes nothing', r.ok && r.applied === false && r.checked === 5 && r.changed === 4 && r.skipped === 1 && snap() === before, J(r));
const ex = (r.examples || []).map(x => x.before + '>' + x.after).sort();
t('dry run examples: before and after', J(ex) === J(['3/4>4.5/5.5', '4/8>5.5/9.5', '8/8>9.5/9.5', '9.5/8>11/9.5']), J(ex));
t('assistant cannot recalculate', as(W.A, { action: 'admin_remark_saved', lesson: M1, apply: true }).ok === false);
t('student cannot recalculate', as(W.S1, { action: 'admin_remark_saved', lesson: M1, apply: true }).ok === false);
t('teacher cannot recalculate another subject', NA(as(W.T, { action: 'admin_remark_saved', lesson: PR })));
r = as(W.T, { action: 'admin_remark_saved', lesson: M1, apply: true });
t('teacher applies it for own subject', r.ok && r.applied === true && r.changed === 4, J(r));
let o = byKey('c:old-online');
t('old online row: new marks, written still waiting', Number(o.score) === 4.5 && Number(o.total) === 5.5 && o.base_score === '' , J(o));
o = rows().filter(x => x.date === '2026-12-15')[0] || {};
t('centre row: written part kept, base updated', Number(o.score) === 5.5 && Number(o.total) === 9.5 && Number(o.base_score) === 5.5 && Number(o.base_total) === 5.5, J(o));
t('questions_json carries the new marks', (JSON.parse(o.questions_json)[0] || {}).marks === 2, o.questions_json);
t('the badly shaped row is untouched', Number(byKey('c:bad-shape').score) === 1 && Number(byKey('c:bad-shape').total) === 3);
t('second run changes nothing', as(W.owner, { action: 'admin_remark_saved', lesson: M1 }).changed === 0);
// matching by question text: ids are positions (editor questions) or restart at g1 per bulk paste, so they shift
const X = { questions: [
  { type: 'truefalse', prompt: 'New first question', correct: true, marks: 3 },
  { type: 'truefalse', prompt: 'Sky is <b>blue</b>', correct: true, marks: 2 },
  { q: 'Legacy 1+1?', options: ['1', '2'], correct: 1, marks: 2 },
] };
let got = C._remarkEntries_(X, [{ qid: '0', type: 'mcq', question: 'Legacy 1+1?', is_correct: true }, { qid: '1', type: 'truefalse', question: 'Sky is blue', is_correct: false }]);
t('matched by text after questions moved (not by their old numbers)', got && got.base === 2 && got.baseT === 4 && got.missing === 0, J(got));
got = C._remarkEntries_(X, [{ type: 'mcq', question: 'Legacy 1+1?', is_correct: true }, { type: 'mcq', question: 'A question removed since', is_correct: true, marks: 1 }]);
t('a question no longer in the exam keeps its old marks', got && got.base === 3 && got.baseT === 3 && got.missing === 1, J(got));
got = C._remarkEntries_(X, [{ type: 'mcq', question: 'gone 1', is_correct: true }, { type: 'mcq', question: 'gone 2', is_correct: true }]);
t('nothing in today\'s exam: the row is skipped', got === null, J(got));
got = C._remarkEntries_(X, [{ qid: '1', type: 'truefalse', question: 'Sky is blue (reworded)', is_correct: true }]);
t('reworded question: falls back to its id', got && got.base === 2 && got.missing === 0, J(got));
r = as(W.owner, { action: 'admin_remark_saved', lesson: M1 });
t('dry run reports how many rows it could match', r.matched === 4 && r.skipped === 1 && r.checked === 5 && Array.isArray(r.skipped_examples) && r.skipped_examples.length === 1, J(r));
r = as(W.owner, Object.assign({}, rec, { date: '2026-12-20', wrong: ['0'], marks: { w5: 4 } }));
t('a new centre entry counts the marks: 9.5 - 2 for a wrong 2-mark question', r.ok && r.score === 7.5 && r.total === 9.5, J(r));

// ---------------------------------------------------------------- bonus questions at the centre
const QB = JSON.parse(J(QUIZ2)); QB.questions[1].bonus = true; QB.questions[1].marks = 2;
QB.questions.push({ type: 'written', qid: 'wb', prompt: 'Bonus essay', max_marks: 3, bonus: true });
post({ action: 'admin_set_quiz_content', token: 'tok', lesson: M1, content_json: J(QB) });
r = as(W.owner, { action: 'admin_centre_exam', lesson: M1 });
t('exam marks bonus questions', r.ok && r.exam.questions[1].bonus === true && r.exam.questions[5].bonus === true && r.exam.questions[0].bonus === undefined, J(r.exam.questions.map(q => q.bonus)));
// non-bonus: Q1 2 + Q3 1.5 + Q4 1 + written 4 = 8.5 total
r = as(W.owner, Object.assign({}, rec, { date: '2026-12-21', wrong: [], marks: {} }));
t('bonus questions not ticked: 0 from them, total unchanged', r.ok && r.score === 8.5 && r.total === 8.5 && !r.bonus, J(r));
r = as(W.owner, Object.assign({}, rec, { date: '2026-12-21', wrong: [], marks: { wb: 2 }, bonus_right: ['1'] }));
t('bonus ticked right (+2) and a written bonus (+2): score above the total', r.ok && r.score === 12.5 && r.total === 8.5 && r.bonus === 4 && J(r.wrong) === '[]', J(r));
r = as(W.owner, Object.assign({}, rec, { date: '2026-12-21', wrong: ['1'], marks: {}, bonus_right: ['1'] }));
t('a bonus question also listed as wrong earns nothing', r.ok && r.score === 8.5, J(r));
t('bonus_right must be a list of this exam\'s questions', /bonus_right/.test(as(W.owner, Object.assign({}, rec, { bonus_right: 'x' })).error || '') &&
  /not in this exam/.test(as(W.owner, Object.assign({}, rec, { bonus_right: ['99'] })).error || ''));
got = C._remarkEntries_(QB, [{ qid: '0', type: 'mcq', question: 'Legacy 1+1?', is_correct: true }, { qid: '1', type: 'truefalse', question: 'Sky is blue', is_correct: true }]);
t('recalculating: a question that became a bonus leaves the total', got && got.base === 4 && got.baseT === 2 && got.entries[1].is_bonus === true, J(got));
// online written bonus: its max stays out of the total when it is graded
C._appendByHeader(C._quizResultsSheet(), { student_id: S1PHONE, subject: 'math', lesson: 'lesson-1', date: '2026-12-02', score: 1, total: 1, dedupe_key: 'c:wb-attempt',
  questions_json: J([{ qid: 'wb', type: 'written', is_bonus: true, pending: true }, { qid: 'w5', type: 'written', pending: true }]) });
{
  const wa = C._gAnswersSheet();
  C._appendByHeader(wa, { submission_id: 'c:wb-attempt', student_id: S1PHONE, lesson: M1, question_id: 'wb', awarded: 2, max: 3, graded_at: '2026-12-03', kind: 'quiz' });
  C._appendByHeader(wa, { submission_id: 'c:wb-attempt', student_id: S1PHONE, lesson: M1, question_id: 'w5', awarded: 3, max: 4, graded_at: '2026-12-03', kind: 'quiz' });
  C._gRecomputeAttempt(wa, C._headerIndex(wa), 'c:wb-attempt', 'quiz');
  const g2 = C._sheetValuesAsObjects(C._quizResultsSheet()).filter(x => x.dedupe_key === 'c:wb-attempt')[0] || {};
  t('graded online: the bonus written marks add to the score, its max stays out of the total', Number(g2.score) === 6 && Number(g2.total) === 5, J(g2));
}
t('grading knows which written questions of an attempt are bonus', J(C._gBonusQids_('quiz', 'c:wb-attempt')) === J({ wb: true }), J(C._gBonusQids_('quiz', 'c:wb-attempt')));

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
