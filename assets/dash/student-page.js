/* Student page: drawing the whole page, its loading and error states, and starting it. */
(function (Student) {
  "use strict";

  var x = Student.x, el = Student.el, isExcluded = Student.isExcluded, dedupeQuiz = Student.dedupeQuiz,
      dedupeSubs = Student.dedupeSubs, nQ = Student.nQ, makeR = Student.makeR, renderStats = Student.renderStats,
      renderReviewSection = Student.renderReviewSection, renderQuizSection = Student.renderQuizSection,
      renderSubmissionsSection = Student.renderSubmissionsSection, initials = Student.initials,
      renderTabs = Student.renderTabs;

  // What the page is currently showing, so a language switch can redraw it.
  var view = { kind: "none", session: null, data: null, msg: "" };

  function renderDashboard(session, rawData) {
    makeR();
    var quizRows = dedupeQuiz(rawData.quiz_results).filter(function (r) { return !isExcluded(r.lesson); });
    var subRows = dedupeSubs(rawData.submissions).filter(function (r) { return !isExcluded(r.lesson); });
    Student.R.registerLessons(quizRows);
    var tree = Student.R.buildTree(quizRows, subRows);
    var nRev = Student.R.totalToReview(tree);

    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;

    var nm = session.student_name;
    var sub = !quizRows.length ? x("خلّص أول كويز وهيظهر تقدّمك هنا.", "Finish your first quiz and your progress shows up here.")
      : nRev ? x(nQ(nRev) + " محتاج مراجعة — ابدأ من تبويب مراجعة الغلطات.", nQ(nRev) + " worth another look — start with Review by chapter.")
      : x("مفيش حاجة للمراجعة دلوقتي. شغل ممتاز!", "Nothing to review right now. Nice work.");
    root.appendChild(el("div", { class: "dash-head" }, [
      el("div", { class: "dash-head-id" }, [
        el("div", { class: "d-avatar", "aria-hidden": "true" }, [initials(nm)]),
        el("div", {}, [
          el("h1", { dir: "auto" }, [x("أهلاً" + (nm ? " يا " + nm : ""), "Hi" + (nm ? ", " + nm : " there"))]),
          el("p", {}, [sub]),
        ]),
      ]),
    ]));

    root.appendChild(renderStats(quizRows, subRows, nRev));
    root.appendChild(renderTabs({ review: nRev, quizzes: quizRows.length, assignments: subRows.length }));
    root.appendChild(renderReviewSection(tree));
    root.appendChild(renderQuizSection(quizRows));
    root.appendChild(renderSubmissionsSection(subRows));
  }

  function renderError(message) {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-err", role: "alert" }, [message || x("ماقدرناش نحمّل لوحتك. جرّب تحدّث الصفحة.", "We couldn't load your dashboard. Try refreshing the page.")]));
  }

  function renderNeedsRelogin() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    var btn = el("button", { class: "qz-next", type: "button" }, [x("تسجيل الخروج والدخول من جديد", "Sign out and sign in again")]);
    btn.addEventListener("click", function () {
      window.AuthEngine.clearSession();
      location.reload();
    });
    root.appendChild(el("div", { class: "dash-err", role: "alert", style: "margin-bottom:14px" }, [
      x("جلسة الدخول المحفوظة ناقصة (بتحصل مرة واحدة لمن سجّل دخوله قبل تحديث النظام). سجّل دخولك تاني لتحديثها — رقم الموبايل والباسورد زي ما هم.",
        "Your saved sign-in is incomplete (this happens once for anyone who signed in before the system update). Sign in again to refresh it — your phone number and password are unchanged.")
    ]));
    root.appendChild(btn);
  }

  function renderLoading() {
    var root = document.getElementById("dashboard");
    root.innerHTML = "";
    root.hidden = false;
    root.appendChild(el("div", { class: "dash-loading", role: "status", "aria-live": "polite", "aria-label": x("جاري تحميل لوحتك", "Loading your dashboard") }, [
      el("div", { class: "dash-loading-card" }, [
        el("div", { class: "dash-loader-orbit", "aria-hidden": "true" }),
        el("h1", { class: "dash-loading-title" }, ["Loading your dashboard"]),
        el("p", { class: "dash-loading-copy" }, [x("بنجمّع الكويزات والواجبات بتاعتك…", "Gathering your quizzes, progress and assignments…")]),
        el("div", { class: "dash-loading-skeleton", "aria-hidden": "true" }, [
          el("div", { class: "dash-skeleton-line" }),
          el("div", { class: "dash-skeleton-line" }),
          el("div", { class: "dash-skeleton-line" }),
        ]),
      ]),
    ]));
  }

  function redraw() {
    if (view.kind === "dash") renderDashboard(view.session, view.data);
    else if (view.kind === "loading") renderLoading();
    else if (view.kind === "error") renderError(view.msg);
    else if (view.kind === "relogin") renderNeedsRelogin();
  }
  // Staff who open their own student page (?view=student) get a way back to their start page.
  var STAFF = { teacher: 1, assistant: 1, sassistant: 1 };
  function staffLinks(role) {
    var host = document.getElementById("dashboard");
    if (!host || document.getElementById("staff-links")) return;
    var d = document.createElement("div");
    d.id = "staff-links"; d.dir = "rtl"; d.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;margin:12px 0";
    var G = window.StaffGuard;
    [[G ? G.homeOf(role) : "staff.html", "← شغل النهارده"]].forEach(function (l) {
      var a = document.createElement("a"); a.href = l[0]; a.textContent = l[1]; a.className = "btn"; d.appendChild(a);
    });
    host.parentNode.insertBefore(d, host);
  }
  window.PageLang.on(redraw);
  window.PageLang.apply();

  window.AuthEngine.mount("#authgate", function (session) {
    document.getElementById("authgate").remove();
    if (!session.session_token) {
      view.kind = "relogin"; redraw();
      return;
    }
    // Convenience redirect only; every staff page re-checks is_admin server-side. The owner starts on «شغل النهارده».
    if (session.is_admin) {
      location.href = "staff.html";
      return;
    }
    // Staff land on «شغل النهارده» (staff.html, Dec 2026); "?view=student" lets them
    // open their own student page. Convenience only: every staff page re-checks the role on the server.
    var G = window.StaffGuard, asStudent = /[?&]view=student\b/.test(location.search);
    if (G && STAFF[G.roleOf(session)] && !asStudent) { location.href = G.homeOf(G.roleOf(session)); return; }
    // Sign-in does not say who is staff, so ask the server once (again after 6 hours) while the page loads.
    var CHECK_KEY = "teaching_role_checked", checked = "";
    try { checked = localStorage.getItem(CHECK_KEY) || ""; } catch (e) { /* storage unavailable: just ask */ }
    var parts = checked.split("|");
    if (G && !asStudent && !(parts[0] === session.session_token && Date.now() - Number(parts[1] || 0) < 6 * 3600 * 1000)) {
      G.refresh(session).then(function (role) {
        if (!role) return;
        try { localStorage.setItem(CHECK_KEY, session.session_token + "|" + Date.now()); } catch (e) { /* ignore */ }
        if (STAFF[role]) location.href = G.homeOf(role);
      });
    }
    view.kind = "loading"; redraw();
    Student.SESSION = session;
    window.AuthEngine.getMyResults(session)
      .then(function (data) { view = { kind: "dash", session: session, data: data }; redraw(); if (G && STAFF[G.roleOf(session)]) staffLinks(G.roleOf(session)); })
      .catch(function (err) { view = { kind: "error", msg: err && err.message ? err.message : "" }; redraw(); });
  }, { staff: true });
})(window.StudentPage = window.StudentPage || {});
