// Exams solved on paper at the centre, and correcting saved results after a question's marks change.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS, tg, flags, jpg, news, samePhone, buys } = require('./_lessons');

const WB = { qid: 'w3', type: 'written', prompt: 'Extra', max_marks: 4, bonus: true };
const paper = o => quiz(Object.assign({ questions: quiz().questions.concat(WRITTEN, WB) }, o));      // 4.5 marks to choose + 5 written; bonuses worth 3 and 4
const ready = (o) => { const be = start({ props: Object.assign({}, flags, o) }); putQuiz(be, L.prog, paper()); return be; };
const enter = (be, student, o = {}, who) => be.send('admin_centre_record', Object.assign({ lesson: L.prog, student: student.phone, date: '2026-11-30', wrong: [] }, o), who || be.owner);

describe('entering a paper exam', () => {
  it('saves an ordinary quiz result, marked as done at the centre', () => {
    const be = ready(), sara = be.student('سارة محمود', { phone: '01000000002' });
    has(enter(be, sara, { wrong: ['g2'], marks: { w1: 3.5 }, note: 'late' }), { ok: true, updated: false, score: 6, total: 9.5, bonus: 0, date: '2026-11-30', name: 'سارة محمود', wrong: [2, 6] });
    const rows = be.rows('QuizResults'); eq(rows.length, 1); samePhone(rows[0].entered_by, be.owner.phone);
    has(rows[0], { student_id: '01000000002', name: 'سارة محمود', subject: 'programming', lesson: last(L.prog), quiz_title: 'Algorithms quiz', date: '2026-11-30', start_time: '2026-11-30 12:00:00', end_time: '2026-11-30 12:00:00',
      score: 6, total: 9.5, lesson_path: L.prog, source: 'centre', note: 'late', base_score: 2.5, base_total: 4.5, written_awarded: 3.5, written_max: 5 });
    eq(JSON.parse(rows[0].questions_json).map(q => [q.qid, q.is_correct]), [['0', true], ['g2', false], ['g3', true], ['g4', true], ['g5', false], ['w1', false], ['w3', false]]);
    has(be.send('get_my_results', {}, sara).quiz_results[0], { score: 6, total: 9.5 });
  });

  it('nothing wrong is full marks; a bonus counts only when ticked, and marks above the maximum are extra', () => {
    const be = ready(), s = n => be.student(n), marks = o => { const r = enter(be, s('S'), o); return [r.score, r.total, r.bonus]; };
    eq(marks({}), [9.5, 9.5, 0]); eq(marks({ bonus_right: ['g5'], marks: { w3: 2 } }), [14.5, 9.5, 5]); eq(marks({ marks: { w1: 6 } }), [10.5, 9.5, 1]); eq(marks({ wrong: ['0', 'g2', 'g3', 'g4', 'w1'] }), [0, 9.5, 0]);
  });

  it('entering the same exam and day again corrects the row; another day or student is another row', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); enter(be, sara, { wrong: ['g2'], note: 'x' }); has(enter(be, sara, { wrong: ['0'], marks: { w1: 2 } }), { updated: true, score: 5.5 });
    eq(be.rows('QuizResults').length, 1); has(be.rows('QuizResults')[0], { score: 5.5, base_score: 3.5, written_awarded: 2, note: '', student_id: sara.phone }); enter(be, sara, { date: '2026-11-29' }); enter(be, mona); eq(be.rows('QuizResults').length, 3);
  });

  it('without a date it is today in Cairo', () => { const be = ready(); be.setNow('2026-12-01T22:30:00Z'); eq(enter(be, be.student('Sara'), { date: '' }).date, '2026-12-02'); });

  it('the student is found however the phone is typed, and must have an account', () => {
    const be = ready(), sara = be.student('Sara', { phone: '01000000002' }); has(enter(be, { phone: '+20 1000000002' }), { ok: true, name: 'Sara' }); refusedQuietly(be, () => enter(be, { phone: '01012345678' }), /not registered/); refusedQuietly(be, () => enter(be, { phone: '' }), /student/);
  });

  it('refuses a question that is not in the exam, bad marks, a badly written date and an exam without questions', () => {
    const be = ready(), sara = be.student('Sara'); [{ wrong: ['g99'] }, { wrong: 'g2' }, { marks: { g99: 1 } }, { bonus_right: ['g99'] }, { marks: { w1: -1 } }, { marks: { w1: 'x' } }, { date: '30/11/2026' }].forEach(o => refusedQuietly(be, () => enter(be, sara, o), null, JSON.stringify(o)));
    refusedQuietly(be, () => enter(be, sara, { lesson: L.prog2 }), /no questions/);
  });

  it('tells the teacher who, the score, what was wrong and who entered it', () => {
    const be = ready(tg), p = cast(be, 'programming'), about = () => news(be, /Centre exam/); enter(be, p.student, { wrong: ['g2', 'g4'], note: 'a < b' }, p.assistant); const t = about()[0].text;
    ['recorded', 'Sara Student', 'Algorithms', '6.5/9.5 (68%)', 'Wrong: 2, 4', 'a &lt; b', 'Amal Assistant'].forEach(x => ok(t.includes(x), x + ' is missing from: ' + t)); enter(be, p.student, {}); ok(/corrected/.test(about()[1].text) && /No mistakes/.test(about()[1].text), about()[1].text); eq(about().map(m => m.chat), ['111', '111']);
  });

  it('two exams with the same folder name in different grades are two results', () => {
    const be = start(), sara = be.student('Sara', { year: 'Prep 3' }); [L.sciPrep, L.sciSec].forEach(l => { putQuiz(be, l, paper({ subject: 'science', lesson: last(l) })); has(enter(be, sara, { lesson: l }), { ok: true, updated: false }); }); eq(be.rows('QuizResults').map(r => r.lesson_path), [L.sciPrep, L.sciSec]);
  });
});

describe('choosing the exam', () => {
  it('lists the exams that have questions, newest first, and says which are the caller\'s own', () => {
    const be = start(), p = cast(be, 'math'); eq(be.send('admin_centre_exams', {}, be.owner).exams, []); putQuiz(be, L.prog, paper()); be.wait({ hours: 1 }); putQuiz(be, L.math, paper({ subject: 'math', title: '' })); putQuiz(be, L.prog2, { title: 'Empty', questions: [] });
    const r = quietly(be, () => be.send('admin_centre_exams', {}, be.owner)); eq(r.exams.map(e => [e.lesson, e.subject, e.questions, e.updated_at, e.mine]), [[L.math, 'math', 7, '2026-12-01 13:00:00', false], [L.prog, 'programming', 7, '2026-12-01 12:00:00', true]]); eq(r.exams[1].title, 'Algorithms quiz'); ok(/Linear Equations/.test(r.exams[0].title));
    [p.teacher, p.helper].forEach(w => { const t = be.send('admin_centre_exams', {}, w); eq(t.exams.map(e => [e.lesson, e.mine]), [[L.math, true]]); eq(t.my_subjects, ['math']); }); eq(be.send('admin_centre_exams', {}, p.otherTeacher).exams, []); turnedAway(be, p, ['nobody', 'badToken', 'oldOwner', 'student'], 'admin_centre_exams', {});
  });

  it('shows its questions numbered as printed, with the right answers', () => {
    const be = ready(), x = quietly(be, () => be.send('admin_centre_exam', { lesson: L.prog }, be.owner)).exam; has(x, { lesson: L.prog, title: 'Algorithms quiz', subject: 'programming' });
    eq(x.questions.map(q => [q.n, q.qid, q.type, q.correct_answer, q.marks || q.max, !!q.bonus]), [[1, '0', 'mcq', '4', 1, false], [2, 'g2', 'mcq', '2, 5', 2, false], [3, 'g3', 'truefalse', 'False', 0.5, false], [4, 'g4', 'match', 'Egypt: Cairo; France: Paris', 1, false], [5, 'g5', 'mcq', 'yes', 3, true], [6, 'w1', 'written', '', 5, false], [7, 'w3', 'written', '', 4, true]]);
    eq([x.questions[0].prompt, x.questions[0].options], ['What is 2 + 2?', ['3', '4']]); refusedQuietly(be, () => be.send('admin_centre_exam', { lesson: L.prog2 }, be.owner), /no questions/);
  });

  it('the questions and answers are for staff of that subject only', () => {
    const be = start(), p = cast(be, 'math'); putQuiz(be, L.math, paper()); putQuiz(be, L.prog, paper()); buys(be, p.student, L.math); turnedAway(be, p, STRANGERS, 'admin_centre_exam', { lesson: L.math }); turnedAway(be, p, ['teacher', 'helper'], 'admin_centre_exam', { lesson: L.prog });
    const data = { lesson: L.math, student: p.student.phone, wrong: [], date: '2026-11-30' }; turnedAway(be, p, STRANGERS, 'admin_centre_record', data); turnedAway(be, p, ['teacher', 'helper'], 'admin_centre_record', Object.assign({}, data, { lesson: L.prog }));
    [p.teacher, p.helper, p.assistant, be.owner].forEach(w => { has(be.send('admin_centre_exam', { lesson: L.math }, w), { ok: true }); has(be.send('admin_centre_record', data, w), { ok: true, score: 9.5 }); }); const mona = be.student('Mona'); turnedAway(be, p, ['teacher', 'helper'], 'admin_centre_record', Object.assign({}, data, { student: mona.phone }));
  });
});

describe('correcting saved results after a question\'s marks change', () => {
  const online = (be, who, id, answers, o = {}) => has(be.send('upload_quiz_result', Object.assign({ client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Algorithms quiz', name: who.name, start_time: '2026-12-01T09:50:00Z', end_time: '2026-12-01T09:59:00Z', answers }, o), who), { ok: true });
  const change = (be, fn, lesson = L.prog, base) => { const q = base || paper(); fn(q.questions); putQuiz(be, lesson, q); };
  const again = (be, o = {}, who, lesson = L.prog) => be.send('admin_remark_saved', Object.assign({ lesson }, o), who || be.owner), scores = be => be.rows('QuizResults').map(r => r.score + '/' + r.total);

  it('first shows what would change without changing it, then changes it, once', () => {
    const be = ready(tg), sara = be.student('Sara'), mona = be.student('Mona'); online(be, sara, 'attempt-sara', RIGHT); online(be, mona, 'attempt-mona', [{ i: 0, v: 1 }]); change(be, q => { q[1].marks = 3; });
    const dry = quietly(be, () => again(be)); has(dry, { ok: true, applied: false, checked: 2, matched: 2, changed: 2, skipped: 0, unclear: 0 }); has(dry.examples[0], { name: 'Sara', date: '2026-12-01', source: 'online', before: '7.5/4.5', after: '8.5/5.5' });
    has(again(be, { apply: true }), { applied: true, changed: 2 }); eq(scores(be), ['8.5/5.5', '1/5.5']); eq(JSON.parse(be.rows('QuizResults')[0].questions_json)[1].marks, 3); const m = news(be, /Marks recalculated/); eq(m.length, 1); ok(m[0].text.includes('2 saved results updated') && m[0].text.includes('Algorithms'), m[0].text);
    has(quietly(be, () => again(be, { apply: true })), { changed: 0 });
  });

  it('keeps the marks the teacher gave by hand, online and at the centre', () => {
    const be = ready(), sara = be.student('Sara'); be.send('admin_set_written_models', { lesson: L.prog, models: [{ question_id: 'w1', max_marks: 5 }] }, be.app); online(be, sara, 'attempt-sara', RIGHT);
    be.send('upload_written_image', { kind: 'quiz', lesson_path: L.prog, attempt_id: 'attempt-sara', question_id: 'w1', image_id: 'image-0001', data_base64: jpg() }, sara); has(be.send('admin_grade_written', { submission_id: 'c:attempt-sara', question_id: 'w1', awarded: 4 }, be.owner), { ok: true }); enter(be, sara, { wrong: ['0'], marks: { w1: 2 } }); eq(scores(be), ['11.5/9.5', '5.5/9.5']);
    change(be, q => { q[1].marks = 1; }); again(be, { apply: true }); eq(scores(be), ['10.5/8.5', '4.5/8.5']); eq(be.rows('QuizResults').map(r => [r.base_score, r.base_total, r.written_awarded]), [[6.5, 3.5, 4], [2.5, 3.5, 2]]);
    has(be.send('admin_grade_written', { submission_id: 'c:attempt-sara', question_id: 'w1', awarded: 5 }, be.owner), { ok: true }); eq(scores(be)[0], '11.5/8.5', 'marking afterwards starts from the corrected part');
  });

  it('follows a question that was moved, and a question that is gone keeps its old marks', () => {
    const be = ready(), sara = be.student('Sara'); online(be, sara, 'attempt-sara', RIGHT.slice(0, 2)); eq(scores(be), ['3/4.5']); change(be, q => { q[1].marks = 4; q.reverse(); }); has(again(be, { apply: true }), { changed: 1, partial: 0 }); eq(scores(be), ['5/6.5']);
    change(be, q => { q[0].marks = 2; q.splice(1, 1); }); has(again(be, { apply: true }), { changed: 1, partial: 1 }); eq(scores(be), ['6/7.5']);
  });

  it('a question turned into a bonus leaves the total', () => { const be = ready(), sara = be.student('Sara'); online(be, sara, 'attempt-sara', RIGHT.slice(0, 2)); change(be, q => { q[1].bonus = true; }); again(be, { apply: true }); eq(scores(be), ['3/2.5']); });

  it('never touches the other grade\'s exam with the same folder name, and leaves a result it cannot place', () => {
    const be = start({ props: flags }), sara = be.student('Sara', { year: 'Senior 1' }); [L.sciPrep, L.sciSec].forEach((l, i) => { putQuiz(be, l, paper({ subject: 'science', lesson: last(l), title: 'T' })); online(be, sara, 'attempt-000' + i, RIGHT, { subject: 'science', lesson: last(l), lesson_path: l, quiz_title: 'T' }); });
    const old = be.student('Old', { year: 'Senior 2' }); online(be, old, 'attempt-old1', RIGHT, { subject: 'science', lesson: last(L.sciSec), lesson_path: undefined, quiz_title: 'T' }); be.edit('QuizResults', { dedupe_key: 'c:attempt-old1' }, { score: 7.5, total: 4.5, questions_json: be.rows('QuizResults')[0].questions_json });
    change(be, q => { q[1].marks = 3; }, L.sciSec, paper({ subject: 'science', lesson: last(L.sciSec), title: 'T' })); has(again(be, { apply: true }, null, L.sciSec), { changed: 1, unclear: 1 }); eq(scores(be), ['7.5/4.5', '8.5/5.5', '7.5/4.5']);
  });

  it('an old result with only the short lesson name belongs to the exam of the student\'s own year', () => {
    const be = start({ props: flags }), exam = l => paper({ subject: 'science', lesson: last(l), title: 'T' }); [L.sciPrep, L.sciSec].forEach(l => putQuiz(be, l, exam(l)));
    const prep = be.student('Prep', { year: 'Prep 3' }), senior = be.student('Senior', { year: 'Senior 1' });
    online(be, prep, 'attempt-full', RIGHT, { subject: 'science', lesson: last(L.sciPrep), lesson_path: L.sciPrep, quiz_title: 'T' }); const answers = be.rows('QuizResults')[0].questions_json;
    [[prep, 'attempt-prep'], [senior, 'attempt-senior']].forEach(([who, id]) => { online(be, who, id, RIGHT, { subject: 'science', lesson: last(L.sciSec), lesson_path: undefined, quiz_title: 'T' }); be.edit('QuizResults', { dedupe_key: 'c:' + id }, { score: 7.5, total: 4.5, questions_json: answers }); });
    change(be, q => { q[1].marks = 3; }, L.sciSec, exam(L.sciSec)); has(again(be, { apply: true }, null, L.sciSec), { changed: 1, unclear: 0 }); eq(scores(be), ['7.5/4.5', '7.5/4.5', '8.5/5.5']);
    change(be, q => { q[1].marks = 4; }, L.sciPrep, exam(L.sciPrep)); has(again(be, { apply: true }, null, L.sciPrep), { changed: 2, unclear: 0 }); eq(scores(be), ['9.5/6.5', '9.5/6.5', '8.5/5.5']);
  });

  it('is for the owner and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math'); [L.math, L.prog].forEach(l => putQuiz(be, l, paper())); turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_remark_saved', { lesson: L.math, apply: true }); has(again(be, {}, p.teacher, L.math), { ok: true, checked: 0 }); turnedAway(be, p, ['teacher'], 'admin_remark_saved', { lesson: L.prog }); refusedQuietly(be, () => again(be, {}, null, L.prog2), /no questions/);
  });
});
finish();
