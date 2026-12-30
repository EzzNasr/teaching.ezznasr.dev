// Handing in a quiz: what is saved, what the teacher is told, and what the student may look at afterwards.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, tg, flags, news } = require('./_lessons');

// The page as it is when the browser does the marking.
const marked = (o = {}) => Object.assign({ client_id: 'attempt-0001', subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Algorithms quiz', name: 'سارة محمود',
  date: '2026-12-01', start_time: '2026-12-01T09:50:00.000Z', end_time: '2026-12-01T09:58:30.000Z', score: 2, total: 3,
  questions: [{ question: 'a', type: 'mcq', your_answer: 'x', correct_answer: 'x', is_correct: true, chapter: 1 }, { question: 'b', type: 'mcq', your_answer: 'x', correct_answer: 'x', is_correct: true, chapter: 1 },
    { question: 'c', type: 'truefalse', your_answer: 'True', correct_answer: 'False', is_correct: false, chapter: 2 }] }, o);
// The page as it is when the server does the marking: raw answers, no score.
const raw = (answers, o = {}) => { const r = marked(Object.assign({ answers }, o)); delete r.score; delete r.total; delete r.questions; return r; };
const hand = (be, who, data) => be.send('upload_quiz_result', data, who);
const HEAD = ['student_id', 'name', 'subject', 'lesson', 'quiz_title', 'date', 'start_time', 'end_time', 'score', 'total', 'questions_json', 'dedupe_key', 'lesson_path'];

describe('handing in a quiz', () => {
  it('saves one row with the Cairo times, and a full copy on Drive that is not shared', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' });
    has(hand(be, sara, marked()), { ok: true });
    eq(be.columns('QuizResults'), HEAD); const rows = be.rows('QuizResults'); eq(rows.length, 1);
    has(rows[0], { student_id: '01000000002', name: 'سارة محمود', subject: 'programming', lesson: last(L.prog), quiz_title: 'Algorithms quiz', date: '2026-12-01',
      start_time: '2026-12-01 11:50:00', end_time: '2026-12-01 11:58:30', score: 2, total: 3, dedupe_key: 'c:attempt-0001', lesson_path: L.prog });
    eq(JSON.parse(rows[0].questions_json), marked().questions);
    const files = be.files('QUIZ'); eq(files.length, 1); eq(files[0].sharing, null, 'a student\'s result is private');
    has(JSON.parse(files[0].blob.getDataAsString()), { student_id: '01000000002', name: 'سارة محمود', lesson: last(L.prog), start_time: '2026-12-01 11:50:00', score: 2, total: 3, questions: marked().questions });
  });

  it('a quiz started just after midnight in Cairo belongs to the new day', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, marked({ start_time: '2026-12-01T22:30:00Z', end_time: '2026-12-01T22:40:00Z' }));
    has(be.rows('QuizResults')[0], { date: '2026-12-02', start_time: '2026-12-02 00:30:00', end_time: '2026-12-02 00:40:00' });
  });

  it('sent twice, it is saved once, with one file and one message', () => {
    const be = start({ props: tg }), sara = be.student('Sara'); hand(be, sara, marked());
    eq(news(be, /Quiz completed/).length, 1);
    has(quietly(be, () => hand(be, sara, marked({ score: 3 }))), { ok: true, duplicate: true }); eq(be.rows('QuizResults')[0].score, 2);
    has(hand(be, sara, marked({ client_id: 'attempt-0002' })), { ok: true }); eq(be.rows('QuizResults').length, 2, 'a real second try is kept');
  });

  it('sent twice at the same moment, it is still saved once, with one file and one message', () => {
    const be = start({ props: tg }), sara = be.student('Sara'), mona = be.student('Mona'); hand(be, mona, marked({ client_id: 'attempt-0009' })); const before = news(be, /Quiz completed/).length;
    const drive = be.world.folders.QUIZ, save = drive.createFile; let second;        // the second copy arrives while the first is still saving its file
    drive.createFile = function (blob) { drive.createFile = save; second = hand(be, sara, marked()); return save.call(drive, blob); };
    const first = hand(be, sara, marked()); drive.createFile = save; ok(second, 'the second copy was never sent'); eq([first.ok, second.ok], [true, true], 'both pages are told it is saved');
    eq(be.rows('QuizResults').filter(r => r.student_id === sara.phone).length, 1); eq(be.files('QUIZ').length, 2); eq(news(be, /Quiz completed/).length - before, 1);
  });

  it('an old page without an attempt number is recognised by student, lesson and start time', () => {
    const be = start(), sara = be.student('Sara'), mona = be.student('Mona'), old = o => marked(Object.assign({ client_id: undefined }, o));
    hand(be, sara, old()); has(quietly(be, () => hand(be, sara, old())), { duplicate: true });
    hand(be, mona, old()); hand(be, sara, old({ start_time: '2026-12-01T09:55:00Z' })); eq(be.rows('QuizResults').length, 3);
  });

  it('when the server is busy nothing is lost: the page is told to try again, and the same attempt is then saved once', () => {
    const be = start({ props: tg }), sara = be.student('Sara'); be.world.lock.busy = true;
    has(refusedQuietly(be, () => hand(be, sara, marked()), /busy/), { retryable: true });
    be.world.lock.busy = false; has(hand(be, sara, marked()), { ok: true }); eq([be.rows('QuizResults').length, be.files('QUIZ').length], [1, 1]);
  });

  it('when Drive refuses the file no row is saved, so sending again works', () => {
    const be = start(), sara = be.student('Sara'); be.world.driveFails = 'Service error: Drive'; refusedQuietly(be, () => hand(be, sara, marked()), /Drive/);
    be.world.driveFails = null; has(hand(be, sara, marked()), { ok: true }); eq(be.rows('QuizResults').length, 1);
  });

  it('must come from a signed-in student, using her own live session', () => {
    const be = start(), sara = be.student('Sara'), mona = be.student('Mona');
    refusedQuietly(be, () => hand(be, null, marked()), /sign in/);
    refusedQuietly(be, () => hand(be, { creds: { student_id: sara.phone, session_token: mona.creds.session_token } }, marked()), /log in/);
    be.signIn(sara); refusedQuietly(be, () => hand(be, sara, marked()), /log in/);
  });

  it('the full lesson path is saved only when it really is this lesson', () => {
    const be = start(), sara = be.student('Sara');
    [L.prog2, 'math/sat/' + last(L.prog), last(L.prog), undefined].forEach((lesson_path, i) => { hand(be, sara, marked({ client_id: 'attempt-100' + i, lesson_path })); });
    eq(be.rows('QuizResults').map(r => r.lesson_path), ['', '', '', '']); eq(be.rows('QuizResults').length, 4);
  });

  it('names and titles that look like numbers or formulas stay as typed', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, marked({ name: '007', quiz_title: '=1+1' })); has(be.rows('QuizResults')[0], { name: '007', quiz_title: '=1+1' });
  });
});

describe('the teacher\'s message about a finished quiz', () => {
  it('says who, which lesson and the score, once', () => {
    const be = start({ props: Object.assign({}, tg, { TELEGRAM_ADMIN_CHAT_ID: '111, 222' }) }), sara = be.student('Sara'); hand(be, sara, marked({ name: 'Sara <b>' }));
    const m = news(be, /Quiz completed/); eq(m.map(x => [x.token, x.method, x.chat]), [['main-bot', 'sendMessage', '111'], ['main-bot', 'sendMessage', '222']]);
    ok(/Quiz completed/.test(m[0].text) && m[0].text.includes('Sara &lt;b&gt;') && m[0].text.includes('Algorithms') && m[0].text.includes('2/3 (67%)'), m[0].text);
  });

  it('the owner\'s own subjects go to his own chat; a subject another teacher has goes to the general one', () => {
    const be = start({ props: Object.assign({ TELEGRAM_BOT_TOKEN_MINE: 'mine-bot', TELEGRAM_ADMIN_CHAT_ID_MINE: '999' }, tg) }), sara = be.student('Sara'); be.teacher('Adam', 'science');
    hand(be, sara, marked()); hand(be, sara, marked({ client_id: 'attempt-0002', subject: 'science', lesson: last(L.sciSec), lesson_path: L.sciSec }));
    eq(news(be, /Quiz completed/).map(x => [x.token, x.chat]), [['mine-bot', '999'], ['main-bot', '111']]);
  });

  it('Telegram being down never costs the student her result', () => { const be = start({ props: tg }), sara = be.student('Sara'); be.telegramDown = true; has(hand(be, sara, marked()), { ok: true }); eq(be.rows('QuizResults').length, 1); });
});

describe('a quiz marked by the server', () => {
  const ready = (q, o) => { const be = start({ props: Object.assign({}, flags, o) }); putQuiz(be, L.prog, q || quiz()); return be; };
  const score = (answers, q) => { const be = ready(q), sara = be.student('Sara'); has(hand(be, sara, raw(answers)), { ok: true }); const r = be.rows('QuizResults')[0]; return [r.score, r.total]; };

  it('adds the marks of each question, and a bonus on top of the total', () => {
    eq(score(RIGHT), [7.5, 4.5]); eq(score(RIGHT.slice(0, 4)), [4.5, 4.5]); eq(score([]), [0, 4.5]); eq(score([{ i: 4, v: 0 }]), [3, 4.5]);
  });

  it('a question is all or nothing', () => {
    [[{ i: 1, v: [0] }], [{ i: 1, v: [0, 1, 2] }], [{ i: 1, v: [0, 9] }], [{ i: 3, v: ['Cairo', 'Cairo'] }], [{ i: 3, v: ['Cairo'] }], [{ i: 2, v: 0 }], [{ i: 0, v: '1' }], [{ i: 0, v: null }]].forEach(a => eq(score(a), [0, 4.5], JSON.stringify(a)));
    eq(score([{ i: 1, v: [2, 0, 0] }]), [2, 4.5], 'the order of ticks does not matter');
  });

  it('a photo question waits for the teacher: it is not in the score or the total yet', () => { eq(score(RIGHT, quiz({ questions: quiz().questions.concat(WRITTEN) })), [7.5, 4.5]); });

  it('saves what was asked, answered and right, for every question', () => {
    const be = ready(), sara = be.student('Sara'); hand(be, sara, raw([{ i: 0, v: 0 }, { i: 1, v: [2, 0] }, { i: 3, v: ['Paris', 'Paris'] }]));
    const q = JSON.parse(be.rows('QuizResults')[0].questions_json);
    eq(q.map(x => [x.i, x.qid, x.type, x.your_answer, x.correct_answer, x.is_correct, x.marks]), [
      [0, '0', 'mcq', '3', '4', false, 1], [1, 'g2', 'mcq', '2, 5', '2, 5', true, 2], [2, 'g3', 'truefalse', '', 'False', false, 0.5],
      [3, 'g4', 'match', 'Egypt: Paris; France: Paris', 'Egypt: Cairo; France: Paris', false, 1], [4, 'g5', 'mcq', '', 'yes', false, 3]]);
    has(q[0], { question: 'What is 2 + 2?', chapter: 1, explain: 'SECRET-WHY' }); eq(q[4].is_bonus, true);
  });

  it('a page that sends its own score is told to refresh, and nothing is saved', () => {
    const be = ready(), sara = be.student('Sara'); refusedQuietly(be, () => hand(be, sara, marked({ score: 100, total: 100 })), /refresh/); refusedQuietly(be, () => hand(be, sara, raw(RIGHT, { client_id: undefined })), /refresh/);
    hand(be, sara, raw([], { score: 100, total: 1 })); has(be.rows('QuizResults')[0], { score: 0, total: 4.5 });
  });

  it('a lesson whose questions were never saved on the server still accepts the page\'s own marking', () => { const be = start({ props: flags }), sara = be.student('Sara'); has(hand(be, sara, marked()), { ok: true }); has(be.rows('QuizResults')[0], { score: 2, total: 3 }); });
});

describe('looking at the answers after a quiz', () => {
  const ready = () => { const be = start({ props: flags }); putQuiz(be, L.prog, quiz({ questions: quiz().questions.concat(WRITTEN) })); return be; };
  const review = (be, who, o = {}) => be.send('get_quiz_review', Object.assign({ lesson_path: L.prog }, o), who);

  it('nothing is shown before the quiz is handed in, not even to someone whose friend has finished', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); hand(be, sara, raw(RIGHT));
    [{}, { client_id: 'attempt-0001' }].forEach(o => { const r = refusedQuietly(be, () => review(be, mona, o), /Submit the quiz first/); eq(Object.keys(r).sort(), ['error', 'ok']); });
    refusedQuietly(be, () => review(be, null)); refusedQuietly(be, () => be.send('get_quiz_review', { lesson_path: L.prog, student_id: sara.phone, session_token: mona.creds.session_token }));
  });

  it('shows every question with the right answer, and which are still with the teacher', () => {
    const be = ready(), sara = be.student('Sara'); hand(be, sara, raw([{ i: 0, v: 1 }, { i: 2, v: 0 }]));
    const v = quietly(be, () => review(be, sara, { client_id: 'attempt-0001' })).review;
    has(v, { lesson: L.prog, quiz_title: 'Algorithms quiz', client_id: 'attempt-0001', score: 1, total: 4.5, pending: 0 });
    eq(v.items.map(x => [x.i, x.type, x.status, x.is_correct]), [[0, 'mcq', 'correct', true], [1, 'mcq', 'wrong', false], [2, 'truefalse', 'wrong', false], [3, 'match', 'wrong', false], [4, 'mcq', 'wrong', false], [5, 'written', 'wrong', false]]);
    has(v.items[0], { question: 'What is 2 + 2?', your_answer: '4', correct_answer: '4', explain: 'SECRET-WHY', marks: 1 }); has(v.items[4], { bonus: true, marks: 3 }); has(v.items[5], { max: 5, correct_answer: '' });
  });

  it('a row deleted from the sheet at that very moment never shows another student\'s answers', () => {
    const be = ready(), [omar, sara, mona] = ['Omar', 'Sara', 'Mona'].map(n => be.student(n));
    hand(be, omar, raw([], { client_id: 'attempt-omar' })); hand(be, sara, raw(RIGHT, { client_id: 'attempt-sara' })); hand(be, mona, raw([], { client_id: 'attempt-mona' }));
    const before = review(be, sara).review; eq(before.client_id, 'attempt-sara');
    be.deleteRowAfterRead('QuizResults', { student_id: omar.phone }); eq(review(be, sara).review, before); eq(be.rows('QuizResults').length, 2);
  });

  ['lesson_path', 'quiz_title', 'subject'].forEach(col => it('an older results sheet without the column ' + col + ' still shows the answers', () => {
    const be = ready(), sara = be.student('Sara'); hand(be, sara, raw(RIGHT)); const score = review(be, sara).review.score;
    be.loseColumn('QuizResults', col); eq((review(be, sara).review || {}).score, score);
  }));

  it('shows the latest try, or the one that is asked for', () => {
    const be = ready(), sara = be.student('Sara'); hand(be, sara, raw([])); be.wait({ hours: 1 }); hand(be, sara, raw(RIGHT, { client_id: 'attempt-0002', start_time: '2026-12-01T10:50:00Z' }));
    eq(review(be, sara).review.score, 7.5); eq(review(be, sara, { client_id: 'attempt-0001' }).review.score, 0);
  });

  it('never mixes two lessons that have the same folder name in different grades', () => {
    const be = start({ props: flags }), sara = be.student('Sara', { year: 'Prep 3' }); [[L.sciPrep, 'Prep'], [L.sciSec, 'Senior']].forEach(([l, title]) => putQuiz(be, l, quiz({ subject: 'science', lesson: last(l), title })));
    const sci = (path, id, title, a) => hand(be, sara, raw(a, { client_id: id, subject: 'science', lesson: last(path), lesson_path: path, quiz_title: title }));
    sci(L.sciPrep, 'attempt-prep', 'Prep', RIGHT); refusedQuietly(be, () => review(be, sara, { lesson_path: L.sciSec }), /Submit the quiz first/);
    sci(L.sciSec, 'attempt-senior', 'Senior', []);
    eq([L.sciPrep, L.sciSec].map(p => { const v = review(be, sara, { lesson_path: p }).review; return [v.quiz_title, v.score]; }), [['Prep', 7.5], ['Senior', 0]]);
  });

  it('is a switched-off feature, not an error, while the browser does the marking', () => { const be = start(), sara = be.student('Sara'); hand(be, sara, marked()); has(quietly(be, () => review(be, sara)), { ok: false, disabled: true }); });
});
finish();
