/* Lesson access page: loading the overview, with old lesson names merged into current ones. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, api = Access.api, PLAN_NAMES = Access.PLAN_NAMES, isAsst = Access.isAsst,
      reapplyStaged = Access.reapplyStaged;

  Access.canonKey = canonKey; Access.load = load;

  // ---- old/typo'd lesson keys -> one lesson -------------------------------------------------------
  // assets/lesson-aliases.json maps renamed keys ("lesson-1-...", "chaper-1-lesson-3-...") to the current
  // "chapter-N-lesson-M-..." key. The server already does this; doing it here too means a grant, quiz or
  // video stored under the old spelling can never show up as a second row for the same lesson.
  var ALIASES = null;
  function loadAliases() {
    if (ALIASES) return Promise.resolve(ALIASES);
    return fetch("/assets/lesson-aliases.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; })
      .then(function (j) { ALIASES = j && typeof j === "object" ? j : {}; delete ALIASES._comment; return ALIASES; });
  }
  function canonKey(k) {
    var s = String(k == null ? "" : k), l = s.toLowerCase();
    return ALIASES && Object.prototype.hasOwnProperty.call(ALIASES, l) ? ALIASES[l] : s;
  }
  function canonOverview(d) {
    (d.access || []).forEach(function (a) { if (a.scope) a.scope = canonKey(a.scope); });
    (d.payments || []).forEach(function (p) {
      if (p.scope) p.scope = canonKey(p.scope);
      if (p.info && /#p\d+$/.test(p.scope)) PLAN_NAMES[p.scope] = p.info.plan;
    });
    (d.access || []).forEach(function (a) { if (a.plan) PLAN_NAMES[a.scope] = a.plan; });
    ["quizzes", "videos", "lesson_locks", "all_lessons"].forEach(function (name) {
      var list = d[name];
      if (!list) return;
      list.forEach(function (x) { if (x.lesson) x.lesson = canonKey(x.lesson); });
      if (name === "videos") return;            // several videos (slots) per lesson are normal
      var seen = {};
      d[name] = list.filter(function (x) { if (!x.lesson) return true; if (seen[x.lesson]) return false; seen[x.lesson] = 1; return true; });
    });
    return d;
  }

  function load(quiet) {
    if (!quiet) Access.renderLoading();
    // Both are asked for at the same time; the names are only needed once the answer is here.
    return Promise.all([api({ action: "admin_access_overview" }), loadAliases()]).then(
      function (got) {
        var data = got[0];
        STATE.data = canonOverview(data);
        reapplyStaged();
        if (!STATE.tab) { var t0 = null; try { t0 = (/[?&]tab=(requests|access)/.exec(location.search) || [])[1] || sessionStorage.getItem("access-tab"); } catch (e) {} STATE.tab = t0 || (data.counts.pending > 0 && !isAsst() ? "requests" : "access"); }
        Access.render();
      },
      function (err) {
        var msg = (err && err.message) || "Couldn't load the access dashboard. Try refreshing.";
        if (msg === "Not authorized.") msg = "This account is signed in, but doesn't have admin access. Set is_admin = TRUE on this row in the Students sheet to use this dashboard.";
        Access.renderError(msg);
      }
    );
  }
})(window.AccessPage = window.AccessPage || {});
