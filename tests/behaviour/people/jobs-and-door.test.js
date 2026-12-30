// The front door (health check, broken requests) and the functions the owner or a timer starts by name.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { S1, studentRow, refusesAndSavesNothing, cast, loseTab, renameColumn, TELEGRAM } = require('./_people');

describe('the front door', () => {
  it('opening the address says it is alive and gives nothing away', () => {
    const be = start(), r = be.get(); eq(r.ok, true); ok(r.message && 'version' in r, JSON.stringify(r)); ok(!/010\d{8}|token/i.test(JSON.stringify(r)), JSON.stringify(r)); eq(be.savedDuring(() => be.get({ action: 'admin_get_all', token: 'owner-token' })).saved, false); ok(!be.get({ action: 'admin_get_all', token: 'owner-token' }).students);
  });

  it('broken, empty and unknown requests get a clear answer and change nothing', () => {
    const be = start(), quiet = t => { const { result, saved } = be.savedDuring(() => be.raw(t)); eq(saved, false, t); refused(result, null, t); return result; };
    eq(quiet('{"action": '), { ok: false, error: 'Invalid JSON body.' }); quiet(''); ['null', '5', '"ping"', '[]', '{}'].forEach(quiet);
    eq(quiet('{"action":"open_sesame"}'), { ok: false, error: 'Unknown action: open_sesame' }); ['constructor', '__proto__', 'toString', 'hasOwnProperty'].forEach(a => quiet(JSON.stringify({ action: a })));
  });

  it('the desktop app checks its token with ping', () => {
    const be = start(), c = cast(be); has(be.send('ping', {}, be.app), { ok: true, message: 'pong' }); [undefined, { creds: { token: 'wrong' } }, { creds: { token: '' } }, c.sara, c.assistant].forEach(p => refusesAndSavesNothing(be, 'ping', {}, p));
    const open = start({ props: { ADMIN_TOKEN: null }, owner: false }); refused(open.send('ping', {}, { creds: { token: '' } }), null, 'with no token set, an empty one is not right'); refused(open.send('ping', {}));
  });
});

describe('setting up and looking after the sheets', () => {
  it('a new, empty site gets its tabs, and doing it again changes nothing', () => {
    const be = start({ owner: false }); be.runJob('setupSheets'); ['phone', 'password_hash', 'display_name', 'created_at', 'session_token', 'is_admin', 'year', 'parent_phone'].forEach(c => ok(be.columns('Students').includes(c), c));
    be.student('Sara'); const before = JSON.stringify(be.snapshot()); be.runJob('setupSheets'); be.runJob('p4_setup'); const rows = be.rows('Students'); be.runJob('p4_setup'); eq(be.rows('Students'), rows); ok(before.includes('Sara'));
  });

  it('the check finds a phone that lost its first 0, the repair puts it back, and she can sign in', () => {
    const be = start(), sara = be.student('Sara', { phone: '01000000002' }); be.runJob('setupSheets'); be.runJob('repairSheets'); const clean = be.runJob('auditSheets'); be.edit('Students', { phone: '01000000002' }, { phone: 1000000002 }); ok(be.runJob('auditSheets') > clean, 'the check sees it');
    has(be.signIn(sara).login, { ok: true }, 'even before the repair'); be.runJob('repairSheets'); eq(be.rows('Students').map(r => r.phone), [be.owner.phone, '01000000002']); eq(be.runJob('auditSheets'), clean);
  });

  const SIGN_UP = { phone: '01055556666', password_hash: 'x', display_name: 'New one' };
  /** Nobody signs in or registers, nothing is written anywhere, and nobody is told that his account or his password is wrong. */
  const standsStill = (be, sara, what) => {
    [['login_student', { phone: sara.phone, password_hash: be.password(sara.password) }], ['register_student', SIGN_UP], ['check_student', { phone: sara.phone }]].forEach(([a, d]) => { const r = refusesAndSavesNothing(be, a, d, null, null, a + ', ' + what); ok(!/register first|already exists|incorrect/i.test(r.error), r.error); });
  };

  it('when the list of students is deleted by hand, no other tab is used in its place', () => {
    const be = start(), sara = be.student('Sara'); be.send('admin_group_add', { group: 'G', phone: sara.phone }, be.owner); loseTab(be, 'Students'); ok(be.hasTab('Groups')); standsStill(be, sara, 'no Students tab'); eq(be.hasTab('Students'), false, 'and no new empty list hides the problem');
  });

  it('when a column of the list of students is renamed by hand, nothing is read or written wrongly, and putting it back is enough', () => {
    ['phone', 'password_hash', 'display_name'].forEach(col => { const be = start(), sara = be.student('Sara'); renameColumn(be, 'Students', col, 'something else'); standsStill(be, sara, 'no column ' + col); renameColumn(be, 'Students', 'something else', col); has(be.signIn(sara).login, { ok: true, student_name: 'Sara' }, col); });
  });

  it('when a column of the list of students is renamed by hand, the Quiz Maker list of staff shows an error, not blank rows', () => {
    ['phone', 'password_hash', 'display_name'].forEach(col => { const be = start(); be.teacher('Adam', 'science'); renameColumn(be, 'Students', col, 'something else'); refused(be.send('p3_admin_list_staff', {}, be.app), /column/, col); });
  });

  it('two accounts that are the same number are found', () => {
    const be = start(); be.student('Sara', { phone: '01000000002' }); eq(JSON.stringify(be.runJob('findPhoneCollisions') || []).includes('1000000002'), false);
    be.seed('Students', be.columns('Students'), [{ phone: '+201000000002', display_name: 'Sara again' }]); be.world.logs.length = 0; const r = be.runJob('findPhoneCollisions'); ok((JSON.stringify(r) + JSON.stringify(be.world.logs)).includes('1000000002'));
  });

  it('the weekly copy keeps every spreadsheet, and its timer is set once', () => {
    const be = start(); be.student('Sara'); be.runJob('installWeeklyBackupTrigger'); be.runJob('installWeeklyBackupTrigger'); eq(be.world.triggers.filter(t => JSON.stringify(t).includes('weeklyBackup')).length, 1); const before = JSON.stringify(be.rows('Students')); for (let i = 0; i < 2; i++) { be.runJob('weeklyBackup'); be.wait({ days: 7 }); }
    const copies = be.files().map(x => x.name).filter(n => /Weekly backup/.test(n)).sort(); eq(copies, ['Quiz data - 2026-12-01', 'Quiz data - 2026-12-08', 'Students - 2026-12-01', 'Students - 2026-12-08'].map(n => 'Weekly backup - ' + n)); eq(JSON.stringify(be.rows('Students')), before);
  });

  it('switching the follow-up features on shows on the switches page', () => { const be = start(); be.runJob('p3_setup_enable_followup_flags'); const f = be.send('p3_admin_flag_status', {}, be.owner).flags; ok(f.FF_PARENT_LOG.on && f.FF_MONTHLY.on, JSON.stringify(f)); });

  it('the built-in checks pass', () => { const be = start(); eq(be.runJob('pi_selfTest'), 'ok'); be.student('Sara'); const before = be.rows('Students'); ok(!/FAIL/.test(String(be.runJob('p4_selfTest')))); eq(be.rows('Students'), before); });
});

describe('the bots of each subject', () => {
  it('each bot is connected with its own address, and the owner can look at them', () => {
    const be = start({ props: Object.assign({}, TELEGRAM, { TELEGRAM_WEBHOOK_SECRET: 'hook-secret', TELEGRAM_BOT_TOKEN_SCIENCE: 'sci-bot', TELEGRAM_BOT_TOKEN_MATH: 'math-bot' }) }); be.world.props.WEB_APP_URL = be.world.props.WEB_APP_URL || 'https://example.test/exec';
    be.runJob('tg_setSubjectWebhooks', 'https://example.test/exec'); const set = be.telegram().filter(m => m.method === 'setWebhook'); ['sci-bot', 'math-bot'].forEach(t => ok(set.some(m => m.token === t), t + ' ' + JSON.stringify(set))); be.runJob('tg_subjectWebhookInfo'); ok(be.telegram().some(m => m.method === 'getWebhookInfo'));
  });

  it('a payment is announced by the bot of its subject', () => {
    const be = start({ props: Object.assign({}, TELEGRAM, { TELEGRAM_BOT_TOKEN_SCIENCE: 'sci-bot', TELEGRAM_BOT_TOKEN_PROGRAMMING: 'prog-bot' }) }), sara = be.student('Sara'), { payLesson, SCI1 } = require('./_people'), by = lesson => { const n = be.telegram().length; payLesson(be, sara, lesson); return be.telegram().slice(n).map(m => m.token); };
    eq([by(SCI1 + '/x'), by(S1 + '/x'), by('english/x/y')], [['sci-bot'], ['prog-bot'], ['main-bot']]);
  });
});
finish();
