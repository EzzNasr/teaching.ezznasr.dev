// The backend as the outside world sees it. Every test in tests/behaviour/ goes through this file.
//
// The rule these tests live by: say what a person or a page would notice, never how the code does it. So a test may use
//   - be.send(action, data, who)   one request to the web app, and its answer
//   - be.rows(tab)                 what is saved, by column NAME (tab and column names are the stored data, a real contract)
//   - be.telegram() / be.mails()   what was sent out
//   - be.runJob(name)              a function Google or the owner starts by name: a trigger, or an editor "Run" button
// and must not call the backend's inner functions, read its source text, or name the file something lives in.
// That is why the same tests can run unchanged after the code is split up, and later against a different server.
//
// Each request runs in a fresh global scope, as on Google: a value kept in a global variable is gone on the next request.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { makeWorld, services, Book, Folder, formatDate, TZ } = require('./_google');

const GS_DIR = process.env.BEHAVIOUR_GS_DIR || path.join(__dirname, '..', '..', 'tools', 'quiz-maker-v2', 'apps_script');
let scripts = null;
function backendScripts() {        // the files a deploy sends, in the order it sends them
  if (!scripts) scripts = JSON.parse(fs.readFileSync(path.join(GS_DIR, 'deploy.json'), 'utf8')).files.filter(f => f.repo)
    .map(f => new vm.Script(fs.readFileSync(path.join(GS_DIR, f.repo), 'utf8'), { filename: path.join(GS_DIR, f.repo) }));
  return scripts;
}

// BEHAVIOUR_COVERAGE=<file>: note which backend functions ran (run.js --coverage reads it). Counted by V8, nothing is instrumented.
if (process.env.BEHAVIOUR_COVERAGE) {
  const inspector = require('inspector'), s = new inspector.Session(); s.connect();
  s.post('Profiler.enable'); s.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  process.on('exit', () => s.post('Profiler.takePreciseCoverage', (e, r) => {
    const out = {}; (r ? r.result : []).filter(x => /\.gs$/.test(x.url)).forEach(x => x.functions.forEach(f => { if (f.functionName && f.ranges[0].count) out[f.functionName] = 1; }));
    fs.writeFileSync(process.env.BEHAVIOUR_COVERAGE, JSON.stringify(Object.keys(out)));
  }));
}

const sentActions = new Set();
if (process.env.BEHAVIOUR_COVERAGE) process.on('exit', () => fs.writeFileSync(process.env.BEHAVIOUR_COVERAGE + '.actions', JSON.stringify([...sentActions])));
const NOW = '2026-12-01T10:00:00Z';   // Tuesday 12:00 in Cairo
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const OWNER_TOKEN = 'owner-token';

function start(opts = {}) {
  const world = makeWorld(opts.now || NOW);
  ['STUDENTS', 'DATA', 'ATTENDANCE'].forEach(id => { world.books[id] = new Book(world, id); });
  world.books.STUDENTS.sheets[0].name = 'Students';
  [['ATTACH', 'Attachments'], ['SUBS', 'Submissions'], ['QUIZ', 'Quiz Results'], ['WRITTEN', 'Written']].forEach(([id, n]) => new Folder(world, id, n));
  Object.assign(world.props, {
    STUDENTS_SHEET_ID: 'STUDENTS', DATA_SHEET_ID: 'DATA', ATT_SHEET_ID: 'ATTENDANCE', ADMIN_TOKEN: OWNER_TOKEN,
    ATTACHMENTS_FOLDER_ID: 'ATTACH', SUBMISSIONS_FOLDER_ID: 'SUBS', QUIZ_RESULTS_FOLDER_ID: 'QUIZ', WRITTEN_FOLDER_ID: 'WRITTEN',
    GITHUB_REPO: 'example/site', PASSWORD_PEPPER: 'pepper-for-tests',
  }, opts.props || {});
  Object.keys(world.props).forEach(k => { if (world.props[k] === null) delete world.props[k]; });

  const be = { world, NOW, OWNER_TOKEN };

  // ---- the outside world the backend talks to
  let messageId = 1000;
  be.siteFiles = [];               // paths in the site's repository, for the "all lessons" list
  world.httpHandlers.push(c => (/^https:\/\/api\.telegram\.org\//.test(c.url) ? (be.telegramDown ? { throws: 'Telegram is down' } : { body: { ok: true, result: { message_id: ++messageId } } }) : null));
  world.httpHandlers.push(c => (/^https:\/\/api\.github\.com\/repos\/example\/site\/git\/trees\//.test(c.url) ? { body: { tree: be.siteFiles.map(p => ({ type: 'blob', path: p })) } } : null));
  /** Answer another address: be.onHttp(call => call.url.startsWith('https://x') && { code: 200, body: {} }) */
  be.onHttp = h => { world.httpHandlers.unshift(h); };
  be.http = () => world.http.slice();
  /** Telegram messages sent so far: [{ method, chat, text, body, token }] */
  be.telegram = () => world.http.filter(c => /api\.telegram\.org/.test(c.url)).map(c => { const m = /\/bot([^/]*)\/(\w+)/.exec(c.url); return { token: m[1], method: m[2], chat: String((c.body || {}).chat_id || ''), text: String((c.body || {}).text || (c.body || {}).caption || ''), body: c.body }; });
  be.mails = () => world.mails.slice();
  /** Files on Drive that are not in the bin. */
  be.files = folderId => world.files.filter(f => !f.trashed && (!folderId || (f.folder && f.folder.id === folderId)));

  // ---- requests
  const scope = () => { const ctx = vm.createContext(services(world)); backendScripts().forEach(s => s.runInContext(ctx)); return ctx; };
  const answer = out => { if (!out || typeof out.body !== 'string') throw new Error('the web app returned no text'); return JSON.parse(out.body); };
  be.raw = (text, query) => answer(scope().doPost({ postData: { contents: text }, parameter: query || {}, queryString: '' }));
  /** One request. `who` is a person from be.student() etc., be.owner (his session), be.app (the Quiz Maker's token), or nothing. */
  be.send = (action, data, who, query) => { sentActions.add(action); return be.raw(JSON.stringify(Object.assign({ action }, who ? who.creds : {}, data || {})), query); };
  be.get = query => answer(scope().doGet({ parameter: query || {} }));
  /** A trigger or an editor function, by the name Google or the owner starts it with. */
  be.runJob = (name, ...args) => { const ctx = scope(); if (typeof ctx[name] !== 'function') throw new Error('no function "' + name + '" to run'); return ctx[name](...args); };
  /** Code that only reads, as the big pages run it: be.readOnce(db => db('Payments').rows()). For the tests of the data layer only. */
  be.readOnce = fn => { const ctx = scope(); return { result: ctx.dbReadOnce_(() => fn(ctx.db_)), db: ctx.db_ }; };

  // ---- time
  be.setNow = iso => { world.now = new Date(iso).getTime(); };
  be.wait = o => { world.now += ((o.days || 0) * 86400 + (o.hours || 0) * 3600 + (o.minutes || 0) * 60 + (o.seconds || 0)) * 1000; };
  be.today = plusDays => formatDate(new Date(world.now + (plusDays || 0) * 86400000), TZ, 'yyyy-MM-dd');

  // ---- saved data, by tab and column name
  const sheet = tab => { for (const id of Object.keys(world.books)) { const s = world.books[id].getSheetByName(tab); if (s) return s; } return null; };
  be.hasTab = tab => !!sheet(tab);
  be.columns = tab => { const s = sheet(tab); return s ? s.getDataRange().getValues()[0].map(String) : []; };
  be.rows = tab => {
    const s = sheet(tab); if (!s) return [];
    const v = s.getDataRange().getValues(), h = v[0];
    return v.slice(1).filter(r => r.some(x => x !== '')).map(r => { const o = {}; h.forEach((k, i) => { if (k !== '' && !(k in o)) o[k] = r[i] instanceof Date ? 'DATE:' + formatDate(r[i], TZ, 'yyyy-MM-dd HH:mm:ss') : r[i]; }); return o; });
  };
  /** The owner types into the sheet by hand: be.edit('Students', { phone: '010...' }, { is_admin: true }). Returns the rows changed. */
  be.edit = (tab, where, changes) => {
    const s = sheet(tab); if (!s) throw new Error('no tab ' + tab);
    const h = s.getDataRange().getValues()[0].map(String); let n = 0;
    Object.keys(changes).forEach(k => { if (h.indexOf(k) < 0) { h.push(k); s.getRange(1, h.length).setValue(k); } });
    for (let r = 2; r <= s.getLastRow(); r++) {
      if (!Object.keys(where).every(k => String(s.getRange(r, h.indexOf(k) + 1).getValue()) === String(where[k]))) continue;
      Object.keys(changes).forEach(k => { const c = s.getRange(r, h.indexOf(k) + 1); if (typeof changes[k] === 'string') c.setNumberFormat('@'); c.setValue(changes[k]); }); n++;
    }
    return n;
  };
  /** Rows that got lost: be.deleteRows('QuizResults', { student_id: '010...' }). Returns how many were deleted. */
  be.deleteRows = (tab, where) => {
    const s = sheet(tab); if (!s) throw new Error('no tab ' + tab);
    const h = s.getDataRange().getValues()[0].map(String); let n = 0;
    for (let r = s.getLastRow(); r > 1; r--) {
      if (Object.keys(where).every(k => String(s.getRange(r, h.indexOf(k) + 1).getValue()) === String(where[k]))) { s.deleteRows(r, 1); n++; }
    }
    return n;
  };
  /** Rows that were already there (older data): be.seed('Payments', ['payment_id', ...], [{ payment_id: 'x' }]). Text stays text. */
  be.seed = (tab, headers, list, bookId) => {
    let s = sheet(tab); if (!s) { s = world.books[bookId || 'STUDENTS'].insertSheet(tab); s.appendRow(headers); }
    const h = s.getDataRange().getValues()[0].map(String);
    list.forEach(rec => { const r = s.getLastRow() + 1; h.forEach((k, i) => { const v = rec[k]; if (v === undefined || v === '') return; const c = s.getRange(r, i + 1); if (typeof v === 'string') c.setNumberFormat('@'); c.setValue(v); }); });
  };
  /** An older sheet, from before this column existed: its heading and its values are gone. */
  be.loseColumn = (tab, name) => {
    const s = sheet(tab), at = be.columns(tab).indexOf(name); if (at < 0) throw new Error(tab + ' has no column ' + name);
    s.getRange(1, at + 1, s.getLastRow(), 1).setValues(Array.from({ length: s.getLastRow() }, () => ['']));
  };
  /** Somebody deletes a row by hand at the worst moment: right after the first time some columns of the tab were read. */
  be.deleteRowAfterRead = (tab, where) => {
    const s = sheet(tab), getRange = s.getRange;
    s.getRange = function (r, c, n, w) {
      const range = getRange.apply(s, arguments);
      if (r !== 2 || n < 1 || w >= s.getLastColumn()) return range;
      const getValues = range.getValues;
      range.getValues = function () { const v = getValues.apply(range, arguments); delete s.getRange; be.deleteRows(tab, where); return v; };
      return range;
    };
  };
  /** Runs fn and tells whether anything was saved: be.savedDuring(() => be.send(...)) -> { result, saved } */
  be.savedDuring = fn => { const a = JSON.stringify(be.snapshot()), result = fn(); return { result, saved: JSON.stringify(be.snapshot()) !== a }; };
  /** Everything saved in the sheets, as { tab: rows } (the default empty tab is left out). */
  be.snapshot = () => { const o = {}; Object.values(world.books).forEach(b => b.sheets.forEach(s => { if (s.getLastRow()) o[s.name] = be.rows(s.name); })); return o; };

  // ---- people. Passwords reach the backend already hashed by the page, as here.
  let n = 0;
  be.password = p => sha256(p);
  be.student = (name, o = {}) => {
    n++;
    const phone = o.phone || '0100000' + String(1000 + n), password = o.password || 'password-' + n;
    const r = be.send('register_student', { phone, password_hash: sha256(password), display_name: name || 'Student ' + n, year: o.year || 'Senior 2', parent_phone: o.parent_phone || '0110000' + String(1000 + n) });
    if (!r.ok) throw new Error('could not register ' + name + ': ' + JSON.stringify(r));
    return { name: name || 'Student ' + n, phone, password, parent: o.parent_phone || '0110000' + String(1000 + n), creds: { student_id: r.student_id, session_token: r.session_token } };
  };
  /** Sign in again on another device: a person object with the new session. */
  be.signIn = p => { const r = be.send('login_student', { phone: p.phone, password_hash: sha256(p.password) }); return Object.assign({}, p, { login: r, creds: { student_id: r.student_id, session_token: r.session_token } }); };
  be.app = { name: 'Quiz Maker', creds: { token: OWNER_TOKEN } };
  if (opts.owner !== false) {
    be.owner = be.student('The Owner', { phone: '01099990000', password: 'owner-password' });
    be.edit('Students', { phone: '01099990000' }, { is_admin: true });
  }
  /** A teacher of the given subjects ("math" or "math,science"), made the way the owner makes one. */
  be.teacher = (name, subjects) => {
    const p = be.student(name);
    const r = be.send('p4_admin_set_teacher', { phone: p.phone, scope: subjects, subjects }, be.owner);
    if (!r.ok) throw new Error('could not make ' + name + ' a teacher: ' + JSON.stringify(r));
    return be.signIn(p);
  };
  return be;
}

// ---------------------------------------------------------------- a tiny test runner that prints what the registry reads
// describe('...', () => { it('says what a user would notice', () => { ...; eq(got, want); }) });  end with finish()
const results = { pass: 0, fail: 0 }; let group = '';
const show = x => { const s = JSON.stringify(x); return s === undefined ? String(x) : s.length > 400 ? s.slice(0, 400) + '...' : s; };
class Mismatch extends Error {}
const same = (a, b) => { try { require('assert').deepStrictEqual(JSON.parse(JSON.stringify(a === undefined ? null : a)), JSON.parse(JSON.stringify(b === undefined ? null : b))); return true; } catch (e) { return false; } };
const eq = (got, want, note) => { if (!same(got, want)) throw new Mismatch((note ? note + ': ' : '') + 'got ' + show(got) + ', expected ' + show(want)); };
const ok = (cond, note) => { if (!cond) throw new Mismatch(note || 'expected this to be true'); };
/** The answer holds at least these fields. */
const has = (got, want, note) => { Object.keys(want).forEach(k => eq(got && got[k], want[k], (note ? note + ': ' : '') + 'field "' + k + '" of ' + show(got))); };
/** The request was turned down: ok is false and there is a message a page can show. Optionally the message matches. */
const refused = (r, pattern, note) => { if (!r || r.ok !== false || !(r.error || r.code)) throw new Mismatch((note ? note + ': ' : '') + 'expected a refusal, got ' + show(r)); if (pattern && !pattern.test(String(r.error || '') + ' ' + String(r.code || ''))) throw new Mismatch((note ? note + ': ' : '') + 'refused with ' + show(r) + ', expected ' + pattern); };
const describe = (name, fn) => { group = name; fn(); group = ''; };
const it = (name, fn) => { const n = (group ? group + ': ' : '') + name; try { fn(); results.pass++; console.log('PASS ' + n); } catch (e) { results.fail++; console.log('FAIL ' + n + '  -> ' + (e instanceof Mismatch ? e.message : e.stack.split('\n').slice(0, 4).join(' | '))); } };
const finish = () => { console.log('\n' + results.pass + ' pass, ' + results.fail + ' fail'); process.exit(results.fail || !results.pass ? 1 : 0); };

module.exports = { start, describe, it, eq, ok, has, refused, finish, sha256, NOW };
