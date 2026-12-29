// A teacher works inside his own subjects: he sees his own students, access, payments and groups, and nobody else's.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, MATH3, row, holds, paymentRow, refusesAndSavesNothing, cast, lockedVideos, canWatch, payLesson, paySub, decide, approve } = require('./_people');
const SCI = SCI1 + '/chapter-1-lesson-1', MATH = MATH3 + '/unit-1', PROG = S1 + '/loops';

/** Sara learns science, Omar math, Nour programming; each has access, a payment and a group. */
const school = () => {
  const be = start({ props: { PAY_INSTRUCTIONS_SCIENCE: 'x' } }), c = cast(be); c.nour = be.student('Nour');
  be.siteFiles = [SCI, MATH, PROG].reduce((a, d) => a.concat([d + '/index.html', d + '/quiz.html']), []);
  lockedVideos(be, SCI, MATH, PROG);
  const each = [[c.sara, SCI, 'Science group', c.science], [c.omar, MATH, 'Math group', c.math], [c.nour, PROG, 'Prog group', null]];
  each.forEach(([p, lesson, group, teacher]) => {
    ok(be.send('admin_grant_access', { phone: p.phone, scope: lesson, days: 5 }, be.owner).ok);
    ok(be.send('admin_grant_quiz_access', { phone: p.phone, lesson }, be.owner).ok);
    be.send('admin_set_quiz_lock', { lesson, locked: true }, be.owner); be.send('admin_set_lesson_lock', { lesson, locked: true }, be.owner);
    c['pay' + p.name] = payLesson(be, p, lesson + '-b');
    ok(be.send('admin_group_add', { group, phone: p.phone }, be.owner).ok);
    if (teacher) ok(be.send('p4_admin_set_group_owner', { group, owner_phone: teacher.phone }, be.owner).ok);
  });
  return { be, c };
};
const clean = (r, others, note) => { const t = JSON.stringify(r); others.forEach(x => ok(!t.includes(x), (note || '') + ' shows ' + x)); };

describe('what a teacher sees', () => {
  it('the access page holds only his subject, with the counts to match', () => {
    const { be, c } = school(), r = be.send('admin_access_overview', {}, c.science);
    eq(r.roster.map(x => [x.phone, x.name]), [[c.sara.phone, 'Sara']]);
    eq(r.access.map(a => [a.phone, a.scope, a.state, a.days_left]), [[c.sara.phone, SCI, 'active', 5]]);
    eq(r.payments.map(p => [p.payment_id, p.phone]), [[c.paySara, c.sara.phone]]);
    eq([r.groups.map(g => g.group), r.videos.map(v => v.lesson), r.quizzes.map(q => q.lesson), r.lesson_locks.map(l => l.lesson), r.quiz_access.map(q => q.lesson), r.all_lessons.map(l => l.lesson), r.tracks], [['Science group'], [SCI], [SCI], [SCI], [SCI], [SCI], ['science']]);
    has(r.counts, { pending: 1, active: 1, ending_soon: 1, videos_locked: 1, videos_open: 0, quizzes_locked: 1, lessons_locked: 1, groups: 1 });
    clean(r, [c.omar.phone, c.nour.phone, 'Omar', 'Nour', MATH, PROG, 'Math group', 'Prog group'], 'the access page');
  });

  it('the owner sees everything on the same page', () => {
    const { be, c } = school(), r = be.send('admin_access_overview', {}, be.owner);
    eq(r.access.map(a => a.phone).sort(), [c.sara.phone, c.omar.phone, c.nour.phone].sort());
    has(r.counts, { pending: 3, active: 3, ending_soon: 3, videos_locked: 3, quizzes_locked: 3, lessons_locked: 3, groups: 3 });
    eq([r.today, r.year_ends[S1], r.lessons_error], ['2026-12-01', '2027-08-01', '']);
    has(r.payments.find(p => p.payment_id === c.payNour), { name: 'Nour', status: 'pending', scope: PROG + '-b', reference: '01000000001', created_at: '2026-12-01 12:00:00', known_student: true });
  });

  it('students, payments and groups lists are cut the same way', () => {
    const { be, c } = school(), others = [c.omar.phone, c.nour.phone, 'Omar', 'Nour', 'Math group', 'Prog group'];
    const all = be.send('admin_get_all', {}, c.science); eq(all.students.map(s => s.phone), [c.sara.phone]); clean(all, others, 'students');
    const pays = be.send('admin_list_payments', { status: 'all' }, c.science); eq(pays.payments.map(p => p.payment_id), [c.paySara]); clean(pays, others, 'payments');
    const groups = be.send('admin_list_groups', {}, c.science); eq(groups.groups.map(g => [g.group, g.members.map(m => m.phone)]), [['Science group', [c.sara.phone]]]);
    eq(be.send('admin_list_payments', { status: 'all' }, c.math).payments.map(p => p.payment_id), [c.payOmar]);
  });

  /** What a lesson page sends after a quiz and a homework: the short folder name, the subject, and the full path. */
  const handsIn = (be, who, lesson, id) => {
    const same = { lesson: lesson.split('/').pop(), lesson_path: lesson, subject: lesson.split('/')[0] };
    ok(be.send('upload_quiz_result', Object.assign({ client_id: 'quiz-' + id, student_name: who.name, quiz_title: 'Quiz ' + id, score: 1, total: 1, answers: [], start_time: '2026-12-01T10:00:00Z', end_time: '2026-12-01T10:05:00Z' }, same), who).ok, 'quiz ' + id);
    ok(be.send('upload_submission', Object.assign({ client_id: 'work-' + id, student_name: who.name, submission_type: 'text', text: 'My answer' }, same), who).ok, 'homework ' + id);
  };

  it('the results page shows his students\' quizzes and homework in his subject, and nobody else\'s', () => {
    const { be, c } = school(), titles = r => r.quiz_results.map(q => q.quiz_title).sort();
    [SCI, MATH, PROG].forEach(lesson => be.send('admin_set_quiz_lock', { lesson, locked: false }, be.owner));
    handsIn(be, c.sara, SCI, 'sci'); handsIn(be, c.sara, PROG, 'sara-prog'); handsIn(be, c.omar, MATH, 'math');
    const mine = be.send('admin_get_all', {}, c.science);
    eq([titles(mine), mine.submissions.map(s => s.lesson_path)], [['Quiz sci'], [SCI]]);
    clean(mine, [c.omar.phone, PROG, MATH], 'the results page');
    eq(titles(be.send('admin_get_all', {}, c.math)), ['Quiz math']);
    eq(titles(be.send('admin_get_all', {}, be.owner)), ['Quiz math', 'Quiz sara-prog', 'Quiz sci']);
  });

  it('a student who only solved a quiz in his subject is one of his students', () => {
    const { be, c } = school(), mona = be.student('Mona'); be.send('admin_set_quiz_lock', { lesson: SCI, locked: false }, be.owner);
    handsIn(be, mona, SCI, 'mona');
    ok(be.send('admin_get_all', {}, c.science).students.some(s => s.phone === mona.phone));
    ok(!be.send('admin_get_all', {}, c.math).students.some(s => s.phone === mona.phone));
    const all = be.send('admin_get_all', {}, be.owner).attribution, at = Object.keys(all.students).find(k => mona.phone.endsWith(k));
    eq(all.students[at].subjects, ['science']);
  });

  it('a teacher with no students yet sees empty lists, not everybody', () => {
    const { be } = school(), eng = be.teacher('New English', 'english');
    eq(be.send('admin_get_all', {}, eng).students, []); eq(be.send('admin_list_payments', { status: 'all' }, eng).payments, []); eq(be.send('admin_list_groups', {}, eng).groups, []);
    const r = be.send('admin_access_overview', {}, eng); eq([r.roster, r.access, r.payments, r.groups, r.videos, r.quiz_access, r.all_lessons], [[], [], [], [], [], [], []]);
  });

  it('lesson tags are listed only for his subject', () => {
    const { be, c } = school(), prog = be.teacher('Programming teacher', 'programming');
    be.send('admin_set_lesson_tags', { lesson: PROG, chapter: 1, term: 1 }, be.owner);
    eq(be.send('admin_list_lesson_tags', {}, prog).tags, [{ lesson: PROG, chapter: 1, term: 1 }]);
    eq(be.send('admin_list_lesson_tags', {}, c.science).tags, []);
    refusesAndSavesNothing(be, 'admin_set_lesson_tags', { lesson: PROG, chapter: 2, term: 1 }, c.science);
    has(be.send('admin_set_lesson_tags', { lesson: PROG, chapter: 2, term: 1 }, prog), { ok: true });
  });
});

describe('what a teacher may change', () => {
  it('he gives access in his subject, to any phone, and learns only whether it is registered', () => {
    const { be, c } = school();
    eq(be.send('admin_grant_access', { phone: c.omar.phone, scope: SCI, never: true }, c.science), { ok: true, registered: true });
    eq(be.send('admin_grant_access', { phone: '01055555555', scope: SCI1 + '/*', days: 10 }, c.science), { ok: true, registered: false });
    eq([holds(be, c.omar.phone)[SCI], holds(be, '01055555555')], ['', { [SCI1 + '/*']: '2026-12-11' }]);
    ok(canWatch(be, c.omar, SCI));
  });

  it('never outside it, whatever the way', () => {
    const { be, c } = school();
    [PROG, MATH, '*', 'math/*', S1 + '#ch1', 'science/../math/x', ''].forEach(scope => refusesAndSavesNothing(be, 'admin_grant_access', { phone: c.sara.phone, scope }, c.science, null, 'grant ' + scope));
    refusesAndSavesNothing(be, 'admin_revoke_access', { phone: c.omar.phone, scope: MATH }, c.science);
    refusesAndSavesNothing(be, 'admin_revoke_access', { phone: c.nour.phone, scope: SCI }, c.science, null, 'a student who is not his');
    ['admin_group_grant_access', 'admin_group_revoke_access'].forEach(a => { refusesAndSavesNothing(be, a, { group: 'Math group', scope: SCI }, c.science, null, a + ' other group'); refusesAndSavesNothing(be, a, { group: 'Science group', scope: MATH }, c.science, null, a + ' other subject'); });
    ['p3_admin_bulk_preview', 'p3_admin_bulk_grant', 'p3_admin_bulk_revoke'].forEach(a => refusesAndSavesNothing(be, a, { kind: 'lesson', lessons: [SCI], members: [c.sara.phone] }, c.science, null, a));
  });

  it('he takes back access he may give, and his group gets and loses lessons', () => {
    const { be, c } = school();
    has(be.send('admin_revoke_access', { phone: c.sara.phone, scope: SCI }, c.science), { ok: true }); eq(holds(be, c.sara.phone), {});
    has(be.send('admin_group_grant_access', { group: 'science GROUP', scope: SCI1 + '/new' }, c.science), { ok: true, count: 1 }); eq(holds(be, c.sara.phone), { [SCI1 + '/new']: '' });
    has(be.send('admin_group_revoke_access', { group: 'Science group', scope: SCI1 + '/new' }, c.science), { ok: true, removed_students: 1 }); eq(holds(be, c.sara.phone), {});
  });

  it('he decides payments of his subject only, and cannot widen one into another subject', () => {
    const { be, c } = school();
    ['approve', 'reject', 'free'].forEach(d => refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: c.payOmar, decision: d }, c.science, null, d));
    ['*', MATH, S1 + '#ch1'].forEach(scope => refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: c.paySara, decision: 'approve', scope }, c.science, null, scope));
    refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: 'p00000000', decision: 'approve' }, c.science); refusesAndSavesNothing(be, 'admin_decide_payment', { decision: 'approve' }, c.science);
    has(decide(be, c.paySara, 'approve', { days: 30 }, c.science), { ok: true, status: 'approved' }); eq(holds(be, c.sara.phone)[SCI + '-b'], '2026-12-31');
    refusesAndSavesNothing(be, 'admin_revoke_access', { payment_id: c.paySara }, c.math);
    has(be.send('admin_revoke_access', { payment_id: c.paySara }, c.science), { ok: true }); eq(paymentRow(be, c.paySara).status, 'revoked');
  });

  it('a group he starts is his; somebody else\'s group is closed to him', () => {
    const { be, c } = school();
    eq(be.send('admin_group_add', { group: 'Adam new', phone: c.nour.phone }, c.science), { ok: true, registered: true });
    eq(row(be, 'GroupOwners', { group: 'Adam new' }).map(r => r.owner_id), [c.science.phone]);
    eq(row(be, 'Groups', { phone: c.nour.phone }).map(r => r.group), ['Prog group', 'Adam new'], 'she keeps her programming group');
    ['Math group', 'Prog group'].forEach(group => refusesAndSavesNothing(be, 'admin_group_add', { group, phone: c.sara.phone }, c.science, null, group));
    refusesAndSavesNothing(be, 'admin_group_add', { group: 'Adam new', phone: c.omar.phone }, c.math);
  });
});

describe('the desktop token of a teacher', () => {
  const mint = (be, name, scope) => ({ creds: { token: be.runJob('p4_mint_teacher_token', name, scope) } });
  it('opens his subject in the desktop app and nothing on the dashboard', () => {
    const { be, c } = school(), app = mint(be, 'Adam laptop', 'science');
    has(be.send('ping', {}, app), { ok: true, message: 'pong', kind: 'teacher', subjects: ['science'], name: 'Adam laptop' });
    has(be.send('admin_set_video', { lesson: SCI, slot: 'quiz', video_url: 'https://youtu.be/abcdefghijk' }, app), { ok: true });
    refusesAndSavesNothing(be, 'admin_set_video', { lesson: MATH, slot: 'quiz', video_url: 'https://youtu.be/abcdefghijk' }, app);
    ['admin_get_all', 'admin_access_overview', 'admin_list_payments', 'admin_list_groups', 'admin_package_list', 'teacher_revenue_report', 'p4_teacher_list_assistants', 'p4_admin_list_teachers'].forEach(a => refusesAndSavesNothing(be, a, {}, app, null, a));
    refusesAndSavesNothing(be, 'admin_grant_access', { phone: c.sara.phone, scope: SCI }, app); refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: c.paySara, decision: 'approve' }, app);
  });

  it('is shown once, listed by name only, and stops the moment it is revoked', () => {
    const be = start(), app = mint(be, 'Adam laptop', 'Science, math'), raw = app.creds.token;
    const list = be.send('p4_admin_list_teachers', {}, be.owner).tokens;
    eq(list, [{ name: 'Adam laptop', scope: 'science,math', created: '2026-12-01T12:00:00' }]);
    ok(!JSON.stringify(be.world.props).includes(raw), 'the token itself is not kept');
    let err = ''; try { be.runJob('p4_mint_teacher_token', 'ADAM laptop', 'math'); } catch (e) { err = e.message; } ok(/already exists/.test(err), 'two with one name');
    [['', 'math'], ['Name', ''], ['Name', '*'], ['Name', 'physics'], ['<b>', 'math']].forEach(a => { let bad = false; try { be.runJob('p4_mint_teacher_token', ...a); } catch (e) { bad = true; } ok(bad, a.join('|')); });
    eq(be.runJob('p4_revoke_teacher_token', 'adam LAPTOP'), 1);
    refused(be.send('ping', {}, app)); eq(be.send('p4_admin_list_teachers', {}, be.owner).tokens, []);
  });
});
finish();
