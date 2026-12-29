// The files on a lesson page (PDFs, slides): uploaded, listed for students, removed.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quietly, refusedQuietly, cast, turnedAway, STRANGERS, samePhone } = require('./_lessons');

const begin = () => { const be = start(); be.world.n = 1000000; return be; };          // Drive ids as long as real ones
const pdf = (o = {}) => Object.assign({ subject: 'math', lesson: last(L.math), filename: 'ملخص الدرس.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF notes').toString('base64') }, o);
const upload = (be, who, o) => { const r = be.send('upload_attachment', pdf(o), who); eq(r.ok, true, JSON.stringify(r)); return r.file_id; };
const item = (id, o = {}) => Object.assign({ title: 'Notes', drive_file_id: id, type: 'pdf', section: 'lesson' }, o);
const list = (be, items, who, lesson = L.math) => be.send('admin_set_attachments', { lesson, items }, who || be.owner);
const seen = (be, lesson = L.math) => be.send('get_attachments', { lesson }).items;

describe('uploading a lesson file', () => {
  it('stores it unchanged where anyone with the link can view it, never edit it', () => {
    const be = begin(), id = upload(be, be.app), f = be.files('ATTACH'); eq(f.length, 1); eq([f[0].id, f[0].blob.getDataAsString(), f[0].blob.getContentType(), f[0].sharing], [id, '%PDF notes', 'application/pdf', 'ANYONE_WITH_LINK:VIEW']);
    ok(f[0].name.startsWith('math--' + last(L.math) + '--') && f[0].name.endsWith('--ملخص الدرس.pdf'), f[0].name);
  });

  it('refuses a request without a file or a name', () => { const be = begin(); [{ data_base64: '' }, { filename: '' }].forEach(o => refusedQuietly(be, () => be.send('upload_attachment', pdf(o), be.owner), /file/)); });

  it('is for the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = begin(), p = cast(be, 'math'); turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'upload_attachment', pdf()); upload(be, p.teacher); upload(be, be.owner);
    turnedAway(be, p, ['teacher'], 'upload_attachment', pdf({ subject: 'programming' })); turnedAway(be, p, ['teacher'], 'upload_attachment', pdf({ lesson: L.prog })); turnedAway(be, p, ['teacher'], 'upload_attachment', pdf({ subject: undefined }));
  });
});

describe('the list of files on a lesson page', () => {
  it('starts empty; what is saved is what every visitor sees, at once', () => {
    const be = begin(), a = upload(be, be.owner), b = upload(be, be.owner); eq(quietly(be, () => be.send('get_attachments', { lesson: L.math })), { ok: true, lesson: L.math, items: [] });
    const items = [item(a, { title: 'ملخص' }), item(b, { title: 'Quiz key', section: 'quiz' })]; has(list(be, items), { ok: true, lesson: L.math, items }); eq(seen(be), items);
    eq(be.columns('Attachments'), ['lesson', 'items_json', 'updated_at', 'updated_by']);
    const row = be.rows('Attachments'); eq(row.length, 1); has(row[0], { lesson: L.math, updated_at: '2026-12-01 12:00:00' }); samePhone(row[0].updated_by, be.owner.phone); eq(JSON.parse(row[0].items_json), items);
    be.wait({ minutes: 1 }); list(be, [items[1]], be.app); eq(seen(be), [items[1]]); eq(be.rows('Attachments').map(r => [r.updated_at, r.updated_by]), [['2026-12-01 12:01:00', 'token']]);
    list(be, []); eq(seen(be), []);
  });

  it('tidies titles and fills in what is missing', () => {
    const be = begin(), a = upload(be, be.owner); list(be, [{ title: ' a\nb ', drive_file_id: a, type: 'PDF' }, { drive_file_id: a }]); eq(seen(be), [item(a, { title: 'a b' }), item(a, { title: 'Untitled', type: '' })]);
  });

  it('two lessons with the same folder name in different grades have their own files', () => { const be = begin(), a = upload(be, be.owner, { subject: 'science' }); list(be, [item(a)], null, L.sciPrep); eq(seen(be, L.sciSec), []); eq(seen(be, L.sciPrep).length, 1); });

  it('refuses a bad file id, type, page or lesson, and more than 40 files, keeping the old list', () => {
    const be = begin(), a = upload(be, be.owner); list(be, [item(a)]);
    [[item('short')], [item('https://example.test/x')], [item(a, { type: '../x' })], [item(a, { section: 'home' })], 'x', undefined, Array.from({ length: 41 }, () => item(a))].forEach(x => refusedQuietly(be, () => list(be, x)));
    has(list(be, Array.from({ length: 40 }, () => item(a))), { ok: true }); refusedQuietly(be, () => list(be, [], null, ''), /lesson/i); refusedQuietly(be, () => be.send('get_attachments', {}), /lesson/i);
  });

  it('is changed by the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = begin(), p = cast(be, 'math'), a = upload(be, p.teacher), data = { lesson: L.math, items: [item(a)] }; turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_attachments', data);
    has(be.send('admin_set_attachments', data, p.teacher), { ok: true }); samePhone(be.rows('Attachments')[0].updated_by, p.teacher.phone); turnedAway(be, p, ['teacher'], 'admin_set_attachments', { lesson: L.prog, items: [item(a)] });
  });

  it('a teacher can add only files uploaded for his subject, but keeps what the owner already put there', () => {
    const be = begin(), p = cast(be, 'math'), other = upload(be, be.owner, { subject: 'programming', lesson: last(L.prog) }), mine = upload(be, p.teacher);
    refusedQuietly(be, () => list(be, [item(mine), item(other)], p.teacher)); refusedQuietly(be, () => list(be, [item('no-such-file-at-all')], p.teacher));
    list(be, [item(other)]); has(list(be, [item(other), item(mine)], p.teacher), { ok: true }); eq(seen(be).length, 2);
  });
});

describe('removing a file', () => {
  it('puts it in the bin', () => { const be = begin(), a = upload(be, be.owner), b = upload(be, be.owner); eq(be.send('delete_attachment', { file_id: a }, be.app), { ok: true }); eq(be.files('ATTACH').map(f => f.id), [b]); });

  it('refuses anything that is not a lesson file', () => {
    const be = begin(), sara = be.student('Sara'), hw = be.send('upload_submission', { client_id: 'homework-0001', subject: 'math', lesson: last(L.math), submission_type: 'file', filename: 'a.txt', data_base64: 'QUJD' }, sara).file_id;
    [hw, 'STUDENTS', 'no-such-file', undefined].forEach(file_id => refusedQuietly(be, () => be.send('delete_attachment', { file_id }, be.owner), null, String(file_id)));
  });

  it('is for the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = begin(), p = cast(be, 'math'), a = upload(be, be.owner), other = upload(be, be.owner, { subject: 'programming' }); turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'delete_attachment', { file_id: a });
    turnedAway(be, p, ['teacher'], 'delete_attachment', { file_id: other }); has(be.send('delete_attachment', { file_id: a }, p.teacher), { ok: true });
  });
});
finish();
