// The owner's Telegram reminders about each group's week: what is due, when, once, and the buttons under them.
'use strict';
const { start, describe, it, eq, ok, has, refused, finish } = require('../_backend');
const { FLAGS, TELEGRAM, tap, buttons, timers, ownerAssistant, teacherAssistant, allRefused, G2, lesson, addTo, watch, handIn, solveQuiz, must } = require('./_people');

const P = G2 + 'loops', Q = G2 + 'lists';
// A group that meets on Saturday 9:00: last session 28 November, next one 5 December.
const setup = o => {
  const be = start({ props: Object.assign({}, FLAGS, TELEGRAM, o) }), a = be.student('A'), b = be.student('B'); lesson(be, P); lesson(be, Q); addTo(be, 'Saturday', [a, b]);
  must(be.send('admin_followup_save_group', { group: 'Saturday', weekday: 6, time: '09:00', current_lesson: P, hw_lessons: [Q], quiz_lessons: [Q] }, be.owner)); return { be, a, b };
};
const tick = be => { const n = be.telegram().length, result = be.runJob('fu2_notify_tick'); return { result, sent: be.telegram().slice(n).filter(m => m.method === 'sendMessage') }; };
const at = (be, day, time) => be.setNow(new Date(day + 'T' + time + ':00+02:00').toISOString());
const attended = (be, list) => must(be.send('admin_followup_set_attendance', { lesson: P, items: list.map(([s, mode]) => ({ phone: s.phone, mode })), grant: false }, be.owner));
const settings = (be, o, who) => be.send('admin_fu2_notify_settings_save', Object.assign({ group: 'saturday' }, o), who || be.owner);
const first = t => (t.sent[0] ? t.sent[0].text.split('\n')[0] : '');

describe('a week of reminders', () => {
  it('come one after another at the chosen hour, each once, and name the students left', () => {
    const { be, a, b } = setup(), seen = [], hour = (d, t) => { at(be, d, t); tick(be).sent.forEach(m => seen.push([d.slice(-2) + ' ' + t, m.text.split('\n')[0].replace(/<\/?b>/g, '')])); };
    be.setNow('2026-11-28T06:00:00Z'); hour('2026-11-28', '09:30'); hour('2026-11-28', '10:00'); hour('2026-11-28', '11:00'); hour('2026-11-28', '12:00'); attended(be, [[a, 'online'], [b, 'online']]);
    hour('2026-12-02', '15:59'); hour('2026-12-02', '16:00'); hour('2026-12-02', '17:00'); watch(be, a, P, 80); hour('2026-12-03', '16:00'); hour('2026-12-04', '16:00'); handIn(be, b, Q); solveQuiz(be, b, Q, 5, 5); hour('2026-12-05', '08:30'); hour('2026-12-05', '16:00');
    eq(seen, [['28 10:00', '📋 Saturday: mark attendance, 2 students unmarked.'], ['28 12:00', '⏭️ Saturday: move the group on to the next lesson.'], ['02 16:00', '🎬 Saturday: remind the group to watch the video, 2 not done.'], ['03 16:00', '👀 Saturday: message the parents, 1 student has not watched the video.'],
      ['04 16:00', '📝 Saturday: remind the group about homework, 2 missing.'], ['05 16:00', '📚 Saturday: message the parents, 1 student is missing homework or the quiz.'], ['05 16:00', '⏭️ Saturday: move the group on to the next lesson.']]);
    eq(be.rows('FollowupNotifications').map(r => [r.group_key, r.group, r.session_date, r.event, r.count]).slice(0, 3), [['saturday', 'Saturday', '2026-11-28', 'attendance', '2'], ['saturday', 'Saturday', '2026-11-28', 'advance_lessons', '1'], ['saturday', 'Saturday', '2026-12-05', 'remind_watch', '2']]);
  });
  it('a message goes to every owner chat with its lesson, the time and working buttons', () => {
    const { be } = setup({ TELEGRAM_ADMIN_CHAT_ID: '4242, 5353' }), t = tick(be); eq(t.result, { ok: true, sent: 1, failed: 0 }); eq(t.sent.map(m => m.chat).sort(), ['4242', '5353']); ok(/12:00 PM Alex/.test(t.sent[0].text) && /loops/i.test(t.sent[0].text));
    eq(buttons(t.sent[0]), { Open: 'https://teaching.ezznasr.dev/dashboard/followup.html#g=saturday&step=advance_lessons', 'Snooze 1 day': 'fu:snooze:saturday', Done: 'fu:done:saturday:advance_lessons:2026-11-28' });
  });
  it('parents are not to be messaged about a student whose attendance is not marked', () => {
    const { be, a, b } = setup(); attended(be, [[a, 'online']]); at(be, '2026-12-03', '16:00'); const t = tick(be); ok(t.sent.some(m => /1 student has not watched the video\. 1 more waiting for attendance first\./.test(m.text))); void b;
  });
  it('a student who came to the centre needs no video', () => { const { be, a, b } = setup(); attended(be, [[a, 'center'], [b, 'online']].slice(0, 1)); attended(be, [[b, 'online']]); at(be, '2026-12-02', '16:00'); eq(first(tick(be)).replace(/<\/?b>/g, ''), '🎬 Saturday: remind the group to watch the video, 1 not done.'); });
  it('parents already contacted are not counted again', () => {
    const { be, a, b } = setup(); attended(be, [[a, 'online'], [b, 'online']]); [a, b].forEach(s => be.send('admin_log_parent_notification', { student: s.phone, kind: 'custom', ref: 'watch:' + P }, be.owner)); at(be, '2026-12-03', '16:00'); ok(!tick(be).sent.some(m => /watched/.test(m.text)));
  });
  it('a group without a day or lesson gets one reminder a week to set it up', () => {
    const be = start({ props: Object.assign({}, FLAGS, TELEGRAM) }); addTo(be, 'New', [be.student('A')]); ok(/set the weekday, time and current lesson/.test(first(tick(be)))); be.wait({ hours: 3 }); eq(tick(be).sent, []); at(be, '2026-12-06', '15:00'); eq(tick(be).sent, []); at(be, '2026-12-06', '16:00'); eq(tick(be).sent.length, 1);
  });
});

describe('when nothing is sent', () => {
  it('at night', () => { const { be } = setup(); ['2026-12-01 22:00', '2026-12-02 00:30', '2026-12-02 07:59'].forEach(x => { at(be, ...x.split(' ')); eq(tick(be).sent, []); }); at(be, '2026-12-02', '08:00'); eq(tick(be).sent.length, 1); });
  it('while the group is switched off or snoozed', () => {
    const { be } = setup(); settings(be, { enabled: false }); eq(tick(be).sent, []); settings(be, { enabled: true, snooze_until: '2026-12-02' }); eq(tick(be).sent, []); at(be, '2026-12-02', '08:00'); eq(tick(be).sent.length, 1);
  });
  it('and a message Telegram did not take is tried again, then not repeated', () => {
    const { be } = setup(); be.telegramDown = true; eq(tick(be).result, { ok: true, sent: 0, failed: 1 }); eq(be.rows('FollowupNotifications'), []); be.telegramDown = false; eq(tick(be).result.sent, 1); eq(tick(be).result.sent, 0);
  });
  it('a chosen hour moves the timed ones', () => { const { be } = setup(); must(be.send('admin_fu2_mark_done', { group: 'saturday', kind: 'advance', session_date: '2026-11-28' }, be.owner)); settings(be, { hour: 20 }); at(be, '2026-12-02', '19:59'); eq(tick(be).sent, []); at(be, '2026-12-02', '20:00'); ok(/watch the video/.test(first(tick(be)))); });
});

describe('the buttons', () => {
  const reminder = be => tick(be).sent[0];
  it('Done finishes that reminder on the page too', () => {
    const { be } = setup(); tap(be, buttons(reminder(be)).Done); eq(be.rows('FollowupDone').map(r => [r.group_key, r.kind, r.session_date, r.by]), [['saturday', 'advance', '2026-11-28', 'telegram:4242']]); eq(be.send('admin_followup_overview', {}, be.owner).groups[0].done, ['advance|2026-11-28']);
    ok(be.telegram().some(m => m.method === 'editMessageText' && /Marked done/.test(m.text)));
  });
  it('Snooze is quiet until tomorrow', () => { const { be } = setup(); tap(be, buttons(reminder(be))['Snooze 1 day']); has(be.rows('NotifySettings')[0], { group_key: 'saturday', enabled: 'TRUE', snooze_until: '2026-12-02' }); });
  it('work for a group with spaces in its name', () => {
    ['Senior 1 Saturday', 'Prep 3 - 6.30 pm'].forEach(group => {
      const be = start({ props: Object.assign({}, FLAGS, TELEGRAM) }); lesson(be, P); addTo(be, group, [be.student('A')]);
      must(be.send('admin_followup_save_group', { group, weekday: 6, time: '09:00', current_lesson: P }, be.owner));
      const b = buttons(reminder(be)); ok(b.Done && b['Snooze 1 day'], group + ' has both buttons');
      tap(be, b.Done); eq(be.rows('FollowupDone').map(r => [r.group_key, r.kind]), [[group.toLowerCase(), 'advance']], group);
      tap(be, b['Snooze 1 day']); has(be.rows('NotifySettings')[0], { group_key: group.toLowerCase(), snooze_until: '2026-12-02' });
    });
  });
  it('work for the owner only', () => { const { be } = setup(), d = buttons(reminder(be)); [d.Done, d['Snooze 1 day']].forEach(x => { eq(be.savedDuring(() => tap(be, x, { from: 666 })).saved, false); eq(be.savedDuring(() => tap(be, x, { query: { tg: 'wrong' } })).saved, false); }); });
  it('one that means nothing changes nothing', () => { const { be } = setup(); ['fu:done:saturday:attendance:2026-11-28', 'fu:jump:saturday'].forEach(x => eq(be.savedDuring(() => tap(be, x)).saved, false, x)); });
});

describe('from the page', () => {
  it('done is saved once', () => {
    const { be } = setup(), done = o => be.send('admin_fu2_mark_done', Object.assign({ group: 'saturday', kind: 'watch', session_date: '2026-12-05' }, o), be.owner); eq(done(), { ok: true, done: ['watch|2026-12-05'] }); done(); eq(done({ kind: 'hw' }).done, ['watch|2026-12-05', 'hw|2026-12-05']); eq(be.rows('FollowupDone').length, 2);
    [{ group: '' }, { kind: 'all' }, { session_date: '5/12' }].forEach(o => { const x = be.savedDuring(() => done(o)); refused(x.result); eq(x.saved, false); }); at(be, '2026-12-02', '16:00'); ok(!tick(be).sent.some(m => /watch the video/.test(m.text)));
  });
  it('settings start on at 16:00 and change one at a time', () => {
    const { be } = setup(); eq(be.send('admin_followup_overview', {}, be.owner).groups[0].notify, { enabled: true, hour: 16, snooze_until: '' }); eq(settings(be, { hour: 18 }).settings, { enabled: true, hour: 18, snooze_until: '' }); eq(settings(be, { enabled: false }).settings, { enabled: false, hour: 18, snooze_until: '' });
    eq(be.send('admin_fu2_notify_settings_get', {}, be.owner), { ok: true, groups: { saturday: { enabled: false, hour: 18, snooze_until: '' } } }); eq(be.rows('NotifySettings').length, 1); [{ hour: 24 }, { hour: 'x' }, { hour: 8.5 }, { snooze_until: 'tomorrow' }, { group: '' }].forEach(o => { const x = be.savedDuring(() => settings(be, o)); refused(x.result); eq(x.saved, false); });
  });
  it('a test message reaches the owner', () => { const { be } = setup(); eq(be.send('admin_fu2_notify_test', {}, be.owner), { ok: true, sent_to: 1 }); has(be.telegram().pop(), { chat: '4242' }); eq(be.runJob('fu2_notify_sendTest').sent_to, 1); be.telegramDown = true; eq(be.send('admin_fu2_notify_test', {}, be.owner).sent_to, 0); });
  it('is for the owner and, except the test, their assistant', () => {
    const { be, a } = setup(), t = be.teacher('T', 'math'), h = ownerAssistant(be), no = { nobody: null, a, t, ta: teacherAssistant(be, t) };
    [['admin_fu2_mark_done', { group: 'saturday', kind: 'watch', session_date: '2026-12-05' }], ['admin_fu2_notify_settings_get', {}], ['admin_fu2_notify_settings_save', { group: 'saturday', hour: 9 }]].forEach(([x, d]) => { allRefused(be, no, x, d); has(be.send(x, d, h), { ok: true }); });
    const n = be.telegram().length; allRefused(be, Object.assign({ h }, no), 'admin_fu2_notify_test', {}); eq(be.telegram().length, n);
  });
  it("a teacher marks their own group's work", () => { const be = start({ props: Object.assign({}, FLAGS, TELEGRAM) }), t = be.teacher('T', 'math'); addTo(be, 'Math 1', [be.student('A')], t); has(be.send('admin_fu2_mark_done', { group: 'math 1', kind: 'hw', session_date: '2026-12-05' }, t), { ok: true, done: ['hw|2026-12-05'] }); });
});

describe('the hourly timer', () => {
  it('is set once however often it is installed, and can be taken away', () => { const { be } = setup(), n = () => timers(be).filter(t => t.fn === 'fu2_notify_tick'); be.runJob('fu2_notify_installTrigger'); be.runJob('fu2_notify_installTrigger'); eq(n().length, 1); has(n()[0], { everyHours: 1 }); eq(be.runJob('fu2_notify_removeTrigger'), 1); eq(n(), []); });
});
finish();
