/* Lesson access page, Who has access tab: who can watch what, renewing and revoking. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, lessonParts = Access.lessonParts, lessonShort = Access.lessonShort,
      cmpLessons = Access.cmpLessons, byChapter = Access.byChapter, chapterHead = Access.chapterHead,
      subScope = Access.subScope, scopeInfo = Access.scopeInfo, scopeCovers = Access.scopeCovers,
      yearOf = Access.yearOf, allLessonsList = Access.allLessonsList, dash = Access.dash,
      untilText = Access.untilText, accessBadge = Access.accessBadge, badge = Access.badge,
      whoBlock = Access.whoBlock, isWide = Access.isWide, sectionOf = Access.sectionOf,
      sectionPass = Access.sectionPass, yearCounts = Access.yearCounts, bySection = Access.bySection,
      sectionHead = Access.sectionHead, segmented = Access.segmented, yearBar = Access.yearBar,
      collapsible = Access.collapsible, expandTools = Access.expandTools, linesHead = Access.linesHead,
      lineCell = Access.lineCell, scopeBlock = Access.scopeBlock, countLabel = Access.countLabel, run = Access.run,
      termControls = Access.termControls, cancelBtn = Access.cancelBtn, openPanel = Access.openPanel;

  Access.filtersNode = filtersNode; Access.matches = matches; Access.accessPanel = accessPanel;

  // ---- WHO HAS ACCESS --------------------------------------------------------------------------------

  function filtersNode(which, statusOptions, placeholder, extra) {
    var f = STATE.filters[which];
    var search = el("input", { class: "dash-search", type: "search", placeholder: placeholder, "aria-label": "Search", "data-search": which, value: f.q });
    var select = el("select", { class: "dash-select", "aria-label": "Status", "data-status": which },
      statusOptions.map(function (o) { return el("option", { value: o[0] }, [o[1]]); }));
    select.value = f.status;
    search.addEventListener("input", function () {
      f.q = search.value;
      var pos = search.selectionStart;
      Access.render();
      var again = document.querySelector('[data-search="' + which + '"]');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) {} }
    });
    select.addEventListener("change", function () { f.status = select.value; Access.render(); });
    return el("div", { class: "dash-filters" }, [el("label", {}, ["Search", search]), el("label", {}, ["Show", select]), extra || null]);
  }
  function matches(q, parts) {
    q = q.trim().toLowerCase();
    if (!q) return true;
    return parts.join(" ").toLowerCase().indexOf(q) !== -1;
  }

  function revokePanel(a) {
    var si = scopeInfo(a.scope);
    var yes = el("button", { class: "ac-btn danger solid", type: "button", "data-do": "revoke" }, [a.state === "cancelled" ? "Yes, remove this row" : "Yes, revoke access"]);
    yes.addEventListener("click", function () {
      yes.disabled = true;
      run({ action: "admin_revoke_access", phone: a.phone, scope: a.scope },
        function (r) { return (a.state === "cancelled" ? "Removed " : "Revoked ") + (a.name || a.phone) + "'s access to " + si.title + "." + (r.payments_revoked && r.payments_revoked.length ? " Payment " + r.payments_revoked.join(", ") + " is now marked revoked." : ""); }, yes);
    });
    var text = a.state === "cancelled"
      ? [el("b", {}, ["Remove this row?"]), " It already gives no access (its payment is \u201c" + a.payment_status + "\u201d). This just tidies the list; the payment keeps its status."]
      : [el("b", {}, ["Revoke " + (a.name || a.phone) + "'s access to " + si.title + "?"]),
         " Their videos close the next time they load the page (or press \u201cCheck again\u201d). " +
         (a.payment_id ? "The payment behind it is marked revoked in the history. " : "") +
         "If they hold another grant that also covers these lessons, that one keeps working. Anyone who already saved the video link can still use it."];
    return el("div", { class: "ac-panel", "data-panel": "revoke" }, [el("p", {}, text), el("div", { class: "ac-actions" }, [yes, cancelBtn()])]);
  }

  function renewPanel(d, a) {
    var preview = el("div", { class: "ac-preview", "aria-live": "polite" });
    var term;
    function update() {
      var t = term.term();
      preview.textContent = (a.name || a.phone) + " will be able to watch " + scopeInfo(a.scope).title + " " +
        term.describe(d.today, (a.state === "active" || a.state === "cancelled") && a.expires_at ? a.expires_at : "") + ".";
      go.disabled = !t;
    }
    term = termControls("rn-" + a.phone + "-" + a.scope, update, "30");
    var go = el("button", { class: "ac-btn primary", type: "button", "data-do": "renew" }, [a.state === "cancelled" ? "Switch back on" : "Extend access"]);
    go.addEventListener("click", function () {
      var t = term.term();
      if (!t) return;
      go.disabled = true;
      run(Object.assign({ action: "admin_grant_access", phone: a.phone, scope: a.scope }, t),
        function (r) { return (a.name || a.phone) + " now has " + scopeInfo(r.scope).title + (r.expires_at ? " until " + r.expires_at : " with no end date") + "."; }, go);
    });
    update();
    return el("div", { class: "ac-panel", "data-panel": "renew" }, [
      el("p", {}, a.state === "cancelled"
        ? [el("b", {}, ["Switch this access back on."]), " It becomes a manual grant, no longer tied to the cancelled payment."]
        : [el("b", {}, [a.state === "expired" ? "Renew this access." : "Extend this access."]), " Renewing adds to the end date they already have; it never shortens it."]),
      term.node, preview, el("div", { class: "ac-actions" }, [go, cancelBtn()]),
    ]);
  }

  function howOf(d, a) {
    if (a.payment_id) {
      var p = d.payments.filter(function (x) { return x.payment_id === a.payment_id; })[0];
      return { main: "Payment " + a.payment_id + " (" + (a.payment_status || "no longer in the Payments sheet") + ")", sub: p ? "reference: " + dash(p.reference) : "" };
    }
    return { main: a.source === "manual" ? "Added by hand (no payment)" : dash(a.source), sub: a.granted_at ? "given " + a.granted_at : "" };
  }

  function accessRow(d, a, mode) {
    var u = untilText(a), h = howOf(d, a), key = "acc:" + a.phone + "|" + a.scope;
    var item = el("div", { class: "ac-item", "data-access": a.phone + "|" + a.scope });
    var renew = el("button", { class: "ac-btn primary", type: "button", "data-open": "renew" }, [a.state === "expired" ? "Renew\u2026" : a.state === "cancelled" ? "Grant again\u2026" : "Extend\u2026"]);
    var revoke = el("button", { class: "ac-btn danger", type: "button", "data-open": "revoke" }, [a.state === "cancelled" ? "Remove row\u2026" : "Revoke\u2026"]);
    renew.addEventListener("click", function () { openPanel(key + ":renew"); });
    revoke.addEventListener("click", function () { openPanel(key + ":revoke"); });
    item.appendChild(el("div", { class: "ac-line" }, [
      el("div", { class: "ac-cell ac-cell-main" }, [mode === "person" ? scopeBlock(a.scope) : whoBlock(a.name, a.phone, a.known_student)]),
      el("div", { class: "ac-cell ac-cell-badge" }, [badge(accessBadge(a))]),
      lineCell("Until", u.main, u.sub),
      lineCell("How", h.main, h.sub),
      el("div", { class: "ac-line-actions" }, a.state === "cancelled" ? [revoke, renew] : [renew, revoke]),
    ]));
    if (a.state === "cancelled") item.appendChild(el("div", { class: "ac-note" }, ["This access is switched off because payment " + a.payment_id + " is now \u201c" + a.payment_status + "\u201d. The student cannot watch. You can leave the row or remove it."]));
    if (a.state === "invalid") item.appendChild(el("div", { class: "ac-note" }, ["The end date in the Entitlements sheet can't be read, so this row gives no access. Fix the date there, or extend it here."]));
    if (STATE.open === key + ":renew") item.appendChild(renewPanel(d, a));
    else if (STATE.open === key + ":revoke") item.appendChild(revokePanel(a));
    return item;
  }

  function scopeRank(scope) { return scope === "*" ? 0 : isWide(scope) ? 1 : subScope(scope) ? 2 : 3; }
  function lowName(a) { return String(a.name || "\uffff").toLowerCase(); }

  function groupAccessRows(rows, mode) {
    var m = {}, order = [];
    rows.forEach(function (a) {
      var gk = mode === "person" ? Access.keyOf(a.phone) : a.scope;
      if (!m[gk]) { m[gk] = { gk: gk, rows: [], sample: a }; order.push(gk); }
      m[gk].rows.push(a);
    });
    var groups = order.map(function (k) { return m[k]; });
    if (mode === "person") {
      groups.sort(function (x, y) { return lowName(x.sample) < lowName(y.sample) ? -1 : lowName(x.sample) > lowName(y.sample) ? 1 : (x.gk < y.gk ? -1 : 1); });
      groups.forEach(function (g) { g.rows.sort(function (x, y) { return scopeRank(x.scope) - scopeRank(y.scope) || (scopeRank(x.scope) === 3 ? cmpLessons(x.scope, y.scope) : 0) || (x.scope < y.scope ? -1 : 1); }); });
    } else {
      // plain lesson scopes (rank 3) go by year > chapter > lesson NUMBER, not by key text: three spellings of a key used to
      // put Ch1 L3 before Ch1 L1. Wide scopes and sub-scopes keep their text order.
      groups.sort(function (x, y) { return scopeRank(x.gk) - scopeRank(y.gk) || (scopeRank(x.gk) === 3 ? cmpLessons(x.gk, y.gk) : 0) || (x.gk < y.gk ? -1 : 1); });
      groups.forEach(function (g) { g.rows.sort(function (x, y) { return lowName(x) < lowName(y) ? -1 : lowName(x) > lowName(y) ? 1 : (x.phone < y.phone ? -1 : 1); }); });
    }
    return groups;
  }

  function accessGroupHead(d, g, mode) {
    var n = function (fn) { return g.rows.filter(fn).length; };
    var active = n(function (a) { return a.state === "active"; });
    var soon = n(function (a) { return a.state === "active" && a.days_left !== null && a.days_left <= 7; });
    var ended = n(function (a) { return a.state === "expired"; });
    var fix = n(function (a) { return a.state === "cancelled" || a.state === "invalid"; });
    var bits = [];
    if (active) bits.push(active + " active");
    if (soon) bits.push(soon + " ending soon");
    if (ended) bits.push(ended + " expired");
    if (fix) bits.push(fix + " to fix");
    var title, sub;
    if (mode === "person") {
      var yr = Access.yearForPhone(d, g.sample.phone);
      title = g.sample.name || "Unknown student";
      sub = g.sample.phone + (yr ? "  \u00b7  " + yr : "") + (g.sample.known_student === false ? "  \u00b7  no account with this number yet" : "");
    } else {
      var si = scopeInfo(g.gk);
      title = si.title; sub = si.sub;
    }
    var total = mode === "person" ? countLabel(g.rows.length, "grant", "grants") : (g.rows.length === 1 ? "1 person" : g.rows.length + " people");
    return [
      el("span", { class: "ac-grp-caret", "aria-hidden": "true" }, ["\u25B8"]),
      el("span", { class: "ac-grp-title" }, [el("b", {}, [title]), el("small", {}, [sub])]),
      el("span", { class: "ac-grp-meta" }, [el("b", {}, [total]), bits.length ? el("div", {}, [bits.join("  \u00b7  ")]) : null]),
    ];
  }

  function covers(a, lesson) {
    if (scopeCovers(a.scope, lesson)) return true;
    var sub = subScope(a.scope);
    return !!(sub && sub.kind === "ch" && lesson.indexOf(sub.base + "/") === 0 && lessonParts(lesson).chapter === sub.n);
  }
  // One student: every lesson they can watch right now (quiz gate shown under it) vs the ones they can't, by chapter.
  function coverageBlock(d, who) {
    var mine = d.access.filter(function (a) { return a.state === "active" && Access.keyOf(a.phone) === Access.keyOf(who.phone); });
    var yr = Access.yearForPhone(d, who.phone), quizBy = {};
    d.quizzes.forEach(function (q) { quizBy[q.lesson] = q; });
    var yes = [], no = [];
    allLessonsList(d).forEach(function (l) {
      var ok = mine.some(function (a) { return covers(a, l.lesson); }), y = yearOf(l.lesson);
      if (ok) yes.push(l); else if (y && (!yr || y === yr)) no.push(l);
    });
    function block(title, list, granted) {
      var kids = [];
      byChapter(list, function (l) { return l.lesson; }).forEach(function (ch) {
        kids.push(chapterHead(ch.title, countLabel(ch.items.length, "lesson", "lessons")));
        ch.items.forEach(function (l) {
          kids.push(el("div", { class: "ac-cl" + (granted ? "" : " is-no") }, [lessonShort(l.lesson), el("small", {}, [yearOf(l.lesson)])]));
          if (granted) { var q = quizBy[l.lesson]; kids.push(el("div", { class: "ac-cq" }, ["Quiz \u00b7 " + (q ? (q.locked ? "locked" : "open") : "no gate")])); }
        });
      });
      var det = el("details", {}, [el("summary", {}, [title + "  \u00b7  " + list.length])].concat(kids.length ? kids : [el("p", { class: "ac-hint" }, ["None."])]));
      if (granted) det.setAttribute("open", "");
      return det;
    }
    var terms = mine.filter(function (a) { var s = subScope(a.scope); return s && s.kind !== "ch"; });
    return el("div", { class: "ac-cov" }, [block("Granted", yes, true), block("Not granted", no, false)]
      .concat(terms.length ? [el("p", { class: "ac-hint" }, ["Also has " + terms.map(function (a) { return scopeInfo(a.scope).title; }).join(", ") + " \u2014 which lessons that covers is decided by the server, so it isn't counted above."])] : []));
  }

  function accessPanel(d) {
    var f = STATE.filters.access;
    var mode = STATE.view.access;
    var base = d.access.filter(function (a) {
      var ok = f.status === "all" ||
        (f.status === "active" && a.state === "active") ||
        (f.status === "ending" && a.state === "active" && a.days_left !== null && a.days_left <= 7) ||
        (f.status === "expired" && a.state === "expired") ||
        (f.status === "problem" && (a.state === "cancelled" || a.state === "invalid"));
      return ok && matches(f.q, [a.name, a.phone, a.scope, a.payment_id, a.source]);
    });
    var counts = yearCounts(base, function (flt, a) { return sectionPass(d, flt, a.scope); });
    var list = base.filter(function (a) { return sectionPass(d, STATE.year, a.scope); });

    var wrap = el("div", {});
    wrap.appendChild(yearBar(counts));
    var groupBy = el("div", { class: "ac-fgroup" }, ["Group by", segmented([["lesson", "Lesson"], ["person", "Person"]], mode, function (v) { STATE.view.access = v; STATE.open = null; Access.render(); }, "data-view", "Group by")]);
    wrap.appendChild(filtersNode("access", [["active", "Active now"], ["ending", "Ending within 7 days"], ["expired", "Expired"], ["problem", "Cancelled / needs fixing"], ["all", "Everything"]], "Name, phone or lesson", groupBy));

    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, [mode === "person" ? "Each student and what they can watch" : "Each lesson and who can watch it", el("span", { class: "ac-count" }, [String(list.length) + " of " + d.access.length])]),
      el("p", { class: "dash-section-note" }, ["Split by year, then grouped by " + (mode === "person" ? "student" : "lesson") + ". Click a group to fold it."]),
    ]);
    if (!list.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [d.access.length ? "Nothing matches this filter." : "Nobody has been given access yet."]));
      wrap.appendChild(section);
      return wrap;
    }
    var keys = [], body = [], seenP = {};
    bySection(list, function (a) { return sectionOf(a.scope); }).forEach(function (sec) {
      var groups = groupAccessRows(sec.items, mode);
      body.push(sectionHead(sec.name, (mode === "person" ? countLabel(groups.length, "student", "students") + "  \u00b7  " : "") + countLabel(sec.items.length, "grant", "grants")));
      body.push(el("div", { class: "ac-lines is-access ac-lines-headonly" }, [linesHead([mode === "person" ? "Lesson" : "Student", "Status", "Until", "How", ""])]));
      groups.forEach(function (g) {
        var hasOpen = !!STATE.open && g.rows.some(function (a) { return STATE.open.indexOf("acc:" + a.phone + "|" + a.scope + ":") === 0; });
        var lines = el("div", { class: "ac-lines is-access" }, g.rows.map(function (a) { return accessRow(d, a, mode); }));
        var kids = [lines];
        if (mode === "person" && !seenP[Access.keyOf(g.sample.phone)]) { seenP[Access.keyOf(g.sample.phone)] = 1; kids.push(coverageBlock(d, g.sample)); }
        body.push(collapsible("acc:" + mode + ":" + sec.name + ":" + g.gk, accessGroupHead(d, g, mode), kids, hasOpen, keys));
      });
    });
    if (keys.length > 1) section.appendChild(expandTools(keys));
    body.forEach(function (n) { section.appendChild(n); });
    wrap.appendChild(section);
    return wrap;
  }
})(window.AccessPage = window.AccessPage || {});
