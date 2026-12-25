// Password reset through Platform Technical Support (SupportReset.gs, Dec 2026): a code sent by WhatsApp to a
// number on the account, two a day, then a manual request the owner decides. Run: node tests/test_support_reset.js
const { load } = require('./harness');
const path = require('path'), crypto = require('crypto');
let pass = 0, fail = 0;
const t = (name, cond, extra) => { (cond ? pass++ : fail++); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  -> ' + JSON.stringify(extra))); };
const H = s => crypto.createHash('sha256').update(s).digest('hex');
const AS = path.join(__dirname, '../apps_script');
const env = load(['Code.gs', 'FollowupRouter.gs', 'FollowupWhatsApp.gs', 'SupportReset.gs'].map(f => path.join(AS, f)), { clock: true, props: { WA_MODE: 'off' } });
const { post, props } = env;
const alerts = [], rows0 = []; env.ctx._notifyAdmin = (s, p, u, o) => { if (String(s).indexOf('كلمة السر') !== -1) { alerts.push(String(s)); rows0.push(o && o.rows); } };
const sp = env.ctx.PropertiesService.getScriptProperties;
env.ctx.PropertiesService.getScriptProperties = () => Object.assign(sp(), { deleteProperty: k => { delete props[k]; } });
const at = iso => env.setNow(iso + '+02:00');
at('2026-12-25T10:00:00');

const OWN = '01000000002', PARENT = '01100000002', OTHER = '01200000009';
const reg = (phone, pw, name, parent) => post({ action: 'register_student', phone, password_hash: H(pw), display_name: name, year: 'Senior 1', parent_phone: parent });
const login = (phone, pw) => post({ action: 'login_student', phone, password_hash: H(pw) });
const old = reg(OWN, 'old-pass', 'Sara', PARENT);
reg('01000000005', 'staff-pass', 'Assistant', '01100000005');
const sheet = env.getSS('STU').getSheetByName('Students');
const col = n => { for (let c = 1; c <= 20; c++) if (sheet.get(1, c) === n) return c; };
if (!col('role')) sheet.set(1, sheet.getLastColumn() + 1, 'role');
for (let r = 2; r <= sheet.getLastRow(); r++) if (/1000000005$/.test(String(sheet.get(r, col('phone'))))) sheet.set(r, col('role'), 'assistant');
const start = (phone, to = 'own') => post({ action: 'reset_start', phone, to });
const manual = phone => post({ action: 'reset_manual', phone });
const status = request => post({ action: 'reset_status', request }).status;
const finish = (request, pw, code) => post({ action: 'reset_finish', request, new_password_hash: H(pw), code });
const rowsNow = () => env.getSS('DATA').getSheetByName('ResetRequests');
const calm = () => Object.keys(env.cache).forEach(k => { if (/^rs:/.test(k)) delete env.cache[k]; });
const ADM = { token: 'tok' };

// ---- off until the number is set
t('no number set: the page is told to use the old form', start(OWN).off === true);
t('no number set: the old parent-number reset still works', post({ action: 'reset_password', phone: OWN, parent_phone: PARENT, new_password_hash: H('old-pass') }).ok);
t('support_info says there is no number yet', post({ action: 'support_info' }).wa === '');
t('setting the number needs the owner', !post({ action: 'admin_fu2_sr_set', wa: OTHER }).ok && !post({ action: 'admin_fu2_sr_set', wa: OTHER, student_id: old.student_id, session_token: old.session_token }).ok);
t('a bad number is refused', !post(Object.assign({ action: 'admin_fu2_sr_set', wa: '0123' }, ADM)).ok);
t('the owner sets the number', post(Object.assign({ action: 'admin_fu2_sr_set', wa: '010 9999 0000' }, ADM)).wa === '201099990000');
t('support_info gives the name and number', (r => r.wa === '201099990000' && r.name_ar === 'الدعم الفني')(post({ action: 'support_info' })));
t('knowing the parent number no longer resets a password', (r => !r.ok && /Technical Support/.test(r.error))(post({ action: 'reset_password', phone: OWN, parent_phone: PARENT, new_password_hash: H('thief-pass') })));

// ---- no phone app yet: manual requests only
t('without the phone app only a manual request is possible', (r => r.ok && r.manual === 'offline' && !r.request)(start(OWN)));
t('an old cached page is told to refresh', (r => !r.ok && /refresh/i.test(r.error))(post({ action: 'reset_start', phone: OWN })));

// ---- a code from the phone app
env.ctx.fu2_wa_setupDevice('ezz-main,support');
const tok = props.WA_DEVICE_TOKEN;
const out = (results = [], session = 'support', wa_token = tok) => post({ action: 'admin_fu2_sr_out', wa_token, session, results });
t('no session named: the phone is refused', !out().ok);
post(Object.assign({ action: 'admin_fu2_sr_set', wa: '01099990000', session: 'support' }, ADM));
t('the phone needs its token', !out([], 'support', 'nope').ok);
t('another WhatsApp number of ours is refused', !out([], 'ezz-main').ok);
t('nothing to send at first', (r => r.ok && r.items.length === 0)(out()));
const a = start(OWN);
t('a request gives a secret and no code', a.ok && a.request.length === 64 && a.left === 1 && !/code|\d{6}"/.test(Object.keys(a).join() + JSON.stringify(a.code || '')), a);
t('nothing about the account leaks in the answer', !/Sara|parent|1000000002|1100000002/.test(JSON.stringify(a)), a);
t('the secret is not stored', ![...rowsNow().cells.values()].includes(a.request));
t('waiting to be sent: no password can be set', status(a.request) === 'queued' && !finish(a.request, 'thief-pass', '123456').ok);
let got = out().items;
const codeIn = x => /: (\d{6})\n/.exec(x.text)[1];
t('the phone gets the number with the country code and the message', got.length === 1 && got[0].to === '201000000002' && /Sara/.test(got[0].text) && /^\d{6}$/.test(codeIn(got[0])), got);
t('a code is handed out once', out().items.length === 0);
t('the code works even before the phone reports', status(a.request) === 'sending');
out([{ id: got[0].id, ok: true }]);
t('sent is shown to the student', status(a.request) === 'sent');
t('the dashboard never shows a code', !JSON.stringify(post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM))).includes(codeIn(got[0])));
const code = codeIn(got[0]), wrong = code === '111111' ? '222222' : '111111';
t('a wrong or missing code changes nothing', /Wrong code/.test(finish(a.request, 'thief-pass', wrong).error) && !finish(a.request, 'thief-pass').ok && login(OWN, 'old-pass').ok);
t('the right code in another browser is worth nothing', !finish('x'.repeat(64), 'thief-pass', code).ok);
t('a password that is not a hash is refused', !post({ action: 'reset_finish', request: a.request, code, new_password_hash: 'abc' }).ok);
const before = login(OWN, 'old-pass'), done = finish(a.request, 'new-pass-1', code);
t('the right code sets the password and signs in', done.ok && done.student_name === 'Sara' && !!done.session_token && done.role === 'student' && !done.is_admin, done);
t('the old password and the old session are dead', !login(OWN, 'old-pass').ok && !post({ action: 'get_my_results', student_id: before.student_id, session_token: before.session_token }).ok);
t('the new password works', login(OWN, 'new-pass-1').ok);
t('a code works once and is wiped', !finish(a.request, 'again-pass', code).ok && ![...rowsNow().cells.values()].includes(code));

const b = start(OWN, 'parent'); got = out().items;
t('the parent’s number on record gets it when asked', b.ok && b.left === 0 && got[0].to === '201100000002', got);
for (let i = 0; i < 4; i++) finish(b.request, 'thief-pass', codeIn(got[0]) === '111111' ? '222222' : '111111');
t('the fifth wrong code ends the request', /Too many wrong/.test(finish(b.request, 'thief-pass', codeIn(got[0]) === '111111' ? '222222' : '111111').error) && status(b.request) === 'locked' && !finish(b.request, 'thief-pass', codeIn(got[0])).ok);
t('two codes a day, then only a manual request', (r => r.ok && r.manual === 'limit' && !r.request)(start(OWN)) && start(OWN, 'parent').manual === 'limit');
t('an unknown account is refused', !start('01055555555').ok && !manual('01055555555').ok);
t('a staff account is refused', [start('01000000005'), manual('01000000005')].every(r => !r.ok && /can't be reset/.test(r.error)));

// ---- the manual request
const n0 = alerts.length, m = manual(OWN);
t('a manual request gives a 4-digit number', m.ok && /^\d{4}$/.test(m.ref) && m.request.length === 64, m);
t('the owner is told on Telegram: name, both numbers, the reason and the request number', alerts.length === n0 + 1 && ['Sara', '01000000002', '01100000002', m.ref, 'الكودين'].every(x => alerts.at(-1).includes(x)), alerts.at(-1));
const btn = rows0.at(-1)[0].map(x => x.callback_data);
t('with Approve and Deny buttons that fit Telegram', /^sa:[0-9a-f]{32}$/.test(btn[0]) && /^sd:[0-9a-f]{32}$/.test(btn[1]) && btn.every(x => x.length <= 64), btn);
t('waiting: no password can be set', status(m.request) === 'pending' && !finish(m.request, 'thief-pass').ok && !finish(m.request, 'thief-pass', m.ref).ok);
props.TELEGRAM_WEBHOOK_SECRET = 'whs'; props.TELEGRAM_BOT_TOKEN = 'T'; props.TELEGRAM_ADMIN_CHAT_ID = '77';
const tg = []; env.ctx._tgCall = (method, body) => { tg.push([method, body]); return { getContentText: () => '{}' }; };
let upd = 1; const tap = (data, from = 77, secret = 'whs') => env.ctx.handleTelegramUpdate({ parameter: { tg: secret } }, { update_id: upd++, callback_query: { id: 'q', data, from: { id: from }, message: { message_id: 5, text: 'x', chat: { id: from, type: 'private' } } } });
tap(btn[0], 99); tap(btn[0], 77, 'bad');
t('a tap by anyone else, or without the webhook secret, does nothing', status(m.request) === 'pending');
tap(btn[0]);
t('the owner’s tap on Approve approves', status(m.request) === 'verified' && tg.some(x => x[0] === 'editMessageText' && /اتوافق/.test(x[1].text)), tg);
tap(btn[1]); t('a late second tap changes nothing', status(m.request) === 'verified');
t('…and the same browser sets the password', finish(m.request, 'new-pass-3').ok && login(OWN, 'new-pass-3').ok && !finish(m.request, 'again').ok);
const m2 = manual(OWN); tap(rows0.at(-1)[0][1].callback_data);
t('Deny sets nothing', status(m2.request) === 'rejected' && !finish(m2.request, 'thief-pass').ok);
const m3 = manual(OWN);
t('three manual requests a day', m3.ok && (r => !r.ok && /Too many manual/.test(r.error))(manual(OWN)));
t('the list needs the owner', !post({ action: 'admin_fu2_sr_list' }).ok && !post({ action: 'admin_fu2_sr_list', student_id: done.student_id, session_token: done.session_token }).ok);
let list = post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM));
t('the dashboard shows the request number, both numbers and why', (r => r.kind === 'manual' && r.code === m3.ref && /1000000002$/.test(r.phone) && /1100000002$/.test(r.parent_phone) && r.note === 'limit')(list.rows[0]) && list.online === true, list.rows[0]);
const s3 = login(OWN, 'new-pass-3');
t('a student cannot approve their own request', !post({ action: 'admin_fu2_sr_decide', id: list.rows[0].id, approve: true, student_id: s3.student_id, session_token: s3.session_token }).ok);
const codeRow = list.rows.find(r => r.kind === 'code');
t('a code request can never be approved by hand', !post(Object.assign({ action: 'admin_fu2_sr_decide', id: codeRow.id, approve: true }, ADM)).ok);
t('the dashboard can approve too', post(Object.assign({ action: 'admin_fu2_sr_decide', id: list.rows[0].id, approve: true }, ADM)).status === 'verified');
t('a decided request no longer shows numbers', (r => r.status === 'verified' && !r.code && !r.phone)(post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM)).rows[0]));
at('2026-12-26T13:00:00');
t('an approved request ends after a day', status(m3.request) === 'expired' && !finish(m3.request, 'late-pass').ok);

// ---- the next day: failures do not use up the two codes
calm(); out();
t('a manual request needs a reason', (r => !r.ok && /code on WhatsApp first/.test(r.error))(manual(OWN)));
const c = start(OWN); t('two new codes the next day', c.ok && c.left === 1, c);
got = out().items; out([{ id: got[0].id, ok: false, error: 'this number is not on WhatsApp' }]);
t('a number without WhatsApp is said so', (r => r.status === 'failed' && r.note === 'no_whatsapp')(post({ action: 'reset_status', request: c.request })));
t('a code that was not sent does not count, and opens the manual way', start(OWN).left === 1 && manual(OWN).ok);
at('2026-12-26T13:05:00');
t('a code nobody took is never sent late', out().items.length === 0);
calm(); out(); const d = start(OWN); got = out().items; out([{ id: got[0].id, ok: true }]);
at('2026-12-26T13:21:00');
t('a code ends after 15 minutes', status(d.request) === 'expired' && !finish(d.request, 'late-pass', codeIn(got[0])).ok);
calm();
t('a silent phone counts as offline', start(OWN).manual === 'offline');

// ---- the name cannot carry a link; limits and upkeep
reg('01000000007', 'pw-123456', 'Go http://evil.com 0100', '01000000007'); out(); start('01000000007'); got = out().items;
t('a link in the name never reaches WhatsApp', got.length === 1 && !/http:\/\/|evil\.com|0100/.test(got[0].text), got);
t('no parent’s number on the account is said so', /no parent's number/.test(start('01000000007', 'parent').error));
at('2027-02-15T10:00:00'); calm(); out(); start(OWN);
t('rows older than 30 days are deleted', rowsNow().getLastRow() === 2, rowsNow().getLastRow());
post(Object.assign({ action: 'admin_fu2_sr_set', wa: '' }, ADM));
t('clearing the number turns the service off again', start(OWN).off === true && manual(OWN).off === true);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
