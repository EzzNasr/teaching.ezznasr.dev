// The follow-up page: the week of each group, attendance, what each student did, and the contact log with parents.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { FLAGS, ownerAssistant, teacherAssistant, allRefused, key, G2, G1, lesson, solveQuiz, handIn, watch, addTo } = require('./_people');

const open = o => start(Object.assign({ props: FLAGS }, o));
const overview = (be, who) => be.send('admin_followup_overview', {}, who || be.owner);
const saveGroup = (be, o, who) => be.send('admin_followup_save_group', Object.assign({ group: 'G' }, o), who || be.owner);
const attend = (be, path, items, o, who) => be.send('admin_followup_set_attendance', Object.assign({ lesson: path, items: items.map(([s, mode]) => ({ phone: s.phone, mode })) }, o), who || be.owner);
const log = (be, s, o, who) => be.send('admin_log_parent_notification', Object.assign({ student: s.phone, kind: 'homework', ref: G2 + 'loops' }, o), who || be.owner);
const summary = (be, s, o, who) => be.send('admin_student_summary', Object.assign({ student: s.phone }, o), who || be.owner);
const FULL = { weekday: 6, time: '09:00', current_lesson: G2 + 'loops', review_lessons: [G2 + 'loops'], note: 'ملاحظة = 1', parents_contacted: true, watch_deadline_override: '2026-12-03', hw_deadline_override: '2026-12-04' };

describe("a group's week", () => {
  it('is saved as typed and shown on the page', () => {
    const be = open(), a = be.student('A'), b = be.student('B'); lesson(be, G2 + 'loops'); lesson(be, G2 + 'lists'); addTo(be, 'G', [a]);
    const r = saveGroup(be, Object.assign({}, FULL, { hw_lessons: [G2 + 'lists'], quiz_lessons: [] })); eq(r.ok, true);
    has(be.rows('GroupSettings')[0], { group_key: 'g', group: 'G', time: '09:00', current_lesson: G2 + 'loops', review_lessons: JSON.stringify([G2 + 'loops', G2 + 'lists']), hw_lessons: JSON.stringify([G2 + 'lists']), quiz_lessons: '[]',
      note: 'ملاحظة = 1', watch_deadline_override: '2026-12-03', hw_deadline_override: '2026-12-04', updated_at: '2026-12-01 12:00:00' });
    eq(String(be.rows('GroupSettings')[0].weekday), '6');
    const o = overview(be), g = o.groups[0];
    has(o, { ok: true, today: '2026-12-01', week: { start: '2026-11-28', end: '2026-12-04' }, lessons_error: '' }); eq(o.unclassified, [{ phone: b.phone, name: 'B' }]);
    has(g, { group: 'G', key: 'g', members: [{ phone: a.phone, name: 'A' }] });
    has(g.settings, { weekday: 6, time: '09:00', current_lesson: G2 + 'loops', review_lessons: [G2 + 'loops', G2 + 'lists'], hw_lessons: [G2 + 'lists'], quiz_lessons: [], note: 'ملاحظة = 1', parents_contacted: true, watch_deadline_override: '2026-12-03', hw_deadline_override: '2026-12-04' });
    has(o.students[key(a)], { phone: a.phone, name: 'A', year: 'Senior 2', parent_phone: a.parent });
    ok(!o.unclassified.concat(Object.values(o.students)).some(x => x.phone === be.owner.phone), 'the owner is not a student');
  });

  it('any day may be chosen, Sunday too, and the hour stays as typed however often it is saved', () => {
    const be = open(); addTo(be, 'G', [be.student('A')]);
    [[0, '18:00'], [3, '09:30'], [0, '18:00'], [6, '00:00']].forEach(([weekday, time]) => { eq(saveGroup(be, { weekday, time }).ok, true); const row = be.rows('GroupSettings')[0]; eq([String(row.weekday), row.time], [String(weekday), time], 'saved'); has(overview(be).groups[0].settings, { weekday, time }, 'shown'); });
    eq(be.rows('GroupSettings').length, 1);
  });

  it('"no homework" or "no quiz" this week is kept, and is not the same as leaving the choice open', () => {
    const be = open(), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [be.student('A')]); const shown = () => { const s = overview(be).groups[0].settings; return [s.review_lessons, s.hw_lessons, s.quiz_lessons]; };
    saveGroup(be, { review_lessons: [P], hw_lessons: [] }); eq(shown(), [[P], [], null]); saveGroup(be, { review_lessons: [P], quiz_lessons: [] }); eq(shown(), [[P], null, []]); saveGroup(be, { review_lessons: [P], hw_lessons: [], quiz_lessons: [P] }); eq(shown(), [[P], [], [P]]); saveGroup(be, { review_lessons: [P] }); eq(shown(), [[P], null, null]);
  });

  it('saving again replaces it, and an empty field clears', () => {
    const be = open(); addTo(be, 'G', [be.student('A')]); saveGroup(be, FULL); saveGroup(be, { time: '18:00' }); eq(be.rows('GroupSettings').length, 1);
    has(overview(be).groups[0].settings, { weekday: null, time: '18:00', current_lesson: '', review_lessons: [], hw_lessons: null, quiz_lessons: null, note: '', parents_contacted: false, watch_deadline_override: '' });
  });

  it('a lesson that is not on the site is saved with a warning', () => {
    const be = open(); lesson(be, G2 + 'loops'); addTo(be, 'G', [be.student('A')]); const r = saveGroup(be, { current_lesson: G2 + 'loops', review_lessons: [G2 + 'typo'] });
    eq(r.ok, true); ok(JSON.stringify(r.warnings).includes('typo') && !JSON.stringify(r.warnings).includes('loops'));
  });

  it('wrong values are refused and change nothing', () => {
    const be = open(); addTo(be, 'G', [be.student('A')]); saveGroup(be, FULL);
    [{ weekday: 7 }, { weekday: 'Sat' }, { time: '9:00' }, { time: '24:00' }, { time: '10:60' }, { current_lesson: '../x' }, { review_lessons: 'x' }, { review_lessons: Array.from({ length: 6 }, (_, i) => G2 + 'l' + i) }, { hw_lessons: {} }, { note: 'x'.repeat(2001) }, { watch_deadline_override: 'soon' }, { group: '' }, { group: 'Nobody' }]
      .forEach(o => { const x = be.savedDuring(() => saveGroup(be, o)); refused(x.result, null, JSON.stringify(o).slice(0, 60)); eq(x.saved, false); });
  });
});

describe('what each student did', () => {
  it('the page shows watching, quiz, homework, attendance and what is open, for each student and lesson', () => {
    const be = open(), a = be.student('A'), b = be.student('B'), P = lesson(be, G2 + 'loops'), L = lesson(be, G2 + 'locked', { locked: true }); addTo(be, 'G', [a, b]); saveGroup(be, { current_lesson: P, review_lessons: [L] });
    watch(be, a, P, 85); solveQuiz(be, a, P, 6, 10); be.wait({ days: 1 }); solveQuiz(be, a, P, 9, 10); handIn(be, a, P); attend(be, P, [[a, 'online']]);
    const f = overview(be).facts;
    has(f[key(a)][P], { can_watch: true, attendance: 'online', watch_pct: 85, quiz_open: true }); has(f[key(a)][P].quiz, { taken: true, score: 9, total: 10, at: '2026-12-02', attempts: 2 }); has(f[key(a)][P].homework, { submitted: true, at: '2026-12-02' });
    has(f[key(b)][P], { attendance: null, watch_pct: null, quiz: { taken: false }, homework: { submitted: false } }); eq(f[key(b)][L].can_watch, false);
    eq(overview(be).lessons[L].lesson_locked, true);
  });

  it('two grades with a lesson of the same name are not mixed up', () => {
    const be = open(), a = be.student('A'), one = be.student('One', { year: 'Senior 1' }), P2 = lesson(be, G2 + 'review', { title: 'Second' }), P1 = lesson(be, G1 + 'review', { title: 'First' }); addTo(be, 'G', [a]); addTo(be, 'H', [one]);
    saveGroup(be, { current_lesson: P2 }); saveGroup(be, { group: 'H', current_lesson: P1 }); solveQuiz(be, a, P2, 5, 5, { quiz_title: 'Second' }); solveQuiz(be, one, P1, 1, 5, { quiz_title: 'First' });
    const f = overview(be).facts; eq([f[key(a)][P2].quiz.score, f[key(a)][P1].quiz.taken, f[key(one)][P1].quiz.score, f[key(one)][P2].quiz.taken], [5, false, 1, false]);
  });

  it('two subjects with a lesson of the same name are not mixed up', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'review'), M = lesson(be, 'math/prep-3/review'); addTo(be, 'G', [a]); solveQuiz(be, a, M, 9, 10); handIn(be, a, M);
    saveGroup(be, { current_lesson: P }); const only = overview(be).facts[key(a)][P]; eq([only.quiz.taken, only.homework.submitted], [false, false], 'the math work is not shown as programming');
    saveGroup(be, { current_lesson: P, review_lessons: [M] }); solveQuiz(be, a, P, 2, 10); const f = overview(be).facts[key(a)]; eq([f[P].quiz.score, f[P].homework.submitted, f[M].quiz.score, f[M].homework.submitted], [2, false, 9, true]);
  });

  it('the best watching counts when a lesson has two rows for one student', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [a]); saveGroup(be, { current_lesson: P }); watch(be, a, P, 85); be.seed('WatchProgress', [], [{ phone: a.phone, lesson: P, pct: 30, duration_s: 600 }]); eq(be.rows('WatchProgress').length, 2);
    eq(overview(be).facts[key(a)][P].watch_pct, 85);
  });

  it("the page still opens when the site's lesson list cannot be read", () => {
    const be = open(), a = be.student('A'); addTo(be, 'G', [a]); be.onHttp(c => /api\.github\.com/.test(c.url) && { code: 500, body: 'no' }); const s = saveGroup(be, { current_lesson: G2 + 'loops' }); eq(s.ok, true); ok(s.warnings.length);
    const o = overview(be); eq(o.ok, true); ok(o.lessons_error); eq(o.groups[0].settings.current_lesson, G2 + 'loops');
  });
});

describe('attendance', () => {
  const setup = () => { const be = open(), a = be.student('A'), b = be.student('B'), P = lesson(be, G2 + 'loops', { locked: true }); addTo(be, 'G', [a, b]); saveGroup(be, { current_lesson: P }); return { be, a, b, P }; };
  const opens = (be, s, P) => !!be.send('get_video', { lesson: P, slot: 'lesson' }, s).embed_url;

  it('a student who came to the centre gets the lesson free until the end of the week', () => {
    const { be, a, b, P } = setup(), r = attend(be, P, [[a, 'center'], [b, 'online']]);
    has(r, { ok: true, week: { start: '2026-11-28', end: '2026-12-04' }, expires_at: '2026-12-04' }); eq(r.results, [{ phone: a.phone, mode: 'center', can_watch: true, quiz_open: true }, { phone: b.phone, mode: 'online', can_watch: false, quiz_open: true }]);
    eq(be.rows('Attendance'), [{ lesson: P, phone: a.phone, mode: 'center', marked_at: '2026-12-01 12:00:00' }, { lesson: P, phone: b.phone, mode: 'online', marked_at: '2026-12-01 12:00:00' }]);
    eq(be.rows('Entitlements'), [{ phone: a.phone, scope: P, expires_at: '2026-12-04', granted_at: '2026-12-01 12:00:00', source: 'attendance' }]); eq(be.rows('QuizAccess'), [{ phone: a.phone, lesson: P, expires_at: '2026-12-04', granted_at: '2026-12-01 12:00:00', source: 'attendance' }]);
    eq([opens(be, a, P), opens(be, b, P)], [true, false]); be.setNow('2026-12-04T21:59:00Z'); eq(opens(be, a, P), true); be.setNow('2026-12-04T22:01:00Z'); eq(opens(be, a, P), false);
  });

  it('marking again keeps one row; changing to online or clearing takes the free lesson back', () => {
    const { be, a, P } = setup(); attend(be, P, [[a, 'center']]); be.wait({ hours: 1 }); attend(be, P, [[a, 'center']]); eq([be.rows('Attendance').length, be.rows('Entitlements').length, be.rows('QuizAccess').length], [1, 1, 1]);
    attend(be, P, [[a, 'online']]); has(be.rows('Attendance')[0], { mode: 'online' }); eq([be.rows('Entitlements').length, be.rows('QuizAccess').length, opens(be, a, P)], [0, 0, false]);
    attend(be, P, [[a, 'center']]); attend(be, P, [[a, '']]); eq([be.rows('Attendance').length, opens(be, a, P)], [0, false]);
  });

  it("marking one lesson leaves the student's other lessons as they were", () => {
    const { be, a, P } = setup(), Q = lesson(be, G2 + 'lists', { locked: true }), marks = () => be.rows('Attendance').map(r => [r.lesson, key(r.phone), r.mode]); attend(be, P, [[a, 'center']]); attend(be, Q, [[a, 'online']]);
    eq(marks(), [[P, key(a), 'center'], [Q, key(a), 'online']]); eq([opens(be, a, P), opens(be, a, Q)], [true, false]);
    attend(be, Q, [[a, 'center']]); attend(be, P, [[a, 'online']]); eq(marks(), [[P, key(a), 'online'], [Q, key(a), 'center']]); eq([opens(be, a, P), opens(be, a, Q)], [false, true]);
    attend(be, P, [[a, '']]); eq(marks(), [[Q, key(a), 'center']]); eq(opens(be, a, Q), true);
  });

  it('clearing several students at once leaves everybody else marked, with their free lesson', () => {
    const { be, a, b, P } = setup(), c = be.student('C'), d = be.student('D'), left = tab => be.rows(tab).map(r => key(r.phone)); attend(be, P, [a, b, c, d].map(s => [s, 'center']), { week_confirm: '2026-11-28' }); eq(left('Attendance').length, 4);
    has(attend(be, P, [[a, ''], [c, '']]), { ok: true }); ['Attendance', 'Entitlements', 'QuizAccess'].forEach(tab => eq(left(tab), [key(b), key(d)], tab)); eq([a, b, c, d].map(s => opens(be, s, P)), [false, true, false, true]);
  });

  it('while another save is running nothing is marked, and trying again marks once', () => {
    const { be, a, P } = setup(); be.world.lock.busy = true; const x = be.savedDuring(() => attend(be, P, [[a, 'center']])); refused(x.result, /busy/); eq(x.saved, false);
    be.world.lock.busy = false; eq(attend(be, P, [[a, 'center']]).ok, true); eq([be.rows('Attendance').length, be.rows('Entitlements').length, be.rows('QuizAccess').length], [1, 1, 1]);
  });

  it('access that was paid for or given by hand is never shortened or taken away', () => {
    const { be, a, P } = setup(); be.send('admin_grant_access', { phone: a.phone, scope: P, never: true }, be.owner); attend(be, P, [[a, 'center']]); eq(be.rows('Entitlements').map(r => [r.source, r.expires_at]), [['manual', '']]);
    attend(be, P, [[a, '']]); eq(be.rows('Entitlements').length, 1); eq(opens(be, a, P), true);
  });

  it('several centre students at once need the week confirmed', () => {
    const { be, a, b, P } = setup(), x = be.savedDuring(() => attend(be, P, [[a, 'center'], [b, 'center']])); refused(x.result, /2026-11-28/); eq(x.saved, false);
    refused(attend(be, P, [[a, 'center'], [b, 'center']], { week_confirm: '2026-11-21' })); has(attend(be, P, [[a, 'center'], [b, 'center']], { week_confirm: '2026-11-28' }), { ok: true }); eq(be.rows('Entitlements').length, 2);
  });

  it('can be recorded without giving the lesson', () => { const { be, a, P } = setup(); has(attend(be, P, [[a, 'center']], { grant: false }), { ok: true, expires_at: '' }); eq([be.rows('Attendance').length, be.rows('Entitlements').length], [1, 0]); });

  it('leaves a trace of who changed what', () => { const { be, a, P } = setup(); attend(be, P, [[a, 'center']]); attend(be, P, [[a, '']]); const l = be.rows('AuditLog').filter(r => /^attendance_/.test(r.action)); eq(l.map(r => [r.action, JSON.parse(r.before).mode, JSON.parse(r.after).mode]), [['attendance_center', '', 'center'], ['attendance_clear', 'center', '']]); eq(key(l[0].who), key(be.owner)); });

  it('wrong input changes nothing', () => {
    const { be, a, P } = setup(); [[P, [[a, 'late']]], ['', [[a, 'online']]], [P, []], [P, [[{ phone: '123' }, 'online']]], [P, [[a, 'online'], [a, 'x']]]].forEach(([p, i]) => { const x = be.savedDuring(() => attend(be, p, i)); refused(x.result); eq(x.saved, false); });
  });

  it('the week turns over on Saturday', () => { const { be, a, P } = setup(); be.setNow('2026-12-04T21:30:00Z'); has(attend(be, P, [[a, 'center']]), { expires_at: '2026-12-04' }); be.setNow('2026-12-04T22:30:00Z'); has(attend(be, P, [[be.student('N'), 'center']]), { week: { start: '2026-12-05', end: '2026-12-11' } }); });
});

describe('the contact log with parents', () => {
  it('one entry for each student and matter; writing it again edits the note', () => {
    const be = open(), a = be.student('A'); has(log(be, a, { note: 'اتكلمنا' }), { ok: true, created: true }); has(log(be, a, { ref: (G2 + 'LOOPS').toUpperCase(), note: 'second' }), { ok: true, created: false });
    const rows = be.rows('ParentNotifications'); eq(rows.map(r => [key(r.student), r.kind, r.ref, r.note]), [[key(a), 'homework', G2 + 'loops', 'second']]); eq(be.columns('ParentNotifications'), ['student', 'kind', 'ref', 'sent_at', 'by', 'note']);
    log(be, a, { kind: 'quiz' }); log(be, a, { kind: 'custom', ref: '' }); log(be, a, { kind: 'custom', ref: '' }); eq(be.rows('ParentNotifications').length, 4, 'free messages never merge');
    eq(overview(be).parent_log[key(a)].map(n => n.kind).sort(), ['custom', 'custom', 'homework', 'quiz']);
  });

  it('can be searched by student, matter and day, and tells who has not been contacted', () => {
    const be = open(), a = be.student('A'), b = be.student('B'), P = G2 + 'loops';
    be.seed('ParentNotifications', ['student', 'kind', 'ref', 'sent_at', 'by', 'note'], [['A', '2026-11-30 10:00:00', P], ['A', '2026-12-01 09:00:00', 'x'], ['B', '2026-11-20 08:00:00', 'x']].map(([w, sent_at, ref]) => ({ student: (w === 'A' ? a : b).phone, kind: 'homework', ref, sent_at, by: 'token', note: '' })));
    const find = o => be.send('admin_list_parent_notifications', o, be.owner).notifications.map(n => n.sent_at);
    eq(find({}), ['2026-12-01 09:00:00', '2026-11-30 10:00:00', '2026-11-20 08:00:00']); eq(find({ student: b.phone }), ['2026-11-20 08:00:00']); eq(find({ from: '2026-11-30', to: '2026-11-30' }), ['2026-11-30 10:00:00']); eq(find({ ref: 'X', kind: 'homework' }).length, 2); eq(find({ kind: 'quiz' }), []); eq(find({ limit: 1 }).length, 1);
    eq(be.send('admin_list_parent_notifications', { kind: 'homework', ref: P, not_notified_students: [a.phone, b.phone] }, be.owner).not_notified, [b.phone]);
    refused(be.send('admin_list_parent_notifications', { from: 'yesterday' }, be.owner));
  });

  it('a parent told about the homework still counts as not told about the quiz, and about other lessons', () => {
    const be = open(), a = be.student('A'), b = be.student('B'), P = G2 + 'loops', left = (kind, ref) => be.send('admin_list_parent_notifications', { kind, ref, not_notified_students: [a.phone, b.phone] }, be.owner).not_notified; log(be, a, { kind: 'homework' });
    eq([left('homework', P), left('quiz', P), left('homework', G2 + 'lists')], [[b.phone], [a.phone, b.phone], [a.phone, b.phone]]); log(be, b, { kind: 'quiz' }); eq([left('homework', P), left('quiz', P)], [[b.phone], [a.phone]]);
  });

  it('wrong input is refused, and nothing works while the log is switched off', () => {
    const be = open(), a = be.student('A'); [{ kind: 'sms' }, { student: '12' }, { ref: 'x'.repeat(201) }, { sent_at: 'today' }].forEach(o => { const x = be.savedDuring(() => log(be, a, o)); refused(x.result); eq(x.saved, false); });
    const off = start(), s = off.student('S'); refused(log(off, s), /FF_PARENT_LOG/); refused(off.send('admin_list_parent_notifications', {}, off.owner)); has(overview(off), { flags: { FF_PARENT_LOG: false, FF_MONTHLY: false }, parent_log: {} });
  });
});

describe('switching the features on', () => {
  it('one run in the editor turns on the contact log and the monthly review', () => { const be = start(), a = be.student('A'); refused(log(be, a)); eq(be.runJob('p3_setup_enable_followup_flags').ok, true); eq(log(be, a).ok, true); has(overview(be).flags, { FF_PARENT_LOG: true, FF_MONTHLY: true }); eq(be.runJob('p3_setup_enable_followup_flags').changed, []); });
});

describe('message templates', () => {
  const save = (be, templates, who) => be.send('admin_followup_save_templates', { templates }, who || be.owner);
  it('the owner\'s wording is saved, changed and reset', () => {
    const be = open(); has(save(be, { watch_missing: 'يا {name}\n=1', hw_missing: 'x' }), { ok: true, templates: { watch_missing: 'يا {name}\n=1', hw_missing: 'x' } }); eq(be.rows('FollowupTemplates')[0], { key: 'watch_missing', body: 'يا {name}\n=1', updated_at: '2026-12-01 12:00:00' });
    has(save(be, { hw_missing: null, watch_missing: 'new' }), { templates: { watch_missing: 'new' } }); eq(overview(be).templates, { watch_missing: 'new' }); eq(be.rows('FollowupTemplates').length, 1);
    [{ 'Bad Key': 'x' }, { a: 5 }, { a: 'x'.repeat(4001) }, null, [], Object.fromEntries(Array.from({ length: 31 }, (_, i) => ['k' + i, 'x']))].forEach(t => refused(save(be, t)));
  });
  it('a teacher changes only their own copy', () => {
    const be = open(), t = be.teacher('T', 'math'), u = be.teacher('U', 'science'); save(be, { a: 'owner a', b: 'owner b' }); has(save(be, { a: 'teacher a' }, t), { templates: { a: 'teacher a', b: 'owner b' } });
    eq([overview(be).templates.a, overview(be, t).templates.a, overview(be, u).templates.a], ['owner a', 'teacher a', 'owner a']); save(be, { a: null }, t); eq(overview(be, t).templates.a, 'owner a'); allRefused(be, { assistant: teacherAssistant(be, t) }, 'admin_followup_save_templates', { templates: { a: 'z' } });
  });
});

describe('what a lesson requires', () => {
  const set = (be, o, who) => be.send('admin_set_requirement', Object.assign({ lesson: G2 + 'loops' }, o), who || be.owner);
  it('both homework and quiz until the teacher says otherwise; a later change keeps the rest', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [a]); saveGroup(be, { review_lessons: [P] }); has(overview(be).lessons[P], { quiz_required: true, homework_required: true, due_override: '' });
    has(set(be, { quiz_required: false }), { ok: true, requirement: { lesson: P, quiz_required: false, homework_required: true, due_override: '' } }); has(set(be, { due_override: '2026-12-10' }).requirement, { quiz_required: false, due_override: '2026-12-10' }); set(be, { homework_required: false });
    has(be.rows('LessonRequirements')[0], { lesson: P, quiz_required: false, homework_required: false, due_override: '2026-12-10', updated_at: '2026-12-01 12:00:00' }); eq(be.rows('LessonRequirements').length, 1); has(overview(be).lessons[P], { quiz_required: false, homework_required: false, due_override: '2026-12-10' }); refused(set(be, { due_override: 'soon' })); refused(set(be, { lesson: '' }));
    const both = r => [r.requirement.quiz_required, r.requirement.homework_required]; eq(both(set(be, { quiz_required: true })), [true, false], 'homework stays off'); eq(both(set(be, { due_override: '' })), [true, false]); eq(both(set(be, { homework_required: true })), [true, true]); eq(both(set(be, { quiz_required: false })), [false, true]); eq(both(set(be, { homework_required: false })), [false, false], 'the quiz stays off');
    has(overview(be).lessons[P], { quiz_required: false, homework_required: false, due_override: '' });
  });
});

describe("a student's summary", () => {
  it('counts what was done, what is missing, and the average, inside the chosen days', () => {
    const be = open({ now: '2026-12-10T10:00:00Z' }), a = be.student('A'), b = be.student('B'), P = lesson(be, G2 + 'loops'), Q = lesson(be, G2 + 'lists'); addTo(be, 'G', [a, b]); saveGroup(be, { review_lessons: [P, Q], hw_deadline_override: '2026-12-09' });
    solveQuiz(be, a, P, 5, 10); solveQuiz(be, a, P, 8, 10); handIn(be, a, P); watch(be, a, P, 90); attend(be, P, [[a, 'online']]); solveQuiz(be, b, Q, 1, 10);
    const s = summary(be, a); eq(s.ok, true); has(s.student, { phone: a.phone, name: 'A', year: 'Senior 2', parent_phone: a.parent }); eq(s.groups, [{ group: 'G', key: 'g' }]); eq(s.range, { from: '2026-12-01', to: '2026-12-10' });
    has(s.totals, { quiz_count: 1, quiz_avg_pct: 80, quiz_required: 2, quiz_missed: 1, homework_count: 1, homework_required: 2, homework_missed: 1, attendance_center: 0, attendance_online: 1, watch_avg_pct: 90 });
    has(s.quizzes[0], { path: P, score: 8, total: 10, pct: 80, attempts: 2 }); eq(s.expected.map(e => [e.lesson, e.quiz.missed, e.homework.missed]), [[Q, true, true], [P, false, false]]);
    has(summary(be, a, { from: '2026-11-01', to: '2026-11-30' }).totals, { quiz_count: 0, quiz_avg_pct: null }); refused(summary(be, a, { from: '2026-12-02', to: '2026-12-01' })); refused(summary(be, { phone: '01055555555' })); refused(summary(be, { phone: '1' }));
  });
  it('homework is not missing before its day is over', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [a]); saveGroup(be, { review_lessons: [P], hw_deadline_override: '2026-12-01' }); has(summary(be, a).totals, { homework_missed: 0 }); be.setNow('2026-12-01T22:01:00Z'); has(summary(be, a).totals, { homework_missed: 1 });
  });
});

describe('the monthly review', () => {
  const review = (be, o, who) => be.send('admin_monthly_review', Object.assign({ month: '2026-11' }, o), who || be.owner);
  it('shows a group month by student, and remembers its status', () => {
    const be = open(), a = be.student('A'), b = be.student('B'); addTo(be, 'G', [a, b]); const r = review(be, { group: 'g' }); has(r, { ok: true, month: '2026-11', range: { from: '2026-11-01', to: '2026-11-30' }, closed: true }); eq(r.reviews.map(x => [x.student.name, x.review.status]), [['A', 'pending'], ['B', 'pending']]);
    has(review(be, { op: 'mark', student: a.phone, status: 'ready', note: 'كويس' }).review, { status: 'ready', note: 'كويس' }); eq(review(be, { student: a.phone }).reviews[0].review.status, 'ready'); eq(review(be, { student: b.phone }).reviews[0].review.status, 'pending'); eq(be.rows('ParentNotifications'), []);
    review(be, { op: 'mark', student: a.phone, status: 'sent' }); eq(be.rows('MonthlyReviews').map(m => [key(m.student), m.month, m.status, m.note]), [[key(a), '2026-11', 'sent', 'كويس']]); eq(be.rows('ParentNotifications').map(n => [key(n.student), n.kind]), [[key(a), 'monthly']]);
    has(review(be, { month: '2026-12', group: 'G' }), { closed: false, range: { from: '2026-12-01', to: '2026-12-01' } });
    be.setNow('2026-12-31T10:00:00Z'); has(review(be, { month: '2026-12', group: 'G' }), { closed: false, range: { from: '2026-12-01', to: '2026-12-31' } });   // the last day still counts
    be.setNow('2026-12-31T22:30:00Z'); has(review(be, { month: '2026-12', group: 'G' }), { closed: true });
  });
  it('a report that was sent keeps its figures when work arrives later, until it is opened again', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [a]); saveGroup(be, { review_lessons: [P] }); const quiz = () => review(be, { month: '2026-12', student: a.phone }).reviews[0].summary, met = s => s.requirements.items.find(i => i.key === 'quiz').met;
    eq(met(quiz()), 0); review(be, { month: '2026-12', op: 'mark', student: a.phone, status: 'sent' }); solveQuiz(be, a, P, 5, 5); has(quiz(), { requirements_snapshot: true }); eq(met(quiz()), 0); review(be, { month: '2026-12', op: 'mark', student: a.phone, status: 'pending' }); eq(met(quiz()), 1);
  });
  it('wrong input, or the switch being off, is refused', () => {
    const be = open(), a = be.student('A'); [{ month: '2026-13', student: a.phone }, { month: 'Nov' }, {}, { group: 'Nobody' }, { op: 'delete', student: a.phone }, { op: 'mark', student: a.phone, status: 'done' }, { op: 'mark', status: 'sent' }].forEach(o => { const x = be.savedDuring(() => review(be, o)); refused(x.result); eq(x.saved, false); });
    const off = start(); refused(review(off, { student: off.student('S').phone }), /FF_MONTHLY/);
  });
});

describe('who sees and changes what', () => {
  const P = G2 + 'loops', M = 'math/prep-3/algebra';
  const setup = () => {
    const be = open(), adam = be.teacher('Mr. Adam', 'math'), a = be.student('Shared'), b = be.student('Only mine'), c = be.student('Not his'); lesson(be, P); lesson(be, M); addTo(be, 'Prog', [a, c]); addTo(be, 'Math', [a, b], adam); saveGroup(be, { group: 'Prog', current_lesson: P });
    saveGroup(be, { group: 'Math', current_lesson: M }, adam); solveQuiz(be, a, P, 1, 10); solveQuiz(be, a, M, 9, 10); log(be, a, { ref: P }); log(be, a, { ref: M, note: 'math note' }); log(be, a, { kind: 'monthly', ref: '2026-11', note: 'private' }); log(be, c, { ref: P }); return { be, adam, a, b, c };
  };
  it("a teacher's page holds their own groups, students and subject only", () => {
    const { be, adam, a, b, c } = setup(), o = overview(be, adam); eq(o.groups.map(g => g.group), ['Math']); eq(Object.keys(o.students).sort(), [key(a), key(b)].sort()); eq(Object.keys(o.facts[key(a)]), [M]); eq(Object.keys(o.lessons), [M]); eq(o.all_lessons.map(l => l.path), [M]);
    ok(!JSON.stringify(o).includes('Not his') && !JSON.stringify(o).includes(key(c)) && !JSON.stringify(o).includes(P) && !JSON.stringify(o).includes('private'));
  });
  it("a teacher's summary and log of a shared student leave out other subjects", () => {
    const { be, adam, a } = setup(), s = summary(be, a, {}, adam); eq(s.quizzes.map(q => q.path), [M]); has(s.totals, { quiz_count: 1, quiz_avg_pct: 90 }); eq(s.groups.map(g => g.group), ['Math']); ok(!JSON.stringify(s).includes(P) && !JSON.stringify(s).includes('private'));
    const l = be.send('admin_list_parent_notifications', {}, adam).notifications; eq(l.map(n => [n.kind, n.ref, n.note]).sort(), [['homework', M, 'math note'], ['monthly', '2026-11', '']]);
    const r = be.send('admin_monthly_review', { month: '2026-12', group: 'Math' }, adam); eq(r.reviews.length, 2); ok(!JSON.stringify(r).includes(P));
  });
  it("a teacher and their assistant cannot touch another's students, groups or lessons", () => {
    const { be, adam, a, c } = setup(), who = { adam, helper: teacherAssistant(be, adam) };
    [['admin_followup_save_group', { group: 'Prog', time: '10:00' }], ['admin_student_summary', { student: c.phone }], ['admin_log_parent_notification', { student: c.phone, kind: 'custom', ref: 'x' }], ['admin_monthly_review', { month: '2026-11', student: c.phone }], ['admin_monthly_review', { month: '2026-11', group: 'Prog' }], ['admin_monthly_review', { month: '2026-11' }],
      ['admin_monthly_review', { month: '2026-11', op: 'mark', student: c.phone, status: 'sent' }], ['admin_followup_set_attendance', { lesson: M, items: [{ phone: a.phone, mode: 'online' }, { phone: c.phone, mode: 'online' }] }], ['admin_set_requirement', { lesson: P, quiz_required: false }], ['admin_fu2_mark_done', { group: 'Prog', kind: 'watch', session_date: '2026-12-05' }]].forEach(([x, d]) => allRefused(be, who, x, d));
    has(attend(be, M, [[a, 'online']], {}, adam), { ok: true }); has(be.send('admin_set_requirement', { lesson: M, quiz_required: false }, adam), { ok: true });
  });
  it('students and strangers are refused everything; the owner\'s assistant may do the daily work', () => {
    const { be, a, c } = setup(), helper = ownerAssistant(be), acts = [['admin_followup_overview', {}], ['admin_followup_set_attendance', { lesson: P, items: [{ phone: c.phone, mode: 'center' }] }], ['admin_followup_save_group', { group: 'Prog', time: '10:00' }], ['admin_followup_save_templates', { templates: { a: 'x' } }], ['admin_set_requirement', { lesson: P, quiz_required: false }],
      ['admin_student_summary', { student: c.phone }], ['admin_monthly_review', { month: '2026-11', op: 'mark', student: c.phone, status: 'ready' }], ['admin_log_parent_notification', { student: c.phone, kind: 'custom', ref: 'x' }], ['admin_list_parent_notifications', {}]];
    acts.forEach(([x, d]) => { allRefused(be, { nobody: null, student: a, himself: c }, x, d); has(be.send(x, d, helper), { ok: true }, x); });
  });
});

describe('rows the owner has in the sheet in an unusual way', () => {
  it('clearing one student and changing another at once changes exactly those two', () => {
    const be = open(), P = lesson(be, G2 + 'loops'), [a, b, c] = ['A', 'B', 'C'].map(n => be.student(n));
    attend(be, P, [[a, 'online'], [b, 'online'], [c, 'online']]);
    has(attend(be, P, [[a, ''], [b, 'center']]), { ok: true });
    eq(be.rows('Attendance').map(r => [key(r.phone), r.mode]), [[key(b), 'center'], [key(c), 'online']]);
  });

  it('a lesson listed twice in what lessons require goes by the first row', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops'); addTo(be, 'G', [a]); saveGroup(be, { review_lessons: [P] });
    const set = o => be.send('admin_set_requirement', Object.assign({ lesson: P }, o), be.owner);
    set({ quiz_required: false }); be.seed('LessonRequirements', [], [{ lesson: P, quiz_required: true, homework_required: false }]);
    has(overview(be).lessons[P], { quiz_required: false, homework_required: true });
    has(set({ due_override: '2026-12-10' }).requirement, { quiz_required: false, homework_required: true });
    has(overview(be).lessons[P], { quiz_required: false, homework_required: true, due_override: '2026-12-10' });
  });

  it('marking a student at the center again does not shorten an end date that was made later', () => {
    const be = open(), a = be.student('A'), P = lesson(be, G2 + 'loops', { locked: true });
    attend(be, P, [[a, 'center']]); const ends = () => ['Entitlements', 'QuizAccess'].map(tab => be.rows(tab).map(r => r.expires_at));
    eq(ends(), [['2026-12-04'], ['2026-12-04']]);
    ['Entitlements', 'QuizAccess'].forEach(tab => eq(be.edit(tab, { phone: a.phone }, { expires_at: '2027-01-31' }), 1));
    be.wait({ hours: 1 }); has(attend(be, P, [[a, 'center']]), { ok: true });
    eq(ends(), [['2027-01-31'], ['2027-01-31']]);
  });
});
finish();
