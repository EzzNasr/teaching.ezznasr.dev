// A lesson whose folder was renamed keeps its video, locks, access and results; and the tool that rewrites the old names.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, VIDEO, EMBED, last, quiz, RIGHT, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS, flags, jpg, WRITTEN } = require('./_lessons');
const G2 = 'programming/baccalaureate/grade-2-secondary/', OLD = G2 + 'lesson-2-how-ai-works', NEW = G2 + 'chapter-1-lesson-2-how-ai-works';
const T = '2026-10-01 10:00:00';
const video = { lesson: OLD, slot: 'lesson', embed_url: EMBED, locked: true, updated_at: T }, V = ['lesson', 'slot', 'embed_url', 'locked', 'updated_at'];
const watch = (be, who, lesson = NEW) => be.send('get_video', { lesson, slot: 'lesson' }, who);

describe('after a lesson folder is renamed', () => {
  it('a student who paid under the old name still watches, on the new page and through an old link', () => {
    const be = start(), sara = be.student('Sara'), mona = be.student('Mona'); be.seed('Videos', V, [video]); be.seed('Entitlements', ['phone', 'scope', 'expires_at', 'granted_at', 'source'], [{ phone: sara.phone, scope: OLD, expires_at: '', granted_at: T, source: 'manual' }]);
    [NEW, OLD].forEach(l => has(watch(be, sara, l), { embed_url: EMBED })); has(watch(be, mona), { need: 'payment' });
  });

  it('changing its video, lock or quiz updates the old row instead of adding a second one', () => {
    const be = start(); be.seed('Videos', V, [video]); ['Lessons', 'Quizzes'].forEach(t => be.seed(t, ['lesson', 'locked', 'updated_at'], [{ lesson: OLD, locked: true, updated_at: T }])); be.seed('QuizContent', ['lesson', 'content_json', 'updated_at'], [{ lesson: OLD, content_json: JSON.stringify(quiz()), updated_at: T }]);
    has(watch(be, null), { need: 'login' }); has(be.send('get_quiz', { lesson: NEW }), { locked: true });
    be.send('admin_set_video', { lesson: NEW, slot: 'lesson', video_url: 'https://youtu.be/BBBBBBBBBBB', locked: false }, be.owner); be.send('admin_set_lesson_lock', { lesson: NEW, locked: false }, be.owner); be.send('admin_set_quiz_lock', { lesson: NEW, locked: false }, be.owner);
    has(watch(be, null), { locked: false }); eq(be.send('get_quiz', { lesson: NEW }).quiz.title, 'Algorithms quiz'); putQuiz(be, NEW, quiz({ title: 'New' })); eq(be.send('get_quiz', { lesson: NEW }).quiz.title, 'New'); eq(['Videos', 'Lessons', 'Quizzes', 'QuizContent'].map(t => be.rows(t).length), [1, 1, 1, 1]);
  });

  it('quiz access given under the old name still opens the quiz, and can be taken back', () => {
    const be = start(), sara = be.student('Sara'); putQuiz(be, NEW, quiz()); be.send('admin_set_quiz_lock', { lesson: NEW, locked: true }, be.owner); be.seed('QuizAccess', ['phone', 'lesson', 'expires_at', 'granted_at', 'source'], [{ phone: sara.phone, lesson: OLD, expires_at: '2026-12-10', granted_at: T, source: 'manual' }]);
    has(be.send('get_quiz', { lesson: NEW }, sara), { locked: false }); has(be.send('admin_grant_quiz_access', { phone: sara.phone, lesson: NEW, days: 1 }, be.owner), { extended: true, expires_at: '2026-12-11' }); has(be.send('admin_revoke_quiz_access', { phone: sara.phone, lesson: NEW }, be.owner), { removed: 1 }); has(be.send('get_quiz', { lesson: NEW }, sara), { locked: true });
  });

  it('a quiz handed in under the old name can still be reviewed, and its files are still listed', () => {
    const be = start({ props: flags }), sara = be.student('Sara'); putQuiz(be, NEW, quiz()); has(be.send('upload_quiz_result', { client_id: 'attempt-0001', subject: 'programming', lesson: last(OLD), lesson_path: OLD, quiz_title: 'Algorithms quiz', start_time: '2026-12-01T09:50:00Z', end_time: '2026-12-01T09:59:00Z', answers: RIGHT }, sara), { ok: true });
    has(be.send('get_quiz_review', { lesson_path: NEW }, sara).review, { lesson: NEW, score: 7.5 }); const items = [{ title: 'a', drive_file_id: 'drive-file-0001', type: 'pdf', section: 'lesson' }]; be.seed('Attachments', ['lesson', 'items_json', 'updated_at', 'updated_by'], [{ lesson: OLD, items_json: JSON.stringify(items), updated_at: T, updated_by: 'token' }]); eq(be.send('get_attachments', { lesson: NEW }).items, items);
  });
});

describe('marking after a lesson folder is renamed', () => {
  it('photos and model answers saved under the old name are found, and the marks reach the result', () => {
    const be = start({ props: flags }), sara = be.student('Sara'); putQuiz(be, NEW, quiz({ questions: quiz().questions.concat(WRITTEN) })); be.seed('WrittenModels', ['lesson', 'question_id', 'max_marks', 'model_answer', 'prompt', 'updated_at'], [{ lesson: OLD, question_id: 'w1', max_marks: 5, model_answer: 'the model', prompt: 'Prove it', updated_at: T }]);
    has(be.send('upload_quiz_result', { client_id: 'attempt-0001', subject: 'programming', lesson: last(NEW), lesson_path: NEW, quiz_title: 'q', start_time: '2026-12-01T09:50:00Z', answers: RIGHT }, sara), { ok: true }); has(be.send('upload_written_image', { kind: 'quiz', lesson_path: NEW, attempt_id: 'attempt-0001', question_id: 'w1', image_id: 'image-0001', data_base64: jpg() }, sara), { ok: true });
    be.edit('WrittenAnswers', { question_id: 'w1' }, { lesson: OLD }); has(be.send('admin_grading_queue', { lesson: NEW }, be.owner).items[0], { lesson: NEW, max: 5, model_answer: 'the model' }); eq(be.send('admin_get_written_models', { lesson: NEW }, be.owner).models.length, 1);
    has(be.send('admin_grade_written', { submission_id: 'c:attempt-0001', question_id: 'w1', awarded: 4 }, be.owner), { ok: true }); has(be.rows('QuizResults')[0], { score: 11.5, total: 9.5 });
  });

  it('every renamed lesson of this grade is known by both names', () => {
    [['lesson-1-development-of-information-technology-and-social-transformation', 'chapter-1-lesson-1-development-of-information-technology-and-social-transformation'], ['lesson-2-how-ai-works', 'chapter-1-lesson-2-how-ai-works'], ['chaper-1-lesson-3-ai-in-daily-life-and-industry', 'chapter-1-lesson-3-ai-in-daily-life-and-industry']].forEach(([a, b]) => {
      const be = start(); be.seed('Videos', V, [Object.assign({}, video, { lesson: G2 + a, locked: false })]); [a, b].forEach(x => has(watch(be, null, G2 + x), { embed_url: EMBED }));
    });
  });
});

describe('rewriting the old names in the sheets', () => {
  const run = (be, o = {}, who) => be.send('admin_migrate_lesson_keys', o, who || be.owner);
  const old = () => {
    const be = start(), sara = be.student('Sara'); be.seed('Videos', V, [video, { lesson: L.prog, slot: 'lesson', embed_url: EMBED, locked: true, updated_at: T }]);
    be.seed('Entitlements', ['phone', 'scope', 'expires_at', 'granted_at', 'source'], [{ phone: sara.phone, scope: OLD, expires_at: '2026-12-31', granted_at: T, source: 'manual' }, { phone: sara.phone, scope: G2 + '*', expires_at: '', granted_at: T, source: 'manual' }]);
    be.seed('WatchProgress', ['phone', 'lesson', 'pct', 'duration_s', 'first_at', 'updated_at', 'parts'], [{ phone: sara.phone, lesson: OLD, pct: 90, duration_s: 600, first_at: T, updated_at: T }]);
    be.seed('GroupSettings', ['group_key', 'group', 'current_lesson', 'review_lessons', 'hw_lessons', 'quiz_lessons'], [{ group_key: 'a', group: 'A', current_lesson: OLD, review_lessons: JSON.stringify([OLD, L.prog, NEW]) }]); return { be, sara };
  };

  it('only shows what it would change unless told to change it', () => {
    const { be } = old(); [{}, { dry_run: true }, { apply: false }].forEach(o => { const r = quietly(be, () => run(be, o)); has(r, { ok: true, dry_run: true, conflicts: [], tabs_changed: [] }); eq(r.changes.map(c => c.tab + '.' + c.field).sort(), ['Entitlements.scope', 'GroupSettings.current_lesson', 'GroupSettings.review_lessons', 'Videos.lesson', 'WatchProgress.lesson']); });
    has(run(be).changes.find(c => c.tab === 'Videos'), { row: 2, before: OLD, after: NEW });
  });

  it('changes the names and nothing else, keeps a copy of every changed tab first, and has nothing left to do the second time', () => {
    const { be, sara } = old(), before = be.snapshot(), r = run(be, { dry_run: false }); has(r, { ok: true, dry_run: false }); eq(r.tabs_changed.slice().sort(), ['Entitlements', 'GroupSettings', 'Videos', 'WatchProgress']);
    ['Entitlements', 'Videos', 'WatchProgress'].forEach(t => eq(be.rows(t), before[t].map(row => { const o = Object.assign({}, row); ['scope', 'lesson'].forEach(k => { if (o[k] === OLD) o[k] = NEW; }); return o; }), t));
    has(be.rows('GroupSettings')[0], { current_lesson: NEW, review_lessons: JSON.stringify([NEW, L.prog]) });
    eq(r.backups.length, 4); r.backups.forEach(b => { const t = /^bak_([A-Za-z]+)_/.exec(b)[1], now = be.snapshot()[b]; eq(now.map(x => x.lesson || x.scope || x.current_lesson), before[t].map(x => x.lesson || x.scope || x.current_lesson), b); });
    has(watch(be, sara), { embed_url: EMBED }); has(quietly(be, () => run(be, { apply: true })), { changes: [], backups: [] }); eq(be.rows('AuditLog').filter(x => x.action === 'migrate_lesson_keys').length, 1);
  });

  it('leaves alone a row whose new name already has one, and says so', () => {
    const be = start(); be.seed('Quizzes', ['lesson', 'locked', 'updated_at'], [{ lesson: OLD, locked: true, updated_at: T }, { lesson: NEW, locked: false, updated_at: T }]); const r = quietly(be, () => run(be, { apply: true })); eq(r.changes, []); eq(r.conflicts.length, 1); has(r.conflicts[0], { tab: 'Quizzes', row: 2, from: OLD, to: NEW });
  });

  it('never rewrites saved results', () => { const { be, sara } = old(); be.send('upload_quiz_result', { client_id: 'attempt-0001', subject: 'programming', lesson: last(OLD), quiz_title: 'x', start_time: '2026-12-01T09:50:00Z', score: 1, total: 1, questions: [] }, sara); const before = be.rows('QuizResults'); run(be, { apply: true }); eq(be.rows('QuizResults'), before); });

  it('is for the owner and his Quiz Maker only', () => { const { be } = old(), p = cast(be, 'programming'); turnedAway(be, p, STRANGERS.concat('teacher', 'assistant', 'helper'), 'admin_migrate_lesson_keys', { apply: true }); has(run(be, {}, be.app), { ok: true }); });
});
finish();
