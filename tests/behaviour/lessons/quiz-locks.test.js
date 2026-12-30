// Opening and closing a quiz: for everyone, for one student, for a group.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quiz, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS } = require('./_lessons');

const lock = (be, locked, lesson = L.prog, who) => has(be.send('admin_set_quiz_lock', { lesson, locked }, who || be.owner), { ok: true, locked });
const open = (be, phone, o = {}) => be.send('admin_grant_quiz_access', Object.assign({ phone, lesson: L.prog }, o), be.owner);
const get = (be, who, lesson = L.prog) => be.send('get_quiz', { lesson }, who);
const isClosed = r => { has(r, { ok: true, locked: true }); ok(!r.quiz && !/primes|Bonus one|Cairo/.test(JSON.stringify(r)), 'a closed quiz gave away its questions: ' + JSON.stringify(r)); };
const isOpen = r => { has(r, { ok: true, locked: false }); eq(r.quiz.questions.length, 5); };
const locked = () => { const be = start(); putQuiz(be, L.prog, quiz()); lock(be, true); return be; };
const finished = (o = {}) => Object.assign({ client_id: 'attempt-0001', subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Algorithms quiz',
  start_time: '2026-12-01T09:50:00Z', end_time: '2026-12-01T10:00:00Z', score: 3, total: 5, questions: [] }, o);

describe('locking a quiz', () => {
  it('a quiz nobody locked is open', () => {
    const be = start(); putQuiz(be, L.prog, quiz());
    isOpen(quietly(be, () => get(be, null))); eq(be.send('get_quiz_state', { lesson: L.prog }), { ok: true, lesson: L.prog, locked: false, locked_globally: false });
  });

  it('a locked quiz gives nobody its questions, and one row remembers the lock', () => {
    const be = locked(), sara = be.student('Sara');
    [null, sara].forEach(w => isClosed(quietly(be, () => get(be, w))));
    has(be.send('get_quiz_state', { lesson: L.prog }), { locked: true, locked_globally: true });
    eq(be.columns('Quizzes'), ['lesson', 'locked', 'updated_at']);
    eq(be.rows('Quizzes'), [{ lesson: L.prog, locked: true, updated_at: '2026-12-01 12:00:00' }]);
    be.wait({ minutes: 1 }); lock(be, false); isOpen(get(be, null));
    eq(be.rows('Quizzes'), [{ lesson: L.prog, locked: false, updated_at: '2026-12-01 12:01:00' }]);
  });

  it('a page left open from before the lock cannot hand the quiz in', () => {
    const be = start(), sara = be.student('Sara'); putQuiz(be, L.prog, quiz()); isOpen(get(be, sara)); lock(be, true);
    const r = refusedQuietly(be, () => be.send('upload_quiz_result', finished(), sara), /locked/); ok(!r.retryable, 'sending it again would not help');
  });

  it('the same folder name in another grade, and the lesson lock, are separate', () => {
    const be = start(); [L.sciPrep, L.sciSec].forEach(l => putQuiz(be, l, quiz({ subject: 'science', lesson: last(l) })));
    lock(be, true, L.sciPrep); isClosed(get(be, null, L.sciPrep)); isOpen(get(be, null, L.sciSec));
    be.send('admin_set_lesson_lock', { lesson: L.sciSec, locked: true }, be.owner); isOpen(get(be, null, L.sciSec));
    be.send('admin_set_lesson_lock', { lesson: L.sciPrep, locked: false }, be.owner); isClosed(get(be, null, L.sciPrep));
  });

  it('a damaged lock tab closes the quiz instead of opening it', () => {
    const be = start(); putQuiz(be, L.prog, quiz()); be.seed('Quizzes', ['lesson', 'updated_at'], [{ lesson: L.prog }]); isClosed(get(be, null));
  });

  it('a lock emptied by hand keeps the quiz closed', () => {
    const be = locked(); lock(be, false); be.edit('Quizzes', { lesson: L.prog }, { locked: '' }); be.wait({ seconds: 31 }); isClosed(get(be, null));
  });

  it('must be told locked or not, and for which lesson', () => {
    const be = start(); refusedQuietly(be, () => be.send('admin_set_quiz_lock', { lesson: L.prog }, be.owner), /locked/);
    refusedQuietly(be, () => be.send('admin_set_quiz_lock', { locked: true }, be.owner), /lesson/i); refusedQuietly(be, () => be.send('get_quiz_state', {}), /lesson/i);
  });

  it('is for the owner and the teacher of that subject only', () => {
    const be = start(), p = cast(be, 'math');
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_set_quiz_lock', { lesson: L.math, locked: true });
    lock(be, true, L.math, p.teacher); lock(be, false, L.math, be.app);
    turnedAway(be, p, ['teacher'], 'admin_set_quiz_lock', { lesson: L.prog, locked: false });
  });
});

describe('opening a locked quiz for one student', () => {
  it('opens it for her, for that lesson, and for nobody else', () => {
    const be = locked(), sara = be.student('Sara', { phone: '01000000002' }), mona = be.student('Mona'); putQuiz(be, L.prog2, quiz()); lock(be, true, L.prog2);
    has(open(be, '01000000002', { never: true }), { ok: true, phone: '01000000002', lesson: L.prog, expires_at: '', extended: false, known_student: true, name: 'Sara' });
    eq(be.columns('QuizAccess'), ['phone', 'lesson', 'expires_at', 'granted_at', 'source']);
    eq(be.rows('QuizAccess'), [{ phone: '01000000002', lesson: L.prog, expires_at: '', granted_at: '2026-12-01 12:00:00', source: 'manual' }]);
    isOpen(get(be, sara)); isClosed(get(be, mona)); isClosed(get(be, null)); isClosed(get(be, sara, L.prog2));
    has(be.send('get_quiz_state', { lesson: L.prog }, sara), { locked: false, locked_globally: true });
    has(be.send('upload_quiz_result', finished(), sara), { ok: true }); refusedQuietly(be, () => be.send('upload_quiz_result', finished({ client_id: 'attempt-0002' }), mona), /locked/);
  });

  it('works however the phone is typed', () => {
    ['+20 100 000 0002', '00201000000002', '٠١٠٠٠٠٠٠٠٠٢', '1000000002'].forEach(typed => {
      const be = locked(), sara = be.student('Sara', { phone: '01000000002' });
      eq(open(be, typed, { never: true }).phone, '01000000002', typed); isOpen(get(be, sara)); eq(be.rows('QuizAccess')[0].phone, '01000000002');
    });
  });

  it('ends after its last day in Cairo', () => {
    const be = locked(), sara = be.student('Sara'); has(open(be, sara.phone, { expires_at: '2026-12-03' }), { expires_at: '2026-12-03' });
    be.setNow('2026-12-03T21:59:00Z'); isOpen(get(be, sara));
    be.setNow('2026-12-03T22:01:00Z'); isClosed(get(be, sara)); refusedQuietly(be, () => be.send('upload_quiz_result', finished(), sara), /locked/);
  });

  it('more days are added to what is left, and access is never made shorter', () => {
    const be = locked(), sara = be.student('Sara');
    has(open(be, sara.phone, { days: 3 }), { expires_at: '2026-12-04', extended: false });
    has(open(be, sara.phone, { days: 3 }), { expires_at: '2026-12-07', extended: true });
    has(open(be, sara.phone, { expires_at: '2026-12-02' }), { expires_at: '2026-12-07' });
    be.setNow('2026-12-20T10:00:00Z'); has(open(be, sara.phone, { days: 1 }), { expires_at: '2026-12-21' }, 'after it ended, days count from today');
    has(open(be, sara.phone, { never: true }), { expires_at: '' }); has(open(be, sara.phone, { days: 1 }), { expires_at: '' }); eq(be.rows('QuizAccess').length, 1);
  });

  it('uses the owner\'s usual number of days when none is given', () => {
    const be = start({ props: { DEFAULT_ACCESS_DAYS: '7' } }), sara = be.student('Sara');
    has(open(be, sara.phone), { expires_at: '2026-12-08' }); has(open(be, be.student('Mona').phone, { never: true }), { expires_at: '' });
  });

  it('refuses a short phone, an impossible date and a wrong number of days', () => {
    const be = locked(), sara = be.student('Sara');
    refusedQuietly(be, () => open(be, '0100', { never: true }), /phone/); ['2026-02-30', '3/12/2026'].forEach(d => refusedQuietly(be, () => open(be, sara.phone, { expires_at: d }), /[Dd]ates/));
    [0, -1, 1.5, 4000, 'x'].forEach(d => refusedQuietly(be, () => open(be, sara.phone, { days: d }), /days/));
  });

  it('taking it back closes the quiz at once, and there must be something to take back', () => {
    const be = locked(), sara = be.student('Sara'), mona = be.student('Mona'), revoke = p => be.send('admin_revoke_quiz_access', { phone: p, lesson: L.prog }, be.owner);
    refusedQuietly(be, () => revoke(sara.phone), /No matching/);
    open(be, sara.phone, { never: true }); open(be, mona.phone, { never: true });
    has(revoke('+2' + sara.phone), { ok: true, removed: 1 }); isClosed(get(be, sara)); isOpen(get(be, mona)); refusedQuietly(be, () => revoke(sara.phone), /No matching/);
  });

  it('taking it back removes every row the student has for this quiz, and nobody else\'s', () => {
    const be = locked(), [sara, mona, ali, nour] = ['Sara', 'Mona', 'Ali', 'Nour'].map(n => be.student(n)), row = (who, lesson = L.prog) => ({ phone: who.phone, lesson, expires_at: '', granted_at: '2026-11-01 12:00:00', source: 'manual' });
    be.seed('QuizAccess', ['phone', 'lesson', 'expires_at', 'granted_at', 'source'], [row(sara), row(mona), row(sara), row(ali), row(sara, L.prog2), row(sara), row(nour), row(mona, L.prog2)]);
    has(be.send('admin_revoke_quiz_access', { phone: sara.phone, lesson: L.prog }, be.owner), { ok: true, removed: 3 });
    eq(be.rows('QuizAccess').map(r => [r.phone, r.lesson]), [[mona.phone, L.prog], [ali.phone, L.prog], [sara.phone, L.prog2], [nour.phone, L.prog], [mona.phone, L.prog2]]);
    isClosed(get(be, sara)); [mona, ali, nour].forEach(w => isOpen(get(be, w)));
  });

  it('is for the owner and the teacher of that subject only, who is not told whose number it is', () => {
    const be = start(), p = cast(be, 'math'), data = { phone: p.student.phone, lesson: L.math, never: true };
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_grant_quiz_access', data);
    turnedAway(be, p, ['teacher'], 'admin_grant_quiz_access', Object.assign({}, data, { lesson: L.prog }));
    const r = be.send('admin_grant_quiz_access', data, p.teacher); eq(r, { ok: true, registered: true }); eq(be.rows('QuizAccess').length, 1);
    turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), 'admin_revoke_quiz_access', data);
    has(be.send('admin_revoke_quiz_access', data, p.teacher), { ok: true, removed: 1 });
  });

  it('a teacher cannot take back access of a student who is not his', () => {
    const be = start(), p = cast(be, 'math'); open(be, p.student.phone, { never: true });
    turnedAway(be, p, ['teacher'], 'admin_revoke_quiz_access', { phone: p.student.phone, lesson: L.math });
    turnedAway(be, p, ['teacher'], 'admin_revoke_quiz_access', { phone: p.student.phone, lesson: L.prog });
  });
});

describe('loading a locked quiz that is open for some students only', () => {
  // The same rule however the student got it: on her own, or through her group.
  const ways = {
    'opened for her': (be, sara) => has(open(be, sara.phone, { never: true }), { ok: true }),
    'opened for her group': (be, sara) => { has(be.send('admin_group_add', { group: 'Grade 2', phones: [sara.phone] }, be.owner), { ok: true }); has(be.send('admin_group_grant_quiz_access', { group: 'Grade 2', lesson: L.prog, never: true }, be.owner), { ok: true, count: 1 }); },
  };
  const each = fn => Object.keys(ways).forEach(way => { const be = locked(), sara = be.student('Sara', { phone: '01000000002' }), mona = be.student('Mona'); ways[way](be, sara); fn(be, sara, mona, way); });
  const as = (student_id, session_token) => ({ creds: { student_id, session_token } });

  it('her own live sign-in loads it', () => each((be, sara) => isOpen(quietly(be, () => get(be, sara)))));

  it('her phone number alone does not, however it is typed', () => each((be, sara) => {
    ['01000000002', '+201000000002', '1000000002', 1000000002].forEach(phone => [undefined, '', null].forEach(token => isClosed(quietly(be, () => get(be, as(phone, token))))));
  }));

  it('a wrong sign-in, or her number with another student\'s sign-in, does not', () => each((be, sara, mona) => {
    ['made-up', sara.creds.session_token.slice(0, -1), sara.creds.session_token + 'x', mona.creds.session_token, be.owner.creds.session_token].forEach(token => isClosed(quietly(be, () => get(be, as(sara.phone, token)), String(token))));
    isClosed(get(be, as('', sara.creds.session_token))); isClosed(get(be, as(undefined, sara.creds.session_token)));
    [true, [], {}].forEach(token => refused(get(be, as(sara.phone, token))));   // a session is always text
  }));

  it('another student\'s own sign-in does not, not even with a word about her', () => each((be, sara, mona) => {
    isClosed(get(be, mona)); isClosed(get(be, as(mona.phone, sara.creds.session_token)));
  }));

  it('a sign-in replaced by a newer one gets no questions and is told why; the newer one loads it', () => each((be, sara) => {
    const now = be.signIn(sara), r = quietly(be, () => get(be, sara)); isClosed(r); has(r, { session_replaced: true }); isOpen(get(be, now));
    ok(!get(be, null).session_replaced, 'a visitor was never signed in');
  }));

  it('the same holds when the page names the lesson by its short name and its full address', () => each((be, sara) => {
    const ask = who => be.send('get_quiz', { lesson: last(L.prog), lesson_path: L.prog }, who); isClosed(ask(as(sara.phone))); isOpen(ask(sara));
  }));

  it('a quiz that is not locked loads as before for everyone: a visitor, a phone alone, an old or wrong sign-in', () => each((be, sara, mona) => {
    lock(be, false); const now = be.signIn(sara);
    [null, as(sara.phone), sara, as(sara.phone, 'made-up'), as(sara.phone, mona.creds.session_token), mona, now].forEach(who => { const r = quietly(be, () => get(be, who)); isOpen(r); ok(!('need' in r) && !r.session_replaced, JSON.stringify(r)); });
  }));
});

describe('opening a locked quiz for a group', () => {
  const group = (be, ...people) => has(be.send('admin_group_add', { group: 'Grade 2', phones: people.map(p => p.phone) }, be.owner), { ok: true });
  const all = (be, o, action = 'grant') => be.send('admin_group_' + action + '_quiz_access', Object.assign({ group: 'grade  2', lesson: L.prog }, o), be.owner);

  it('opens it for every member, and for a student who joins later until the same day', () => {
    const be = locked(), sara = be.student('Sara'), mona = be.student('Mona'), late = be.student('Late'), other = be.student('Other'); group(be, sara, mona);
    const r = all(be, { expires_at: '2026-12-10' }); has(r, { ok: true, group: 'Grade 2', lesson: L.prog, expires_at: '2026-12-10', count: 2 }); eq(r.granted.map(g => g.name), ['Sara', 'Mona']);
    eq(be.rows('QuizAccess').map(x => [x.phone, x.expires_at, x.source]), [[sara.phone, '2026-12-10', 'group:Grade 2'], [mona.phone, '2026-12-10', 'group:Grade 2']]);
    eq(be.rows('GroupGrants'), [{ group_key: 'grade 2', group: 'Grade 2', kind: 'quiz', target: L.prog, expires_at: '2026-12-10', granted_at: '2026-12-01 12:00:00' }]);
    be.wait({ days: 3 }); isClosed(get(be, late)); group(be, late); isOpen(get(be, late)); isClosed(get(be, other));
    eq(be.rows('QuizAccess').find(x => x.phone === late.phone).expires_at, '2026-12-10');
  });

  it('a student who joins after it ended gets nothing', () => {
    const be = locked(), sara = be.student('Sara'), late = be.student('Late'); group(be, sara); all(be, { expires_at: '2026-12-02' }); be.wait({ days: 5 }); group(be, late);
    isClosed(get(be, late)); eq(be.rows('QuizAccess').length, 1);
  });

  it('taking it back closes it for the members and for whoever joins later, and skips a member who had none', () => {
    const be = locked(), sara = be.student('Sara'), mona = be.student('Mona'), solo = be.student('Solo'), late = be.student('Late'); group(be, sara, mona); open(be, solo.phone, { never: true }); all(be, { never: true });
    be.send('admin_revoke_quiz_access', { phone: mona.phone, lesson: L.prog }, be.owner);
    has(all(be, {}, 'revoke'), { ok: true, removed_students: 1, group_rule_removed: true });
    [sara, mona].forEach(w => isClosed(get(be, w))); isOpen(get(be, solo)); group(be, late); isClosed(get(be, late)); eq(be.rows('GroupGrants'), []);
    has(all(be, {}, 'revoke'), { ok: true, removed_students: 0, group_rule_removed: false });
  });

  it('a group without members is refused', () => { const be = locked(); refusedQuietly(be, () => all(be, { never: true }), /no members/); refusedQuietly(be, () => all(be, {}, 'revoke'), /no members/); });

  it('is for the owner and a teacher for his own group and subject only', () => {
    const be = start(), p = cast(be, 'math'), data = { group: 'Tarek A', lesson: L.math, never: true };
    has(be.send('admin_group_add', { group: 'Tarek A', phone: p.student.phone }, p.teacher), { ok: true });
    const mona = be.student('Mona'); group(be, mona);
    ['admin_group_grant_quiz_access', 'admin_group_revoke_quiz_access'].forEach(a => {
      turnedAway(be, p, STRANGERS.concat('assistant', 'helper'), a, data);
      turnedAway(be, p, ['teacher'], a, Object.assign({}, data, { group: 'Grade 2' })); turnedAway(be, p, ['teacher'], a, Object.assign({}, data, { lesson: L.prog }));
    });
    has(be.send('admin_group_grant_quiz_access', data, p.teacher), { ok: true, count: 1 }); has(be.send('admin_group_revoke_quiz_access', data, p.teacher), { ok: true, removed_students: 1 });
  });
});

describe('a lock tab the owner changed by hand', () => {
  const tab = be => be.world.books.STUDENTS.getSheetByName('Quizzes');

  it('with the lesson heading renamed, a locked quiz stays closed', () => {
    const be = locked(); tab(be).getRange(1, 1).setValue('Lesson name'); be.wait({ seconds: 31 });
    isClosed(get(be, null)); has(be.send('get_quiz_state', { lesson: L.prog }), { locked: true });
  });

  it('with the same heading added a second time, the first column is the one that counts', () => {
    const be = locked(); tab(be).getRange(1, 4).setValue('locked'); tab(be).getRange(2, 4).setValue(false); be.wait({ seconds: 31 });
    isClosed(get(be, null)); has(be.send('get_quiz_state', { lesson: L.prog }), { locked: true });
    lock(be, false); isOpen(get(be, null)); eq(tab(be).getRange(2, 2).getValue(), false); eq(tab(be).getRange(2, 4).getValue(), false);
  });
});
finish();
