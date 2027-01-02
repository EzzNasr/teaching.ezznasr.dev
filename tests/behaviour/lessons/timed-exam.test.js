// A quiz with a time limit: one try per student, the server keeps the clock, and it locks when it ends or is handed in.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, cast, tg, flags, jpg, news, buys } = require('./_lessons');

const exam = (minutes = 120, over = {}) => quiz(Object.assign({ title: 'Mid-Year Exam', time_limit_min: minutes, questions: quiz().questions.concat(WRITTEN) }, over));
const ready = (minutes, props) => { const be = start({ props: Object.assign({}, flags, props) }); putQuiz(be, L.prog, exam(minutes)); return be; };
const page = (be, who) => be.send('get_quiz', { lesson: L.prog }, who);
const begin = (be, who) => be.send('start_exam', { lesson_path: L.prog }, who);
const hand = (be, who, id, over = {}) => be.send('upload_quiz_result', Object.assign({ client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Mid-Year Exam', name: who.name,
  start_time: '2026-12-01T09:00:00Z', end_time: '2026-12-01T09:01:00Z', answers: RIGHT }, over), who);
const MIN = 60000;

describe('before the start', () => {
  it('a signed-in student is told the time and the number of questions, and gets no question', () => {
    const be = ready(), sara = be.student('Sara'), r = quietly(be, () => page(be, sara));
    eq(r.timed, { state: 'ready', minutes: 120, count: 6 }); eq([r.locked, r.quiz.title, r.quiz.questions], [false, 'Mid-Year Exam', []]);
  });

  it('somebody not signed in, or signed in elsewhere since, gets nothing and cannot start', () => {
    const be = ready(), sara = be.student('Sara'), old = { creds: { student_id: sara.creds.student_id, session_token: 'an-old-session' } };
    const a = quietly(be, () => page(be, null)), b = quietly(be, () => page(be, old)); eq([a.locked, a.quiz, b.locked, b.quiz, b.session_replaced], [true, undefined, true, undefined, true]);
    refusedQuietly(be, () => begin(be, null)); refusedQuietly(be, () => begin(be, old));
  });

  it('a locked exam cannot be started, and answers cannot be sent without starting', () => {
    const be = ready(), sara = be.student('Sara'); refused(hand(be, sara, 'attempt-0001'), /Start the exam/); eq(be.rows('QuizResults').length, 0);
    be.send('admin_set_quiz_lock', { lesson: L.prog, locked: true }, be.owner); const r = begin(be, sara); eq([r.locked, r.quiz], [true, undefined]); eq(be.rows('ExamStarts').length, 0);
  });
});

describe('the clock', () => {
  it('starts once: a refresh, another device or a second press of Start never restarts it', () => {
    const be = ready(), sara = be.student('Sara'), first = begin(be, sara); eq([first.timed.state, first.timed.remaining_ms, first.quiz.questions.length], ['running', 120 * MIN, 6]);
    be.wait({ minutes: 30 }); [page(be, sara), begin(be, sara)].forEach(r => { eq([r.timed.state, r.timed.remaining_ms, r.timed.attempt_id], ['running', 90 * MIN, first.timed.attempt_id]); eq(r.quiz.questions.length, 6); });
    eq(be.rows('ExamStarts').length, 1); has(be.rows('ExamStarts')[0], { student_id: sara.phone, lesson: L.prog, started_at: '2026-12-01 12:00:00', minutes: 120, submitted_at: '' });
  });

  it('the questions come without answers or explanations', () => { const be = ready(), sara = be.student('Sara'), text = JSON.stringify([begin(be, sara), page(be, sara)]); ok(!/SECRET-WHY|"correct"|model_answer/.test(text)); });

  it('each student has their own clock', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); begin(be, sara); be.wait({ minutes: 50 }); eq(page(be, mona).timed.state, 'ready'); eq(begin(be, mona).timed.remaining_ms, 120 * MIN); eq(page(be, sara).timed.remaining_ms, 70 * MIN);
  });

  it('when the time ends the exam is over and cannot be started again', () => {
    const be = ready(45), sara = be.student('Sara'); begin(be, sara); be.wait({ minutes: 45 });
    [page(be, sara), begin(be, sara)].forEach(r => eq([r.timed.state, r.timed.remaining_ms, !!r.timed.submitted], ['over', 0, false])); eq(be.rows('ExamStarts').length, 1);
  });

  it('a new limit does not change an exam already running; the owner can give one student more time, or a new try, in the sheet', () => {
    const be = ready(60), sara = be.student('Sara'); begin(be, sara); putQuiz(be, L.prog, exam(10)); be.wait({ minutes: 20 }); eq(page(be, sara).timed.remaining_ms, 40 * MIN);
    be.deleteRows('ExamStarts', { student_id: sara.phone }); be.wait({ minutes: 1 }); eq(page(be, sara).timed, { state: 'ready', minutes: 10, count: 6 });
  });
});

describe('handing in', () => {
  it('is marked by the server, with the server\'s own times, and locks the exam', () => {
    const be = ready(120, tg), sara = be.student('Sara'), id = begin(be, sara).timed.attempt_id; be.wait({ minutes: 100 }); has(hand(be, sara, id, { score: 999, total: 999 }), { ok: true });
    has(be.rows('QuizResults')[0], { score: 7.5, total: 4.5, start_time: '2026-12-01 12:00:00', end_time: '2026-12-01 13:40:00' });
    has(be.rows('ExamStarts')[0], { submitted_at: '2026-12-01 13:40:00', late_min: '' }); const r = page(be, sara); eq([r.timed.state, r.timed.submitted, r.quiz.questions], ['over', true, []]); eq(begin(be, sara).timed.state, 'over');
    eq(be.send('get_quiz_review', { lesson_path: L.prog, client_id: id }, sara).review.score, 7.5); ok(!news(be, /after the time/).length);
  });

  it('a second attempt is refused, and the same one sent twice is kept once', () => {
    const be = ready(), sara = be.student('Sara'), id = begin(be, sara).timed.attempt_id; hand(be, sara, id);
    has(hand(be, sara, id), { ok: true, duplicate: true }); refused(hand(be, sara, 'another-attempt-1'), /only once/); eq(be.rows('QuizResults').length, 1);
  });

  it('answers that arrive at the end are on time; later ones are saved once and the teacher is told', () => {
    const be = ready(60, tg), sara = be.student('Sara'), mona = be.student('Mona'), a = begin(be, sara).timed.attempt_id, b = begin(be, mona).timed.attempt_id;
    be.wait({ minutes: 61 }); has(hand(be, sara, a), { ok: true }); be.wait({ minutes: 24 }); has(hand(be, mona, b), { ok: true });
    eq(be.rows('ExamStarts').map(r => String(r.late_min)), ['', '25']); const late = news(be, /after the time ended/); eq(late.length, 1); ok(/Mona/.test(late[0].text) && /25 min/.test(late[0].text));
  });

  it('needs the live sign-in, and another student cannot use the attempt', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'), id = begin(be, sara).timed.attempt_id;
    refused(be.send('upload_quiz_result', { client_id: id, student_id: sara.phone, lesson: last(L.prog), lesson_path: L.prog, name: 'x', answers: RIGHT })); refused(hand(be, mona, id), /Start the exam/); eq(be.rows('QuizResults').length, 0);
  });

  it('a written photo sent after the answers waits for the teacher', () => {
    const be = ready(), sara = be.student('Sara'), id = begin(be, sara).timed.attempt_id; hand(be, sara, id);
    has(be.send('upload_written_image', { kind: 'quiz', lesson_path: L.prog, attempt_id: id, question_id: 'w1', image_id: 'image-0001', data_base64: jpg(), mime_type: 'image/jpeg' }, sara), { ok: true, count: 1 });
    eq(be.send('get_quiz_review', { lesson_path: L.prog, client_id: id }, sara).review.pending, 1);
  });
});

describe('the limit itself', () => {
  it('an ordinary quiz has no clock and can be taken again', () => {
    const be = start({ props: flags }), sara = be.student('Sara'); putQuiz(be, L.prog, quiz()); const r = page(be, sara); eq([r.timed, r.quiz.questions.length], [undefined, 5]); eq(begin(be, sara).timed, undefined);
    ['attempt-0001', 'attempt-0002'].forEach(id => { be.wait({ minutes: 1 }); has(hand(be, sara, id), { ok: true }); }); eq([be.rows('QuizResults').length, be.rows('ExamStarts').length], [2, 0]);
  });

  it('stays when an editor that does not know it saves the questions, and goes with 0', () => {
    const be = ready(90), sara = be.student('Sara'); putQuiz(be, L.prog, quiz()); be.wait({ minutes: 1 }); eq(page(be, sara).timed.minutes, 90); putQuiz(be, L.prog, quiz({ time_limit_min: 0 })); be.wait({ minutes: 1 }); eq(page(be, sara).timed, undefined);
  });
});

finish();
