// Small helpers shared by the tests in this folder. They only use what _backend.js offers.
'use strict';
const { eq, ok, refused } = require('../_backend');

const S1 = 'programming/baccalaureate/grade-1-secondary', S2 = 'programming/baccalaureate/grade-2-secondary';
const SCI3 = 'science/preparatory/grade-3-preparatory', SCI1 = 'science/secondary/grade-1-secondary';
const MATH3 = 'math/preparatory/grade-3-preparatory';

const row = (be, tab, where) => be.rows(tab).filter(r => Object.keys(where).every(k => String(r[k]) === String(where[k])));
const studentRow = (be, phone) => row(be, 'Students', { phone })[0];
const paymentRow = (be, id) => row(be, 'Payments', { payment_id: id })[0];
/** The access a phone holds: { scope: last day ("" = no end) } */
const holds = (be, phone) => { const o = {}; row(be, 'Entitlements', { phone }).forEach(r => { o[r.scope] = r.expires_at; }); return o; };

/** Refused, and nothing was saved. */
const refusesAndSavesNothing = (be, action, data, who, pattern, note) => {
  const { result, saved } = be.savedDuring(() => be.send(action, data, who));
  refused(result, pattern, note || action);
  eq(saved, false, (note || action) + ': something was saved');
  return result;
};

/** Puts a locked video on each lesson, so what a student may watch can be seen. */
const lockedVideos = (be, ...lessons) => lessons.forEach(lesson => {
  const r = be.send('admin_set_video', { lesson, slot: 'lesson', video_url: 'https://www.youtube.com/embed/abcdefghijk' }, be.app);
  ok(r.ok && r.locked, 'the video of ' + lesson + ' should start locked: ' + JSON.stringify(r));
});
/** Can this person watch the lesson's video? */
const canWatch = (be, who, lesson) => { const r = be.send('get_video', { lesson, slot: 'lesson' }, who); ok(r.ok, JSON.stringify(r)); return !!r.embed_url; };
const watchable = (be, who, lessons) => lessons.filter(l => canWatch(be, who, l));

const tag = (be, lesson, chapter, term) => { const r = be.send('admin_set_lesson_tags', { lesson, chapter, term }, be.owner); ok(r.ok, JSON.stringify(r)); };

let n = 0;
const proof = o => Object.assign({ reference: '01000000001', txn_id: 'TXN' + String(100000 + (++n)) }, o || {});
/** "I paid" for one lesson; returns the payment id. */
const payLesson = (be, who, lesson, o) => { const r = be.send('request_access', proof(Object.assign({ lesson }, o)), who); ok(r.ok && r.payment_id, 'request_access: ' + JSON.stringify(r)); return r.payment_id; };
/** "I paid" for a chapter, term, year or package: paySub(be, sara, S1, { item_type: 'chapter', chapter: 1 }) */
const paySub = (be, who, grade, o) => { const r = be.send('request_subscription', proof(Object.assign({ grade }, o)), who); ok(r.ok && r.payment_id, 'request_subscription: ' + JSON.stringify(r)); return r.payment_id; };
const decide = (be, id, decision, o, who) => be.send('admin_decide_payment', Object.assign({ payment_id: id, decision }, o || {}), who || be.owner);
const approve = (be, id, o, who) => { const r = decide(be, id, 'approve', o, who); ok(r.ok, 'approve: ' + JSON.stringify(r)); return r; };

/** One of each kind of person: a science teacher, his assistant, a math teacher, the owner's assistant, two students. */
const cast = be => {
  const c = { sara: be.student('Sara'), omar: be.student('Omar'), science: be.teacher('Adam Science', 'science'), math: be.teacher('Mona Math', 'math') };
  c.helper = be.student('Helper of Adam');
  let r = be.send('p4_teacher_set_assistant', { phone: c.helper.phone }, c.science); ok(r.ok && r.registered, JSON.stringify(r));
  c.helper = be.signIn(c.helper);
  c.assistant = be.student('Assistant of the owner');
  r = be.send('p3_admin_set_role', { phone: c.assistant.phone, role: 'assistant' }, be.owner); ok(r.ok, JSON.stringify(r));
  c.assistant = be.signIn(c.assistant);
  return c;
};
/** Everybody who is not the owner. */
const notTheOwner = (be, c) => [['nobody', undefined], ['a student', c.sara], ['a teacher', c.science], ["a teacher's assistant", c.helper], ["the owner's assistant", c.assistant],
  ['a wrong token', { creds: { token: 'not-the-token' } }], ['a made-up session', { creds: { student_id: be.owner.phone, session_token: 'made-up' } }]];

/** Turns the messages to the owner on. */
const TELEGRAM = { TELEGRAM_BOT_TOKEN: 'main-bot', TELEGRAM_ADMIN_CHAT_ID: '111' };

// ---- when something goes wrong around a request
const sheetOf = (be, tab) => { const s = Object.values(be.world.books).map(b => b.getSheetByName(tab)).find(Boolean); ok(s, 'no tab ' + tab); return s; };
/** Google refuses every write to this tab, as when it is protected. Returns a function that lifts it. */
const protect = (be, tab) => {
  const s = sheetOf(be, tab), no = () => { throw new Error('You are trying to edit a protected cell or object.'); }, open = s.getRange;
  s.getRange = (...a) => Object.assign(open.apply(s, a), { setValue: no, setValues: no, setNumberFormat: no, clearContent: no });
  return () => { delete s.getRange; };
};
/** Somebody deletes a tab by hand. */
const loseTab = (be, tab) => { const book = sheetOf(be, tab).getParent(); book.sheets = book.sheets.filter(s => s.name !== tab); };
/** Somebody renames a column by hand. */
const renameColumn = (be, tab, from, to) => { const at = be.columns(tab).indexOf(from); ok(at >= 0, 'no column ' + from); sheetOf(be, tab).getRange(1, at + 1).setValue(to); };
/** Two requests at once: `other` gets in while the next request waits for its turn. Its answer comes in the returned object. */
const getsInFirst = (be, other) => {
  const seen = { answer: 'the next request never waited for its turn' }, plain = { value: false, writable: true, configurable: true, enumerable: true };
  Object.defineProperty(be.world.lock, 'busy', { configurable: true, enumerable: true, get: () => { Object.defineProperty(be.world.lock, 'busy', plain); seen.answer = other(); return false; } });
  return seen;
};

/** The same, for the request's `turn`-th wait: `other` gets in between two of its steps. */
const getsInAtTurn = (be, turn, other) => {
  const seen = { answer: 'the request never got that far' }, plain = { value: false, writable: true, configurable: true, enumerable: true };
  let n = 0;
  Object.defineProperty(be.world.lock, 'busy', { configurable: true, enumerable: true, get: () => { if (++n === turn) { Object.defineProperty(be.world.lock, 'busy', plain); seen.answer = other(); } return false; } });
  return seen;
};
/** Google saves the next change to this tab, and then answers with an error all the same. */
const savesThenFails = (be, tab) => {
  const s = sheetOf(be, tab), open = s.getRange;
  s.getRange = (...a) => {
    const range = open.apply(s, a);
    ['setValue', 'setValues'].forEach(write => { const real = range[write]; range[write] = (...v) => { real.apply(range, v); delete s.getRange; throw new Error('Service Spreadsheets timed out.'); }; });
    return range;
  };
  return () => { delete s.getRange; };
};

module.exports = { protect, loseTab, renameColumn, getsInFirst, getsInAtTurn, savesThenFails, S1, S2, SCI3, SCI1, MATH3, row, studentRow, paymentRow, holds, refusesAndSavesNothing, lockedVideos, canWatch, watchable, tag, proof, payLesson, paySub, decide, approve, cast, notTheOwner, TELEGRAM };
