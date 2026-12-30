/* Grading page: marking, keeping marks until Save, keyboard keys and starting the page. */
(function (Grading) {
  "use strict";

  var MOCK = Grading.MOCK, root = Grading.root, S = Grading.S, el = Grading.el, clear = Grading.clear,
      key = Grading.key, lessonLabel = Grading.lessonLabel, api = Grading.api, loadOptions = Grading.loadOptions,
      applyView = Grading.applyView, load = Grading.load, render = Grading.render, examView = Grading.examView;

  Grading.go = go; Grading.stagedOf = stagedOf; Grading.isDone = isDone; Grading.saveCur = saveCur;
  Grading.stageGrade = stageGrade;

  // ---------- actions ----------
  function go(i) { if (i < 0 || i >= S.items.length) return; S.i = i; S.rot = 0; render(); }
  // Save model: a grade is STAGED here and sent by the page's Save bar. The staged marks live in
  // Draft, so a filter change or a re-fetch never loses them.
  function stagedOf(it) { var op = window.Draft && window.Draft.get("grade:" + key(it)); return op ? op.payload : null; }
  function isDone(it) { return it.awarded !== null || !!stagedOf(it); }
  function applySaved(it, v, note) {              // the server accepted it: update the row, then counts + list (per kind) from S.all
    it.awarded = v; it.note = note;
    if (S.kind === "exam") { examView(S.papers[S.p] ? S.papers[S.p].id : null); return render(); }
    var cur = S.items[S.i], at = S.items.indexOf(it);
    applyView(cur && cur !== it ? key(cur) : null);   // the quiz / homework badges and the pending list follow (5c6efc9)
    if (cur === it && at >= 0) S.i = S.items.indexOf(it) >= 0 ? S.items.indexOf(it) : Math.min(at, Math.max(0, S.items.length - 1));
    render();
  }
  function saveCur() {
    var it = S.items[S.i]; if (!it) return;
    var marks = document.getElementById("g-marks"), msg = document.getElementById("g-msg");
    var v = marks.value.trim();
    if (v === "" || isNaN(+v) || +v < 0) { msg.className = "g-saved g-err"; msg.textContent = "Enter marks (0 or more)."; return; }
    if (it.max != null && +v > it.max) { msg.className = "g-saved g-err"; msg.textContent = "Max is " + it.max + "."; return; }
    var note = document.getElementById("g-note").value;
    stageGrade(it, +v, note);
    var next = -1;                                   // next item that is neither graded nor staged, else stay
    for (var d = 1; d <= S.items.length; d++) { var j = (S.i + d) % S.items.length; if (!isDone(S.items[j])) { next = j; break; } }
    if (next >= 0) S.i = next;
    render();
  }
  function stageGrade(it, v, note) {
    window.Draft.stage({
      id: "grade:" + key(it),
      label: "Grade " + (it.name || it.student_id) + " · " + lessonLabel(it.lesson) + " · " + it.question_id,
      action: "admin_grade_written",
      payload: { submission_id: it.submission_id, question_id: it.question_id, student: it.student_id, awarded: v, note: note },
      onSaved: function () { applySaved(it, v, note); },
      onFailed: function (r) { var m = document.getElementById("g-msg"); if (m && key(S.items[S.i] || {}) === key(it)) { m.className = "g-saved g-err"; m.textContent = (r && r.error) || "Could not save."; } }
    });
  }
  document.addEventListener("keydown", function (e) {
    if (S.kind === "exam" || document.querySelector(".g-view")) return;
    var t = e.target, typing = t && (t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type === "text") || t.tagName === "SELECT");
    if (e.key === "Enter" && t && t.id === "g-marks") { e.preventDefault(); saveCur(); }
    else if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); saveCur(); }
    else if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); go(S.i + 1); }
    else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); go(S.i - 1); }
    else if (e.altKey && (e.key === "f" || e.key === "F")) { var it = S.items[S.i], m = document.getElementById("g-marks"); if (it && it.max != null && m) { e.preventDefault(); m.value = it.max; } }
    else if (e.altKey && (e.key === "z" || e.key === "Z")) { var m2 = document.getElementById("g-marks"); if (m2) { e.preventDefault(); m2.value = 0; } }
  });

  // ---------- boot ----------
  function start(session, role) {
    S.session = session;
    try { var k = new URLSearchParams(location.search).get("kind") || localStorage.getItem("grading-kind"); if (k === "homework" || k === "quiz" || k === "exam") S.kind = k; } catch (e) {}
    if (window.StaffGuard) window.StaffGuard.applyVisibility(document, role);
    if (role === "assistant") Array.prototype.forEach.call(document.querySelectorAll("[data-admin-only]"), function (a) { a.style.display = "none"; });   // the owner's own assistants cannot open master/access
    if (window.Draft) {
      window.Draft.init({ page: "grading", user: (session && (session.student_id || session.phone)) || "mock",
        send: function (a, p) { return api(Object.assign({ action: a }, p)); } });
      window.Draft.onChange(function () { if (S.items.length) render(); });
    }
    clear(root).appendChild(el("div", { class: "g-state", text: "Loading…" }));
    // a teacher gets the grades his subjects have lessons in; the owner gets every sign-up choice (assets/grades.js)
    Promise.all([window.Grades.loadPaths(), loadOptions()]).then(function (r) {
      S.years = window.Grades.tabs(r[0], window.StaffGuard ? window.StaffGuard.STATE.scope : [], window.Grades.SIGNUP);
      return load();
    }).catch(function (e) { clear(root).appendChild(el("div", { class: "g-state g-err", text: e.message })); });
  }
  function loadScript(src) { return new Promise(function (ok, bad) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { bad(new Error("Couldn't load " + src)); }; document.head.appendChild(s); }); }
  function boot() {
    if (MOCK) { var g = document.getElementById("authgate"); if (g) g.remove(); loadScript("/assets/draft-store.js").then(function () { start(null, "admin"); }); return; }
    loadScript("/assets/auth.js").then(function () { return loadScript("/assets/staff-guard.js"); }).then(function () { return loadScript("/assets/draft-store.js"); }).then(function () {
      window.AuthEngine.mount("#authgate", function (session) {
        var gate = document.getElementById("authgate"); if (gate) gate.remove();
        if (!session.session_token) { clear(root).appendChild(el("div", { class: "g-state g-err", text: "Your saved sign-in has no session. Sign out and sign in again." })); return; }
        window.StaffGuard.require(null, session).then(function (role) { if (role) start(session, role); });   // convenience only; the server re-checks
      }, { staff: true });
    }, function (e) { clear(root).appendChild(el("div", { class: "g-state g-err", text: e.message })); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})(window.GradingPage = window.GradingPage || {});
