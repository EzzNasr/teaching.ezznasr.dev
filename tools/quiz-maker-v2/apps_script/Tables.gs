// Tables: the data layer. Every saved thing is read and written through db_("<table>"), and only this file (with SheetTools,
// Students and the repair tools in Maintenance and Recovery) may touch Google Sheets. To move to a real database, write the
// same functions there: the rest of the backend does not know where the data lives. See docs/migration/.
//
//   db_("Payments").rows()                      every row: [{ _row: 2, payment_id: "...", ... }], values as stored
//   db_("Payments").rows({ columns: [...] })    only these columns (for tabs with very large cells)
//   db_("Payments").rows({ last: 1000 })        only the newest rows
//   db_("Payments").whole(found)                all columns of a row found with { columns: [...] }
//   db_("Payments").row(7)                      one row by its _row number, or null
//   db_("Payments").objects()                   every row cleaned for a page: dates as Cairo text, phones with their leading 0
//   db_("Payments").add({ phone: "010..." })    a new row; returns its _row number. Creates the tab or a new column if missing
//   db_("Payments").update(7, { status: "approved" })
//   db_("Payments").updateAll([{ _row: 7, status: "approved" }, ...])     many rows, few writes
//   db_("Payments").timeZone()                  the zone of dates typed by hand (Date values from rows()); a database returns TZ
//   db_("Payments").backup()                    copies the table before a risky change
//   db_("Payments").remove([7, 9])              deletes rows, whatever the order of the list
//   dbReadOnce_(function () { ... })            for a page that only reads: inside it every table is read from Google once
//   db_("Payments").exists() / .has("column") / .need(["phone", "scope"]) / .prepare()
//
// Rules:
// - _row is only good until rows are deleted. Reading a row and then changing it must happen inside one _withLock.
// - A column marked as text is always stored as Plain Text, so "0100..." and "2026-11" stay as they are.
// - A tab or column that does not exist reads as "nothing" / "". Call need() where a missing column must stop the request.
// - A new column: add it at the END of the table's list below. It appears in the sheet at the next add() or prepare().

// book: which spreadsheet. columns: in the order a new tab gets them. text: Plain Text columns besides PLAIN_TEXT_HEADERS.
var DB_TABLES = {
  Students: { book: "students", columns: ["phone", "password_hash", "display_name", "created_at", "session_token", "is_admin", "year", "parent_phone"],
    later: ["role", "teacher_scope", "assistant_of", "status", "wa_session"],
    text: ["role", "teacher_scope", "assistant_of", "wa_session"] },          // later: added by the first use of teachers, assistants, blocking, WhatsApp numbers
  Entitlements: { book: "students", columns: ["phone", "scope", "expires_at", "granted_at", "source"] },
  Payments: { book: "students", columns: ["payment_id", "phone", "name", "scope", "reference", "note", "status", "created_at", "decided_at"],
    later: ["pay_txn_id", "pay_method", "amount"] },
  PayTxns: { book: "students", columns: ["txn_id", "source", "wallet", "direction", "amount", "from_phone", "balance_after", "chain",
    "received_at", "logged_at", "status", "payment_id", "note", "raw_text"], text: ["wallet", "received_at", "logged_at", "raw_text"] },
  Packages: { book: "students", columns: ["id", "package", "name", "grade", "price", "lessons", "pay_info", "state", "created_at", "updated_at", "section", "by"], text: ["package", "grade", "lessons", "pay_info", "state", "section", "by"] },
  SubCards: { book: "students", columns: ["grade", "key", "name", "price", "pay_info", "state", "updated_at", "by"], text: ["grade", "pay_info", "state", "by"] },
  LessonTags: { book: "students", columns: ["lesson", "chapter", "term", "updated_at"], text: ["chapter", "term"] },
  Lessons: { book: "students", columns: ["lesson", "locked", "updated_at"] },
  Videos: { book: "students", columns: ["lesson", "slot", "embed_url", "locked", "updated_at", "title"], text: ["title"] },
  Attachments: { book: "students", columns: ["lesson", "items_json", "updated_at", "updated_by"], text: ["updated_by"] },
  Quizzes: { book: "students", columns: ["lesson", "locked", "updated_at"] },
  QuizContent: { book: "students", columns: ["lesson", "content_json", "updated_at"] },
  QuizAccess: { book: "students", columns: ["phone", "lesson", "expires_at", "granted_at", "source"] },
  ExamStarts: { book: "students", columns: ["student_id", "lesson", "attempt_id", "started_at", "minutes", "started_ms", "submitted_at", "late_min"],
    text: ["student_id", "attempt_id", "started_at", "submitted_at"] },
  WrittenModels: { book: "students", columns: ["lesson", "question_id", "max_marks", "model_answer", "prompt", "updated_at"], text: ["model_answer", "prompt"] },
  Groups: { book: "students", columns: ["group", "phone", "name", "added_at"] },
  GroupGrants: { book: "students", columns: ["group_key", "group", "kind", "target", "expires_at", "granted_at"] },
  GroupOwners: { book: "students", columns: ["group", "owner_id", "created_at"], text: "all" },
  GroupSettings: { book: "students", columns: ["group_key", "group", "weekday", "time", "current_lesson", "review_lessons", "note",
    "parents_contacted", "watch_deadline_override", "hw_deadline_override", "updated_at", "hw_lessons", "quiz_lessons"] },
  FollowupTemplates: { book: "students", columns: ["key", "body", "updated_at"] },
  Attendance: { book: "students", columns: ["lesson", "phone", "mode", "marked_at"] },
  // parts (lessons in several parts only): {"<video id>": [pct, duration_s]}; pct is then the whole lesson, weighted by length
  WatchProgress: { book: "students", columns: ["phone", "lesson", "pct", "duration_s", "first_at", "updated_at", "parts"], text: ["parts"] },
  LessonRequirements: { book: "students", columns: ["lesson", "quiz_required", "homework_required", "due_override", "updated_at"], text: ["due_override"] },
  ParentNotifications: { book: "students", columns: ["student", "kind", "ref", "sent_at", "by", "note"], text: ["student", "ref", "sent_at"] },
  MonthlyReviews: { book: "students", columns: ["student", "month", "status", "sent_at", "note"], later: ["requirements_json"], text: ["student", "month", "sent_at", "requirements_json"] },
  TeacherTelegram: { book: "students", columns: ["teacher_id", "chat_id", "linked_at"], text: "all" },
  StudentEditLog: { book: "students", columns: ["ts", "actor_kind", "actor_id", "student_old", "student_new", "field", "old_value", "new_value"], text: "all" },

  QuizResults: { book: "data", columns: ["student_id", "name", "subject", "lesson", "quiz_title", "date", "start_time", "end_time", "score", "total",
    "questions_json", "dedupe_key", "lesson_path"], later: ["source", "entered_by", "note", "base_score", "base_total", "written_awarded", "written_max"] },
  Submissions: { book: "data", columns: ["student_id", "name", "subject", "lesson", "submission_type", "text", "text_truncated", "url", "note",
    "file_id", "file_name", "date", "submitted_time", "score", "total", "answers_json", "dedupe_key", "lesson_path"],
    later: ["base_score", "base_total", "written_awarded", "written_max", "source"] },
  WrittenAnswers: { book: "data", columns: ["submission_id", "student_id", "lesson", "question_id", "drive_file_id", "awarded", "max", "note", "graded_at",
    "kind", "graded_by", "uploaded_at", "image_ids"], text: ["drive_file_id", "graded_at", "uploaded_at", "image_ids"] },
  AuditLog: { book: "data", columns: ["at", "who", "action", "target", "before", "after"], text: "all" },
  Requirements: { book: "data", columns: ["key", "label_ar", "label_en", "kind", "scope", "enabled", "in_monthly_report", "parent_message", "weight",
    "rule_json", "sort", "edited", "updated_at", "updated_by"], text: ["key"] },
  GroupRequirements: { book: "data", columns: ["group_key", "req_key", "mode", "in_monthly_report", "rule_json", "note", "updated_at", "updated_by"], text: ["group_key", "req_key"] },
  RequirementChecks: { book: "data", columns: ["student_key", "req_key", "month", "met", "note", "updated_at", "updated_by"], text: ["student_key", "req_key", "month"] },
  MonthLessons: { book: "data", columns: ["month", "group_key", "lessons_json", "updated_at", "updated_by"], text: ["month", "group_key"] },
  FollowupNotifications: { book: "data", columns: ["group_key", "group", "session_date", "event", "fired_at", "count"], text: "all" },
  FollowupDone: { book: "data", columns: ["group_key", "kind", "session_date", "marked_at", "by"], text: "all" },
  NotifySettings: { book: "data", columns: ["group_key", "enabled", "hour", "snooze_until", "updated_at", "updated_by"], text: "all" },
  ResetRequests: { book: "data", columns: ["id", "code", "phone", "name", "status", "created_at", "created_ms", "decided_ms", "by", "note", "kind", "to", "tries"], text: "all" },
  WaOutbox: { book: "data", columns: ["id", "created_at", "created_by", "mode", "group_key", "group", "event", "student_key", "student_phone", "student_name",
    "to", "text", "log_items", "status", "attempts", "lease_until", "sent_at", "result", "error", "updated_at",
    "teacher_id", "session", "not_after", "dedupe_key"], text: "all" },
  WaInbox: { book: "data", columns: ["id", "received_at", "session", "chat", "chat_alt", "is_group", "sender", "sender_name", "msg_at", "text",
    "wa_msg_id", "calendar_state", "event_title", "event_when", "event_id", "note", "handled_at", "emailed_at",
    "notion_state", "notion_title", "notion_url", "media_type", "media_mime", "media_id", "media_note"], text: "all" }
};

function db_(name) {
  var def = DB_TABLES[name];
  if (!def) throw new Error('No table "' + name + '" in Tables.gs.');
  if (!DB_KEPT_) return dbSheetTable_(name, def, db_book_(def.book));
  return DB_KEPT_[name] || (DB_KEPT_[name] = dbSheetTable_(name, def, db_book_(def.book), !DB_LARGE_CELLS[name]));
}

// Runs `read` with every table remembered after its first read, and returns what it returns. Each question to Google Sheets
// (how many rows, which columns, the cells) is a slow trip, and a page that shows everything asks about twenty tables.
// Only for code that shows data. Never around "read, then change": that needs fresh rows, read inside _withLock.
var DB_KEPT_ = null;
var DB_LARGE_CELLS = { QuizResults: 1, Submissions: 1, QuizContent: 1, AuditLog: 1, WaInbox: 1 };   // never read whole just to count rows
function dbReadOnce_(read) {
  if (DB_KEPT_) return read();
  DB_KEPT_ = {};
  try { return read(); } finally { DB_KEPT_ = null; }
}

var DB_ZONES_ = {};
function db_zone_(book) {
  var id = book.getId();
  return DB_ZONES_[id] || (DB_ZONES_[id] = book.getSpreadsheetTimeZone() || TZ);
}

function db_book_(book) {
  if (book === "data") return _dataSs();
  return _ss();
}

/** One tab as a table. `book` is an open spreadsheet. `keep`: read the whole tab once and answer from memory (dbReadOnce_). */
function dbSheetTable_(name, def, book, keep) {
  var kept = null;                              // all cells, titles first; forgotten when this table changes something
  var sheet;                                    // undefined = not looked up yet, null = there is no such tab
  var header;                                   // columns(), remembered until prepare() may have added one
  function tab() {
    if (sheet === undefined) sheet = name === "Students" ? _students() : book.getSheetByName(name);
    return sheet;
  }
  function cells() { return kept || (kept = tab().getDataRange().getValues()); }
  function count() { var s = tab(); return s ? Math.max(0, (keep ? cells().length : s.getLastRow()) - 1) : 0; }
  function changed() { kept = null; }
  function columns() {                          // name -> column number; the first one wins when a name is there twice
    if (header) return header;
    var s = tab(), idx = {};
    if (!s || (!keep && !s.getLastColumn())) return idx;
    (keep ? cells()[0] : s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0]).forEach(function (h, i) {
      h = String(h).trim();
      if (h !== "" && !idx.hasOwnProperty(h)) idx[h] = i + 1;
    });
    return (header = idx);
  }
  function isText(col) { return def.text === "all" || !!PLAIN_TEXT_HEADERS[col] || (def.text || []).indexOf(col) !== -1; }

  var table = {
    name: name,

    exists: function () { return !!tab(); },
    count: count,
    has: function (col) { return !!columns()[col]; },

    /** Stops the request with a readable error when a column the code cannot work without was renamed or deleted. */
    need: function (cols) {
      var idx = columns();
      cols.forEach(function (c) { if (!idx[c]) throw new Error("The " + name + ' sheet is missing the "' + c + '" column (renamed or deleted?).'); });
      return table;
    },

    /** Creates the tab and any missing column. `extra`: names from the table's `later` list that this caller needs. */
    prepare: function (extra) {
      header = null; changed();
      if (name !== "Students") {
        try { sheet = _sheetByName(book, name, def.columns); }
        catch (e) { sheet = book.getSheetByName(name); if (!sheet) throw e; }      // another request created it at the same moment
        _ensureColumns(sheet, def.columns);
      }
      if (extra && extra.length) _ensureColumns(tab(), extra);
      return table;
    },

    rows: function (opts) {
      opts = opts || {};
      var n = count();
      if (!n) return [];
      var s = tab(), idx = columns(), first = opts.last && n > opts.last ? n - opts.last + 2 : 2, size = n + 2 - first, out = [], i;
      if (opts.columns && !keep) {
        // Columns side by side are read in one go. Between two reads somebody may delete a row, and the rest would then
        // belong to other records: when the number of rows changed, everything is read again.
        for (i = 0; i < size; i++) { out.push({ _row: first + i }); opts.columns.forEach(function (col) { out[i][col] = ""; }); }
        var runs = [];
        opts.columns.filter(function (col) { return idx[col]; }).sort(function (a, b) { return idx[a] - idx[b]; }).forEach(function (col) {
          var run = runs[runs.length - 1];
          if (run && idx[run.cols[run.cols.length - 1]] + 1 === idx[col]) run.cols.push(col);
          else runs.push({ cols: [col] });
        });
        runs.forEach(function (run) {
          s.getRange(first, idx[run.cols[0]], size, run.cols.length).getValues().forEach(function (v, k) {
            run.cols.forEach(function (col, j) { out[k][col] = v[j]; });
          });
        });
        if (runs.length > 1 && count() !== n && (opts.tries || 0) < 3) {
          return table.rows({ columns: opts.columns, last: opts.last, tries: (opts.tries || 0) + 1 });
        }
        return out;
      }
      var values = keep ? cells().slice(first - 1) : s.getRange(first, 1, size, s.getLastColumn()).getValues(), names = opts.columns || Object.keys(idx);
      for (i = 0; i < size; i++) {
        var rec = { _row: first + i };
        names.forEach(function (col) { rec[col] = idx[col] ? values[i][idx[col] - 1] : ""; });
        out.push(rec);
      }
      return out;
    },

    row: function (r) {
      if (!(r >= 2) || r > count() + 1) return null;
      var s = tab(), idx = columns(), v = keep ? cells()[r - 1] : s.getRange(r, 1, 1, s.getLastColumn()).getValues()[0], rec = { _row: r };
      Object.keys(idx).forEach(function (col) { rec[col] = v[idx[col] - 1]; });
      return rec;
    },

    /**
     * All columns of a row found with rows({ columns: [...] }), or null when it is gone.
     * Somebody may delete a row above it between the two reads, and then its number belongs to another record:
     * the columns already read must still be the same, else the record is looked up again.
     */
    whole: function (found) {
      var known = Object.keys(found).filter(function (k) { return k !== "_row"; });
      function text(v) { return v === undefined || v === null ? "" : String(v); }     // a column the sheet lacks
      function same(r) { return known.every(function (k) { return text(r[k]) === text(found[k]); }); }
      for (var at = found._row, tries = 0; at && tries < 3; tries++) {
        var rec = table.row(at);
        if (rec && same(rec)) return rec;
        sheet = undefined; header = null; changed();
        var again = table.rows({ columns: known }).filter(same)[0];
        at = again && again._row;
      }
      return null;
    },

    objects: function () { return count() ? _valuesAsObjects(keep ? cells() : tab().getDataRange().getValues(), db_zone_(book)) : []; },

    add: function (rec) { return table.addAll([rec])[0]; },

    /** Several new rows in one write. Returns their _row numbers. */
    addAll: function (recs) {
      if (!recs.length) return [];
      table.prepare(Object.keys(recs[0]).filter(function (c) { return (def.later || []).indexOf(c) !== -1; }));
      var s = tab(), idx = columns(), width = s.getLastColumn(), first = s.getLastRow() + 1, last = first + recs.length - 1;
      if (last > s.getMaxRows()) s.insertRowsAfter(s.getMaxRows(), Math.max(50, last - s.getMaxRows()));
      var grid = recs.map(function () { var r = []; for (var i = 0; i < width; i++) r.push(""); return r; });
      Object.keys(idx).forEach(function (col) {
        recs.forEach(function (rec, i) { var v = rec[col]; if (rec.hasOwnProperty(col) && v !== null && v !== undefined) grid[i][idx[col] - 1] = def.text === "all" ? String(v) : v; });
      });
      var textCells = [];
      Object.keys(idx).forEach(function (col) { if (isText(col)) recs.forEach(function (_, i) { textCells.push(_colLetter(idx[col]) + (first + i)); }); });
      if (textCells.length) s.getRangeList(textCells).setNumberFormat("@");
      s.getRange(first, 1, recs.length, width).setValues(grid);
      changed();
      return recs.map(function (_, i) { return first + i; });
    },

    /** Changes many rows. Every row and column is checked before the first write; untouched cells keep their value. */
    updateAll: function (recs) {
      if (!recs.length) return;
      changed();
      var s = tab(), idx = columns(), last = count() + 1, byCol = {};
      recs.forEach(function (rec) {
        if (!(rec._row >= 2 && rec._row <= last)) throw new Error("The " + name + " sheet has no row " + rec._row + ".");
        Object.keys(rec).forEach(function (col) {
          if (col === "_row") return;
          if (!idx[col]) throw new Error("The " + name + ' sheet is missing the "' + col + '" column (renamed or deleted?).');
          var v = rec[col] === null || rec[col] === undefined ? "" : rec[col];
          (byCol[col] = byCol[col] || {})[rec._row] = def.text === "all" ? String(v) : v;
        });
      });
      Object.keys(byCol).forEach(function (col) {
        var changed = byCol[col], nums = Object.keys(changed).map(Number).sort(function (a, b) { return a - b; });
        var first = nums[0], size = nums[nums.length - 1] - first + 1, runs = [];
        if (isText(col)) {
          // One write for the whole stretch, when everything between the changed rows is text already.
          var range = s.getRange(first, idx[col], size, 1), values = range.getValues();
          var safe = values.every(function (v, i) { return typeof v[0] === "string" || changed.hasOwnProperty(first + i); });
          if (safe) {
            range.setNumberFormat("@");
            range.setValues(values.map(function (v, i) { return [changed.hasOwnProperty(first + i) ? changed[first + i] : v[0]]; }));
            return;
          }
        }
        nums.forEach(function (r) {
          var run = runs[runs.length - 1];
          if (run && run.first + run.values.length === r) run.values.push([changed[r]]);
          else runs.push({ first: r, values: [[changed[r]]] });
        });
        runs.forEach(function (run) {
          var cells = s.getRange(run.first, idx[col], run.values.length, 1);
          if (isText(col)) cells.setNumberFormat("@");
          cells.setValues(run.values);
        });
      });
    },

    timeZone: function () { return db_zone_(book); },

    /** Changes some columns of one row. A column the sheet does not have is an error, never a silent loss. */
    update: function (r, changes) {
      changed();
      var s = tab(), idx = columns();
      Object.keys(changes).forEach(function (col) {
        if (!idx[col]) throw new Error("The " + name + ' sheet is missing the "' + col + '" column (renamed or deleted?).');
      });
      // Written in the order given (a status that must come last stays last); columns side by side go in one write.
      var runs = [];
      Object.keys(changes).forEach(function (col) {
        var v = changes[col] === null || changes[col] === undefined ? "" : changes[col], run = runs[runs.length - 1];
        if (def.text === "all") v = String(v);
        if (run && run.first + run.values.length === idx[col] && run.text === isText(col)) run.values.push(v);
        else runs.push({ first: idx[col], text: isText(col), values: [v] });
      });
      runs.forEach(function (run) {
        var cells = s.getRange(r, run.first, 1, run.values.length);
        if (run.text) cells.setNumberFormat("@");
        cells.setValues([run.values]);
      });
    },

    /** Copies the whole table to a new tab before a risky change, and returns the tab's name. */
    backup: function () {
      var values = tab().getDataRange().getValues();
      var copy = book.insertSheet("bak_" + name + "_" + _todayCairo().replace(/-/g, "") + "_" + (Date.now() % 100000));
      var idx = columns();
      Object.keys(idx).forEach(function (col) { if (isText(col)) copy.getRange(1, idx[col], values.length, 1).setNumberFormat("@"); });   // keeps a leading 0
      copy.getRange(1, 1, values.length, values[0].length).setValues(values);
      return copy.getName();
    },

    remove: function (rows) {
      changed();
      var s = tab(), runs = [];
      [].concat(rows).sort(function (a, b) { return b - a; }).forEach(function (r) {      // from the bottom up, neighbours together
        var run = runs[runs.length - 1];
        if (run && run.first === r) return;                                                 // the same row twice
        if (run && run.first === r + 1) { run.first = r; run.size++; }
        else runs.push({ first: r, size: 1 });
      });
      runs.forEach(function (run) { s.deleteRows(run.first, run.size); });
    }
  };
  return table;
}
