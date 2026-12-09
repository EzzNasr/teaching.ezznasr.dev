#!/usr/bin/env node
// Clean web addresses (no ".html") must not change any lesson key.
// Results, grants, locks, watch progress, written answers and attachments are stored under a key the page
// scripts read from location.pathname. Here the real functions are pulled out of the real files and run
// against every way a page can be opened: ".../quiz.html", ".../quiz", ".../index.html", ".../", and the
// address after the live site's script has hidden ".html". Each must give exactly the key of today.
// Also: the SEO build writes clean links and canonicals and the address-bar script; staff-guard and the
// business menu read clean addresses as the same page.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const site = path.resolve(__dirname, '..', '..', '..');
let fails = 0, passes = 0;
function check(name, ok, info) { if (ok) passes++; else { fails++; console.log('FAIL ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : '')); } }

// Pull "function NAME(...) { ... }" out of a source file (brace matching, strings/regex are simple here).
function extract(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing function ' + name);
  let j = src.indexOf('{', i), depth = 0;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  throw new Error('unbalanced ' + name);
}
function runner(file, name, ret) {
  const code = extract(fs.readFileSync(path.join(site, file), 'utf8'), name);
  return function (pathname) {
    const ctx = { location: { pathname: pathname, search: '', hash: '' }, out: null };
    vm.runInNewContext(code + '\nout = ' + (ret || name + '()') + ';', ctx);
    return ctx.out;
  };
}

// What the live site's head script turns an address into (copied from seo_build.CLEAN_URL_JS).
const cleaned = p => p.replace(/\/index\.html$/, '/').replace(/\.html$/, '');

const L1 = '/programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works';
const L2 = '/science/preparatory/grade-3-preparatory/chapter-1-lesson-1';
const L3 = '/programming/baccalaureate/grade-2-secondary/chapter-1-general-exam';
for (const L of [L1, L2, L3]) check('real lesson folder exists ' + L, fs.existsSync(path.join(site, L, 'index.html')));

const files = ['assets', 'tools/quiz-maker-v2/assets_templates'];
for (const dir of files) {
  const quizKey = runner(dir + '/quiz.js', 'fullLessonPath');
  const assignKey = runner(dir + '/assign.js', 'lessonPathFromUrl');
  const attachKey = runner(dir + '/attachments.js', 'lessonKey');
  const videoFile = fs.existsSync(path.join(site, dir, 'video.js')) ? dir + '/video.js' : null;
  const slot = videoFile && runner(videoFile, 'slotInfo', 'slotInfo({getAttribute:function(){return null;}})');
  for (const L of [L1, L2, L3]) {
    const key = L.slice(1);
    // today's addresses -> key; clean addresses -> the same key
    const pages = {
      quiz: [L + '/quiz.html', L + '/quiz', cleaned(L + '/quiz.html')],
      assignment: [L + '/assignment.html', L + '/assignment', cleaned(L + '/assignment.html')],
      lesson: [L + '/', L + '/index.html', cleaned(L + '/index.html')],
    };
    for (const kind of Object.keys(pages)) {
      for (const p of pages[kind]) {
        if (kind === 'quiz') check(dir + ' quiz.js key ' + p, quizKey(p) === key, quizKey(p));
        if (kind === 'assignment') check(dir + ' assign.js key ' + p, assignKey(p) === key, assignKey(p));
        check(dir + ' attachments.js key ' + p, attachKey(p) === key, attachKey(p));
        if (kind !== 'lesson') check(dir + ' quiz.js key (any page) ' + p, quizKey(p) === key, quizKey(p));
        if (slot) { const s = slot(p); check(dir + ' video slot ' + p, s.lesson === key && s.kind === kind, s); }
      }
    }
  }
}

// video.js "watched" tick key: lesson pages are folders, unchanged by clean addresses.
{
  const code = extract(fs.readFileSync(path.join(site, 'assets/video.js'), 'utf8'), 'markLessonWatched');
  const watchedKey = p => { const store = {}; const ctx = { location: { pathname: p }, WATCHED_KEY: 'w',
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, JSON };
    vm.runInNewContext(code + '\nmarkLessonWatched();', ctx); return Object.keys(JSON.parse(store.w || '{}'))[0]; };
  check('watched key /x/lesson/ == /x/lesson/index.html', watchedKey(L1 + '/') === L1 + '/' && watchedKey(L1 + '/index.html') === L1 + '/' && watchedKey(cleaned(L1 + '/index.html')) === L1 + '/');
}

// staff-guard page name: "revenue.html", "revenue" and "revenue/" are the same page.
{
  const pn = runner('assets/staff-guard.js', 'pageName');
  for (const p of ['/dashboard/revenue.html', '/dashboard/revenue']) check('staff-guard pageName ' + p, pn(p) === 'revenue', pn(p));
  const src = fs.readFileSync(path.join(site, 'assets/staff-guard.js'), 'utf8');
  const re = /var m = (\/\^.*?\/)\.exec\(/s.exec(src);
  check('staff-guard link regex found', !!re);
  if (re) {
    const rx = vm.runInNewContext(re[1]);
    for (const h of ['revenue.html', 'revenue', './revenue', '/dashboard/revenue.html', 'revenue#x', 'revenue.html?a=1'])
      check('staff-guard link regex reads ' + h, (rx.exec(h) || [])[1] === 'revenue', rx.exec(h));
  }
}

// business menu: the clean address marks the same link as the current page.
{
  const src = fs.readFileSync(path.join(site, 'assets/biz-nav.js'), 'utf8');
  check('biz-nav maps the clean address to page.html', /if \(page && !\/\\\.\/\.test\(page\)\) page \+= "\.html";/.test(src));
}

// The SEO build output: clean links, canonical, address-bar script on the live host only; old pages still exist.
{
  const quiz = fs.readFileSync(path.join(site, L1.slice(1), 'quiz.html'), 'utf8');
  const lesson = fs.readFileSync(path.join(site, L1.slice(1), 'index.html'), 'utf8');
  const master = fs.readFileSync(path.join(site, 'dashboard/master.html'), 'utf8');
  check('quiz canonical has no .html', quiz.includes('<link rel="canonical" href="https://teaching.ezznasr.dev' + L1 + '/quiz">'));
  check('lesson canonical is the folder', lesson.includes('<link rel="canonical" href="https://teaching.ezznasr.dev' + L1 + '/">'));
  check('address-bar script only on the live host', quiz.includes('if(location.hostname!=="teaching.ezznasr.dev")return;') && quiz.includes('history.replaceState'));
  check('internal links are clean', !/href="(?!https?:|\/\/)[^"#?]*[^\/"]\.html["#?]/.test(master.replace(/href="index\.html/g, '')), (master.match(/href="[^"]*\.html[^"]*"/g) || []).slice(0, 5));
  check('menu link written clean', master.includes('href="access"'));
  const sm = fs.readFileSync(path.join(site, 'sitemap.xml'), 'utf8');
  check('sitemap has no .html', !/\.html</.test(sm));
  check('robots still points at the sitemap', /Sitemap: https:\/\/teaching\.ezznasr\.dev\/sitemap\.xml/.test(fs.readFileSync(path.join(site, 'robots.txt'), 'utf8')));
  for (const f of ['quiz.html', 'assignment.html', 'index.html']) check('old file still served: ' + f, fs.existsSync(path.join(site, L1.slice(1), f)));
}

// the copies stay identical
for (const f of ['quiz.js', 'assign.js']) check('assets/' + f + ' == template', fs.readFileSync(path.join(site, 'assets', f), 'utf8') === fs.readFileSync(path.join(site, 'tools/quiz-maker-v2/assets_templates', f), 'utf8'));

console.log((fails ? 'FAILED' : 'OK') + ': ' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
