// Handing in homework: marked questions, text, a link or a file.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quietly, refusedQuietly, tg, news } = require('./_lessons');

const work = (o = {}) => Object.assign({ client_id: 'homework-0001', subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, name: 'سارة', submission_type: 'text', text: 'My answer', date: '2026-12-01', submitted_time: '2026-12-01T09:59:00.000Z' }, o);
const graded = (o = {}) => work(Object.assign({ submission_type: 'graded', text: undefined, score: 1, total: 2, answers: [{ id: 'q1', type: 'mcq', is_correct: true }, { id: 'q2', type: 'mcq', is_correct: false }] }, o));
const hand = (be, who, data) => be.send('upload_submission', data, who);
const meta = be => be.files('SUBS').filter(f => /meta\.json$/.test(f.name)).map(f => JSON.parse(f.blob.getDataAsString()));

describe('handing in homework', () => {
  it('text is saved in one row, with a private copy on Drive', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); has(hand(be, sara, work({ note: 'please check' })), { ok: true });
    eq(be.columns('Submissions'), ['student_id', 'name', 'subject', 'lesson', 'submission_type', 'text', 'text_truncated', 'url', 'note', 'file_id', 'file_name', 'date', 'submitted_time', 'score', 'total', 'answers_json', 'dedupe_key', 'lesson_path']);
    eq(be.rows('Submissions'), [{ student_id: '01000000002', name: 'سارة', subject: 'programming', lesson: last(L.prog), submission_type: 'text', text: 'My answer', text_truncated: false, url: '', note: 'please check', file_id: '', file_name: '',
      date: '2026-12-01', submitted_time: '2026-12-01 11:59:00', score: '', total: '', answers_json: '[]', dedupe_key: 'c:homework-0001', lesson_path: L.prog }]);
    eq(be.files().map(f => [f.folder.id, f.sharing]), [['SUBS', null]]); has(meta(be)[0], { student_id: '01000000002', text: 'My answer', submitted_time: '2026-12-01 11:59:00' });
  });

  it('what a student types stays exactly as typed', () => {
    ['0100', '=1+1', 'TRUE', '2026-10-01', 'السطر الأول\nالسطر الثاني'].forEach(text => { const be = start(), sara = be.student('Sara'); hand(be, sara, work({ text, note: text, name: text })); has(be.rows('Submissions')[0], { text, note: text, name: text }); });
  });

  it('a very long text is cut in the sheet, says so, and is complete on Drive', () => {
    const be = start(), sara = be.student('Sara'), text = 'ن'.repeat(60000); has(hand(be, sara, work({ text })), { ok: true });
    const r = be.rows('Submissions')[0]; eq([r.text.length, r.text_truncated], [49000, true]); eq(meta(be)[0].text.length, 60000);
  });

  it('a file reaches Drive unchanged, and the row points to it', () => {
    const be = start(), sara = be.student('Sara'), r = hand(be, sara, work({ submission_type: 'file', text: undefined, filename: 'حل الواجب.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF homework').toString('base64') }));
    const f = be.files('SUBS').find(x => x.id === r.file_id); eq([f.blob.getDataAsString(), f.blob.getContentType(), f.sharing], ['%PDF homework', 'application/pdf', null]); ok(f.name.endsWith('--حل الواجب.pdf'), f.name);
    has(be.rows('Submissions')[0], { submission_type: 'file', file_id: r.file_id, file_name: 'حل الواجب.pdf' }); eq(be.files('SUBS').length, 2);
    refusedQuietly(be, () => hand(be, sara, work({ client_id: 'homework-0002', submission_type: 'file', filename: 'x.pdf' })), /file/);
  });

  it('a link is saved as a link', () => { const be = start(), sara = be.student('Sara'); hand(be, sara, work({ submission_type: 'url', text: undefined, url: 'https://example.test/a?b=1' })); has(be.rows('Submissions')[0], { submission_type: 'url', url: 'https://example.test/a?b=1', text: '' }); });

  it('marked homework saves the score and every answer', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, graded()); const r = be.rows('Submissions')[0]; has(r, { submission_type: 'graded', score: 1, total: 2 }); eq(JSON.parse(r.answers_json), graded().answers);
  });

  it('a photo answer is not counted as wrong before the teacher has seen it', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, graded({ score: 1, total: 7, answers: graded().answers.concat({ id: 'w1', type: 'written', max: 5 }) })); has(be.rows('Submissions')[0], { score: 1, total: 2 });
  });
});

describe('sending the same homework again', () => {
  it('saves it once: one row, one set of files, one message', () => {
    const be = start({ props: tg }), sara = be.student('Sara'), f = work({ submission_type: 'file', filename: 'a.txt', data_base64: 'QUJD' }); hand(be, sara, f); eq([be.files('SUBS').length, news(be, /Homework submitted/).length], [2, 1]);
    has(quietly(be, () => hand(be, sara, f)), { ok: true, duplicate: true }); has(hand(be, sara, work({ client_id: 'homework-0002' })), { ok: true }); eq(be.rows('Submissions').length, 2);
  });

  it('an old page without a number is recognised by the same content within a couple of minutes', () => {
    const be = start(), sara = be.student('Sara'), mona = be.student('Mona'), old = o => work(Object.assign({ client_id: undefined }, o)); hand(be, sara, old());
    has(quietly(be, () => hand(be, sara, old())), { duplicate: true }); has(quietly(be, () => hand(be, sara, old({ submitted_time: '2026-12-01T10:00:30Z' }))), { duplicate: true });
    hand(be, sara, old({ text: 'Another answer' })); hand(be, mona, old()); hand(be, sara, old({ submitted_time: '2026-12-01T11:00:00Z' })); eq(be.rows('Submissions').length, 4);
  });

  it('a busy server leaves nothing behind and asks the page to try again', () => {
    const be = start({ props: tg }), sara = be.student('Sara'), f = work({ submission_type: 'file', filename: 'a.txt', data_base64: 'QUJD' }); be.world.lock.busy = true; has(refusedQuietly(be, () => hand(be, sara, f), /busy/), { retryable: true });
    be.world.lock.busy = false; has(hand(be, sara, f), { ok: true }); eq([be.rows('Submissions').length, be.files('SUBS').length], [1, 2]);
  });
});

describe('who can hand in homework', () => {
  it('only a student with her own live session', () => {
    const be = start(), sara = be.student('Sara'), mona = be.student('Mona'); refusedQuietly(be, () => hand(be, null, work()), /sign in/);
    refusedQuietly(be, () => hand(be, { creds: { student_id: sara.phone, session_token: mona.creds.session_token } }, work()), /log in/); be.signIn(sara); refusedQuietly(be, () => hand(be, sara, work()), /log in/);
  });

  it('once old pages are no longer accepted, a request without a session is refused', () => {
    const be = start({ props: { P4_LEGACY_UPLOADS: '0' } }), sara = be.student('Sara'); refusedQuietly(be, () => be.send('upload_submission', work({ student_id: sara.phone })));
    refusedQuietly(be, () => be.send('upload_quiz_result', work({ student_id: sara.phone }))); has(hand(be, sara, work()), { ok: true });
  });
});

describe('the teacher\'s message about homework', () => {
  it('says who, the lesson, the score without the photo questions, and that photos follow', () => {
    const be = start({ props: tg }), sara = be.student('Sara'); hand(be, sara, graded({ answers: graded().answers.concat({ id: 'w1', type: 'written', max: 5, image_count: 2 }) }));
    const all = news(be, /Homework submitted/), m = all[0]; eq([all.length, m.chat], [1, '111']); ok(/Homework submitted/.test(m.text) && m.text.includes('سارة') && m.text.includes('1/2 (50%)') && m.text.includes('1/1 with a photo') && m.text.includes('5 marks'), m.text);
  });

  it('the owner\'s own subjects go to his own chat; a subject another teacher has goes to the general one', () => {
    const be = start({ props: Object.assign({ TELEGRAM_ADMIN_CHAT_ID_MINE: '999' }, tg) }), sara = be.student('Sara'); be.teacher('Adam', 'science'); hand(be, sara, work()); hand(be, sara, work({ client_id: 'homework-0002', subject: 'science', lesson: last(L.sciSec), lesson_path: L.sciSec }));
    eq(news(be, /Homework submitted/).map(x => [x.token, x.chat]), [['main-bot', '999'], ['main-bot', '111']]);
  });
});
finish();
