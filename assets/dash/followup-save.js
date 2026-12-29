/* Follow-up page: changes waiting for Save, the small message and the pop-up sheets. */
(function (Followup) {
  "use strict";

  var T = Followup.T, STATE = Followup.STATE, el = Followup.el, $ = Followup.$, clear = Followup.clear,
      pkOf = Followup.pkOf;

  Followup.isAsst = isAsst; Followup.stageOp = stageOp; Followup.reapplyStaged = reapplyStaged;
  Followup.toast = toast; Followup.confirmDialog = confirmDialog; Followup.closeSheet = closeSheet;
  Followup.openSheet = openSheet; Followup.copy = copy;

  // ---- Save model ------------------------------------------------------------------------------
  // Field edits (attendance marks, group settings, lesson requirements, templates, group assignments) are STAGED and
  // sent by the Save bar from assets/draft-store.js. Parent-contact marks and monthly marks stay immediate.
  Followup.OPEN_AFTER_SAVE = null;   // a group the teacher just assigned students to: open its tab once Save has reloaded the page
  Followup.NEED_RELOAD = false;      // set when a saved edit changed what the overview would list (group settings, new members)
  function isAsst() { return STATE.role === "assistant" || STATE.role === "sassistant"; }
  function stageOp(op) { return window.Draft.stage(op); }
  // Re-draw staged edits on top of freshly loaded data, so a refresh never overwrites a staged field.
  function reapplyStaged() {
    if (!window.Draft || !STATE.data) return;
    window.Draft.ops().forEach(function (op) {
      var p = op.payload || {}, d = STATE.data;
      if (op.action === "admin_followup_set_attendance") {
        d.facts = d.facts || {};
        (p.items || []).forEach(function (it) {
          var k = pkOf(it.phone); d.facts[k] = d.facts[k] || {};
          var f = d.facts[k][p.lesson] = d.facts[k][p.lesson] || { can_watch: true, attendance: null, watch_pct: null, quiz: { taken: false }, quiz_open: true, homework: { submitted: false } };
          f.attendance = it.mode || null;
          if (it.mode === "center") { f.can_watch = true; f.quiz_open = true; }
        });
      } else if (op.action === "admin_followup_save_group") {
        var g = Followup.allGroups().filter(function (x) { return x.group === p.group; })[0];
        if (g && !g.unclassified) { var s = Object.assign({}, p); delete s.group; g.settings = Object.assign({}, g.settings, s); }
      } else if (op.action === "admin_set_requirement") {
        d.lessons = d.lessons || {};
        var meta = d.lessons[p.lesson] = d.lessons[p.lesson] || { path: p.lesson };
        Object.keys(p).forEach(function (k) { if (k !== "lesson") meta[k] = p[k]; });
      } else if (op.action === "admin_followup_save_templates") {
        d.templates = d.templates || {};
        Object.keys(p.templates || {}).forEach(function (k) { var v = p.templates[k]; if (v) d.templates[k] = v; else delete d.templates[k]; });
      }
    });
  }

  // ---- toast / dialog / sheet ------------------------------------------------------------------
  Followup.toastTimer = null;
  function toast(text, opt) {
    opt = opt || {};
    var host = clear($("fu-toast-host"));
    var n = el("div", { class: "fu-toast" + (opt.err ? " err" : ""), role: opt.err ? "alert" : "status" }, [el("span", {}, [text])]);
    if (opt.undo) n.appendChild(el("button", { type: "button", onclick: function () { clear(host); opt.undo(); } }, ["تراجع"]));
    host.appendChild(n);
    clearTimeout(Followup.toastTimer);
    Followup.toastTimer = setTimeout(function () { clear(host); }, opt.undo ? 8000 : (opt.err ? 7000 : 3500));
  }
  function confirmDialog(text, okLabel, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var back = el("div", { class: "fu-back center", role: "presentation" });
      function done(v) { back.remove(); document.removeEventListener("keydown", onKey); resolve(v); }
      function onKey(e) { if (e.key === "Escape") done(false); }
      var ok = el("button", { class: "fu-btn primary", type: "button", onclick: function () { done(true); } }, [okLabel || "تأكيد"]);
      var chk = null;
      if (opts.check) {   // an explicit tick is required before the OK button works (bulk center = per-week decision)
        chk = el("input", { type: "checkbox", id: "fu-dialog-check" });
        ok.disabled = true;
        chk.addEventListener("change", function () { ok.disabled = !chk.checked; });
      }
      back.appendChild(el("div", { class: "fu-dialog", role: "alertdialog", "aria-modal": "true" }, [
        el("p", { style: "margin:0 0 16px;font-weight:700" }, [text]),
        chk ? el("label", { class: "fu-check" }, [chk, el("span", {}, [opts.check])]) : null,
        el("div", { class: "fu-btns two" }, [ok, el("button", { class: "fu-btn", type: "button", onclick: function () { done(false); } }, [opts.cancelLabel || "إلغاء"])]),
      ]));
      document.addEventListener("keydown", onKey);
      $("fu-layer").appendChild(back); ok.focus();
    });
  }
  function closeSheet() {
    var f = STATE.sheetClose; STATE.sheetClose = null;
    clear($("fu-layer")); document.body.style.overflow = "";
    if (f) f();
  }
  function openSheet(build, opts) {
    opts = opts || {};
    closeSheet();
    var returnTo = document.activeElement;
    var sheet = el("div", { class: "fu-sheet" + (opts.full ? " full" : ""), role: "dialog", "aria-modal": "true", "aria-label": opts.label || "" });
    var back = el("div", { class: "fu-back", onclick: function (e) { if (e.target === back) closeSheet(); } }, [sheet]);
    sheet.appendChild(el("div", { class: "fu-grab", "aria-hidden": "true" }));
    build(sheet);
    function onKey(e) { if (e.key === "Escape") closeSheet(); }
    document.addEventListener("keydown", onKey);
    STATE.sheetClose = function () { document.removeEventListener("keydown", onKey); if (returnTo && returnTo.focus && document.contains(returnTo)) returnTo.focus(); };
    $("fu-layer").appendChild(back);
    document.body.style.overflow = "hidden";
    var first = sheet.querySelector("a.fu-btn,button.fu-btn"); if (first) first.focus({ preventScroll: true });
  }
  function copy(text) {
    var t = T();
    var p = null;
    try { if (t.copyText) p = t.copyText(text); } catch (e) { p = null; }
    function fb() {
      var ta = el("textarea", { style: "position:fixed;opacity:0" }); ta.value = text; document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand("copy"); } catch (e) {} ta.remove(); return ok;
    }
    var done = function (ok) { toast(ok ? "تم النسخ ✓" : "تعذّر النسخ — انسخ يدويًا", { err: !ok }); };
    if (p && p.then) p.then(function () { done(true); }, function () { done(fb()); });
    else if (p === true || p === undefined && t.copyText) done(true);
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fb()); });
    else done(fb());
  }
})(window.FollowupPage = window.FollowupPage || {});
