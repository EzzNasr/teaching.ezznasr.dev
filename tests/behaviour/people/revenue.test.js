// The money pages: the owner's totals, the split by teacher, the fee, and what a teacher sees of his own sales.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, SCI1, MATH3, paymentRow, refusesAndSavesNothing, cast, notTheOwner, tag, payLesson, paySub, decide, approve, lockedVideos } = require('./_people');
const PAY = { PAY_INSTRUCTIONS_CHAPTER: 'a', PAY_INSTRUCTIONS_TERM: 'b', PAY_INSTRUCTIONS_SCIENCE: 'c' };
const report = be => { const r = be.send('admin_revenue_report', {}, be.owner); ok(r.ok, JSON.stringify(r)); return r; };
const price = (be, p) => be.send('admin_revenue_set_price', { price: p }, be.owner);

/** November: Sara buys programming chapter 1 (250). December: a programming lesson (50), science half year for Omar (300); a science year waits (500); one is free, one rejected, one taken back. */
const shop = () => {
  const be = start({ now: '2026-11-15T10:00:00Z', props: PAY }), c = cast(be); tag(be, S1 + '/intro', 1, 1); price(be, 50); be.send('admin_group_add', { group: 'Sat', phone: c.sara.phone }, be.owner);
  approve(be, paySub(be, c.sara, S1, { item_type: 'chapter', chapter: 1 })); be.setNow('2026-12-02T10:00:00Z'); c.sara = be.signIn(c.sara); c.omar = be.signIn(c.omar); c.science = be.signIn(c.science); c.math = be.signIn(c.math); be.signIn(be.owner);
  approve(be, payLesson(be, c.sara, S1 + '/loops')); approve(be, paySub(be, c.omar, SCI1, { item_type: 'half' })); paySub(be, c.omar, SCI1, { item_type: 'year' });
  decide(be, payLesson(be, c.omar, S1 + '/a'), 'free'); decide(be, payLesson(be, c.omar, S1 + '/b'), 'reject'); const back = payLesson(be, c.omar, S1 + '/c'); approve(be, back); be.send('admin_revoke_access', { payment_id: back }, be.owner);
  be.send('admin_grant_access', { phone: c.omar.phone, scope: S1 + '/given' }, be.owner); return { be, c };
};

describe('the totals', () => {
  it('count only what was paid and approved, by the month of the decision', () => {
    const { be, c } = shop(), r = report(be); has(r, { this_month: '2026-12', last_month: '2026-11', lesson_price: 50, currency: 'EGP' });
    eq(r.totals, { this_month: { amount: 350, count: 2 }, last_month: { amount: 250, count: 1 }, all_time: { amount: 600, count: 3 }, pending: { amount: 500, count: 1 } }); eq(r.unpriced, { approved: 0, pending: 0, fillable: 0 });
    eq(r.rows.map(x => [x.month, x.kind, x.group, x.amount, x.count]).sort(), [['2026-11', 'chapter', 'Sat', 250, 1], ['2026-12', 'lesson', 'Sat', 50, 1], ['2026-12', 'term', '', 300, 1]].sort());
    ok(![c.sara, c.omar].some(p => JSON.stringify(r).includes(p.phone)) && !/Sara|Omar/.test(JSON.stringify(r)), 'no names here');
  });

  it('a request of one month that is approved in the next is income of the month of the approval', () => {
    const be = start({ now: '2026-11-30T20:00:00Z', props: PAY }), c = cast(be), prog = payLesson(be, c.sara, S1 + '/loops', {}), sci = paySub(be, c.omar, SCI1, { item_type: 'half' }), dates = r => r.purchases.map(p => [p.date, p.amount]);
    be.edit('Payments', { payment_id: prog }, { amount: 50 }); be.setNow('2026-11-30T22:30:00Z'); be.signIn(be.owner); [prog, sci].forEach(id => approve(be, id));     // already 1 December in Cairo
    const r = report(be); eq([r.this_month, r.totals.this_month, r.totals.last_month], ['2026-12', { amount: 350, count: 2 }, { amount: 0, count: 0 }]); eq(r.rows.map(x => x.month), ['2026-12', '2026-12']);
    const split = be.send('admin_revenue_by_teacher', {}, be.owner); eq([dates(split.buckets.find(b => b.kind === 'owner')), dates(split.buckets.find(b => b.name === 'Adam Science'))], [[['2026-12-01', 50]], [['2026-12-01', 300]]]);
    eq(dates(be.send('teacher_revenue_report', {}, be.signIn(c.science))), [['2026-12-01', 300]]);
    const stats = be.send('p4_admin_teacher_stats', {}, be.owner).teachers.find(t => t.phone === c.science.phone).revenue; eq([stats.this_month, stats.last_month], [{ EGP: 300 }, {}]);
  });

  it('January compares with December of the year before', () => {
    const { be } = shop(); be.setNow('2027-01-05T10:00:00Z'); be.signIn(be.owner); has(report(be), { this_month: '2027-01', last_month: '2026-12' }); eq([report(be).totals.this_month.count, report(be).totals.last_month.amount], [0, 350]);
  });

  it('are zero before anybody paid', () => { const r = report(start()); eq([r.totals.all_time, r.rows, r.lesson_price], [{ amount: 0, count: 0 }, [], null]); });

  it('changing the price of a card later does not change what was sold', () => { const { be } = shop(); be.send('admin_subcard_save', { grade: SCI1, key: 't1', price: 100 }, be.owner); price(be, 90); eq(report(be).totals.all_time.amount, 600); });
});

describe('the lesson price', () => {
  it('goes on each new request; older ones are filled in once, on request', () => {
    const be = start({ props: PAY }), sara = be.student('Sara'), a = payLesson(be, sara, S1 + '/a'); approve(be, a); refused(be.send('admin_revenue_fill_old', {}, be.owner), /price first/);
    eq(report(be).unpriced, { approved: 1, pending: 0, fillable: 1 }); eq(price(be, '49.999'), { ok: true, price: 50 }); const b = payLesson(be, sara, S1 + '/b'); eq([paymentRow(be, a).amount, paymentRow(be, b).amount], ['', 50]); price(be, 60);
    const { result, saved } = be.savedDuring(() => be.send('admin_revenue_fill_old', { dry_run: true }, be.owner)); eq([result, saved], [{ ok: true, price: 60, fillable: 1, filled: 0 }, false]);
    eq(be.send('admin_revenue_fill_old', {}, be.owner), { ok: true, price: 60, fillable: 1, filled: 1 }); eq([paymentRow(be, a).amount, paymentRow(be, b).amount], [60, 50]); has(be.send('admin_revenue_fill_old', {}, be.owner), { fillable: 0, filled: 0 }); eq(report(be).totals.all_time, { amount: 60, count: 1 });
  });

  it('an amount the owner typed in the sheet wins over the price', () => { const { be } = shop(); be.edit('Payments', { note: 'Senior 1 Programming · Chapter 1 · 250 EGP' }, { amount: '200' }); eq(report(be).totals.last_month.amount, 200); });

  it('a student cannot write a price into his request', () => { const be = start(), sara = be.student('Sara'); approve(be, payLesson(be, sara, S1 + '/a', { note: 'Senior 1 Programming · Chapter 3 · 9999 EGP', amount: 9999, price: 9999 })); eq(report(be).totals.all_time, { amount: 0, count: 1 }); });

  it('wrong prices and fees are refused and the old ones stay', () => {
    const be = start(); price(be, 50); be.send('admin_revenue_set_fee', { mode: 'percent', value: 10 }, be.owner); [0, -1, '', 'x', 100001].forEach(p => refused(price(be, p), null, String(p)));
    [{ mode: 'percent', value: 101 }, { mode: 'percent', value: -1 }, { mode: 'fixed', value: 100001 }, { mode: 'half', value: 5 }, { mode: 'fixed', value: 'x' }].forEach(o => refused(be.send('admin_revenue_set_fee', o, be.owner), null, JSON.stringify(o))); eq(report(be).lesson_price, 50); eq(be.send('admin_revenue_by_teacher', {}, be.owner).fee, { mode: 'percent', value: 10 });
  });
});

describe('who earned it', () => {
  const split = be => be.send('admin_revenue_by_teacher', {}, be.owner), short = b => [b.name, b.kind, b.gross, b.fee, b.net, b.count, b.pending.amount];
  it('each teacher has his subject, less the fee; the owner pays no fee', () => {
    const { be, c } = shop(); eq(be.send('admin_revenue_set_fee', { mode: 'percent', value: 12.5 }, be.owner), { ok: true, fee: { mode: 'percent', value: 12.5 } }); const r = split(be);
    eq(r.buckets.map(short), [['You (owner)', 'owner', 300, 0, 300, 2, 0], ['Adam Science', 'teacher', 300, 37.5, 262.5, 1, 500], ['Mona Math', 'teacher', 0, 0, 0, 0, 0]]);
    has(r.totals, { gross: 600, fee: 37.5, net: 562.5, count: 3 }); eq(r.buckets[1].purchases.map(p => [p.date, p.student, p.item, p.kind, p.amount, p.fee, p.net]), [['2026-12-02', 'Omar', SCI1 + '#t1', 'term', 300, 37.5, 262.5]]); eq(r.buckets[0].purchases.map(p => p.date), ['2026-12-02', '2026-11-15'], 'newest first');
    ok(![c.sara, c.omar].some(p => JSON.stringify(r).includes(p.phone)), 'no phones');
    be.send('admin_revenue_set_fee', { mode: 'fixed', value: 1000 }, be.owner); eq(short(split(be).buckets[1]).slice(2, 5), [300, 300, 0], 'a fixed fee is never more than the sale');
  });

  it('a subject with two teachers is kept apart, and goes back when one leaves', () => {
    const { be, c } = shop(), second = be.teacher('Second Science', 'science'); let r = split(be); const s = r.buckets.find(b => b.kind === 'shared'); eq([s.gross, s.who], [300, ['Adam Science', 'Second Science']]); eq(r.buckets.find(b => b.name === 'Adam Science').gross, 0);
    be.send('p4_admin_set_teacher', { phone: second.phone, scope: '' }, be.owner); be.send('p4_admin_set_teacher', { phone: c.science.phone, scope: '' }, be.owner); eq(split(be).buckets[0].gross, 600, 'with no teacher it is the owner\'s');
  });

  it('is only for the owner', () => {
    const { be, c } = shop(); c.assistant = be.signIn(c.assistant); c.helper = be.signIn(c.helper);
    notTheOwner(be, c).forEach(([who, p]) => ['admin_revenue_report', 'admin_revenue_by_teacher', 'admin_revenue_set_price', 'admin_revenue_set_fee', 'admin_revenue_fill_old'].forEach(a => refusesAndSavesNothing(be, a, { price: 1, mode: 'percent', value: 0 }, p, null, who + ' ' + a))); eq(report(be).lesson_price, 50);
  });
});

describe('the owner marked as a teacher too', () => {
  it('keeps his subjects in the revenue pages', () => {
    const { be } = shop(); be.edit('Students', { phone: be.owner.phone }, { role: 'teacher', teacher_scope: 'programming' });
    const split = be.send('admin_revenue_by_teacher', {}, be.owner);
    eq(split.buckets.map(b => [b.name, b.gross]), [['You (owner)', 300], ['Adam Science', 300], ['Mona Math', 0]]);
    const mine = be.send('teacher_revenue_report', {}, be.owner);
    eq([mine.subjects.slice().sort(), mine.cards.total_sales], [['english', 'programming'], 300]);
  });
});

describe('a teacher\'s own page', () => {
  const mine = (be, who) => { const r = be.send('teacher_revenue_report', {}, who); ok(r.ok, JSON.stringify(r)); return r; };
  it('holds his subject only: sales, students, lessons; no phone and no payment proof', () => {
    const { be, c } = shop(), x = SCI1 + '/chapter-1-lesson-1'; lockedVideos(be, x, S1 + '/loops'); be.send('admin_set_lesson_lock', { lesson: x, locked: true }, be.owner); const r = mine(be, c.science);
    has(r, { subjects: ['science'], lesson_price: 50 }); eq(r.cards, { students: 1, courses: 1, lessons: 1, purchases: 1, total_sales: 300, pending: 1, unpriced: 0 }); eq(r.purchases.map(p => [p.date, p.student, p.item, p.amount]), [['2026-12-02', 'Omar', SCI1 + '#t1', 300]]);
    eq(r.lessons.map(l => [l.key, l.videos, l.paid_videos, l.visible]), [[x, 1, 1, false]]); eq(r.courses.map(k => [k.lessons, k.videos, k.subscriptions, k.total]), [[1, 1, { count: 1, amount: 300 }, { count: 1, amount: 300 }]]);
    ok(!/programming|Sara|TXN|01000000001/.test(JSON.stringify(r)) && !JSON.stringify(r).includes(c.omar.phone), JSON.stringify(r)); eq(mine(be, c.math).cards.purchases, 0);
  });

  it('the owner gets the subjects no teacher has', () => { const { be, c } = shop(), r = mine(be, be.owner); eq([r.subjects.slice().sort(), r.cards.total_sales, r.cards.purchases], [['english', 'programming'], 300, 2]); ok(!/science/.test(JSON.stringify([r.purchases, r.courses]))); });

  it('assistants, students and strangers are refused', () => { const { be, c } = shop(); c.assistant = be.signIn(c.assistant); c.helper = be.signIn(c.helper); [undefined, c.sara, c.assistant, c.helper].forEach(p => refusesAndSavesNothing(be, 'teacher_revenue_report', {}, p)); });
});
finish();
