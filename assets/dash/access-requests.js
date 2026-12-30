/* Lesson access page, Requests tab: approving or rejecting a payment. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, pretty = Access.pretty, subScope = Access.subScope,
      scopeInfo = Access.scopeInfo, scopeCovers = Access.scopeCovers, parentOf = Access.parentOf, dash = Access.dash,
      payBadge = Access.payBadge, badge = Access.badge, methodBadge = Access.methodBadge, whoBlock = Access.whoBlock,
      field = Access.field, sectionOf = Access.sectionOf, sectionPass = Access.sectionPass,
      yearCounts = Access.yearCounts, bySection = Access.bySection, sectionHead = Access.sectionHead,
      yearBar = Access.yearBar, countLabel = Access.countLabel, run = Access.run, termControls = Access.termControls,
      cancelBtn = Access.cancelBtn, openPanel = Access.openPanel;

  Access.requestsPanel = requestsPanel;

  // ---- REQUESTS --------------------------------------------------------------------------------------

  function activeAccessFor(d, phone, lesson) {
    var key = phone.replace(/\D/g, "").slice(-10);
    return d.access.filter(function (a) {
      return a.state === "active" && a.phone.replace(/\D/g, "").slice(-10) === key && scopeCovers(a.scope, lesson);
    }).sort(function (x, y) { return (x.expires_at === "" ? "9999" : x.expires_at) < (y.expires_at === "" ? "9999" : y.expires_at) ? 1 : -1; })[0];
  }

  function approvePanel(d, p) {
    var cover = "this";
    var parent = parentOf(p.scope);
    var preview = el("div", { class: "ac-preview", "aria-live": "polite" });
    var term;
    function scopeNow() { return cover === "this" ? p.scope : cover === "folder" ? parent + "/*" : "*"; }
    function update() {
      var t = term.term();
      var existing = d.access.filter(function (a) { return a.phone.replace(/\D/g, "").slice(-10) === p.phone.replace(/\D/g, "").slice(-10) && a.scope === scopeNow() && a.state === "active" && a.expires_at; })[0];
      preview.textContent = (p.name || p.phone) + " will be able to watch " + scopeInfo(scopeNow()).title + " " + term.describe(d.today, existing && existing.expires_at) + ".";
      go.disabled = !t;
    }
    function radio(value, title, sub) {
      var input = el("input", { type: "radio", name: "cover-" + p.payment_id, value: value, checked: value === cover });
      input.addEventListener("change", function () { cover = value; update(); });
      return el("label", { class: "ac-radio" }, [input, el("span", {}, [title, el("small", {}, [sub])])]);
    }
    term = termControls("ap-" + p.payment_id, update, "30");
    var go = el("button", { class: "ac-btn primary", type: "button", "data-do": "approve" }, ["Approve & unlock"]);
    go.addEventListener("click", function () {
      var t = term.term();
      if (!t) return;
      go.disabled = true;
      var payload = Object.assign({ action: "admin_decide_payment", payment_id: p.payment_id, decision: "approve" }, t);
      if (cover !== "this") payload.scope = scopeNow();
      run(payload, function (r) { return "Approved " + (p.name || p.phone) + " \u2014 " + scopeInfo(r.scope).title + (r.expires_at ? " until " + r.expires_at : ", no end date") + "."; }, go);
    });
    var radios = [radio("this", "Just this lesson", p.scope)];
    if (parent) radios.push(radio("folder", "Every lesson in \u201c" + pretty(parent) + "\u201d", parent + "/*"));
    radios.push(radio("all", "Every lesson on the site", "*"));
    var panel = el("div", { class: "ac-panel", "data-panel": "approve" }, [
      el("p", {}, [el("b", {}, ["Approve this payment."]), " Choose what it unlocks and for how long."]),
      el("div", {}, radios),
      term.node, preview,
      el("div", { class: "ac-actions" }, [go, cancelBtn()]),
    ]);
    update();
    return panel;
  }

  // Subscription requests (chapter/term): scope and duration are fixed server-side (access runs to
  // the grade's year-end), so there is nothing to choose \u2014 just approve or reject.
  function subApproveBlock(d, p, sub, reject) {
    var ye = d.year_ends && d.year_ends[sub.base];
    var go = el("button", { class: "ac-btn primary", type: "button", "data-do": "approve-sub" }, ["Approve"]);
    go.addEventListener("click", function () {
      go.disabled = true;
      run({ action: "admin_decide_payment", payment_id: p.payment_id, decision: "approve" },
        function (r) { return "Approved " + (p.name || p.phone) + " \u2014 " + scopeInfo(r.scope).title + (r.expires_at ? " until " + r.expires_at : "") + "."; }, go);
    });
    return el("div", {}, [
      el("div", { class: "ac-preview" }, [(p.name || p.phone) + " will be able to watch " + scopeInfo(p.scope).title + " " + (ye ? "until " + ye : "until the grade's year-end") + "."]),
      el("div", { class: "ac-actions" }, [go, reject]),
    ]);
  }

  function rejectPanel(p) {
    var yes = el("button", { class: "ac-btn danger solid", type: "button", "data-do": "reject" }, ["Yes, reject it"]);
    yes.addEventListener("click", function () {
      yes.disabled = true;
      run({ action: "admin_decide_payment", payment_id: p.payment_id, decision: "reject" }, "Rejected " + (p.name || p.phone) + "'s request. They can send a new one.", yes);
    });
    return el("div", { class: "ac-panel", "data-panel": "reject" }, [
      el("p", {}, [el("b", {}, ["Reject this request?"]), " The student will see that it wasn't approved and can send a new payment note."]),
      el("div", { class: "ac-actions" }, [yes, cancelBtn()]),
    ]);
  }

  function requestCard(d, p) {
    var have = activeAccessFor(d, p.phone, p.scope);
    var si = scopeInfo(p.scope);
    var card = el("div", { class: "ac-card", "data-payment": p.payment_id }, [
      el("div", { class: "ac-top" }, [whoBlock(p.name, p.phone, p.known_student),
        el("span", { class: "ac-top-badges" }, [methodBadge(p), " ", badge(payBadge("pending"))])]),
      el("div", { class: "ac-fields" }, [
        field("Wants to watch", si.title, si.sub),
        field("Payment reference", dash(p.reference)),
        p.info ? field("Subject", p.info.course) : null,
        p.info ? field("Subscription", p.info.plan) : null,
        p.info ? field("Should have paid", p.info.due || "No price set") : null,
        p.note && !(p.info && subScope(p.scope)) ? field(subScope(p.scope) ? "Amount" : "Note from the student", p.note) : null,
        field("Asked", dash(p.created_at)),
        field("Access right now", have ? "Already has access (renewal)" : "None", have ? (have.expires_at ? "until " + have.expires_at : "never expires") : "this would be their first"),
        field("Request id", p.payment_id),
      ]),
    ]);
    var key = "req:" + p.payment_id;
    var approve = el("button", { class: "ac-btn primary", type: "button", "data-open": "approve" }, ["Approve\u2026"]);
    var reject = el("button", { class: "ac-btn danger", type: "button", "data-open": "reject" }, ["Reject\u2026"]);
    approve.addEventListener("click", function () { openPanel(key + ":approve"); });
    reject.addEventListener("click", function () { openPanel(key + ":reject"); });
    var sub = subScope(p.scope);
    if (sub) {
      if (STATE.open === key + ":reject") card.appendChild(rejectPanel(p));
      else card.appendChild(subApproveBlock(d, p, sub, reject));
    } else if (STATE.open === key + ":approve") card.appendChild(approvePanel(d, p));
    else if (STATE.open === key + ":reject") card.appendChild(rejectPanel(p));
    else card.appendChild(el("div", { class: "ac-actions" }, [approve, reject]));
    return card;
  }

  function requestsPanel(d) {
    var pending = d.payments.filter(function (p) { return p.status === "pending"; });
    var counts = yearCounts(pending, function (flt, p) { return sectionPass(d, flt, p.scope); });
    var shown = pending.filter(function (p) { return sectionPass(d, STATE.year, p.scope); });
    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, ["Payment requests waiting for you", el("span", { class: "ac-count" }, [STATE.year ? shown.length + " of " + pending.length : String(pending.length)])]),
      el("p", { class: "dash-section-note" }, ["Newest first, split by year. Nothing is unlocked until you approve."]),
    ]);
    if (!shown.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [pending.length
        ? "No requests waiting for this year."
        : "No requests waiting. A new one appears here when a student presses \u201cI paid\u201d on a locked video."]));
    }
    bySection(shown, function (p) { return sectionOf(p.scope); }).forEach(function (sec) {
      section.appendChild(sectionHead(sec.name, countLabel(sec.items.length, "request", "requests")));
      sec.items.forEach(function (p) { section.appendChild(requestCard(d, p)); });
    });
    return el("div", {}, [yearBar(counts), section]);
  }
})(window.AccessPage = window.AccessPage || {});
