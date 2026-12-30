/* Lesson access page, Give access tab: giving one student access by hand. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, api = Access.api, scopeInfo = Access.scopeInfo,
      lessonYearSelect = Access.lessonYearSelect, scopeOptionNodes = Access.scopeOptionNodes,
      refillSelect = Access.refillSelect, setToast = Access.setToast, refreshToast = Access.refreshToast,
      load = Access.load, termControls = Access.termControls;

  Access.grantPanel = grantPanel;

  // ---- GIVE ACCESS ------------------------------------------------------------------------------------

  function grantPanel(d) {
    var gy = STATE.filters.grant;
    var grantOpts = { custom: true };
    var phone = el("input", { class: "ac-input", type: "tel", id: "gr-phone", placeholder: "01xxxxxxxxx", "aria-label": "Student phone", autocomplete: "off" });
    var scopeSel = el("select", { class: "ac-input", id: "gr-scope", "aria-label": "What it covers" }, scopeOptionNodes(d, gy.year, grantOpts));
    var yearSel = lessonYearSelect(gy.year);
    yearSel.id = "gr-year";
    yearSel.addEventListener("change", function () {
      gy.year = yearSel.value;
      refillSelect(scopeSel, scopeOptionNodes(d, gy.year, grantOpts));
      update();
    });
    var custom = el("input", { class: "ac-input", type: "text", id: "gr-custom", placeholder: "programming/other/some-lesson", "aria-label": "Lesson path", hidden: "" });
    var preview = el("div", { class: "ac-preview", "aria-live": "polite" });
    var term;
    function scopeValue() { return scopeSel.value === "__custom" ? custom.value.trim() : scopeSel.value; }
    function update() {
      custom.hidden = scopeSel.value !== "__custom";
      var t = term.term(), s = scopeValue();
      preview.textContent = phone.value.trim() && s ? phone.value.trim() + " will be able to watch " + scopeInfo(s).title + " " + term.describe(d.today, "") + "." : "Fill in the phone number and what it covers.";
      go.disabled = !(phone.value.trim() && s && t);
    }
    term = termControls("gr", update, "30");
    var go = el("button", { class: "ac-btn primary", type: "button", "data-do": "grant" }, ["Give access"]);
    go.addEventListener("click", function () {
      var t = term.term();
      if (!t) return;
      go.disabled = true;
      STATE.toast = null;
      refreshToast();
      api(Object.assign({ action: "admin_grant_access", phone: phone.value.trim(), scope: scopeValue() }, t)).then(
        function (r) {
          setToast(true, (r.known_student ? r.name + " (" + r.phone + ")" : r.phone + " \u2014 no account with this number yet; it will apply when they register") +
            " now has " + scopeInfo(r.scope).title + (r.expires_at ? " until " + r.expires_at : " with no end date") + ".");
          return load(true);
        },
        function (err) { setToast(false, (err && err.message) || "That didn't work."); refreshToast(); go.disabled = false; }
      );
    });
    [phone, scopeSel, custom].forEach(function (n) { n.addEventListener("input", update); n.addEventListener("change", update); });
    update();
    return el("div", { class: "dash-section" }, [
      el("h2", {}, ["Give access by hand"]),
      el("p", { class: "dash-section-note" }, ["For a cash payment, a scholarship, or fixing a mistake \u2014 no request needed. Works for a number that hasn't registered yet."]),
      el("div", { class: "ac-form-row" }, [el("label", {}, ["Student's phone", phone]), el("label", {}, ["Year", yearSel]), el("label", {}, ["What it covers", scopeSel, custom])]),
      term.node, preview, el("div", { class: "ac-actions" }, [go]),
    ]);
  }
})(window.AccessPage = window.AccessPage || {});
