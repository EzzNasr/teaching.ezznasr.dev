// The Access and Follow-up pages load everything in one request. On Google every date conversion and every sheet read is a slow
// call, so the number of calls must not grow with the number of rows, and the dates shown must still be Cairo dates.
'use strict';
const { start, describe, it, eq, ok, finish } = require('../_backend');
const { S1 } = require('./_people');
const A = S1 + '/loops';

/** Saves `n` access rows whose dates are real date cells, as in the live sheet. `when(i)`: the moment of row i. */
function manyRows(be, n, when) {
  const student = be.student('Sara');
  be.send('admin_group_add', { group: 'G', phone: student.phone }, be.owner);
  be.send('admin_followup_save_group', { group: 'G', current_lesson: A }, be.owner);   // the Follow-up page looks at access only for lessons in use
  be.send('admin_grant_access', { phone: student.phone, scope: A, never: true }, be.owner);
  const sheet = be.world.books.STUDENTS.sheets.find(s => s.name === 'Entitlements'), head = sheet.cells[0].map(String), row = sheet.cells[1], fmt = sheet.fmt[1] || [];
  for (let i = 0; i < n; i++) {
    const r = row.slice(); r[head.indexOf('granted_at')] = when(i); r[head.indexOf('expires_at')] = when(i);
    sheet.cells[1 + i] = r; sheet.fmt[1 + i] = fmt.slice();
  }
  sheet.maxRows = Math.max(sheet.maxRows, n + 5);
}
const conversions = (be, action) => { be.world.formatDateCalls = 0; const r = be.send(action, {}, be.owner); ok(r.ok, r.error); return be.world.formatDateCalls; };

describe('the pages that load everything', () => {
  ['admin_access_overview', 'admin_followup_overview'].forEach(action => {
    it(action + ' does not ask Google to convert every date', () => {
      const be = start(), day = i => new Date(Date.UTC(2026, 5, 1) + i * 3 * 3600e3);
      manyRows(be, 1000, day);
      const calls = conversions(be, action);
      ok(calls < 60, calls + ' conversions for 1000 rows');
    });
  });

  it('shows the right Cairo time on both sides of a clock change, and around midnight', () => {
    const want = {
      '2026-04-23T21:59:59Z': '2026-04-23 23:59:59', '2026-04-23T22:00:00Z': '2026-04-24 01:00:00',   // forward one hour at midnight
      '2026-10-29T20:59:59Z': '2026-10-29 23:59:59', '2026-10-29T21:00:00Z': '2026-10-29 23:00:00',   // back one hour at midnight
      '2026-01-31T21:59:59Z': '2026-01-31 23:59:59', '2026-01-31T22:00:00Z': '2026-02-01 00:00:00',
      '2026-07-31T20:59:59Z': '2026-07-31 23:59:59', '2026-07-31T21:00:00Z': '2026-08-01 00:00:00',
      '1999-12-31T22:30:00Z': '2000-01-01 00:30:00',
    };
    const be = start(), times = Object.keys(want);
    manyRows(be, times.length, i => new Date(times[i]));
    eq(be.send('admin_access_overview', {}, be.owner).access.map(a => a.granted_at).sort(), Object.values(want).sort());
  });

  it('every group shows its own grants', () => {
    const be = start();
    ['One', 'Two', 'Three'].forEach((group, i) => {
      const added = be.send('admin_group_add', { group, phone: be.student('Student ' + i).phone }, be.owner); ok(added.ok, added.error);
      if (i < 2) { const given = be.send('admin_group_grant_access', { group, scope: S1 + '/l' + i, never: true }, be.owner); ok(given.ok, given.error); }
    });
    const got = {}; be.send('admin_access_overview', {}, be.owner).groups.forEach(g => { got[g.group] = g.grants.map(x => x.target); });
    eq(got, { One: [S1 + '/l0'], Two: [S1 + '/l1'], Three: [] });
  });
});
finish();
