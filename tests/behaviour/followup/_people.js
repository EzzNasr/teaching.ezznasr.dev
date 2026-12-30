// People and small steps shared by the follow-up tests. Uses only what ../_backend.js offers.
'use strict';
const { eq, refused } = require('../_backend');

const TELEGRAM = { TELEGRAM_BOT_TOKEN: 'main-bot', TELEGRAM_ADMIN_CHAT_ID: '4242', TELEGRAM_WEBHOOK_SECRET: 'hook-secret', TELEGRAM_BOT_USERNAME: 'example_main_bot' };
const PHONE = { WA_DEVICE_TOKEN: 'device-key', WA_DEVICE_SESSIONS: 'ezz-main,adam-01', WA_TEST_TO: '201000009999' };
const FLAGS = { FF_PARENT_LOG: '1', FF_MONTHLY: '1' };

/** The spare phone that sends WhatsApp messages. */
const device = { name: 'the phone', creds: { wa_token: 'device-key' } };

/** An assistant of the owner. */
const ownerAssistant = (be, name) => {
  const p = be.student(name || 'Office Assistant'), r = be.send('p3_admin_set_role', { phone: p.phone, role: 'assistant' }, be.owner);
  if (!r.ok) throw new Error('no assistant: ' + JSON.stringify(r));
  return be.signIn(p);
};
/** An assistant a teacher appointed. */
const teacherAssistant = (be, teacher, name) => {
  const p = be.student(name || 'Teacher Assistant'), r = be.send('p4_teacher_set_assistant', { phone: p.phone }, teacher);
  if (!r.ok) throw new Error('no assistant: ' + JSON.stringify(r));
  return be.signIn(p);
};
/** Everybody in `who` is turned down and nothing is saved. */
const allRefused = (be, who, action, data) => Object.keys(who).forEach(k => {
  const { result, saved } = be.savedDuring(() => be.send(action, data, who[k]));
  refused(result, null, action + ' by ' + k);
  eq(saved, false, action + ' by ' + k + ' saved something');
});
/** The last ten digits: how the site names a student in lists. */
const key = p => String((p && p.phone) || p).slice(-10);
/** The student record as the dashboard reads it. */
const account = (be, phone) => be.rows('Students').find(r => String(r.phone).slice(-10) === key(phone));

/** The owner changes a setting on the script's settings page. */
const setting = (be, name, value) => { if (value === null) delete be.world.props[name]; else be.world.props[name] = value; };
/** The timed jobs that are installed now: [{ fn, everyHours, everyMinutes, everyDays, atHour }]. */
const timers = be => be.world.triggers.map(t => { const o = { fn: t.fn }; ['everyHours', 'everyMinutes', 'everyDays', 'atHour'].forEach(k => { if (t[k] !== undefined) o[k] = t[k]; }); return o; });

/** What Telegram sends when somebody taps a button under a message. from: the tapper's Telegram id. */
let updates = 7000;
const tap = (be, button, o = {}) => be.raw(JSON.stringify({ update_id: o.update || ++updates, callback_query: { id: 'cq' + updates, data: button, from: { id: o.from || 4242 },
  message: { message_id: o.message || 55, text: o.text || 'the message', chat: { id: o.chat || o.from || 4242, type: 'private' } } } }), Object.assign({ tg: 'hook-secret' }, o.query));
/** What Telegram sends when somebody writes to the bot. */
const write = (be, text, o = {}) => be.raw(JSON.stringify({ update_id: o.update || ++updates, message: { message_id: 9, text, from: { id: o.from || 777, first_name: 'X' }, chat: { id: o.chat || o.from || 777, type: o.type || 'private' } } }), Object.assign({ tg: 'hook-secret' }, o.query));
/** The buttons under a sent message: { label: data }. */
const buttons = t => { const o = {}; (((t.body || {}).reply_markup || {}).inline_keyboard || []).forEach(row => row.forEach(b => { o[b.text] = b.callback_data || b.url; })); return o; };

// ---- lessons and what students do in them
const G2 = 'programming/baccalaureate/grade-2-secondary/', G1 = 'programming/baccalaureate/grade-1-secondary/';
const must = r => { if (!r || r.ok !== true) throw new Error('a step of the test itself failed: ' + JSON.stringify(r)); return r; };
/** A lesson on the site: page, homework, quiz (with its title), and a video. o: { title, quiz: false, video: false, locked: true } */
const lesson = (be, path, o = {}) => {
  ['index', 'quiz', 'assignment'].forEach(f => be.siteFiles.push(path + '/' + f + '.html'));
  if (o.quiz !== false) must(be.send('admin_set_quiz_content', { lesson: path, content_json: JSON.stringify({ title: o.title || path.split('/').pop(), questions: [{ id: 'q1', type: 'mcq', question: '1+1?', options: ['1', '2'], answer: 1 }] }) }, be.owner));
  if (o.video !== false) must(be.send('admin_set_video', { lesson: path, slot: 'lesson', video_url: 'https://www.youtube.com/watch?v=abcdefghijk', locked: !!o.locked }, be.owner));
  if (o.locked) must(be.send('admin_set_lesson_lock', { lesson: path, locked: true }, be.owner));
  return path;
};
const tail = path => path.split('/').pop(), top = path => path.split('/')[0], now = be => new Date(be.world.now).toISOString();
const solveQuiz = (be, s, path, score, total, o) => { must(be.send('upload_quiz_result', Object.assign({ subject: top(path), lesson: tail(path), lesson_path: path, quiz_title: 'Quiz: ' + tail(path), name: s.name, start_time: now(be), end_time: now(be), score, total,
  questions: Array.from({ length: total }, (_, i) => ({ id: 'q' + i, type: 'mcq', is_correct: i < score })) }, o), s)); be.wait({ seconds: 1 }); };
const handIn = (be, s, path) => { must(be.send('upload_submission', { subject: top(path), lesson: tail(path), lesson_path: path, submission_type: 'text', text: 'my homework', name: s.name, submitted_time: now(be) }, s)); be.wait({ seconds: 1 }); };
const watch = (be, s, path, pct) => { must(be.send('record_watch', { lesson: path, pct, duration_s: 600 }, s)); };
const addTo = (be, group, students, who) => must(be.send('admin_group_add', { group, phones: students.map(s => s.phone) }, who || be.owner));

module.exports = { G1, G2, lesson, solveQuiz, handIn, watch, addTo, must, tap, write, buttons, setting, timers, TELEGRAM, PHONE, FLAGS, device, ownerAssistant, teacherAssistant, allRefused, key, account };
