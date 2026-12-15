// "My students" Telegram updates. node tests/test_my_students_updates.js
// Homework / quiz / photo pings from the owner's OWN lessons (a subject no teacher has in teacher_scope) go to the
// "mine" destination; other teachers' lessons (e.g. Mr. Adam's science), unknown lessons, new students and payments stay
// where they were. Not set up (no TELEGRAM_BOT_TOKEN_MINE / TELEGRAM_ADMIN_CHAT_ID_MINE) = exactly as before.
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const pick = n => { const i = src.indexOf('function ' + n + '('); if (i < 0) throw new Error('missing ' + n); let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };
const line = n => { const m = new RegExp('^var ' + n + ' = .*$', 'm').exec(src); if (!m) throw new Error('missing var ' + n); return m[0]; };

const MAIN = 'MAINTOKEN', MINE = 'MINETOKEN', SCI = 'SCITOKEN';
// Students sheet: header + owner (admin, also role teacher with programming to prove admins are skipped) + Mr. Adam (science)
const STUDENTS = [['phone', 'role', 'teacher_scope', 'is_admin'],
                  ['01000000001', 'teacher', 'programming', 'TRUE'],
                  ['01000000002', 'teacher', 'Science', ''],
                  ['01000000003', 'student', '', '']];
function build(props, students, counts) {
  const calls = [], reads = { n: 0 };
  const ctx = vm.createContext({ console, calls, reads, ROWS: students || STUDENTS, COUNTS: counts || { a: 2 }, PAYS: { ps: { scope: 'science/grade-2/chapter-1' } },
    props: Object.assign({ TELEGRAM_BOT_TOKEN: MAIN, TELEGRAM_ADMIN_CHAT_ID: '111' }, props), JSON, String, Object, Array, Number, Math });
  vm.runInContext([
    line('TG_SUBJECT_BOTS'), line('P4_SUBJECTS'),
    'function _props(){ return { getProperty: function(k){ return props[k] === undefined ? null : props[k]; } }; }',
    'function p4tg_payment_(id){ return PAYS[id] || null; }',
    'function p4_readStudents_(){ reads.n++; var c = {}; ROWS[0].forEach(function(h, k){ c[h] = k + 1; }); return { values: ROWS, c: c }; }',
    'var UrlFetchApp = { fetch: function(url, o){ calls.push({ token: (/\\/bot([^/]+)\\//.exec(url) || [])[1], body: JSON.parse(o.payload) }); return { getContentText: function(){ return "{}"; } }; } };',
    'var _c = {}; var CacheService = { getScriptCache: function(){ return { get: function(k){ return k in _c ? _c[k] : null; }, put: function(k, v){ _c[k] = v; } }; } };',
    'function _normalizePhone(p){ return String(p); } function _p2cImageCounts(){ return COUNTS; }',
    ['p4_subjectOf', 'p4_parseScope_', 'p4_cell_', 'p4_roleOf_', 'p4_scopeOf_', '_isTruthyFlag', '_tgBotKeyFor_', '_tgAdminIds', '_tgCall',
     '_tgUpdatesKeyFor_', '_tgTeacherSubjects_', '_tgSubjectOfPayload_', '_notifyAdmin', '_esc', '_prettyLesson', '_lessonWithTitle_',
     '_autoScoreLine', '_writtenLine', '_notifySubmission', '_notifyQuiz', 'handleReportPhotos'].map(pick).join('\n'),
  ].join('\n'), ctx);
  return { ctx, calls, reads };
}
let pass = 0, fail = 0; const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };
const ok = { ok: true };
const hw = l => ({ name: 'Sara', student_id: '0100', lesson_path: l, answers: [], submission_type: 'graded' });
const quiz = (l, subject) => ({ name: 'Ali', student_id: '0101', lesson_path: l, subject: subject, questions: [{ type: 'mcq', is_correct: true }] });
const photos = (l, expected) => ({ student_id: '0102', attempt_id: 'abcdefgh12', expected: expected === undefined ? 2 : expected, kind: 'quiz', lesson_path: l });
const one = b => b.calls.length === 1 ? b.calls[0] : null;

// --- set up with its own bot
let b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE });
t('teacher subjects: Mr. Adam\'s science, not the owner\'s admin row', JSON.stringify(b.ctx._tgTeacherSubjects_()) === '["science"]', b.ctx._tgTeacherSubjects_());
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifySubmission(hw('programming/baccalaureate/grade-1-secondary/loops'), ok);
t('owner\'s programming homework -> My students bot', one(b) && one(b).token === MINE && one(b).body.chat_id === '111', b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyQuiz(quiz('math/sat/lesson-1'), ok);
t('owner\'s math quiz (no teacher covers math) -> My students bot', one(b) && one(b).token === MINE, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyQuiz(quiz('science/grade-2/chapter-1'), ok);
t('Mr. Adam\'s science quiz stays on Student Updates', one(b) && one(b).token === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifySubmission(hw('Science/grade-2/x'), ok);
t('science homework (any case) stays on Student Updates', one(b) && one(b).token === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx.handleReportPhotos(photos('programming/x/y'));
t('photo confirmation follows the lesson: owner\'s -> My students', one(b) && one(b).token === MINE && /Photos received/.test(one(b).body.text), b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx.handleReportPhotos(photos('science/x/y'));
t('photo confirmation for science -> Student Updates', one(b) && one(b).token === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyQuiz(quiz('', 'programming'), ok);
t('no lesson path but subject field -> still routed by subject', one(b) && one(b).token === MINE, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyQuiz(quiz('some-bare-slug'), ok);
t('unknown subject stays on Student Updates (never lost)', one(b) && one(b).token === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyAdmin('🆕 New student');
t('new-student ping (no lesson) stays on Student Updates', one(b) && one(b).token === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE, TELEGRAM_BOT_TOKEN_SCIENCE: SCI }); b.ctx._notifyAdmin('pay', 'ps', 'programming');
t('payments keep their subject bot (a subject arg never overrides it)', one(b) && one(b).token === SCI && one(b).body.reply_markup, b.calls);

// --- other set-ups
b = build({}); b.ctx._notifySubmission(hw('programming/x/y'), ok);
t('not set up: owner\'s homework stays on Student Updates (unchanged)', one(b) && one(b).token === MAIN && one(b).body.chat_id === '111', b.calls);
t('not set up: the Students sheet is not even read', b.reads.n === 0, b.reads);
b = build({ TELEGRAM_ADMIN_CHAT_ID_MINE: '-100555' }); b.ctx._notifySubmission(hw('programming/x/y'), ok);
t('chat only (no new bot): main bot sends to the My students chat', one(b) && one(b).token === MAIN && one(b).body.chat_id === '-100555', b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE, TELEGRAM_ADMIN_CHAT_ID_MINE: '222' }); b.ctx._notifySubmission(hw('programming/x/y'), ok);
t('own bot + own chat id', one(b) && one(b).token === MINE && one(b).body.chat_id === '222', b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }, [STUDENTS[0], STUDENTS[1], STUDENTS[3]]);
b.ctx._notifyQuiz(quiz('science/x'), ok);
t('no science teacher any more: science becomes the owner\'s', one(b) && one(b).token === MINE, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MINE: MINE }); b.ctx._notifyQuiz(quiz('programming/x'), ok); b.ctx._notifyQuiz(quiz('math/x'), ok);
t('teacher list is cached (one sheet read for many pings)', b.reads.n === 1, b.reads);

// --- nothing to upload (0/0): no "Photos incomplete" ping (owner report 2026-12-15); real gaps still warn
b = build({}, null, {}); b.ctx.handleReportPhotos(photos('programming/x/y', 0));
t('0/0 photos: no Telegram message', b.calls.length === 0, b.calls);
b = build({}, null, {}); b.ctx.handleReportPhotos(photos('programming/x/y', 2));
t('0/2 photos: still warns "Photos incomplete"', one(b) && /Photos incomplete<\/b> 0\/2/.test(one(b).body.text), b.calls);
b = build({}, null, { a: 1 }); b.ctx.handleReportPhotos(photos('programming/x/y', 3));
t('1/3 photos: still warns "Photos incomplete"', one(b) && /Photos incomplete<\/b> 1\/3/.test(one(b).body.text), b.calls);
b = build({}, null, {}); b.ctx._notifyQuiz(quiz('programming/x'), ok);
t('quiz with no written questions: score ping kept, no photo warning', one(b) && /MCQ 1\/1/.test(one(b).body.text) && !/photo/i.test(one(b).body.text), b.calls);

console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
