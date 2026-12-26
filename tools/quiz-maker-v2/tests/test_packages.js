// R-PKG-1  Packages the owner makes (Packages.gs): who may manage them, what a package opens, price and lessons from the
// server, edits that never take access away, and the payment note (subject and grade, which subscription, amount due).
// Usage: node tests/test_packages.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld, setStudent, S1PHONE, TPHONE } = require('./test_p4_s4_support');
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

// --- only the owner and teachers (inside their subjects)
const ACTS = ['admin_package_list', 'admin_package_save', 'admin_package_remove', 'admin_subcard_save'];
for (const [name, who] of [['teacher token', { token: W.token }], ['scoped assistant', W.A], ['owner assistant', W.L], ['student', W.S1], ['nobody', {}]]) {
  for (const action of ACTS) {
    t(`${name} cannot call ${action}`, as(who, { action, id: 1, name: 'x', grade: SCI, key: 'y1', state: 'off', price: 1, lessons: [SCI + '/*'] }).ok === false);
  }
}
const none = as(W.T, { action: 'admin_package_list' });
t('a math teacher sees Prep 3 Math only, with no built-in card', none.ok && none.grades.map(g => g.grade).join() === 'math/preparatory/grade-3-preparatory' && !none.builtin.length && !none.packages.length, none);
for (const action of ACTS.slice(1)) {
  t(`a math teacher cannot ${action} on Science`, as(W.T, { action, id: 1, name: 'x', grade: SCI, key: 'y1', state: 'off', price: 1, lessons: [SCI + '/*'] }).ok === false);
}
t('a refused call made no tab', !api.env.getSS('STU').getSheetByName('Packages') && !api.env.getSS('STU').getSheetByName('SubCards'));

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
t('the list shows one row with its buyers (all versions)', list.packages.length === 1 && list.packages[0].sold === 2 && list.packages[0].waiting === 0 && list.grades.length === 5, list.packages);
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

// --- the built-in cards
const W3 = makeWorld(), api3 = W3.api;
['Revenue.gs', 'Packages.gs'].forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), api3.env.ctx, { filename: f }));
api3.env.setNow('2026-12-04T10:00:00Z');
api3.env.props.PAY_INSTRUCTIONS_SCIENCE = 'Pay to 0100';
const as3 = (who, p) => W3.post(Object.assign({}, p, who)), own3 = p => as3(W3.owner, p);
[L('1-lesson-1'), L('2-lesson-1')].forEach((l, i) => own3({ action: 'admin_set_video', lesson: l, slot: 'lesson', video_url: 'https://www.youtube.com/embed/BBBBBBBBB1' + i }));
const opts = (who, grade) => as3(who, { action: 'get_subscription_options', grade: grade || SCI });
const buy = (who, p) => as3(who, Object.assign({ action: 'request_subscription', grade: SCI, reference: 'TX' }, p));
const card = p => own3(Object.assign({ action: 'admin_subcard_save', grade: SCI }, p));
let o = opts(W3.S1);
t('untouched: the same cards and prices as before', o.chapters.map(c => c.price).join() === '100,100' && o.half.price === 300 && o.year.price === 500 && o.year.name === '' && !api3.env.getSS('STU').getSheetByName('SubCards'), o);
const kept = buy(W3.S1, { item_type: 'chapter', chapter: 1 });
card({ key: 'ch*', price: 120 }); card({ key: 'ch2', price: 80, name: 'Second' }); card({ key: 'y1', price: 700, name: 'All year', pay_info: 'Year pay' }); card({ key: 't1', state: 'off' });
o = opts(W3.S1);
t('price, name and payment text are the edited ones', o.chapters.map(c => c.price).join() === '120,80' && o.chapters[1].name === 'Second' && o.year.price === 700 && o.year.name === 'All year' && o.year.pay_info === 'Year pay', o);
t('a hidden card is not shown and cannot be bought', o.half === null && buy(W3.S1, { item_type: 'half' }).ok === false);
t('a price that changed since the card was drawn is refused', buy(W3.S2, { item_type: 'year', seen_price: 500 }).ok === false);
r = buy(W3.S2, { item_type: 'year', seen_price: 700, price: 1 });
t('the server price goes into the note', r.ok && r.price === 700 && r.note === 'Senior 1 Science · Full year · 700 EGP', r);
t('a request sent before an edit keeps its amount and still opens', own3({ action: 'admin_decide_payment', payment_id: kept.payment_id, decision: 'approve' }).ok && /100 EGP$/.test(kept.note) && !!as3(W3.S1, { action: 'get_video', lesson: L('1-lesson-1'), slot: 'lesson' }).embed_url, kept);
card({ key: 'ch1', state: 'removed' });
t('removing a card takes nothing from its buyers', opts(W3.S1).chapters.every(c => c.chapter !== 1) && !!as3(W3.S1, { action: 'get_video', lesson: L('1-lesson-1'), slot: 'lesson' }).embed_url);
card({ key: 'ch2', price: '', name: '' });
t('an emptied field goes back to the inherited value', opts(W3.S1).chapters.filter(c => c.chapter === 2)[0].price === 120);
t('bad key, price, state or name: refused', [{ key: 'p1' }, { key: 'y1', price: -1 }, { key: 'y1', state: 'x' }, { key: 'y1', name: '=1' }, { key: 'y1', grade: PROG, price: 5 }].every(x => card(x).ok === false));
let l = own3({ action: 'admin_package_list' });
const row = (k, g) => l.builtin.filter(x => x.grade === (g || SCI) && x.key === k)[0];
t('the page lists every built-in card with its state', l.role === 'owner' && row('t1').state === 'off' && row('y1').price === 700 && row('ch1').state === 'removed' && row('ch*').price === 120 && row('ch*', PROG).price === 250, l.builtin);

// Programming
[1, 2].forEach(n => own3({ action: 'admin_set_lesson_tags', lesson: PROG + '/c' + n, chapter: n, term: 1 }));
const pcard = p => own3(Object.assign({ action: 'admin_subcard_save', grade: PROG }, p));
pcard({ key: 'ch1', price: 60 }); pcard({ key: 't1', state: 'off' });
o = opts(W3.S1, PROG);
t('Programming: chapter price edited, term hidden', o.chapters.map(c => c.price).join() === '60,250' && o.term === null && buy(W3.S1, { grade: PROG, item_type: 'term', term: 1 }).ok === false, o);

// --- a teacher of the subject
setStudent(api3, TPHONE, { teacher_scope: 'science' });
l = as3(W3.T, { action: 'admin_package_list' });
t('a Science teacher sees the Science grades only', l.ok && l.role === 'teacher' && l.grades.map(g => g.grade).every(g => /^science/.test(g)) && l.grades.length === 2 && l.builtin.every(x => /^science/.test(x.grade)), l);
const tc = p => as3(W3.T, Object.assign({ action: 'admin_subcard_save', grade: SCI }, p));
t('...edits a built-in card of the subject, on sale at once, without touching the payment text', tc({ key: 'y1', price: 650, pay_info: 'Teacher number' }).ok && opts(W3.S1).year.price === 650 && opts(W3.S1).year.pay_info === 'Year pay');
t('...but no Programming card', as3(W3.T, { action: 'admin_subcard_save', grade: PROG, key: 'ch1', price: 1 }).ok === false);
const tsave = p => as3(W3.T, Object.assign({ action: 'admin_package_save', name: 'Mine', grade: SCI, price: 50, lessons: [L('1-lesson-1')], pay_info: 'Teacher number' }, p));
r = tsave();
t('...makes a card, with the owner payment text', r.ok && r.package.pay_info === '' && opts(W3.S2).packages[0].pay_info === 'Pay to 0100', r);
own3({ action: 'admin_package_save', id: r.package.id, name: 'Mine', grade: SCI, price: 50, lessons: [L('1-lesson-1')], pay_info: 'Owner text' });
t('...and cannot change what the owner set there', tsave({ id: r.package.id }).package.pay_info === 'Owner text');
const progPkg = own3({ action: 'admin_package_save', name: 'P', grade: PROG, price: 10, lessons: [PROG + '/*'] }).package.id;
t('...cannot see, edit or remove a Programming package', !as3(W3.T, { action: 'admin_package_list' }).packages.some(p => p.id === progPkg) && tsave({ id: progPkg }).ok === false && as3(W3.T, { action: 'admin_package_remove', id: progPkg }).ok === false && tsave({ grade: PROG, lessons: [PROG + '/*'] }).ok === false);
t('the owner can remove what a teacher made', own3({ action: 'admin_package_remove', id: r.package.id }).ok);

// --- changing what a built-in card opens
r = tsave({ name: 'Year, changed', replaces: 'y1', section: 'featured', lessons: [L('2-lesson-1')] });
o = opts(W3.S2);
t('a card that replaces a built-in one hides it and keeps its payment text', r.ok && o.year === null && o.packages.some(p => p.name === 'Year, changed' && p.pay_info === 'Year pay' && p.section === 'featured'), o);
// --- Prep 3 Math: two free practice-exam lessons and the 14 exams behind a 150 EGP package
const WM = makeWorld(), MATH = 'math/preparatory/grade-3-preparatory', M = n => MATH + '/practice-exams-' + n;
['Revenue.gs', 'Packages.gs'].forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps_script', f), 'utf8'), WM.api.env.ctx, { filename: f }));
WM.api.env.setNow('2026-12-26T10:00:00Z');
const wm = (who, p) => WM.post(Object.assign({}, p, who)), seeM = l => !!wm(WM.S1, { action: 'get_video', lesson: l, slot: 'lesson' }).embed_url;
['part-1', 'part-2', '14'].forEach((n, i) => wm(WM.owner, { action: 'admin_set_video', lesson: M(n), slot: 'lesson', video_url: 'https://www.youtube.com/embed/BBBBBBBBB' + (10 + i) }));
wm(WM.owner, { action: 'admin_set_lesson_lock', lesson: M('14'), locked: true });
['part-1', 'part-2'].forEach(n => { wm(WM.owner, { action: 'admin_set_lesson_lock', lesson: M(n), locked: false }); wm(WM.owner, { action: 'admin_set_video', lesson: M(n), slot: 'lesson', locked: false }); });
t('math: the two parts are free, the 14 exams are not', seeM(M('part-1')) && seeM(M('part-2')) && !seeM(M('14')));
r = wm(WM.owner, { action: 'admin_package_save', name: '14 exams', grade: MATH, price: 150, lessons: [M('14')], pay_info: 'Pay' });
o = wm(WM.S1, { action: 'get_subscription_options', grade: MATH });
t('math: the page sells one card, 150, and no chapter or term', r.ok && o.packages.length === 1 && o.packages[0].price === 150 && !o.chapters.length && !o.term, o);
r = wm(WM.S1, { action: 'request_subscription', grade: MATH, item_type: 'package', package: o.packages[0].id, reference: 'TX', seen_price: 150 });
t('math: the request says Prep 3 Math and 150', r.ok && r.note === 'Prep 3 Math \u00b7 14 exams \u00b7 150 EGP', r);
d = wm(WM.owner, { action: 'admin_decide_payment', payment_id: r.payment_id, decision: 'approve' });
t('math: approved, it opens the 14 exams', d.ok && seeM(M('14')), d);

// --- without Packages.gs
const W2 = makeWorld();
t('without Packages.gs: no packages and no crash', W2.post(Object.assign({ action: 'get_subscription_options', grade: SCI }, W2.S1)).packages.length === 0 && W2.post(Object.assign({ action: 'admin_package_list' }, W2.owner)).ok === false);

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
