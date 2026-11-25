// R-SESS-VER: stale stored sessions are dropped with a "sign in again" note; current ones are kept;
// every page loads the shared scripts with a ?v= equal to the site version (cache busting).
// Usage: node tests/test_session_version.js [repo root] [auth.js to test (default: assets/auth.js)]
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const root = path.resolve(process.argv[2] || '../..');
const authPath = process.argv[3] || path.join(root, 'assets/auth.js');
let pass = 0, fail = 0;
const t = (n, c, x) => { (c ? pass++ : fail++); console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + (x || ''))); };
const src = fs.readFileSync(authPath, 'utf8');
const V = Number((src.match(/var SITE_VERSION = (\d+);/) || [])[1]);
const MIN = Number((src.match(/var MIN_SESSION_VERSION = (\d+);/) || [])[1]);
t('auth.js declares SITE_VERSION and MIN_SESSION_VERSION', V > 0 && MIN > 0 && MIN <= V, V + '/' + MIN);

const base = { student_id: '01000000000', student_name: 'Test', session_token: 'tok-1', year: '1', parent_phone: '01100000000', is_admin: false, role: 'student' };
function boot(stored) {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'https://teaching.ezznasr.dev/', runScripts: 'outside-only' });
  if (stored) dom.window.localStorage.setItem('teaching_session', JSON.stringify(stored));
  dom.window.eval(src);
  return dom.window;
}
const note = w => w.document.getElementById('auth-relogin-note');

// 1. Old session, no stamp (saved before the stamp existed): the failure case.
let w = boot(base);
t('unstamped (old) session is not returned', w.AuthEngine.getSession() === null);
t('unstamped session is removed from storage', w.localStorage.getItem('teaching_session') === null);
t('a bilingual "sign in again" note is shown', !!note(w) && /سجّل الدخول/.test(note(w).textContent) && /sign in again/i.test(note(w).textContent));

// 2. Older stamp.
w = boot(Object.assign({}, base, { site_v: MIN - 1 }));
t('session stamped with an older version is not returned', w.AuthEngine.getSession() === null);
t('older-stamp session is removed from storage', w.localStorage.getItem('teaching_session') === null);

// 3. Current session: kept, no note.
w = boot(Object.assign({}, base, { site_v: V }));
const s = w.AuthEngine.getSession();
t('current session is returned', !!s && s.student_id === base.student_id && s.session_token === 'tok-1');
t('current session stays in storage', !!w.localStorage.getItem('teaching_session'));
t('no note for a current session', !note(w));
t('no stored session: no note, no error', !note(boot(null)));

// 4. Server-refused token path: expireSession clears and tells the person.
w = boot(Object.assign({}, base, { site_v: V }));
w.AuthEngine.expireSession();
t('expireSession clears the session and shows the note', w.AuthEngine.getSession() === null && !!note(w));

// 5. Cache busting: every page's shared-script tags carry ?v=<site version>.
const { execSync } = require('child_process');
const files = execSync('git ls-files "*.html" "tools/quiz-maker-v2/modules/*.py"', { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  .filter(f => !/^(attend|contract)\//.test(f));
const re = /src="\/assets\/(auth|quiz|assign|attachments|subscribe)\.js(\?v=\d+)?"/g;
const bad = [];
let tags = 0;
for (const f of files) {
  const txt = fs.readFileSync(path.join(root, f), 'utf8'); let m;
  while ((m = re.exec(txt))) { tags++; if (m[2] !== '?v=' + V) bad.push(f + ' ' + m[0]); }
}
t('found shared-script tags to check', tags > 100, tags);
t('every shared <script src> has ?v=' + V, bad.length === 0, bad.slice(0, 3).join(' | ') + (bad.length > 3 ? ' (+' + (bad.length - 3) + ')' : ''));
for (const f of ['assets/quiz.js', 'assets/assign.js', 'tools/quiz-maker-v2/assets_templates/quiz.js', 'tools/quiz-maker-v2/assets_templates/assign.js']) {
  const txt = fs.readFileSync(path.join(root, f), 'utf8');
  const refs = txt.match(/\/assets\/(capture|upload-guard)\.js\?v=\d+/g) || [];
  t(f + ' lazy-loads capture/upload-guard with ?v=' + V, refs.length >= 1 && refs.every(r => r.endsWith('?v=' + V)), refs.join(','));
}
const tpl = fs.readFileSync(path.join(root, 'tools/quiz-maker-v2/assets_templates/auth.js'), 'utf8');
t('template auth.js has the same version as the published copy', tpl.includes('var SITE_VERSION = ' + V + ';') && tpl.includes('var MIN_SESSION_VERSION = ' + MIN + ';'));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
