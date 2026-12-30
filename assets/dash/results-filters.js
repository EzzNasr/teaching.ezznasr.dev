/* Results page: the number cards, year tabs, teacher switch and filters. */
(function (Results) {
  "use strict";

  var el = Results.el, fmtWhen = Results.fmtWhen, maskPhone = Results.maskPhone, buildRoster = Results.buildRoster,
      distinctSubjects = Results.distinctSubjects, EXCLUDED_LESSONS = Results.EXCLUDED_LESSONS,
      distinctTracks = Results.distinctTracks, TS_SUBJECTS = Results.TS_SUBJECTS, tsTeacher = Results.tsTeacher,
      tsStudentInfo = Results.tsStudentInfo, tsStudentIn = Results.tsStudentIn,
      tsStudentHasSubject = Results.tsStudentHasSubject, tsLabel = Results.tsLabel,
      tsTeacherNames = Results.tsTeacherNames, tsApply = Results.tsApply, STATE = Results.STATE,
      NO_YEAR = Results.NO_YEAR, STATUS_TABS = Results.STATUS_TABS, statusOf = Results.statusOf,
      digitsInScope = Results.digitsInScope, yearScopedStudents = Results.yearScopedStudents,
      yearScopedQuiz = Results.yearScopedQuiz, yearScopedSubs = Results.yearScopedSubs;

  Results.renderOverviewStats = renderOverviewStats; Results.renderYearTabs = renderYearTabs;
  Results.renderTeacherBar = renderTeacherBar; Results.renderDataNote = renderDataNote;
  Results.renderFilters = renderFilters; Results.renderRoster = renderRoster;

  // -- Rendering ------------------------------------------------------------

  function renderOverviewStats() {
    var quiz = yearScopedQuiz();
    var totalScore = 0, totalMax = 0;
    quiz.forEach(function (r) { totalScore += Number(r.score) || 0; totalMax += Number(r.total) || 0; });
    var avg = totalMax ? Math.round((totalScore / totalMax) * 100) : null;
    function stat(label, value, hint, cls) {
      return el("div", { class: "dash-stat" }, [el("span", {}, [label]), el("b", { class: cls || "" }, [value]), el("em", {}, [hint])]);
    }
    return el("div", { class: "dash-stats" }, [
      stat("Students", String(yearScopedStudents().length), "registered"),
      stat("Quiz attempts", String(quiz.length), "all time"),
      stat("Average score", avg === null ? "\u2014" : avg + "%", "all time", avg === null ? "" : (avg >= 80 ? "is-good" : (avg < 50 ? "is-low" : ""))),
      stat("Submissions", String(yearScopedSubs().length), "all time"),
    ]);
  }

  function renderYearTabs(onChange) {
    var counts = { "": 0 }, used = [];
    counts[NO_YEAR] = 0;
    STATE.students.forEach(function (s) {
      var st = statusOf(s);
      if (st) { counts["st:" + st] = (counts["st:" + st] || 0) + 1; return; }
      counts[""]++;
      var y = s.year || NO_YEAR;
      counts[y] = (counts[y] || 0) + 1;
      if (s.year) used.push(s.year);
    });
    var tabs = [["", "All years"]].concat(window.Grades.tabs(STATE.lessonPaths, window.StaffGuard.STATE.scope, used).map(function (y) { return [y, y]; }));
    if (counts[NO_YEAR]) tabs.push([NO_YEAR, "No year on file"]);
    STATUS_TABS.forEach(function (t) {
      if (counts["st:" + t[0]] || STATE.filterYear === "st:" + t[0]) tabs.push(["st:" + t[0], t[1]]);
    });
    return el("div", { class: "dash-tabs", role: "tablist" }, tabs.map(function (t) {
      var btn = el("button", { class: "dash-tab" + (STATE.filterYear === t[0] ? " is-active" : ""), type: "button", role: "tab" }, [
        t[1], el("small", {}, [String(counts[t[0]] || 0)]),
      ]);
      btn.addEventListener("click", function () {
        STATE.filterYear = t[0];
        // A student picked before switching year may not belong to the new one.
        if (STATE.filterPhone && !digitsInScope(STATE.filterPhone)) STATE.filterPhone = "";
        onChange();
      });
      return btn;
    }));
  }

  // "My students · Mr. Adam · Everyone", then the subjects of whoever is picked. Owner only (needs the attribution).
  function renderTeacherBar(onChange) {
    var att = STATE.attribution;
    if (!att || !att.teachers || att.teachers.length < 2) return null;
    var tabs = att.teachers.map(function (t) { return [t.key, tsLabel(t), t.subjects]; }).concat([["", "Everyone", null]]);
    var bar = el("div", { class: "dash-tabs ts-teachers", role: "tablist", "aria-label": "Whose students" }, tabs.map(function (t) {
      var n = STATE.allStudents.filter(function (s) { return !statusOf(s) && tsStudentIn(att, t[0], s); }).length;
      var btn = el("button", { class: "dash-tab" + (STATE.teacher === t[0] ? " is-active" : ""), type: "button", role: "tab",
        "aria-selected": String(STATE.teacher === t[0]), title: t[2] ? (t[2].join(", ") || "no subject") : "all teachers" }, [
        t[1] + (t[2] && t[2].length ? " \u00b7 " + t[2].join(", ") : ""), el("small", {}, [String(n)]),
      ]);
      btn.addEventListener("click", function () {
        if (STATE.teacher === t[0]) return;
        STATE.teacher = t[0];
        STATE.filterPhone = "";
        var mine = t[2] || TS_SUBJECTS;
        if (STATE.filterSubject && mine.indexOf(STATE.filterSubject) === -1) STATE.filterSubject = "";
        tsApply(STATE);
        onChange();
      });
      return btn;
    }));
    var cur = tsTeacher(att, STATE.teacher);
    var subjects = (cur ? cur.subjects : TS_SUBJECTS).slice();
    var subTabs = [["", "All subjects"]].concat(subjects.map(function (x) { return [x, x.charAt(0).toUpperCase() + x.slice(1)]; }));
    var subBar = el("div", { class: "dash-tabs ts-subjects", role: "tablist", "aria-label": "Subject" }, subTabs.map(function (t) {
      var n = STATE.students.filter(function (s) { return !statusOf(s) && tsStudentHasSubject(att, s, t[0]); }).length;
      var btn = el("button", { class: "dash-tab" + (STATE.filterSubject === t[0] ? " is-active" : ""), type: "button", role: "tab",
        "aria-selected": String(STATE.filterSubject === t[0]) }, [t[1], el("small", {}, [String(n)])]);
      btn.addEventListener("click", function () {
        STATE.filterSubject = t[0];
        if (STATE.filterPhone && !digitsInScope(STATE.filterPhone)) STATE.filterPhone = "";
        onChange();
      });
      return btn;
    }));
    return el("div", { class: "ts-bars" }, [bar, subBar]);
  }

  function renderDataNote() {
    var parts = [];
    if (STATE.dupQuiz) parts.push(STATE.dupQuiz + " duplicate quiz row" + (STATE.dupQuiz === 1 ? "" : "s"));
    if (STATE.dupSubs) parts.push(STATE.dupSubs + " duplicate submission" + (STATE.dupSubs === 1 ? "" : "s"));
    if (STATE.blankRows) parts.push(STATE.blankRows + " blank row" + (STATE.blankRows === 1 ? "" : "s"));
    var out = [];
    if (parts.length) {
      out.push("Left out of every count on this page: " + parts.join(", ") + ". " +
        "To delete them from the sheet itself, run removeDuplicates in the Apps Script editor.");
    }
    if (STATE.excludedRows) out.push(STATE.excludedRows + " row" + (STATE.excludedRows === 1 ? "" : "s") + " from excluded lessons (" + EXCLUDED_LESSONS.join(", ") + ") " + (STATE.excludedRows === 1 ? "is" : "are") + " also left out.");
    if (!out.length) return null;
    return el("div", { class: "dash-note" }, [out.join(" ")]);
  }

  function renderFilters(onChange, onReset) {
    var roster = buildRoster(yearScopedStudents(), STATE.quizRows, STATE.subRows);
    var subjects = distinctSubjects(STATE.quizRows, STATE.subRows);

    var studentSelect = el("select", { class: "dash-select" }, [el("option", { value: "" }, ["All students"])]);
    roster.forEach(function (r) {
      var opt = el("option", { value: r.digits }, [r.display_name]);
      if (r.digits === STATE.filterPhone) opt.setAttribute("selected", "selected");
      studentSelect.appendChild(opt);
    });
    studentSelect.addEventListener("change", function () { STATE.filterPhone = studentSelect.value; onChange(); });

    var subjectSelect = el("select", { class: "dash-select" }, [el("option", { value: "" }, ["All subjects"])]);
    subjects.forEach(function (s) {
      var opt = el("option", { value: s }, [s]);
      if (s === STATE.filterSubject) opt.setAttribute("selected", "selected");
      subjectSelect.appendChild(opt);
    });
    subjectSelect.addEventListener("change", function () { STATE.filterSubject = subjectSelect.value; (STATE.attribution ? onReset : onChange)(); });

    var tracks = distinctTracks();
    var trackSelect = el("select", { class: "dash-select" }, [el("option", { value: "" }, ["All tracks"])]);
    tracks.forEach(function (t) {
      var label = t.charAt(0).toUpperCase() + t.slice(1);
      var opt = el("option", { value: t }, [label]);
      if (t === STATE.filterTrack) opt.setAttribute("selected", "selected");
      trackSelect.appendChild(opt);
    });
    trackSelect.addEventListener("change", function () { STATE.filterTrack = trackSelect.value; onChange(); });

    var searchInput = el("input", { class: "dash-search", type: "search", placeholder: "Search lesson, quiz, question\u2026" });
    searchInput.value = STATE.search;
    searchInput.addEventListener("input", function () { STATE.search = searchInput.value; onChange(); });

    var clearBtn = el("button", { class: "dash-clear", type: "button" }, ["Clear filters"]);
    clearBtn.addEventListener("click", function () {
      STATE.filterPhone = ""; STATE.filterSubject = ""; STATE.filterTrack = ""; STATE.search = "";
      onReset();
    });

    return el("div", { class: "dash-filters" }, [
      el("label", {}, ["Student", studentSelect]),
      el("label", {}, ["Subject", subjectSelect]),
      el("label", {}, ["Track", trackSelect]),
      el("label", {}, ["Search", searchInput]),
      clearBtn,
    ]);
  }

  function statusPicker(r, onChange) {
    var select = el("select", { class: "dash-select", "aria-label": "Status of " + r.display_name },
      [["", "Active"]].concat(STATUS_TABS).map(function (t) { return el("option", { value: t[0] }, [t[1]]); }));
    select.value = r.status;
    ["click", "keydown"].forEach(function (type) { select.addEventListener(type, function (e) { e.stopPropagation(); }); });
    select.addEventListener("change", function () {
      select.disabled = true;
      window.AuthEngine.adminSetStudentStatus(STATE.session, r.phone, select.value)
        .then(function (res) {
          if (!res || !res.ok) throw new Error((res && res.error) || "Not saved.");
          STATE.students.forEach(function (s) { if (s.phone === r.phone) s.status = res.status; });
          STATE.filterPhone = "";
          onChange();
        })
        .catch(function (err) {
          select.disabled = false;
          select.value = r.status;
          window.alert("Couldn't change the status: " + ((err && err.message) || "network error"));
        });
    });
    return select;
  }

  function renderRoster(onChange) {
    var roster = buildRoster(yearScopedStudents(), STATE.quizRows, STATE.subRows);
    var section = el("details", { class: "dash-section rv-roster" }, [
      el("summary", {}, [el("div", { class: "d-sec-head" }, [el("h2", {}, ["Roster", el("span", { class: "d-count" }, [String(roster.length)])])]),
        el("span", { class: "rv-caret", "aria-hidden": "true" })]),
      el("p", { class: "dash-section-note" }, ["Select a student to filter every section below. Select again to clear."]),
    ]);
    if (!roster.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No registered students yet."]));
      return section;
    }
    var list = el("div", { class: "d-list d-scroll" });
    roster.forEach(function (r) {
      var rowClass = "dash-row is-clickable" + (STATE.filterPhone === r.digits ? " is-selected" : "");
      var row = el("div", { class: rowClass, role: "button", tabindex: "0", "aria-pressed": String(STATE.filterPhone === r.digits) }, [
        el("div", { class: "dash-row-main" }, [
          el("div", { class: "dash-row-title", dir: "auto" }, [r.display_name]),
          el("div", { class: "dash-row-sub" }, [maskPhone(r.phone) + (r.created_at ? " \u00b7 joined " + fmtWhen(r.created_at) : "")]),
        ]),
        el("div", { class: "dash-badge" }, [r.year || "No year"]),
        STATE.attribution ? el("div", { class: "dash-badge ts-who", dir: "auto" }, [
          (STATE.teacher ? "" : tsTeacherNames(STATE.attribution, r).join(" + ") + " \u00b7 ") +
          (tsStudentInfo(STATE.attribution, r.phone).subjects.join(", ") || "no subject yet")]) : null,
        el("div", { class: "dash-badge" }, [r.quizzes + " quiz" + (r.quizzes === 1 ? "" : "zes")]),
        el("div", { class: "dash-score " + (r.avgPct === "\u2014" ? "is-mid" : "") }, [r.avgPct]),
        el("div", { class: "dash-badge" }, [r.submissions + " sub" + (r.submissions === 1 ? "" : "s")]),
      ]);
      function pick() {
        STATE.filterPhone = (STATE.filterPhone === r.digits) ? "" : r.digits;
        onChange();
      }
      if (window.StaffGuard.isOwner()) row.appendChild(statusPicker(r, onChange));
      row.addEventListener("click", pick);
      row.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
      list.appendChild(row);
    });
    section.appendChild(list);
    return section;
  }
})(window.ResultsPage = window.ResultsPage || {});
