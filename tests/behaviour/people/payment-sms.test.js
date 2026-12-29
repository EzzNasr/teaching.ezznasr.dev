// The payment SMS that the owner's phone forwards: reading it, matching it to one request, and never counting it twice.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, holds, paymentRow, row, refusesAndSavesNothing, tag, lockedVideos, canWatch, payLesson, paySub, decide, getsInAtTurn, TELEGRAM } = require('./_people');
const KEY = 'invented-key-0123456789', KEY2 = 'another-phone-9876543210';
const shop = (mode, props) => {
  const be = start({ props: Object.assign({ PAYMENT_SOURCE_KEYS: 'iphone:' + KEY + ', android:' + KEY2, AUTO_APPROVE: mode, TELEGRAM_WEBHOOK_SECRET: 'hook-secret' }, TELEGRAM, props) });
  tag(be, S1 + '/intro', 1, 1); tag(be, S1 + '/lists', 2, 1); lockedVideos(be, S1 + '/intro', S1 + '/lists'); be.balance = 1000; return be;
};
const vf = (amount, from, txn, balance) => `تم استلام مبلغ ${amount.toFixed(2)} جنيه من رقم ${from} رقم العملية ${txn} رصيدك الحالي ${balance.toFixed(2)} جنيه فودافون كاش`;
const forward = (be, text, o) => be.send('payment_notice', Object.assign({ source_key: KEY, text, received_at: '2026-12-01T12:05:00+02:00' }, o));
/** Money arrives on the Vodafone wallet, with the right balance after it. */
const arrives = (be, amount, from, txn) => { be.balance += amount; const r = forward(be, vf(amount, from, txn, be.balance)); ok(r.ok, JSON.stringify(r)); return r; };
/** An older SMS, so the next one has a balance to continue from. */
const first = be => { arrives(be, 5, '01066666666', '900000000001'); be.edit('PayTxns', { txn_id: '900000000001' }, { status: 'used' }); };
const chapter = (be, who, n, o) => paySub(be, who, S1, Object.assign({ item_type: 'chapter', chapter: n }, o));
const sms = (be, txn) => row(be, 'PayTxns', { txn_id: txn })[0];
let update = 500;
const tap = (be, data) => be.raw(JSON.stringify({ update_id: ++update, callback_query: { id: 'q', from: { id: 111 }, data, message: { chat: { id: 111 }, message_id: 9, text: 'x' } } }), { tg: 'hook-secret' });
const lastMessage = be => be.telegram().filter(m => m.method === 'sendMessage').pop();

describe('writing the SMS down', () => {
  it('saves who paid, how much and the balance, once', () => {
    const be = shop('off'), text = vf(250, '01012345678', '025512345678', 1250);
    has(forward(be, text), { ok: true, txn_id: '025512345678', status: 'unused', chain: 'start', mode: 'off' });
    has(sms(be, '025512345678'), { source: 'iphone', wallet: 'vf', direction: 'in', amount: 250, from_phone: '01012345678', balance_after: 1250, chain: 'start', received_at: '2026-12-01T12:05:00+02:00', status: 'unused', payment_id: '', note: '', raw_text: text });
    [forward(be, text), forward(be, text, { source_key: KEY2 }), forward(be, vf(999, '01099999999', '25512345678', 5))].forEach(r => { eq(r.ok && r.duplicate, true); }); eq(be.rows('PayTxns').length, 1);
  });

  it('only a phone with its own key may send, and only with a text', () => {
    const be = shop('on'), text = vf(250, '01012345678', '025512345678', 1250);
    ['', 'iphone', 'wrong-key-0123456789', KEY.slice(0, 10), 'iphone:' + KEY].forEach(k => refusesAndSavesNothing(be, 'payment_notice', { source_key: k, text }, null, null, k)); refusesAndSavesNothing(be, 'payment_notice', { source_key: KEY, text: '  ' }); refusesAndSavesNothing(be, 'payment_notice', { text }, be.student('Sara'));
    const short = start({ props: { PAYMENT_SOURCE_KEYS: 'iphone:short' } }); refusesAndSavesNothing(short, 'payment_notice', { source_key: 'short', text });
    delete be.world.props.PAYMENT_SOURCE_KEYS; refused(forward(be, text));
  });

  it('reads the wordings of the wallets in Arabic and English', () => {
    const be = shop('off'), read = text => { const r = forward(be, text), s = sms(be, r.txn_id) || row(be, 'PayTxns', { raw_text: text })[0]; return [s.direction, s.amount, s.from_phone, s.balance_after, s.status]; };
    eq(read('تم استلام مبلغ ٢٥٠ جنيه من رقم ٠١٠١٢٣٤٥٦٧٨ المسجل بإسم سارة رصيدك الحالي: ١٢٥٠.٥٠ جنيه رقم العملية: ١٢٣٤٥٦٧٨٩ فودافون كاش'), ['in', 250, '01012345678', 1250.5, 'unused']);
    eq(read('تم استلام مبلغ 300.00 جنيه من SOMEONE-01212345678، رصيدك الحالي 465.92 جنية، رقم المعاملة 250011112222 اورنچ كاش'), ['in', 300, '01212345678', 465.92, 'unused']);
    eq(read('450 L.E were successfully transferred to 01212345678, the transfer fee is 2.25 LE, your current Vodafone Cash balance is 28.65 L.E. Transaction ID: 026500001111'), ['out', 450, '', 28.65, 'ignored']);
    eq(read('تم إضافة تحويل لحظي لحسابكم رقم xxx بمبلغ 75 جم من SOMEONE رقم مرجعي 480211112222'), ['in', 75, '', '', 'unused']);
    eq(be.rows('PayTxns').map(s => s.wallet), ['vf', 'orange', 'vf', 'instapay']);
    eq(read('You have received EGP 1,000.00 from 01212345678. Transaction ID: 555666777. Your balance is EGP 2,500.75'), ['in', 1000, '01212345678', 2500.75, 'unused']);
    eq(read('تم تحويل مبلغ 100 جنيه الى رقم 01112345678 رقم العملية 888999000 رصيدك الحالي 1149 جنيه'), ['out', 100, '', 1149, 'ignored']);
    eq(read('رمز التحقق الخاص بك 123456')[4], 'unread');
  });

  it('a text it cannot read is kept and shown to the owner; nothing is matched', () => {
    const be = shop('on'), r = forward(be, 'عرض خاص: <b>باقات</b> جديدة'); has(r, { ok: true, status: 'unread' }); const m = lastMessage(be); ok(m.text.includes('&lt;b&gt;باقات'), m.text); has(row(be, 'PayTxns', { txn_id: r.txn_id })[0], { status: 'unread', raw_text: 'عرض خاص: <b>باقات</b> جديدة' });
    eq(forward(be, 'عرض خاص: <b>باقات</b> جديدة').duplicate, true);
  });

  it('the balance is followed for each wallet and each phone apart, money out included', () => {
    const be = shop('off'), chain = (t, o) => forward(be, t, o).chain;
    eq([chain(vf(100, '01012345678', '700000001', 1100)), chain(vf(50, '01012345678', '700000002', 1150)), chain('تم تحويل مبلغ 100 جنيه الى رقم 01112345678 رقم العملية 700000003 رصيدك الحالي 1049 جنيه فودافون كاش'), chain(vf(50, '01012345678', '700000004', 1099)), chain(vf(50, '01012345678', '700000005', 5000)), chain(vf(50, '01012345678', '700000006', 5050)), chain(vf(50, '01012345678', '700000007', 60), { source_key: KEY2 })],
      ['start', 'ok', 'ok', 'ok', 'break', 'ok', 'start']);
    const orange = (txn, balance) => 'تم استلام مبلغ 50.00 جنيه من SOMEONE-01212345678، رصيدك الحالي ' + balance + ' جنية، رقم المعاملة ' + txn + ' اورنچ كاش';
    eq([chain(orange('800000001', 400)), chain(vf(50, '01012345678', '700000008', 5100)), chain(orange('800000002', 450)), chain(orange('800000003', 5150)), chain(vf(50, '01012345678', '700000009', 5150)), chain(vf(50, '01012345678', '700000010', 110), { source_key: KEY2 })],
      ['start', 'ok', 'ok', 'break', 'ok', 'ok'], 'the Orange wallet has its own balance');
  });
});

describe('approving by itself', () => {
  it('a transaction ID typed with Arabic digits is the same ID', () => {
    ['٠٢٥٥١٢٣٤٥٦٧٨', '۰۲۵۵۱۲۳۴۵۶۷۸'].forEach(typed => {
      const be = shop('on'), sara = be.student('Sara'); first(be); arrives(be, 250, '01012345678', '025512345678');
      const r = be.send('request_subscription', { grade: S1, item_type: 'chapter', chapter: 1, reference: '01012345678', txn_id: typed }, sara);
      has(r, { ok: true, auto_approved: true }, typed); eq(paymentRow(be, r.payment_id).pay_txn_id, '025512345678', typed);
    });
  });
  it('money for one request opens exactly that request, whichever came first', () => {
    [true, false].forEach(requestFirst => {
      const be = shop('on'), sara = be.student('Sara'), omar = be.student('Omar'); first(be); let id, r;
      const request = () => be.send('request_subscription', { grade: S1, item_type: 'chapter', chapter: 1, reference: '01012345678', txn_id: '025512345678' }, sara);
      if (requestFirst) { id = request().payment_id; r = arrives(be, 250, '01012345678', '025512345678'); has(r, { match: 'approved', payment_id: id }); } else { eq(arrives(be, 250, '01012345678', '025512345678').match, 'none'); r = request(); has(r, { ok: true, auto_approved: true }); id = r.payment_id; }
      has(paymentRow(be, id), { status: 'approved', decided_at: '2026-12-01 12:00:00' }); has(sms(be, '025512345678'), { status: 'used', payment_id: id, note: 'auto-approved 2026-12-01 12:00:00' });
      eq(row(be, 'Entitlements', { phone: sara.phone }).map(e => [e.scope, e.expires_at, e.source]), [[S1 + '#ch1', '2027-08-01', 'payment:' + id]]); eq([canWatch(be, sara, S1 + '/intro'), canWatch(be, sara, S1 + '/lists'), canWatch(be, omar, S1 + '/intro')], [true, false, false]);
    });
  });

  it('the number he paid from is enough, in either box and however it is typed', () => {
    [{ reference: '+20 101 234 5678', txn_id: 'NOTSURE' }, { reference: 'x', txn_id: '01012345678' }, { reference: '010-1234-5678', txn_id: '999999999' }, { reference: '٠١٠١٢٣٤٥٦٧٨', txn_id: 'NOTSURE' }].forEach(o => {
      const be = shop('on'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, o); has(arrives(be, 250, '01012345678', '025512345678'), { match: 'approved', payment_id: id }, JSON.stringify(o));
    });
  });

  it('the same SMS sent again never approves a second request', () => {
    const be = shop('on'), sara = be.student('Sara'), omar = be.student('Omar'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }); arrives(be, 250, '01012345678', '025512345678');
    const other = chapter(be, omar, 1, { reference: '01012345678', txn_id: '025512345678' }), before = [be.rows('Payments'), be.rows('PayTxns'), be.rows('Entitlements')];
    const text = vf(250, '01012345678', '025512345678', be.balance); for (let i = 0; i < 3; i++) { be.wait({ hours: 1 }); eq(forward(be, text, { received_at: 'later' + i }).duplicate, true); } forward(be, text.replace('025512345678', '25512345678'), { source_key: KEY2 });
    eq([be.rows('Payments'), be.rows('PayTxns'), be.rows('Entitlements')], before); eq([paymentRow(be, id).status, paymentRow(be, other).status, holds(be, omar.phone)], ['approved', 'pending', {}]);
    const again = chapter(be, sara, 2, { reference: '01012345678', txn_id: '025512345678' }); eq(paymentRow(be, again).status, 'pending', 'nor a second request of the same student');
  });

  it('waits for the owner when the amount, the balance or the wallet is not sure', () => {
    const wait = (what, prepare, money, props) => { const be = shop('on', props), sara = be.student('Sara'); prepare(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }), r = money(be);
      has(r, { ok: true, match: 'manual_check', payment_id: id }, what); eq([paymentRow(be, id).status, sms(be, r.txn_id).status, holds(be, sara.phone)], ['pending', 'unused', {}], what); ok(lastMessage(be).body.reply_markup.inline_keyboard.flat().some(b => b.callback_data.startsWith('ap:' + id)), what + ': the owner gets the buttons'); };
    wait('too little', first, be => arrives(be, 249, '01012345678', '025512345678')); wait('too much', first, be => arrives(be, 251, '01012345678', '025512345678')); wait('first SMS', () => 0, be => arrives(be, 250, '01012345678', '025512345678'));
    wait('balance does not fit', first, be => forward(be, vf(250, '01012345678', '025512345678', 9999))); wait('no balance', first, be => forward(be, 'تم استلام مبلغ 250 جنيه من رقم 01012345678 رقم العملية 025512345678 فودافون كاش'));
    wait('no transaction number', first, be => { be.balance += 250; return forward(be, 'تم استلام مبلغ 250 جنيه من رقم 01012345678 رصيدك الحالي ' + be.balance + ' جنيه فودافون كاش'); });
  });

  it('money on another wallet in between does not hold a payment up', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); has(forward(be, 'تم استلام مبلغ 300.00 جنيه من SOMEONE-01212345678، رصيدك الحالي 465.92 جنية، رقم المعاملة 250011112222 اورنچ كاش'), { ok: true, chain: 'start' });
    const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }); has(arrives(be, 250, '01012345678', '025512345678'), { match: 'approved', payment_id: id }); eq(paymentRow(be, id).status, 'approved');
  });

  it('a father who pays for two children: each payment uses up its own SMS only', () => {
    const be = shop('on', { PAY_INSTRUCTIONS_SCIENCE: 'x' }), sara = be.student('Sara'), omar = be.student('Omar'), father = '01012345678'; first(be);
    const hers = chapter(be, sara, 1, { reference: father, txn_id: '025512345678' }); eq(arrives(be, 100, father, '025500000100').match, 'manual_check', "Omar's 100 is not Sara's 250");
    has(arrives(be, 250, father, '025512345678'), { match: 'approved', payment_id: hers }); has(sms(be, '025512345678'), { status: 'used', payment_id: hers }); has(sms(be, '025500000100'), { status: 'unused', payment_id: '' });
    const his = be.send('request_subscription', { grade: SCI1, item_type: 'chapter', chapter: 1, reference: father, txn_id: '025500000100' }, omar); has(his, { ok: true, auto_approved: true }); has(sms(be, '025500000100'), { status: 'used', payment_id: his.payment_id });
    eq(Object.keys(holds(be, omar.phone)), [SCI1 + '#ch1']);
  });

  it('two requests or two SMS that fit are left to the owner; the exact transaction number decides between them', () => {
    let be = shop('on'), sara = be.student('Sara'), omar = be.student('Omar'); first(be); const one = chapter(be, sara, 1, { reference: '01012345678', txn_id: 'UNKNOWN1' }), two = chapter(be, omar, 1, { reference: '01012345678', txn_id: 'UNKNOWN2' });
    eq(arrives(be, 250, '01012345678', '025512345678').match, 'several'); eq([one, two].map(i => paymentRow(be, i).status), ['pending', 'pending']);
    be = shop('on'); sara = be.student('Sara'); omar = be.student('Omar'); first(be); const a = chapter(be, sara, 1, { reference: '01012345678', txn_id: 'UNKNOWN1' }), b = chapter(be, omar, 1, { reference: '01012345678', txn_id: '025512345678' });
    has(arrives(be, 250, '01012345678', '025512345678'), { match: 'approved', payment_id: b }); eq(paymentRow(be, a).status, 'pending');
  });

  it('two payments from the same number for one request are left to the owner', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); arrives(be, 250, '01012345678', '025512345678'); const id = chapter(be, sara, 1, { reference: 'x', txn_id: 'UNKNOWN1' }); be.edit('Payments', { payment_id: id }, { reference: '01012345678' });
    eq(arrives(be, 250, '01012345678', '025512345679').match, 'several'); eq([paymentRow(be, id).status, be.rows('PayTxns').slice(1).map(s => s.status)], ['pending', ['unused', 'unused']]);
  });

  it('somebody else\'s money, or only the same amount, approves nothing', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: 'ABCDEF1' }); eq(arrives(be, 250, '01299999999', '025512345678').match, 'none'); eq(paymentRow(be, id).status, 'pending');
  });

  it('money sent out approves nothing', () => { const be = shop('on'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }); has(forward(be, 'تم تحويل مبلغ 250 جنيه الى رقم 01012345678 رقم العملية 025512345678 رصيدك الحالي 755 جنيه فودافون كاش'), { status: 'ignored' }); eq(paymentRow(be, id).status, 'pending'); });

  it('InstaPay counts only when the owner allowed it and the student typed the exact number', () => {
    const text = 'تم إضافة تحويل لحظي لحسابكم رقم xxx بمبلغ 250 جم من SOMEONE رقم مرجعي 777888999', run = (props, txn) => { const be = shop('on', props), sara = be.student('Sara'), id = chapter(be, sara, 1, { reference: 'my bank', txn_id: txn }), r = forward(be, text); return [r.match, paymentRow(be, id).status]; };
    eq([run({ AUTO_APPROVE_INSTAPAY: 'yes' }, '777888999'), run({}, '777888999'), run({ AUTO_APPROVE_INSTAPAY: 'yes' }, '777888000')], [['approved', 'approved'], ['manual_check', 'pending'], ['none', 'pending']]);
  });

  it('a lesson is approved by its price, and without a price it waits', () => {
    [['50', 'approved'], [null, 'pending']].forEach(([price, want]) => { const be = shop('on', { REV_LESSON_PRICE_EGP: price }), sara = be.student('Sara'); first(be); const id = payLesson(be, sara, S1 + '/lists', { reference: '01012345678', txn_id: '025512345678' }); arrives(be, 50, '01012345678', '025512345678'); eq(paymentRow(be, id).status, want); });
  });

  it('when the approval cannot be done, the SMS is free again and the owner is told', () => {
    const be = shop('on', { YEAR_END_G1: '2026-11-30' }), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }); eq(arrives(be, 250, '01012345678', '025512345678').match, 'failed');
    eq([paymentRow(be, id).status, sms(be, '025512345678').status, sms(be, '025512345678').payment_id], ['pending', 'unused', '']); ok(/failed/i.test(lastMessage(be).text));
  });
});

describe('with a person deciding', () => {
  it('shadow (also when nothing is set) only says what it would do; the owner\'s approval uses the SMS up', () => {
    ['shadow', null].forEach(mode => { const be = shop(mode), sara = be.student('Sara'), omar = be.student('Omar'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' });
      has(arrives(be, 250, '01012345678', '025512345678'), { mode: 'shadow', match: 'shadow', payment_id: id }); eq([paymentRow(be, id).status, sms(be, '025512345678').status, holds(be, sara.phone)], ['pending', 'unused', {}]);
      eq(be.send('admin_list_payments', {}, be.owner).payments[0].wallet, 'vf'); decide(be, id, 'approve'); has(sms(be, '025512345678'), { status: 'used', payment_id: id });
      const late = chapter(be, omar, 1, { reference: '01012345678', txn_id: '025512345678' }), n = be.telegram().length; forward(be, vf(250, '01012345678', '025512345678', be.balance)); eq([paymentRow(be, late).status, be.telegram().length], ['pending', n]); });
  });

  it('a rejected request leaves the money free for the right one', () => {
    const be = shop('on'), sara = be.student('Sara'), omar = be.student('Omar'); first(be); const wrong = chapter(be, sara, 1, { reference: '01012345678', txn_id: 'UNKNOWN1' }); arrives(be, 249, '01012345678', '025512345678'); decide(be, wrong, 'reject'); eq(sms(be, '025512345678').status, 'unused');
    const right = chapter(be, omar, 1, { reference: '01012345678', txn_id: '025512345678' }); eq(paymentRow(be, right).status, 'pending'); tap(be, 'ap:' + right + ':25512345678'); eq([paymentRow(be, right).status, sms(be, '025512345678').status, sms(be, '025512345678').payment_id], ['approved', 'used', right]);
  });

  it('"already counted" takes an SMS out without approving anything', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); arrives(be, 250, '01012345678', '025512345678'); tap(be, 'sx:25512345678'); has(sms(be, '025512345678'), { status: 'used', payment_id: '' });
    eq(paymentRow(be, chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' })).status, 'pending');
  });

  it('off: written down and nothing else', () => {
    const be = shop('off'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }), n = be.telegram().length; const r = arrives(be, 250, '01012345678', '025512345678'); eq([r.match, paymentRow(be, id).status, sms(be, '025512345678').status, be.telegram().length], [undefined, 'pending', 'unused', n]);
  });
});

describe('one SMS, one payment', () => {
  it('an SMS the owner marks as counted while it is being matched approves nothing', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' });
    const owner = getsInAtTurn(be, 2, () => tap(be, 'sx:25512345678')); arrives(be, 250, '01012345678', '025512345678');
    has(owner.answer, { ok: true }); eq(paymentRow(be, id).status, 'pending'); eq(holds(be, sara.phone), {});
    has(sms(be, '025512345678'), { status: 'used', payment_id: '' });
  });
});

describe('the evening summary and closing old SMS', () => {
  it('an SMS nobody claimed is reported after a day, also one the sheet saved as a date', () => {
    [false, true].forEach(asDate => {
      const be = shop('shadow'); first(be); arrives(be, 250, '01012345678', '025512345678');
      if (asDate) be.edit('PayTxns', { txn_id: '025512345678' }, { logged_at: new Date('2026-12-01T10:00:00Z') });
      const n = be.telegram().length; be.wait({ hours: 23 }); be.runJob('pi_dailySummary'); eq(be.telegram().length, n, 'nothing is old yet');
      be.wait({ hours: 2 }); be.runJob('pi_dailySummary'); eq(be.telegram().length, n + 1, 'saved as a date: ' + asDate); ok(/SMS with no request \(1\)/.test(lastMessage(be).text) && /2026-12-01 12:00/.test(lastMessage(be).text), lastMessage(be).text);
    });
  });
  it('tells which requests have waited a day without money', () => {
    const be = shop('shadow'), sara = be.student('Sara'); chapter(be, sara, 1); be.wait({ hours: 23 }); let n = be.telegram().length; be.runJob('pi_dailySummary'); eq(be.telegram().length, n, 'nothing is old yet');
    be.wait({ hours: 2 }); be.runJob('pi_dailySummary'); eq(be.telegram().length, n + 1); ok(/Sara/.test(lastMessage(be).text) && /24 h/.test(lastMessage(be).text), lastMessage(be).text); has(paymentRow(be, be.rows('Payments')[0].payment_id), { status: 'pending' });
  });

  it('closes the SMS whose request was decided in another way', () => {
    const be = shop('shadow'), sara = be.student('Sara'), omar = be.student('Omar'); first(be); const a = chapter(be, sara, 1, { reference: '01012345678', txn_id: '025512345678' }), b = chapter(be, omar, 1, { reference: '01212345678', txn_id: '025599999999' }); arrives(be, 250, '01012345678', '025512345678'); arrives(be, 250, '01212345678', '025599999999');
    be.edit('Payments', { payment_id: a }, { status: 'approved' }); be.edit('Payments', { payment_id: b }, { status: 'rejected' }); be.runJob('pi_dailySummary'); eq([sms(be, '025512345678'), sms(be, '025599999999')].map(s => [s.status, s.payment_id]), [['used', a], ['ignored', b]]);
  });

  it('is quiet when switched off, and its nightly start is set up once', () => {
    const be = shop('off'), sara = be.student('Sara'); chapter(be, sara, 1); be.wait({ days: 3 }); const n = be.telegram().length; be.runJob('pi_dailySummary'); eq(be.telegram().length, n);
    be.runJob('pi_installDailyTrigger'); be.runJob('pi_installDailyTrigger'); eq(be.world.triggers.filter(t => JSON.stringify(t).includes('pi_dailySummary')).length, 1);
  });

  it('the owner can close every open SMS at once, without approving anything', () => {
    const be = shop('on'), sara = be.student('Sara'); first(be); const id = chapter(be, sara, 1, { reference: 'x', txn_id: 'ABCDEF1' }); arrives(be, 250, '01012345678', '025512345678'); arrives(be, 100, '01012345678', '025512345679');
    eq(be.runJob('pi_closeAllOpenSms'), { closed: 2, pending: 1 }); eq(be.rows('PayTxns').map(s => s.status), ['used', 'used', 'used']); eq(paymentRow(be, id).status, 'pending'); ok(/Open SMS closed: 2/.test(lastMessage(be).text)); eq(be.runJob('pi_closeAllOpenSms').closed, 0);
  });
});
finish();
