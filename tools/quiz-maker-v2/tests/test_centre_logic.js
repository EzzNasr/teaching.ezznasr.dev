// R-CENTRE-3: the centre page's pure rules (assets/centre-logic.js): general exams vs quizzes, "my subjects" and
// per-subject filters, grouping by subject and grade in chapter order, and written marks above the max as a bonus.
//   node tests/test_centre_logic.js        (run from tools/quiz-maker-v2)
const path = require('path');
const L = require(path.join(__dirname, '..', '..', '..', 'assets', 'centre-logic.js'));
let fails = 0, passes = 0;
const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 400))); ok ? passes++ : fails++; };
const J = o => JSON.stringify(o);

const P2 = 'programming/baccalaureate/grade-2-secondary/';
const EX = [
  { lesson: P2 + 'chapter-10-general-exam', title: 'Chapter 10 general exam', subject: 'programming', questions: 30, mine: true },
  { lesson: P2 + 'chapter-2-general-exam', title: 'Chapter 2', subject: 'programming', questions: 25, mine: true },
  { lesson: P2 + 'chapter-1-lesson-1-intro', title: 'Lesson 1', subject: 'programming', questions: 10, mine: true },
  { lesson: 'programming/baccalaureate/grade-1-secondary/chapter-1-lesson-2-ethics', title: 'Ethics', subject: 'programming', questions: 1, mine: true },
  { lesson: 'science/secondary/grade-1-secondary/ko-exams', title: 'KO', subject: 'science', questions: 20, mine: false },
  { lesson: 'science/preparatory/grade-3-preparatory/chapter-1-lesson-1', title: 'امتحان الوحدة الأولى', subject: 'science', questions: 5, mine: false },
  { lesson: 'english/ace-the-interview', title: 'Ace the interview', subject: 'english', questions: 8, mine: true },
];

// ---- kind
t('general exam by slug', L.kindOf(EX[0]) === 'exam' && L.kindOf(EX[1]) === 'exam');
t('ko-exams is an exam', L.kindOf(EX[4]) === 'exam');
t('Arabic title امتحان is an exam', L.kindOf(EX[5]) === 'exam');
t('lesson quizzes are quizzes', L.kindOf(EX[2]) === 'quiz' && L.kindOf(EX[6]) === 'quiz');
t('"example" in a slug is not an exam', L.kindOf({ lesson: 'programming/other/examples-of-loops', title: 'Examples' }) === 'quiz');

// ---- grade labels
t('grade labels', L.gradeLabel(EX[0].lesson) === 'Senior 2' && L.gradeLabel(EX[3].lesson) === 'Senior 1' && L.gradeLabel(EX[5].lesson) === 'Prep 3' &&
  L.gradeLabel('programming/engineering/dsa-mst') === 'Engineering' && L.gradeLabel('english/ace-the-interview') === '', J([L.gradeLabel(EX[5].lesson)]));

// ---- subject filter
let r = L.filter(EX, { subject: 'mine', kind: 'all' });
t('"my subjects" hides other teachers\' exams', r.length === 5 && r.every(x => x.subject !== 'science'), J(r.map(x => x.lesson)));
r = L.filter(EX, { subject: 'science', kind: 'all' });
t('one subject', r.length === 2 && r.every(x => x.subject === 'science'));
t('all subjects', L.filter(EX, { subject: 'all', kind: 'all' }).length === 7);
r = L.filter(EX.map(x => ({ lesson: x.lesson, title: x.title, subject: x.subject })), { subject: 'mine', kind: 'all', mySubjects: ['science'] });
t('no "mine" flag: falls back to my_subjects', r.length === 2 && r.every(x => x.subject === 'science'), J(r));
r = L.filter(EX.map(x => ({ lesson: x.lesson, subject: x.subject })), { subject: 'mine', kind: 'all', mySubjects: null });
t('an old server (neither): everything shows', r.length === 7);

// ---- kind filter
r = L.filter(EX, { subject: 'mine', kind: 'exam' });
t('exams only (my subjects)', J(r.map(x => x.lesson)) === J([EX[0].lesson, EX[1].lesson]), J(r));
r = L.filter(EX, { subject: 'mine', kind: 'quiz' });
t('quizzes only (my subjects)', r.length === 3 && r.every(x => L.kindOf(x) === 'quiz'));

// ---- choices
let c = L.subjectChoices(EX);
t('choices: My subjects, each subject, All', J(c.map(x => x.value)) === J(['mine', 'english', 'programming', 'science', 'all']), J(c));
c = L.subjectChoices(EX.filter(x => x.subject === 'programming'));
t('a teacher with one subject: just that subject', J(c.map(x => x.value)) === J(['programming']), J(c));

// ---- grouping and order
const g = L.group(L.filter(EX, { subject: 'all', kind: 'all' }));
t('grouped by subject and grade', J(g.map(x => x.label)) === J(['English', 'Programming · Senior 1', 'Programming · Senior 2', 'Science · Prep 3', 'Science · Senior 1']), J(g.map(x => x.label)));
const s2 = g.filter(x => x.label === 'Programming · Senior 2')[0].exams.map(x => x.lesson.split('/').pop());
t('chapter order inside a group (2 before 10)', J(s2) === J(['chapter-1-lesson-1-intro', 'chapter-2-general-exam', 'chapter-10-general-exam']), J(s2));
t('option text', L.optionText(EX[0]) === 'Chapter 10 general exam · 30 questions' && L.optionText(EX[3]) === 'Ethics · 1 question');

// ---- marks and bonus
t('cleanMark: blank stays blank, negative -> 0, no upper cap', L.cleanMark('') === '' && L.cleanMark('-2') === 0 && L.cleanMark('7') === 7 && L.cleanMark('x') === '');
const QS = [{ qid: '0', type: 'mcq' }, { qid: '1', type: 'mcq' }, { qid: 'w', type: 'written', max: 4 }, { qid: 'v', type: 'written', max: 4 }];
let sc = L.score(QS, {}, {});
t('full marks', sc.s === 10 && sc.t === 10 && sc.bonus === 0, J(sc));
sc = L.score(QS, { 1: true }, { w: 5, v: 2 });
t('above max counts as bonus; another written partial does not cancel it', sc.s === 8 && sc.t === 10 && sc.bonus === 1, J(sc));
sc = L.score(QS, {}, { w: 6.5 });
t('score can go above the total', sc.s === 12.5 && sc.t === 10 && sc.bonus === 2.5, J(sc));
sc = L.score(QS, { w: true }, {});
t('a wrong written question with no mark = 0', sc.s === 6 && sc.bonus === 0, J(sc));

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
