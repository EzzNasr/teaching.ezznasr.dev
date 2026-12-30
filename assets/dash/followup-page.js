/* Follow-up page: drawing the whole page, loading it and starting it. */
(function (Followup) {
  "use strict";

  var MOCK = Followup.MOCK, L = Followup.L, NONE_TAB = Followup.NONE_TAB, TODAY_TAB = Followup.TODAY_TAB,
      STATE = Followup.STATE, el = Followup.el, $ = Followup.$, clear = Followup.clear, pkOf = Followup.pkOf,
      loadTitles = Followup.loadTitles, yearOfStudent = Followup.yearOfStudent, yearLabel = Followup.yearLabel,
      yearKeys = Followup.yearKeys, api = Followup.api, errText = Followup.errText, isAsst = Followup.isAsst,
      reapplyStaged = Followup.reapplyStaged, toast = Followup.toast, allGroups = Followup.allGroups,
      currentGroup = Followup.currentGroup, visibleGroups = Followup.visibleGroups,
      visibleTabKeys = Followup.visibleTabKeys, computeView = Followup.computeView,
      renderYearBar = Followup.renderYearBar, guideBanner = Followup.guideBanner, renderTabs = Followup.renderTabs,
      selectTab = Followup.selectTab, writeHash = Followup.writeHash, readHashFilters = Followup.readHashFilters,
      updatedLine = Followup.updatedLine, nextSessionCard = Followup.nextSessionCard, rolesCard = Followup.rolesCard,
      settingsCard = Followup.settingsCard, borrowCard = Followup.borrowCard, noGroupsCard = Followup.noGroupsCard,
      groupActions = Followup.groupActions, bannerAndTiles = Followup.bannerAndTiles, listHead = Followup.listHead,
      renderRows = Followup.renderRows, openTemplates = Followup.openTemplates, openHelp = Followup.openHelp,
      todayOn = Followup.todayOn, eventsOf = Followup.eventsOf, heroCard = Followup.heroCard,
      alsoCard = Followup.alsoCard, applyPendingDone = Followup.applyPendingDone,
      flushPendingDone = Followup.flushPendingDone, WA = Followup.WA, waStatus = Followup.waStatus,
      renderToday = Followup.renderToday, readHashStep = Followup.readHashStep,
      applyHashStep = Followup.applyHashStep;

  Followup.renderPage = renderPage; Followup.refreshPage = refreshPage; Followup.load = load;

  // ---- render orchestration --------------------------------------------------------------------
  function renderLoading() {
    var r = clear($("fu-root"));
    for (var i = 0; i < 4; i++) r.appendChild(el("div", { class: "fu-skel", "aria-hidden": "true" }));
    r.appendChild(el("span", { class: "fu-dim", role: "status" }, ["جاري التحميل…"]));
  }
  function renderError(msg, retry) {
    var r = clear($("fu-root"));
    r.appendChild(el("div", { class: "fu-err", role: "alert", id: "fu-error" }, [msg]));
    if (retry) r.appendChild(el("div", { style: "margin-top:12px" }, [el("button", { class: "fu-btn primary", type: "button", onclick: retry }, ["حاول تاني"])]));
  }
  function renderPage() {
    var d = STATE.data, root = clear($("fu-root"));
    if (!d) return;
    updatedLine();
    if (STATE.tab === TODAY_TAB) {
      if (!todayOn()) { STATE.tab = visibleTabKeys()[0] || NONE_TAB; }
      else {
        if (STATE.year !== "all" && !visibleTabKeys().length) { root.appendChild(el("div", { class: "fu-empty", id: "fu-year-empty" }, ["مفيش طلاب " + yearLabel(STATE.year) + " لسه."])); return; }
        var fb0 = flagBanner(); if (fb0) root.appendChild(fb0);
        renderToday(root); return;
      }
    }
    var g = currentGroup();
    if (!g) { root.appendChild(el("div", { class: "fu-empty" }, ["مفيش جروبات لسه. أضف جروبات من لوحة Groups الأول."])); return; }
    if (STATE.year !== "all" && !visibleTabKeys().length) { root.appendChild(el("div", { class: "fu-empty", id: "fu-year-empty" }, ["مفيش طلاب " + yearLabel(STATE.year) + " لسه."])); return; }
    var V = STATE.view = computeView(g);
    if (d.lessons_error) root.appendChild(el("div", { class: "fu-warnbox", id: "fu-lessons-error", role: "alert" }, ["⚠️ تعذّر تحميل قائمة الدروس من GitHub — قد تكون القائمة ناقصة. (" + (typeof d.lessons_error === "string" ? d.lessons_error : "") + ")"]));
    var fb = flagBanner(); if (fb) root.appendChild(fb);
    var gb = guideBanner(); if (gb) root.appendChild(gb);
    var noGroups = g.unclassified && !visibleGroups().length;
    if (noGroups) root.appendChild(noGroupsCard());
    else if (g.unclassified) root.appendChild(borrowCard());
    var R = eventsOf(g);   // null when FollowupEvents is missing or for the unclassified tab -> old layout
    if (R) { root.appendChild(heroCard(g, V, R)); var ac0 = alsoCard(g, R); if (ac0) root.appendChild(ac0); }
    if (!noGroups && (!g.unclassified || (g.settings && g.settings.weekday !== null && g.settings.weekday !== undefined))) root.appendChild(nextSessionCard(g, V));
    if (!noGroups) root.appendChild(rolesCard(g, V));
    if (!g.unclassified) root.appendChild(settingsCard(g));
    if (!noGroups) root.appendChild(bannerAndTiles(V));
    if (!g.unclassified) root.appendChild(groupActions(g, V));
    root.appendChild(listHead(V));
    root.appendChild(el("div", { id: "fu-rows" }));
    renderRows(V);
  }
  // A Phase 2 switch is OFF on the server: say which Script Property to set instead of silently hiding the feature.
  function flagBanner() {
    var list = L().flagNotices ? L().flagNotices(STATE.data && STATE.data.flags) : [];
    if (!list.length) return null;
    var box = el("section", { class: "fu-warnbox fu-flagbanner", id: "fu-flag-banner", role: "alert" });
    box.appendChild(el("b", {}, ["⚠️ في ميزات متوقفة على السيرفر"]));
    list.forEach(function (n) {
      box.appendChild(el("div", { class: "fu-flagline", "data-flag": n.flag }, [n.feature + " متوقفة. ضيف ", el("bdi", { dir: "ltr", class: "fu-code" }, [n.property + " = 1"]), " في Apps Script ← Project Settings ← Script Properties."]));
    });
    box.appendChild(el("div", { class: "fu-dim" }, ["مفيش إعادة نشر مطلوبة. بعد ما تضيفها اضغط تحديث. (أو شغّل p3_setup_enable_followup_flags من محرر Apps Script مرة واحدة.)"]));
    box.appendChild(el("button", { class: "fu-btn", id: "fu-flag-reload", type: "button", onclick: function () { if (!STATE.loading) load(true).then(function () { toast("تم التحديث ✓"); }); } }, ["🔄 تحديث"]));
    return box;
  }
  function refreshPage() {
    var y = window.scrollY, ae = document.activeElement, id = ae && ae.id, keepQ = id === "fu-q";
    renderPage(); window.scrollTo(0, y);
    if (keepQ && $("fu-q")) $("fu-q").focus();
  }

  function load(quiet) {
    if (!quiet) renderLoading();
    STATE.loading = true; $("fu-refresh").style.opacity = ".6";
    return api({ action: "admin_followup_overview" }).then(function (data) {
      STATE.loading = false; $("fu-refresh").style.opacity = "";
      STATE.data = data; STATE.fetchedAt = Date.now(); WA.at = 0; waStatus();   // the phone state, ready before a walk-through opens
      if (STATE.year !== "all" && yearKeys().indexOf(STATE.year) < 0) STATE.year = "all";   // a remembered year that is not on this account's bar
      reapplyStaged();
      applyPendingDone();   // an advance staged but not saved yet stays "done" on screen
      var m = /student=(\d+)/.exec(location.hash), stepLink = false;
      if (!STATE.hashRead) { STATE.hashRead = true; readHashFilters(); if (!m) stepLink = applyHashStep(readHashStep()); }
      // a deep link to a student the year filter hides switches the filter back to "all"
      if (m && STATE.year !== "all" && data.students[m[1]] && yearOfStudent(data.students[m[1]]) !== STATE.year) { STATE.year = "all"; try { localStorage.setItem("fu-year", "all"); } catch (e) {} }
      var keys = visibleTabKeys();
      if (todayOn()) keys = [TODAY_TAB].concat(keys);
      if (!STATE.tab || keys.indexOf(STATE.tab) < 0) {
        // a fresh visit opens the Today inbox; a tab remembered in this browser session wins (reloads stay put)
        var t0 = null; try { t0 = sessionStorage.getItem("fu-tab"); } catch (e) {}
        STATE.tab = (t0 && keys.indexOf(t0) >= 0) ? t0 : (keys[0] || NONE_TAB);
      }
      if (stepLink && STATE.tab !== TODAY_TAB) { try { sessionStorage.setItem("fu-tab", STATE.tab); } catch (e) {} writeHash(); }
      if (!STATE.borrow || visibleGroups().every(function (g) { return g.key !== STATE.borrow; })) STATE.borrow = (visibleGroups()[0] || {}).key || null;
      if (m && !STATE.open && !quiet) {
        STATE.open = m[1];
        var hg = allGroups().filter(function (g) { return g.members.some(function (x) { return pkOf(x.phone) === m[1]; }); })[0];
        if (hg) STATE.tab = hg.key; else if ((data.unclassified || []).some(function (x) { return pkOf(x.phone) === m[1]; })) STATE.tab = NONE_TAB;
      }
      renderYearBar(); renderTabs(); refreshPage();
      if (m && STATE.open && !quiet) { var n = $("stu-" + STATE.open); if (n) n.scrollIntoView({ block: "start" }); }
    }, function (err) {
      STATE.loading = false; $("fu-refresh").style.opacity = "";
      if (quiet && STATE.data) { toast(errText(err), { err: true }); return; }
      renderError(errText(err), function () { load(false); });
    });
  }

  // ---- boot ------------------------------------------------------------------------------------
  function bindChrome() {
    $("fu-refresh").addEventListener("click", function () { if (!STATE.loading) load(true).then(function () { toast("تم التحديث ✓"); }); });
    $("fu-help").addEventListener("click", function () { openHelp(); });
    $("fu-templates").addEventListener("click", openTemplates);
    window.addEventListener("hashchange", function () {
      var m = /student=(\d+)/.exec(location.hash);
      if (STATE.data && m && STATE.open !== m[1]) { STATE.open = m[1]; refreshPage(); return; }
      // a Telegram "Open" link tapped while the page is already open (#g=…&step=… / #today)
      var hs = !m && STATE.data ? readHashStep() : null;
      if (hs && applyHashStep(hs)) { try { sessionStorage.setItem("fu-tab", STATE.tab); } catch (e) {} writeHash(); renderYearBar(); renderTabs(); renderPage(); window.scrollTo(0, 0); }
    });
  }
  function start(session, role) {
    STATE.session = session;
    STATE.role = role || (session && session.role) || "admin";
    // Language switch: draw the page again so times and day names follow (typed values and focus are kept).
    if (window.I18n) window.I18n.onChange(function () { if (STATE.data) window.I18n.redraw(function () { updatedLine(); renderYearBar(); renderTabs(); refreshPage(); }); });   // "assistant" / "sassistant" => hide the owner-and-teacher-only controls
    if (window.Draft) {
      window.Draft.init({ page: "followup", user: (session && (session.student_id || session.phone)) || "mock",
        send: function (a, p) { return api(Object.assign({ action: a }, p)); },
        afterSave: function () { if (Followup.NEED_RELOAD && !window.Draft.pauseRefresh()) { Followup.NEED_RELOAD = false; load(true).then(function () {
            var want = Followup.OPEN_AFTER_SAVE; Followup.OPEN_AFTER_SAVE = null;
            var g2 = want && allGroups().filter(function (x) { return x.group.toLowerCase() === want.toLowerCase(); })[0];
            if (g2) selectTab(g2.key);
            toast("تم التحديث ✓");
          }); } } });
      window.Draft.onChange(function (n, why) {
        if (!STATE.data) return;
        if (why === "save") flushPendingDone(false);                              // restored drafts have no callbacks
        if (why === "discard" || why === "discardAll") { flushPendingDone(true); load(true); }                 // an unsent edit must not stay on screen: re-read the server
        else if (why === "restore") { reapplyStaged(); refreshPage(); }
      });
    }
    $("fu-refresh").hidden = false; $("fu-templates").hidden = isAsst();   // templates: owner and teachers only (assistants are denied)
    if (MOCK) $("fu-mock").hidden = false;
    loadTitles().then(function () { load(false); });
  }
  function loadScript(src) {
    return new Promise(function (res, rej) { var s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = function () { rej(new Error("لم يتم تحميل " + src)); }; document.head.appendChild(s); });
  }
  function boot() {
    bindChrome();
    var missing = [];
    if (!window.FollowupLogic) missing.push("assets/followup-logic.js");
    if (!window.FollowupTemplates) missing.push("assets/followup-templates.js");
    if (missing.length) { renderError("ملفات ناقصة: " + missing.join("، ") + " — شغّل Chunk 3 / Chunk 4 أو ادمجهم الأول."); return; }
    if (MOCK) { start(null); return; }
    clear($("fu-root")).appendChild(el("span", { class: "fu-dim" }, ["جاري التحقق من تسجيل الدخول…"]));
    loadScript("/assets/auth.js").then(function () {
      window.AuthEngine.mount("#authgate", function (session) {
        var gate = $("authgate"); if (gate) gate.remove();
        if (!session.session_token) {
          var btn = el("button", { class: "fu-btn primary", type: "button", onclick: function () { window.AuthEngine.clearSession(); location.reload(); } }, ["سجّل خروج وادخل تاني ←"]);
          var r = clear($("fu-root")); r.appendChild(el("div", { class: "fu-err" }, ["تسجيل الدخول المحفوظ ناقصه رمز الجلسة. ادخل تاني (الرقم والباسورد زي ما هم)."])); r.appendChild(btn); return;
        }
        // Convenience only: the server re-checks on every call. Assistants (role) are allowed in.
        window.StaffGuard.require(null, session).then(function (role) { if (role) start(session, role); });
      }, { staff: true });
    }, function (e) { renderError(e.message); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})(window.FollowupPage = window.FollowupPage || {});
