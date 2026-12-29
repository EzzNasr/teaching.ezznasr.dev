// A teacher corrects a student's name or phones, and a changed phone moves everything the student has.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, studentRow, row, holds, refusesAndSavesNothing, cast, lockedVideos, canWatch, protect, savesThenFails, TELEGRAM } = require('./_people');
const L1 = SCI1 + '/chapter-1-lesson-1';
const edit = (be, who, student, changes) => be.send('p4_teacher_update_student', { student, changes }, who);
/** Adam's student Sara (she has access to one of his lessons). */
const world = (props, phone) => { const be = start({ props }), c = cast(be); c.sara = be.student('Sara', { phone: phone || '01000000002', parent_phone: '01100000009' }); be.send('admin_grant_access', { phone: c.sara.phone, scope: L1 }, be.owner); return { be, c, sara: c.sara, adam: c.science }; };

describe('name and parent number', () => {
  it('a teacher corrects them for his own student; the row and the edit log say who did what', () => {
    const { be, sara, adam } = world(), before = studentRow(be, sara.phone);
    eq(edit(be, adam, '+201000000002', { name: '  Sara Mahmoud ', parent_phone: '+20 122 333 4445' }), { ok: true, student: { name: 'Sara Mahmoud', phone: '01000000002', parent_phone: '01223334445' } });
    eq(studentRow(be, sara.phone), Object.assign({}, before, { display_name: 'Sara Mahmoud', parent_phone: '01223334445' }));
    const base = { ts: '2026-12-01 12:00:00', actor_kind: 'teacher', actor_id: adam.phone, student_old: '01000000002', student_new: '01000000002' };
    const log = [Object.assign({}, base, { field: 'name', old_value: 'Sara', new_value: 'Sara Mahmoud' }), Object.assign({}, base, { field: 'parent_phone', old_value: '01100000009', new_value: '01223334445' })];
    eq(be.rows('StudentEditLog'), log);
    const seen = be.send('p4_admin_list_edit_log', {}, be.owner).rows.filter(r => r.source === 'edit');
    eq(seen.length, 2); has(seen.find(r => r.field === 'name'), Object.assign({ actor_name: 'Adam Science' }, log[0]));
    has(be.send('check_session', {}, sara), { valid: true });
  });

  it('the log is newest first and can be cut short', () => {
    const { be, sara, adam } = world();
    ['One', 'Two', 'Three'].forEach(name => { be.wait({ minutes: 1 }); has(edit(be, adam, sara.phone, { name }), { ok: true }); });
    eq(be.send('p4_admin_list_edit_log', { limit: 2 }, be.owner).rows.map(r => r.new_value), ['Three', 'Two']);
  });

  it('sending the same values again changes and logs nothing', () => {
    const { be, sara, adam } = world();
    edit(be, adam, sara.phone, { name: 'New name' });
    const { result, saved } = be.savedDuring(() => edit(be, adam, sara.phone, { name: 'New name', phone: '+201000000002', parent_phone: '1100000009' }));
    has(result, { ok: true }); eq(saved, false);
  });

  it('a name that looks like a number or a formula stays text', () => {
    const { be, sara, adam } = world();
    ['007', '=1+1', 'أحمد'].forEach(name => { has(edit(be, adam, sara.phone, { name }), { ok: true }); eq(studentRow(be, sara.phone).display_name, name); });
  });

  it('bad values are refused as a whole', () => {
    const { be, sara, adam } = world(); edit(be, adam, sara.phone, { name: 'Sara M' });
    [undefined, {}, [], 'name', { name: '' }, { name: 'x' }, { name: 'x'.repeat(81) }, { name: 5 }, { parent_phone: '123' }, { parent_phone: '0223456789' }, { phone: 'abc' }, { year: 'Senior 1' }, { is_admin: true },
      { name: 'Good name', role: 'teacher' }, { name: 'Good name', parent_phone: '123' }].forEach(changes => refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes }, adam, null, JSON.stringify(changes)));
  });

  it('only the teacher of that student may, and staff cannot be edited', () => {
    const { be, c, sara, adam } = world(), changes = { name: 'Changed' };
    edit(be, adam, sara.phone, { name: 'Sara M' });
    [undefined, sara, c.omar, c.math, c.helper, c.assistant, be.owner, be.app].forEach(p => refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes }, p, null, p && p.name));
    [c.helper, c.assistant, c.math].forEach(p => { be.send('admin_grant_access', { phone: p.phone, scope: L1 }, be.owner); be.send('admin_group_add', { group: 'Adam group', phone: p.phone }, be.owner); }); be.send('p4_admin_set_group_owner', { group: 'Adam group', owner_phone: adam.phone }, be.owner);
    [c.omar.phone, '01055555555', '', c.assistant.phone, c.helper.phone, c.math.phone, be.owner.phone, adam.phone].forEach(student => refusesAndSavesNothing(be, 'p4_teacher_update_student', { student, changes }, adam, /not authorized/i, student));
  });
});

describe('changing the phone number', () => {
  const TABS = { Entitlements: 'phone', Payments: 'phone', QuizAccess: 'phone', Groups: 'phone', Attendance: 'phone', WatchProgress: 'phone', ParentNotifications: 'student', MonthlyReviews: 'student', QuizResults: 'student_id', Submissions: 'student_id', WrittenAnswers: 'student_id', Students: 'phone' };
  const full = (be, c, sara) => {
    [sara, c.omar].forEach((p, i) => {
      be.send('admin_grant_access', { phone: p.phone, scope: L1 }, be.owner);
      be.send('admin_grant_quiz_access', { phone: p.phone, lesson: L1 }, be.owner);
      be.send('request_access', { lesson: SCI1 + '/chapter-2-lesson-1', reference: '01000000003', txn_id: '02657332338' + i }, p);
      be.send('admin_group_add', { group: 'Sat', phone: p.phone }, be.owner);
      be.send('upload_quiz_result', { subject: 'science', lesson: 'chapter-1-lesson-1', quiz_title: 'Q', name: p.name, score: 5, total: 10, start_time: '2026-12-01T09:00:00Z', questions: [] }, p);
      be.send('upload_submission', { subject: 'science', lesson: 'chapter-1-lesson-1', name: p.name, submission_type: 'text', text: 'work' }, p);
      be.seed('Attendance', ['lesson', 'phone', 'mode', 'marked_at'], [{ lesson: L1, phone: p.phone, mode: 'center', marked_at: '2026-11-30 10:00:00' }]);
      be.seed('WatchProgress', ['phone', 'lesson', 'pct', 'duration_s', 'first_at', 'updated_at'], [{ phone: p.phone, lesson: L1, pct: 80, duration_s: 600, first_at: '2026-11-30 10:00:00', updated_at: '2026-11-30 10:00:00' }]);
      be.seed('ParentNotifications', ['student', 'kind', 'ref', 'sent_at', 'by', 'note'], [{ student: p.phone, kind: 'watch', ref: L1, sent_at: '2026-11-30 10:00:00', by: 'x', note: '' }]);
      be.seed('MonthlyReviews', ['student', 'month', 'status', 'sent_at', 'note'], [{ student: p.phone, month: '2026-11', status: 'sent', sent_at: '2026-11-30 10:00:00', note: '' }]);
      be.seed('WrittenAnswers', ['submission_id', 'student_id', 'lesson', 'question_id'], [{ submission_id: 's' + i, student_id: p.phone, lesson: L1, question_id: 'q1' }], 'DATA');
    });
  };
  const phones = be => { const o = {}; Object.keys(TABS).forEach(t => { o[t] = be.rows(t).map(r => r[TABS[t]]); }); return o; };

  it('is off until the owner turns it on; the other fields still work', () => {
    [{}, { P4_TEACHER_PHONE_EDIT: '0' }].forEach(props => {
      const { be, sara, adam } = world(props); edit(be, adam, sara.phone, { name: 'Sara M' });
      refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes: { phone: '01200000001', name: 'Both' } }, adam);
    });
  });

  it('moves everything the student has, touches nobody else, and she signs in with the new number', () => {
    const { be, c, sara, adam } = world({ P4_TEACHER_PHONE_EDIT: '1' }); full(be, c, sara); lockedVideos(be, L1);
    const before = phones(be); Object.keys(TABS).forEach(t => ok(before[t].includes(sara.phone) && before[t].includes(c.omar.phone), 'the test should have rows in ' + t));
    const rest = JSON.stringify(Object.keys(TABS).map(t => be.rows(t).map(r => Object.assign({}, r, { [TABS[t]]: '' }))));
    eq(edit(be, adam, sara.phone, { phone: '+20 120 000 0001' }).student, { name: 'Sara', phone: '01200000001', parent_phone: '01100000009' });
    const want = {}; Object.keys(before).forEach(t => { want[t] = before[t].map(p => (p === sara.phone ? '01200000001' : p)); });
    eq(phones(be), want);
    eq(JSON.stringify(Object.keys(TABS).map(t => be.rows(t).map(r => Object.assign({}, r, { [TABS[t]]: '' })))), rest, 'only the phone changed');
    eq(be.rows('StudentEditLog').slice(-1).map(r => [r.field, r.student_old, r.student_new, r.old_value, r.new_value]), [['phone', '01000000002', '01200000001', '01000000002', '01200000001']]);
    refused(be.signIn(sara).login);
    const now = be.signIn(Object.assign({}, sara, { phone: '01200000001' }));
    has(now.login, { ok: true, student_id: '01200000001' });
    ok(canWatch(be, now, L1), 'her access came with her'); eq(be.send('get_my_results', {}, now).quiz_results.length, 1);
  });

  it('the owner is told on Telegram', () => {
    const { be, sara, adam } = world(Object.assign({ P4_TEACHER_PHONE_EDIT: '1' }, TELEGRAM)), n = be.telegram().length;
    edit(be, adam, sara.phone, { phone: '01200000001' });
    const m = be.telegram().slice(n); eq(m.map(x => x.chat), ['111']); ok(['Adam Science', 'Sara', '01000000002', '01200000001'].every(x => m[0].text.includes(x)), m[0].text);
  });

  it('a number that belongs to somebody else is refused, without saying so', () => {
    const { be, c, sara, adam } = world({ P4_TEACHER_PHONE_EDIT: '1' }); edit(be, adam, sara.phone, { name: 'Sara M' });
    [c.omar.phone, be.owner.phone].forEach(phone => { const r = refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes: { phone } }, adam); ok(!/exist|already|taken/i.test(r.error), r.error); });
  });

  it('one damaged tab stops the whole change before it starts', () => {
    const { be, c, sara, adam } = world({ P4_TEACHER_PHONE_EDIT: '1' });
    be.seed('Attendance', ['lesson', 'telephone'], [{ lesson: L1, telephone: sara.phone }]); full(be, c, sara); edit(be, adam, sara.phone, { name: 'Sara M' });
    refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes: { phone: '01200000001' } }, adam);
    has(be.signIn(sara).login, { ok: true });
  });

  it('is all or nothing: when Google saves a tab and still reports an error, that tab goes back too', () => {
    const { be, c, sara, adam } = world({ P4_TEACHER_PHONE_EDIT: '1' }); full(be, c, sara); edit(be, adam, sara.phone, { name: 'Sara M' });
    const before = phones(be);
    Object.keys(TABS).forEach(tab => {
      const lift = savesThenFails(be, tab); refused(edit(be, adam, sara.phone, { phone: '01200000001', name: 'New name' }), null, tab); lift();
      eq(phones(be), before, tab + ' failed');
    });
    eq(studentRow(be, sara.phone).display_name, 'Sara M'); has(be.signIn(sara).login, { ok: true });
  });

  it('is all or nothing: when Google refuses to write one of the tabs half-way, everything goes back', () => {
    const { be, c, sara, adam } = world({ P4_TEACHER_PHONE_EDIT: '1' }); full(be, c, sara); lockedVideos(be, L1); edit(be, adam, sara.phone, { name: 'Sara M' });
    Object.keys(TABS).forEach(tab => {
      const lift = protect(be, tab); refusesAndSavesNothing(be, 'p4_teacher_update_student', { student: sara.phone, changes: { phone: '01200000001', name: 'New name' } }, adam, null, tab + ' is protected'); lift();
    });
    refused(be.signIn(Object.assign({}, sara, { phone: '01200000001' })).login); const now = be.signIn(sara); has(now.login, { ok: true, student_name: 'Sara M' }); ok(canWatch(be, now, L1)); eq(be.send('get_my_results', {}, now).quiz_results.length, 1);
    has(edit(be, adam, sara.phone, { phone: '01200000001' }), { ok: true }, 'and it works once the tabs can be written');
  });
});
finish();
