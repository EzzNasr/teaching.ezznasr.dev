// The teacher marking handwritten answers: the queue, the marks, and what they do to the student's score.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS, flags, jpg, buys } = require('./_lessons');

const W2 = { qid: 'w2', type: 'written', prompt: 'Draw it', max_marks: 2 }, WB = { qid: 'w3', type: 'written', prompt: 'Extra', max_marks: 4, bonus: true };
const MODELS = [{ question_id: 'w1', max_marks: 5, model_answer: 'SECRET-MODEL خطوة', prompt: 'Prove it' }, { question_id: 'w2', max_marks: 2, model_answer: '', prompt: 'Draw it' }, { question_id: 'w3', max_marks: 4, model_answer: 'x', prompt: 'Extra' }];
const models = (be, lesson, list) => has(be.send('admin_set_written_models', { lesson, models: list || MODELS }, be.app), { ok: true });
const ready = (lesson = L.prog, subject = 'programming') => { const be = start({ props: flags }); putQuiz(be, lesson, quiz({ subject, lesson: last(lesson), questions: quiz().questions.concat(WRITTEN, W2, WB) })); models(be, lesson); return be; };
/** A student hands in the quiz (all right: 7.5 of 4.5) with photos for the given questions. */
const sit = (be, who, id, qs = ['w1', 'w2'], lesson = L.prog) => {
  has(be.send('upload_quiz_result', { client_id: id, subject: lesson.split('/')[0], lesson: last(lesson), lesson_path: lesson, quiz_title: 'Algorithms quiz', name: who.name, start_time: '2026-12-01T09:50:00Z', end_time: '2026-12-01T09:59:00Z', answers: RIGHT }, who), { ok: true });
  qs.forEach((q, i) => has(be.send('upload_written_image', { kind: 'quiz', lesson_path: lesson, attempt_id: id, question_id: q, image_id: 'image-000' + i, data_base64: jpg() }, who), { ok: true }));
};
const mark = (be, awarded, o = {}, who) => be.send('admin_grade_written', Object.assign({ submission_id: 'c:attempt-sara', question_id: 'w1', awarded }, o), who || be.owner);
const queue = (be, o = {}, who) => be.send('admin_grading_queue', o, who || be.owner);
const result = (be, id = 'attempt-sara', tab = 'QuizResults') => be.rows(tab).find(r => r.dedupe_key === 'c:' + id);

describe('marking a written answer', () => {
  it('adds its marks to the score and its maximum to the total, and saves who and when', () => {
    const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara'); be.wait({ hours: 2 });
    has(mark(be, 3.5, { note: 'أحسنت، راجع الخطوة ٢' }), { ok: true, submission_id: 'c:attempt-sara', question_id: 'w1', awarded: 3.5, max: 5 });
    has(be.rows('WrittenAnswers').find(r => r.question_id === 'w1'), { awarded: 3.5, max: 5, note: 'أحسنت، راجع الخطوة ٢', graded_at: '2026-12-01 14:00:00' });
    has(result(be), { score: 11, total: 9.5, base_score: 7.5, base_total: 4.5, written_awarded: 3.5, written_max: 5 });
    has(JSON.parse(result(be).questions_json).find(q => q.qid === 'w1'), { awarded: 3.5, max: 5, note: 'أحسنت، راجع الخطوة ٢', pending: false, is_correct: false, partial: true });
  });

  it('marking again, even with other marks, never counts an answer twice', () => {
    const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara'); mark(be, 3); mark(be, 3); mark(be, 5); has(result(be), { score: 12.5, total: 9.5 }); mark(be, 1, { question_id: 'w2' }); has(result(be), { score: 13.5, total: 11.5, written_awarded: 6, written_max: 7 }); mark(be, 0); has(result(be), { score: 8.5, total: 11.5, base_score: 7.5, base_total: 4.5 });
  });

  it('a bonus written question adds to the score and not to the total', () => { const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara', ['w1', 'w3']); mark(be, 5); mark(be, 4, { question_id: 'w3' }); has(result(be), { score: 16.5, total: 9.5 }); });

  it('the student sees her marks and the note, never the model answer', () => {
    const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara'); mark(be, 5, { note: 'Perfect' }); const v = be.send('get_quiz_review', { lesson_path: L.prog }, sara);
    has(v.review, { score: 12.5, total: 9.5, pending: 1 }); has(v.review.items[5], { status: 'graded', awarded: 5, max: 5, note: 'Perfect', is_correct: true }); has(v.review.items[6], { status: 'pending' });
    [v, be.send('get_quiz', { lesson: L.prog }, sara), be.send('get_my_results', {}, sara)].forEach(r => ok(!/SECRET-MODEL/.test(JSON.stringify(r))));
  });

  it('changes only the attempt that was marked', () => { const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); sit(be, mona, 'attempt-mona'); sit(be, sara, 'attempt-sara'); mark(be, 5); has(result(be, 'attempt-mona'), { score: 7.5, total: 4.5 }); has(result(be), { score: 12.5 }); });

  it('refuses marks above the maximum, below zero or missing, and an answer that does not exist', () => {
    const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara'); refusedQuietly(be, () => mark(be, 5.5), /more than 5/); [-1, 'x', '', undefined].forEach(a => refusedQuietly(be, () => mark(be, a), /number/));
    refusedQuietly(be, () => mark(be, 1, { submission_id: 'c:other' }), /not found/); refusedQuietly(be, () => mark(be, 1, { question_id: '' }), /Missing/); refusedQuietly(be, () => mark(be, 1, { student: '01012345678' }), /not found/);
  });

  it('refuses while nobody has said what the question is worth', () => { const be = start({ props: flags }), sara = be.student('Sara'); putQuiz(be, L.prog, quiz({ questions: [WRITTEN].concat(quiz().questions) })); sit(be, sara, 'attempt-sara', ['w1']); refusedQuietly(be, () => mark(be, 1), /max marks/); });

  it('homework: the marks join the homework score', () => {
    const be = start({ props: flags }), sara = be.student('Sara'); models(be, L.prog, [MODELS[0]]);
    be.send('upload_submission', { client_id: 'homework-0001', subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, name: 'Sara', submission_type: 'graded', submitted_time: '2026-12-01T09:59:00Z', answers: [{ id: 'q1', type: 'mcq', is_correct: true }, { id: 'w1', type: 'written', max: 5 }] }, sara);
    be.send('upload_written_image', { kind: 'assignment', lesson_path: L.prog, attempt_id: 'homework-0001', question_id: 'w1', image_id: 'image-0001', data_base64: jpg() }, sara);
    has(queue(be).items[0], { kind: 'homework', submission_id: 'c:homework-0001' }); has(mark(be, 4, { submission_id: 'c:homework-0001' }), { ok: true }); const r = result(be, 'homework-0001', 'Submissions');
    has(r, { score: 5, total: 6, base_score: 1, base_total: 1, written_awarded: 4, written_max: 5 }); const a = JSON.parse(r.answers_json); eq(a.length, 2); has(a[1], { id: 'w1', awarded: 4, max: 5, partial: true });
  });

  it('every change of marks leaves a line in the log: before and after', () => {
    const be = ready(), sara = be.student('Sara'); sit(be, sara, 'attempt-sara'); mark(be, 2, { note: 'a' }); mark(be, 3, { note: 'b' });
    const log = be.rows('AuditLog').filter(r => r.action === 'grade_written'); eq(log.map(r => [JSON.parse(r.before), JSON.parse(r.after)]), [[{ awarded: null, note: '' }, { awarded: 2, note: 'a' }], [{ awarded: 2, note: 'a' }, { awarded: 3, note: 'b' }]]); eq(JSON.parse(log[0].target), { submission_id: 'c:attempt-sara', question_id: 'w1' });
  });

  it('is for the owner, his assistant, and the lesson\'s teacher and helper', () => {
    const be = ready(), p = cast(be, 'programming'); buys(be, p.student, L.prog); sit(be, p.student, 'attempt-sara'); turnedAway(be, p, STRANGERS, 'admin_grade_written', { submission_id: 'c:attempt-sara', question_id: 'w1', awarded: 1 });
    [be.owner, p.assistant, p.teacher, p.helper].forEach((w, i) => { has(mark(be, i + 1, {}, w), { ok: true }); eq(result(be).score, 8.5 + i, w.name); });
  });

  it('marks and queue are a switched-off feature, not an error, until grading is on', () => { const be = start(); [['admin_grading_queue', {}], ['admin_grade_written', { submission_id: 'c:x', question_id: 'w1', awarded: 1 }]].forEach(([a, d]) => has(quietly(be, () => be.send(a, d, be.owner)), { ok: false, disabled: true })); });
});

describe('the marking queue', () => {
  const two = () => { const be = ready(); putQuiz(be, L.prog2, quiz({ questions: quiz().questions.concat(WRITTEN) })); const sara = be.student('Sara', { year: 'Senior 1' }), mona = be.student('Mona', { year: 'Senior 2' }); sit(be, sara, 'attempt-sara'); sit(be, mona, 'attempt-mona', ['w1'], L.prog2); mark(be, 2, { question_id: 'w2', note: 'ok' }); return { be, sara, mona }; };
  const ids = r => r.items.map(i => i.name + ' ' + i.question_id);

  it('shows what is waiting, with everything the teacher needs beside the photo', () => {
    const { be, sara } = two(), r = quietly(be, () => queue(be)); eq(r.counts, { pending: 2, graded: 1 }); eq(ids(r), ['Sara w1', 'Mona w1']);
    has(r.items[0], { submission_id: 'c:attempt-sara', kind: 'quiz', student_id: sara.phone, student: sara.phone, year: 'Senior 1', lesson: L.prog, prompt: 'Prove it', model_answer: 'SECRET-MODEL خطوة', max: 5, awarded: null, note: '', graded_at: '', has_image: true, image_count: 1 });
  });

  it('can be narrowed by state, lesson, student, year and group', () => {
    const { be, sara, mona } = two(); be.send('admin_group_add', { group: 'B', phone: mona.phone }, be.owner);
    eq(ids(queue(be, { status: 'graded' })), ['Sara w2']); has(queue(be, { status: 'graded' }).items[0], { awarded: 2, note: 'ok', graded_at: '2026-12-01 12:00:00' }); eq(ids(queue(be, { status: 'all' })), ['Sara w1', 'Sara w2', 'Mona w1']); eq(ids(queue(be, { lesson: L.prog2 })), ['Mona w1']);
    eq(ids(queue(be, { student: '+2' + sara.phone })), ['Sara w1']); eq(ids(queue(be, { year: 'Senior 2' })), ['Mona w1']); eq(ids(queue(be, { group: 'b' })), ['Mona w1']); refusedQuietly(be, () => queue(be, { status: 'late' }), /status/);
  });

  it('is empty before the first photo', () => { const be = start({ props: flags }); eq(queue(be), { ok: true, items: [], truncated: false, counts: { pending: 0, graded: 0 } }); });

  it('a teacher and his helper see their own subject only; strangers see nothing', () => {
    const be = ready(L.math, 'math'), p = cast(be, 'math'); buys(be, p.student, L.math); putQuiz(be, L.prog, quiz({ questions: quiz().questions.concat(WRITTEN) })); sit(be, p.student, 'attempt-math', ['w1'], L.math); sit(be, p.student, 'attempt-sara', ['w1']);
    [p.teacher, p.helper].forEach(w => { const r = queue(be, {}, w); eq(r.items.map(i => i.lesson), [L.math]); eq(r.counts, { pending: 1, graded: 0 }); }); [be.owner, p.assistant].forEach(w => eq(queue(be, {}, w).items.length, 2));
    eq(queue(be, {}, p.otherTeacher).items, []); eq(queue(be, {}, p.otherTeacher).counts, { pending: 0, graded: 0 }); turnedAway(be, p, ['nobody', 'badToken', 'oldOwner', 'student'], 'admin_grading_queue', {}); turnedAway(be, p, ['teacher', 'helper'], 'admin_grade_written', { submission_id: 'c:attempt-sara', question_id: 'w1', awarded: 1 });
  });
});

describe('model answers and maximum marks', () => {
  it('are saved per lesson and question, updated in place, and read back', () => {
    const be = start(); eq(be.send('admin_set_written_models', { lesson: L.prog, models: MODELS }, be.app), { ok: true, lesson: L.prog, added: 3, updated: 0 }); eq(be.columns('WrittenModels'), ['lesson', 'question_id', 'max_marks', 'model_answer', 'prompt', 'updated_at']);
    eq(be.rows('WrittenModels')[0], { lesson: L.prog, question_id: 'w1', max_marks: 5, model_answer: 'SECRET-MODEL خطوة', prompt: 'Prove it', updated_at: '2026-12-01 12:00:00' }); models(be, L.prog2, [MODELS[0]]); be.wait({ minutes: 1 });
    has(be.send('admin_set_written_models', { lesson: L.prog, models: [Object.assign({}, MODELS[0], { max_marks: 6 })] }, be.app), { added: 0, updated: 1 }); eq(be.rows('WrittenModels').map(r => [r.lesson, r.question_id, r.max_marks]), [[L.prog, 'w1', 6], [L.prog, 'w2', 2], [L.prog, 'w3', 4], [L.prog2, 'w1', 5]]);
    eq(be.send('admin_get_written_models', { lesson: L.prog2 }, be.app), { ok: true, lesson: L.prog2, models: [MODELS[0]] }); eq(be.send('admin_get_written_models', { lesson: L.math }, be.app).models, []);
  });

  it('refuses one bad question without saving the others', () => { const be = start(), bad = o => refusedQuietly(be, () => be.send('admin_set_written_models', { lesson: L.prog, models: [MODELS[0], Object.assign({}, MODELS[1], o)] }, be.app)); [{ question_id: '' }, { question_id: 'a b' }, { max_marks: 0 }, { max_marks: 101 }, { max_marks: 'x' }, { model_answer: 'x'.repeat(5001) }].forEach(bad); refusedQuietly(be, () => be.send('admin_set_written_models', { lesson: L.prog }, be.app), /list/); });

  it('are saved by the owner, Quiz Maker and the subject\'s teacher; assistants may read them; students never', () => {
    const be = start(), p = cast(be, 'math'), data = { lesson: L.math, models: MODELS }; turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_written_models', data); has(be.send('admin_set_written_models', data, p.teacher), { ok: true }); turnedAway(be, p, ['teacher'], 'admin_set_written_models', { lesson: L.prog, models: MODELS });
    turnedAway(be, p, STRANGERS, 'admin_get_written_models', { lesson: L.math }); [p.teacher, p.helper, p.assistant, be.owner].forEach(w => eq(be.send('admin_get_written_models', { lesson: L.math }, w).models.length, 3)); turnedAway(be, p, ['teacher', 'helper'], 'admin_get_written_models', { lesson: L.prog });
  });
});

describe('model answers that name a question twice', () => {
  it('keep one row for it, holding the last one given', () => {
    const be = ready(); models(be, L.prog2, MODELS.concat(Object.assign({}, MODELS[0], { model_answer: 'the newer one' })));
    eq(be.rows('WrittenModels').filter(r => r.lesson === L.prog2 && r.question_id === 'w1').map(r => r.model_answer), ['the newer one']);
  });
});
finish();
