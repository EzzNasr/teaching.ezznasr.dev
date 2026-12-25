// Password reset through Platform Technical Support (SupportReset.gs, Dec 2026): possession of the WhatsApp number, not
// knowledge of the parent's number. Run: node tests/test_support_reset.js
const { load } = require('./harness');
const path = require('path'), crypto = require('crypto');
let pass = 0, fail = 0;
const t = (name, cond, extra) => { (cond ? pass++ : fail++); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  -> ' + JSON.stringify(extra))); };
const H = s => crypto.createHash('sha256').update(s).digest('hex');
const AS = path.join(__dirname, '../apps_script');
const env = load(['Code.gs', 'FollowupRouter.gs', 'FollowupWhatsApp.gs', 'SupportReset.gs'].map(f => path.join(AS, f)), { clock: true, props: { WA_MODE: 'off' } });
const { post, props } = env;
const alerts = []; env.ctx._notifyAdmin = s => { if (String(s).indexOf('كلمة السر') !== -1) alerts.push(String(s)); };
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
const start = phone => post({ action: 'reset_start', phone });
const status = request => post({ action: 'reset_status', request }).status;
const finish = (request, pw) => post({ action: 'reset_finish', request, new_password_hash: H(pw) });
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

// ---- by hand
const a = start(OWN);
t('a request gives a 6-digit code, a secret and the number', a.ok && /^\d{6}$/.test(a.code) && a.request.length === 64 && a.wa === '201099990000', a);
t('nothing about the account leaks in the answer', !/Sara|parent|1100000002/.test(JSON.stringify(a)), a);
t('the secret is not stored', ![...env.getSS('DATA').getSheetByName('ResetRequests').cells.values()].includes(a.request));
t('the owner is told on Telegram when approval is by hand', alerts.length === 1 && alerts[0].includes(a.code));
t('waiting: no password can be set yet', status(a.request) === 'pending' && !finish(a.request, 'new-pass-1').ok);
t('an unknown account is refused', !start('01055555555').ok);
t('a staff account is refused', (r => !r.ok && /can't be reset/.test(r.error))(start('01000000005')));
t('the list needs the owner', !post({ action: 'admin_fu2_sr_list' }).ok && !post({ action: 'admin_fu2_sr_list', student_id: old.student_id, session_token: old.session_token }).ok);
let list = post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM));
t('the owner sees the code and both numbers to compare', (r => r.code === a.code && /1000000002$/.test(r.phone) && /1100000002$/.test(r.parent_phone))(list.rows[0]), list.rows[0]);
t('a student cannot approve their own request', !post({ action: 'admin_fu2_sr_decide', id: list.rows[0].id, approve: true, student_id: old.student_id, session_token: old.session_token }).ok);
const before = login(OWN, 'old-pass');
t('the owner approves', post(Object.assign({ action: 'admin_fu2_sr_decide', id: list.rows[0].id, approve: true }, ADM)).status === 'verified');
t('a wrong secret sees nothing', status('x'.repeat(64)) === 'expired' && !finish('x'.repeat(64), 'thief-pass').ok);
t('a password that is not a hash is refused', !post({ action: 'reset_finish', request: a.request, new_password_hash: 'abc' }).ok);
const done = finish(a.request, 'new-pass-1');
t('the student sets a new password and is signed in', done.ok && done.student_name === 'Sara' && !!done.session_token && done.role === 'student' && !done.is_admin, done);
t('the old password and the old session are dead', !login(OWN, 'old-pass').ok && !post({ action: 'get_my_results', student_id: before.student_id, session_token: before.session_token }).ok);
t('the new password works', login(OWN, 'new-pass-1').ok);
t('a request works once', !finish(a.request, 'again-pass').ok);

const b = start(OWN);
list = post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM));
post(Object.assign({ action: 'admin_fu2_sr_decide', id: list.rows[0].id, approve: false }, ADM));
t('a rejected request sets nothing', status(b.request) === 'rejected' && !finish(b.request, 'new-pass-2').ok);
t('a decided request no longer shows numbers or its code', (r => r.status === 'rejected' && !r.code && !r.phone)(post(Object.assign({ action: 'admin_fu2_sr_list' }, ADM)).rows[0]));

// ---- automatic, through the phone app
env.ctx.fu2_wa_setupDevice('ezz-main,support');
const tok = props.WA_DEVICE_TOKEN;
const inn = (from, code, session = 'support', wa_token = tok) => post({ action: 'admin_fu2_sr_in', wa_token, session, messages: [{ from, code }] });
t('no session named: the phone is refused', !inn('201000000002', '111111').ok);
post(Object.assign({ action: 'admin_fu2_sr_set', wa: '01099990000', session: 'support' }, ADM));
at('2026-12-25T12:00:00'); Object.keys(env.cache).forEach(k => delete env.cache[k]);
const n = alerts.length, c = start(OWN);
t('automatic: no Telegram message for each request', alerts.length === n);
t('the phone needs its token', !inn('201000000002', c.code, 'support', 'nope').ok && status(c.request) === 'pending');
t('another WhatsApp number of ours is refused', !inn('201000000002', c.code, 'ezz-main').ok && status(c.request) === 'pending');
t('the code from a stranger’s number confirms nothing', inn('201200000009', c.code).results[0] === 'other_number' && status(c.request) === 'pending');
t('a hidden number (no digits) confirms nothing', inn('', c.code).results[0] === 'other_number' && status(c.request) === 'pending');
t('a wrong code is unknown', inn('201000000002', c.code === '123456' ? '123457' : '123456').results[0] === 'unknown');
t('the right code from the student’s own number confirms', inn('201000000002', c.code).results[0] === 'verified' && status(c.request) === 'verified');
t('…and the password is set', finish(c.request, 'new-pass-3').ok && login(OWN, 'new-pass-3').ok);
const d = start(OWN);
t('the parent’s number on record confirms too', inn('201100000002', d.code).results[0] === 'verified');
at('2026-12-26T13:00:00');
t('an approved request ends after a day', status(d.request) === 'expired' && !finish(d.request, 'late-pass').ok);
const e = start(OWN);
at('2026-12-27T14:00:00');
t('a waiting request ends after a day', status(e.request) === 'expired' && inn('201000000002', e.code).results[0] === 'unknown');

// ---- limits and upkeep
Object.keys(env.cache).forEach(k => delete env.cache[k]);
for (let i = 0; i < 5; i++) start(OWN);
t('five requests an hour for one number, then a pause', (r => !r.ok && /Too many/.test(r.error))(start(OWN)));
Object.keys(env.cache).forEach(k => delete env.cache[k]);
at('2027-02-15T10:00:00'); start(OWN);
t('rows older than 30 days are deleted', env.getSS('DATA').getSheetByName('ResetRequests').getLastRow() === 2, env.getSS('DATA').getSheetByName('ResetRequests').getLastRow());
post(Object.assign({ action: 'admin_fu2_sr_set', wa: '' }, ADM));
t('clearing the number turns the service off again', start(OWN).off === true);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
