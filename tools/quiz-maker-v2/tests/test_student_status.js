// R-STATUS-1: admin_set_student_status is owner only, writes by header name, and admin_get_all returns it.
const { load } = require('./harness');
const crypto = require('crypto');
let pass = 0, fail = 0;
const t = (name, cond) => { (cond ? pass++ : fail++); console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const { post, getSS } = load(process.argv[2]);
const H = s => crypto.createHash('sha256').update(s).digest('hex');
const reg = (phone, pw) => post({ action: 'register_student', phone, password_hash: H(pw), display_name: pw, year: 'Senior 1', parent_phone: '01100000009' });
const a = reg('01000000001', 'a'), b = reg('01000000002', 'b');
const sh = getSS('STU').getSheetByName('Students');
const col = n => { for (let c = 1; c <= 15; c++) if (sh.get(1, c) === n) return c; return 0; };
sh.set(2, col('is_admin'), true);
const cr = r => ({ student_id: r.student_id, session_token: r.session_token });
const set = (who, status) => post(Object.assign({ action: 'admin_set_student_status', target: '01000000002', status }, cr(who)));
const seen = () => post(Object.assign({ action: 'admin_get_all' }, cr(a))).students[1].status;

t('blank before any change', seen() === '');
t('a student is refused', set(b, 'archived').ok === false && seen() === '');
t('owner sets archived', set(a, 'archived').ok === true && seen() === 'archived' && sh.get(3, col('status')) === 'archived');
t('unknown status refused', set(a, 'deleted').ok === false && seen() === 'archived');
t('owner sets back to active', set(a, '').ok === true && seen() === '');
t('the account still works', post(Object.assign({ action: 'get_my_results' }, cr(b))).ok === true);
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
