// Payment intake (PaymentIntake.gs, module A of docs/plans/auto-approval-and-wa-senders.md). node tests/test_payment_intake.js
// Parser on the owner's real SMS wordings (names, numbers and IDs blanked/changed), the payment_notice endpoint,
// the ledger, the balance chain, two-way matching, shadow/on/off, InstaPay opt-in, the daily summary.
const path = require('path'), crypto = require('crypto');
const { load } = require('./harness');
const DIR = path.join(__dirname, '..', 'apps_script');
let pass = 0, fail = 0;
const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };
const H = s => crypto.createHash('sha256').update(s).digest('hex');

const KEY = 'iphone-key-0123456789abcdef';
const env = load([path.join(DIR, 'Code.gs'), path.join(DIR, 'Revenue.gs'), path.join(DIR, 'PaymentIntake.gs')],
  { props: { PAYMENT_SOURCE_KEYS: 'iphone:' + KEY + ',old:retired-key-but-still-long', REV_LESSON_PRICE_EGP: '100', PAY_TXN_OPTIONAL: 'yes' } });
const { ctx, post, getSS, props } = env;
const msgs = [];
ctx._notifyAdmin = (text, pid) => { msgs.push({ text: String(text), pid }); };
const lastMsg = () => (msgs[msgs.length - 1] || { text: '' });

// ---- 1. parser, on the real wordings (blanked) --------------------------------------------------------
const SMS = {
  vfIn: (amt, from, bal, id) => `تم استلام مبلغ ${amt} جنيه من رقم ${from} المسجل بإسم Student Parent على رقم محفظتك  01000000999.\nرصيدك الحالي: ${bal} جنيه\nتاريخ العملية: 12:12 26-11-30\nرقم العملية: ${id}\nتابع كل مصروفاتك من تاريخ المعاملات على أبلكيشن أنا فودافون http://vf.eg/vfcash`,
  vfOut: `450  L.E were successfully transferred to 01200000001 the transfer fee is 2.25 LE, your current Vodafone Cash balance is 28.65 L.E.\nTransaction date: 26-12-06 16:49\nTransaction ID: 026500000001\nTransfer money to any wallet and get a chance to win an E-Shop voucher up to 1000 EGP! You will also get cashback up to 100 EGP.http://vf.eg/vfcash?id=money_transfer`,
  orIn: `تم استلام مبلغ 300.00 جنيه من منى اسم الطالب-01277000002، رصيدك الحالي 465.92 جنية، رقم المعاملة 25000300000061.\n\nعرض مايتفوتش!\nوفّر 540 جنيه على اشتراك Yango Play\nادفع دلوقتي باورنچ كاش\nhttps://myo.orange.eg/YANGO\n\nلأي استفسار كلم 7770`,
  orOut: `Successful money transfer of EGP 450.00 to 01200000001, transfer fee EGP 0.00, your current balance is EGP 15.92, transaction ID 25000300000043.\n\nAn offer you cant miss!\nSave EGP 540 on your Yango Play subscription\nGet 65% off a 6-month subscription for only EGP 300 instead of EGP 840\nPay now with Orange Cash\nFor any inquiries, call 7770`,
  ipIn: (amt, ref) => `تم إضافة تحويل لحظي لحسابكم رقم xxx0000 بمبلغ ${amt} جم من STUDENT PARENT NAME رقم مرجعي ${ref} يوم 2026-12-05 الساعه 12:05 للمزيد اتصل علي 19888`,
  ipOut: `تم تنفيذ تحويل لحظي من حسابكم رقم xxx0000 بمبلغ 100 جم إلى B*** E* Z** رقم مرجعي 415900000026 يوم 2026-12-04 الساعه 19:00 للمزيد اتصل ب 19888`,
};
let p = ctx.pi_parseSms_(SMS.vfIn(500, '01002000001', '550.90', '026336000050'));
t('VF in: direction, wallet, amount, sender, txn, balance', p.ok && p.direction === 'in' && p.wallet === 'vf' && p.amount === 500 && p.from_phone === '01002000001' && p.txn_id === '026336000050' && p.balance === 550.9, p);
p = ctx.pi_parseSms_(SMS.vfOut);
t('VF out: amount is 450 (not the 2.25 fee, not the 1000 EGP promo), balance 28.65', p.ok && p.direction === 'out' && p.wallet === 'vf' && p.amount === 450 && p.balance === 28.65 && p.txn_id === '026500000001' && p.from_phone === '', p);
p = ctx.pi_parseSms_(SMS.orIn);
t('Orange in: sender after the name, جنية spelling, txn', p.ok && p.direction === 'in' && p.wallet === 'orange' && p.amount === 300 && p.from_phone === '01277000002' && p.balance === 465.92 && p.txn_id === '25000300000061', p);
p = ctx.pi_parseSms_(SMS.orOut);
t('Orange out: amount 450, balance 15.92 (promo prices ignored)', p.ok && p.direction === 'out' && p.wallet === 'orange' && p.amount === 450 && p.balance === 15.92, p);
p = ctx.pi_parseSms_(SMS.ipIn(75, '480200000519'));
t('InstaPay in: reference number, no balance, no phone', p.ok && p.direction === 'in' && p.wallet === 'instapay' && p.amount === 75 && p.txn_id === '480200000519' && p.balance === null && p.from_phone === '', p);
p = ctx.pi_parseSms_(SMS.ipOut);
t('InstaPay out', p.ok && p.direction === 'out' && p.amount === 100, p);
t('unknown wording -> not read', !ctx.pi_parseSms_('Your bundle was renewed').ok);
t('Arabic-Indic digits are read', ctx.pi_parseSms_('تم استلام مبلغ ١٠٠ جنيه من رقم ٠١٠١٢٣٤٥٦٧٨ رقم العملية ١٢٣٤٥٦٧٨').amount === 100);
t('pi_selfTest passes', ctx.pi_selfTest() === 'ok');

// ---- helpers for the endpoint ---------------------------------------------------------------------------
const tab = n => getSS('STU').getSheetByName(n);
const col = (sh, name) => { for (let c = 1; c <= 30; c++) if (sh.get(1, c) === name) return c; return 0; };
const rowsOf = n => { const sh = tab(n); const out = []; if (!sh) return out; for (let r = 2; r <= sh.getLastRow(); r++) { const o = { _r: r }; for (let c = 1; c <= sh.getLastColumn(); c++) o[sh.get(1, c)] = sh.get(r, c); out.push(o); } return out; };
const txn = id => rowsOf('PayTxns').find(r => String(r.txn_id) === id) || {};
const pay = id => rowsOf('Payments').find(r => r.payment_id === id) || {};
const notice = (text, key = KEY) => post({ action: 'payment_notice', source_key: key, text, received_at: '2026-12-07 10:00' });
let n = 2;
const student = name => { const phone = '0100000' + String(1000 + n++).slice(-4); const r = post({ action: 'register_student', phone, password_hash: H(name), display_name: name, year: 'Senior 1', parent_phone: '01100000009' }); return { student_id: r.student_id, session_token: r.session_token, phone }; };
let L = 0;
const ask = (s, reference, extra) => post(Object.assign({ action: 'request_access', lesson: 'programming/other/lesson-' + (++L), reference }, { student_id: s.student_id, session_token: s.session_token }, extra || {}));

// ---- 2. endpoint basics -----------------------------------------------------------------------------------
t('wrong key refused', notice(SMS.vfOut, 'nope-nope-nope-nope-nope').ok === false);
t('missing key refused', post({ action: 'payment_notice', text: SMS.vfOut }).ok === false);
let r = notice(SMS.vfOut);
t('money-out SMS logged as ignored, chain start (first balance)', r.ok && r.status === 'ignored' && r.chain === 'start' && txn('026500000001').wallet === 'vf', r);
t('default mode is shadow', r.mode === 'shadow', r);
t('repeat of the same SMS -> duplicate, one ledger row', notice(SMS.vfOut).duplicate === true && rowsOf('PayTxns').length === 1);

// ---- 3. shadow: would approve, does not approve ---------------------------------------------------------
const A = student('Sara');
const ra = ask(A, '01012345678');
t('request stored with the lesson price 100', ra.ok && String(pay(ra.payment_id).amount) === '100', [ra, pay(ra.payment_id)]);
msgs.length = 0;
r = notice(SMS.vfIn(100, '01012345678', '128.65', '000000000101'));
t('shadow: SMS in, chain ok, match reported as "shadow"', r.ok && r.chain === 'ok' && r.match === 'shadow' && r.payment_id === ra.payment_id, r);
t('shadow: payment still pending, txn still unused', pay(ra.payment_id).status === 'pending' && txn('000000000101').status === 'unused');
t('shadow: owner told "Would auto-approve" with that payment\'s buttons', /Would auto-approve/.test(lastMsg().text) && lastMsg().pid === ra.payment_id, lastMsg());

// ---- 4. on: SMS after the request (typed transaction ID field) ----------------------------------------
props.AUTO_APPROVE = 'on';
const B = student('Omar');
const rb = ask(B, 'paid by wallet', { txn_id: ' 0000-0000-0202 ' });
t('typed txn ID stored cleaned in pay_txn_id', pay(rb.payment_id).pay_txn_id === '000000000202', pay(rb.payment_id));
t('no SMS yet -> request stays pending', pay(rb.payment_id).status === 'pending' && !rb.auto_approved);
msgs.length = 0;
r = notice(SMS.vfIn(100, '01099999999', '228.65', '000000000202'));
t('on: matched by transaction ID -> approved', r.match === 'approved' && pay(rb.payment_id).status === 'approved', [r, pay(rb.payment_id)]);
t('on: txn marked used with the payment id', txn('000000000202').status === 'used' && txn('000000000202').payment_id === rb.payment_id);
t('on: access granted through the normal path (Entitlements, source payment:<id>)', rowsOf('Entitlements').some(e => e.source === 'payment:' + rb.payment_id && e.phone === B.phone));
t('on: owner told "Auto-approved"', /Auto-approved/.test(lastMsg().text));

// ---- 5. on: request after the SMS (paid-from number in reference) ---------------------------------------
r = notice(SMS.vfIn(100, '01055555555', '328.65', '000000000303'));
t('SMS with no request -> "none", owner told', r.match === 'none' && /no request matches yet/.test(lastMsg().text), r);
const D = student('Layla');
const rd = ask(D, '+20 1055555555'.replace(/ /g, ''));
t('request finds the waiting SMS -> auto_approved', rd.auto_approved === true && pay(rd.payment_id).status === 'approved' && txn('000000000303').status === 'used', [rd, pay(rd.payment_id)]);

// ---- 6. wrong amount is never approved -------------------------------------------------------------------
r = notice(SMS.vfIn(80, '01066666666', '408.65', '000000000404'));
const E = student('Nour');
msgs.length = 0;
const re = ask(E, '01066666666');
t('wrong amount: not approved', !re.auto_approved && pay(re.payment_id).status === 'pending' && txn('000000000404').status === 'unused');
t('wrong amount: owner told the amount differs on that payment', msgs.some(m => /WRONG AMOUNT|Amount differs/.test(m.text) && m.pid === re.payment_id), msgs);

// ---- 7. balance chain break -> manual ------------------------------------------------------------------
const F = student('Hana');
const rf = ask(F, '01077777777');
msgs.length = 0;
r = notice(SMS.vfIn(100, '01077777777', '9999.00', '000000000505'));
t('chain break: not approved, "manual_check"', r.chain === 'break' && r.match === 'manual_check' && pay(rf.payment_id).status === 'pending', r);
t('chain break: owner asked to check, with buttons', /check it/.test(lastMsg().text) && /Balance check failed/.test(lastMsg().text) && lastMsg().pid === rf.payment_id, lastMsg());
r = notice(SMS.vfIn(50, '01000000777', '10049.00', '000000000506'));
t('chain continues from the new balance after a break', r.chain === 'ok', r);

// ---- 8. two requests fit one SMS -> nothing automatic ---------------------------------------------------
const G = student('Ali'), G2 = student('Mona');
const rg = ask(G, '01088888888'), rg2 = ask(G2, '01088888888');
msgs.length = 0;
r = notice(SMS.vfIn(100, '01088888888', '10149.00', '000000000606'));
t('two candidates: "several", none approved', r.match === 'several' && pay(rg.payment_id).status === 'pending' && pay(rg2.payment_id).status === 'pending', r);
t('two candidates: owner told', /more than one request/.test(lastMsg().text));

// ---- 9. first SMS of another wallet (Orange) = chain start = manual -------------------------------------
const O = student('Tamer');
const ro = ask(O, '01277000002', { pay_method: ' Orange ' });
props.REV_LESSON_PRICE_EGP = '100';
r = notice(SMS.orIn.replace('300.00', '100.00'));
t('Orange chain is separate from Vodafone: first Orange SMS = start -> manual', r.chain === 'start' && r.match === 'manual_check' && pay(ro.payment_id).status === 'pending', r);

// ---- 10. InstaPay: manual by default, opt-in when the reference was typed --------------------------------
const I = student('Yara');
const ri = ask(I, '480200000519');
r = notice(SMS.ipIn(100, '480200000519'));
t('InstaPay default: no balance -> manual', r.chain === 'none' && r.match === 'manual_check' && pay(ri.payment_id).status === 'pending', r);
props.AUTO_APPROVE_INSTAPAY = 'yes';
const I2 = student('Karim');
const ri2 = ask(I2, '480200000777');
t('InstaPay opt-in: request with the exact reference finds the SMS', (notice(SMS.ipIn(100, '480200000777')).match === 'approved') && pay(ri2.payment_id).status === 'approved', pay(ri2.payment_id));

// ---- 11. unread SMS, off mode ---------------------------------------------------------------------------
msgs.length = 0;
r = notice('Vodafone Cash: some new wording we have never seen');
t('unread: logged as unread, owner told', r.status === 'unread' && /could not read/.test(lastMsg().text), r);
props.AUTO_APPROVE = 'off';
const Z = student('Ziad');
const rz = ask(Z, '01044444444');
msgs.length = 0;
r = notice(SMS.vfIn(100, '01044444444', '10249.00', '000000000707'));
t('off: SMS logged, no matching, no messages', r.ok && r.mode === 'off' && !r.match && msgs.length === 0 && pay(rz.payment_id).status === 'pending' && txn('000000000707').status === 'unused', [r, msgs]);

// ---- 12. daily summary ----------------------------------------------------------------------------------
props.AUTO_APPROVE = 'shadow';
post({ action: 'admin_decide_payment', token: 'tok', payment_id: ra.payment_id, decision: 'approve' });   // owner approves Sara by hand
const sh = tab('PayTxns'), pays = tab('Payments');
rowsOf('PayTxns').forEach(x => sh.set(x._r, col(sh, 'logged_at'), '2026-01-01 10:00:00'));
rowsOf('Payments').forEach(x => pays.set(x._r, col(pays, 'created_at'), '2026-01-01 10:00:00'));
msgs.length = 0;
const sum = ctx.pi_dailySummary();
t('summary closes the shadow txn the owner approved by hand', txn('000000000101').status === 'used' && txn('000000000101').payment_id === ra.payment_id, txn('000000000101'));
t('summary lists old SMS and old requests', sum.txns >= 3 && sum.requests >= 4 && /more than 24 h/.test(lastMsg().text) && /Requests with no SMS/.test(lastMsg().text), [sum, lastMsg().text.slice(0, 200)]);
t('ignored / used / unread SMS are not listed', !/000000000202|026500000001/.test(lastMsg().text));

// ---- 13. wiring -----------------------------------------------------------------------------------------
const code = require('fs').readFileSync(path.join(DIR, 'Code.gs'), 'utf8');
t('request_subscription calls the same hook', (code.match(/pi_onNewRequest_\(res\.payment_id\)/g) || []).length === 2);
t('only one grant path: PaymentIntake approves via handleAdminDecidePayment', !/_grantRaw\(/.test(require('fs').readFileSync(path.join(DIR, 'PaymentIntake.gs'), 'utf8')));

// ---- 13. where the money came from: wallet in Telegram, method + wallet in the payments lists ---------------
t('picked method stored cleaned in pay_method', pay(ro.payment_id).pay_method === 'orange', pay(ro.payment_id));
t('unknown method stored empty', pay(ask(student('Nour'), 'x', { pay_method: 'bitcoin' }).payment_id).pay_method === '');
t('Telegram names the wallet ("via Orange Cash")', ctx.pi_smsLine_({ amount: 300, wallet: 'orange', from_phone: '01200000000', txn_id: '25' }).indexOf('300 EGP via Orange Cash from') === 0);
t('request line says what the student picked', /student says Orange Cash/.test(ctx.pi_pairText_('x', { amount: 1, wallet: 'vf', txn_id: '1' }, Object.assign({}, pay(ro.payment_id), { scope: 'a/b' }))));
const listed = ctx.handleAdminListPayments({ token: props.ADMIN_TOKEN, status: 'all' }).payments;
const L1 = id => listed.find(p => p.payment_id === id) || {};
t('admin_list_payments: wallet of the SMS used for an approved request', L1(rb.payment_id).wallet === 'vf', L1(rb.payment_id));
t('admin_list_payments: no SMS used -> wallet empty, student pick shown', L1(ro.payment_id).wallet === '' && L1(ro.payment_id).pay_method === 'orange', L1(ro.payment_id));
t('admin_list_payments: shadow "would approve" counts as the likely wallet', L1(ra.payment_id).wallet === 'vf', L1(ra.payment_id));
const ov = (ctx.handleAdminAccessOverview({ token: props.ADMIN_TOKEN }).payments || []).find(p => p.payment_id === rb.payment_id) || {};
t('admin_access_overview (the dashboard list) carries wallet + pay_method', ov.wallet === 'vf' && 'pay_method' in ov, ov);

// ---- 14. SMS first, request later with nothing to confirm it (English SMS: no sender number) -------------
props.REV_LESSON_PRICE_EGP = '100';
notice(SMS.vfIn(100, '01044444444', '20249.00', '000000000909'));
msgs.length = 0;
const lateR = ask(student('Hady'), 'no number here', {});
t('request after a same-amount SMS is reported to the owner (was silent)', msgs.some(m => /same amount is waiting/.test(m.text) && /amount only/.test(m.text) && m.pid === lateR.payment_id), msgs);
t('...and is not approved', pay(lateR.payment_id).status === 'pending');

// ---- 15. owner report 2026-12-07: IDs lose their leading 0 in the sheet; hand approvals; required txn -------------
t('IDs compare with or without the leading 0 the sheet drops', ctx.pi_sameId_('026573323383', 26573323383) && ctx.pi_sameId_(' 0265-7332-3383 ', '026573323383') && !ctx.pi_sameId_('', ''));
t('a typed 026… still fits an SMS stored as the number 26…', ctx.pi_fit_({ txn_id: 26573323383, amount: 100, from_phone: '' }, { pay_txn_id: '026573323383', amount: 100, reference: 'x' }) === 'yes');
// owner rule 2026-12-10: a paid-from number typed in EITHER box matches, with any 0020/002/02/+20 prefix
['01012345678', '1012345678', '+201012345678', '201012345678', '00201012345678', '0020 101 234 5678', '002 01012345678', '0201012345678', '02 1012345678', '٠١٠١٢٣٤٥٦٧٨']
  .forEach(v => t('phone form "' + v + '" is read as 01012345678', ctx.pi_studentClaims_({ pay_txn_id: v, reference: '' }).phones.indexOf('01012345678') >= 0));
['01112345678', '01212345678', '01512345678'].forEach(v => t('prefix ' + v.slice(0, 3) + ' is a mobile', ctx.pi_asPhone_(v) === v));
t('013/014/016 numbers and short IDs are not phones', ctx.pi_asPhone_('01312345678') === '' && ctx.pi_asPhone_('0161234567') === '' && ctx.pi_asPhone_('123456') === '');
t('a phone typed in the transaction-ID box fits the SMS sender', ctx.pi_fit_({ txn_id: '777888999000', amount: 100, from_phone: '01277741670' }, { pay_txn_id: '00201277741670', amount: 100, reference: '' }) === 'yes');
t('...also when the SMS sender lost its 0', ctx.pi_fit_({ txn_id: '777888999000', amount: 100, from_phone: 1277741670 }, { pay_txn_id: '012 7774 1670', amount: 100, reference: '' }) === 'yes');
t('a different phone does not fit', ctx.pi_fit_({ txn_id: '777888999000', amount: 100, from_phone: '01277741671' }, { pay_txn_id: '01277741670', amount: 100, reference: '' }) === 'amount_only');
t('SMS line shows the sender with its 0 back', /from 01277741670/.test(ctx.pi_smsLine_({ amount: 1, wallet: 'orange', from_phone: 1277741670, txn_id: '1' })));
// hand approval uses up the SMS the owner picked on the button
props.AUTO_APPROVE = 'shadow';
notice(SMS.vfIn(100, '01033333333', '20349.00', '000000001001'));
const hand = ask(student('Maram'), 'no match', {});
msgs.length = 0;
ctx.handleAdminDecidePayment({ token: props.ADMIN_TOKEN, payment_id: hand.payment_id, decision: 'approve', txn_hint: '1001' });
t('approve with "SMS n" button: that SMS is used, linked to the payment', txn('000000001001').status === 'used' && txn('000000001001').payment_id === hand.payment_id, txn('000000001001'));
// hand approval with no button: the one SMS that fits by typed txn ID is used up
notice(SMS.vfIn(100, '01022222222', '20449.00', '000000001002'));
const hand2 = ask(student('Mona'), 'x', { txn_id: '000000001002' });
ctx.handleAdminDecidePayment({ token: props.ADMIN_TOKEN, payment_id: hand2.payment_id, decision: 'approve' });
t('plain Approve: the SMS that fits by transaction ID is used up', txn('000000001002').status === 'used' && txn('000000001002').payment_id === hand2.payment_id, txn('000000001002'));
// reject never uses an SMS
notice(SMS.vfIn(100, '01011111111', '20549.00', '000000001003'));
const hand3 = ask(student('Lina'), 'x', { txn_id: '000000001003' });
ctx.handleAdminDecidePayment({ token: props.ADMIN_TOKEN, payment_id: hand3.payment_id, decision: 'reject' });
t('Reject leaves the SMS unused', txn('000000001003').status === 'unused');
// the request message says what the student wrote and offers one button per SMS
const code2 = require('fs').readFileSync(path.join(DIR, 'Code.gs'), 'utf8');
t('Telegram tap "ap:<payment>:<txn>" passes the SMS to the decision', /txn_hint: String\(m\[2\]\)\.split\(":"\)\[1\]/.test(code2) && /pi_onDecided_\(res, payload\.txn_hint\)/.test(code2));
t('IDs and phones are written as plain text', /txn_id: 1, from_phone: 1, pay_txn_id: 1/.test(code2));
// the backend refuses a request without a transaction ID (old cached pages)
props.PAY_TXN_OPTIONAL = '';
const noTxn = ask(student('Rana'), '01012345678', {});
t('request without a transaction ID is refused, with an Arabic message', noTxn.ok === false && /رقم العملية/.test(noTxn.error || noTxn.message || JSON.stringify(noTxn)), noTxn);
t('request with a transaction ID goes through', ask(student('Rana2'), '01012345678', { txn_id: '123456789' }).ok === true);
props.PAY_TXN_OPTIONAL = 'yes';

// ---- «already counted»: close every open SMS (editor) and one SMS from Telegram (sx:) ---------------------
const sent = [];
ctx._notifyAdmin = (text, pid, subject, opts) => { msgs.push({ text: String(text), pid }); sent.push({ text: String(text), pid, opts }); };
const openIn = () => rowsOf('PayTxns').filter(r => r.status === 'unused' && r.direction === 'in');
notice(SMS.ipIn(100, '480200009000'));
const before = openIn().length;
const all = ctx.pi_closeAllOpenSms();
t('close all: every open money-in SMS is used, none left', before >= 1 && all.closed === before && openIn().length === 0, [before, all]);
t('close all: no payment linked, a note says why', !txn('480200009000').payment_id && /already counted/.test(txn('480200009000').note), txn('480200009000'));
t('close all: Telegram gets the list and the pending requests', /Open SMS closed: \d+/.test(lastMsg().text) && /Requests still pending: \d+/.test(lastMsg().text) && /480200009000/.test(lastMsg().text), lastMsg().text);
t('close all: approves and rejects nothing', all.pending === ctx.pi_pendingRequests_(getSS('STU')).length);
notice(SMS.ipIn(100, '480200009001')); notice(SMS.ipIn(100, '480200009002'));
t('money-in with no request: «Already counted» button', sent.slice(-1)[0].opts && JSON.stringify(sent.slice(-1)[0].opts.rows).indexOf('sx:480200009002') !== -1, sent.slice(-1)[0]);
let v = ctx.pi_closeSmsFromTelegram_('480200009001');
t('sx: that SMS is used, no payment linked', txn('480200009001').status === 'used' && !txn('480200009001').payment_id && /already counted/.test(v), [txn('480200009001'), v]);
t('sx: a second tap says it is already used', /already used/.test(ctx.pi_closeSmsFromTelegram_('480200009001')));
t('sx: unknown SMS', /not found/.test(ctx.pi_closeSmsFromTelegram_('999999999999')));
sent.length = 0;
ask(student('Late Payer'), '01019999999', { txn_id: '777777777' });
const waiting = sent.find(m => /same amount is waiting/.test(m.text));
t('a new request is offered only the still-open SMS, never the closed one', waiting && /480200009002/.test(waiting.text) && !/480200009001/.test(waiting.text), sent.map(m => m.text));
t('each offered SMS has its «already counted» button', waiting && JSON.stringify(waiting.opts.rows).indexOf('sx:480200009002') !== -1, waiting && waiting.opts);
const code3 = require('fs').readFileSync(path.join(DIR, 'Code.gs'), 'utf8').replace(/\r\n/g, '\n');   // a Windows checkout has CRLF
t('Telegram router: sx: calls pi_closeSmsFromTelegram_ (approves nothing)', /\|fu\|sx(\|\w+)*\):\(/.test(code3) && code3.indexOf('if (m[1] === "sx") {\n        verdict = typeof pi_closeSmsFromTelegram_ === "function" ? pi_closeSmsFromTelegram_(m[2])') !== -1);
t('_notifyAdmin sends buttons with no payment', code3.indexOf('} else if (opts && opts.rows && opts.rows.length) {\n      body.reply_markup = { inline_keyboard: opts.rows };') !== -1);

// ---- 16. owner rule 2026-12-07: exact paid-from number OR transaction ID -> "would approve" in shadow -----------
props.AUTO_APPROVE = 'shadow';
notice(SMS.vfIn(80, '01077777001', '9001.00', '000000001601'));
msgs.length = 0;
const w1 = ask(student('Hala'), '01077777001', { txn_id: '999999999' });
t('shadow: same number, wrong amount -> "Would auto-approve" with an amount warning',
  msgs.some(m => /Would auto-approve/.test(m.text) && /Amount differs/.test(m.text) && m.pid === w1.payment_id), msgs);
t('shadow: nothing approved or used', pay(w1.payment_id).status === 'pending' && txn('000000001601').status === 'unused');
notice(SMS.vfIn(100, '01077777002', '9101.00', '000000001602'));
msgs.length = 0;
const w2 = ask(student('Dina'), '01099999999', { txn_id: '000000001602' });
t('shadow: same transaction ID, other number -> "Would auto-approve", "Same transaction ID"',
  msgs.some(m => /Would auto-approve/.test(m.text) && /Same transaction ID/.test(m.text) && m.pid === w2.payment_id), msgs);
// one parent number, two SMS: the typed transaction ID picks the right one
notice(SMS.vfIn(100, '01077777003', '9201.00', '000000001603'));
notice(SMS.vfIn(100, '01077777003', '9301.00', '000000001604'));
msgs.length = 0;
const w3 = ask(student('Reem'), '01077777003', { txn_id: '000000001604' });
t('shadow: two SMS from the same number, the transaction ID picks one',
  msgs.some(m => /Would auto-approve/.test(m.text) && /000000001604/.test(m.text) && m.pid === w3.payment_id), msgs);
// ON stays strict: a wrong amount is never approved without a tap
props.AUTO_APPROVE = 'on';
notice(SMS.vfIn(70, '01077777005', '9371.00', '000000001605'));
const w4 = ask(student('Yara'), '01077777005', { txn_id: '000000001605' });
t('ON: same number + txn but wrong amount -> not approved, check message', pay(w4.payment_id).status === 'pending' && txn('000000001605').status === 'unused');
props.AUTO_APPROVE = 'shadow';

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
