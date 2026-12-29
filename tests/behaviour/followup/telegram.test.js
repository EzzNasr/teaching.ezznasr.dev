// The site's Telegram bots: a teacher's own chat, payment requests with their buttons, and the subject bots.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { TELEGRAM, tap, write, buttons, ownerAssistant, teacherAssistant, allRefused, lesson, G2, handIn } = require('./_people');

const M = 'math/prep-3/algebra', P = G2 + 'loops';
const open = o => { const be = start({ props: Object.assign({ P4_TG_BOT_USERNAME: '@example_bot', TELEGRAM_BOT_TOKEN_MATH: null, TELEGRAM_BOT_TOKEN_SCIENCE: null, TELEGRAM_BOT_TOKEN_PROGRAMMING: null }, TELEGRAM, o) }); lesson(be, M, { locked: true }); lesson(be, P, { locked: true }); return be; };
const startLink = (be, t) => be.send('p4_tg_link_start', {}, t);
const codeOf = r => r.link.split('start=')[1];
const link = (be, t, chat) => { write(be, '/start ' + codeOf(startLink(be, t)), { from: chat }); if (!be.send('p4_tg_status', {}, t).linked) throw new Error('not linked'); };
const pay = (be, s, path, o) => { const r = be.send('request_access', Object.assign({ lesson: path || M, reference: s.phone, txn_id: '02612345' + s.phone.slice(-4), pay_method: 'vodafone_cash' }, o), s); if (!r.ok) throw new Error(JSON.stringify(r)); return r.payment_id; };
const sent = (be, o) => be.telegram().filter(m => Object.keys(o).every(k => m[k] === o[k]));
const last = (be, chat) => sent(be, { method: 'sendMessage', chat }).pop();
const status = be => be.rows('Payments').map(r => r.status);
const opened = be => be.rows('Entitlements').map(r => [r.phone, r.scope]);

describe("a teacher's Telegram", () => {
  it('is linked by opening the page\'s link once', () => {
    const be = open(), t = be.teacher('Mr. Adam', 'math'), r = startLink(be, t); ok(/^https:\/\/t\.me\/example_bot\?start=[A-HJ-NP-Z2-9]{8}$/.test(r.link)); eq(r.expires_in, 900); eq(be.send('p4_tg_status', {}, t), { ok: true, linked: false, since: '' });
    write(be, '/start ' + codeOf(r)); eq(be.rows('TeacherTelegram'), [{ teacher_id: t.phone, chat_id: '777', linked_at: '2026-12-01T10:00:00.000Z' }]); eq(be.send('p4_tg_status', {}, t), { ok: true, linked: true, since: '2026-12-01T10:00:00.000Z' }); ok(/Connected.*math/.test(last(be, '777').text));
    const n = be.telegram().length; write(be, '/start ' + codeOf(r), { from: 888 }); eq(be.rows('TeacherTelegram').length, 1); eq(be.telegram().length, n, 'a used link says nothing'); 
  });
  it('a link that is old, wrong, or opened in a group does nothing', () => {
    const be = open(), t = be.teacher('T', 'math'), c = codeOf(startLink(be, t)), quiet = f => { const n = be.telegram().length; eq(be.savedDuring(f).saved, false); eq(be.telegram().length, n); }; quiet(() => write(be, '/start ABCDEFGH')); quiet(() => write(be, '/start ' + c, { chat: -5, type: 'group' })); quiet(() => write(be, '/start ' + c, { query: { tg: 'wrong' } })); quiet(() => write(be, 'hello')); be.wait({ minutes: 15, seconds: 1 }); quiet(() => write(be, '/start ' + c));
  });
  it('someone who stopped being a teacher cannot finish linking', () => { const be = open(), t = be.teacher('T', 'math'), c = codeOf(startLink(be, t)); be.edit('Students', { phone: t.phone }, { role: '' }); write(be, '/start ' + c); eq(be.rows('TeacherTelegram'), []); });
  it('one chat for each teacher and one teacher for each chat', () => { const be = open(), a = be.teacher('A', 'math'), b = be.teacher('B', 'science'); link(be, a, 701); link(be, a, 702); eq(be.rows('TeacherTelegram').map(r => r.chat_id), ['702']); link(be, b, 702); eq(be.rows('TeacherTelegram').map(r => [r.teacher_id, r.chat_id]), [[b.phone, '702']]); eq(be.send('p4_tg_status', {}, a).linked, false); });
  it('five links an hour', () => { const be = open(), a = be.teacher('A', 'math'), b = be.teacher('B', 'science'); for (let i = 0; i < 5; i++) eq(startLink(be, a).ok, true); refused(startLink(be, a), /an hour/); eq(startLink(be, b).ok, true); be.wait({ hours: 1 }); eq(startLink(be, a).ok, true); });
  it('is unlinked by the teacher or the owner', () => { const be = open(), a = be.teacher('A', 'math'), b = be.teacher('B', 'science'); link(be, a, 701); link(be, b, 702); eq(be.send('p4_tg_unlink', {}, a), { ok: true }); eq(be.rows('TeacherTelegram').map(r => r.teacher_id), [b.phone]); allRefused(be, { a, nobody: null, student: be.student('S'), helper: ownerAssistant(be) }, 'p4_admin_tg_unlink', { phone: b.phone }); eq(be.send('p4_admin_tg_unlink', { phone: b.phone }, be.owner), { ok: true }); eq(be.rows('TeacherTelegram'), []); });
  it('is for teachers only, once the bot has a name', () => { const be = open(), t = be.teacher('T', 'math'), no = { nobody: null, student: be.student('S'), owner: be.owner, app: be.app, helper: ownerAssistant(be), ta: teacherAssistant(be, t) }; ['link_start', 'status', 'unlink'].forEach(a => allRefused(be, no, 'p4_tg_' + a, {})); const off = open({ P4_TG_BOT_USERNAME: null }); refused(startLink(off, off.teacher('T', 'math')), /not set up/); });
});

describe('a payment request', () => {
  it('reaches the owner and the teachers of that subject, with three buttons', () => {
    const be = open(), a = be.teacher('A', 'math'), b = be.teacher('B', 'science'), s = be.student('سارة <b>'); link(be, a, 701); link(be, b, 702); const n702 = sent(be, { chat: '702' }).length, id = pay(be, s), o = last(be, '4242'), t = last(be, '701');
    eq(buttons(o), { '✅ Approve': 'ap:' + id, '❌ Reject': 'rj:' + id, '🎁 Free access': 'fr:' + id }); eq(buttons(t), buttons(o)); ok(t.text.includes('سارة &lt;b&gt;') && t.text.includes(s.phone) && /Algebra/.test(t.text)); eq(sent(be, { chat: '702' }).length, n702); eq(status(be), ['pending']);
  });
  it('the owner approves, rejects or gives it free, and the message shows it', () => {
    [['ap', 'approved', /✅ Approved/, 1], ['rj', 'rejected', /❌ Rejected/, 0], ['fr', 'free', /🎁/, 1]].forEach(([b, st, words, access]) => {
      const be = open(), s = be.student('S'), id = pay(be, s); tap(be, b + ':' + id, { message: 31 }); eq(status(be), [st]); eq(opened(be), access ? [[s.phone, M]] : []); eq(!!be.send('get_video', { lesson: M, slot: 'lesson' }, s).embed_url, !!access); eq(sent(be, { method: 'answerCallbackQuery' }).length, 1); const e = sent(be, { method: 'editMessageText' }).pop(); ok(words.test(e.text)); eq(e.body.message_id, 31); eq(e.body.reply_markup, undefined);
    });
  });
  it('is decided once, however many taps arrive', () => {
    const be = open(), s = be.student('S'), id = pay(be, s); tap(be, 'ap:' + id, { update: 41 }); const n = be.telegram().length; eq(be.savedDuring(() => tap(be, 'ap:' + id, { update: 41 })).saved, false); eq(be.telegram().length, n); eq(be.savedDuring(() => tap(be, 'rj:' + id)).saved, false); eq(status(be), ['approved']); eq(sent(be, { method: 'sendMessage' }).filter(m => /⚠/.test(m.text)), []); tap(be, 'ap:p00000000'); ok(/No such payment/.test(last(be, '4242').text));
  });
  it('strangers, a wrong address and made-up buttons change nothing', () => {
    const be = open(), id = pay(be, be.student('S')), n = be.telegram().length; [['ap:' + id, { from: 666 }], ['ap:' + id, { query: { tg: 'wrong' } }], ['ap:' + id, { query: { tg: undefined } }], ['ap:' + id, { from: 666, chat: 4242 }], ['zz:' + id, {}], ['ap:', {}]].forEach(([d, o]) => eq(be.savedDuring(() => tap(be, d, o)).saved, false)); eq(be.telegram().length, n); eq(status(be), ['pending']);
  });
  it('with nothing set up, students can still ask', () => { const be = open({ TELEGRAM_BOT_TOKEN: null, TELEGRAM_ADMIN_CHAT_ID: null, TELEGRAM_WEBHOOK_SECRET: null }), id = pay(be, be.student('S')); eq(be.telegram(), []); eq(be.savedDuring(() => tap(be, 'ap:' + id)).saved, false); const down = open(); down.telegramDown = true; pay(down, down.student('S')); eq(status(down), ['pending']); });
});

describe("the teacher's buttons", () => {
  const setup = () => { const be = open(), t = be.teacher('Mr. Adam', 'math'), s = be.student('Sara'); link(be, t, 701); return { be, t, s, id: pay(be, s) }; };
  it('decide a payment of their subject; the owner is told and the other messages lose their buttons', () => {
    const { be, t, s, id } = setup(); tap(be, 'ap:' + id, { from: 701 }); eq(status(be), ['approved']); eq(opened(be), [[s.phone, M]]); const o = last(be, '4242'); ok(/Approved by teacher/.test(o.text) && o.text.includes('Sara') && o.text.includes(t.phone)); ok(sent(be, { method: 'editMessageText', chat: '4242' }).some(m => /Approved/.test(m.text))); ok(sent(be, { method: 'editMessageText', chat: '701' }).some(m => /✅ Approved/.test(m.text)));
    tap(be, 'rj:' + id, { from: 701 }); eq(status(be), ['approved']); ok(/Already decided/.test(sent(be, { method: 'editMessageText', chat: '701' }).pop().text));
  });
  it('reject and free work too, and a repeated tap is ignored', () => { let x = setup(); tap(x.be, 'rj:' + x.id, { from: 701, update: 51 }); const n = x.be.telegram().length; tap(x.be, 'rj:' + x.id, { from: 701, update: 51 }); eq(x.be.telegram().length, n); eq(status(x.be), ['rejected']); x = setup(); tap(x.be, 'fr:' + x.id, { from: 701 }); eq(status(x.be), ['free']); eq(opened(x.be).length, 1); });
  it('do nothing for another subject, after unlinking, or after losing the subject', () => {
    const { be, t, s, id } = setup(), other = pay(be, s, P), still = d => { eq(be.savedDuring(() => tap(be, d, { from: 701 })).saved, false); }; still('ap:' + other); still('ap:p00000000'); be.edit('Students', { phone: t.phone }, { teacher_scope: 'science' }); still('ap:' + id); be.edit('Students', { phone: t.phone }, { teacher_scope: 'math' }); be.send('p4_tg_unlink', {}, t); still('ap:' + id); eq(status(be), ['pending', 'pending']);
  });
});

describe('a bot for each subject', () => {
  const set = { TELEGRAM_BOT_TOKEN_MATH: 'math-bot', TELEGRAM_ADMIN_CHAT_ID_MATH: '8181' };
  it('payments of that subject go to it, the rest to the main one', () => { const be = open(set), s = be.student('S'); pay(be, s); eq(be.telegram().filter(m => m.method === 'sendMessage' && /Payment request/.test(m.text)).map(m => [m.token, m.chat]), [['math-bot', '8181']]); pay(be, s, P, { txn_id: '026999999' }); eq(be.telegram().filter(m => /Payment request/.test(m.text)).pop().token, 'main-bot'); });
  it('its buttons work for its own people and carry payments only', () => { const be = open(set), id = pay(be, be.student('S')), q = { query: { bot: 'math' } }; eq(be.savedDuring(() => tap(be, 'ap:' + id, Object.assign({ from: 4242 }, q))).saved, false); eq(be.savedDuring(() => tap(be, 'fu:snooze:g', Object.assign({ from: 8181 }, q))).saved, false); eq(be.savedDuring(() => tap(be, 'ap:' + id, { from: 8181 })).saved, false); tap(be, 'ap:' + id, Object.assign({ from: 8181 }, q)); eq(status(be), ['approved']); ok(sent(be, { method: 'answerCallbackQuery' }).every(m => m.token === 'math-bot')); });
  it('is connected from the editor without showing its secret', () => { const be = open(Object.assign({ ATT_WEBAPP_URL: 'https://script.example/exec' }, set)); const r = be.runJob('tg_setSubjectWebhooks'); eq(r.length, 3); ok(r.filter(x => /token missing/.test(x)).length === 2); const h = sent(be, { method: 'setWebhook' }); eq(h.map(m => [m.token, m.body.url, m.body.allowed_updates]), [['math-bot', 'https://script.example/exec?tg=hook-secret&bot=math', ['callback_query']]]); const i = be.runJob('tg_subjectWebhookInfo'); eq(i.length, 3); ok(!JSON.stringify(i).includes('hook-secret')); });
});

describe("the owner's own lessons", () => {
  it('have their updates in their own chat, and a teacher\'s subject stays in the general one', () => { const be = open({ TELEGRAM_BOT_TOKEN_MINE: 'mine-bot', TELEGRAM_ADMIN_CHAT_ID_MINE: '9191' }); be.teacher('T', 'math'); const s = be.student('S'), was = f => { const n = be.telegram().length; f(); return be.telegram().slice(n).filter(m => m.method === 'sendMessage').map(m => [m.token, m.chat]); }; eq(was(() => handIn(be, s, P)), [['mine-bot', '9191']]); eq(was(() => handIn(be, s, M)), [['main-bot', '4242']]); });
});
finish();
