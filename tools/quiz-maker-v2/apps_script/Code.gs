// Code: the two doors of the web app. doGet is the health check; doPost receives every request from the site, the desktop
// Quiz Maker, Telegram and the phones, checks who is asking, and hands it to the function listed in Routes.gs.
//
// First-time setup: docs/runbooks/backend-setup.md. Publishing a change: scripts/deploy_backend.js.
// What each part does: docs/ARCHITECTURE.md.

/** version: written by scripts/deploy_backend.js at deploy time (Version.gs); null when the code was pasted by hand. */
function doGet() {
  return _json({ ok: true, message: "Drive bridge is running. POST an action to use it.",
    version: (typeof APP_VERSION !== "undefined") ? APP_VERSION : null });
}

function doPost(e) {
  var payload;
  try {
    payload = JSON.parse(e.postData.contents);
  } catch (err) {
    return _json({ ok: false, error: "Invalid JSON body." });
  }
  // A session is always text. Anything else is refused here, before any function compares it with the saved one.
  if (payload && payload.session_token != null && typeof payload.session_token !== "string") return _json({ ok: false, error: "Missing session." });

  // Read once per request, then remembered until it ends.
  _lessonTagsCache = null;
  _packagesCache = null;
  _subCardsCache = null;

  // The attendance system and the Telegram bots have their own doors and their own checks.
  var attendance = att_route_(e, payload);
  if (attendance) return attendance;
  if (payload && payload.update_id !== undefined) return handleTelegramUpdate(e, payload);

  try {
    var gate = p4_gate(payload);
    if (gate.deny) return _json(gate.deny);
    return _json(answerRequest_(payload));
  } catch (err) {
    var out = { ok: false, error: String(err.message || err) };
    if (err && err.retryable) out.retryable = true;   // the lock was busy: the browser may send the same record again
    if (err && err.disabled) out.disabled = true;     // the feature is switched off (p2_requireFlag)
    return _json(out);
  }
}
