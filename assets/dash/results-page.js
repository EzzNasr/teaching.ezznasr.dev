/* Results page: drawing the whole page, its loading and error states, and starting it. */
(function (Results) {
  "use strict";

  var el = Results.el, dedupeQuiz = Results.dedupeQuiz, dedupeSubs = Results.dedupeSubs, R = Results.R,
      isExcluded = Results.isExcluded, fetchAssignmentCatalog = Results.fetchAssignmentCatalog,
      tsApply = Results.tsApply, STATE = Results.STATE, getFilteredQuiz = Results.getFilteredQuiz,
      getFilteredSubs = Results.getFilteredSubs, renderOverviewStats = Results.renderOverviewStats,
      renderYearTabs = Results.renderYearTabs, renderTeacherBar = Results.renderTeacherBar,
      renderDataNote = Results.renderDataNote, renderFilters = Results.renderFilters,
      renderRoster = Results.renderRoster, renderAssignmentCompletion = Results.renderAssignmentCompletion,
      renderMostMissed = Results.renderMostMissed, renderChapterSection = Results.renderChapterSection,
      renderQuizSection = Results.renderQuizSection, renderSubmissionsSection = Results.renderSubmissionsSection,
      renderStudentsSection = Results.renderStudentsSection, sectionTabs = Results.sectionTabs;

  function renderDashboard(session) {
    STATE.session = session;
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;

    root.appendChild(el("div", { class: "dash-head" }, [
      el("div", {}, [
        el("h1", {}, ["Master dashboard"]),
        el("p", { dir: "auto" }, ["Signed in as " + (session.student_name || "admin") + ". Every student's quiz history and submissions."]),
      ]),
    ]));

    var tabsSlot = el("div", {});
    var statsSlot = el("div", {});
    var filtersSlot = el("div", {});
    var below = el("div", {}, []);
    [tabsSlot, statsSlot, filtersSlot, below].forEach(function (n) { root.appendChild(n); });

    function rerenderFiltered(focusTab) {
      var filteredQuiz = getFilteredQuiz();
      var filteredSubs = getFilteredSubs();
      var sections = [
        { id: "sec-chapters", label: "Chapters and lessons", render: function () { return renderChapterSection(filteredQuiz, filteredSubs); } },
        { id: "sec-missed", label: "Most missed", render: function () { return renderMostMissed(filteredQuiz); } },
        { id: "sec-completion", label: "Assignment completion", render: renderAssignmentCompletion },
        { id: "sec-quizzes", label: "Quiz attempts", count: filteredQuiz.length, render: function () { return renderQuizSection(filteredQuiz); } },
        { id: "sec-submissions", label: "Submissions", count: filteredSubs.length, render: function () { return renderSubmissionsSection(filteredSubs); } },
        { id: "sec-students", label: "Students", render: renderStudentsSection },
      ];
      var active = sections.filter(function (s) { return s.id === STATE.activeTab; })[0] || sections[0];
      STATE.activeTab = active.id;
      below.innerHTML = "";
      below.appendChild(sectionTabs(sections, function (id, fromKeyboard) {
        STATE.activeTab = id;
        rerenderFiltered(fromKeyboard);
      }));
      below.appendChild(el("div", { role: "tabpanel", id: "panel-sections", "aria-labelledby": "tab-" + active.id, class: "dash-panel" }, [active.render()]));
      if (focusTab) {
        var t = document.getElementById("tab-" + active.id);
        if (t) t.focus();
      }
    }

    // Anything that changes the roster/stats/filter controls themselves
    // (year tab, roster click, Clear filters) rebuilds from the top.
    function rerenderAll() {
      tabsSlot.innerHTML = "";
      var who = renderTeacherBar(rerenderAll);
      if (who) tabsSlot.appendChild(who);
      tabsSlot.appendChild(renderYearTabs(rerenderAll));
      statsSlot.innerHTML = "";
      statsSlot.appendChild(renderOverviewStats());
      var note = renderDataNote();
      if (note) statsSlot.appendChild(note);
      filtersSlot.innerHTML = "";
      filtersSlot.appendChild(renderRoster(rerenderAll));
      filtersSlot.appendChild(renderFilters(rerenderFiltered, rerenderAll));
      rerenderFiltered();
    }

    rerenderAll();
  }

  function renderError(message) {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-err", role: "alert" }, [message]));
  }

  function renderNeedsRelogin() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    var btn = el("button", { class: "qz-next", type: "button" }, ["Log out & sign in again \u2192"]);
    btn.addEventListener("click", function () {
      window.AuthEngine.clearSession();
      location.reload();
    });
    root.appendChild(el("div", { class: "dash-err" }, [
      "Your saved sign-in is missing a session token \u2014 this happens once, for anyone " +
      "who logged in before the dashboard system existed. Log in again to fix it (your " +
      "phone/password stay the same, this just refreshes your session)."
    ]));
    root.appendChild(btn);
  }

  function renderLoading() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-loading-state", role: "status", "aria-live": "polite" }, [
      el("div", { class: "dash-loading-card" }, [
        el("div", { class: "dash-loading-art", "aria-hidden": "true" }, [
          el("span", { class: "dash-loading-ring" }),
          el("span", { class: "dash-loading-core" }),
        ]),
        el("div", { class: "dash-loading-copy" }, [
          el("h1", { class: "dash-loading-title" }, ["Preparing your master dashboard"]),
          el("p", { class: "dash-loading-note" }, [
            "Loading students, activity, and assignments",
            el("span", { class: "dash-loading-dots", "aria-hidden": "true" }, [
              el("i"), el("i"), el("i"),
            ]),
          ]),
        ]),
        el("div", { class: "dash-loading-meter" }, [
          el("div", { class: "dash-loading-meter-label" }, [
            el("span", {}, ["Secure data sync"]),
            el("span", {}, ["In progress"]),
          ]),
          el("div", { class: "dash-loadbar" }, [el("div", { class: "dash-loadbar-fill" })]),
        ]),
      ]),
    ]));
  }

  // "Teacher · math" / "Assistant of Mona · math" under the page title. Text only; nothing for the owner.
  function addScopeBadge() {
    var head = document.querySelector(".dash-head");
    if (!head || document.getElementById("scope-badge")) return;
    var b = document.createElement("p");
    b.id = "scope-badge"; b.className = "dash-section-note";
    window.StaffGuard.scopeBadge(b);
    if (!b.hidden) head.appendChild(b);
  }

  window.AuthEngine.mount("#authgate", function (session) {
    Results.SESSION = session;
    document.getElementById("authgate").remove();
    if (!session.session_token) {
      renderNeedsRelogin();
      return;
    }
    // Client-side convenience gate, not the real security boundary — sends
    // a non-admin straight to their own dashboard instead of flashing this
    // page's shell at them. Checks strictly for `=== false` (a fresh,
    // server-confirmed "not admin"), not just falsy — a cached session
    // from before this field existed has is_admin === undefined, and
    // should fall through to the normal load-then-let-the-server-decide
    // path below rather than being wrongly redirected. The actual
    // boundary is server-side regardless: Code.gs's admin_get_all
    // re-checks is_admin on every call no matter what this check decides,
    // so even a stale/forged is_admin in a cached session can't get real
    // data past it (see the catch below, kept as a defense-in-depth
    // fallback for exactly that case).
    // Teachers and their scoped assistants may open this page too (the server filters the rows to their students and subject).
    window.StaffGuard.require(null, session).then(function (role) {
    if (!role) return;
    window.StaffGuard.applyVisibility(document, role);
    renderLoading();
    Promise.all([
      window.AuthEngine.adminGetAll(session),
      fetchAssignmentCatalog().catch(function (err) { STATE.catalogError = (err && err.message) || "network error"; return []; }),
      window.Grades.loadPaths(),
    ])
      .then(function (results) {
        var data = results[0];
        STATE.allStudents = data.students || [];
        STATE.attribution = (data.attribution && data.attribution.teachers && data.attribution.students) ? data.attribution : null;
        STATE.teacher = (STATE.attribution && STATE.attribution.teachers.length > 1) ? "owner" : "";
        var q = dedupeQuiz(data.quiz_results);
        var sb = dedupeSubs(data.submissions);
        var keepQ = q.rows.filter(function (r) { return !isExcluded(r.lesson); });
        var keepS = sb.rows.filter(function (r) { return !isExcluded(r.lesson); });
        STATE.excludedRows = (q.rows.length - keepQ.length) + (sb.rows.length - keepS.length);
        STATE.allQuiz = keepQ;
        STATE.allSubs = keepS;
        STATE.dupQuiz = q.dup;
        STATE.dupSubs = sb.dup;
        STATE.blankRows = q.blank + sb.blank;
        STATE.allCatalog = results[1];
        STATE.lessonPaths = results[2];
        R.registerLessons(STATE.allQuiz);
        tsApply(STATE);
        renderDashboard(session);
        addScopeBadge();
      })
      .catch(function (err) {
        var msg = (err && err.message) || "Couldn't load the master dashboard. Try refreshing.";
        if (msg === "Not authorized.") {
          msg = "This account is signed in, but doesn't have admin access. Set is_admin = TRUE on this row in the Students sheet to use this dashboard.";
        }
        renderError(msg);
      });
    });
  });
})(window.ResultsPage = window.ResultsPage || {});
