/* My lessons page: files on the lesson's pages, drawing the page and starting it. */
(function (Lessons) {
  "use strict";

  var MOCK = Lessons.MOCK, MAX_FILE_MB = Lessons.MAX_FILE_MB, root = Lessons.root, S = Lessons.S, tr = Lessons.tr,
      el = Lessons.el, clear = Lessons.clear, data = Lessons.data, say = Lessons.say, api = Lessons.api,
      loadTitles = Lessons.loadTitles, overview = Lessons.overview, lessonPage = Lessons.lessonPage;

  Lessons.filesCard = filesCard;

  // files: one box per page of the lesson (lesson, quiz, assignment); each file's section says where it shows
  var SECTIONS = [["lesson", "صفحة الدرس", "تحت فيديو الدرس"], ["quiz", "صفحة الكويز", "تحت أسئلة الكويز"], ["assignment", "صفحة الواجب", "تحت الواجب"]];
  function filesCard(key, parts) {
    var sections = SECTIONS.filter(function (sec) { return sec[0] === "lesson" || !parts || parts[sec[0]]; });
    var card = el("section", { class: "l-card", id: "ml-files" }, [el("h2", { text: "الملفات" }),
      el("p", { class: "sub", text: tr("ملفات PDF أو صور أو Word أو PowerPoint (لحد {0} ميجا) لكل صفحة من صفحات الدرس. بتظهر للطلاب على طول.", [MAX_FILE_MB]) })]);
    var items = [], owners = [], boxes = {};
    var loading = el("p", { class: "l-state", text: "بنجيب الملفات…" });
    card.appendChild(loading);

    function saveList(next) {
      return api({ action: "admin_set_attachments", lesson: key, items: next }).then(function (r) { items = r.items || next; drawAll(); });
    }
    function readB64(file) {
      return new Promise(function (ok, bad) {
        function viaBuf() {   // no FileReader (iOS Lockdown Mode)
          file.arrayBuffer().then(function (b) {
            var u = new Uint8Array(b), s = "", i;
            for (i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
            ok(btoa(s));
          }, function () { bad(new Error(tr("ما قدرناش نقرا الملف."))); });
        }
        if (typeof FileReader === "undefined") { viaBuf(); return; }
        var r = new FileReader();
        r.onload = function () { ok(String(r.result).replace(/^data:[^,]*,/, "")); };
        r.onerror = function () { bad(new Error(tr("ما قدرناش نقرا الملف."))); };
        r.readAsDataURL(file);
      });
    }
    function sectionBox(sec) {
      var id = sec[0];
      var list = el("div", { class: "ml-flist", id: "ml-flist-" + id });
      var msg = el("span", { class: "l-msg", role: "status", id: "ml-files-msg-" + id });
      var fileIn = el("input", { type: "file", id: "ml-file-" + id, accept: ".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt", "aria-label": tr("اختار ملف") + " · " + tr(sec[1]) });
      var titleIn = el("input", { type: "text", dir: "auto", id: "ml-file-title-" + id, placeholder: tr("اسم الملف زي ما الطلاب هيشوفوه"), "aria-label": tr("اسم الملف") + " · " + tr(sec[1]) });
      var up = el("button", { class: "l-btn", type: "button", id: "ml-upload-" + id, text: "ارفع" });
      up.addEventListener("click", function () {
        var file = fileIn.files && fileIn.files[0];
        if (!file) { say(msg, tr("اختار ملف الأول."), "err"); return; }
        if (file.size > MAX_FILE_MB * 1048576) { say(msg, tr("الملف أكبر من {0} ميجا.", [MAX_FILE_MB]), "err"); return; }
        var title = titleIn.value.trim() || file.name.replace(/\.[^.]+$/, "");
        var type = (/\.([a-z0-9]{1,10})$/i.exec(file.name) || [, ""])[1].toLowerCase();
        up.disabled = true; say(msg, tr("بنرفع «{0}»…", [title]));
        readB64(file).then(function (b64) {
          return api({ action: "upload_attachment", subject: key.split("/")[0], lesson: key, filename: file.name, mime_type: file.type || "application/octet-stream", data_base64: b64 });
        }).then(function (r) {
          return saveList(items.concat([{ title: title, drive_file_id: r.file_id, type: type, section: id }]));
        }).then(function () {
          fileIn.value = ""; titleIn.value = ""; say(msg, tr("اترفع «{0}».", [title]), "ok");
        }, function (e) { say(msg, e.message, "err"); }).then(function () { up.disabled = false; });
      });
      boxes[id] = { list: list, msg: msg };
      return el("div", { class: "l-sec", id: "ml-sec-" + id }, [el("h3", { text: sec[1] }), el("p", { class: "l-msg", text: tr(sec[2]) }), list,
        el("div", { class: "l-file-new" }, [fileIn, titleIn, up]), el("div", {}, [msg])]);
    }
    function drawAll() {
      sections.forEach(function (sec) {
        var id = sec[0], list = clear(boxes[id].list), msg = boxes[id].msg;
        var mineOwn = owners.filter(function (it) { return (it.section || "lesson") === id; });
        var mine = items.map(function (it, i) { return [it, i]; }).filter(function (p) { return (p[0].section || "lesson") === id; });
        if (!mineOwn.length && !mine.length) list.appendChild(el("p", { class: "l-state", text: "لسه مفيش ملفات." }));
        mineOwn.forEach(function (it) {
          list.appendChild(el("div", { class: "l-file" }, [el("span", { class: "t", dir: "auto" }, [data(it.title || "Untitled")]), el("span", { class: "l-chip", text: tr("من صاحب الموقع") })]));
        });
        mine.forEach(function (p) {
          var it = p[0], i = p[1];
          var del = el("button", { class: "l-btn danger small", type: "button", text: "امسح" });
          del.addEventListener("click", function () {
            if (!window.confirm(tr("تمسح «{0}»؟", [it.title]))) return;
            del.disabled = true; say(msg, tr("بنمسح…"));
            var next = items.filter(function (_x, j) { return j !== i; });
            saveList(next).then(function () { return api({ action: "delete_attachment", file_id: it.drive_file_id }).catch(function () { /* already gone */ }); })
              .then(function () { say(msg, tr("اتمسح."), "ok"); }, function (e) { del.disabled = false; say(msg, e.message, "err"); });
          });
          list.appendChild(el("div", { class: "l-file" }, [el("span", { class: "t", dir: "auto" }, [data(it.title || "Untitled")]), el("span", { class: "l-chip", text: String(it.type || "").toUpperCase() || "FILE" }), del]));
        });
      });
    }
    var fromRepo = MOCK ? Promise.resolve([]) : fetch("/" + key + "/attachments.json", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (j) { return Array.isArray(j) ? j : []; }, function () { return []; });
    Promise.all([api({ action: "get_attachments", lesson: key }), fromRepo]).then(function (r) {
      items = r[0].items || []; owners = r[1];
      loading.remove();
      sections.forEach(function (sec) { card.appendChild(sectionBox(sec)); });
      drawAll();
    }, function (e) { loading.className = "l-state err"; loading.textContent = e.message; });
    return card;
  }

  function render() {
    if (!S.session) return;
    var m = /^#\/lesson\/(.+)$/.exec(location.hash || "");
    var nodes = m ? lessonPage(decodeURIComponent(m[1])) : overview();
    clear(root); nodes.forEach(function (n) { root.appendChild(n); });
    window.scrollTo(0, 0);
  }

  // ---------- boot ----------
  function start(session, scope) {
    S.session = session; S.scope = scope;
    clear(root).appendChild(el("p", { class: "l-state", text: "بنجيب دروسك…" }));
    Promise.all([api({ action: "admin_list_videos" }), loadTitles()]).then(function (r) { S.videos = r[0].videos || []; render(); },
      function (e) { clear(root).appendChild(el("p", { class: "l-state err", text: e.message })); });
  }
  window.addEventListener("hashchange", render);
  if (window.I18n && window.I18n.onChange) window.I18n.onChange(render);
  function loadScript(src) { return new Promise(function (ok, bad) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { bad(new Error(tr("ما قدرناش نحمّل {0}", [src]))); }; document.head.appendChild(s); }); }
  function boot() {
    if (MOCK) { var g = document.getElementById("authgate"); if (g) g.remove(); start({ student_name: "Science Teacher" }, ["science"]); return; }
    loadScript("/assets/auth.js").then(function () {
      window.AuthEngine.mount("#authgate", function (session) {
        var gate = document.getElementById("authgate"); if (gate) gate.remove();
        if (!session.session_token) { clear(root).appendChild(el("div", { class: "l-state err", text: "تسجيل الدخول المحفوظ ناقصه رمز الجلسة. اخرج وادخل تاني." })); return; }
        window.StaffGuard.require(null, session).then(function (role) {
          if (!role) return;
          var st = window.StaffGuard.STATE || {};
          start(session, role === "admin" ? ["*"] : (st.scope || []));
        });
      });
    }, function (e) { clear(root).appendChild(el("div", { class: "l-state err", text: e.message })); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})(window.MyLessonsPage = window.MyLessonsPage || {});
