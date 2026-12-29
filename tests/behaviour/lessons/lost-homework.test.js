// "I sent it, but the dashboard says I didn't": finding out what happened to a homework, and putting it back.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quietly, refusedQuietly, unchanged, loseRows, cast, turnedAway, STRANGERS, jpg } = require('./_lessons');

const homework = (be, who, id, o = {}) => has(be.send('upload_submission', Object.assign({ client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, name: who.name, submission_type: 'graded', submitted_time: '2026-11-30T09:59:00Z', answers: [{ id: 'q1', type: 'mcq', is_correct: true }] }, o), who), { ok: true });
const people = () => {
  const be = start({ props: { FF_CAMERA: '1' } }), p = { done: be.student('Done'), lost: be.student('Lost'), photos: be.student('Photos'), none: be.student('Nothing') }; be.siteFiles = [L.prog, L.prog2].reduce((a, l) => a.concat(l + '/index.html', l + '/assignment.html'), []);
  has(be.send('admin_group_add', { group: 'Grade 1', phones: Object.values(p).map(x => x.phone) }, be.owner), { ok: true }); has(be.send('admin_followup_save_group', { group: 'Grade 1', weekday: 4, time: '18:00', review_lessons: [L.prog] }, be.owner), { ok: true });
  homework(be, p.done, 'homework-done'); homework(be, p.lost, 'homework-lost'); loseRows(be, 'Submissions', p.lost.phone);
  has(be.send('upload_written_image', { kind: 'assignment', lesson_path: L.prog, attempt_id: 'homework-photos', question_id: 'w1', image_id: 'image-0001', data_base64: jpg() }, p.photos), { ok: true }); return { be, p };
};
const ask = (be, o = {}, who) => be.send('p3_admin_diagnose_submissions', o, who || be.owner);

describe('finding out what happened to a missing homework', () => {
  it('says for each student whether it can be put back, only its photos arrived, or nothing did', () => {
    const { be, p } = people(), r = quietly(be, () => ask(be)); has(r.summary, { expected: 4, done: 1, missing: 3, case_A: 1, case_B: 1, case_C: 1, missing_due_passed: 0 });
    eq(r.items.map(i => [i.student, i.name, i.group, i.lesson, i.case, i.due, i.due_passed]), [[p.lost.phone, 'Lost', 'Grade 1', L.prog, 'A', '2026-12-02', false], [p.photos.phone, 'Photos', 'Grade 1', L.prog, 'B', '2026-12-02', false], [p.none.phone, 'Nothing', 'Grade 1', L.prog, 'C', '2026-12-02', false]]); eq(r.h2, []);
  });

  it('counts a homework as late only after its last day', () => { const { be } = people(); be.wait({ days: 1 }); eq([be.today(), ask(be).summary.missing_due_passed], ['2026-12-02', 0]); be.wait({ days: 1 }); eq(ask(be).summary.missing_due_passed, 3); });

  it('does not ask for a homework that is optional', () => { const { be } = people(); be.send('admin_set_requirement', { lesson: L.prog, homework_required: false }, be.owner); has(ask(be).summary, { expected: 0, missing: 0 }); });

  it('points out a group lesson that is not on the site', () => { const { be } = people(); be.send('admin_followup_save_group', { group: 'Grade 1', weekday: 4, time: '18:00', review_lessons: [L.prog, 'programming/baccalaureate/grade-1-secondary/typo'] }, be.owner); eq(ask(be).h2.map(h => h.lesson), ['programming/baccalaureate/grade-1-secondary/typo']); });

  it('writes the report to its own tab when asked, replacing the last one', () => {
    const { be } = people(); ask(be, { write_report: true }); eq(be.columns('RecoveryReport'), ['checked_at', 'kind', 'student', 'name', 'group', 'lesson', 'case', 'due', 'due_passed', 'detail']); const kinds = () => be.rows('RecoveryReport').map(r => r.kind + (r.name || '')); eq(kinds(), ['summary', 'h3', 'missingLost', 'missingPhotos', 'missingNothing']); be.runJob('p3_diagnose_submissions'); eq(kinds().length, 5);
  });

  it('is for the owner and his Quiz Maker only', () => { const be = start(), p = cast(be, 'programming'); ['p3_admin_diagnose_submissions', 'p3_admin_restore_submissions'].forEach(a => turnedAway(be, p, STRANGERS.concat('teacher', 'assistant', 'helper'), a, { dry_run: false, write_report: true })); has(ask(be, {}, be.app), { ok: true }); });
});

describe('putting back what is still on Drive', () => {
  const restore = (be, o = {}) => be.send('p3_admin_restore_submissions', o, be.owner);

  it('counts first, and writes only when told to', () => {
    const { be, p } = people(); [{}, { dry_run: true }].forEach(o => has(unchanged(be, () => restore(be, o)), { ok: true, dry_run: true, days: 30, quiz_rows: 0, submission_rows: 1, stopped_early: false })); has(restore(be, { dry_run: false }), { dry_run: false, submission_rows: 1 });
    const row = be.rows('Submissions').find(r => r.student_id === p.lost.phone); has(row, { name: 'Lost', lesson: last(L.prog), submission_type: 'graded', submitted_time: '2026-11-30 11:59:00', score: 1, total: 1 }); has(ask(be).summary, { done: 2, case_A: 0 }); has(restore(be, { dry_run: false }), { submission_rows: 0 }); eq(be.rows('AuditLog').filter(r => r.action === 'p3_restore_submissions').length, 2);
  });

  it('looks at the last thirty days unless told otherwise', () => { const { be } = people(); be.wait({ days: 31 }); has(restore(be), { submission_rows: 0 }); has(restore(be, { days: 40 }), { days: 40, submission_rows: 1 }); has(restore(be, { days: 0 }), { days: 0, submission_rows: 1 }); });
});

describe('entering a homework by hand', () => {
  const add = (be, who, o = {}) => be.send('p3_admin_backfill_submission', Object.assign({ student: who.phone, lesson: L.prog, score: 7.5, total: 10 }, o), be.owner);

  it('saves one ordinary homework row that says it was entered by hand', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); has(add(be, { phone: '+201000000002' }, { note: 'على الواتساب' }), { ok: true, subject: 'programming', lesson: last(L.prog), score: 7.5, total: 10 }); const rows = be.rows('Submissions'); eq(rows.length, 1);
    has(rows[0], { student_id: '01000000002', name: 'Sara', subject: 'programming', lesson: last(L.prog), submission_type: 'graded', note: 'manual-backfill: على الواتساب', date: '2026-12-01', submitted_time: '2026-12-01 12:00:00', score: 7.5, total: 10, answers_json: '[]', source: 'manual-backfill', lesson_path: L.prog });
    eq(be.send('get_my_results', {}, sara).submissions.length, 1); eq(be.rows('AuditLog').filter(r => r.action === 'p3_admin_backfill_submission').length, 1); has(quietly(be, () => add(be, sara)), { ok: true, duplicate: true });
  });

  it('does not add a second one beside a homework that is there, unless told to', () => { const be = start(), sara = be.student('Sara'); homework(be, sara, 'homework-0001'); refused(unchanged(be, () => add(be, sara)), /already/); has(add(be, sara, { force: true }), { ok: true }); eq(be.rows('Submissions').length, 2); has(add(be, sara, { lesson: L.prog2 }), { ok: true }); });

  it('refuses an unknown student, a lesson without its subject and an impossible score', () => {
    const be = start(), sara = be.student('Sara'); refusedQuietly(be, () => add(be, { phone: '01012345678' }), /No student/); refusedQuietly(be, () => add(be, { phone: '0100' }), /phone/); refusedQuietly(be, () => add(be, sara, { lesson: '' }), /lesson/); refusedQuietly(be, () => add(be, sara, { lesson: 'only-a-name' }), /subject/);
    [{ score: 11 }, { score: -1 }, { score: 'x' }, { score: 0, total: 0 }, { total: undefined }].forEach(o => refusedQuietly(be, () => add(be, sara, o), /score/)); has(add(be, sara, { lesson: 'only-a-name', subject: 'Math' }), { subject: 'math', lesson: 'only-a-name' });
  });

  it('is for the owner and his Quiz Maker only', () => { const be = start(), p = cast(be, 'programming'); turnedAway(be, p, STRANGERS.concat('teacher', 'assistant', 'helper'), 'p3_admin_backfill_submission', { student: p.student.phone, lesson: L.prog, score: 1, total: 1 }); });
});
finish();
