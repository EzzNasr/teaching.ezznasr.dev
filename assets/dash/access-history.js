/* Lesson access page, Payment history tab. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, subScope = Access.subScope, scopeInfo = Access.scopeInfo,
      dash = Access.dash, payBadge = Access.payBadge, badge = Access.badge, methodBadge = Access.methodBadge,
      whoBlock = Access.whoBlock, sectionOf = Access.sectionOf, sectionPass = Access.sectionPass,
      yearCounts = Access.yearCounts, bySection = Access.bySection, sectionHead = Access.sectionHead,
      yearBar = Access.yearBar, linesHead = Access.linesHead, lineCell = Access.lineCell,
      countLabel = Access.countLabel, run = Access.run, cancelBtn = Access.cancelBtn, openPanel = Access.openPanel,
      filtersNode = Access.filtersNode, matches = Access.matches;

  Access.historyPanel = historyPanel;

  // ---- HISTORY ----------------------------------------------------------------------------------------

  function historyRow(d, p) {
    var si = scopeInfo(p.scope), key = "pay:" + p.payment_id;
    var accessText = null, accessSub = "";
    if (p.status === "approved" || p.status === "revoked" || p.access_state) {
      if (p.access_until) { accessText = p.access_until === "never" ? "Never expires" : "until " + p.access_until; accessSub = p.access_state === "active" ? "currently active" : p.access_state === "expired" ? "expired" : p.access_state; }
      else accessText = p.status === "revoked" ? "Access removed" : "No access row found";
    }
    var asked = el("div", { class: "ac-who" }, [
      el("b", {}, [si.title, " ", methodBadge(p)]),
      el("span", {}, ["ref " + dash(p.reference) + (p.info ? "  \u00b7  " + p.info.course + "  \u00b7  " + p.info.plan + (p.info.due ? "  \u00b7  " + p.info.due : "") : "") +
        (p.note && !(p.info && subScope(p.scope)) ? "  \u00b7  " + (subScope(p.scope) ? "amount " : "") + p.note : "") + "  \u00b7  #" + p.payment_id]),
    ]);
    var item = el("div", { class: "ac-item", "data-history": p.payment_id });
    var actions = el("div", { class: "ac-line-actions" }, []);
    var canRevoke = p.status === "approved" && p.access_state === "active";
    if (canRevoke) {
      var rv = el("button", { class: "ac-btn danger", type: "button", "data-open": "revoke-pay" }, ["Revoke\u2026"]);
      rv.addEventListener("click", function () { openPanel(key + ":revoke"); });
      actions.appendChild(rv);
    }
    item.appendChild(el("div", { class: "ac-line" }, [
      el("div", { class: "ac-cell ac-cell-main" }, [whoBlock(p.name, p.phone, p.known_student)]),
      el("div", { class: "ac-cell" }, [asked]),
      el("div", { class: "ac-cell ac-cell-badge" }, [badge(payBadge(p.status))]),
      lineCell("Timeline", "Asked " + dash(p.created_at), p.status === "pending" ? "not decided yet" : "decided " + dash(p.decided_at)),
      accessText ? lineCell("Access it gave", accessText, accessSub) : lineCell("Access it gave", "\u2014", ""),
      actions,
    ]));
    if (canRevoke && STATE.open === key + ":revoke") {
      var yes = el("button", { class: "ac-btn danger solid", type: "button", "data-do": "revoke" }, ["Yes, revoke access"]);
      yes.addEventListener("click", function () {
        yes.disabled = true;
        run({ action: "admin_revoke_access", payment_id: p.payment_id }, "Revoked the access from payment " + p.payment_id + " (" + (p.name || p.phone) + ").", yes);
      });
      item.appendChild(el("div", { class: "ac-panel", "data-panel": "revoke" }, [
        el("p", {}, [el("b", {}, ["Revoke the access this payment gave?"]), " " + (p.name || p.phone) + " loses it on their next page load. The request stays here, marked revoked."]),
        el("div", { class: "ac-actions" }, [yes, cancelBtn()]),
      ]));
    } else if (p.status === "pending") {
      item.appendChild(el("div", { class: "ac-note" }, ["Waiting for you \u2014 decide it under Requests."]));
    }
    return item;
  }

  function historyPanel(d) {
    var f = STATE.filters.history;
    var base = d.payments.filter(function (p) {
      return (f.status === "all" || p.status === f.status) && matches(f.q, [p.name, p.phone, p.reference, p.scope, p.payment_id, p.note]);
    });
    var counts = yearCounts(base, function (flt, p) { return sectionPass(d, flt, p.scope); });
    var list = base.filter(function (p) { return sectionPass(d, STATE.year, p.scope); });
    var wrap = el("div", {});
    wrap.appendChild(yearBar(counts));
    wrap.appendChild(filtersNode("history", [["all", "All requests"], ["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Rejected"], ["revoked", "Revoked"]], "Name, phone, reference or lesson"));
    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, ["Every payment request", el("span", { class: "ac-count" }, [String(list.length) + " of " + d.payments.length])]),
      el("p", { class: "dash-section-note" }, ["The full record, split by year: who asked, what they wrote, what you decided and when. Newest first."]),
    ]);
    if (!list.length) section.appendChild(el("div", { class: "dash-empty" }, [d.payments.length ? "Nothing matches this filter." : "No payment requests yet."]));
    bySection(list, function (p) { return sectionOf(p.scope); }).forEach(function (sec) {
      section.appendChild(sectionHead(sec.name, countLabel(sec.items.length, "request", "requests")));
      section.appendChild(el("div", { class: "ac-lines is-history" }, [linesHead(["Student", "Asked for", "Status", "Timeline", "Access it gave", ""])]
        .concat(sec.items.map(function (p) { return historyRow(d, p); }))));
    });
    wrap.appendChild(section);
    return wrap;
  }
})(window.AccessPage = window.AccessPage || {});
