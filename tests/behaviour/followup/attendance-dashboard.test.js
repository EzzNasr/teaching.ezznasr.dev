// Attendance for teachers: accounts, lectures, the live screen, reviews, marking by hand, lists, Telegram, timers and backups.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { open, teacher, room, lecture, phone, signUp, checkIn, come, bot, north, HALL, BOT } = require('./_lecture');
const { tap, buttons, timers, setting } = require('./_people');

const code = (r, c) => { refused(r); eq(r.code, c); };
const ask = (be, a, d, who) => be.send('att_' + a, d || {}, who || be.app);
const setup = () => { const be = open(), A = teacher(be, 'Dr Amal'), B = teacher(be, 'Dr Basem'), hall = room(be, A), L = lecture(be, A, { room_id: hall.room_id }); return { be, A, B, hall, L, ali: phone('06001', 'علي'), mona: phone('20240002', 'Mona') }; };

describe('teacher accounts', () => {
  it('the admin makes one, sees the password once, and the teacher signs in with either spelling', () => {
    const be = open(), r = ask(be, 'user_create', { name: '  Dr   Amal ' }); has(r.user, { name: 'Dr Amal', status: 'active', created_at: '2026-12-01T10:00:00.000Z', last_login: '' }); ok(/^U-[0-9A-F]{8}$/.test(r.user.user_id) && /^([A-Z2-9]{5}-){3}[A-Z2-9]{5}$/.test(r.password));
    const row = be.rows('AttUsers')[0]; eq(be.columns('AttUsers'), ['user_id', 'name', 'pw_hash', 'status', 'created_at', 'last_login']); ok(!JSON.stringify(row).includes(r.password) && row.pw_hash.length === 64); ok(!JSON.stringify(ask(be, 'users')).includes(row.pw_hash));
    const inn = (user_id, password) => be.send('att_login', { user_id, password }); const l = inn(r.user.user_id.toLowerCase().slice(2), r.password.toLowerCase().replace(/-/g, ' ')); has(l, { ok: true, user: { user_id: r.user.user_id, name: 'Dr Amal', role: 'teacher' }, expires_at: Date.parse('2026-12-01T22:00:00Z') }); eq(ask(be, 'me', {}, { creds: { token: l.token } }).user, l.user); eq(ask(be, 'me').user, { user_id: 'ADMIN', name: 'Admin', role: 'admin' });
    eq(ask(be, 'users').users[0].last_login, '2026-12-01T10:00:00.000Z'); eq(be.send('att_login', { password: r.password }).ok, true, 'an older page without the ID'); code(inn(r.user.user_id, 'AAAAA-BBBBB'), 'BAD_PASSWORD'); code(inn('U-00000000', r.password), 'BAD_PASSWORD'); code(inn('nobody', r.password), 'BAD_PASSWORD'); code(be.send('att_login', { password: 'WRONGWRONG' }), 'BAD_PASSWORD'); [{ name: 'x' }, { name: 'admin' }, {}].forEach(d => code(ask(be, 'user_create', d), 'BAD_REQUEST'));
  });
  it('signs out after twelve hours, when disabled, and when the password is reset', () => {
    const { be, A, B } = setup(), me = who => ask(be, 'me', {}, who); eq(ask(be, 'user_update', { user_id: A.id, status: 'disabled' }).user.status, 'disabled'); code(me(A), 'USER_DISABLED'); code(be.send('att_login', { user_id: A.id, password: A.password }), 'USER_DISABLED'); ask(be, 'user_update', { user_id: A.id, status: 'active', name: 'Dr Amal S' }); has(me(A).user, { name: 'Dr Amal S' });
    const r = ask(be, 'user_reset', { user_id: A.id }); code(me(A), 'UNAUTHORIZED'); code(be.send('att_login', { user_id: A.id, password: A.password }), 'BAD_PASSWORD'); eq(be.send('att_login', { user_id: A.id, password: r.password }).ok, true); be.wait({ hours: 12, seconds: -1 }); eq(me(B).ok, true); be.wait({ seconds: 1 }); code(me(B), 'UNAUTHORIZED');
    code(ask(be, 'user_reset', { user_id: 'U-0' }), 'NO_USER'); code(ask(be, 'user_update', { user_id: 'U-0', name: 'New' }), 'NO_USER'); [{}, { name: ' ' }, { name: 'ADMIN' }, { status: 'gone' }].forEach(d => code(ask(be, 'user_update', Object.assign({ user_id: A.id }, d)), 'BAD_REQUEST'));
  });
  it('ten wrong passwords pause that teacher for five minutes, nobody else', () => {
    const { be, A, B } = setup(), go = (t, p) => be.send('att_login', { user_id: t.id, password: p || t.password }); for (let i = 0; i < 10; i++) code(go(A, 'WRONG-WRONG'), 'BAD_PASSWORD'); const l = go(A); code(l, 'LOCKED'); eq(l.retry_after_sec, 300); eq(go(B).ok, true); be.wait({ minutes: 5 }); eq(go(A).ok, true);
    for (let i = 0; i < 9; i++) go(A, 'WRONG-WRONG'); be.wait({ minutes: 6 }); code(go(A, 'WRONG-WRONG'), 'BAD_PASSWORD'); eq(go(A).ok, true, 'old mistakes are forgotten'); for (let i = 0; i < 10; i++) be.send('att_login', { password: 'WRONG-WRONG' }); code(be.send('att_login', { password: A.password }), 'LOCKED'); eq(go(A).ok, true);
  });
});

describe('a lecture', () => {
  it('starts for five minutes with the hall it is in, once even if tapped twice', () => {
    const { be, A, hall, L } = setup(); eq([L.start.start_utc, L.start.close_utc], ['2026-12-01T10:00:00.000Z', '2026-12-01T10:05:00.000Z']); has(be.rows('AttSessions')[0], { session_id: L.id, course: 'Physics', room_id: hall.room_id, status: 'open', hall_lat: '31.2', owner_user_id: A.id, owner_name: 'Dr Amal' }); be.wait({ seconds: 19 }); eq(lecture(be, A, { room_id: hall.room_id }).id, L.id); be.wait({ seconds: 1 }); ok(lecture(be, A, { room_id: hall.room_id }).id !== L.id); eq(be.rows('AttSessions').length, 2);
  });
  it('two teachers may start the same course at the same moment', () => { const { be, A, B } = setup(); ok(lecture(be, A).id !== lecture(be, B).id); });
  it('can be made two minutes longer, up to fifteen in all, also just after it ran out', () => {
    const { be, L, A } = setup(), more = () => ask(be, 'extend_session', { session_id: L.id }, A); has(more(), { ok: true, close_utc: '2026-12-01T10:07:00.000Z', can_extend: true }); eq(be.send('att_status', { session_id: L.id }).close_utc, '2026-12-01T10:07:00.000Z'); be.setNow('2026-12-01T10:08:00Z'); eq(more().close_utc, '2026-12-01T10:10:00.000Z'); eq(L.ticket().ok, true); more(); more(); has(more(), { close_utc: '2026-12-01T10:15:00.000Z', can_extend: false }); code(more(), 'MAX_REACHED');
  });
  it('cannot be made longer once ended or long over', () => { const { be, L, A } = setup(); be.setNow('2026-12-01T10:07:01Z'); code(ask(be, 'extend_session', { session_id: L.id }, A), 'SESSION_CLOSED'); const M = lecture(be, A, { course: 'M' }); ask(be, 'close_session', { session_id: M.id }, A); code(ask(be, 'extend_session', { session_id: M.id }, A), 'SESSION_CLOSED'); code(ask(be, 'extend_session', { session_id: 'S-0' }, A), 'NO_SESSION'); });
  it('ends with a count; ending it late keeps the real end', () => { const { be, L, A, ali, mona } = setup(); come(be, L, ali); come(be, L, mona, { geo: null }); be.wait({ minutes: 1 }); eq(ask(be, 'close_session', { session_id: L.id }, A).summary, { present: 2, rejected: 0, flagged: 1, pending: 0 }); has(be.rows('AttSessions')[0], { status: 'closed', close_utc: '2026-12-01T10:01:00.000Z' }); const M = lecture(be, A, { course: 'M' }); be.wait({ hours: 1 }); ask(be, 'close_session', { session_id: M.id }, A); eq(be.rows('AttSessions')[1].close_utc, '2026-12-01T10:06:00.000Z'); });
  it('a hall is measured as the average of its readings, better readings counting more, and measuring again replaces it', () => {
    const { be, A, B, hall } = setup(), r = ask(be, 'calibrate_room', { name: 'Hall 1', samples: [{ lat: 31, lng: 30, acc: 10 }, { lat: 31.4, lng: 30, acc: 30 }, { lat: 'x' }] }, A).room; has(r, { room_id: hall.room_id, samples: 2, lng: 30 }); ok(Math.abs(r.lat - 31.1) < 1e-9); room(be, B); eq(be.rows('AttRooms').length, 2, 'each teacher has their own'); eq(ask(be, 'rooms', {}, A).rooms.map(x => x.room_id), [hall.room_id]); eq(ask(be, 'rooms').rooms.length, 2); code(ask(be, 'calibrate_room', { name: '', samples: [HALL] }, A), 'BAD_REQUEST'); code(ask(be, 'calibrate_room', { name: 'X', samples: [] }, A), 'BAD_REQUEST'); code(ask(be, 'start_session', { room_id: 'RM-0' }, A), 'NO_ROOM');
  });
  it('the live screen counts and names who came, and hides who a refused try was about', () => {
    const { be, L, A, ali, mona } = setup(); come(be, L, ali); signUp(be, L, mona); be.wait({ seconds: 5 }); checkIn(be, L, Object.assign({}, mona, { secret: ali.secret })); const r = ask(be, 'live', { session_id: L.id }, A); has(r, { ok: true, registered: 2, present: 1, rejected: 0, blocked: 1, flagged: 1, pending: 0 }); eq(r.feed.map(f => f.k), ['bad', 'att', 'reg']); eq(r.feed[0], { t: '2026-12-01T10:00:05.000Z', k: 'bad', l: 'ع', d: '01' }); has(r.feed[1], { n: 'علي', id: '06001' });
  });
});

describe('looking at unusual check-ins', () => {
  const look = () => { const x = setup(); come(x.be, x.L, x.ali, { geo: null }); come(x.be, x.L, x.mona); return Object.assign(x, { review: (decision, o, who) => ask(x.be, 'review', Object.assign({ checkin_id: x.L.row(x.ali).checkin_id, decision }, o), who || x.A) }); };
  it('rejected means absent everywhere, and can be changed back', () => {
    const { be, L, A, ali, review } = look(); eq(ask(be, 'flagged', { session_id: L.id }, A).rows.map(r => [r.student_id, r.name, r.flags]), [['06001', 'علي', 'GEO_DENIED']]); has(review('rejected', { note: ' not  here ' }), { ok: true, review_status: 'rejected', review_note: 'not here', reviewed_by: A.id, reviewed_by_name: 'Dr Amal', reviewed_at: '2026-12-01T10:00:00.000Z' }); has(L.row(ali), { review_status: 'rejected', review_note: 'not here', reviewed_by: A.id });
    has(L.detail().summary, { present: 1, rejected: 1, flagged: 1, unreviewed: 0 }); const r = ask(be, 'roster', {}, A); eq(r.marks.map(m => m[1]), ['20240002']); eq(r.rejected.map(m => [m[1], m[3]]), [['06001', 'not here']]); ok(/06001,علي,.*absent/.test(ask(be, 'export', { session_id: L.id }, A).csv)); has(review('accepted'), { ok: true }); has(L.detail().summary, { present: 2, rejected: 0 }); code(review('later'), 'BAD_REQUEST'); code(ask(be, 'review', { checkin_id: 'x', decision: 'accepted' }, A), 'NO_CHECKIN');
  });
  it('accept all takes only the ones still waiting', () => { const { be, L, A, review } = look(); review('rejected'); const s = phone('20240003', 'Sami'); come(be, L, s, { geo: north(900) }); has(ask(be, 'review_bulk', { session_id: L.id }, A), { ok: true, accepted: 1 }); has(L.row(s), { review_status: 'accepted', review_note: 'Accepted with Accept all', reviewed_by: A.id }); has(L.row('06001'), { review_status: 'rejected' }); eq(ask(be, 'review_bulk', { session_id: L.id }, A).accepted, 0); });
  it('accepting a refused try makes the student present', () => { const { be, L, A, ali } = setup(), s = phone('20240003', 'Sami'); come(be, L, ali); signUp(be, L, s); checkIn(be, L, Object.assign({}, s, { secret: ali.secret })); ask(be, 'review', { checkin_id: L.row(s).checkin_id, decision: 'accepted' }, A); has(L.detail().summary, { present: 2, blocked: 0 }); });
});

describe('marking a student present by hand', () => {
  const hand = (x, o, who) => ask(x.be, 'manual_checkin', Object.assign({ session_id: x.L.id, student_id: '07777', name: 'هدى', reason: 'NO_PHONE' }, o), who || x.A);
  it('works during or after the lecture, says who did it and why, and registers a new student', () => {
    const x = setup(); x.be.wait({ days: 1 }); x.A.signIn(); has(hand(x, { note: 'battery' }), { ok: true, status: 'recorded', name: 'هدى', new_student: true }); has(x.L.row('07777'), { device_id: 'MANUAL', flags: 'MANUAL', status: 'ok', review_status: 'accepted', review_note: 'Manual entry: No phone / phone not working - battery', reviewed_by: x.A.id, server_utc: '2026-12-02T10:00:00.000Z' }); has(x.be.rows('AttStudents')[0], { student_id: '07777', name: 'هدى', device_id: '' }); has(hand(x), { status: 'already', manual: true }); eq(x.be.rows('AttCheckins').length, 1);
    const L2 = lecture(x.be, x.A), p = phone('07777', ''); has(signUp(x.be, L2, p), { ok: true, name: 'هدى' }); eq(checkIn(x.be, L2, p).ok, true);
  });
  it('turns a rejected check-in into present', () => { const x = setup(); come(x.be, x.L, x.ali); ask(x.be, 'review', { checkin_id: x.L.row(x.ali).checkin_id, decision: 'rejected' }, x.A); has(hand(x, { student_id: x.ali.id, reason: 'OTHER', note: 'I saw him' }), { ok: true, overrode_reject: true }); has(x.L.detail().summary, { present: 1, rejected: 0 }); });
  it('needs a number, a reason, and a name for a new student', () => { const x = setup(); [[{ student_id: '12' }, 'BAD_ID'], [{ reason: 'LAZY' }, 'BAD_REQUEST'], [{ reason: 'OTHER' }, 'NOTE_REQUIRED'], [{ name: '' }, 'NAME_REQUIRED'], [{ session_id: 'S-0' }, 'NO_SESSION']].forEach(([o, c]) => { const r = x.be.savedDuring(() => hand(x, o)); code(r.result, c); eq(r.saved, false); }); });
});

describe('lists and files', () => {
  it('the file has one line a student and is safe to open in a spreadsheet', () => { const { be, L, A, ali } = setup(); come(be, L, Object.assign(ali, { name: '=1+1, "x"' })); const c = ask(be, 'export', { session_id: L.id }, A).csv.split('\r\n'); eq(c[0], 'student_id,name,server_utc,status,flags,dist_m,acc,geo_reason,review_status,review_note,attendance'); ok(c[1].startsWith('06001,"\'=1+1, ""x""",2026-12-01T10:00:00.000Z,ok,') && c.length === 2); });
  it('lectures are listed newest first, in pages, by course and day', () => {
    const be = open(), A = teacher(be, 'Dr Amal'); ['Physics', 'Maths', 'Physics'].forEach((course, i) => { if (i) be.wait({ days: 1 }); A.signIn(); come(be, lecture(be, A, { course }), phone('2024000' + i, 'S' + i)); }); const l = o => ask(be, 'sessions', o, A), days = r => r.sessions.map(s => s.start_utc.slice(8, 10)); eq(days(l()), ['03', '02', '01']); has(l().sessions[0], { course: 'Physics', status: 'open', owner_user_id: A.id, owner_name: 'Dr Amal', present: 1, flagged: 0, unreviewed: 0 }); eq(l().next_cursor, null);
    const p = l({ limit: 2 }); eq(days(p), ['03', '02']); eq(days(l({ limit: 2, cursor: p.next_cursor })), ['01']); eq(days(l({ course: 'Physics' })), ['03', '01']); eq(days(l({ from: '2026-12-02', to: '2026-12-02' })), ['02']); code(l({ from: 'soon' }), 'BAD_REQUEST'); const r = ask(be, 'roster', { limit: 2 }, A); eq(r.sessions.map(s => s.start_utc.slice(8, 10)), ['02', '03']); eq([r.students.length, r.marks.length, r.courses], [3, 2, ['Maths', 'Physics']]); eq(ask(be, 'roster', { course: 'Maths' }, A).students.map(s => s.name), ['S1']);
  });
  it('the admin sees totals for each teacher and day', () => { const { be, L, A, B, ali } = setup(); come(be, L, ali, { geo: null }); const r = ask(be, 'overview'); has(r.totals, { sessions: 1, present: 1, flagged: 1, unreviewed: 1 }); eq(r.totals.geo.GEO_DENIED, 1); eq(r.by_user.map(u => [u.name, u.sessions]), [['Admin', 0], ['Dr Amal', 1], ['Dr Basem', 0]]); eq(r.by_day.map(d => [d.day, d.present]), [['2026-12-01', 1]]); eq(ask(be, 'overview', { from: '2026-12-02' }).totals.sessions, 0); void A; void B; });
});

describe('who may see and do what', () => {
  const each = L => [['close_session', { session_id: L.id }], ['extend_session', { session_id: L.id }], ['live', { session_id: L.id }], ['flagged', { session_id: L.id }], ['export', { session_id: L.id }], ['session_detail', { session_id: L.id }], ['review_bulk', { session_id: L.id }], ['manual_checkin', { session_id: L.id, student_id: '07777', name: 'New', reason: 'NO_PHONE' }], ['review', { checkin_id: L.row('06001').checkin_id, decision: 'rejected' }]];
  it("a teacher never reaches another teacher's lecture, hall, students or lists", () => {
    const { be, L, B, ali, hall } = setup(); come(be, L, ali, { geo: null }); each(L).concat([['start_session', { room_id: hall.room_id }]]).forEach(([a, d]) => { const x = be.savedDuring(() => ask(be, a, d, B)); code(x.result, 'UNAUTHORIZED'); eq(x.saved, false, a); });
    ['rooms', 'requests', 'flagged', 'roster', 'sessions'].forEach(a => { const s = JSON.stringify(ask(be, a, { user_id: 'ADMIN' }, B)); ok(!s.includes('06001') && !s.includes(L.id) && !s.includes('Hall 1'), a); }); eq(ask(be, 'live', {}, B).registered, 0);
  });
  it('the admin may open every lecture', () => { const { be, L, ali } = setup(); come(be, L, ali, { geo: null }); each(L).filter(([a]) => a !== 'extend_session').forEach(([a, d]) => has(ask(be, a, d), { ok: true }, a)); });
  it('accounts and totals are the admin\'s only, and the rest needs a sign-in here', () => {
    const { be, L, A, ali } = setup(); come(be, L, ali); const s = be.student('Site student'); ['user_create', 'users', 'user_update', 'user_reset', 'overview'].forEach(a => code(ask(be, a, { name: 'Zed', user_id: A.id }, A), 'FORBIDDEN'));
    each(L).concat(['me', 'start_session', 'rooms', 'calibrate_room', 'requests', 'decide_request', 'roster', 'sessions', 'users', 'overview', 'user_create'].map(a => [a, {}])).forEach(([a, d]) => { [{ creds: {} }, s, { creds: { token: 'wrong' } }, { creds: { token: A.creds.token.slice(0, -1) + (A.creds.token.endsWith('0') ? '1' : '0') } }].forEach(w => { const x = be.savedDuring(() => ask(be, a, d, w)); code(x.result, 'UNAUTHORIZED'); eq(x.saved, false, a); }); }); code(ask(be, 'explode'), 'UNKNOWN_ACTION');
  });
});

describe('the attendance bot on Telegram', () => {
  const request = () => { const x = setup(); signUp(x.be, x.L, x.ali); x.r = x.be.send('att_change_device', { ticket: x.L.scan(), student_id: x.ali.id, new_secret: 'brand-new-phone', fp: x.ali.fp }); x.msg = bot(x.be).pop(); x.press = (l, o) => tap(x.be, buttons(x.msg)[l], Object.assign({ from: 7070, query: { att_tg: 'att-hook' } }, o)); return x; };
  it('tells when a lecture starts and ends, through its own bot', () => { const { be, L, A } = setup(); const s = bot(be)[0]; eq(s.chat, '7070'); ok(/started/.test(s.text) && /Physics/.test(s.text) && /Hall 1/.test(s.text) && /Dr Amal/.test(s.text) && /12:05/.test(s.text)); ask(be, 'close_session', { session_id: L.id }, A); ok(/closed/.test(bot(be).pop().text)); eq(be.telegram().filter(m => m.token !== 'att-bot'), []); });
  it('collects unusual check-ins into one message a minute, leaving out small notes', () => { const { be, L, ali, mona } = setup(), n = bot(be).length; come(be, L, ali, { geo: null }); come(be, L, mona, { geo: north(0, 500) }); eq(bot(be).length, n); be.runJob('att_flushDigest'); const t = bot(be).slice(n); eq(t.length, 1); ok(/06001/.test(t[0].text) && /GEO_DENIED/.test(t[0].text) && !/20240002/.test(t[0].text)); be.runJob('att_flushDigest'); eq(bot(be).length, n + 1); });
  it('a phone change can be approved or denied there, once', () => { let x = request(); ok(/06001/.test(x.msg.text) && /likely same phone/.test(x.msg.text)); x.press('✅ Approve'); eq(x.be.rows('AttRequests')[0].status, 'approved'); ok(/Approved/.test(bot(x.be).pop().text)); x.press('❌ Deny'); eq(x.be.rows('AttRequests')[0].status, 'approved'); ok(/not denied/.test(bot(x.be).pop().text)); x = request(); x.press('❌ Deny'); eq(x.be.rows('AttRequests')[0].status, 'denied'); });
  it('after an approval there the new phone is the student\'s own at once, and the old one is noted as a different phone', () => {
    const x = setup(), next = Object.assign({}, x.ali, { secret: 'brand-new-phone' }), flagsIn = (p, course) => { const M = lecture(x.be, x.A, { course }); eq(checkIn(x.be, M, p).ok, true); return M.row(p).flags; };
    const asked = () => { eq(x.be.send('att_change_device', { ticket: x.L.scan(), student_id: x.ali.id, new_secret: next.secret, fp: next.fp }).ok, true); return bot(x.be).pop(); };
    const press = (m, l) => tap(x.be, buttons(m)[l], { from: 7070, query: { att_tg: 'att-hook' } });
    signUp(x.be, x.L, x.ali); eq(flagsIn(x.ali, 'before'), ''); press(asked(), '❌ Deny'); eq(flagsIn(x.ali, 'denied'), '', 'a denied change leaves the old phone as it was');
    press(asked(), '✅ Approve'); eq(flagsIn(next, 'new phone'), ''); eq(flagsIn(x.ali, 'old phone'), 'NEW_DEVICE');
  });
  it('only for the people it knows, with its own address, and each tap once', () => {
    const x = request(), n = bot(x.be).length; [{ from: 666 }, { query: { att_tg: 'wrong' } }, { query: { att_tg: '' } }].forEach(o => eq(x.be.savedDuring(() => x.press('✅ Approve', o)).saved, false)); eq(bot(x.be).length, n); x.press('✅ Approve', { update: 91 }); const m = bot(x.be).length; x.press('✅ Approve', { update: 91 }); eq(bot(x.be).length, m); eq(x.be.savedDuring(() => tap(x.be, 'zz:1', { from: 7070, query: { att_tg: 'att-hook' } })).saved, false);
  });
  it('attendance goes on when Telegram does not answer', () => { const be = open(); be.telegramDown = true; const L = lecture(be), p = phone('20240002', 'Mona'); eq(come(be, L, p, { geo: null }).ok, true); eq(L.row(p).status, 'review'); });
  it('is set up by three buttons in the editor', () => {
    const be = open({ ATT_TG_SECRET: null, ATT_TG_ADMIN_IDS: null, ATT_WEBAPP_URL: 'https://script.example/exec' }); ok(/ATT_TG_ADMIN_IDS/.test(be.runJob('att_setupTelegram'))); setting(be, 'ATT_TG_ADMIN_IDS', '7070'); ok(/OK/.test(be.runJob('att_setupTelegram'))); be.runJob('att_setWebhook'); const h = bot(be).pop(); eq(h.method, 'setWebhook'); ok(/^https:\/\/script\.example\/exec\?att_tg=[0-9a-f]{64}$/.test(h.body.url)); eq(h.body.allowed_updates, ['callback_query']); be.runJob('att_webhookInfo'); eq(bot(be).pop().method, 'getWebhookInfo'); be.runJob('att_testTelegram'); ok(bot(be).slice(-2).every(m => m.method === 'sendMessage'));
  });
});

describe('setting up and looking after the book', () => {
  const TABS = { AttStudents: 5, AttDevices: 6, AttRequests: 11, AttRooms: 7, AttSessions: 10, AttCheckins: 17, AttFlagLog: 5, AttUsers: 6 };
  it('makes the eight tabs once and changes nothing the second time', () => {
    const be = start({ props: BOT }), r = be.runJob('att_setup', 'ATTENDANCE'); has(r, { ok: true, secret_created: true, admin_token_found: true }); eq(Object.fromEntries(Object.keys(TABS).map(t => [t, be.columns(t).length])), TABS); eq(be.columns('AttCheckins'), ['checkin_id', 'session_id', 'student_id', 'device_id', 'server_utc', 'lat', 'lng', 'acc', 'dist_m', 'fp_hash', 'flags', 'status', 'geo_reason', 'review_status', 'review_note', 'reviewed_by', 'reviewed_at']);
    const L = lecture(be), p = phone('06001', 'علي'); come(be, L, p); const x = be.savedDuring(() => be.runJob('att_setup', 'ATTENDANCE')); eq(x.result.secret_created, false); eq(be.rows('AttStudents')[0].student_id, '06001'); eq(L.ticket().ok, true); eq(be.runJob('att_selfTest'), true);
  });
  it('an older book gets its new columns and an owner for old rows', () => { const be = start({ props: BOT }); be.seed('AttRooms', ['room_id', 'name', 'lat', 'lng', 'samples', 'calibrated_at'], [{ room_id: 'RM-1', name: 'Old hall', lat: '31.2', lng: '29.9', samples: '1', calibrated_at: '' }], 'ATTENDANCE'); const r = be.runJob('att_migrate', 'ATTENDANCE'); eq(r.backfilled.AttRooms, 1); has(be.rows('AttRooms')[0], { room_id: 'RM-1', name: 'Old hall', owner_user_id: 'ADMIN' }); eq(be.runJob('att_migrate').backfilled, { AttRooms: 0, AttSessions: 0, AttRequests: 0 }); });
  it('copies the book every night at three and keeps the newest fourteen', () => {
    const be = open(), copies = () => be.files().filter(f => /^Attendance backup /.test(f.name) && !f.trashed); ok(/Nightly backup installed/.test(be.runJob('att_installBackup'))); be.runJob('att_installBackup'); const t = timers(be).filter(x => x.fn === 'att_backupNow'); eq(t.length, 1); has(t[0], { atHour: 3, everyDays: 1 }); ok(copies().some(f => f.name === 'Attendance backup 2026-12-01 1200')); for (let i = 0; i < 15; i++) { be.wait({ days: 1 }); be.runJob('att_backupNow'); } eq(copies().length, 14); ok(copies().some(f => f.name === 'Attendance backup 2026-12-16 1200') && !copies().some(f => /12-02/.test(f.name)));
  });
  it('the minute timer is set once', () => { const be = open(); be.runJob('att_installTrigger'); be.runJob('att_installTrigger'); const t = timers(be).filter(x => x.fn === 'att_flushDigest'); eq(t.length, 1); has(t[0], { everyMinutes: 1 }); });
  it('sample lectures come and go without touching real ones or Telegram', () => {
    const { be, L, ali } = setup(); come(be, L, ali); const real = JSON.stringify(Object.keys(TABS).map(t => be.rows(t))), n = bot(be).length, d = be.runJob('att_seedDemo'); eq(d.teachers.length, 2); ok(be.rows('AttCheckins').length > 50); eq(be.send('att_login', { user_id: be.rows('AttUsers').find(u => u.name === d.teachers[0].name).user_id, password: d.teachers[0].password }).ok, true); ok(be.runJob('att_demoLive').results.length >= 10); eq(bot(be).length, n); be.runJob('att_clearDemo'); eq(JSON.stringify(Object.keys(TABS).map(t => be.rows(t))), real);
  });
});

describe('repairs run from the editor', () => {
  it('phone records that were shifted are found, shown, and only then repaired', () => { const { be, L, ali } = setup(); come(be, L, ali); ok(/consistent/.test(be.runJob('att_checkDevices').verdict)); const good = be.rows('AttDevices')[0].device_id; be.edit('AttDevices', { student_id: ali.id }, { device_id: 'D-wrong' }); ok(/DAMAGED/.test(be.runJob('att_checkDevices').verdict)); eq(be.savedDuring(() => be.runJob('att_repairDevices')).saved, false); eq(be.runJob('att_repairDevices', true).fixes.length, 1); eq(be.rows('AttDevices')[0].device_id, good); });
  it('a number can be corrected everywhere, unless it is taken', () => { const { be, L, ali, mona } = setup(); come(be, L, ali); come(be, L, mona); eq(be.savedDuring(() => be.runJob('att_renameStudents', { 20240002: '020240002' })).saved, false); eq(be.runJob('att_renameStudents', { 20240002: '020240002' }, true).applied, true); eq(be.rows('AttCheckins').map(r => r.student_id), ['06001', '020240002']); has(be.runJob('att_renameStudents', { '020240002': '06001' }, true), { applied: false }); });
  it('students registered on one day get their zero back', () => { const { be, L } = setup(); come(be, L, phone('600925004', 'Nour')); eq(be.runJob('att_addLeadingZero', '2026-11-30', 9, true).changes.length, 0); be.runJob('att_addLeadingZero', '2026-12-01', 9, true); eq([be.rows('AttStudents')[0].student_id, L.row('0600925004').student_id], ['0600925004', '0600925004']); });
  it('numbers whose phones prove the lost zero are repaired in every tab, after a look', () => {
    const { be, L } = setup(), n = phone('600925004', 'Nour'); come(be, L, n); be.seed('AttFlagLog', [], [{ ts_utc: '2026-12-01T10:01:00.000Z', session_id: L.id, student_id: '0600925004', code: 'DEVICE_BOUND_OTHER_ID', detail: 'owner=600925004' }], 'ATTENDANCE'); eq(be.savedDuring(() => be.runJob('att_repairLeadingZeros')).saved, false); eq(be.savedDuring(() => be.runJob('att_addLeadingZeroPreview')).saved, false); be.runJob('att_repairLeadingZeros', true); eq(['AttStudents', 'AttDevices', 'AttCheckins'].map(t => be.rows(t)[0].student_id), ['0600925004', '0600925004', '0600925004']); eq(L.row('0600925004').status, 'ok');
  });
  it('a lecture whose students were refused by mistake is recovered and accepted once', () => {
    const { be, L, ali, mona } = setup(); come(be, L, ali); be.seed('AttFlagLog', [], [{ ts_utc: '2026-12-01T10:01:00.000Z', session_id: L.id, student_id: mona.id, code: 'DEVICE_BOUND_OTHER_ID', detail: '' }], 'ATTENDANCE'); eq(be.runJob('att_recoverRefused').students.map(s => s.student_id), [mona.id]); eq(be.rows('AttCheckins').length, 1); has(be.runJob('att_recoverAndAcceptLatest'), { recovered: 1, accepted: 1 }); has(L.row(mona), { status: 'blocked', review_status: 'accepted' }); has(L.detail().summary, { present: 2 }); has(be.runJob('att_recoverAndAcceptLatest'), { recovered: 0, accepted: 0 });
  });
});
finish();
