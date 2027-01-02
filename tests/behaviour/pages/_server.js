// The site on this computer: its files from this checkout, and the real backend (through ../_backend.js) with an
// invented school already in it. `node _server.js <port>` prints one line "ready <port>" (port 0 = any free port).
//   POST /__api            the web app (what the pages call)
//   GET  /__test/world     who is in the school: phones, passwords and lesson paths
//   GET  /__test/rows?tab= the saved rows of one tab        GET /__test/telegram   messages sent
//   GET  /__test/missing   files a page asked for that do not exist
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { start, sha256, NOW } = require('../_backend');
const { Folder } = require('../_google');
// Drive ids are long on Google, and the site checks that; the stand-in's short ones are made as long here.
const createFile = Folder.prototype.createFile;
Folder.prototype.createFile = function (blob) { const f = createFile.call(this, blob); f.id = 'inventedDriveFile-' + f.id; return f; };

const ROOT = path.join(__dirname, '..', '..', '..');
const G1 = 'programming/baccalaureate/grade-1-secondary/';
const L = {
  locked: G1 + 'chapter-3-lesson-1-web-applications',
  open: G1 + 'chapter-3-lesson-2-threats-and-countermeasures-in-information-security',
  parts: G1 + 'chapter-3-lesson-3-threats-and-countermeasures-in-information-security',
  math: 'math/preparatory/grade-3-preparatory/chapter-1-lesson-1',
  math2: 'math/preparatory/grade-3-preparatory/chapter-1-lesson-2',
};
// a 1x1 JPEG: the photo of a written answer
const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z';

const siteFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? dir + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!/^(\.|node_modules|tools|tests|docs|contract|scripts)/.test(e.name)) walk(rel); } else siteFiles.push(rel);
  }
})('');

function school() {
  const be = start({ props: { FF_CAMERA: '1', FF_DEFERRED_ANSWERS: '1', FF_GRADING: '1', FF_MONTHLY: '1', FF_PARENT_LOG: '1', PAY_INSTRUCTIONS: 'Send the price to 01200000000, then type the transaction ID.' } });
  be.siteFiles = siteFiles.filter(f => /\.html$/.test(f));
  const must = (r, what) => { if (!r || !r.ok) throw new Error('seed: ' + what + ' -> ' + JSON.stringify(r)); return r; };
  const own = (action, data) => must(be.send(action, data, be.owner), action);

  const people = { owner: { name: 'The Owner', phone: be.owner.phone, password: 'owner-password', creds: be.owner.creds } };
  const person = (key, name, phone, year, parent) => (people[key] = be.student(name, { phone, password: key + '-password', year, parent_phone: parent }));
  person('sara', 'Sara Mahmoud', '01000000002', 'Senior 1', '01100000002');
  person('omar', 'Omar Adel', '01000000003', 'Senior 1', '01100000003');
  person('nour', 'Nour Samir', '01000000004', 'Senior 1', '01100000004');
  person('hana', 'Hana Tarek', '01000000005', 'Senior 1', '01100000005');
  person('ali', 'Ali Fathy', '01000000006', 'Prep 3', '01100000006');
  person('math', 'Mona Teacher', '01000000007', 'Prep 3', '01100000007');
  person('code', 'Karim Teacher', '01000000008', 'Senior 1', '01100000008');
  person('helper', 'Laila Helper', '01000000009', 'Senior 1', '01100000009');
  own('p4_admin_set_teacher', { phone: people.math.phone, scope: 'math', subjects: 'math' });
  own('p4_admin_set_teacher', { phone: people.code.phone, scope: 'programming', subjects: 'programming' });
  own('p3_admin_set_role', { phone: people.helper.phone, role: 'assistant' });

  ['sara', 'omar', 'nour', 'hana'].forEach(k => own('admin_group_add', { group: 'Sunday Group', phone: people[k].phone }));
  own('admin_group_add', { group: 'Math Group', phone: people.ali.phone });

  own('admin_followup_save_group', { group: 'Math Group', current_lesson: L.math, hw_lessons: [L.math], watch_deadline_override: '2026-11-25', hw_deadline_override: '2026-11-25' });

  // videos: one locked, one open, one in two parts, and math
  own('admin_set_video', { lesson: L.locked, slot: 'lesson', video_url: 'https://youtu.be/AAAAAAAAAAA', locked: true });
  own('admin_set_video', { lesson: L.locked, slot: 'quiz', video_url: 'https://youtu.be/BBBBBBBBBBB', locked: false });
  own('admin_set_video', { lesson: L.open, slot: 'lesson', video_url: 'https://youtu.be/CCCCCCCCCCC', locked: false });
  own('admin_set_video_parts', { lesson: L.parts, parts: [{ video_url: 'https://youtu.be/DDDDDDDDDDD', title: 'Passwords' }, { video_url: 'https://youtu.be/EEEEEEEEEEE', title: 'Firewalls' }] });
  own('admin_set_video', { lesson: L.parts, slot: 'lesson', locked: false });
  own('admin_set_lesson_lock', { lesson: L.open, locked: false });
  own('admin_set_lesson_lock', { lesson: L.parts, locked: false });
  own('admin_set_video', { lesson: L.math, slot: 'lesson', video_url: 'https://youtu.be/FFFFFFFFFFF', locked: true });

  // quizzes
  const quiz = (lesson, title, subject, questions) => own('admin_set_quiz_content', { lesson, content_json: JSON.stringify({ title, subject, lesson: lesson.split('/').pop(), questions }) });
  const mcq = (qid, prompt, options, correct) => ({ qid, type: 'mcq', prompt, options, correct: [correct], marks: 1 });
  const three = [mcq('1', 'What does a web browser show?', ['Web pages', 'Printers', 'Cables'], 0), mcq('2', 'Which one is a web address?', ['A plug', 'A URL', 'A mouse'], 1), mcq('3', 'HTTPS means the connection is', ['slow', 'printed', 'encrypted'], 2)];
  quiz(L.locked, 'Web Applications', 'programming', three);
  quiz(L.open, 'Information Security', 'programming', [mcq('1', 'A strong password is', ['long', 'your name'], 0), { qid: '2', type: 'written', prompt: 'Explain what a firewall does.', marks: 5, max: 5 }]);
  quiz(L.math, 'Math Quiz', 'math', [mcq('1', 'What is 2 + 3?', ['4', '5', '6'], 1)]);
  own('admin_set_written_models', { lesson: L.open, models: [{ qid: '2', question_id: '2', model_answer: 'It filters traffic.', max_marks: 5, max: 5 }] });

  // homework and a quiz already done, a written answer waiting for a mark
  const sess = k => ({ creds: people[k].creds });
  const send = (k, action, data) => must(be.send(action, data, sess(k)), action + ' ' + k);
  const when = { date: '2026-11-29', start_time: '2026-11-29T10:00:00Z', end_time: '2026-11-29T10:05:00Z' };
  send('sara', 'upload_submission', { name: 'Sara Mahmoud', subject: 'programming', lesson: L.locked.split('/').pop(), lesson_path: L.locked, submission_type: 'graded', score: 4, total: 5,
    answers: [{ id: 'q1', type: 'mcq', prompt: 'Homework question one', chosen: 'a', correct_answer: 'a', is_correct: true }], submitted_time: '2026-11-29T11:00:00Z', date: '2026-11-29', client_id: 'seed-hw-sara-1' });
  send('sara', 'upload_quiz_result', Object.assign({ name: 'Sara Mahmoud', subject: 'programming', lesson: L.open.split('/').pop(), lesson_path: L.open, quiz_title: 'Information Security', client_id: 'seed-quiz-sara-1',
    answers: [{ i: 0, v: 0 }, { i: 1, v: 'It blocks bad traffic.' }], photo_counts: { 2: 1 } }, when));
  send('sara', 'upload_written_image', { kind: 'quiz', lesson_path: L.open, attempt_id: 'seed-quiz-sara-1', question_id: '2', image_id: 'seed-photo-0001', data_base64: JPEG, mime_type: 'image/jpeg' });
  send('omar', 'upload_quiz_result', Object.assign({ name: 'Omar Adel', subject: 'programming', lesson: L.locked.split('/').pop(), lesson_path: L.locked, quiz_title: 'Web Applications', client_id: 'seed-quiz-omar-1',
    answers: [{ i: 0, v: 0 }, { i: 1, v: 0 }, { i: 2, v: 2 }] }, when));

  // one student already paid and was approved, two are waiting
  const ask = (k, lesson, ref) => send(k, 'request_access', { lesson, reference: ref, txn_id: ref.replace(/\D/g, '') + '000000', note: '' });
  own('admin_decide_payment', { payment_id: ask('omar', L.locked, 'wallet 111111').payment_id, decision: 'approve', days: 30 });
  ask('nour', L.locked, 'wallet 222222');
  ask('hana', L.locked, 'wallet 333333');
  own('admin_revenue_set_price', { price: 50 });

  return { be, people };
}

const { be, people } = school();
const t0 = Date.now(), base = be.world.now;
const missing = [];
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', ico: 'image/x-icon', webmanifest: 'application/manifest+json', woff2: 'font/woff2', txt: 'text/plain', xml: 'text/xml' };
const fileFor = p => {
  const clean = path.normalize(decodeURIComponent(p)).replace(/^([\\/]|\.\.)+/, '');
  for (const c of [clean, path.join(clean, 'index.html'), clean + '.html']) {
    const f = path.join(ROOT, c);
    if (f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
};
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const reply = (code, type, body) => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); res.end(body); };
  const json = o => reply(200, 'application/json', JSON.stringify(o));
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    try {
      be.world.now = Math.max(be.world.now, base + (Date.now() - t0));
      if (url.pathname === '/__api') {
        if (req.method !== 'POST') return json(be.get(Object.fromEntries(url.searchParams)));
        return json(be.raw(body, Object.fromEntries(url.searchParams)));
      }
      if (url.pathname === '/__test/world') return json({ now: NOW, lessons: L, people: Object.fromEntries(Object.entries(people).map(([k, p]) => [k, { name: p.name, phone: p.phone, password: p.password, hash: sha256(p.password) }])) });
      if (url.pathname === '/__test/rows') return json(be.rows(url.searchParams.get('tab')));
      if (url.pathname === '/__test/wait') { be.wait({ minutes: Number(url.searchParams.get('minutes')) }); return json({ now: be.world.now }); }
      if (url.pathname === '/__test/tabs') return json(Object.keys(be.snapshot()));
      if (url.pathname === '/__test/telegram') return json(be.telegram().map(m => ({ chat: m.chat, text: m.text })));
      if (url.pathname === '/__test/tree') return json({ tree: siteFiles.map(p => ({ type: 'blob', path: p })) });
      if (url.pathname === '/__test/missing') return json(missing);
      const f = fileFor(url.pathname);
      if (!f) { missing.push(url.pathname); const nf = path.join(ROOT, '404.html'); return reply(404, 'text/html', fs.readFileSync(nf)); }
      const type = TYPES[path.extname(f).slice(1)] || 'application/octet-stream';
      return reply(200, type, fs.readFileSync(f));
    } catch (e) { console.error(e); return json({ ok: false, error: String(e && e.message || e) }); }
  });
});
srv.listen(+process.argv[2] || 0, '127.0.0.1', () => console.log('ready ' + srv.address().port));
