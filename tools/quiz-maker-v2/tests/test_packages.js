// R-PKG-1  Packages the owner makes (Packages.gs): who may manage them, what a package opens, price and lessons from the
// server, edits that never take access away, and the payment note (subject and grade, which subscription, amount due).
// Usage: node tests/test_packages.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, S1PHONE } = require('./test_p4_s4_support');
let fails = 0;
const J = o => JSON.stringify(o);
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : J(d)).slice(0, 700))); if (!ok) fails++; };

const W = makeWorld(), api = W.api;
['Revenue.gs', 'Packages.gs'].forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), api.env.ctx, { filename: f }));
api.env.setNow('2026-12-04T10:00:00Z');
const as = (who, p) => W.post(Object.assign({}, p, who));
const own = p => as(W.owner, p);
const SCI = 'science/secondary/grade-1-secondary', PROG = 'programming/baccalaureate/grade-1-secondary';
const L = n => SCI + '/chapter-' + n;
let v = 0;
const video = l => own({ action: 'admin_set_video', lesson: l, slot: 'lesson', video_url: 'https://www.youtube.com/embed/AAAAAAAAA' + (10 + v++) });
[L('1-lesson-1'), L('1-lesson-2'), L('2-lesson-1'), L('3-lesson-1')].forEach(video);
const watch = (who, l) => !!as(who, { action: 'get_video', lesson: l, slot: 'lesson' }).embed_url;
const cards = (who, grade) => as(who, { action: 'get_subscription_options', grade: grade || SCI }).packages;
const ask = (who, id, extra) => as(who, Object.assign({ action: 'request_subscription', grade: SCI, item_type: 'package', package: id, reference: 'TX' }, extra));
const approve = r => own({ action: 'admin_decide_payment', payment_id: r.payment_id, decision: 'approve' });
const save = p => own(Object.assign({ action: 'admin_package_save', name: 'Final push', grade: SCI, price: 150, lessons: [L('1-lesson-1'), L('2-lesson-1')] }, p));
const lastMessage = () => api.fetches.filter(f => f.body && f.body.text && /request/.test(f.body.text)).slice(-1)[0].body.text;

// --- only the owner
for (const [name, who] of [['teacher', W.T], ['teacher token', { token: W.token }], ['scoped assistant', W.A], ['owner assistant', W.L], ['student', W.S1], ['nobody', {}]]) {
  for (const action of ['admin_package_list', 'admin_package_save', 'admin_package_remove']) {
    t(`${name} cannot call ${action}`, as(who, { action, id: 1, name: 'x', grade: SCI, price: 1, lessons: [SCI + '/*'] }).ok === false);
  }
}
t('a refused call made no tab', !api.env.getSS('STU').getSheetByName('Packages'));

// --- making one
t('no name / bad price / no lessons / lesson of another grade: refused', [{ name: ' ' }, { price: 0 }, { price: '12.5' }, { lessons: [] }, { lessons: [PROG + '/chapter-1'] },
  { lessons: ['*'] }, { lessons: ['science/*'] }, { lessons: [SCI + '#p1'] }, { lessons: [SCI + '/../x'] }, { name: '=1+1' }, { grade: 'math/sat' }].every(x => save(x).ok === false));
let r = save();
const id1 = r.package && r.package.id;
t('the owner makes a package', r.ok && id1 === 1 && r.package.on === true && r.package.price === 150, r);
t('no payment text: the card shows but cannot be bought', cards(W.S1)[0].state === 'soon' && ask(W.S1, id1).ok === false, cards(W.S1));
api.env.props.PAY_INSTRUCTIONS_SCIENCE = 'Pay to 0100';
let c = cards(W.S1);
t('it is a card on that grade page, with the server price and lessons', c.length === 1 && c[0].name === 'Final push' && c[0].price === 150 && c[0].lessons.length === 2 && c[0].state === 'available' && c[0].pay_info === 'Pay to 0100', c);
t('not on another grade page', cards(W.S1, PROG).length === 0);
t('a guest gets no packages', as({}, { action: 'get_subscription_options', grade: SCI }).packages === undefined);
t('the owner sees it as a preview', cards(W.owner)[0].state === 'available');
t('a package cannot be bought through another grade page', as(W.S1, { action: 'request_subscription', grade: PROG, item_type: 'package', package: id1, reference: 'x' }).ok === false);

// --- buying: everything from the server
t('a price that changed since the card was drawn is refused', ask(W.S1, id1, { seen_price: 90 }).ok === false);
r = ask(W.S1, id1, { price: 1, scope: '*', lessons: ['*'], seen_price: 150 });
t('request: server scope, price and note', r.ok && r.price === 150 && r.scope === SCI + '#p1' && r.note === 'Senior 1 Science · Final push · 150 EGP', r);
t('asking twice gives the same request', ask(W.S1, id1).payment_id === r.payment_id);
let msg = lastMessage();
t('Telegram: subject and grade, subscription, amount due', /Subject: Senior 1 Science/.test(msg) && /Subscription: Final push/.test(msg) && /Should have paid: 150 EGP/.test(msg), msg);
t('waiting: the card says so and nothing opens', cards(W.S1)[0].state === 'pending' && !watch(W.S1, L('1-lesson-1')));
let d = approve(r);
t('approved to the year end', d.ok && d.expires_at === '2027-08-01', d);
t('opens exactly its lessons', watch(W.S1, L('1-lesson-1')) && watch(W.S1, L('2-lesson-1')) && !watch(W.S1, L('1-lesson-2')) && !watch(W.S1, L('3-lesson-1')));
t('opens nothing for someone else', !watch(W.S2, L('1-lesson-1')));
t('the card says owned, and it cannot be bought again', cards(W.S1)[0].state === 'owned' && ask(W.S1, id1).ok === false);

// --- editing
r = save({ id: id1, name: 'Final push!', price: 200, lessons: [L('1-lesson-1'), L('2-lesson-1'), L('3-lesson-1')] });
t('adding a lesson keeps the package and gives it to earlier buyers', r.ok && r.package.id === id1 && watch(W.S1, L('3-lesson-1')) && cards(W.S2)[0].price === 200, r);
r = save({ id: id1, price: 200, lessons: [L('1-lesson-2')] });
const id2 = r.package && r.package.id;
t('removing lessons makes a new version', r.ok && id2 === 2 && cards(W.S2).length === 1 && cards(W.S2)[0].id === 2, r);
t('earlier buyers keep every lesson and also get the added one', [L('1-lesson-1'), L('2-lesson-1'), L('3-lesson-1'), L('1-lesson-2')].every(l => watch(W.S1, l)));
t('...and still own the package', cards(W.S1)[0].state === 'owned');
t('the old version cannot be bought or edited any more', ask(W.S2, id1).ok === false && save({ id: id1 }).ok === false);
r = ask(W.S2, id2);
const waiting = r;
r = save({ id: id2, lessons: [L('3-lesson-1')], share_new: false });
const id3 = r.package && r.package.id;
approve(waiting);
t('a request sent before an edit still opens what the student asked for, and only that', watch(W.S2, L('1-lesson-2')) && !watch(W.S2, L('3-lesson-1')) && !watch(W.S2, L('1-lesson-1')));
t('...and he may buy the new version', cards(W.S2)[0].id === id3 && cards(W.S2)[0].state === 'available', cards(W.S2));
t('the grade of a package cannot change', save({ id: id3, grade: PROG, lessons: [PROG + '/*'] }).ok === false);

// --- off, removed
let list = own({ action: 'admin_package_list' });
t('the list shows one row with its buyers (all versions)', list.packages.length === 1 && list.packages[0].sold === 2 && list.packages[0].waiting === 0 && list.grades.length === 4, list.packages);
save({ id: id3, lessons: [L('3-lesson-1')], on: false });
t('switched off: no card, no sale, access stays', cards(W.S2).length === 0 && ask(W.S2, id3).ok === false && watch(W.S1, L('1-lesson-1')) && watch(W.S2, L('1-lesson-2')));
t('removed: gone from the list, access stays', own({ action: 'admin_package_remove', id: id3 }).ok && own({ action: 'admin_package_list' }).packages.length === 0 && watch(W.S1, L('1-lesson-1')) && watch(W.S2, L('1-lesson-2')));
t('its id is never used again', save().package.id === 4);
own({ action: 'admin_package_remove', id: 4 });

// --- a chapter, a whole grade, Programming
[1, 2].forEach(n => { video(PROG + '/c' + n + '-a'); own({ action: 'admin_set_lesson_tags', lesson: PROG + '/c' + n + '-a', chapter: n, term: 1 }); });
r = save({ name: 'Chapter one', grade: PROG, price: 70, lessons: [PROG + '#ch1'], pay_info: 'Own text' });
t('Programming: its own payment text is used', cards(W.S1, PROG)[0].pay_info === 'Own text' && cards(W.S1, PROG)[0].state === 'available');
r = ask(W.S1, r.package.id, { grade: PROG }); approve(r);
t('a chapter opens that chapter only', r.note === 'Senior 1 Programming · Chapter one · 70 EGP' && watch(W.S1, PROG + '/c1-a') && !watch(W.S1, PROG + '/c2-a'), r);
video(PROG + '/c1-b'); own({ action: 'admin_set_lesson_tags', lesson: PROG + '/c1-b', chapter: 1, term: 1 });
t('a lesson added to that chapter later opens too', watch(W.S1, PROG + '/c1-b'));
r = save({ name: 'Everything', price: 900, lessons: [SCI + '/*', L('1-lesson-1')] });
approve(ask(W.S2, r.package.id));
video(SCI + '/final-exam');
t('a whole grade opens everything in it, later lessons too, and nothing else', watch(W.S2, SCI + '/final-exam') && watch(W.S2, L('3-lesson-1')) && !watch(W.S2, PROG + '/c1-a'));
t('revoking the payment takes the access away', own({ action: 'admin_revoke_access', phone: S1PHONE, scope: PROG + '#p5' }).ok && !watch(W.S1, PROG + '/c1-a'));

// --- the payment note of everything else
as(W.S1, { action: 'request_subscription', grade: 'grade-1-secondary', item_type: 'term', term: 1, reference: 'TX' });
msg = lastMessage();
t('Programming term: subject, half year, amount', /Subject: Senior 1 Programming/.test(msg) && /Subscription: Half year \(Term 1\)/.test(msg) && /Should have paid: 1000 EGP/.test(msg), msg);
as(W.S1, { action: 'request_access', lesson: PROG + '/c2-a', reference: 'TX', note: 'Senior 1 Programming · Full year · 9999 EGP' });
msg = lastMessage();
t('one lesson: says so, and no price set is said plainly', /Subject: Senior 1 Programming/.test(msg) && /Subscription: One lesson/.test(msg) && /no price set/.test(msg), msg);
api.env.getSS('STU').getSheetByName('Payments').appendRow(['OLD1', S1PHONE, 'x', PROG + '#ch3', 'ref', 'Grade 1 · Chapter 3 · 250 EGP', 'pending', '2026-11-01 09:00:00', '']);
const over = own({ action: 'admin_access_overview' }), find = f => over.payments.find(f).info;
t('access dashboard: an old request shows its subject too', J(find(p => p.payment_id === 'OLD1')) === J({ course: 'Senior 1 Programming', plan: 'Chapter 3', due: '250 EGP' }), find(p => p.payment_id === 'OLD1'));
t('access dashboard: an amount typed by a student in a lesson request is never the amount due', find(p => p.scope === PROG + '/c2-a').due === '', find(p => p.scope === PROG + '/c2-a'));
t('access dashboard: the name of the package a student holds', over.access.some(a => a.scope === SCI + '#p6' && a.plan === 'Everything'), over.access);

// --- revenue
const rev = own({ action: 'admin_revenue_report' });
t('revenue reads package, new and old amounts, never the student-typed one', rev.totals.all_time.amount === 150 + 200 + 900 && rev.totals.pending.amount === 1000 + 250, rev.totals);
t('revenue names the package', rev.rows.some(x => x.kind === 'package' && x.item === 'Senior 1 Science · Everything'), rev.rows);

// --- without Packages.gs
const W2 = makeWorld();
t('without Packages.gs: no packages and no crash', W2.post(Object.assign({ action: 'get_subscription_options', grade: SCI }, W2.S1)).packages.length === 0 && W2.post(Object.assign({ action: 'admin_package_list' }, W2.owner)).ok === false);

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
