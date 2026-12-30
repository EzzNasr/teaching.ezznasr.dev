// The requirements the owner sets: for everyone, for one group, ticked by hand, and the lessons of a month.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { FLAGS, ownerAssistant, teacherAssistant, allRefused, key, G2, lesson, addTo, solveQuiz } = require('./_people');

const setup = () => { const be = start({ props: FLAGS }), a = be.student('A'), b = be.student('B'); addTo(be, 'Group A', [a]); addTo(be, 'Group B', [b]); return { be, a, b }; };
const get = (be, o, who) => be.send('admin_req_get', o || {}, who || be.owner);
const all = (be, k, patch, who) => be.send('admin_req_save_global', { key: k, patch }, who || be.owner);
const group = (be, k, mode, o, who) => be.send('admin_req_save_group', Object.assign({ group: 'Group A', key: k, mode }, o), who || be.owner);
const check = (be, s, met, o, who) => be.send('admin_req_check', Object.assign({ student: s.phone, key: 'custom_book', month: '2026-11', met }, o), who || be.owner);
const month = (be, o, who) => be.send('admin_req_month_save', Object.assign({ month: '2026-11' }, o), who || be.owner);
const report = (be, s, m) => be.send('admin_monthly_review', { month: m || '2026-11', student: s.phone }, be.owner).reviews[0].summary.requirements;
const book = be => all(be, 'custom_book', { kind: 'manual', label_ar: 'الكتاب', label_en: 'Book' });
const wrong = (be, send, list) => list.forEach(d => { const x = be.savedDuring(() => send(d)); refused(x.result, null, JSON.stringify(d).slice(0, 80)); eq(x.saved, false, JSON.stringify(d).slice(0, 80)); });

describe('requirements for everyone', () => {
  it('start as five switched-on ones, before anybody saved anything', () => {
    const { be } = setup(), x = be.savedDuring(() => get(be)), r = x.result; eq(x.saved, false);
    eq(r.catalog.map(c => [c.key, c.enabled, c.in_monthly_report, c.parent_message, c.weight, c.rule, c.edited]), [['watch', true, true, true, 1, { pct: 80 }, false], ['homework', true, true, true, 1, {}, false], ['quiz', true, true, true, 1, {}, false], ['attendance', true, true, false, 1, {}, false], ['written_answers', true, true, false, 1, {}, false]]);
    eq(r.group_names, { 'group a': 'Group A', 'group b': 'Group B' }); eq(r.groups, {}); eq(r.effective['group a'].watch, { enabled: true, in_monthly_report: true, parent_message: true, rule: { pct: 80 }, weight: 1, source: 'default' });
  });
  it('one can be changed, and the change reaches every group and the page', () => {
    const { be } = setup(); has(all(be, 'watch', { rule: { pct: '70' }, weight: 2 }).requirement, { key: 'watch', enabled: true, rule: { pct: 70 }, weight: 2, edited: true }); has(all(be, 'watch', { enabled: false }).requirement, { enabled: false, rule: { pct: 70 }, weight: 2 });
    eq(be.rows('Requirements').length, 5); has(be.rows('Requirements')[0], { key: 'watch', enabled: false, rule_json: '{"pct":70}', updated_by: be.owner.name + ' [admin]' });
    eq(get(be).effective['group b'].watch, { enabled: false, in_monthly_report: true, parent_message: true, rule: { pct: 70 }, weight: 2, source: 'global' });
    const o = be.send('admin_followup_overview', {}, be.owner); eq(o.groups[0].requirements.watch.rule, { pct: 70 }); eq(o.unclassified_requirements.watch.enabled, false);
  });
  it('the owner may add their own, up to thirty', () => {
    const { be } = setup(); has(book(be).requirement, { key: 'custom_book', label_ar: 'الكتاب', kind: 'manual', scope: 'per_month', enabled: true, parent_message: false }); eq(get(be).catalog.map(c => c.key)[5], 'custom_book'); has(all(be, 'custom_book', { label_en: 'Workbook' }).requirement, { label_en: 'Workbook', label_ar: 'الكتاب' });
    for (let i = 1; i < 30; i++) all(be, 'custom_n' + i, { kind: 'manual', label_en: 'N' + i }); eq(get(be).catalog.length, 35); refused(all(be, 'custom_more', { kind: 'manual', label_en: 'More' }), /30/);
  });
  it('wrong changes save nothing', () => {
    const { be } = setup(); wrong(be, d => be.send('admin_req_save_global', d, be.owner), [{ key: 'watch' }, { key: 'watch', patch: {} }, { key: 'watch', patch: { sort: 1 } }, { key: '', patch: { weight: 1 } }, { key: 'sleep', patch: { weight: 1 } }, { key: 'watch', patch: { enabled: 'no' } }, { key: 'watch', patch: { weight: 11 } }, { key: 'watch', patch: { weight: -1 } }, { key: 'watch', patch: { label_en: 'x'.repeat(81) } }]);
    all(be, 'quiz', { weight: 1 }); wrong(be, d => be.send('admin_req_save_global', d, be.owner), [{ key: 'watch', patch: { rule: { pct: 0 } } }, { key: 'watch', patch: { rule: { pct: 101 } } }, { key: 'homework', patch: { rule: { pct: 5 } } }, { key: 'custom_a', patch: { label_en: 'A' } }, { key: 'custom_a', patch: { kind: 'manual' } }]);
  });
});

describe('requirements for one group', () => {
  it('switch off, change, and go back to the general ones, without touching other groups', () => {
    const { be } = setup(); has(group(be, 'quiz', 'off').effective.quiz, { enabled: false, source: 'group' }); has(group(be, 'watch', 'custom', { patch: { rule: { pct: 60 }, in_monthly_report: false }, note: 'نت ضعيف' }).effective.watch, { enabled: true, rule: { pct: 60 }, in_monthly_report: false, source: 'group' });
    has(be.rows('GroupRequirements')[1], { group_key: 'group a', req_key: 'watch', mode: 'custom', in_monthly_report: false, rule_json: '{"pct":60}', note: 'نت ضعيف' }); const r = get(be); has(r.groups['group a'].watch, { mode: 'custom', note: 'نت ضعيف', rule: { pct: 60 } }); has(r.effective['group b'].quiz, { enabled: true });
    all(be, 'homework', { enabled: false }); has(group(be, 'homework', 'on').effective.homework, { enabled: true, source: 'group' }); has(group(be, 'quiz', 'on').effective.quiz, { enabled: true, source: 'group' }); eq(be.rows('GroupRequirements').length, 3); has(group(be, 'quiz', 'inherit').effective.quiz, { enabled: true, source: 'default' }); eq(be.rows('GroupRequirements').length, 2);
  });
  it('wrong changes save nothing', () => {
    const { be } = setup(); wrong(be, d => be.send('admin_req_save_group', Object.assign({ group: 'Group A', key: 'watch', mode: 'off' }, d), be.owner), [{ group: '' }, { group: 'Ghosts' }, { key: '' }, { key: 'sleep' }, { mode: 'maybe' }, { mode: 'custom' }, { mode: 'custom', patch: { weight: 2 } }, { mode: 'custom', patch: { rule: { pct: 500 } } }, { patch: { rule: { pct: 50 } } }, { note: 'x'.repeat(201) }]);
  });
});

describe('ticking by hand', () => {
  it('is kept for one student and month, and shows in the monthly report', () => {
    const { be, a, b } = setup(); book(be); eq(check(be, a, true, { note: 'جاب الكتاب' }), { ok: true }); has(be.rows('RequirementChecks')[0], { student_key: key(a), req_key: 'custom_book', month: '2026-11', met: true, note: 'جاب الكتاب' });
    eq(get(be, { month: '2026-11' }).checks, { [key(a)]: { custom_book: { met: true, note: 'جاب الكتاب' } } }); eq(get(be, { month: '2026-10' }).checks, {});
    const met = (s, m) => { const i = report(be, s, m).items.find(x => x.key === 'custom_book'); return i.checked === undefined ? i.met : i.checked; }; ok(JSON.stringify(met(a)) !== JSON.stringify(met(b))); eq(met(a, '2026-10'), met(b));
    check(be, a, false); eq(be.rows('RequirementChecks').map(r => r.met), [false]); check(be, a, null); eq(be.rows('RequirementChecks').length, 0);
  });
  it('wrong ticks save nothing', () => { const { be, a } = setup(); book(be); wrong(be, d => be.send('admin_req_check', Object.assign({ student: a.phone, key: 'custom_book', month: '2026-11', met: true }, d), be.owner), [{ student: '' }, { student: '01055555555' }, { month: '2026-13' }, { met: 'yes' }, { key: 'watch' }, { key: 'custom_x' }, { note: 'x'.repeat(201) }]); refused(get(be, { month: 'nov' })); });
});

describe('the lessons of a month', () => {
  const P = G2 + 'loops', Q = G2 + 'lists', L = (lesson, homework, quiz) => ({ lesson, homework, quiz });
  it('one list for everyone; a group may have its own instead', () => {
    const { be } = setup(); has(month(be, { lessons: [L(P, true, true), P, L(Q, false, true)] }), { ok: true }); month(be, { group: 'Group A', lessons: [L(Q, true, false)] });
    eq(be.rows('MonthLessons').map(r => [r.month, r.group_key, r.lessons_json]), [['2026-11', '*', JSON.stringify([L(P, true, true), L(Q, false, true)])], ['2026-11', 'group a', JSON.stringify([L(Q, true, false)])]]);
    const r = be.send('admin_req_month_get', { month: '2026-11' }, be.owner); eq(r.effective, { 'group a': { source: 'group', lessons: [L(Q, true, false)] }, 'group b': { source: 'general', lessons: [L(P, true, true), L(Q, false, true)] } }); eq(r.general.lessons.length, 2);
    month(be, { group: 'Group A', clear: true }); eq(be.send('admin_req_month_get', { month: '2026-11' }, be.owner).effective['group a'].source, 'general'); eq(be.send('admin_req_month_get', { month: '2026-10' }, be.owner).effective['group a'], { source: 'none', lessons: [] });
  });
  it('is still found when the sheet turned the month into a date, and is changed in place', () => {
    const { be } = setup(), read = m => be.send('admin_req_month_get', { month: m || '2026-11' }, be.owner).effective['group a']; month(be, { lessons: [L(P, true, true)] }); eq(be.edit('MonthLessons', { group_key: '*' }, { month: new Date('2026-10-31T22:00:00Z') }), 1); eq(be.rows('MonthLessons')[0].month, 'DATE:2026-11-01 00:00:00');
    eq(read(), { source: 'general', lessons: [L(P, true, true)] }); eq(read('2026-10').source, 'none'); month(be, { lessons: [L(Q, true, true)] }); eq(be.rows('MonthLessons').length, 1); eq(read().lessons, [L(Q, true, true)]);
  });
  it('the monthly report counts exactly those lessons', () => {
    const { be, a } = setup(); lesson(be, P); lesson(be, Q); month(be, { month: '2026-12', lessons: [L(P, true, true), L(Q, false, true)] }); solveQuiz(be, a, P, 5, 5);
    const i = k => report(be, a, '2026-12').items.find(x => x.key === k); has(i('quiz'), { met: 1, expected: 2 }); has(i('homework'), { met: 0, expected: 1 });
  });
  it('wrong lists save nothing', () => {
    const { be } = setup(); month(be, { lessons: [L(P, true, true)] }); wrong(be, d => month(be, d), [{ month: '2026-00', lessons: [] }, { lessons: 'all' }, { lessons: [{}] }, { lessons: [{ lesson: '../x' }] }, { lessons: [{ lesson: P, quiz: 'yes' }] }, { lessons: Array.from({ length: 61 }, (_, i) => G2 + 'l' + i) }, { group: 'Ghosts', lessons: [P] }]); refused(be.send('admin_req_month_get', { month: 'x' }, be.owner));
  });
});

describe('history and permissions', () => {
  it('says who changed what, newest first', () => {
    const { be, a } = setup(), helper = ownerAssistant(be, 'منى'); all(be, 'watch', { rule: { pct: 70 } }); group(be, 'quiz', 'off', {}, helper); book(be); check(be, a, true); month(be, { lessons: [G2 + 'loops'] });
    const h = be.send('admin_req_history', {}, be.owner).items; eq(h.length, 5); ok(/month lessons 2026-11/.test(h[0].what)); has(h[3], { by: 'منى', role: 'assistant' }); ok(/global watch: .*70/.test(h[4].what)); has(h[4], { by: be.owner.name, role: 'admin' }); eq(be.send('admin_req_history', { limit: 2 }, be.owner).items.length, 2);
  });
  it('the owner and their assistant only', () => {
    const { be, a } = setup(), t = be.teacher('T', 'math'); book(be); const no = { nobody: null, student: a, teacher: t, "the teacher's assistant": teacherAssistant(be, t) }, helper = ownerAssistant(be);
    [['get', {}], ['history', {}], ['save_global', { key: 'quiz', patch: { enabled: false } }], ['save_group', { group: 'Group A', key: 'quiz', mode: 'off' }], ['check', { student: a.phone, key: 'custom_book', month: '2026-11', met: true }], ['month_get', { month: '2026-11' }], ['month_save', { month: '2026-11', lessons: [G2 + 'loops'] }]]
      .forEach(([x, d]) => { allRefused(be, no, 'admin_req_' + x, d); has(be.send('admin_req_' + x, d, helper), { ok: true }, x); has(be.send('admin_req_' + x, d, be.app), { ok: true }, x); });
  });
});

describe('a month list that is in the sheet twice', () => {
  it('saving it again changes the one that is shown', () => {
    const { be } = setup(), P = G2 + 'loops', Q = G2 + 'lists', R = G2 + 'files', L = lesson => [{ lesson, homework: true, quiz: true }];
    month(be, { lessons: [P] }); month(be, { group: 'Group A', lessons: [P] });
    be.seed('MonthLessons', [], be.rows('MonthLessons').map(r => Object.assign({}, r, { lessons_json: JSON.stringify(L(Q)) })));
    month(be, { lessons: [R] }); month(be, { group: 'Group A', lessons: [R] });
    const r = be.send('admin_req_month_get', { month: '2026-11' }, be.owner);
    eq([r.effective['group a'].lessons, r.effective['group b'].lessons], [L(R), L(R)]);
  });
});
finish();
