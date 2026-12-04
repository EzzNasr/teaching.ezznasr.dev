/* ==========================================================================
   Packages.gs: subscription packages the OWNER makes on dashboard/packages.html. Dec 2026.

   A package = a name, one grade page, a price, and the lessons it opens. Each package that is on sale is a card in the
   subscription banner of that grade page (assets/subscribe.js). The student pays and sends the reference; when the
   request is approved he gets the scope "<grade folder>#p<id>" until the grade's year end, like any subscription.

   WHAT A PACKAGE OPENS (the "lessons" cell, a JSON list): "<grade>/*" the whole grade, "<grade>#ch3" a chapter (both
   include lessons added later), or exact lesson paths.

   EDITING NEVER TAKES ACCESS AWAY. A row's lessons are what its buyers hold, so a row never loses a lesson and is never
   deleted. An edit that removes lessons writes a NEW row (new id, same "package") and marks the old one "replaced".
   Lessons the owner ADDS also go to the people who already bought it, unless he unticks that.

   ACTIONS (owner only; routed from Code.gs):
     admin_package_list    {}                                                         -> {packages, grades}
     admin_package_save    {id?, name, grade, price, lessons, pay_info, on, share_new} -> {package}
     admin_package_remove  {id}                                                       -> {id}

   FILE RULES: defines only pkg_* / PKG_* names plus the three handlers; reads and writes only the Packages tab. Code.gs
   calls it through typeof guards, so a missing file means "no packages", never an error.
   ========================================================================== */

var PKG_HEADERS = ["id", "package", "name", "grade", "price", "lessons", "pay_info", "state", "created_at", "updated_at"];
var PKG_MAX_PRICE = 100000;
var PKG_MAX_LESSONS = 200;

function pkg_isOwner_(payload) {
  try { var ctx = typeof p4_ctx === "function" ? p4_ctx(payload || {}) : null; return !!ctx && ctx.kind === "owner"; }
  catch (e) { return false; }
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
function pkg_rows_(ss) {
  if (_packagesCache) return _packagesCache;
  var out = [];
  try {
    var sheet = (ss || _ss()).getSheetByName("Packages");
    if (sheet && sheet.getLastRow() >= 2) {
      _sheetValuesAsObjects(sheet).forEach(function (r) {
        var id = Number(r.id), grade = String(r.grade || "").trim(), items = [];
        if (!(id > 0) || !GRADE_SCOPE_FOLDERS.hasOwnProperty(grade)) return;
        try { items = JSON.parse(String(r.lessons || "[]")); } catch (e) { items = []; }
        out.push({ id: id, package: Number(r["package"]) || id, name: String(r.name || ""), grade: grade, price: Number(r.price) || 0,
                   lessons: (Array.isArray(items) ? items : []).map(function (x) { return pkg_item_(grade, x); }).filter(Boolean),
                   pay_info: String(r.pay_info || ""), state: String(r.state || "").trim().toLowerCase(),
                   updated_at: String(r.updated_at || "") });
      });
    }
  } catch (e) { out = []; }              // a damaged tab opens nothing
  _packagesCache = out;
  return out;
}

function pkg_find_(ss, id) { return pkg_rows_(ss).filter(function (p) { return p.id === Number(id); })[0] || null; }

// Called by _scopeCovers (Code.gs) for a "#p<id>" scope.
function pkg_covers_(ss, id, lesson) {
  var p = pkg_find_(ss, id);
  return !!p && p.lessons.some(function (item) { return _scopeCovers(item, lesson, ss); });
}

function pkg_name_(id) { var p = pkg_find_(null, id); return p ? p.name : ""; }

function pkg_defaultPayInfo_(grade) {
  return _payInfoProp(/^science\//.test(grade) ? "PAY_INSTRUCTIONS_SCIENCE" : "PAY_INSTRUCTIONS_CHAPTER");
}

// Do the "#" scopes this student holds already open this item?
function pkg_itemHeld_(ss, grade, item, held) {
  if (held[item] || held[grade + "#y1"]) return true;
  var ch = /#ch([0-9]+)$/.exec(item);
  return Object.keys(held).some(function (scope) {
    if (scope.indexOf(grade + "#") !== 0) return false;
    var p = /#p([0-9]+)$/.exec(scope);
    if (p) {
      var has = (pkg_find_(ss, p[1]) || { lessons: [] }).lessons;
      if (has.indexOf(item) !== -1 || has.indexOf(grade + "/*") !== -1) return true;
    }
    if (ch) {                            // a Programming term covers its chapters; the Science revision is a fixed list, so it does not
      return !/^science\//.test(grade) && _gradeChapters(ss, grade).some(function (c) { return c.chapter === Number(ch[1]) && held[grade + "#t" + c.term]; });
    }
    return item.slice(-2) !== "/*" && _scopeCovers(scope, item, ss);
  });
}

// The packages on sale for this grade page, with this student's state. `phone` "" = a preview (nothing held).
function pkg_cards_(ss, grade, phone) {
  var rows = pkg_rows_(ss), onSale = rows.filter(function (p) { return p.grade === grade && p.state === "on"; });
  if (!onSale.length) return [];
  var held = phone ? _heldSubscriptionScopes(ss, phone) : {}, pending = phone ? _pendingSubscriptionScopes(ss, phone) : {};
  return onSale.map(function (p) {
    var versions = rows.filter(function (x) { return x.package === p.package; });
    var has = function (map) { return versions.some(function (x) { return map[grade + "#p" + x.id]; }); };
    var all = p.lessons.length > 0 && p.lessons.every(function (item) { return pkg_itemHeld_(ss, grade, item, held); });
    var pay = p.pay_info || pkg_defaultPayInfo_(grade);
    return { id: p.id, name: p.name, price: p.price, lessons: p.lessons, pay_info: pay,
             state: all ? (has(held) ? "owned" : "covered") : has(pending) ? "pending" : pay ? "available" : "soon" };
  });
}

// For handleRequestSubscription, inside its lock: the package as it is sold NOW, or an error.
// `seenPrice` (the price on the student's card) is only compared, never used.
function pkg_forSale_(ss, grade, id, phone, seenPrice) {
  var card = pkg_cards_(ss, grade, phone).filter(function (p) { return p.id === id; })[0];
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
  return { id: p.id, name: p.name, grade: p.grade, price: p.price, lessons: p.lessons, pay_info: p.pay_info, on: p.state === "on" };
}

function admin_package_list(payload) {
  if (!pkg_isOwner_(payload)) return { ok: false, error: "Not authorized." };
  var ss = _ss(), rows = pkg_rows_(ss), sold = {}, waiting = {};
  var pay = ss.getSheetByName("Payments");
  if (pay && pay.getLastRow() >= 2) _sheetValuesAsObjects(pay).forEach(function (r) {
    var m = /#p([0-9]+)$/.exec(String(r.scope || "").trim()), st = String(r.status || "").trim().toLowerCase();
    var p = m && pkg_find_(ss, m[1]);
    if (!p) return;
    if (st === "approved") sold[p.package] = (sold[p.package] || 0) + 1;
    if (st === "pending") waiting[p.package] = (waiting[p.package] || 0) + 1;
  });
  return {
    ok: true,
    packages: rows.filter(function (p) { return p.state === "on" || p.state === "off"; }).map(function (p) {
      var o = pkg_out_(p); o.sold = sold[p.package] || 0; o.waiting = waiting[p.package] || 0; return o;
    }),
    grades: Object.keys(GRADE_SCOPE_FOLDERS).map(function (g) {
      return { grade: g, name: GRADE_COURSES[g], pay_info: pkg_defaultPayInfo_(g),
               chapters: SCIENCE_PACKAGES.hasOwnProperty(g) ? null : _gradeChapters(ss, g).map(function (c) { return c.chapter; }) };
    })
  };
}

function pkg_write_(sheet, id, fields) {
  var c = _needCols(sheet, "Packages", PKG_HEADERS), n = sheet.getLastRow() - 1;
  var ids = n > 0 ? sheet.getRange(2, c.id, n, 1).getValues() : [];
  for (var i = 0; i < ids.length; i++) {
    if (Number(ids[i][0]) !== id) continue;
    Object.keys(fields).forEach(function (k) { sheet.getRange(i + 2, c[k]).setNumberFormat("@").setValue(String(fields[k])); });
    return;
  }
  throw new Error("No such package.");
}

function admin_package_save(payload) {
  if (!pkg_isOwner_(payload)) return { ok: false, error: "Not authorized." };
  var name = String(payload.name == null ? "" : payload.name).replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) return { ok: false, error: "Enter the package name." };
  if (/^[=+\-@]/.test(name)) return { ok: false, error: "The package name cannot start with = + - or @." };
  var grade = String(payload.grade || "").trim();
  if (!GRADE_SCOPE_FOLDERS.hasOwnProperty(grade)) return { ok: false, error: "Choose the subject and grade." };
  var price = Number(payload.price);
  if (!(price > 0 && price <= PKG_MAX_PRICE && price === Math.floor(price))) return { ok: false, error: "Enter the price as a whole number of pounds." };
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

  return _withLock(function () {
    _packagesCache = null;
    var ss = _ss(), sheet = _sheetByName(ss, "Packages", PKG_HEADERS);
    _ensureColumns(sheet, PKG_HEADERS);
    var rows = pkg_rows_(ss), now = _fmt(new Date(), TZ, true);
    // The next id comes from the column itself, so a row that cannot be read never gets its id used again.
    var idCol = _needCols(sheet, "Packages", PKG_HEADERS).id, last = sheet.getLastRow(), id = 1;
    if (last >= 2) sheet.getRange(2, idCol, last - 1, 1).getValues().forEach(function (r) { if (Number(r[0]) >= id) id = Number(r[0]) + 1; });
    var fields = { name: name, price: price, lessons: JSON.stringify(items), pay_info: payInfo, state: state, updated_at: now };
    var pkg = id, inPlace = false;
    if (payload.id) {
      var old = rows.filter(function (p) { return p.id === Number(payload.id) && (p.state === "on" || p.state === "off"); })[0];
      if (!old) throw new Error("This package was changed somewhere else. Refresh the page.");
      if (old.grade !== grade) throw new Error("The subject and grade of a package cannot change. Make a new package instead.");
      pkg = old.package;
      var added = items.filter(function (x) { return old.lessons.indexOf(x) === -1; });
      var removed = old.lessons.filter(function (x) { return items.indexOf(x) === -1; });
      if (added.length && payload.share_new !== false) {        // earlier buyers get the added lessons too
        rows.forEach(function (p) {
          if (p.package !== pkg || p.id === old.id && !removed.length) return;
          pkg_write_(sheet, p.id, { lessons: JSON.stringify(p.lessons.concat(added.filter(function (x) { return p.lessons.indexOf(x) === -1; }))), updated_at: now });
        });
      }
      inPlace = !removed.length && (!added.length || payload.share_new !== false);
      pkg_write_(sheet, old.id, inPlace ? fields : { state: "replaced", updated_at: now });
      if (inPlace) id = old.id;
    }
    if (!inPlace) {
      _appendByHeader(sheet, { id: id, "package": pkg, name: name, grade: grade, price: price, lessons: fields.lessons, pay_info: payInfo,
                               state: state, created_at: now, updated_at: now });
    }
    _packagesCache = null;
    return { ok: true, "package": pkg_out_(pkg_find_(ss, id)) };
  });
}

function admin_package_remove(payload) {
  if (!pkg_isOwner_(payload)) return { ok: false, error: "Not authorized." };
  return _withLock(function () {
    _packagesCache = null;
    var ss = _ss(), p = pkg_find_(ss, payload.id);
    if (!p || (p.state !== "on" && p.state !== "off")) throw new Error("This package was changed somewhere else. Refresh the page.");
    pkg_write_(ss.getSheetByName("Packages"), p.id, { state: "removed", updated_at: _fmt(new Date(), TZ, true) });
    _packagesCache = null;
    return { ok: true, id: p.id };
  });
}
