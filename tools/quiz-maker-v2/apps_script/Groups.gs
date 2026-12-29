// Groups: student groups, what a group was given (so a student who joins later gets it too), and the rule that a student is in
// one group only.

// -- Student groups: one row per (group, phone) in the table Groups ------------------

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
// Rows of the GroupGrants table for one group key ("" = every group). Each row:
// {row, key, group, kind, target, ymd}  (ymd: "yyyy-MM-dd", "" = never ends, null = unreadable).
function _groupGrantRows(key) {
  var table = db_("GroupGrants"), out = [];
  if (!table.count()) return out;
  var tz = table.timeZone();
  table.need(["group_key", "group", "kind", "target", "expires_at", "granted_at"]).rows().forEach(function (r) {
    var k = String(r.group_key || "").trim();
    if (!k || (key && k !== key)) return;
    out.push({ row: r._row, key: k, group: String(r.group || ""), kind: String(r.kind || "").trim().toLowerCase(),
               target: String(r.target || "").trim().toLowerCase(), ymd: _ymdOf(r.expires_at, tz), granted_at: String(r.granted_at || "") });
  });
  return out;
}

// The ones that still give something: an ended one, or one with an unreadable date, gives nothing.
function _liveGroupGrants(rules) {
  var today = _todayCairo();
  return rules.filter(function (r) { return r.ymd !== null && (r.ymd === "" || r.ymd >= today); });
}

// INSIDE the lock. Remember (or extend, never shorten) one group grant.
function _rememberGroupGrant(key, spelling, kind, target, explicitYmd, days) {
  var today = _todayCairo();
  var now = _fmt(new Date(), TZ, true);
  var table = db_("GroupGrants").prepare();   // a missing column is added back before the rows are read
  var found = _groupGrantRows(key).filter(function (r) { return r.kind === kind && r.target === target; })[0];
  var t = explicitYmd ? explicitYmd : (days ? _addDays(today, days) : "");
  if (found) {
    if (found.ymd === "") t = "";
    else if (found.ymd && t !== "" && found.ymd > t) t = found.ymd;
    table.update(found.row, { expires_at: t, granted_at: now });
  } else {
    table.add({ group_key: key, group: spelling, kind: kind, target: target, expires_at: t, granted_at: now });
  }
  return t;
}

// INSIDE the lock. Forget one remembered group grant (or all of a group's, when kind is "").
function _forgetGroupGrants(key, kind, target) {
  var rows = _groupGrantRows(key).filter(function (r) { return !kind || (r.kind === kind && r.target === target); })
    .map(function (r) { return r.row; });
  db_("GroupGrants").remove(rows);
  return rows.length;
}

// INSIDE the lock. Give newly-added phones everything the group currently gives.
// Returns [{kind, target, expires_at}] that were applied.
function _applyGroupGrantsTo(key, spelling, phones) {
  var live = _liveGroupGrants(_groupGrantRows(key)), quizAccess = null, access = null;
  live.forEach(function (r) {
    if (r.kind === "quiz" && !quizAccess) quizAccess = _quizAccessToWrite_();   // each table is read once for all students
    if (r.kind !== "quiz" && !access) access = _accessToWrite_();
    phones.forEach(function (phone) {
      if (r.kind === "quiz") _grantQuizIn_(quizAccess, phone, r.target, r.ymd, 0, "group:" + spelling);
      else _grantIn_(access, phone, r.target, r.ymd, 0, "group:" + spelling);
    });
  });
  return live.map(function (r) { return { kind: r.kind, target: r.target, expires_at: r.ymd }; });
}

// Every existing group's key -> the exact spelling first used for it, so every
// membership row of one group displays identically however it was typed later.
function _groupSpellings() {
  var map = {}, groups = db_("Groups");
  if (!groups.count()) return map;
  groups.need(["group"]).rows({ columns: ["group"] }).forEach(function (r) {
    var g = String(r.group || "").trim();
    var k = _groupKey(g);
    if (g && !map.hasOwnProperty(k)) map[k] = g;
  });
  return map;
}

function _nameLookup() {
  var byKey = {};
  db_("Students").objects().forEach(function (r) {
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
function _groupMembers(groupKey, who) {
  var out = [], groups = db_("Groups");
  if (!groups.count()) return out;
  groups.need(["group", "phone"]).rows({ columns: ["group", "phone"] }).forEach(function (r) {
    var g = String(r.group || "");
    if (groupKey && _groupKey(g) !== groupKey) return;
    var phone = String(r.phone || "");
    var w = who ? who(phone) : { known: null, name: "" };
    out.push({ row: r._row, group: g, phone: phone, name: w.name, known_student: w.known });
  });
  return out;
}

// Its students, each one once: a student typed twice into the sheet must not get the days twice.
function _groupStudents(groupKey) {
  var seen = {};
  return _groupMembers(groupKey).filter(function (m) { var k = _phoneKey(m.phone); if (seen[k]) return false; seen[k] = true; return true; });
}

// What a group currently gives new members. `rules`: _groupGrantRows("") when the caller asks for many groups, so the table is
// read once.
function _groupGrantsForApi(key, rules) {
  return _liveGroupGrants(rules ? rules.filter(function (r) { return r.key === key; }) : _groupGrantRows(key))
    .map(function (r) { return { kind: r.kind, target: r.target, expires_at: r.ymd, granted_at: r.granted_at }; });
}

function handleAdminListGroups(payload) {
  _requireAdminAny(payload);
  var who = _nameLookup();
  var all = _groupMembers("", who);
  var spellings = _groupSpellings();
  var byKey = {};
  all.forEach(function (m) {
    var k = _groupKey(m.group);
    if (!byKey[k]) byKey[k] = { group: spellings[k] || m.group, members: [] };
    byKey[k].members.push({ phone: m.phone, name: m.name, known_student: m.known_student });
  });
  var keys = Object.keys(byKey), rules = keys.length ? _groupGrantRows("") : [];
  var groups = keys.map(function (k) { byKey[k].grants = _groupGrantsForApi(k, rules); return byKey[k]; })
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
      var spelling = _groupSpellings()[key] || group;
      var members = _groupMembers(key);
      var who = _nameLookup();
      // one group per student. Nothing is written until the whole request is allowed (all or nothing, under this lock).
      var move = _fu2Move(payload);
      var conflicts = _fu2Conflicts(wanted, key, who, move);
      var foreign = _fu2ScopedRefusal(conflicts); if (foreign) return foreign;   // a teacher never moves a student out of a group that is not theirs
      if (conflicts.length && !move) return _fu2InOtherGroup(conflicts);
      var moved = conflicts.length ? _fu2MoveOut(conflicts, spelling, payload) : [];
      var added = [], already = [];
      wanted.forEach(function (phone) {
        var w = who(phone);
        if (members.some(function (m) { return _phonesMatch(m.phone, phone); })) {
          already.push({ phone: phone, name: w.name });
          return;
        }
        added.push({ phone: phone, name: w.name, known_student: w.known });
      });
      var now = _fmt(new Date(), TZ, true);
      db_("Groups").addAll(added.map(function (a) { return { group: spelling, phone: a.phone, name: a.name, added_at: now }; }));
      var inherited = added.length ? _applyGroupGrantsTo(key, spelling, added.map(function (a) { return a.phone; })) : [];
      var res = { ok: true, group: spelling, added: added, already: already, count: added.length, inherited: inherited };
      if (moved.length) res.moved = moved;
      return res;
    });
  }

  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);

  return _withLock(function () {
    var spelling = _groupSpellings()[key] || group;   // keep the group's existing spelling if it has one
    var existing = _groupMembers(key).filter(function (m) { return _phonesMatch(m.phone, phone); });
    var stu = _findStudentRow(_students(), phone);
    var name = stu ? String(stu.display_name == null ? "" : stu.display_name) : "";
    // one group per student (see _fu2Conflicts). A student already in THIS group is just "already"; with move:true
    // any second membership they happen to have is cleaned up too.
    var move1 = _fu2Move(payload), who1 = function () { return { known: !!stu, name: name }; };
    var conflicts1 = _fu2Conflicts([phone], key, who1, move1);
    var foreign1 = _fu2ScopedRefusal(conflicts1); if (foreign1) return foreign1;   // (see _fu2ScopedRefusal)
    if (existing.length && !move1) return { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: true };
    if (conflicts1.length && !move1) return _fu2InOtherGroup(conflicts1);
    var moved1 = conflicts1.length ? _fu2MoveOut(conflicts1, spelling, payload) : [];
    if (existing.length) return { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: true, moved: moved1 };
    db_("Groups").add({ group: spelling, phone: phone, name: name, added_at: _fmt(new Date(), TZ, true) });
    var inheritedOne = _applyGroupGrantsTo(key, spelling, [phone]);
    var res1 = { ok: true, group: spelling, phone: phone, name: name, known_student: !!stu, already: false, inherited: inheritedOne };
    if (moved1.length) res1.moved = moved1;
    return res1;
  });
}

// ---- one group per student -------------------------------------------------------------------
// A student belongs to at most one group. admin_group_add keeps its request shape; the optional field move:true means
// "if they are in a different group, take them out of it first". Without it the answer is
// {ok:false, code:"in_other_group", from, conflicts:[{phone,name,from}], error} and NOTHING is changed (a bulk request is
// all or nothing). Everything runs inside the caller's _withLock, so two concurrent requests cannot both pass the check.
function _fu2Move(payload) { return payload.move === true || String(payload.move).toLowerCase() === "true"; }

// Students in `phones` (not already in group `key`, unless move) who sit in some other group.
// -> [{phone, name, from, from_groups:[spelling], rows:[row numbers], keys:[group key]}]
// with several teachers the rule is ONE GROUP PER STUDENT PER TEACHER. A student taking
// Programming with the owner and Math with a teacher is in two groups on purpose; only groups with the SAME owner as the
// target group conflict (and only those are ever moved out of). Owner of a group = its GroupOwners row, "" for
// the owner's own groups. The target of a scoped caller (teacher / teacher-appointed assistant) is theirs: P4's gate only
// lets them add to their own group or to a free name that becomes theirs right after this handler.
function _fu2GroupOwners_() {
  var m = {};
  try {
    db_("GroupOwners").objects().forEach(function (r) {
      var k = _groupKey(r.group);
      if (k && !m.hasOwnProperty(k)) m[k] = typeof p4_idKey_ === "function" ? p4_idKey_(r.owner_id) : String(r.owner_id || "");
    });
  } catch (e) { /* unreadable: everything belongs to the owner */ }
  return m;
}
function _fu2TargetOwner_(key, owners) {
  var ctx = (typeof P4_GATE_RAN_ !== "undefined" && P4_GATE_RAN_ && typeof P4_CTX_ !== "undefined") ? P4_CTX_ : null;
  if (ctx && typeof p4_isScoped_ === "function" && p4_isScoped_(ctx) && typeof p4_principalKey_ === "function") return p4_principalKey_(ctx);
  return owners.hasOwnProperty(key) ? owners[key] : "";
}
function _fu2Conflicts(phones, key, who, includeAlreadyIn) {
  var all = _groupMembers("", null), spellings = _groupSpellings(), out = [];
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

// The permission gate only checks the TARGET group for a teacher / teacher-appointed assistant. A move takes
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

// Deletes the old membership rows, audits each move, and forgets a group's remembered grants when it ends up empty,
// exactly like admin_group_remove does. Returns [{phone, name, from}].
function _fu2MoveOut(conflicts, toSpelling, payload) {
  var rows = [], touched = {};
  conflicts.forEach(function (c) { c.rows.forEach(function (r) { rows.push(r); }); c.keys.forEach(function (k) { touched[k] = true; }); });
  db_("Groups").remove(rows);
  var left = {};
  _groupMembers("").forEach(function (m) { left[_groupKey(m.group)] = true; });
  Object.keys(touched).forEach(function (k) { if (!left[k]) _forgetGroupGrants(k, "", ""); });
  var who = payload.student_id && !payload.token ? payload.student_id : "token";
  return conflicts.map(function (c) {
    try { p2_audit(who, "group_move", c.phone, { groups: c.from_groups }, { group: toSpelling }); } catch (e) { /* audit never blocks */ }
    return { phone: c.phone, name: c.name, from: c.from };
  });
}

// Students currently in 2+ groups. Never changes data. -> [{phone, name, groups:[spelling]}]
function _fu2Duplicates() {
  var members = _groupMembers("");
  if (!members.length) return [];
  var spellings = _groupSpellings(), who = _nameLookup(), by = {}, order = [], owners = _fu2GroupOwners_();
  members.forEach(function (m) {
    var gk0 = _groupKey(m.group), ow = owners.hasOwnProperty(gk0) ? owners[gk0] : "";
    var pk = _phoneKey(m.phone); if (!pk) return;
    pk = pk + "|" + ow;   // one group per student PER TEACHER (see _fu2GroupOwners_)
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
      var members = _groupMembers(key);
      var rows = members.filter(function (m) {
        return list.some(function (p) { return _phonesMatch(m.phone, p); });
      }).map(function (m) { return m.row; });
      if (!rows.length) throw new Error("None of those students are in that group.");
      db_("Groups").remove(rows);
      if (members.length === rows.length) _forgetGroupGrants(key, "", "");   // group is gone: forget what it gave
      return { ok: true, removed: rows.length };
    });
  }

  if (_normalizePhone(payload.phone).length < 10) throw new Error("Enter the student's full phone number.");
  var phone = _canonicalPhone(payload.phone);

  return _withLock(function () {
    var members = _groupMembers(key);
    var rows = members.filter(function (m) { return _phonesMatch(m.phone, phone); }).map(function (m) { return m.row; });
    if (!rows.length) throw new Error("That student isn't in that group.");
    db_("Groups").remove(rows);
    if (members.length === rows.length) _forgetGroupGrants(key, "", "");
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
    var spelling = _groupSpellings()[key];
    var members = _groupStudents(key);
    if (!members.length) throw new Error("That group has no members yet.");
    var who = _nameLookup();
    var expiresAt = "", access = _accessToWrite_();
    var granted = members.map(function (m) {
      var g = _grantIn_(access, m.phone, scope, explicit, days, "group:" + (spelling || payload.group));
      expiresAt = g.expires_at;
      return { phone: m.phone, name: who(m.phone).name };
    });
    // Remember it, so students added to the group later get the same access.
    var groupEnds = _rememberGroupGrant(key, spelling || payload.group, "access", scope, explicit, days);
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
    var spelling = _groupSpellings()[key];
    var members = _groupMembers(key);
    if (!members.length) throw new Error("That group has no members yet.");
    var access = db_("Entitlements"), payments = db_("Payments"), removedStudents = 0, paymentsRevoked = [], gone = [], paidBy = [];   // paidBy: one list of payment ids per member
    var held = !access.count() ? [] : access.need(["phone", "scope"]).rows({ columns: ["phone", "scope", "source"] })
      .filter(function (r) { return _canonKey(String(r.scope).trim().toLowerCase()) === scope; });
    members.forEach(function (m) {
      var mine = held.filter(function (r) { return !r.taken && _phonesMatch(r.phone, m.phone); });   // taken: a member listed twice counts once
      if (!mine.length) return;
      removedStudents++;
      mine.forEach(function (r) { r.taken = true; gone.push(r._row); });
      var ids = mine.map(function (r) { return _sourcePayment(r.source); }).filter(String);
      if (ids.length) paidBy.push(ids);
    });
    // The payments behind that access are cancelled with it.
    var paid = !paidBy.length || !payments.count() ? [] : payments.need(["payment_id", "status", "decided_at"]).rows({ columns: ["payment_id", "status"] })
      .filter(function (p) { return ["approved", "free"].indexOf(String(p.status).trim().toLowerCase()) !== -1; });
    var cancel = [];
    paidBy.forEach(function (ids) {
      paid.forEach(function (p) {
        var id = String(p.payment_id).trim();
        if (ids.indexOf(id) !== -1 && cancel.indexOf(p) === -1) { cancel.push(p); paymentsRevoked.push(id); }
      });
    });
    access.remove(gone);
    var now = _fmt(new Date(), TZ, true);
    payments.updateAll(cancel.map(function (p) { return { _row: p._row, status: "revoked", decided_at: now }; }));
    var forgot = _forgetGroupGrants(key, "access", scope);   // later joiners no longer get it
    return { ok: true, group: spelling || payload.group, scope: scope, removed_students: removedStudents, payments_revoked: paymentsRevoked, group_rule_removed: forgot > 0 };
  });
}
