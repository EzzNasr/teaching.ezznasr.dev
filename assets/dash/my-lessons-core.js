/* My lessons page (teachers): page state, building elements, lesson names and calling the server (or the ?mock=1 pretend one). */
(function (Lessons) {
  "use strict";

  Lessons.el = el; Lessons.clear = clear; Lessons.data = data; Lessons.say = say; Lessons.courseOf = courseOf;
  Lessons.courseName = courseName; Lessons.lessonName = lessonName; Lessons.api = api;
  Lessons.loadTitles = loadTitles; Lessons.myLessons = myLessons; Lessons.videoOf = videoOf;

  // The teacher fills in the owner's lessons from the browser. Lesson names and the lesson list are
  // the owner's (seeded in the repository); this page only sets a lesson's three videos (admin_set_video), its quiz
  // questions (admin_get/set_quiz_content) and its files (upload_attachment / delete_attachment + the server file list
  // admin_set_attachments, shown on the lesson page by attachments.js). The server checks every call against the
  // teacher's subjects; nothing here is a security boundary. Everything the page shows is set as text, never as HTML.
  var MOCK = /[?&]mock=1\b/.test(location.search);
  Lessons.MOCK = MOCK;
  var MAX_FILE_MB = 15;
  Lessons.MAX_FILE_MB = MAX_FILE_MB;
  var root = document.getElementById("ml-root");
  Lessons.root = root;
  var S = { session: null, scope: [], titles: {}, videos: [], lesson: null };
  Lessons.S = S;
  var tr = function (s, v) { return window.I18n ? window.I18n.t(s, v) : String(s).replace(/\{(\d+)\}/g, function (m, i) { return v && v[i] != null ? v[i] : m; }); };
  Lessons.tr = tr;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag); attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "on") Object.keys(attrs.on).forEach(function (e) { n.addEventListener(e, attrs.on[e]); });
      else if (k === "class") n.className = attrs[k];
      else if (k === "value") n.value = attrs[k];
      else if (k === "checked") n.checked = !!attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null && c !== false) n.appendChild(typeof c === "object" ? c : document.createTextNode(String(c))); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function data(text) { return el("span", { translate: "no", text: text }); }
  function say(msg, text, kind) { msg.className = "l-msg" + (kind ? " " + kind : ""); msg.textContent = text || ""; }

  // ---------- labels ----------
  var SUBJECT = { science: "Science", math: "رياضيات", programming: "برمجة", english: "إنجليزي" };
  var GRADE = { "grade-3-preparatory": "الصف الثالث الإعدادي", "grade-1-secondary": "الصف الأول الثانوي", "grade-2-secondary": "الصف الثاني الثانوي", "grade-3-secondary": "الصف الثالث الثانوي" };
  function humanize(slug) { return String(slug || "").replace(/[-_]+/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
  function courseOf(key) { var p = String(key).split("/"); p.pop(); return p.join("/"); }
  function courseName(key) {
    var parts = String(key || "").split("/"), last = parts[parts.length - 1];
    var sub = SUBJECT[parts[0]] ? tr(SUBJECT[parts[0]]) : humanize(parts[0]);
    return parts.length < 2 ? sub : sub + " · " + (GRADE[last] ? tr(GRADE[last]) : humanize(last));
  }
  function lessonName(key) { return S.titles[key] || humanize(String(key || "").split("/").pop()); }
  var SLOTS = [["lesson", "فيديو الدرس", "على صفحة الدرس"], ["quiz", "فيديو حل الكويز", "على صفحة الكويز"], ["assignment", "فيديو حل الواجب", "على صفحة الواجب"]];
  Lessons.SLOTS = SLOTS;

  // ---------- API (real: AuthEngine.adminCall; mock: an in-memory server for the tests and screenshots) ----------
  var MOCK_DB = {
    titles: {
      "science/preparatory/grade-3-preparatory/chapter-1-lesson-1": "Unit 1 | شرح",
      "science/preparatory/grade-3-preparatory/chapter-1-lesson-2": "Chapter 1 Lesson 2",
      "science/secondary/grade-1-secondary/chapter-1-lesson-1": "Chapter 1 Lesson 1 | Matter <b>&</b> its states",
      "science/secondary/grade-1-secondary/chapter-1-lesson-2": "Chapter 1 Lesson 2",
      "math/test/lesson-1": "Not his"
    },
    videos: [{ lesson: "science/secondary/grade-1-secondary/chapter-1-lesson-1", slot: "lesson", embed_url: "https://www.youtube.com/embed/aaaaaaaaaaa", locked: true }],
    quiz: { "science/secondary/grade-1-secondary/chapter-1-lesson-1": { title: "Chapter 1 Lesson 1", subject: "science", lesson: "chapter-1-lesson-1", questions: [
      { type: "mcq", prompt: "Which state of matter has a fixed shape?", options: ["Solid", "Liquid", "Gas"], correct: [0], explain: "" },
      { type: "truefalse", prompt: "Water boils at 100 °C at sea level.", correct: true, explain: "" },
      { type: "written", id: "w1", prompt: "Explain why ice floats.", max_marks: 2 }
    ] } },
    parts: { "science/preparatory/grade-3-preparatory/chapter-1-lesson-1": { quiz: false, assignment: false } },
    files: { "science/secondary/grade-1-secondary/chapter-1-lesson-1": [{ title: "Worksheet 1", drive_file_id: "1mockWorksheetAAAAAAAAAA", type: "pdf", section: "lesson" },
      { title: "Quiz answers sheet", drive_file_id: "1mockQuizSheetAAAAAAAAAA", type: "pdf", section: "quiz" }] },
    n: 0, calls: []
  };
  Lessons.MOCK_DB = MOCK_DB;
  function mockCall(p) {
    var db = MOCK_DB; db.calls.push(p);
    var mine = function (k) { return String(k || "").split("/")[0] === "science"; };
    if (p.action === "p4_session_scope") return { ok: true, kind: "teacher", subjects: ["science"] };
    if (p.action === "admin_list_videos") return { ok: true, videos: db.videos.slice() };
    if (p.action === "delete_attachment") return { ok: true };
    if (!mine(p.lesson || p.subject)) return { ok: false, error: "Not authorized." };
    if (p.action === "admin_set_video") {
      db.videos = db.videos.filter(function (v) { return !(v.lesson === p.lesson && v.slot === p.slot); });
      var m = /(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/.exec(p.video_url || "");
      if (p.video_url && !m) return { ok: false, error: "That doesn't look like a YouTube or Vimeo link." };
      if (m) db.videos.push({ lesson: p.lesson, slot: p.slot, embed_url: "https://www.youtube.com/embed/" + m[1], locked: true });
      return { ok: true };
    }
    if (p.action === "admin_set_video_parts") {
      var bad = "", made = p.parts.map(function (x) {
        var mm = /(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/.exec(x.video_url || "");
        if (!mm) bad = "That doesn't look like a YouTube or Vimeo video link.";
        return { title: x.title, embed_url: mm ? "https://www.youtube.com/embed/" + mm[1] : "" };
      });
      if (bad) return { ok: false, error: bad };
      db.videos = db.videos.filter(function (v) { return !(v.lesson === p.lesson && v.slot === "lesson"); });
      var one = { lesson: p.lesson, slot: "lesson", embed_url: made[0].embed_url, locked: true };
      if (made.length > 1) one.parts = made;
      db.videos.push(one);
      return { ok: true };
    }
    if (p.action === "admin_get_quiz_content") return { ok: true, quiz: db.quiz[p.lesson] || null };
    if (p.action === "admin_set_quiz_content") { db.quiz[p.lesson] = JSON.parse(p.content_json); return { ok: true }; }
    if (p.action === "admin_set_written_models") { db.models = (db.models || []).concat(p.models); return { ok: true }; }
    if (p.action === "get_attachments") return { ok: true, items: (db.files[p.lesson] || []).slice() };
    if (p.action === "upload_attachment") return { ok: true, file_id: "1mockUpload" + (++db.n) + "AAAAAAAAAAAA" };
    if (p.action === "admin_set_attachments") { db.files[p.lesson] = p.items.slice(); return { ok: true, items: p.items }; }
    return { ok: false, error: "mock: unknown action" };
  }
  window.__mlMock = MOCK ? MOCK_DB : null;   // for the tests
  function api(payload) {
    var call;
    if (MOCK) call = new Promise(function (res) { setTimeout(function () { res(mockCall(JSON.parse(JSON.stringify(payload)))); }, 20); });
    else if (!window.AuthEngine) call = Promise.reject(new Error("صفحة الدخول ما اتحمّلتش. اعمل تحديث للصفحة."));
    else call = window.AuthEngine.adminCall(S.session, payload);
    return call.then(function (r) { if (!r || r.ok === false) throw new Error((r && r.error) || "Request failed."); return r; });
  }
  function loadTitles() {
    if (MOCK) { S.titles = MOCK_DB.titles; return Promise.resolve(); }
    return fetch("/assets/lesson-titles.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { S.titles = j && typeof j === "object" ? j : {}; }, function () { S.titles = {}; });
  }
  function myLessons() {
    var all = S.scope.indexOf("*") !== -1;
    return Object.keys(S.titles).filter(function (k) { return all || S.scope.indexOf(k.split("/")[0]) !== -1; }).sort(function (a, b) {
      var pa = /chapter-(\d+)-lesson-(\d+)$/.exec(a), pb = /chapter-(\d+)-lesson-(\d+)$/.exec(b);
      if (courseOf(a) !== courseOf(b) || !pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
      return (+pa[1] - +pb[1]) || (+pa[2] - +pb[2]);
    });
  }
  function videoOf(lesson, slot) { return S.videos.filter(function (v) { return v.lesson === lesson && v.slot === slot; })[0] || null; }
})(window.MyLessonsPage = window.MyLessonsPage || {});
