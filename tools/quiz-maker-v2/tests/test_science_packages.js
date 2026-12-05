// R-SUB-SCIENCE  Science packages (owner, 2026-12-04): chapter 100, half-year revision 300, full year 500,
// for Prep 3 and Senior 1. The half-year revision opens the lessons that existed on that day, nothing later.
// Usage: node tests/test_science_packages.js apps_script/Code.gs
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { load } = require('./harness');
let pass = 0, fail = 0;
const t = (n, c, x) => { (c ? pass++ : fail++); console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
const H = s => crypto.createHash('sha256').update(s).digest('hex');
const env = load(process.argv[2]);
const { post, getSS, props, ctx } = env;
vm.runInContext(fs.readFileSync(path.join(path.dirname(process.argv[2]), 'Revenue.gs'), 'utf8'), ctx, { filename: 'Revenue.gs' });

const S1 = 'science/secondary/grade-1-secondary', P3 = 'science/preparatory/grade-3-preparatory';
const reg = (phone, name) => { const r = post({ action: 'register_student', phone, password_hash: H(name), display_name: name, year: 'Senior 1', parent_phone: '01100000009' }); return { student_id: r.student_id, session_token: r.session_token }; };
const A = reg('01000000002', 'Sara'), B = reg('01000000003', 'Omar'), C = reg('01000000004', 'Mona');
const TOK = { token: 'tok' };
let n = 0;
const video = lesson => post({ action: 'admin_set_video', lesson, slot: 'lesson', video_url: 'https://www.youtube.com/embed/AAAAAAAAA' + (10 + n++), ...TOK });
const opts = (who, grade) => post({ action: 'get_subscription_options', grade: grade || S1, ...who });
const ask = (who, item_type, extra) => post({ action: 'request_subscription', grade: S1, item_type, reference: 'r', ...extra, ...who });
const approve = r => post({ action: 'admin_decide_payment', payment_id: r.payment_id, decision: 'approve', ...TOK });
const watch = (who, lesson) => !!post({ action: 'get_video', lesson, slot: 'lesson', ...who }).embed_url;
const ch = (o, k) => (o.chapters.find(c => c.chapter === k) || {}).state;

// on sale as soon as there is a payment text, with or without videos
let o = opts(A);
t('no payment text: prices show, everything is "soon"', o.ok && o.half.price === 300 && o.year.price === 500 && o.chapters.length === 2 && o.chapters.every(c => c.price === 100 && c.state === 'soon') && o.half.state === 'soon' && o.year.state === 'soon', o);
t('Prep 3 has its own four chapters', opts(A, P3).chapters.length === 4);
t('and a request is refused', !ask(A, 'half').ok);
props.PAY_INSTRUCTIONS_SCIENCE = 'Pay to 0100';
o = opts(A);
t('every package is on sale with no video at all', o.chapters.every(c => c.state === 'available') && o.half.state === 'available' && o.year.state === 'available' && o.pay_info === 'Pay to 0100', o);
t('Prep 3 too', opts(A, P3).half.state === 'available');
t('a chapter that does not exist cannot be bought', !ask(A, 'chapter', { chapter: 9 }).ok);
const D = reg('01000000005', 'Dina');
approve(ask(D, 'chapter', { chapter: 2 }));
video(S1 + '/chapter-2-lesson-4');
t('bought while empty: the video added later opens', watch(D, S1 + '/chapter-2-lesson-4') && !watch(A, S1 + '/chapter-2-lesson-4'));
[S1 + '/chapter-1-lesson-1', S1 + '/chapter-1-lesson-2', S1 + '/chapter-2-lesson-1'].forEach(video);
t('a guest gets no prices', (g => g.signed_in === false && !g.half && !g.chapters)(opts({})));
t('"term" is not a Science item', !ask(A, 'term', { term: 1 }).ok);

// half-year revision
let r = ask(A, 'half', { price: 1 });
t('half-year request: price and scope come from the server', r.ok && r.price === 300 && r.scope === S1 + '#t1' && r.note === 'Senior 1 Science · Half-year revision · 300 EGP', r);
t('asking twice gives the same request', ask(A, 'half').payment_id === r.payment_id);
t('waiting: not open yet', opts(A).half.state === 'pending' && !watch(A, S1 + '/chapter-1-lesson-1'));
let d = approve(r);
t('approved to the year end', d.ok && d.expires_at === '2027-08-01', d);
t('opens the current lessons', watch(A, S1 + '/chapter-1-lesson-1') && watch(A, S1 + '/chapter-2-lesson-1'));
video(S1 + '/ko-exams');
t('and the K.O exams, part 2 too', watch(A, S1 + '/ko-exams') && (video(S1 + '/chapter-1-lesson-8'), watch(A, S1 + '/chapter-1-lesson-8')));
o = opts(A);
t('its chapters are covered, the full year can still be bought', o.half.state === 'owned' && ch(o, 1) === 'covered' && o.year.state === 'available', o);
t('a covered chapter cannot be bought again', !ask(A, 'chapter', { chapter: 1 }).ok);

// lessons added later
const NEW1 = S1 + '/chapter-1-lesson-9', NEW4 = S1 + '/chapter-4-lesson-1', EXAM = S1 + '/final-exam';
[NEW1, NEW4, EXAM].forEach(video);
t('half-year revision does not open lessons added later', !watch(A, NEW1) && !watch(A, NEW4) && !watch(A, EXAM));
o = opts(A);
t('the new chapter is on sale, and so is a chapter that got a new lesson', ch(o, 4) === 'available' && ch(o, 1) === 'available' && ch(o, 2) === 'covered', o);

// chapter, full year
r = ask(B, 'chapter', { chapter: 1 }); approve(r);
t('a chapter opens all of that chapter, new lessons too, and only that chapter', r.price === 100 && watch(B, S1 + '/chapter-1-lesson-1') && watch(B, NEW1) && !watch(B, S1 + '/chapter-2-lesson-1'), r);
r = ask(C, 'year'); d = approve(r);
t('the full year opens everything in that grade', r.price === 500 && d.ok && [S1 + '/chapter-1-lesson-1', NEW1, NEW4, EXAM].every(l => watch(C, l)), [r, d]);
video(P3 + '/chapter-1-lesson-1');
t('and nothing in the other grade', !watch(C, P3 + '/chapter-1-lesson-1'));
o = opts(C);
t('full-year holder: everything else is covered', o.year.state === 'owned' && o.half.state === 'covered' && o.chapters.every(c => c.state === 'covered'), o);

// the two baccalaureate grades are untouched
t('"#y1" stays Science only', !post({ action: 'admin_grant_access', phone: '01000000002', scope: 'programming/baccalaureate/grade-1-secondary#y1', ...TOK }).ok);
t('"grade-1-secondary" alone still means Programming', opts(A, 'grade-1-secondary').prices.chapter === 250);

// revenue
const item = s => ctx.rev_item_(s);
t('revenue keeps Science apart from Programming', item(S1 + '#ch1').item === 'sci-g1-ch1' && item('programming/baccalaureate/grade-1-secondary#ch1').item === 'g1-ch1' && item(S1 + '#y1').kind === 'year');
const P = ctx.rev_payments_(getSS('STU'));
t('revenue reads every Science amount', JSON.stringify(P.values.slice(1).map((_, i) => ctx.rev_amountOf_(P, i + 1))) === '[100,300,100,500]', P.values);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
