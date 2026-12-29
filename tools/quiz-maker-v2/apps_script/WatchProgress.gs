// WatchProgress: how much of a lesson video a student has watched, reported by the player.

// ---- record_watch (a STUDENT's session, not an admin's) ---------------------------------------
// The player reports how much of the lesson video has really been watched. Keeps the highest
// value ever reported; ignores admins, locked videos, nonsense, and anything more often than
// every WATCH_THROTTLE_SECONDS per (student, lesson).
function handleRecordWatch(payload) {
  _requireStudentSession(payload);
  var lesson = _lessonPath(payload.lesson);
  var pct = typeof payload.pct === "number" ? payload.pct : parseFloat(payload.pct);
  if (!isFinite(pct)) return { ok: true, ignored: true };
  pct = Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
  var dur = parseFloat(payload.duration_s);
  dur = isFinite(dur) && dur > 0 ? Math.round(dur) : 0;

  if (_sessionState(payload) !== "student") return { ok: true, ignored: true };   // an admin previewing the page

  var key = _phoneKey(payload.student_id);
  var cache = CacheService.getScriptCache();
  var ss = _ss();
  var rec = _lookupVideo(lesson, "lesson");
  if (!rec) return { ok: true, ignored: true };                                   // no video here to watch
  // Several parts: which one is this? (No "video" = a page loaded before parts existed: part 1.) Vimeo parts are
  // never tracked, so they are left out of the total.
  var ids = (rec.parts || []).map(function (p) { return _videoIdOf(p.embed_url); }).filter(function (id) { return id.length === 11; });
  var part = "";
  if (ids.length) {
    part = payload.video ? String(payload.video) : ids[0];
    if (ids.indexOf(part) === -1) return { ok: true, ignored: true };             // the list changed since the page loaded
  }
  var tk = "wpt:" + _md5(key + "|" + lesson + (part ? "|" + part : ""));
  if (cache.get(tk) !== null) return { ok: true, ignored: true };

  if ((rec.locked || _isLessonLocked(lesson)) && !_accessState(ss, payload.student_id, lesson).active) {
    return { ok: true, ignored: true };
  }
  cache.put(tk, "1", WATCH_THROTTLE_SECONDS);

  return _withLock(function () {
    var sheet = _followupSheet(ss, "WatchProgress", WATCH_HEADERS);
    _ensureColumns(sheet, WATCH_HEADERS);
    var c = _needCols(sheet, "WatchProgress", WATCH_HEADERS);
    var now = _fmt(new Date(), TZ, true);
    var rk = "wpr:" + _md5(key + "|" + lesson);
    var row = 0;

    var hinted = parseInt(cache.get(rk) || "", 10);                               // remembered row: one cheap check, no scan
    if (hinted >= 2 && hinted <= sheet.getLastRow()) {
      var chk = sheet.getRange(hinted, 1, 1, sheet.getLastColumn()).getValues()[0];
      if (_phoneKey(chk[c.phone - 1]) === key && _canonKey(String(chk[c.lesson - 1]).trim().toLowerCase()) === lesson) row = hinted;
    }
    if (!row && sheet.getLastRow() >= 2) {
      var n = sheet.getLastRow() - 1;
      var phones = sheet.getRange(2, c.phone, n, 1).getValues(), lessons = sheet.getRange(2, c.lesson, n, 1).getValues();
      for (var i = 0; i < n; i++) {
        if (_phoneKey(phones[i][0]) === key && String(lessons[i][0]).trim().toLowerCase() === lesson) { row = i + 2; break; }
      }
    }
    if (part) {
      var seen = {}, before = null;
      if (row) {
        before = parseFloat(sheet.getRange(row, c.pct).getValues()[0][0]);
        try { seen = JSON.parse(String(sheet.getRange(row, c.parts).getValues()[0][0] || "{}")) || {}; } catch (e) { seen = {}; }
        // Watched while the lesson was still one video: that progress belongs to part 1.
        if (!Object.keys(seen).length && isFinite(before)) seen[ids[0]] = [before, parseFloat(sheet.getRange(row, c.duration_s).getValues()[0][0]) || 0];
      }
      var kept = {};
      ids.forEach(function (id) { if (Array.isArray(seen[id])) kept[id] = [Number(seen[id][0]) || 0, Number(seen[id][1]) || 0]; });
      kept[part] = [Math.max(kept[part] ? kept[part][0] : 0, pct), dur || (kept[part] ? kept[part][1] : 0)];
      var whole = _combineParts(ids, kept);
      pct = whole.pct; dur = whole.dur;
      if (row) sheet.getRange(row, c.parts).setNumberFormat("@").setValue(JSON.stringify(kept));
    }
    if (!row) {
      row = _appendByHeader(sheet, { parts: part ? JSON.stringify(kept) : "", phone: _canonicalPhone(payload.student_id) || _normalizePhone(payload.student_id), lesson: lesson,
                                     pct: pct, duration_s: dur || "", first_at: now, updated_at: now });
      cache.put(rk, String(row), 21600);
      return { ok: true, pct: pct };
    }
    cache.put(rk, String(row), 21600);
    var old = parseFloat(sheet.getRange(row, c.pct).getValues()[0][0]);
    var best = isFinite(old) && old > pct ? old : pct;
    if (!isFinite(old) || pct > old) {
      sheet.getRange(row, c.pct).setValue(pct);
      if (dur) sheet.getRange(row, c.duration_s).setValue(dur);
      sheet.getRange(row, c.updated_at).setNumberFormat("@").setValue(now);
    }
    return { ok: true, pct: best };
  });
}
