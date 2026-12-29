// Subscriptions: what a chapter, a term or a full-year purchase opens, the lesson tags that decide it, prices, and a student's
// purchase request.

// -- Grade subscriptions: chapter/term scopes for programming/baccalaureate ---------
// See subscription-plan.md. A subscription scope is one of the two grade folders below
// plus a "#chN" or "#tN" tag (e.g. ".../grade-1-secondary#ch3"). Coverage is decided at
// check time by looking up the lesson's tags in the LessonTags tab (below), so retagging
// a lesson, or adding a new lesson to a chapter, changes coverage for every existing
// holder automatically — nothing needs to be re-granted.

var GRADE_SCOPE_FOLDERS = {
  "programming/baccalaureate/grade-1-secondary": "G1",
  "programming/baccalaureate/grade-2-secondary": "G2",
  "science/preparatory/grade-3-preparatory": "SCP3",
  "science/secondary/grade-1-secondary": "SCS1",
  "math/preparatory/grade-3-preparatory": "MTP3",      // sold only as packages the owner or the teacher makes (Packages.gs)
};
var SUB_SCOPE_TAG_RE = /^(ch|t|y|p)([1-9][0-9]*)$/;   // "#y1" (full year) exists for Science only; "#p<id>" = a package the owner made (Packages.gs)
// The subject and grade, as written in every payment note.
var GRADE_COURSES = {
  "programming/baccalaureate/grade-1-secondary": "Senior 1 Programming",
  "programming/baccalaureate/grade-2-secondary": "Senior 2 Programming",
  "science/preparatory/grade-3-preparatory": "Prep 3 Science",
  "science/secondary/grade-1-secondary": "Senior 1 Science",
  "math/preparatory/grade-3-preparatory": "Prep 3 Math",
};
var _packagesCache = null;   // reset at the top of every doPost; filled by pkg_rows_ (Packages.gs)
var _subCardsCache = null;   // same, for the built-in cards' overrides (pkg_cardRows_)

// -- Science packages (owner, 2026-12-04): a chapter, the half-year revision, or the full year.
// No LessonTags rows here: the chapter comes from the folder name ("chapter-2-lesson-3"), and
// `half` is the FIXED list of lessons the half-year revision opens: {chapter: lessons in it}, as the
// pages stood on 2026-12-04. A lesson added later is in its chapter and in the full year, never in
// the half-year revision. Scopes: "#chN", "#t1" (half-year revision), "#y1" (full year).
var SCIENCE_PACKAGES = {
  "science/preparatory/grade-3-preparatory": { half: { 1: 4, 2: 4, 3: 4, 4: 4 } },
  "science/secondary/grade-1-secondary": { half: { 1: 8, 2: 4 }, extra: ["ko-exams"] },
};
var SCIENCE_PRICE_EGP = { ch: 100, t: 300, y: 500 };

// {chapter, term} of a lesson under a science grade folder; term 1 = in the half-year revision.
// Chapter 0 = not in a chapter (only the full year covers it).
function _scienceTags(base, lesson) {
  var name = lesson.slice(base.length + 1);
  var ch = /^chapter-([0-9]+)(?:-|$)/.exec(name), l = /^chapter-[0-9]+-lesson-([0-9]+)(?:-|$)/.exec(name);
  var chapter = ch ? Number(ch[1]) : 0, n = l ? Number(l[1]) : 0;
  var half = (n >= 1 && n <= (SCIENCE_PACKAGES[base].half[chapter] || 0)) ||
    (SCIENCE_PACKAGES[base].extra || []).indexOf(name) >= 0;   // "extra": half-year lessons outside any chapter
  return { chapter: chapter, term: half ? 1 : 2 };
}
var DEFAULT_YEAR_END = "2027-08-01";
var DEFAULT_CURRENT_TERM = 1;

// "G1"/"G2" if this lesson is under one of the two grade folders, else "".
function _gradeSuffixForLesson(lesson) {
  for (var base in GRADE_SCOPE_FOLDERS) {
    if (lesson === base || lesson.indexOf(base + "/") === 0) return GRADE_SCOPE_FOLDERS[base];
  }
  return "";
}

// "G1"/"G2" if `scope` is a "#ch"/"#t" scope for one of the two grade folders, else "".
function _subscriptionGradeSuffix(scope) {
  var hashAt = String(scope == null ? "" : scope).indexOf("#");
  if (hashAt === -1) return "";
  return GRADE_SCOPE_FOLDERS[scope.slice(0, hashAt)] || "";
}

// Script Property YEAR_END_<suffix>, else the shared default. Both fall back the
// same way, so an unset property never blocks anything.
function _gradeYearEnd(suffix) {
  var v = _props().getProperty("YEAR_END_" + suffix);
  return v ? _cleanYmd(v) : DEFAULT_YEAR_END;
}

// Script Property CURRENT_TERM_<suffix> as a whole number, else the default (1).
function _gradeCurrentTerm(suffix) {
  var n = parseInt(_props().getProperty("CURRENT_TERM_" + suffix), 10);
  return n > 0 ? n : DEFAULT_CURRENT_TERM;
}

// A whole number >= 1, from a form field that may arrive as a number or a string.
function _wholePositiveInt(v, label) {
  var n = Number(v);
  if (v === "" || v === null || v === undefined || !isFinite(n) || n !== Math.floor(n) || n < 1) {
    throw new Error(label + " must be a whole number of 1 or more.");
  }
  return n;
}

// -- LessonTags: chapter/term tags for lessons under the two grade folders -----------
// A NEW tab, deliberately separate from the Lessons tab (where a row means "explicitly
// gated", and a new row starts LOCKED) — writing tags there could accidentally change
// lock state. Reads never create this tab; it is only ever created inside the lock of
// admin_set_lesson_tags.

var LESSONTAGS_HEADERS = ["lesson", "chapter", "term", "updated_at"];
var _lessonTagsCache = null;   // reset at the top of every doPost — see doPost

// {lesson -> {chapter, term}} for every tagged lesson. Cached for the lifetime of one
// request so a loop over entitlement rows (in _accessState) doesn't re-read the sheet
// once per row.
function _lessonTagsMap(ss) {
  if (_lessonTagsCache) return _lessonTagsCache;
  var map = {};
  var sheet = ss.getSheetByName("LessonTags");
  if (sheet && sheet.getLastRow() >= 2) {
    var c = _needCols(sheet, "LessonTags", ["lesson", "chapter", "term"]);
    sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
      var lesson = _canonKey(String(r[c.lesson - 1]).trim().toLowerCase());
      var chapter = parseInt(r[c.chapter - 1], 10);
      var term = parseInt(r[c.term - 1], 10);
      if (lesson && chapter > 0 && term > 0) map[lesson] = { chapter: chapter, term: term };
    });
  }
  _lessonTagsCache = map;
  return map;
}

// Admin (Tkinter "Lesson Tags" tab): set, edit, or clear one lesson's chapter/term.
// Blank BOTH fields to clear. All lessons of one chapter (within one grade) must share
// the same term — a conflicting tag is rejected rather than silently applied.
function handleAdminSetLessonTags(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  var suffix = _gradeSuffixForLesson(lesson);
  if (!suffix || /^science\//.test(lesson)) throw new Error("Tags can only be set on grade 1 or grade 2 baccalaureate lessons.");

  var chapterBlank = payload.chapter === "" || payload.chapter === null || payload.chapter === undefined;
  var termBlank = payload.term === "" || payload.term === null || payload.term === undefined;
  if (chapterBlank !== termBlank) throw new Error("Provide both chapter and term, or leave both blank to clear.");
  var clearing = chapterBlank && termBlank;
  var chapter = 0, term = 0;
  if (!clearing) {
    chapter = _wholePositiveInt(payload.chapter, "chapter");
    term = _wholePositiveInt(payload.term, "term");
  }

  return _withLock(function () {
    var ss = _ss();
    var sheet = _sheetByName(ss, "LessonTags", LESSONTAGS_HEADERS);
    _ensureColumns(sheet, LESSONTAGS_HEADERS);
    var c = _needCols(sheet, "LessonTags", LESSONTAGS_HEADERS);
    var last = sheet.getLastRow();
    var values = last >= 2 ? sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues() : [];
    var at = -1;
    for (var i = 0; i < values.length; i++) {
      if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson) { at = i; break; }
    }

    if (!clearing) {
      for (var j = 0; j < values.length; j++) {
        if (j === at) continue;
        var otherLesson = _canonKey(String(values[j][c.lesson - 1]).trim().toLowerCase());
        if (_gradeSuffixForLesson(otherLesson) !== suffix) continue;
        if (parseInt(values[j][c.chapter - 1], 10) !== chapter) continue;
        var otherTerm = parseInt(values[j][c.term - 1], 10);
        if (otherTerm !== term) {
          throw new Error("Chapter " + chapter + " is already tagged term " + otherTerm + " for this grade \u2014 every lesson in a chapter must share the same term.");
        }
      }
    }

    var now = _fmt(new Date(), TZ, true);
    if (clearing) {
      if (at >= 0) sheet.deleteRows(at + 2, 1);
    } else if (at >= 0) {
      sheet.getRange(at + 2, c.chapter).setNumberFormat("@").setValue(chapter);
      sheet.getRange(at + 2, c.term).setNumberFormat("@").setValue(term);
      sheet.getRange(at + 2, c.updated_at).setNumberFormat("@").setValue(now);
    } else {
      _appendByHeader(sheet, { lesson: lesson, chapter: chapter, term: term, updated_at: now });
    }
    _lessonTagsCache = null;   // this request's cache is stale now
    return { ok: true, lesson: lesson, chapter: clearing ? "" : chapter, term: clearing ? "" : term };
  });
}

// Admin (Tkinter "Lesson Tags" tab): every tagged lesson, so the tab can show its current chapter/term.
function handleAdminListLessonTags(payload) {
  _requireAdminAny(payload);
  var map = _lessonTagsMap(_ss());
  return {
    ok: true,
    tags: Object.keys(map).sort().map(function (l) { return { lesson: l, chapter: map[l].chapter, term: map[l].term }; }),
  };
}

// -- Grade subscriptions: buying a chapter or the current term ----------------------
// Students use get_subscription_options (what can I buy, and what is my state for each?)
// and request_subscription (the "I paid" for one chapter/term). The scope string, the
// label and the price are all built HERE — nothing but the item and the reference comes
// from the client. Approval is unchanged from chunk 1 (handleAdminDecidePayment).

var CHAPTER_PRICE_EGP = 250;
var TERM_PRICE_EGP = 1000;
var MAX_PENDING_SUBSCRIPTIONS = 20;   // its own cap; MAX_PENDING_REQUESTS only guards request_access

// "grade-1-secondary" / "1" / "g1" / the full folder -> the full grade folder, else an error.
function _gradeFolder(raw) {
  var s = String(raw == null ? "" : raw).trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  if (GRADE_SCOPE_FOLDERS.hasOwnProperty(s)) return s;
  s = s
    .replace(/^programming\/baccalaureate\//, "").replace(/^\/+|\/+$/g, "");
  var m = /^(?:g|grade-)?([12])(?:-secondary)?$/.exec(s);
  if (!m) throw new Error("Unknown grade.");
  return "programming/baccalaureate/grade-" + m[1] + "-secondary";
}

// Which subscription a "#" scope is: "Chapter 3", "Half year (Term 1)", "Half-year revision", "Full year" or a package's name.
function _subscriptionName(scope) {
  var hashAt = scope.indexOf("#"), m = SUB_SCOPE_TAG_RE.exec(scope.slice(hashAt + 1));
  if (!m) return scope;
  if (m[1] === "p") return (typeof pkg_name_ === "function" && pkg_name_(m[2])) || "Package " + m[2];
  if (m[1] === "ch") return "Chapter " + m[2];
  if (m[1] === "y") return "Full year";
  return /^science\//.test(scope) ? "Half-year revision" : "Half year (Term " + m[2] + ")";
}

// "Senior 1 Programming \u00b7 Chapter 3 \u00b7 250 EGP": the Payments `note` of every subscription, written once when the
// student asks. Revenue.gs and the teacher stats read the amount from its end (SUB_NOTE_PRICE_RE).
function _subscriptionNote(scope, price) {
  return GRADE_COURSES[scope.slice(0, scope.indexOf("#"))] + " \u00b7 " + _subscriptionName(scope) + " \u00b7 " + price + " EGP";
}
// Notes written before 2026-12-04 start with "Grade 1" and have no subject.
var SUB_NOTE_PRICE_RE = /^(?:Grade \d+|(?:Prep|Senior) \d+ [A-Z][a-z]+) \u00b7 .+ \u00b7 (\d+(?:\.\d+)?) ([A-Z]{3})$/;

// The amount in a subscription's note as {amount, currency}, else null. Only "#" scopes count: their note is always
// written by the server, while the note of a lesson payment is free text typed by the student.
function _subscriptionNotePrice(scope, note) {
  var m = String(scope).indexOf("#") === -1 ? null : SUB_NOTE_PRICE_RE.exec(String(note == null ? "" : note).trim());
  return m ? { amount: parseFloat(m[1]), currency: m[2] } : null;
}

// What a Payments row is for: {course: subject and grade, plan: which subscription, due: the amount that should have been paid}.
// Works for old rows too. due "" = no price was set when the student asked.
function _paymentInfo(row) {
  var scope = String(row.scope || "").trim().toLowerCase(), hashAt = scope.indexOf("#");
  var course = "";
  for (var base in GRADE_COURSES) if (scope.indexOf(base) === 0) course = GRADE_COURSES[base];
  if (!course) course = _prettyLesson(scope.split("/").length > 1 ? scope.slice(0, scope.lastIndexOf("/")) : scope);
  var price = _subscriptionNotePrice(scope, row.note), amount = String(row.amount == null ? "" : row.amount).trim();
  return { course: course, plan: hashAt === -1 ? "One lesson" : _subscriptionName(scope),
           due: amount ? (/^[\d.]+$/.test(amount) ? amount + " EGP" : amount) : price ? price.amount + " " + price.currency : "" };
}

// The same, as lines of a Telegram message.
function _paymentInfoLines(row) {
  var i = _paymentInfo(row);
  return "\n\ud83d\udcda Subject: " + _esc(i.course) + "\n\ud83d\udce6 Subscription: " + _esc(i.plan) +
         "\n\ud83d\udcb0 Should have paid: " + _esc(i.due || "no price set");
}

// What the student typed on the payment form, as Telegram lines (row: reference, pay_txn_id, pay_method).
function _payProofLines(row) {
  var w = typeof pi_walletName_ === "function" ? pi_walletName_(row.pay_method) : "";
  return "\n\n\ud83e\uddfe <b>Student wrote</b>" +
    "\n\ud83d\udcf2 Paid from: " + _esc(row.reference || "\u2014") +
    "\n\ud83d\udd22 Transaction ID: " + (row.pay_txn_id ? "<code>" + _esc(row.pay_txn_id) + "</code>" : "\u26a0\ufe0f none") +
    "\n\ud83d\udcb3 Paid with: " + _esc(w || "not picked");
}

// A built-in card as it is sold now (Packages.gs keeps the edits); without that file, the default.
function _builtinCard(ss, base, key, price) {
  return typeof pkg_builtin_ === "function" ? pkg_builtin_(ss, base, key, price) : { name: "", price: price, pay_info: "", state: "on" };
}

// Every science package of this grade with this student's state, keyed by tag ("ch1", "t1", "y1").
// A package can be bought whether or not its lessons have videos yet (owner, 2026-12-04).
// "soon" = no payment text is set (Script Property PAY_INSTRUCTIONS_SCIENCE), so there is nowhere to pay.
function _sciencePackages(ss, base, phone) {
  var held = phone ? _heldSubscriptionScopes(ss, phone) : {};
  var pending = phone ? _pendingSubscriptionScopes(ss, phone) : {};
  var payText = _payInfoProp("PAY_INSTRUCTIONS_SCIENCE");
  var tags = {}, chapters = {};
  var sheet = ss.getSheetByName("Videos");
  if (sheet && sheet.getLastRow() >= 2) {
    _sheetValuesAsObjects(sheet).forEach(function (r) {
      var lesson = _canonKey(String(r.lesson || "").trim().toLowerCase());
      if (lesson.indexOf(base + "/") !== 0 || String(r.slot).trim().toLowerCase() !== "lesson" || !String(r.embed_url || "").trim()) return;
      tags[lesson] = _scienceTags(base, lesson);
      if (tags[lesson].chapter) chapters[tags[lesson].chapter] = true;
    });
  }
  Object.keys(SCIENCE_PACKAGES[base].half).forEach(function (n) { chapters[n] = true; });
  var out = {};
  var add = function (kind, n) {
    var tag = kind + n, scope = base + "#" + tag;
    var inside = Object.keys(tags).filter(function (l) { return _scopeCovers(scope, l, ss); });
    // A chapter counts as covered by the half-year revision only while it has no newer lesson.
    var covered = kind !== "y" && (held[base + "#y1"] || (kind === "ch" && held[base + "#t1"] &&
      SCIENCE_PACKAGES[base].half[n] && inside.every(function (l) { return tags[l].term === 1; })));
    var sold = _builtinCard(ss, base, tag, SCIENCE_PRICE_EGP[kind]);
    out[tag] = { kind: kind, n: n, lessons: inside.length, price: sold.price, name: sold.name, pay_info: sold.pay_info,
                 on: sold.state === "on",
                 state: held[scope] ? "owned" : covered ? "covered" : pending[scope] ? "pending" :
                        sold.pay_info || payText ? "available" : "soon" };
  };
  Object.keys(chapters).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) { add("ch", n); });
  add("t", 1);
  add("y", 1);
  return out;
}

// Chapters that have at least one tagged lesson under this grade: [{chapter, term, lessons}], by chapter.
function _gradeChapters(ss, base) {
  var tags = _lessonTagsMap(ss), by = {};
  for (var lesson in tags) {
    if (lesson.indexOf(base + "/") !== 0) continue;
    var tg = tags[lesson];
    var e = by[tg.chapter] || (by[tg.chapter] = { chapter: tg.chapter, term: tg.term, lessons: 0 });
    e.lessons++;
  }
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.chapter - b.chapter; });
}

// The signed-in student's canonical phone, or "" (no/stale session, or an admin session).
// Pass the _sessionState you already have to skip a second Students read.
function _subscriberPhone(payload, state) {
  if ((state || _sessionState(payload)) !== "student") return "";
  var found = _findStudentRow(_students(), payload.student_id);
  return found ? (_canonicalPhone(found.phone) || String(found.phone)) : "";
}

// {scope: true} for every "#" scope this phone holds RIGHT NOW: not expired, and (if it came
// from a payment) that payment still approved — the same rules _accessState applies.
function _heldSubscriptionScopes(ss, phone) {
  var held = {};
  var sheet = ss.getSheetByName("Entitlements");
  if (!sheet || sheet.getLastRow() < 2) return held;
  var c = _needCols(sheet, "Entitlements", ["phone", "scope", "expires_at"]);
  var srcCol = _headerIndex(sheet)["source"] || 0;
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var today = _todayCairo(), statuses = null;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var scope = _canonKey(String(r[c.scope - 1]).trim().toLowerCase());
    if (scope.indexOf("#") === -1 || !_phonesMatch(r[c.phone - 1], phone)) return;
    var ymd = _ymdOf(r[c.expires_at - 1], tz);
    if (ymd === null || (ymd !== "" && today > ymd)) return;
    var pid = srcCol ? _sourcePayment(r[srcCol - 1]) : "";
    if (pid) {
      if (statuses === null) statuses = _paymentStatuses(ss);
      if (statuses.hasOwnProperty(pid) && statuses[pid] !== "approved") return;
    }
    held[scope] = true;
  });
  return held;
}

// {scope: payment_id} for this phone's PENDING "#" requests (the newest wins per scope).
function _pendingSubscriptionScopes(ss, phone) {
  var out = {};
  var sheet = ss.getSheetByName("Payments");
  if (!sheet || sheet.getLastRow() < 2) return out;
  var c = _needCols(sheet, "Payments", ["payment_id", "phone", "scope", "status"]);
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var scope = _canonKey(String(r[c.scope - 1]).trim().toLowerCase());
    if (scope.indexOf("#") === -1 || String(r[c.status - 1]).trim().toLowerCase() !== "pending") return;
    if (_phonesMatch(r[c.phone - 1], phone)) out[scope] = String(r[c.payment_id - 1]);
  });
  return out;
}

// The packages the owner made for this grade page (Packages.gs), or none.
function _packageCards(ss, base, phone) { return typeof pkg_cards_ === "function" ? pkg_cards_(ss, base, phone) : []; }

// Signed-in read: a missing/stale session just means "not signed in" (no error), and then the
// reply carries no chapters, term or prices at all. Never creates a tab.
// signed_in is about the SESSION, not about having a student row to buy with: an admin is
// signed in too (viewer "admin", every item "available", nothing held). It used to be
// !!phone, so a signed-in admin got signed_in:false and the page asked them to sign in.
function handleGetSubscriptionOptions(payload) {
  var base = _gradeFolder(payload.grade), suffix = GRADE_SCOPE_FOLDERS[base];
  var ss = _ss();
  var session = _sessionState(payload);
  // Not signed in (or a stale session): no cards, no prices — the page shows the sign-in prompt.
  if (session !== "student" && session !== "admin") {
    return { ok: true, grade: base.split("/").pop(), signed_in: false, viewer: "guest" };
  }
  var phone = _subscriberPhone(payload, session);
  if (SCIENCE_PACKAGES.hasOwnProperty(base)) {
    var packs = _sciencePackages(ss, base, phone);
    var card = function (k) {         // null = hidden or removed on the packages page
      var p = packs[k];
      return p.on ? { lessons: p.lessons, price: p.price, state: p.state, name: p.name, pay_info: p.pay_info } : null;
    };
    return { ok: true, grade: base, signed_in: true, viewer: session, year_end: _gradeYearEnd(suffix),
             pay_info: _payInfoProp("PAY_INSTRUCTIONS_SCIENCE"),
             chapters: Object.keys(packs).filter(function (k) { return packs[k].kind === "ch" && packs[k].on; })
               .map(function (k) { var c = card(k); c.chapter = packs[k].n; return c; }),
             half: card("t1"), year: card("y1"), packages: _packageCards(ss, base, phone) };
  }
  var held = phone ? _heldSubscriptionScopes(ss, phone) : {};
  var pending = phone ? _pendingSubscriptionScopes(ss, phone) : {};
  var current = _gradeCurrentTerm(suffix);

  var chapters = _gradeChapters(ss, base);
  var termLessons = 0;
  var list = chapters.map(function (ch) {
    var state = "available";
    if (held[base + "#ch" + ch.chapter]) state = "owned";
    else if (held[base + "#t" + ch.term]) state = "covered_by_term";
    else if (pending[base + "#ch" + ch.chapter]) state = "pending";
    if (ch.term === current) termLessons += ch.lessons;
    var sold = _builtinCard(ss, base, "ch" + ch.chapter, CHAPTER_PRICE_EGP);
    return sold.state !== "on" ? null
      : { chapter: ch.chapter, term: ch.term, lessons: ch.lessons, price: sold.price, state: state, name: sold.name, pay_info: sold.pay_info };
  }).filter(Boolean);
  var term = null, termCard = _builtinCard(ss, base, "t" + current, TERM_PRICE_EGP);
  if (termLessons > 0 && termCard.state === "on") {
    var tState = held[base + "#t" + current] ? "owned" : (pending[base + "#t" + current] ? "pending" : "available");
    term = { term: current, lessons: termLessons, price: termCard.price, state: tState, name: termCard.name, pay_info: termCard.pay_info };
  }
  return { ok: true, grade: base.split("/").pop(), signed_in: session === "student" || session === "admin",
           viewer: session === "admin" ? "admin" : (session === "student" ? "student" : "guest"),
           year_end: _gradeYearEnd(suffix),
           pay_info_chapter: _payInfoProp("PAY_INSTRUCTIONS_CHAPTER"),
           pay_info_term: _payInfoProp("PAY_INSTRUCTIONS_TERM"),
           current_term: current, prices: { chapter: CHAPTER_PRICE_EGP, term: TERM_PRICE_EGP },
           chapters: list, term: term, packages: _packageCards(ss, base, phone) };
}

// The student's "I paid" for ONE chapter, term or package. Adds a PENDING row only.
function handleRequestSubscription(payload) {
  _requireStudentSession(payload);
  var base = _gradeFolder(payload.grade), suffix = GRADE_SCOPE_FOLDERS[base];
  var type = String(payload.item_type == null ? "" : payload.item_type).trim().toLowerCase();
  var science = SCIENCE_PACKAGES.hasOwnProperty(base);
  var kind, n;
  if (type === "package") { kind = "p"; n = _wholePositiveInt(payload["package"], "package"); }
  else if (science && (type === "half" || type === "year")) { kind = type === "half" ? "t" : "y"; n = 1; }
  else if (science && type !== "chapter") throw new Error('item_type must be "chapter", "half" or "year".');
  else if (type === "chapter") { kind = "ch"; n = _wholePositiveInt(payload.chapter, "chapter"); }
  else if (type === "term") { kind = "t"; n = _wholePositiveInt(payload.term, "term"); }
  else throw new Error('item_type must be "chapter" or "term".');
  var reference = String(payload.reference == null ? "" : payload.reference).trim().slice(0, 200);
  if (!reference) throw new Error("Enter the payment reference (or the phone number you paid from).");
  var found = _findStudentRow(_students(), payload.student_id);
  if (!found) throw new Error("No matching student.");
  var phone = _canonicalPhone(found.phone) || String(found.phone);
  var scope = base + "#" + kind + n;

  var res = _withLock(function () {
    var ss = _ss();
    var chapters = science ? [] : _gradeChapters(ss, base);
    var held = science ? {} : _heldSubscriptionScopes(ss, phone);
    var price = science ? SCIENCE_PRICE_EGP[kind] : kind === "ch" ? CHAPTER_PRICE_EGP : TERM_PRICE_EGP;
    if (kind !== "p") {
      var sold = _builtinCard(ss, base, kind + n, price);
      if (sold.state !== "on") throw new Error("الاشتراك ده اتقفل. حدّث الصفحة، ولو حوّلت بالفعل كلّم المعلم.");
      // `seen_price` (the price on the student's card) is only compared, never used.
      var seen = payload.seen_price;
      if (seen !== undefined && seen !== null && seen !== "" && Number(seen) !== sold.price) {
        throw new Error("سعر الاشتراك بقى " + sold.price + " جنيه. حدّث الصفحة، ولو حوّلت بالفعل كلّم المعلم.");
      }
      price = sold.price;
    }
    if (kind === "p") {
      if (typeof pkg_forSale_ !== "function") throw new Error("That package isn't available yet.");
      price = pkg_forSale_(ss, base, n, phone, payload.seen_price).price;
    } else if (science) {
      var pack = _sciencePackages(ss, base, phone)[kind + n];
      if (!pack || pack.state === "soon") throw new Error("That package isn't available yet.");
      if (pack.state === "owned" || pack.state === "covered") throw new Error("Your subscription already covers this.");
    } else if (kind === "ch") {
      var ch = chapters.filter(function (x) { return x.chapter === n; })[0];
      if (!ch) throw new Error("That chapter isn't available yet.");
      if (held[scope]) throw new Error("You already own this chapter.");
      if (held[base + "#t" + ch.term]) throw new Error("Your term subscription already covers this chapter.");
    } else {
      var current = _gradeCurrentTerm(suffix);
      if (n !== current) throw new Error("Only the current term (term " + current + ") can be bought.");
      if (!chapters.some(function (x) { return x.term === n; })) throw new Error("That term isn't available yet.");
      if (held[scope]) throw new Error("You already own this term.");
    }

    var sheet = _sheetByName(ss, "Payments", PAYMENT_HEADERS);
    _ensureColumns(sheet, PAYMENT_HEADERS);
    if (typeof pi_requireTxn_ === "function") pi_requireTxn_(payload);   // PaymentIntake.gs: transaction ID required
    if (typeof pi_ensurePayCols_ === "function") pi_ensurePayCols_(sheet);   // PaymentIntake.gs: pay_txn_id column
    var pendingSubs = 0, dup = null;
    if (sheet.getLastRow() >= 2) {
      var c = _needCols(sheet, "Payments", PAYMENT_HEADERS);
      sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
        var rs = _canonKey(String(r[c.scope - 1]).trim().toLowerCase());
        if (rs.indexOf("#") === -1 || String(r[c.status - 1]).trim().toLowerCase() !== "pending" || !_phonesMatch(r[c.phone - 1], phone)) return;
        pendingSubs++;
        if (!dup && rs === scope) dup = String(r[c.payment_id - 1]);
      });
    }
    if (dup) return { ok: true, status: "pending", duplicate: true, payment_id: dup };   // double-tap / resend
    if (pendingSubs >= MAX_PENDING_SUBSCRIPTIONS) {
      throw new Error("You already have " + pendingSubs + " subscription requests waiting for approval — please wait until they are reviewed.");
    }
    var id = "p" + Utilities.getUuid().replace(/-/g, "").slice(0, 8);
    var note = _subscriptionNote(scope, price);
    _appendByHeader(sheet, {
      payment_id: id, phone: phone, name: String(found.display_name == null ? "" : found.display_name),
      scope: scope, reference: reference, note: note, status: "pending",
      created_at: _fmt(new Date(), TZ, true), decided_at: "",
      pay_txn_id: typeof pi_cleanTxnRef_ === "function" ? pi_cleanTxnRef_(payload.txn_id) : "",
      pay_method: typeof pi_cleanMethod_ === "function" ? pi_cleanMethod_(payload.pay_method) : "",
    });
    return { ok: true, status: "pending", payment_id: id, scope: scope, note: note, price: price };
  });
  if (res && res.ok && res.status === "pending" && !res.duplicate) {
    _notifyAdmin("\ud83d\udd14 <b>Subscription request</b>\n\n\ud83d\udc64 " + _esc(found.display_name) + "\n\ud83d\udcf1 " + _esc(phone) +
      _paymentInfoLines(res) +
      _payProofLines({ reference: reference, pay_txn_id: typeof pi_cleanTxnRef_ === "function" ? pi_cleanTxnRef_(payload.txn_id) : "", pay_method: typeof pi_cleanMethod_ === "function" ? pi_cleanMethod_(payload.pay_method) : "" }), res.payment_id);
    var auto = typeof pi_onNewRequest_ === "function" ? pi_onNewRequest_(res.payment_id) : null;   // PaymentIntake.gs: is the SMS already here?
    if (auto && auto.result === "approved") res.auto_approved = true;
  }
  return res;
}
