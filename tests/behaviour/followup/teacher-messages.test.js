// A teacher sends quiz marks, or a reminder to those who have not solved it, to their own students' WhatsApp.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { PHONE, FLAGS, device, ownerAssistant, teacherAssistant, allRefused, key, lesson, solveQuiz, addTo, must } = require('./_people');

const A = 'math/baccalaureate/grade-2-secondary/algebra', S = 'science/baccalaureate/grade-2-secondary/cells';
const setup = o => {
  const be = start({ props: Object.assign({ WA_MODE: 'live' }, PHONE, FLAGS, o) }), t = be.teacher('Mr. Adam', 'math'), sara = be.student('سارة'), omar = be.student('Omar'), other = be.student('Other'); lesson(be, A, { title: 'Algebra 1' }); lesson(be, S, { title: 'Cells' }); addTo(be, 'Math', [sara, omar], t);
  solveQuiz(be, sara, A, 5, 10, { quiz_title: 'Algebra 1' }); be.wait({ hours: 1 }); solveQuiz(be, sara, A, 9, 10, { quiz_title: 'Algebra 1' }); solveQuiz(be, sara, S, 1, 10, { quiz_title: 'Cells' }); solveQuiz(be, other, S, 2, 10, { quiz_title: 'Cells' });
  return { be, t, sara, omar, other };
};
const tq = (be, a, d, who) => be.send('admin_fu2_tq_' + a, d || {}, who);
const quiz = (be, t) => tq(be, 'quizzes', {}, t).quizzes[0].id;
const send = (x, o, who) => tq(x.be, 'queue', Object.assign({ quiz: quiz(x.be, x.t), template: '{name}: {mark}/{out_of} = {percent} {quiz} {teacher}', send_to: 'parents' }, o), who || x.t);
const out = be => be.rows('WaOutbox');
const number = (be, t, name) => be.edit('Students', { phone: t.phone }, { wa_session: name });

describe('quiz marks', () => {
  it("lists the teacher's own quizzes and students with their latest mark", () => {
    const { be, t, sara } = setup(), l = tq(be, 'quizzes', {}, t); has(l, { ok: true, kind: 'marks', unclear: 0, is_default: true }); eq(l.quizzes.map(q => [q.title, q.subject, q.takers, q.last_date]), [['Algebra 1', 'math', 1, '2026-12-01']]); eq(l.template, l.default_template); const m = tq(be, 'marks', { quiz: l.quizzes[0].id }, t);
    eq(m.rows, [{ student_key: key(sara), name: 'سارة', mark: 9, out_of: 10, percent: 90, date: '2026-12-01', has_parent: true, has_phone: true, sent: {} }]); eq(m.left_out, { unclear: 0 }); eq(tq(be, 'quizzes', {}, be.owner).quizzes.length, 2);
  });
  it("goes to the parent from that teacher's own number, once", () => {
    const x = setup(), { be, t, sara } = x; number(be, t, 'adam-01'); has(send(x), { ok: true, kind: 'marks', mode: 'live', queued: 1, skipped: [] }); has(out(be)[0], { mode: 'live', event: 'quiz_marks', to: '2' + sara.parent, student_key: key(sara), text: 'سارة: 9/10 = 90% Algebra 1 Mr. Adam', teacher_id: key(t), status: 'queued' }); ok(/quiz-marks-parents:/.test(out(be)[0].log_items)); eq(tq(be, 'marks', { quiz: quiz(be, t) }, t).rows[0].sent.parents.status, 'queued');
    has(send(x), { queued: 0 }); eq(out(be).length, 1); const c = be.send('admin_fu2_wa_claim', {}, device); eq(c.items.map(i => [i.to, i.session]), [['2' + sara.parent, 'adam-01']]); be.send('admin_fu2_wa_report', { results: [{ id: c.items[0].id, ok: true }] }, device); eq(tq(be, 'marks', { quiz: quiz(be, t) }, t).rows[0].sent.parents.status, 'sent'); has(send(x, { template: 'new words {name}' }), { queued: 0 });
  });
  it('waits, and never leaves from another number, until the teacher has one', () => { const x = setup(), { be, t } = x; eq(tq(be, 'quizzes', {}, t).wa, { mode: 'live', ready: false }); has(send(x), { queued: 1 }); eq(be.send('admin_fu2_wa_claim', {}, device).items, []); eq(out(be)[0].status, 'queued'); number(be, t, 'adam-01'); eq(tq(be, 'quizzes', {}, t).wa.ready, true); eq(be.send('admin_fu2_wa_claim', {}, device).items.map(i => i.session), ['adam-01']); });
  it('to the student, or to both as two messages', () => { const x = setup(); eq(send(x, { audience: 'students' }).queued, 1); eq(out(x.be)[0].to, '2' + x.sara.phone); eq(send(x, { audience: 'both', template: 'x {name}' }).queued, 1); eq(out(x.be).map(r => r.to), ['2' + x.sara.phone, '2' + x.sara.parent]); });
  it('a test goes to the test number and counts for nobody', () => { const x = setup(); has(send(x, { send_to: undefined }), { mode: 'test', queued: 1 }); number(x.be, x.t, 'adam-01'); const c = x.be.send('admin_fu2_wa_claim', {}, device).items; eq(c.map(i => i.to), [PHONE.WA_TEST_TO]); ok(/TEST/.test(c[0].text)); eq(tq(x.be, 'marks', { quiz: quiz(x.be, x.t) }, x.t).rows[0].sent, {}); has(send(x), { mode: 'live', queued: 1 }); });
  it('a preview queues nothing', () => { const x = setup(), r = x.be.savedDuring(() => send(x, { dry_run: true, template: '{name} {date} {mystery}' })); eq(r.saved, false); eq(r.result.preview, [{ name: 'سارة', to: 'parent', text: 'سارة 2026-12-01 {mystery}' }]); });
  it('a student without a usable parent number is named, not sent', () => { const x = setup(); x.be.edit('Students', { phone: x.sara.phone }, { parent_phone: '' }); eq(send(x).skipped, [{ name: 'سارة', to: 'parent', reason: 'no parent number' }]); x.be.edit('Students', { phone: x.sara.phone }, { parent_phone: x.sara.phone }); eq(send(x).skipped[0].reason, "parent number is the student's own"); eq(out(x.be), []); });
  it('one student who is not theirs, or a foreign quiz, stops everything', () => {
    const x = setup(), foreign = tq(x.be, 'quizzes', {}, x.be.owner).quizzes.find(q => q.subject === 'science').id; [{ students: [key(x.sara), key(x.other)] }, { students: [key(x.omar)] }, { quiz: foreign }, { quiz: '' }, { students: 'all' }, { students: [] }, { template: ' ' }, { template: 'x'.repeat(801) }, { audience: 'world' }, { send_to: 'live' }, { kind: 'other' }].forEach(o => { const r = x.be.savedDuring(() => send(x, o)); refused(r.result, null, JSON.stringify(o).slice(0, 60)); eq(r.saved, false); }); refused(tq(x.be, 'marks', { quiz: foreign }, x.t)); eq(send(x, { students: [key(x.sara)] }).queued, 1);
  });
});

describe('the message a teacher keeps', () => {
  it('is their own, apart for marks and reminders, and can go back to the first one', () => { const x = setup(), u = x.be.teacher('U', 'science'), save = (d, who) => tq(x.be, 'template', d, who || x.t); has(save({ template: 'أهلاً {name}' }), { ok: true, kind: 'marks', template: 'أهلاً {name}', is_default: false }); eq(tq(x.be, 'quizzes', {}, x.t).template, 'أهلاً {name}'); eq(tq(x.be, 'quizzes', { kind: 'unsolved' }, x.t).is_default, true); eq(tq(x.be, 'quizzes', {}, u).is_default, true); save({ kind: 'unsolved', template: 'حل {link}' }); eq(tq(x.be, 'quizzes', { kind: 'unsolved' }, x.t).template, 'حل {link}'); eq(save({ reset: true }).is_default, true); refused(save({ template: '' })); refused(save({ kind: 'unsolved', template: 'your mark {mark}' }), /mark/); });
});

describe('those who have not solved it', () => {
  const U = { kind: 'unsolved', quiz: A }, list = (x, who) => tq(x.be, 'marks', U, who || x.t);
  const grant = (be, s, path) => must(be.send('admin_grant_access', { phone: s.phone, scope: path || A, never: true }, be.owner));
  const ready = () => { const x = setup(); [x.sara, x.omar].forEach(s => grant(x.be, s)); return x; };
  it('are the students of that grade who can open the lesson and have no result', () => {
    const x = ready(), one = x.be.student('Junior', { year: 'Senior 1' }), none = x.be.student('No access'); addTo(x.be, 'Math', [one, none], x.t); grant(x.be, one); eq(tq(x.be, 'quizzes', { kind: 'unsolved' }, x.t).quizzes, [{ id: A, title: 'Algebra 1', subject: 'math', lesson: A }]); const r = list(x); eq(r.rows, [{ student_key: key(x.omar), name: 'Omar', has_parent: true, has_phone: true, sent: {} }]); has(r, { expected: 2, left_out: { other_grade: 1, no_year: 0, unclear: 0 }, quiz_locked: false }); eq(r.quiz.link, 'https://teaching.ezznasr.dev/' + A + '/quiz'); solveQuiz(x.be, x.omar, A, 1, 10, { quiz_title: 'Algebra 1' }); eq(list(x).rows, []);
  });
  it('get a reminder with the link; one who solves it meanwhile is left out', () => { const x = ready(), go = o => send(x, Object.assign({}, U, { template: '{name} {link}' }, o)); eq(go({ students: [key(x.omar), key(x.sara)] }).skipped.map(s => s.name), ['سارة']); has(out(x.be)[0], { event: 'quiz_unsolved', to: '2' + x.omar.parent, text: 'Omar https://teaching.ezznasr.dev/' + A + '/quiz', teacher_id: key(x.t) }); eq(go().queued, 0); refused(go({ template: '{mark}' })); refused(go({ students: [key(x.other)] })); eq(list(x).rows[0].sent.parents.status, 'queued'); });
  it('nobody is listed while the quiz is locked', () => { const x = ready(); must(x.be.send('admin_set_quiz_lock', { lesson: A, locked: true }, x.be.owner)); has(list(x), { quiz_locked: true, rows: [] }); });
  it("another subject's quiz is not theirs", () => { const x = ready(); [S, 'math/none', ''].forEach(q => { refused(tq(x.be, 'marks', { kind: 'unsolved', quiz: q }, x.t)); refused(send(x, { kind: 'unsolved', quiz: q, template: 'x' })); }); });
});

describe('who may send', () => {
  it('teachers for themselves and the owner; nobody else', () => { const x = setup(), no = { nobody: null, student: x.sara, helper: ownerAssistant(x.be), ta: teacherAssistant(x.be, x.t) }, q = quiz(x.be, x.t); [['quizzes', {}], ['marks', { quiz: q }], ['queue', { quiz: q, template: '{name}' }], ['template', { template: 'x' }]].forEach(([a, d]) => allRefused(x.be, no, 'admin_fu2_tq_' + a, d)); has(send(x, {}, x.be.owner), { queued: 1 }); eq(out(x.be)[0].teacher_id, 'owner'); });
});
finish();
