// R-YEARS-1: what a student can sign up as, and which grade tabs a dashboard shows.
//   node tests/test_student_years.js apps_script/Code.gs
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { load } = require('./harness');
const SITE = path.join(__dirname, '..', '..', '..');
const read = rel => fs.readFileSync(path.join(SITE, rel), 'utf8');
let pass = 0, fail = 0;
const eq = (n, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(a))); };
const YEARS = ['Prep 3', 'Senior 1', 'Senior 2', 'Senior 3', 'Engineering Student', 'Other'];

const win = {};
vm.runInNewContext(read('assets/grades.js'), { window: win });
const G = win.Grades, own = x => JSON.parse(JSON.stringify(x));

// ---- one list, in both places -------------------------------------------------------------------
eq('grades.js offers the six choices', own(G.SIGNUP), YEARS);
for (const f of ['assets/auth.js', 'tools/quiz-maker-v2/assets_templates/auth.js']) {
  const m = /var STUDENT_YEARS = (\[[^\]]+\]);/.exec(read(f));
  eq(f + ': the same six choices', m && JSON.parse(m[1]), YEARS);
  eq(f + ': all three forms use the list', (read(f).match(/\]\.concat\(yearOptions\(/g) || []).length, 3);
}

// ---- the server stores every choice as it is, and the grading filter finds it ---------------------
const env = load(process.argv[2]);
const H = s => crypto.createHash('sha256').update(s).digest('hex');
YEARS.forEach((y, i) => {
  const phone = '0101234567' + i;
  eq('phone ' + i + ' has no account yet', env.post({ action: 'check_student', phone }).known, false);
  const r = env.post({ action: 'register_student', phone, password_hash: H('pw' + i), display_name: 'S' + i, year: y, parent_phone: '01198765432' });
  const l = env.post({ action: 'login_student', phone, password_hash: H('pw' + i) });
  eq('sign up as ' + y + ': stored and returned at sign-in', [r.ok, r.year, l.year], [true, y, y]);
  eq('phone ' + i + ' has one after sign-up', env.post({ action: 'check_student', phone }).known, true);
  const u = env.post({ action: 'update_profile', student_id: l.student_id, session_token: l.session_token, year: YEARS[(i + 1) % 6], parent_phone: '01198765432' });
  eq('the profile form can save ' + YEARS[(i + 1) % 6], [u.ok, u.year], [true, YEARS[(i + 1) % 6]]);
});

// ---- a lesson's grade comes from its folder ---------------------------------------------------------
eq('folders', ['science/preparatory/grade-3-preparatory/x', 'science/secondary/grade-1-secondary', 'programming/baccalaureate/grade-2-secondary#ch3', 'programming/other/functions', ''].map(G.ofPath),
  ['Prep 3', 'Senior 1', 'Senior 2', '', '']);
eq('order', own(G.sort(['Zed', 'Other', 'Senior 2', 'Engineering Student', 'Prep 3', 'Senior 1', 'Senior 2', ''])), ['Prep 3', 'Senior 1', 'Senior 2', 'Engineering Student', 'Other', 'Zed']);

// ---- tabs follow the content (the real lesson list of the site) ---------------------------------------
const paths = Object.keys(JSON.parse(read('assets/lesson-titles.json')));
const grades = sub => [...new Set(paths.filter(p => p.startsWith(sub + '/')).map(G.ofPath).filter(Boolean))];
eq('science teacher: Prep 3 and Senior 1 only, whatever his students signed up as', own(G.tabs(paths, ['science'], ['Senior 2', 'Other'])), ['Prep 3', 'Senior 1']);
eq('programming teacher: the programming grades', own(G.tabs(paths, ['programming'], ['Prep 3'])), own(G.sort(grades('programming'))));
eq('two subjects: both', own(G.tabs(paths, ['science', 'programming'])), own(G.sort(grades('science').concat(grades('programming')))));
eq('a subject with no grade folders: no grade tabs', own(G.tabs(paths, ['english'], ['Senior 1'])), []);
for (const scope of [['*'], [], undefined]) eq('owner side ' + JSON.stringify(scope) + ': content and students', own(G.tabs(['science/secondary/grade-1-secondary/x'], scope, ['Other', 'Senior 3'])), ['Senior 1', 'Senior 3', 'Other']);
eq('the lesson list did not load: the students\' years', own(G.tabs([], ['science'], ['Senior 1'])), ['Senior 1']);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
