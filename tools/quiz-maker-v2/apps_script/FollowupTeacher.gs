// =====================================================================================
// FollowupTeacher.gs  (WhatsApp phase B2: a teacher sends their own students' quiz marks)
// Plan: docs/plans/auto-approval-and-wa-senders.md, module B, phase B2.
//
// A teacher (or the owner) picks one of THEIR quizzes on dashboard/my-messages.html, sees their students' marks, writes one
// short message with placeholders, previews it and queues it in the WhatsApp outbox (FollowupWhatsApp.gs, event
// "quiz_marks"). The queued rows carry teacher_id, so the phone sends them from that teacher's own WhatsApp number
// (`wa_session` on their Students row); with no number set the rows simply wait, they are never sent from another number.
//
// Who may call (P4_ACTIONS rule "T": the owner, or a teacher by dashboard session; never an assistant, a student or a
// desktop token): checked again here through p4_ctx. A teacher sees and messages only
//   - quizzes of their own subjects (p4_rowOk_ on the QuizResults row's subject / lesson), and
//   - students linked to them (p4_ownsStudent).
// The server builds every recipient number from the Students sheet: the page sends only student keys, and one key that is
// not the caller's own student who took that quiz refuses the WHOLE request ("Not authorized.").
//
// TEST first: send_to defaults to "test" (WA_TEST_TO gets every message with a [TEST] header, nothing is logged), even
// while WA_MODE is live. "parents" only takes effect in live mode (fu2_wa_batchMode_).
//
// Actions (routed by FollowupRouter.gs, admin_fu2_* prefix):
//   admin_fu2_tq_quizzes  {}                                        -> {quizzes:[{id,title,subject,lesson,takers,last_date}], wa:{mode,ready}}
//   admin_fu2_tq_marks    {quiz}                                    -> {quiz, rows:[{student_key,name,mark,out_of,percent,date,has_parent,has_phone}]}
//   admin_fu2_tq_queue    {quiz, template, audience, send_to, students?, dry_run?}
//                         audience "parents" (default, the parent phone on record) | "students" | "both" (two rows);
//                         send_to "test" (default) | "parents"
//   admin_fu2_tq_template {template} | {reset:true}                -> the caller's saved message (default seeded until saved)
//                         dry_run -> {preview:[{name,text}], skipped}; else -> the outbox answer {mode, queued, skipped}
// =====================================================================================

var FU2_TQ_EVENT = "quiz_marks";
var FU2_TQ_TEMPLATE_MAX = 800;
var FU2_TQ_FIELDS = ["name", "mark", "out_of", "percent", "quiz", "teacher", "date"];
var FU2_TQ_AUDIENCES = ["parents", "students", "both"];
// The seeded message: every teacher starts with it and may save their own (admin_fu2_tq_template). Plain Unicode emojis
// (no skin tones or joined sequences), so every WhatsApp version shows them.
var FU2_TQ_DEFAULT_TEMPLATE = "السلام عليكم ورحمة الله 🌟\n" +
  "نتيجة {name} في {quiz} 📝\n" +
  "الدرجة: {mark} من {out_of} ({percent}) ✅\n" +
  "بالتوفيق دايماً 💪\n" +
  "{teacher}";

function fu2_tq_deny_() { return new Error("Not authorized."); }

/** The caller: owner (any route), or a teacher by dashboard session with subjects. Anything else throws. */
function fu2_tq_ctx_(payload) {
  var ctx = null;
  try { ctx = typeof p4_ctx === "function" ? p4_ctx(payload || {}) : null; } catch (e) { ctx = null; }
  if (!ctx) throw fu2_tq_deny_();
  if (ctx.kind === "owner") return ctx;
  if (ctx.kind === "teacher" && ctx.via === "session" && ctx.subjects && ctx.subjects.length) return ctx;
  throw fu2_tq_deny_();
}
function fu2_tq_teacherId_(ctx) { return ctx.kind === "owner" ? "owner" : _phoneKey(ctx.id); }

/** Same rule as the follow-up page (FollowupLogic.waDigits): Egyptian mobiles -> 20XXXXXXXXXX, "+"/"00" numbers kept. */
function fu2_tq_wa_(raw) {
  var s = String(raw == null ? "" : raw).replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 0x0660; })
    .replace(/[۰-۹]/g, function (d) { return d.charCodeAt(0) - 0x06F0; }).trim();
  if (!s) return "";
  var intl = /^(\+|00)/.test(s), digits = s.replace(/\D/g, "");
  if (/^00/.test(s)) digits = digits.replace(/^00/, "");
  if (/^(?:20|0)?1[0125]\d{8}$/.test(digits)) return "20" + digits.slice(-10);
  if (intl && !/^20/.test(digits) && digits.length >= 8 && digits.length <= 15) return digits;
  return "";
}

function fu2_tq_num_(v) { var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).trim()); return isFinite(n) ? n : null; }
function fu2_tq_quizId_(r) { return String(r.subject || "").trim().toLowerCase() + "|" + String(r.lesson || "").trim(); }

/** The caller's students: {phoneKey -> {name, phone, parent}}. The owner gets everyone. */
function fu2_tq_students_(ctx) {
  var out = {};
  _sheetValuesAsObjects(_students()).forEach(function (r) {
    var k = _phoneKey(r.phone);
    if (!k || out[k]) return;
    if (ctx.kind !== "owner" && !p4_ownsStudent(ctx, r.phone)) return;
    out[k] = { name: String(r.display_name || "").trim(), phone: String(r.phone || ""), parent: String(r.parent_phone || "") };
  });
  return out;
}

/** The caller's quizzes from QuizResults: {id -> {id, subject, lesson, title, last_date, marks:{key -> {score,total,at}}}}. */
function fu2_tq_quizMap_(ctx, studs) {
  var sh = _dataSs().getSheetByName("QuizResults"), out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  _sheetValuesAsObjects(sh).forEach(function (r) {
    var k = _phoneKey(r.student_id);
    if (!k || !studs[k]) return;
    if (ctx.kind !== "owner" && !p4_rowOk_(ctx, { subject: r.subject, lesson: r.lesson }, ["subject", "lesson"])) return;
    var id = fu2_tq_quizId_(r);
    if (id.charAt(id.length - 1) === "|") return;
    var q = out[id] || (out[id] = { id: id, subject: String(r.subject || "").trim().toLowerCase(), lesson: String(r.lesson || "").trim(), title: "", last_date: "", marks: {} });
    var at = String(r.date || "") + " " + String(r.start_time || "");
    if (String(r.quiz_title || "").trim()) q.title = String(r.quiz_title).trim();
    if (String(r.date || "") > q.last_date) q.last_date = String(r.date || "");
    var prev = q.marks[k];
    if (!prev || at >= prev.at) q.marks[k] = { score: fu2_tq_num_(r.score), total: fu2_tq_num_(r.total), at: at, date: String(r.date || "") };   // latest attempt
  });
  return out;
}

function fu2_tq_waInfo_(ctx) {
  var mode = "off", ready = false;
  try { mode = fu2_wa_mode_(); } catch (e) { /* outbox file missing: off */ }
  try { ready = !!fu2_wa_sessionOf_(fu2_tq_teacherId_(ctx), fu2_wa_teacherSessions_()); } catch (e) { ready = false; }
  return { mode: mode, ready: ready };
}

function fu2_tq_quizzes_(payload) {
  var ctx = fu2_tq_ctx_(payload), studs = fu2_tq_students_(ctx), map = fu2_tq_quizMap_(ctx, studs);
  var list = Object.keys(map).map(function (id) {
    var q = map[id];
    return { id: id, title: q.title || q.lesson, subject: q.subject, lesson: q.lesson, takers: Object.keys(q.marks).length, last_date: q.last_date };
  }).sort(function (a, b) { return a.last_date < b.last_date ? 1 : a.last_date > b.last_date ? -1 : (a.title < b.title ? -1 : 1); });
  var tpl = fu2_tq_savedTemplate_(ctx);
  return { ok: true, quizzes: list, wa: fu2_tq_waInfo_(ctx), fields: FU2_TQ_FIELDS.slice(),
    template: tpl.template, is_default: tpl.is_default, default_template: FU2_TQ_DEFAULT_TEMPLATE };
}

function fu2_tq_quizOf_(ctx, payload) {
  var studs = fu2_tq_students_(ctx), map = fu2_tq_quizMap_(ctx, studs), id = String(payload.quiz || "").trim();
  if (!id || !map.hasOwnProperty(id)) throw fu2_tq_deny_();   // not a quiz, or not the caller's
  return { studs: studs, q: map[id] };
}

function fu2_tq_row_(k, s, m) {
  var pct = m.score !== null && m.total ? Math.round(m.score / m.total * 100) : null;
  return { student_key: k, name: s.name, mark: m.score, out_of: m.total, percent: pct, date: m.date,
    has_parent: !!fu2_tq_wa_(s.parent), has_phone: !!fu2_tq_wa_(s.phone) };
}

// The contact-log ref one quiz's marks message is queued with (one per audience), the same in queue and status.
function fu2_tq_ref_(q, aud) {
  var path = q.lesson.toLowerCase().indexOf(q.subject + "/") === 0 ? q.lesson : q.subject + "/" + q.lesson;
  return "quiz-marks-" + aud + ":" + path.toLowerCase();
}
// Who already got (or is about to get) this quiz's marks, per audience: "sent" (sent for real, or logged as contacted)
// or "queued" (waiting in the phone's queue or being sent). Test-mode rows went to the test number, so they don't count.
function fu2_tq_sentState_(q) {
  var out = {}, refs = { parents: fu2_tq_ref_(q, "parents"), students: fu2_tq_ref_(q, "students") };
  var put = function (k, aud, st, at) {
    var o = out[k] || (out[k] = {}), cur = o[aud];
    if (!cur || (cur.status !== "sent" && st === "sent")) o[aud] = { status: st, at: at || "" };
  };
  try {
    var logged = fu2_wa_loggedMap_();
    Object.keys(q.marks).forEach(function (k) {
      ["parents", "students"].forEach(function (aud) { if (logged[k + "|custom|" + refs[aud]]) put(k, aud, "sent", ""); });
    });
  } catch (e) { console.error("tq sent log: " + e); }
  try {
    var sh = _dataSs().getSheetByName(FU2_WA_SHEET);
    if (sh) fu2_wa_rows_(sh).forEach(function (r) {
      if (r.mode !== "live" || !q.marks.hasOwnProperty(r.student_key)) return;
      var st = r.status === "sent" ? "sent" : (r.status === "queued" || r.status === "sending" || r.status === "unknown") ? "queued" : "";
      if (!st) return;
      fu2_wa_items_(r).forEach(function (it) {
        ["parents", "students"].forEach(function (aud) { if (it.kind === "custom" && it.ref === refs[aud]) put(r.student_key, aud, st, st === "sent" ? r.sent_at : ""); });
      });
    });
  } catch (e) { console.error("tq sent outbox: " + e); }
  return out;
}

function fu2_tq_marks_(payload) {
  var ctx = fu2_tq_ctx_(payload), x = fu2_tq_quizOf_(ctx, payload), q = x.q, sent = fu2_tq_sentState_(q);
  var rows = Object.keys(q.marks).map(function (k) { var row = fu2_tq_row_(k, x.studs[k], q.marks[k]); row.sent = sent[k] || {}; return row; })
    .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return { ok: true, quiz: { id: q.id, title: q.title || q.lesson, subject: q.subject, lesson: q.lesson }, rows: rows, wa: fu2_tq_waInfo_(ctx) };
}

/** {name} {mark} {out_of} {percent} {quiz} {teacher} {date}; unknown {words} stay as typed. Emojis pass through untouched. */
function fu2_tq_render_(template, v) {
  return fu2_tq_clean_(String(template).replace(/\{([a-z_]+)\}/g, function (all, f) {
    if (FU2_TQ_FIELDS.indexOf(f) === -1) return all;
    var x = v[f];
    return x === null || x === undefined ? "-" : String(x);
  })).trim();
}

/** Emojis are two UTF-16 units; a half one (from a cut string or a bad paste) shows as a box on WhatsApp, and arrives here
 *  as a lone surrogate or already turned into U+FFFD. Drop only those; whole emojis (joined, skin tones, U+FE0F) are kept. */
function fu2_tq_clean_(s) {
  return String(s == null ? "" : s).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1")
    .replace(/�/g, "").replace(/\r\n?/g, "\n");
}
function fu2_tq_checkTemplate_(v) {
  var t = fu2_tq_clean_(v).trim();
  if (!t) throw new Error("Write the message first.");
  if (t.length > FU2_TQ_TEMPLATE_MAX) throw new Error("The message is too long (" + FU2_TQ_TEMPLATE_MAX + " characters at most).");
  return t;
}

// ---- the teacher's saved message (one per teacher, Script Properties; the default until they save one) ----
function fu2_tq_tplKey_(ctx) { return "FU2_TQ_TPL_" + fu2_tq_teacherId_(ctx); }
function fu2_tq_savedTemplate_(ctx) {
  var t = "";
  try { t = String(_props().getProperty(fu2_tq_tplKey_(ctx)) || ""); } catch (e) { t = ""; }
  return { template: t || FU2_TQ_DEFAULT_TEMPLATE, is_default: !t };
}
/** {template} saves it; {reset:true} goes back to the default. */
function fu2_tq_template_(payload) {
  var ctx = fu2_tq_ctx_(payload), key = fu2_tq_tplKey_(ctx);
  if (payload.reset) _props().setProperty(key, "");   // "" = the default
  else {
    var t = fu2_tq_checkTemplate_(payload.template);
    _props().setProperty(key, t === FU2_TQ_DEFAULT_TEMPLATE ? "" : t);
  }
  var s = fu2_tq_savedTemplate_(ctx);
  return { ok: true, template: s.template, is_default: s.is_default, default_template: FU2_TQ_DEFAULT_TEMPLATE };
}

function fu2_tq_teacherName_(ctx) {
  if (ctx.kind === "owner") return String(_props().getProperty("TEACHER_DISPLAY_NAME") || "Eng. EzzNasr");
  var name = "";
  _sheetValuesAsObjects(_students()).forEach(function (r) { if (!name && _phonesMatch(r.phone, ctx.id)) name = String(r.display_name || "").trim(); });
  return name;
}

function fu2_tq_queue_(payload) {
  var ctx = fu2_tq_ctx_(payload), x = fu2_tq_quizOf_(ctx, payload), q = x.q;
  var template = fu2_tq_checkTemplate_(payload.template);
  var audience = String(payload.audience || "parents").trim().toLowerCase();
  if (FU2_TQ_AUDIENCES.indexOf(audience) === -1) throw new Error('audience must be "parents", "students" or "both".');
  var sendTo = String(payload.send_to || "test").trim().toLowerCase();
  if (sendTo !== "test" && sendTo !== "parents") throw new Error('send_to must be "test" or "parents".');

  // Which students: all who took it, or a chosen subset. A key that is not one of them refuses the whole request.
  var keys = Object.keys(q.marks);
  if (payload.students !== undefined && payload.students !== null) {
    if (!Array.isArray(payload.students) || payload.students.length > 300) throw new Error("students must be a list.");
    var want = {};
    payload.students.forEach(function (s) {
      var k = _phoneKey(s);
      if (!k || !q.marks.hasOwnProperty(k)) throw fu2_tq_deny_();
      want[k] = true;
    });
    keys = Object.keys(want);
  }
  if (!keys.length) throw new Error("Nothing to send.");

  var title = q.title || q.lesson, teacher = fu2_tq_teacherName_(ctx), items = [], skipped = [], preview = [];
  var who = audience === "both" ? ["parents", "students"] : [audience];
  keys.sort().forEach(function (k) {
    var s = x.studs[k], m = q.marks[k], row = fu2_tq_row_(k, s, m);
    var text = fu2_tq_render_(template, { name: s.name, mark: row.mark, out_of: row.out_of, percent: row.percent === null ? null : row.percent + "%",
      quiz: title, teacher: teacher, date: m.date });
    who.forEach(function (aud) {
      var label = aud === "parents" ? "parent" : "student";
      var to = fu2_tq_wa_(aud === "parents" ? s.parent : s.phone);
      if (!to) { skipped.push({ name: s.name, to: label, reason: "no " + label + " number" }); return; }
      if (aud === "parents" && _phoneKey(s.parent) === k) { skipped.push({ name: s.name, to: label, reason: "parent number is the student's own" }); return; }
      preview.push({ name: s.name, to: label, text: text });
      // one contact-log ref per audience, so "both" queues two rows and a double tap still queues none
      items.push({ student_key: k, student_phone: s.phone, name: s.name, to: to, text: text, label: label,
        log_items: [{ kind: "custom", ref: fu2_tq_ref_(q, aud) }] });
    });
  });
  if (payload.dry_run) return { ok: true, preview: preview, skipped: skipped, wa: fu2_tq_waInfo_(ctx) };
  if (!items.length) return { ok: true, mode: "", queued: 0, skipped: skipped };

  // A fresh payload: nothing the page sent reaches the outbox except what was checked above.
  var res = fu2_wa_enqueue_({ token: payload.token, student_id: payload.student_id, event: FU2_TQ_EVENT, send_to: sendTo,
    group: String(title).slice(0, 100), group_key: ("tq:" + q.id).slice(0, 100), teacher_id: fu2_tq_teacherId_(ctx), items: items });
  res.skipped = skipped.concat(res.skipped || []);
  res.wa = fu2_tq_waInfo_(ctx);
  return res;
}

// ---------------------------------------------------------------------------------------------
// route map for FollowupRouter.gs
// ---------------------------------------------------------------------------------------------
function fu2_tq_wrap_(fn) {
  return function (payload) {
    try { return fn(payload || {}); }
    catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  };
}
function fu2_tq_routes_() {
  return {
    admin_fu2_tq_quizzes: fu2_tq_wrap_(fu2_tq_quizzes_),
    admin_fu2_tq_marks: fu2_tq_wrap_(fu2_tq_marks_),
    admin_fu2_tq_queue: fu2_tq_wrap_(fu2_tq_queue_),
    admin_fu2_tq_template: fu2_tq_wrap_(fu2_tq_template_),
  };
}
