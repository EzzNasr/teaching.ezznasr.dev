// "Forgot password?": a code goes by WhatsApp to a number on the account; when that is not possible the owner decides.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { TELEGRAM, PHONE, device, ownerAssistant, teacherAssistant, allRefused, tap, buttons, key, account } = require('./_people');

const open = props => start({ props: Object.assign({ SUPPORT_WA: '201055500000', SUPPORT_WA_SESSION: 'support' }, PHONE, TELEGRAM, { WA_DEVICE_SESSIONS: 'ezz-main,support' }, props) });
const out = (be, results, o) => be.send('admin_fu2_sr_out', Object.assign({ session: 'support', results: results || [] }, o), device);
const ask = (be, s, to) => be.send('reset_start', { phone: s.phone || s, to: to || 'own' });
const status = (be, request) => be.send('reset_status', { request }).status;
const codeIn = item => { const m = /\b(\d{6})\b/.exec(item.text); return m && m[1]; };
const finishIt = (be, request, code, password) => be.send('reset_finish', { request, code, new_password_hash: be.password(password || 'brand-new') });
const asks = be => be.telegram().filter(t => /طلب يدوي/.test(t.text));
/** A code asked for, sent, and read by the student. */
const sent = (be, s, to) => { out(be); const r = ask(be, s, to), item = out(be).items[0]; out(be, [{ id: item.id, ok: true }]); return { request: r.request, code: codeIn(item), item, r }; };
const wrong = code => (code === '111111' ? '222222' : '111111');

describe('a code by WhatsApp', () => {
  it('goes to the number on the account, and lets the student choose a new password once', () => {
    const be = open(), sara = be.student('سارة Ali 99', { phone: '01000000002', parent_phone: '01100000009' }); out(be);
    const r = ask(be, sara); has(r, { ok: true, minutes: 15, left: 1 }); ok(r.request.length >= 32);
    eq(status(be, r.request), 'queued'); refused(finishIt(be, r.request, '123456'), /hasn't been sent/);
    const item = out(be).items[0]; eq(item.to, '201000000002'); const code = codeIn(item); ok(code, 'a six-digit code');
    ok(item.text.includes('سارة Ali') && !item.text.replace(code, '').includes('99'), 'only letters of the name');
    ok(!JSON.stringify(r).includes(code), 'the browser is never told the code');
    eq(status(be, r.request), 'sending'); out(be, [{ id: item.id, ok: true }]); eq(status(be, r.request), 'sent');
    const done = finishIt(be, r.request, ' ' + code + ' ');
    has(done, { ok: true, student_id: sara.phone, student_name: 'سارة Ali 99', year: 'Senior 2', parent_phone: '01100000009', is_admin: false });
    has(be.send('check_session', {}, { creds: { student_id: done.student_id, session_token: done.session_token } }), { valid: true });
    has(be.send('check_session', {}, sara), { valid: false }, 'other devices are signed out');
    refused(be.signIn(sara).login); has(be.signIn(Object.assign({}, sara, { password: 'brand-new' })).login, { ok: true });
    refused(finishIt(be, r.request, code, 'third'), /ended/); eq(status(be, r.request), 'used');
    has(be.signIn(Object.assign({}, sara, { password: 'brand-new' })).login, { ok: true });
  });

  it('ends the pause after too many wrong passwords, so the student can sign in anywhere at once', () => {
    const be = open(), sara = be.student('Sara'), bad = Object.assign({}, sara, { password: 'forgotten' }), renewed = Object.assign({}, sara, { password: 'brand-new' }); for (let i = 0; i < 10; i++) refused(be.signIn(bad).login, /Incorrect password/); refused(be.signIn(sara).login, /Too many wrong passwords/);
    const c = sent(be, sara); refused(be.signIn(sara).login, /Too many wrong passwords/); has(finishIt(be, c.request, c.code), { ok: true }); has(be.signIn(renewed).login, { ok: true });
  });

  it('is saved without the secret, and the code is wiped when it is over', () => {
    const be = open(), sara = be.student('Sara', { phone: '01000000002' }), c = sent(be, sara), row = () => be.rows('ResetRequests')[0];
    eq(be.columns('ResetRequests'), ['id', 'code', 'phone', 'name', 'status', 'created_at', 'created_ms', 'decided_ms', 'by', 'note', 'kind', 'to', 'tries']);
    has(row(), { code: c.code, phone: '01000000002', name: 'Sara', status: 'sent', created_at: '2026-12-01 12:00:00', created_ms: String(Date.parse(be.NOW)), kind: 'code', to: 'own', tries: '0', by: 'auto' });
    ok(row().id !== c.request && !JSON.stringify(row()).includes(c.request));
    finishIt(be, c.request, c.code); has(row(), { status: 'used', code: '' });
  });

  it('can go to the parent instead', () => {
    const be = open(), sara = be.student('Sara', { parent_phone: '01100000009' }), c = sent(be, sara, 'parent'); eq(c.item.to, '201100000009'); has(finishIt(be, c.request, c.code), { ok: true });
    const same = be.student('Omar', { phone: '01000000077', parent_phone: '01000000077' }); refused(ask(be, same, 'parent'), /no parent's number/i);
    refused(be.send('reset_start', { phone: sara.phone }), /refresh/i);
  });

  it('a wrong code is refused, and the fifth wrong one ends it', () => {
    const be = open(), sara = be.student('Sara'), c = sent(be, sara);
    for (let i = 1; i <= 4; i++) { refused(finishIt(be, c.request, wrong(c.code)), /Wrong code/); eq(be.rows('ResetRequests')[0].tries, String(i)); }
    refused(finishIt(be, c.request, wrong(c.code)), /Start again/); eq(status(be, c.request), 'locked');
    refused(finishIt(be, c.request, c.code), /Start again/); has(be.signIn(sara).login, { ok: true });
  });

  it('after four wrong tries the right code still works', () => {
    const be = open(), c = sent(be, be.student('Sara')); for (let i = 0; i < 4; i++) finishIt(be, c.request, wrong(c.code)); has(finishIt(be, c.request, c.code), { ok: true });
  });

  it('works for fifteen minutes after it was sent', () => {
    const be = open(), a = sent(be, be.student('A')); be.wait({ minutes: 15 }); has(finishIt(be, a.request, a.code), { ok: true });
    const b = sent(be, be.student('B')); be.wait({ minutes: 15, seconds: 1 }); eq(status(be, b.request), 'expired'); refused(finishIt(be, b.request, b.code), /ended/);
  });

  it('is of no use in another browser or for another student', () => {
    const be = open(), sara = be.student('Sara'), omar = be.student('Omar'), a = sent(be, sara), b = sent(be, omar);
    refused(finishIt(be, 'f'.repeat(64), a.code)); refused(finishIt(be, '', a.code)); refused(finishIt(be, be.rows('ResetRequests')[0].id, a.code));
    if (a.code !== b.code) refused(finishIt(be, b.request, a.code), /Wrong code/);
    eq(status(be, 'nothing'), 'expired'); refused(be.send('reset_finish', { request: a.request, code: a.code, new_password_hash: 'plain text' }));
    [sara, omar].forEach(p => has(be.signIn(p).login, { ok: true }));
  });

  it('is handed to the phone once, and never late', () => {
    const be = open(), sara = be.student('Sara'), omar = be.student('Omar'); out(be);
    const r = ask(be, sara); eq(out(be).items.length, 1); eq(out(be).items, []); be.wait({ minutes: 1 }); eq(out(be).items, []); eq(status(be, r.request), 'sending');
    const late = ask(be, omar); be.wait({ minutes: 3, seconds: 1 }); eq(out(be).items, []); eq(status(be, late.request), 'failed');
    has(out(be), { ok: true }); has(ask(be, omar), { left: 1 }, 'one that never went does not count');
  });

  it('two a day for one student, whatever the number; again the next day', () => {
    const be = open(), sara = be.student('Sara'); eq(sent(be, sara).r.left, 1); eq(sent(be, sara, 'parent').r.left, 0);
    const third = ask(be, sara); has(third, { ok: true, manual: 'limit' }); ok(!third.request); eq(be.rows('ResetRequests').length, 2);
    ok(ask(be, be.student('Omar')).request, 'another student is not affected');
    be.wait({ days: 1 }); out(be); ok(ask(be, sara).request);
  });

  it('a number that is not on WhatsApp is told apart from other failures', () => {
    const be = open(), sara = be.student('Sara'); out(be); const note = r => be.send('reset_status', { request: r.request }).note;
    const a = ask(be, sara); out(be, [{ id: out(be).items[0].id, ok: false, error: 'not on WhatsApp' }]); eq([status(be, a.request), note(a)], ['failed', 'no_whatsapp']);
    const b = ask(be, sara); out(be, [{ id: out(be).items[0].id, ok: false, error: 'socket closed' }]); eq([status(be, b.request), note(b)], ['failed', 'not_sent']);
  });

  it('a report about a code that is already used changes nothing', () => {
    const be = open(), c = sent(be, be.student('Sara')); finishIt(be, c.request, c.code);
    const x = be.savedDuring(() => out(be, [{ id: c.item.id, ok: false, error: 'late' }, { id: 'x', ok: true }])); has(x.result, { ok: true, items: [] }); eq(x.saved, false);
  });

  it('sixty codes a day in all, to keep the number safe', () => {
    const be = open(), list = Array.from({ length: 31 }, (_, i) => be.student('S' + i)); let made = 0;
    for (let i = 0; i < 30; i++) for (let k = 0; k < 2; k++) { const c = sent(be, list[i]); if (c.request) made++; if (made % 20 === 0) be.wait({ minutes: 61 }); }
    eq(made, 60); out(be); has(ask(be, list[30]), { manual: 'busy' });
  });

  it('rows are cleaned up after thirty days', () => {
    const be = open(), a = be.student('A'); sent(be, a); be.wait({ days: 29 }); sent(be, a); eq(be.rows('ResetRequests').length, 2); be.wait({ days: 2 }); sent(be, a); eq(be.rows('ResetRequests').length, 2);
  });
});

describe('who can use it', () => {
  it('an unknown number, the owner, a teacher and assistants are refused, by code and by request', () => {
    const be = open(), t = be.teacher('Mr. Adam', 'math'), staff = [be.owner, t, ownerAssistant(be), teacherAssistant(be, t)]; out(be);
    refused(ask(be, '01055555555'), /No account/); refused(be.send('reset_start', { to: 'own' }), /Missing/);
    staff.forEach(p => ['reset_start', 'reset_manual'].forEach(a => { const x = be.savedDuring(() => be.send(a, { phone: p.phone, to: 'own' })); refused(x.result, /can't be reset/, p.name); eq(x.saved, false); }));
    eq(asks(be).length, 0);
  });

  it('a student who became staff meanwhile gets no code and cannot finish', () => {
    const be = open(), a = be.student('A'), b = be.student('B'), staff = p => be.edit('Students', { phone: p.phone }, { role: 'assistant' });
    const c = sent(be, a); staff(a); refused(finishIt(be, c.request, c.code), /can't be reset/); has(be.signIn(a).login, { ok: true });
    const r = ask(be, b); staff(b); eq(out(be).items, []); eq(status(be, r.request), 'failed');
  });

  it('switched off (no support number): the old way with the parent number works, and only then', () => {
    const old = (be, s, parent) => be.send('reset_password', { phone: s.phone, parent_phone: parent || s.parent, new_password_hash: be.password('brand-new') });
    const off = open({ SUPPORT_WA: null }), s = off.student('Sara'); has(ask(off, s), { ok: true, off: true }); has(off.send('reset_manual', { phone: s.phone }), { off: true }); has(off.send('support_info', {}), { ok: true, wa: '' });
    refused(old(off, s, '01200000000')); has(old(off, s), { ok: true });
    const on = open(), t = on.student('Sara'); refused(old(on, t)); has(on.signIn(t).login, { ok: true });
    has(on.send('support_info', {}), { ok: true, name_en: 'Platform Technical Support', name_ar: 'الدعم الفني', wa: '201055500000' });
  });

  it('only the phone that runs the support number gets codes', () => {
    const be = open(), s = be.student('Sara'); out(be); ask(be, s);
    allRefused(be, { nobody: null, student: s, owner: be.owner, app: be.app, 'a wrong key': { creds: { wa_token: 'x' } } }, 'admin_fu2_sr_out', { session: 'support' });
    refused(out(be, [], { session: 'ezz-main' })); eq(out(be).items.length, 1);
    const other = open({ WA_DEVICE_SESSIONS: 'ezz-main' }); refused(out(other));
  });
});

describe('asking the owner instead', () => {
  const offline = () => { const be = open(), sara = be.student('Sara <b>', { phone: '01000000002', parent_phone: '01100000009' }); return { be, sara }; };
  const manual = (be, s) => be.send('reset_manual', { phone: s.phone });

  it('is possible when the support phone is off; the owner approves on Telegram and the student chooses a password', () => {
    const { be, sara } = offline(); has(ask(be, sara), { manual: 'offline' });
    const r = manual(be, sara); has(r, { ok: true, hours: 24 }); ok(/^\d{4}$/.test(r.ref));
    const t = asks(be); eq(t.length, 1); eq([t[0].token, t[0].chat], ['main-bot', '4242']);
    ['Sara &lt;b&gt;', '01000000002', '01100000009', r.ref].forEach(x => ok(t[0].text.includes(x), x));
    eq(status(be, r.request), 'pending'); refused(finishIt(be, r.request), /hasn't been approved/); refused(finishIt(be, r.request, r.ref), /hasn't been approved/);
    const b = buttons(t[0]); tap(be, b['✅ Approve']); eq(status(be, r.request), 'verified');
    has(be.rows('ResetRequests')[0], { kind: 'manual', status: 'verified', by: 'owner', note: 'offline' });
    has(finishIt(be, r.request), { ok: true, student_id: '01000000002' }); refused(finishIt(be, r.request, '', 'again')); has(be.signIn(Object.assign({}, sara, { password: 'brand-new' })).login, { ok: true });
  });

  it('a denied request is over', () => {
    const { be, sara } = offline(), r = manual(be, sara), b = buttons(asks(be)[0]); tap(be, b['❌ Deny']); eq(status(be, r.request), 'rejected'); refused(finishIt(be, r.request));
    tap(be, b['✅ Approve']); eq(status(be, r.request), 'rejected', 'the first answer stands');
  });

  it('a tap by anybody else, or without the bot\'s secret, does nothing', () => {
    const { be, sara } = offline(), r = manual(be, sara), yes = buttons(asks(be)[0])['✅ Approve'];
    tap(be, yes, { from: 999 }); tap(be, yes, { query: { tg: 'guess' } }); tap(be, yes, { query: { tg: undefined } }); tap(be, yes, { query: { bot: 'math' } }); eq(status(be, r.request), 'pending');
  });

  it('the support page shows what waits, and decides it', () => {
    const { be, sara } = offline(), r = manual(be, sara), list = () => be.send('admin_fu2_sr_list', {}, be.owner), row = list().rows[0];
    has(list(), { ok: true, wa: '201055500000', session: 'support', online: false });
    has(row, { kind: 'manual', name: 'Sara <b>', status: 'pending', created_at: '2026-12-01 12:00:00', code: r.ref, phone: '01000000002', parent_phone: '01100000009' });
    has(be.send('admin_fu2_sr_decide', { id: row.id, approve: true }, be.owner), { ok: true, status: 'verified' }); eq(status(be, r.request), 'verified');
    refused(be.send('admin_fu2_sr_decide', { id: row.id, approve: false }, be.owner), /no longer waiting/); refused(be.send('admin_fu2_sr_decide', { id: 'zz', approve: true }, be.owner));
    ok(be.rows('AuditLog').some(a => a.action === 'admin_fu2_sr_decide' && key(a.target) === key(sara)));
    ok(!('code' in list().rows[0]), 'numbers and codes are shown only while it waits');
  });

  it('a code on its way is listed without the code itself', () => {
    const be = open(), c = sent(be, be.student('Sara')), l = be.send('admin_fu2_sr_list', {}, be.owner); has(l, { online: true }); eq(l.rows[0].status, 'sent'); ok(!JSON.stringify(l).includes(c.code));
    be.wait({ seconds: 201 }); has(be.send('admin_fu2_sr_list', {}, be.owner), { online: false }, 'the phone has been quiet');
  });

  it('is not possible while a code can still be sent', () => {
    const be = open(), sara = be.student('Sara'); out(be); refused(manual(be, sara), /WhatsApp first/); eq(asks(be).length, 0);
    const r = ask(be, sara); refused(manual(be, sara), /WhatsApp first/); out(be, [{ id: out(be).items[0].id, ok: false, error: 'x' }]); eq(status(be, r.request), 'failed'); has(manual(be, sara), { ok: true });
  });

  it('is offered after the two codes of the day, three times at most', () => {
    const be = open(), sara = be.student('Sara'); sent(be, sara); sent(be, sara);
    for (let i = 0; i < 3; i++) has(manual(be, sara), { ok: true }); refused(manual(be, sara), /Too many/); eq(asks(be).length, 3);
    eq(new Set(be.rows('ResetRequests').filter(r => r.kind === 'manual').map(r => r.code)).size, 3, 'each has its own number');
    be.wait({ days: 1 }); has(manual(be, sara), { ok: true });
  });

  it('waits a day for the owner, and once approved a day for the student', () => {
    const { be, sara } = offline(), a = manual(be, sara); be.wait({ hours: 24, seconds: 1 }); eq(status(be, a.request), 'expired'); tap(be, buttons(asks(be)[0])['✅ Approve']); eq(status(be, a.request), 'expired');
    const b = manual(be, sara), yes = buttons(asks(be)[1])['✅ Approve']; be.wait({ hours: 23 }); tap(be, yes); be.wait({ hours: 24 }); eq(status(be, b.request), 'verified'); be.wait({ seconds: 1 }); eq(status(be, b.request), 'expired'); refused(finishIt(be, b.request));
  });
});

describe('the support number', () => {
  it('is set and cleared by the owner', () => {
    const be = open({ SUPPORT_WA: null, SUPPORT_WA_SESSION: null }), set = o => be.send('admin_fu2_sr_set', o, be.owner);
    has(set({ wa: '010 5550 0000', session: ' Support ' }), { ok: true, wa: '201055500000', session: 'support' }); eq(be.send('support_info', {}).wa, '201055500000');
    refused(set({ wa: '0105' })); refused(set({ wa: '01055500000', session: 'my phone' })); has(be.send('support_info', {}), { wa: '201055500000' });
    has(set({ wa: '', session: '' }), { wa: '', session: '' }); has(ask(be, be.student('S')), { off: true });
  });

  it('nobody but the owner sees or changes any of it', () => {
    const be = open(), t = be.teacher('T', 'math'), s = be.student('S'); be.send('reset_manual', { phone: s.phone }); const id = be.rows('ResetRequests')[0].id;
    [['admin_fu2_sr_list', {}], ['admin_fu2_sr_decide', { id, approve: true }], ['admin_fu2_sr_set', { wa: '' }]].forEach(([a, d]) => allRefused(be, { nobody: null, student: s, teacher: t, assistant: ownerAssistant(be), "teacher's assistant": teacherAssistant(be, t), phone: device }, a, d));
    has(be.send('support_info', {}), { wa: '201055500000' });
  });
});
finish();
