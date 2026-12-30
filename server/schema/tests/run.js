// Runs the database tests for the site's test list (docs/TESTING.md). They need PGlite: npm ci --prefix server/schema
'use strict';
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
if (!fs.existsSync(path.join(root, 'node_modules', '@electric-sql', 'pglite'))) {
  console.log('SKIP the database tests: run "npm ci --prefix server/schema" first');
  process.exit(0);
}
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).map(f => path.join(__dirname, f));
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root, encoding: 'utf8' });
(run.stdout || '').split('\n').forEach(line => {
  const m = /^\s*(not ok|ok) \d+ - (.*)$/.exec(line);
  if (m) console.log((m[1] === 'ok' ? 'PASS ' : 'FAIL ') + m[2]);
});
if (run.status !== 0) console.error(run.stdout, run.stderr);
process.exit(run.status === 0 ? 0 : 1);
