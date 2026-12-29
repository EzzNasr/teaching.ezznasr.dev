// The questions of a quiz: saved by Quiz Maker, read back for editing, served to the page.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, WRITTEN, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS, flags } = require('./_lessons');
const save = (be, content_json, who, lesson = L.prog) => be.send('admin_set_quiz_content', { lesson, content_json }, who || be.app);

describe('saving a quiz from Quiz Maker', () => {
  it('keeps the exact text, one row per lesson, and the page gets the new questions at once', () => {
    const be = start(), text = JSON.stringify(quiz({ title: 'مراجعة الفصل الأول' }), null, 1);
    has(save(be, text), { ok: true, lesson: L.prog });
    eq(be.columns('QuizContent'), ['lesson', 'content_json', 'updated_at']);
    eq(be.rows('QuizContent'), [{ lesson: L.prog, content_json: text, updated_at: '2026-12-01 12:00:00' }]);
    eq(be.send('get_quiz', { lesson: L.prog }).quiz.title, 'مراجعة الفصل الأول');
    be.wait({ minutes: 2 }); const next = JSON.stringify(quiz({ title: 'Second' })); save(be, next);
    eq(be.rows('QuizContent'), [{ lesson: L.prog, content_json: next, updated_at: '2026-12-01 12:02:00' }]);
    eq(be.send('get_quiz', { lesson: L.prog }).quiz.title, 'Second');
  });

  it('can be read back for editing even while the quiz is locked', () => {
    const be = start(); putQuiz(be, L.prog, quiz()); be.send('admin_set_quiz_lock', { lesson: L.prog, locked: true }, be.owner);
    eq(quietly(be, () => be.send('admin_get_quiz_content', { lesson: L.prog }, be.app)), { ok: true, quiz: quiz() });
    eq(be.send('admin_get_quiz_content', { lesson: L.prog2 }, be.app), { ok: true, quiz: null });
  });

  it('two lessons with the same folder name in different grades keep their own questions', () => {
    const be = start(); putQuiz(be, L.sciPrep, quiz({ title: 'Prep' })); putQuiz(be, L.sciSec, quiz({ title: 'Senior' }));
    eq([L.sciPrep, L.sciSec].map(l => be.send('get_quiz', { lesson_path: l, lesson: last(l) }).quiz.title), ['Prep', 'Senior']); eq(be.rows('QuizContent').length, 2);
  });

  it('a row deleted from the sheet at that very moment never gives a student another lesson\'s quiz, now or later', () => {
    const be = start(); [L.math, L.prog, L.prog2].forEach(l => putQuiz(be, l, quiz({ title: l }))); be.wait({ minutes: 5 });
    be.deleteRowAfterRead('QuizContent', { lesson: L.math });
    [1, 2].forEach(() => eq(be.send('get_quiz', { lesson: L.prog }).quiz.title, L.prog)); eq(be.rows('QuizContent').length, 2);
  });

  it('keeps plain formatting in a question and removes anything that could run', () => {
    const be = start(), q = quiz({ questions: [
      { q: 'Use <code class="x">def</code> and <b onclick="go()">bold</b>, 3 < 5<script>alert(1)</script>', options: ['a', 'b'], correct: 0 },
      { type: 'truefalse', prompt: 'x<sup>2</sup><img src=x onerror=alert(1)> <a href="x">link</a><!-- note -->', correct: true }] });
    save(be, JSON.stringify(q));
    eq(be.send('get_quiz', { lesson: L.prog }).quiz.questions.map(x => x.q || x.prompt), ['Use <code>def</code> and <b>bold</b>, 3 < 5', 'x<sup>2</sup> link']);
    ok(!/script|onclick|onerror/.test(be.rows('QuizContent')[0].content_json));
  });

  it('refuses text that is not a quiz file, or none, and keeps the old one', () => {
    const be = start(); putQuiz(be, L.prog, quiz()); refusedQuietly(be, () => save(be, '{"questions": [')); refusedQuietly(be, () => save(be, ''), /content_json/); refusedQuietly(be, () => save(be, '{}', null, '..'), /lesson/i);
  });

  it('saving and reading back are for the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math'), text = JSON.stringify(quiz({ subject: 'math' }));
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_quiz_content', { lesson: L.math, content_json: text });
    [p.teacher, be.owner].forEach(w => has(save(be, text, w, L.math), { ok: true })); putQuiz(be, L.prog, quiz());
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_get_quiz_content', { lesson: L.math });
    turnedAway(be, p, ['teacher'], 'admin_get_quiz_content', { lesson: L.prog }); turnedAway(be, p, ['teacher'], 'admin_set_quiz_content', { lesson: L.prog, content_json: text });
    has(be.send('admin_get_quiz_content', { lesson: L.math }, p.teacher), { ok: true, quiz: quiz({ subject: 'math' }) });
  });
});

describe('what the quiz page receives', () => {
  it('a lesson whose quiz was never saved has none, and is not "locked"', () => { const be = start(); has(quietly(be, () => be.send('get_quiz', { lesson: L.prog })), { ok: true, locked: false, quiz: null }); });

  it('when the server does the marking, the page gets the questions without any answer', () => {
    const be = start({ props: flags }); putQuiz(be, L.prog, quiz({ questions: quiz().questions.concat(Object.assign({ model_answer: 'SECRET-MODEL' }, WRITTEN)) }));
    const r = be.send('get_quiz', { lesson: L.prog }); eq(r.features, { deferred: true, camera: true }); eq(r.quiz.deferred, true);
    ok(!/SECRET|"correct"|explain|model_answer/.test(JSON.stringify(r)), 'an answer is in the page: ' + JSON.stringify(r));
    eq(r.quiz.questions, [
      { _i: 0, qid: '0', chapter: 1, type: 'mcq', prompt: 'What is 2 + 2?', options: ['3', '4'], multi: false, marks: 1 },
      { _i: 1, qid: 'g2', type: 'mcq', prompt: 'Pick the primes', options: ['2', '4', '5'], multi: true, marks: 2 },
      { _i: 2, qid: 'g3', type: 'truefalse', prompt: 'The Earth is flat', options: ['True', 'False'], multi: false, marks: 0.5 },
      { _i: 3, qid: 'g4', type: 'match', prompt: 'Match them', options: ['Cairo', 'Paris'], rows: [{ label: 'Egypt' }, { label: 'France' }], marks: 1 },
      { _i: 4, qid: 'g5', type: 'mcq', prompt: 'Bonus one', options: ['yes', 'no'], multi: false, marks: 3, bonus: true },
      { _i: 5, qid: 'w1', type: 'written', prompt: 'Prove it', max_marks: 5, max_images: 3 }]);
  });

  it('a question that needs a photo is left out while photos are off, and the others keep their numbers', () => {
    const be = start({ props: { FF_DEFERRED_ANSWERS: 'true' } }); putQuiz(be, L.prog, quiz({ questions: [WRITTEN].concat(quiz().questions) }));
    const r = be.send('get_quiz', { lesson: L.prog }); eq(r.features, { deferred: true, camera: false }); eq(r.quiz.questions.map(q => q._i), [1, 2, 3, 4, 5]);
  });
});

describe('a lesson that is in the sheet twice', () => {
  it('serves the first row, and saving again changes what the page shows', () => {
    const be = start(); putQuiz(be, L.prog, quiz({ title: 'First' }));
    be.seed('QuizContent', [], [{ lesson: L.prog, content_json: JSON.stringify(quiz({ title: 'Second copy' })) }]); be.wait({ minutes: 5 });
    eq(be.send('get_quiz', { lesson: L.prog }).quiz.title, 'First');
    putQuiz(be, L.prog, quiz({ title: 'Edited' })); eq(be.send('get_quiz', { lesson: L.prog }).quiz.title, 'Edited');
  });
});
finish();
