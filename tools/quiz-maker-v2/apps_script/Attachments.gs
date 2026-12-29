// Attachments: the files a teacher adds to a lesson. Upload to Drive, delete, and the list a lesson page shows.

function handleUploadAttachment(payload) {
  _requireAdminAny(payload);
  if (!payload.data_base64 || !payload.filename) {
    throw new Error("Missing file data.");
  }
  var folder = _folder("ATTACHMENTS_FOLDER_ID");
  var bytes = Utilities.base64Decode(payload.data_base64);
  var blob = Utilities.newBlob(bytes, payload.mime_type || "application/octet-stream", payload.filename);
  var stamped = _safeName(payload.subject) + "--" + _safeName(payload.lesson) + "--" + Utilities.getUuid().slice(0, 8) + "--" + payload.filename;
  blob.setName(stamped);
  var file = folder.createFile(blob);

  // The site links straight to drive.google.com URLs for preview/open/
  // download, so the file needs to be link-viewable.
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return { ok: true, file_id: file.getId() };
}

function handleDeleteAttachment(payload) {
  _requireAdminAny(payload);
  if (!payload.file_id) throw new Error("Missing file_id.");
  // P4-S1 (plan 0.2): the admin token alone must not be able to trash any Drive file it is handed. The file
  // must sit inside the attachments folder (ATTACHMENTS_FOLDER_ID, the folder handleUploadAttachment
  // writes to), checked up the parent chain. Anything else, or anything that cannot be resolved,
  // is refused and nothing is trashed (fails closed).
  var rootId = _props().getProperty("ATTACHMENTS_FOLDER_ID");
  var file = null, inside = false;
  try {
    if (rootId) {
      file = DriveApp.getFileById(payload.file_id);
      var level = [], seenIds = {}, it = file.getParents();
      while (it.hasNext()) level.push(it.next());
      for (var depth = 0; depth < 8 && level.length && !inside; depth++) {
        var up = [];
        for (var k = 0; k < level.length && !inside; k++) {
          var fid = level[k].getId();
          if (fid === rootId) { inside = true; break; }
          if (seenIds[fid]) continue;
          seenIds[fid] = true;
          var ps = level[k].getParents();
          while (ps.hasNext()) up.push(ps.next());
        }
        level = up;
      }
    }
  } catch (e) { inside = false; }
  if (!inside) throw new Error("Not authorized.");
  file.setTrashed(true);
  return { ok: true };
}

// ---- A lesson's file list on the server -------------------------------------------------------
// One row per lesson in the "Attachments" tab: items_json = [{title, drive_file_id, type, section}], the shape of a
// lesson's attachments.json plus section = the page that shows the file: "lesson" (default), "quiz" or "assignment". The teacher's browser page (dashboard/my-lessons.html) uploads a file
// (upload_attachment) and saves the new list here; the lesson page (assets/attachments.js) shows the
// attachments.json entries first, then these. get_attachments is public: titles and Drive ids are what the page shows
// anyway (the files are "anyone with the link").
var ATTACH_LIST_MAX = 40;
var ATTACH_SECTIONS = ["lesson", "quiz", "assignment"];
function _attachListCacheKey(lesson) { return "atl:" + _md5(lesson); }

function _findAttachListRow(table, lesson) {
  if (!table.count()) return null;
  return table.need(["lesson", "items_json"]).rows().filter(function (r) {
    return _canonKey(String(r.lesson).trim().toLowerCase()) === lesson;
  })[0] || null;
}

function _attachListOf(lesson) {
  var found = _findAttachListRow(db_("Attachments"), lesson);
  if (!found || !found.items_json) return [];
  try { var v = JSON.parse(String(found.items_json)); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

// The Quiz Maker's attachments.json shape, checked item by item. Throws on anything else.
function _cleanAttachItems(items) {
  if (!Array.isArray(items)) throw new Error("items must be a list.");
  if (items.length > ATTACH_LIST_MAX) throw new Error("At most " + ATTACH_LIST_MAX + " files per lesson.");
  return items.map(function (it) {
    var title = it && typeof it.title === "string" ? it.title.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) : "";
    var id = it && typeof it.drive_file_id === "string" ? it.drive_file_id.trim() : "";
    var type = it && typeof it.type === "string" ? it.type.trim().toLowerCase() : "";
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) throw new Error("A file has an invalid Drive id.");
    if (!/^[a-z0-9]{0,10}$/.test(type)) throw new Error("A file has an invalid type.");
    var section = it && it.section != null && it.section !== "" ? String(it.section) : "lesson";   // which page shows it
    if (ATTACH_SECTIONS.indexOf(section) === -1) throw new Error("A file has an invalid section.");
    return { title: title || "Untitled", drive_file_id: id, type: type, section: section };
  });
}

function handleGetAttachments(payload) {
  var lesson = _lessonPath(payload.lesson);
  var cache = CacheService.getScriptCache(), key = _attachListCacheKey(lesson), hit = cache.get(key);
  if (hit) { try { return { ok: true, lesson: lesson, items: JSON.parse(hit) }; } catch (e) { /* read again */ } }
  var items = _attachListOf(lesson);
  try { cache.put(key, JSON.stringify(items), 30); } catch (e) { /* too big for the cache: fine */ }
  return { ok: true, lesson: lesson, items: items };
}

// Replace a lesson's list. A teacher (or his assistant) may only add files that sit in the attachments folder and were
// uploaded for one of his subjects (the same test delete_attachment uses); files already on the list may stay.
function handleAdminSetAttachments(payload) {
  _requireAdminAny(payload);
  var lesson = _lessonPath(payload.lesson);
  var items = _cleanAttachItems(payload.items);
  var ctx = (typeof P4_GATE_RAN_ !== "undefined" && P4_GATE_RAN_ && P4_CTX_) ? P4_CTX_ : null;
  if (ctx && typeof p4_isScoped_ === "function" && p4_isScoped_(ctx)) {
    var had = {};
    _attachListOf(lesson).forEach(function (it) { if (it && it.drive_file_id) had[it.drive_file_id] = true; });
    items.forEach(function (it) {
      if (had[it.drive_file_id]) return;
      var res = p4_resolveAttachment_({ file_id: it.drive_file_id });
      if (!res || !res.lessons.every(function (l) { return p4_teacherCovers(ctx, l); })) throw new Error("Not authorized.");
    });
  }
  var json = JSON.stringify(items);
  var by = String(payload.student_id || (payload.token ? "token" : "")).slice(0, 40);
  var result = _withLock(function () {
    var table = db_("Attachments").prepare(), found = _findAttachListRow(table, lesson), now = _fmt(new Date(), TZ, true);
    if (found) table.update(found._row, { items_json: json, updated_at: now, updated_by: by });
    else table.add({ lesson: lesson, items_json: json, updated_at: now, updated_by: by });
    return { ok: true, lesson: lesson, items: items };
  });
  CacheService.getScriptCache().remove(_attachListCacheKey(lesson));
  return result;
}
