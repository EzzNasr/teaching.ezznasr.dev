// How much of a lesson video a student has really watched.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, VIDEO, quietly, refusedQuietly } = require('./_lessons');
const A = 'AAAAAAAAAAA', B = 'BBBBBBBBBBB';

const withVideo = (locked = false) => { const be = start(); be.send('admin_set_video', { lesson: L.prog, slot: 'lesson', video_url: VIDEO, locked }, be.owner); return be; };
const report = (be, who, pct, o = {}) => { be.wait({ seconds: 11 }); return be.send('record_watch', Object.assign({ lesson: L.prog, pct, duration_s: 600 }, o), who); };

describe('watching a video', () => {
  it('saves one row per student and lesson', () => {
    const be = withVideo(), sara = be.student('Sara', { phone: '01000000002' });
    has(report(be, sara, 41.26), { ok: true, pct: 41.3 });
    eq(be.columns('WatchProgress'), ['phone', 'lesson', 'pct', 'duration_s', 'first_at', 'updated_at', 'parts']);
    eq(be.rows('WatchProgress'), [{ phone: '01000000002', lesson: L.prog, pct: 41.3, duration_s: 600, first_at: '2026-12-01 12:00:11', updated_at: '2026-12-01 12:00:11', parts: '' }]);
  });

  it('only ever goes up: watching the start again does not take anything away', () => {
    const be = withVideo(), sara = be.student('Sara'); report(be, sara, 80);
    has(report(be, sara, 20), { ok: true, pct: 80 });
    has(be.rows('WatchProgress')[0], { pct: 80, updated_at: '2026-12-01 12:00:11' });
    report(be, sara, 95); eq(be.rows('WatchProgress').length, 1);
    has(be.rows('WatchProgress')[0], { pct: 95, first_at: '2026-12-01 12:00:11', updated_at: '2026-12-01 12:00:33' });
  });

  it('two students, and two lessons of one student, are kept apart', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona');
    be.send('admin_set_video', { lesson: L.prog2, slot: 'lesson', video_url: VIDEO, locked: false }, be.owner);
    report(be, sara, 30); report(be, mona, 60); report(be, sara, 90, { lesson: L.prog2 }); report(be, sara, 35);
    eq(be.rows('WatchProgress').map(r => [r.phone, r.lesson, r.pct]), [[sara.phone, L.prog, 35], [mona.phone, L.prog, 60], [sara.phone, L.prog2, 90]]);
  });

  it('after rows are deleted from the sheet, progress still goes to the right student and the right lesson', () => {
    const be = withVideo(), [ali, sara, mona] = ['Ali', 'Sara', 'Mona'].map(n => be.student(n)), list = () => be.rows('WatchProgress').map(r => [r.phone, r.lesson, r.pct]);
    [L.prog2, L.math].forEach(lesson => be.send('admin_set_video', { lesson, slot: 'lesson', video_url: VIDEO, locked: false }, be.owner));
    const first = () => { report(be, ali, 10); report(be, sara, 20); report(be, mona, 30); report(be, mona, 40, { lesson: L.prog2 }); report(be, ali, 50, { lesson: L.math }); };
    first(); eq(be.deleteRows('WatchProgress', { phone: ali.phone, lesson: L.prog }), 1);
    has(report(be, sara, 90), { ok: true, pct: 90 }); eq(list(), [[sara.phone, L.prog, 90], [mona.phone, L.prog, 30], [mona.phone, L.prog2, 40], [ali.phone, L.math, 50]], 'Mona has moved into the row that was Sara\'s');
    has(report(be, mona, 80), { ok: true, pct: 80 }); eq(list(), [[sara.phone, L.prog, 90], [mona.phone, L.prog, 80], [mona.phone, L.prog2, 40], [ali.phone, L.math, 50]], 'Mona\'s other lesson has moved into the row of this one');
  });

  it('a number above 100 counts as 100, below 0 as 0, and nonsense is ignored', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona');
    has(report(be, sara, 250), { pct: 100 }); has(report(be, mona, -5), { pct: 0 });
    ['abc', null, undefined].forEach(p => { be.wait({ seconds: 11 }); has(quietly(be, () => be.send('record_watch', { lesson: L.prog, pct: p }, sara)), { ok: true, ignored: true }); });
  });

  it('reports that come faster than every ten seconds are not saved', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona'); report(be, sara, 10);
    be.wait({ seconds: 5 });
    has(quietly(be, () => be.send('record_watch', { lesson: L.prog, pct: 50 }, sara)), { ignored: true });
    has(be.send('record_watch', { lesson: L.prog, pct: 50 }, mona), { pct: 50 }, 'another student is not held back');
    has(report(be, sara, 50), { pct: 50 });
  });

  it('does not count a video the student may not watch, and counts it once she has access', () => {
    const be = withVideo(true), sara = be.student('Sara');
    has(quietly(be, () => report(be, sara, 50)), { ignored: true });
    be.send('admin_grant_access', { phone: sara.phone, scope: L.prog, never: true }, be.owner);
    has(report(be, sara, 50), { pct: 50 });
    be.send('admin_set_lesson_lock', { lesson: L.prog, locked: true }, be.owner); has(report(be, sara, 60), { pct: 60 });
  });

  it('does not count when the whole lesson is locked, when there is no video, or when the owner is previewing', () => {
    const be = withVideo(), sara = be.student('Sara');
    has(quietly(be, () => report(be, sara, 50, { lesson: L.math })), { ignored: true });
    has(quietly(be, () => report(be, be.owner, 50)), { ignored: true });
    be.send('admin_set_lesson_lock', { lesson: L.prog, locked: true }, be.owner);
    has(quietly(be, () => report(be, sara, 50)), { ignored: true });
  });

  it('needs the student\'s own live session', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona'); be.signIn(sara);
    refusedQuietly(be, () => report(be, null, 50)); refusedQuietly(be, () => report(be, sara, 50));
    refusedQuietly(be, () => report(be, { creds: { student_id: sara.phone, session_token: mona.creds.session_token } }, 50));
    refusedQuietly(be, () => report(be, mona, 50, { lesson: '' }), /lesson/i);
  });
});

describe('watching a video in parts', () => {
  const split = be => has(be.send('admin_set_video_parts', { lesson: L.prog, parts: [{ video_url: VIDEO }, { video_url: 'https://youtu.be/' + B }] }, be.owner), { ok: true });
  const two = () => { const be = withVideo(); split(be); return be; };

  it('finishing one part of two is half the lesson; the rest is weighed by the length of each part', () => {
    const be = two(), sara = be.student('Sara');
    has(report(be, sara, 100, { video: A, duration_s: 600 }), { pct: 50 });
    has(report(be, sara, 50, { video: B, duration_s: 200 }), { pct: 87.5 });          // (600 + 100) of 800 seconds
    has(report(be, sara, 100, { video: B, duration_s: 200 }), { pct: 100 });
    const rows = be.rows('WatchProgress'); eq(rows.length, 1); has(rows[0], { pct: 100, duration_s: 800 });
    eq(JSON.parse(rows[0].parts), { [A]: [100, 600], [B]: [100, 200] });
  });

  it('watching a part again from the start takes nothing away', () => {
    const be = two(), sara = be.student('Sara'); report(be, sara, 80, { video: A }); report(be, sara, 60, { video: B });
    has(report(be, sara, 5, { video: A }), { pct: 70 }); eq(JSON.parse(be.rows('WatchProgress')[0].parts)[A], [80, 600]);
  });

  it('two parts may report within the same ten seconds', () => {
    const be = two(), sara = be.student('Sara'); report(be, sara, 100, { video: A });
    has(be.send('record_watch', { lesson: L.prog, pct: 100, duration_s: 600, video: B }, sara), { pct: 100 });
  });

  it('a page opened before the video was split counts for part one, and a video no longer in the list is ignored', () => {
    const be = two(), sara = be.student('Sara'); report(be, sara, 60);
    eq(JSON.parse(be.rows('WatchProgress')[0].parts), { [A]: [60, 600] });
    has(quietly(be, () => report(be, sara, 100, { video: 'ZZZZZZZZZZZ' })), { ignored: true });
  });

  it('what was watched before the video was split is kept as part one', () => {
    const be = withVideo(), sara = be.student('Sara'); report(be, sara, 90); split(be);
    report(be, sara, 100, { video: B });
    eq(JSON.parse(be.rows('WatchProgress')[0].parts), { [A]: [90, 600], [B]: [100, 600] }); has(be.rows('WatchProgress')[0], { pct: 95 });
  });
});
finish();
