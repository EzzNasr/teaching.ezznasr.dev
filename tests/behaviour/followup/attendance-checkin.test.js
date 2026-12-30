// Attendance in a lecture, from the student's phone: the changing code, registering, checking in, lateness, phones and places.
'use strict';
const { describe, it, eq, ok, has, refused, finish, sha256 } = require('../_backend');
const { open, teacher, room, lecture, phone, signUp, checkIn, come, flags, codes, bot, north } = require('./_lecture');

const code = (r, c) => { refused(r); eq(r.code, c); };
const setup = o => { const be = open(o), L = lecture(be, be.app, { room_id: room(be).room_id }); return { be, L, ali: phone('0600925004', 'علي حسن'), mona: phone('20240002', 'Mona') }; };
const checkIn2 = (be, p, ticket) => be.send('att_attend', { ticket, student_id: p.id, secret: p.secret, fp: p.fp, geo: north(5) });

describe('scanning the code', () => {
  it('opens the lecture for a phone in the hall, for as long as the lecture is open', () => {
    const { be, L } = setup(), r = L.ticket(); eq(r.ok, true); ok(r.ticket.length > 20); eq([r.close_utc, r.server_utc, r.expires_at], ['2026-12-01T10:05:00.000Z', '2026-12-01T10:00:00.000Z', Date.parse('2026-12-01T10:04:00Z')]);
    be.wait({ minutes: 3 }); eq(L.ticket().expires_at, Date.parse('2026-12-01T10:05:00Z'), 'never longer than the lecture'); ok(!('session_key' in r));
  });
  it('a code works while it is shown and for the next ten seconds only', () => {
    const { be, L } = setup(), first = L.qr(); be.wait({ seconds: 9 }); eq(L.ticket(first).ok, true); be.wait({ seconds: 10 }); eq(L.ticket(first).ok, true); be.wait({ seconds: 1 }); code(L.ticket(first), 'TOKEN_EXPIRED'); eq(L.ticket().ok, true);
    code(L.ticket(L.qr(-10)), 'TOKEN_EXPIRED'); code(L.ticket('0000000000000000'), 'TOKEN_EXPIRED'); code(be.send('att_ticket', { session_id: L.id }), 'TOKEN_EXPIRED');
  });
  it('the code of another lecture, or an unknown lecture, does not work', () => { const { be, L } = setup(), M = lecture(be, be.app, { course: 'Maths' }); code(L.ticket(M.qr()), 'TOKEN_EXPIRED'); code(be.send('att_ticket', { session_id: 'S-NONE', token: L.qr() }), 'NO_SESSION'); });
  it('nobody can scan after the end', () => { const { be, L } = setup(); be.setNow('2026-12-01T10:05:00Z'); code(L.ticket(), 'SESSION_CLOSED'); has(be.send('att_status', { session_id: L.id }), { ok: true, status: 'open' }); be.wait({ seconds: 1 }); code(L.ticket(), 'SESSION_CLOSED'); has(be.send('att_status', { session_id: L.id }), { status: 'closed', close_utc: '2026-12-01T10:05:00.000Z' }); code(be.send('att_status', { session_id: 'x' }), 'NO_SESSION'); });
});

describe('registering', () => {
  it('saves the student once with the zeros of their number and only a print of the phone key', () => {
    const { be, L, ali } = setup(); has(signUp(be, L, ali), { ok: true, status: 'registered', name: 'علي حسن' }); const h = sha256(ali.secret);
    eq(be.rows('AttStudents'), [{ student_id: '0600925004', name: 'علي حسن', device_id: 'D-' + h.slice(0, 16), created_at: '2026-12-01T10:00:00.000Z', status: 'active' }]); eq(be.rows('AttDevices'), [{ device_id: 'D-' + h.slice(0, 16), student_id: '0600925004', secret_hash: h, fp_hash: ali.fp, bound_at: '2026-12-01T10:00:00.000Z', status: 'active' }]);
    has(signUp(be, L, ali), { ok: true, dup: true, name: 'علي حسن' }); eq([be.rows('AttStudents').length, be.rows('AttDevices').length], [1, 1]);
  });
  it('wrong details save nothing', () => {
    const { be, L, ali } = setup(); [[{ student_id: '123' }, 'BAD_ID'], [{ student_id: '1234567890123' }, 'BAD_ID'], [{ student_id: 'ab12345' }, 'BAD_ID'], [{ name: ' x ' }, 'NAME_REQUIRED'], [{ secret: 'short' }, 'BAD_REQUEST'], [{ ticket: 'none' }, 'TICKET_EXPIRED'], [{ ticket: L.scan().slice(0, -1) + 'z' }, 'TICKET_EXPIRED']]
      .forEach(([o, c]) => { const x = be.savedDuring(() => signUp(be, L, ali, o)); code(x.result, c); eq(x.saved, false); });
  });
  it('a new phone or browser is welcome back, under the first name', () => {
    const { be, L, ali } = setup(); signUp(be, L, ali); const next = phone(ali.id, ''); has(signUp(be, L, next), { ok: true, name: 'علي حسن', dup: false, moved: true }); eq(be.rows('AttStudents')[0].device_id, 'D-' + sha256(next.secret).slice(0, 16)); ok(codes(be).includes('DEVICE_MOVED')); eq(bot(be).length, 1, 'only the start of the lecture');
  });
});

describe('checking in', () => {
  it('is saved once, with the place and time, and says nothing about checks to the student', () => {
    const { be, L, ali } = setup(), r = come(be, L, ali, { geo: north(20, 8) }); eq(r, { status: 'recorded', server_utc: '2026-12-01T10:00:00.000Z', name: 'علي حسن', ok: true });
    const w = L.row(ali); has(w, { session_id: L.id, student_id: '0600925004', device_id: 'D-' + sha256(ali.secret).slice(0, 16), server_utc: '2026-12-01T10:00:00.000Z', lng: '29.9', acc: '8', fp_hash: ali.fp, flags: '', status: 'ok', geo_reason: '', review_status: '' }); ok(Math.abs(w.dist_m - 20) < 0.5);
    be.wait({ minutes: 1 }); has(checkIn(be, L, ali), { ok: true, server_utc: '2026-12-01T10:00:00.000Z' }); eq(be.rows('AttCheckins').length, 1);
  });
  it('someone who never registered is asked to', () => { const { be, L, ali } = setup(), x = be.savedDuring(() => checkIn(be, L, ali)); code(x.result, 'UNKNOWN_STUDENT'); eq(x.saved, false); code(checkIn(be, L, ali, { student_id: '1' }), 'BAD_ID'); code(checkIn(be, L, ali, { secret: '' }), 'BAD_REQUEST'); });
  it('a phone that scanned in time may still send for two minutes after the end, not longer', () => {
    const { be, L, ali, mona } = setup(); [ali, mona].forEach(p => signUp(be, L, p)); be.setNow('2026-12-01T10:04:50Z'); const ticket = L.scan(); be.setNow('2026-12-01T10:06:59Z'); has(checkIn2(be, ali, ticket), { ok: true }); eq(L.row(ali).status, 'ok'); be.wait({ seconds: 1 }); code(checkIn2(be, mona, ticket), 'TICKET_EXPIRED'); ok(!L.row(mona));
  });
  it('the same when the teacher ends early', () => {
    const { be, L, ali, mona } = setup(); [ali, mona].forEach(p => signUp(be, L, p)); const ticket = L.scan(); be.wait({ minutes: 1 }); be.send('att_close_session', { session_id: L.id }, be.app); code(L.ticket(), 'SESSION_CLOSED'); be.wait({ seconds: 119 }); eq(checkIn2(be, ali, ticket).ok, true); be.wait({ seconds: 2 }); code(checkIn2(be, mona, ticket), 'SESSION_CLOSED');
  });
  it('a scan is good for four minutes and two of grace', () => { const { be, L, ali } = setup(); signUp(be, L, ali); be.send('att_extend_session', { session_id: L.id }, be.app); be.send('att_extend_session', { session_id: L.id }, be.app); const t = L.scan(); be.wait({ minutes: 6 }); code(checkIn2(be, ali, t), 'TICKET_EXPIRED'); });
  it('two lectures are counted apart', () => { const { be, L, ali } = setup(), M = lecture(be, be.app, { course: 'Maths' }); come(be, L, ali); eq(checkIn(be, M, ali).ok, true); eq(be.rows('AttCheckins').map(r => r.session_id).sort(), [L.id, M.id].sort()); eq(M.detail().checkins.length, 1); });
});

describe('a number that lost its zeros in the sheet', () => {
  it('is put right when the student types it in full', () => {
    const { be, L, ali } = setup(); come(be, L, ali); ['AttStudents', 'AttDevices', 'AttCheckins'].forEach(t => be.edit(t, { student_id: ali.id }, { student_id: '600925004' })); be.wait({ minutes: 2 }); eq(checkIn(be, L, ali).ok, true); eq(be.rows('AttStudents').map(r => r.student_id), [ali.id]); eq(be.rows('AttCheckins').map(r => r.student_id), [ali.id]); eq(be.rows('AttDevices')[0].student_id, ali.id); ok(codes(be).includes('ID_HEALED'));
  });
});

describe('a book that has outgrown the thousand rows it was made with', () => {
  it('keeps the first zero of a new student number, and that student is not refused', () => {
    const { be, L, ali, mona } = setup(), old = i => String(20200000 + i), TABS = ['AttStudents', 'AttDevices', 'AttCheckins'];
    const filler = { AttStudents: i => ({ student_id: old(i), name: 'Old ' + i }), AttDevices: i => ({ device_id: 'D-old-' + i, student_id: old(i) }), AttCheckins: i => ({ checkin_id: 'C-old-' + i, session_id: 'S-old', student_id: old(i) }) };
    TABS.forEach(t => be.seed(t, [], Array.from({ length: 999 }, (_, i) => filler[t](i)), 'ATTENDANCE'));
    const hoda = phone('0600925005', 'هدى'), last = (t, n) => be.rows(t).slice(-n).map(r => r.student_id);
    [ali, hoda].forEach(p => eq(signUp(be, L, p).ok, true)); eq([last('AttStudents', 2), last('AttDevices', 2)], [[ali.id, hoda.id], [ali.id, hoda.id]], 'right after registering');
    [ali, hoda].forEach(p => eq(checkIn(be, L, p).ok, true, p.id)); eq(be.send('att_manual_checkin', { session_id: L.id, student_id: '07777', name: 'Nour', reason: 'NO_PHONE' }, be.app).ok, true);
    eq([last('AttStudents', 3), last('AttCheckins', 3)], [[ali.id, hoda.id, '07777'], [ali.id, hoda.id, '07777']]);
    const M = lecture(be, be.app, { course: 'Next lecture' }); has(checkIn(be, M, ali), { ok: true, name: 'علي حسن' }); eq(flags(M.row(ali)), [], 'known by number and phone'); eq(checkIn(be, M, mona).code, 'UNKNOWN_STUDENT'); eq(codes(be), [], 'nothing had to be repaired');
  });
});

describe('two students at the same moment', () => {
  it('while another check-in is being saved the phone is told to try again, and nothing is half saved', () => {
    const { be, L, ali, mona } = setup(); signUp(be, L, ali); be.world.lock.busy = true;
    [() => checkIn(be, L, ali), () => signUp(be, L, mona)].forEach(go => { const x = be.savedDuring(go); code(x.result, 'BUSY'); eq(x.saved, false); });
    be.world.lock.busy = false; eq([checkIn(be, L, ali).ok, come(be, L, mona).ok], [true, true]); eq(be.rows('AttCheckins').map(r => r.student_id), [ali.id, mona.id]);
  });
});

describe('the place', () => {
  const from = (geo, o) => { const { be, L, ali } = setup(); eq(come(be, L, ali, Object.assign({ geo }, o)).ok, true); return { be, L, ali, row: L.row(ali), f: flags(L.row(ali)) }; };
  it('near the hall is fine; clearly farther than 100 metres is for the teacher to look at', () => { eq(from(north(105, 10)).row.status, 'ok'); const x = from(north(130, 10)); eq([x.row.status, x.f], ['review', ['GEO_FAR']]); ok(codes(x.be).includes('GEO_FAR')); });
  it('a weak signal is noted without a review', () => { eq((x => [x.row.status, x.f])(from(north(0, 151))), ['ok', ['GEO_WEAK']]); eq(from(north(0, 150)).f, []); });
  it('no place is accepted, with the reason, for the teacher to look at', () => {
    [[{ denied: true, reason: 'PERMISSION_DENIED' }, 'GEO_DENIED', 'PERMISSION_DENIED'], [{ denied: true, reason: 'TIMEOUT' }, 'GEO_UNAVAILABLE', 'TIMEOUT'], [{ denied: true, reason: 'USER_SKIPPED' }, 'GEO_SKIPPED', 'USER_SKIPPED'], [null, 'GEO_DENIED', 'PERMISSION_DENIED'], [{ lat: 200, lng: 0, acc: 1 }, 'GEO_DENIED', 'PERMISSION_DENIED']]
      .forEach(([g, f, why]) => { const x = from(g); eq([x.row.status, x.f, x.row.geo_reason, x.row.lat], ['review', [f], why, '']); });
    const d = from({ denied: true, reason: 'TIMEOUT' }, { diag: { perm: 'granted', attempts: 3, online: true, inapp: false } }); ok(/reason=TIMEOUT;perm=granted;att=3;online=1;inapp=0/.test(d.be.rows('AttFlagLog').find(r => r.code === 'GEO_UNAVAILABLE').detail));
  });
  it('a second try with a place completes the first, keeping its time; a good one is never replaced', () => {
    const { be, L, ali, row } = from({ denied: true, reason: 'TIMEOUT' }); be.wait({ minutes: 1 }); has(checkIn(be, L, ali, { geo: north(10) }), { ok: true, upgraded: true, server_utc: row.server_utc }); has(L.row(ali), { status: 'ok', flags: '', geo_reason: '', server_utc: row.server_utc }); ok(codes(be).includes('GEO_UPGRADED'));
    eq('upgraded' in checkIn(be, L, ali, { geo: north(900) }), false); has(L.row(ali), { status: 'ok' }); eq(be.rows('AttCheckins').length, 1);
  });
  it('without a known hall distance is not judged', () => { const be = open(), L = lecture(be), p = phone('20240009', 'No room'); come(be, L, p, { geo: north(5000) }); has(L.row(p), { status: 'ok', dist_m: '' }); });
  it('three students at exactly the same point are looked at', () => { const { be, L } = setup(), g = north(3, 7), ps = [1, 2, 3].map(i => phone('2024100' + i, 'S' + i)); ps.forEach(p => come(be, L, p, { geo: g })); eq(ps.map(p => flags(L.row(p))), [[], [], ['IDENTICAL_COORDS']]); });
  it('a student looked at three times before is looked at again', () => { const be = open(), p = phone('20240008', 'Again'); let L; for (let i = 0; i < 4; i++) { L = lecture(be, be.app, { course: 'C' + i }); (i ? checkIn : come)(be, L, p, i < 3 ? { geo: null } : {}); } eq([flags(L.row(p)), L.row(p).status], [['REPEATED'], 'review']); });
});

describe('one phone, two students', () => {
  it('the second student is refused, kept for the teacher, and absent until accepted', () => {
    const { be, L, ali, mona } = setup(); come(be, L, ali); signUp(be, L, mona); const friend = Object.assign({}, mona, { secret: ali.secret, fp: ali.fp }); code(checkIn(be, L, friend), 'SAME_DEVICE_TWO_IDS'); has(L.row(mona), { status: 'blocked', flags: 'SAME_DEVICE_TWO_IDS', review_status: '' }); has(L.detail().summary, { present: 1, blocked: 1 }); has(L.row(ali), { status: 'ok' });
    eq(checkIn(be, L, mona).ok, true, 'from her own phone'); has(L.row(mona), { status: 'ok' }); eq(be.rows('AttCheckins').length, 2); has(L.detail().summary, { present: 2, blocked: 0 });
  });
  it('another browser on the same phone just after is refused as possibly the same phone', () => {
    const { be, L, ali, mona } = setup(); come(be, L, ali, { geo: north(0, 9) }); signUp(be, L, mona); const twin = Object.assign(phone(mona.id, ''), { fp: ali.fp }); be.wait({ minutes: 3 }); code(checkIn(be, L, twin, { geo: north(14, 9) }), 'POSSIBLE_SAME_PHONE'); has(L.row(mona), { status: 'blocked', flags: 'POSSIBLE_SAME_PHONE' });
  });
  it('but not later, or from another seat', () => {
    const { be, L, ali, mona } = setup(); come(be, L, ali, { geo: north(0, 9) }); signUp(be, L, mona); eq(checkIn(be, L, Object.assign(phone(mona.id, ''), { fp: ali.fp }), { geo: north(17, 9) }).ok, true); const s = phone('20240003', 'Sami'); signUp(be, L, s); be.wait({ seconds: 181 }); eq(checkIn(be, L, Object.assign(phone(s.id, ''), { fp: ali.fp }), { geo: north(1, 8) }).ok, true); ok(flags(L.row(s)).includes('NEW_DEVICE') && L.row(s).status === 'ok');
  });
  it('the same phone may check in different students on different days', () => { const { be, L, ali, mona } = setup(); come(be, L, ali); be.wait({ days: 1 }); const M = lecture(be); signUp(be, M, mona); eq(checkIn(be, M, Object.assign({}, mona, { secret: ali.secret })).ok, true); });
});

describe('asking for a phone change', () => {
  const ask = (be, L, p, o) => be.send('att_change_device', Object.assign({ ticket: L.scan(), student_id: p.id, new_secret: 'brand-new-phone', fp: 'new-make' }, o));
  const decide = (be, id, decision, who) => be.send('att_decide_request', { req_id: id, decision }, who || be.app);
  it('waits for the teacher once, and approval moves the student to the new phone', () => {
    const { be, L, ali } = setup(); signUp(be, L, ali); const r = ask(be, L, ali); has(r, { ok: true, status: 'pending' }); eq(ask(be, L, ali).req_id, r.req_id); has(be.rows('AttRequests')[0], { req_id: r.req_id, student_id: ali.id, new_secret_hash: sha256('brand-new-phone'), new_fp_hash: 'new-make', fp_match: 'false', status: 'pending', session_id: L.id, owner_user_id: 'ADMIN' }); eq(be.rows('AttRequests').length, 1);
    const l = be.send('att_requests', {}, be.app).requests; has(l[0], { req_id: r.req_id, status: 'pending', fp_match: false }); ok(!('new_secret_hash' in l[0])); eq(be.rows('AttDevices').length, 1);
    eq(decide(be, r.req_id, 'approve').ok, true); eq(be.rows('AttDevices').map(d => d.status), ['revoked', 'active']); eq(be.rows('AttStudents')[0].device_id, r && be.rows('AttRequests')[0].new_device_id); has(be.rows('AttRequests')[0], { status: 'approved', decided_at: '2026-12-01T10:00:00.000Z' }); code(decide(be, r.req_id, 'deny'), 'ALREADY_DECIDED');
    has(checkIn(be, L, Object.assign({}, ali, { secret: 'brand-new-phone', fp: 'new-make' })), { ok: true }); eq(flags(L.row(ali)), []);
  });
  it('denial changes no phone', () => { const { be, L, ali } = setup(); signUp(be, L, ali); eq(decide(be, ask(be, L, ali).req_id, 'deny').ok, true); eq(be.rows('AttDevices').map(d => d.status), ['active']); eq(be.rows('AttRequests')[0].status, 'denied'); });
  it('wrong ones are refused', () => { const { be, L, ali, mona } = setup(); [ali, mona].forEach(p => signUp(be, L, p)); code(ask(be, L, ali, { new_secret: ali.secret }), 'DEVICE_ALREADY_ACTIVE'); code(ask(be, L, ali, { new_secret: mona.secret }), 'DEVICE_BOUND_OTHER_ID'); code(ask(be, L, ali, { student_id: '55555' }), 'UNKNOWN_STUDENT'); code(ask(be, L, ali, { ticket: '' }), 'TICKET_EXPIRED'); code(ask(be, L, ali, { student_id: 'x' }), 'BAD_ID'); code(ask(be, L, ali, { new_secret: 'x' }), 'BAD_REQUEST'); code(decide(be, 'R-0', 'approve'), 'NO_REQUEST'); code(decide(be, 'R-0', 'maybe'), 'BAD_REQUEST'); eq(be.rows('AttRequests'), []); });
  it('goes to the teacher whose lecture was scanned last', () => { const be = open(), a = teacher(be, 'Dr A'), b = teacher(be, 'Dr B'), L = lecture(be, a), M = lecture(be, b), p = phone('20240001', 'Pola'); signUp(be, L, p); const r = ask(be, L, p); eq(be.send('att_requests', {}, a).requests.length, 1); eq(ask(be, M, p).req_id, r.req_id); eq([a, b].map(t => be.send('att_requests', {}, t).requests.length), [0, 1]); code(decide(be, r.req_id, 'approve', a), 'UNAUTHORIZED'); eq(decide(be, r.req_id, 'approve', b).ok, true); });
});
finish();
