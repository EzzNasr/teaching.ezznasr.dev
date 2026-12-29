/* Lesson access page: choosing students (tick lists) and the one-group-per-student rule. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, api = Access.api, pretty = Access.pretty, scopeInfo = Access.scopeInfo,
      lessonYearSelect = Access.lessonYearSelect, scopeOptionNodes = Access.scopeOptionNodes,
      refillSelect = Access.refillSelect, plural = Access.plural, setToast = Access.setToast,
      refreshToast = Access.refreshToast, run = Access.run, load = Access.load, termControls = Access.termControls,
      cancelBtn = Access.cancelBtn;

  Access.groupApplyPanel = groupApplyPanel; Access.studentPicker = studentPicker;
  Access.rosterEmptyText = rosterEmptyText; Access.rosterOptions = rosterOptions; Access.runAdd = runAdd;
  Access.loadDuplicates = loadDuplicates; Access.duplicatesBanner = duplicatesBanner;

  // ---- GROUPS -------------------------------------------------------------------------------------------

  function groupApplyPanel(d, g, mode) {
    var isQuiz = mode === "quiz-grant" || mode === "quiz-revoke";
    var isGrant = mode === "grant" || mode === "quiz-grant";

    // Year filter narrows the dropdown in place, so the duration etc. the teacher already set survives.
    var gy = STATE.filters.groupScope;
    // Quiz gate is per-lesson only (no folder/site-wide wildcard) \u2014 mirrors the Quizzes sheet.
    var scopeOpts = { lessonsOnly: isQuiz, placeholder: isQuiz ? "Choose a lesson\u2026" : "Choose\u2026" };
    var scopeSel = el("select", { class: "ac-input" }, scopeOptionNodes(d, gy.year, scopeOpts));
    var yearSel = lessonYearSelect(gy.year);
    yearSel.addEventListener("change", function () {
      gy.year = yearSel.value;
      refillSelect(scopeSel, scopeOptionNodes(d, gy.year, scopeOpts));
      update();
    });
    var preview = el("div", { class: "ac-preview" });
    var go, term;
    function describeWhat(scope) { return isQuiz ? "the \u201c" + pretty(scope) + "\u201d quiz" : scopeInfo(scope).title; }
    function update() {
      if (isGrant) {
        var t = term.term();
        preview.textContent = scopeSel.value ? "Every member of \u201c" + g.group + "\u201d (" + g.members.length + ") will be able to " + (isQuiz ? "open and submit " + describeWhat(scopeSel.value) + " even while it's locked for everyone else, " : "watch " + describeWhat(scopeSel.value) + " ") + term.describe(d.today, "") + "." : "Choose what this unlocks.";
        go.disabled = !(scopeSel.value && t);
      } else {
        preview.textContent = scopeSel.value ? "Removes " + (isQuiz ? "the early-access override for " : "access to ") + describeWhat(scopeSel.value) + " from every member of \u201c" + g.group + "\u201d (only members who currently have it)." : "Choose what to take away.";
        go.disabled = !scopeSel.value;
      }
    }
    scopeSel.addEventListener("change", update);
    if (isGrant) {
      term = termControls("gap-" + g.group, update, "30");
      go = el("button", { class: "ac-btn primary", type: "button" }, [isQuiz ? "Give the group quiz access" : "Give the group access"]);
      go.addEventListener("click", function () {
        var t = term.term();
        go.disabled = true;
        var action = isQuiz ? "admin_group_grant_quiz_access" : "admin_group_grant_access";
        var payload = isQuiz ? { action: action, group: g.group, lesson: scopeSel.value } : { action: action, group: g.group, scope: scopeSel.value };
        run(Object.assign(payload, t),
          function (r) { return "Gave " + r.count + " " + (r.count === 1 ? "member" : "members") + " of \u201c" + g.group + "\u201d " + (isQuiz ? "quiz access to " + describeWhat(r.lesson) : "access to " + scopeInfo(r.scope).title) + (r.expires_at ? " until " + r.expires_at : ", no end date") + "."; }, go);
      });
    } else {
      go = el("button", { class: "ac-btn danger solid", type: "button" }, ["Revoke from the whole group"]);
      go.addEventListener("click", function () {
        go.disabled = true;
        var action = isQuiz ? "admin_group_revoke_quiz_access" : "admin_group_revoke_access";
        var payload = isQuiz ? { action: action, group: g.group, lesson: scopeSel.value } : { action: action, group: g.group, scope: scopeSel.value };
        run(payload,
          function (r) { return "Removed " + (isQuiz ? "quiz access to " + describeWhat(r.lesson) : "access to " + scopeInfo(r.scope).title) + " from " + r.removed_students + " " + (r.removed_students === 1 ? "member" : "members") + " of \u201c" + g.group + "\u201d."; }, go);
      });
    }
    update();
    return el("div", { class: "ac-panel" }, [
      el("p", {}, [el("b", {}, [isGrant ? "Give the whole group " + (isQuiz ? "quiz access." : "access.") : "Revoke the whole group's " + (isQuiz ? "quiz access." : "access.")]), isGrant ? " Applies to every current member, and to anyone you add to the group later (ending on the same date)." : " A member who doesn't have this is simply skipped. Students added later won\u2019t get it either."]),
      el("div", { class: "ac-row" }, [el("label", {}, ["Year", yearSel]), el("label", {}, [isQuiz ? "Which quiz" : "What", scopeSel])]),
      isGrant ? term.node : null, preview,
      el("div", { class: "ac-actions" }, [go, cancelBtn()]),
    ]);
  }

  // A dropdown checklist of students: search, tick any number, "select all shown".
  // options: [{ phone, name, sub }]. Selection lives in the closure, so typing in the
  // search box never loses ticks. onChange(count) fires on every change.
  function studentPicker(options, opts) {
    opts = opts || {};
    var chosen = {};
    var count = 0;
    var summaryLabel = el("span", {}, [opts.placeholder || "Choose students\u2026"]);
    var summary = el("summary", { class: "ac-input" }, [summaryLabel]);
    var search = el("input", { class: "ac-input", type: "search", placeholder: "Search name, phone or year\u2026", "aria-label": "Search students" });
    var counter = el("span", {}, ["0 selected"]);
    var rows = options.map(function (o) {
      var box = el("input", { type: "checkbox", value: o.phone });
      var row = el("label", { class: "ac-pickitem", "data-q": ((o.name || "") + " " + o.phone + " " + (o.sub || "")).toLowerCase() },
        [box, el("span", {}, [o.name || "No name", el("small", {}, [o.phone + (o.sub ? "  \u00b7  " + o.sub : "")])])]);
      box.addEventListener("change", function () { if (box.checked) chosen[o.phone] = 1; else delete chosen[o.phone]; refresh(); });
      return { row: row, box: box, phone: o.phone, year: o.year || "" };
    });
    function refresh() {
      count = Object.keys(chosen).length;
      counter.textContent = count + " selected";
      summaryLabel.textContent = count ? plural(count, "student") + " selected" : (opts.placeholder || "Choose students\u2026");
      if (opts.onChange) opts.onChange(count);
    }
    function shown() { return rows.filter(function (r) { return !r.row.hidden; }); }
    // Year filter (Senior 1 / Senior 2 / ...), built from the years that actually occur in this list.
    var yc = {}, noneCount = 0;
    options.forEach(function (o) { if (o.year) yc[o.year] = (yc[o.year] || 0) + 1; else noneCount++; });
    var yearKeys = Object.keys(yc).sort();
    var yearSel = options.length && (yearKeys.length || noneCount)
      ? el("select", { class: "ac-input", "aria-label": "Filter students by year", "data-roster-year": "" },
          [el("option", { value: "" }, ["All years (" + options.length + ")"])]
            .concat(yearKeys.map(function (y) { return el("option", { value: y }, [y + " (" + yc[y] + ")"]); }))
            .concat(noneCount ? [el("option", { value: "__none__" }, ["No year set (" + noneCount + ")"])] : []))
      : null;
    function applyFilter() {
      var q = search.value.trim().toLowerCase(), yf = yearSel ? yearSel.value : "";
      rows.forEach(function (r) {
        var hide = (q && r.row.getAttribute("data-q").indexOf(q) === -1) || (yf && (yf === "__none__" ? r.year : r.year !== yf));
        r.row.hidden = !!hide;
      });
    }
    search.addEventListener("input", applyFilter);
    if (yearSel) yearSel.addEventListener("change", applyFilter);
    var all = el("button", { class: "ac-btn", type: "button" }, ["Select all shown"]);
    var none = el("button", { class: "ac-btn", type: "button" }, ["Clear"]);
    var doneBtn = el("button", { class: "ac-btn primary", type: "button", "data-pick-done": "" }, ["Done"]);
    all.addEventListener("click", function () { shown().forEach(function (r) { r.box.checked = true; chosen[r.phone] = 1; }); refresh(); });
    none.addEventListener("click", function () { rows.forEach(function (r) { r.box.checked = false; }); chosen = {}; refresh(); });
    var list = el("div", { class: "ac-picklist" }, rows.length ? rows.map(function (r) { return r.row; })
      : [el("p", { class: "ac-hint" }, [opts.empty || "No students to show."])]);
    var panel = el("div", { class: "ac-pickpanel" }, [search, yearSel, el("div", { class: "ac-picktools" }, [all, none, counter, doneBtn]), list]);
    var box = el("details", { class: "ac-pick" }, [summary, panel]);
    doneBtn.addEventListener("click", function () { box.open = false; try { summary.focus(); } catch (e) { /* ignore */ } });
    box.addEventListener("toggle", function () {
      var sec = box.closest ? box.closest(".dash-section") : null;
      if (sec) sec.classList.toggle("has-open-pick", box.open);
      if (box.open) closeOpenPickers(box);   // only one picker open at a time
    });
    watchPickers();
    return {
      node: box,
      selected: function () { return Object.keys(chosen); },
      reset: function () { rows.forEach(function (r) { r.box.checked = false; }); chosen = {}; refresh(); },
    };
  }

  // The pickers are <details> dropdowns: close them on a click outside, on Escape, and when another one opens.
  // One set of document listeners for every picker on the page (pickers are rebuilt on each render).
  function closeOpenPickers(except) {
    Array.prototype.forEach.call(document.querySelectorAll("details.ac-pick[open]"), function (d) { if (d !== except) d.open = false; });
  }
  Access.pickersWatched = false;
  function watchPickers() {
    if (Access.pickersWatched) return;
    Access.pickersWatched = true;
    document.addEventListener("click", function (e) {
      var inside = e.target && e.target.closest ? e.target.closest("details.ac-pick") : null;
      closeOpenPickers(inside);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var open = document.querySelector("details.ac-pick[open]");
      if (!open) return;
      open.open = false;
      var sm = open.querySelector("summary"); if (sm) try { sm.focus(); } catch (err) { /* ignore */ }
    });
  }

  function rosterEmptyText(d, fallback) {
    return d.roster === undefined
      ? "The student list didn\u2019t come from the server. Paste the new Code.gs into Apps Script, deploy a New version, then reload this page."
      : fallback;
  }
  function rosterOptions(d, exceptPhones) {
    var skip = {};
    (exceptPhones || []).forEach(function (p) { skip[Access.keyOf(p)] = 1; });
    return (d.roster || []).filter(function (r) { return !skip[Access.keyOf(r.phone)]; })
      .map(function (r) {
        var inGroup = groupNameOf(d, r.phone);   // a student can be in one group only, so show where they are
        return { phone: r.phone, name: r.name, sub: [r.year, inGroup ? "in \u201c" + inGroup + "\u201d" : ""].filter(Boolean).join("  \u00b7  "), year: r.year || "" };
      });
  }
  // ---- one group per student ----------------------------------------------------------
  function groupKeyOf(name) { return String(name == null ? "" : name).trim().replace(/\s+/g, " ").toLowerCase(); }
  // The group a student is in right now ("" = none). If legacy data has them in several, the first.
  function groupNameOf(d, phone, exceptGroup) {
    var k = Access.keyOf(phone), skip = groupKeyOf(exceptGroup), found = "";
    (d.groups || []).some(function (g) {
      if (skip && groupKeyOf(g.group) === skip) return false;
      if ((g.members || []).some(function (m) { return Access.keyOf(m.phone) === k; })) { found = g.group; return true; }
      return false;
    });
    return found;
  }
  // Students in `phones` who are in a group OTHER than `group`: [{phone, name, from}]
  function otherGroupConflicts(d, group, phones) {
    var seen = {}, out = [];
    phones.forEach(function (p) {
      var k = Access.keyOf(p); if (seen[k]) return; seen[k] = 1;
      var inThis = (d.groups || []).some(function (g) { return groupKeyOf(g.group) === groupKeyOf(group) && (g.members || []).some(function (m) { return Access.keyOf(m.phone) === k; }); });
      var from = groupNameOf(d, p, group);
      if (!from || inThis) return;
      var r = (d.roster || []).filter(function (x) { return Access.keyOf(x.phone) === k; })[0];
      out.push({ phone: p, name: r ? r.name : "", from: from });
    });
    return out;
  }
  function moveQuestion(conf, group) {
    if (conf.length === 1) return (conf[0].name || conf[0].phone) + " is in \u201c" + conf[0].from + "\u201d. A student can be in one group only.\n\nMove them to \u201c" + group + "\u201d?";
    return conf.length + " of these students are already in another group (" + conf.slice(0, 3).map(function (c) { return (c.name || c.phone) + " in \u201c" + c.from + "\u201d"; }).join(", ") + (conf.length > 3 ? ", \u2026" : "") + "). A student can be in one group only.\n\nMove them to \u201c" + group + "\u201d?";
  }
  function movedText(res) {
    return res && res.moved && res.moved.length ? " Moved from another group: " + res.moved.map(function (m) { return (m.name || m.phone) + " (from \u201c" + m.from + "\u201d)"; }).join(", ") + "." : "";
  }
  // admin_group_add with the one-group rule: ask before moving someone (from what this page already knows), and if the
  // server still says in_other_group (the data changed since the page loaded) ask then and retry with move:true.
  function runAdd(d, payload, okText, btn) {
    var conf = payload.move ? [] : otherGroupConflicts(d, payload.group, payload.phones);
    if (conf.length) {
      if (!window.confirm(moveQuestion(conf, payload.group))) { if (btn) btn.disabled = false; return Promise.resolve(); }
      payload = Object.assign({}, payload, { move: true });
    }
    STATE.toast = null;
    refreshToast();
    return api(payload).then(
      function (res) { setToast(true, okText(res) + movedText(res)); STATE.open = null; STATE.dups = undefined; return load(true); },
      function (err) {
        var m = (err && err.message) || "";
        if (/^in_other_group:/.test(m) && !payload.move) {
          if (window.confirm(m.replace(/^in_other_group:\s*/, "") + "\n\nMove them?")) return runAdd(d, Object.assign({}, payload, { move: true }), okText, btn);
        } else {
          setToast(false, m || "That didn't work.");
          refreshToast();
        }
        if (btn) btn.disabled = false;
      }
    );
  }
  // Admin only (the server refuses an assistant): students currently in two groups. Quiet on any error.
  function loadDuplicates() {
    return api({ action: "admin_fu2_group_duplicates" }).then(
      function (r) { STATE.dups = r.duplicates || []; refreshDuplicates(); },
      function () { STATE.dups = null; refreshDuplicates(); }
    );
  }
  function duplicatesBanner() {
    if (!STATE.dups || !STATE.dups.length) return null;
    return el("div", { class: "ac-note", "data-dup-banner": "", role: "status" }, [
      el("b", {}, [plural(STATE.dups.length, "student") + " in two groups. "]),
      "A student should be in one group only. Open the group you want to keep and add them there with \u201cmove\u201d: " +
      STATE.dups.slice(0, 5).map(function (x) { return (x.name || x.phone) + " (" + x.groups.join(", ") + ")"; }).join("; ") + (STATE.dups.length > 5 ? "; \u2026" : "") + ".",
    ]);
  }
  function refreshDuplicates() {
    var host = document.querySelector("[data-dup-host]");
    if (!host) return;
    host.textContent = "";
    var b = duplicatesBanner();
    if (b) host.appendChild(b);
  }
})(window.AccessPage = window.AccessPage || {});
