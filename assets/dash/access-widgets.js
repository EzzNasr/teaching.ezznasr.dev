/* Lesson access page: dates, badges, year sections and other small pieces the tabs share. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, scopeInfo = Access.scopeInfo, scopeCovers = Access.scopeCovers,
      yearOf = Access.yearOf, yearsShown = Access.yearsShown, allLessonsList = Access.allLessonsList;

  Access.plural = plural; Access.addDays = addDays; Access.dash = dash; Access.untilText = untilText;
  Access.accessBadge = accessBadge; Access.payBadge = payBadge; Access.badge = badge;
  Access.methodBadge = methodBadge; Access.whoBlock = whoBlock; Access.field = field; Access.isWide = isWide;
  Access.sectionOf = sectionOf; Access.sectionPass = sectionPass; Access.yearCounts = yearCounts;
  Access.bySection = bySection; Access.sectionHead = sectionHead; Access.segmented = segmented;
  Access.yearBar = yearBar; Access.collapsible = collapsible; Access.expandTools = expandTools;
  Access.linesHead = linesHead; Access.lineCell = lineCell; Access.scopeBlock = scopeBlock; Access.chip = chip;
  Access.countLabel = countLabel;

  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function addDays(ymd, n) {
    var p = ymd.split("-");
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2);
  }
  function dash(v) { return v === "" || v === null || v === undefined ? "\u2014" : v; }

  function untilText(a) {
    if (a.state === "invalid") return { main: "Unreadable end date", sub: "\u201c" + a.expires_at + "\u201d \u2014 this row gives no access until the date is fixed" };
    if (a.expires_at === "") return { main: "Never expires", sub: "no end date" };
    if (a.days_left === null) return { main: a.expires_at, sub: "" };
    if (a.days_left > 0) return { main: a.expires_at, sub: plural(a.days_left, "day") + " left" };
    if (a.days_left === 0) return { main: a.expires_at, sub: "last day is today" };
    return { main: a.expires_at, sub: "ended " + plural(-a.days_left, "day") + " ago" };
  }
  function accessBadge(a) {
    if (a.state === "cancelled") return { text: "Cancelled", cls: "is-bad" };
    if (a.state === "invalid") return { text: "Fix date", cls: "is-warn" };
    if (a.state === "expired") return { text: "Expired", cls: "" };
    if (a.days_left !== null && a.days_left <= 7) return { text: "Ends soon", cls: "is-warn" };
    return { text: "Active", cls: "is-good" };
  }
  function payBadge(status) {
    if (status === "pending") return { text: "Waiting", cls: "is-warn" };
    if (status === "approved") return { text: "Approved", cls: "is-good" };
    if (status === "free") return { text: "Free access", cls: "is-good" };
    if (status === "rejected") return { text: "Rejected", cls: "is-bad" };
    if (status === "revoked") return { text: "Revoked", cls: "is-bad" };
    return { text: status || "?", cls: "" };
  }
  function badge(b) { return el("span", { class: "ac-badge " + b.cls }, [b.text]); }

  // How the student paid: the wallet of the SMS matched to this request, else what the student picked on the form.
  var WALLET_NAMES = { vf: "Vodafone Cash", orange: "Orange Cash", instapay: "InstaPay", other: "Other way" };
  function methodBadge(p) {
    if (WALLET_NAMES[p.wallet]) {
      return el("span", { class: "ac-badge ac-pay ac-pay-" + p.wallet, title: "From the wallet SMS" }, [WALLET_NAMES[p.wallet]]);
    }
    if (WALLET_NAMES[p.pay_method]) {
      return el("span", { class: "ac-badge ac-pay ac-pay-guess ac-pay-" + p.pay_method, title: "What the student picked (no SMS matched yet)" },
        [WALLET_NAMES[p.pay_method] + " (student)"]);
    }
    return null;
  }

  function whoBlock(name, phone, known) {
    return el("div", { class: "ac-who" }, [
      el("b", {}, [name || "Unknown student"]),
      el("span", {}, [phone + (known === false ? "  \u00b7  no account with this number yet" : "")]),
    ]);
  }
  function field(label, main, sub) {
    return el("dl", { class: "ac-field" }, [el("dt", {}, [label]), el("dd", {}, [main, sub ? el("small", {}, [sub]) : null])]);
  }

  // ---- sections: one per year, then wide access / other ---------------------------------------------
  var LAST_SECTIONS = ["Wide access", "Other lessons"];
  var SECTION_NOTE = { "Wide access": "a whole folder or the whole site, so it covers several years", "Other lessons": "not tied to one year" };
  function isWide(scope) { return scope === "*" || /\/\*$/.test(String(scope || "")); }
  function sectionOf(path) { return yearOf(path) || (isWide(path) ? "Wide access" : "Other lessons"); }
  // Which sections a wide scope actually reaches (so a "*" grant shows up under every year when filtering).
  function coveredSections(d, scope) {
    var seen = {};
    if (scope === "*") { yearsShown().concat("Other lessons").forEach(function (y) { seen[y] = 1; }); return seen; }
    allLessonsList(d).forEach(function (l) { if (scopeCovers(scope, l.lesson)) seen[yearOf(l.lesson) || "Other lessons"] = 1; });
    return seen;
  }
  // filter: "" all | "Senior 1" | ... | "__none__" (other lessons)
  function sectionPass(d, filter, scope) {
    if (!filter) return true;
    var want = filter === "__none__" ? "Other lessons" : filter;
    var sec = sectionOf(scope);
    if (sec === want) return true;
    return sec === "Wide access" && !!coveredSections(d, scope)[want];
  }
  function yearCounts(list, pass) {
    var out = {};
    ["", "__none__"].concat(yearsShown(), window.Grades.SIGNUP).forEach(function (f) { out[f] = list.filter(function (x) { return pass(f, x); }).length; });
    return out;
  }
  function bySection(items, secFn) {
    var m = {};
    items.forEach(function (x) { var s = secFn(x); (m[s] = m[s] || []).push(x); });
    var years = Object.keys(m).filter(function (s) { return LAST_SECTIONS.indexOf(s) === -1; });
    return window.Grades.sort(years).concat(LAST_SECTIONS).filter(function (s) { return m[s]; }).map(function (s) { return { name: s, items: m[s] }; });
  }
  function sectionHead(name, countText) {
    return el("h3", { class: "ac-sec-h", "data-sec": name, "data-year-group": name }, [
      el("span", {}, [name]),
      SECTION_NOTE[name] ? el("em", {}, [SECTION_NOTE[name]]) : null,
      el("span", { class: "ac-count" }, [countText]),
    ]);
  }
  function segmented(opts, current, onPick, attr, label) {
    return el("div", { class: "ac-seg", role: "group", "aria-label": label || "Options" }, opts.map(function (o) {
      var attrs = { class: "ac-seg-btn" + (current === o[0] ? " is-active" : ""), type: "button", "aria-pressed": String(current === o[0]) };
      attrs[attr] = o[0] === "" ? "all" : o[0];
      var b = el("button", attrs, [o[1], o[2] === undefined ? null : el("small", {}, [String(o[2])])]);
      b.addEventListener("click", function () { onPick(o[0]); });
      return b;
    }));
  }
  function setYear(v) {
    STATE.year = v;
    STATE.open = null;
    STATE.filters.quizAdd.year = v; STATE.filters.grant.year = v; STATE.filters.groupScope.year = v; STATE.filters.lessons.year = v;
    Access.render();
  }
  function yearBar(counts) {
    var opts = [["", "All years", counts[""]]].concat(yearsShown(counts).map(function (y) { return [y, y, counts[y]]; }));
    if (counts["__none__"] || STATE.year === "__none__") opts.push(["__none__", "No year", counts["__none__"]]);
    var bar = segmented(opts, STATE.year, setYear, "data-year", "Year");
    bar.className += " ac-yearbar";
    return bar;
  }
  // A group that can be folded away. Fold state survives re-renders; a group holding an open panel stays open.
  function collapsible(key, headKids, bodyKids, forceOpen, keys) {
    keys.push(key);
    var det = el("details", { class: "ac-grp", "data-grp": key });
    if (forceOpen || STATE.collapsed[key] === false) det.setAttribute("open", "");
    det.appendChild(el("summary", { class: "ac-grp-h" }, headKids));
    det.appendChild(el("div", { class: "ac-grp-body" }, bodyKids));
    det.addEventListener("toggle", function () { STATE.collapsed[key] = !det.open; });
    return det;
  }
  function expandTools(keys) {
    var open = el("button", { class: "ac-btn", type: "button" }, ["Expand all"]);
    var shut = el("button", { class: "ac-btn", type: "button" }, ["Collapse all"]);
    open.addEventListener("click", function () { keys.forEach(function (k) { STATE.collapsed[k] = false; }); Access.render(); });
    shut.addEventListener("click", function () { keys.forEach(function (k) { STATE.collapsed[k] = true; }); STATE.open = null; Access.render(); });
    return el("div", { class: "ac-tools" }, [open, shut]);
  }
  function linesHead(labels) {
    return el("div", { class: "ac-lines-head", "aria-hidden": "true" }, labels.map(function (t) { return el("span", {}, [t]); }));
  }
  function lineCell(label, main, sub) {
    return el("div", { class: "ac-cell", "data-label": label }, [el("div", {}, [el("b", {}, [main]), sub ? el("small", {}, [sub]) : null])]);
  }
  function scopeBlock(scope) {
    var si = scopeInfo(scope);
    return el("div", { class: "ac-who" }, [el("b", {}, [si.title]), el("span", {}, [si.sub])]);
  }
  function chip(label, value, cls, extra) {
    return el("span", { class: "ac-chip " + (cls || "") }, [el("i", {}, [label]), value, extra ? el("em", {}, [extra]) : null]);
  }
  function countLabel(n, one, many) { return n + " " + (n === 1 ? one : many); }
})(window.AccessPage = window.AccessPage || {});
