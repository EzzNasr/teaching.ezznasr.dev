// R-REV-2: admin_revenue_by_teacher + admin_revenue_set_fee (Revenue.gs), and the report builders in assets/revenue-report.js.
//   node tests/test_revenue_by_teacher.js        (run from tools/quiz-maker-v2)
// Owner only. Every approved website sale is attributed to who earned it: the teacher whose subject it is, the owner
// (subjects no teacher has, no fee) or a "shared subject" bucket (two or more teachers). The platform fee is a percent
// or a fixed amount per sale, only on teachers' sales. Pending is shown apart and never counted. The numbers tie out
// (purchases = course totals = bucket totals = site totals) and the PDF/CSV builders print exactly those numbers.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent, colEnsure, S1PHONE, S2PHONE } = require('./test_p4_s4_support');
const RR = require('../../../assets/revenue-report.js');
let fails = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 600))); if (!ok) fails++; };
const J = o => JSON.stringify(o);

const W = makeWorld();
const { api, post } = W;
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Revenue.gs'), 'utf8'), api.env.ctx, { filename: 'Revenue.gs' });
api.env.setNow('2026-12-06T10:00:00Z');
const as = (who, p) => post(Object.assign({}, p, who));
const byT = () => as(W.owner, { action: 'admin_revenue_by_teacher' });

const pay = api.tab('Payments');
for (let r = pay.getLastRow(); r >= 2; r--) for (let c = 1; c <= 12; c++) pay.set(r, c, '');
const row = (id, name, scope, status, amount) => {
  const r = pay.getLastRow() + 1;
  [id, S1PHONE, name, scope, 'REF-' + id, 'n', status, '2026-12-01 10:00:00', status === 'pending' ? '' : '2026-12-01 11:00:00'].forEach((v, i) => pay.set(r, i + 1, v));
  if (amount !== undefined) pay.set(r, colEnsure(pay, 'amount'), amount);
};
row('M1', 'Math Student', 'math/test-course/lesson-1', 'approved', 60);
row('M2', 'Math Student', 'math/test-course/lesson-2', 'approved', 50);
row('M3', 'Math Student', 'math/test-course/lesson-3', 'pending', 60);
row('M4', '=cmd|calc', 'math/other-course/lesson-1', 'approved');            // no price at all
row('P1', 'Prog Student', 'programming/test-course/lesson-1', 'approved', 99);
row('P2', 'Prog Student', 'programming/baccalaureate/grade-1-secondary#ch3', 'approved', 250);
row('X1', 'Rejected', 'math/test-course/lesson-1', 'rejected', 60);

// ---- who may call
for (const [name, who] of [['teacher', W.T], ['assistant', W.A], ['legacy assistant', W.L], ['student', W.S1], ['nobody', {}]])
  for (const action of ['admin_revenue_by_teacher', 'admin_revenue_set_fee']) t(`${name} cannot call ${action}`, as(who, { action, mode: 'percent', value: 10 }).ok === false);
t('a refused set_fee changed nothing', !api.env.props.REV_FEE_MODE && !api.env.props.REV_FEE_VALUE);

// ---- the fee setting
for (const [label, p] of [['bad mode', { mode: 'half', value: 5 }], ['negative', { mode: 'percent', value: -1 }], ['over 100 percent', { mode: 'percent', value: 101 }], ['not a number', { mode: 'fixed', value: 'abc' }], ['too large', { mode: 'fixed', value: 1e9 }]])
  t('set_fee refuses ' + label, as(W.owner, Object.assign({ action: 'admin_revenue_set_fee' }, p)).ok === false);
let r = byT();
t('no fee set = 0 percent', r.ok && r.fee.mode === 'percent' && r.fee.value === 0 && r.totals.fee === 0, J(r.fee));
r = as(W.owner, { action: 'admin_revenue_set_fee', mode: 'percent', value: 10 });
t('set_fee percent 10 saved', r.ok && r.fee.value === 10 && api.env.props.REV_FEE_MODE === 'percent' && api.env.props.REV_FEE_VALUE === '10', J(r));

// ---- attribution and numbers
r = byT();
const owner = r.buckets.find(b => b.kind === 'owner'), math = r.buckets.find(b => b.kind === 'teacher' && b.scope.includes('math'));
t('buckets: the owner and the math teacher', r.ok && owner && math && r.buckets.length === 2, J(r.buckets.map(b => [b.id, b.kind, b.scope])));
t('the owner has the subjects no teacher has', J(owner.scope) === J(['programming', 'english', 'science']), J(owner.scope));
t('math teacher: 2 priced sales + 1 unpriced = 3 purchases, gross 110', math.count === 3 && math.gross === 110 && math.unpriced === 1, J([math.count, math.gross, math.unpriced]));
t('math teacher: 10 percent fee = 11, net 99', math.fee === 11 && math.net === 99, J([math.fee, math.net]));
t('the owner: programming 99 + 250, no fee', owner.count === 2 && owner.gross === 349 && owner.fee === 0 && owner.net === 349, J([owner.count, owner.gross, owner.fee, owner.net]));
t('pending is apart and not counted (math: 1 of 60)', math.pending.count === 1 && math.pending.amount === 60 && r.totals.pending.count === 1, J(math.pending));
t('rejected is never counted', !J(r).includes('Rejected'));
t('site totals: 459 gross, 11 fee, 448 net, 5 purchases', r.totals.gross === 459 && r.totals.fee === 11 && r.totals.net === 448 && r.totals.count === 5, J(r.totals));
t('courses of the math teacher: test-course 110, other-course 0', J(math.courses.map(c => [c.course, c.gross])) === J([['math/test-course', 110], ['math/other-course', 0]]), J(math.courses));
t('no phone number and no payment reference in the data', !J(r).includes(S1PHONE.slice(-9)) && !J(r).includes('REF-'));
t('the numbers tie out (client cross-check)', RR.check(r).length === 0, J(RR.check(r)));
t('nothing was written to Payments', J(api.rows('Payments')).includes('M1'));

// ---- a fixed fee, never more than the sale
as(W.owner, { action: 'admin_revenue_set_fee', mode: 'fixed', value: 25 });
r = byT();
const m2 = r.buckets.find(b => b.kind === 'teacher');
t('fixed 25 per sale: 25 + 25 + 0 (the unpriced sale has no value) = 50', m2.fee === 50 && m2.net === 60 && m2.gross === 110, J([m2.fee, m2.net]));
as(W.owner, { action: 'admin_revenue_set_fee', mode: 'fixed', value: 80 });
r = byT();
t('a fixed fee never exceeds the sale: 60 + 50 = 110, net 0', r.buckets.find(b => b.kind === 'teacher').fee === 110 && r.buckets.find(b => b.kind === 'teacher').net === 0);
t('the owner still pays no fee', r.buckets.find(b => b.kind === 'owner').fee === 0);
as(W.owner, { action: 'admin_revenue_set_fee', mode: 'percent', value: 12.5 });
r = byT();
t('12.5 percent of 110 = 13.75', r.buckets.find(b => b.kind === 'teacher').fee === 13.75 && RR.check(r).length === 0, J(r.buckets.find(b => b.kind === 'teacher').fee));

// ---- a second teacher in math: the subject is shared and cannot be split
setStudent(api, S2PHONE, { role: 'teacher', teacher_scope: 'math' });
r = byT();
const sh = r.buckets.find(b => b.kind === 'shared');
t('two teachers in math: one "shared subject" bucket holds the math sales', sh && sh.scope[0] === 'math' && sh.gross === 110 && sh.who.length === 2 && RR.check(r).length === 0, J(sh && [sh.id, sh.gross, sh.who]));
t('shared bucket carries the fee', sh.fee === 13.75, sh.fee);

// ---- the report builders print exactly these numbers
const ctx = { lang: 'en', today: '2026-12-06', nameOf: p => p.item.split('/').pop(), courseName: c => c };
const csvT = RR.teacherCsv(r, ctx, null);
t('teacher CSV: BOM, CRLF, header, a TOTAL row', csvT.charCodeAt(0) === 0xfeff && csvT.includes('\r\n') && /Platform fee \(EGP\)/.test(csvT) && /TOTAL/.test(csvT), csvT.slice(0, 300));
t('CSV: a name that looks like a formula is neutralised', !/(^|,)=cmd/.test(csvT) && RR.siteCsv(r, ctx).includes("'=cmd|calc"), RR.siteCsv(r, ctx));
const siteC = RR.siteCsv(r, ctx).trim().split('\r\n');
t('site CSV: 5 purchases + header + total', siteC.length === 7 && /^,,,TOTAL,,,459\.00,13\.75,445\.25,$/.test(siteC[6]), siteC[6]);
const html = RR.siteHtml(r, ctx);
t('site PDF page: totals and the fee rule are printed', html.includes('459.00') && html.includes('12.5% of every sale') && html.includes('Platform fees'), '');
t('Arabic page is right to left', /dir="rtl"/.test(RR.siteHtml(r, Object.assign({}, ctx, { lang: 'ar' }))));
t('a teacher page has no other teacher or owner purchases', !RR.teacherHtml(r, ctx, [sh.id]).includes('programming'), '');

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
