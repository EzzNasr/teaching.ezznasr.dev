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
//   admin_fu2_tq_marks    {quiz}                                    -> {quiz, rows:[{student_key,name,mark,out_of,percent,date,has_parent,has_phone}], left_out:{unclear}}
//   admin_fu2_tq_queue    {quiz, template, audience, send_to, students?, dry_run?}
//                         audience "parents" (default, the parent phone on record) | "students" | "both" (two rows);
//                         send_to "test" (default) | "parents"
//   admin_fu2_tq_template {template} | {reset:true}                -> the caller's saved message (default seeded until saved)
//                         dry_run -> {preview:[{name,text}], skipped}; else -> the outbox answer {mode, queued, skipped}
//
// "Hasn't solved it yet" (Dec 2026): the same four actions with kind:"unsolved" (default "marks"); every answer carries kind.
//   quizzes -> every quiz on the server (QuizContent), also one nobody has solved; its id is the full lesson path.
//   marks   -> {quiz:{.., link}, expected, left_out:{other_grade, no_year, unclear}, quiz_locked, lesson_open, rows:[{student_key, name, has_*, sent}]}
//   queue   -> event "quiz_unsolved"; template fields {name} {quiz} {link} {teacher}; a mark field refuses the request
//   template-> its own saved message, apart from the marks one
// WHO is on the list (fu2_tu_quizOf_): the caller's own current student (not staff, not archived / managerial / other), whose
// year on record is the lesson's grade, who holds live access to THIS lesson (an entitlement covering it, or quiz access),
// can open the quiz now (not locked for them), and has no result for it, online or centre.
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

// "Hasn't solved it yet": its own event, fields and default message. No gendered verb about the student.
var FU2_TU_EVENT = "quiz_unsolved";
var FU2_TU_FIELDS = ["name", "quiz", "link", "teacher"];
var FU2_TU_DEFAULT_TEMPLATE = "السلام عليكم ورحمة الله 🌟\n" +
  "تذكير: {quiz} لسه ما اتحلّش 📝\n" +
  "الاسم: {name}\n" +
  "لينك الامتحان: {link}\n" +
  "بالتوفيق دايماً 💪\n" +
  "{teacher}";
var FU2_TU_SITE = "https://teaching.ezznasr.dev/";
// grade folder in the lesson path -> Students.year (the list in assets/auth.js)
var FU2_TU_YEARS = { "grade-3-preparatory": "prep 3", "grade-1-secondary": "senior 1", "grade-2-secondary": "senior 2", "grade-3-secondary": "senior 3" };

/** false = marks (the default), true = "hasn't solved it yet". */
function fu2_tu_is_(payload) {
  var k = String(payload.kind || "marks").trim().toLowerCase();
  if (k !== "marks" && k !== "unsolved") throw new Error('kind must be "marks" or "unsolved".');
  return k === "unsolved";
}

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

// ---- which exam a result row belongs to ----
// QuizResults keeps the subject and the bare folder name, and two grades can have the same one (science chapter-1-lesson-1 in
// Prep 3 and in Senior 1). Decided when reading, saved rows are never changed: a centre row carries the full path in its
// dedupe_key; else the student's year picks the grade, and an exam title only one of them has must agree with it (or
// decides alone when the year does not say). Anything else is "unclear": never guessed, left out and counted.
/** -> function(row {student_id, subject, lesson, quiz_title, dedupe_key}, year) -> {lesson: full path | "" , slug, unclear}; "" = no clash. */
function fu2_tq_examOf_() {
  var sh = _ss().getSheetByName("QuizContent"), cols = _readColumns(sh, ["lesson"], [], "QuizContent"), by = {}, rowOf = {}, titles = null;
  for (var i = 0; i < cols.n; i++) {
    var l = _canonKey(String(cols.col.lesson[i] == null ? "" : cols.col.lesson[i]).trim().toLowerCase());
    if (l.indexOf("/") === -1 || rowOf.hasOwnProperty(l)) continue;
    rowOf[l] = i;
    var key = _firstSegment(l) + "|" + _lastSegment(l);
    (by[key] = by[key] || []).push(l);
  }
  var norm = function (t) { return String(t == null ? "" : t).replace(/\s+/g, " ").trim().toLowerCase(); };
  var titleOf = function (path) {
    if (!titles) {   // the big column, read once and only when two exams really share a name
      titles = {};
      var json = _readColumns(sh, ["content_json"], [], "QuizContent").col.content_json || [];
      Object.keys(by).forEach(function (k) { if (by[k].length > 1) by[k].forEach(function (p) { try { titles[p] = String(JSON.parse(String(json[rowOf[p]] || "")).title || "").trim(); } catch (e) { titles[p] = ""; } }); });
    }
    return titles[path];
  };
  var examOf = function (r, year) {
    var l = _canonKey(String(r.lesson == null ? "" : r.lesson).trim().toLowerCase().replace(/^\/+|\/+$/g, ""));
    var full = l.indexOf("/") !== -1, slug = _lastSegment(l), all = by[String(r.subject || "").trim().toLowerCase() + "|" + slug] || [];
    if (all.length < 2) return { lesson: "", slug: slug, unclear: false };
    if (full) return { lesson: l, slug: slug, unclear: false };
    var centre = /^centre:[^|]*\|([^|]+)\|/.exec(String(r.dedupe_key || ""));
    if (centre && all.indexOf(_canonKey(centre[1])) !== -1) return { lesson: _canonKey(centre[1]), slug: slug, unclear: false };
    var y = all.filter(function (p) { return year && fu2_tu_yearOf_(p) === year; });
    var ti = norm(r.quiz_title), t = ti ? all.filter(function (p) { return norm(titleOf(p)) === ti; }) : [];
    var pick = y.length === 1 ? (t.length === 1 && t[0] !== y[0] ? "" : y[0]) : t.length === 1 && (!y.length || y.indexOf(t[0]) !== -1) ? t[0] : "";
    return { lesson: pick, slug: slug, unclear: !pick };
  };
  examOf.titleOf = titleOf;
  return examOf;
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
    out[k] = { name: String(r.display_name || "").trim(), phone: String(r.phone || ""), parent: String(r.parent_phone || ""),
      year: String(r.year || "").trim().toLowerCase(),
      current: !String(r.status || "").trim() && !_isTruthyFlag(r.is_admin) && ["teacher", "assistant"].indexOf(String(r.role || "").trim().toLowerCase()) === -1 };
  });
  return out;
}

/** `unclear` (optional) is filled with {"subject|folder" -> {phoneKey: true}}: results whose exam cannot be told (fu2_tq_examOf_). */
/** The caller's quizzes from QuizResults: {id -> {id, subject, lesson, title, last_date, marks:{key -> {score,total,at}}}}. */
function fu2_tq_quizMap_(ctx, studs, unclear) {
  var sh = _dataSs().getSheetByName("QuizResults"), out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  var examOf = fu2_tq_examOf_();
  _sheetValuesAsObjects(sh).forEach(function (r) {
    var k = _phoneKey(r.student_id);
    if (!k || !studs[k]) return;
    if (ctx.kind !== "owner" && !p4_rowOk_(ctx, { subject: r.subject, lesson: r.lesson }, ["subject", "lesson"])) return;
    var id = fu2_tq_quizId_(r);
    if (id.charAt(id.length - 1) === "|") return;
    var exam = examOf(r, studs[k].year), subj = String(r.subject || "").trim().toLowerCase();
    if (exam.unclear) { if (unclear) { var uk = subj + "|" + exam.slug; (unclear[uk] = unclear[uk] || {})[k] = true; } return; }
    if (exam.lesson) id = subj + "|" + exam.lesson;
    // ref_lesson: the contact-log name stays the bare one it always was, so nobody already texted looks new
    var q = out[id] || (out[id] = { id: id, subject: subj, lesson: exam.lesson || String(r.lesson || "").trim(), ref_lesson: String(r.lesson || "").trim(), title: "", last_date: "", marks: {} });
    var at = String(r.date || "") + " " + String(r.start_time || "");
    if (exam.lesson) q.title = examOf.titleOf(exam.lesson) || q.title;   // a shared name: the exam's own title, not one row's
    else if (String(r.quiz_title || "").trim()) q.title = String(r.quiz_title).trim();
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
  var ctx = fu2_tq_ctx_(payload);
  if (fu2_tu_is_(payload)) return fu2_tu_quizzes_(ctx);
  var studs = fu2_tq_students_(ctx), unclear = {}, map = fu2_tq_quizMap_(ctx, studs, unclear), lost = {};
  Object.keys(unclear).forEach(function (u) { Object.keys(unclear[u]).forEach(function (k) { lost[k] = true; }); });
  var list = Object.keys(map).map(function (id) {
    var q = map[id];
    return { id: id, title: q.title || q.lesson, subject: q.subject, lesson: q.lesson, takers: Object.keys(q.marks).length, last_date: q.last_date };
  }).sort(function (a, b) { return a.last_date < b.last_date ? 1 : a.last_date > b.last_date ? -1 : (a.title < b.title ? -1 : 1); });
  var tpl = fu2_tq_savedTemplate_(ctx);
  return { ok: true, kind: "marks", quizzes: list, unclear: Object.keys(lost).length, wa: fu2_tq_waInfo_(ctx), fields: FU2_TQ_FIELDS.slice(),
    template: tpl.template, is_default: tpl.is_default, default_template: FU2_TQ_DEFAULT_TEMPLATE };
}

function fu2_tq_quizOf_(ctx, payload) {
  var studs = fu2_tq_students_(ctx), unclear = {}, map = fu2_tq_quizMap_(ctx, studs, unclear), id = String(payload.quiz || "").trim();
  if (!id || !map.hasOwnProperty(id)) throw fu2_tq_deny_();   // not a quiz, or not the caller's
  var q = map[id], un = unclear[q.subject + "|" + _lastSegment(q.lesson.toLowerCase())] || {};
  return { studs: studs, q: q, unclear: Object.keys(un).filter(function (k) { return !q.marks.hasOwnProperty(k); }).length };
}

// ---- "hasn't solved it yet" ----
/** One stored quiz -> {lesson, subject, title}, or null (no questions, or not a subject of the site). */
function fu2_tu_info_(lesson, json) {
  var quiz = null, subject = p4_subjectOf(lesson);
  try { quiz = json ? JSON.parse(json) : null; } catch (e) { quiz = null; }
  if (!subject || !quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) return null;
  return { lesson: lesson, subject: subject, title: String(quiz.title || "").trim() || _prettyLesson(lesson) };
}
/** Every quiz of the caller's subjects that is on the server, solved by someone or not. */
function fu2_tu_quizzes_(ctx) {
  var sh = _ss().getSheetByName("QuizContent"), list = [], seen = {};
  if (sh && sh.getLastRow() >= 2) _sheetValuesAsObjects(sh).forEach(function (r) {
    var lesson = _canonKey(String(r.lesson || "").trim().toLowerCase());
    if (!lesson || seen[lesson] || !p4_teacherCovers(ctx, lesson)) return;
    var q = fu2_tu_info_(lesson, String(r.content_json || ""));
    if (!q) return;
    seen[lesson] = true;
    list.push({ id: lesson, title: q.title, subject: q.subject, lesson: lesson });
  });
  list.sort(function (a, b) { return a.lesson < b.lesson ? -1 : 1; });
  var tpl = fu2_tq_savedTemplate_(ctx, true);
  return { ok: true, kind: "unsolved", quizzes: list, wa: fu2_tq_waInfo_(ctx), fields: FU2_TU_FIELDS.slice(),
    template: tpl.template, is_default: tpl.is_default, default_template: FU2_TU_DEFAULT_TEMPLATE };
}

/** {phoneKey: "yes" | "unclear"} for this lesson's results (online or centre); "unclear" = maybe the other grade's same-named exam. */
function fu2_tu_solvers_(q, studs) {
  var out = {}, slug = _lastSegment(q.lesson), examOf = fu2_tq_examOf_();
  var cols = _readColumns(_dataSs().getSheetByName("QuizResults"), ["student_id", "lesson"], ["subject", "quiz_title", "dedupe_key"], "QuizResults");
  for (var i = 0; i < cols.n; i++) {
    var l = _canonKey(String(cols.col.lesson[i] == null ? "" : cols.col.lesson[i]).trim().toLowerCase().replace(/^\/+|\/+$/g, ""));
    if (l.indexOf("/") !== -1 ? l !== q.lesson : l !== slug) continue;
    var s = String(cols.col.subject[i] || "").trim().toLowerCase();
    if (s && s !== q.subject) continue;
    var k = _phoneKey(cols.col.student_id[i]);
    if (!k || out[k] === "yes") continue;
    var exam = examOf({ subject: q.subject, lesson: l, quiz_title: cols.col.quiz_title[i], dedupe_key: cols.col.dedupe_key[i] }, (studs[k] || {}).year);
    if (exam.unclear) out[k] = "unclear";
    else if (!exam.lesson || exam.lesson === q.lesson) out[k] = "yes";
  }
  return out;
}
/** Students.year of a lesson's grade folder, "" when the path has none. */
function fu2_tu_yearOf_(lesson) {
  var want = "";
  lesson.split("/").forEach(function (seg) { if (FU2_TU_YEARS.hasOwnProperty(seg)) want = FU2_TU_YEARS[seg]; });
  return want;
}

/** Who should have solved this quiz and hasn't: the rule at the top of this file. q.marks holds the students on the list. */
function fu2_tu_quizOf_(ctx, payload) {
  var lesson = "", q = null;
  try { lesson = _lessonPath(payload.quiz); } catch (e) { throw fu2_tq_deny_(); }
  if (!p4_teacherCovers(ctx, lesson)) throw fu2_tq_deny_();
  q = fu2_tu_info_(lesson, _lookupQuizContent(lesson));
  if (!q) throw fu2_tq_deny_();
  q.id = lesson; q.marks = {}; q.ref = "quiz-unsolved";
  var ss = _ss(), studs = fu2_tq_students_(ctx), today = _todayCairo(), locks = _lockIndex(ss), st = _lessonLockState(locks, lesson);
  var ent = _entitlementIndex(ss), statuses = _paymentStatuses(ss), qa = _quizAccessIndex(ss), solved = fu2_tu_solvers_(q, studs);
  var want = fu2_tu_yearOf_(lesson), left = { other_grade: 0, no_year: 0, unclear: 0 }, expected = 0;
  Object.keys(studs).forEach(function (k) {
    var s = studs[k], own = !!(qa[k] && qa[k][lesson]);
    if (!s.current) return;
    if (st.quiz_locked && !own) return;                                               // they cannot open it
    if (!own && !_entitlementCovers(ent, statuses, k, lesson, ss, today)) return;     // no access to the lesson
    if (want && s.year !== want) { if (!solved[k]) left[s.year ? "other_grade" : "no_year"]++; return; }
    if (solved[k] === "unclear") { left.unclear++; return; }
    expected++;
    if (!solved[k]) q.marks[k] = { score: null, total: null, date: "" };
  });
  return { studs: studs, q: q, link: FU2_TU_SITE + lesson + "/quiz", expected: expected, left_out: left, quiz_locked: st.quiz_locked,
    lesson_open: !st.lesson_locked && (locks.lessons.hasOwnProperty(lesson) || !_teacherLessonDefaultLocked_(lesson)) };
}
function fu2_tu_list_(ctx, payload) {
  var x = fu2_tu_quizOf_(ctx, payload), q = x.q, sent = fu2_tq_sentState_(q);
  var rows = Object.keys(q.marks).map(function (k) {
    var r = fu2_tq_row_(k, x.studs[k], q.marks[k]);
    return { student_key: k, name: r.name, has_parent: r.has_parent, has_phone: r.has_phone, sent: sent[k] || {} };
  }).sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return { ok: true, kind: "unsolved", quiz: { id: q.id, title: q.title, subject: q.subject, lesson: q.lesson, link: x.link }, rows: rows,
    expected: x.expected, left_out: x.left_out, quiz_locked: x.quiz_locked, lesson_open: x.lesson_open, wa: fu2_tq_waInfo_(ctx) };
}

function fu2_tq_row_(k, s, m) {
  var pct = m.score !== null && m.total ? Math.round(m.score / m.total * 100) : null;
  return { student_key: k, name: s.name, mark: m.score, out_of: m.total, percent: pct, date: m.date,
    has_parent: !!fu2_tq_wa_(s.parent), has_phone: !!fu2_tq_wa_(s.phone) };
}

// The contact-log ref one quiz's message (marks, or q.ref = "quiz-unsolved") is queued with (one per audience), the same in queue and status.
function fu2_tq_ref_(q, aud) {
  var l = q.ref_lesson || q.lesson, path = l.toLowerCase().indexOf(q.subject + "/") === 0 ? l : q.subject + "/" + l;
  return ((q.ref || "quiz-marks") + "-" + aud + ":" + path.toLowerCase()).slice(0, 200);   // the outbox keeps 200
}
// Who already got (or is about to get) this quiz's message of the same kind, per audience: "sent" (sent for real, or logged as contacted)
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
  var ctx = fu2_tq_ctx_(payload);
  if (fu2_tu_is_(payload)) return fu2_tu_list_(ctx, payload);
  var x = fu2_tq_quizOf_(ctx, payload), q = x.q, sent = fu2_tq_sentState_(q);
  var rows = Object.keys(q.marks).map(function (k) { var row = fu2_tq_row_(k, x.studs[k], q.marks[k]); row.sent = sent[k] || {}; return row; })
    .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return { ok: true, kind: "marks", quiz: { id: q.id, title: q.title || q.lesson, subject: q.subject, lesson: q.lesson }, rows: rows, left_out: { unclear: x.unclear }, wa: fu2_tq_waInfo_(ctx) };
}

/** The fields of this kind of message (FU2_TQ_FIELDS unless given); unknown {words} stay as typed. Emojis pass through untouched. */
function fu2_tq_render_(template, v, fields) {
  return fu2_tq_clean_(String(template).replace(/\{([a-z_]+)\}/g, function (all, f) {
    if ((fields || FU2_TQ_FIELDS).indexOf(f) === -1) return all;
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
function fu2_tq_checkTemplate_(v, unsolved) {
  var t = fu2_tq_clean_(v).trim();
  if (!t) throw new Error("Write the message first.");
  if (t.length > FU2_TQ_TEMPLATE_MAX) throw new Error("The message is too long (" + FU2_TQ_TEMPLATE_MAX + " characters at most).");
  // {mark} and the like would reach the parent as typed: nobody on this list has a mark.
  var bad = unsolved ? FU2_TQ_FIELDS.filter(function (f) { return FU2_TU_FIELDS.indexOf(f) === -1 && t.indexOf("{" + f + "}") !== -1; }) : [];
  if (bad.length) throw new Error("These students have no mark yet: take {" + bad[0] + "} out of the message.");
  return t;
}

// ---- the teacher's saved message (one per teacher, Script Properties; the default until they save one) ----
// The "hasn't solved it yet" message is saved apart from the marks one.
function fu2_tq_tplKey_(ctx, unsolved) { return (unsolved ? "FU2_TU_TPL_" : "FU2_TQ_TPL_") + fu2_tq_teacherId_(ctx); }
function fu2_tq_savedTemplate_(ctx, unsolved) {
  var t = "";
  try { t = String(_props().getProperty(fu2_tq_tplKey_(ctx, unsolved)) || ""); } catch (e) { t = ""; }
  return { template: t || (unsolved ? FU2_TU_DEFAULT_TEMPLATE : FU2_TQ_DEFAULT_TEMPLATE), is_default: !t };
}
/** {template} saves it; {reset:true} goes back to the default. */
function fu2_tq_template_(payload) {
  var ctx = fu2_tq_ctx_(payload), un = fu2_tu_is_(payload), key = fu2_tq_tplKey_(ctx, un), dflt = un ? FU2_TU_DEFAULT_TEMPLATE : FU2_TQ_DEFAULT_TEMPLATE;
  if (payload.reset) _props().setProperty(key, "");   // "" = the default
  else {
    var t = fu2_tq_checkTemplate_(payload.template, un);
    _props().setProperty(key, t === dflt ? "" : t);
  }
  var s = fu2_tq_savedTemplate_(ctx, un);
  return { ok: true, kind: un ? "unsolved" : "marks", template: s.template, is_default: s.is_default, default_template: dflt };
}

function fu2_tq_teacherName_(ctx) {
  if (ctx.kind === "owner") return String(_props().getProperty("TEACHER_DISPLAY_NAME") || "Eng. EzzNasr");
  var name = "";
  _sheetValuesAsObjects(_students()).forEach(function (r) { if (!name && _phonesMatch(r.phone, ctx.id)) name = String(r.display_name || "").trim(); });
  return name;
}

function fu2_tq_queue_(payload) {
  var ctx = fu2_tq_ctx_(payload), un = fu2_tu_is_(payload), x = un ? fu2_tu_quizOf_(ctx, payload) : fu2_tq_quizOf_(ctx, payload), q = x.q;
  var template = fu2_tq_checkTemplate_(payload.template, un);
  var audience = String(payload.audience || "parents").trim().toLowerCase();
  if (FU2_TQ_AUDIENCES.indexOf(audience) === -1) throw new Error('audience must be "parents", "students" or "both".');
  var sendTo = String(payload.send_to || "test").trim().toLowerCase();
  if (sendTo !== "test" && sendTo !== "parents") throw new Error('send_to must be "test" or "parents".');

  // Which students: everyone on the list, or a chosen subset. A key that is not one of them refuses the whole request
  // (unsolved: the caller's own student who is off the list by now, e.g. just solved it, is only skipped).
  var keys = Object.keys(q.marks), gone = {};
  if (payload.students !== undefined && payload.students !== null) {
    if (!Array.isArray(payload.students) || payload.students.length > 300) throw new Error("students must be a list.");
    var want = {};
    payload.students.forEach(function (s) {
      var k = _phoneKey(s);
      if (un && k && x.studs.hasOwnProperty(k) && !q.marks.hasOwnProperty(k)) { gone[k] = true; return; }
      if (!k || !q.marks.hasOwnProperty(k)) throw fu2_tq_deny_();
      want[k] = true;
    });
    keys = Object.keys(want);
  }
  if (!keys.length && !Object.keys(gone).length) throw new Error("Nothing to send.");

  var title = q.title || q.lesson, teacher = fu2_tq_teacherName_(ctx), items = [], preview = [];
  var skipped = Object.keys(gone).sort().map(function (k) { return { name: x.studs[k].name, reason: "not on the list any more (solved it, or lost access)" }; });
  var who = audience === "both" ? ["parents", "students"] : [audience];
  keys.sort().forEach(function (k) {
    var s = x.studs[k], m = q.marks[k], row = fu2_tq_row_(k, s, m);
    var text = fu2_tq_render_(template, { name: s.name, mark: row.mark, out_of: row.out_of, percent: row.percent === null ? null : row.percent + "%",
      quiz: title, teacher: teacher, date: m.date, link: x.link }, un ? FU2_TU_FIELDS : FU2_TQ_FIELDS);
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
  if (payload.dry_run) return { ok: true, kind: un ? "unsolved" : "marks", preview: preview, skipped: skipped, wa: fu2_tq_waInfo_(ctx) };
  if (!items.length) return { ok: true, kind: un ? "unsolved" : "marks", mode: "", queued: 0, skipped: skipped };

  // A fresh payload: nothing the page sent reaches the outbox except what was checked above.
  var res = fu2_wa_enqueue_({ token: payload.token, student_id: payload.student_id, event: un ? FU2_TU_EVENT : FU2_TQ_EVENT, send_to: sendTo,
    group: String(title).slice(0, 100), group_key: ((un ? "tu:" : "tq:") + q.id).slice(0, 100), teacher_id: fu2_tq_teacherId_(ctx), items: items });
  res.kind = un ? "unsolved" : "marks";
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
