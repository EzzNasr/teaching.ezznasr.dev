// Access given by hand: to one student, to a group, to many at once; how long it lasts; taking it back.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, S2, SCI1, row, holds, paymentRow, refusesAndSavesNothing, cast, notTheOwner, lockedVideos, canWatch, watchable, tag, payLesson, decide, approve } = require('./_people');
const A = S1 + '/loops', B = S1 + '/lists', C = S2 + '/nets';
const grant = (be, phone, scope, o) => be.send('admin_grant_access', Object.assign({ phone, scope }, o), be.owner);
const revoke = (be, o, who) => be.send('admin_revoke_access', o, who || be.owner);

describe('giving one student access', () => {
  it('opens exactly that lesson for exactly that student, and saves one row', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }), omar = be.student('Omar'); lockedVideos(be, A, B);
    eq(watchable(be, sara, [A, B]), []);
    eq(grant(be, '+20 100 000 0002', '/' + A.toUpperCase() + '/', { never: true }), { ok: true, phone: '01000000002', scope: A, expires_at: '', extended: false, known_student: true, name: 'Sara' });
    eq(be.rows('Entitlements'), [{ phone: '01000000002', scope: A, expires_at: '', granted_at: '2026-12-01 12:00:00', source: 'manual' }]);
    eq([watchable(be, sara, [A, B]), watchable(be, omar, [A, B]), watchable(be, undefined, [A])], [[A], [], []]);
    be.wait({ days: 900 }); ok(canWatch(be, sara, A), 'no end date means for good');
  });

  it('works before the student has registered', () => {
    const be = start(); lockedVideos(be, A);
    has(grant(be, '1012345678', A), { ok: true, phone: '01012345678', known_student: false, name: '' });
    ok(canWatch(be, be.student('Later', { phone: '01012345678' }), A));
  });

  it('a folder opens everything inside it and nothing beside it; a star opens the whole site', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'), all = [A, S1 + '-extra/loops', C, SCI1 + '/x']; lockedVideos(be, ...all);
    has(grant(be, sara.phone, S1 + '/*'), { scope: S1 + '/*' }); eq(watchable(be, sara, all), [A]);
    grant(be, omar.phone, '*'); eq(watchable(be, omar, all), all);
  });

  it('days count from today in Cairo, the last day included', () => {
    const be = start({ now: '2026-12-01T22:30:00Z' }), sara = be.student('Sara'); lockedVideos(be, A);     // already 2 December in Cairo
    eq(grant(be, sara.phone, A, { days: 3 }).expires_at, '2026-12-05');
    be.setNow('2026-12-05T21:30:00Z'); ok(canWatch(be, sara, A), 'half past eleven at night on the last day');
    be.setNow('2026-12-05T22:30:00Z'); ok(!canWatch(be, sara, A), 'half past midnight after it');
    has(be.send('get_video', { lesson: A, slot: 'lesson' }, sara), { locked: true, need: 'payment', expired: '2026-12-05' });
  });

  it('giving it again adds days to what is left, and never shortens it', () => {
    const be = start(), sara = be.student('Sara'), give = o => { const r = grant(be, sara.phone, A, o); return [r.expires_at, r.extended]; };
    eq(give({ days: 10 }), ['2026-12-11', false]); eq(give({ days: 5 }), ['2026-12-16', true]);
    eq(give({ expires_at: '2026-12-08' }), ['2026-12-16', true]); eq(give({ expires_at: '2027-01-31' }), ['2027-01-31', true]);
    be.setNow('2027-03-01T10:00:00Z'); eq(give({ days: 5 }), ['2027-03-06', true]);     // it had run out: from today
    eq(give({ never: true }), ['', true]); eq(give({ days: 5 }), ['', true]);
    eq(be.rows('Entitlements').length, 1);
  });

  it('with no length given, the usual length the owner set is used', () => {
    const be = start({ props: { DEFAULT_ACCESS_DAYS: '30' } }), sara = be.student('Sara');
    eq(grant(be, sara.phone, A).expires_at, '2026-12-31'); eq(grant(be, sara.phone, B, { never: true }).expires_at, ''); eq(grant(be, sara.phone, C, { days: '7' }).expires_at, '2026-12-08');
  });

  it('access that ran out does not stand in the way of access that is still good', () => {
    const be = start(), sara = be.student('Sara'); lockedVideos(be, A, B); grant(be, sara.phone, A, { days: 3 }); be.wait({ days: 10 }); ok(!canWatch(be, sara, A));
    grant(be, sara.phone, S1 + '/*', { days: 5 }); eq(watchable(be, sara, [A, B]), [A, B]); be.wait({ days: 6 }); eq(watchable(be, sara, [A, B]), []);
    has(be.send('get_video', { lesson: A, slot: 'lesson' }, sara), { locked: true, expired: '2026-12-16' }, 'she is told the later of the two days');
  });

  it('wrong phones, lessons, days and dates are refused', () => {
    const be = start(), sara = be.student('Sara'); grant(be, sara.phone, A);
    [['12345', B], ['', B], [sara.phone, ''], [sara.phone, '../x'], [sara.phone, 'a b'], [sara.phone, S1 + '#x1'], [sara.phone, S1 + '#ch0'], [sara.phone, S1 + '#y1'], [sara.phone, 'english/x#ch1']].forEach(([p, s]) => { refused(grant(be, p, s), null, p + ' ' + s); });
    [{ days: 0 }, { days: -1 }, { days: 1.5 }, { days: 'x' }, { days: 3651 }, { expires_at: '31-12-2026' }, { expires_at: '2026-02-30' }].forEach(o => refusesAndSavesNothing(be, 'admin_grant_access', Object.assign({ phone: sara.phone, scope: B }, o), be.owner, null, JSON.stringify(o)));
    eq(be.rows('Entitlements').length, 1);
  });

  it('a date typed by hand in the sheet works, and an unreadable one opens nothing', () => {
    const be = start(), sara = be.student('Sara'); lockedVideos(be, A, B); grant(be, sara.phone, A); grant(be, sara.phone, B);
    be.edit('Entitlements', { scope: A }, { expires_at: '2026-12-02' }); be.edit('Entitlements', { scope: B }, { expires_at: 'next week' });
    eq(watchable(be, sara, [A, B]), [A]);
    const got = be.send('admin_access_overview', {}, be.owner).access.map(a => [a.scope, a.state]); eq(got.sort(), [[A, 'active'], [B, 'invalid']].sort());
  });

  it('a lesson that was renamed keeps the access given under its old name', () => {
    const be = start(), sara = be.student('Sara'), now = S2 + '/chapter-1-lesson-2-how-ai-works'; lockedVideos(be, now);
    be.seed('Entitlements', ['phone', 'scope', 'expires_at', 'granted_at', 'source'], [{ phone: sara.phone, scope: S2 + '/lesson-2-how-ai-works', source: 'manual' }]);
    ok(canWatch(be, sara, now)); eq(grant(be, sara.phone, S2 + '/lesson-2-how-ai-works').extended, true); eq(be.rows('Entitlements').length, 1);
  });
});

describe('taking access back', () => {
  it('removes that lesson only, from that student only', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'); lockedVideos(be, A, B);
    [sara, omar].forEach(p => [A, B].forEach(l => grant(be, p.phone, l)));
    eq(revoke(be, { phone: '+2' + sara.phone, scope: A }), { ok: true, removed: 1, phone: sara.phone, scope: A, payments_revoked: [] });
    eq([watchable(be, sara, [A, B]), watchable(be, omar, [A, B])], [[B], [A, B]]);
    refusesAndSavesNothing(be, 'admin_revoke_access', { phone: sara.phone, scope: A }, be.owner, /No matching/);
    refusesAndSavesNothing(be, 'admin_revoke_access', { phone: '123', scope: B }, be.owner);
  });

  it('access that was paid for marks the payment revoked, whichever way it is taken back', () => {
    const be = start(), sara = be.student('Sara'); lockedVideos(be, A, B);
    const a = payLesson(be, sara, A), b = payLesson(be, sara, B); approve(be, a); approve(be, b); be.wait({ hours: 1 });
    has(revoke(be, { payment_id: a }), { removed: 1, scope: A, payments_revoked: [a] }); has(revoke(be, { phone: sara.phone, scope: B }), { payments_revoked: [b] });
    eq([a, b].map(id => [paymentRow(be, id).status, paymentRow(be, id).decided_at]), [['revoked', '2026-12-01 13:00:00'], ['revoked', '2026-12-01 13:00:00']]);
    eq(watchable(be, sara, [A, B]), []); eq(be.send('get_video', { lesson: A, slot: 'lesson' }, sara).request, 'revoked');
  });

  // the three ways to take lesson A back from Sara
  const WAYS = [['one student', (be, sara) => revoke(be, { phone: sara.phone, scope: A })],
    ['her group', (be, sara) => { be.send('admin_group_add', { group: 'Only Sara', phone: sara.phone }, be.owner); return be.send('admin_group_revoke_access', { group: 'Only Sara', scope: A }, be.owner); }],
    ['many at once', (be, sara) => be.send('p3_admin_bulk_revoke', { kind: 'lesson', lessons: [A], members: [sara.phone] }, be.owner)]];

  it('free access that is taken back no longer shows as free, whichever way it is taken back', () => {
    WAYS.concat([['by its request', (be, sara, id) => revoke(be, { payment_id: id })]]).forEach(([way, take]) => {
      const be = start(), sara = be.student('Sara'); lockedVideos(be, A); const id = payLesson(be, sara, A); decide(be, id, 'free'); ok(canWatch(be, sara, A)); be.wait({ hours: 1 });
      has(take(be, sara, id), { ok: true, payments_revoked: [id] }, way); has(paymentRow(be, id), { status: 'revoked', decided_at: '2026-12-01 13:00:00' }, way);
      eq(be.send('admin_list_payments', { status: 'all' }, be.owner).payments.map(p => p.status), ['revoked'], way); has(be.send('get_video', { lesson: A, slot: 'lesson' }, sara), { locked: true, request: 'revoked' }, way);
    });
  });

  it('a student with two rows for one lesson loses both, both payments are marked, and nobody else loses anything', () => {
    WAYS.forEach(([way, take]) => {
      const be = start({ props: { REV_LESSON_PRICE_EGP: '50' } }), [sara, omar, nour] = ['Sara', 'Omar', 'Nour'].map(n => be.student(n)); lockedVideos(be, A, B);
      const one = payLesson(be, sara, A), two = payLesson(be, sara, B); approve(be, one); grant(be, omar.phone, A); approve(be, two); grant(be, omar.phone, B); grant(be, nour.phone, A);
      eq([be.edit('Entitlements', { phone: sara.phone, scope: B }, { scope: A }), be.edit('Payments', { payment_id: two }, { scope: A })], [1, 1]);     // the older, doubled data
      const r = take(be, sara); ok(r.ok, way); eq(r.payments_revoked.slice().sort(), [one, two].sort(), way); eq([one, two].map(id => paymentRow(be, id).status), ['revoked', 'revoked'], way);
      eq([sara, omar, nour].map(p => watchable(be, p, [A, B])), [[], [A, B], [A]], way); eq(be.rows('Entitlements').map(x => [x.phone, x.scope]), [[omar.phone, A], [omar.phone, B], [nour.phone, A]], way);
      eq(be.send('admin_revenue_report', {}, be.owner).totals.all_time, { amount: 0, count: 0 }, way + ': no longer income');
    });
  });

  it('a payment marked revoked by hand in the sheet closes the lesson too; giving access again by hand opens it', () => {
    const be = start(), sara = be.student('Sara'); lockedVideos(be, A); const id = payLesson(be, sara, A); approve(be, id);
    be.edit('Payments', { payment_id: id }, { status: 'revoked' }); ok(!canWatch(be, sara, A));
    eq(be.send('admin_access_overview', {}, be.owner).access.map(x => [x.state, x.payment_status]), [['cancelled', 'revoked']]);
    grant(be, sara.phone, A); ok(canWatch(be, sara, A)); eq(row(be, 'Entitlements', { scope: A })[0].source, 'manual');
  });

  it('adding days by hand to paid access keeps its payment', () => {
    const be = start(), sara = be.student('Sara'); const id = payLesson(be, sara, A); approve(be, id, { days: 10 });
    grant(be, sara.phone, A, { days: 5 }); eq(row(be, 'Entitlements', { scope: A }).map(r => [r.source, r.expires_at]), [['payment:' + id, '2026-12-16']]);
  });
});

describe('groups', () => {
  const add = (be, group, o) => be.send('admin_group_add', Object.assign({ group }, o), be.owner);
  it('giving a group a lesson opens it for its members, and for whoever joins later', () => {
    const be = start(), [sara, omar, nour] = ['Sara', 'Omar', 'Nour'].map(n => be.student(n)); lockedVideos(be, A);
    add(be, 'Sat 5pm', { phones: [sara.phone, omar.phone] });
    eq(be.send('admin_group_grant_access', { group: 'sat 5PM', scope: A, days: 10 }, be.owner), { ok: true, group: 'Sat 5pm', scope: A, expires_at: '2026-12-11', granted: [{ phone: sara.phone, name: 'Sara' }, { phone: omar.phone, name: 'Omar' }], count: 2 });
    eq(be.rows('Entitlements').map(r => [r.phone, r.expires_at, r.source]), [[sara.phone, '2026-12-11', 'group:Sat 5pm'], [omar.phone, '2026-12-11', 'group:Sat 5pm']]);
    eq(be.rows('GroupGrants'), [{ group_key: 'sat 5pm', group: 'Sat 5pm', kind: 'access', target: A, expires_at: '2026-12-11', granted_at: '2026-12-01 12:00:00' }]);
    be.wait({ days: 4 }); eq(add(be, 'Sat 5pm', { phone: nour.phone }).inherited, [{ kind: 'access', target: A, expires_at: '2026-12-11' }]);
    eq(holds(be, nour.phone), { [A]: '2026-12-11' }); ok(canWatch(be, nour, A));
    be.wait({ days: 10 }); const late = be.student('Late'); eq(add(be, 'Sat 5pm', { phone: late.phone }).inherited, []); eq(holds(be, late.phone), {});
  });

  it('taking it back closes it for the members and for later joiners, but not for others', () => {
    const be = start(), [sara, omar, nour] = ['Sara', 'Omar', 'Nour'].map(n => be.student(n)); add(be, 'G', { phones: [sara.phone, omar.phone] });
    be.send('admin_group_grant_access', { group: 'G', scope: A }, be.owner); be.send('admin_group_grant_access', { group: 'G', scope: B }, be.owner); grant(be, nour.phone, A);
    has(be.send('admin_group_revoke_access', { group: 'G', scope: A }, be.owner), { ok: true, removed_students: 2, payments_revoked: [], group_rule_removed: true });
    eq([holds(be, sara.phone), holds(be, omar.phone), holds(be, nour.phone)], [{ [B]: '' }, { [B]: '' }, { [A]: '' }]);
    add(be, 'G', { phone: be.student('New').phone }); eq(be.rows('Entitlements').filter(r => r.scope === A).length, 1);
    has(be.send('admin_group_revoke_access', { group: 'G', scope: A }, be.owner), { ok: true, removed_students: 0, group_rule_removed: false });
  });

  it('a member who had paid has his payment marked revoked with the group', () => {
    const be = start(), sara = be.student('Sara'), id = payLesson(be, sara, A); approve(be, id); add(be, 'G', { phone: sara.phone });
    eq(be.send('admin_group_revoke_access', { group: 'G', scope: A }, be.owner).payments_revoked, [id]); eq(paymentRow(be, id).status, 'revoked');
  });

  it('an empty or unknown group, a bad lesson and other people are refused', () => {
    const be = start(), c = cast(be); add(be, 'G', { phone: c.sara.phone });
    ['admin_group_grant_access', 'admin_group_revoke_access'].forEach(a => {
      refusesAndSavesNothing(be, a, { group: 'Nowhere', scope: A }, be.owner); refusesAndSavesNothing(be, a, { group: 'G', scope: '' }, be.owner);
      notTheOwner(be, c).forEach(([who, p]) => refusesAndSavesNothing(be, a, { group: 'G', scope: A }, p, null, a + ' ' + who));
    });
    notTheOwner(be, c).forEach(([who, p]) => { refusesAndSavesNothing(be, 'admin_grant_access', { phone: c.sara.phone, scope: A }, p, null, who); refused(revoke(be, { phone: c.sara.phone, scope: A }, p || {}), null, who);
      if (who !== 'a teacher') ['admin_access_overview', 'admin_list_lesson_tags', 'admin_list_payments'].forEach(x => refusesAndSavesNothing(be, x, {}, p, null, who + ' ' + x)); });
  });
});

describe('many at once', () => {
  const bulk = (be, what, o) => be.send('p3_admin_bulk_' + what, Object.assign({ kind: 'lesson' }, o), be.owner);
  const setup = () => { const be = start(), p = ['Sara', 'Omar', 'Nour'].map(n => be.student(n)); be.send('admin_group_add', { group: 'G', phones: [p[0].phone, p[1].phone] }, be.owner); return { be, sara: p[0], omar: p[1], nour: p[2] }; };

  it('the preview says what would happen and saves nothing; doing it does exactly that', () => {
    const { be, sara, omar, nour } = setup(); grant(be, sara.phone, A);
    const ask = { lessons: [A, B, A], groups: ['g'], members: [sara.phone, '+2' + nour.phone, '123'], expires_at: '2026-12-31' };
    const { result, saved } = be.savedDuring(() => bulk(be, 'preview', ask)); eq(saved, false);
    has(result, { ok: true, mode: 'grant', kind: 'lesson', lessons: 2, students: 3, total: 6, would_apply: 5, would_create: 5, would_extend: 0, would_skip: 1, cap: 400 }); eq(result.failed.map(f => f.target), ['123']);
    has(bulk(be, 'grant', ask), { ok: true, applied: 5, created: 5, extended: 0, skipped: 1, group_rules: 2, students: 3, lessons: 2, groups: ['G'] });
    eq([holds(be, sara.phone), holds(be, omar.phone), holds(be, nour.phone)], [{ [A]: '', [B]: '2026-12-31' }, { [A]: '2026-12-31', [B]: '2026-12-31' }, { [A]: '2026-12-31', [B]: '2026-12-31' }]);
    eq([row(be, 'Entitlements', { phone: omar.phone })[0].source, row(be, 'Entitlements', { phone: nour.phone })[0].source], ['group:G', 'manual']);
    has(bulk(be, 'grant', ask), { applied: 0, skipped: 6 });
    has(bulk(be, 'preview', Object.assign({}, ask, { expires_at: '2027-01-31' })), { would_extend: 5, would_create: 0, would_skip: 1 });
    has(bulk(be, 'grant', Object.assign({}, ask, { expires_at: '2027-01-31' })), { applied: 5, extended: 5, created: 0, skipped: 1 });
    eq(be.rows('GroupGrants').map(r => [r.target, r.expires_at]), [[A, '2027-01-31'], [B, '2027-01-31']]);
  });

  it('taking back many removes them, marks payments, and tells what to give back', () => {
    const { be, sara, omar, nour } = setup(), id = payLesson(be, nour, A); approve(be, id); bulk(be, 'grant', { lessons: [A, B], groups: ['G'], days: 5 });
    has(bulk(be, 'preview', { mode: 'revoke', lessons: [A], groups: ['G'], members: [nour.phone] }), { mode: 'revoke', would_revoke: 3, would_apply: 3, would_skip: 0 });
    const r = bulk(be, 'revoke', { lessons: [A], groups: ['G'], members: [nour.phone] });
    has(r, { ok: true, applied: 3, skipped: 0, payments_revoked: [id], group_rules_removed: 1 });
    eq(r.revoked, [{ phone: sara.phone, lesson: A, expires_at: '2026-12-06' }, { phone: omar.phone, lesson: A, expires_at: '2026-12-06' }, { phone: nour.phone, lesson: A, expires_at: '' }]);
    eq(be.rows('Entitlements').map(x => x.scope), [B, B]); eq(be.rows('GroupGrants').map(x => x.target), [B]); eq(paymentRow(be, id).status, 'revoked');
  });

  it('works for quizzes too, apart from lessons', () => {
    const { be, sara, omar, nour } = setup(); be.send('admin_set_quiz_lock', { lesson: A, locked: true }, be.owner);
    const locked = p => be.send('get_quiz_state', { lesson: A }, p).locked;
    has(bulk(be, 'grant', { kind: 'quiz', lessons: [A], groups: ['G'], days: 2 }), { ok: true, kind: 'quiz', applied: 2, group_rules: 1 });
    eq(be.rows('QuizAccess').map(r => [r.phone, r.lesson, r.expires_at, r.source]), [[sara.phone, A, '2026-12-03', 'group:G'], [omar.phone, A, '2026-12-03', 'group:G']]);
    eq([be.rows('Entitlements'), locked(sara), locked(nour)], [[], false, true]);
    has(bulk(be, 'revoke', { kind: 'quiz', lessons: [A], groups: ['G'] }), { applied: 2, group_rules_removed: 1 }); eq([be.rows('QuizAccess'), locked(sara)], [[], true]);
  });

  it('a student with two rows for one quiz loses both, and nobody else loses anything', () => {
    const { be, sara, omar, nour } = setup(), give = (p, lesson) => ok(be.send('admin_grant_quiz_access', { phone: p.phone, lesson }, be.owner).ok);
    give(sara, A); give(omar, A); give(sara, B); give(omar, B); give(nour, A); eq(be.edit('QuizAccess', { phone: sara.phone, lesson: B }, { lesson: A }), 1);
    has(bulk(be, 'revoke', { kind: 'quiz', lessons: [A], members: [sara.phone] }), { ok: true, applied: 1 }); eq(be.rows('QuizAccess').map(r => [r.phone, r.lesson]), [[omar.phone, A], [omar.phone, B], [nour.phone, A]]);
  });

  it('nothing chosen, a wrong kind, a typo or too many is refused as a whole', () => {
    const { be, sara } = setup(), many = []; for (let i = 0; i < 201; i++) many.push(S1 + '/l' + i);
    [{ lessons: [], members: [sara.phone] }, { lessons: [A] }, { kind: 'video', lessons: [A], members: [sara.phone] }, { lessons: [A, '../x'], members: [sara.phone] }, { kind: 'quiz', lessons: ['*'], members: [sara.phone] }, { lessons: many, groups: ['G'] }, { lessons: [A], members: [sara.phone], days: 0 }]
      .forEach(o => refusesAndSavesNothing(be, 'p3_admin_bulk_grant', Object.assign({ kind: 'lesson' }, o), be.owner, null, JSON.stringify(o).slice(0, 80)));
    has(bulk(be, 'preview', { lessons: many.slice(0, 200), groups: ['G'] }), { ok: true, total: 400 });
    const r = bulk(be, 'grant', { lessons: [A], groups: ['Nowhere'], members: [sara.phone] }); has(r, { ok: true, applied: 1 }); eq(r.failed.map(f => f.target), ['Nowhere']);
  });

  it('is for the owner only', () => {
    const be = start(), c = cast(be);
    notTheOwner(be, c).forEach(([who, p]) => ['preview', 'grant', 'revoke'].forEach(x => refusesAndSavesNothing(be, 'p3_admin_bulk_' + x, { kind: 'lesson', lessons: [A], members: [c.sara.phone] }, p, null, who + ' ' + x)));
  });
});

describe('the log of access changes', () => {
  it('has one line for every change that worked, and none for refused ones', () => {
    const be = start(), sara = be.student('Sara'); be.send('admin_group_add', { group: 'G', phone: sara.phone }, be.owner);
    grant(be, sara.phone, A, { never: true }); revoke(be, { phone: sara.phone, scope: A }); refused(revoke(be, { phone: sara.phone, scope: A }));
    be.send('admin_group_grant_access', { group: 'G', scope: A }, be.owner); be.send('admin_group_revoke_access', { group: 'G', scope: A }, be.app);
    be.send('p3_admin_bulk_grant', { kind: 'lesson', lessons: [B], members: [sara.phone] }, be.owner); be.send('p3_admin_bulk_revoke', { kind: 'lesson', lessons: [B], members: [sara.phone] }, be.owner);
    const log = be.rows('AuditLog');
    eq(log.map(r => r.action), ['admin_grant_access', 'admin_revoke_access', 'admin_group_grant_access', 'admin_group_revoke_access', 'p3_admin_bulk_grant', 'p3_admin_bulk_revoke']);
    eq(log[0].at, '2026-12-01T12:00:00+02:00'); has(JSON.parse(log[0].after), { scope: A, never: true }); eq([log[2].target, log[3].who], ['G', 'token']);
  });
});

describe('rows changed by hand', () => {
  it('a student listed twice in a group gets one entry of access, not two', () => {
    const be = start(), sara = be.student('Sara'); be.send('admin_group_add', { group: 'G', phone: sara.phone }, be.owner);
    be.seed('Groups', be.columns('Groups'), [be.rows('Groups')[0]]);
    has(be.send('admin_group_grant_access', { group: 'G', scope: A, days: 10 }, be.owner), { ok: true });
    eq(be.rows('Entitlements').map(r => [r.phone, r.scope]), [[sara.phone, A]]);
  });

  it('a student listed twice in a group gets the days once, as the answer says', () => {
    const be = start(), sara = be.student('Sara'); be.send('admin_group_add', { group: 'G', phone: sara.phone }, be.owner);
    be.seed('Groups', be.columns('Groups'), [be.rows('Groups')[0]]);
    [['admin_group_grant_access', { scope: A }, 'Entitlements'], ['admin_group_grant_quiz_access', { lesson: A }, 'QuizAccess']].forEach(([action, what, tab]) => {
      const r = be.send(action, Object.assign({ group: 'G', days: 10 }, what), be.owner); has(r, { ok: true, count: 1, expires_at: be.today(10) }, action);
      eq(be.rows(tab).map(x => x.expires_at), [be.today(10)], tab);
    });
  });

  it('taking lessons back from many also takes access whose lesson was typed with capital letters', () => {
    const be = start(), sara = be.student('Sara'); lockedVideos(be, A); grant(be, sara.phone, A);
    eq(be.edit('Entitlements', { phone: sara.phone }, { scope: A.toUpperCase() }), 1); ok(canWatch(be, sara, A));
    has(be.send('p3_admin_bulk_revoke', { kind: 'lesson', lessons: [A], members: [sara.phone] }, be.owner), { ok: true, applied: 1 });
    eq([be.rows('Entitlements'), canWatch(be, sara, A)], [[], false]);
  });

  it('taking access back leaves a payment the owner marked as rejected as rejected', () => {
    const be = start(), sara = be.student('Sara'), id = payLesson(be, sara, A); approve(be, id); be.edit('Payments', { payment_id: id }, { status: 'rejected' });
    has(revoke(be, { phone: sara.phone, scope: A }), { ok: true, payments_revoked: [] });
    eq(paymentRow(be, id).status, 'rejected');
  });
});

describe('chapter and term of a lesson', () => {
  const set = (be, lesson, chapter, term, who) => be.send('admin_set_lesson_tags', { lesson, chapter, term }, who || be.owner);
  it('are saved, changed and cleared; the list follows', () => {
    const be = start();
    eq(set(be, A, 1, 1), { ok: true, lesson: A, chapter: 1, term: 1 }); has(set(be, B, '2', '1'), { ok: true, chapter: 2 }); set(be, C, 1, 2);
    eq(be.send('admin_list_lesson_tags', {}, be.owner).tags, [{ lesson: B, chapter: 2, term: 1 }, { lesson: A, chapter: 1, term: 1 }, { lesson: C, chapter: 1, term: 2 }]);
    be.wait({ hours: 1 }); set(be, A, 3, 2); eq(row(be, 'LessonTags', { lesson: A }).map(r => [Number(r.chapter), Number(r.term), r.updated_at]), [[3, 2, '2026-12-01 13:00:00']]);
    eq(set(be, A, '', ''), { ok: true, lesson: A, chapter: '', term: '' }); eq(row(be, 'LessonTags', { lesson: A }), []);
  });

  it('all lessons of a chapter are in one term, for each grade apart', () => {
    const be = start(); set(be, A, 1, 1);
    refusesAndSavesNothing(be, 'admin_set_lesson_tags', { lesson: B, chapter: 1, term: 2 }, be.owner, /same term/); has(set(be, C, 1, 2), { ok: true }); has(set(be, A, 1, 2), { ok: true }, 'the only lesson of the chapter may move');
  });

  it('only for programming lessons, with whole numbers, both or none, by the owner', () => {
    const be = start(), c = cast(be); set(be, A, 1, 1);
    [[SCI1 + '/x', 1, 1], ['english/x', 1, 1], ['', 1, 1], [B, 0, 1], [B, 1.5, 1], [B, 'one', 1], [B, 1, ''], [B, '', 1], [B, -1, 1]].forEach(([l, ch, t]) => refusesAndSavesNothing(be, 'admin_set_lesson_tags', { lesson: l, chapter: ch, term: t }, be.owner, null, [l, ch, t].join()));
    notTheOwner(be, c).forEach(([who, p]) => refusesAndSavesNothing(be, 'admin_set_lesson_tags', { lesson: B, chapter: 1, term: 1 }, p, null, who));
  });
});
finish();
