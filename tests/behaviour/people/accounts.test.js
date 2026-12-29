// Registering, the profile, the older password reset, and a student's own results.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { studentRow, refusesAndSavesNothing, row, cast, notTheOwner, lockedVideos, canWatch, getsInFirst, S1, TELEGRAM } = require('./_people');
const register = (be, o) => be.send('register_student', Object.assign({ phone: '01012345678', password_hash: be.password('secret-one'), display_name: 'منة الله', year: 'Senior 1', parent_phone: '01112345678' }, o));
const reset = (be, o) => be.send('reset_password', Object.assign({ phone: '01012345678', parent_phone: '01112345678', new_password_hash: be.password('new-one') }, o));

describe('registering', () => {
  it('saves the new student once, exactly as typed, and signs him in', () => {
    const be = start(), r = register(be);
    has(r, { ok: true, student_id: '01012345678', student_name: 'منة الله', year: 'Senior 1', parent_phone: '01112345678', is_admin: false, role: 'student' });
    eq(row(be, 'Students', { phone: '01012345678' }), [{ phone: '01012345678', password_hash: be.password('secret-one'), display_name: 'منة الله', created_at: '2026-12-01 12:00:00', session_token: r.session_token, is_admin: '', year: 'Senior 1', parent_phone: '01112345678' }]);
    has(be.send('check_session', { student_id: r.student_id, session_token: r.session_token }), { ok: true, valid: true, state: 'student' });
  });

  it('every way of writing the same mobile number is the same account', () => {
    ['+20 101 234 5678', '0020 1012345678', '201012345678', '1012345678', '٠١٠١٢٣٤٥٦٧٨', '010-1234-5678'].forEach(phone => {
      const be = start({ owner: false });
      has(register(be, { phone, parent_phone: '٠١١١٢٣٤٥٦٧٨' }), { ok: true, student_id: '01012345678', parent_phone: '01112345678' }, phone);
      eq(be.rows('Students').map(r => [r.phone, r.parent_phone]), [['01012345678', '01112345678']], phone);
      refusesAndSavesNothing(be, 'register_student', { phone: '01012345678', password_hash: be.password('x'), display_name: 'Someone else' }, null, /already exists/i, phone);
      has(be.send('login_student', { phone, password_hash: be.password('secret-one') }), { ok: true, student_id: '01012345678', role: 'student' }, phone);
    });
  });

  it('a name that looks like a number, a date or a formula stays a name', () => {
    ['123', '1/2', '=SUM(1)', '+20', 'TRUE', '2026-10-01'].forEach((display_name, i) => {
      const be = start({ owner: false }), phone = '0101234560' + i;
      has(register(be, { phone, display_name }), { ok: true, student_name: display_name });
      eq(studentRow(be, phone).display_name, display_name);
      has(be.send('login_student', { phone, password_hash: be.password('secret-one') }), { student_name: display_name });
    });
  });

  it('two people whose numbers end the same are two accounts', () => {
    const be = start(), lesson = S1 + '/loops', sara = be.student('Sara', { phone: '01000001234' }), omar = be.student('Omar', { phone: '01200001234' }); lockedVideos(be, lesson);
    eq([sara, omar].map(p => be.signIn(p).login.student_name), ['Sara', 'Omar']);
    refused(be.send('login_student', { phone: omar.phone, password_hash: be.password(sara.password) }), /incorrect/i);
    eq(be.send('check_student', { phone: '01100001234' }).known, false);
    const s = be.signIn(sara), o = be.signIn(omar); has(be.send('admin_grant_access', { phone: sara.phone, scope: lesson }, be.owner), { ok: true, name: 'Sara' });
    eq([canWatch(be, s, lesson), canWatch(be, o, lesson)], [true, false]);
  });

  it('two registrations of one number at the same moment make one account', () => {
    const be = start({ owner: false }), first = getsInFirst(be, () => register(be, { display_name: 'First tap' })), second = register(be, { display_name: 'Second tap' });
    has(first.answer, { ok: true }, 'the first'); refused(second, /already exists/i, 'the second');
    eq(be.rows('Students').map(r => [r.phone, r.display_name]), [['01012345678', 'First tap']]);
    has(be.send('check_session', { student_id: first.answer.student_id, session_token: first.answer.session_token }), { valid: true });
  });

  it('two different students registering at the same moment both get their account', () => {
    const be = start({ owner: false }), first = getsInFirst(be, () => register(be, { phone: '01012345670', display_name: 'Ali' })), second = register(be, { display_name: 'Mona' });
    has(first.answer, { ok: true }); has(second, { ok: true }); eq(be.rows('Students').map(r => [r.phone, r.display_name]), [['01012345670', 'Ali'], ['01012345678', 'Mona']]);
  });

  it('nobody can register himself as staff', () => {
    const be = start(), r = register(be, { is_admin: true, role: 'teacher', teacher_scope: 'math', assistant_of: '01099990000' });
    has(r, { ok: true, is_admin: false, role: 'student' });
    eq([studentRow(be, '01012345678').is_admin, studentRow(be, '01012345678').role || ''], ['', '']);
    refused(be.send('admin_get_all', { student_id: r.student_id, session_token: r.session_token }));
  });

  it('a missing phone or password is refused', () => {
    const be = start();
    refusesAndSavesNothing(be, 'register_student', { password_hash: 'x', display_name: 'No phone' });
    refusesAndSavesNothing(be, 'register_student', { phone: '01012345678', display_name: 'No password' });
    ['my phone', '+', '---'].forEach(phone => refusesAndSavesNothing(be, 'register_student', { phone, password_hash: 'x', display_name: 'No digits' }));
  });

  it('the owner hears about each new student on Telegram, with the name made safe', () => {
    const be = start({ props: TELEGRAM, owner: false });
    register(be, { display_name: 'Ali <b>& co' });
    const sent = be.telegram();
    eq(sent.map(m => [m.method, m.chat, m.token]), [['sendMessage', '111', 'main-bot']]);
    ok(sent[0].text.includes('Ali &lt;b&gt;&amp; co') && sent[0].text.includes('01012345678') && sent[0].text.includes('Senior 1'), sent[0].text);
    register(be);
    eq(be.telegram().length, 1, 'a refused second registration sends nothing');
  });

  it('works while Telegram is down', () => {
    const be = start({ props: TELEGRAM, owner: false }); be.telegramDown = true;
    has(register(be), { ok: true });
    eq(be.rows('Students').length, 1);
  });

  it('the page can ask whether a phone is known, and sees only the first name', () => {
    const be = start(); be.student('Sara Mahmoud Ali', { phone: '01000000002' });
    eq(be.send('check_student', { phone: '+201000000002' }), { ok: true, known: true, display_name: 'Sara' });
    eq(be.send('check_student', { phone: '01000000003' }), { ok: true, known: false, display_name: null });
    eq(be.send('check_student', { phone: '0000002' }), { ok: true, known: false, display_name: null }, 'the end of a number is not the number');
    refused(be.send('check_student', {}));
  });
});

describe('signing in', () => {
  it('gives back what the pages keep about the student', () => {
    const be = start(), sara = be.student('Sara', { year: 'Prep 3', parent_phone: '01100000009' });
    has(be.signIn(sara).login, { ok: true, student_id: sara.phone, student_name: 'Sara', year: 'Prep 3', parent_phone: '01100000009', is_admin: false, role: 'student' });
  });

  it('an unknown number, or a missing password, is refused', () => {
    const be = start(); be.student('Sara');
    refusesAndSavesNothing(be, 'login_student', { phone: '01055555555', password_hash: be.password('x') }, null, /register/i);
    refusesAndSavesNothing(be, 'login_student', { phone: '01055555555' });
  });

  it('nine mistakes and then the right password is fine, and the count starts again', () => {
    const be = start(), sara = be.student('Sara'), wrong = () => be.send('login_student', { phone: sara.phone, password_hash: be.password('nope') });
    for (let round = 0; round < 2; round++) { for (let i = 0; i < 9; i++) refused(wrong(), /incorrect/i); has(be.signIn(sara).login, { ok: true }); }
  });

  it('the pause after ten mistakes is for that account only, however the phone is typed', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }), omar = be.student('Omar');
    for (let i = 0; i < 10; i++) refused(be.send('login_student', { phone: i % 2 ? '+201000000002' : '01000000002', password_hash: be.password('no') }), /incorrect/i);
    refused(be.signIn(sara).login, /30 minutes/);
    be.wait({ minutes: 29 });
    refused(be.signIn(sara).login, /30 minutes/);
    has(be.signIn(omar).login, { ok: true });
  });

  it('the owner stays signed in on all his devices', () => {
    const be = start(), second = be.signIn(be.owner);
    has(second.login, { ok: true, is_admin: true, role: 'admin' });
    has(be.send('check_session', {}, be.owner), { valid: true, state: 'admin' });
    has(be.send('check_session', {}, second), { valid: true, state: 'admin' });
  });

  it('a staff password is not kept in the form the browser sends, and still works', () => {
    const be = start(), sent = be.password('owner-password');
    eq(studentRow(be, be.owner.phone).password_hash, sent, 'before the first staff sign-in');
    has(be.signIn(be.owner).login, { ok: true });
    const kept = studentRow(be, be.owner.phone).password_hash;
    ok(kept !== sent && !kept.includes(sent), 'the saved password changed form');
    has(be.signIn(be.owner).login, { ok: true });
    eq(studentRow(be, be.owner.phone).password_hash, kept, 'and is not rewritten each time');
    refused(be.send('login_student', { phone: be.owner.phone, password_hash: kept }), /incorrect/i, 'the saved text is not itself a password');
    refused(be.send('login_student', { phone: be.owner.phone, password_hash: be.password('wrong') }), /incorrect/i);
  });

  it('students and staff sign in with the same password before the secret is set, after it is set, and every time after that', () => {
    const be = start({ props: { PASSWORD_PEPPER: null } }), sara = be.student('Sara');
    const both = when => [sara, be.owner].forEach(p => { has(be.signIn(p).login, { ok: true, student_name: p.name }, p.name + ' ' + when); refused(be.send('login_student', { phone: p.phone, password_hash: be.password('wrong') }), /incorrect/i, p.name + ' ' + when); });
    both('before'); be.world.props.PASSWORD_PEPPER = 'set-later'; both('the first time after'); both('the second time after');
  });

  it('when the sheet holds two rows for one number, the first one stays the account', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); be.seed('Students', be.columns('Students'), [{ phone: '+201000000002', password_hash: be.password('other'), display_name: 'Second row' }]);
    has(be.signIn(sara).login, { ok: true, student_name: 'Sara' }); refused(be.send('login_student', { phone: sara.phone, password_hash: be.password('other') }), /incorrect/i);
    eq(be.send('check_student', { phone: sara.phone }).display_name, 'Sara');
  });

  it('an account that was never signed in cannot be opened with the word "null" as its session', () => {
    const be = start(); be.seed('Students', be.columns('Students'), [{ phone: '01000000002', password_hash: be.password('old'), display_name: 'Never signed in' }]);
    const stranger = { creds: { student_id: '01000000002', session_token: 'null' } };
    refusesAndSavesNothing(be, 'get_my_results', {}, stranger);
    refusesAndSavesNothing(be, 'update_profile', { year: 'Senior 1', parent_phone: '01112223334' }, stranger);
  });

  it('a session is checked without ever failing', () => {
    const be = start(), sara = be.student('Sara');
    eq(be.send('check_session', {}), { ok: true, valid: false, state: 'none' });
    eq(be.send('check_session', { student_id: sara.phone, session_token: 'x' }), { ok: true, valid: false, state: 'stale' });
    eq(be.send('check_session', { student_id: '01055555555', session_token: 'x' }), { ok: true, valid: false, state: 'none' });
  });
});

describe('the profile', () => {
  it('a student fills in his year and his parent number, and nothing else changes', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'), before = studentRow(be, sara.phone), other = studentRow(be, omar.phone);
    eq(be.send('update_profile', { year: 'Senior 1', parent_phone: '+20 111 222 3334', display_name: 'Hacker', is_admin: true }, sara), { ok: true, year: 'Senior 1', parent_phone: '01112223334' });
    eq(studentRow(be, sara.phone), Object.assign({}, before, { year: 'Senior 1', parent_phone: '01112223334' }));
    eq(studentRow(be, omar.phone), other);
  });

  it('the parent number of an older account, which had none, keeps its first 0', () => {
    const be = start(); be.seed('Students', be.columns('Students'), [{ phone: '01000000002', password_hash: be.password('old'), display_name: 'Older account' }]);
    const old = be.signIn({ phone: '01000000002', password: 'old' }); has(be.send('update_profile', { year: 'Senior 1', parent_phone: '01112223334' }, old), { ok: true });
    has(studentRow(be, '01000000002'), { year: 'Senior 1', parent_phone: '01112223334' });
  });

  it('needs both fields and a live session', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'), full = { year: 'Senior 1', parent_phone: '01112223334' };
    refusesAndSavesNothing(be, 'update_profile', { year: 'Senior 1' }, sara);
    refusesAndSavesNothing(be, 'update_profile', { parent_phone: '01112223334' }, sara);
    refusesAndSavesNothing(be, 'update_profile', full);
    refusesAndSavesNothing(be, 'update_profile', Object.assign({ student_id: omar.phone, session_token: sara.creds.session_token }, full));
    be.signIn(sara);
    refusesAndSavesNothing(be, 'update_profile', full, sara, /log in/i, 'the older device');
  });
});

describe('the older password reset, by parent number', () => {
  it('the right parent number sets a new password and signs the other devices out', () => {
    const be = start(), old = register(be), before = studentRow(be, '01012345678');
    const r = reset(be, { phone: '+201012345678', parent_phone: '1112345678' });
    has(r, { ok: true, student_id: '01012345678', student_name: 'منة الله', year: 'Senior 1', parent_phone: '01112345678', role: 'student' });
    eq(studentRow(be, '01012345678'), Object.assign({}, before, { password_hash: be.password('new-one'), session_token: r.session_token }));
    has(be.send('check_session', { student_id: old.student_id, session_token: old.session_token }), { valid: false });
    has(be.send('check_session', { student_id: r.student_id, session_token: r.session_token }), { valid: true });
    refused(be.send('login_student', { phone: '01012345678', password_hash: be.password('secret-one') }));
    has(be.send('login_student', { phone: '01012345678', password_hash: be.password('new-one') }), { ok: true });
  });

  it('it also ends the pause after ten wrong passwords', () => {
    const be = start(); register(be);
    for (let i = 0; i < 10; i++) be.send('login_student', { phone: '01012345678', password_hash: be.password('no') });
    has(reset(be), { ok: true });
    has(be.send('login_student', { phone: '01012345678', password_hash: be.password('new-one') }), { ok: true });
  });

  it('after five wrong parent numbers even the right one waits an hour', () => {
    const be = start(); register(be);
    for (let i = 0; i < 5; i++) refusesAndSavesNothing(be, 'reset_password', { phone: '01012345678', parent_phone: '0110000000' + i, new_password_hash: 'x' }, null, /don't match/);
    refused(reset(be), /hour/);
    be.wait({ minutes: 59 }); refused(reset(be), /hour/);
    be.wait({ minutes: 2 }); has(reset(be), { ok: true });
  });

  it('is refused with missing or short numbers, for an unknown phone, and when no parent number is saved', () => {
    const be = start(); register(be, { parent_phone: '' }); register(be, { phone: '01012345679', parent_phone: '01012345679' });
    refusesAndSavesNothing(be, 'reset_password', { phone: '01012345678', parent_phone: '01112345678', new_password_hash: 'x' }, null, /No parent number/);
    refusesAndSavesNothing(be, 'reset_password', { phone: '01012345679', parent_phone: '01012345679', new_password_hash: 'x' }, null, /No parent number/, "the student's own number is not a parent number");
    refusesAndSavesNothing(be, 'reset_password', { phone: '01055555555', parent_phone: '01112345678', new_password_hash: 'x' }, null, /don't match/);
    refusesAndSavesNothing(be, 'reset_password', { phone: '01012345678', parent_phone: '2345678', new_password_hash: 'x' }, null, /full parent/i);
    refusesAndSavesNothing(be, 'reset_password', { phone: '01012345678', parent_phone: '01112345678' });
  });

  it('never works for the owner, a teacher or an assistant', () => {
    const be = start(), c = cast(be);
    [be.owner, c.science, c.helper, c.assistant].forEach(p => refusesAndSavesNothing(be, 'reset_password', { phone: p.phone, parent_phone: p.parent, new_password_hash: 'x' }, null, /can't be reset/));
  });

  it('is closed once the support number is set, and open again when it is cleared', () => {
    const be = start(); register(be);
    has(be.send('admin_fu2_sr_set', { wa: '01211112222' }, be.owner), { ok: true });
    refusesAndSavesNothing(be, 'reset_password', { phone: '01012345678', parent_phone: '01112345678', new_password_hash: 'x' }, null, /Support/);
    has(be.send('admin_fu2_sr_set', { wa: '' }, be.owner), { ok: true });
    has(reset(be), { ok: true });
  });
});

describe('my results', () => {
  const quiz = (be, who, lesson, score) => { const r = be.send('upload_quiz_result', { subject: 'science', lesson, lesson_path: 'science/secondary/grade-1-secondary/' + lesson, quiz_title: 'Quiz ' + lesson, name: who.name, score, total: 10, start_time: '2026-12-01T09:0' + score + ':00Z', questions: [] }, who); ok(r.ok, JSON.stringify(r)); };
  const homework = (be, who, lesson, text) => { const r = be.send('upload_submission', { subject: 'science', lesson, name: who.name, submission_type: 'text', text }, who); ok(r.ok, JSON.stringify(r)); };

  it('a student sees his own quizzes and homework and nobody else\'s', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar');
    quiz(be, sara, 'chapter-1-lesson-1', 7); quiz(be, omar, 'chapter-1-lesson-1', 3); homework(be, sara, 'chapter-1-lesson-1', 'إجابتي'); homework(be, omar, 'chapter-1-lesson-2', 'mine');
    const r = be.send('get_my_results', {}, sara);
    eq(r.quiz_results.map(q => [q.student_id, q.lesson, q.score, q.total]), [[sara.phone, 'chapter-1-lesson-1', 7, 10]]);
    eq(r.submissions.map(s => [s.student_id, s.lesson, s.text]), [[sara.phone, 'chapter-1-lesson-1', 'إجابتي']]);
    eq(be.send('get_my_results', {}, be.student('Nobody yet')), { ok: true, quiz_results: [], submissions: [] });
  });

  it('needs a live session', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar');
    refused(be.send('get_my_results', {}));
    refused(be.send('get_my_results', { student_id: omar.phone, session_token: sara.creds.session_token }));
    be.signIn(sara); refused(be.send('get_my_results', {}, sara));
  });

  it('the owner sees everybody, without passwords or sessions', () => {
    const be = start(), sara = be.student('Sara', { year: 'Senior 1' }), omar = be.student('Omar');
    quiz(be, sara, 'chapter-1-lesson-1', 7); homework(be, omar, 'chapter-1-lesson-2', 'mine');
    const r = be.send('admin_get_all', {}, be.owner);
    has(r.students.find(s => s.phone === sara.phone), { display_name: 'Sara', created_at: '2026-12-01 12:00:00', year: 'Senior 1', parent_phone: sara.parent, status: '' });
    eq(r.students.length, 3);
    eq([r.quiz_results.map(q => q.student_id), r.submissions.map(s => s.student_id)], [[sara.phone], [omar.phone]]);
    const all = JSON.stringify(r);
    [sara, omar, be.owner].forEach(p => ok(!all.includes(p.creds.session_token) && !all.includes(be.password(p.password)), 'a session or a password was sent'));
  });

  it('a phone the sheet turned into a number is shown to the owner with its first 0', () => {
    const be = start(), omar = be.student('Omar'); quiz(be, omar, 'chapter-1-lesson-1', 7); homework(be, omar, 'chapter-1-lesson-1', 'mine');
    const again = (tab, change) => { be.seed(tab, be.columns(tab), [Object.assign({}, be.rows(tab).pop(), change)]); eq(typeof be.rows(tab).pop()[Object.keys(change)[0]], 'number', tab); };
    again('Students', { phone: 1000000002, parent_phone: 1100000009, display_name: 'Sara' }); ['QuizResults', 'Submissions'].forEach(t => again(t, { student_id: 1000000002 }));
    const r = be.send('admin_get_all', {}, be.owner), s = r.students.find(x => x.display_name === 'Sara');
    eq([s.phone, s.parent_phone, r.quiz_results[1].student_id, r.submissions[1].student_id], ['01000000002', '01100000009', '01000000002', '01000000002']);
  });

  it('the list of everybody is not for students, assistants or strangers', () => {
    const be = start(), c = cast(be);
    notTheOwner(be, c).filter(x => x[0] !== 'a teacher').forEach(([who, p]) => refused(be.send('admin_get_all', {}, p), null, who));
  });
});

describe('student status', () => {
  it('the owner marks a student archived, it shows in the list, and the student can still sign in', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }), omar = be.student('Omar');
    eq(be.send('admin_set_student_status', { target: '+201000000002', status: 'Archived' }, be.owner), { ok: true, status: 'archived' });
    eq([studentRow(be, sara.phone).status, studentRow(be, omar.phone).status], ['archived', '']);
    eq(be.send('admin_get_all', {}, be.owner).students.find(s => s.phone === sara.phone).status, 'archived');
    has(be.signIn(sara).login, { ok: true });
    has(be.send('admin_set_student_status', { target: sara.phone, status: '' }, be.owner), { ok: true, status: '' });
    eq(studentRow(be, sara.phone).status, '');
    eq(row(be, 'AuditLog', { action: 'admin_set_student_status' }).length, 2, 'both changes are in the log');
  });

  it('unknown words, unknown students and other people are refused', () => {
    const be = start(), c = cast(be);
    be.send('admin_set_student_status', { target: c.omar.phone, status: 'other' }, be.owner);
    refusesAndSavesNothing(be, 'admin_set_student_status', { target: c.sara.phone, status: 'banned' }, be.owner);
    refusesAndSavesNothing(be, 'admin_set_student_status', { target: '01055555555', status: 'archived' }, be.owner);
    notTheOwner(be, c).forEach(([who, p]) => refusesAndSavesNothing(be, 'admin_set_student_status', { target: c.omar.phone, status: 'archived' }, p, null, who));
  });
});
finish();
