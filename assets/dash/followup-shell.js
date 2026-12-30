/* Follow-up page: saving attendance and group settings, the year bar and the group tabs. */
(function (Followup) {
  "use strict";

  var MOCK = Followup.MOCK, NONE_TAB = Followup.NONE_TAB, TODAY_TAB = Followup.TODAY_TAB, STATE = Followup.STATE,
      el = Followup.el, $ = Followup.$, clear = Followup.clear, clone = Followup.clone, pkOf = Followup.pkOf,
      yearOfStudent = Followup.yearOfStudent, yearLabel = Followup.yearLabel, yearKeys = Followup.yearKeys,
      setYear = Followup.setYear, hhmm = Followup.hhmm, fmtTime12 = Followup.fmtTime12, dmOf = Followup.dmOf,
      errText = Followup.errText, stageOp = Followup.stageOp, toast = Followup.toast, studentOf = Followup.studentOf,
      yearPass = Followup.yearPass, visibleMembers = Followup.visibleMembers, visibleGroups = Followup.visibleGroups,
      visibleTabKeys = Followup.visibleTabKeys, everyone = Followup.everyone;

  Followup.setAttendance = setAttendance; Followup.saveGroup = saveGroup;
  Followup.renderYearBar = renderYearBar; Followup.guideBanner = guideBanner; Followup.renderTabs = renderTabs;
  Followup.selectTab = selectTab; Followup.writeHash = writeHash; Followup.readHashFilters = readHashFilters;
  Followup.updatedLine = updatedLine;

  // ---- actions: attendance / group save / templates --------------------------------------------
  function setAttendance(g, items, opts) {
    opts = opts || {};
    var lesson = g.settings.current_lesson;
    if (!lesson) { toast("اختار الحصة الحالية الأول", { err: true }); return Promise.resolve(); }
    var facts = STATE.data.facts, prev = {};
    items.forEach(function (it) {
      var k = pkOf(it.phone); facts[k] = facts[k] || {}; var f = facts[k][lesson] = facts[k][lesson] || { can_watch: true, attendance: null, watch_pct: null, quiz: { taken: false }, quiz_open: true, homework: { submitted: false } };
      prev[k] = { att: f.attendance, can: f.can_watch, qo: f.quiz_open };
      f.attendance = it.mode || null;
      if (it.mode === "center") { f.can_watch = true; f.quiz_open = true; }
    });
    Followup.refreshPage();
    var payload = { lesson: lesson, items: items, grant: true };
    if (opts.week_confirm) { payload.week_confirm = opts.week_confirm; payload.bulk = true; }
    var id = "att:" + lesson + ":" + items.map(function (it) { return pkOf(it.phone); }).sort().join(",");
    var one = items.length === 1;
    var who = one ? ((STATE.data.students[pkOf(items[0].phone)] || {}).name || "") : items.length + " طالب";
    function rollback() {
      items.forEach(function (it) { var k = pkOf(it.phone), f = (facts[k] || {})[lesson]; if (f && prev[k]) { f.attendance = prev[k].att; f.can_watch = prev[k].can; f.quiz_open = prev[k].qo; } });
      Followup.refreshPage();
    }
    stageOp({ id: id, label: "Attendance · " + who + " · " + (items[0].mode || "none"), action: "admin_followup_set_attendance", payload: payload,
      onSaved: function (res) {
        (res.results || []).forEach(function (r) { var f = (facts[pkOf(r.phone)] || {})[lesson]; if (f) { f.can_watch = r.can_watch; f.quiz_open = r.quiz_open; } });
        Followup.refreshPage();
      },
      onFailed: function (res) { rollback(); toast(errText(new Error((res && res.error) || "")), { err: true }); } });
    if (!opts.silent) {
      var modeTxt = items[0].mode === "center" ? "سنتر" : (items[0].mode === "online" ? "أونلاين" : "غير محدد");
      // Center = free unlock until Friday: keep telling the teacher when it ends (as before the Save button).
      var wkE = STATE.data.week, exp = (items.some(function (it) { return it.mode === "center"; }) && wkE && wkE.end) ? " — ينتهي يوم الجمعة " + dmOf(wkE.end) : "";
      toast("جاهز للحفظ: " + who + ": " + modeTxt + exp, { undo: function () {
        if (window.Draft.has(id)) { window.Draft.discard(id); rollback(); return; }
        var wk = STATE.data.week;
        setAttendance(g, items.map(function (it) { var k = pkOf(it.phone); return { phone: it.phone, mode: (prev[k] && prev[k].att) || "" }; }), { silent: true, week_confirm: wk && wk.start });
      } });
    }
    return Promise.resolve();
  }
  function saveGroup(g, patch, opts) {
    opts = opts || {};
    var real = g.unclassified ? null : g;
    if (!real) return Promise.resolve();
    var before = clone(real.settings), s = Object.assign({}, real.settings, patch);
    real.settings = s; Followup.refreshPage();
    var payload = Object.assign({ group: real.group }, s);
    stageOp({ id: "group:" + real.group, label: "Group settings · " + real.group, action: "admin_followup_save_group", payload: payload,
      onSaved: function (res) {
        if (res.settings) real.settings = res.settings;
        if (opts.reload) Followup.NEED_RELOAD = true;
        Followup.refreshPage(); if (!opts.quiet) toast("تم الحفظ ✓");
        if (opts.onSaved) { try { opts.onSaved(res); } catch (e) { console.error(e); } }   // e.g. the advance card marks its step done only now
      },
      onFailed: function (res) { real.settings = before; Followup.refreshPage(); toast(errText(new Error((res && res.error) || "")), { err: true }); if (opts.onFailed) { try { opts.onFailed(res); } catch (e) { console.error(e); } } } });
    return Promise.resolve();
  }

  // ---- rendering: global year bar ---------------------------------------------------------------
  function renderYearBar() {
    var bar = $("fu-year"); if (!bar) return;
    clear(bar);
    var d = STATE.data;
    if (!d) { bar.hidden = true; return; }
    bar.hidden = false;
    var all = everyone(), counts = { all: all.length }, unknown = 0;
    all.forEach(function (m) { var y = yearOfStudent(studentOf(m)); if (y) counts[y] = (counts[y] || 0) + 1; else unknown++; });
    var seg = el("div", { class: "fu-yseg", role: "radiogroup", "aria-label": "السنة الدراسية" });
    ["all"].concat(yearKeys()).forEach(function (k) {
      seg.appendChild(el("button", { type: "button", role: "radio", "aria-checked": String(STATE.year === k), "data-year": k, onclick: function () { if (STATE.year !== k) setYear(k); } },
        [yearLabel(k), el("small", {}, [String(counts[k] || 0)])]));
    });
    bar.appendChild(seg);
    if (STATE.year !== "all") bar.appendChild(el("div", { class: "fu-yhint", id: "fu-yhint" }, [
      "المعروض دلوقتي لطلاب " + yearLabel(STATE.year) + " بس: الجروبات، الطلاب، والدروس." + (unknown ? " (" + unknown + " طالب بدون سنة مش ظاهرين — اختار «الكل».)" : "")]));
  }

  // ---- first-visit banner ----------------------------------------------------------------------
  function guideBanner() {
    var seen = false; try { seen = localStorage.getItem("fu-guide-seen") === "1"; } catch (e) {}
    if (seen || MOCK) return null;
    function dismiss() { try { localStorage.setItem("fu-guide-seen", "1"); } catch (e) {} Followup.refreshPage(); }
    return el("section", { class: "fu-card fu-guidebanner", id: "fu-guidebanner" }, [
      el("div", { class: "fu-big" }, ["👋 أول مرة تستخدم الصفحة؟"]),
      el("div", { class: "fu-dim", style: "margin:4px 0 12px" }, ["اختار السنة من فوق وبعدين الجروب. الدليل القصير بيشرح الخطوات في دقيقة."]),
      el("div", { class: "fu-btns two" }, [
        el("button", { class: "fu-btn primary", type: "button", id: "fu-guide-open", onclick: function () { dismiss(); Followup.openHelp(); } }, ["📖 افتح الدليل"]),
        el("button", { class: "fu-btn", type: "button", id: "fu-guide-hide", onclick: dismiss }, ["إخفاء"]),
      ]),
    ]);
  }

  // ---- rendering: shell ------------------------------------------------------------------------
  function renderTabs() {
    var nav = clear($("fu-tabs")), d = STATE.data;
    if (!d) { nav.hidden = true; return; }
    nav.hidden = false;
    function tab(key, label, n, dot) {
      var kids = [label, el("small", {}, ["· " + n])];
      if (dot) kids.push(el("span", { class: "fu-dot " + dot.tone, "data-dot": dot.tone, "aria-label": dot.label, title: dot.label }));
      var b = el("button", { class: "fu-tab", type: "button", role: "tab", "aria-selected": String(STATE.tab === key), "data-tab": key, onclick: function () { selectTab(key); } }, kids);
      nav.appendChild(b);
    }
    if (Followup.todayOn()) {   // the Today inbox comes first, with a badge = groups that need something now
      var tc = Followup.todayCount();
      nav.appendChild(el("button", { class: "fu-tab fu-tab-today", type: "button", role: "tab", "aria-selected": String(STATE.tab === TODAY_TAB), "data-tab": TODAY_TAB, onclick: function () { selectTab(TODAY_TAB); } },
        [tc ? el("span", { class: "fu-badge", "data-badge": String(tc), "aria-label": tc + " جروب محتاج حاجة" }, [String(tc)]) : null, "📋 اليوم"]));
    }
    visibleGroups().forEach(function (g) {
      var due = Followup.v2On() ? Followup.dueList(Followup.eventsOf(g)) : [], dot = null;
      if (due.length) {
        var red = due.some(function (e) { return Followup.EV[e.key].tone === "red"; });
        dot = { tone: red ? "red" : "amber", label: due.length + (due.length === 1 ? " خطوة مستنية" : " خطوات مستنية") };
      }
      tab(g.key, g.group, visibleMembers(g).length, dot);
    });
    if (visibleTabKeys().indexOf(NONE_TAB) >= 0) tab(NONE_TAB, "طلاب غير مصنفين", (d.unclassified || []).filter(yearPass).length);
  }
  function selectTab(key, keepStep) {
    STATE.tab = key; STATE.open = null; STATE.filter = "all"; STATE.q = ""; STATE.lessonQ = {}; STATE.contact = "all"; STATE.sort = "default";
    STATE.focus = null; if (!keepStep) STATE.step = null;
    try { sessionStorage.setItem("fu-tab", key); } catch (e) {}
    writeHash(); renderTabs(); Followup.renderPage(); window.scrollTo(0, 0);
    var t = document.querySelector(".fu-tab[aria-selected='true']"); if (t && t.scrollIntoView) try { t.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) {}
  }
  function writeHash() {
    var parts = [];
    if (STATE.tab === TODAY_TAB) parts.push("today");
    if (STATE.open) parts.push("student=" + STATE.open);
    if (STATE.contact !== "all") parts.push("cf=" + STATE.contact);
    if (STATE.sort === "nc") parts.push("sort=nc");
    var h = parts.length ? "#" + parts.join("&") : "";
    try { history.replaceState(null, "", location.pathname + location.search + h); } catch (e) {}
  }
  // restore the contact filter / sort from a shared link (first load only)
  function readHashFilters() {
    var c = /[#&]cf=(pending|contacted)\b/.exec(location.hash), s0 = /[#&]sort=nc\b/.test(location.hash);
    STATE.contact = c ? c[1] : "all"; STATE.sort = s0 ? "nc" : "default";
  }
  function updatedLine() {
    var n = $("fu-updated");
    n.textContent = STATE.data ? "آخر تحديث " + fmtTime12(hhmm(new Date(STATE.fetchedAt)), "ar") + (MOCK ? " · تجربة" : "") : "";
  }
})(window.FollowupPage = window.FollowupPage || {});
