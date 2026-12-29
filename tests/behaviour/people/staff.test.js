// Who is who: the owner, teachers and their subjects, assistants, and what each of them is told about himself.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, studentRow, row, refusesAndSavesNothing, cast, notTheOwner, lockedVideos } = require('./_people');
const roleOf = (be, phone) => { const r = studentRow(be, phone); return [r.role || '', r.teacher_scope || '', r.assistant_of || '']; };
const scopeOf = (be, who) => { const r = be.send('p4_session_scope', {}, who); ok(r.ok); delete r.ok; return r; };

describe('what am I', () => {
  it('each kind of person gets his own role and subjects', () => {
    const be = start(), c = cast(be);
    const roles = [[be.owner, 'admin', { role: 'admin', kind: 'owner', scope: ['*'] }], [be.app, 'none', { role: 'admin', kind: 'owner', scope: ['*'] }], [c.sara, 'student', { role: 'student', kind: 'student', scope: [] }],
      [c.science, 'student', { role: 'teacher', kind: 'teacher', scope: ['science'] }], [c.assistant, 'assistant', { role: 'assistant', kind: 'assistant', scope: [] }],
      [c.helper, 'assistant', { role: 'assistant', kind: 'assistant', scope: ['science'], principal_name: 'Adam Science' }], [undefined, 'none', { role: 'none', kind: 'anon', scope: [] }]];
    roles.forEach(([who, role, scope]) => {
      eq(be.send('p3_session_role', {}, who), { ok: true, role }, who && who.name);
      eq(scopeOf(be, who), scope, who && who.name);
    });
  });

  it('an older session is told so, and has no role', () => {
    const be = start(), sara = be.student('Sara'); be.signIn(sara);
    eq(be.send('p3_session_role', {}, sara), { ok: true, role: 'stale' });
    eq(scopeOf(be, sara).role, 'none');
  });

  it('a teacher keeps the owner\'s order of subjects, and a change counts at once', () => {
    const be = start(), t = be.teacher('Two subjects', 'math, Science');
    eq(scopeOf(be, t).scope, ['math', 'science']);
    has(be.send('p4_admin_set_teacher', { phone: t.phone, scope: 'english' }, be.owner), { ok: true, scope: 'english' });
    eq(scopeOf(be, t).scope, ['english']);
  });

  it('claims in the request do not make anyone more than he is', () => {
    const be = start(), c = cast(be), claims = { role: 'admin', kind: 'owner', is_admin: true, teacher_scope: 'science', scope: ['*'], principal: be.owner.phone };
    eq(be.send('p4_session_scope', claims, c.sara), { ok: true, role: 'student', kind: 'student', scope: [] });
    eq(be.send('p3_session_role', claims, c.sara), { ok: true, role: 'student' });
    refused(be.send('admin_list_payments', claims, c.sara));
  });
});

describe('making a teacher', () => {
  it('the owner makes and removes a teacher; the row, the list and the log follow', () => {
    const be = start(), adam = be.student('Adam', { phone: '01000000005' });
    eq(be.send('p4_admin_set_teacher', { phone: '+20 1000000005', scope: 'Science, math,science' }, be.owner), { ok: true, phone: '01000000005', role: 'teacher', scope: 'science,math' });
    eq(roleOf(be, adam.phone), ['teacher', 'science,math', '']);
    eq(be.send('p4_admin_list_teachers', {}, be.owner), { ok: true, teachers: [{ phone: '01000000005', name: 'Adam', scope: 'science,math', telegram: false, assistants: [] }], tokens: [] });
    eq(be.send('p4_admin_set_teacher', { phone: adam.phone, scope: '' }, be.owner), { ok: true, phone: '01000000005', role: 'student', scope: '' });
    eq(roleOf(be, adam.phone), ['', '', '']);
    eq(be.send('p4_admin_list_teachers', {}, be.owner).teachers, []);
    eq(row(be, 'AuditLog', { action: 'p4_admin_set_teacher' }).map(r => [JSON.parse(r.before), JSON.parse(r.after)]),
      [[{ role: '', scope: '' }, { role: 'teacher', scope: 'science,math' }], [{ role: 'teacher', scope: 'science,math' }, { role: 'student', scope: '' }]]);
  });

  it('removing a teacher also removes all his assistants, and only his', () => {
    const be = start(), c = cast(be), other = be.student('Helper of Mona'), more = ['Second helper', 'Third helper'].map(n => be.student(n));
    more.forEach(p => be.send('p4_teacher_set_assistant', { phone: p.phone }, c.science)); eq(more.map(p => roleOf(be, p.phone)[0]), ['assistant', 'assistant']);
    be.send('p4_teacher_set_assistant', { phone: other.phone }, c.math);
    be.send('p4_admin_set_teacher', { phone: c.science.phone, scope: '' }, be.owner);
    eq([roleOf(be, c.helper.phone), roleOf(be, other.phone), roleOf(be, c.assistant.phone)], [['', '', ''], ['assistant', '', c.math.phone], ['assistant', '', '']]);
    eq(more.map(p => roleOf(be, p.phone)), [['', '', ''], ['', '', '']]); more.forEach(p => refused(be.send('admin_followup_overview', {}, be.signIn(p)), null, p.name));
    eq(scopeOf(be, c.science).kind, 'student');
    refused(be.send('admin_get_all', {}, c.science)); refused(be.send('admin_followup_overview', {}, c.helper));
  });

  it('an assistant who becomes a teacher leaves his old teacher, and can be an assistant again later', () => {
    const be = start(), c = cast(be), set = scope => ok(be.send('p4_admin_set_teacher', { phone: c.helper.phone, scope }, be.owner).ok), team = () => be.send('p4_teacher_list_assistants', {}, c.science).assistants.map(a => a.phone);
    eq(team(), [c.helper.phone]); set('math'); eq(roleOf(be, c.helper.phone), ['teacher', 'math', '']); eq(team(), []); has(scopeOf(be, be.signIn(c.helper)), { kind: 'teacher', scope: ['math'] });
    set(''); eq(roleOf(be, c.helper.phone), ['', '', '']); be.send('p4_teacher_set_assistant', { phone: c.helper.phone }, c.science); eq(team(), [c.helper.phone]);
  });

  it('removing somebody who is not a teacher changes nothing', () => {
    const be = start(), c = cast(be);
    const { result, saved } = be.savedDuring(() => be.send('p4_admin_set_teacher', { phone: c.assistant.phone, scope: '' }, be.owner));
    has(result, { ok: true, role: 'assistant' }); eq(saved, false);
  });

  it('an unknown subject, an unknown phone and the owner himself are refused', () => {
    const be = start(), c = cast(be);
    [['physics', c.sara.phone], ['*', c.sara.phone], ['math,all', c.sara.phone], ['math', '01055555555'], ['math', ''], ['math', be.owner.phone], ['', be.owner.phone]]
      .forEach(([scope, phone]) => refusesAndSavesNothing(be, 'p4_admin_set_teacher', { phone, scope }, be.owner, null, scope + ' ' + phone));
  });

  it('nobody but the owner manages teachers', () => {
    const be = start(), c = cast(be);
    notTheOwner(be, c).forEach(([who, p]) => {
      refusesAndSavesNothing(be, 'p4_admin_set_teacher', { phone: c.sara.phone, scope: 'math' }, p, null, who);
      ['p4_admin_list_teachers', 'p4_admin_list_edit_log', 'p4_admin_teacher_stats', 'p3_admin_flag_status', 'p3_admin_list_staff'].forEach(a => refusesAndSavesNothing(be, a, {}, p, null, who + ' ' + a));
      refusesAndSavesNothing(be, 'p4_admin_set_group_owner', { group: 'G', owner_phone: c.math.phone }, p, null, who);
      refusesAndSavesNothing(be, 'p3_admin_set_role', { phone: c.sara.phone, role: 'assistant' }, p, null, who);
    });
  });
});

describe("the owner's assistants", () => {
  it('are made and removed by the owner, and listed with what they may do', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002', year: 'Senior 2' });
    eq(be.send('p3_admin_set_role', { phone: '1000000002', role: 'Assistant' }, be.owner), { ok: true, phone: '01000000002', name: 'Sara', role: 'assistant', changed: true });
    eq(roleOf(be, sara.phone)[0], 'assistant');
    const list = be.send('p3_admin_list_staff', {}, be.owner);
    eq(list.staff.map(s => [s.phone, s.name, s.role, s.year]), [[be.owner.phone, 'The Owner', 'admin', 'Senior 2'], ['01000000002', 'Sara', 'assistant', 'Senior 2']]);
    ok(list.allow.includes('admin_followup_overview') && !list.allow.some(a => /payment|access|set_role|revenue/.test(a)), 'what an assistant may do');
    has(be.send('p3_admin_set_role', { phone: sara.phone, role: 'assistant' }, be.owner), { ok: true, changed: false });
    has(be.send('p3_admin_set_role', { phone: sara.phone, role: 'student' }, be.owner), { ok: true, role: 'student', changed: true });
    eq(roleOf(be, sara.phone)[0], '');
    eq(row(be, 'AuditLog', { action: 'p3_admin_set_role' }).length, 2, 'only real changes are logged');
  });

  it('nobody becomes an owner this way, and the owner cannot lose his place', () => {
    const be = start(), sara = be.student('Sara');
    be.send('p3_admin_set_role', { phone: sara.phone, role: '' }, be.owner);
    [[sara.phone, 'admin'], [sara.phone, 'teacher'], ['01055555555', 'assistant'], ['', 'assistant'], [be.owner.phone, 'assistant'], [be.owner.phone, '']]
      .forEach(([phone, role]) => refusesAndSavesNothing(be, 'p3_admin_set_role', { phone, role }, be.owner, null, phone + ' ' + role));
  });

  it('may open the follow-up page but nothing about access, money or roles', () => {
    const be = start(), c = cast(be);
    has(be.send('admin_followup_overview', {}, c.assistant), { ok: true });
    [['admin_get_all'], ['admin_access_overview'], ['admin_list_payments'], ['admin_list_groups'], ['admin_list_lesson_tags'], ['admin_package_list'], ['teacher_revenue_report'],
      ['admin_grant_access', { phone: c.sara.phone, scope: S1 + '/x' }], ['admin_revoke_access', { phone: c.sara.phone, scope: S1 + '/x' }], ['admin_group_add', { group: 'G', phone: c.sara.phone }],
      ['admin_group_grant_access', { group: 'G', scope: S1 + '/x' }], ['admin_set_lesson_tags', { lesson: S1 + '/x', chapter: 1, term: 1 }], ['p4_teacher_update_student', { student: c.sara.phone, changes: { name: 'New' } }],
      ['p4_teacher_set_assistant', { phone: c.sara.phone }], ['p4_teacher_list_assistants'], ['admin_decide_payment', { payment_id: 'p1', decision: 'approve' }]]
      .forEach(([a, d]) => { refusesAndSavesNothing(be, a, d, c.assistant); refusesAndSavesNothing(be, a, d, c.helper, null, a + ' (assistant of a teacher)'); });
    be.send('p3_admin_set_role', { phone: c.assistant.phone, role: '' }, be.owner);
    refused(be.send('admin_followup_overview', {}, c.assistant), null, 'right after he was removed, same session');
  });
});

describe("a teacher's assistants", () => {
  it('a teacher adds, lists and removes his own', () => {
    const be = start(), adam = be.teacher('Adam', 'science'), hana = be.student('Hana', { phone: '01000000007' });
    eq(be.send('p4_teacher_list_assistants', {}, adam), { ok: true, assistants: [], max: 5 });
    eq(be.send('p4_teacher_set_assistant', { phone: '+201000000007' }, adam), { ok: true, registered: true });
    eq(roleOf(be, hana.phone), ['assistant', '', adam.phone]);
    eq(be.send('p4_teacher_list_assistants', {}, adam).assistants, [{ phone: '01000000007', name: 'Hana' }]);
    eq(be.send('p4_admin_list_teachers', {}, be.owner).teachers[0].assistants, [{ phone: '01000000007', name: 'Hana' }]);
    eq(be.send('p4_teacher_revoke_assistant', { phone: hana.phone }, adam), { ok: true });
    eq(roleOf(be, hana.phone), ['', '', '']);
    refusesAndSavesNothing(be, 'p4_teacher_revoke_assistant', { phone: hana.phone }, adam);
    eq(be.rows('AuditLog').map(r => r.action).filter(a => /teacher_/.test(a)), ['p4_teacher_set_assistant', 'p4_teacher_revoke_assistant']);
  });

  it('an unknown phone is told apart, and nobody else learns why somebody was not added', () => {
    const be = start(), c = cast(be);
    be.send('p4_teacher_set_assistant', { phone: '01055555555' }, c.science);
    const same = phone => { const { result, saved } = be.savedDuring(() => be.send('p4_teacher_set_assistant', { phone }, c.science)); eq(saved, false, phone); return result; };
    eq(same('01055555555'), { ok: true, registered: false });
    [be.owner.phone, c.math.phone, c.assistant.phone, c.helper.phone, c.science.phone].forEach(p => eq(same(p), { ok: true, registered: true }));
    eq(roleOf(be, c.math.phone), ['teacher', 'math', '']); eq(roleOf(be, c.assistant.phone), ['assistant', '', '']);
  });

  it('a student who learns another subject, or is in another group, cannot be taken as an assistant', () => {
    const be = start(), c = cast(be), nour = be.student('Nour');
    be.send('admin_grant_access', { phone: c.sara.phone, scope: S1 + '/x' }, be.owner);
    be.send('admin_group_add', { group: 'Owner group', phone: c.omar.phone }, be.owner);
    be.send('admin_grant_access', { phone: nour.phone, scope: SCI1 + '/x' }, be.owner);
    [c.sara, c.omar, nour].forEach(p => eq(be.send('p4_teacher_set_assistant', { phone: p.phone }, c.science), { ok: true, registered: true }));
    eq([c.sara, c.omar, nour].map(p => roleOf(be, p.phone)[0]), ['', '', 'assistant']);
  });

  it('there is a limit of five, or what the owner set', () => {
    [[undefined, 5], ['2', 2]].forEach(([v, max]) => {
      const be = start(v ? { props: { P4_MAX_ASSISTANTS: v } } : {}), adam = be.teacher('Adam', 'science');
      const people = []; for (let i = 0; i <= max; i++) people.push(be.student('H' + i));
      people.forEach(p => be.send('p4_teacher_set_assistant', { phone: p.phone }, adam));
      has(be.send('p4_teacher_list_assistants', {}, adam), { max }); eq(be.send('p4_teacher_list_assistants', {}, adam).assistants.length, max);
      eq(roleOf(be, people[max].phone)[0], '');
    });
  });

  it('one teacher cannot see or remove the assistants of another', () => {
    const be = start(), c = cast(be);
    eq(be.send('p4_teacher_list_assistants', {}, c.math).assistants, []);
    refusesAndSavesNothing(be, 'p4_teacher_revoke_assistant', { phone: c.helper.phone }, c.math);
    refusesAndSavesNothing(be, 'p4_teacher_revoke_assistant', { phone: c.assistant.phone }, c.math);
    refusesAndSavesNothing(be, 'p4_teacher_revoke_assistant', {}, c.math);
  });

  it('students, assistants, the owner and strangers have no team here', () => {
    const be = start(), c = cast(be);
    [undefined, c.sara, c.helper, c.assistant, be.owner, be.app].forEach(p => ['p4_teacher_set_assistant', 'p4_teacher_list_assistants', 'p4_teacher_revoke_assistant']
      .forEach(a => refusesAndSavesNothing(be, a, { phone: c.omar.phone }, p, null, a + ' ' + (p && p.name))));
  });

  it('thirty tries an hour, then the teacher has to wait', () => {
    const be = start(), adam = be.teacher('Adam', 'science'), hana = be.student('Hana');
    for (let i = 0; i < 30; i++) has(be.send('p4_teacher_set_assistant', { phone: '01055555' + (100 + i) }, adam), { ok: true, registered: false });
    refusesAndSavesNothing(be, 'p4_teacher_set_assistant', { phone: hana.phone }, adam, /too many/i);
    be.wait({ minutes: 61 });
    eq(be.send('p4_teacher_set_assistant', { phone: hana.phone }, adam), { ok: true, registered: true });
  });
});

describe('who a group belongs to', () => {
  const members = be => be.send('admin_list_groups', {}, be.owner).groups;
  it('the owner hands a group to a teacher, moves it to another, and takes it back', () => {
    const be = start(), c = cast(be), sees = t => be.send('admin_list_groups', {}, t).groups.map(g => g.group);
    be.send('admin_group_add', { group: 'Sat 5pm', phone: c.sara.phone }, be.owner);
    eq([sees(c.science), sees(c.math)], [[], []]);
    eq(be.send('p4_admin_set_group_owner', { group: 'sat  5PM', owner_phone: '+2' + c.science.phone }, be.owner), { ok: true });
    eq(be.rows('GroupOwners').map(r => [r.group, r.owner_id, r.created_at]), [['sat  5PM', c.science.phone, '2026-12-01 12:00:00']]);
    eq([sees(c.science), sees(c.math)], [['Sat 5pm'], []]);
    has(be.send('p4_admin_set_group_owner', { group: 'Sat 5pm', owner_phone: c.math.phone }, be.owner), { ok: true });
    eq(be.rows('GroupOwners').map(r => r.owner_id), [c.math.phone]); eq([sees(c.science), sees(c.math)], [[], ['Sat 5pm']]);
    has(be.send('p4_admin_set_group_owner', { group: 'Sat 5pm', owner_phone: '' }, be.owner), { ok: true });
    eq([be.rows('GroupOwners'), sees(c.math), members(be).length], [[], [], 1]);
  });

  it('only a real group, and only to a teacher', () => {
    const be = start(), c = cast(be); be.send('admin_group_add', { group: 'G', phone: c.sara.phone }, be.owner);
    [['Nowhere', c.science.phone], ['', c.science.phone], ['G', c.omar.phone], ['G', '01055555555'], ['G', c.assistant.phone]]
      .forEach(([group, owner_phone]) => refusesAndSavesNothing(be, 'p4_admin_set_group_owner', { group, owner_phone }, be.owner, null, group + ' ' + owner_phone));
  });
});

describe('a row that was only half filled in', () => {
  it('a teacher cannot take over the assistant of another teacher whose role cell was cleared', () => {
    const be = start(), c = cast(be); be.edit('Students', { phone: c.helper.phone }, { role: '' });
    be.send('p4_teacher_set_assistant', { phone: c.helper.phone }, c.math);
    has(studentRow(be, c.helper.phone), { role: '', assistant_of: c.science.phone });
    eq(be.send('p4_teacher_list_assistants', {}, c.math).assistants, []);
  });
});

describe('the numbers about teachers', () => {
  it('counts each teacher\'s sales, people, groups and lessons, and never names a student', () => {
    const be = start({ props: { REV_LESSON_PRICE_EGP: '50', PAY_INSTRUCTIONS_SCIENCE: 'Pay here' } }), c = cast(be), { paySub, payLesson, approve, decide } = require('./_people');
    be.siteFiles = [SCI1 + '/chapter-1-lesson-1', S1 + '/loops'].reduce((a, d) => a.concat([d + '/index.html', d + '/quiz.html']), []);
    lockedVideos(be, SCI1 + '/chapter-1-lesson-1', S1 + '/loops');
    be.setNow('2026-11-20T10:00:00Z');
    let sara = be.signIn(c.sara); approve(be, paySub(be, sara, SCI1, { item_type: 'chapter', chapter: 1 }));
    be.setNow('2026-12-02T10:00:00Z');
    let omar = be.signIn(c.omar);
    approve(be, paySub(be, omar, SCI1, { item_type: 'chapter', chapter: 1 })); paySub(be, omar, SCI1, { item_type: 'year' });
    decide(be, paySub(be, sara, SCI1, { item_type: 'half' }), 'free'); decide(be, payLesson(be, omar, SCI1 + '/other'), 'reject');
    approve(be, payLesson(be, sara, S1 + '/loops'));
    be.send('admin_group_add', { group: 'Sci', phone: c.sara.phone }, c.science);
    const r = be.send('p4_admin_teacher_stats', {}, be.owner), t = r.teachers.find(x => x.phone === c.science.phone);
    has(t, { name: 'Adam Science', scope: ['science'], videos: 1, groups: 1, assistants: 1, telegram: false });
    eq(t.revenue, { all_time: { EGP: 200 }, this_month: { EGP: 100 }, last_month: { EGP: 100 }, pending: { EGP: 500 } });
    eq(t.payments, { approved: 2, pending: 1, rejected: 1, unpriced: 0, free: 1 });
    eq(t.students.linked, 2); eq(t.lessons.total, 1);
    eq(t.top_item, { name: 'Senior 1 Science · Chapter 1', count: 2, amount: 200 });
    has(r.owner_own, { is_owner: true, scope: ['programming', 'english'], videos: 1 }); eq(r.owner_own.revenue.all_time, { EGP: 50 });
    eq(r.teachers.find(x => x.phone === c.math.phone).revenue.all_time, {});
    ok(![sara, omar].some(p => JSON.stringify(r).includes(p.phone)) && !/Sara|Omar/.test(JSON.stringify(r)), 'a student is named');
  });

  it('answers from a five-minute memory unless a refresh is asked for', () => {
    const be = start(), sara = be.student('Sara'), pending = o => { const r = be.send('p4_admin_teacher_stats', o || {}, be.owner); return [r.cached, r.owner.payments.pending]; }, { payLesson } = require('./_people');
    eq(pending(), [false, 0]); payLesson(be, sara, S1 + '/x');
    eq(pending(), [true, 0]); eq(pending({ refresh: true }), [false, 1]);
    payLesson(be, sara, S1 + '/y'); be.wait({ minutes: 6 }); eq(pending(), [false, 2]);
  });

  it('the switches page shows which features are on', () => {
    const be = start({ props: { FF_GRADING: '1', FF_CAMERA: '0', FF_MONTHLY: 'true' } });
    const f = be.send('p3_admin_flag_status', {}, be.owner).flags;
    eq(['FF_GRADING', 'FF_CAMERA', 'FF_MONTHLY', 'FF_PARENT_LOG', 'FF_DEFERRED_ANSWERS'].map(k => f[k].on), [true, false, true, false, false]);
  });
});
finish();
