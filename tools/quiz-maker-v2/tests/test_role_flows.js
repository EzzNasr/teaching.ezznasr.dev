// Role flows (2026-12): each role starts on its own page and sees only links it may open.
//   every staff role -> «شغل النهارده» (staff.html, Dec 2026) · a student stays.
//   A page a role may not open sends it to its own start page (not to student.html).
//   «المطلوبات» is the owner's team only for now (per-teacher requirements are a later revamp).
// Convenience only: the server re-checks every call (p4_gate). Usage: node tests/test_role_flows.js
const fs = require('fs'), path = require('path');
const { makeDom, wireScripts, settle, SITE } = require('./test_p4_s7_fakedom');
let pass = 0, fail = 0;
const t = (n, c, x) => { (c ? pass++ : fail++); console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + (x || ''))); };
const { pageSource } = require('./page_source');
const read = rel => (/^dashboard\/.*\.html$/.test(rel) ? pageSource(rel) : fs.readFileSync(path.join(SITE, rel), 'utf8'));   // a page comes with its own files

const WHO = {
  owner: { kind: 'owner', role: 'admin', scope: ['*'] },
  teacher: { kind: 'teacher', role: 'teacher', scope: ['science'] },
  sassistant: { kind: 'assistant', role: 'assistant', scope: ['science'], principal_name: 'Adam' },
  assistant: { kind: 'assistant', role: 'assistant', scope: [] },
  student: { kind: 'student', role: 'student', scope: [] }
};
const KEY = { owner: 'admin', teacher: 'teacher', sassistant: 'sassistant', assistant: 'assistant', student: 'student' };
const HOME = { owner: 'staff.html', teacher: 'staff.html', sassistant: 'staff.html', assistant: 'staff.html', student: 'student.html' };   // Dec 2026: every staff role starts on «شغل النهارده»

async function idle(calls) {
  let last = -1, stable = 0;
  for (let i = 0; i < 200 && stable < 5; i++) { await settle(1); if (calls.length === last) stable++; else { stable = 0; last = calls.length; } }
  await settle(6);
}

// Load a dashboard page with its scripts against a stubbed backend that answers "who am I" as `who`.
async function runPage(file, who, o) {
  o = o || {};
  const html = read('dashboard/' + file);
  const dom = makeDom({ path: '/dashboard/' + file, search: o.search || '' });
  dom.loadHtml(html);
  const calls = [];
  const session = Object.assign({ student_id: '01000000009', student_name: 'Test Person', session_token: o.token || 'tok', role: 'student', is_admin: who === 'owner' }, o.session || {});
  if (o.store) Object.keys(o.store).forEach(k => dom.window.localStorage.setItem(k, o.store[k]));
  dom.window.localStorage.setItem('teaching_session', JSON.stringify(session));
  const answer = p => {
    if (p.action === 'p4_session_scope') return Object.assign({ ok: true }, WHO[who]);
    if (p.action === 'p3_session_role') return { ok: true, role: WHO[who].role };
    return { ok: true };
  };
  const authStub = d => {
    d.window.AuthEngine = {
      mount(sel, cb) { setTimeout(() => cb(session), 0); }, getSession: () => session, clearSession() {},
      adminCall: (s, p) => { calls.push(p.action); return Promise.resolve(answer(p)); },
      getMyResults: () => new Promise(() => {})   // the student dashboard stays "loading": not under test here
    };
  };
  wireScripts(dom, { '/assets/auth.js': authStub });
  (html.match(/<script src="\/assets\/[^"]+"/g) || []).forEach(tag => {
    const src = /"([^"]+)"/.exec(tag)[1].split("?")[0];   // ignore the ?v= cache stamp
    if (/auth\.js$/.test(src)) authStub(dom);
    else if (/theme\.js$|brand\.js$/.test(src)) return;
    else if (fs.existsSync(path.join(SITE, src.slice(1)))) dom.loadAsset(src.slice(1));
  });
  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(m => m[1]).filter(s => !/theme-toggle-icon/.test(s));
  if (!scripts.some(s => /window\.PageLang =/.test(s))) dom.window.PageLang = { on() {}, apply() {}, get: () => "ar" };   // its script also draws the theme button (not under test)
  let err = null;
  try { scripts.forEach(s => dom.run(s, file)); dom.fireDomReady(); } catch (e) { err = e; }
  await idle(calls);
  return { dom, calls, err, hrefs: dom.calls.hrefs, doc: dom.document, win: dom.window };
}

const visibleLinks = doc => doc.querySelectorAll('a[href]').filter(a => !(a.style && a.style.display === 'none') && !a.hasAttribute('data-staff-hidden'));
const pageOf = href => { const m = /^(?:\.\/|\/dashboard\/)?([a-z-]+)(?:\.html)?(?:[?#].*)?$/.exec(href || ''); return m ? m[1] : null; };   // clean links too

(async () => {
  // ---- the guard sends a role to its own start page --------------------------------------------------------------
  for (const [who, page] of [['teacher', 'team'], ['sassistant', 'requirements'], ['assistant', 'master'], ['student', 'grading'], ['teacher', 'requirements']]) {
    const dom = makeDom({ path: '/dashboard/' + page + '.html' });
    dom.loadAsset('assets/staff-guard.js');
    const session = { student_id: '1', session_token: 'tok', role: 'student', is_admin: false };
    dom.window.AuthEngine = { getSession: () => session, adminCall: (s, p) => Promise.resolve(p.action === 'p3_session_role' ? { ok: true, role: WHO[who].role } : Object.assign({ ok: true }, WHO[who])) };
    const role = await dom.window.StaffGuard.require(null, session);
    t(`guard: ${who} on ${page}.html is sent to ${HOME[who]}`, !role && dom.calls.hrefs.join() === HOME[who], dom.calls.hrefs.join());
  }

  // ---- the staff hub: «المطلوبات» for the owner's team only; «دروسي»/«إيراداتي» for a teacher ---------------------------
  for (const who of ['owner', 'teacher', 'sassistant', 'assistant']) {
    const r = await runPage('staff.html', who);
    const shown = visibleLinks(r.doc).map(a => pageOf(a.getAttribute('href'))).filter(Boolean);
    const req = shown.indexOf('requirements') >= 0;
    t(`staff hub / ${who}: «المطلوبات» ${who === 'owner' || who === 'assistant' ? 'shown' : 'hidden'}`, !r.err && req === (who === 'owner' || who === 'assistant'), (r.err && r.err.message) || shown.join());
    t(`staff hub / ${who}: «دروسي», «إيراداتي» and «فريقي» only for a teacher`, (shown.indexOf('my-lessons') >= 0 && shown.indexOf('my-revenue') >= 0 && shown.indexOf('my-team') >= 0) === (who === 'teacher'), shown.join());
    t(`staff hub / ${who}: follow-up and grading cards`, shown.indexOf('followup') >= 0 && shown.indexOf('grading') >= 0, shown.join());
  }

  // ---- every staff page: no visible link bounces, home links go to the role's start page ------------------------
  const G = (() => { const d = makeDom({ path: '/dashboard/x.html' }); d.loadAsset('assets/staff-guard.js'); return d.window.StaffGuard; })();
  const allowed = (page, who) => G.allows({ role: WHO[who].role, is_admin: who === 'owner', principal_name: WHO[who].principal_name }, G.PAGES[page]);
  const pages = ['master', 'access', 'followup', 'grading', 'student-summary', 'my-lessons', 'my-team', 'my-revenue', 'staff'];
  for (const page of pages) {
    for (const who of ['owner', 'teacher', 'sassistant', 'assistant']) {
      if (!allowed(page, who)) continue;
      const dom = makeDom({ path: '/dashboard/' + page + '.html' });
      dom.loadHtml(read('dashboard/' + page + '.html'));
      dom.loadAsset('assets/staff-guard.js');
      dom.window.StaffGuard.applyVisibility(dom.document, KEY[who]);
      dom.window.StaffGuard.hideBlockedLinks(dom.document, KEY[who]);
      const links = visibleLinks(dom.document);
      const bad = links.map(a => pageOf(a.getAttribute('href'))).filter(p => p && G.PAGES[p] && !allowed(p, who));
      t(`${page}.html / ${who}: every visible staff link opens`, !bad.length, bad.join());
      const homes = dom.document.querySelectorAll('a[data-home]').map(a => a.getAttribute('href'));
      t(`${page}.html / ${who}: home links go to ${HOME[who]}`, homes.every(h => h === HOME[who]), homes.join());
      if (who === 'teacher' && /<nav>/.test(read('dashboard/' + page + '.html'))) {
        const shown = links.map(a => pageOf(a.getAttribute('href')));
        t(`${page}.html / teacher: the menu reaches «دروسي», «فريقي» and «إيراداتي»`, ['my-lessons', 'my-team', 'my-revenue'].every(p => shown.indexOf(p) >= 0), shown.join());
      }
    }
  }

  // ---- sign-in lands each role on its own page (the student page asks the server who this is) --------------------
  for (const who of ['teacher', 'sassistant', 'assistant']) {
    const r = await runPage('student.html', who);
    t(`student page: a ${who} who signs in is sent to ${HOME[who]}`, !r.err && r.hrefs.join() === HOME[who], (r.err && r.err.message) || r.hrefs.join());
  }
  const owner = await runPage('student.html', 'owner');
  t('student page: the owner is sent to staff.html (Today)', owner.hrefs.join() === 'staff.html', owner.hrefs.join());
  const st = await runPage('student.html', 'student');
  t('student page: a student stays, after one role check', !st.err && !st.hrefs.length && st.calls.join() === 'p4_session_scope', (st.err && st.err.message) || st.hrefs.join() + ' / ' + st.calls.join());
  t('student page: the check is remembered for this sign-in', /^tok\|\d+$/.test(st.win.localStorage.getItem('teaching_role_checked') || ''));
  const again = await runPage('student.html', 'student', { store: { teaching_role_checked: 'tok|' + Date.now() } });
  t('student page: no second role check within 6 hours', !again.calls.length, again.calls.join());
  const stale = await runPage('student.html', 'teacher', { store: { teaching_role_checked: 'tok|' + (Date.now() - 7 * 3600 * 1000) } });
  t('student page: after 6 hours it asks again (a student made a teacher is moved on)', stale.hrefs.join() === 'staff.html', stale.hrefs.join());
  const other = await runPage('student.html', 'teacher', { store: { teaching_role_checked: 'old-token|' + Date.now() } });
  t('student page: a new sign-in asks again', other.hrefs.join() === 'staff.html', other.hrefs.join());
  const own = await runPage('student.html', 'teacher', { search: '?view=student' });
  t('student page: ?view=student lets staff open their own student page', !own.hrefs.length && !own.calls.length, own.hrefs.join());
  const cached = await runPage('student.html', 'teacher', { session: { role: 'teacher' } });
  t('student page: a remembered teacher role goes straight to «شغل النهارده» without asking', cached.hrefs.join() === 'staff.html' && !cached.calls.length, cached.hrefs.join() + ' / ' + cached.calls.join());

  // ---- the saved sign-in keeps a teacher's role (it used to fall back to "student") -------------------------------
  for (const f of ['assets/auth.js', 'tools/quiz-maker-v2/assets_templates/auth.js']) {
    t(`${f}: normalizeRole keeps "teacher"`, /role === "assistant" \|\| role === "admin" \|\| role === "teacher" \? role : "student"/.test(read(f)));
    t(`${f}: a teacher on a staff page is not asked for a student's year / parent phone`, /session\.role === "teacher" \|\| session\.role === "admin" \|\| session\.is_admin\)\) return false/.test(read(f)));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
