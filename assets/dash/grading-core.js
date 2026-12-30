/* Grading page: page state, calling the server (or the ?mock=1 pretend one) and loading the answers. */
(function (Grading) {
  "use strict";

  Grading.el = el; Grading.clear = clear; Grading.key = key; Grading.lessonLabel = lessonLabel;
  Grading.api = api; Grading.kindOf = kindOf; Grading.loadOptions = loadOptions; Grading.applyView = applyView;
  Grading.load = load; Grading.setKind = setKind;

  var MOCK = /[?&]mock=1\b/.test(location.search);
  Grading.MOCK = MOCK;
  var root = document.getElementById("g-root");
  Grading.root = root;
  var S = { session: null, years: [], all: [], items: [], i: 0, kind: "quiz", status: "pending", f: { year: "", group: "", lesson: "", student_id: "" },
            counts: { pending: 0, graded: 0 }, kindCounts: { quiz: 0, homework: 0, exam: 0 }, opts: emptyOpts(), imgCache: {}, rot: 0, rots: {}, busy: false };
  Grading.S = S;
  function emptyOpts() { return { quiz: { lessons: {}, students: {} }, homework: { lessons: {}, students: {} }, exam: { lessons: {}, students: {} } }; }

  function el(tag, attrs, kids) {
    var n = document.createElement(tag); attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "on") Object.keys(attrs.on).forEach(function (e) { n.addEventListener(e, attrs.on[e]); });
      else if (k in n && k !== "list") n[k] = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null && c !== false) n.appendChild(typeof c === "object" ? c : document.createTextNode(String(c))); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function key(it) { return it.submission_id + "|" + it.question_id; }
  function lessonLabel(l) { var s = String(l).split("/").pop(); return s.replace(/-/g, " "); }

  // ---------- API (real: AuthEngine.adminCall; mock: in-memory) ----------
  var MOCK_ITEMS = [
    { submission_id: "a1", kind: "quiz", student_id: "0100", name: "Sara", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works", question_id: "w1", prompt: "Explain overfitting.", model_answer: "A model memorises training data and fails on new data.", max: 3, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "a2", kind: "quiz", student_id: "0101", name: "Omar", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works", question_id: "w1", prompt: "Explain overfitting.", model_answer: "A model memorises training data and fails on new data.", max: 3, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "a3", kind: "quiz", student_id: "0102", name: "Mona", year: "Senior 1", lesson: "programming/baccalaureate/grade-1-secondary/chapter-1-lesson-1-information-and-media", question_id: "w2", prompt: "ما هي المعلومات؟", model_answer: "بيانات لها معنى.", max: 2, awarded: null, note: "", graded_at: "", has_image: false },
    { submission_id: "e1", kind: "quiz", student_id: "0100", name: "Sara", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w1", prompt: "Exam question 1: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 2, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "e1", kind: "quiz", student_id: "0100", name: "Sara", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w2", prompt: "Exam question 2: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 4, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "e1", kind: "quiz", student_id: "0100", name: "Sara", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w3", prompt: "Exam question 3: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 3, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "e2", kind: "quiz", student_id: "0101", name: "Omar", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w1", prompt: "Exam question 1: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 2, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "e2", kind: "quiz", student_id: "0101", name: "Omar", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w2", prompt: "Exam question 2: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 4, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "e2", kind: "quiz", student_id: "0101", name: "Omar", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-3-general-exam", question_id: "w3", prompt: "Exam question 3: explain the three tiers.", model_answer: "Frontend, backend, database.", max: 3, awarded: null, note: "", graded_at: "", has_image: true },
    { submission_id: "h1", kind: "homework", student_id: "0100", name: "Sara", year: "Senior 2", lesson: "programming/baccalaureate/grade-2-secondary/chapter-1-lesson-2-how-ai-works", question_id: "h1w1", prompt: "Give one real-life AI example.", model_answer: "Voice assistants, spam filters, recommendations.", max: 2, awarded: null, note: "", graded_at: "", has_image: true }
  ];
  function api(payload) {
    if (MOCK) return mockApi(payload);
    if (!window.AuthEngine) return Promise.reject(new Error("auth.js didn't load."));
    return window.AuthEngine.adminCall(S.session, payload).then(function (r) {
      if (!r || r.ok === false) throw new Error((r && r.error) || "Request failed.");
      return r;
    });
  }
  function mockApi(p) {
    return new Promise(function (res, rej) {
      setTimeout(function () {
        if (p.action === "admin_grading_queue") {
          var all = MOCK_ITEMS.filter(function (x) { return (!p.year || x.year === p.year) && (!p.lesson || x.lesson === p.lesson) && (!p.student || x.student_id === p.student); });
          var items = all.filter(function (x) { var g = x.awarded !== null; return p.status === "all" || (p.status === "graded" ? g : !g); });
          res({ ok: true, items: JSON.parse(JSON.stringify(items)), counts: { pending: all.filter(function (x) { return x.awarded === null; }).length, graded: all.filter(function (x) { return x.awarded !== null; }).length } });
        } else if (p.action === "admin_grade_written") {
          var it = MOCK_ITEMS.filter(function (x) { return x.submission_id === p.submission_id && x.question_id === p.question_id; })[0];
          if (!it) return rej(new Error("Written answer not found."));
          if (p.awarded > it.max) return rej(new Error("Marks can't be more than " + it.max + "."));
          it.awarded = p.awarded; it.note = p.note; res({ ok: true, awarded: p.awarded, max: it.max });
        } else if (p.action === "get_written_image") {
          res({ ok: true, content_type: "image/svg+xml", data_base64: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="#fff8e1"/><text x="20" y="60" font-size="22">student answer ' + p.submission_id + '</text></svg>') });
        } else rej(new Error("mock: unknown action"));
      }, 30);
    });
  }

  // ---------- loading ----------
  function filters() {
    // Always ask for everything: quiz/homework and pending/graded are split client-side so the toggle is instant.
    var p = { action: "admin_grading_queue", status: "all" };
    ["year", "group", "lesson"].forEach(function (k) { if (S.f[k]) p[k] = S.f[k]; });
    if (S.f.student_id) p.student = S.f.student_id;   // "student", not "student_id": adminCall overwrites student_id with the signed-in admin
    return p;
  }
  // A general exam is a lesson page named chapter-N-general-exam (quiz or homework): it gets its own tab and the paper view.
  function isExam(it) { return /(^|\/)chapter-[^\/]*general-exam/.test(String(it.lesson || "")); }
  function kindOf(it) { return isExam(it) ? "exam" : it.kind === "homework" ? "homework" : "quiz"; }
  function loadOptions() {          // lesson/student dropdowns come from everything, not the filtered view
    return api({ action: "admin_grading_queue", status: "all" }).then(function (r) {
      S.opts = emptyOpts();
      r.items.forEach(function (x) { var o = S.opts[kindOf(x)]; o.lessons[x.lesson] = 1; o.students[x.student_id] = x.name || x.student_id; });
    });
  }
  function applyView(keepKey) {     // S.all -> counts + the list for the current kind/status
    S.kindCounts = { quiz: 0, homework: 0, exam: 0 }; S.counts = { pending: 0, graded: 0 };
    if (S.kind === "exam") return Grading.examView(keepKey);
    S.all.forEach(function (x) {
      var k = kindOf(x), g = x.awarded !== null;
      if (!g) S.kindCounts[k]++;
      if (k === S.kind) { if (g) S.counts.graded++; else S.counts.pending++; }
    });
    S.items = S.all.filter(function (x) {
      if (kindOf(x) !== S.kind) return false;
      var g = x.awarded !== null;
      return S.status === "all" || (S.status === "graded" ? g : !g);
    });
    var idx = keepKey ? S.items.map(key).indexOf(keepKey) : -1;
    S.i = idx >= 0 ? idx : 0; S.rot = 0;
  }
  function load(keepKey) {
    return api(filters()).then(function (r) {
      S.all = r.items; S.truncated = !!r.truncated;
      applyView(keepKey);
      Grading.render();
    }).catch(function (e) { clear(root).appendChild(el("div", { class: "g-state g-err", text: e.message })); });
  }
  function setKind(k) {
    if (k === S.kind) return;
    S.kind = k; S.f.lesson = ""; S.f.student_id = "";   // the lesson/student lists differ per kind
    try { localStorage.setItem("grading-kind", k); } catch (e) {}
    if (S.f.year || S.f.group) { load(); } else { applyView(); Grading.render(); }
  }
})(window.GradingPage = window.GradingPage || {});
