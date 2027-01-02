// Old tabs -> rows for the new tables. convert(tabs, options) -> { tables, report }. Reads and writes nothing itself.
//
// The promise: every row of every tab ends in exactly one of four ways, and the report says which:
//   placed    it is in the new tables
//   merged    a duplicate of a row that is there
//   skipped   left out on purpose (blank, a repeated header, test data, an open password reset...)
//   rejected  it could not be placed: a person has to decide
// A cell that had to be changed or emptied in a placed row is listed as a "note".
"use strict";
const c = require("./clean");
const { Bad } = c;

class Skip extends Error {}
class Merge extends Error {}

const TABLES = ["students", "teacher_subjects", "sessions", "teacher_telegram", "lessons", "lesson_aliases", "quiz_contents", "videos",
  "attachments", "written_models", "packages", "package_items", "sub_cards", "payments", "pay_txns", "entitlements", "quiz_access", "exam_starts",
  "groups", "group_members", "group_lessons", "group_grants", "quiz_results", "submissions", "written_answers", "written_photos",
  "watch_progress", "lesson_attendance", "followup_templates", "parent_notifications", "monthly_reviews", "requirements",
  "group_requirements", "requirement_checks", "month_plans", "month_plan_lessons", "followup_notifications", "followup_done",
  "student_edit_log", "wa_outbox", "wa_inbox", "audit_log", "att_users", "att_students", "att_devices", "att_rooms", "att_sessions",
  "att_requests", "att_checkins", "att_flag_log"];

const SUBJECTS = ["programming", "english", "math", "science"];
const YEAR_FOLDERS = { "prep 3": "grade-3-preparatory", "senior 1": "grade-1-secondary", "senior 2": "grade-2-secondary", "senior 3": "grade-3-secondary" };
// the price at the end of a subscription's note, as the backend writes it (SUB_NOTE_PRICE_RE)
const NOTE_PRICE = /^(?:Grade \d+|(?:Prep|Senior) \d+ [A-Z][a-z]+) · .+ · (\d+(?:\.\d+)?) EGP$/;

function convert(tabs, options = {}) {
  const tables = Object.fromEntries(TABLES.map(t => [t, []]));
  const report = { tabs: {}, rows: [], unknown_tabs: [], missing_tabs: [], unused_columns: [], totals: {} };
  const ids = {};
  const put = (table, row) => { tables[table].push(row); return row; };
  const putId = (table, row) => put(table, { id: (ids[table] = (ids[table] || 0) + 1), ...row });

  // ---- things many tabs point at -----------------------------------------------------------------------------------------
  let undo = [];                                           // what the current row created, taken back if the row is rejected
  const people = new Map();                                // last 10 digits -> students row
  const lessons = new Map();                               // address -> lessons row
  const groups = new Map();                                // group key -> groups row
  const aliases = new Map(Object.entries(options.aliases || {}).filter(([k]) => k !== "_comment").map(([k, v]) => [c.path(k), c.path(v)]));
  const known = options.lessons ? options.lessons.map(c.path) : null;

  function person(raw, name) {
    const digits = c.latin(c.trimmed(raw)).replace(/\D/g, "");
    let s = digits.length === 10 ? people.get(digits) : undefined;
    if (!s) {
      const phone = c.phone(raw);
      if (phone === null) throw new Bad("no phone");
      s = people.get(phone.slice(-10));
      if (!s) {
        s = newPerson({ phone });
        undo.push(() => { tables.students.splice(tables.students.indexOf(s), 1); people.delete(phone.slice(-10)); });
      }
    }
    if (!s.display_name && name) s.display_name = name;
    return s;
  }
  function newPerson(o) {
    const s = putId("students", { phone: o.phone, display_name: "", password_hash: null, year: "", parent_phone: "", status: "active",
      role: "student", is_admin: false, assistant_of: null, wa_session: "", created_at: null, ...o });
    people.set(o.phone.slice(-10), s);
    return s;
  }
  const knownPerson = raw => people.get(c.latin(c.trimmed(raw)).replace(/\D/g, "").slice(-10));

  const canon = raw => { const p = c.path(raw); return aliases.get(p) || p; };
  function lesson(raw) {
    const p = canon(raw);
    if (p === "") throw new Bad("no lesson");
    if (!c.isPath(p)) throw new Bad(`"${c.trimmed(raw)}" is not a lesson address`);
    if (!p.includes("/")) throw new Bad(`"${p}" is only the end of a lesson address: which grade it belongs to is not known`);
    let l = lessons.get(p);
    if (!l) {
      l = putId("lessons", { path: p, locked: null, locked_at: null, quiz_locked: null, quiz_locked_at: null, chapter: null, term: null,
        quiz_required: true, homework_required: true, due_override: null });
      lessons.set(p, l);
      undo.push(() => { tables.lessons.splice(tables.lessons.indexOf(l), 1); lessons.delete(p); });
    }
    return l;
  }
  function target(raw) {
    const s = canon(raw);
    if (c.isScope(s)) return { lesson_id: null, scope: s };
    return { lesson_id: lesson(raw).id, scope: null };
  }
  const targetKey = t => t.lesson_id || t.scope;

  // ---- running one tab ---------------------------------------------------------------------------------------------------
  function tab(name, handler) {
    const src = tabs[name];
    if (!src) { report.missing_tabs.push(name); return; }
    const count = report.tabs[name] = { rows: src.rows.length, placed: 0, merged: 0, skipped: 0, rejected: 0, notes: 0, phones_repaired: 0 };
    const cols = new Map(), used = new Set();              // a header twice: the first one wins, the second fills its gaps
    src.header.forEach((h, i) => { h = c.trimmed(h); if (h) cols.set(h, (cols.get(h) || []).concat(i)); });
    const say = (n, how, reason) => { report.rows.push({ tab: name, row: n, how, reason }); };

    for (const { n, cells } of src.rows) {
      const get = col => {
        used.add(col);
        for (const i of cols.get(col) || []) if (c.trimmed(cells[i]) !== "") return cells[i];
        return "";
      };
      const note = (col, why) => { count.notes++; say(n, "note", `${col}: ${why}`); };
      const soft = (col, f) => { try { return f(get(col)); } catch (e) { if (!(e instanceof Bad)) throw e; note(col, e.message + ", left empty"); return null; } };
      const r = {
        n, get, note,
        text: col => c.text(get(col)), word: col => c.trimmed(get(col)),
        number: col => soft(col, c.number), integer: col => soft(col, c.integer), json: col => soft(col, c.json),
        mustNumber: col => c.number(get(col)),
        bool: (col, dflt) => { const b = soft(col, c.bool); return b === null ? dflt : b; },
        clock: col => soft(col, c.clock),
        stamp: col => { const w = soft(col, v => c.when(v, options.dayFirst)); return w && new Date(w.ms).toISOString(); },
        day: col => { const w = soft(col, v => c.when(v, options.dayFirst)); return w && w.day; },
        mustDay: col => { const w = c.when(get(col), options.dayFirst); return w && w.day; },
        person: (col, nameCol) => {
          const s = person(get(col), nameCol ? c.trimmed(get(nameCol)) : "");
          if (c.trimmed(get(col)) !== s.phone && s.phone.endsWith(c.latin(c.trimmed(get(col))).replace(/\D/g, "").slice(-10))) count.phones_repaired++;
          return s;
        },
        lesson: col => lesson(get(col)),
        target: col => target(get(col)),
        oneOf: (col, list, dflt) => {
          const v = c.trimmed(get(col)).toLowerCase();
          if (v === "" && dflt !== undefined) return dflt;
          if (!list.includes(v)) throw new Bad(`${col}: "${v}" is not one of ${list.filter(Boolean).join(", ")}`);
          return v;
        }
      };
      undo = [];
      try {
        if (!cells.some(x => c.trimmed(x) !== "")) throw new Skip("empty row");
        const filled = [...cols].filter(([, at]) => c.trimmed(cells[at[0]]) !== "");
        if (filled.length > 1 && filled.every(([h, at]) => c.trimmed(cells[at[0]]) === h)) throw new Skip("the header again");
        handler(r);
        count.placed++;
      } catch (e) {
        const how = e instanceof Merge ? "merged" : e instanceof Skip ? "skipped" : e instanceof Bad ? "rejected" : null;
        if (!how) throw new Error(`${name} row ${n}: ${e.stack}`);
        if (how !== "merged") undo.reverse().forEach(f => f());
        count[how]++;
        say(n, how, e.message);
      }
    }
    for (const [h, at] of cols) {
      if (!used.has(h) && src.rows.some(({ cells }) => at.some(i => c.trimmed(cells[i]) !== "" && c.trimmed(cells[i]) !== h))) {
        report.unused_columns.push({ tab: name, column: h });
      }
    }
  }
  /** Refuses a second row with the same key as a duplicate. */
  function once() {
    const seen = new Map();
    return (key, row, r) => {
      key = JSON.stringify(key);
      if (seen.has(key)) throw new Merge(`same as row ${seen.get(key).n}, which is kept`);
      seen.set(key, { n: r.n, row });
      undo.push(() => seen.delete(key));
      return row;
    };
  }

  // ===================================================================== students book

  const assistants = [];
  tab("Students", r => {
    const phone = c.phone(r.get("phone"));
    if (phone === null) throw new Bad("no phone");
    if (people.has(phone.slice(-10))) throw new Merge("the same phone as an earlier row, which is the one that signs in today");
    if (c.trimmed(r.get("phone")) !== phone) report.tabs.Students.phones_repaired++;
    let parent = "";
    try { parent = c.phone(r.get("parent_phone")) || ""; } catch (e) { r.note("parent_phone", e.message + ", left empty"); }
    const s = newPerson({
      phone, display_name: r.word("display_name"), password_hash: r.word("password_hash") || null, year: r.word("year"), parent_phone: parent,
      status: r.oneOf("status", ["active", "archived", "managerial", "other"], "active"),
      role: r.oneOf("role", ["student", "assistant", "teacher"], "student"),
      is_admin: r.bool("is_admin", false), wa_session: r.word("wa_session"), created_at: r.stamp("created_at")
    });
    undo.push(() => { tables.students.splice(tables.students.indexOf(s), 1); people.delete(phone.slice(-10)); });
    if (!s.password_hash) r.note("password_hash", "empty: this account cannot sign in");
    const token = r.word("session_token");
    if (token) put("sessions", { token_hash: require("crypto").createHash("sha256").update(token).digest("hex"), student_id: s.id });
    const scope = r.word("teacher_scope").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
    for (const x of new Set(scope)) {
      if (!SUBJECTS.includes(x)) r.note("teacher_scope", `"${x}" is not a subject, left out`);
      else if (s.role === "teacher") put("teacher_subjects", { teacher_id: s.id, subject: x });
    }
    if (r.word("assistant_of")) assistants.push([r, s, r.word("assistant_of")]);
  });
  for (const [r, s, of] of assistants) {
    const boss = knownPerson(of);
    if (s.role !== "assistant") r.note("assistant_of", "this person is not an assistant, left empty");
    else if (boss && boss.role === "teacher") s.assistant_of = boss.id;
    else {                                                 // empty would mean "works for the owner", which gives MORE rights
      s.role = "student";
      r.note("assistant_of", "his teacher is not in the list: made a plain student until you decide");
    }
  }

  {
    const first = once();
    tab("Lessons", r => { const l = r.lesson("lesson"); first(l.id, l, r); l.locked = r.bool("locked", true); l.locked_at = r.stamp("updated_at"); });
  }
  {
    const first = once();
    tab("Quizzes", r => { const l = r.lesson("lesson"); first(l.id, l, r); l.quiz_locked = r.bool("locked", true); l.quiz_locked_at = r.stamp("updated_at"); });
  }
  {
    const first = once();
    tab("LessonTags", r => { const l = r.lesson("lesson"); first(l.id, l, r); l.chapter = r.integer("chapter"); l.term = r.integer("term"); r.get("updated_at"); });
  }
  {
    const first = once();
    tab("LessonRequirements", r => {
      const l = r.lesson("lesson"); first(l.id, l, r);
      l.quiz_required = r.bool("quiz_required", true); l.homework_required = r.bool("homework_required", true); l.due_override = r.day("due_override");
      r.get("updated_at");
    });
  }
  {
    const first = once();
    tab("QuizContent", r => {
      const l = r.lesson("lesson"), content = c.json(r.get("content_json"));
      if (!content) throw new Bad("no quiz in the cell");
      first(l.id, l, r);
      put("quiz_contents", { lesson_id: l.id, content, updated_at: r.stamp("updated_at") });
    });
  }
  {
    const first = once();
    tab("Videos", r => {
      const l = r.lesson("lesson"), slot = r.word("slot").toLowerCase() || "lesson", url = r.word("embed_url");
      if (!/^(lesson(-([2-9]|1[0-9]|20))?|quiz|assignment)$/.test(slot)) throw new Bad(`"${slot}" is not a video place`);
      if (!url) throw new Bad("no video address");
      first([l.id, slot], l, r);
      let locked = true;
      try { locked = c.bool(r.get("locked")) !== false; } catch (e) { r.note("locked", e.message + ", kept locked"); }
      put("videos", { lesson_id: l.id, slot, embed_url: url, title: r.word("title"), locked, updated_at: r.stamp("updated_at") });
    });
  }
  {
    const first = once();
    tab("Attachments", r => {
      const l = r.lesson("lesson"), items = JSON.parse(c.json(r.get("items_json")) || "[]");
      if (!Array.isArray(items)) throw new Bad("items_json is not a list");
      first(l.id, l, r);
      items.forEach((it, i) => {
        if (!it || !it.drive_file_id) { r.note("items_json", `file ${i + 1} has no Drive id, left out`); return; }
        const section = ["lesson", "quiz", "assignment"].includes(it.section) ? it.section : "lesson";
        putId("attachments", { lesson_id: l.id, position: i + 1, section, title: c.trimmed(it.title) || "Untitled", type: c.trimmed(it.type),
          drive_file_id: c.trimmed(it.drive_file_id), updated_at: r.stamp("updated_at"), updated_by: r.word("updated_by") });
      });
    });
  }
  {
    const first = once();
    tab("WrittenModels", r => {
      const l = r.lesson("lesson"), q = r.word("question_id"), max = r.mustNumber("max_marks");
      if (!q) throw new Bad("no question");
      if (!(max > 0 && max <= 100)) throw new Bad("max_marks must be above 0 and at most 100");
      first([l.id, q], l, r);
      put("written_models", { lesson_id: l.id, question_id: q, max_marks: max, model_answer: r.text("model_answer"), prompt: r.text("prompt"), updated_at: r.stamp("updated_at") });
    });
  }

  // ---- money
  {
    const first = once(), current = new Map();
    tab("Packages", r => {
      const id = r.mustNumber("id"), price = r.mustNumber("price"), state = r.oneOf("state", ["on", "off", "replaced", "removed"]);
      if (!(Number.isInteger(id) && id > 0)) throw new Bad("no package number");
      if (!(Number.isInteger(price) && price >= 1 && price <= 100000)) throw new Bad("the price must be a whole number from 1 to 100000");
      const items = JSON.parse(c.json(r.get("lessons")) || "[]"), family = r.integer("package") || id, seen = new Set();
      if (!Array.isArray(items)) throw new Bad("lessons is not a list");
      const goals = items.map(x => target(x));
      if (goals.some(g => g.scope && !/(\/\*|#ch\d+)$/.test(g.scope))) throw new Bad("a package may hold lessons, chapters or a whole grade only");
      first(id, null, r);
      if (state === "on" || state === "off") {
        if (current.has(family)) throw new Bad(`row ${current.get(family)} is also a current version of package ${family}`);
        current.set(family, r.n);
      }
      put("packages", { id, family, name: r.word("name"), grade: c.path(r.get("grade")), price, pay_info: r.text("pay_info"), state,
        section: r.word("section") === "chapters" ? "chapters" : "featured", created_at: r.stamp("created_at"), updated_at: r.stamp("updated_at"), updated_by: r.word("by") });
      goals.forEach((g, i) => { if (!seen.has(targetKey(g))) { seen.add(targetKey(g)); put("package_items", { package_id: id, position: i + 1, ...g }); } });
    });
  }
  {
    const first = once();
    tab("SubCards", r => {
      const grade = c.path(r.get("grade")), key = r.word("key").toLowerCase();
      if (!grade || !/^(ch\*|(ch|t|y)[1-9][0-9]*)$/.test(key)) throw new Bad("no such card");
      first([grade, key], null, r);
      put("sub_cards", { grade, key, name: r.word("name") || null, price: r.integer("price"), pay_info: r.text("pay_info") || null,
        state: r.oneOf("state", ["", "on", "off", "removed"], "") || null, updated_at: r.stamp("updated_at"), updated_by: r.word("by") });
    });
  }
  const payments = new Map();
  {
    const waiting = new Map();
    tab("Payments", r => {
      const id = r.word("payment_id"), status = r.oneOf("status", ["pending", "approved", "free", "rejected", "revoked"]);
      if (!id) throw new Bad("no payment number");
      const goal = r.target("scope"), s = r.person("phone", "name"), old = payments.get(id);
      if (old) {
        if (old.student_id === s.id && targetKey(old) === targetKey(goal) && old.status === status) throw new Merge(`payment ${id} is there already`);
        throw new Bad(`another row has the same payment number ${id} with other details`);
      }
      const wait = JSON.stringify([s.id, targetKey(goal)]);
      if (status === "pending") {
        if (waiting.has(wait)) throw new Bad(`row ${waiting.get(wait)} is a waiting request for the same thing: decide one of them`);
        waiting.set(wait, r.n);
        undo.push(() => waiting.delete(wait));
      }
      let amount = r.number("amount");
      if (amount !== null && amount <= 0) amount = null;
      const inNote = goal.scope && NOTE_PRICE.exec(r.word("note"));
      if (amount === null && inNote) amount = Number(inNote[1]);
      const p = put("payments", { id, student_id: s.id, name: r.word("name"), ...goal, reference: r.word("reference"), note: r.text("note"),
        method: r.oneOf("pay_method", ["", "vf", "orange", "instapay", "other"], ""), txn_ref: r.word("pay_txn_id"), amount, status,
        created_at: r.stamp("created_at"), decided_at: r.stamp("decided_at") });
      payments.set(id, p);
    });
  }
  {
    const first = once(), usedFor = new Map();
    tab("PayTxns", r => {
      const id = c.txnKey(r.get("txn_id")), status = r.oneOf("status", ["unused", "used", "ignored", "unread"]);
      if (!id) throw new Bad("no transfer number");
      first(id, null, r);
      let pay = r.word("payment_id") || null;
      if (pay && !payments.has(pay)) { r.note("payment_id", `payment ${pay} is not in the list, left empty`); pay = null; }
      if (pay && status === "used") {
        if (usedFor.has(pay)) throw new Bad(`row ${usedFor.get(pay)} was already used for payment ${pay}`);
        usedFor.set(pay, r.n);
        undo.push(() => usedFor.delete(pay));
      }
      put("pay_txns", { txn_id: id, source: r.word("source"), wallet: r.oneOf("wallet", ["", "vf", "orange", "instapay"], ""),
        direction: r.oneOf("direction", ["", "in", "out"], ""), amount: r.number("amount"), from_phone: r.word("from_phone"), balance_after: r.number("balance_after"),
        chain: r.oneOf("chain", ["", "ok", "start", "none", "break"], ""), received_text: r.word("received_at"), logged_at: r.stamp("logged_at"),
        status, payment_id: pay, note: r.text("note"), raw_text: r.text("raw_text") });
    });
  }

  // ---- access. An end date nobody can read opens nothing today, so such a row is rejected: "empty" would mean "for ever".
  function source(r) {
    const s = r.word("source"), m = /^(payment|group):(.*)$/.exec(s);
    if (m && m[1] === "payment") {
      const id = m[2].trim();
      if (payments.has(id)) return { source: "payment", payment_id: id, source_note: "" };
      r.note("source", `payment ${id} is not in the list: the access stays, as it does today`);
      return { source: "payment", payment_id: null, source_note: id };
    }
    if (m) return { source: "group", payment_id: null, source_note: m[2].trim() };
    if (s === "manual" || s === "attendance") return { source: s, payment_id: null, source_note: "" };
    return { source: "other", payment_id: null, source_note: s };
  }
  const worth = g => {                                     // which of two grants for the same thing opens more
    const p = g.payment_id && payments.get(g.payment_id);
    return (!p || p.status === "approved" || p.status === "free" ? "1" : "0") + (g.expires_on || "9999-99-99");
  };
  for (const [name, table] of [["Entitlements", "entitlements"], ["QuizAccess", "quiz_access"]]) {
    const seen = new Map();
    tab(name, r => {
      const goal = name === "QuizAccess" ? { lesson_id: r.lesson("lesson").id } : r.target("scope");
      const g = { student_id: r.person("phone").id, ...goal, expires_on: r.mustDay("expires_at"), granted_at: r.stamp("granted_at"), ...source(r) };
      if (name === "QuizAccess") { if (g.payment_id) g.source_note = g.payment_id; delete g.payment_id; }
      const key = JSON.stringify([g.student_id, targetKey(goal), g.source === "attendance"]), old = seen.get(key);
      if (old) {
        if (worth(g) > worth(old.row)) Object.assign(old.row, g);
        throw new Merge(`the same person and lesson as row ${old.n}; the one that lasts longer is kept`);
      }
      seen.set(key, { n: r.n, row: putId(table, g) });
    });
  }

  // ---- timed exams: one try per student; when somebody has two rows, the last one counts, as today
  const exams = new Map();
  tab("ExamStarts", r => {
    r.text("started_at");                                  // only for people reading the sheet: started_ms is the real one
    const started = new Date(Number(r.text("started_ms")));
    if (!(started.getTime() > 0)) throw new Bad("no start time");
    const row = { student_id: r.person("student_id").id, lesson_id: r.lesson("lesson").id, attempt_id: r.text("attempt_id"), started_at: started.toISOString(),
      minutes: Number(r.text("minutes")), submitted_at: r.stamp("submitted_at"), late_min: Number(r.text("late_min")) || null };
    const key = row.student_id + "/" + row.lesson_id, old = exams.get(key);
    if (old) { Object.assign(old.row, row); throw new Merge(`the same student and exam as row ${old.n}; the later one is kept`); }
    exams.set(key, { n: r.n, row: put("exam_starts", row) });
  });

  // ---- groups: four tabs, one row per group. A group is there only while the Groups tab has a member for it, as today.
  const spelling = new Map(), memberTab = tabs.Groups;
  if (memberTab) {
    const at = memberTab.header.map(c.trimmed).indexOf("group");
    for (const { cells } of memberTab.rows) {
      const k = c.groupKey(cells[at]);
      if (k && k !== "group" && !spelling.has(k)) spelling.set(k, c.trimmed(cells[at]).replace(/\s+/g, " "));
    }
  }
  function group(raw) {
    const k = c.groupKey(raw);
    if (!k) throw new Bad("no group");
    if (!spelling.has(k)) throw new Skip(`group "${c.trimmed(raw)}" has no members any more: left behind`);
    if (!groups.has(k)) {
      groups.set(k, putId("groups", { name: spelling.get(k), teacher_id: null, weekday: null, session_time: null, current_lesson_id: null, note: "",
        parents_contacted: false, watch_deadline_override: null, hw_deadline_override: null, hw_own_list: false, quiz_own_list: false,
        settings_updated_at: null, notify_enabled: true, notify_hour: 16, snooze_until: null, created_at: null }));
    }
    return groups.get(k);
  }
  {
    const first = once();
    tab("GroupOwners", r => {
      const g = group(r.get("group")), t = knownPerson(r.get("owner_id"));
      if (!t || t.role !== "teacher") throw new Bad("the teacher of this group is not in the list. The group came over as YOUR group: give it to its teacher or say it is yours");
      first(g.id, g, r);
      g.teacher_id = t.id; g.created_at = r.stamp("created_at");
    });
  }
  {
    const inGroup = new Map(), perTeacher = new Map();
    tab("Groups", r => {
      const g = group(r.get("group")), s = r.person("phone", "name"), k = g.id + "|" + s.id, one = (g.teacher_id || 0) + "|" + s.id;
      if (inGroup.has(k)) throw new Merge(`same as row ${inGroup.get(k)}, which is kept`);
      if (perTeacher.has(one)) throw new Bad(`already in "${perTeacher.get(one)}" of the same teacher: a student is in one group per teacher`);
      inGroup.set(k, r.n); perTeacher.set(one, g.name);
      put("group_members", { group_id: g.id, teacher_key: g.teacher_id || 0, student_id: s.id, added_at: r.stamp("added_at") });
    });
  }
  {
    const first = once();
    tab("GroupSettings", r => {
      const g = group(r.get("group_key") || r.get("group"));
      r.get("group");
      first(g.id, g, r);
      const list = col => {
        const s = r.json(col);
        if (s === null) return null;
        const a = JSON.parse(s);
        if (!Array.isArray(a)) { r.note(col, "not a list, left empty"); return null; }
        return a;
      };
      const day = r.integer("weekday");
      if (day !== null && (day < 0 || day > 6)) r.note("weekday", `${day} is not a day, left empty`); else g.weekday = day;
      g.session_time = r.clock("time");
      if (r.word("current_lesson")) { try { g.current_lesson_id = r.lesson("current_lesson").id; } catch (e) { r.note("current_lesson", e.message + ", left empty"); } }
      Object.assign(g, { note: r.text("note"), parents_contacted: r.bool("parents_contacted", false), watch_deadline_override: r.day("watch_deadline_override"),
        hw_deadline_override: r.day("hw_deadline_override"), settings_updated_at: r.stamp("updated_at") });
      for (const [col, kind, own] of [["review_lessons", "review", null], ["hw_lessons", "homework", "hw_own_list"], ["quiz_lessons", "quiz", "quiz_own_list"]]) {
        const a = list(col), seen = new Set();
        if (own) g[own] = a !== null;
        (a || []).forEach(x => {
          let l;
          try { l = lesson(x); } catch (e) { r.note(col, e.message + ", left out"); return; }
          if (!seen.has(l.id)) { seen.add(l.id); put("group_lessons", { group_id: g.id, kind, position: seen.size, lesson_id: l.id }); }
        });
      }
    });
  }
  {
    // the last row wins here, as in the code
    const src = tabs.NotifySettings, last = new Map();
    if (src) { const at = src.header.indexOf("group_key"); src.rows.forEach(x => last.set(c.groupKey(x.cells[at]), x.n)); }
    tab("NotifySettings", r => {
      const g = group(r.get("group_key")), now = last.get(c.groupKey(r.get("group_key")));
      if (now !== r.n) throw new Merge(`row ${now} is newer`);
      const hour = r.integer("hour");
      g.notify_enabled = r.bool("enabled", true); g.snooze_until = r.day("snooze_until");
      if (hour !== null) { if (hour >= 0 && hour <= 23) g.notify_hour = hour; else r.note("hour", `${hour} is not an hour, 16 used`); }
      r.get("updated_at"); r.get("updated_by");
    });
  }
  {
    const first = once();
    tab("GroupGrants", r => {
      const g = group(r.get("group_key") || r.get("group")), kind = r.oneOf("kind", ["access", "quiz"]);
      r.get("group");
      const goal = kind === "quiz" ? { lesson_id: r.lesson("target").id, scope: null } : r.target("target"), expires_on = r.mustDay("expires_at");
      first([g.id, kind, targetKey(goal)], null, r);
      putId("group_grants", { group_id: g.id, kind, ...goal, expires_on, granted_at: r.stamp("granted_at") });
    });
  }

  // ---- follow-up
  {
    const first = once();
    tab("FollowupTemplates", r => {
      const [key, id] = r.word("key").split(":"), body = r.text("body");
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw new Bad(`"${key}" is not a template name`);
      if (!body.trim()) throw new Skip("empty text: the built-in one is used");
      const t = id === undefined ? null : knownPerson(id);
      if (id !== undefined && !t) throw new Bad("the teacher who wrote this text is not in the list");
      first([t && t.id, key], null, r);
      put("followup_templates", { teacher_id: t && t.id, key, body, updated_at: r.stamp("updated_at") });
    });
  }
  {
    const first = once();
    tab("Attendance", r => {
      const l = r.lesson("lesson"), mode = r.oneOf("mode", ["center", "online"]), s = r.person("phone");
      first([l.id, s.id], null, r);
      put("lesson_attendance", { lesson_id: l.id, student_id: s.id, mode, marked_at: r.stamp("marked_at") });
    });
  }
  {
    const seen = new Map();
    tab("WatchProgress", r => {
      const l = r.lesson("lesson"), pct = r.mustNumber("pct");
      if (pct === null || pct < 0 || pct > 100) throw new Bad("pct must be from 0 to 100");
      const s = r.person("phone"), k = s.id + "|" + l.id, old = seen.get(k);
      const row = { student_id: s.id, lesson_id: l.id, pct, duration_s: r.number("duration_s"), parts: r.json("parts"), first_at: r.stamp("first_at"), updated_at: r.stamp("updated_at") };
      if (old) { if (pct > old.row.pct) Object.assign(old.row, row); throw new Merge(`same as row ${old.n}; the higher percentage is kept`); }
      seen.set(k, { n: r.n, row: put("watch_progress", row) });
    });
  }
  {
    const first = once();
    tab("ParentNotifications", r => {
      const kind = r.oneOf("kind", ["quiz", "homework", "monthly", "custom"]), s = r.person("student");
      let ref = r.word("ref").toLowerCase();
      if (kind === "quiz" || kind === "homework") ref = canon(ref);
      first([s.id, kind, ref], null, r);
      putId("parent_notifications", { student_id: s.id, kind, ref, sent_at: r.stamp("sent_at"), sent_by: r.word("by"), note: r.text("note") });
    });
  }
  const month = (r, col) => {
    const m = c.latin(r.word(col));
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return m;
    const d = r.mustDay(col);                              // a spreadsheet turned "2026-11" into 1 November 2026
    if (d && d.endsWith("-01")) return d.slice(0, 7);
    throw new Bad(`"${m}" is not a month`);
  };
  {
    const first = once();
    tab("MonthlyReviews", r => {
      const m = month(r, "month"), status = r.oneOf("status", ["pending", "ready", "sent", "closed"], "pending"), s = r.person("student");
      first([s.id, m], null, r);
      put("monthly_reviews", { student_id: s.id, month: m, status, sent_at: r.stamp("sent_at"), note: r.text("note"), requirements: r.json("requirements_json") });
    });
  }
  {
    // the newest link wins: the code deletes the older ones
    const src = tabs.TeacherTelegram, teacherRow = new Map(), chatRow = new Map();
    if (src) {
      const t = src.header.indexOf("teacher_id"), h = src.header.indexOf("chat_id");
      src.rows.forEach(x => { const s = knownPerson(x.cells[t]); if (s) teacherRow.set(s.id, x.n); chatRow.set(c.trimmed(x.cells[h]), x.n); });
    }
    tab("TeacherTelegram", r => {
      const s = knownPerson(r.get("teacher_id")), chat = r.word("chat_id");
      if (!s) throw new Bad("this teacher is not in the list");
      if (!chat) throw new Bad("no chat");
      if (teacherRow.get(s.id) !== r.n || chatRow.get(chat) !== r.n) throw new Merge("a newer row links the same teacher or chat");
      put("teacher_telegram", { teacher_id: s.id, chat_id: chat, linked_at: r.stamp("linked_at") });
    });
  }
  tab("StudentEditLog", r => {
    const s = knownPerson(r.get("student_new")) || knownPerson(r.get("student_old"));
    putId("student_edit_log", { at: r.stamp("ts"), actor_kind: r.word("actor_kind"), actor: r.word("actor_id"), student_id: s ? s.id : null,
      phone_old: r.word("student_old"), phone_new: r.word("student_new"), field: r.oneOf("field", ["name", "phone", "parent_phone"]),
      old_value: r.text("old_value"), new_value: r.text("new_value") });
  });

  // ===================================================================== data book

  /** Which lesson a result belongs to. Old rows hold only the last part of the address; two grades can share it. Never guessed. */
  function examLesson(r, s) {
    const full = r.word("lesson_path") || (/^centre:[^|]*\|([^|]+)\|/.exec(r.word("dedupe_key")) || [])[1] || "";
    const sent = c.path(r.get("lesson"));
    for (const x of [full, sent]) { const p = x && canon(x); if (p && p.includes("/") && c.isPath(p)) return lesson(p).id; }
    if (!sent) throw new Bad("no lesson");
    if (known) {
      const subject = c.path(r.get("subject")), year = YEAR_FOLDERS[s.year.toLowerCase()];
      let fits = known.filter(p => p.endsWith("/" + sent) && (!subject || p.startsWith(subject + "/")));
      if (fits.length > 1 && year) fits = fits.filter(p => p.includes("/" + year + "/"));
      if (fits.length === 1) return lesson(fits[0]).id;
    }
    r.note("lesson", `which lesson "${sent}" is cannot be told: kept with its short name only`);
    return null;
  }
  /** Quiz and homework rows share the duplicate rules. moment: the start of a quiz, the sending of a homework. */
  function attempts(table, build) {
    const keys = new Map(), moments = new Map();
    return r => {
      const key = r.word("dedupe_key") || null, s = r.person("student_id", "name"), row = build(r, s, key);
      const at = row.started_at || row.submitted_at;
      const natural = at && JSON.stringify([s.id, row.subject.toLowerCase(), row.lesson_slug, row.type || "", at]);
      const centre = row.source === "centre" && row.lesson_id && row.taken_on ? JSON.stringify(["centre", s.id, row.lesson_id, row.taken_on]) : null;
      const old = (key && keys.get(key)) || (centre && keys.get(centre)) || (!key && natural && moments.get(natural));
      if (old) {
        if (old.row.score !== row.score || old.row.total !== row.total) throw new Bad(`the same attempt as row ${old.n} with another mark: decide which is right`);
        throw new Merge(`the same attempt as row ${old.n}, which is kept`);
      }
      const saved = { n: r.n, row: putId(table, row) };
      for (const k of [key, centre]) if (k) keys.set(k, saved);
      if (natural && !moments.has(natural)) moments.set(natural, saved);
    };
  }
  const marks = r => ({ score: r.number("score"), total: r.number("total"), base_score: r.number("base_score"), base_total: r.number("base_total"),
    written_awarded: r.number("written_awarded"), written_max: r.number("written_max") });

  tab("QuizResults", attempts("quiz_results", (r, s, key) => ({
    student_id: s.id, student_name: r.word("name"), subject: r.word("subject"), lesson_slug: r.word("lesson"), lesson_id: examLesson(r, s),
    quiz_title: r.word("quiz_title"), taken_on: r.day("date"), started_at: r.stamp("start_time"), ended_at: r.stamp("end_time"), ...marks(r),
    questions: r.json("questions_json"), source: r.oneOf("source", ["online", "centre"], "online"), entered_by: r.word("entered_by"), note: r.text("note"), attempt_key: key
  })));
  tab("Submissions", attempts("submissions", (r, s, key) => {
    const cut = r.bool("text_truncated", false);
    if (cut) r.note("text", `cut short in the sheet: the full text is in the Drive folder${r.word("file_id") ? "" : " (its .json file)"}`);
    return { student_id: s.id, student_name: r.word("name"), subject: r.word("subject"), lesson_slug: r.word("lesson"), lesson_id: examLesson(r, s),
      type: r.word("submission_type"), text: r.text("text"), text_truncated: cut, url: r.word("url"), note: r.text("note"), file_id: r.word("file_id"),
      file_name: r.word("file_name"), submitted_on: r.day("date"), submitted_at: r.stamp("submitted_time"), ...marks(r), answers: r.json("answers_json"),
      source: r.word("source") || "online", attempt_key: key };
  }));
  {
    const seen = new Map();
    tab("WrittenAnswers", r => {
      const attempt = r.word("submission_id"), q = r.word("question_id");
      if (!attempt || !q) throw new Bad("no attempt or question");
      const s = r.person("student_id"), awarded = r.mustNumber("awarded"), max = r.mustNumber("max"), k = JSON.stringify([attempt, q, s.id]), old = seen.get(k);
      if (awarded !== null && (awarded < 0 || max === null || awarded > max)) throw new Bad(`a mark of ${awarded} out of ${max === null ? "nothing" : max}`);
      const row = { attempt_key: attempt, student_id: s.id, lesson_id: r.lesson("lesson").id, question_id: q, kind: r.oneOf("kind", ["quiz", "homework"], "quiz"), awarded,
        max_marks: max, note: r.text("note"), graded_at: r.stamp("graded_at"), graded_by: r.word("graded_by"), uploaded_at: r.stamp("uploaded_at") };
      const files = r.word("drive_file_id").split(",").map(x => x.trim()).filter(Boolean), images = r.word("image_ids").split(",").map(x => x.trim());
      if (files.length > 3) r.note("drive_file_id", `${files.length} photos: only the first 3 kept`);
      if (old) {
        if (old.row.awarded !== null && awarded !== null && old.row.awarded !== awarded) throw new Bad(`the same answer as row ${old.n} with another mark: decide which is right`);
        if (old.row.awarded === null && awarded !== null) Object.assign(old.row, row);
        throw new Merge(`the same answer as row ${old.n}; the marked one is kept`);
      }
      const saved = putId("written_answers", row);
      seen.set(k, { n: r.n, row: saved });
      files.slice(0, 3).forEach((f, i) => put("written_photos", { written_answer_id: saved.id, position: i + 1, drive_file_id: f, image_id: images[i] || "" }));
    });
  }
  tab("AuditLog", r => putId("audit_log", { at: r.stamp("at"), who: r.word("who"), action: r.word("action"), target: r.word("target"), before: r.text("before"), after: r.text("after") }));
  {
    const first = once();
    tab("Requirements", r => {
      const key = r.word("key");
      if (!key) throw new Bad("no key");
      let weight = r.number("weight");
      if (weight === null || weight < 0 || weight > 10) weight = 1;
      const row = { key, label_ar: r.word("label_ar"), label_en: r.word("label_en"), kind: r.oneOf("kind", ["auto", "manual"]), scope: r.oneOf("scope", ["per_lesson", "per_month"]),
        enabled: r.bool("enabled", true), in_monthly_report: r.bool("in_monthly_report", true), parent_message: r.text("parent_message"), weight, rule: r.json("rule_json"),
        sort: r.integer("sort") || 0, edited: r.bool("edited", false), updated_at: r.stamp("updated_at"), updated_by: r.word("updated_by") };
      first(key, null, r);
      put("requirements", row);
    });
  }
  {
    const first = once();
    tab("GroupRequirements", r => {
      const g = group(r.get("group_key")), key = r.word("req_key"), mode = r.oneOf("mode", ["inherit", "on", "off", "custom"]);
      if (!key) throw new Bad("no requirement");
      if (mode === "inherit") throw new Skip("inherit is the same as no row");
      first([g.id, key], null, r);
      put("group_requirements", { group_id: g.id, req_key: key, mode, in_monthly_report: r.bool("in_monthly_report", null), rule: r.json("rule_json"), note: r.text("note"),
        updated_at: r.stamp("updated_at"), updated_by: r.word("updated_by") });
    });
  }
  {
    const first = once();
    tab("RequirementChecks", r => {
      const key = r.word("req_key"), m = month(r, "month"), s = r.person("student_key");
      if (!key) throw new Bad("no requirement");
      first([s.id, key, m], null, r);
      put("requirement_checks", { student_id: s.id, req_key: key, month: m, met: r.bool("met", null), note: r.text("note"), updated_at: r.stamp("updated_at"), updated_by: r.word("updated_by") });
    });
  }
  {
    const first = once();
    tab("MonthLessons", r => {
      const m = month(r, "month"), all = r.word("group_key") === "*", g = all ? null : group(r.get("group_key")), items = JSON.parse(c.json(r.get("lessons_json")) || "[]"), seen = new Set();
      if (!Array.isArray(items)) throw new Bad("lessons_json is not a list");
      first([m, g && g.id], null, r);
      const plan = putId("month_plans", { month: m, group_id: g && g.id, updated_at: r.stamp("updated_at"), updated_by: r.word("updated_by") });
      items.forEach(x => {
        let l;
        try { l = lesson(x && x.lesson !== undefined ? x.lesson : x); } catch (e) { if (!(e instanceof Bad)) throw e; r.note("lessons_json", e.message + ", left out"); return; }
        if (!seen.has(l.id)) { seen.add(l.id); put("month_plan_lessons", { plan_id: plan.id, position: seen.size, lesson_id: l.id, homework: x.homework !== false, quiz: x.quiz !== false }); }
      });
    });
  }
  {
    const first = once();
    tab("FollowupNotifications", r => {
      const g = group(r.get("group_key") || r.get("group")), day = r.mustDay("session_date"), event = r.word("event");
      r.get("group");
      if (!day || !event) throw new Bad("no day or event");
      first([g.id, day, event], null, r);
      put("followup_notifications", { group_id: g.id, session_date: day, event, fired_at: r.stamp("fired_at"), count: r.integer("count") });
    });
  }
  {
    const first = once();
    tab("FollowupDone", r => {
      const g = group(r.get("group_key")), kind = r.oneOf("kind", ["watch", "hw", "advance"]), day = r.mustDay("session_date");
      if (!day) throw new Bad("no day");
      first([g.id, kind, day], null, r);
      put("followup_done", { group_id: g.id, kind, session_date: day, marked_at: r.stamp("marked_at"), marked_by: r.word("by") });
    });
  }
  tab("ResetRequests", r => { for (const h of tabs.ResetRequests.header) r.get(h); throw new Skip("password resets are not moved: the student asks again"); });
  {
    const first = once(), sent = once();
    tab("WaOutbox", r => {
      const id = r.word("id"), status = r.oneOf("status", ["queued", "sending", "sent", "failed", "unknown", "expired", "cancelled"]), mode = r.oneOf("mode", ["test", "live"]);
      if (!id) throw new Bad("no message number");
      if (status === "queued" || status === "sending") throw new Bad("still waiting to be sent: send or cancel it on the old site before the move, so it is not sent twice");
      first(id, null, r);
      let key = r.word("dedupe_key") || null;
      if (key && (status === "sent" || status === "unknown")) { try { sent([mode, key], null, r); } catch (e) { r.note("dedupe_key", "another message has the same one, left empty"); key = null; } }
      const teacher = r.word("teacher_id"), t = teacher && teacher !== "owner" ? knownPerson(teacher) : null, s = knownPerson(r.get("student_key") || r.get("student_phone"));
      if (teacher && teacher !== "owner" && !t) r.note("teacher_id", "this teacher is not in the list: the message shows as the owner's");
      const g = groups.get(c.groupKey(r.get("group_key")));
      put("wa_outbox", { id, created_at: r.stamp("created_at"), created_by: r.word("created_by"), mode, teacher_id: t ? t.id : null, group_id: g ? g.id : null, group_name: r.word("group"),
        event: r.word("event"), student_id: s ? s.id : null, student_phone: r.word("student_phone"), student_name: r.word("student_name"), send_to: r.word("to"), text: r.text("text"),
        log_items: r.json("log_items"), status, attempts: r.integer("attempts") || 0, lease_until: r.stamp("lease_until"), not_after: r.stamp("not_after"), sent_at: r.stamp("sent_at"),
        result: r.text("result"), error: r.text("error"), session: r.word("session"), dedupe_key: key, updated_at: r.stamp("updated_at") });
    });
  }
  {
    const first = once(), msg = once();
    tab("WaInbox", r => {
      const id = r.word("id"), wa = r.word("wa_msg_id");
      if (!id || !wa) throw new Bad("no message number");
      const row = { id, received_at: r.stamp("received_at"), session: r.word("session"), chat: r.word("chat"), chat_alt: r.word("chat_alt"), is_group: r.bool("is_group", false),
        sender: r.word("sender"), sender_name: r.word("sender_name"), msg_at: r.stamp("msg_at"), text: r.text("text"), wa_msg_id: wa,
        calendar_state: r.oneOf("calendar_state", ["", "added", "updated", "asked", "ignored"], ""), event_title: r.word("event_title"), event_when: r.word("event_when"), event_id: r.word("event_id"),
        notion_state: r.oneOf("notion_state", ["", "added", "updated", "none"], ""), notion_title: r.word("notion_title"), notion_url: r.word("notion_url"), note: r.text("note"),
        handled_at: r.stamp("handled_at"), emailed_at: r.stamp("emailed_at"), media_type: r.oneOf("media_type", ["", "image", "pdf"], ""), media_mime: r.word("media_mime"),
        media_id: r.word("media_id"), media_note: r.word("media_note") };
      first(id, null, r); msg([row.session, wa], null, r);
      put("wa_inbox", row);
    });
  }

  // ===================================================================== attendance book

  const users = new Set(["ADMIN"]), attStudents = new Set(), rooms = new Set(), sessions = new Set(), testSessions = new Set();
  const isTest = name => /^(ATT-TEST|DEMO )/.test(name);  // docs/attendance/demo-data.md
  const uni = (r, col = "student_id") => {
    const id = c.latin(r.word(col)).replace(/^'/, "");
    if (/^999[789]\d{4}$/.test(id)) throw new Skip("test or demo student");
    if (!/^[0-9]{4,12}$/.test(id)) throw new Bad(`"${id}" is not a university id`);
    return id;
  };
  const owner = r => { const o = r.word("owner_user_id") || "ADMIN"; if (!users.has(o)) throw new Bad(`the teacher ${o} is not in AttUsers`); return o; };
  tab("AttUsers", r => {
    const id = r.word("user_id").toUpperCase();
    if (isTest(r.word("name"))) throw new Skip("test or demo user");
    if (!id) throw new Bad("no user id");
    if (users.has(id)) throw new Merge("the same user id as an earlier row");
    const status = r.oneOf("status", ["active", "disabled"]);
    users.add(id);
    put("att_users", { id, name: r.word("name"), pw_hash: r.word("pw_hash") || null, status, created_at: r.stamp("created_at"), last_login: r.stamp("last_login") });
  });
  tab("AttStudents", r => {
    const id = uni(r);
    if (attStudents.has(id)) throw new Merge("the same id as an earlier row, which is kept");
    attStudents.add(id);
    r.get("device_id");                                    // the active device is in AttDevices
    put("att_students", { id, name: r.word("name"), status: r.word("status") || "active", created_at: r.stamp("created_at") });
  });
  {
    const seen = new Map();
    tab("AttDevices", r => {
      const id = uni(r), hash = r.word("secret_hash"), status = r.oneOf("status", ["active", "revoked"]);
      if (!hash) throw new Bad("no device key");
      if (!attStudents.has(id)) throw new Bad(`student ${id} is not in AttStudents`);
      const row = { secret_hash: hash, device_id: r.word("device_id"), student_id: id, fp_hash: r.word("fp_hash"), bound_at: r.stamp("bound_at"), status }, old = seen.get(hash);
      if (old) { if (old.row.status !== "active" && status === "active") Object.assign(old.row, row); throw new Merge(`the same phone as row ${old.n}; the active one is kept`); }
      seen.set(hash, { n: r.n, row: put("att_devices", row) });
    });
  }
  {
    const first = once();
    tab("AttRooms", r => {
      const id = r.word("room_id"), name = r.word("name"), lat = r.mustNumber("lat"), lng = r.mustNumber("lng");
      if (isTest(name)) throw new Skip("test or demo room");
      if (!id || lat === null || lng === null) throw new Bad("no room number or place");
      const o = owner(r);
      first([o, name], null, r); rooms.add(id);
      put("att_rooms", { id, owner_id: o, name, lat, lng, samples: r.integer("samples"), calibrated_at: r.stamp("calibrated_at") });
    });
  }
  tab("AttSessions", r => {
    const id = r.word("session_id"), stamp = col => { const w = c.when(r.get(col), options.dayFirst); if (!w) throw new Bad(`no ${col}`); return new Date(w.ms).toISOString(); };
    r.get("owner_name");
    if (isTest(r.word("course"))) { testSessions.add(id); throw new Skip("test or demo lecture"); }
    if (!id) throw new Bad("no lecture number");
    if (sessions.has(id)) throw new Merge("the same lecture as an earlier row");
    let room = r.word("room_id") || null;
    if (room && !rooms.has(room)) { r.note("room_id", `room ${room} is not in the list, left empty`); room = null; }
    put("att_sessions", { id, owner_id: owner(r), course: r.word("course"), room_id: room, start_at: stamp("start_utc"), close_at: stamp("close_utc"), status: r.oneOf("status", ["open", "closed"]),
      hall_lat: r.number("hall_lat"), hall_lng: r.number("hall_lng") });
    sessions.add(id);
  });
  {
    const first = once(), pending = once();
    tab("AttRequests", r => {
      const id = uni(r), req = r.word("req_id"), status = r.oneOf("status", ["pending", "approved", "denied"]);
      if (!req) throw new Bad("no request number");
      if (!attStudents.has(id)) throw new Bad(`student ${id} is not in AttStudents`);
      first(req, null, r);
      if (status === "pending") pending(id, null, r);
      put("att_requests", { id: req, student_id: id, new_device_id: r.word("new_device_id"), new_secret_hash: r.word("new_secret_hash"), new_fp_hash: r.word("new_fp_hash"),
        fp_match: r.bool("fp_match", false), status, created_at: r.stamp("created_at"), decided_at: r.stamp("decided_at"),
        session_id: sessions.has(r.word("session_id")) ? r.word("session_id") : null, owner_id: owner(r) });
    });
  }
  {
    const seen = new Map();
    tab("AttCheckins", r => {
      const id = uni(r), ses = r.word("session_id"), status = r.oneOf("status", ["ok", "review", "blocked"]);
      if (testSessions.has(ses)) throw new Skip("test lecture");
      if (!sessions.has(ses)) throw new Bad(`lecture ${ses} is not in AttSessions`);
      const at = c.when(r.get("server_utc"), options.dayFirst);
      if (!at) throw new Bad("no time");
      let by = r.word("reviewed_by") || null;
      if (by && !users.has(by)) { r.note("reviewed_by", `${by} is not in AttUsers, left empty`); by = null; }
      const row = { id: r.word("checkin_id"), session_id: ses, student_id: id, device_id: r.word("device_id"), at: new Date(at.ms).toISOString(), lat: r.number("lat"), lng: r.number("lng"),
        acc: r.number("acc"), dist_m: r.number("dist_m"), fp_hash: r.word("fp_hash"), flags: "{" + r.word("flags").split(",").map(x => x.trim()).filter(x => /^[A-Z0-9_]+$/.test(x)).join(",") + "}",
        status, geo_reason: r.word("geo_reason"), review_status: r.oneOf("review_status", ["", "accepted", "rejected"], "") || null, review_note: r.text("review_note"), reviewed_by: by, reviewed_at: r.stamp("reviewed_at") };
      if (!row.id) throw new Bad("no check-in number");
      const old = seen.get(ses + "|" + id);
      if (old) {
        if (old.row.status === "blocked" && status !== "blocked") Object.assign(old.row, row);
        throw new Merge(`the same student and lecture as row ${old.n}; one that counts goes before a refused one`);
      }
      seen.set(ses + "|" + id, { n: r.n, row: put("att_checkins", row) });
    });
  }
  tab("AttFlagLog", r => {
    if (testSessions.has(r.word("session_id")) || /^999[789]\d{4}$/.test(r.word("student_id"))) throw new Skip("test data");
    putId("att_flag_log", { at: r.stamp("ts_utc"), session_id: r.word("session_id"), student_id: r.word("student_id"), code: r.word("code"), detail: r.text("detail") });
  });

  // ===================================================================== the end
  undo = [];
  for (const [old, now] of aliases) if (lessons.has(now)) put("lesson_aliases", { old_path: old, lesson_id: lessons.get(now).id });
  report.unknown_tabs = Object.keys(tabs).filter(t => !report.tabs[t]);
  if (known) for (const l of tables.lessons) if (!known.includes(l.path)) report.rows.push({ tab: "(lessons)", row: "", how: "note", reason: `${l.path} is used in the tabs but is not a lesson of the site today` });
  for (const [name, k] of Object.entries(report.tabs)) {
    if (k.placed + k.merged + k.skipped + k.rejected !== k.rows) throw new Error(`${name}: ${k.rows} rows in, but not all accounted for`);
  }
  const paid = tables.payments.filter(p => p.status === "approved");
  report.totals = {
    people: tables.students.length, people_without_account: tables.students.filter(s => !s.password_hash).length,
    payments_approved: paid.length, revenue_approved: paid.reduce((a, p) => a + Math.round((p.amount || 0) * 100), 0) / 100,
    payments_unpriced: paid.filter(p => p.amount === null).length, payments_waiting: tables.payments.filter(p => p.status === "pending").length,
    results_without_lesson: tables.quiz_results.filter(x => !x.lesson_id).length, homework_without_lesson: tables.submissions.filter(x => !x.lesson_id).length
  };
  return { tables, report };
}

/** The rows as one SQL file: all or nothing, and it stops by itself if a table does not end with the right number of rows. */
function toSql(tables) {
  const lit = v => v === null || v === undefined ? "null" : typeof v === "boolean" ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
  const out = ["begin;", "set local standard_conforming_strings = on;"], checks = [];
  for (const name of TABLES) {
    const rows = tables[name];
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]);
    // people first without their teacher, who may come later in the list
    const late = name === "students" ? "assistant_of" : null;
    for (let i = 0; i < rows.length; i += 200) {
      out.push(`insert into ${name} (${cols.join(", ")}) values\n` + rows.slice(i, i + 200).map(r => "(" + cols.map(k => lit(k === late ? null : r[k])).join(", ") + ")").join(",\n") + ";");
    }
    if (late) for (const r of rows) if (r[late]) out.push(`update students set assistant_of = ${r[late]} where id = ${r.id};`);
    if (typeof rows[0].id === "number") out.push(`select setval(pg_get_serial_sequence('${name}', 'id'), (select max(id) from ${name}));`);
    checks.push([name, rows.length + (name === "att_users" ? 1 : 0)]);     // + the ADMIN row of 001_tables.sql
  }
  out.push("do $$ begin\n" + checks.map(([t, n]) => `  if (select count(*) from ${t}) <> ${n} then raise exception '${t} should have ${n} rows'; end if;`).join("\n") + (checks.length ? "" : "  null;") + "\nend $$;");
  out.push("commit;", "");
  return out.join("\n");
}

module.exports = { convert, toSql, TABLES };
