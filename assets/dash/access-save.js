/* Lesson access page: sending changes to the server, and the changes waiting for Save. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el, api = Access.api, pretty = Access.pretty;

  Access.setToast = setToast; Access.refreshToast = refreshToast; Access.isOwner = isOwner;
  Access.isAsst = isAsst; Access.reapplyStaged = reapplyStaged; Access.groupOwnerRow = groupOwnerRow;
  Access.run = run; Access.runMany = runMany;

  // ---- talking to the server -------------------------------------------------------------------

  function setToast(ok, text) { STATE.toast = { ok: ok, text: text }; }

  // Puts the current message (or none) at the top without rebuilding the page, so a form the
  // teacher is filling in keeps what they chose when something fails.
  function refreshToast() {
    var old = document.querySelector("#dashboard .ac-toast");
    if (old) old.remove();
    var t = Access.toastNode();
    var head = document.querySelector("#dashboard .dash-head");
    if (t && head) head.insertAdjacentElement("afterend", t);
  }

  // ---- Save model ------------------------------------------------------------------------------
  // Field edits (group members, quiz / lesson / video locks) are STAGED and sent by the Save bar from
  // assets/draft-store.js. Decisions (payments, grants, revokes) stay immediate. Every fresh load of the overview
  // re-applies the staged edits on top, so a refresh never loses or overwrites one.
  var STAGED = { admin_group_add: 1, admin_group_remove: 1, admin_set_quiz_lock: 1, admin_set_lesson_lock: 1, admin_set_video: 1 };
  Access.NEED_RELOAD = false;
  function isOwner() { return STATE.role === "admin"; }
  function isAsst() { return STATE.role === "assistant" || STATE.role === "sassistant"; }
  function stageId(p) {
    return p.action + ":" + (p.group || p.lesson || "") + ":" + (p.slot || "") + ":" + (p.phones ? p.phones.slice().map(Access.keyOf).sort().join(",") : "");
  }
  function stageLabel(p) {
    var n = p.phones ? p.phones.length : 0;
    if (p.action === "admin_group_add") return "Add " + n + " to \u201c" + p.group + "\u201d";
    if (p.action === "admin_group_remove") return "Remove " + n + " from \u201c" + p.group + "\u201d";
    if (p.action === "admin_set_quiz_lock") return (p.locked ? "Lock" : "Open") + " quiz \u00b7 " + pretty(p.lesson);
    if (p.action === "admin_set_lesson_lock") return (p.locked ? "Lock" : "Open") + " lesson \u00b7 " + pretty(p.lesson);
    return (p.locked ? "Lock" : "Open") + " video \u00b7 " + pretty(p.lesson);
  }
  // The same change drawn locally, so the page shows it at once. A new (not yet existing) group is not drawn until Save.
  function applyLocal(p) {
    var d = STATE.data; if (!d) return;
    var lesson = p.lesson ? Access.canonKey(p.lesson) : "";
    function row(list, pred, make) {
      var r = (list || []).filter(pred)[0];
      if (r) return r;
      if (make) { r = make(); list.push(r); }
      return r;
    }
    if (p.action === "admin_set_quiz_lock") { d.quizzes = d.quizzes || []; row(d.quizzes, function (x) { return x.lesson === lesson; }, function () { return { lesson: lesson }; }).locked = !!p.locked; }
    else if (p.action === "admin_set_lesson_lock") { d.lesson_locks = d.lesson_locks || []; row(d.lesson_locks, function (x) { return x.lesson === lesson; }, function () { return { lesson: lesson }; }).locked = !!p.locked; }
    else if (p.action === "admin_set_video") { var v = row(d.videos, function (x) { return x.lesson === lesson && x.slot === p.slot; }); if (v) v.locked = !!p.locked; }
    else if (p.action === "admin_group_remove") {
      var g = (d.groups || []).filter(function (x) { return x.group === p.group; })[0];
      if (g) g.members = g.members.filter(function (m) { return (p.phones || []).every(function (ph) { return Access.keyOf(ph) !== Access.keyOf(m.phone); }); });
    } else if (p.action === "admin_group_add") {
      var g2 = (d.groups || []).filter(function (x) { return x.group === p.group; })[0];
      if (g2) (p.phones || []).forEach(function (ph) {
        if (g2.members.some(function (m) { return Access.keyOf(m.phone) === Access.keyOf(ph); })) return;
        var known = (d.roster || []).filter(function (r) { return Access.keyOf(r.phone) === Access.keyOf(ph); })[0];
        g2.members.push({ phone: ph, name: known ? known.name : "", known_student: !!known });
      });
    }
  }
  function reapplyStaged() {
    if (!window.Draft) return;
    window.Draft.ops().forEach(function (op) { applyLocal(Object.assign({ action: op.action }, op.payload)); });
  }
  // okText = the confirmation the old instant path showed ("Approved Sara…", "… is now open."): shown once Save has
  // sent every op of this batch, so the "Staged: … Use Save to apply." line does not stay up after a save.
  function stageRun(payloads, okText) {
    var left = payloads.length;
    payloads.forEach(function (p) {
      var rest = Object.assign({}, p); delete rest.action;
      window.Draft.stage({ id: stageId(p), label: stageLabel(p), action: p.action, payload: rest,
        onSaved: function (res) {
          Access.NEED_RELOAD = true;
          if (--left > 0) return;
          var txt = "";
          try { txt = typeof okText === "function" ? okText(res || {}) : okText; } catch (e) { txt = ""; }
          setToast(true, txt || ("Saved: " + payloads.map(stageLabel).join("; ") + "."));
          refreshToast();
        },
        onFailed: function (r) { setToast(false, (r && r.error) || "That didn't work."); refreshToast(); } });
      applyLocal(p);
    });
    setToast(true, "Staged: " + payloads.map(stageLabel).join("; ") + ". Use Save to apply.");
    STATE.open = null;
    Access.render();
    return Promise.resolve();
  }
  function groupOwnerRow(g) {
    var btn = el("button", { class: "ac-btn", type: "button" }, ["Group owner\u2026"]);
    var host = el("div", { class: "ac-row" }, [btn]);
    btn.addEventListener("click", function () {
      btn.disabled = true;
      api({ action: "p4_admin_list_teachers" }).then(function (r) {
        var sel = el("select", { class: "ac-input", "aria-label": "Group owner" },
          [el("option", { value: "" }, ["Me (owner)"])].concat((r.teachers || []).map(function (t) { return el("option", { value: t.phone }, [(t.name || t.phone) + (t.scope ? " \u00b7 " + t.scope : "")]); })));
        var set = el("button", { class: "ac-btn primary", type: "button" }, ["Set owner"]);
        set.addEventListener("click", function () {
          set.disabled = true;
          api({ action: "p4_admin_set_group_owner", group: g.group, owner_phone: sel.value }).then(function () {
            setToast(true, "Owner of \u201c" + g.group + "\u201d updated."); Access.render();
          }, function (e) { setToast(false, (e && e.message) || "That didn't work."); Access.render(); });
        });
        host.appendChild(sel); host.appendChild(set);
      }, function (e) { btn.disabled = false; setToast(false, (e && e.message) || "That didn't work."); Access.render(); });
    });
    return host;
  }

  function run(payload, okText, btn) {
    if (isAsst() && payload.action === "admin_decide_payment") { setToast(false, "Not authorized."); refreshToast(); if (btn) btn.disabled = false; return Promise.resolve(); }   // assistants never decide payments (contract A16)
    if (window.Draft && STAGED[payload.action]) return stageRun([payload], okText);
    STATE.toast = null;
    refreshToast();
    return api(payload).then(
      function (res) {
        setToast(true, typeof okText === "function" ? okText(res) : okText);
        STATE.open = null;
        return Access.load(true);
      },
      function (err) {
        setToast(false, (err && err.message) || "That didn't work.");
        refreshToast();
        if (btn) btn.disabled = false;
      }
    );
  }

  // Same as run(), for an action that needs several calls (e.g. open a lesson AND the videos
  // that were locked on their own). Stops at the first failure; whatever already went through
  // stays done, and the refresh below shows the real state.
  function runMany(payloads, okText, btn) {
    if (window.Draft && payloads.every(function (p) { return STAGED[p.action]; })) return stageRun(payloads, okText);
    STATE.toast = null;
    refreshToast();
    return payloads.reduce(function (chain, p) {
      return chain.then(function () { return api(p); });
    }, Promise.resolve()).then(
      function () {
        setToast(true, okText);
        STATE.open = null;
        return Access.load(true);
      },
      function (err) {
        setToast(false, (err && err.message) || "That didn't work.");
        refreshToast();
        if (btn) btn.disabled = false;
        return Access.load(true);
      }
    );
  }
})(window.AccessPage = window.AccessPage || {});
