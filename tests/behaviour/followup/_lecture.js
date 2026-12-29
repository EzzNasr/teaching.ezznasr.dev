// A lecture as the pages see it: the teacher's screen with its changing QR code, and students with their phones.
'use strict';
const crypto = require('crypto');
const { start } = require('../_backend');
const BOT = { ATT_TG_BOT_TOKEN: 'att-bot', ATT_TG_ADMIN_IDS: '7070', ATT_TG_SECRET: 'att-hook' };
const HALL = { lat: 31.2, lng: 29.9, acc: 10 };
const north = (m, acc) => ({ lat: HALL.lat + m / 111195, lng: HALL.lng, acc: acc === undefined ? 10 : acc });

const open = props => { const be = start({ props: Object.assign({}, BOT, props) }); be.runJob('att_setup', 'ATTENDANCE'); return be; };
/** A signed-in teacher account. */
const teacher = (be, name) => {
  const c = be.send('att_user_create', { name }, be.app); if (!c.ok) throw new Error(JSON.stringify(c));
  const t = { id: c.user.user_id, name: c.user.name, password: c.password, creds: {} };
  t.signIn = () => { const l = be.send('att_login', { user_id: t.id, password: t.password }); if (!l.ok) throw new Error(JSON.stringify(l)); t.creds.token = l.token; };   // lasts twelve hours
  t.signIn(); return t;
};
const room = (be, who, name) => be.send('att_calibrate_room', { name: name || 'Hall 1', samples: [HALL] }, who || be.app).room;
/** Starts a lecture. .qr(ago) is the code shown that many seconds ago; .scan() is what the phone gets after scanning. */
const lecture = (be, who, o) => {
  const w = who || be.app, r = be.send('att_start_session', Object.assign({ course: 'Physics' }, o), w); if (!r.ok) throw new Error(JSON.stringify(r));
  const L = { id: r.session_id, start: r, who: w };
  L.qr = ago => crypto.createHmac('sha256', r.session_key).update(L.id + ':' + Math.floor((Date.parse(new Date(be.world.now).toISOString()) / 1000 - (ago || 0)) / 10)).digest('hex').slice(0, 16);
  L.ticket = t => be.send('att_ticket', { session_id: L.id, token: t || L.qr() });
  L.scan = () => { const t = L.ticket(); if (!t.ok) throw new Error(JSON.stringify(t)); return t.ticket; };
  L.detail = () => be.send('att_session_detail', { session_id: L.id }, w);
  L.row = p => be.rows('AttCheckins').find(x => x.session_id === L.id && x.student_id === (p.id || p));
  return L;
};
/** A student's phone: its own key and make. */
let n = 0;
const phone = (id, name, fp) => ({ id, name, secret: 'secret-of-phone-' + (++n), fp: fp || 'make-' + n });
const signUp = (be, L, p, o) => be.send('att_signup', Object.assign({ ticket: L.scan(), student_id: p.id, name: p.name, secret: p.secret, fp: p.fp }, o));
const checkIn = (be, L, p, o) => be.send('att_attend', Object.assign({ ticket: L.scan(), student_id: p.id, secret: p.secret, fp: p.fp, geo: Object.assign({}, HALL, { acc: 5 + (++n % 1000) / 100 }) }, o));
/** Registers and checks in. */
const come = (be, L, p, o) => { const s = signUp(be, L, p); if (!s.ok) throw new Error(JSON.stringify(s)); return checkIn(be, L, p, o); };
const flags = r => (r && r.flags ? r.flags.split(',') : []);
const codes = be => be.rows('AttFlagLog').map(r => r.code);
const bot = be => be.telegram().filter(m => m.token === 'att-bot');
module.exports = { open, teacher, room, lecture, phone, signUp, checkIn, come, flags, codes, bot, north, HALL, BOT };
