// Groups: student groups, what a group was given (so a student who joins later gets it too), and the rule that a student is in
// one group only.

// -- Student groups -----------------------------------------------------------------
// One row per (group, phone) membership in a "Groups" tab. See the "Student groups"
// note at the top of this file.

var GROUP_HEADERS = ["group", "phone", "name", "added_at"];
var GROUP_NAME_RE = /^[\w][\w .-]{0,59}$/;   // letters/digits/underscore, space, dot, hyphen — 1-60 chars

function _groupKey(name) {
  return String(name == null ? "" : name).trim().replace(/\s+/g, " ").toLowerCase();
}

function _cleanGroupName(raw) {
  var name = String(raw == null ? "" : raw).trim().replace(/\s+/g, " ");
  if (!GROUP_NAME_RE.test(name)) throw new Error("Group names can use letters, numbers, spaces, \".\" and \"-\" (1-60 characters).");
  return name;
}

// -- Group grants: what a group has been given, so a student who joins later gets it too ----
var GROUP_GRANT_HEADERS = ["group_key", "group", "kind", "target", "expires_at", "granted_at"];

// Rows of the GroupGrants tab for one group key ("" = every group). Each row:
// {row, key, group, kind, target, ymd}  (ymd: "yyyy-MM-dd", "" = never ends, null = unreadable).
function _groupGrantRows(ss, key) {
  var sheet = ss.getSheetByName("GroupGrants");
  if (!sheet || sheet.getLastRow() < 2) return [];
  var c = _needCols(sheet, "GroupGrants", GROUP_GRANT_HEADERS);
  var tz = sheet.getParent().getSpreadsheetTimeZone() || TZ;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var k = String(values[i][c.group_key - 1] || "").trim();
    if (!k || (key && k !== key)) continue;
    out.push({ row: i + 2, key: k, group: String(values[i][c.group - 1] || ""),
               kind: String(values[i][c.kind - 1] || "").trim().toLowerCase(),
               target: String(values[i][c.target - 1] || "").trim().toLowerCase(),
               ymd: _ymdOf(values[i][c.expires_at - 1], tz),
               granted_at: String(values[i][c.granted_at - 1] || "") });
  }
  return out;
}

// INSIDE the lock. Remember (or extend, never shorten) one group grant.
function _rememberGroupGrant(ss, key, spelling, kind, target, explicitYmd, days) {
  var sheet = _sheetByName(ss, "GroupGrants", GROUP_GRANT_HEADERS);
  _ensureColumns(sheet, GROUP_GRANT_HEADERS);
  var c = _needCols(sheet, "GroupGrants", GROUP_GRANT_HEADERS);
  var today = _todayCairo();
  var now = _fmt(new Date(), TZ, true);
  var found = _groupGrantRows(ss, key).filter(function (r) { return r.kind === kind && r.target === target; })[0];
  var t = explicitYmd ? explicitYmd : (days ? _addDays(today, days) : "");
  if (found) {
    if (found.ymd === "") t = "";
    else if (found.ymd && t !== "" && found.ymd > t) t = found.ymd;
    sheet.getRange(found.row, c.expires_at).setNumberFormat("@").setValue(t);
    sheet.getRange(found.row, c.granted_at).setNumberFormat("@").setValue(now);
  } else {
    _appendByHeader(sheet, { group_key: key, group: spelling, kind: kind, target: target, expires_at: t, granted_at: now });
  }
  return t;
}

// INSIDE the lock. Forget one remembered group grant (or all of a group's, when kind is "").
function _forgetGroupGrants(ss, key, kind, target) {
  var sheet = ss.getSheetByName("GroupGrants");
  if (!sheet) return 0;
  var rows = _groupGrantRows(ss, key).filter(function (r) { return !kind || (r.kind === kind && r.target === target); })
    .map(function (r) { return r.row; });
  rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
  return rows.length;
}

// INSIDE the lock. Give newly-added phones everything the group currently gives.
// Returns [{kind, target, expires_at}] that were applied.
function _applyGroupGrantsTo(ss, key, spelling, phones) {
  var today = _todayCairo();
  var live = _groupGrantRows(ss, key).filter(function (r) {
    return r.ymd !== null && (r.ymd === "" || r.ymd >= today);
  });
  live.forEach(function (r) {
    phones.forEach(function (phone) {
      if (r.kind === "quiz") _grantQuizRaw(ss, phone, r.target, r.ymd, 0, "group:" + spelling);
      else _grantRaw(ss, phone, r.target, r.ymd, 0, "group:" + spelling);
    });
  });
  return live.map(function (r) { return { kind: r.kind, target: r.target, expires_at: r.ymd }; });
}

// Every existing group's key -> the exact spelling first used for it, so every
// membership row of one group displays identically however it was typed later.
function _groupSpellings(sheet) {
  var map = {};
  if (!sheet || sheet.getLastRow() < 2) return map;
  var c = _needCols(sheet, "Groups", ["group"]);
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (r) {
    var g = String(r[c.group - 1] || "").trim();
    var k = _groupKey(g);
    if (g && !map.hasOwnProperty(k)) map[k] = g;
  });
  return map;
}

function _nameLookup() {
  var byKey = {};
  _sheetValuesAsObjects(_students()).forEach(function (r) {
    var k = _phoneKey(r.phone);
    if (k && !byKey.hasOwnProperty(k)) byKey[k] = String(r.display_name == null ? "" : r.display_name);
  });
  return function (phone) {
    var k = _phoneKey(phone);
    return { known: byKey.hasOwnProperty(k), name: byKey.hasOwnProperty(k) ? byKey[k] : "" };
  };
}

// {group, phone} rows for one group (canonical key), or every row grouped by
// group when groupKey is "". `who` is an optional _nameLookup() result.
function _groupMembers(sheet, groupKey, who) {
  var out = [];
  if (!sheet || sheet.getLastRow() < 2) return out;
  var c = _needCols(sheet, "Groups", ["group", "phone"]);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    var g = String(values[i][c.group - 1] || "");
    if (groupKey && _groupKey(g) !== groupKey) continue;
    var phone = String(values[i][c.phone - 1] || "");
    var w = who ? who(phone) : { known: null, name: "" };
    out.push({ row: i + 2, group: g, phone: phone, name: w.name, known_student: w.known });
  }
  return out;
}

// What a group currently gives new members: live grants only (an ended one gives nothing).
function _groupGrantsForApi(ss, key) {
  var today = _todayCairo();
  return _groupGrantRows(ss, key).filter(function (r) { return r.ymd !== null && (r.ymd === "" || r.ymd >= today); })
    .map(function (r) { return { kind: r.kind, target: r.target, expires_at: r.ymd, granted_at: r.granted_at }; });
}

function handleAdminListGroups(payload) {
  _requireAdminAny(payload);
  var ss = _ss();
  var sheet = ss.getSheetByName("Groups");
  var who = _nameLookup(ss);
  var all = _groupMembers(sheet, "", who);
  var spellings = _groupSpellings(sheet);
  var byKey = {};
  all.forEach(function (m) {
    var k = _groupKey(m.group);
    if (!byKey[k]) byKey[k] = { group: spellings[k] || m.group, members: [] };
    byKey[k].members.push({ phone: m.phone, name: m.name, known_student: m.known_student });
  });
  var groups = Object.keys(byKey).map(function (k) { byKey[k].grants = _groupGrantsForApi(ss, k); return byKey[k]; })
    .sort(function (a, b) { return a.group.toLowerCase() < b.group.toLowerCase() ? -1 : 1; });
  return { ok: true, groups: groups };
}

function handleAdminGroupAdd(payload) {
  _requireAdminAny(payload);
  var group = _cleanGroupName(payload.group);
  var key = _groupKey(group);

  // Bulk form: { phones: [...] } adds several students in one lock (the roster picker
  // on the access dashboard uses this). Single form { phone } is unchanged.
  if (payload.phones !== undefined && payload.phones !== null) {
    if (!Array.isArray(payload.phones) || !payload.phones.length) throw new Error("Choose at least one student.");
    if (payload.phones.length > 500) throw new Error("Too many students at once (500 max).");
    var wanted = [];
    payload.phones.forEach(function (p) {
      if (_normalizePhone(p).length < 10) throw new Error("Enter the student's full phone number.");
      var cp = _canonicalPhone(p);
      if (!wanted.some(function (w) { return _phonesMatch(w, cp); })) wanted.push(cp);
    });
    return _withLock(function () {
      var ss = _ss();
      var sheet = _sheetByName(ss, "Groups", GROUP_HEADERS);
      _ensureColumns(sheet, GROUP_HEADERS);
      var spelling = _groupSpellings(sheet)[key] || group;
      var members = _groupMembers(sheet, key);
      var who = _nameLookup();
      // FU2: one group per student. Nothing is written until the whole request is allowed (all or nothing, under this lock).
      var move = _fu2Move(payload);
      var conflicts = _fu2Conflicts(sheet, wanted, key, who, move);
      var foreign = _fu2ScopedRefusal(conflicts); if (foreign) return foreign;   // FU2 x P4: a teacher never moves a student out of a group that is not theirs
      if (conflicts.length && !move) return _fu2InOtherGroup(conflicts);
      var moved = conflicts.length ? _fu2MoveOut(ss, sheet, conflicts, spelling, payload) : [];
      var added = [], already = [];
      wanted.forEach(function (phone) {
        var w = who(phone);
        if (members.some(function (m) { return _phonesMatch(m.phone, phone); })) {
          already.push({ phone: phone, name: w.name });
          return;
        }
        _appendByHeader(sheet, { group: spelling, phone: phone, name: w.name, added_at: _fmt(new Date(), TZ, true) });
        added.push({ phone: phone, name: w.name, known_student: w.known });
      });
      var inherited = added.length ? _applyGroupGrantsTo(ss, key, spelling, added.map(function (a) { return a.phone; })) : [];
      var res = { ok: true, group: spelling, added: added, already: already, count: added.length, inherited: inherited };
      if (moved.length) res.moved = moved;   // FU2
      return res;
    });
  }

  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);

  return _withLock(function () {
    var ss = _ss();
    var sheet = _sheetByName(ss, "Groups", GROUP_HEADERS);
    _ensureColumns(sheet, GROUP_HEADERS);
    var spelling = _groupSpellings(sheet)[key] || group;   // keep the group's existing spelling if it has one
    var existing = _groupMembers(sheet, key).filter(function (m) { return _phonesMatch(m.phone, phone); });
    var stu = _findStudentRow(_students(), phone);
    var name = stu ? String(stu.display_name == null ? "" : stu.display_name) : "";
    // FU2: one group per student (see _fu2Conflicts). A student already in THIS group is just "already"; with move:true
    // any second membership they happen to have is cleaned up too.
    var move1 = _fu2Move(payload), who1 = function () { return { known: !!stu, name: name }; };
    var conflicts1 = _fu2Conflicts(sheet, [phone], key, who1, move1);
    var foreign1 = _fu2ScopedRefusal(conflicts1); if (foreign1) return foreign1;   // FU2 x P4 (see _fu2ScopedRefusal)
    if (existing.length && !move1) return { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: true };
    if (conflicts1.length && !move1) return _fu2InOtherGroup(conflicts1);
    var moved1 = conflicts1.length ? _fu2MoveOut(ss, sheet, conflicts1, spelling, payload) : [];
    if (existing.length) return { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: true, moved: moved1 };
    _appendByHeader(sheet, { group: spelling, phone: phone, name: name, added_at: _fmt(new Date(), TZ, true) });
    var inheritedOne = _applyGroupGrantsTo(ss, key, spelling, [phone]);
    var res1 = { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: false, inherited: inheritedOne };
    if (moved1.length) res1.moved = moved1;   // FU2
    return res1;
  });
}

// ---- FU2: one group per student -------------------------------------------------------------------
// A student belongs to at most one group. admin_group_add keeps its request shape; the optional field move:true means
// "if they are in a different group, take them out of it first". Without it the answer is
// {ok:false, code:"in_other_group", from, conflicts:[{phone,name,from}], error} and NOTHING is changed (a bulk request is
// all or nothing). Everything runs inside the caller's _withLock, so two concurrent requests cannot both pass the check.
function _fu2Move(payload) { return payload.move === true || String(payload.move).toLowerCase() === "true"; }

// Students in `phones` (not already in group `key`, unless move) who sit in some other group.
// -> [{phone, name, from, from_groups:[spelling], rows:[sheet rows], keys:[group key]}]
// FU2 x P4 (integration): with several teachers the rule is ONE GROUP PER STUDENT PER TEACHER. A student taking
// Programming with the owner and Math with a teacher is in two groups on purpose; only groups with the SAME owner as the
// target group conflict (and only those are ever moved out of). Owner of a group = its GroupOwners row (Phase 4), "" for
// the owner's own groups. The target of a scoped caller (teacher / teacher-appointed assistant) is theirs: P4's gate only
// lets them add to their own group or to a free name that becomes theirs right after this handler.
function _fu2GroupOwners_() {
  var m = {};
  try {
    var sh = _ss().getSheetByName("GroupOwners");
    if (sh && sh.getLastRow() >= 2) _sheetValuesAsObjects(sh).forEach(function (r) {
      var k = _groupKey(r.group);
      if (k && !m.hasOwnProperty(k)) m[k] = typeof p4_idKey_ === "function" ? p4_idKey_(r.owner_id) : String(r.owner_id || "");
    });
  } catch (e) { /* no Phase 4 sheet: everything belongs to the owner */ }
  return m;
}
function _fu2TargetOwner_(key, owners) {
  var ctx = (typeof P4_GATE_RAN_ !== "undefined" && P4_GATE_RAN_ && typeof P4_CTX_ !== "undefined") ? P4_CTX_ : null;
  if (ctx && typeof p4_isScoped_ === "function" && p4_isScoped_(ctx) && typeof p4_principalKey_ === "function") return p4_principalKey_(ctx);
  return owners.hasOwnProperty(key) ? owners[key] : "";
}
function _fu2Conflicts(sheet, phones, key, who, includeAlreadyIn) {
  var all = _groupMembers(sheet, "", null), spellings = _groupSpellings(sheet), out = [];
  var owners = _fu2GroupOwners_(), target = _fu2TargetOwner_(key, owners);
  var sameOwner = function (g) { var k = _groupKey(g); return (owners.hasOwnProperty(k) ? owners[k] : "") === target; };
  phones.forEach(function (phone) {
    var mine = all.filter(function (m) { return _phonesMatch(m.phone, phone) && (_groupKey(m.group) === key || sameOwner(m.group)); });
    var others = mine.filter(function (m) { return _groupKey(m.group) !== key; });
    if (!others.length) return;
    if (!includeAlreadyIn && mine.some(function (m) { return _groupKey(m.group) === key; })) return;   // already in the target group: nothing to move
    var keys = [], names = [];
    others.forEach(function (m) { var k = _groupKey(m.group); if (keys.indexOf(k) < 0) { keys.push(k); names.push(spellings[k] || m.group); } });
    out.push({ phone: phone, name: who(phone).name, from: names[0], from_groups: names, rows: others.map(function (m) { return m.row; }), keys: keys });
  });
  return out;
}

// FU2 x P4 (integration): P4's gate only checks the TARGET group for a teacher / teacher-appointed assistant. A move takes
// the student OUT of their current group, so for those callers every group the student is in must be theirs too; otherwise
// nothing changes and the answer names neither the student nor the other group (it may belong to the owner or another
// teacher). The owner and the owner's own assistants are unaffected. null = allowed.
function _fu2ScopedRefusal(conflicts) {
  if (!conflicts || !conflicts.length) return null;
  var ctx = (typeof P4_GATE_RAN_ !== "undefined" && P4_GATE_RAN_ && typeof P4_CTX_ !== "undefined") ? P4_CTX_ : null;
  if (!ctx || typeof p4_isScoped_ !== "function" || !p4_isScoped_(ctx) || typeof p4_ownsGroup !== "function") return null;
  var bad = conflicts.filter(function (c) { return (c.from_groups || [c.from]).some(function (g) { return !p4_ownsGroup(ctx, g); }); });
  if (!bad.length) return null;
  return { ok: false, code: "in_other_group", foreign: true,
    error: "in_other_group: " + (bad.length === 1 ? "this student is" : bad.length + " of these students are") + " already in a group you do not manage. Ask the owner to move them." };
}

function _fu2InOtherGroup(conflicts) {
  var first = conflicts[0], label = first.name || first.phone;
  var msg = conflicts.length === 1
    ? "in_other_group: " + label + " is already in \u201c" + first.from + "\u201d. A student can be in one group only; move them instead."
    : "in_other_group: " + conflicts.length + " of these students are already in another group (for example " + label + " in \u201c" + first.from + "\u201d). A student can be in one group only; move them instead.";
  return { ok: false, code: "in_other_group", from: first.from, conflicts: conflicts.map(function (c) { return { phone: c.phone, name: c.name, from: c.from }; }), error: msg };
}

// Deletes the old membership rows (bottom first), audits each move, and forgets a group's remembered grants when it ends up empty,
// exactly like admin_group_remove does. Returns [{phone, name, from}].
function _fu2MoveOut(ss, sheet, conflicts, toSpelling, payload) {
  var rows = [], touched = {};
  conflicts.forEach(function (c) { c.rows.forEach(function (r) { rows.push(r); }); c.keys.forEach(function (k) { touched[k] = true; }); });
  rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
  Object.keys(touched).forEach(function (k) {
    if (!_groupMembers(sheet, k).length) _forgetGroupGrants(ss, k, "", "");
  });
  var who = payload.student_id && !payload.token ? payload.student_id : "token";
  return conflicts.map(function (c) {
    try { p2_audit(who, "group_move", c.phone, { groups: c.from_groups }, { group: toSpelling }); } catch (e) { /* audit never blocks */ }
    return { phone: c.phone, name: c.name, from: c.from };
  });
}

// Students currently in 2+ groups. Never changes data. -> [{phone, name, groups:[spelling]}]
function _fu2Duplicates() {
  var sheet = _ss().getSheetByName("Groups");
  if (!sheet || sheet.getLastRow() < 2) return [];
  var spellings = _groupSpellings(sheet), who = _nameLookup(), by = {}, order = [], owners = _fu2GroupOwners_();
  _groupMembers(sheet, "", null).forEach(function (m) {
    var gk0 = _groupKey(m.group), ow = owners.hasOwnProperty(gk0) ? owners[gk0] : "";
    var pk = _phoneKey(m.phone); if (!pk) return;
    pk = pk + "|" + ow;   // FU2 x P4: one group per student PER TEACHER (see _fu2GroupOwners_)
    if (!by[pk]) { by[pk] = { phone: m.phone, keys: [], groups: [] }; order.push(pk); }
    var gk = _groupKey(m.group);
    if (by[pk].keys.indexOf(gk) < 0) { by[pk].keys.push(gk); by[pk].groups.push(spellings[gk] || m.group); }
  });
  return order.filter(function (pk) { return by[pk].groups.length > 1; }).map(function (pk) {
    return { phone: by[pk].phone, name: who(by[pk].phone).name, groups: by[pk].groups };
  });
}

function handleAdminGroupRemove(payload) {
  _requireAdminAny(payload);
  var key = _groupKey(payload.group);

  // Bulk form: { phones: [...] } removes several members in one lock. Members who
  // aren't in the group are skipped. Single form { phone } is unchanged (errors if absent).
  if (payload.phones !== undefined && payload.phones !== null) {
    if (!Array.isArray(payload.phones) || !payload.phones.length) throw new Error("Choose at least one student.");
    var list = payload.phones.map(function (p) {
      if (_normalizePhone(p).length < 10) throw new Error("Enter the student's full phone number.");
      return _canonicalPhone(p);
    });
    return _withLock(function () {
      var sheet = _ss().getSheetByName("Groups");
      var members = sheet ? _groupMembers(sheet, key) : [];
      var rows = members.filter(function (m) {
        return list.some(function (p) { return _phonesMatch(m.phone, p); });
      }).map(function (m) { return m.row; });
      if (!rows.length) throw new Error("None of those students are in that group.");
      rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
      if (members.length === rows.length) _forgetGroupGrants(_ss(), key, "", "");   // group is gone: forget what it gave
      return { ok: true, removed: rows.length };
    });
  }

  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);

  return _withLock(function () {
    var sheet = _ss().getSheetByName("Groups");
    var members = sheet ? _groupMembers(sheet, key) : [];
    var rows = members.filter(function (m) { return _phonesMatch(m.phone, phone); }).map(function (m) { return m.row; });
    if (!rows.length) throw new Error("That student isn't in that group.");
    rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
    if (members.length === rows.length) _forgetGroupGrants(_ss(), key, "", "");
    return { ok: true, removed: rows.length };
  });
}

// Applies admin_grant_access to every member of a group, in one lock.
function handleAdminGroupGrantAccess(payload) {
  _requireAdminAny(payload);
  var key = _groupKey(payload.group);
  var scope = _normalizeScope(payload.scope);
  var explicit = payload.expires_at ? _cleanYmd(payload.expires_at) : "";
  var days = explicit || payload.never === true ? 0 : _accessDays(payload);

  return _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("Groups");
    var spelling = _groupSpellings(sheet)[key];
    var members = _groupMembers(sheet, key);
    if (!members.length) throw new Error("That group has no members yet.");
    var who = _nameLookup();
    var expiresAt = "";
    var granted = members.map(function (m) {
      var g = _grantRaw(ss, m.phone, scope, explicit, days, "group:" + (spelling || payload.group));
      expiresAt = g.expires_at;
      return { phone: m.phone, name: who(m.phone).name };
    });
    // Remember it, so students added to the group later get the same access.
    var groupEnds = _rememberGroupGrant(ss, key, spelling || payload.group, "access", scope, explicit, days);
    return { ok: true, group: spelling || payload.group, scope: scope,
             expires_at: groupEnds, granted: granted, count: granted.length };
  });
}

// Applies admin_revoke_access to every member of a group; members who don't hold
// that access are skipped rather than failing the whole batch.
function handleAdminGroupRevokeAccess(payload) {
  _requireAdminAny(payload);
  var key = _groupKey(payload.group);
  var scope = _normalizeScope(payload.scope);

  return _withLock(function () {
    var ss = _ss();
    var gsheet = ss.getSheetByName("Groups");
    var spelling = _groupSpellings(gsheet)[key];
    var members = _groupMembers(gsheet, key);
    if (!members.length) throw new Error("That group has no members yet.");
    var eSheet = ss.getSheetByName("Entitlements");
    var pSheet = null, pIdx = null;
    var removedStudents = 0, paymentsRevoked = [];
    members.forEach(function (m) {
      if (!eSheet || eSheet.getLastRow() < 2) return;
      var c = _needCols(eSheet, "Entitlements", ["phone", "scope"]);
      var srcCol = _headerIndex(eSheet)["source"] || 0;
      var values = eSheet.getRange(2, 1, eSheet.getLastRow() - 1, eSheet.getLastColumn()).getValues();
      var rows = [], pays = [];
      for (var i = 0; i < values.length; i++) {
        if (!_phonesMatch(values[i][c.phone - 1], m.phone)) continue;
        if (_canonKey(String(values[i][c.scope - 1]).trim().toLowerCase()) !== scope) continue;
        rows.push(i + 2);
        var src = srcCol ? _sourcePayment(values[i][srcCol - 1]) : "";
        if (src) pays.push(src);
      }
      if (!rows.length) return;
      rows.sort(function (a, b) { return b - a; }).forEach(function (r) { eSheet.deleteRows(r, 1); });
      removedStudents++;
      if (!pays.length) return;
      if (!pSheet) {
        pSheet = ss.getSheetByName("Payments");
        if (pSheet && pSheet.getLastRow() >= 2) pIdx = _needCols(pSheet, "Payments", ["payment_id", "status", "decided_at"]);
      }
      if (!pSheet || !pIdx) return;
      var pv = pSheet.getRange(2, 1, pSheet.getLastRow() - 1, pSheet.getLastColumn()).getValues();
      var now = _fmt(new Date(), TZ, true);
      for (var k = 0; k < pv.length; k++) {
        var id = String(pv[k][pIdx.payment_id - 1]).trim();
        if (pays.indexOf(id) === -1 || String(pv[k][pIdx.status - 1]).trim().toLowerCase().replace(/^free$/, "approved") !== "approved") continue;
        pSheet.getRange(k + 2, pIdx.status).setNumberFormat("@").setValue("revoked");
        pSheet.getRange(k + 2, pIdx.decided_at).setNumberFormat("@").setValue(now);
        paymentsRevoked.push(id);
      }
    });
    var forgot = _forgetGroupGrants(ss, key, "access", scope);   // later joiners no longer get it
    return { ok: true, group: spelling || payload.group, scope: scope, removed_students: removedStudents, payments_revoked: paymentsRevoked, group_rule_removed: forgot > 0 };
  });
}
