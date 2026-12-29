// Quiz Maker's "Deploy backend" button must send the WHOLE backend in one press, however many files it is split into.
// This runs the button's own command (modules/deploy_flow.py -> scripts/deploy_backend.js --yes) on the real files,
// with a stand-in for git and Google, then starts a backend from exactly the files that arrived and uses it.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..', '..'), QM = path.join(ROOT, 'tools', 'quiz-maker-v2'), GS = path.join(QM, 'apps_script');
const D = require(path.join(ROOT, 'scripts', 'deploy_backend.js'));
const { load, routes } = require('./harness');
let pass = 0, fail = 0;
const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(d === undefined ? '' : d).slice(0, 400))); };
const SHA = 'a'.repeat(40), manifest = fs.readFileSync(path.join(GS, 'appsscript.json'), 'utf8');

/** What the button runs, asked from the app's own module. */
function buttonArgs() {
  const code = 'import json,sys; sys.path.insert(0, "modules"); import deploy_flow as f; f.os.path.isdir = lambda p: True; f.shutil.which = lambda n: n; ' +
    'print(json.dumps({"argv": f.command(sys.argv[1], dry_run=False)[0], "files": f.files_to_sync(sys.argv[1])}))';
  const r = cp.spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', code, ROOT], { cwd: QM, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || String(r.error));
  return JSON.parse(r.stdout);
}

(async () => {
  const onDisk = fs.readdirSync(GS).filter(f => f.endsWith('.gs')).sort();
  const button = buttonArgs();
  t('the button runs scripts/deploy_backend.js --yes and nothing else', JSON.stringify(button.argv.slice(1)) === '["scripts/deploy_backend.js","--yes"]', button.argv);
  t('the button lists every backend file before you confirm (' + onDisk.length + ')',
    JSON.stringify(button.files.filter(f => f.kind === 'code' && f.exists).map(f => f.repo).sort()) === JSON.stringify(onDisk));

  // Live today: the old backend, where nearly everything was one Code file.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-button-'));
  let live = { 'Code.js': 'the old single file', 'appsscript.json': manifest }, moved = 0;
  const id = JSON.parse(fs.readFileSync(path.join(GS, 'deploy.json'), 'utf8'));
  const put = dir => Object.keys(live).forEach(n => fs.writeFileSync(path.join(dir, n), live[n]));
  const sh = (cmd, args, opts = {}) => {
    const c = cmd + ' ' + args.join(' '), r = out => ({ code: 0, out });
    if (c === 'git status --porcelain --untracked-files=no' || c === 'git fetch --quiet origin') return r('');
    if (c === 'git rev-parse HEAD' || c === 'git rev-parse origin/main') return r(SHA);
    if (c === 'git rev-parse --abbrev-ref HEAD') return r('main');
    if (c.startsWith('git branch -r --contains')) return r('origin/main');
    if (cmd === 'bash') return r('ALL GREEN');
    if (cmd === 'node') return r('smoke ok');
    if (c.startsWith('clasp list-deployments')) return r('- ' + id.deploymentId + ' @111 x');
    if (c.startsWith('clasp clone')) { fs.writeFileSync(path.join(opts.cwd, '.clasp.json'), '{}'); put(opts.cwd); return r(''); }
    if (c.startsWith('clasp pull')) { put(opts.cwd); return r(''); }
    if (c === 'clasp push --force') {
      live = {};
      fs.readdirSync(opts.cwd).filter(n => n !== '.clasp.json').forEach(n => { live[n.replace(/\.gs$/, '.js')] = fs.readFileSync(path.join(opts.cwd, n), 'utf8'); });
      return r('');
    }
    if (c.startsWith('clasp create-version')) return r('Created version 112');
    if (c.startsWith('clasp update-deployment ' + id.deploymentId + ' --versionNumber 112')) { moved++; return r(''); }
    throw new Error('unexpected command: ' + c);
  };
  // no cfg and no readRepo here: the real deploy.json and the real files are used
  const out = await D.run(button.argv.slice(2), { sh, tmp, say: () => {}, writeLog: () => {} });
  t('one press: new version, same web address', out.version === 112 && moved === 1, JSON.stringify(out));

  const liveNames = JSON.parse(JSON.stringify(id.files)).filter(f => f.repo);
  const wrong = liveNames.filter(f => D.norm(live[f.live + '.js'] || '') !== D.norm(fs.readFileSync(path.join(GS, f.repo), 'utf8'))).map(f => f.repo);
  t('every backend file arrived unchanged', liveNames.length === onDisk.length && !wrong.length, wrong.join(', '));
  t('nothing else is live except the version stamp and the settings file', Object.keys(live).length === onDisk.length + 2, Object.keys(live).join(', '));

  // Start a backend from what arrived, in the order the deploy asked for.
  const dir = path.join(tmp, 'arrived'); fs.mkdirSync(dir);
  const files = id.files.map(f => { const p = path.join(dir, f.live + '.gs'); fs.writeFileSync(p, live[f.live + '.js']); return p; });
  const env = load(files);
  t('the backend that arrived answers', env.post({ action: 'ping', token: 'tok' }).ok === true);
  t('...and a student can sign up', env.post({ action: 'register_student', phone: '01000000002', password_hash: 'x'.repeat(64), display_name: 'Test', year: 'Senior 1', parent_phone: '01100000009' }).ok === true);
  const lost = Object.entries(routes()).filter(([, r]) => typeof env.ctx[r.run] !== 'function').map(([a]) => a);
  t('every action has its function there (' + Object.keys(routes()).length + ')', !lost.length, lost.join(', '));

  // A new file that nobody added to deploy.json must stop the deploy, not go missing quietly.
  const cfg = D.loadConfig(); cfg.files = cfg.files.filter(f => f.repo !== 'Tables.gs');
  t('a backend file missing from deploy.json is caught', D.checkRepoFiles(cfg).unlisted.join() === 'Tables.gs');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });
