/* Lesson access page: drawing the whole page and starting it. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, api = Access.api, yearsShown = Access.yearsShown,
      yearPass = Access.yearPass, sectionPass = Access.sectionPass, isOwner = Access.isOwner, isAsst = Access.isAsst,
      reapplyStaged = Access.reapplyStaged, load = Access.load, toastNode = Access.toastNode,
      statCard = Access.statCard, helpBlock = Access.helpBlock, tabsNode = Access.tabsNode,
      requestsPanel = Access.requestsPanel, accessPanel = Access.accessPanel, historyPanel = Access.historyPanel,
      quizzesPanel = Access.quizzesPanel, keyOf = Access.keyOf, groupsPanel = Access.groupsPanel,
      lessonsPanel = Access.lessonsPanel, grantPanel = Access.grantPanel, bulkPanel = Access.bulkPanel;

  Access.render = render; Access.renderError = renderError; Access.renderLoading = renderLoading;

  // ---- page ------------------------------------------------------------------------------------------

  function render() {
    var root = document.getElementById("dashboard");
    var y = window.scrollY;
    var d = STATE.data;
    root.innerHTML = "";
    root.hidden = false;
    var c = d.counts;
    var people = {};
    d.access.forEach(function (a) { if (a.state === "active") people[a.phone.replace(/\D/g, "").slice(-10)] = 1; });
    root.appendChild(el("div", { class: "dash-head" }, [el("div", {}, [
      el("h1", {}, ["Lesson access"]),
      el("p", {}, ["Who can get into which lessons, the payments behind it, and how to take access away. Today is " + d.today + " (Cairo)."]),
    ])]));
    var t = toastNode();
    if (t) root.appendChild(t);
    if (d.lessons_error) root.appendChild(el("div", { class: "ac-note", style: "margin:0 0 16px" }, [el("b", {}, ["The full lesson list didn\u2019t load, so dropdowns only show lessons already known here. "]), d.lessons_error]));
    root.appendChild(helpBlock());
    var perYear = function (fn) { return yearsShown().map(function (y) { return y.replace("Senior ", "S").replace("Prep ", "P") + ": " + fn(y); }).join("  \u00b7  "); };
    var pendingBy = function (y) { return d.payments.filter(function (p) { return p.status === "pending" && sectionPass(d, y, p.scope); }).length; };
    var peopleBy = function (y) { var s = {}; d.access.forEach(function (a) { if (a.state === "active" && sectionPass(d, y, a.scope)) s[keyOf(a.phone)] = 1; }); return Object.keys(s).length; };
    var soonBy = function (y) { return d.access.filter(function (a) { return a.state === "active" && a.days_left !== null && a.days_left <= 7 && sectionPass(d, y, a.scope); }).length; };
    var lessonsLockedBy = function (y) { return (d.lesson_locks || []).filter(function (l) { return l.locked && yearPass(y, l.lesson); }).length; };
    var quizzesLockedBy = function (y) { return d.quizzes.filter(function (q) { return q.locked && yearPass(q.lesson ? y : "", q.lesson); }).length; };
    root.appendChild(el("div", { class: "dash-stats" }, [
      statCard(c.pending, "requests waiting for you", perYear(pendingBy)),
      statCard(Object.keys(people).length, "students with active access", perYear(peopleBy)),
      statCard(c.ending_soon, "ending within 7 days", perYear(soonBy)),
      statCard(c.lessons_locked, "lessons locked", perYear(lessonsLockedBy)),
      statCard(c.videos_locked + " / " + c.videos_open, "videos locked / open"),
      statCard(c.quizzes_locked, "quizzes currently locked", perYear(quizzesLockedBy)),
    ]));
    if ((STATE.tab === "bulk" && !isOwner()) || ((STATE.tab === "requests" || STATE.tab === "history") && isAsst())) STATE.tab = "access";
    root.appendChild(tabsNode(d));
    var panel = STATE.tab === "requests" ? requestsPanel(d)
      : STATE.tab === "access" ? accessPanel(d)
      : STATE.tab === "history" ? historyPanel(d)
      : STATE.tab === "lessons" ? lessonsPanel(d)
      : STATE.tab === "quizzes" ? quizzesPanel(d)
      : STATE.tab === "groups" ? groupsPanel(d)
      : STATE.tab === "bulk" ? bulkPanel(d)
      : grantPanel(d);
    root.appendChild(panel);
    window.scrollTo(0, y);
  }

  function renderError(message) {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-err" }, [message]));
  }

  function renderNeedsRelogin() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    var btn = el("button", { class: "qz-next", type: "button" }, ["Log out & sign in again \u2192"]);
    btn.addEventListener("click", function () { window.AuthEngine.clearSession(); location.reload(); });
    root.appendChild(el("div", { class: "dash-err" }, ["Your saved sign-in is missing a session token. Log in again to refresh it (phone and password stay the same)."]));
    root.appendChild(btn);
  }

  function renderLoading() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-loading-state", role: "status", "aria-live": "polite" }, [
      el("div", { class: "dash-loading-card" }, [
        el("div", { class: "dash-loading-art", "aria-hidden": "true" }, [el("span", { class: "dash-loading-ring" }), el("span", { class: "dash-loading-core" })]),
        el("div", { class: "dash-loading-copy" }, [
          el("h1", { class: "dash-loading-title" }, ["Loading lesson access"]),
          el("p", { class: "dash-loading-note" }, ["Reading payments, access and lessons", el("span", { class: "dash-loading-dots", "aria-hidden": "true" }, [el("i"), el("i"), el("i")])]),
        ]),
      ]),
    ]));
  }

  window.AuthEngine.mount("#authgate", function (session) {
    document.getElementById("authgate").remove();
    if (!session.session_token) { renderNeedsRelogin(); return; }
    // Convenience only: the server re-checks the caller on every call.
    window.StaffGuard.require(null, session).then(function (role) {
      if (!role) return;
      STATE.session = session; STATE.role = role;
      window.StaffGuard.applyVisibility(document, role);
      window.Draft.init({ page: "access", user: session.student_id || session.phone || "",
        send: function (a, p) { return api(Object.assign({ action: a }, p)).then(function (r) { if (r && r.ok === false) throw new Error(r.error || "Request failed."); return r; }); },
        afterSave: function () { if (Access.NEED_RELOAD && !window.Draft.pauseRefresh()) { Access.NEED_RELOAD = false; load(true); } } });
      window.Draft.onChange(function (n, why) {
        if (!STATE.data) return;
        if (why === "discard" || why === "discardAll") load(true);       // an unsent edit must not stay on screen
        else if (why === "restore") { reapplyStaged(); render(); }
      });
      load(false);
    });
  });
})(window.AccessPage = window.AccessPage || {});
