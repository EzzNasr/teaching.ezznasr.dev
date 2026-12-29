// Teachers: teacher accounts and app tokens, a teacher's own assistants, and a teacher correcting a student's name or phone.

// Who is calling comes from p4_ctx (Permissions.gs), which students are his from p4_ownsStudent (TeacherScope.gs). When either
// cannot answer, the request is refused.
// Run from the editor: p4_setup, p4_mint_teacher_token, p4_revoke_teacher_token, p4_selfTest_team.

var P4T_SUBJECTS = ["programming", "english", "math", "science"];
var P4T_STU_COLS = ["role", "teacher_scope", "assistant_of"];   // columns of Students, added on first use
var P4T_GENERIC = "Could not apply that change.";
var P4T_LOCK_MS = 20000;
var P4T_LOOKUP_LIMIT = 30;
var P4T_LOOKUP_WINDOW_S = 3600;
// Ships OFF: Drive meta files and written-image file names still carry the old phone and cannot
// be rewritten. An explicit "1" in Script Properties turns it on.
var P4T_PHONE_EDIT_DEFAULT = "0";

// Every table that keeps data by a student's phone.
var P4T_PHONE_STORES = [
  { tab: "Entitlements", col: "phone" },
  { tab: "Payments", col: "phone" },
  { tab: "QuizAccess", col: "phone" },
  { tab: "Groups", col: "phone" },
  { tab: "Attendance", col: "phone" },
  { tab: "WatchProgress", col: "phone" },
  { tab: "ParentNotifications", col: "student" },
  { tab: "MonthlyReviews", col: "student" },
  { tab: "QuizResults", col: "student_id" },
  { tab: "Submissions", col: "student_id" },
  { tab: "WrittenAnswers", col: "student_id" }
];

// ---------------------------------------------------------------- small pure helpers

function p4t_denied_() { return { ok: false, error: "Not authorized." }; }
function p4t_generic_() { return { ok: false, error: P4T_GENERIC }; }
function p4t_lc_(v) { return String(v == null ? "" : v).trim().toLowerCase(); }

function p4t_hash_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ((b & 0xff) + 0x100).toString(16).slice(1); }).join("");
}

// "math, Programming" -> "math,programming". Returns null for anything unknown, "*" included.
// "" -> "" (meaning: no scope).
function p4t_scope_(raw) {
  var parts = String(raw == null ? "" : raw).split(",").map(p4t_lc_).filter(function (x) { return x !== ""; });
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    if (P4T_SUBJECTS.indexOf(parts[i]) === -1) return null;
    if (out.indexOf(parts[i]) === -1) out.push(parts[i]);
  }
  return out.join(",");
}

// Trim, strip control characters, 2 to 80 characters. Returns "" when not acceptable.
function p4t_cleanName_(v) {
  if (typeof v !== "string") return "";
  var s = v.replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim();
  var n = Array.from(s).length;
  return n >= 2 && n <= 80 ? s : "";
}

// Egyptian mobile in canonical form (same rule as auth.js isEgyptMobile), else "".
function p4t_cleanPhone_(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  var d = _canonicalPhone(v);
  return /^01[0125]\d{8}$/.test(d) ? d : "";
}

function p4t_maxAssistants_() {
  var n = parseInt(_props().getProperty("P4_MAX_ASSISTANTS") || "5", 10);
  return isNaN(n) || n < 0 ? 5 : n;
}

function p4t_phoneEditOn_() {
  var v = _props().getProperty("P4_TEACHER_PHONE_EDIT");
  if (v === null || v === undefined || String(v).trim() === "") v = P4T_PHONE_EDIT_DEFAULT;
  return String(v).trim() !== "0";
}

function p4t_ctx_(payload) {
  try { return typeof p4_ctx === "function" ? p4_ctx(payload) : null; } catch (e) { return null; }
}
function p4t_isOwner_(payload) { var c = p4t_ctx_(payload); return !!c && c.kind === "owner"; }

function p4t_who_(payload) {
  try { return typeof _p3Who === "function" ? _p3Who(payload) : String((payload && payload.student_id) || "admin-token"); } catch (e) { return "admin"; }
}
function p4t_audit_(payload, action, target, before, after) {
  try { if (typeof p2_audit === "function") p2_audit(p4t_who_(payload), action, target, before, after); } catch (e) { /* best effort */ }
}

// One lookup bucket per teacher: p4_lookupAllowed_ (TeacherScope.gs) when present, otherwise the same idea on
// CacheService (key p4lk:<principal or id>, 30 per rolling window). true = allowed.
function p4t_lookup_(ctx) {
  try {
    if (typeof p4_lookupAllowed_ === "function") {
      var r = p4_lookupAllowed_(ctx);
      return !(r === false || r === null || r === undefined || (typeof r === "object" && r.ok === false));
    }
  } catch (e) { return false; }
  try {
    var id = String((ctx && (ctx.principal || ctx.id)) || "");
    if (!id) return false;
    var cache = CacheService.getScriptCache(), key = "p4lk:" + id;
    var now = Math.floor(Date.now() / 1000), n = 0, t0 = now;
    var raw = cache.get(key);
    if (raw) { var p = String(raw).split("|"); n = parseInt(p[0], 10) || 0; t0 = parseInt(p[1], 10) || now; }
    if (now - t0 >= P4T_LOOKUP_WINDOW_S) { n = 0; t0 = now; }
    if (n >= P4T_LOOKUP_LIMIT) return false;
    cache.put(key, (n + 1) + "|" + t0, Math.max(1, P4T_LOOKUP_WINDOW_S - (now - t0)));
    return true;
  } catch (e2) { return false; }
}

// ---------------------------------------------------------------- accounts

// Used only by FollowupWhatsApp.gs. Delete it when that file no longer calls it.
function p4t_ensureCol_(sheet, name) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  for (var i = 0; i < headers.length; i++) if (String(headers[i]).trim() === name) return i + 1;
  var last = sheet.getLastColumn();
  if (typeof sheet.getMaxColumns === "function" && last >= sheet.getMaxColumns()) sheet.insertColumnAfter(last);
  sheet.getRange(1, last + 1).setValue(name);
  return last + 1;
}

// The Students table for writing: role, teacher_scope and assistant_of are added when missing.
function p4t_studentsForWrite_() { return db_("Students").prepare(P4T_STU_COLS); }

// The account with this phone among rows of _studentRows(), or null.
function p4t_find_(rows, phone) {
  var target = _normalizePhone(phone);
  return (target && rows.filter(function (s) { return _phonesMatch(s.phone, target); })[0]) || null;
}

function p4t_isAdmin_(s) { return _isTruthyFlag(s.is_admin); }
function p4t_isAssistantOf_(s, teacherPhone) { return p4t_lc_(s.role) === "assistant" && _phonesMatch(s.assistant_of, teacherPhone); }
function p4t_phoneOut_(v) { return _restoreLeadingZero(String(v == null ? "" : v)); }
function p4t_nameOut_(v) { return String(v == null ? "" : v); }

function p4t_now_() { return Utilities.formatDate(new Date(), "Africa/Cairo", "yyyy-MM-dd HH:mm:ss"); }

// ---------------------------------------------------------------- editor functions

// Run once from the editor; running it again changes nothing.
function p4_setup() {
  var done = [];
  p4t_studentsForWrite_();
  done.push("Students columns: " + P4T_STU_COLS.join(", "));
  ["GroupOwners", "TeacherTelegram", "StudentEditLog"].forEach(function (name) { db_(name).prepare(); done.push("tab " + name); });
  var props = _props();
  if (!props.getProperty("P4_TEACHER_TOKENS")) props.setProperty("P4_TEACHER_TOKENS", "{}");
  if (!props.getProperty("P4_MAX_ASSISTANTS")) props.setProperty("P4_MAX_ASSISTANTS", "5");
  if (props.getProperty("P4_TEACHER_PHONE_EDIT") === null || props.getProperty("P4_TEACHER_PHONE_EDIT") === undefined) props.setProperty("P4_TEACHER_PHONE_EDIT", P4T_PHONE_EDIT_DEFAULT);
  Logger.log("p4_setup OK | " + done.join(" | ") + " | P4_TEACHER_PHONE_EDIT=" + (props.getProperty("P4_TEACHER_PHONE_EDIT")));
  return "OK";
}

function p4t_tokens_() {
  try {
    var o = JSON.parse(_props().getProperty("P4_TEACHER_TOKENS") || "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch (e) { return {}; }
}

// Logs the raw token ONCE (Executions log). Only its SHA-256 hex is stored.
function p4_mint_teacher_token(name, scope) {
  var nm = String(name == null ? "" : name).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.\-]{0,39}$/.test(nm)) throw new Error("Token name: 1 to 40 letters, digits, space, dot, dash or underscore.");
  var sc = p4t_scope_(scope);
  if (sc === null || sc === "") throw new Error("Scope must be one or more of: " + P4T_SUBJECTS.join(", ") + ".");
  var raw = "p4t_" + Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  _withLock(function () {
    var all = p4t_tokens_();
    Object.keys(all).forEach(function (h) { if (all[h] && p4t_lc_(all[h].name) === p4t_lc_(nm)) throw new Error('A token named "' + nm + '" already exists. Revoke it first.'); });
    all[p4t_hash_(raw)] = { name: nm, scope: sc, created: p4t_now_().replace(" ", "T") };
    _props().setProperty("P4_TEACHER_TOKENS", JSON.stringify(all));
  });
  Logger.log("TEACHER TOKEN for \"" + nm + "\" (scope " + sc + "). Copy it now; it is never shown again:\n" + raw);
  return raw;
}

function p4_revoke_teacher_token(name) {
  var nm = p4t_lc_(name), removed = 0;
  _withLock(function () {
    var all = p4t_tokens_();
    Object.keys(all).forEach(function (h) { if (all[h] && p4t_lc_(all[h].name) === nm) { delete all[h]; removed++; } });
    _props().setProperty("P4_TEACHER_TOKENS", JSON.stringify(all));
  });
  Logger.log("p4_revoke_teacher_token: removed " + removed + " token(s) named \"" + name + "\".");
  return removed;
}

// ---------------------------------------------------------------- owner: accounts

// {phone, scope}: scope "math" (or "math,english") makes a teacher; "" removes him.
function p4_admin_set_teacher(payload) {
  payload = payload || {};
  if (!p4t_isOwner_(payload)) return p4t_denied_();
  var phone = _normalizePhone(payload.phone);
  if (!phone) return { ok: false, error: "Missing phone number." };
  var scope = p4t_scope_(payload.scope);
  if (scope === null) return { ok: false, error: "Unknown subject. Use: " + P4T_SUBJECTS.join(", ") + "." };
  var res = _withLock(function () {
    var table = p4t_studentsForWrite_(), rows = _studentRows(), s = p4t_find_(rows, phone);
    if (!s) return { ok: false, error: "No student account with that phone number." };
    if (p4t_isAdmin_(s)) return { ok: false, error: "This account is the owner; its role can't be changed here." };
    var beforeRole = p4t_lc_(s.role), beforeScope = p4t_lc_(s.teacher_scope);
    var out = { ok: true, phone: p4t_phoneOut_(s.phone) };
    if (scope !== "") {
      table.update(s._row, { role: "teacher", teacher_scope: scope, assistant_of: "" });
      out.role = "teacher"; out.scope = scope;
      out._before = { role: beforeRole, scope: beforeScope }; out._after = { role: "teacher", scope: scope };
      return out;
    }
    // Removal. Only a teacher is demoted; any other role is left alone.
    if (beforeRole !== "teacher") { out.role = beforeRole === "assistant" ? "assistant" : "student"; out.scope = ""; out._noop = true; return out; }
    table.update(s._row, { role: "", teacher_scope: "" });
    table.updateAll(rows.filter(function (a) { return a !== s && p4t_isAssistantOf_(a, s.phone); })     // his assistants go with him
      .map(function (a) { return { _row: a._row, role: "", assistant_of: "" }; }));
    out.role = "student"; out.scope = "";
    out._before = { role: "teacher", scope: beforeScope }; out._after = { role: "student", scope: "" };
    return out;
  });
  if (res && res.ok && !res._noop && res._before) p4t_audit_(payload, "p4_admin_set_teacher", res.phone, res._before, res._after);
  if (res) { delete res._before; delete res._after; delete res._noop; }
  return res;
}

// {} -> {ok, teachers:[{phone,name,scope,telegram,assistants:[{phone,name}]}], tokens:[{name,scope,created}]}
function p4_admin_list_teachers(payload) {
  if (!p4t_isOwner_(payload)) return p4t_denied_();
  var students = _studentRows(), linked = [];
  try {
    linked = db_("TeacherTelegram").rows({ columns: ["teacher_id"] }).map(function (r) { return r.teacher_id; });
  } catch (e) { /* unreadable: nobody linked */ }
  var teachers = students.filter(function (s) { return p4t_lc_(s.role) === "teacher" && !p4t_isAdmin_(s); }).map(function (s) {
    return { phone: p4t_phoneOut_(s.phone), name: p4t_nameOut_(s.display_name), scope: p4t_lc_(s.teacher_scope),
             telegram: linked.some(function (l) { return _phonesMatch(l, s.phone); }), assistants: p4t_assistantsOf_(students, s.phone) };
  });
  var toks = p4t_tokens_(), tokens = Object.keys(toks).map(function (h2) {
    return { name: String(toks[h2] && toks[h2].name || ""), scope: String(toks[h2] && toks[h2].scope || ""), created: String(toks[h2] && toks[h2].created || "") };
  });
  return { ok: true, teachers: teachers, tokens: tokens };
}

// {limit?} newest first, default 200.
// Rows from StudentEditLog (teachers editing a student's name/phones) plus the AuditLog rows written by a teacher or
// an assistant (attendance, grades, parent contacts, group settings...). Each row says who: actor_kind
// "teacher" | "assistant", actor_id (phone) and actor_name. The owner's own AuditLog rows are left out.
function p4_admin_list_edit_log(payload) {
  if (!p4t_isOwner_(payload)) return p4t_denied_();
  var limit = parseInt(payload && payload.limit, 10);
  if (isNaN(limit) || limit < 1) limit = 200;
  limit = Math.min(limit, 1000);
  var rows = [];
  db_("StudentEditLog").rows({ last: limit }).reverse().forEach(function (r) {
    var o = { source: "edit" };
    Object.keys(r).forEach(function (col) { if (col !== "_row") o[col] = String(r[col] == null ? "" : r[col]); });
    rows.push(o);
  });
  var staff = {};
  try { staff = p4t_staffByPhone_(); } catch (e) { staff = {}; }
  rows.forEach(function (o) { var who = staff[_normalizePhone(o.actor_id)]; if (who && !o.actor_name) o.actor_name = who.name; });
  try { rows = rows.concat(p4t_staffAudit_(staff, limit)); } catch (e2) { Logger.log("staff audit read failed: " + (e2 && e2.message)); }
  rows.sort(function (a, b) { return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0; });
  return { ok: true, rows: rows.slice(0, limit) };
}

// {normalized phone: {kind: "teacher"|"assistant", name}} for every teacher and assistant row in Students.
function p4t_staffByPhone_() {
  var out = {};
  _studentRows().forEach(function (s) {
    var role = p4t_lc_(s.role), phone = _canonicalPhone(s.phone) || _normalizePhone(s.phone);
    if ((role === "teacher" || role === "assistant") && !p4t_isAdmin_(s) && phone) out[phone] = { kind: role, name: String(s.display_name || "") };
  });
  return out;
}

// The newest AuditLog rows whose "who" is a teacher or an assistant, shaped like StudentEditLog rows.
// Reads only the last 3000 AuditLog rows so a long log stays quick.
function p4t_staffAudit_(staff, limit) {
  if (!Object.keys(staff).length) return [];
  var log = db_("AuditLog").rows({ last: 3000 }), out = [];
  var s = function (v) { return v == null ? "" : (v instanceof Date ? _cairoIso(v) : String(v)); };
  for (var i = log.length - 1; i >= 0 && out.length < limit; i--) {
    var r = log[i], who = staff[_normalizePhone(s(r.who))];
    if (!who) continue;
    var target = s(r.target);
    if (!target) {   // attendance rows keep the student's phone inside before/after
      try { var bj = JSON.parse(s(r.after) || "{}"); target = String(bj.phone || bj.student || ""); } catch (e) { /* not JSON */ }
    }
    out.push({ ts: s(r.at).replace("T", " ").slice(0, 19), actor_kind: who.kind, actor_id: s(r.who), actor_name: who.name,
               student_old: target, student_new: target, field: s(r.action), old_value: s(r.before), new_value: s(r.after), source: "audit" });
  }
  return out;
}

// ---------------------------------------------------------------- teacher identity

// The calling teacher, re-read from the sheet: {ctx, phone, name, scope} or null.
// kind "teacher" is required HERE too; a scoped assistant is kind "assistant" and never passes.
function p4t_teacher_(payload) {
  var ctx = p4t_ctx_(payload);
  if (!ctx || ctx.kind !== "teacher") return null;
  var phone = _normalizePhone(ctx.principal || ctx.id);
  if (!phone) return null;
  var s = p4t_find_(_studentRows(), phone);
  if (!s || p4t_isAdmin_(s) || p4t_lc_(s.role) !== "teacher") return null;
  var scope = p4t_lc_(s.teacher_scope);
  if (scope === "") return null;
  return { ctx: ctx, phone: _normalizePhone(s.phone), name: p4t_nameOut_(s.display_name), scope: scope };
}

// ---------------------------------------------------------------- teacher: assistants

// A teacher's assistants, as the pages show them: [{phone, name}].
function p4t_assistantsOf_(students, teacherPhone) {
  return students.filter(function (s) { return p4t_isAssistantOf_(s, teacherPhone); })
    .map(function (s) { return { phone: p4t_phoneOut_(s.phone), name: p4t_nameOut_(s.display_name) }; });
}

// True when the student is linked to anyone else's teaching: a group this teacher does not own (the owner's
// groups included), or access, a quiz result, a submission or a payment for a lesson outside his subjects. Such a
// student belongs (also) to someone else, so a teacher must not turn him into his own assistant.
function p4t_linkedElsewhere_(ctx, phone) {
  var k = _phoneKey(phone);
  if (!k) return true;
  var me = p4_principalKey_(ctx), owners = p4_ownersMap_(ctx);
  if (db_("Groups").objects().some(function (r) { return _phoneKey(r.phone) === k && owners[_groupKey(r.group)] !== me; })) return true;
  return [["Entitlements", "phone", "scope"], ["QuizAccess", "phone", "lesson"], ["QuizResults", "student_id", "lesson"],
          ["Submissions", "student_id", "lesson"], ["Payments", "phone", "scope"]].some(function (t) {
    return db_(t[0]).rows({ columns: [t[1], t[2]] }).some(function (r) { return _phoneKey(r[t[1]]) === k && !p4_inSubjects_(ctx, r[t[2]]); });
  });
}

// {phone}. Always {ok:true, registered:bool}; only a plain student who is not linked to another teacher (or the
// owner) actually changes.
function p4_teacher_set_assistant(payload) {
  payload = payload || {};
  var T = p4t_teacher_(payload);
  if (!T) return p4t_denied_();
  if (!p4t_lookup_(T.ctx)) return { ok: false, error: "Too many requests." };
  var phone = _normalizePhone(payload.phone);
  var registered = false;
  try {
    registered = !!p4t_find_(_studentRows(), phone);
    if (registered && !p4t_linkedElsewhere_(T.ctx, phone)) {
      _withLock(function () {
        var table = p4t_studentsForWrite_(), rows = _studentRows(), s = p4t_find_(rows, phone);
        if (!s) return;
        var role = p4t_lc_(s.role);
        var plain = (role === "" || role === "student") && !p4t_isAdmin_(s) && p4t_lc_(s.teacher_scope) === "" && p4t_lc_(s.assistant_of) === "";
        if (!plain || _phonesMatch(s.phone, T.phone)) return;
        if (p4t_assistantsOf_(rows, T.phone).length >= p4t_maxAssistants_()) return;
        table.update(s._row, { role: "assistant", assistant_of: T.phone });
        p4t_audit_(payload, "p4_teacher_set_assistant", p4t_phoneOut_(s.phone), { role: "", assistant_of: "" }, { role: "assistant", assistant_of: T.phone });
      }, P4T_LOCK_MS);
    }
  } catch (e) { /* the answer must not depend on what happened */ }
  return { ok: true, registered: registered };
}

function p4_teacher_list_assistants(payload) {
  var T = p4t_teacher_(payload);
  if (!T) return p4t_denied_();
  return { ok: true, assistants: p4t_assistantsOf_(_studentRows(), T.phone), max: p4t_maxAssistants_() };
}

// {phone}. Only an assistant whose assistant_of is this teacher; anything else is "Not authorized.".
function p4_teacher_revoke_assistant(payload) {
  payload = payload || {};
  var T = p4t_teacher_(payload);
  if (!T) return p4t_denied_();
  var phone = _normalizePhone(payload.phone);
  if (!phone) return p4t_denied_();
  var done = false;
  try {
    done = _withLock(function () {
      var table = p4t_studentsForWrite_(), s = p4t_find_(_studentRows(), phone);
      if (!s || !p4t_isAssistantOf_(s, T.phone)) return false;
      table.update(s._row, { role: "", assistant_of: "" });
      p4t_audit_(payload, "p4_teacher_revoke_assistant", p4t_phoneOut_(s.phone), { role: "assistant", assistant_of: T.phone }, { role: "", assistant_of: "" });
      return true;
    }, P4T_LOCK_MS);
  } catch (e) { done = false; }
  return done ? { ok: true } : p4t_denied_();
}

// ---------------------------------------------------------------- teacher: student record edits

// Plans one table: which rows hold the old phone, what they get, and what puts them back. null = nothing to change.
// A table without its phone column stops the whole edit before anything is written.
function p4t_planStore_(store, oldPhone, newPhone) {
  var table = db_(store.tab);
  if (!table.count()) return null;
  var hits = table.need([store.col]).rows({ columns: [store.col] }).filter(function (r) { return _phonesMatch(r[store.col], oldPhone); });
  if (!hits.length) return null;
  var changes = hits.map(function (r) { var c = { _row: r._row }; c[store.col] = newPhone; return c; });
  return { store: store, table: table, changes: changes, undo: hits };
}

// Rewrites the phone everywhere or nowhere. Throws (after restoring what it had changed) on any failure.
function p4t_cascade_(oldPhone, newPhone, studentsWrites) {
  var plans = [];
  P4T_PHONE_STORES.forEach(function (st) { var p = p4t_planStore_(st, oldPhone, newPhone); if (p) plans.push(p); });
  var applied = [];
  try {
    plans.forEach(function (p) {
      applied.push(p);
      p.table.updateAll(p.changes);
    });
    studentsWrites();
  } catch (e) {
    applied.reverse().forEach(function (p) {
      try { p.table.updateAll(p.undo); } catch (e2) { Logger.log("p4 cascade rollback failed on " + p.store.tab + ": " + e2); }
    });
    throw e;
  }
}

// {student_id, session_token, student, changes:{name?, phone?, parent_phone?}}
function p4_teacher_update_student(payload) {
  payload = payload || {};
  var T = p4t_teacher_(payload);
  if (!T) return p4t_denied_();
  var ownsFn = typeof p4_ownsStudent === "function" ? p4_ownsStudent : null;
  var target = String(payload.student == null ? "" : payload.student);

  // Ownership and "plain student" check against the CURRENT stored phone. Same answer for
  // "does not exist", "not yours" and "not a plain student".
  function resolve(rows) {
    var s = p4t_find_(rows, target);
    if (!s || !ownsFn) return null;
    var role = p4t_lc_(s.role);
    if ((role !== "" && role !== "student") || p4t_isAdmin_(s)) return null;
    try { return ownsFn(T.ctx, p4t_phoneOut_(s.phone)) ? s : null; } catch (e) { return null; }
  }
  if (!resolve(_studentRows())) return p4t_denied_();

  // Whitelist + validation.
  var ch = payload.changes;
  if (!ch || typeof ch !== "object" || Array.isArray(ch)) return p4t_generic_();
  var keys = Object.keys(ch);
  if (!keys.length) return p4t_generic_();
  for (var k = 0; k < keys.length; k++) if (keys[k] !== "name" && keys[k] !== "phone" && keys[k] !== "parent_phone") return p4t_generic_();
  var want = {};
  if (ch.hasOwnProperty("name")) { want.name = p4t_cleanName_(ch.name); if (want.name === "") return p4t_generic_(); }
  if (ch.hasOwnProperty("phone")) { want.phone = p4t_cleanPhone_(ch.phone); if (want.phone === "") return p4t_generic_(); }
  if (ch.hasOwnProperty("parent_phone")) { want.parent_phone = p4t_cleanPhone_(ch.parent_phone); if (want.parent_phone === "") return p4t_generic_(); }

  var result = null, logRows = [], pingText = "";
  try {
    result = _withLock(function () {
      var table = p4t_studentsForWrite_(), rows = _studentRows(), s = resolve(rows);      // checked again inside the lock
      if (!s) return p4t_denied_();
      var curName = p4t_nameOut_(s.display_name), curPhone = p4t_phoneOut_(s.phone), curParent = p4t_phoneOut_(s.parent_phone);
      var eff = {};
      if (want.hasOwnProperty("name") && want.name !== curName) eff.name = want.name;
      if (want.hasOwnProperty("phone") && _normalizePhone(want.phone) !== _normalizePhone(curPhone)) eff.phone = want.phone;
      if (want.hasOwnProperty("parent_phone") && _normalizePhone(want.parent_phone) !== _normalizePhone(curParent)) eff.parent_phone = want.parent_phone;
      var student = function (n, p, pp) { return { name: n, phone: p, parent_phone: pp }; };
      if (!Object.keys(eff).length) return { ok: true, student: student(curName, curPhone, curParent) };

      if (eff.hasOwnProperty("phone")) {
        if (!p4t_phoneEditOn_()) return p4t_generic_();
        if (rows.some(function (x) { return x !== s && _phonesMatch(x.phone, eff.phone); })) { p4t_lookup_(T.ctx); return p4t_generic_(); }
      }
      var newName = eff.hasOwnProperty("name") ? eff.name : curName;
      var newPhone = eff.hasOwnProperty("phone") ? eff.phone : curPhone;
      var newParent = eff.hasOwnProperty("parent_phone") ? eff.parent_phone : curParent;
      var writeStudents = function () {
        var changes = {}, undo = {};
        [["phone", "phone"], ["name", "display_name"], ["parent_phone", "parent_phone"]].forEach(function (f) {
          if (eff.hasOwnProperty(f[0])) { changes[f[1]] = eff[f[0]]; undo[f[1]] = s[f[1]]; }
        });
        try { table.update(s._row, changes); }
        catch (e) {
          try { table.update(s._row, undo); } catch (e2) { /* best effort */ }
          throw e;
        }
      };
      if (eff.hasOwnProperty("phone")) p4t_cascade_(curPhone, newPhone, writeStudents); else writeStudents();

      var ts = p4t_now_();
      ["name", "phone", "parent_phone"].forEach(function (f) {
        if (!eff.hasOwnProperty(f)) return;
        logRows.push({ ts: ts, actor_kind: "teacher", actor_id: T.phone, student_old: curPhone, student_new: newPhone, field: f,
                       old_value: f === "name" ? curName : f === "phone" ? curPhone : curParent, new_value: eff[f] });
      });
      if (eff.hasOwnProperty("phone")) pingText = "Teacher " + T.name + " changed a student's phone.\nStudent: " + newName + "\nOld: " + curPhone + "\nNew: " + newPhone;
      return { ok: true, student: student(newName, newPhone, newParent) };
    }, P4T_LOCK_MS);
  } catch (e) {
    Logger.log("p4_teacher_update_student refused: " + (e && e.message));
    return p4t_generic_();
  }
  if (result && result.ok && logRows.length) {
    try {
      db_("StudentEditLog").addAll(logRows);
    } catch (e3) { Logger.log("StudentEditLog write failed: " + (e3 && e3.message)); }
    if (pingText) { try { if (typeof p4_ownerPing_ === "function") p4_ownerPing_(pingText); } catch (e4) { /* best effort */ } }
  }
  return result;
}

// ---------------------------------------------------------------- self test (pure: no sheet access)

function p4_selfTest_team() {
  var bad = [];
  var eq = function (n, a, b) { if (a !== b) bad.push(n + ": got " + JSON.stringify(a) + " want " + JSON.stringify(b)); };
  eq("sha256(abc)", p4t_hash_("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  eq("scope math", p4t_scope_("Math"), "math");
  eq("scope dedupe", p4t_scope_("math, math,english"), "math,english");
  eq("scope blank", p4t_scope_(""), "");
  eq("scope star refused", p4t_scope_("*"), null);
  eq("scope unknown refused", p4t_scope_("math,art"), null);
  eq("name trims and strips", p4t_cleanName_("  Sara\u0000 Ali \n"), "Sara Ali");
  eq("name too short", p4t_cleanName_("A"), "");
  eq("name too long", p4t_cleanName_(new Array(82).join("x")), "");
  eq("name not a string", p4t_cleanName_(12345), "");
  eq("name html kept as text", p4t_cleanName_("<b>Ann</b>"), "<b>Ann</b>");
  eq("phone ok", p4t_cleanPhone_("+20 101 234 5678"), "01012345678");
  eq("phone lost zero", p4t_cleanPhone_("1012345678"), "01012345678");
  eq("phone landline refused", p4t_cleanPhone_("034567890"), "");
  eq("phone short refused", p4t_cleanPhone_("0101234"), "");
  eq("phone object refused", p4t_cleanPhone_({}), "");
  eq("stores listed", P4T_PHONE_STORES.length, 11);
  var out = bad.length ? "FAIL: " + bad.join(" | ") : "ALL PASS";
  Logger.log("p4_selfTest_team: " + out);
  return out;
}
