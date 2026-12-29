// Groups: who is in which group, one group per student for each teacher, and whose group it is.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { ownerAssistant, teacherAssistant, allRefused, key, G2, lesson, addTo } = require('./_people');

const add = (be, group, s, o, who) => be.send('admin_group_add', Object.assign({ group, phone: s.phone || s }, o), who || be.owner);
const members = (be, group) => be.rows('Groups').filter(r => r.group === group).map(r => key(r.phone));
const list = (be, who) => be.send('admin_list_groups', {}, who || be.owner).groups;

describe('a group', () => {
  it('is made by adding its first student, and is saved with the name and phone as they are', () => {
    const be = start(), sara = be.student('سارة', { phone: '01000000002' });
    has(add(be, '  Saturday   6pm ', sara), { ok: true, group: 'Saturday 6pm', phone: '01000000002', name: 'سارة', known_student: true, already: false });
    eq(be.columns('Groups'), ['group', 'phone', 'name', 'added_at']);
    eq(be.rows('Groups'), [{ group: 'Saturday 6pm', phone: '01000000002', name: 'سارة', added_at: '2026-12-01 12:00:00' }]);
    eq(list(be), [{ group: 'Saturday 6pm', members: [{ phone: '01000000002', name: 'سارة', known_student: true }], grants: [] }]);
  });

  it('is the same group however its name or the phone is typed', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }), omar = be.student('Omar');
    add(be, 'Group A', sara); has(add(be, 'GROUP a', '+20 100 000 0002'), { ok: true, already: true, group: 'Group A' });
    has(add(be, 'group  A', omar), { group: 'Group A', already: false }); eq(be.rows('Groups').map(r => r.group), ['Group A', 'Group A']);
  });

  it('a name that is a number keeps its zeros', () => { const be = start(); add(be, '007', be.student('S')); eq(list(be)[0].group, '007'); });

  it('may hold someone who has not registered yet; the name appears once they do', () => {
    const be = start(); has(add(be, 'A', '01055555555'), { ok: true, known_student: false, name: '' }); eq(list(be)[0].members, [{ phone: '01055555555', name: '', known_student: false }]);
    be.student('Late', { phone: '01055555555' }); eq(list(be)[0].members, [{ phone: '01055555555', name: 'Late', known_student: true }]);
  });

  it('several students at once: new ones are added, the rest are named', () => {
    const be = start(), a = be.student('A'), b = be.student('B'), c = be.student('C'); add(be, 'G', a);
    const r = be.send('admin_group_add', { group: 'g', phones: [a.phone, b.phone, c.phone, b.phone] }, be.owner);
    has(r, { ok: true, group: 'G', count: 2, already: [{ phone: a.phone, name: 'A' }] }); eq(r.added.map(x => x.name), ['B', 'C']); eq(members(be, 'G').length, 3);
  });

  it('a group typed in two ways by older data goes by the first of them', () => {
    const be = start(), a = be.student('A'), b = be.student('B'), c = be.student('C'); add(be, 'Group A', a); be.seed('Groups', [], [{ group: 'GROUP a', phone: b.phone, name: 'B', added_at: '2026-01-01 10:00:00' }]);
    eq(list(be).map(g => [g.group, g.members.map(m => m.name)]), [['Group A', ['A', 'B']]]); eq(add(be, 'group a', c).group, 'Group A'); eq(be.rows('Groups').pop().group, 'Group A'); eq(be.send('admin_followup_overview', {}, be.owner).groups.map(g => g.group), ['Group A']);
  });

  it('wrong names and phones save nothing', () => {
    const be = start(), a = be.student('A');
    [{ group: '', phone: a.phone }, { group: '=x', phone: a.phone }, { group: 'x'.repeat(61), phone: a.phone }, { group: 'G', phone: '0100' }, { group: 'G' }, { group: 'G', phones: [] }, { group: 'G', phones: [a.phone, '12'] }, { group: 'G', phones: 'all' }]
      .forEach(d => { const x = be.savedDuring(() => be.send('admin_group_add', d, be.owner)); refused(x.result); eq(x.saved, false, JSON.stringify(d)); });
  });

  it('losing a student leaves the others; losing the last one ends the group', () => {
    const be = start(), a = be.student('A'), b = be.student('B'), c = be.student('C'); addTo(be, 'G', [a, b, c]);
    const remove = d => be.send('admin_group_remove', Object.assign({ group: 'g' }, d), be.owner);
    has(remove({ phone: b.phone }), { ok: true, removed: 1 }); eq(members(be, 'G'), [key(a), key(c)]);
    refused(remove({ phone: b.phone }), /isn't in that group/); refused(remove({ phones: [b.phone] })); refused(remove({ phones: [] })); refused(remove({ phone: '1' })); refused(be.send('admin_group_remove', { group: 'H', phone: a.phone }, be.owner));
    has(remove({ phones: [a.phone, b.phone, c.phone] }), { ok: true, removed: 2 }); eq(list(be), []);
  });
});

describe('what a group was given', () => {
  it('goes to students who join later, until its last student leaves', () => {
    const be = start(), path = lesson(be, G2 + 'loops', { locked: true }), a = be.student('A'), b = be.student('B'), c = be.student('C'); add(be, 'G', a);
    const can = s => { const r = be.send('get_video', { lesson: path, slot: 'lesson' }, s); return !!r.embed_url; };
    eq([can(a), can(b)], [false, false]);
    be.send('admin_group_grant_access', { group: 'G', scope: path, never: true }, be.owner); be.send('admin_group_grant_quiz_access', { group: 'G', lesson: path, never: true }, be.owner); eq(can(a), true);
    eq(list(be)[0].grants.map(g => [g.kind, g.target]).sort(), [['access', path], ['quiz', path]]);
    eq(add(be, 'G', b).inherited.map(g => g.target), [path, path]); eq(can(b), true);
    has(be.rows('Entitlements').find(r => r.phone === b.phone), { scope: path, source: 'group:G' }); has(be.rows('QuizAccess').find(r => r.phone === b.phone), { lesson: path, source: 'group:G' });
    be.send('admin_group_remove', { group: 'G', phones: [a.phone, b.phone] }, be.owner); eq(add(be, 'G', c).inherited, []); eq(can(c), false);
  });
});

describe('what a group was given, for students who join later', () => {
  const setup = () => { const be = start(), path = lesson(be, G2 + 'loops', { locked: true }), a = be.student('A'); add(be, 'G', a); return { be, path, a, can: s => !!be.send('get_video', { lesson: path, slot: 'lesson' }, s).embed_url }; };
  it('every one of several students added at once gets all of it', () => {
    const { be, path, a, can } = setup(), late = ['B', 'C', 'D'].map(n => be.student(n)); be.send('admin_group_grant_access', { group: 'G', scope: path, never: true }, be.owner); be.send('admin_group_grant_quiz_access', { group: 'G', lesson: path, never: true }, be.owner);
    eq(late.map(can), [false, false, false]); const r = be.send('admin_group_add', { group: 'G', phones: [a].concat(late).map(s => s.phone) }, be.owner); eq([r.count, r.inherited.map(g => g.target)], [3, [path, path]]);
    eq(late.map(can), [true, true, true]); ['Entitlements', 'QuizAccess'].forEach(tab => eq(be.rows(tab).map(x => key(x.phone)), [a].concat(late).map(key), tab));
  });
  it('a shorter time given afterwards does not shorten it; a longer one makes it longer', () => {
    const { be, path, a } = setup(), give = o => ['admin_group_grant_access', 'admin_group_grant_quiz_access'].forEach(x => eq(be.send(x, Object.assign({ group: 'G', scope: path, lesson: path }, o), be.owner).ok, true));
    const ends = s => ['Entitlements', 'QuizAccess'].map(tab => be.rows(tab).find(r => r.phone === s.phone).expires_at), join = name => { const s = be.student(name); add(be, 'G', s); return ends(s); };
    give({ expires_at: '2027-01-31' }); give({ expires_at: '2026-12-10' }); eq(ends(a), ['2027-01-31', '2027-01-31']); eq(join('B'), ['2027-01-31', '2027-01-31']); give({ expires_at: '2027-02-28' }); eq(join('C'), ['2027-02-28', '2027-02-28']); give({ never: true }); give({ expires_at: '2026-12-10' }); eq(join('D'), ['', '']);
  });
});

describe('a group emptied by moving its last student', () => {
  it('forgets what it gave, so the name can be used again', () => { const be = start(), path = lesson(be, G2 + 'loops', { locked: true }), a = be.student('A'), b = be.student('B'); add(be, 'G', a); be.send('admin_group_grant_access', { group: 'G', scope: path, never: true }, be.owner); add(be, 'H', a, { move: true }); eq(add(be, 'G', b).inherited, []); eq(be.rows('Entitlements').map(r => r.phone), [a.phone]); });
});

describe('one group for each student', () => {
  const two = () => { const be = start(), a = be.student('Ali'), b = be.student('Mona'); add(be, 'Old', a); return { be, a, b }; };

  it('a student of another group is not added, nor anybody with them, until the teacher says move', () => {
    const { be, a, b } = two();
    const x = be.savedDuring(() => be.send('admin_group_add', { group: 'New', phones: [b.phone, a.phone] }, be.owner));
    has(x.result, { ok: false, code: 'in_other_group', from: 'Old', conflicts: [{ phone: a.phone, name: 'Ali', from: 'Old' }] }); eq(x.saved, false);
    has(add(be, 'New', a), { ok: false, code: 'in_other_group' });
    const r = be.send('admin_group_add', { group: 'New', phones: [b.phone, a.phone], move: true }, be.owner); has(r, { ok: true, count: 2, moved: [{ phone: a.phone, name: 'Ali', from: 'Old' }] });
    eq([members(be, 'Old'), members(be, 'New')], [[], [key(b), key(a)]]);
    ok(be.rows('AuditLog').some(l => l.action === 'group_move' && key(l.target) === key(a)));
  });

  it('moving one student leaves the old group\'s other students where they are', () => {
    const { be, a, b } = two(); add(be, 'Old', b); has(add(be, 'New', a, { move: true }), { ok: true, already: false, moved: [{ phone: a.phone, name: 'Ali', from: 'Old' }] }); eq([members(be, 'Old'), members(be, 'New')], [[key(b)], [key(a)]]);
  });

  it('older data with a student in two groups is listed, and moving tidies it', () => {
    const { be, a } = two(); be.seed('Groups', [], [{ group: 'Second', phone: a.phone, name: 'Ali', added_at: '2026-01-01 10:00:00' }]); const dup = () => be.send('admin_fu2_group_duplicates', {}, be.owner);
    eq(dup(), { ok: true, duplicates: [{ phone: a.phone, name: 'Ali', groups: ['Old', 'Second'] }] });
    has(add(be, 'Second', a), { ok: true, already: true }); has(add(be, 'Second', a, { move: true }), { ok: true, already: true }); eq(dup().duplicates, []); eq(be.rows('Groups').length, 1);
  });

  it('the same student may also be in a group of another teacher', () => {
    const { be, a } = two(), t = be.teacher('Mr. Adam', 'math'); has(add(be, 'Math 1', a, {}, t), { ok: true, registered: true });
    eq([members(be, 'Old'), members(be, 'Math 1')], [[key(a)], [key(a)]]); eq(be.send('admin_fu2_group_duplicates', {}, be.owner).duplicates, []);
  });
});

describe("a teacher's groups", () => {
  const setup = () => { const be = start(), adam = be.teacher('Mr. Adam', 'math'), lina = be.teacher('Ms. Lina', 'science'), s = be.student('Sara'), o = be.student('Omar'); add(be, 'Owner group', o); return { be, adam, lina, s, o }; };

  it('a new name becomes the teacher\'s own group, seen by them and the owner only', () => {
    const { be, adam, lina, s } = setup(); add(be, 'Math 1', s, {}, adam);
    eq(be.rows('GroupOwners'), [{ group: 'Math 1', owner_id: adam.phone, created_at: '2026-12-01 12:00:00' }]);
    eq(list(be, adam).map(g => g.group), ['Math 1']); eq(list(be, lina), []); eq(list(be).map(g => g.group), ['Math 1', 'Owner group']);
  });

  it("a teacher learns only whether the number is registered, not whose it is", () => {
    const { be, adam, s } = setup(); eq(add(be, 'Math 1', s, {}, adam), { ok: true, registered: true }); eq(add(be, 'Math 1', '01055555555', {}, adam), { ok: true, registered: false });
  });

  it("nobody adds to, empties or takes from another's group", () => {
    const { be, adam, lina, s, o } = setup(); add(be, 'Math 1', s, {}, adam); const helper = teacherAssistant(be, lina);
    [['admin_group_add', { group: 'math 1', phone: o.phone }], ['admin_group_remove', { group: 'Math 1', phone: s.phone }]].forEach(([a, d]) => allRefused(be, { lina, helper }, a, d));
    [['admin_group_add', { group: 'Owner group', phone: s.phone }], ['admin_group_add', { group: 'Owner group', phone: s.phone, move: true }], ['admin_group_remove', { group: 'Owner group', phone: o.phone }]].forEach(([a, d]) => allRefused(be, { adam }, a, d));
    has(be.send('admin_group_remove', { group: 'Math 1', phone: s.phone }, adam), { ok: true, removed: 1 });
  });

  it('a teacher moves students between their own groups only', () => {
    const { be, adam, s } = setup(); add(be, 'Math 1', s, {}, adam); has(add(be, 'Math 2', s, {}, adam), { ok: false }); has(add(be, 'Math 2', s, { move: true }, adam), { ok: true }); eq([members(be, 'Math 1'), members(be, 'Math 2')], [[], [key(s)]]);
  });
});

describe('who may manage groups', () => {
  it('nobody without a staff account', () => {
    const be = start(), a = be.student('A'), b = be.student('B'); add(be, 'G', a); const t = be.teacher('T', 'math');
    const none = { nobody: null, student: a, 'a wrong token': { creds: { token: 'x' } }, "the owner's assistant": ownerAssistant(be), "a teacher's assistant": teacherAssistant(be, t) };
    [['admin_list_groups', {}], ['admin_group_add', { group: 'G', phone: b.phone }], ['admin_group_remove', { group: 'G', phone: a.phone }], ['admin_fu2_group_duplicates', {}]].forEach(([x, d]) => allRefused(be, none, x, d));
    allRefused(be, { teacher: t }, 'admin_fu2_group_duplicates', {}); has(be.send('admin_list_groups', {}, be.app), { ok: true });
  });
});

describe('a group that somebody leaves or is listed in twice', () => {
  const setup = () => { const be = start(), path = lesson(be, G2 + 'loops', { locked: true }), [a, b, c] = ['A', 'B', 'C'].map(n => be.student(n)); addTo(be, 'G', [a, b]);
    eq(be.send('admin_group_grant_access', { group: 'G', scope: path, never: true }, be.owner).ok, true); return { be, path, a, b, c }; };

  it('moving one student away leaves what the group gives to those who join later', () => {
    const { be, path, a, c } = setup(); has(add(be, 'H', a, { move: true }), { ok: true });
    eq(add(be, 'G', c).inherited.map(g => g.target), [path]); ok(be.send('get_video', { lesson: path, slot: 'lesson' }, c).embed_url);
  });

  it('a student listed twice in the sheet counts as one when the access is taken back', () => {
    const { be, path, a } = setup(); be.seed('Groups', [], [{ group: 'G', phone: a.phone, name: 'A', added_at: '2026-01-01 10:00:00' }]);
    has(be.send('admin_group_revoke_access', { group: 'G', scope: path }, be.owner), { ok: true, removed_students: 2 });
  });
});

describe('taking a group\'s access back when the sheet holds a row twice', () => {
  it('leaves nothing behind, for the members or for those who join later', () => {
    const be = start(), path = lesson(be, G2 + 'loops', { locked: true }), a = be.student('A'), c = be.student('C'); addTo(be, 'G', [a]);
    ['access', 'quiz_access'].forEach(x => eq(be.send('admin_group_grant_' + x, { group: 'G', scope: path, lesson: path, never: true }, be.owner).ok, true));
    ['Entitlements', 'QuizAccess', 'GroupGrants'].forEach(tab => be.seed(tab, [], be.rows(tab).slice()));
    eq(['Entitlements', 'QuizAccess', 'GroupGrants'].map(tab => be.rows(tab).length), [2, 2, 4]);
    ['access', 'quiz_access'].forEach(x => has(be.send('admin_group_revoke_' + x, { group: 'G', scope: path, lesson: path }, be.owner), { ok: true, removed_students: 1 }));
    eq(['Entitlements', 'QuizAccess', 'GroupGrants'].map(tab => be.rows(tab)), [[], [], []]);
    eq(add(be, 'G', c).inherited, []); ok(!be.send('get_video', { lesson: path, slot: 'lesson' }, a).embed_url);
  });
});

describe('a column heading missing from what groups were given', () => {
  ['group_key', 'group', 'kind', 'target', 'expires_at', 'granted_at'].forEach(column => {
    it('"' + column + '": giving access still works, and those who join later get it', () => {
      const be = start(), P = lesson(be, G2 + 'loops', { locked: true }), Q = lesson(be, G2 + 'lists', { locked: true }), a = be.student('A'), b = be.student('B'); add(be, 'G', a);
      const give = path => ['access', 'quiz_access'].forEach(x => has(be.send('admin_group_grant_' + x, { group: 'G', scope: path, lesson: path, never: true }, be.owner), { ok: true, count: 1 }));
      give(P); be.loseColumn('GroupGrants', column); give(Q);
      const r = add(be, 'G', b); has(r, { ok: true }); ['access', 'quiz'].forEach(kind => ok(r.inherited.some(g => g.kind === kind && g.target === Q), kind));
      ok(be.send('get_video', { lesson: Q, slot: 'lesson' }, b).embed_url);
    });
  });
});
finish();
