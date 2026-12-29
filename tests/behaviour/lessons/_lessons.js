// Shared by the tests in this folder: lesson names, a quiz, the people around a lesson, and two checks used everywhere.
// Uses only what ../_backend.js offers.
'use strict';
const { eq, ok, refused } = require('../_backend');

const L = {
  prog: 'programming/baccalaureate/grade-1-secondary/chapter-1-lesson-1-algorithms',
  prog2: 'programming/baccalaureate/grade-1-secondary/chapter-1-lesson-2-loops',
  math: 'math/sat/linear-equations',
  sciPrep: 'science/preparatory/grade-3-preparatory/chapter-1-lesson-1',      // the same last folder name
  sciSec: 'science/secondary/grade-1-secondary/chapter-1-lesson-1',           // in two different grades
};
const last = path => path.split('/').pop();
const VIDEO = 'https://youtu.be/AAAAAAAAAAA', EMBED = 'https://www.youtube.com/embed/AAAAAAAAAAA';

/** One question of every kind. All right = 7.5 out of 4.5, because the bonus adds to the score and not to the total. */
const quiz = (over = {}) => Object.assign({
  subject: 'programming', lesson: last(L.prog), title: 'Algorithms quiz',
  questions: [
    { q: 'What is 2 + 2?', options: ['3', '4'], correct: 1, chapter: 1, explain: 'SECRET-WHY' },
    { id: 'g2', type: 'mcq', prompt: 'Pick the primes', options: ['2', '4', '5'], correct: [0, 2], marks: 2 },
    { id: 'g3', type: 'truefalse', prompt: 'The Earth is flat', correct: false, marks: 0.5 },
    { id: 'g4', type: 'match', prompt: 'Match them', options: ['Cairo', 'Paris'], rows: [{ label: 'Egypt', correct: 'Cairo' }, { label: 'France', correct: 'Paris' }] },
    { id: 'g5', type: 'mcq', prompt: 'Bonus one', options: ['yes', 'no'], correct: [0], marks: 3, bonus: true },
  ],
}, over);
const RIGHT = [{ i: 0, v: 1 }, { i: 1, v: [0, 2] }, { i: 2, v: 1 }, { i: 3, v: ['Cairo', 'Paris'] }, { i: 4, v: 0 }];
const WRITTEN = { qid: 'w1', type: 'written', prompt: 'Prove it', max_marks: 5 };

const putQuiz = (be, lesson, q) => { const r = be.send('admin_set_quiz_content', { lesson, content_json: JSON.stringify(q) }, be.app); eq(r.ok, true, 'saving the quiz ' + JSON.stringify(r)); };

/** Runs fn and fails if it saved a row, left a file or sent a message. Returns fn's answer. */
const quietly = (be, fn, note) => {
  const files = be.files().length, sent = be.telegram().length + be.mails().length, { result, saved } = be.savedDuring(fn);
  eq([saved, be.files().length - files, be.telegram().length + be.mails().length - sent], [false, 0, 0], (note || 'the request') + ' [saved, files left, messages sent]');
  return result;
};
const refusedQuietly = (be, fn, pattern, note) => { const r = quietly(be, fn, note); refused(r, pattern, note); return r; };

/** The people around a lesson of `subject`: its teacher, that teacher's assistant, another subject's teacher, the owner's assistant. */
const cast = (be, subject) => {
  const p = { student: be.student('Sara Student') };
  p.teacher = be.teacher('Tarek Teacher', subject);
  p.otherTeacher = be.teacher('Omar Other', subject === 'english' ? 'math' : 'english');
  p.assistant = be.student('Amal Assistant');
  eq(be.send('p3_admin_set_role', { phone: p.assistant.phone, role: 'assistant' }, be.owner).ok, true, 'making the assistant');
  p.helper = be.student('Hany Helper');
  eq(be.send('p4_teacher_set_assistant', { phone: p.helper.phone }, p.teacher).registered, true, 'making the teacher\'s assistant');
  p.nobody = null;
  p.badToken = { creds: { token: 'not-the-token' } };
  p.oldOwner = { creds: { student_id: be.owner.creds.student_id, session_token: 'an-old-session' } };
  return p;
};
/** Everyone named in `who` is turned down and nothing is saved, left on Drive or sent. */
const turnedAway = (be, people, who, action, data) => who.forEach(k => {
  ok(k in people, 'no person ' + k);
  refusedQuietly(be, () => be.send(action, data, people[k]), null, action + ' by ' + k);
});
const STRANGERS = ['nobody', 'badToken', 'oldOwner', 'student', 'otherTeacher'];

const tg = { TELEGRAM_BOT_TOKEN: 'main-bot', TELEGRAM_ADMIN_CHAT_ID: '111' };
const flags = { FF_DEFERRED_ANSWERS: '1', FF_CAMERA: '1', FF_GRADING: '1' };
const jpg = (n = 1) => Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, n, n, n, n]).toString('base64');

module.exports = { L, last, VIDEO, EMBED, quiz, RIGHT, WRITTEN, putQuiz, quietly, refusedQuietly, cast, turnedAway, STRANGERS, tg, flags, jpg };

/** The Telegram messages whose text matches (registrations and payments send their own, so tests pick by subject). */
module.exports.news = (be, pattern) => be.telegram().filter(m => pattern.test(m.text));
/** The same person, whether or not the leading 0 was kept. */
module.exports.samePhone = (got, want) => eq(String(got).slice(-10), String(want).slice(-10));
/** Nothing is added, changed or removed in any tab. A tab or column that is only prepared, still empty, is fine. */
module.exports.unchanged = (be, fn, note) => {
  const rows = () => { const o = {}; Object.entries(be.snapshot()).forEach(([t, list]) => { if (list.length) o[t] = list.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== ''))); }); return o; };
  const before = rows(), files = be.files().length, out = fn(); eq(rows(), before, note || 'the sheets'); eq(be.files().length, files, 'files'); return out;
};
/** The student has bought this lesson, which also makes her a student of the lesson's teacher. */
module.exports.buys = (be, who, lesson) => eq(be.send('admin_grant_access', { phone: who.phone, scope: lesson, never: true }, be.owner).ok, true, 'giving access');
/** Someone deletes this person's rows from the sheet by mistake. */
module.exports.loseRows = (be, tab, phone) => {
  const s = Object.values(be.world.books).map(b => b.getSheetByName(tab)).find(Boolean), col = be.columns(tab).indexOf('student_id') + 1; let n = 0;
  for (let r = s.getLastRow(); r > 1; r--) if (String(s.getRange(r, col).getValue()) === phone) { s.deleteRows(r, 1); n++; }
  ok(n > 0, 'no row to lose in ' + tab);
};
