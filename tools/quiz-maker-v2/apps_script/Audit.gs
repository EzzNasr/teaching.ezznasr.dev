// Audit: feature switches (Script Properties), the log of staff changes, and the small helpers the router calls handlers with.

// Phase 2 core helpers (owned by Session 5). Paste into Apps Script as its own file.
// Contract: docs/contract.md. Only declarations here - nothing runs at load time.

// Feature flags are Script Properties (FF_CAMERA, FF_DEFERRED_ANSWERS, FF_GRADING,
// FF_PARENT_LOG, FF_MONTHLY). "1" or "true" means on; anything else, or missing, is off.
function p2_flag(name) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  return v === "1" || String(v).toLowerCase() === "true";
}

// Throws a marked error when the flag is off. The router turns it into
// {ok:false, error:"Feature disabled: FF_X", disabled:true}.
function p2_requireFlag(name) {
  if (!p2_flag(name)) {
    var e = new Error("Feature disabled: " + name);
    e.disabled = true;
    throw e;
  }
}

// Appends one audit row. Never throws (a logging problem must not fail the real action).
function p2_audit(who, action, target, before, after) {
  try {
    var s = function (v) { return v === undefined || v === null ? "" : (typeof v === "string" ? v : JSON.stringify(v)); };
    db_("AuditLog").add({ at: _cairoIso(new Date()), who: s(who), action: s(action), target: s(target), before: s(before), after: s(after) });
    return true;
  } catch (err) {
    return false;
  }
}

// One AuditLog row for a request that changed something (Routes.gs, audit: true). Gives the answer back unchanged and never
// throws; a failed action (ok: false) is not logged.
function auditAnswer_(action, payload, resp) {
  try {
    if (resp && resp.ok !== false) {
      var p = payload || {};
      var target = p.phone || p.student || p.group || p.lesson || p.scope || "";
      var detail = { scope: p.scope || p.lesson || p.slot || "", group: p.group || "", never: p.never === true, expires: p.expires_at || p.expires || "", locked: p.locked };
      p2_audit(p.student_id && !p.token ? p.student_id : "token", action, target, "", detail);
    }
  } catch (e) { /* logging must never fail the action */ }
  return resp;
}
