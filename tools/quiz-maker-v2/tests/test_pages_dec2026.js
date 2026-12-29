// R-PAGES-1: the Dec 2026 dashboard pages in jsdom (?mock=1): revenue.html reports + platform fee, teacher-stats.html
// expandable tiles and the owner row, my-lessons.html folding with counts and chapter sections.
//   node tests/test_pages_dec2026.js        (run from tools/quiz-maker-v2; needs jsdom)
const fs = require('fs'), path = require('path');
let JSDOM; try { ({ JSDOM } = require('jsdom')); } catch (e) { console.log('SKIP jsdom is not installed (npm i jsdom)'); process.exit(2); }
let fails = 0; const t = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + String(d === undefined ? '' : d).slice(0, 400))); if (!ok) fails++; };
const ROOT = path.join(__dirname, '..', '..', '..'), tick = (ms = 80) => new Promise(r => setTimeout(r, ms));
const RR = fs.readFileSync(path.join(ROOT, 'assets', 'revenue-report.js'), 'utf8');
async function open(page, query, hook) {
  const errors = [];
  const dom = new JSDOM(require('./page_source').pageSource('dashboard/' + page), { url: 'https://t.test/dashboard/' + page + query, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) { w.eval(RR); w.addEventListener('error', e => errors.push(e.message)); if (hook) hook(w); } });
  await tick(150); dom.errors = errors; return dom;
}
const $ = (d, s) => d.window.document.querySelector(s), $$ = (d, s) => [...d.window.document.querySelectorAll(s)];
const click = (d, el) => el.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true }));

(async () => {
  // ---------------------------------------------------------------- revenue.html
  {
    const d = await open('revenue.html', '?mock=1'); const got = {};
    d.window.RevenueReport.download = (name, type, text) => { got.dl = { name, type, text }; };
    d.window.RevenueReport.openPrint = html => { got.print = html; return true; };
    t('revenue page: no script error', d.errors.length === 0, d.errors.join('|'));
    t('reports card is there with the 4 downloads and a fee box', !!$(d, '#rv-reports') && ['rv-dl-site-pdf', 'rv-dl-site-csv', 'rv-dl-teachers-pdf', 'rv-dl-teachers-csv', 'rv-fee-mode', 'rv-fee-value', 'rv-fee-save'].every(id => $(d, '#' + id)));
    t('abstract view: the owner and the teacher, each with its gross and its courses', $$(d, '.rv-who').length === 2 && /300/.test($$(d, '.rv-who')[1].textContent) && $$(d, '.rv-who')[1].querySelectorAll('li').length >= 1, $$(d, '.rv-who').map(x => x.textContent).join(' || '));
    t('the owner has no download button, the teacher has PDF and CSV', $$(d, '.rv-who')[0].querySelectorAll('button').length === 0 && $$(d, '.rv-who')[1].querySelectorAll('button').length === 2);
    t('the fee rule is printed', /10%/.test($(d, '#rv-fee-now').textContent) || /10/.test($(d, '#rv-fee-now').textContent), $(d, '#rv-fee-now').textContent);
    t('the numbers tie out (no mismatch warning)', !$(d, '#rv-mismatch'));
    click(d, $(d, '#rv-dl-site-csv')); await tick(10);
    t('site CSV downloads with a dated name and the total row', got.dl && /^revenue-site-\d{4}-\d{2}-\d{2}\.csv$/.test(got.dl.name) && /TOTAL|الإجمالي/.test(got.dl.text), JSON.stringify(got.dl).slice(0, 200));
    click(d, $(d, '#rv-dl-teachers-pdf')); await tick(10);
    t('teachers PDF opens a print page for the teacher only', got.print && /Adam Ibrahim/.test(got.print) && !/Student A/.test(got.print), String(got.print).slice(0, 100));
    click(d, $$(d, '.rv-who')[1].querySelectorAll('button')[1]); await tick(10);
    t('one teacher CSV is named after the teacher', got.dl && /^revenue-adam-ibrahim-/.test(got.dl.name) && /Adam Ibrahim/.test(got.dl.text) && !/Student A/.test(got.dl.text), got.dl && got.dl.name);
    $(d, '#rv-fee-mode').value = 'fixed'; $(d, '#rv-fee-mode').dispatchEvent(new d.window.Event('change', { bubbles: true }));
    $(d, '#rv-fee-value').value = '20'; $(d, '#rv-fee-value').dispatchEvent(new d.window.Event('input', { bubbles: true }));
    click(d, $(d, '#rv-fee-save')); await tick(120);
    t('saving the fee reloads: the rule now says 20 per sale and the teacher fee is 20', /20/.test($(d, '#rv-fee-now').textContent) && /20/.test($$(d, '.rv-who')[1].textContent), $(d, '#rv-fee-now').textContent + ' | ' + $$(d, '.rv-who')[1].textContent);
    $(d, '#rv-fee-value').value = ''; click(d, $(d, '#rv-fee-save')); await tick(20);
    t('an empty fee is refused with a message', /./.test($(d, '#rv-reports-msg').textContent));
  }
  // ---------------------------------------------------------------- teacher-stats.html
  {
    const blk = (o = {}) => Object.assign({ revenue: { all_time: { EGP: 100 }, this_month: { EGP: 10 }, last_month: {}, pending: { EGP: 40 } }, payments: { approved: 1, pending: 0, rejected: 0, unpriced: 0, free: 2 }, videos: 3, lessons: { total: 8, locked: 2 },
      quizzes: { locked: 1 }, students: { linked: 5, active_30d: 2 }, written: { awaiting: 4, oldest_days: 4 }, quiz_results_30d: 7, groups: 1 }, o);
    const RESP = { ok: true, generated_at: '2026-12-06T10:00:00+02:00', cached: false, currency_note: 'n', subjects: [Object.assign({ subject: 'programming' }, blk())],
      teachers: [Object.assign({ phone: '01', name: 'Adam', scope: ['science'], assistants: 0, telegram: true, top_item: { name: 'X', count: 1, amount: 300 } }, blk({ written: { awaiting: 3 }, payments: { free: 1 } }))],
      owner_own: Object.assign({ name: 'You (owner)', is_owner: true, scope: ['programming'], top_item: null }, blk({ written: { awaiting: 1 }, payments: { free: 1 } })), owner: blk({ written: { awaiting: 4 }, payments: { free: 2 } }), totals: blk() };
    const d = await open('teacher-stats.html', '?mock=1', w => { w.__P4_STATS_MOCK = () => RESP; });
    t('stats page: no script error', d.errors.length === 0, d.errors.join('|'));
    const names = $$(d, '#s-teachers tbody tr').map(r => r.children[0].textContent);
    t('the teacher list has you first, then every teacher', /^You \(owner\)/.test(names[0]) && /Adam/.test(names[1]) && names.length === 2, names.join());
    const heads = $$(d, '#s-teachers th').map(x => x.textContent).join();
    t('no locked or oldest columns any more', !/locked|Oldest/i.test(heads), heads);
    t('no lessons-locked or quizzes-locked tiles', !/Lessons locked|Quizzes locked/.test($(d, '#s-strip').textContent));
    t('pending explains itself', /nobody approved|not in revenue/i.test($(d, '#s-strip').textContent) && /approved/.test($$(d, '#s-teachers th').find(x => x.textContent === 'Pending').getAttribute('title')));
    for (const [key, want] of [['grading', ['4', '1', '3']], ['free', ['2', '1', '1']], ['students', ['5', '5']]]) {
      const tile = $$(d, '.s-tile.x').find(x => x.textContent.toLowerCase().includes(key === 'grading' ? 'grading' : key === 'free' ? 'free' : 'students with'));
      click(d, tile); await tick(10);
      const rows = $$(d, '#s-detail-' + key + ' tbody tr').map(r => [...r.children].map(c => c.textContent));
      t(key + ' tile opens its by-teacher panel (you, Adam, everyone)', rows.length === 3 && /You/.test(rows[0][0]) && /Adam/.test(rows[1][0]) && /Everyone/.test(rows[2][0]), JSON.stringify(rows));
      t(key + ' panel numbers', want.every(w => rows.some(r => r.includes(w))), JSON.stringify(rows));
    }
    click(d, $$(d, '.s-tile.x').find(x => /Students with/.test(x.textContent))); await tick(10);
    t('pressing the open tile again closes the panel', !$(d, '#s-detail-students'));
  }
  // ---------------------------------------------------------------- my-lessons.html
  {
    const d = await open('my-lessons.html', '?mock=1');
    t('lessons page: no script error (jsdom has no scrollTo)', d.errors.filter(e => !/scrollTo/.test(e)).length === 0, d.errors.join('|'));
    const folds = $$(d, '.ml-course .l-fold');
    t('the course card has a fold button with a count and a hint', folds.length >= 1 && /\d/.test(folds[0].querySelector('.l-fold-n').textContent) && folds[0].querySelector('.l-fold-hint').textContent.length > 3 && !!folds[0].querySelector('.l-chev'), folds.map(f => f.textContent).join('|'));
    const secs = $$(d, '.ml-course .l-sec');
    t('lessons are sectioned by chapter', secs.length >= 2 && secs.every(s => !!s.querySelector('h3 .l-fold-n')), secs.length);
    const f = folds[0];
    const before = f.querySelector('.l-fold-hint').textContent; click(d, f);
    t('pressing the title folds the card and the hint flips', $(d, '.ml-course').classList.contains('l-folded') && f.querySelector('.l-fold-hint').textContent !== before);
    t('the fold is remembered on this device', /course:/.test(d.window.localStorage.getItem('ml-folded') || ''));
    click(d, f); t('pressing again opens it', !$(d, '.ml-course').classList.contains('l-folded'));
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed'); process.exit(fails ? 1 : 0);
})();
