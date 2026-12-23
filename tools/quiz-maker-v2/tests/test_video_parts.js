// A lesson in several parts: admin_set_video_parts, get_video / admin_list_videos parts, one lock, per-part record_watch.
const { load } = require('./harness');
const crypto = require('crypto');
let pass = 0, fail = 0;
const t = (name, cond, extra) => { (cond ? pass++ : fail++); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  -> ' + JSON.stringify(extra))); };
const H = s => crypto.createHash('sha256').update(s).digest('hex');
const { post, getSS, cache } = load(process.argv[2]);
const wipe = () => Object.keys(cache).forEach(k => delete cache[k]);
const TOK = { token: 'tok' }, L = 'programming/engineering/dsa';
const ID = n => ('part' + n + 'xxxxxxxxxxx').slice(0, 11), URL = n => 'https://youtu.be/' + ID(n), EMB = n => 'https://www.youtube.com/embed/' + ID(n);
const reg = (phone, name) => { const r = post({ action: 'register_student', phone, password_hash: H(name), display_name: name, year: 'Senior 1', parent_phone: '011' + phone.slice(3) }); return { student_id: r.student_id, session_token: r.session_token }; };
const SARA = reg('01000000002', 'Sara'), OMAR = reg('01000000003', 'Omar');
const setParts = (parts, who = TOK, lesson = L) => post(Object.assign({ action: 'admin_set_video_parts', lesson, parts }, who));
const get = (who = {}) => post(Object.assign({ action: 'get_video', lesson: L, slot: 'lesson' }, who));
const lock = locked => post(Object.assign({ action: 'admin_set_video', lesson: L, slot: 'lesson', locked }, TOK));
const list = () => post(Object.assign({ action: 'admin_list_videos' }, TOK)).videos.filter(v => v.lesson === L);
const tab = n => { const sh = getSS('STU').getSheetByName(n); return sh ? sh.getDataRange().getValues() : [[]]; };
const objs = n => { const v = tab(n), h = v[0]; return v.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
let r;

// who and what is refused
t('a student cannot set parts', setParts([{ video_url: URL(1) }], SARA).ok === false);
t('no credentials: refused', setParts([{ video_url: URL(1) }], {}).ok === false);
t('an empty list is refused', setParts([]).ok === false);
t('a part without a link is refused', /Part 2 has no video link/.test(setParts([{ video_url: URL(1) }, { title: 'x' }]).error));
t('a link that is not YouTube / Vimeo is refused', setParts([{ video_url: 'https://evil.example/x' }]).ok === false);
t('the same video twice is refused', /Part 2 is the same video as part 1/.test(setParts([{ video_url: URL(1) }, { video_url: EMB(1) }]).error));
t('more than 12 parts is refused', /at most 12/.test(setParts(Array.from({ length: 13 }, (_, i) => ({ video_url: URL(i + 10) }))).error));
t('refused calls write nothing', objs('Videos').length === 0, objs('Videos'));
t('a part slot cannot be set or read on its own', post(Object.assign({ action: 'admin_set_video', lesson: L, slot: 'lesson-2', video_url: URL(1) }, TOK)).ok === false && post({ action: 'get_video', lesson: L, slot: 'lesson-2' }).ok === false);

// an ordinary lesson becomes one in parts
post(Object.assign({ action: 'admin_set_video', lesson: L, slot: 'lesson', video_url: URL(1) }, TOK));
lock(false);
r = get(); t('one video: no parts in the answer', r.embed_url === EMB(1) && !('parts' in r), r);
r = post(Object.assign({ action: 'record_watch', lesson: L, pct: 60, duration_s: 600 }, SARA));
t('one video: progress as before', r.pct === 60, r);
wipe();
r = setParts([{ video_url: URL(1), title: ' Prim \n algorithm ' }, { video_url: URL(2), title: '=1+1' }, { video_url: URL(3) }]);
t('three parts saved, the open lock kept', r.ok && r.locked === false && r.parts.length === 3, r);
t('titles are tidied', r.parts[0].title === 'Prim algorithm', r.parts);
r = get(); t('unlocked: anyone gets every part in order', r.embed_url === EMB(1) && r.parts.map(p => p.embed_url).join() === [1, 2, 3].map(EMB).join() && r.parts[1].title === '=1+1', r);
t('the list shows ONE row with its parts', list().length === 1 && list()[0].slot === 'lesson' && list()[0].parts.length === 3, list());

// one lock, one access
lock(true);
t('locking the lesson video locks every part row', objs('Videos').every(v => v.locked === true), objs('Videos'));
r = get(SARA); t('locked: titles only, no URL of any part leaks', r.need === 'payment' && r.parts.length === 3 && r.parts[0].title === 'Prim algorithm' && ![1, 2, 3].some(n => JSON.stringify(r).includes(ID(n))), r);
r = get(); t('signed out: the same', r.need === 'login' && r.parts.length === 3 && !JSON.stringify(r).includes('embed'), r);
post(Object.assign({ action: 'admin_grant_access', phone: '01000000002', scope: L, never: true }, TOK));
r = get(SARA); t('one grant opens every part', r.parts.length === 3 && r.parts[2].embed_url === EMB(3), r);
getSS('STU').getSheetByName('Videos').set(2, tab('Videos')[0].indexOf('locked') + 1, false); wipe();
t('one part still locked by hand in the Sheet keeps them all locked', get(OMAR).need === 'payment');
lock(true);

// watching
const watch = (who, pct, n, dur = 600) => { wipe(); return post(Object.assign({ action: 'record_watch', lesson: L, pct, duration_s: dur }, n ? { video: ID(n) } : {}, who)); };
const row = p => objs('WatchProgress').filter(x => String(x.phone).endsWith(p))[0];
post(Object.assign({ action: 'admin_grant_access', phone: '01000000003', scope: L, never: true }, TOK));
r = watch(OMAR, 100, 1); t('finishing part 1 of 3 is a third, not "watched"', r.pct === 33.3, r);
r = watch(OMAR, 100, 2, 1800); t('parts weigh by length (10 + 30 min of 10 + 30 + unknown 20)', r.pct === 66.7, r);
r = watch(OMAR, 100, 3, 600); t('all parts: 100', r.pct === 100, r);
t('one WatchProgress row per student, whole length stored', objs('WatchProgress').filter(x => String(x.phone).endsWith('3')).length === 1 && Number(row('3').duration_s) === 3000, row('3'));
t('an unknown video is ignored', watch(OMAR, 50, 9).ignored === true);
r = watch(SARA, 100, 2); t('progress from before the split belongs to part 1 (60 + 100 + 0)', r.pct === 60 && JSON.parse(row('2').parts)[ID(1)][0] === 60, [r, row('2')]);
r = watch(SARA, 90); t('a page loaded before the split reports part 1', JSON.parse(row('2').parts)[ID(1)][0] === 90 && r.pct === 63.3, [r, row('2')]);
wipe(); post(Object.assign({ action: 'record_watch', lesson: L, pct: 10, duration_s: 600, video: ID(1) }, SARA));
r = post(Object.assign({ action: 'record_watch', lesson: L, pct: 50, duration_s: 600, video: ID(3) }, SARA));
t('changing part is not throttled by the part before it', r.pct === 80 && !r.ignored, r);

// edit the list
r = setParts([{ video_url: URL(3), title: 'C' }, { video_url: URL(1), title: 'A' }]);
t('reorder + remove: two rows left, still locked', r.ok && r.locked === true && objs('Videos').length === 2 && list()[0].parts.map(p => p.title).join() === 'C,A', objs('Videos'));
r = watch(SARA, 100, 3); t('progress follows the video, not its place', JSON.parse(row('2').parts)[ID(1)][0] === 90 && r.pct === 95, [r, row('2')]);
r = post(Object.assign({ action: 'admin_set_video', lesson: L, slot: 'lesson', video_url: '' }, TOK));
t('clearing the lesson video while it has parts is refused', r.ok === false && /several parts/.test(r.error), r);
r = setParts([{ video_url: URL(1), title: 'A' }]);
t('back to one part = an ordinary video', r.ok && objs('Videos').length === 1 && !('parts' in get(SARA)) && get(SARA).embed_url === EMB(1), get(SARA));
r = setParts([{ video_url: URL(5) }, { video_url: 'https://player.vimeo.com/video/123' }], TOK, 'programming/other/new');
t('a new lesson starts locked; a Vimeo part is allowed', r.ok && r.locked === true, r);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
