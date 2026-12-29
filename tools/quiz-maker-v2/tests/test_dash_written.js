// Written (teacher-graded) answers in the student + master dashboards. node tests/test_dash_written.js
// Guards (the mark is a box with big numbers since Dec 2026: «3 | / 5» in the joined text): graded written cards show marks + teacher's note and no empty "Correct answer" row; full marks = correct;
// partial = to review; a pending written answer is NOT a mistake (the 2026-12-07 "Missed: 3 of 2" header).
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..', '..');
const { pageSource } = require('./page_source');
const read = p => (/\.html$/.test(p) ? pageSource(p) : fs.readFileSync(path.join(ROOT, p), 'utf8'));
const pickFrom = (src, n) => { const i = src.indexOf('function ' + n + '('); if (i < 0) throw new Error('missing ' + n); let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };

// tiny DOM: el() builds {tag, cls, kids}; text() flattens
const EL = 'function el(tag, attrs, children){ attrs = attrs || {}; var n = { tag: tag, cls: attrs["class"] || "", kids: [] };' +
  ' (children || []).forEach(function(c){ if (c === null || c === undefined || c === false) return; n.kids.push(typeof c === "object" ? c : String(c)); });' +
  ' n.appendChild = function(c){ n.kids.push(c); return c; }; return n; }';
const text = n => typeof n === 'string' ? n : n.kids.map(text).join(' | ');
const find = (n, cls, out = []) => { if (typeof n !== 'string') { if ((' ' + n.cls + ' ').indexOf(' ' + cls + ' ') >= 0) out.push(n); n.kids.forEach(k => find(k, cls, out)); } return out; };

let pass = 0, fail = 0; const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };

function page(file, ar) {
  const src = read(file);
  const ctx = vm.createContext({ window: { PageLang: { get: () => ar ? 'ar' : 'en' } }, console, JSON, Number, String, Object, Array });
  vm.runInContext(read('assets/dash-review.js'), ctx);
  vm.runInContext([EL,
    'function isTruthyFlag(v){ return v === true || String(v).toUpperCase() === "TRUE"; }',
    'var AR_ = function(){ return window.PageLang.get() === "ar"; }; function x(a, e){ return AR_() ? a : e; }',
    pickFrom(src, 'normQ'), pickFrom(src, 'appendItems'), pickFrom(src, 'buildDetail'),
    'var R = window.DashReview.create({ el: el, isTruthyFlag: isTruthyFlag, t: {} });',
    'var Student = { R: R };',   // the student page's files share the review through this object
  ].join('\n'), ctx);
  return ctx;
}

const mcq = [{ question: 'Q1', your_answer: '6', correct_answer: '6', is_correct: true, type: 'mcq' },
             { question: 'Q2', your_answer: 'if', correct_answer: 'for', is_correct: false, type: 'mcq' }];
const gradedFull = { id: 'w1', type: 'written', prompt: 'W1', chosen: '[1 photo]', correct_answer: '', is_correct: true, correct: true, partial: false, pending: false, awarded: 5, max: 5, note: 'Perfect' };
const gradedPart = { id: 'w2', type: 'written', prompt: 'W2', chosen: '[2 photos]', correct_answer: '', is_correct: false, partial: true, pending: false, awarded: 3, max: 5, note: 'Missed tuples' };
const pend = { id: 'w3', type: 'written', prompt: 'W3', chosen: '[1 photo]', correct_answer: '', is_correct: false, pending: true, max: 5 };
const fallbackFull = { id: 'w4', type: 'written', awarded: 4, max: 4, note: '', correct: true, pending: false };   // backend fallback entry: no is_correct

for (const file of ['dashboard/student.html', 'dashboard/master.html']) {
  const c = page(file, false), tag = file.split('/')[1] + ': ';
  const nq = q => c.normQ(q);
  t(tag + 'full written marks count as correct', nq(gradedFull).ok === true);
  t(tag + 'full marks without is_correct (backend fallback) still correct', nq(fallbackFull).ok === true);
  t(tag + 'partial written marks are to review', nq(gradedPart).ok === false && nq(gradedPart).pending === false);
  t(tag + 'ungraded photo answer is pending', nq(pend).pending === true);
  t(tag + 'MCQ unchanged', nq(mcq[0]).ok === true && nq(mcq[1]).ok === false && nq(mcq[1]).pending === false);

  const full = c.R.attemptQuestion(nq(gradedFull)), part = c.R.attemptQuestion(nq(gradedPart)), wait = c.R.attemptQuestion(nq(pend));
  t(tag + 'full-marks card: green, shows 5 / 5 and the note', full.cls.includes('is-ok') && /5\s*(\|\s*)?\/ 5/.test(text(full)) && /Perfect/.test(text(full)), text(full));
  t(tag + 'written card never shows a "Correct answer" row', ![full, part, wait].some(n => /Correct answer/.test(text(n))));
  t(tag + 'partial card: amber, 3 / 5 partial, note', part.cls.includes('is-partial') && /3\s*(\|\s*)?\/ 5/.test(text(part)) && /partial/.test(text(part)) && /Missed tuples/.test(text(part)), text(part));
  t(tag + 'pending card: grey, waiting, out of 5', wait.cls.includes('is-pending') && /Waiting/.test(text(wait)) && /5/.test(text(wait)), text(wait));
  t(tag + 'MCQ card still shows Correct answer', /Correct answer/.test(text(c.R.attemptQuestion(nq(mcq[1])))));

  // before grading: 1/2 auto score, 2 pending written -> header must not say "3 of 2"
  const before = c.buildDetail(mcq.concat([pend, Object.assign({}, pend, { id: 'w5' })]).map(nq), 2);
  const heads = find(before, 'dash-detail-h').map(text).join(' / ');
  t(tag + 'before grading: pending listed apart, only 1 mistake of 2', /2/.test(heads.split(' / ')[0]) && /1 (wrong )?of 2|Missed: 1 of 2/.test(heads) && !/3 of 2/.test(heads), heads);
  const after = c.buildDetail(mcq.concat([gradedFull, gradedPart]).map(nq), 12);
  const h2 = find(after, 'dash-detail-h').map(text).join(' / ');
  t(tag + 'after grading: 2 to review of 4 questions', /2 (wrong )?of 4|Missed: 2 of 4/.test(h2), h2);
}

const ar = page('dashboard/student.html', true);
// the Arabic wording is in reviewWording(), passed as t; check its keys exist in the page
const src = read('dashboard/student.html');
t('student page has Arabic marks / note / waiting wording', /marks: "الدرجة"/.test(src) && /teacherNote: "ملاحظة المدرس"/.test(src) && /waiting: function/.test(src));
t('arabic page renders a written card', /5\s*(\|\s*)?\/ 5/.test(text(ar.R.attemptQuestion(ar.normQ(gradedFull)))));

console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
