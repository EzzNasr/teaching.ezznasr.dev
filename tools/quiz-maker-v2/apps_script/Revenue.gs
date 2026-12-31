/* ==========================================================================
   Revenue.gs — the owner's revenue page (dashboard/teacher-stats.html, «الإيرادات»). Nov 2026.

   WHAT COUNTS AS REVENUE (the owner's rule)
   - Only money paid THROUGH THE WEBSITE: a row in the Payments tab (a student pressed "I paid" and typed the
     transfer reference) whose status is "approved". Access given by hand, by a group grant or for center
     attendance never makes a Payments row, so it is never counted.
   - Pending rows are shown apart ("waiting for you"). Rejected / revoked rows are never counted.

   HOW MUCH A PAYMENT IS WORTH (first match wins)
   1. the "amount" column of the Payments row (EGP). New lesson payments get it written when the student
      presses "I paid" (rev_stampLessonPrice_, called from handleRequestAccess in Code.gs). The owner may
      also type an amount there by hand.
   2. the price inside a subscription note that Code.gs writes ("Senior 1 Programming · Chapter 3 · 250 EGP").
   3. otherwise the row has no amount ("unpriced"). Old lesson payments can be filled in ONCE at today's
      lesson price with admin_revenue_fill_old (option C, agreed with the owner 2026-11-13).

   THE LESSON PRICE lives in the Script Property REV_LESSON_PRICE_EGP and is set from the page
   (admin_revenue_set_price). Unset = new lesson payments get no amount.

   ACTIONS (all owner only; routed from Code.gs):
     admin_revenue_report     {}                 -> totals + rows [{month, kind, item, group, amount, count}]
     admin_revenue_set_price  {price}            -> {price}
     admin_revenue_fill_old   {dry_run?}         -> {fillable | filled, price}
     admin_revenue_set_fee    {mode, value}      -> {fee}   the platform's cut of a TEACHER's sales: mode "percent" (0..100)
                                                    or "fixed" (EGP per sale). Script Properties REV_FEE_MODE / REV_FEE_VALUE.
     admin_revenue_by_teacher {}                 -> every approved sale grouped by who earned it: each teacher, the owner
                                                    (subjects no teacher has: no fee) and "shared subject" buckets (a subject with
                                                    two or more teachers, which cannot be split). Per bucket: gross, platform fee,
                                                    net, per-course totals and every purchase (owner only; names, no phones).
   The report holds counts and sums only: no student name, phone or payment reference.
     teacher_revenue_report   {}                 -> the TEACHER's read-only page (dashboard/my-revenue.html):
                                                    cards, courses > lessons (price, videos, visible), every purchase in
                                                    HIS subjects (student name, item, method, date; never a phone or a
                                                    payment reference). The owner gets HIS OWN subjects: those no teacher is assigned to.
                                                    Assistants and students: never.

   FILE RULES: defines only rev_* / REV_* names plus the four handlers; reads the Payments and Groups tabs (and, for
   teacher_revenue_report, Videos, Lessons and QuizContent), writes only the Payments "amount" column (added on the
   first write) and one Script Property.
   ========================================================================== */

var REV_PRICE_PROP = "REV_LESSON_PRICE_EGP";
var REV_MAX_PRICE = 100000;

function rev_denied_() { return { ok: false, error: "Not authorized." }; }

function rev_isOwner_(payload) {
  try { var ctx = typeof p4_ctx === "function" ? p4_ctx(payload || {}) : null; return !!ctx && ctx.kind === "owner"; }
  catch (e) { return false; }
}

// The lesson price in EGP, or null when it is not set (or not a sensible number).
function rev_lessonPrice_() {
  var raw = String(_props().getProperty(REV_PRICE_PROP) || "").trim();
  if (!raw) return null;
  var n = Number(raw);
  return isFinite(n) && n > 0 && n <= REV_MAX_PRICE ? n : null;
}

// A sheet cell (Date or text) -> "yyyy-MM", or "".
function rev_ym_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) return Utilities.formatDate(v, TZ, "yyyy-MM");
  var m = /^(\d{4})-(\d{2})/.exec(String(v == null ? "" : v).trim());
  return m ? m[1] + "-" + m[2] : "";
}

// A positive number from an amount cell ("250", 250, "250 EGP"), else null.
function rev_num_(v) {
  if (typeof v === "number") return isFinite(v) && v > 0 ? v : null;
  var m = /^\s*(\d+(?:\.\d+)?)\s*(?:EGP|جنيه|ج)?\s*$/i.exec(String(v == null ? "" : v));
  return m && +m[1] > 0 ? +m[1] : null;
}

// What was bought: {kind: "lesson"|"chapter"|"term"|"year"|"package", item: key the page can label}.
// Subscription scopes look like "programming/baccalaureate/grade-1-secondary#ch3" / "#t1".
function rev_item_(scope) {
  var s = String(scope == null ? "" : scope).trim().toLowerCase();
  var h = s.indexOf("#");
  if (h === -1) {
    try { if (typeof _canonKey === "function") s = _canonKey(s); } catch (e) { /* keep s */ }
    return { kind: "lesson", item: s };
  }
  var tag = s.slice(h + 1), g = /grade-(\d+)/.exec(s.slice(0, h));
  if (/^p\d+$/.test(tag)) return { kind: "package", item: GRADE_COURSES[s.slice(0, h)] + " · " + _subscriptionName(s) };
  var m = /^(ch|t|y)(\d+)$/.exec(tag);
  if (!m) return { kind: "other", item: s };
  return { kind: m[1] === "ch" ? "chapter" : m[1] === "t" ? "term" : "year", item: (/^science\//.test(s) ? "sci-" : "") + "g" + (g ? g[1] : "?") + "-" + m[1] + m[2] };
}

function rev_phoneKey_(p) {
  var s = "";
  try { s = typeof _canonicalPhone === "function" ? String(_canonicalPhone(p) || "") : ""; } catch (e) { s = ""; }
  s = (s || String(p == null ? "" : p)).replace(/\D/g, "");
  return s.slice(-10);
}

// phone key -> the student's group name (the first group they are in, as the Groups tab is today).
function rev_groupsByPhone_() {
  var out = {};
  db_("Groups").rows({ columns: ["group", "phone"] }).forEach(function (r) {
    var k = rev_phoneKey_(r.phone), g = String(r.group || "").trim();
    if (k && g && !out[k]) out[k] = g;
  });
  return out;
}

// Every payment as {values, col}: values[1], values[2]... are the rows (values[0] is empty), col says which columns exist.
// null when there is no Payments table.
function rev_payments_() {
  var payments = db_("Payments");
  if (!payments.exists()) return null;
  var rows = payments.rows(), col = {};
  Object.keys(rows[0] || {}).forEach(function (name) { col[name] = true; });
  return { values: [null].concat(rows), col: col };
}

function rev_cell_(P, r, name) { return name in P.col ? P.values[r][name] : ""; }

// The amount of one Payments row, or null.
function rev_amountOf_(P, r) {
  var a = rev_num_(rev_cell_(P, r, "amount"));
  if (a !== null) return a;
  var m = _subscriptionNotePrice(rev_cell_(P, r, "scope"), rev_cell_(P, r, "note"));
  return m && m.currency === "EGP" ? m.amount : null;
}

// What one lesson costs: its own price when it is sold alone as a package, else the general lesson price (or null).
function rev_priceOfLesson_(lesson) {
  var offer = _lessonOffer(lesson);
  return offer ? offer.price : rev_lessonPrice_();
}

// Called by handleRequestAccess right after it adds a lesson payment: writes today's lesson price into that row's
// amount column (added on first use). Best effort: a failure never blocks the student's request.
function rev_stampLessonPrice_(row, lesson) {
  try {
    var price = rev_priceOfLesson_(lesson);
    if (price === null) return false;
    db_("Payments").prepare(["amount"]).update(row, { amount: price });
    return true;
  } catch (e) { try { Logger.log("rev_stampLessonPrice_: " + (e && e.message)); } catch (e2) { /* ignore */ } }
  return false;
}

/* ---------------------------------------------------------------- actions */

function admin_revenue_report(payload) {
  if (!rev_isOwner_(payload)) return rev_denied_();
  var today = _todayCairo(), thisMonth = today.slice(0, 7);
  var lastMonth = (function () { var y = +thisMonth.slice(0, 4), m = +thisMonth.slice(5, 7) - 1; if (m < 1) { m = 12; y--; } return y + "-" + (m < 10 ? "0" : "") + m; })();
  var price = rev_lessonPrice_();
  var out = {
    ok: true, generated_at: typeof _cairoIso === "function" ? _cairoIso(new Date()) : String(new Date()),
    this_month: thisMonth, last_month: lastMonth, lesson_price: price, currency: "EGP",
    totals: { this_month: { amount: 0, count: 0 }, last_month: { amount: 0, count: 0 }, all_time: { amount: 0, count: 0 },
              pending: { amount: 0, count: 0 } },
    unpriced: { approved: 0, pending: 0, fillable: 0 },
    rows: []
  };
  var P = rev_payments_();
  if (!P || !("status" in P.col)) return out;
  var groups = rev_groupsByPhone_();
  var agg = {};
  for (var r = 1; r < P.values.length; r++) {
    var st = String(rev_cell_(P, r, "status") || "").trim().toLowerCase();
    if (st !== "approved" && st !== "pending") continue;
    var amount = rev_amountOf_(P, r);
    var it = rev_item_(rev_cell_(P, r, "scope"));
    if (amount === null) {
      out.unpriced[st]++;
      if (it.kind === "lesson") out.unpriced.fillable++;
    }
    if (st === "pending") {
      out.totals.pending.count++;
      if (amount !== null) out.totals.pending.amount += amount;
      continue;
    }
    var ym = rev_ym_(rev_cell_(P, r, "decided_at")) || rev_ym_(rev_cell_(P, r, "created_at"));
    var a = amount === null ? 0 : amount;
    out.totals.all_time.count++; out.totals.all_time.amount += a;
    if (ym === thisMonth) { out.totals.this_month.count++; out.totals.this_month.amount += a; }
    if (ym === lastMonth) { out.totals.last_month.count++; out.totals.last_month.amount += a; }
    var group = groups[rev_phoneKey_(rev_cell_(P, r, "phone"))] || "";
    var key = [ym, it.kind, it.item, group].join("\u0001");
    var row = agg[key] || (agg[key] = { month: ym, kind: it.kind, item: it.item, group: group, amount: 0, count: 0, unpriced: 0 });
    row.count++; row.amount += a; if (amount === null) row.unpriced++;
  }
  Object.keys(agg).sort().forEach(function (k) { out.rows.push(agg[k]); });
  return out;
}

function rev_r2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }

// The platform fee: {mode: "percent"|"fixed", value}. Unset = 0 percent (no fee).
function rev_fee_() {
  var mode = String(_props().getProperty("REV_FEE_MODE") || "percent") === "fixed" ? "fixed" : "percent";
  var v = Number(String(_props().getProperty("REV_FEE_VALUE") || "0"));
  if (!isFinite(v) || v < 0) v = 0;
  if (mode === "percent" && v > 100) v = 100;
  return { mode: mode, value: v };
}

// The fee on ONE sale of `amount` EGP. A fixed fee never exceeds the sale itself.
function rev_feeOf_(fee, amount) {
  if (!amount || amount <= 0) return 0;
  return rev_r2_(fee.mode === "percent" ? amount * fee.value / 100 : Math.min(fee.value, amount));
}

function admin_revenue_set_fee(payload) {
  if (!rev_isOwner_(payload)) return rev_denied_();
  var mode = String(payload && payload.mode || "").trim().toLowerCase();
  if (mode !== "percent" && mode !== "fixed") return { ok: false, error: "Choose percent or fixed." };
  var n = Number(String(payload && payload.value == null ? "" : payload.value).trim());
  if (!isFinite(n) || n < 0) return { ok: false, error: "Enter the fee as a number, like 10." };
  if (mode === "percent" && n > 100) return { ok: false, error: "A percentage cannot be more than 100." };
  if (mode === "fixed" && n > REV_MAX_PRICE) return { ok: false, error: "That fee is too large." };
  n = rev_r2_(n);
  _props().setProperty("REV_FEE_MODE", mode);
  _props().setProperty("REV_FEE_VALUE", String(n));
  return { ok: true, fee: { mode: mode, value: n } };
}

function admin_revenue_by_teacher(payload) {
  if (!rev_isOwner_(payload)) return rev_denied_();
  var fee = rev_fee_(), SUBJ = ["programming", "english", "math", "science"];
  var subjOf = function (key) {
    try { if (typeof p4_subjectOf === "function") { var x = String(p4_subjectOf(key) || ""); if (x) return x; } } catch (e) { /* fall through */ }
    var f = String(key || "").split("#")[0].split("/")[0].toLowerCase();
    return SUBJ.indexOf(f) === -1 ? "" : f;
  };
  // teachers (never the owner's own admin row) and who covers which subject
  var teachers = [], coverage = {};
  try {
    _studentRows().filter(rev_isTeacher_).forEach(function (s) {
      var scope = String(s.teacher_scope).toLowerCase().split(",").map(function (x) { return x.trim(); }).filter(function (x) { return SUBJ.indexOf(x) !== -1; });
      if (!scope.length) return;
      var name = String(s.display_name || "").trim();
      teachers.push({ id: "t:" + (s._row - 1), name: name || "Teacher", scope: scope });
      scope.forEach(function (x) { coverage[x] = (coverage[x] || []).concat([teachers.length - 1]); });
    });
  } catch (e) { /* unreadable: everything counts as the owner's, said so in the report */ }
  var buckets = {}, order = [];
  var bucket = function (id, name, kind, scope, feeApplies, extra) {
    if (!buckets[id]) { buckets[id] = { id: id, name: name, kind: kind, scope: scope, fee_applies: feeApplies, who: extra || [], gross: 0, count: 0, fee: 0, net: 0, unpriced: 0, pending: { count: 0, amount: 0 }, courses: {}, purchases: [] }; order.push(id); }
    return buckets[id];
  };
  var ownSubs = SUBJ.filter(function (x) { return !coverage[x]; });
  bucket("owner", "You (owner)", "owner", ownSubs, false);
  teachers.forEach(function (t) { bucket(t.id, t.name, "teacher", t.scope, true); });
  var bucketFor = function (sub) {
    var cov = coverage[sub];
    if (!cov || !cov.length) return buckets.owner;
    if (cov.length === 1) return buckets[teachers[cov[0]].id];
    return bucket("shared:" + sub, "Shared subject: " + sub, "shared", [sub], true, cov.map(function (k) { return teachers[k].name; }));
  };
  var P = rev_payments_();
  var totals = { gross: 0, fee: 0, net: 0, count: 0, unpriced: 0, pending: { count: 0, amount: 0 } };
  if (P && "status" in P.col && "scope" in P.col) for (var r = 1; r < P.values.length; r++) {
    var st = String(rev_cell_(P, r, "status") || "").trim().toLowerCase();
    if (st !== "approved" && st !== "pending") continue;
    var scopeKey = rev_key_(rev_cell_(P, r, "scope"));
    if (!scopeKey) continue;
    var B = bucketFor(subjOf(scopeKey)), amount = rev_amountOf_(P, r), it = rev_item_(scopeKey);
    if (st === "pending") { B.pending.count++; B.pending.amount = rev_r2_(B.pending.amount + (amount || 0)); totals.pending.count++; totals.pending.amount = rev_r2_(totals.pending.amount + (amount || 0)); continue; }
    var a = amount === null ? 0 : amount, f = B.fee_applies ? rev_feeOf_(fee, a) : 0, course = rev_courseOf_(scopeKey);
    B.count++; B.gross = rev_r2_(B.gross + a); B.fee = rev_r2_(B.fee + f); B.net = rev_r2_(B.net + a - f);
    if (amount === null) B.unpriced++;
    var C = B.courses[course] || (B.courses[course] = { course: course, count: 0, gross: 0, fee: 0, net: 0 });
    C.count++; C.gross = rev_r2_(C.gross + a); C.fee = rev_r2_(C.fee + f); C.net = rev_r2_(C.net + a - f);
    B.purchases.push({ date: rev_day_(rev_cell_(P, r, "decided_at")) || rev_day_(rev_cell_(P, r, "created_at")),
      student: String(rev_cell_(P, r, "name") == null ? "" : rev_cell_(P, r, "name")).trim().slice(0, 80),
      item: scopeKey, name: it.kind === "package" ? it.item : undefined, kind: it.kind, course: course, amount: amount, fee: f, net: rev_r2_(a - f), method: "website" });
    totals.gross = rev_r2_(totals.gross + a); totals.fee = rev_r2_(totals.fee + f); totals.net = rev_r2_(totals.net + a - f); totals.count++;
    if (amount === null) totals.unpriced++;
  }
  var list = order.map(function (id) {
    var B = buckets[id];
    B.courses = Object.keys(B.courses).map(function (k) { return B.courses[k]; }).sort(function (x, y) { return y.gross - x.gross; });
    B.purchases.sort(function (x, y) { return x.date < y.date ? 1 : x.date > y.date ? -1 : 0; });
    return B;
  });
  return { ok: true, generated_at: typeof _cairoIso === "function" ? _cairoIso(new Date()) : String(new Date()), currency: "EGP", fee: fee, buckets: list, totals: totals };
}

function admin_revenue_set_price(payload) {
  if (!rev_isOwner_(payload)) return rev_denied_();
  var n = Number(String(payload && payload.price == null ? "" : payload.price).trim());
  if (!isFinite(n) || n <= 0 || n > REV_MAX_PRICE) return { ok: false, error: "Enter the lesson price as a number of pounds, like 50." };
  n = Math.round(n * 100) / 100;
  _props().setProperty(REV_PRICE_PROP, String(n));
  return { ok: true, price: n };
}

// Option C: give every old LESSON payment (approved or pending) that has no amount today's lesson price.
// Chapter / term rows are never touched. Running it twice changes nothing the second time.
function admin_revenue_fill_old(payload) {
  if (!rev_isOwner_(payload)) return rev_denied_();
  var price = rev_lessonPrice_();
  if (price === null) return { ok: false, error: "Set the lesson price first." };
  var dry = !!(payload && payload.dry_run);
  var work = function () {
    var P = rev_payments_();
    if (!P || !("status" in P.col) || !("scope" in P.col)) return { ok: true, price: price, fillable: 0, filled: 0 };
    var rows = [];
    for (var r = 1; r < P.values.length; r++) {
      var st = String(rev_cell_(P, r, "status") || "").trim().toLowerCase();
      if (st !== "approved" && st !== "pending") continue;
      if (rev_item_(rev_cell_(P, r, "scope")).kind !== "lesson") continue;
      if (rev_amountOf_(P, r) !== null) continue;
      rows.push({ _row: P.values[r]._row, amount: price });
    }
    if (dry || !rows.length) return { ok: true, price: price, fillable: rows.length, filled: 0 };
    db_("Payments").prepare(["amount"]).updateAll(rows);
    return { ok: true, price: price, fillable: rows.length, filled: rows.length };
  };
  return dry ? work() : _withLock(work);
}


/* ---------------------------------------------------------------- the teacher's own page */

// The caller's context when he may open the teacher page, or null: a teacher by session (his subjects) or the owner.
function rev_teacherCtx_(payload) {
  try {
    var ctx = typeof p4_ctx === "function" ? p4_ctx(payload || {}) : null;
    if (!ctx) return null;
    if (ctx.kind === "owner") return ctx;
    if (ctx.kind === "teacher" && ctx.via === "session" && ctx.subjects && ctx.subjects.length) return ctx;
  } catch (e) { /* denied */ }
  return null;
}

function rev_key_(v) {
  var s = String(v == null ? "" : v).trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  try { if (typeof _canonKey === "function" && s.indexOf("#") === -1) s = _canonKey(s); } catch (e) { /* keep s */ }
  return s;
}

// The course of a lesson = its grade folder: "science/secondary/grade-1-secondary/lesson-1" -> "science/secondary/
// grade-1-secondary". A subscription scope "programming/baccalaureate/grade-1-secondary#ch3" -> its grade folder.
function rev_courseOf_(key) {
  var k = String(key || "");
  if (k.indexOf("#") !== -1) return k.split("#")[0];
  var i = k.lastIndexOf("/");
  return i > 0 ? k.slice(0, i) : k;
}

function rev_day_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) return Utilities.formatDate(v, TZ, "yyyy-MM-dd");
  var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v == null ? "" : v).trim());
  return m ? m[1] : "";
}

function rev_flag_(v) { return typeof _isTruthyFlag === "function" ? _isTruthyFlag(v) : v === true || String(v).toLowerCase() === "true"; }

// A teacher's account. The owner's own row never counts as one.
function rev_isTeacher_(s) {
  return String(s.role).trim().toLowerCase() === "teacher" && !rev_flag_(s.is_admin) && s.teacher_scope !== undefined;
}

// The owner's OWN subjects for «إيراداتي»: every subject that no teacher is assigned to (teacher_scope of a
// non-admin teacher). The whole site is the revenue page (admin_revenue_report), not this one.
function rev_ownerSubjects_() {
  var all = { programming: 1, english: 1, math: 1, science: 1 }, taken = {};
  try {
    _studentRows().filter(rev_isTeacher_).forEach(function (s) {
      String(s.teacher_scope).toLowerCase().split(",").forEach(function (x) { x = x.trim(); if (x) taken[x] = 1; });
    });
  } catch (e) { /* unreadable: the owner keeps every subject */ }
  return Object.keys(all).filter(function (x) { return !taken[x]; });
}

function teacher_revenue_report(payload) {
  var ctx = rev_teacherCtx_(payload);
  if (!ctx) return rev_denied_();
  var ownSubs = ctx.kind === "owner" ? rev_ownerSubjects_() : null;
  var mine = function (key) {
    if (!key) return false;
    if (!ownSubs) return p4_inSubjects_(ctx, key);
    var sub = typeof p4_subjectOf === "function" ? String(p4_subjectOf(key) || "") : "";
    return ownSubs.indexOf(sub) !== -1;
  };
  var price = rev_lessonPrice_();
  var lessons = {}, courses = {};
  var lessonOf = function (key) {
    var k = rev_key_(key);
    if (!mine(k) || k.indexOf("#") !== -1 || k.split("/").length < 2) return null;
    return lessons[k] || (lessons[k] = { key: k, course: rev_courseOf_(k), videos: 0, paid_videos: 0, visible: true, quiz: false,
                                          price: price, sales: { count: 0, amount: 0 }, pending: 0 });
  };
  var courseOf = function (key) {
    return courses[key] || (courses[key] = { key: key, lessons: 0, videos: 0, sales: { count: 0, amount: 0 }, subscriptions: { count: 0, amount: 0 } });
  };
  db_("Videos").rows().forEach(function (v) {
    var L = lessonOf(v.lesson);
    if (!L || (v.embed_url !== undefined && !String(v.embed_url || "").trim())) return;
    L.videos++;
    if (rev_flag_(v.locked)) L.paid_videos++;
  });
  db_("QuizContent").rows({ columns: ["lesson"] }).forEach(function (q) { var L = lessonOf(q.lesson); if (L) L.quiz = true; });
  var locks = db_("Lessons");
  if (locks.has("locked")) locks.rows().forEach(function (r) {
    var L = lessonOf(r.lesson);
    if (L && rev_flag_(r.locked)) L.visible = false;
  });
  var out = { ok: true, generated_at: typeof _cairoIso === "function" ? _cairoIso(new Date()) : String(new Date()),
              subjects: ownSubs ? ownSubs : ctx.subjects.slice(), currency: "EGP", lesson_price: price,
              cards: { students: 0, courses: 0, lessons: 0, purchases: 0, total_sales: 0, pending: 0, unpriced: 0 },
              courses: [], lessons: [], purchases: [] };
  var P = rev_payments_();
  if (P && "status" in P.col && "scope" in P.col) for (var r = 1; r < P.values.length; r++) {
    var st = String(rev_cell_(P, r, "status") || "").trim().toLowerCase();
    if (st !== "approved" && st !== "pending") continue;
    var scope = rev_key_(rev_cell_(P, r, "scope"));
    if (!mine(scope)) continue;
    var it = rev_item_(scope), amount = rev_amountOf_(P, r);
    var LP = it.kind === "lesson" ? lessonOf(scope) : null;
    if (st === "pending") { out.cards.pending++; if (LP) LP.pending++; continue; }
    out.cards.purchases++; out.cards.total_sales += amount || 0;
    if (amount === null) out.cards.unpriced++;
    var C = courseOf(rev_courseOf_(scope));
    if (LP) { LP.sales.count++; LP.sales.amount += amount || 0; }
    else { C.subscriptions.count++; C.subscriptions.amount += amount || 0; }
    out.purchases.push({ date: rev_day_(rev_cell_(P, r, "decided_at")) || rev_day_(rev_cell_(P, r, "created_at")),
                         student: String(rev_cell_(P, r, "name") == null ? "" : rev_cell_(P, r, "name")).trim().slice(0, 80),
                         item: scope, name: it.kind === "package" ? it.item : undefined, kind: it.kind, course: rev_courseOf_(scope), amount: amount, method: "website" });
  }
  Object.keys(lessons).sort().forEach(function (k) {
    var L = lessons[k], C = courseOf(L.course);
    out.lessons.push(L);
    C.lessons++; C.videos += L.videos; C.sales.count += L.sales.count; C.sales.amount += L.sales.amount;
  });
  Object.keys(courses).sort().forEach(function (k) {
    var C = courses[k];
    C.total = { count: C.sales.count + C.subscriptions.count, amount: C.sales.amount + C.subscriptions.amount };
    out.courses.push(C);
  });
  out.purchases.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  out.cards.courses = out.courses.length;
  out.cards.lessons = out.lessons.length;
  try {
    if (ctx.kind === "owner") {
      out.cards.students = db_("Students").objects().filter(function (s) { return !rev_flag_(s.is_admin) && !String(s.role || "").trim(); }).length;
    } else {
      out.cards.students = typeof p4_linked_ === "function" ? p4_linked_(ctx).length : 0;
    }
  } catch (e) { out.cards.students = 0; }
  return out;
}
