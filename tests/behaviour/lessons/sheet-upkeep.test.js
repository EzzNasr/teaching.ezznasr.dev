// The owner's own tools, started by hand in the editor, that check, tidy, repair and back up the sheets.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { L, last, quietly, unchanged, loseRows } = require('./_lessons');

const Q = ['student_id', 'name', 'subject', 'lesson', 'quiz_title', 'date', 'start_time', 'end_time', 'score', 'total', 'questions_json', 'dedupe_key', 'lesson_path'];
const S = ['student_id', 'name', 'subject', 'lesson', 'submission_type', 'text', 'text_truncated', 'url', 'note', 'file_id', 'file_name', 'date', 'submitted_time', 'score', 'total', 'answers_json', 'dedupe_key', 'lesson_path'];
const q = o => Object.assign({ student_id: '01000000002', name: 'Sara', subject: 'programming', lesson: last(L.prog), quiz_title: 'Quiz', date: '2026-11-20', start_time: '2026-11-20 18:00:00', end_time: '2026-11-20 18:10:00', score: 3, total: 5, questions_json: '[]' }, o);
const s = o => Object.assign({ student_id: '01000000002', name: 'Sara', subject: 'programming', lesson: last(L.prog), submission_type: 'text', text: 'answer', text_truncated: false, date: '2026-11-20', submitted_time: '2026-11-20 18:00:00', answers_json: '[]' }, o);
const seedQ = (be, list, heads) => be.seed('QuizResults', heads || Q, list, 'DATA'), seedS = (be, list) => be.seed('Submissions', S, list, 'DATA');
const hand = (be, who, id, o = {}) => has(be.send('upload_quiz_result', Object.assign({ client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Quiz', name: who.name, start_time: '2026-11-30T09:50:00Z', end_time: '2026-11-30T09:59:00Z', score: 2, total: 3, questions: [{ question: 'a', is_correct: true }] }, o), who), { ok: true });
const homework = (be, who, id, o = {}) => has(be.send('upload_submission', Object.assign({ client_id: id, subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, name: who.name, submission_type: 'text', text: 'answer', submitted_time: '2026-11-30T09:59:00Z' }, o), who), { ok: true });
const wipe = (be, tab, where) => be.edit(tab, where, Object.fromEntries(be.columns(tab).map(c => [c, ''])));        // a row whose cells were all cleared
const copies = (be, pattern) => be.files().filter(f => pattern.test(f.name)).map(f => f.name), log = be => be.world.logs.join('\n');

describe('removing results that were saved twice', () => {
  const doubled = () => {
    const be = start(); seedQ(be, [q({ score: 3 }), q({ student_id: '1000000002', score: 4 }), q({ student_id: '01000000003', name: 'Mona' }), q({ start_time: '2026-11-20 19:00:00' }), q({ lesson: 'other' }), q({ start_time: '' }), q({ start_time: '' })]);
    seedS(be, [s(), s({ submitted_time: '2026-11-20 18:01:30' }), s({ submitted_time: '2026-11-20 18:10:00' }), s({ text: 'different' }), s({ student_id: '01000000003' }), s({ submission_type: 'graded', answers_json: '[1]' }), s({ submission_type: 'graded', answers_json: '[2]' })]); return be;
  };

  it('a preview changes nothing and says how many there are', () => { const be = doubled(); quietly(be, () => be.runJob('previewDuplicates')); ok(/QuizResults: 7 data rows \| 1 duplicates/.test(log(be)) && /Submissions: 7 data rows \| 1 duplicates/.test(log(be)), log(be)); });

  it('keeps the first of each and everything that is not really the same, after making a copy of the file', () => {
    const be = doubled(); be.runJob('removeDuplicates'); eq(be.rows('QuizResults').map(r => [r.student_id, r.lesson, r.start_time, r.score]), [['01000000002', last(L.prog), '2026-11-20 18:00:00', 3], ['01000000003', last(L.prog), '2026-11-20 18:00:00', 3], ['01000000002', last(L.prog), '2026-11-20 19:00:00', 3], ['01000000002', 'other', '2026-11-20 18:00:00', 3], ['01000000002', last(L.prog), '', 3], ['01000000002', last(L.prog), '', 3]]);
    eq(be.rows('Submissions').map(r => [r.student_id, r.text, r.submitted_time.slice(11), r.answers_json]), [['01000000002', 'answer', '18:00:00', '[]'], ['01000000002', 'answer', '18:10:00', '[]'], ['01000000002', 'different', '18:00:00', '[]'], ['01000000003', 'answer', '18:00:00', '[]'], ['01000000002', 'answer', '18:00:00', '[1]'], ['01000000002', 'answer', '18:00:00', '[2]']]);
    eq(copies(be, /^Backup/), ['Backup before dedupe 2026-12-01 12:00:00']); const after = be.snapshot(); be.runJob('removeDuplicates'); eq(be.snapshot(), after);
  });

  it('several doubles and empty rows spread over the sheet: exactly those go, and every real result stays', () => {
    const be = start(), who = n => '0100000001' + n, one = (make, n, o) => make(Object.assign({ student_id: who(n), name: 'Student ' + n }, o));
    const order = [1, 2, 1, 3, 2, 2, 4, 9, 5, 3, 6, 1, 7];                       // 9 is emptied below; the second time a number comes it is a double
    seedQ(be, order.map((n, i) => one(q, n, { score: i }))); seedS(be, order.map((n, i) => one(s, n, { note: 'row ' + i }))); wipe(be, 'QuizResults', { student_id: who(9) }); wipe(be, 'Submissions', { student_id: who(9) });
    be.runJob('removeDuplicates'); eq(be.rows('QuizResults').map(r => [r.name, r.score]), [['Student 1', 0], ['Student 2', 1], ['Student 3', 3], ['Student 4', 6], ['Student 5', 8], ['Student 6', 10], ['Student 7', 12]]);
    eq(be.rows('Submissions').map(r => [r.name, r.note]), [['Student 1', 'row 0'], ['Student 2', 'row 1'], ['Student 3', 'row 3'], ['Student 4', 'row 6'], ['Student 5', 'row 8'], ['Student 6', 'row 10'], ['Student 7', 'row 12']]);
    be.world.logs.length = 0; be.runJob('previewDuplicates'); eq((log(be).match(/7 data rows \| 0 duplicates \| 0 blank/g) || []).length, 2, log(be));
  });

  it('clears away empty rows', () => { const be = start(); seedQ(be, [q(), q({ student_id: '01000000003' }), q({ student_id: '01000000004' })]); wipe(be, 'QuizResults', { student_id: '01000000003' }); be.runJob('removeDuplicates'); ok(/3 data rows \| 0 duplicates \| 1 blank/.test(log(be)), log(be)); be.world.logs.length = 0; be.runJob('previewDuplicates'); ok(/2 data rows \| 0 duplicates \| 0 blank/.test(log(be)), log(be)); });
});

describe('tidying the result sheets', () => {
  it('turns dates and phone numbers that Sheets changed back into text, and touches nothing else', () => {
    const be = start(); seedQ(be, [q({ student_id: 1000000002, date: new Date('2026-11-19T22:00:00Z'), start_time: new Date('2026-11-20T16:00:00Z'), end_time: '2026-11-20T16:10:00.000Z' }), q()]); be.runJob('tidySheets');
    const [a, b] = be.rows('QuizResults'); has(a, { student_id: '01000000002', date: '2026-11-20', start_time: '2026-11-20 18:00:00', end_time: '2026-11-20 18:10:00', score: 3, total: 5 }); has(b, q());
  });

  it('results can still be saved afterwards, however many come', () => { const be = start(), sara = be.student('Sara'); hand(be, sara, 'attempt-0000'); be.runJob('tidySheets'); for (let i = 1; i <= 30; i++) hand(be, sara, 'attempt-00' + (10 + i)); eq(be.rows('QuizResults').length, 31); });
});

describe('a sheet with the same column twice', () => {
  const twice = () => { const be = start(); seedQ(be, [q({ questions_json: '[1]' }), q({ student_id: '01000000003', questions_json: '[2]' })], Q.slice(0, 11).concat('questions_json', 'dedupe_key', 'lesson_path')); return be; };

  it('is folded into one column without losing a value', () => { const be = twice(); be.edit('QuizResults', { student_id: '01000000003' }, { questions_json: '' }); be.runJob('repairLayout'); eq(be.columns('QuizResults'), Q); eq(be.rows('QuizResults').map(r => r.questions_json), ['[1]', '[2]']); });

  it('several repeated columns are all folded, and every other column keeps its own values', () => {
    const be = start(), heads = Q.slice(0, 2).concat('name', Q.slice(2, 5), 'lesson', Q.slice(5, 11), 'questions_json', 'score', Q.slice(11)), list = [q({ dedupe_key: 'c:1', lesson_path: L.prog }), q({ student_id: '01000000003', name: 'Mona', score: 4, questions_json: '[2]', dedupe_key: 'c:2', lesson_path: L.prog })];
    seedQ(be, list, heads); be.edit('QuizResults', { student_id: '01000000003' }, { name: '', questions_json: '' }); be.runJob('repairLayout'); eq(be.columns('QuizResults'), Q); eq(be.rows('QuizResults'), list);
  });

  it('until it is folded, a value that is only in the second copy is still shown', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); seedQ(be, [q()], Q.slice(0, 11).concat('quiz_title', 'score', Q.slice(11))); be.edit('QuizResults', { student_id: sara.phone }, { quiz_title: '', score: '' });
    [be.send('get_my_results', {}, sara), be.send('admin_get_all', {}, be.owner)].forEach(r => { eq(r.quiz_results.length, 1); has(r.quiz_results[0], { quiz_title: 'Quiz', score: 3, total: 5 }); });
  });

  it('is left alone when the two columns disagree', () => { const be = twice(); be.edit('QuizResults', { student_id: '01000000003' }, { questions_json: '[3]' }); quietly(be, () => be.runJob('repairLayout')); ok(/NOT changed/.test(log(be))); });
});

describe('putting back results that were deleted from the sheet', () => {
  it('brings back every quiz and homework that still has its file on Drive, once', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }), mona = be.student('Mona'); hand(be, sara, 'attempt-0001'); hand(be, mona, 'attempt-0002'); homework(be, sara, 'homework-0001', { note: 'n' }); homework(be, mona, 'homework-0002', { submission_type: 'url', text: undefined, url: 'https://example.test/x' });
    const drop = r => { const o = Object.assign({}, r); delete o.dedupe_key; delete o.lesson_path; return o; }, one = (tab, phone) => be.rows(tab).filter(r => r.student_id === phone).map(drop), quizBefore = one('QuizResults', sara.phone), hwBefore = one('Submissions', mona.phone), monaBefore = one('QuizResults', mona.phone);
    quietly(be, () => be.runJob('restoreAllFromDrive')); loseRows(be, 'QuizResults', sara.phone); loseRows(be, 'Submissions', mona.phone); eq([one('QuizResults', sara.phone), one('Submissions', mona.phone)], [[], []]);
    be.runJob('restoreAllFromDrive'); eq(one('QuizResults', sara.phone), quizBefore); eq(one('Submissions', mona.phone), hwBefore); eq(one('QuizResults', mona.phone), monaBefore); eq([be.rows('QuizResults').length, be.rows('Submissions').length], [2, 2]); quietly(be, () => be.runJob('restoreAllFromDrive'));
  });
});

describe('a result that was put back', () => {
  const again = (be, who) => be.send('upload_quiz_result', { client_id: 'attempt-0001', subject: 'programming', lesson: last(L.prog), lesson_path: L.prog, quiz_title: 'Quiz', name: who.name, start_time: '2026-11-30T09:50:00Z', end_time: '2026-11-30T09:59:00Z', score: 2, total: 3, questions: [{ question: 'a', is_correct: true }] }, who);

  it('is the same row as before, so the phone sending it once more adds nothing', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); hand(be, sara, 'attempt-0001'); homework(be, sara, 'homework-0001');
    const before = [be.rows('QuizResults'), be.rows('Submissions')]; loseRows(be, 'QuizResults', sara.phone); loseRows(be, 'Submissions', sara.phone);
    be.runJob('restoreAllFromDrive'); eq([be.rows('QuizResults'), be.rows('Submissions')], before);
    has(again(be, sara), { ok: true, duplicate: true }); eq(be.rows('QuizResults').length, 1);
  });

  it('is not added next to a homework the teacher has marked since, or a very long one', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, 'attempt-0001'); homework(be, sara, 'homework-0001', { submission_type: 'graded', text: undefined, answers: [{ type: 'written', question: 'a' }] }); homework(be, sara, 'homework-0002', { text: 'long '.repeat(12000) });
    be.edit('Submissions', { submission_type: 'graded' }, { answers_json: '[{"type":"written","question":"a","marks":4}]' });
    quietly(be, () => be.runJob('restoreAllFromDrive')); eq(be.rows('Submissions').length, 2);
  });
});

describe('the shorter buttons', () => {
  it('one looks for lost results of the last thirty days only', () => {
    const be = start(), sara = be.student('Sara'); hand(be, sara, 'attempt-old1'); be.wait({ days: 25 }); hand(be, sara, 'attempt-new1', { start_time: '2026-12-25T09:50:00Z', end_time: '2026-12-25T09:59:00Z' }); be.wait({ days: 10 });
    loseRows(be, 'QuizResults', sara.phone); be.runJob('restoreLast30Days'); eq(be.rows('QuizResults').map(r => r.date), ['2026-12-25']); be.runJob('restoreAllFromDrive'); eq(be.rows('QuizResults').map(r => r.date).sort(), ['2026-11-30', '2026-12-25']);
  });

  it('one removes doubles and tidies in one go', () => { const be = start(); seedQ(be, [q({ student_id: 1000000002 }), q()]); be.runJob('cleanEverything'); eq(be.rows('QuizResults').map(r => [r.student_id, r.score]), [['01000000002', 3]]); });
});

describe('fixing everything with one button', () => {
  it('makes a copy, puts back what was lost this month, removes doubles and tidies', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); hand(be, sara, 'attempt-0001'); homework(be, sara, 'homework-0001'); seedQ(be, [q({ student_id: 1000000003 }), q({ student_id: '01000000003' })]); loseRows(be, 'QuizResults', sara.phone); be.runJob('fixEverything');
    eq(be.rows('QuizResults').map(r => r.student_id).sort(), ['01000000002', '01000000003']); eq(be.rows('Submissions').length, 1); eq(copies(be, /^Backup before fixEverything/).length, 1);
  });
});

describe('text that Sheets turned into something else', () => {
  const damaged = () => { const be = start(), sara = be.student('Sara'); be.world.books.STUDENTS.getSheetByName('Students').getRange(2, 1, 5, 8).setNumberFormat('General'); be.edit('Students', { phone: sara.phone }, { display_name: 123, parent_phone: 1100000009 }); seedQ(be, [q({ student_id: 1000000002, name: 45 }), q()]); return { be, sara }; };

  it('the check counts the damaged cells and changes nothing', () => { const { be } = damaged(); eq(unchanged(be, () => be.runJob('auditSheets')), 4); ok(/01100000009/.test(log(be))); });

  it('the repair makes a copy of both files, then turns them back into text with their leading 0', () => {
    const { be, sara } = damaged(); be.runJob('repairSheets'); has(be.rows('Students').find(r => r.phone === sara.phone), { display_name: '123', parent_phone: '01100000009' }); has(be.rows('QuizResults')[0], { student_id: '01000000002', name: '45', score: 3 });
    eq(copies(be, /^Backup before repairSheets/).sort(), ['Backup before repairSheets - Quiz data - 2026-12-01 12:00:00', 'Backup before repairSheets - Students - 2026-12-01 12:00:00']); eq(be.runJob('auditSheets'), 0);
  });

  it('after the one-time setup, what the owner types into a text column by hand stays text', () => { const be = start(), sara = be.student('Sara'); be.world.books.STUDENTS.getSheetByName('Students').getRange(2, 1, 5, 8).setNumberFormat('General'); be.runJob('setupSheets'); be.edit('Students', { phone: sara.phone }, { display_name: 123 }); eq(be.rows('Students').find(r => r.phone === sara.phone).display_name, '123'); eq(['QuizResults', 'Submissions'].map(be.columns), [Q, S]); });
});

describe('two accounts that look like the same person', () => {
  it('are listed, with results that belong to nobody, and nothing is changed', () => {
    const be = start(); be.student('Sara', { phone: '01000000002' }); be.runJob('setupSheets'); be.seed('Students', [], [{ phone: '+201000000002', display_name: 'Sara again' }, { phone: '0000002', display_name: 'Short' }]); seedQ(be, [q({ student_id: '01055555555' })]);
    be.world.logs.length = 0; quietly(be, () => be.runJob('findPhoneCollisions')); ok(/1 duplicate account/.test(log(be)) && /DUPLICATE ACCOUNT.*Sara.*Sara again/.test(log(be)) && /2 shared-tail pair/.test(log(be)) && /1 id\(s\) with no student/.test(log(be)), log(be));
  });
});

describe('the weekly backup', () => {
  it('copies both files into one folder, and keeps the newest four of each', () => {
    const be = start(), sara = be.student('Sara'); for (let i = 0; i < 6; i++) { be.runJob('weeklyBackup'); be.wait({ days: 7 }); }
    const days = ['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05']; eq(copies(be, /^Weekly backup/).sort(), [].concat(...['Quiz data', 'Students'].map(n => days.map(d => 'Weekly backup - ' + n + ' - ' + d)))); eq(new Set(be.files().map(f => f.folder.id)).size, 1); eq(be.files()[0].folder.name, 'Teaching / Backups (automatic)'); ok(sara);
  });

  it('never removes another file from that folder', () => { const be = start(); be.runJob('weeklyBackup'); const folder = be.files()[0].folder; folder.createFile(be.files()[0].blob).setName('My own notes'); for (let i = 0; i < 5; i++) { be.wait({ days: 7 }); be.runJob('weeklyBackup'); } eq(copies(be, /My own notes/).length, 1); });

  it('is scheduled once for Sunday at three, however often it is set up, beside the other schedules', () => {
    const be = start(); be.world.triggers.push({ fn: 'other', getHandlerFunction: () => 'other' }); be.runJob('installWeeklyBackupTrigger'); be.runJob('installWeeklyBackupTrigger'); eq(be.world.triggers.map(t => [t.fn, t.onWeekDay, t.atHour]), [['other', undefined, undefined], ['weeklyBackup', 'SUNDAY', 3]].map(x => x.map(y => (y === undefined ? null : y))));
  });
});
finish();
