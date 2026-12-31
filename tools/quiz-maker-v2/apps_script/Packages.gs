/* ==========================================================================
   Packages.gs: every subscription card, as managed on dashboard/packages.html. Dec 2026.

   WHO: the owner, for every grade; a teacher (dashboard session), for the grades of their own subjects only. A teacher
   never writes a payment text (pay_info): students pay to the owner's text, so a teacher's save keeps what is there.
   What a teacher saves is on sale at once.

   BUILT-IN CARDS (chapter, term, half year, full year) keep their scopes and what they open; the SubCards tab only
   overrides their name, price, payment text and state ("on" / "off" / "removed"). Keys: "ch*" (every chapter),
   "ch<N>", "t<N>", "y1". A blank cell means the default (the constants in Code.gs, until somebody edits the card).
   Changing what a built-in card OPENS = a new package with "replaces", which hides the built-in one.

   A package = a name, one grade page, a price, and the lessons it opens. Each package that is on sale is a card in the
   subscription banner of that grade page (assets/subscribe.js). The student pays and sends the reference; when the
   request is approved he gets the scope "<grade folder>#p<id>" until the grade's year end, like any subscription.

   WHAT A PACKAGE OPENS (the "lessons" cell, a JSON list): "<grade>/*" the whole grade, "<grade>#ch3" a chapter (both
   include lessons added later), or exact lesson paths.

   EDITING NEVER TAKES ACCESS AWAY. A row's lessons are what its buyers hold, so a row never loses a lesson and is never
   deleted. An edit that removes lessons writes a NEW row (new id, same "package") and marks the old one "replaced".
   Lessons the owner ADDS also go to the people who already bought it, unless he unticks that.

   ACTIONS (owner, or a teacher inside their subjects; routed from Code.gs):
     admin_package_list    {}                       -> {role, packages, builtin, grades}
     admin_package_save    {id?, name, grade, price, lessons, pay_info, on, share_new, section, replaces?} -> {package}
     admin_package_remove  {id}                     -> {id}
     admin_subcard_save    {grade, key, name?, price?, pay_info?, state?}   (only the fields sent change; "" = default)

   FILE RULES: defines only pkg_* / PKG_* names plus the four handlers; writes only the Packages and SubCards tabs. Code.gs
   calls it through typeof guards, so a missing file means "no packages", never an error.
   ========================================================================== */

var PKG_CARD_KEY_RE = /^(ch\*|ch[1-9][0-9]{0,2}|t[1-9]|y1)$/;
var PKG_MAX_PRICE = 100000;
var PKG_MAX_LESSONS = 200;

// The caller who may manage cards: {kind: "owner"} or {kind: "teacher", subjects}; null for everybody else.
function pkg_who_(payload) {
  try {
    var ctx = typeof p4_ctx === "function" ? p4_ctx(payload || {}) : null;
    if (ctx && ctx.kind === "owner") return ctx;
    return ctx && ctx.kind === "teacher" && ctx.via === "session" ? ctx : null;
  } catch (e) { return null; }
}

function pkg_may_(who, grade) {
  return GRADE_SCOPE_FOLDERS.hasOwnProperty(grade) && (who.kind === "owner" || p4_inSubjects_(who, grade));
}

function pkg_by_(who) { return who.kind === "owner" ? "owner" : "teacher " + who.id; }

/* ---------------------------------------------------------------- the built-in cards */

// {grade: {key: row}} of the SubCards tab. Cached for one request.
function pkg_cardRows_() {
  if (_subCardsCache) return _subCardsCache;
  var out = {};
  try {
    db_("SubCards").objects().forEach(function (r) {
      var grade = String(r.grade || "").trim(), key = String(r.key || "").trim();
      if (!GRADE_SCOPE_FOLDERS.hasOwnProperty(grade) || !PKG_CARD_KEY_RE.test(key)) return;
      (out[grade] = out[grade] || {})[key] = { name: String(r.name || ""), price: Number(r.price) || 0, pay_info: String(r.pay_info || ""),
                                               state: String(r.state || "").trim().toLowerCase(), by: String(r.by || "") };
    });
  } catch (e) { out = {}; }
  _subCardsCache = out;
  return out;
}

// A built-in card as it is sold now: its own row, then (for a chapter) the "every chapter" row, then the default.
function pkg_builtin_(grade, key, defaultPrice) {
  var rows = pkg_cardRows_()[grade] || {}, one = rows[key] || {}, all = /^ch/.test(key) ? rows["ch*"] || {} : {};
  return { name: one.name || all.name || "", price: one.price || all.price || defaultPrice,
           pay_info: one.pay_info || all.pay_info || "", state: one.state || all.state || "on" };
}

function pkg_defaultPrice_(grade, key) {
  var kind = key.replace(/[0-9*]+$/, "");
  if (/^science\//.test(grade)) return SCIENCE_PRICE_EGP[kind];
  return kind === "ch" ? CHAPTER_PRICE_EGP : TERM_PRICE_EGP;
}

// The keys of the built-in cards a grade page has now (plus "ch*").
function pkg_builtinKeys_(grade) {
  if (SCIENCE_PACKAGES.hasOwnProperty(grade)) {
    var packs = _sciencePackages(grade, "");
    return ["ch*"].concat(Object.keys(packs));
  }
  if (/^math\//.test(grade)) return [];      // Math has no built-in chapter or term card, only packages
  return ["ch*"].concat(_gradeChapters(grade).map(function (c) { return "ch" + c.chapter; }),
    ["t" + _gradeCurrentTerm(GRADE_SCOPE_FOLDERS[grade])]);
}

// Writes the given fields of one built-in card (call inside a lock).
function pkg_cardWrite_(grade, key, fields) {
  var table = db_("SubCards").prepare();
  var saved = table.rows().filter(function (r) { return String(r.grade).trim() === grade && String(r.key).trim() === key; })[0];
  if (saved) table.update(saved._row, fields);
  else {
    var rec = { grade: grade, key: key, name: "", price: "", pay_info: "", state: "" };
    Object.keys(fields).forEach(function (k) { rec[k] = fields[k]; });
    table.add(rec);
  }
  _subCardsCache = null;
}

// A clean card name, or an error text in .error.
function pkg_cleanName_(raw) {
  var name = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim().slice(0, 80);
  return /^[=+\-@]/.test(name) ? { error: "The package name cannot start with = + - or @." } : { name: name };
}

function pkg_priceOk_(price) { return price > 0 && price <= PKG_MAX_PRICE && price === Math.floor(price); }

function admin_subcard_save(payload) {
  var who = pkg_who_(payload);
  if (!who) return { ok: false, error: "Not authorized." };
  var grade = String(payload.grade || "").trim(), key = String(payload.key || "").trim();
  if (!pkg_may_(who, grade)) return { ok: false, error: "Not authorized." };
  if (!PKG_CARD_KEY_RE.test(key) || (key === "y1" && !SCIENCE_PACKAGES.hasOwnProperty(grade))) return { ok: false, error: "No such subscription card." };
  var fields = {};
  if (payload.name !== undefined) {
    var nm = pkg_cleanName_(payload.name);
    if (nm.error) return { ok: false, error: nm.error };
    fields.name = nm.name;
  }
  if (payload.price !== undefined) {
    if (String(payload.price).trim() !== "" && !pkg_priceOk_(Number(payload.price))) return { ok: false, error: "Enter the price as a whole number of pounds." };
    fields.price = String(payload.price).trim() === "" ? "" : Number(payload.price);
  }
  if (payload.state !== undefined) {
    if (["", "on", "off", "removed"].indexOf(payload.state) === -1) return { ok: false, error: "Unknown state." };
    fields.state = payload.state;
  }
  if (payload.pay_info !== undefined && who.kind === "owner") fields.pay_info = String(payload.pay_info).trim().slice(0, 1000);
  return _withLock(function () {
    _subCardsCache = null;
    fields.updated_at = _fmt(new Date(), TZ, true);
    fields.by = pkg_by_(who);
    pkg_cardWrite_(grade, key, fields);
    return { ok: true, grade: grade, key: key };
  });
}

// One thing a package may open, cleaned, or "" when it is not inside the grade.
function pkg_item_(grade, raw) {
  var s = String(raw == null ? "" : raw).trim().toLowerCase();
  if (s === grade + "/*") return s;
  var ch = s.indexOf(grade + "#ch") === 0 && /^[1-9][0-9]{0,2}$/.exec(s.slice(grade.length + 3));
  if (ch) return grade + "#ch" + ch[0];
  if (/[*#]/.test(s)) return "";
  try { s = _lessonPath(s); } catch (e) { return ""; }
  return s.indexOf(grade + "/") === 0 && s.length > grade.length + 1 ? s : "";
}

// Every row of the tab (replaced and removed ones too: their buyers still hold them). Cached for one request.
function pkg_rows_() {
  if (_packagesCache) return _packagesCache;
  var out = [];
  try {
    db_("Packages").objects().forEach(function (r) {
      var id = Number(r.id), grade = String(r.grade || "").trim(), items = [];
      if (!(id > 0) || !GRADE_SCOPE_FOLDERS.hasOwnProperty(grade)) return;
      try { items = JSON.parse(String(r.lessons || "[]")); } catch (e) { items = []; }
      out.push({ id: id, package: Number(r["package"]) || id, name: String(r.name || ""), grade: grade, price: Number(r.price) || 0,
                 lessons: (Array.isArray(items) ? items : []).map(function (x) { return pkg_item_(grade, x); }).filter(Boolean),
                 pay_info: String(r.pay_info || ""), state: String(r.state || "").trim().toLowerCase(),
                 section: String(r.section || "") === "chapters" ? "chapters" : "featured", by: String(r.by || ""),
                 updated_at: String(r.updated_at || "") });
    });
  } catch (e) { out = []; }              // a damaged tab opens nothing
  _packagesCache = out;
  return out;
}

function pkg_find_(id) { return pkg_rows_().filter(function (p) { return p.id === Number(id); })[0] || null; }

// Called by _scopeCovers (Access.gs) for a "#p<id>" scope.
function pkg_covers_(id, lesson) {
  var p = pkg_find_(id);
  return !!p && p.lessons.some(function (item) { return _scopeCovers(item, lesson); });
}

// A lesson with its own price: a package on sale that opens this lesson and nothing else. {price, pay_info} or null.
// Its price and payment text replace the general lesson price on the lesson's own page. Two of them: the newest wins.
function pkg_lessonOffer_(lesson) {
  var p = pkg_rows_().filter(function (x) { return x.state === "on" && x.price > 0 && x.lessons.length === 1 && x.lessons[0] === lesson; }).pop();
  if (!p) return null;
  var pay = p.pay_info || pkg_defaultPayInfo_(p.grade);
  if (!pay) return null;
  return { price: p.price, pay_info: /^\s*السعر/.test(pay) ? pay : "السعر : " + p.price + " جنيه للدرس.\nحوّل المبلغ على " + pay };
}

function pkg_name_(id) { var p = pkg_find_(id); return p ? p.name : ""; }

function pkg_defaultPayInfo_(grade) {
  return _payInfoProp(/^science\//.test(grade) ? "PAY_INSTRUCTIONS_SCIENCE" : "PAY_INSTRUCTIONS_CHAPTER");
}

// Do the "#" scopes this student holds already open this item?
function pkg_itemHeld_(grade, item, held) {
  if (held[item] || held[grade + "#y1"]) return true;
  var ch = /#ch([0-9]+)$/.exec(item);
  return Object.keys(held).some(function (scope) {
    if (scope.indexOf(grade + "#") !== 0) return false;
    var p = /#p([0-9]+)$/.exec(scope);
    if (p) {
      var has = (pkg_find_(p[1]) || { lessons: [] }).lessons;
      if (has.indexOf(item) !== -1 || has.indexOf(grade + "/*") !== -1) return true;
    }
    if (ch) {                            // a Programming term covers its chapters; the Science revision is a fixed list, so it does not
      return !/^science\//.test(grade) && _gradeChapters(grade).some(function (c) { return c.chapter === Number(ch[1]) && held[grade + "#t" + c.term]; });
    }
    return item.slice(-2) !== "/*" && _scopeCovers(scope, item);
  });
}

// The packages on sale for this grade page, with this student's state. `phone` "" = a preview (nothing held).
function pkg_cards_(grade, phone) {
  var rows = pkg_rows_(), onSale = rows.filter(function (p) { return p.grade === grade && p.state === "on"; });
  if (!onSale.length) return [];
  var held = phone ? _heldSubscriptionScopes(phone) : {}, pending = phone ? _pendingSubscriptionScopes(phone) : {};
  return onSale.map(function (p) {
    var versions = rows.filter(function (x) { return x.package === p.package; });
    var has = function (map) { return versions.some(function (x) { return map[grade + "#p" + x.id]; }); };
    var all = p.lessons.length > 0 && p.lessons.every(function (item) { return pkg_itemHeld_(grade, item, held); });
    var pay = p.pay_info || pkg_defaultPayInfo_(grade);
    return { id: p.id, name: p.name, price: p.price, lessons: p.lessons, pay_info: pay, section: p.section,
             state: all ? (has(held) ? "owned" : "covered") : has(pending) ? "pending" : pay ? "available" : "soon" };
  });
}

// For handleRequestSubscription, inside its lock: the package as it is sold NOW, or an error.
// `seenPrice` (the price on the student's card) is only compared, never used.
function pkg_forSale_(grade, id, phone, seenPrice) {
  var card = pkg_cards_(grade, phone).filter(function (p) { return p.id === id; })[0];
  if (!card) throw new Error("الباقة دي اتغيّرت أو اتقفلت. حدّث الصفحة، ولو حوّلت بالفعل كلّم المعلم.");
  if (card.state === "owned" || card.state === "covered") throw new Error("اشتراكك الحالي بيفتح دروس الباقة دي بالفعل.");
  if (card.state === "soon") throw new Error("الباقة دي مش متاحة للشراء لسه.");
  if (seenPrice !== undefined && seenPrice !== null && seenPrice !== "" && Number(seenPrice) !== card.price) {
    throw new Error("سعر الباقة بقى " + card.price + " جنيه. حدّث الصفحة، ولو حوّلت بالفعل كلّم المعلم.");
  }
  return card;
}

/* ---------------------------------------------------------------- actions */

function pkg_out_(p) {
  return { id: p.id, name: p.name, grade: p.grade, price: p.price, lessons: p.lessons, pay_info: p.pay_info, section: p.section, by: p.by, on: p.state === "on" };
}

function admin_package_list(payload) {
  var who = pkg_who_(payload);
  if (!who) return { ok: false, error: "Not authorized." };
  var rows = pkg_rows_(), sold = {}, waiting = {};
  db_("Payments").objects().forEach(function (r) {
    var m = /#p([0-9]+)$/.exec(String(r.scope || "").trim()), st = String(r.status || "").trim().toLowerCase();
    var p = m && pkg_find_(m[1]);
    if (!p) return;
    if (st === "approved") sold[p.package] = (sold[p.package] || 0) + 1;
    if (st === "pending") waiting[p.package] = (waiting[p.package] || 0) + 1;
  });
  var grades = Object.keys(GRADE_SCOPE_FOLDERS).filter(function (g) { return pkg_may_(who, g); });
  var builtin = [];
  grades.forEach(function (g) {
    pkg_builtinKeys_(g).forEach(function (key) {
      var now = pkg_builtin_(g, key, pkg_defaultPrice_(g, key === "ch*" ? "ch1" : key)), own = (pkg_cardRows_()[g] || {})[key] || {};
      builtin.push({ grade: g, key: key, name: now.name, price: now.price, state: now.state, pay_info: now.pay_info,
                     changed: !!(own.name || own.price || own.pay_info || own.state), by: own.by || "" });
    });
  });
  return {
    ok: true,
    role: who.kind,
    builtin: builtin,
    packages: rows.filter(function (p) { return (p.state === "on" || p.state === "off") && pkg_may_(who, p.grade); }).map(function (p) {
      var o = pkg_out_(p); o.sold = sold[p.package] || 0; o.waiting = waiting[p.package] || 0; return o;
    }),
    grades: grades.map(function (g) {
      return { grade: g, name: GRADE_COURSES[g], pay_info: pkg_defaultPayInfo_(g),
               chapters: SCIENCE_PACKAGES.hasOwnProperty(g) ? null : _gradeChapters(g).map(function (c) { return c.chapter; }) };
    })
  };
}

function pkg_write_(id, fields) {
  var table = db_("Packages").prepare();
  var saved = table.rows({ columns: ["id"] }).filter(function (r) { return Number(r.id) === id; })[0];
  if (!saved) throw new Error("No such package.");
  table.update(saved._row, fields);
}

function admin_package_save(payload) {
  var who = pkg_who_(payload);
  if (!who) return { ok: false, error: "Not authorized." };
  var cleaned = pkg_cleanName_(payload.name), name = cleaned.name;
  if (cleaned.error) return { ok: false, error: cleaned.error };
  if (!name) return { ok: false, error: "Enter the package name." };
  var grade = String(payload.grade || "").trim();
  if (!GRADE_SCOPE_FOLDERS.hasOwnProperty(grade)) return { ok: false, error: "Choose the subject and grade." };
  if (!pkg_may_(who, grade)) return { ok: false, error: "Not authorized." };
  var replaces = String(payload.replaces || "").trim();
  if (replaces && !PKG_CARD_KEY_RE.test(replaces)) return { ok: false, error: "No such subscription card." };
  var price = Number(payload.price);
  if (!pkg_priceOk_(price)) return { ok: false, error: "Enter the price as a whole number of pounds." };
  var raw = Array.isArray(payload.lessons) ? payload.lessons : [], items = [];
  if (raw.length > PKG_MAX_LESSONS) return { ok: false, error: "Too many lessons. Choose whole chapters instead." };
  for (var i = 0; i < raw.length; i++) {
    var it = pkg_item_(grade, raw[i]);
    if (!it) return { ok: false, error: "A chosen lesson is not in this grade: " + String(raw[i]).slice(0, 120) };
    if (items.indexOf(it) === -1) items.push(it);
  }
  if (!items.length) return { ok: false, error: "Choose what the package opens." };
  if (items.indexOf(grade + "/*") !== -1) items = [grade + "/*"];
  var payInfo = String(payload.pay_info == null ? "" : payload.pay_info).trim().slice(0, 1000);
  var state = payload.on === false ? "off" : "on";

  var section = payload.section === "chapters" ? "chapters" : "featured";

  return _withLock(function () {
    _packagesCache = null;
    _subCardsCache = null;
    var table = db_("Packages").prepare();
    if (who.kind !== "owner") {              // a teacher never sets where students pay
      var kept = payload.id ? pkg_find_(payload.id) : null;
      payInfo = kept ? kept.pay_info : replaces ? pkg_builtin_(grade, replaces, 0).pay_info : "";
    } else if (!payInfo && replaces) payInfo = pkg_builtin_(grade, replaces, 0).pay_info;
    var rows = pkg_rows_(), now = _fmt(new Date(), TZ, true), id = 1;
    // The next id comes from the column itself, so a row that cannot be read never gets its id used again.
    table.rows({ columns: ["id"] }).forEach(function (r) { if (Number(r.id) >= id) id = Number(r.id) + 1; });
    var fields = { name: name, price: price, lessons: JSON.stringify(items), pay_info: payInfo, state: state, updated_at: now, section: section, by: pkg_by_(who) };
    var pkg = id, inPlace = false;
    if (payload.id) {
      var old = rows.filter(function (p) { return p.id === Number(payload.id) && (p.state === "on" || p.state === "off") && pkg_may_(who, p.grade); })[0];
      if (!old) throw new Error("This package was changed somewhere else. Refresh the page.");
      if (old.grade !== grade) throw new Error("The subject and grade of a package cannot change. Make a new package instead.");
      pkg = old.package;
      var added = items.filter(function (x) { return old.lessons.indexOf(x) === -1; });
      var removed = old.lessons.filter(function (x) { return items.indexOf(x) === -1; });
      if (added.length && payload.share_new !== false) {        // earlier buyers get the added lessons too
        rows.forEach(function (p) {
          if (p.package !== pkg || p.id === old.id && !removed.length) return;
          pkg_write_(p.id, { lessons: JSON.stringify(p.lessons.concat(added.filter(function (x) { return p.lessons.indexOf(x) === -1; }))), updated_at: now });
        });
      }
      inPlace = !removed.length && (!added.length || payload.share_new !== false);
      pkg_write_(old.id, inPlace ? fields : { state: "replaced", updated_at: now });
      if (inPlace) id = old.id;
    }
    if (!inPlace) {
      table.add({ id: id, "package": pkg, name: name, grade: grade, price: price, lessons: fields.lessons, pay_info: payInfo,
                  state: state, created_at: now, updated_at: now, section: section, by: fields.by });
    }
    if (replaces) pkg_cardWrite_(grade, replaces, { state: "off", updated_at: now, by: fields.by });
    _packagesCache = null;
    return { ok: true, "package": pkg_out_(pkg_find_(id)) };
  });
}

function admin_package_remove(payload) {
  var who = pkg_who_(payload);
  if (!who) return { ok: false, error: "Not authorized." };
  return _withLock(function () {
    _packagesCache = null;
    var p = pkg_find_(payload.id);
    if (!p || (p.state !== "on" && p.state !== "off") || !pkg_may_(who, p.grade)) throw new Error("This package was changed somewhere else. Refresh the page.");
    pkg_write_(p.id, { state: "removed", updated_at: _fmt(new Date(), TZ, true), by: pkg_by_(who) });
    _packagesCache = null;
    return { ok: true, id: p.id };
  });
}
