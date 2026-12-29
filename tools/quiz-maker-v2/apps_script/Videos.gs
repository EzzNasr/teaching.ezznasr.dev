// Videos: lesson videos, one or several parts per lesson. A locked video's link is only sent to a student with access.

// -- Videos: locked / unlocked lesson videos ---------------------------------
// One row per (lesson, slot). See the "Video lock" note at the top of this file.
// Reads (get_video) never create or edit anything; the tab and its columns are
// only ever created inside admin_set_video's lock.

var VIDEO_SLOTS = { lesson: 1, quiz: 1, assignment: 1 };
var VIDEO_HEADERS = ["lesson", "slot", "embed_url", "locked", "updated_at", "title"];
var VIDEO_CACHE_SECONDS = 60;

// ---- a lesson in several parts ----------------------------------------------------------------
// Part 1 is the ordinary "lesson" row; parts 2..12 are rows with slot "lesson-2".."lesson-20", written only by
// admin_set_video_parts. The parts share one lock and the lesson's one access: every reader gets them folded
// into the lesson's single row as parts:[{title, embed_url}], never as separate slots.
var VIDEO_MAX_PARTS = 20;
function _videoPartNo(slot) {          // "lesson" -> 1, "lesson-3" -> 3, anything else -> 0
  var s = String(slot == null ? "" : slot).trim().toLowerCase();
  if (s === "lesson") return 1;
  var m = /^lesson-(\d{1,2})$/.exec(s);
  return m && Number(m[1]) >= 2 && Number(m[1]) <= VIDEO_MAX_PARTS ? Number(m[1]) : 0;
}

// The Videos rows as the API shows them: part rows are folded into their lesson's "lesson" row.
function _videoRowsForApi(sheet) {
  var rows = sheet && sheet.getLastRow() >= 2 ? _sheetValuesAsObjects(sheet) : [];
  var out = [], byLesson = {};
  rows.forEach(function (r) {
    var v = { lesson: String(r.lesson || ""), slot: String(r.slot || ""), embed_url: String(r.embed_url || ""),
              locked: _isLockedCell(r.locked), updated_at: String(r.updated_at || "") };
    var n = _videoPartNo(v.slot);
    if (!n) { out.push(v); return; }
    var k = _canonKey(v.lesson.trim().toLowerCase());
    if (!byLesson[k]) { byLesson[k] = []; out.push(byLesson[k]); }
    byLesson[k].push({ n: n, title: String(r.title == null ? "" : r.title), row: v });
  });
  return out.map(function (x) {
    if (!Array.isArray(x)) return x;
    x.sort(function (a, b) { return a.n - b.n; });
    var first = x[0].row, seen = {};
    var parts = x.filter(function (p) { if (seen[p.n] || !p.row.embed_url.trim()) return false; seen[p.n] = true; return true; });
    first.slot = "lesson";
    if (parts.length > 1) {
      first.embed_url = parts[0].row.embed_url;
      first.locked = parts.some(function (p) { return p.row.locked; });
      first.parts = parts.map(function (p) { return { title: p.title, embed_url: p.row.embed_url }; });
    }
    return first;
  });
}

// Same-origin key for a slot: "Programming/Other/Functions/" -> "programming/other/functions".
function _lessonPath(raw) {
  var l = String(raw == null ? "" : raw).trim().toLowerCase()
    .replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "");
  if (!/^[a-z0-9][a-z0-9._\/-]{0,199}$/.test(l) || l.indexOf("..") !== -1) throw new Error("Missing or invalid lesson.");
  return _canonKey(l);
}

function _videoKey(lesson, slot) {
  var l = _lessonPath(lesson);
  var s = String(slot == null ? "" : slot).trim().toLowerCase();
  if (!VIDEO_SLOTS.hasOwnProperty(s)) throw new Error('Slot must be "lesson", "quiz" or "assignment".');
  return { lesson: l, slot: s };
}

// Whatever the teacher pastes -> a clean embed URL, or "" for blank (= clear the
// slot). Only YouTube and Vimeo player URLs are accepted, so nothing else can
// ever be put in front of students. Mirrors normalize_video_url() in common.py.
function _normalizeEmbedUrl(raw) {
  var url = String(raw == null ? "" : raw).trim();
  if (!url) return "";
  if (/^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{11}(?:\?[A-Za-z0-9_=&%.-]*)?$/.test(url)) return url;
  if (/^https:\/\/player\.vimeo\.com\/video\/\d+(?:\?[A-Za-z0-9_=&%.-]*)?$/.test(url)) return url;
  if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(url)) {
    var m = /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(url) ||
            /youtube\.com\/(?:shorts|live)\/([A-Za-z0-9_-]{11})/.exec(url) ||
            /[?&]v=([A-Za-z0-9_-]{11})/.exec(url);
    if (m) return "https://www.youtube.com/embed/" + m[1];
  }
  throw new Error("That doesn't look like a YouTube or Vimeo video link.");
}

// FAILS CLOSED: only an explicit FALSE (a real boolean or the text) opens a video.
function _isLockedCell(v) {
  return !(v === false || String(v).trim().toUpperCase() === "FALSE");
}

function _videoCacheKey(lesson, slot) {
  return "vid:" + _md5(lesson + "|" + slot);
}

// Header name -> column, or a readable error if a needed header is gone. Never
// guesses a column: a damaged tab means "no access", not a write/read in the wrong place.
function _needCols(sheet, tab, names) {
  var idx = _headerIndex(sheet);
  names.forEach(function (n) {
    if (!idx[n]) throw new Error('The ' + tab + ' sheet is missing the "' + n + '" column (renamed or deleted?).');
  });
  return idx;
}

function _videoCols(sheet) {
  return _needCols(sheet, "Videos", ["lesson", "slot", "embed_url", "locked"]);
}

function _findVideoRow(sheet, lesson, slot) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var c = _videoCols(sheet);
  var values = sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    if (_canonKey(String(values[i][c.lesson - 1]).trim().toLowerCase()) === lesson &&
        String(values[i][c.slot - 1]).trim().toLowerCase() === slot) {
      return { row: i + 2, cols: c, embed_url: String(values[i][c.embed_url - 1]).trim(),
               locked: _isLockedCell(values[i][c.locked - 1]) };
    }
  }
  return null;
}

// A lesson's part rows (the "lesson" row included), in part order. The first row wins if a slot is there twice.
function _videoPartRows(sheet, lesson) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var c = _videoCols(sheet), out = [], seen = {};
  sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues().forEach(function (r, i) {
    if (_canonKey(String(r[c.lesson - 1]).trim().toLowerCase()) !== lesson) return;
    var n = _videoPartNo(r[c.slot - 1]);
    if (!n || seen[n]) return;
    seen[n] = true;
    out.push({ n: n, row: i + 2, embed_url: String(r[c.embed_url - 1]).trim(), locked: _isLockedCell(r[c.locked - 1]),
               title: c.title ? String(r[c.title - 1] == null ? "" : r[c.title - 1]) : "" });
  });
  return out.sort(function (a, b) { return a.n - b.n; });
}

// {embed_url, locked, parts?} or null. Cached briefly so a class opening the same lesson
// at once costs one sheet read, not one per student.
function _lookupVideo(lesson, slot) {
  var cache = CacheService.getScriptCache();
  var ck = _videoCacheKey(lesson, slot);
  var hit = cache.get(ck);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* fall through and re-read */ } }
  var sheet = _ss().getSheetByName("Videos");
  var rec = null;
  if (sheet && slot === "lesson") {
    var parts = _videoPartRows(sheet, lesson).filter(function (p) { return p.embed_url; });
    if (parts.length) {
      rec = { embed_url: parts[0].embed_url, locked: parts.some(function (p) { return p.locked; }) };
      if (parts.length > 1) rec.parts = parts.map(function (p) { return { title: p.title, embed_url: p.embed_url }; });
    }
  } else {
    var found = sheet ? _findVideoRow(sheet, lesson, slot) : null;
    rec = found && found.embed_url ? { embed_url: found.embed_url, locked: found.locked } : null;
  }
  cache.put(ck, JSON.stringify(rec), VIDEO_CACHE_SECONDS);
  return rec;
}

// "none" (not signed in), "stale" (a real account, but this token was replaced — the
// account was signed in somewhere else, or its password was reset), "student" or
// "admin". Never throws for a bad session — get_video is public, so a bad session
// just means "not signed in". Every caller treats "stale" like "none".
function _sessionState(payload) {
  if (!payload.student_id || !payload.session_token) return "none";
  var values = _students().getDataRange().getValues();
  var c = _studentCols(values[0]);
  var target = _normalizePhone(payload.student_id);
  for (var i = 1; i < values.length; i++) {
    if (_phonesMatch(values[i][c.phone - 1], target)) {
      if (String(values[i][c.session_token - 1]) !== String(payload.session_token)) return "stale";
      return (c.is_admin && _isTruthyFlag(values[i][c.is_admin - 1])) ? "admin" : "student";
    }
  }
  return "none";
}

// The desktop app authenticates with ADMIN_TOKEN ("token"); the web dashboards
// with an admin session. Either one is enough.
// Phase 3: the assistant role is decided inside _requireAdminSession (allow-list by payload.action), so
// this function needs no change; the token path never consults roles.
function _requireAdminAny(payload) {
  if (payload.token) { _requireAdmin(payload); return; }
  _requireAdminSession(payload);
}

// Public. The URL is only in the answer when the viewer may actually watch.
// found:false means "nothing here, don't show a box at all" — the only case for
// that now is an unlocked lesson with no video row. Everything else that's
// locked (a locked video row, OR a lesson-wide lock even with no video row yet)
// answers found:true so the page shows a lock box; no_video:true marks the case
// where there's genuinely no video behind it, so the page can soften the
// wording instead of implying a video is waiting once they get access.
function handleGetVideo(payload) {
  // Several parts: whoever may watch gets every part's URL; everyone else only the titles (a table of contents).
  function withParts(out, open) {
    if (rec && rec.parts) out.parts = rec.parts.map(function (p) { return open ? { title: p.title, embed_url: p.embed_url } : { title: p.title }; });
    return out;
  }
  var key = _videoKey(payload.lesson, payload.slot);
  var rec = _lookupVideo(key.lesson, key.slot);
  var locked = (rec && rec.locked) || _isLessonLocked(key.lesson);
  if (!rec && !locked) return { ok: true, found: false };
  if (!locked) return withParts({ ok: true, found: true, locked: false, embed_url: rec.embed_url }, true);

  var who = _sessionState(payload);
  if (who === "admin") {
    if (rec) return withParts({ ok: true, found: true, locked: true, embed_url: rec.embed_url }, true);
    return { ok: true, found: false };   // admin already knows it's locked, from the dashboard
  }
  var info = _payInfo();
  if (who === "student") {
    var ss = _ss();
    var acc = _accessState(ss, payload.student_id, key.lesson);
    if (acc.active) {
      if (rec) return withParts({ ok: true, found: true, locked: true, embed_url: rec.embed_url }, true);
      return { ok: true, found: true, locked: true, no_video: true };
    }
    var out = { ok: true, found: true, locked: true, need: "payment" };
    if (!rec) out.no_video = true;
    var req = _latestRequest(ss, payload.student_id, key.lesson);
    if (req) out.request = req;                    // "pending" (waiting for you) or "rejected"
    if (acc.expired) out.expired = acc.expired;    // their access ended on this date
    if (info) out.pay_info = info;
    return withParts(out, false);
  }
  var login = { ok: true, found: true, locked: true, need: "login" };
  if (who === "stale") login.session_replaced = true;   // the page says "signed in on another device"
  if (!rec) login.no_video = true;
  if (info) login.pay_info = info;
  return withParts(login, false);
}

// The public "how to pay" text shown in the lock box (Script Property PAY_INSTRUCTIONS).
function _payInfo() {
  return _payInfoProp("PAY_INSTRUCTIONS");
}

// Same, for any property. Subscriptions use their own texts (PAY_INSTRUCTIONS_CHAPTER /
// PAY_INSTRUCTIONS_TERM) so a chapter or term never shows the per-lesson price; unset = "".
function _payInfoProp(name) {
  return String(_props().getProperty(name) || "").trim().slice(0, 1000);
}

// video_url: a link (adds/replaces), "" (clears the slot), or leave it out.
// locked:    true / false, or leave it out (a NEW slot then starts locked).
function handleAdminSetVideo(payload) {
  _requireAdminAny(payload);
  var key = _videoKey(payload.lesson, payload.slot);
  var hasUrl = payload.video_url !== undefined && payload.video_url !== null;
  var hasLocked = payload.locked !== undefined && payload.locked !== null;
  if (!hasUrl && !hasLocked) throw new Error("Nothing to change — send video_url and/or locked.");
  var embed = hasUrl ? _normalizeEmbedUrl(payload.video_url) : null;   // "" = clear
  var wantLocked = hasLocked ? _isLockedCell(payload.locked) : null;

  var result = _withLock(function () {
    var ss = _ss();
    var sheet = ss.getSheetByName("Videos");
    var found = sheet ? _findVideoRow(sheet, key.lesson, key.slot) : null;
    var now = _fmt(new Date(), TZ, true);
    var more = sheet && key.slot === "lesson" ? _videoPartRows(sheet, key.lesson).filter(function (p) { return p.n > 1; }) : [];

    if (embed === "") {                                   // clear the slot
      if (more.length) throw new Error("This lesson's video has several parts. Edit its list of parts instead of clearing it.");
      if (found) sheet.deleteRows(found.row, 1);
      return { ok: true, lesson: key.lesson, slot: key.slot, cleared: !!found };
    }
    if (found) {                                          // update in place
      var c = found.cols;
      if (hasUrl) sheet.getRange(found.row, c.embed_url).setNumberFormat("@").setValue(embed);
      if (hasLocked) sheet.getRange(found.row, c.locked).setValue(wantLocked);
      if (hasLocked) more.forEach(function (p) { sheet.getRange(p.row, c.locked).setValue(wantLocked); });   // one lock for all parts
      if (c.updated_at) sheet.getRange(found.row, c.updated_at).setNumberFormat("@").setValue(now);
      return { ok: true, lesson: key.lesson, slot: key.slot,
               embed_url: hasUrl ? embed : found.embed_url, locked: hasLocked ? wantLocked : found.locked };
    }
    if (!hasUrl) throw new Error("No video is set for this slot yet — send video_url first.");
    sheet = _sheetByName(ss, "Videos", VIDEO_HEADERS);    // created only here, inside the lock
    _ensureColumns(sheet, VIDEO_HEADERS);
    var locked = hasLocked ? wantLocked : true;           // new videos start locked
    _appendByHeader(sheet, { lesson: key.lesson, slot: key.slot, embed_url: embed, locked: locked, updated_at: now });
    return { ok: true, lesson: key.lesson, slot: key.slot, embed_url: embed, locked: locked };
  });
  CacheService.getScriptCache().remove(_videoCacheKey(key.lesson, key.slot));
  return result;
}

// parts: [{video_url, title?}, ...] = the lesson's WHOLE list of parts, in order (1 to VIDEO_MAX_PARTS). Adding,
// renaming, reordering and removing a part are all "send the new list". One part = an ordinary lesson video.
// The lock is kept (locked if any part was); a lesson that had no video starts locked, like admin_set_video.
function handleAdminSetVideoParts(payload) {
  _requireAdminAny(payload);
  var lesson = _videoKey(payload.lesson, "lesson").lesson;
  var list = payload.parts;
  if (!Array.isArray(list) || !list.length) throw new Error("Send at least one part.");
  if (list.length > VIDEO_MAX_PARTS) throw new Error("A lesson can have at most " + VIDEO_MAX_PARTS + " parts.");
  var seen = {};
  var parts = list.map(function (p, i) {
    var url = _normalizeEmbedUrl(p && p.video_url);
    if (!url) throw new Error("Part " + (i + 1) + " has no video link.");
    var id = _videoIdOf(url);
    if (seen[id]) throw new Error("Part " + (i + 1) + " is the same video as part " + seen[id] + ".");
    seen[id] = i + 1;
    return { embed_url: url, title: String(p.title == null ? "" : p.title).replace(/\s+/g, " ").trim().slice(0, 80) };
  });

  var result = _withLock(function () {
    var ss = _ss();
    var sheet = _sheetByName(ss, "Videos", VIDEO_HEADERS);
    _ensureColumns(sheet, VIDEO_HEADERS);
    var c = _needCols(sheet, "Videos", VIDEO_HEADERS);
    var have = _videoPartRows(sheet, lesson), rowOf = {};
    have.forEach(function (p) { rowOf[p.n] = p.row; });
    var locked = have.length ? have.some(function (p) { return p.locked; }) : true;
    var now = _fmt(new Date(), TZ, true);
    parts.forEach(function (p, i) {
      var n = i + 1, slot = n === 1 ? "lesson" : "lesson-" + n;
      if (!rowOf[n]) {
        _appendByHeader(sheet, { lesson: lesson, slot: slot, embed_url: p.embed_url, locked: locked, updated_at: now });
        rowOf[n] = sheet.getLastRow();
      } else {
        sheet.getRange(rowOf[n], c.embed_url).setNumberFormat("@").setValue(p.embed_url);
        sheet.getRange(rowOf[n], c.locked).setValue(locked);
        sheet.getRange(rowOf[n], c.updated_at).setNumberFormat("@").setValue(now);
      }
      sheet.getRange(rowOf[n], c.title).setNumberFormat("@").setValue(p.title);   // text, so a title starting with "=" is never a formula
    });
    have.filter(function (p) { return p.n > parts.length; }).map(function (p) { return p.row; })
      .sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRows(r, 1); });
    return { ok: true, lesson: lesson, locked: locked, parts: parts };
  });
  CacheService.getScriptCache().remove(_videoCacheKey(lesson, "lesson"));
  return result;
}

// What identifies a video: YouTube's 11-character id, or the embed URL itself (Vimeo).
function _videoIdOf(embed) {
  var m = /youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/.exec(String(embed || ""));
  return m ? m[1] : String(embed || "").split("?")[0];
}

function handleAdminListVideos(payload) {
  _requireAdminAny(payload);
  return { ok: true, videos: _videoRowsForApi(_ss().getSheetByName("Videos")) };
}
