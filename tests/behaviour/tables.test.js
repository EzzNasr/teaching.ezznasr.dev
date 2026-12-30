// The data layer itself (Tables.gs): what every part of the backend may rely on. A new database must pass the same checks.
'use strict';
const { start, describe, it, eq, ok, finish } = require('./_backend');

// The one place a test talks to a backend function: db_ is the interface a new database has to offer.
const table = (be, name) => be.runJob('db_', name);

describe('the data layer', () => {
  it('a table nobody has used yet is empty, and reading it creates nothing', () => {
    const be = start(), t = table(be, 'Payments');
    eq([t.exists(), t.rows(), t.objects(), t.count(), t.row(2)], [false, [], [], 0, null]);
    eq(be.hasTab('Payments'), false);
  });

  it('adding a row creates the tab with its columns and keeps every value as it was typed', () => {
    const be = start();
    table(be, 'Payments').add({ payment_id: 'P1', phone: '01000000002', note: '=1+1', reference: '0045', status: 'pending', created_at: '2026-12-01 10:00:00' });
    eq(be.columns('Payments').slice(0, 9), ['payment_id', 'phone', 'name', 'scope', 'reference', 'note', 'status', 'created_at', 'decided_at']);
    const r = be.rows('Payments')[0];
    eq([r.phone, r.note, r.reference, r.created_at, r.name], ['01000000002', '=1+1', '0045', '2026-12-01 10:00:00', '']);
  });

  it('the teacher an assistant belongs to keeps the first 0 of the number', () => {
    const be = start(), t = table(be, 'Students');
    t.prepare(['role', 'teacher_scope', 'assistant_of', 'wa_session']);
    const n = t.add({ phone: '01000000011', display_name: 'A' });
    t.update(n, { role: 'assistant', assistant_of: '01000000012', wa_session: '007' });
    eq([t.row(n).assistant_of, t.row(n).wa_session], ['01000000012', '007']);
  });

  it('a backup is a full copy in a tab of its own, and the table itself stays as it was', () => {
    const be = start(), t = table(be, 'Payments');
    t.addAll([{ payment_id: 'P1', reference: '0045' }, { payment_id: 'P2', reference: '0046' }]);
    const name = t.backup();
    ok(/^bak_Payments_\d{8}_\d+$/.test(name), name);
    eq(be.rows(name).map(r => [r.payment_id, r.reference]), [['P1', '0045'], ['P2', '0046']]);
    eq(t.count(), 2);
  });

  it('several columns of one row, side by side or not, text and number: each gets its own value', () => {
    const be = start(), t = table(be, 'Payments');
    const n = t.addAll([{ payment_id: 'P1', name: 'A', amount: 5 }, { payment_id: 'P2', name: 'B', amount: 6 }]);
    t.update(n[0], { status: 'approved', phone: '01000000003', name: 'C', scope: '', amount: 70, reference: '009' });
    eq(be.rows('Payments').map(r => [r.payment_id, r.phone, r.name, r.scope, r.reference, r.status, r.amount]),
      [['P1', '01000000003', 'C', '', '009', 'approved', 70], ['P2', '', 'B', '', '', '', 6]]);
  });

  it('all of a row found by one column: the same record even when a row above it was deleted meanwhile, null when it is gone', () => {
    const be = start(), t = table(be, 'Payments'); t.addAll([1, 2, 3].map(i => ({ payment_id: 'P' + i, name: 'N' + i })));
    const [, second] = t.rows({ columns: ['payment_id'] });
    eq(t.whole(second).name, 'N2');
    be.deleteRows('Payments', { payment_id: 'P1' }); eq([t.whole(second).name, t.whole(second)._row], ['N2', 2]);
    be.deleteRows('Payments', { payment_id: 'P2' }); eq(t.whole(second), null);
  });

  it('a few columns that are not side by side always belong to the same record, also when a row is deleted between the reads', () => {
    const be = start(), t = table(be, 'Payments'); t.addAll([1, 2, 3].map(i => ({ payment_id: 'P' + i, name: 'N' + i, status: 'S' + i })));
    be.deleteRowAfterRead('Payments', { payment_id: 'P1' });
    eq(t.rows({ columns: ['status', 'payment_id', 'name'] }), [{ _row: 2, status: 'S2', payment_id: 'P2', name: 'N2' }, { _row: 3, status: 'S3', payment_id: 'P3', name: 'N3' }]);
  });

  it('the whole row is also found in an older sheet that lacks one of the columns asked for', () => {
    const be = start(); table(be, 'Payments').addAll([{ payment_id: 'P1', status: 'pending', name: 'N1' }, { payment_id: 'P2', status: 'approved', name: 'N2' }]);
    be.loseColumn('Payments', 'name');
    const t = table(be, 'Payments'), found = t.rows({ columns: ['payment_id', 'name'] })[1];
    eq((t.whole(found) || {}).status, 'approved');
  });

  it('removing rows in any order, some side by side, one named twice: exactly those go', () => {
    const be = start(), t = table(be, 'Payments');
    const n = t.addAll([1, 2, 3, 4, 5, 6, 7].map(i => ({ payment_id: 'P' + i })));
    t.remove([n[2], n[5], n[1], n[5], n[3]]);
    eq(be.rows('Payments').map(r => r.payment_id), ['P1', 'P5', 'P7']);
    t.remove(n[0]);
    eq(be.rows('Payments').map(r => r.payment_id), ['P5', 'P7']);
  });

  it('many rows changed at once: only those rows change, and text stays text', () => {
    const be = start(), t = table(be, 'Payments');
    const n = t.addAll([1, 2, 3, 4, 5].map(i => ({ payment_id: 'P' + i, status: 'pending', reference: '00' + i, amount: i })));
    t.updateAll([{ _row: n[3], reference: '0070', amount: 70 }, { _row: n[0], reference: '0080', amount: 80 }, { _row: n[1], amount: 90 }]);
    eq(be.rows('Payments').map(r => [r.payment_id, r.reference, r.amount, r.status]),
      [['P1', '0080', 80, 'pending'], ['P2', '002', 90, 'pending'], ['P3', '003', 3, 'pending'], ['P4', '0070', 70, 'pending'], ['P5', '005', 5, 'pending']]);
    t.updateAll([]);
  });

  it('many rows changed at once: a date between them stays a date', () => {
    const be = start(), t = table(be, 'Payments');
    t.addAll([{ payment_id: 'P1', decided_at: 'a' }, { payment_id: 'P2' }, { payment_id: 'P3', decided_at: 'c' }]);
    be.edit('Payments', { payment_id: 'P2' }, { created_at: new Date('2026-12-01T10:00:00Z') });
    const before = t.row(3).created_at;
    t.updateAll([{ _row: 2, created_at: '2026-12-02 09:00:00' }, { _row: 4, created_at: '2026-12-03 09:00:00' }]);
    eq([t.row(2).created_at, String(t.row(3).created_at), t.row(4).created_at], ['2026-12-02 09:00:00', String(before), '2026-12-03 09:00:00']);
  });

  it('many rows changed at once: a wrong column or row stops it before anything is written', () => {
    const be = start(), t = table(be, 'Payments');
    t.addAll([{ payment_id: 'P1', status: 'pending' }, { payment_id: 'P2', status: 'pending' }]);
    for (const wrong of [{ _row: 3, nonsense: 'x' }, { _row: 9, status: 'x' }, { status: 'x' }]) {
      let stopped = false;
      try { t.updateAll([{ _row: 2, status: 'approved' }, wrong]); } catch (e) { stopped = true; }
      ok(stopped, 'refused ' + JSON.stringify(wrong));
    }
    eq(be.rows('Payments').map(r => r.status), ['pending', 'pending']);
  });

  it('a changed column keeps the rest of the row, and text stays text', () => {
    const be = start(), t = table(be, 'Payments');
    const a = t.add({ payment_id: 'P1', status: 'pending', reference: '7' }), b = t.add({ payment_id: 'P2', status: 'pending' });
    t.update(b, { status: 'approved', reference: '007' });
    eq(be.rows('Payments').map(r => [r.payment_id, r.status, r.reference]), [['P1', 'pending', '7'], ['P2', 'approved', '007']]);
    ok(a === 2 && b === 3, 'row numbers');
  });

  it('removing several rows removes exactly those, in any order', () => {
    const be = start(), t = table(be, 'Payments');
    ['A', 'B', 'C', 'D', 'E'].forEach(id => t.add({ payment_id: id }));
    t.remove([3, 6, 4, 3]);
    eq(t.rows().map(r => r.payment_id), ['A', 'D']);
  });

  it('columns can be moved around, added by hand or repeated in the sheet without confusing it', () => {
    const be = start();
    be.seed('LessonTags', ['my notes', 'term', 'lesson', 'chapter', 'lesson'], [{ lesson: 'math/a/b', term: '1' }]);
    const t = table(be, 'LessonTags');
    t.add({ lesson: 'math/a/c', chapter: '2', term: '1' });
    eq(t.rows({ columns: ['lesson', 'chapter'] }).map(r => [r.lesson, r.chapter]), [['math/a/b', ''], ['math/a/c', '2']]);
    eq(be.columns('LessonTags'), ['my notes', 'term', 'lesson', 'chapter', 'lesson', 'updated_at']);
  });

  it('only the newest rows, and many rows at once, past the end of the sheet', () => {
    const be = start(), t = table(be, 'AuditLog');
    t.addAll(Array.from({ length: 1200 }, (_, i) => ({ at: 'x', who: 'w' + i })));
    eq(t.rows({ last: 2 }).map(r => [r._row, r.who]), [[1200, 'w1198'], [1201, 'w1199']]);
  });

  it('a renamed column stops a request that needs it, with a message that says which', () => {
    const be = start(); be.seed('Payments', ['payment_id', 'telephone'], [{ payment_id: 'P1' }]);
    const says = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
    ok(/Payments.*"phone"/.test(says(() => table(be, 'Payments').need(['phone']))), 'need');
    ok(/Payments.*"status"/.test(says(() => table(be, 'Payments').update(2, { status: 'x' }))), 'update');
    ok(/No table "Nope"/.test(says(() => table(be, 'Nope'))), 'unknown table');
  });

  it('a page that only reads gets the same values, asks Google for each tab once, and sees what it changed itself', () => {
    const be = start(), t = table(be, 'Payments');
    t.addAll([{ payment_id: 'P1', reference: '0045', status: 'pending', created_at: '2026-12-01 10:00:00' }, { payment_id: 'P2', reference: '0046', status: 'approved' }]);
    const look = db => { const p = db('Payments'); return [p.count(), p.has('status'), p.has('nope'), p.need(['payment_id']).rows(), p.rows({ columns: ['status', 'nope'] }), p.rows({ last: 1 }), p.row(3), p.row(9), p.objects(), db('Videos').rows()]; };
    const plain = look(n => table(be, n));

    const range = Object.getPrototypeOf(be.world.books.STUDENTS.sheets[0].getRange(1, 1)), real = range.getValues; let reads = 0;
    range.getValues = function () { reads++; return real.apply(this, arguments); };
    try {
      const inside = be.readOnce(db => {
        const a = look(db), b = look(db), before = reads;
        db('Payments').update(2, { status: 'approved' });
        const updated = db('Payments').rows().map(r => r.status);
        db('Payments').add({ payment_id: 'P3' }); const added = db('Payments').count();
        db('Payments').remove([2]); const left = db('Payments').rows().map(r => r.payment_id);
        return { a, b, before, updated, added, left };
      }).result;
      eq([inside.a, inside.b], [plain, plain]);
      eq(inside.before, 1);
      eq([inside.updated, inside.added, inside.left], [['approved', 'approved'], 3, ['P2', 'P3']]);
    } finally { range.getValues = real; }
  });

  it('nothing is remembered after the page is done, not even when it fails', () => {
    const be = start(); table(be, 'Payments').add({ payment_id: 'P1' });
    const after = be.readOnce(db => { ok(db('Payments') === db('Payments'), 'remembered inside'); return db('Payments').count(); }).db;
    ok(after('Payments') !== after('Payments'), 'a fresh table each time');
    let db2; try { be.readOnce(db => { db2 = db; db('Payments').count(); throw new Error('stop'); }); } catch (e) { eq(e.message, 'stop'); }
    ok(db2('Payments') !== db2('Payments'), 'also after a failure');
  });
});
finish();
