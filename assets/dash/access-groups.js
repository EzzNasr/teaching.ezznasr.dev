/* Lesson access page, Groups tab: groups, their members and what each group is given. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, pretty = Access.pretty, cmpLessons = Access.cmpLessons,
      subScope = Access.subScope, scopeInfo = Access.scopeInfo, orderedYears = Access.orderedYears,
      plural = Access.plural, isWide = Access.isWide, yearCounts = Access.yearCounts, yearBar = Access.yearBar,
      countLabel = Access.countLabel, isOwner = Access.isOwner, groupOwnerRow = Access.groupOwnerRow,
      run = Access.run, openPanel = Access.openPanel, groupApplyPanel = Access.groupApplyPanel,
      studentPicker = Access.studentPicker, rosterEmptyText = Access.rosterEmptyText,
      rosterOptions = Access.rosterOptions, runAdd = Access.runAdd, loadDuplicates = Access.loadDuplicates,
      duplicatesBanner = Access.duplicatesBanner;

  Access.keyOf = keyOf; Access.yearForPhone = yearForPhone; Access.groupsPanel = groupsPanel;

  function keyOf(phone) { return String(phone || "").replace(/\D/g, "").slice(-10); }
  // One remembered group grant -> words. g: { kind: "access"|"quiz", target, expires_at ("" = never) }
  function grantText(g) {
    var what = g.kind === "quiz" ? "Quiz: " + pretty(g.target) : scopeInfo(g.target).title;
    return what + (g.expires_at ? " until " + g.expires_at : ", no end date");
  }
  function inheritedText(list) {
    return list && list.length ? " They also got what the group already has: " + list.map(grantText).join("; ") + "." : "";
  }
  function yearForPhone(d, phone) {
    var k = keyOf(phone);
    var r = (d.roster || []).filter(function (x) { return keyOf(x.phone) === k; })[0];
    return r ? (r.year || "") : "";
  }

  // Wide scopes first, then lessons in chapter/lesson order, each lesson's quiz right under its video access.
  function sortGrants(list) {
    var wide = function (x) { return isWide(x.target) || subScope(x.target) ? 0 : 1; };
    return list.slice().sort(function (a, b) {
      return wide(a) - wide(b) || (wide(a) ? cmpLessons(a.target, b.target) : (a.target < b.target ? -1 : a.target > b.target ? 1 : 0)) || (a.kind === b.kind ? 0 : a.kind === "quiz" ? 1 : -1);
    });
  }

  function groupCard(d, g) {
    var key = "grp:" + g.group;
    var card = el("div", { class: "ac-card", "data-group": g.group }, [
      el("div", { class: "ac-top" }, [el("div", { class: "ac-who" }, [el("b", {}, [g.group]), el("span", {}, [memberSummary(d, g)])])]),
    ]);
    card.appendChild(memberBlock(d, g));

    // What this group gives. Anyone added to the group from now on gets all of it automatically.
    var gives;
    if (g.grants === undefined) {
      gives = el("div", { class: "ac-note" }, ["This page can\u2019t see what the group gives yet. Paste the newest Code.gs into Apps Script and deploy a New version, then reload."]);
    } else if (!g.grants.length) {
      gives = el("div", { class: "ac-note" }, ["This group doesn\u2019t give anything to new members yet. Use \u201cGive this group access\u201d below; anyone you add afterwards gets it too."]);
    } else {
      gives = el("div", { class: "ac-panel", "data-group-gives": g.group }, [
        el("p", {}, [el("b", {}, ["Anyone added to this group gets:"])]),
        el("ul", { class: "ac-gives" }, sortGrants(g.grants).map(function (x) { return el("li", x.kind === "quiz" ? { style: "margin-left:18px;list-style:circle;font-weight:500" } : {}, [grantText(x)]); })),
        el("p", {}, ["Each ends on the same date as the group\u2019s own. Removing a student from the group does not take away access they already have \u2014 revoke it under \u201cWho has access\u201d."]),
      ]);
    }
    card.appendChild(gives);

    // Add: pick from the roster (students not already in this group), or type a phone for someone without an account yet.
    var addPick = studentPicker(rosterOptions(d, g.members.map(function (m) { return m.phone; })), {
      placeholder: "Choose students to add\u2026", empty: rosterEmptyText(d, "Everyone in the roster is already in this group."),
      onChange: function (n) { addBtn.disabled = !n && !phoneIn.value.trim(); addBtn.textContent = n ? "Add " + n : "Add"; },
    });
    var phoneIn = el("input", { class: "ac-input", type: "tel", placeholder: "or type a phone number", "aria-label": "Phone to add" });
    var addBtn = el("button", { class: "ac-btn primary", type: "button" }, ["Add"]);
    addBtn.disabled = true;
    phoneIn.addEventListener("input", function () { addBtn.disabled = !addPick.selected().length && !phoneIn.value.trim(); });
    addBtn.addEventListener("click", function () {
      var phones = addPick.selected();
      if (phoneIn.value.trim()) phones.push(phoneIn.value.trim());
      if (!phones.length) return;
      addBtn.disabled = true;
      runAdd(d, { action: "admin_group_add", group: g.group, phones: phones },
        function (r) { return "Added " + plural(r.count, "student") + " to \u201c" + g.group + "\u201d" + (r.already.length ? " (" + r.already.length + " already in it)" : "") + "." + inheritedText(r.count ? r.inherited : null); }, addBtn);
    });

    // Remove: tick any number of current members.
    var rmPick = studentPicker(g.members.map(function (m) {
      var yr = yearForPhone(d, m.phone);
      return { phone: m.phone, name: m.name || "Unknown", year: yr, sub: [yr, m.known_student === false ? "no account yet" : ""].filter(Boolean).join("  \u00b7  ") };
    }), {
      placeholder: "Choose members to remove\u2026", empty: "No members yet.",
      onChange: function (n) { rmBtn.disabled = !n; rmBtn.textContent = n ? "Remove " + n : "Remove"; },
    });
    var rmBtn = el("button", { class: "ac-btn danger", type: "button" }, ["Remove"]);
    rmBtn.disabled = true;
    rmBtn.addEventListener("click", function () {
      var phones = rmPick.selected();
      if (!phones.length) return;
      rmBtn.disabled = true;
      run({ action: "admin_group_remove", group: g.group, phones: phones },
        function (r) { return "Removed " + plural(r.removed, "student") + " from \u201c" + g.group + "\u201d."; }, rmBtn);
    });

    var grantBtn = el("button", { class: "ac-btn primary", type: "button" }, ["Give this group access\u2026"]);
    var revokeBtn = el("button", { class: "ac-btn danger", type: "button" }, ["Revoke from this group\u2026"]);
    var quizGrantBtn = el("button", { class: "ac-btn primary", type: "button" }, ["Give this group quiz access\u2026"]);
    var quizRevokeBtn = el("button", { class: "ac-btn danger", type: "button" }, ["Revoke quiz access from this group\u2026"]);
    grantBtn.addEventListener("click", function () { openPanel(key + ":grant"); });
    revokeBtn.addEventListener("click", function () { openPanel(key + ":revoke"); });
    quizGrantBtn.addEventListener("click", function () { openPanel(key + ":quiz-grant"); });
    quizRevokeBtn.addEventListener("click", function () { openPanel(key + ":quiz-revoke"); });

    card.appendChild(el("div", { class: "ac-row" }, [el("div", { class: "ac-pickwrap" }, ["Add students", addPick.node]), el("label", {}, ["\u00a0", phoneIn]), addBtn]));
    if (g.members.length) card.appendChild(el("div", { class: "ac-row" }, [el("div", { class: "ac-pickwrap" }, ["Remove students", rmPick.node]), rmBtn]));
    var openMode = STATE.open === key + ":grant" ? "grant" : STATE.open === key + ":revoke" ? "revoke"
      : STATE.open === key + ":quiz-grant" ? "quiz-grant" : STATE.open === key + ":quiz-revoke" ? "quiz-revoke" : null;
    if (openMode) card.appendChild(groupApplyPanel(d, g, openMode));
    else card.appendChild(el("div", { class: "ac-actions" }, [grantBtn, revokeBtn, quizGrantBtn, quizRevokeBtn]));
    if (isOwner()) card.appendChild(groupOwnerRow(g));
    return card;
  }

  function groupCreateForm(d) {
    var name = el("input", { class: "ac-input", type: "text", placeholder: "e.g. Grade 2 \u2014 Section A", "aria-label": "New group name" });
    var go = el("button", { class: "ac-btn primary", type: "button" }, ["Create group"]);
    var phone = el("input", { class: "ac-input", type: "tel", placeholder: "or type a phone number", "aria-label": "Phone to add" });
    function count() { return pick.selected().length + (phone.value.trim() ? 1 : 0); }
    function sync() { var n = count(); go.disabled = !name.value.trim() || !n; go.textContent = n ? "Create group with " + n : "Create group"; }
    var pick = studentPicker(rosterOptions(d), { placeholder: "Choose students\u2026", empty: rosterEmptyText(d, "No registered students yet."), onChange: sync });
    name.addEventListener("input", sync);
    phone.addEventListener("input", sync);
    go.disabled = true;
    go.addEventListener("click", function () {
      var phones = pick.selected();
      if (phone.value.trim()) phones.push(phone.value.trim());
      if (!name.value.trim() || !phones.length) return;
      go.disabled = true;
      runAdd(d, { action: "admin_group_add", group: name.value.trim(), phones: phones },
        function (r) { return "Created \u201c" + r.group + "\u201d with " + plural(r.count, "student") + "." + inheritedText(r.count ? r.inherited : null); }, go);
    });
    return el("div", { class: "dash-section" }, [
      el("h2", {}, ["New group"]),
      el("p", { class: "dash-section-note" }, ["Name it, tick the students from your roster, and create. You can add or remove students later from the group's own card."]),
      el("div", { class: "ac-row" }, [el("label", {}, ["Group name", name]), el("div", { class: "ac-pickwrap" }, ["Students", pick.node]), el("label", {}, ["\u00a0", phone]), go]),
    ]);
  }

  function memberYearPass(d, flt, m) {
    if (!flt) return true;
    var y = yearForPhone(d, m.phone);
    return flt === "__none__" ? !y : y === flt;
  }
  function memberSummary(d, g) {
    var by = {};
    g.members.forEach(function (m) { var y = yearForPhone(d, m.phone) || "No year set"; by[y] = (by[y] || 0) + 1; });
    var ys = orderedYears(Object.keys(by).filter(function (k) { return k !== "No year set"; })).concat(by["No year set"] ? ["No year set"] : []);
    return countLabel(g.members.length, "student", "students") + (ys.length ? "  \u00b7  " + ys.map(function (y) { return y + ": " + by[y]; }).join("  \u00b7  ") : "");
  }
  function memberBlock(d, g) {
    if (!g.members.length) return el("p", { class: "ac-hint" }, ["No members yet."]);
    var by = {};
    g.members.forEach(function (m) {
      if (!memberYearPass(d, STATE.year, m)) return;
      var y = yearForPhone(d, m.phone) || "No year set";
      (by[y] = by[y] || []).push(m);
    });
    var order = orderedYears(Object.keys(by).filter(function (k) { return k !== "No year set"; })).concat(by["No year set"] ? ["No year set"] : []);
    if (!order.length) return el("p", { class: "ac-hint" }, ["No members from this year in this group."]);
    var kids = [];
    order.forEach(function (y) {
      if (order.length > 1 || STATE.year) kids.push(el("div", { class: "ac-mh" }, [y + "  \u00b7  " + by[y].length]));
      kids.push(el("div", { class: "ac-members" }, by[y].map(function (m) {
        return el("span", { class: "ac-member" }, [m.name || "Unknown", el("small", {}, [m.phone + (m.known_student === false ? "  \u00b7  no account yet" : "")])]);
      })));
    });
    return el("div", {}, kids);
  }

  function groupsPanel(d) {
    var pass = function (flt, g) { return !flt || g.members.some(function (m) { return memberYearPass(d, flt, m); }); };
    var counts = yearCounts(d.groups, pass);
    var shown = d.groups.filter(function (g) { return pass(STATE.year, g); });
    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, ["Groups", el("span", { class: "ac-count" }, [STATE.year ? shown.length + " of " + d.groups.length : String(d.groups.length)])]),
      el("p", { class: "dash-section-note" }, ["Classify students, then grant or revoke access for the whole group in one action. Members are split by the year on their account."]),
    ]);
    if (!d.groups.length) section.appendChild(el("div", { class: "dash-empty" }, ["No groups yet \u2014 create one below."]));
    else if (!shown.length) section.appendChild(el("div", { class: "dash-empty" }, ["No group has members from this year."]));
    shown.forEach(function (g) { section.appendChild(groupCard(d, g)); });
    var dupHost = el("div", { "data-dup-host": "" });
    if (STATE.dups === undefined) loadDuplicates(); else { var db = duplicatesBanner(); if (db) dupHost.appendChild(db); }   // asked once per page load
    return el("div", {}, [yearBar(counts), dupHost, section, groupCreateForm(d)]);
  }
})(window.AccessPage = window.AccessPage || {});
