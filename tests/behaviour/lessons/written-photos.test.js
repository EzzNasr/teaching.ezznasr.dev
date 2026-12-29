// Photos of handwritten answers: sent after the answers, private, counted, and announced to the teacher.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, cast, tg, flags, jpg, news, buys } = require('./_lessons');

const withPhotos = () => quiz({ questions: quiz().questions.concat(WRITTEN, { qid: 'w2', type: 'written', prompt: 'Draw it', max_marks: 2 }) });
const ready = (o = {}) => { const be = start({ props: Object.assign({}, flags, o) }); putQuiz(be, L.prog, withPhotos()); return be; };
const photo = (be, who, o = {}) => be.send('upload_written_image', Object.assign({ kind: 'quiz', lesson_path: L.prog, attempt_id: 'attempt-0001', question_id: 'w1', image_id: 'image-0001', data_base64: jpg(), mime_type: 'image/jpeg' }, o), who);
const answers = (be, who, id = 'attempt-0001') => has(be.send('upload_quiz_result', { client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Algorithms quiz', name: who.name, start_time: '2026-12-01T09:50:00Z', end_time: '2026-12-01T09:59:00Z', answers: RIGHT }, who), { ok: true });
const image = (be, who, o = {}) => be.send('get_written_image', Object.assign({ submission_id: 'c:attempt-0001', question_id: 'w1' }, o), who);

describe('sending a photo of a written answer', () => {
  it('saves one row per question and a private file, waiting for the teacher', () => {
    const be = ready(), sara = be.student('Sara', { phone: '01000000002' }); has(photo(be, sara), { ok: true, image_id: 'image-0001', count: 1 });
    eq(be.columns('WrittenAnswers'), ['submission_id', 'student_id', 'lesson', 'question_id', 'drive_file_id', 'awarded', 'max', 'note', 'graded_at', 'kind', 'graded_by', 'uploaded_at', 'image_ids']);
    const f = be.files('WRITTEN'); eq([f.length, f[0].sharing, f[0].blob.getContentType()], [1, null, 'image/jpeg']);
    eq(be.rows('WrittenAnswers').length, 1); has(be.rows('WrittenAnswers')[0], { submission_id: 'c:attempt-0001', student_id: '01000000002', lesson: L.prog, question_id: 'w1', drive_file_id: f[0].id, awarded: '', max: '', note: '', graded_at: '', kind: 'quiz', graded_by: '', image_ids: 'image-0001' });
  });

  it('the same photo sent twice is kept once, without a stray file', () => {
    const be = ready(), sara = be.student('Sara'); photo(be, sara); has(quietly(be, () => photo(be, sara)), { ok: true, duplicate: true, count: 1 }); eq(be.files('WRITTEN').length, 1);
  });

  it('takes up to three photos for one answer', () => {
    const be = ready(), sara = be.student('Sara'); [1, 2, 3].forEach(i => has(photo(be, sara, { image_id: 'image-000' + i, data_base64: jpg(i) }), { count: i }));
    refusedQuietly(be, () => photo(be, sara, { image_id: 'image-0004' }), /up to 3/); const r = be.rows('WrittenAnswers'); eq(r.length, 1); eq(r[0].image_ids, 'image-0001,image-0002,image-0003'); eq(r[0].drive_file_id.split(','), be.files('WRITTEN').map(f => f.id));
    has(photo(be, sara, { question_id: 'w2', image_id: 'image-0005' }), { count: 1 }); eq(be.rows('WrittenAnswers').length, 2);
  });

  it('two students are kept apart', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); photo(be, sara); photo(be, mona, { attempt_id: 'attempt-mona' }); eq(be.rows('WrittenAnswers').map(r => [r.submission_id, r.student_id]), [['c:attempt-0001', sara.phone], ['c:attempt-mona', mona.phone]]);
  });

  it('accepts JPEG, PNG and WebP pictures, whatever the file claims to be, and nothing else', () => {
    const be = ready(), sara = be.student('Sara'), b64 = (...b) => Buffer.from(b).toString('base64');
    has(photo(be, sara, { data_base64: b64(0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4, 5) }), { ok: true }); has(photo(be, sara, { image_id: 'image-webp', data_base64: Buffer.from('RIFF1234WEBPVP8 ').toString('base64') }), { ok: true }); eq(be.files('WRITTEN').map(f => f.blob.getContentType()), ['image/png', 'image/webp']);
    [Buffer.from('%PDF-1.4 not a photo').toString('base64'), Buffer.from('<html></html>....').toString('base64'), ''].forEach(d => refusedQuietly(be, () => photo(be, sara, { image_id: 'image-bad1', data_base64: d }), /photo|JPEG/));
  });

  it('refuses a photo that is too large', () => { const be = ready(), sara = be.student('Sara'), big = Buffer.alloc(2.5 * 1024 * 1024 + 1, 1); big[0] = 0xFF; big[1] = 0xD8; big[2] = 0xFF; refusedQuietly(be, () => photo(be, sara, { data_base64: big.toString('base64') }), /too large/); });

  it('refuses a question that takes no photo, bad ids, and a quiz that is locked', () => {
    const be = ready(), sara = be.student('Sara'); ['g2', 'nope'].forEach(question_id => refusedQuietly(be, () => photo(be, sara, { question_id }), /photo answer/));
    [{ attempt_id: 'x' }, { image_id: 'a b c d e f' }, { question_id: '' }, { lesson_path: '' }].forEach(o => refusedQuietly(be, () => photo(be, sara, o))); be.send('admin_set_quiz_lock', { lesson: L.prog, locked: true }, be.owner);
    refusedQuietly(be, () => photo(be, sara), /locked/); be.send('admin_grant_quiz_access', { phone: sara.phone, lesson: L.prog, never: true }, be.owner); has(photo(be, sara), { ok: true });
  });

  it('needs the student\'s own live session', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); refusedQuietly(be, () => photo(be, null)); refusedQuietly(be, () => photo(be, { creds: { student_id: sara.phone, session_token: mona.creds.session_token } })); be.signIn(sara); refusedQuietly(be, () => photo(be, sara));
  });

  it('stops after sixty photos in an hour, and starts again an hour later', () => {
    const be = ready(), sara = be.student('Sara'), mona = be.student('Mona'); for (let i = 0; i < 60; i++) eq(photo(be, sara, { attempt_id: 'attempt-' + (1000 + Math.floor(i / 3)), image_id: 'image-' + (1000 + i) }).ok, true, 'photo ' + (i + 1));
    refusedQuietly(be, () => photo(be, sara, { attempt_id: 'attempt-9999' }), /Too many photos/); has(photo(be, mona), { ok: true }); be.wait({ minutes: 61 }); has(photo(be, sara, { attempt_id: 'attempt-9999' }), { ok: true });
  });

  it('when the server is busy no stray file is left, and sending it again works', () => {
    const be = ready(), sara = be.student('Sara'); be.world.lock.busy = true; has(refusedQuietly(be, () => photo(be, sara), /busy/), { retryable: true }); be.world.lock.busy = false; has(photo(be, sara), { ok: true }); eq(be.files('WRITTEN').length, 1);
  });

  it('a homework photo is filed as homework and does not need a quiz', () => { const be = start({ props: { FF_CAMERA: '1' } }), sara = be.student('Sara'); has(photo(be, sara, { kind: 'assignment', attempt_id: 'homework-0001' }), { ok: true }); has(be.rows('WrittenAnswers')[0], { submission_id: 'c:homework-0001', kind: 'homework', question_id: 'w1' }); });

  it('is a switched-off feature, not an error, while photos are off', () => { const be = ready({ FF_CAMERA: '0' }), sara = be.student('Sara'); has(quietly(be, () => photo(be, sara)), { ok: false, disabled: true }); });

  it('goes to the homework folder when there is no folder for photos', () => { const be = ready({ WRITTEN_FOLDER_ID: null }), sara = be.student('Sara'); photo(be, sara); eq(be.files('SUBS').length, 1); });
});

describe('a photo that arrives after the answers', () => {
  it('turns the question from missing into waiting for the teacher, and leaves the score alone', () => {
    const be = ready(), sara = be.student('Sara'), state = () => { const v = be.send('get_quiz_review', { lesson_path: L.prog, client_id: 'attempt-0001' }, sara).review; return [v.score, v.total, v.pending, v.items[5].status, v.items[6].status]; };
    answers(be, sara); eq(state(), [7.5, 4.5, 0, 'wrong', 'wrong']); photo(be, sara); eq(state(), [7.5, 4.5, 1, 'pending', 'wrong']);
    const saved = JSON.parse(be.rows('QuizResults')[0].questions_json); eq([saved[5].pending, saved[6].pending], [true, false]);
  });

  it('a photo that arrived before the answers counts too', () => { const be = ready(), sara = be.student('Sara'); photo(be, sara); photo(be, sara, { image_id: 'image-0002' }); answers(be, sara); has(JSON.parse(be.rows('QuizResults')[0].questions_json)[5], { pending: true, image_count: 2 }); });
});

describe('looking at a photo', () => {
  it('the student who sent it, the owner, his assistant and the lesson\'s teacher can', () => {
    const be = ready(), p = cast(be, 'programming'); buys(be, p.student, L.prog); answers(be, p.student); photo(be, p.student, { data_base64: jpg(1) }); photo(be, p.student, { image_id: 'image-0002', data_base64: jpg(2) });
    [p.student, be.owner, be.app, p.assistant, p.teacher, p.helper].forEach(w => eq(quietly(be, () => image(be, w)), { ok: true, content_type: 'image/jpeg', data_base64: jpg(1) }, w.name)); eq(image(be, p.student, { index: 1 }).data_base64, jpg(2));
  });

  it('nobody else can, and cannot tell whether there is one', () => {
    const be = ready(), p = cast(be, 'programming'), mona = be.student('Mona'); answers(be, p.student); photo(be, p.student); const no = refusedQuietly(be, () => image(be, mona)), missing = refusedQuietly(be, () => image(be, mona, { submission_id: 'c:attempt-none' })); eq(no, missing);
    ['nobody', 'badToken', 'oldOwner', 'otherTeacher'].forEach(k => ok(!refusedQuietly(be, () => image(be, p[k]), null, k).data_base64)); refusedQuietly(be, () => image(be, be.owner, { question_id: '' }), /Missing/);
  });
});

describe('the teacher\'s message about photos', () => {
  const settled = (be, who, o = {}) => be.send('report_photos', Object.assign({ kind: 'quiz', name: who.name, lesson: last(L.prog), lesson_path: L.prog, attempt_id: 'attempt-0001', expected: 2, error: '' }, o), who), about = be => news(be, /Photos (received|incomplete)/);

  it('says how many really arrived, once', () => {
    const be = ready(tg), sara = be.student('Sara <3'); photo(be, sara); photo(be, sara, { image_id: 'image-0002' }); has(settled(be, sara), { ok: true, received: 2 }); has(quietly(be, () => settled(be, sara)), { ok: true, duplicate: true });
    const m = about(be); eq([m.length, m[0].chat], [1, '111']); ok(/Photos received/.test(m[0].text) && m[0].text.includes('2/2') && m[0].text.includes('Sara &lt;3') && m[0].text.includes('Quiz') && m[0].text.includes('Algorithms'), m[0].text);
  });

  it('says so when some are missing, with the reason, and again when they arrive', () => {
    const be = ready(tg), sara = be.student('Sara'); photo(be, sara, { kind: 'assignment' }); has(settled(be, sara, { kind: 'assignment', error: 'No signal <x>' }), { received: 1 });
    ok(/Photos incomplete/.test(about(be)[0].text) && about(be)[0].text.includes('1/2') && about(be)[0].text.includes('No signal &lt;x&gt;') && about(be)[0].text.includes('Homework'), about(be)[0].text);
    photo(be, sara, { kind: 'assignment', image_id: 'image-0002' }); settled(be, sara, { kind: 'assignment' }); eq(about(be).length, 2);
  });

  it('counts the photos on the server, not what the page says, and only this student\'s', () => { const be = ready(tg), sara = be.student('Sara'), mona = be.student('Mona'); photo(be, mona); has(settled(be, sara, { expected: 1 }), { received: 0 }); ok(/incomplete/.test(about(be)[0].text)); });

  it('sends nothing when there was nothing to upload, and refuses a request without a student or attempt', () => {
    const be = ready(tg), sara = be.student('Sara'); has(quietly(be, () => settled(be, sara, { expected: 0 })), { ok: true, received: 0, skipped: true }); refusedQuietly(be, () => settled(be, sara, { attempt_id: 'x' }), /attempt_id/); refusedQuietly(be, () => be.send('report_photos', { attempt_id: 'attempt-0001', expected: 1 }), /student_id/);
  });
});
finish();
