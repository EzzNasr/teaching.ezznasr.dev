// The owner's own packages and the prices of the ready-made cards: saving, selling, changing, removing.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, S2, SCI3, SCI1, MATH3, holds, row, paymentRow, refusesAndSavesNothing, cast, notTheOwner, lockedVideos, watchable, tag, proof, paySub, decide, approve } = require('./_people');
const PAY = { PAY_INSTRUCTIONS_CHAPTER: 'Chapter: pay 0101', PAY_INSTRUCTIONS_SCIENCE: 'Science: pay 0103' };
const A = S1 + '/intro', B = S1 + '/loops', C = S1 + '/lists', D = S1 + '/files', ALL = [A, B, C, D];
const world = () => { const be = start({ props: PAY }); lockedVideos(be, ...ALL); tag(be, A, 1, 1); tag(be, B, 1, 1); tag(be, C, 2, 1); return be; };
const save = (be, o, who) => be.send('admin_package_save', Object.assign({ name: 'Exam pack', grade: S1, price: 300, lessons: [A, B], pay_info: '' }, o), who || be.owner);
const made = (be, o, who) => { const r = save(be, o, who); ok(r.ok, JSON.stringify(r)); return r.package; };
const cards = (be, who, grade) => be.send('get_subscription_options', { grade: grade || S1 }, who).packages;
const buy = (be, who, id, o) => paySub(be, who, S1, Object.assign({ item_type: 'package', package: id }, o));

describe('making and selling a package', () => {
  it('is saved, shown on the grade page, bought, and opens exactly its lessons', () => {
    const be = world(), sara = be.student('Sara'), omar = be.student('Omar');
    eq(made(be, { name: '  باقة   المراجعة ', lessons: [A, D, A], pay_info: 'InstaPay: x' }), { id: 1, name: 'باقة المراجعة', grade: S1, price: 300, lessons: [A, D], pay_info: 'InstaPay: x', section: 'featured', by: 'owner', on: true });
    eq(be.rows('Packages').map(r => [r.id, r.package, r.name, r.price, r.lessons, r.state, r.created_at, r.section, r.by].map(String)), [['1', '1', 'باقة المراجعة', '300', JSON.stringify([A, D]), 'on', '2026-12-01 12:00:00', 'featured', 'owner']]);
    eq(cards(be, sara), [{ id: 1, name: 'باقة المراجعة', price: 300, lessons: [A, D], pay_info: 'InstaPay: x', section: 'featured', state: 'available' }]); eq(cards(be, sara, S2), []);
    const id = buy(be, sara, 1, { seen_price: 300 }); eq(cards(be, sara)[0].state, 'pending'); eq(watchable(be, sara, ALL), []);
    has(paymentRow(be, id), { scope: S1 + '#p1', status: 'pending' }); ok(/باقة المراجعة/.test(paymentRow(be, id).note) && /300 EGP/.test(paymentRow(be, id).note), paymentRow(be, id).note);
    has(approve(be, id), { scope: S1 + '#p1', expires_at: '2027-08-01' }); eq([watchable(be, sara, ALL), watchable(be, omar, ALL)], [[A, D], []]);
    eq([cards(be, sara)[0].state, cards(be, omar)[0].state], ['owned', 'available']);
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1 }), sara);
    has(be.send('admin_package_list', {}, be.owner).packages[0], { id: 1, sold: 1, waiting: 0, on: true });
  });

  it('a whole chapter or the whole grade inside a package includes lessons added later', () => {
    const be = world(), sara = be.student('Sara'), omar = be.student('Omar'); made(be, { lessons: [S1 + '#ch1'] }); made(be, { lessons: [S1 + '/*', A] });
    eq(be.rows('Packages').map(r => r.lessons), [JSON.stringify([S1 + '#ch1']), JSON.stringify([S1 + '/*'])]);
    approve(be, buy(be, sara, 1)); approve(be, buy(be, omar, 2)); eq([watchable(be, sara, ALL), watchable(be, omar, ALL)], [[A, B], ALL]);
    tag(be, D, 1, 1); eq(watchable(be, sara, ALL), [A, B, D]);
  });

  it('with no payment text of its own it uses the usual one; with neither it is only announced', () => {
    const be = world(), sara = be.student('Sara'); made(be); eq(cards(be, sara)[0].pay_info, 'Chapter: pay 0101');
    delete be.world.props.PAY_INSTRUCTIONS_CHAPTER; eq(cards(be, sara)[0].state, 'soon'); refused(be.send('request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1 }), sara));
  });

  it('a student whose subscription already opens all of it is told so', () => {
    const be = world(), sara = be.student('Sara'); made(be, { lessons: [A, B] }); approve(be, paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 }));
    eq(cards(be, sara)[0].state, 'covered'); refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1 }), sara);
  });

  it('math has packages only', () => {
    const be = world(), sara = be.student('Sara'), x = MATH3 + '/unit-1'; lockedVideos(be, x);
    made(be, { grade: MATH3, lessons: [x], pay_info: 'pay me' }); const r = be.send('get_subscription_options', { grade: MATH3 }, sara);
    ok(!(r.chapters || []).length && !r.half && !r.year, JSON.stringify(r)); eq(r.packages.map(p => p.state), ['available']);
    approve(be, paySub(be, sara, MATH3, { item_type: 'package', package: 1 })); eq(watchable(be, sara, [x]), [x]); eq(holds(be, sara.phone), { [MATH3 + '#p1']: '2027-08-01' });
  });

  it('wrong names, prices, grades and lessons are refused', () => {
    const be = world(); made(be); const many = []; for (let i = 0; i < 201; i++) many.push(S1 + '/x' + i);
    [{ name: ' ' }, { name: '=1+1' }, { price: 0 }, { price: -5 }, { price: 10.5 }, { price: 'free' }, { price: 100001 }, { grade: 'english/x' }, { grade: '' }, { lessons: [] }, { lessons: 'x' }, { lessons: [A, S2 + '/x'] }, { lessons: ['*'] }, { lessons: [S1 + '#t1'] }, { lessons: many }, { id: 99 }, { replaces: 'zz' }]
      .forEach(o => refusesAndSavesNothing(be, 'admin_package_save', Object.assign({ name: 'P', grade: S1, price: 300, lessons: [A] }, o), be.owner, null, JSON.stringify(o).slice(0, 60)));
    made(be, { price: 100000 }); made(be, { price: '1' });
  });
});

describe('changing a package', () => {
  it('a new name or price keeps the same package; a student with the old price must reload', () => {
    const be = world(), sara = be.student('Sara'); made(be); be.wait({ hours: 1 }); eq(made(be, { id: 1, name: 'New name', price: 350 }).id, 1);
    eq(be.rows('Packages').map(r => [r.name, String(r.price), r.created_at, r.updated_at]), [['New name', '350', '2026-12-01 12:00:00', '2026-12-01 13:00:00']]);
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1, seen_price: 300 }), sara, /350/); ok(buy(be, sara, 1, { seen_price: 350 }));
  });

  it('lessons added later also open for those who bought before, unless the owner says no', () => {
    const be = world(), sara = be.student('Sara'), omar = be.student('Omar'); made(be, { lessons: [A] }); approve(be, buy(be, sara, 1));
    eq(made(be, { id: 1, lessons: [A, B] }).id, 1); eq(watchable(be, sara, ALL), [A, B]);
    eq(made(be, { id: 1, lessons: [A, B, C], share_new: false }).id, 2); eq(watchable(be, sara, ALL), [A, B]); eq(cards(be, omar).map(p => p.id), [2]);
    approve(be, buy(be, omar, 2)); eq(watchable(be, omar, ALL), [A, B, C]); eq(be.rows('Packages').map(r => [String(r.id), String(r.package), r.state]), [['1', '1', 'replaced'], ['2', '1', 'on']]);
    has(be.send('admin_package_list', {}, be.owner).packages, { length: 1 }); eq(be.send('admin_package_list', {}, be.owner).packages[0].sold, 2, 'both sales count for the one package');
  });

  it('a lesson added later opens for the buyers of every older version', () => {
    const be = world(), [sara, omar, nour] = ['Sara', 'Omar', 'Nour'].map(n => be.student(n)); made(be, { lessons: [A, B] }); approve(be, buy(be, sara, 1));
    eq(made(be, { id: 1, lessons: [A] }).id, 2); approve(be, buy(be, omar, 2)); eq([sara, omar].map(p => watchable(be, p, ALL)), [[A, B], [A]]);
    eq(made(be, { id: 2, lessons: [A, D] }).id, 2); approve(be, buy(be, nour, 2)); eq([sara, omar, nour].map(p => watchable(be, p, ALL)), [[A, B, D], [A, D], [A, D]]);
  });

  it('when the owner says no, buyers of every older version stay as they were', () => {
    const be = world(), sara = be.student('Sara'); made(be, { lessons: [A, B] }); approve(be, buy(be, sara, 1)); made(be, { id: 1, lessons: [A] }); eq(made(be, { id: 2, lessons: [A, D], share_new: false }).id, 3); eq(watchable(be, sara, ALL), [A, B]);
  });

  it('taking a lesson out never takes it from those who paid', () => {
    const be = world(), sara = be.student('Sara'), omar = be.student('Omar'); made(be, { lessons: [A, B] }); approve(be, buy(be, sara, 1)); const waiting = buy(be, omar, 1);
    eq(made(be, { id: 1, lessons: [A, C] }).id, 2); eq(watchable(be, sara, ALL), [A, B, C], 'she keeps the old one and gets the new one');
    approve(be, waiting); eq(watchable(be, omar, ALL), [A, B, C], 'he had already paid for the old one');
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1 }), be.student('Late'));
    refusesAndSavesNothing(be, 'admin_package_save', { id: 1, name: 'x', grade: S1, price: 5, lessons: [A] }, be.owner, /Refresh/, 'the old page of the dashboard');
    refusesAndSavesNothing(be, 'admin_package_save', { id: 2, name: 'x', grade: S2, price: 5, lessons: [S2 + '/x'] }, be.owner, /grade/);
  });

  it('switched off or removed it is not for sale, and buyers keep it', () => {
    const be = world(), sara = be.student('Sara'), omar = be.student('Omar'); made(be); approve(be, buy(be, sara, 1));
    eq(made(be, { id: 1, on: false }).on, false); eq(cards(be, omar), []); refused(be.send('request_subscription', Object.assign(proof(), { grade: S1, item_type: 'package', package: 1 }), omar));
    eq(be.send('admin_package_list', {}, be.owner).packages.map(p => p.on), [false]); made(be, { id: 1, on: true }); eq(cards(be, omar).length, 1);
    eq(be.send('admin_package_remove', { id: 1 }, be.owner), { ok: true, id: 1 }); eq([cards(be, omar), be.send('admin_package_list', {}, be.owner).packages, be.rows('Packages')[0].state], [[], [], 'removed']);
    eq(watchable(be, sara, ALL), [A, B]); refusesAndSavesNothing(be, 'admin_package_remove', { id: 1 }, be.owner); refusesAndSavesNothing(be, 'admin_package_remove', { id: 7 }, be.owner);
    eq(made(be, { name: 'Another' }).id, 2, 'an old number is never used again, or its buyers would get the new package');
  });
});

describe('rows sorted by hand', () => {
  it('a new package still gets a number of its own', () => {
    const be = world(); made(be, { name: 'First' }); made(be, { name: 'Second', lessons: [C] });
    const top = be.rows('Packages')[0]; be.deleteRows('Packages', { id: top.id }); be.seed('Packages', be.columns('Packages'), [top]);
    made(be, { name: 'Third', lessons: [D] });
    eq(be.rows('Packages').map(r => [r.name, r.id]), [['Second', 2], ['First', 1], ['Third', 3]]);
  });
});

describe('the ready-made cards', () => {
  const card = (be, o, who) => be.send('admin_subcard_save', Object.assign({ grade: S1 }, o), who || be.owner);
  it('the owner sets a price, name and payment text for one chapter or for all of them', () => {
    const be = world(), sara = be.student('Sara'), see = () => be.send('get_subscription_options', { grade: S1 }, sara).chapters.map(c => [c.chapter, c.price, c.name, c.pay_info]);
    has(card(be, { key: 'ch*', price: 200 }), { ok: true }); has(card(be, { key: 'ch2', price: 150, name: 'Easy one', pay_info: 'Pay here' }), { ok: true });
    eq(see(), [[1, 200, '', ''], [2, 150, 'Easy one', 'Pay here']]);
    const id = paySub(be, sara, S1, { item_type: 'chapter', chapter: 2, seen_price: 150 }); ok(/150 EGP/.test(paymentRow(be, id).note), paymentRow(be, id).note);
    refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1, item_type: 'chapter', chapter: 1, seen_price: 250 }), sara, /200/);
    eq(row(be, 'SubCards', { key: 'ch2' }).map(r => [r.grade, r.name, String(r.price), r.pay_info, r.state, r.updated_at, r.by]), [[S1, 'Easy one', '150', 'Pay here', '', '2026-12-01 12:00:00', 'owner']]);
    card(be, { key: 'ch2', price: '', name: '', pay_info: '' }); eq(see()[1], [2, 200, '', '']); card(be, { key: 'ch*', price: '' }); eq(see().map(c => c[1]), [250, 250]);
    has(be.send('admin_package_list', {}, be.owner).builtin.find(b => b.grade === S1 && b.key === 't1'), { price: 1000, state: 'on', changed: false });
  });

  it('a card that is switched off cannot be bought, and comes back when it is on', () => {
    const be = world(), sara = be.student('Sara'), shown = () => { const r = be.send('get_subscription_options', { grade: S1 }, sara); return [r.chapters.map(c => c.chapter), !!r.term]; };
    card(be, { key: 'ch1', state: 'off' }); card(be, { key: 't1', state: 'removed' }); eq(shown(), [[2], false]);
    [{ item_type: 'chapter', chapter: 1 }, { item_type: 'term', term: 1 }].forEach(o => refusesAndSavesNothing(be, 'request_subscription', Object.assign(proof(), { grade: S1 }, o), sara));
    card(be, { key: 'ch1', state: '' }); card(be, { key: 't1', state: 'on' }); eq(shown(), [[1, 2], true]);
  });

  it('a package may take the place of a card, with the same payment text', () => {
    const be = world(), sara = be.student('Sara'); card(be, { key: 'ch1', pay_info: 'Pay for chapter 1' }); made(be, { lessons: [A], replaces: 'ch1' });
    const r = be.send('get_subscription_options', { grade: S1 }, sara); eq([r.chapters.map(c => c.chapter), r.packages[0].pay_info], [[2], 'Pay for chapter 1']);
  });

  it('science prices too, and wrong values are refused', () => {
    const be = world(), sara = be.student('Sara'); has(card(be, { grade: SCI3, key: 'y1', price: 450 }), { ok: true }); eq(be.send('get_subscription_options', { grade: SCI3 }, sara).year.price, 450);
    [{ key: 'y1' }, { key: 'zz' }, { key: '' }, { key: 'ch1', price: 0 }, { key: 'ch1', price: 1.5 }, { key: 'ch1', price: 'x' }, { key: 'ch1', state: 'maybe' }, { key: 'ch1', name: '=1' }, { key: 'ch1', grade: 'english/x' }].forEach(o => refusesAndSavesNothing(be, 'admin_subcard_save', Object.assign({ grade: S1 }, o), be.owner, null, JSON.stringify(o)));
  });
});

describe('who manages the cards', () => {
  it('a teacher manages his own subject and never the payment text', () => {
    const be = world(), c = cast(be), x = SCI1 + '/chapter-1-lesson-1', mine = { grade: SCI1, lessons: [x], pay_info: 'Pay ME 0109' };
    has(made(be, mine, c.science), { id: 1, by: 'teacher ' + c.science.phone, pay_info: '' });
    made(be, Object.assign({ id: 1 }, mine, { pay_info: 'Owner text' })); eq(made(be, Object.assign({ id: 1 }, mine, { price: 250 }), c.science).pay_info, 'Owner text');
    has(be.send('admin_subcard_save', { grade: SCI1, key: 'ch1', price: 90, pay_info: 'Pay ME' }, c.science), { ok: true }); eq(row(be, 'SubCards', { key: 'ch1' }).map(r => [String(r.price), r.pay_info]), [['90', '']]);
    made(be, { name: 'Programming pack' }); const list = be.send('admin_package_list', {}, c.science);
    eq([list.role, list.packages.map(p => p.id), list.grades.map(g => g.grade).sort(), list.builtin.every(b => /^science/.test(b.grade))], ['teacher', [1], [SCI3, SCI1], true]);
    refusesAndSavesNothing(be, 'admin_package_save', { name: 'x', grade: S1, price: 5, lessons: [A] }, c.science); refusesAndSavesNothing(be, 'admin_package_save', { id: 2, name: 'x', grade: SCI1, price: 5, lessons: [x] }, c.science);
    refusesAndSavesNothing(be, 'admin_package_remove', { id: 2 }, c.science); refusesAndSavesNothing(be, 'admin_package_remove', { id: 1 }, c.math); refusesAndSavesNothing(be, 'admin_subcard_save', { grade: S1, key: 'ch1', price: 1 }, c.science);
    has(be.send('admin_package_remove', { id: 1 }, c.science), { ok: true });
  });

  it('students, assistants and strangers manage nothing', () => {
    const be = world(), c = cast(be); made(be);
    notTheOwner(be, c).filter(x => x[0] !== 'a teacher').forEach(([who, p]) => [['admin_package_list', {}], ['admin_package_save', { name: 'x', grade: S1, price: 5, lessons: [A] }], ['admin_package_save', { id: 1, name: 'x', grade: S1, price: 5, lessons: [A] }], ['admin_package_remove', { id: 1 }], ['admin_subcard_save', { grade: S1, key: 'ch1', price: 1 }]]
      .forEach(([x, d]) => refusesAndSavesNothing(be, x, d, p, null, who + ' ' + x)));
  });
});

describe('a lesson sold alone at its own price', () => {
  const PRICED = Object.assign({ PAY_INSTRUCTIONS: 'السعر : 75 جنيه للدرس.', REV_LESSON_PRICE_EGP: '75' }, PAY);
  const shop = () => { const be = start({ props: PRICED }); lockedVideos(be, A, B); return be; };
  const box = (be, lesson, who) => be.send('get_video', { lesson, slot: 'lesson' }, who).pay_info;
  const ask = (be, lesson, who) => { const r = be.send('request_access', Object.assign(proof(), { lesson }), who); ok(r.ok, JSON.stringify(r)); return Number(paymentRow(be, r.payment_id).amount); };

  it('its page asks for that price, signed in or not, and the request is recorded with it', () => {
    const be = shop(), sara = be.student('Sara'); made(be, { price: 10, lessons: [A] });
    [box(be, A, sara), box(be, A)].forEach(t => { ok(/^السعر : 10 جنيه/.test(t), t); ok(/Chapter: pay 0101/.test(t), t); ok(!/75/.test(t), t); });
    eq(ask(be, A, sara), 10);
    eq([box(be, B, sara), ask(be, B, sara)], [PRICED.PAY_INSTRUCTIONS, 75]);
  });

  it('a payment text that already names the price is shown as it is', () => {
    const be = shop(); made(be, { price: 10, lessons: [A], pay_info: 'السعر : 10 جنيه. حوّل على 0102' }); eq(box(be, A), 'السعر : 10 جنيه. حوّل على 0102');
  });

  it('the usual price stays when the package opens more, is switched off, or was removed', () => {
    const usual = be => eq([box(be, A), ask(be, A, be.student('Sara'))], [PRICED.PAY_INSTRUCTIONS, 75]);
    let be = shop(); made(be, { price: 10, lessons: [A, B] }); made(be, { price: 10, lessons: [S1 + '#ch1'] }); usual(be);
    be = shop(); made(be, { price: 10, lessons: [A], on: false }); usual(be);
    be = shop(); const p = made(be, { price: 10, lessons: [A] }); ok(be.send('admin_package_remove', { id: p.id }, be.owner).ok); usual(be);
  });
});
finish();
