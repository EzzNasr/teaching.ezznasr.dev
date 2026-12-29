// Buying a chapter, a term, a half year or a full year: what the card shows, what is asked, and what it really opens.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, S2, SCI3, SCI1, MATH3, holds, paymentRow, row, refusesAndSavesNothing, lockedVideos, canWatch, watchable, tag, proof, paySub, payLesson, decide, approve, TELEGRAM } = require('./_people');
const PAY = { PAY_INSTRUCTIONS_CHAPTER: 'Chapter: pay 0101', PAY_INSTRUCTIONS_TERM: 'Term: pay 0102', PAY_INSTRUCTIONS_SCIENCE: 'Science: pay 0103' };
const L = (g, ...names) => names.map(n => g + '/' + n);
const [a, b, c1, d, e] = L(S1, 'intro', 'loops', 'lists', 'files', 'untagged'), other = S2 + '/intro';
/** Senior 1: chapter 1 (intro, loops) and 2 (lists) in term 1, chapter 3 (files) in term 2. Senior 2 has its own chapter 1. */
const programming = props => { const be = start({ props: Object.assign({}, PAY, props) }); [[a, 1, 1], [b, 1, 1], [c1, 2, 1], [d, 3, 2], [other, 1, 1]].forEach(x => tag(be, ...x)); lockedVideos(be, a, b, c1, d, e, other); return be; };
const ALL = [a, b, c1, d, e, other];
const options = (be, grade, who) => { const r = be.send('get_subscription_options', { grade }, who); ok(r.ok, JSON.stringify(r)); return r; };
const states = r => { const o = {}; r.chapters.forEach(x => { o['ch' + x.chapter] = x.state; }); ['term', 'half', 'year'].forEach(k => { if (r[k]) o[k] = r[k].state; }); return o; };

describe('programming: the cards', () => {
  it('a visitor who is not signed in learns nothing about prices', () => {
    const be = programming();
    [S1, SCI1, MATH3].forEach(g => { const r = options(be, g); eq([r.signed_in, r.viewer], [false, 'guest']); ok(!/250|1000|100|pay 01|chapters/.test(JSON.stringify(r)), JSON.stringify(r)); });
  });

  it('a student sees chapters, the current term, prices and where to pay', () => {
    const be = programming(), r = options(be, S1, be.student('Sara'));
    has(r, { signed_in: true, viewer: 'student', year_end: '2027-08-01', current_term: 1, pay_info_chapter: 'Chapter: pay 0101', pay_info_term: 'Term: pay 0102', packages: [] });
    eq(r.chapters.map(x => [x.chapter, x.term, x.lessons, x.price, x.state]), [[1, 1, 2, 250, 'available'], [2, 1, 1, 250, 'available'], [3, 2, 1, 250, 'available']]);
    has(r.term, { term: 1, lessons: 3, price: 1000, state: 'available' });
    has(options(be, 'grade-1-secondary', be.owner), { ok: true, viewer: 'admin' });
  });

  it('the state of each card follows what the student asked for and holds', () => {
    const be = programming(), sara = be.student('Sara');
    const one = paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 }); eq(states(options(be, S1, sara)), { ch1: 'pending', ch2: 'available', ch3: 'available', term: 'available' });
    approve(be, one); eq(states(options(be, S1, sara)).ch1, 'owned');
    const term = paySub(be, sara, S1, { item_type: 'term', term: 1 }); eq(states(options(be, S1, sara)).term, 'pending');
    approve(be, term); eq(states(options(be, S1, sara)), { ch1: 'owned', ch2: 'covered_by_term', ch3: 'available', term: 'owned' });
    eq(states(options(be, S1, be.student('Omar'))), { ch1: 'available', ch2: 'available', ch3: 'available', term: 'available' });
    eq(states(options(be, S2, sara)), { ch1: 'available', term: 'available' });
    be.send('admin_revoke_access', { payment_id: term }, be.owner); eq(states(options(be, S1, sara)), { ch1: 'owned', ch2: 'available', ch3: 'available', term: 'available' });
  });

  it('an unknown grade, or somebody without a session, is refused when buying', () => {
    const be = programming(), sara = be.student('Sara');
    refused(be.send('get_subscription_options', { grade: 'english/basics' }, sara));
    const buy = Object.assign(proof(), { grade: S1, item_type: 'chapter', chapter: 1 });
    [undefined, be.app, { creds: { student_id: sara.phone, session_token: 'made-up' } }].forEach(p => refusesAndSavesNothing(be, 'request_subscription', buy, p));
  });
});

describe('programming: what a purchase opens', () => {
  it('a chapter opens its lessons in its grade only, also the ones added later, until the end of the year', () => {
    const be = programming(), sara = be.student('Sara'), omar = be.student('Omar'), id = paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 });
    eq(watchable(be, sara, ALL), [], 'nothing opens before the approval');
    has(approve(be, id), { status: 'approved', scope: S1 + '#ch1', expires_at: '2027-08-01', phone: sara.phone });
    eq([watchable(be, sara, ALL), watchable(be, omar, ALL)], [[a, b], []]);
    tag(be, e, 1, 1); ok(canWatch(be, sara, e), 'a lesson added to the chapter later'); tag(be, b, 2, 1); eq(watchable(be, sara, ALL), [a, e], 'and one moved out of it');
    be.setNow('2027-08-01T20:00:00Z'); ok(canWatch(be, sara, a), 'the last day'); be.setNow('2027-08-02T08:00:00Z'); eq(watchable(be, sara, ALL), []);
  });

  it('a term opens every chapter of that term and nothing of the other', () => {
    const be = programming(), sara = be.student('Sara'), id = paySub(be, sara, S1, { item_type: 'term', term: 1 }); approve(be, id);
    eq(holds(be, sara.phone), { [S1 + '#t1']: '2027-08-01' }); eq(watchable(be, sara, ALL), [a, b, c1]);
    tag(be, e, 4, 1); eq(watchable(be, sara, ALL), [a, b, c1, e], 'a chapter added to the term later');
  });

  it('the year end the owner set is used, and after it nothing can be approved', () => {
    const be = programming({ YEAR_END_G1: '2026-12-20' }), sara = be.student('Sara'), one = paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 }), two = paySub(be, sara, S1, { item_type: 'chapter', chapter: 2 });
    eq(approve(be, one, { days: 3, expires_at: '2030-01-01' }).expires_at, '2026-12-20', 'a length typed by hand does not count for a subscription');
    be.setNow('2026-12-21T10:00:00Z'); refusesAndSavesNothing(be, 'admin_decide_payment', { payment_id: two, decision: 'approve' }, be.owner, /year/i);
    eq(paymentRow(be, two).status, 'pending');
  });

  it('only the current term is sold, and the owner can move to the next one', () => {
    const be = programming({ CURRENT_TERM_G1: '2' }), sara = be.student('Sara'); has(options(be, S1, sara), { current_term: 2 }); eq(options(be, S1, sara).term.lessons, 1);
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'term', term: 1 }), sara, /current term/i);
    approve(be, paySub(be, sara, S1, { item_type: 'term', term: 2 })); eq(watchable(be, sara, ALL), [d]);
  });
});

describe('programming: the request', () => {
  it('is saved with the price, the proof and the name; the owner is told', () => {
    const be = programming(TELEGRAM), sara = be.student('سارة'), n = be.telegram().length;
    const r = be.send('request_subscription', { grade: S1, item_type: 'chapter', chapter: '2', reference: ' 01000000001 ', txn_id: 'ab-12 34 56', pay_method: 'vf', seen_price: 250, price: 1, amount: 1 }, sara);
    has(r, { ok: true, status: 'pending', scope: S1 + '#ch2', price: 250, note: 'Senior 1 Programming · Chapter 2 · 250 EGP' });
    eq(be.rows('Payments'), [{ payment_id: r.payment_id, phone: sara.phone, name: 'سارة', scope: S1 + '#ch2', reference: '01000000001', note: r.note, status: 'pending', created_at: '2026-12-01 12:00:00', decided_at: '', pay_txn_id: 'AB123456', pay_method: 'vf' }]);
    const m = be.telegram().slice(n); eq(m.length, 1); ok(['سارة', sara.phone, 'Chapter 2', '250 EGP', 'AB123456', '01000000001'].every(x => m[0].text.includes(x)), m[0].text);
    eq(be.rows('Entitlements').length, 0);
  });

  it('sending it twice keeps one request, and after a rejection he can ask again', () => {
    const be = programming(), sara = be.student('Sara'), again = () => be.send('request_subscription', Object.assign(proof(), { grade: S1, item_type: 'chapter', chapter: 1 }), sara), first = again();
    const { result, saved } = be.savedDuring(again); eq([result.status, result.duplicate, result.payment_id, saved], ['pending', true, first.payment_id, false]);
    decide(be, first.payment_id, 'reject'); eq(states(options(be, S1, sara)).ch1, 'available');
    ok(again().payment_id !== first.payment_id); eq(be.rows('Payments').map(p => p.status), ['rejected', 'pending']);
  });

  it('cannot buy what is owned, what does not exist, or at an old price', () => {
    const be = programming(), sara = be.student('Sara'); approve(be, paySub(be, sara, S1, { item_type: 'term', term: 1 }));
    const omar = be.student('Omar'); approve(be, paySub(be, omar, S1, { item_type: 'chapter', chapter: 1 }));
    const no = (who, o, base) => refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1 }, o), who, null, JSON.stringify(o));
    no(sara, { item_type: 'term', term: 1 }); no(sara, { item_type: 'chapter', chapter: 1 }); no(omar, { item_type: 'chapter', chapter: 1 });
    [{ item_type: 'chapter', chapter: 9 }, { item_type: 'chapter' }, { item_type: 'chapter', chapter: 0 }, { item_type: 'chapter', chapter: 1.5 }, { item_type: 'year' }, { item_type: 'half' }, { item_type: '' }, { item_type: 'package', package: 1 },
      { item_type: 'chapter', chapter: 2, seen_price: 200 }, { item_type: 'chapter', chapter: 2, reference: ' ' }, { item_type: 'chapter', chapter: 2, txn_id: '12345' }, { item_type: 'chapter', chapter: 2, txn_id: '' }].forEach(o => no(omar, o));
    ok(paySub(be, omar, S1, { item_type: 'term', term: 1 }), 'the term may be bought on top of a chapter');
  });

  it('on its last day it is still his: not for sale again until the day after', () => {
    const be = programming({ YEAR_END_G1: '2026-12-20' }); let sara = be.student('Sara'); approve(be, paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 })); approve(be, paySub(be, sara, S1, { item_type: 'term', term: 1 }));
    be.world.props.YEAR_END_G1 = '2027-12-20'; be.setNow('2026-12-20T20:00:00Z'); sara = be.signIn(sara); ok(canWatch(be, sara, a)); eq(states(options(be, S1, sara)), { ch1: 'owned', ch2: 'covered_by_term', ch3: 'available', term: 'owned' });
    [{ item_type: 'chapter', chapter: 1 }, { item_type: 'term', term: 1 }].forEach(o => refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1 }, o), sara, null, JSON.stringify(o)));
    be.setNow('2026-12-21T10:00:00Z'); ok(!canWatch(be, sara, a)); eq(states(options(be, S1, sara)), { ch1: 'available', ch2: 'available', ch3: 'available', term: 'available' });
  });

  it('a second year: what was bought last year can be bought again', () => {
    const be = programming({ YEAR_END_G1: '2026-12-20' }); let sara = be.student('Sara'); approve(be, paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 }));
    be.world.props.YEAR_END_G1 = '2027-12-20'; be.setNow('2027-01-10T10:00:00Z'); sara = be.signIn(sara); eq(states(options(be, S1, sara)).ch1, 'available');
    eq(approve(be, paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 })).expires_at, '2027-12-20'); eq(row(be, 'Entitlements', { phone: sara.phone }).length, 1);
  });
});

describe('science: chapter, half year, full year', () => {
  const shop = (grade, names) => { const be = start({ props: PAY }), all = L(grade, ...names); lockedVideos(be, ...all); return { be, all, sara: be.student('Sara') }; };
  const short = (be, who, grade, all) => watchable(be, who, all).map(x => x.slice(grade.length + 1));

  it('Senior 1: each purchase opens exactly its lessons', () => {
    const names = ['chapter-1-lesson-1', 'chapter-1-lesson-8', 'chapter-1-lesson-9', 'chapter-2-lesson-4', 'chapter-2-lesson-5', 'ko-exams', 'final-revision'];
    [[{ item_type: 'chapter', chapter: 1 }, 100, '#ch1', names.slice(0, 3)], [{ item_type: 'half' }, 300, '#t1', ['chapter-1-lesson-1', 'chapter-1-lesson-8', 'chapter-2-lesson-4', 'ko-exams']], [{ item_type: 'year' }, 500, '#y1', names]].forEach(([item, price, scope, opens]) => {
      const { be, all, sara } = shop(SCI1, names), id = paySub(be, sara, SCI1, item);
      eq([paymentRow(be, id).scope, paymentRow(be, id).note.split(' · ').pop()], [SCI1 + scope, price + ' EGP']); eq(short(be, sara, SCI1, all), []);
      eq(approve(be, id).expires_at, '2027-08-01'); eq(short(be, sara, SCI1, all), opens, JSON.stringify(item));
    });
  });

  it('Prep 3: the half year is lessons 1 to 4 of chapters 1 to 4, and never the other grade', () => {
    const names = ['chapter-1-lesson-1', 'chapter-1-lesson-5', 'chapter-4-lesson-4', 'chapter-5-lesson-1'], { be, all, sara } = shop(SCI3, names), sec = SCI1 + '/chapter-1-lesson-1'; lockedVideos(be, sec);
    approve(be, paySub(be, sara, SCI3, { item_type: 'half' })); eq(short(be, sara, SCI3, all), ['chapter-1-lesson-1', 'chapter-4-lesson-4']); ok(!canWatch(be, sara, sec));
    approve(be, paySub(be, sara, SCI3, { item_type: 'year' })); eq(short(be, sara, SCI3, all), names); ok(!canWatch(be, sara, sec));
  });

  it('the cards show prices and states; the full year covers the rest', () => {
    const { be, sara } = shop(SCI3, ['chapter-1-lesson-1']); let r = options(be, SCI3, sara);
    eq([r.chapters.map(x => [x.chapter, x.price, x.state]), r.half.price, r.year.price, r.pay_info], [[[1, 100, 'available'], [2, 100, 'available'], [3, 100, 'available'], [4, 100, 'available']], 300, 500, 'Science: pay 0103']);
    const id = paySub(be, sara, SCI3, { item_type: 'year' }); eq(options(be, SCI3, sara).year.state, 'pending'); approve(be, id);
    eq(states(options(be, SCI3, sara)), { ch1: 'covered', ch2: 'covered', ch3: 'covered', ch4: 'covered', half: 'covered', year: 'owned' });
    [{ item_type: 'half' }, { item_type: 'year' }, { item_type: 'chapter', chapter: 1 }, { item_type: 'term', term: 1 }, { item_type: 'chapter', chapter: 9 }].forEach(o => refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: SCI3 }, o), sara, null, JSON.stringify(o)));
  });

  it('nothing is on sale until the owner wrote where to pay', () => {
    const be = start(), sara = be.student('Sara'); eq(states(options(be, SCI1, sara)), { ch1: 'soon', ch2: 'soon', half: 'soon', year: 'soon' });
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: SCI1, item_type: 'year' }), sara);
  });
});
finish();
