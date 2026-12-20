// R-MARKS-1: a choice / true-false / matching question can be worth more than 1 mark ("marks" from Quiz Maker,
// all or nothing); written max marks keep halves. Online grading on the server, the questions served to students,
// and the quiz page's own (legacy) scoring all count the marks.
//   node tests/test_question_marks.js        (run from tools/quiz-maker-v2)
const fs = require('fs'), path = require('path'), vm = require('vm');
const { makeWorld } = require('./test_p4_s4_support');
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 400))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);
const C = makeWorld().api.env.ctx;

t('marks: unset = 1, halves kept, junk = 1, capped at 100', J([{}, { marks: 2 }, { marks: 1.5 }, { marks: 1.3 }, { marks: 0 }, { marks: 'x' }, { marks: 900 }, { type: 'written', marks: 5 }].map(q => C._p2cMarks(q))) === J([1, 2, 1.5, 1.5, 1, 1, 100, 1]));
t('written max keeps halves (was rounded down)', C._p2cMaxMarks({ max_marks: 2.5 }) === 2.5 && C._p2cMaxMarks({ max_marks: 4 }) === 4 && C._p2cMaxMarks({}) === 1 && C._p2cMaxMarks({ max_marks: 0.5 }) === 0.5);

const QUIZ = { questions: [
  { q: 'legacy', options: ['a', 'b'], correct: 1, marks: 2 },
  { type: 'truefalse', prompt: 'tf', correct: true },
  { type: 'mcq', prompt: 'm', options: ['a', 'b', 'c'], correct: [0, 2], marks: 1.5 },
  { type: 'match', prompt: 'mt', rows: [{ label: 'x', correct: 'p' }, { label: 'y', correct: 'q' }], options: ['p', 'q'], marks: 3 },
  { type: 'written', qid: 'w1', prompt: 'w', max_marks: 4 },
] };
let g = C._p2cGradeQuiz(QUIZ, [{ i: 0, v: 1 }, { i: 1, v: 1 }, { i: 2, v: [0, 2] }, { i: 3, v: ['p', 'q'] }], {});
t('online grading: right answers get all their marks; written not counted yet', g.score === 6.5 && g.total === 7.5, J([g.score, g.total]));
t('entries carry their marks', J(g.questions.map(e => e.marks)) === J([2, 1, 1.5, 3, undefined]), J(g.questions.map(e => e.marks)));
g = C._p2cGradeQuiz(QUIZ, [{ i: 0, v: 0 }, { i: 1, v: 1 }, { i: 2, v: [0] }, { i: 3, v: ['p', 'p'] }], {});
t('all or nothing: a part-right choice or matching question gets 0', g.score === 0 && g.total === 7.5, J([g.score, g.total]));
const served = QUIZ.questions.map((q, i) => C._p2cStripQuestion(q, i));
t('students see each question\'s marks, never the answers', J(served.map(q => q.marks)) === J([2, 1, 1.5, 3, undefined]) && served.every(q => q.correct === undefined) && served[4].max_marks === 4, J(served));
t('a quiz with no marks set scores as before', (function () { const q = { questions: [{ type: 'truefalse', prompt: 'a', correct: true }, { type: 'truefalse', prompt: 'b', correct: false }] };
  const r = C._p2cGradeQuiz(q, [{ i: 0, v: 0 }, { i: 1, v: 0 }], {}); return r.score === 1 && r.total === 2; })());

// bonus questions: what they earn adds to the score, nothing is added to the total
const BQ = { questions: [
  { type: 'truefalse', prompt: 'a', correct: true },
  { type: 'mcq', prompt: 'b', options: ['x', 'y'], correct: [1], marks: 2, bonus: true },
  { type: 'written', qid: 'wb', prompt: 'w', max_marks: 3, bonus: true },
] };
g = C._p2cGradeQuiz(BQ, [{ i: 0, v: 0 }, { i: 1, v: 1 }], {});
t('bonus right: +2 to the score, total still 1 (written bonus not counted until graded)', g.score === 3 && g.total === 1 && g.questions[1].is_bonus === true && g.questions[2].is_bonus === true, J([g.score, g.total]));
g = C._p2cGradeQuiz(BQ, [{ i: 0, v: 0 }, { i: 1, v: 0 }], {});
t('bonus missed: costs nothing', g.score === 1 && g.total === 1, J([g.score, g.total]));
g = C._p2cGradeQuiz({ questions: [BQ.questions[1]] }, [{ i: 0, v: 1 }], {});
t('an all-bonus quiz: total 0, no division anywhere here', g.score === 2 && g.total === 0, J([g.score, g.total]));
t('students see which questions are bonus', C._p2cStripQuestion(BQ.questions[1], 1).bonus === true && C._p2cStripQuestion(BQ.questions[0], 0).bonus === undefined);

// quiz.js and its Quiz Maker template copy count the same marks
// Windows checkouts have CRLF line ends (.gitattributes text=auto): compare and search with LF.
const lf = f => fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n');
const src = lf(path.join(__dirname, '..', '..', '..', 'assets', 'quiz.js'));
t('quiz.js template copy is identical', src === lf(path.join(__dirname, '..', 'assets_templates', 'quiz.js')));
const m = /\n  function marksOf\(q\) \{[\s\S]*?\n  \}\n/.exec(src);
t('quiz.js has the marks rule', !!m);
if (m) {
  const ctx = vm.createContext({}); vm.runInContext(m[0], ctx);
  t('quiz.js marks rule = server rule', [{}, { marks: 2 }, { marks: 1.3 }, { marks: 0 }, { marks: 900 }, { type: 'written', marks: 3 }].every(q => ctx.marksOf(q) === C._p2cMarks(q)));
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
