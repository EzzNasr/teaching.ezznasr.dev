/* Lesson access page, Quiz gate tab: which quizzes are locked and for whom. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, pretty = Access.pretty, cmpLessons = Access.cmpLessons,
      yearPass = Access.yearPass, lessonYearSelect = Access.lessonYearSelect,
      lessonOptionGroups = Access.lessonOptionGroups, allLessonsList = Access.allLessonsList,
      allTracksList = Access.allTracksList, dash = Access.dash, badge = Access.badge, sectionOf = Access.sectionOf,
      yearCounts = Access.yearCounts, bySection = Access.bySection, sectionHead = Access.sectionHead,
      yearBar = Access.yearBar, linesHead = Access.linesHead, lineCell = Access.lineCell, run = Access.run,
      cancelBtn = Access.cancelBtn, openPanel = Access.openPanel;

  Access.quizLockPanel = quizLockPanel; Access.quizzesPanel = quizzesPanel;

  // ---- QUIZ GATE --------------------------------------------------------------------------------------

  function quizLockPanel(lesson, isNew) {
    var box = el("div", { class: "ac-panel", "data-panel": "quiz-lock" });
    var note = isNew
      ? "This lesson has no quiz gate yet. Adding one starts it LOCKED \u2014 open it yourself right before the test."
      : "Locking stops new submissions at once (a page already open can't sneak one through). Unlocking lets students in immediately.";
    var goLock = el("button", { class: "ac-btn danger solid", type: "button" }, [isNew ? "Add gate, start locked" : "Lock it"]);
    var goOpen = el("button", { class: "ac-btn primary", type: "button" }, [isNew ? "Add gate, start open" : "Open it"]);
    function fire(locked, btn) {
      btn.disabled = true;
      run({ action: "admin_set_quiz_lock", lesson: lesson, locked: locked },
        pretty(lesson) + "'s quiz is now " + (locked ? "locked." : "open."), btn);
    }
    goLock.addEventListener("click", function () { fire(true, goLock); });
    goOpen.addEventListener("click", function () { fire(false, goOpen); });
    box.appendChild(el("p", {}, [note]));
    box.appendChild(el("div", { class: "ac-actions" }, isNew ? [goOpen, goLock, cancelBtn()] : [goLock, goOpen, cancelBtn()]));
    return box;
  }

  function quizAddForm(d) {
    var already = {};
    d.quizzes.forEach(function (q) { already[q.lesson] = 1; });
    var all = allLessonsList(d).filter(function (l) { return !already[l.lesson]; });
    var tracks = allTracksList(d);
    var f = STATE.filters.quizAdd;

    var trackSel = el("select", { class: "ac-input", "aria-label": "Filter by track" },
      [el("option", { value: "" }, ["All tracks"])].concat(tracks.map(function (t) { return el("option", { value: t }, [pretty(t)]); })));
    trackSel.value = f.track;
    var search = el("input", { class: "ac-input", type: "text", placeholder: "Filter by name or path\u2026", "aria-label": "Filter lessons", "data-search": "quizAdd" });
    search.value = f.q;

    var yearSel = lessonYearSelect(f.year);
    var visible = all.filter(function (l) {
      if (f.track && l.track !== f.track) return false;
      if (!yearPass(f.year, l.lesson)) return false;
      if (f.q && l.lesson.indexOf(f.q.toLowerCase()) === -1) return false;
      return true;
    });
    var sel = el("select", { class: "ac-input", id: "qz-lesson-sel" }, [el("option", { value: "" }, [visible.length ? "Choose a lesson\u2026" : "No lessons match this filter"])]
      .concat(lessonOptionGroups(visible))
      .concat([el("option", { value: "__custom" }, ["Type a path\u2026"])]));
    var custom = el("input", { class: "ac-input", type: "text", placeholder: "programming/other/some-lesson", hidden: "" });
    var go = el("button", { class: "ac-btn primary", type: "button" }, ["Gate this quiz\u2026"]);
    function value() { return sel.value === "__custom" ? custom.value.trim() : sel.value; }
    trackSel.addEventListener("change", function () { f.track = trackSel.value; Access.render(); });
    yearSel.addEventListener("change", function () { f.year = yearSel.value; Access.render(); });
    search.addEventListener("input", function () {
      f.q = search.value;
      var pos = search.selectionStart;
      Access.render();
      var again = document.querySelector('[data-search="quizAdd"]');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) {} }
    });
    sel.addEventListener("change", function () { custom.hidden = sel.value !== "__custom"; go.disabled = !value(); });
    custom.addEventListener("input", function () { go.disabled = !value(); });
    go.disabled = true;
    go.addEventListener("click", function () { openPanel("qz:" + value() + ":new"); });

    var note = d.lessons_error
      ? "Couldn't read the full lesson list from GitHub (" + d.lessons_error + ") \u2014 showing only lessons already known here. You can still type a path."
      : "A lesson with no gate behaves as it always has \u2014 open. Add one to control it.";
    return el("div", { class: "dash-section" }, [
      el("h2", {}, ["Gate another quiz"]),
      el("p", { class: "dash-section-note" }, [note]),
      el("div", { class: "ac-row" }, [el("label", {}, ["Track", trackSel]), el("label", {}, ["Year", yearSel]), el("label", {}, ["Search", search])]),
      el("div", { class: "ac-row" }, [el("label", {}, ["Lesson", sel, custom]), go]),
      STATE.open && STATE.open.slice(0, 3) === "qz:" && STATE.open.slice(-4) === ":new" ? quizLockPanel(STATE.open.slice(3, -4), true) : null,
    ]);
  }

  function quizRow(q) {
    var key = "qz:" + q.lesson;
    var item = el("div", { class: "ac-item", "data-quiz": q.lesson });
    var toggle = el("button", { class: "ac-btn " + (q.locked ? "primary" : "danger"), type: "button" }, [q.locked ? "Open it\u2026" : "Lock it\u2026"]);
    toggle.addEventListener("click", function () { openPanel(key); });
    item.appendChild(el("div", { class: "ac-line" }, [
      el("div", { class: "ac-cell ac-cell-main" }, [el("div", { class: "ac-who" }, [el("b", {}, [pretty(q.lesson)]), el("span", {}, [q.lesson])])]),
      el("div", { class: "ac-cell ac-cell-badge" }, [badge(q.locked ? { text: "Locked", cls: "is-good" } : { text: "Open", cls: "is-warn" })]),
      lineCell("Last changed", dash(q.updated_at), ""),
      el("div", { class: "ac-line-actions" }, [toggle]),
    ]));
    if (STATE.open === key) item.appendChild(quizLockPanel(q.lesson, false));
    return item;
  }

  function quizzesPanel(d) {
    var counts = yearCounts(d.quizzes, function (flt, q) { return yearPass(flt, q.lesson); });
    var shown = d.quizzes.filter(function (q) { return yearPass(STATE.year, q.lesson); })
      .sort(function (a, b) { return cmpLessons(a.lesson, b.lesson); });
    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, ["Quiz gate", el("span", { class: "ac-count" }, [String(d.counts.quizzes_locked) + " locked of " + d.quizzes.length])]),
      el("p", { class: "dash-section-note" }, ["Separate from the video lock \u2014 this controls whether the QUIZ ITSELF can be opened and submitted. Most useful right at test time."]),
    ]);
    if (!d.quizzes.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No quiz has been gated yet. Every quiz is open by default \u2014 add a gate below only for the ones you want to control."]));
    } else if (!shown.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No gated quizzes for this year."]));
    }
    bySection(shown, function (q) { return sectionOf(q.lesson); }).forEach(function (sec) {
      var locked = sec.items.filter(function (q) { return q.locked; }).length;
      section.appendChild(sectionHead(sec.name, locked + " locked of " + sec.items.length));
      section.appendChild(el("div", { class: "ac-lines is-quiz" }, [linesHead(["Quiz", "Gate", "Last changed", ""])].concat(sec.items.map(quizRow))));
    });
    return el("div", {}, [yearBar(counts), section, quizAddForm(d)]);
  }
})(window.AccessPage = window.AccessPage || {});
