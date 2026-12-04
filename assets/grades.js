/* grades.js: the one list of grades the dashboards use.
   A student's grade is the label they picked at sign-up (auth.js has the same list; R-GRADES-1 keeps them equal).
   A lesson's grade comes from its folder: .../grade-3-preparatory/... is "Prep 3", .../grade-1-secondary/... is "Senior 1".
   Display only: the server decides which students and lessons a teacher gets. */
(function (root) {
  "use strict";
  var SIGNUP = ["Prep 3", "Senior 1", "Senior 2", "Senior 3", "Engineering Student", "Other"];
  var NAMES = { preparatory: "Prep ", secondary: "Senior " };

  function ofPath(path) {
    var m = /(?:^|\/)grade-(\d+)-(secondary|preparatory)(?:\/|#|$)/i.exec(String(path || ""));
    return m ? NAMES[m[2].toLowerCase()] + m[1] : "";
  }
  // School grades in order, then the other sign-up choices, then anything else by name.
  function rank(label) {
    var m = /^(Prep|Senior) (\d+)$/.exec(label);
    if (m) return (m[1] === "Prep" ? 0 : 100) + Number(m[2]);
    var i = SIGNUP.indexOf(label);
    return i === -1 ? 900 : 200 + i;
  }
  function sort(labels) {
    var seen = {};
    return labels.filter(function (l) { if (!l || seen[l]) return false; seen[l] = 1; return true; })
      .sort(function (a, b) { return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0); });
  }
  // StaffGuard.STATE.scope: the subjects of a teacher (or of a teacher's assistant). Empty or "*" = the owner's side.
  function isScoped(scope) { return !!(scope && scope.length) && scope.indexOf("*") === -1; }
  function inScope(path, scope) { return !isScoped(scope) || scope.indexOf(String(path || "").split("/")[0].toLowerCase()) !== -1; }

  // The grade tabs to show. A teacher: the grades his subjects have lessons in. The owner: every grade that has
  // lessons or that is in `used` (the grades of the students on the page). No lesson list (it failed to load): `used`.
  function tabs(paths, scope, used) {
    var content = (paths || []).filter(function (p) { return inScope(p, scope); }).map(ofPath);
    return sort(isScoped(scope) && paths && paths.length ? content : content.concat(used || []));
  }
  // Every lesson path on the site (built with the pages). Never rejects.
  function loadPaths() {
    return fetch("/assets/lesson-titles.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { return Object.keys(j || {}); }).catch(function () { return []; });
  }

  root.Grades = { SIGNUP: SIGNUP, ofPath: ofPath, sort: sort, isScoped: isScoped, inScope: inScope, tabs: tabs, loadPaths: loadPaths };
})(typeof window !== "undefined" ? window : globalThis);
