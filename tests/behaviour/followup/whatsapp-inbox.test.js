// The owner's own WhatsApp number: messages come in, a helper turns them into calendar entries, one email an hour sums it up.
// Also here: the phone's backups and the call that wakes the helper.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish, sha256 } = require('../_backend');
const { TELEGRAM, PHONE, device, ownerAssistant, allRefused, timers } = require('./_people');

const open = props => start({ props: Object.assign({ WA_MODE: 'live' }, PHONE, TELEGRAM, { WA_DEVICE_SESSIONS: 'ezz-main,ezz-personal', WA_INBOX_SESSION: 'ezz-personal', WA_INBOX_EMAIL: 'owner@example.test' }, props) });
let n = 0;
const message = o => Object.assign({ session: 'ezz-personal', wa_msg_id: 'M' + (++n), chat: '201200000001', chat_alt: '9@lid', is_group: false, sender: '201200000001', sender_name: 'Dr. Hany', msg_at: Date.parse('2026-12-01T09:55:00Z'), text: 'الامتحان الخميس ٩ الصبح' }, o);
const bring = (be, list, who) => be.send('admin_fu2_wa_inbox', { messages: [].concat(list) }, who || device);
const waiting = (be, o) => be.send('admin_fu2_wa_inbox_new', o || {}, be.app);
const mark = (be, marks, who) => be.send('admin_fu2_wa_inbox_mark', { marks: [].concat(marks) }, who || be.app);
const upload = (be, o, who) => be.send('admin_fu2_wa_inbox_media', Object.assign({ session: 'ezz-personal', media_type: 'image', media_mime: 'image/jpeg' }, o), who || device);
const b64 = s => Buffer.from(s).toString('base64');
const mailed = be => be.mails().length;

describe('incoming messages', () => {
  it('are saved once, exactly as written, and wait for the helper', () => {
    const be = open(), a = message({ text: '=2+2', is_group: true }), b = message();
    has(bring(be, [a, b]), { ok: true, stored: 2, dup: 0, refused: 0 });
    has(bring(be, [a, message({ text: '0100', wa_msg_id: b.wa_msg_id })]), { stored: 0, dup: 2 });
    const rows = be.rows('WaInbox'); eq(rows.length, 2);
    has(rows[0], { received_at: '2026-12-01 12:00:00', session: 'ezz-personal', chat: '201200000001', chat_alt: '9@lid', is_group: 'yes', sender: '201200000001', sender_name: 'Dr. Hany',
      msg_at: '2026-12-01 11:55:00', text: '=2+2', wa_msg_id: a.wa_msg_id, calendar_state: '', handled_at: '', emailed_at: '', media_type: '' });
    eq(be.columns('WaInbox'), ['id', 'received_at', 'session', 'chat', 'chat_alt', 'is_group', 'sender', 'sender_name', 'msg_at', 'text', 'wa_msg_id', 'calendar_state', 'event_title', 'event_when',
      'event_id', 'note', 'handled_at', 'emailed_at', 'notion_state', 'notion_title', 'notion_url', 'media_type', 'media_mime', 'media_id', 'media_note']);
    const w = waiting(be); has(w, { ok: true, session: 'ezz-personal', more: false, waiting_media: 0 });
    eq(w.rows.map(r => [r.id, r.text, r.is_group, r.has_media]), [[rows[0].id, '=2+2', true, false], [rows[1].id, b.text, false, false]]);
    has(waiting(be, { limit: 1 }), { more: true });
  });

  it("another number's chats, or a message without an id, are never saved", () => {
    const be = open(); has(bring(be, [message({ session: 'ezz-main' }), message({ session: 'stranger' }), message({ wa_msg_id: '' }), null]), { ok: true, stored: 0, refused: 4 });
    eq(be.rows('WaInbox'), []);
  });

  it('nothing is taken while the inbox is off, or by a phone that does not run that number', () => {
    const off = open({ WA_INBOX_SESSION: null }); refused(bring(off, message()), /off/); eq(off.rows('WaInbox'), []);
    const other = open({ WA_DEVICE_SESSIONS: 'ezz-main' }); has(bring(other, message()), { stored: 0, refused: 1 });
  });

  it('a handled message is not offered again; one that asked the owner is offered on request', () => {
    const be = open(); bring(be, [message(), message(), message()]); const ids = waiting(be).rows.map(r => r.id);
    has(mark(be, [{ id: ids[0], state: 'added', event_title: 'Exam', event_when: 'Thu 9:00', event_id: 'ev1', note: 'n', notion_state: 'added', notion_title: 'Card', notion_url: 'https://www.notion.so/x' }, { id: ids[1], state: 'asked' }, { id: 'IN-none', state: 'ignored' }]),
      { ok: true, updated: 2, missing: ['IN-none'] });
    has(be.rows('WaInbox')[0], { calendar_state: 'added', event_title: 'Exam', event_when: 'Thu 9:00', event_id: 'ev1', note: 'n', notion_state: 'added', notion_title: 'Card', notion_url: 'https://www.notion.so/x', handled_at: '2026-12-01 12:00:00' });
    eq(waiting(be).rows.map(r => r.id), [ids[2]]);
    eq(waiting(be, { include_asked: true }).rows.map(r => r.id), [ids[1], ids[2]]);
  });

  it('a mark with a wrong word or a link that is not Notion changes nothing at all', () => {
    const be = open(); bring(be, [message(), message()]); const ids = waiting(be).rows.map(r => r.id);
    [{ state: 'done' }, { state: 'added', notion_state: 'x' }, { state: 'added', notion_url: 'https://notion.so.evil.example/x' }].forEach(bad => {
      const x = be.savedDuring(() => mark(be, [{ id: ids[0], state: 'added' }, Object.assign({ id: ids[1] }, bad)])); refused(x.result); eq(x.saved, false);
    });
  });
});

describe('photos and PDFs', () => {
  const withPhoto = () => { const be = open(), m = message({ media_type: 'image' }); bring(be, m); return { be, m }; };

  it('the message waits for its photo, and the helper can then read it', () => {
    const { be, m } = withPhoto(), data = 'a small picture';
    has(waiting(be), { rows: [], waiting_media: 1 });
    const up = upload(be, { wa_msg_id: m.wa_msg_id, size: data.length, data_b64: b64(data) }); has(up, { ok: true }); ok(up.media_id);
    has(be.rows('WaInbox')[0], { media_type: 'image', media_mime: 'image/jpeg', media_id: up.media_id, media_note: '' });
    const row = waiting(be).rows[0]; has(row, { has_media: true, media_type: 'image' });
    has(be.send('admin_fu2_wa_inbox_media_get', { id: row.id }, be.app), { ok: true, media_type: 'image', mime: 'image/jpeg', size: data.length, data_b64: b64(data) });
    eq(be.files().map(f => f.sharing), [null], 'the file is never shared');
    has(upload(be, { wa_msg_id: m.wa_msg_id, size: 3, data_b64: b64('two') }), { ok: true, dup: true, media_id: up.media_id });
    eq(be.files().length, 1);
  });

  it('a photo that never arrives holds the message for two hours at most', () => {
    const { be } = withPhoto(); be.wait({ hours: 2 }); eq(waiting(be).rows, []); be.wait({ seconds: 1 }); eq(waiting(be).rows.length, 1);
  });

  it('a photo the phone could not save leaves a note, and the message goes on', () => {
    const { be, m } = withPhoto(); has(upload(be, { wa_msg_id: m.wa_msg_id, error: 'too old to download' }), { ok: true });
    const row = waiting(be).rows[0]; has(row, { has_media: false, media_note: 'too old to download' });
    refused(be.send('admin_fu2_wa_inbox_media_get', { id: row.id }, be.app), /too old/);
  });

  it('a cut-off upload is refused so the phone tries again; a wrong one is refused for good', () => {
    const { be, m } = withPhoto(), id = m.wa_msg_id;
    const cut = upload(be, { wa_msg_id: id, size: 10, data_b64: b64('half') }); refused(cut); ok(!cut.drop);
    const empty = upload(be, { wa_msg_id: id, size: 0, data_b64: '' }); refused(empty); ok(!empty.drop);
    [{ wa_msg_id: 'nobody' }, { wa_msg_id: id, session: 'ezz-main' }, { wa_msg_id: id, media_type: 'video' }, { wa_msg_id: id, media_mime: 'text/html' }, { wa_msg_id: id, media_type: 'pdf' }]
      .forEach(o => has(upload(be, Object.assign({ size: 4, data_b64: b64('half') }, o)), { ok: false, drop: true }));
    eq(be.files().length, 0); eq(waiting(be).waiting_media, 1);
  });
});

describe('the hourly email', () => {
  it('is one email about what changed, and it is not repeated', () => {
    const be = open(); bring(be, [message(), message({ text: 'a <b>' }), message(), message(), message({ text: 'hi' })]); const ids = waiting(be).rows.map(r => r.id);
    be.runJob('fu2_wa_watchdog'); eq(mailed(be), 0, 'nothing handled yet');
    mark(be, [{ id: ids[0], state: 'added', event_title: 'Exam <1>', event_when: 'Thu' }, { id: ids[1], state: 'updated', event_title: 'Lab' }, { id: ids[2], state: 'asked', event_title: 'Party?' }, { id: ids[3], state: 'ignored', notion_state: 'added', notion_title: 'A card', notion_url: 'https://notion.so/c' }]);
    be.runJob('fu2_wa_watchdog'); eq(mailed(be), 1);
    const m = be.mails()[0]; has(m, { to: 'owner@example.test', subject: 'WhatsApp inbox: 1 added, 1 updated, 1 waiting for your answer, 1 in Notion' });
    ['Exam &lt;1&gt;', 'Lab', 'Party?', 'A card', 'https://notion.so/c', 'a &lt;b&gt;', 'Dr. Hany'].forEach(t => ok(m.htmlBody.includes(t), t));
    ok(!m.htmlBody.includes('<1>'));
    eq(be.rows('WaInbox').map(r => r.emailed_at), ['2026-12-01 12:00:00', '2026-12-01 12:00:00', '2026-12-01 12:00:00', '2026-12-01 12:00:00', '']);
    be.wait({ hours: 1 }); be.runJob('fu2_wa_watchdog'); eq(mailed(be), 1);
    mark(be, { id: ids[2], state: 'added' }); be.runJob('fu2_wa_watchdog'); eq(mailed(be), 2, 'an answer is news');
  });

  it('is not sent for messages with nothing in them, and goes out even when sending is switched off', () => {
    const be = open({ WA_MODE: 'off' }); bring(be, [message(), message()]); const ids = waiting(be).rows.map(r => r.id);
    mark(be, { id: ids[0], state: 'ignored' }); be.runJob('fu2_wa_watchdog'); eq(mailed(be), 0);
    mark(be, { id: ids[1], state: 'added' }); be.runJob('fu2_wa_watchdog'); eq(mailed(be), 1);
  });

  it('waits an hour when no more email may be sent today', () => {
    const be = open(); bring(be, message()); mark(be, { id: waiting(be).rows[0].id, state: 'added' });
    be.world.mailQuota = 0; be.runJob('fu2_wa_inboxDigest'); eq(mailed(be), 0);
    be.world.mailQuota = 5; be.runJob('fu2_wa_inboxDigest'); eq(mailed(be), 1);
  });

  it('messages older than 90 days go, with their photos', () => {
    const be = open(), old = message({ media_type: 'pdf' }); bring(be, old);
    upload(be, { wa_msg_id: old.wa_msg_id, media_type: 'pdf', media_mime: 'application/pdf', size: 3, data_b64: b64('pdf') });
    be.wait({ days: 60 }); bring(be, message({ text: 'newer' })); be.wait({ days: 29 }); be.runJob('fu2_wa_watchdog'); eq(be.rows('WaInbox').length, 2); eq(be.files().length, 1);
    be.wait({ days: 2 }); be.runJob('fu2_wa_watchdog');
    eq(be.rows('WaInbox').map(r => r.text), ['newer']); eq(be.files().length, 0);
  });

  it('the owner turns the inbox on from the editor', () => {
    const be = open({ WA_INBOX_SESSION: null, WA_INBOX_EMAIL: null }); be.runJob('fu2_wa_inboxOn'); has(bring(be, message()), { stored: 1 });
    mark(be, { id: waiting(be).rows[0].id, state: 'added' }); be.runJob('fu2_wa_inboxDigest'); eq(be.mails()[0].to, 'owner@example.test');
  });
});

describe('waking the helper', () => {
  const FIRE = /api\.anthropic\.com/;
  const setup = (answer, props) => { const be = open(Object.assign({ CLAUDE_ROUTINE_FIRE_TOKEN: 'sk-ant-made-up-key-for-tests' }, props)); be.answer = answer || { code: 200, body: { claude_code_session_id: 's1' } }; be.onHttp(c => FIRE.test(c.url) && be.answer); return be; };
  const calls = be => be.http().filter(c => FIRE.test(c.url)).length, tick = be => be.runJob('iw_tick'), alerts = be => be.telegram().filter(t => /inbox task could not/.test(t.text)).length;

  it('it is started ten minutes after a message arrives, once', () => {
    const be = setup(); tick(be); eq(calls(be), 0, 'nothing waits');
    bring(be, message()); be.wait({ minutes: 9, seconds: 59 }); tick(be); eq(calls(be), 0);
    be.wait({ seconds: 1 }); tick(be); eq(calls(be), 1);
    const c = be.http().find(x => FIRE.test(x.url)); eq([c.method, c.headers.Authorization], ['post', 'Bearer sk-ant-made-up-key-for-tests']);
    has(be.send('admin_fu2_iw_status', {}, be.owner), { ok: true, token_set: true, last_fire_at: '2026-12-01 12:10:00', last_result: '2026-12-01 12:10:00 ok 200', failures: 0, pending_rows: 1 });
    be.wait({ minutes: 5 }); tick(be); eq(calls(be), 1);
  });

  it('a new message starts it again after half an hour; an unhandled old one after an hour', () => {
    const be = setup(); bring(be, message()); be.wait({ minutes: 10 }); tick(be); eq(calls(be), 1);
    be.wait({ minutes: 59 }); tick(be); eq(calls(be), 1); be.wait({ minutes: 1 }); tick(be); eq(calls(be), 2);
    be.wait({ minutes: 1 }); bring(be, message()); be.wait({ minutes: 28 }); tick(be); eq(calls(be), 2); be.wait({ minutes: 1 }); tick(be); eq(calls(be), 3);
    mark(be, waiting(be).rows.map(r => ({ id: r.id, state: 'ignored' }))); be.wait({ hours: 3 }); tick(be); eq(calls(be), 3, 'all handled');
  });

  it('after three failures the owner is told once, until it works again', () => {
    const be = setup({ code: 500, body: {} }); bring(be, message()); be.wait({ minutes: 10 });
    tick(be); tick(be); eq(alerts(be), 0); tick(be); eq(alerts(be), 1); tick(be); eq([alerts(be), calls(be)], [1, 4]);
    be.answer = { throws: 'no network' }; tick(be); has(be.send('admin_fu2_iw_status', {}, be.app), { failures: 5, last_result: '2026-12-01 12:10:00 network error' });
    be.answer = { code: 200, body: {} }; tick(be); has(be.send('admin_fu2_iw_status', {}, be.app), { failures: 6 }, 'an answer without a session is a failure');
    be.answer = { code: 200, body: { claude_code_session_id: 's' } }; tick(be); has(be.send('admin_fu2_iw_status', {}, be.app), { failures: 0 });
    be.answer = { code: 500 }; bring(be, message()); be.wait({ hours: 1 }); tick(be); tick(be); tick(be); eq(alerts(be), 2);
  });

  it('it waits as long as it is told to', () => {
    const be = setup({ code: 429, body: {}, headers: { 'Retry-After': '600' } }); bring(be, message()); be.wait({ minutes: 10 }); tick(be); eq(calls(be), 1);
    be.wait({ minutes: 9 }); tick(be); eq(calls(be), 1); be.wait({ minutes: 1 }); tick(be); eq(calls(be), 2);
  });

  it('the owner can start it and install its timer from the app; without a key nothing is called', () => {
    const be = setup(null, { CLAUDE_ROUTINE_FIRE_TOKEN: null }); bring(be, message()); be.wait({ minutes: 10 });
    has(be.send('admin_fu2_iw_tick', {}, be.app), { ok: true, fired: false }); eq(calls(be), 0);
    be.send('admin_fu2_iw_install', {}, be.app); has(be.send('admin_fu2_iw_install', {}, be.app), { ok: true, token_set: false });
    eq(timers(be), [{ fn: 'iw_tick', everyMinutes: 5 }]);
    const key = 'sk-ant-' + 'k'.repeat(20) + 'WXYZ';
    refused(be.send('admin_fu2_wa_claude_key_set', { key: 'hello' }, be.app), /sk-ant-/);
    const set = be.send('admin_fu2_wa_claude_key_set', { key: ' ' + key + ' ' }, be.app);
    has(set, { ok: true, set: true, ends_with: 'WXYZ', saved_at: '2026-12-01 12:10:00' }); ok(!JSON.stringify(set).includes(key));
    has(be.send('admin_fu2_iw_tick', {}, be.app), { fired: true });
    has(be.send('admin_fu2_wa_claude_key_set', { clear: true }, be.app), { set: false, ends_with: '', saved_at: '' });
    has(be.send('admin_fu2_wa_claude_key_status', {}, be.app), { set: false });
  });
});

describe('phone backups', () => {
  const backup = (be, kind, text, o) => be.send('admin_fu2_wa_backup', Object.assign({ kind, size: Buffer.byteLength(text), sha256: sha256(text), data_b64: b64(text), device: 'home-phone' }, o), device);
  it('are kept privately, listed newest first, and can be fetched back by the owner', () => {
    const be = open(), a = backup(be, 'nightly', 'one'); has(a, { ok: true, kind: 'nightly', name: 'wa-backup_home-phone_nightly_20261201-1200.tgz' });
    be.wait({ hours: 1 }); backup(be, 'manual', 'two');
    const l = be.send('admin_fu2_wa_backup_list', {}, be.app); eq(l.backups.map(b => [b.kind, b.at, b.size, b.sha256]), [['manual', '2026-12-01 13:00:00', 3, sha256('two')], ['nightly', '2026-12-01 12:00:00', 3, sha256('one')]]);
    has(be.send('admin_fu2_wa_backup_get', { id: a.id }, be.app), { ok: true, name: a.name, size: 3, sha256: sha256('one'), data_b64: b64('one') });
    eq(be.files().map(f => f.sharing), [null, null]);
    refused(be.send('admin_fu2_wa_backup_get', { id: 'file-999' }, be.app), /No such backup/);
    eq(be.send('admin_fu2_wa_status', {}, be.owner).last_backup.kind, 'manual');
  });

  it('only the newest of each kind stay: 14 nightly, 3 prepared, 5 manual', () => {
    const be = open(); for (let i = 0; i < 16; i++) { backup(be, 'nightly', 'n' + i); if (i < 6) { backup(be, 'prepared', 'p' + i); backup(be, 'manual', 'm' + i); } be.wait({ days: 1 }); }
    const l = be.send('admin_fu2_wa_backup_list', {}, be.app).backups, count = k => l.filter(b => b.kind === k).length;
    eq([count('nightly'), count('prepared'), count('manual')], [14, 3, 5]); eq(be.files().length, 22);
    eq(l[0].sha256, sha256('n15')); ok(!l.some(b => b.sha256 === sha256('n1')));
  });

  it('a broken upload is refused and not kept', () => {
    const be = open(); [backup(be, 'weekly', 'x'), backup(be, 'nightly', 'x', { size: 5 }), backup(be, 'nightly', 'x', { sha256: 'short' }), backup(be, 'nightly', '')].forEach(r => refused(r));
    eq(be.files().length, 0); eq(be.send('admin_fu2_wa_backup_list', {}, be.app).backups, []);
  });

  it('the owner hears, once a day, when a living phone has not backed up for two days', () => {
    const be = open(), alerts = () => be.telegram().filter(t => /no backup/.test(t.text)).length, alive = () => be.send('admin_fu2_wa_heartbeat', { state: 'connected' }, device);
    be.runJob('fu2_wa_watchdog'); eq(alerts(), 0); backup(be, 'nightly', 'x');
    be.wait({ hours: 47 }); alive(); be.runJob('fu2_wa_watchdog'); eq(alerts(), 0);
    be.wait({ hours: 1 }); alive(); be.runJob('fu2_wa_watchdog'); be.runJob('fu2_wa_watchdog'); eq(alerts(), 1);
    be.wait({ hours: 25 }); be.runJob('fu2_wa_watchdog'); eq(alerts(), 1, 'the phone itself is off'); alive(); be.runJob('fu2_wa_watchdog'); eq(alerts(), 2);
  });
});

describe('who may do what', () => {
  it('the phone only brings messages, photos and backups; only the owner reads them', () => {
    const be = open(), staff = { nobody: null, student: be.student('S'), teacher: be.teacher('T', 'math'), assistant: ownerAssistant(be) }; bring(be, message({ media_type: 'image' })); const id = be.rows('WaInbox')[0].id;
    [['admin_fu2_wa_inbox_new', {}], ['admin_fu2_wa_inbox_mark', { marks: [{ id, state: 'ignored' }] }], ['admin_fu2_wa_inbox_media_get', { id }], ['admin_fu2_wa_backup_list', {}], ['admin_fu2_wa_backup_get', { id: 'x' }], ['admin_fu2_iw_status', {}], ['admin_fu2_iw_install', {}], ['admin_fu2_iw_tick', {}]]
      .forEach(([a, d]) => allRefused(be, Object.assign({ phone: device }, staff), a, d));
    eq(timers(be), []);
    [['admin_fu2_wa_inbox', { messages: [message()] }], ['admin_fu2_wa_inbox_media', { session: 'ezz-personal', wa_msg_id: 'M', error: 'x' }], ['admin_fu2_wa_backup', { kind: 'nightly', size: 1, sha256: sha256('x'), data_b64: b64('x') }]]
      .forEach(([a, d]) => allRefused(be, Object.assign({ owner: be.owner, app: be.app }, staff), a, d));
    eq(be.files().length, 0);
  });
});
finish();
