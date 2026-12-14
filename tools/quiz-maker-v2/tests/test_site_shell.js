// site-shell.js: the one dashboard menu. Checks:
//  - every staff page in dashboard/ loads site-shell.js and is in its PAGES list (no page left out of the menu)
//  - no page still loads the old biz-nav.js sidebar
//  - each page's roles in site-shell.js equal staff-guard.js PAGES (the menu never shows a page the guard refuses)
//  - every menu link points at a file that exists
// Run: node tools/quiz-maker-v2/tests/test_site_shell.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const site = path.resolve(__dirname, '../../..');
let pass = 0, fail = 0;
function check(name, ok, extra) { if (ok) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } }

function load(file, globalName) {
  const ctx = { window: {}, document: { readyState: 'loading', addEventListener() {}, documentElement: {}, body: null }, localStorage: { getItem() { return null; } },
    location: { pathname: '/', search: '' }, MutationObserver: function () { this.observe = function () {}; }, setTimeout() {}, setInterval() {}, clearInterval() {}, console };
  ctx.window.addEventListener = function () {};
  ctx.addEventListener = function () {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(site, file), 'utf8'), ctx);
  return ctx.window[globalName];
}

const Shell = load('assets/site-shell.js', 'SiteShell');
const Guard = load('assets/staff-guard.js', 'StaffGuard');
check('site-shell exposes PAGES', Shell && Array.isArray(Shell.PAGES) && Shell.PAGES.length > 10);
check('staff-guard exposes PAGES', Guard && Guard.PAGES && Object.keys(Guard.PAGES).length > 10);

const NOT_STAFF = ['student'];   // the student's own dashboard has no staff menu
const pages = fs.readdirSync(path.join(site, 'dashboard')).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5)).filter(p => NOT_STAFF.indexOf(p) === -1);
const byName = {}; Shell.PAGES.forEach(p => { byName[p.page || p.p] = byName[p.page || p.p] || p; });

pages.forEach(p => {
  const html = fs.readFileSync(path.join(site, 'dashboard', p + '.html'), 'utf8');
  check(p + ' loads site-shell.js', /<script src="\/assets\/site-shell\.js[^"]*" defer><\/script>/.test(html));
  check(p + ' no longer loads biz-nav.js', !/<script[^>]+biz-nav\.js/.test(html));
  check(p + ' is in the menu list', !!byName[p]);
});

const norm = l => (l.noExpand ? 'x:' : '') + l.slice().sort().join(',');
Shell.PAGES.filter(p => !p.ext).forEach(p => {
  const name = p.page || p.p, g = Guard.PAGES[name];
  check(p.p + ' roles match staff-guard.js', !!g && norm(g) === norm(p.roles), g ? norm(g) + ' vs ' + norm(p.roles) : 'missing in staff-guard');
  check(p.p + ' file exists', fs.existsSync(path.join(site, 'dashboard', name + '.html')));
});
Shell.PAGES.filter(p => p.ext).forEach(p => check(p.p + ' link target exists', fs.existsSync(path.join(site, p.href.replace(/^\//, ''), 'index.html'))));
Object.keys(Guard.PAGES).forEach(k => check('staff-guard page ' + k + ' is in the menu list', !!byName[k]));

['ar', 'en', 'ic', 's'].forEach(k => check('every page has ' + k, Shell.PAGES.every(p => typeof p[k] === 'string')));
const secs = Shell.SECTIONS.map(s => s.id).concat(['']);
check('every page is in a known section', Shell.PAGES.every(p => secs.indexOf(p.s) !== -1));
check('every role has a home page', ['admin', 'teacher', 'assistant', 'sassistant'].every(r => Shell.PAGES.some(p => p.home && p.home.indexOf(r) !== -1)));
['admin', 'teacher', 'assistant', 'sassistant'].forEach(r => {
  const h = Shell.PAGES.filter(p => p.home && p.home.indexOf(r) !== -1)[0];
  check(r + ' home matches staff-guard HOMES', h && Guard.HOMES[r] === h.p + '.html', h && h.p);
});

console.log(`site-shell: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
