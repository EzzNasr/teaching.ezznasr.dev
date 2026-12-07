// Main dashboard: the owner's students apart from each teacher's, by subject. node tests/test_dashboard_teacher_split.js
// Backend: p4_attribution_ (Code.gs) says per student which subjects they have and which teachers have them; the owner
// ("owner") has the subjects no teacher covers (admin rows skipped) plus anyone who is nobody else's. Only the owner's
// admin_get_all carries it. Page: dashboard/master.html's teacher switch keeps one teacher's students and only rows
// from that teacher's subjects, so a Senior 1 programming student is never counted under Mr. Adam (science) or back.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'apps_script', 'Code.gs'), 'utf8');
const page = fs.readFileSync(path.join(root, '..', '..', 'dashboard', 'master.html'), 'utf8');
const pickFrom = (text, n) => { const i = text.indexOf('function ' + n + '('); if (i < 0) throw new Error('missing ' + n); let d = 0, j = text.indexOf('{', i);
  for (; j < text.length; j++) { if (text[j] === '{') d++; else if (text[j] === '}' && --d === 0) break; } return text.slice(i, j + 1); };
const pick = n => pickFrom(src, n);
const line = (text, n) => { const m = new RegExp('^\\s*var ' + n + ' = .*$', 'm').exec(text); if (!m) throw new Error('missing var ' + n); return m[0]; };
let pass = 0, fail = 0; const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };

// ---- backend ---------------------------------------------------------------------------------
const OWNER = '01000000001', ADAM = '01000000002';
const STUDENTS = [['phone', 'role', 'teacher_scope', 'is_admin', 'display_name'],
  [OWNER, 'teacher', 'programming', 'TRUE', 'Ezz'],          // admin: never a "teacher" here
  [ADAM, 'teacher', 'Science', '', 'Mr. Adam'],
  ['01111111111', 'student', '', '', 'Prog S1'],              // programming Senior 1 only -> owner
  ['01222222222', 'student', '', '', 'Sci only'],             // science only -> Adam
  ['01333333333', 'student', '', '', 'Both'],                 // programming + science -> both
  ['01444444444', 'student', '', '', 'New'],                  // nothing yet -> owner
  ['01555555555', 'student', '', '', 'Adam group']];          // only in Mr. Adam's group -> Adam
const SHEETS = {
  Entitlements: [{ phone: '01222222222', scope: 'science/grade-1-secondary/chapter-1' }],
  QuizAccess: [{ phone: '01333333333', lesson: 'science/grade-1-secondary/atoms' }],
  QuizResults: [{ student_id: '1111111111', lesson: 'programming/baccalaureate/grade-1-secondary/loops' },   // leading 0 lost in the Sheet
                { student_id: '01333333333', lesson: 'programming/baccalaureate/grade-1-secondary/loops' },
                { student_id: '01444444444', lesson: 'old-lesson-no-subject' }],
  Submissions: [],
  Payments: [{ phone: '01222222222', scope: 'science/grade-1-secondary/chapter-2' }],
  Groups: [{ group: 'Adam Sci 1', phone: '01555555555' }, { group: 'Senior 1 Prog', phone: '01111111111' }],
  GroupOwners: [{ group: 'Adam Sci 1', owner_id: ADAM }],   // "Senior 1 Prog" has no owner row = the owner's
};
const bctx = vm.createContext({ console, ROWS: STUDENTS, SHEETS, JSON, String, Object, Array, Number, Math });
vm.runInContext([
  line(src, 'P4_SUBJECTS'),
  'function p4_readStudents_(){ var c = {}; ROWS[0].forEach(function(h, k){ c[h] = k + 1; }); return { values: ROWS, c: c }; }',
  'function _ss(){ return {}; } function _dataSs(){ return {}; }',
  'function p4_rows_(ss, name){ return SHEETS[name] || []; }',
  'function _normalizePhone(p){ return String(p == null ? "" : p).replace(/\\D/g, ""); }',
  'function _canonicalPhone(p){ return _normalizePhone(p); }',
  'function _groupKey(g){ return String(g == null ? "" : g).trim().toLowerCase(); }',
  ['p4_subjectOf', 'p4_parseScope_', 'p4_cell_', 'p4_roleOf_', 'p4_scopeOf_', 'p4_idOf_', 'p4_idKey_', '_isTruthyFlag', '_phoneKey',
   'p4_attribution_', '_adminAttributionForOwner_'].map(pick).join('\n'),
].join('\n'), bctx);

const A = bctx.p4_attribution_();
const who = p => (A.students[p.slice(-10)] || {}).teachers || [];
const subs = p => (A.students[p.slice(-10)] || {}).subjects || [];
t('teachers: you first, then Mr. Adam; the admin row is not a teacher', JSON.stringify(A.teachers.map(x => x.key)) === JSON.stringify(['owner', '1000000002']), A.teachers);
t('your subjects are the ones no teacher covers (science is Mr. Adam\'s)', JSON.stringify(A.teachers[0].subjects) === '["programming","english","math"]', A.teachers[0]);
t('Mr. Adam: name and science', A.teachers[1].name === 'Mr. Adam' && JSON.stringify(A.teachers[1].subjects) === '["science"]', A.teachers[1]);
t('Senior 1 programming student is yours only (leading 0 lost in the Sheet still matches)', JSON.stringify(who('01111111111')) === '["owner"]' && JSON.stringify(subs('01111111111')) === '["programming"]', A.students['1111111111']);
t('science-only student is Mr. Adam\'s only', JSON.stringify(who('01222222222')) === '["1000000002"]' && JSON.stringify(subs('01222222222')) === '["science"]', A.students['1222222222']);
t('programming + science student is in both, with both subjects', JSON.stringify(who('01333333333')) === '["owner","1000000002"]' && JSON.stringify(subs('01333333333')) === '["programming","science"]', A.students['1333333333']);
t('student with nothing yet (or only an unknown lesson) is yours, no subject', JSON.stringify(who('01444444444')) === '["owner"]' && subs('01444444444').length === 0, A.students['1444444444']);
t('member of Mr. Adam\'s group only is his', JSON.stringify(who('01555555555')) === '["1000000002"]', A.students['1555555555']);
t('a group with no owner row does not give a student to Mr. Adam', who('01111111111').indexOf('1000000002') === -1);
t('staff rows are listed too (Mr. Adam has no subject of his own: yours by default)', JSON.stringify(who(ADAM)) === '["owner"]');

// only the owner's admin_get_all gets it
bctx.p4_ctxFor_ = () => ({ kind: 'owner' });
t('owner gets the attribution', !!bctx._adminAttributionForOwner_({}) && !!bctx._adminAttributionForOwner_({}).students);
bctx.p4_ctxFor_ = () => ({ kind: 'teacher', subjects: ['science'], principal: ADAM });
t('a teacher never gets it', bctx._adminAttributionForOwner_({}) === undefined);
bctx.p4_ctxFor_ = () => { throw new Error('x'); };
t('an error leaves it out (page as before)', bctx._adminAttributionForOwner_({}) === undefined);
t('handleAdminGetAll returns it', /attribution: _adminAttributionForOwner_\(payload\)/.test(pickFrom(src, 'handleAdminGetAll')));

// ---- page ------------------------------------------------------------------------------------
const pctx = vm.createContext({ JSON, String, Object, Array });
vm.runInContext([
  'function normalizePhone(s){ return String(s == null ? "" : s).replace(/\\D/g, ""); }',
  pickFrom(page, 'phoneKey'), line(page, 'TS_SUBJECTS'),
  ['tsSubjectOf', 'tsRowSubject', 'tsTeacher', 'tsStudentInfo', 'tsRowIn', 'tsStudentIn', 'tsStudentHasSubject', 'tsLabel', 'tsTeacherNames', 'tsApply'].map(n => pickFrom(page, n)).join('\n'),
].join('\n'), pctx);
const quiz = [
  { student_id: '01111111111', subject: 'programming', lesson: 'programming/baccalaureate/grade-1-secondary/loops' },
  { student_id: '01333333333', subject: 'programming', lesson: 'programming/baccalaureate/grade-1-secondary/loops' },
  { student_id: '01333333333', subject: '', lesson: 'science/grade-1-secondary/atoms' },
  { student_id: '01222222222', subject: 'science', lesson: 'atoms' },          // bare slug: the subject column decides
  { student_id: '01444444444', subject: '', lesson: 'old-lesson-no-subject' },  // unknown: yours
];
const state = { attribution: A, teacher: 'owner', allStudents: STUDENTS.slice(1).map(r => ({ phone: r[0], display_name: r[4] })),
  allQuiz: quiz, allSubs: [{ student_id: '01222222222', lesson: 'science/grade-1-secondary/hw1' }],
  allCatalog: [{ subject: 'programming', lesson: 'loops', year: 'Senior 1' }, { subject: 'science', lesson: 'atoms', year: '' }] };
const names = list => list.map(s => s.display_name).sort().join(',');
pctx.tsApply(state);
t('My students: your Senior 1 programming students, the shared one, the new one; none of Mr. Adam\'s only', names(state.students) === 'Both,Ezz,Mr. Adam,New,Prog S1', names(state.students));
t('My students: programming rows and the unknown-subject row; no science rows', state.quizRows.length === 3 && state.quizRows.every(r => pctx.tsRowSubject(r) !== 'science') && state.subRows.length === 0, state.quizRows);
t('My students: only the programming assignment in the catalog', state.catalog.length === 1 && state.catalog[0].subject === 'programming');
state.teacher = '1000000002'; pctx.tsApply(state);
t('Mr. Adam: his science students (and the shared one), not your Senior 1 programming student', names(state.students) === 'Adam group,Both,Sci only', names(state.students));
t('Mr. Adam: science rows only (lesson path or subject column), never programming', state.quizRows.length === 2 && state.quizRows.every(r => pctx.tsRowSubject(r) === 'science') && state.subRows.length === 1, state.quizRows);
state.teacher = ''; pctx.tsApply(state);
t('Everyone: all students and rows', state.students.length === 7 && state.quizRows.length === 5 && state.catalog.length === 2);
t('subject filter: Both has programming and science; New has none', pctx.tsStudentHasSubject(A, { phone: '01333333333' }, 'science') && pctx.tsStudentHasSubject(A, { phone: '01333333333' }, 'programming') && !pctx.tsStudentHasSubject(A, { phone: '01444444444' }, 'programming'));
t('who badge names both teachers for the shared student', JSON.stringify(pctx.tsTeacherNames(A, { phone: '01333333333' })) === '["You","Mr. Adam"]');
t('no attribution (a teacher\'s own login): nothing filtered', (() => { const s2 = Object.assign({}, state, { attribution: null, teacher: 'owner' }); pctx.tsApply(s2); return s2.students.length === 7 && s2.quizRows.length === 5; })());
t('page: owner starts on "My students" when there is another teacher', /STATE\.teacher = \(STATE\.attribution && STATE\.attribution\.teachers\.length > 1\) \? "owner" : ""/.test(page));
t('page: the teacher switch is drawn above the year tabs', /renderTeacherBar\(rerenderAll\)[\s\S]{0,120}renderYearTabs\(rerenderAll\)/.test(page));
t('page: the subject narrows the roster too', /tsStudentHasSubject\(STATE\.attribution, s, STATE\.filterSubject\)/.test(pickFrom(page, 'studentInScope')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
