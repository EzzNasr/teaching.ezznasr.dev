// A student says "I paid" for a lesson, and the owner or the teacher decides: on the dashboard or by a tap in Telegram.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, holds, paymentRow, row, refusesAndSavesNothing, cast, notTheOwner, lockedVideos, canWatch, proof, payLesson, paySub, decide, approve, getsInFirst, renameColumn, TELEGRAM } = require('./_people');
const A = S1 + '/loops', B = S1 + '/lists', SCI = SCI1 + '/chapter-1-lesson-1';
const ask = (be, who, o) => be.send('request_access', Object.assign(proof(), { lesson: A }, o), who);

describe('"I paid" for a lesson', () => {
  it('is saved with everything the owner needs, and the student sees that it is waiting', () => {
    const be = start({ props: Object.assign({ PAY_INSTRUCTIONS: 'Pay to 0101' }, TELEGRAM) }), sara = be.student('سارة'); lockedVideos(be, A); const n = be.telegram().length;
    has(be.send('get_video', { lesson: A, slot: 'lesson' }, sara), { locked: true, need: 'payment', request: null, pay_info: 'Pay to 0101' });
    const r = ask(be, sara, { reference: '01000000001', note: 'دفعت امبارح', txn_id: '0026573323', pay_method: 'instapay' }); has(r, { ok: true, status: 'pending' }); ok(/^p[0-9a-f]{8}$/.test(r.payment_id));
    eq(be.rows('Payments'), [{ payment_id: r.payment_id, phone: sara.phone, name: 'سارة', scope: A, reference: '01000000001', note: 'دفعت امبارح', status: 'pending', created_at: '2026-12-01 12:00:00', decided_at: '', pay_txn_id: '0026573323', pay_method: 'instapay' }]);
    eq(be.send('get_video', { lesson: A, slot: 'lesson' }, sara).request, 'pending');
    const m = be.telegram().slice(n); eq(m.map(x => x.chat), ['111']); ok(['سارة', sara.phone, '0026573323', '01000000001', 'InstaPay'].every(x => m[0].text.includes(x)), m[0].text);
    eq(m[0].body.reply_markup.inline_keyboard.flat().map(x => x.callback_data), ['ap:' + r.payment_id, 'rj:' + r.payment_id, 'fr:' + r.payment_id]);
  });

  it('pressed twice it is one request; after a rejection he may ask again', () => {
    const be = start({ props: TELEGRAM }), sara = be.student('Sara'), id = ask(be, sara).payment_id, n = be.telegram().length;
    const { result, saved } = be.savedDuring(() => ask(be, sara)); eq([result.ok, result.status, result.duplicate, result.payment_id, saved, be.telegram().length], [true, 'pending', true, id, false, n]);
    decide(be, id, 'reject'); eq(paymentRow(be, id).decided_at, '2026-12-01 12:00:00'); ok(ask(be, sara).payment_id !== id);
  });

  it('is not needed when the lesson is already open to him', () => {
    const be = start(), sara = be.student('Sara'); be.send('admin_grant_access', { phone: sara.phone, scope: S1 + '/*' }, be.owner);
    const { result, saved } = be.savedDuring(() => ask(be, sara)); has(result, { ok: true, status: 'active' }); eq(saved, false);
  });

  it('needs a session, a lesson, a reference and a transaction number', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'); payLesson(be, omar, B);
    [{ lesson: '' }, { lesson: S1 + '/*' }, { lesson: '*' }, { lesson: S1 + '#ch1' }, { reference: '  ' }, { txn_id: '' }, { txn_id: '12 34' }].forEach(o => refusesAndSavesNothing(be, 'request_access', Object.assign(proof(), { lesson: A }, o), sara, null, JSON.stringify(o)));
    [undefined, be.app, { creds: { student_id: omar.phone, session_token: sara.creds.session_token } }].forEach(p => refusesAndSavesNothing(be, 'request_access', Object.assign(proof(), { lesson: A }), p));
    const loose = start({ props: { PAY_TXN_OPTIONAL: 'yes' } }); has(ask(loose, loose.student('Sara'), { txn_id: '' }), { ok: true, status: 'pending' });
  });

  it('five may wait at a time, for each student apart', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'), ids = [1, 2, 3, 4, 5].map(i => payLesson(be, sara, S1 + '/x' + i));
    refusesAndSavesNothing(be, 'request_access', Object.assign(proof(), { lesson: S1 + '/x6' }), sara, /waiting/i); ok(payLesson(be, omar, S1 + '/x6')); approve(be, ids[0]); ok(payLesson(be, sara, S1 + '/x6'));
  });

  it('the text of a request never becomes a formula in the sheet', () => {
    const be = start(), sara = be.student('Sara'), r = ask(be, sara, { reference: '=1+1', note: '=HYPERLINK("x")' }); eq([paymentRow(be, r.payment_id).reference, paymentRow(be, r.payment_id).note], ['=1+1', '=HYPERLINK("x")']);
  });
});

describe('deciding', () => {
  it('approving opens that lesson for that student and closes the request for good', () => {
    const be = start(), sara = be.student('Sara'), omar = be.student('Omar'); lockedVideos(be, A, B); const id = payLesson(be, sara, A); be.wait({ hours: 2 });
    has(decide(be, id, 'approve', { days: 30 }), { ok: true, payment_id: id, phone: sara.phone, name: 'Sara', scope: A, expires_at: '2026-12-31', extended: false, status: 'approved' });
    eq(be.rows('Entitlements'), [{ phone: sara.phone, scope: A, expires_at: '2026-12-31', granted_at: '2026-12-01 14:00:00', source: 'payment:' + id }]); eq([paymentRow(be, id).status, paymentRow(be, id).decided_at], ['approved', '2026-12-01 14:00:00']);
    eq([canWatch(be, sara, A), canWatch(be, sara, B), canWatch(be, omar, A)], [true, false, false]);
    ['approve', 'reject', 'free'].forEach(d => refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: id, decision: d, days: 30 }, be.owner, /already approved/));
  });

  it('two decisions at the same moment: the first one counts, the second changes nothing', () => {
    ['approve', 'free', 'reject'].forEach(late => {
      const be = start(), sara = be.student('Sara'), id = payLesson(be, sara, A); approve(be, payLesson(be, sara, B), { scope: A, days: 5 });     // five days already, so a double would show
      const first = getsInFirst(be, () => decide(be, id, 'approve', { days: 10 })), second = decide(be, id, late, { days: 10 });
      has(first.answer, { ok: true, status: 'approved', expires_at: '2026-12-16' }, late); refused(second, /already approved/, late); eq([holds(be, sara.phone), paymentRow(be, id).status], [{ [A]: '2026-12-16' }, 'approved'], late);
    });
  });

  it('rejecting opens nothing; free opens it but is not a sale', () => {
    const be = start({ props: { REV_LESSON_PRICE_EGP: '50' } }), sara = be.student('Sara'); lockedVideos(be, A, B); const a = payLesson(be, sara, A), b = payLesson(be, sara, B);
    has(decide(be, a, 'reject'), { ok: true, status: 'rejected' }); has(decide(be, b, 'free'), { ok: true, status: 'free', scope: B, expires_at: '' }); eq([a, b].map(i => paymentRow(be, i).status), ['rejected', 'free']);
    eq([canWatch(be, sara, A), canWatch(be, sara, B)], [false, true]); eq(be.send('admin_revenue_report', {}, be.owner).totals.all_time, { amount: 0, count: 0 }); refused(decide(be, a, 'approve'), /already rejected/);
  });

  it('the owner may open more than was asked, or set the last day', () => {
    const be = start({ props: { DEFAULT_ACCESS_DAYS: '10' } }), sara = be.student('Sara'); approve(be, payLesson(be, sara, A), { scope: S1 + '/*', expires_at: '2027-02-01' }); eq(holds(be, sara.phone), { [S1 + '/*']: '2027-02-01' });
    const omar = be.student('Omar'); approve(be, payLesson(be, omar, A)); approve(be, payLesson(be, omar, B), { never: true }); eq(holds(be, omar.phone), { [A]: '2026-12-11', [B]: '' });
  });

  it('wrong decisions and other people are refused', () => {
    const be = start(), c = cast(be), id = payLesson(be, c.sara, A);
    [{ payment_id: id }, { payment_id: id, decision: 'maybe' }, { decision: 'approve' }, { payment_id: 'p00000000', decision: 'approve' }, { payment_id: id, decision: 'approve', scope: '../x' }, { payment_id: id, decision: 'approve', days: -1 }, { payment_id: id, decision: 'approve', expires_at: 'soon' }].forEach(d => refusesAndSavesNothing(be, 'admin_decide_payment', d, be.owner, null, JSON.stringify(d)));
    notTheOwner(be, c).forEach(([who, p]) => ['approve', 'free', 'reject'].forEach(d => refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: id, decision: d }, p, null, who + ' ' + d)));
  });

  it('the list shows what waits, or everything, newest first', () => {
    const be = start(), sara = be.student('Sara'), a = payLesson(be, sara, A, { reference: '00123' }); be.wait({ minutes: 5 }); const b = payLesson(be, sara, B), list = s => be.send('admin_list_payments', { status: s }, be.owner).payments;
    be.wait({ minutes: 5 }); approve(be, a); eq([list('pending'), list('approved'), list('all'), be.send('admin_list_payments', {}, be.owner).payments].map(l => l.map(p => p.payment_id)), [[b], [a], [b, a], [b]]);
    has(list('approved')[0], { phone: sara.phone, name: 'Sara', scope: A, reference: '00123', status: 'approved', created_at: '2026-12-01 12:00:00', decided_at: '2026-12-01 12:10:00' });
  });
});

describe('deciding from Telegram', () => {
  let update = 100;
  const HOOK = Object.assign({ TELEGRAM_WEBHOOK_SECRET: 'hook-secret' }, TELEGRAM);
  const tap = (be, data, o) => { o = o || {}; return be.raw(JSON.stringify({ update_id: o.update || ++update, callback_query: { id: 'q1', from: { id: Number(o.from || 111) }, data, message: { chat: { id: Number(o.chat || 111), type: 'private' }, message_id: 7, text: 'Payment' } } }), { tg: o.secret === undefined ? 'hook-secret' : o.secret }); };

  it('one tap approves, rejects or gives it free; a second tap changes nothing', () => {
    const be = start({ props: HOOK }), sara = be.student('Sara'); lockedVideos(be, A); const [a, b, c] = [A, B, S1 + '/x'].map(l => payLesson(be, sara, l)); be.wait({ minutes: 1 });
    tap(be, 'ap:' + a); tap(be, 'rj:' + b); tap(be, 'fr:' + c); eq([a, b, c].map(i => paymentRow(be, i).status), ['approved', 'rejected', 'free']); eq(holds(be, sara.phone), { [A]: '', [S1 + '/x']: '' }); ok(canWatch(be, sara, A));
    const pay = be.rows('Payments'), ent = be.rows('Entitlements'); be.wait({ minutes: 1 }); tap(be, 'rj:' + a); tap(be, 'ap:' + b); eq([be.rows('Payments'), be.rows('Entitlements')], [pay, ent]);
    ok(be.telegram().some(m => m.method === 'answerCallbackQuery'), 'the button stops spinning');
  });

  it('the request message is changed to say what was decided, also when it was decided on the dashboard', () => {
    const be = start({ props: HOOK }), sara = be.student('Sara'), id = payLesson(be, sara, A), n = be.telegram().length; ok(approve(be, id).tg_settled, 'the reply says the message was changed');
    const m = be.telegram().slice(n).filter(x => /^editMessage/.test(x.method)); eq(m.length, 1); ok(/Approved/.test(m[0].text), m[0].text);
  });

  it('a wrong secret, another person or another chat decides nothing', () => {
    const be = start({ props: HOOK }), sara = be.student('Sara'), id = payLesson(be, sara, A);
    [{ secret: 'wrong' }, { secret: '' }, { from: 999, chat: 999 }].forEach(o => { tap(be, 'ap:' + id, o); eq(paymentRow(be, id).status, 'pending', JSON.stringify(o)); }); tap(be, 'ap:p00000000'); tap(be, 'zz:' + id); eq([paymentRow(be, id).status, be.rows('Entitlements').length], ['pending', 0]);
  });

  it('a teacher linked to Telegram gets and decides the requests of his subject only', () => {
    const be = start({ props: Object.assign({ PAY_INSTRUCTIONS_SCIENCE: 'x' }, HOOK) }), c = cast(be); be.seed('TeacherTelegram', ['teacher_id', 'chat_id', 'linked_at'], [{ teacher_id: c.science.phone, chat_id: '222', linked_at: '2026-11-01 10:00:00' }]);
    const chats = f => { const n = be.telegram().length, id = f(); return [id, be.telegram().slice(n).filter(m => m.method === 'sendMessage').map(m => m.chat)]; };
    const [sci, to1] = chats(() => paySub(be, c.sara, SCI1, { item_type: 'chapter', chapter: 1 })), [prog, to2] = chats(() => payLesson(be, c.omar, A)); ok(to1.includes('222'), 'the science request reached him: ' + to1); ok(!to2.includes('222'), 'the programming one did not');
    tap(be, 'ap:' + prog, { from: 222, chat: 222 }); eq(paymentRow(be, prog).status, 'pending'); tap(be, 'ap:' + sci, { from: 222, chat: 222 }); eq(paymentRow(be, sci).status, 'approved');
    eq(be.send('p4_admin_list_teachers', {}, be.owner).teachers.find(t => t.phone === c.science.phone).telegram, true);
  });
});
describe('a damaged list of payments', () => {
  it('approving is refused and opens nothing when a column of the payments was renamed', () => {
    const be = start(), sara = be.student('Sara'), id = payLesson(be, sara, S1 + '/loops'); renameColumn(be, 'Payments', 'decided_at', 'decided on');
    refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: id, decision: 'approve' }, be.owner);
    eq(holds(be, sara.phone), {});
  });
});
finish();
