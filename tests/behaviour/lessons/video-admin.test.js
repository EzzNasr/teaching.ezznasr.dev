// The owner, a teacher and Quiz Maker putting videos on lessons and locking them.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, VIDEO, EMBED, refusedQuietly, quietly, cast, turnedAway, STRANGERS } = require('./_lessons');
const B = 'https://www.youtube.com/embed/BBBBBBBBBBB', C = 'https://www.youtube.com/embed/CCCCCCCCCCC';
const set = (be, data, who) => be.send('admin_set_video', Object.assign({ lesson: L.prog, slot: 'lesson' }, data), who || be.owner);

describe('putting a video on a lesson', () => {
  it('a new video is saved locked, one row per place, with the Cairo time', () => {
    const be = start();
    has(set(be, { video_url: VIDEO }), { ok: true, lesson: L.prog, slot: 'lesson', embed_url: EMBED, locked: true });
    eq(be.columns('Videos'), ['lesson', 'slot', 'embed_url', 'locked', 'updated_at', 'title']);
    eq(be.rows('Videos'), [{ lesson: L.prog, slot: 'lesson', embed_url: EMBED, locked: true, updated_at: '2026-12-01 12:00:00', title: '' }]);
  });

  it('changing the link keeps the lock, and changing the lock keeps the link', () => {
    const be = start(); set(be, { video_url: VIDEO, locked: false }); be.wait({ minutes: 5 });
    has(set(be, { video_url: B }), { embed_url: B, locked: false });
    has(set(be, { locked: true }), { embed_url: B, locked: true });
    eq(be.rows('Videos'), [{ lesson: L.prog, slot: 'lesson', embed_url: B, locked: true, updated_at: '2026-12-01 12:05:00', title: '' }]);
  });

  it('a new link is what students get straight away', () => {
    const be = start(); set(be, { video_url: VIDEO, locked: false });
    has(be.send('get_video', { lesson: L.prog, slot: 'lesson' }), { embed_url: EMBED });
    set(be, { video_url: B }); has(be.send('get_video', { lesson: L.prog, slot: 'lesson' }), { embed_url: B });
    set(be, { video_url: '' }); has(be.send('get_video', { lesson: L.prog, slot: 'lesson' }), { found: false });
  });

  it('an empty link takes the video away, and doing it again is harmless', () => {
    const be = start(); set(be, { video_url: VIDEO }); set(be, { slot: 'quiz', video_url: B });
    has(set(be, { video_url: '' }), { ok: true, cleared: true }); eq(be.rows('Videos').map(r => r.slot), ['quiz']);
    has(set(be, { video_url: '' }), { ok: true, cleared: false });
  });

  it('understands every way of copying a YouTube or Vimeo link', () => {
    const be = start();
    ['https://www.youtube.com/watch?v=BBBBBBBBBBB&t=10s', 'https://m.youtube.com/watch?app=x&v=BBBBBBBBBBB', 'http://youtu.be/BBBBBBBBBBB?si=abc', 'https://youtube.com/shorts/BBBBBBBBBBB', 'https://www.youtube.com/live/BBBBBBBBBBB', '  ' + B + '  ']
      .forEach(u => eq(set(be, { video_url: u }).embed_url, B, u));
    eq(set(be, { video_url: 'https://player.vimeo.com/video/123456?h=abc' }).embed_url, 'https://player.vimeo.com/video/123456?h=abc');
    eq(set(be, { video_url: 'https://www.youtube-nocookie.com/embed/BBBBBBBBBBB?rel=0' }).embed_url, 'https://www.youtube-nocookie.com/embed/BBBBBBBBBBB?rel=0');
  });

  it('refuses anything that is not a video link, and keeps the old one', () => {
    const be = start(); set(be, { video_url: VIDEO });
    ['javascript:alert(1)', 'https://example.com/embed/BBBBBBBBBBB', 'https://www.youtube.com/', 'https://youtu.be/short', '<iframe src="' + B + '">', 'https://www.youtube.com.example.com/embed/BBBBBBBBBBB']
      .forEach(u => refusedQuietly(be, () => set(be, { video_url: u }), /YouTube or Vimeo/, u));
  });

  it('refuses a lock for a place that has no video, a request that changes nothing, and a bad lesson or place', () => {
    const be = start();
    refusedQuietly(be, () => set(be, { locked: true }), /video_url first/);
    refusedQuietly(be, () => set(be, {}), /Nothing to change/);
    refusedQuietly(be, () => set(be, { lesson: '../x', video_url: VIDEO }), /lesson/i);
    refusedQuietly(be, () => set(be, { slot: 'lesson-2', video_url: VIDEO }), /slot/i);
  });

  it('is for the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math'), data = { lesson: L.math, slot: 'lesson', video_url: VIDEO };
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_video', data);
    turnedAway(be, p, ['teacher'], 'admin_set_video', Object.assign({}, data, { lesson: L.prog }));
    [p.teacher, be.app, be.owner].forEach(w => has(be.send('admin_set_video', data, w), { ok: true }));
    eq(be.rows('Videos').length, 1);
  });

  it('a teacher\'s own Quiz Maker key works for his subject only, and stops when it is taken back', () => {
    const be = start(), tarek = { creds: { token: be.runJob('p4_mint_teacher_token', 'Tarek', 'math') } };
    has(set(be, { lesson: L.math, video_url: VIDEO }, tarek), { ok: true });
    refusedQuietly(be, () => set(be, { video_url: VIDEO }, tarek));
    be.runJob('p4_revoke_teacher_token', 'Tarek');
    refusedQuietly(be, () => set(be, { lesson: L.math, video_url: B }, tarek));
  });

  it('leaves one line in the log of changes, and a refused change leaves none', () => {
    const be = start(); set(be, { video_url: VIDEO, locked: true }, be.app); set(be, { video_url: 'nonsense' }, be.app);
    const log = be.rows('AuditLog').filter(r => r.action === 'admin_set_video');
    eq(log.length, 1); has(log[0], { at: '2026-12-01T12:00:00+02:00', who: 'token', target: L.prog });
  });
});

describe('a lesson video in several parts', () => {
  const save = (be, parts, who) => be.send('admin_set_video_parts', { lesson: L.prog, parts }, who || be.owner);
  const shape = be => be.rows('Videos').map(r => [r.slot, r.embed_url.slice(-1), r.title, r.locked]);

  it('saves one row per part, locked, with titles kept exactly as text', () => {
    const be = start();
    has(save(be, [{ video_url: VIDEO, title: '  =SUM(1)  and   more ' }, { video_url: B, title: '010' }, { video_url: C }]), { ok: true, locked: true });
    eq(shape(be), [['lesson', 'A', '=SUM(1) and more', true], ['lesson-2', 'B', '010', true], ['lesson-3', 'C', '', true]]);
    has(be.rows('Videos')[1], { lesson: L.prog, embed_url: B, updated_at: '2026-12-01 12:00:00' });
  });

  it('sending a new list reorders, renames and removes, and keeps the lock as it was', () => {
    const be = start(); save(be, [{ video_url: VIDEO, title: 'a' }, { video_url: B, title: 'b' }, { video_url: C, title: 'c' }]);
    set(be, { locked: false });
    save(be, [{ video_url: C, title: 'first now' }, { video_url: VIDEO, title: 'a' }]);
    eq(shape(be), [['lesson', 'C', 'first now', false], ['lesson-2', 'A', 'a', false]]);
    eq(be.send('get_video', { lesson: L.prog, slot: 'lesson' }).parts.map(p => p.title), ['first now', 'a'], 'students see it at once');
  });

  it('adding a part to an ordinary open video keeps it open; going back to one part makes it ordinary again', () => {
    const be = start(); set(be, { video_url: VIDEO, locked: false });
    save(be, [{ video_url: VIDEO }, { video_url: B }]); eq(shape(be).map(r => r[3]), [false, false]);
    save(be, [{ video_url: B }]); eq(shape(be), [['lesson', 'B', '', false]]);
    ok(!('parts' in be.send('get_video', { lesson: L.prog, slot: 'lesson' })));
  });

  it('going from four parts to one takes away exactly the other three, and no other lesson\'s video', () => {
    const be = start(); const other = (lesson, video_url) => has(be.send('admin_set_video', { lesson, slot: 'lesson', video_url }, be.owner), { ok: true });
    save(be, [{ video_url: VIDEO }, { video_url: B }]); other(L.math, B); save(be, [{ video_url: VIDEO }, { video_url: B }, { video_url: C }, { video_url: 'https://youtu.be/DDDDDDDDDDD' }]);
    [L.prog2, L.sciPrep, L.sciSec].forEach(l => other(l, C)); eq(be.rows('Videos').length, 8);
    save(be, [{ video_url: VIDEO }]);
    eq(be.rows('Videos').map(r => [r.lesson, r.slot, r.embed_url]), [[L.prog, 'lesson', EMBED], [L.math, 'lesson', B], [L.prog2, 'lesson', C], [L.sciPrep, 'lesson', C], [L.sciSec, 'lesson', C]]);
  });

  it('saving the parts again never opens a video that was closed by locking one part in the sheet', () => {
    ['lesson', 'lesson-2', 'lesson-3'].forEach(slot => {
      const be = start(), three = [{ video_url: VIDEO }, { video_url: B }, { video_url: C }]; save(be, three); set(be, { locked: false }); be.edit('Videos', { slot }, { locked: true });
      has(save(be, three), { ok: true, locked: true }, slot); eq(shape(be).map(r => r[3]), [true, true, true], slot);
      const r = be.send('get_video', { lesson: L.prog, slot: 'lesson' }); has(r, { locked: true }, slot); ok(!/embed_url/.test(JSON.stringify(r)), 'the link was given away: ' + JSON.stringify(r));
    });
  });

  it('a part copied twice in the sheet by hand is shown once', () => {
    const be = start(); save(be, [{ video_url: VIDEO, title: 'a' }, { video_url: B, title: 'b' }]); set(be, { locked: false }); be.seed('Videos', [], [be.rows('Videos')[1]]); eq(be.rows('Videos').length, 3); be.wait({ seconds: 61 });
    const seen = be.send('get_video', { lesson: L.prog, slot: 'lesson' }); eq(seen.parts.map(p => p.title), ['a', 'b']);
    eq(be.send('admin_list_videos', {}, be.owner).videos.map(v => v.parts.map(p => p.title)), [['a', 'b']]);
  });

  it('refuses an empty list, a part without a link, the same video twice and more than 20 parts, changing nothing', () => {
    const be = start(); save(be, [{ video_url: VIDEO }, { video_url: B }]);
    const many = n => Array.from({ length: n }, (_, i) => ({ video_url: 'https://youtu.be/' + String(i).padStart(11, 'x') }));
    refusedQuietly(be, () => save(be, []), /at least one/); refusedQuietly(be, () => save(be, 'x'), /at least one/);
    refusedQuietly(be, () => save(be, [{ video_url: VIDEO }, { title: 'no link' }]), /Part 2/);
    refusedQuietly(be, () => save(be, [{ video_url: VIDEO }, { video_url: B }, { video_url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA' }]), /Part 3.*part 1/);
    refusedQuietly(be, () => save(be, many(21)), /at most 20/);
    has(save(be, many(20)), { ok: true }); eq(be.rows('Videos').length, 20);
  });

  it('the single-video box cannot wipe a video that has parts', () => {
    const be = start(); save(be, [{ video_url: VIDEO }, { video_url: B }]);
    refusedQuietly(be, () => set(be, { video_url: '' }), /several parts/);
  });

  it('is for the owner, Quiz Maker and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math'), data = { lesson: L.math, parts: [{ video_url: VIDEO }] };
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_video_parts', data);
    [p.teacher, be.app].forEach(w => has(be.send('admin_set_video_parts', data, w), { ok: true }));
  });
});

describe('the list of videos', () => {
  it('shows a video in parts once, with its parts, beside the other places', () => {
    const be = start(); set(be, { slot: 'quiz', video_url: C, locked: false });
    be.send('admin_set_video_parts', { lesson: L.prog, parts: [{ video_url: VIDEO, title: 'a' }, { video_url: B, title: 'b' }] }, be.owner);
    eq(quietly(be, () => be.send('admin_list_videos', {}, be.app)).videos, [
      { lesson: L.prog, slot: 'quiz', embed_url: C, locked: false, updated_at: '2026-12-01 12:00:00' },
      { lesson: L.prog, slot: 'lesson', embed_url: EMBED, locked: true, updated_at: '2026-12-01 12:00:00', parts: [{ title: 'a', embed_url: EMBED }, { title: 'b', embed_url: B }] }]);
  });

  it('a teacher sees his own subject only; students and assistants see nothing', () => {
    const be = start(), p = cast(be, 'math'); set(be, { video_url: VIDEO }); set(be, { lesson: L.math, video_url: B });
    eq(be.send('admin_list_videos', {}, p.teacher).videos.map(v => v.lesson), [L.math]);
    eq(be.send('admin_list_videos', {}, be.owner).videos.length, 2);
    eq(be.send('admin_list_videos', {}, p.otherTeacher).videos, []);
    turnedAway(be, p, ['nobody', 'badToken', 'oldOwner', 'student', 'assistant', 'helper'], 'admin_list_videos', {});
  });

  it('is empty before the first video', () => { const be = start(); eq(be.send('admin_list_videos', {}, be.owner), { ok: true, videos: [] }); });
});

describe('locking a whole lesson', () => {
  const lock = (be, locked, who, lesson) => be.send('admin_set_lesson_lock', { lesson: lesson || L.prog, locked }, who || be.owner);

  it('keeps one row per lesson', () => {
    const be = start(); lock(be, true); be.wait({ hours: 1 }); lock(be, false); lock(be, 'TRUE', null, L.prog2);
    eq(be.columns('Lessons'), ['lesson', 'locked', 'updated_at']);
    eq(be.rows('Lessons'), [{ lesson: L.prog, locked: false, updated_at: '2026-12-01 13:00:00' }, { lesson: L.prog2, locked: true, updated_at: '2026-12-01 13:00:00' }]);
  });

  it('must be told locked or not, and for which lesson', () => {
    const be = start(); refusedQuietly(be, () => lock(be, undefined), /locked/); refusedQuietly(be, () => lock(be, null), /locked/); refusedQuietly(be, () => lock(be, true, null, 'a b'), /lesson/i);
  });

  it('is for the owner and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math'), data = { lesson: L.math, locked: true };
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_lesson_lock', data);
    has(be.send('admin_set_lesson_lock', data, p.teacher), { ok: true, locked: true });
    turnedAway(be, p, ['teacher'], 'admin_set_lesson_lock', { lesson: L.prog, locked: true });
  });
});

describe('the list of all lessons on the site', () => {
  const site = [L.prog + '/index.html', L.prog + '/quiz.html', L.math + '/index.html', L.math + '/assignment.html', 'math/index.html', 'math/sat/index.html',
    'dashboard/x/index.html', 'dashboard/x/quiz.html', '_deleted-lessons/a/index.html', '_deleted-lessons/a/quiz.html', 'README.md'];

  it('holds every folder with a quiz or homework page, and nothing else', () => {
    const be = start(); be.siteFiles = site;
    eq(quietly(be, () => be.send('admin_list_lessons', {}, be.owner)), { ok: true, tracks: ['math', 'programming'],
      lessons: [{ lesson: L.math, track: 'math', has_quiz: false, has_assignment: true }, { lesson: L.prog, track: 'programming', has_quiz: true, has_assignment: false }] });
  });

  it('is read from the site again after ten minutes, not on every visit', () => {
    const be = start(); be.siteFiles = site; const ask = () => be.send('admin_list_lessons', {}, be.owner).lessons.length;
    eq(ask(), 2); be.siteFiles = site.concat(L.prog2 + '/index.html', L.prog2 + '/quiz.html'); eq(ask(), 2);
    eq(be.http().length, 1); be.wait({ minutes: 11 }); eq(ask(), 3);
  });

  it('a teacher sees his own subject only; students and assistants see nothing', () => {
    const be = start(), p = cast(be, 'math'); be.siteFiles = site;
    const r = be.send('admin_list_lessons', {}, p.teacher); eq(r.lessons.map(l => l.lesson), [L.math]); eq(r.tracks, ['math']);
    turnedAway(be, p, ['nobody', 'badToken', 'oldOwner', 'student', 'assistant', 'helper'], 'admin_list_lessons', {});
  });

  it('says so when the site\'s list cannot be read', () => {
    const be = start(); be.onHttp(c => (/api\.github\.com/.test(c.url) ? { code: 403, body: {} } : null));
    refused(be.send('admin_list_lessons', {}, be.owner), /403/);
    const none = start({ props: { GITHUB_REPO: null } }); refused(none.send('admin_list_lessons', {}, none.owner), /GITHUB_REPO/);
  });
});
finish();
