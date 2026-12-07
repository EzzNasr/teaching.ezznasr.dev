// Teachers' lessons start LOCKED. node tests/test_teacher_lesson_lock.js
// 2026-12-07: Mr. Adam's science lessons had no Lessons row, so they were open (no row = open). Now a lesson in a
// subject a teacher teaches (Students.teacher_scope) is locked until it is explicitly opened; an explicit row wins;
// owner-only subjects keep "no row = open".
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const pick = n => { const i = src.indexOf('function ' + n + '('); if (i < 0) throw new Error('missing ' + n); let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };
const line = n => { const m = new RegExp('^var ' + n + ' = .*$', 'm').exec(src); if (!m) throw new Error('missing var ' + n); return m[0]; };

const STUDENTS = [['phone', 'role', 'teacher_scope', 'is_admin'], ['01000000001', 'teacher', 'programming', 'TRUE'], ['01000000002', 'teacher', 'science', '']];
function build(lessonRows, students, noSheet) {
  const ctx = vm.createContext({ ROWS: students || STUDENTS, LROWS: lessonRows || [], NOSHEET: !!noSheet, JSON, String, Object, Array });
  vm.runInContext([
    line('P4_SUBJECTS'),
    'function p4_readStudents_(){ var c = {}; ROWS[0].forEach(function(h, k){ c[h] = k + 1; }); return { values: ROWS, c: c }; }',
    'var _c = {}; var CacheService = { getScriptCache: function(){ return { get: function(k){ return k in _c ? _c[k] : null; }, put: function(k, v){ _c[k] = v; } }; } };',
    'function _ss(){ return { getSheetByName: function(){ return NOSHEET ? null : {}; } }; }',
    'function _lessonPath(x){ var s = String(x || ""); while (s.slice(-1) === "/") s = s.slice(0, -1); return s; }',
    'function _findLessonRow(sh, lesson){ for (var i = 0; i < LROWS.length; i++) if (LROWS[i][0] === lesson) return { locked: LROWS[i][1] }; return null; }',
    ['p4_subjectOf', 'p4_parseScope_', 'p4_cell_', 'p4_roleOf_', 'p4_scopeOf_', '_isTruthyFlag', '_tgTeacherSubjects_', '_teacherLessonDefaultLocked_', '_lessonLockedNow', '_withTeacherDefaultLocks_'].map(pick).join('\n'),
  ].join('\n'), ctx);
  return ctx;
}
let pass = 0, fail = 0; const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };
const SCI = 'science/preparatory/grade-3-preparatory/chapter-1-lesson-1', PROG = 'programming/baccalaureate/grade-1-secondary/loops';

t('Mr. Adam\'s science lesson with no row is LOCKED', build().  _lessonLockedNow(SCI) === true);
t('science ko-exams page with no row is LOCKED', build()._lessonLockedNow('science/secondary/grade-1-secondary/ko-exams') === true);
t('owner\'s programming lesson with no row stays open (unchanged)', build()._lessonLockedNow(PROG) === false);
t('owner\'s math lesson with no row stays open', build()._lessonLockedNow('math/sat/lesson-1') === false);
t('explicitly opened science lesson stays open (owner\'s choice wins)', build([[SCI, false]])._lessonLockedNow(SCI) === false);
t('explicitly locked programming lesson is locked', build([[PROG, true]])._lessonLockedNow(PROG) === true);
t('no Lessons tab at all: science still locked', build([], null, true)._lessonLockedNow(SCI) === true);
t('no Lessons tab at all: programming still open', build([], null, true)._lessonLockedNow(PROG) === false);
t('if no teacher teaches science any more, it falls back to open', build([], [STUDENTS[0], STUDENTS[1]])._lessonLockedNow(SCI) === false);
t('unknown / bare key with no row stays open', build()._lessonLockedNow('some-slug') === false);

// R-LOCK-TEACHER-2: the access.html listing shows no-row science lessons as locked (default_locked), not "no lock yet".
{
  const KO = 'science/secondary/grade-1-secondary/ko-exams', SCI2 = 'science/preparatory/grade-3-preparatory/chapter-1-lesson-2';
  const all = [{ lesson: SCI }, { lesson: SCI2 }, { lesson: KO + '/' }, { lesson: PROG }];
  const out = build()._withTeacherDefaultLocks_([{ lesson: SCI2, locked: false, updated_at: 'x' }], all);
  const by = {}; out.forEach(r => { by[r.lesson.endsWith('/') ? r.lesson.slice(0, -1) : r.lesson] = r; });
  t('dashboard: no-row science lesson listed locked by default', by[SCI] && by[SCI].locked === true && by[SCI].default_locked === true, by[SCI]);
  t('dashboard: ko-exams listed locked by default', by[KO] && by[KO].locked === true && by[KO].default_locked === true, by[KO]);
  t('dashboard: explicit open row kept as is, not duplicated', by[SCI2].locked === false && out.filter(r => r.lesson === SCI2).length === 1, out);
  t('dashboard: owner programming lesson gets no default row', !by[PROG], by[PROG]);
  t('dashboard: no teacher teaches science -> no default rows', build([], [STUDENTS[0]])._withTeacherDefaultLocks_([], all).length === 0);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
