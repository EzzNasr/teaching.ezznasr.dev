#!/usr/bin/env node
// Runs the behaviour tests.
//   node tests/behaviour/run.js                     all of them
//   node tests/behaviour/run.js people              one area (a folder), or a file: people/login.test.js
//   node tests/behaviour/run.js people --coverage   also list the actions sent and the backend functions that never ran
//   node tests/behaviour/run.js --all-actions       fail if an action the backend answers is not sent by any test here
// Before running, each test file is checked against the rule in _backend.js: no reading source code, no naming backend files.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const args = process.argv.slice(2), only = args.filter(a => !a.startsWith('--')), cover = args.includes('--coverage') || args.includes('--all-actions');

const all = [];
(function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.test\.js$/.test(e.name)) all.push(path.relative(__dirname, p).replace(/\\/g, '/')); }); })(__dirname);
const files = all.filter(f => !only.length || only.some(o => f === o || f.startsWith(o.replace(/\/?$/, '/')))).sort();
if (!files.length) { console.log('FAIL no behaviour tests found for: ' + (only.join(', ') || 'everything')); process.exit(1); }

let bad = 0, passes = 0;
const PAGE_TEST = /^(pages|quizmaker)\//;      // these open real pages or the real app, so they may read files
files.filter(f => !PAGE_TEST.test(f)).forEach(f => {
  const src = fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const hit = /readFileSync|\w\.gs\b|require\([^)]*(_google|harness|gas_emulator)|\bvm\b/.exec(src);
  if (hit) { bad++; console.log('FAIL ' + f + ' looks inside the code ("' + hit[0] + '"): a behaviour test may only use what _backend.js offers'); }
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'behaviour-')), queue = files.slice();
const workers = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
const one = f => new Promise(done => {
  const env = Object.assign({}, process.env); if (cover) env.BEHAVIOUR_COVERAGE = path.join(tmp, f.replace(/\W/g, '_'));
  let out = ''; const p = cp.spawn(process.execPath, [path.join(__dirname, f)], { env });
  const timer = setTimeout(() => { out += '\nFAIL ' + f + ' took longer than 2 minutes'; p.kill(); }, 120000);
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', code => {
    clearTimeout(timer);
    const lines = out.split(/\r?\n/), np = lines.filter(l => /^PASS /.test(l)).length, nf = lines.filter(l => /^FAIL /.test(l));
    passes += np;
    lines.filter(l => /^PASS /.test(l)).forEach(l => console.log(l));
    if (code !== 0 || nf.length || !np) { bad++; console.log(nf.length ? nf.join('\n') : 'FAIL ' + f + ' stopped with code ' + code + ' and ' + np + ' checks: ' + lines.filter(Boolean).slice(-6).join(' | ')); }
    done();
  });
});
(async () => {
  await Promise.all(Array.from({ length: workers }, async () => { while (queue.length) await one(queue.shift()); }));
  if (cover) {
    const read = suffix => new Set([].concat(...fs.readdirSync(tmp).filter(f => f.endsWith('.actions') === suffix).map(f => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8')))));
    const ran = read(false), sent = read(true), root = path.join(__dirname, '..', '..');
    const known = require(path.join(root, 'scripts', 'action_inventory.js')).inventory().actions.map(a => a.action);
    const missing = known.filter(a => !sent.has(a));
    console.log('\nactions sent: ' + known.filter(a => sent.has(a)).length + ' of ' + known.length);
    if (args.includes('--coverage')) {
      const names = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'tools/quiz-maker-v2/tests/fixtures/gs_inventory.json'), 'utf8')).items).filter(k => !/^[A-Z]/.test(k) && !/^_[A-Z]/.test(k));
      console.log('not sent: ' + (missing.join(' ') || 'none') + '\nbackend functions that ran: ' + names.filter(k => ran.has(k)).length + ' of ' + names.length + '\nnever ran: ' + names.filter(k => !ran.has(k)).join(' '));
    }
    if (args.includes('--all-actions') && missing.length) { bad++; console.log('FAIL actions with no behaviour test: ' + missing.join(' ')); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n' + files.length + ' files, ' + passes + ' checks passed, ' + bad + ' problem(s)');
  process.exit(bad ? 1 : 0);
})();
