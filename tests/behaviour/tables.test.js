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
});
finish();
