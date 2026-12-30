// Who gets a lesson video's link, and what everyone else is told instead.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, VIDEO, EMBED, quiz, putQuiz, quietly, cast } = require('./_lessons');

const hidden = (r, note) => ok(!/AAAAAAAAAAA|BBBBBBBBBBB|embed_url/.test(JSON.stringify(r)), (note || 'the answer') + ' gives the link away: ' + JSON.stringify(r));
const withVideo = (o = {}, locked = true, slot = 'lesson') => { const be = start(o); has(be.send('admin_set_video', { lesson: L.prog, slot, video_url: VIDEO, locked }, be.owner), { ok: true }); return be; };
const watch = (be, who, lesson = L.prog, slot = 'lesson') => be.send('get_video', { lesson, slot }, who);
const grant = (be, who, o = {}) => { const r = be.send('admin_grant_access', Object.assign({ phone: who.phone, scope: L.prog, never: true }, o), be.owner); eq(r.ok, true, JSON.stringify(r)); return r; };

describe('watching a lesson video', () => {
  it('an open video is for everyone, signed in or not', () => {
    const be = withVideo({}, false), sara = be.student('Sara');
    [null, sara, be.owner].forEach(who => has(quietly(be, () => watch(be, who)), { ok: true, found: true, locked: false, embed_url: EMBED }));
  });

  it('a lesson without a video shows nothing at all', () => {
    const be = start();
    eq(quietly(be, () => watch(be, null)), { ok: true, found: false });
  });

  it('a visitor sees a locked video as "sign in", with how to pay, and never its link', () => {
    const be = withVideo({ props: { PAY_INSTRUCTIONS: '  Send 200 to 010 / ابعت ٢٠٠ ' } }), r = quietly(be, () => watch(be, null));
    has(r, { found: true, locked: true, need: 'login', pay_info: 'Send 200 to 010 / ابعت ٢٠٠' });
    ok(!r.session_replaced && !r.no_video); hidden(r);
  });

  it('a signed-in student who has not paid is asked to pay, and never gets the link', () => {
    const be = withVideo({ props: { PAY_INSTRUCTIONS: 'Send 200' } }), sara = be.student('Sara'), r = quietly(be, () => watch(be, sara));
    has(r, { found: true, locked: true, need: 'payment', pay_info: 'Send 200' });
    ok(!('request' in r) && !('expired' in r)); hidden(r);
  });

  it('access given to one student opens the video for her only, and for that lesson only', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona');
    be.send('admin_set_video', { lesson: L.prog2, slot: 'lesson', video_url: 'https://youtu.be/BBBBBBBBBBB' }, be.owner);
    grant(be, sara);
    has(watch(be, sara), { found: true, locked: true, embed_url: EMBED });
    const other = watch(be, mona); has(other, { need: 'payment' }); hidden(other);
    const next = watch(be, sara, L.prog2); has(next, { need: 'payment' }); hidden(next);
  });

  it('access to a whole folder opens every lesson inside it and none beside it', () => {
    const be = withVideo(), sara = be.student('Sara');
    be.send('admin_set_video', { lesson: 'programming/baccalaureate/grade-2-secondary/x', slot: 'lesson', video_url: VIDEO }, be.owner);
    grant(be, sara, { scope: 'programming/baccalaureate/grade-1-secondary/*' });
    has(watch(be, sara), { embed_url: EMBED });
    const other = watch(be, sara, 'programming/baccalaureate/grade-2-secondary/x'); has(other, { need: 'payment' }); hidden(other);
  });

  it('access lasts to the end of its last day in Cairo, then the student is told when it ended', () => {
    const be = withVideo(), sara = be.student('Sara'); grant(be, sara, { never: false, expires_at: '2026-12-05' });
    be.setNow('2026-12-05T21:59:00Z'); has(watch(be, sara), { embed_url: EMBED });       // 23:59 in Cairo
    be.setNow('2026-12-05T22:01:00Z');                                                    // 00:01 the next day
    const r = watch(be, sara); has(r, { need: 'payment', expired: '2026-12-05' }); hidden(r);
  });

  it('a student waiting for approval sees that, gets the link once approved, and loses it when the payment is cancelled', () => {
    const be = withVideo(), sara = be.student('Sara');
    has(be.send('request_access', { lesson: L.prog, reference: '01012345678', txn_id: '026123456789' }, sara), { ok: true });
    const waiting = watch(be, sara); has(waiting, { need: 'payment', request: 'pending' }); hidden(waiting);
    const id = be.rows('Payments')[0].payment_id;
    has(be.send('admin_decide_payment', { payment_id: id, decision: 'approve' }, be.owner), { ok: true });
    has(watch(be, sara), { embed_url: EMBED });
    be.edit('Payments', { payment_id: id }, { status: 'rejected' });                       // the owner changes it by hand
    const off = watch(be, sara); has(off, { need: 'payment', request: 'rejected' }); hidden(off);
  });

  it('a device that was signed out by a newer sign-in is told so and gets no link, even with paid access', () => {
    const be = withVideo(), sara = be.student('Sara'); grant(be, sara); const now = be.signIn(sara);
    const r = watch(be, sara); has(r, { need: 'login', session_replaced: true }); hidden(r);
    has(watch(be, now), { embed_url: EMBED });
  });

  it('sending someone else\'s phone without her session is the same as not being signed in', () => {
    const be = withVideo(), sara = be.student('Sara'), mona = be.student('Mona'); grant(be, sara);
    [{ student_id: sara.phone }, { student_id: sara.phone, session_token: mona.creds.session_token }].forEach(d => {
      const r = be.send('get_video', Object.assign({ lesson: L.prog, slot: 'lesson' }, d)); has(r, { need: 'login' }); hidden(r);
    });
  });

  it('the owner can preview a locked video, and still sees that it is locked', () => {
    const be = withVideo(); has(watch(be, be.owner), { found: true, locked: true, embed_url: EMBED });
  });

  it('the lesson, quiz and homework videos are separate', () => {
    const be = withVideo({}, false, 'quiz');
    be.send('admin_set_video', { lesson: L.prog, slot: 'assignment', video_url: 'https://youtu.be/BBBBBBBBBBB' }, be.owner);
    has(watch(be, null, L.prog, 'quiz'), { locked: false, embed_url: EMBED });
    has(watch(be, null, L.prog, 'lesson'), { found: false });
    const r = watch(be, null, L.prog, 'assignment'); has(r, { need: 'login' }); hidden(r);
  });

  it('two lessons with the same folder name in different grades never share a video or an access', () => {
    const be = start(), sara = be.student('Sara', { year: 'Prep 3' });
    be.send('admin_set_video', { lesson: L.sciPrep, slot: 'lesson', video_url: VIDEO }, be.owner);
    be.send('admin_set_video', { lesson: L.sciSec, slot: 'lesson', video_url: 'https://youtu.be/BBBBBBBBBBB' }, be.owner);
    grant(be, sara, { scope: L.sciPrep });
    has(watch(be, sara, L.sciPrep), { embed_url: EMBED });
    const r = watch(be, sara, L.sciSec); has(r, { need: 'payment' }); hidden(r);
  });

  it('the page address may carry capitals and extra slashes', () => {
    const be = withVideo({}, false); has(watch(be, null, '/Programming//Baccalaureate/Grade-1-Secondary/Chapter-1-Lesson-1-Algorithms/'), { embed_url: EMBED });
  });

  it('a request without a proper lesson or video place is refused', () => {
    const be = withVideo({}, false);
    [undefined, '', '../secret', 'a/../b', 'فصل'].forEach(l => refused(quietly(be, () => be.send('get_video', { lesson: l, slot: 'lesson' })), /lesson/i, String(l)));
    [undefined, 'lesson-2', 'constructor'].forEach(s => refused(quietly(be, () => be.send('get_video', { lesson: L.prog, slot: s })), /slot/i, String(s)));
  });

  it('a lock cell emptied by hand in the sheet closes the video, it never opens it', () => {
    const be = withVideo({}, false); has(watch(be, null), { embed_url: EMBED });
    be.edit('Videos', { lesson: L.prog }, { locked: '' }); be.wait({ seconds: 61 });
    const r = watch(be, null); has(r, { locked: true, need: 'login' }); hidden(r);
  });

  it('a video locked by hand in the sheet is closed within a minute', () => {
    const be = withVideo({}, false); watch(be, null);
    be.edit('Videos', { lesson: L.prog }, { locked: true }); be.wait({ seconds: 61 });
    const r = watch(be, null); has(r, { need: 'login' }); hidden(r);
  });
});

describe('locking a whole lesson', () => {
  const lock = (be, locked, lesson = L.prog) => has(be.send('admin_set_lesson_lock', { lesson, locked }, be.owner), { ok: true, locked });

  it('closes its open videos at once, and opening the lesson opens them again', () => {
    const be = withVideo({}, false), sara = be.student('Sara'); has(watch(be, sara), { embed_url: EMBED });
    lock(be, true);
    const r = watch(be, sara); has(r, { locked: true, need: 'payment' }); hidden(r);
    grant(be, sara); has(watch(be, sara), { embed_url: EMBED });
    lock(be, false); has(watch(be, null), { locked: false, embed_url: EMBED });
  });

  it('a damaged lock tab, or a lock emptied by hand, closes the lesson instead of opening it', () => {
    const be = withVideo({}, false), sara = be.student('Sara'); be.seed('Lessons', ['lesson', 'updated_at'], [{ lesson: L.prog }]);
    [null, sara].forEach(who => { const r = watch(be, who); has(r, { found: true, locked: true }); hidden(r); });
    const b2 = withVideo({}, false); b2.send('admin_set_lesson_lock', { lesson: L.prog, locked: false }, b2.owner); b2.edit('Lessons', { lesson: L.prog }, { locked: '' }); b2.wait({ seconds: 61 });
    const r = watch(b2, null); has(r, { found: true, locked: true }); hidden(r);
  });

  it('opening the lesson does not open a video that was locked on its own', () => {
    const be = withVideo({}, true); lock(be, true); lock(be, false);
    const r = watch(be, null); has(r, { locked: true, need: 'login' }); hidden(r);
  });

  it('shows a lock even before there is a video, and says there is none yet', () => {
    const be = start(), sara = be.student('Sara'), paid = be.student('Paid'); lock(be, true); grant(be, paid);
    has(watch(be, null), { found: true, locked: true, need: 'login', no_video: true });
    has(watch(be, sara), { found: true, locked: true, need: 'payment', no_video: true });
    const r = watch(be, paid); has(r, { found: true, no_video: true }); ok(!r.need, 'a student with access is not asked to pay');
    has(watch(be, be.owner), { found: false });
  });

  it('leaves a lesson with the same folder name in another grade alone', () => {
    const be = start(); [L.sciPrep, L.sciSec].forEach(lesson => be.send('admin_set_video', { lesson, slot: 'lesson', video_url: VIDEO, locked: false }, be.owner));
    lock(be, true, L.sciPrep);
    has(watch(be, null, L.sciPrep), { need: 'login' }); has(watch(be, null, L.sciSec), { locked: false });
  });

  it('a new lesson in a subject another teacher teaches starts closed until someone opens it', () => {
    const be = start(); be.teacher('Adam', 'science');
    [L.sciSec, L.prog].forEach(lesson => be.send('admin_set_video', { lesson, slot: 'lesson', video_url: VIDEO, locked: false }, be.owner));
    const r = watch(be, null, L.sciSec); has(r, { locked: true, need: 'login' }); hidden(r);
    has(watch(be, null, L.prog), { locked: false });
    lock(be, false, L.sciSec); has(watch(be, null, L.sciSec), { locked: false, embed_url: EMBED });
  });
});

describe('a video in several parts', () => {
  const parts = [{ video_url: VIDEO, title: 'الجزء الأول' }, { video_url: 'https://youtu.be/BBBBBBBBBBB', title: 'Part two' }];
  const setup = () => { const be = start(); has(be.send('admin_set_video_parts', { lesson: L.prog, parts }, be.owner), { ok: true }); return be; };

  it('someone without access sees the titles only', () => {
    const be = setup();
    [null, be.student('Sara')].forEach(who => { const r = watch(be, who); eq(r.parts, [{ title: 'الجزء الأول' }, { title: 'Part two' }]); hidden(r); });
  });

  it('one access opens every part, in order', () => {
    const be = setup(), sara = be.student('Sara'); grant(be, sara);
    const r = watch(be, sara);
    has(r, { embed_url: EMBED, parts: [{ title: 'الجزء الأول', embed_url: EMBED }, { title: 'Part two', embed_url: 'https://www.youtube.com/embed/BBBBBBBBBBB' }] });
  });

  it('opening the video opens all of its parts, and locking closes them all', () => {
    const be = setup();
    be.send('admin_set_video', { lesson: L.prog, slot: 'lesson', locked: false }, be.owner);
    eq(be.rows('Videos').map(r => r.locked), [false, false]); eq(watch(be, null).parts.length, 2); ok(watch(be, null).parts[1].embed_url);
    be.send('admin_set_video', { lesson: L.prog, slot: 'lesson', locked: true }, be.owner);
    eq(be.rows('Videos').map(r => r.locked), [true, true]); hidden(watch(be, null));
  });

  it('one part locked by hand closes the whole video', () => {
    const be = setup();
    be.send('admin_set_video', { lesson: L.prog, slot: 'lesson', locked: false }, be.owner);
    be.edit('Videos', { slot: 'lesson-2' }, { locked: true }); be.wait({ seconds: 61 });
    hidden(watch(be, null));
  });
});

describe('end dates the owner types into the sheet by hand', () => {
  const TABS = ['Entitlements', 'QuizAccess', 'GroupGrants'];
  const setup = () => {
    const be = withVideo(), sara = be.student('Sara'), late = be.student('Late'); putQuiz(be, L.prog, quiz());
    has(be.send('admin_set_quiz_lock', { lesson: L.prog, locked: true }, be.owner), { ok: true });
    has(be.send('admin_group_add', { group: 'G', phones: [sara.phone] }, be.owner), { ok: true });
    ['access', 'quiz_access'].forEach(x => has(be.send('admin_group_grant_' + x, { group: 'G', scope: L.prog, lesson: L.prog, never: true }, be.owner), { ok: true }));
    const type = value => TABS.forEach(tab => ok(be.edit(tab, tab === 'GroupGrants' ? { group_key: 'g' } : { phone: sara.phone }, { expires_at: value }) > 0, tab));
    const opened = who => [!!watch(be, who).embed_url, !!be.send('get_quiz', { lesson: L.prog }, who).quiz];
    const join = () => has(be.send('admin_group_add', { group: 'G', phones: [late.phone] }, be.owner), { ok: true });
    return { be, sara, late, type, opened, join };
  };

  it('a date stands for that day even when the sheet is set to another time zone', () => {
    const { be, sara, late, type, opened, join } = setup();
    be.world.books.STUDENTS.getSpreadsheetTimeZone = () => 'Asia/Tokyo';
    type(new Date('2026-12-02T15:00:00Z'));                       // 3 December, as typed in that sheet
    be.setNow('2026-12-03T10:00:00Z'); eq(opened(sara), [true, true]); join(); eq(opened(late), [true, true]);
    eq(['Entitlements', 'QuizAccess'].map(tab => be.rows(tab).find(r => r.phone === late.phone).expires_at), ['2026-12-03', '2026-12-03']);
    be.setNow('2026-12-04T10:00:00Z'); eq(opened(sara), [false, false]);
  });

  it('a date nobody can read opens nothing, for the student or for those who join her group', () => {
    ['next week', '31/12/2026'].forEach(typed => {
      const { sara, late, type, opened, join } = setup(); eq(opened(sara), [true, true]);
      type(typed); eq(opened(sara), [false, false], typed); join(); eq(opened(late), [false, false], typed + ', joined later');
    });
  });
});
finish();
