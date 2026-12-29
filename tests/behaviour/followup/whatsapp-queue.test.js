// Parent messages on WhatsApp: the owner queues them, the spare phone takes each one once, sends it and reports back.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { TELEGRAM, PHONE, FLAGS, device, ownerAssistant, teacherAssistant, allRefused, key, setting, timers } = require('./_people');

const open = props => start({ props: Object.assign({ WA_MODE: 'live' }, PHONE, FLAGS, TELEGRAM, props) });
const wa = parent => '2' + parent;                                       // 011... as WhatsApp needs it
const msg = (s, o) => Object.assign({ student_key: key(s), student_phone: s.phone, name: s.name, to: wa(s.parent), text: 'ولي أمر ' + s.name + ': الواجب لسه ما اتسلمش',
  log_items: [{ kind: 'homework', ref: 'programming/loops' }] }, o);
const queue = (be, items, o, who) => be.send('admin_fu2_wa_enqueue', Object.assign({ event: 'parents_hw', group: 'السبت ٦', group_key: 'السبت ٦', items: [].concat(items) }, o), who || be.owner);
const claim = (be, o, who) => be.send('admin_fu2_wa_claim', o || {}, who || device);
const report = (be, results, who) => be.send('admin_fu2_wa_report', { results: [].concat(results) }, who || device);
const out = be => be.rows('WaOutbox');
const logged = be => be.rows('ParentNotifications').map(r => [key(r.student), r.kind, r.ref, r.by, r.note]);
const states = be => out(be).map(r => r.status);
const alerts = be => be.telegram().map(t => t.text).filter(t => /WhatsApp/.test(t));

describe('a parent message', () => {
  it('is saved, handed to the phone, and logged as contacted only after the phone says it went', () => {
    const be = open(), sara = be.student('سارة محمود', { parent_phone: '01100000009' });
    const q = queue(be, msg(sara));
    has(q, { ok: true, mode: 'live', queued: 1, skipped: [] });
    const saved = out(be)[0];
    has(saved, { created_at: '2026-12-01 12:00:00', created_by: be.owner.creds.student_id, mode: 'live', group_key: 'السبت ٦', group: 'السبت ٦', event: 'parents_hw',
      student_key: key(sara), student_phone: sara.phone, student_name: 'سارة محمود', to: '201100000009', text: 'ولي أمر سارة محمود: الواجب لسه ما اتسلمش',
      log_items: '[{"kind":"homework","ref":"programming/loops"}]', status: 'queued', attempts: '0', lease_until: '', sent_at: '', result: '', error: '',
      updated_at: '2026-12-01 12:00:00', teacher_id: 'owner', session: '', not_after: '', dedupe_key: '' });
    eq(be.columns('WaOutbox'), ['id', 'created_at', 'created_by', 'mode', 'group_key', 'group', 'event', 'student_key', 'student_phone', 'student_name', 'to', 'text', 'log_items',
      'status', 'attempts', 'lease_until', 'sent_at', 'result', 'error', 'updated_at', 'teacher_id', 'session', 'not_after', 'dedupe_key']);
    be.wait({ minutes: 5 });
    const c = claim(be);
    has(c, { ok: true, mode: 'live', gap: { min: 25, max: 75 }, wait_sec: 0 });
    eq(c.items, [{ id: saved.id, to: '201100000009', text: 'ولي أمر سارة محمود: الواجب لسه ما اتسلمش', session: 'ezz-main' }]);
    has(out(be)[0], { status: 'sending', attempts: '1', session: 'ezz-main', updated_at: '2026-12-01 12:05:00', lease_until: String(Date.parse('2026-12-01T10:20:00Z')) });
    eq(be.rows('ParentNotifications').length, 0, 'not logged before it went');
    be.wait({ minutes: 1 });
    has(report(be, { id: saved.id, ok: true, wa_id: 'WAID1' }), { ok: true, updated: 1 });
    has(out(be)[0], { status: 'sent', sent_at: '2026-12-01 12:06:00', result: 'WAID1', error: '', lease_until: '' });
    eq(logged(be), [[key(sara), 'homework', 'programming/loops', 'token', 'WhatsApp (phone) ' + saved.id]]);
    eq(alerts(be), [], 'no Telegram when all is well');
  });

  it('about several matters is logged for each of them', () => {
    const be = open(), sara = be.student('Sara'), about = [{ kind: 'homework', ref: 'programming/loops' }, { kind: 'quiz', ref: 'programming/loops' }, { kind: 'homework', ref: 'programming/lists' }];
    queue(be, msg(sara, { log_items: about })); report(be, { id: claim(be).items[0].id, ok: true }); eq(logged(be).map(r => r.slice(0, 3)), about.map(x => [key(sara), x.kind, x.ref]));
    const left = x => be.send('admin_list_parent_notifications', { kind: x.kind, ref: x.ref, not_notified_students: [sara.phone] }, be.owner).not_notified; eq(about.map(left), [[], [], []]);
    has(queue(be, msg(sara, { text: 'only the last one', log_items: [about[2]] })), { queued: 0, skipped: [{ name: 'Sara', reason: 'already contacted' }] });
  });

  it('is not handed out while another request is taking messages, and then goes once', () => {
    const be = open(), sara = be.student('Sara'); queue(be, msg(sara)); be.world.lock.busy = true; const x = be.savedDuring(() => claim(be)); refused(x.result, /busy/); eq([x.saved, states(be)], [false, ['queued']]);
    be.world.lock.busy = false; eq([claim(be).items.length, claim(be).items.length], [1, 0]); has(out(be)[0], { status: 'sending', attempts: '1' });
  });

  it('is handed out once, and a repeated report changes nothing', () => {
    const be = open(), sara = be.student('Sara');
    queue(be, msg(sara));
    const id = claim(be).items[0].id;
    has(claim(be), { items: [], why: 'queue empty', wait_sec: 300 });
    report(be, { id, ok: true, wa_id: 'A' });
    const again = be.savedDuring(() => report(be, [{ id, ok: true, wa_id: 'B' }, { id, ok: false, error: 'late' }]));
    has(again.result, { ok: true, updated: 0 }); eq(again.saved, false);
    be.wait({ days: 1 });
    eq(claim(be).items, []);
    eq(be.rows('ParentNotifications').length, 1);
  });

  it('is not queued a second time by a double tap, nor after the parent was contacted', () => {
    const be = open(), sara = be.student('Sara'), omar = be.student('Omar');
    queue(be, msg(sara));
    const twice = queue(be, [msg(sara), msg(omar), msg(omar)]);
    has(twice, { queued: 1 });
    eq(twice.skipped.map(s => s.name), ['Sara', 'Omar']);
    claim(be).items.forEach(i => report(be, { id: i.id, ok: true }));
    be.wait({ days: 30 });
    has(queue(be, msg(sara, { text: 'another wording' })), { queued: 0, skipped: [{ name: 'Sara', reason: 'already contacted' }] });
    eq(out(be).length, 2);
  });

  it('a contact the teacher wrote down by hand also stops it', () => {
    const be = open(), sara = be.student('Sara');
    be.send('admin_log_parent_notification', { student: sara.phone, kind: 'homework', ref: 'programming/loops', note: 'phoned' }, be.owner);
    has(queue(be, msg(sara)), { queued: 0, skipped: [{ name: 'Sara', reason: 'already contacted' }] });
    has(queue(be, msg(sara, { log_items: [{ kind: 'homework', ref: 'programming/loops' }, { kind: 'quiz', ref: 'programming/loops' }] })), { queued: 1 }, 'something new in it');
  });

  it('the same words to the same number wait a week, whatever they are about', () => {
    const be = open(), sara = be.student('Sara');
    queue(be, msg(sara, { text: 'حصة بكرة  الساعة ٦' }));
    const other = msg(sara, { to: '+' + wa(sara.parent), text: ' حصة بكرة الساعة ٦ ', log_items: [{ kind: 'custom', ref: 'x2' }] });
    has(queue(be, other), { queued: 0 });
    report(be, { id: claim(be).items[0].id, ok: true });
    be.wait({ days: 6 });
    has(queue(be, other), { queued: 0 });
    be.wait({ days: 2 });
    has(queue(be, other), { queued: 1 });
  });

  it('two students of one parent both get theirs', () => {
    const be = open(), a = be.student('Ali', { parent_phone: '01200000005' }), b = be.student('Mona', { parent_phone: '01200000005' });
    has(queue(be, [msg(a), msg(b)]), { queued: 2 });
    eq(claim(be).items.map(i => i.to), ['201200000005', '201200000005']);
  });

  it('says why a message was left out, and queues the rest', () => {
    const be = open(), sara = be.student('Sara'), r = queue(be, [msg(sara, { name: 'no student', student_key: '', student_phone: '' }), msg(sara, { name: 'short number', to: '01100' }),
      msg(sara, { name: 'empty', text: '  ' }), msg(sara, { name: 'long', text: 'x'.repeat(1501) }), msg(sara, { name: 'no log', log_items: [] }),
      msg(sara, { name: 'late', not_after: '2026-12-01T09:59:00Z' }), msg(sara, { name: 'fine', text: 'x'.repeat(1500) })]);
    eq(r.queued, 1);
    eq(r.skipped, [{ name: 'no student', reason: 'no student phone' }, { name: 'short number', reason: 'parent number is not a full international number' }, { name: 'empty', reason: 'empty message' },
      { name: 'long', reason: 'message too long' }, { name: 'no log', reason: 'nothing to log' }, { name: 'late', reason: 'too late (not_after has passed)' }]);
    eq(out(be).map(x => x.student_name), ['fine']);
  });

  it('keeps text exactly as written, even when it looks like a number, a formula or a date', () => {
    const be = open(), s = be.student('0123');
    ['=1+1', '0100', '2026-12-05', 'TRUE', 'سطر\nتاني 🌟'].forEach((text, i) => queue(be, msg(s, { text, log_items: [{ kind: 'custom', ref: 'r' + i }] })));
    eq(claim(be).items.map(i => i.text), ['=1+1', '0100', '2026-12-05', 'TRUE', 'سطر\nتاني 🌟']);
    eq(out(be)[0].student_name, '0123');
  });

  it('a wrong request saves nothing', () => {
    const be = open(), sara = be.student('Sara');
    [[msg(sara), { event: 'party' }], [msg(sara), { send_to: 'everyone' }], [msg(sara), { teacher_id: '12' }], [msg(sara), { not_after: 'soon' }], [[], {}], [Array.from({ length: 201 }, () => msg(sara)), {}]]
      .forEach(([items, o]) => { const x = be.savedDuring(() => queue(be, items, o)); refused(x.result); eq(x.saved, false); });
  });
});

describe('when messages may go', () => {
  it('nothing leaves before 9:00 or from 21:00 on; it waits for the morning', () => {
    const be = open(), a = be.student('A'), b = be.student('B');
    be.setNow('2026-12-01T18:59:59Z'); queue(be, msg(a)); eq(claim(be).items.length, 1, '20:59');
    queue(be, msg(b));
    be.setNow('2026-12-01T19:00:00Z'); has(claim(be), { ok: true, items: [], wait_sec: 900 }, '21:00');
    be.setNow('2026-12-02T06:59:59Z'); eq(claim(be).items, [], '08:59');
    eq(out(be)[1].status, 'queued');
    be.setNow('2026-12-02T07:00:00Z'); eq(claim(be).items.length, 1, '09:00');
  });

  it('the owner can choose other hours', () => {
    const be = open({ WA_HOURS: '14-15' }), a = be.student('A'); queue(be, msg(a));
    eq(claim(be).items, []);
    be.setNow('2026-12-01T12:30:00Z'); eq(claim(be).items.length, 1);
  });

  it('a message with a last time to send is dropped once that time passes', () => {
    const be = open(), a = be.student('A'), b = be.student('B');
    queue(be, [msg(a, { not_after: '2026-12-01T11:00:00Z' }), msg(b)], { not_after: '2026-12-01T12:00:00Z' });
    eq(out(be).map(r => r.not_after), ['2026-12-01T11:00:00Z', '2026-12-01T12:00:00Z'].map(t => String(Date.parse(t))));
    be.setNow('2026-12-01T11:00:00Z');
    eq(claim(be).items.map(i => i.to), [wa(b.parent)]);
    has(out(be)[0], { status: 'expired', error: 'not sent before 2026-12-01 13:00:00', attempts: '0' });
  });

  it('the daily limit counts what is on its way, and starts again the next day', () => {
    const be = open({ WA_DAILY_CAP: '3' }), s = [1, 2, 3, 4, 5].map(i => be.student('S' + i)); queue(be, s.map(x => msg(x)));
    const first = claim(be, { max: 2 }).items; eq(first.length, 2);
    report(be, { id: first[0].id, ok: true });
    const third = claim(be).items; eq(third.length, 1);
    has(claim(be), { items: [], wait_sec: 1800, why: 'daily cap 3 reached' });
    report(be, [{ id: first[1].id, ok: true }, { id: third[0].id, ok: true }]);
    eq(claim(be).items, []);
    be.wait({ days: 1 }); eq(claim(be).items.length, 2);
  });

  it('at most five are handed out at a time, oldest first', () => {
    const be = open(), s = [1, 2, 3, 4, 5, 6, 7].map(i => be.student('S' + i)); queue(be, s.map(x => msg(x)));
    eq(claim(be, { max: 50 }).items.map(i => i.to), s.slice(0, 5).map(x => wa(x.parent)));
    eq(claim(be, { max: 1 }).items.map(i => i.to), [wa(s[5].parent)]);
  });

  it('switched off: nothing can be queued and nothing leaves; what waited is still there when it is on again', () => {
    const be = open(), a = be.student('A'); queue(be, msg(a));
    be.runJob('fu2_wa_modeOff');
    has(claim(be), { ok: true, mode: 'off', items: [] });
    refused(queue(be, msg(be.student('B'))), /switched off/);
    eq(states(be), ['queued']);
    be.runJob('fu2_wa_modeLive'); eq(claim(be).items.length, 1);
  });

  it('a cancelled message never leaves; one the phone already took cannot be cancelled', () => {
    const be = open(), s = ['A', 'B', 'C', 'D'].map(n => be.student(n)); queue(be, s.map(x => msg(x)));
    claim(be, { max: 1 });
    has(be.send('admin_fu2_wa_cancel', { id: out(be)[1].id }, be.owner), { ok: true, cancelled: 1 });
    has(be.send('admin_fu2_wa_cancel', { id: out(be)[0].id }, be.owner), { cancelled: 0 });
    has(be.send('admin_fu2_wa_cancel', {}, be.owner), { cancelled: 0 });
    eq(states(be), ['sending', 'cancelled', 'queued', 'queued']);
    has(be.send('admin_fu2_wa_cancel', { all: true }, be.owner), { cancelled: 2 });
    eq(claim(be).items, []);
    has(queue(be, msg(s[1])), { queued: 1 }, 'a cancelled one may be queued again');
  });
});

describe('the number a message is sent from', () => {
  const setup = () => { const be = open(), t = be.teacher('Mr. Adam', 'math'), s = be.student('Sara'); queue(be, msg(s), { teacher_id: t.phone }); return { be, t, s }; };
  const point = (be, t, session) => be.send('admin_fu2_wa_set_teacher_session', { phone: t.phone, session }, be.owner);

  it("a teacher's message waits until the teacher has a number, and is never sent from the owner's", () => {
    const { be, t } = setup();
    eq(out(be)[0].teacher_id, key(t));
    eq(claim(be).items, []); eq(states(be), ['queued']);
    has(point(be, t, 'Adam-01'), { ok: true, session: 'adam-01' });
    eq(be.rows('Students').find(r => r.phone === t.phone).wa_session, 'adam-01');
    eq(claim(be).items.map(i => i.session), ['adam-01']);
    eq(out(be)[0].session, 'adam-01');
  });

  it('a waiting message follows the teacher to a new number, and waits again when the number is taken away', () => {
    const { be, t } = setup();
    point(be, t, 'other-phone'); eq(claim(be).items, [], 'a number this phone does not run');
    point(be, t, ''); eq(claim(be).items, []);
    point(be, t, 'adam-01'); eq(claim(be).items.length, 1);
  });

  it('only numbers that are connected get messages; the others stay put', () => {
    const { be, t, s } = setup(); point(be, t, 'adam-01');
    queue(be, msg(s, { log_items: [{ kind: 'quiz', ref: 'q' }], text: 'from the owner' }));
    eq(claim(be, { sessions: [{ name: 'ezz-main', max: 5 }] }).items.map(i => i.text), ['from the owner']);
    eq(states(be), ['queued', 'sending']);
    has(claim(be, { sessions: [] }), { items: [] });
    has(claim(be, { sessions: [{ name: 'adam-01', max: 0 }, { name: 'someone-else', max: 5 }] }), { items: [] });
    eq(claim(be, { sessions: [{ name: 'adam-01', max: 1 }] }).items.length, 1);
  });

  it('each number takes no more than it has room for', () => {
    const be = open(), s = [1, 2, 3].map(i => be.student('S' + i)); queue(be, s.map(x => msg(x)));
    eq(claim(be, { sessions: [{ name: 'ezz-main', max: 2 }] }).items.length, 2);
  });

  it("the first phone's old key runs the owner's number only, until the owner removes it", () => {
    const be = open({ WA_SENDER_TOKEN: 'old-key' }), old = { creds: { wa_token: 'old-key' } }, t = be.teacher('Mr. Adam', 'math'), s = be.student('Sara');
    point(be, t, 'adam-01'); queue(be, msg(s), { teacher_id: t.phone });
    eq(claim(be, {}, old).items, []);
    eq(claim(be, { sessions: [{ name: 'adam-01', max: 5 }] }, old).items, []);
    const id = claim(be).items[0].id;
    has(report(be, { id, ok: true }, old), { updated: 0 }, "another phone's message");
    eq(states(be), ['sending']);
    has(be.send('admin_fu2_wa_revoke_old_sender', {}, be.owner), { ok: true, removed: true, device_token_set: true });
    refused(claim(be, {}, old), /Unauthorized/);
    eq(claim(be).ok, true);
  });

  it('a number can only be given to an account that exists, with a proper name', () => {
    const { be, t } = setup();
    refused(be.send('admin_fu2_wa_set_teacher_session', { phone: '01055555555', session: 'adam-01' }, be.owner), /No account/);
    refused(point(be, t, 'adam 01!'));
  });
});

describe('when something goes wrong', () => {
  it('a message the phone never reported is not sent again; the owner is told to look at the chat', () => {
    const be = open(), s = be.student('Sara <3'); queue(be, msg(s)); const id = claim(be).items[0].id;
    be.wait({ minutes: 15 }); be.runJob('fu2_wa_watchdog'); eq(states(be), ['sending'], 'still has its 15 minutes');
    be.wait({ seconds: 1 }); be.runJob('fu2_wa_watchdog');
    eq(states(be), ['unknown']);
    eq(alerts(be).length, 1); ok(/1 message with no report/.test(alerts(be)[0]) && alerts(be)[0].includes('Sara &lt;3'), alerts(be)[0]);
    eq(claim(be).items, []);
    has(queue(be, msg(s)), { queued: 0 });
    be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 1, 'told once');
    has(report(be, { id, ok: true, wa_id: 'late' }), { updated: 1 });
    eq(states(be), ['sent']); eq(be.rows('ParentNotifications').length, 1);
  });

  it('a passing problem is tried three times in all, then given up', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s));
    for (let i = 1; i <= 3; i++) {
      const c = claim(be).items; eq(c.length, 1, 'try ' + i);
      report(be, { id: c[0].id, ok: false, error: 'connection lost', retryable: true });
      has(out(be)[0], { status: i < 3 ? 'queued' : 'failed', attempts: String(i), error: 'connection lost', lease_until: '' });
    }
    eq(claim(be).items, []);
    eq(alerts(be).length, 1); ok(/not sent/.test(alerts(be)[0]) && /Sara: connection lost/.test(alerts(be)[0]));
    eq(be.rows('ParentNotifications').length, 0);
  });

  it('a number without WhatsApp fails at once, and may be queued again after it is corrected', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s));
    report(be, { id: claim(be).items[0].id, ok: false, error: 'not on WhatsApp' });
    eq(states(be), ['failed']); eq(alerts(be).length, 1);
    has(queue(be, msg(s, { to: '201211111111' })), { queued: 1 });
  });

  it('Telegram being down does not lose the report', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s)); be.telegramDown = true;
    has(report(be, { id: claim(be).items[0].id, ok: false, error: 'x' }), { ok: true, updated: 1 });
    eq(states(be), ['failed']);
  });

  it('a report about an unknown or a waiting message changes nothing', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s));
    const { result, saved } = be.savedDuring(() => report(be, [{ id: 'WA-nothing', ok: true }, { id: out(be)[0].id, ok: true }, null]));
    has(result, { ok: true, updated: 0 }); eq(saved, false);
  });

  it('a silent phone with messages waiting is reported once a day, in sending hours only', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s));
    be.send('admin_fu2_wa_heartbeat', { state: 'connected' }, device);
    be.wait({ minutes: 89 }); be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 0);
    be.wait({ minutes: 2 }); be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 1); ok(/phone is silent/.test(alerts(be)[0]) && /1 message is waiting/.test(alerts(be)[0]));
    be.wait({ hours: 1 }); be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 1);
    be.setNow('2026-12-02T05:00:00Z'); be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 1, 'not at 7:00');
    be.setNow('2026-12-02T08:00:00Z'); be.runJob('fu2_wa_watchdog'); eq(alerts(be).length, 2);
  });

  it('a number that was signed out of WhatsApp is reported once', () => {
    const be = open(), beat = (a, b) => be.send('admin_fu2_wa_heartbeat', { state: 'connected', app: '1.2', battery: 80, sessions: { 'ezz-main': a, 'adam-01': b, 'not-ours': 'logged_out' } }, device);
    beat('connected', 'connected'); eq(alerts(be).length, 0);
    beat('connected', 'logged_out'); beat('connected', 'logged_out');
    eq(alerts(be).length, 1); ok(/adam-01 is logged out/.test(alerts(be)[0]));
    const st = be.send('admin_fu2_wa_status', {}, be.owner);
    has(st.phone, { at: '2026-12-01 12:00:00', app: '1.2', battery: 80, sessions: { 'ezz-main': 'connected', 'adam-01': 'logged_out' } });
    beat('connected', 'connected'); beat('connected', 'logged_out'); eq(alerts(be).length, 2, 'a new sign-out is news again');
  });

  it('an old phone app with one number reports its sign-out the same way', () => {
    const be = open(); ['logged_out', 'logged_out'].forEach(state => has(be.send('admin_fu2_wa_heartbeat', { state }, device), { ok: true, mode: 'live' }));
    eq(alerts(be).length, 1);
  });
});

describe('trying it out first', () => {
  it('in test mode everything goes to the owner, named, and no parent is logged', () => {
    const be = open({ WA_MODE: 'test' }), s = be.student('سارة'); has(queue(be, msg(s), { send_to: 'parents' }), { mode: 'test', queued: 1 });
    const c = claim(be); eq(c.mode, 'test'); eq(c.items[0].to, '201000009999');
    ok(c.items[0].text.startsWith('[TEST]') && c.items[0].text.includes('سارة') && c.items[0].text.includes(wa(s.parent)) && c.items[0].text.includes('الواجب لسه'), c.items[0].text);
    has(queue(be, msg(s)), { queued: 0 }, 'one is still on its way');
    report(be, { id: c.items[0].id, ok: true });
    eq(be.rows('ParentNotifications').length, 0);
    has(queue(be, msg(s)), { queued: 1 }, 'the owner may test again');
  });

  it('a monthly report is a test unless it is sent to parents on purpose', () => {
    const be = open(), a = be.student('A'), b = be.student('B'), month = s => msg(s, { text: 'تقرير ' + s.name, log_items: [{ kind: 'monthly', ref: '2026-11' }] });
    has(queue(be, month(a), { event: 'monthly' }), { mode: 'test', queued: 1 });
    has(queue(be, month(b), { event: 'monthly', send_to: 'parents', group_key: '' }), { mode: 'live', queued: 1 });
    const items = claim(be).items; eq(items.map(i => i.to), ['201000009999', wa(b.parent)]);
    report(be, items.map(i => ({ id: i.id, ok: true })));
    const m = be.rows('MonthlyReviews'); eq(m.length, 1);
    eq([key(m[0].student), m[0].month, m[0].status], [key(b), '2026-11', 'sent']);
    eq(logged(be).map(r => r.slice(0, 3)), [[key(b), 'monthly', '2026-11']]);
    has(be.send('admin_monthly_review', { student: b.phone, month: '2026-11' }, be.owner).reviews[0].review, { status: 'sent' });
    has(be.send('admin_monthly_review', { student: a.phone, month: '2026-11' }, be.owner).reviews[0].review, { status: 'pending' });
  });

  it('test mode without a test number refuses instead of reaching parents', () => {
    const be = open({ WA_MODE: 'test', WA_TEST_TO: null }), s = be.student('Sara');
    refused(queue(be, msg(s)), /WA_TEST_TO/); eq(claim(be).items, []);
  });

  it('a live phone that lost its test number leaves test messages waiting', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s), { send_to: 'test' }); setting(be, 'WA_TEST_TO', '');
    eq(claim(be).items, []); eq(states(be), ['queued']);
  });

  it('in test mode, parents\' real messages stay in the queue', () => {
    const be = open(), s = be.student('Sara'); queue(be, msg(s)); be.runJob('fu2_wa_modeTest'); eq(claim(be).items, []); eq(states(be), ['queued']);
  });
});

describe('one message per key', () => {
  it('a second message with the same key is skipped until the first has failed', () => {
    const be = open(), s = be.student('Sara'), a = o => msg(s, Object.assign({ dedupe_key: 'pay-7', log_items: [{ kind: 'custom', ref: 'r1' }] }, o));
    queue(be, a()); eq(out(be)[0].dedupe_key, 'pay-7');
    const b = a({ text: 'different', log_items: [{ kind: 'custom', ref: 'r2' }] });
    eq(queue(be, b).skipped[0].reason, 'duplicate (queued)');
    report(be, { id: claim(be).items[0].id, ok: false, error: 'x' });
    has(queue(be, b), { queued: 1 });
  });
});

describe('who may do what', () => {
  it('only the owner queues, cancels, reads and sets up; only the phone takes and reports', () => {
    const be = open(), s = be.student('Sara'), t = be.teacher('Mr. Adam', 'math'), staff = { nobody: null, student: s, teacher: t, assistant: ownerAssistant(be), "teacher's assistant": teacherAssistant(be, t) };
    queue(be, msg(s));
    const id = out(be)[0].id;
    const notOwner = Object.assign({ 'the phone': device, 'a wrong token': { creds: { token: 'guess' } } }, staff);
    [['admin_fu2_wa_status', {}], ['admin_fu2_wa_enqueue', { event: 'custom', items: [msg(s, { text: 'x', log_items: [{ kind: 'custom', ref: 'z' }] })] }], ['admin_fu2_wa_cancel', { all: true }],
      ['admin_fu2_wa_set_teacher_session', { phone: t.phone, session: 'adam-01' }], ['admin_fu2_wa_setup_device', { sessions: 'ezz-main' }], ['admin_fu2_wa_revoke_old_sender', {}],
      ['admin_fu2_wa_backup_list', {}], ['admin_fu2_wa_claude_key_status', {}], ['admin_fu2_wa_claude_key_set', { clear: true }]].forEach(([a, d]) => allRefused(be, notOwner, a, d));
    const notPhone = Object.assign({ owner: be.owner, app: be.app, 'a wrong key': { creds: { wa_token: 'device-kex' } }, 'an empty key': { creds: { wa_token: '' } } }, staff);
    [['admin_fu2_wa_claim', {}], ['admin_fu2_wa_report', { results: [{ id, ok: true }] }], ['admin_fu2_wa_heartbeat', { state: 'logged_out' }]].forEach(([a, d]) => allRefused(be, notPhone, a, d));
    eq(alerts(be), []);
    has(be.send('admin_fu2_wa_status', {}, be.app), { ok: true }, 'the desktop app is the owner');
  });

  it('the page sees the mode, the hours, today and the last messages', () => {
    const be = open({ WA_DAILY_CAP: '20' }), a = be.student('A'), b = be.student('B'); queue(be, [msg(a), msg(b)]);
    report(be, { id: claim(be, { max: 1 }).items[0].id, ok: true });
    const st = be.send('admin_fu2_wa_status', {}, be.owner);
    has(st, { ok: true, mode: 'live', configured: true, hours: { from: 9, to: 21 }, cap: 20, sent_today: 1, counts: { sent: 1, queued: 1 }, last_backup: null });
    eq(st.recent.map(r => [r.student_name, r.status, r.teacher_id, r.to]), [['B', 'queued', 'owner', wa(b.parent)], ['A', 'sent', 'owner', wa(a.parent)]]);
  });
});

describe('setting the phone up', () => {
  it('starts switched off, and refuses to queue before a phone exists', () => {
    const be = open({ WA_MODE: null, WA_DEVICE_TOKEN: null, WA_DEVICE_SESSIONS: null });
    has(be.send('admin_fu2_wa_status', {}, be.owner), { mode: 'off', configured: false });
    refused(claim(be));
    be.runJob('fu2_wa_modeLive'); refused(queue(be, msg(be.student('Sara'))), /not set up/);
    be.runJob('fu2_wa_setup'); has(be.send('admin_fu2_wa_status', {}, be.owner), { mode: 'live', configured: true });
  });

  it('the app gets the phone its key; a new key stops the old one at once', () => {
    const be = open({ WA_DEVICE_TOKEN: null, WA_DEVICE_SESSIONS: null }), set = o => be.send('admin_fu2_wa_setup_device', o, be.app);
    const a = set({ sessions: ['ezz-main', 'Adam-01'] }); has(a, { ok: true, sessions: ['ezz-main', 'adam-01'] }); ok(a.token.length >= 32);
    eq(set({ sessions: 'ezz-main' }).token, a.token, 'the same key when only the numbers change');
    const b = set({ sessions: 'ezz-main', rotate: true }); ok(b.token !== a.token);
    refused(claim(be, {}, { creds: { wa_token: a.token } })); has(claim(be, {}, { creds: { wa_token: b.token } }), { ok: true });
    refused(set({ sessions: '!!' }));
  });

  it('the hourly check is installed once however often it is set up', () => {
    const be = open(); be.runJob('fu2_wa_installTrigger'); be.runJob('fu2_wa_installTrigger');
    eq(timers(be), [{ fn: 'fu2_wa_watchdog', everyHours: 1 }]);
    be.runJob('fu2_wa_removeTrigger'); eq(timers(be), []);
  });

  it('sending at any hour for a test, and back to normal', () => {
    const be = open(), a = be.student('A'); queue(be, msg(a)); be.setNow('2026-12-01T01:00:00Z');
    eq(claim(be).items, []); be.runJob('fu2_wa_hoursAllDay'); eq(claim(be).items.length, 1);
    be.runJob('fu2_wa_hoursNormal'); has(be.send('admin_fu2_wa_status', {}, be.owner), { hours: { from: 9, to: 21 } });
  });
});

describe('a queue tab from before its newer columns', () => {
  it('still hands its waiting messages to the phone', () => {
    const be = open(), sara = be.student('Sara'); queue(be, msg(sara));
    ['teacher_id', 'session', 'not_after', 'dedupe_key'].forEach(c => be.loseColumn('WaOutbox', c));
    const c = claim(be); has(c, { ok: true }); eq(c.items.map(i => [i.to, i.session]), [[wa(sara.parent), 'ezz-main']]);
    has(out(be)[0], { status: 'sending', attempts: '1', session: 'ezz-main' });
  });
});
finish();
