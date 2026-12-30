/* Lesson access page: lesson names, chapters, school years and subscription scopes. */
(function (Access) {
  "use strict";

  var STATE = Access.STATE, el = Access.el;

  Access.lessonParts = lessonParts; Access.lessonShort = lessonShort; Access.pretty = pretty;
  Access.cmpLessons = cmpLessons; Access.byChapter = byChapter; Access.chapterHead = chapterHead;
  Access.subScope = subScope; Access.scopeInfo = scopeInfo; Access.scopeCovers = scopeCovers;
  Access.parentOf = parentOf; Access.orderedYears = orderedYears; Access.yearsShown = yearsShown;
  Access.yearPass = yearPass; Access.lessonYearSelect = lessonYearSelect;
  Access.sortLessonsByYear = sortLessonsByYear; Access.lessonOptionGroups = lessonOptionGroups;
  Access.scopeOptionNodes = scopeOptionNodes; Access.refillSelect = refillSelect;
  Access.allLessonsList = allLessonsList; Access.allTracksList = allTracksList;

  // ---- words -----------------------------------------------------------------------------------

  // Lesson folders come in three shapes: chapter-N-lesson-M-name, lesson-M-name and a bare name (the
  // site also has one "chaper-" typo). Every lesson is shown as "Chapter N · Lesson M — Name"; a numbered
  // lesson with no chapter in its folder takes the chapter of the nearest higher-numbered sibling.
  // Pin one by hand here if that guess is ever wrong: { "<full lesson path>": "2" }
  var CHAPTER_OVERRIDES = {};
  var LESSON_RE = /^(?:chap(?:t)?er-(\d+)-)?(?:lesson-(\d+)-)?(.+)$/i;
  function slugOf(p) { return String(p || "").split("/").pop(); }
  function sentence(t) { t = String(t).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim(); t = t.replace(/\bai\b/gi, "AI"); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
  function lessonParts(path) {
    var m = LESSON_RE.exec(slugOf(path));
    var o = { chapter: (m && m[1]) || CHAPTER_OVERRIDES[path] || "", num: (m && m[2]) || "", name: sentence(m ? m[3] : slugOf(path)) };
    if (!o.chapter && o.num && STATE.data) {
      var parent = parentOf(path), best = null;
      allLessonsList(STATE.data).forEach(function (l) {
        if (parentOf(l.lesson) !== parent) return;
        var q = LESSON_RE.exec(slugOf(l.lesson));
        if (q && q[1] && q[2] && +q[2] > +o.num && (!best || +q[2] < best.n)) best = { n: +q[2], c: q[1] };
      });
      if (best) o.chapter = best.c;
    }
    return o;
  }
  function lessonShort(path) { var p = lessonParts(path); return (p.num ? "Lesson " + p.num + " \u2014 " : "") + p.name; }
  function pretty(path) { var p = lessonParts(path); return (p.chapter ? "Chapter " + p.chapter + " \u00b7 " : "") + (p.num ? "Lesson " + p.num + " \u2014 " : "") + p.name; }
  function cmpLessons(a, b) {
    var pa = lessonParts(a), pb = lessonParts(b), n = function (v) { return v === "" ? 1e9 : +v; };
    return (parentOf(a) < parentOf(b) ? -1 : parentOf(a) > parentOf(b) ? 1 : 0) || n(pa.chapter) - n(pb.chapter) || n(pa.num) - n(pb.num) || (pa.name < pb.name ? -1 : 1);
  }
  function byChapter(items, pathOf) {
    var m = {}, out = [];
    items.slice().sort(function (a, b) { return cmpLessons(pathOf(a), pathOf(b)); }).forEach(function (x) {
      var k = lessonParts(pathOf(x)).chapter;
      if (!m[k]) { m[k] = { title: k ? "Chapter " + k : "Standalone lessons", items: [] }; out.push(m[k]); }
      m[k].items.push(x);
    });
    return out;
  }
  function chapterHead(title, note) { return el("div", { class: "ac-ch" }, [el("b", {}, [title]), el("span", {}, [note])]); }
  // Grade subscriptions: "<grade folder>#ch3" (chapter 3) / "#t1" (term 1), see subscription-plan.md.
  // Science also has "#t1" (half-year revision) and "#y1" (full year). "#p4" = a package the owner made; the server sends its name.
  var SUB_SCOPE_RE = /^(?:programming\/baccalaureate|science\/(?:secondary|preparatory)|math\/preparatory)\/grade-(\d+)-(?:secondary|preparatory)#(ch|t|y|p)(\d+)$/;
  function subScope(scope) {
    var m = SUB_SCOPE_RE.exec(String(scope || ""));
    return m ? { grade: m[1], kind: m[2], n: m[3], base: String(scope).slice(0, String(scope).indexOf("#")) } : null;
  }
  var PLAN_NAMES = {};
  Access.PLAN_NAMES = PLAN_NAMES;   // "<grade folder>#p4" -> the package name, filled when the overview loads
  function scopeInfo(scope) {
    var sub = subScope(scope);
    if (sub && sub.kind === "p") {
      return { title: (/preparatory/.test(scope) ? "Prep " : "Senior ") + sub.grade + (/^science\//.test(scope) ? " Science - " : /^math\//.test(scope) ? " Math - " : " Programming - ") +
        (PLAN_NAMES[scope] || "Package " + sub.n), sub: scope };
    }
    if (sub && /^science\//.test(scope)) {
      return { title: (/preparatory/.test(scope) ? "Prep " : "Senior ") + sub.grade + " Science - " +
        (sub.kind === "ch" ? "Chapter " + sub.n : sub.kind === "t" ? "Half-year revision" : "Full year"), sub: scope };
    }
    if (sub) return { title: "Senior " + sub.grade + " Programming - " + (sub.kind === "ch" ? "Chapter " + sub.n : "Half year (Term " + sub.n + ")"), sub: scope };
    if (scope === "*") return { title: "Every lesson on the site", sub: "*" };
    if (/\/\*$/.test(scope)) return { title: "All lessons in \u201c" + pretty(scope.slice(0, -2)) + "\u201d", sub: scope };
    return { title: pretty(scope), sub: scope };
  }
  function scopeCovers(scope, lesson) {
    if (!scope) return false;
    if (scope === "*" || scope === lesson) return true;
    // "#ch"/"#t" subscription scopes are decided server-side from the lesson tags; this copy only
    // feeds the "already has access" hint, so it deliberately treats them as not covering.
    return scope.slice(-2) === "/*" && lesson.indexOf(scope.slice(0, -1)) === 0;
  }
  function parentOf(path) {
    var i = String(path).lastIndexOf("/");
    return i > 0 ? path.slice(0, i) : "";
  }

  // ---- year (Prep 3 / Senior 1 / ...) ----------------------------------------------------------
  // A lesson belongs to a year when it sits under a grade folder (assets/grades.js, the same rule as
  // the master dashboard). Anything else (English, Math, "other") is not year-specific.
  var yearOf = window.Grades.ofPath;
  Access.yearOf = yearOf;
  function orderedYears(years) {
    return window.Grades.sort(years).concat(years.indexOf("") !== -1 ? [""] : []);
  }
  // The years on offer: the ones the lessons on this page are in (the server sends a teacher only his own),
  // and for the owner also the years of the students in `counts`.
  function yearsShown(counts) {
    return window.Grades.tabs(allLessonsList(STATE.data).map(function (l) { return l.lesson; }), window.StaffGuard ? window.StaffGuard.STATE.scope : [],
      Object.keys(counts || {}).filter(function (y) { return y && y !== "__none__" && (counts[y] || y === STATE.year); }));
  }
  // filter: "" = all years | "Senior 1" | ... | "__none__" = lessons not tied to a year
  function yearPass(filter, path) {
    if (!filter) return true;
    var y = yearOf(path);
    return filter === "__none__" ? !y : y === filter;
  }
  function lessonYearSelect(current) {
    var s = el("select", { class: "ac-input", "aria-label": "Filter by year", "data-year-filter": "" }, [
      el("option", { value: "" }, ["All years"]),
    ].concat(yearsShown().map(function (y) { return el("option", { value: y }, [y]); }), [
      el("option", { value: "__none__" }, ["Not year-specific"]),
    ]));
    s.value = current || "";
    if (s.selectedIndex < 0) s.value = "";   // the year bar can be on a year that has students but no lessons
    return s;
  }
  function sortLessonsByYear(list) {
    var seen = {};
    list.forEach(function (l) { seen[yearOf(l.lesson)] = 1; });
    return orderedYears(Object.keys(seen)).reduce(function (acc, y) {
      return acc.concat(list.filter(function (l) { return yearOf(l.lesson) === y; }).sort(function (x, z) { return cmpLessons(x.lesson, z.lesson); }));
    }, []);
  }
  // <optgroup>s of lesson <option>s, one group per year.
  function lessonOptionGroups(list) {
    var by = {};
    list.forEach(function (l) { var y = yearOf(l.lesson); (by[y] = by[y] || []).push(l); });
    return orderedYears(Object.keys(by)).map(function (y) {
      by[y].sort(function (x, z) { return cmpLessons(x.lesson, z.lesson); });
      return el("optgroup", { label: (y || "Other lessons") + " (" + by[y].length + ")" }, by[y].map(function (l) {
        return el("option", { value: l.lesson }, [pretty(l.lesson) + "  (" + l.lesson + ")"]);
      }));
    });
  }
  // Everything a "what does this cover" dropdown offers, narrowed to one year if asked.
  // opts: { lessonsOnly, custom, placeholder }
  function scopeOptionNodes(d, yearFilter, opts) {
    opts = opts || {};
    var all = allLessonsList(d);
    var nodes = [el("option", { value: "" }, [opts.placeholder || "Choose\u2026"])];
    lessonOptionGroups(all.filter(function (l) { return yearPass(yearFilter, l.lesson); })).forEach(function (g) { nodes.push(g); });
    if (!opts.lessonsOnly) {
      var folders = {};
      all.forEach(function (l) { var p = parentOf(l.lesson); if (p && yearPass(yearFilter, p)) folders[p] = 1; });
      var fk = Object.keys(folders).sort();
      if (fk.length) nodes.push(el("optgroup", { label: "A whole folder" }, fk.map(function (f) {
        return el("option", { value: f + "/*" }, ["All lessons in " + pretty(f) + (yearOf(f) ? " \u00b7 " + yearOf(f) : "") + "  (" + f + "/*)"]);
      })));
      if (!yearFilter) nodes.push(el("optgroup", { label: "Everything" }, [el("option", { value: "*" }, ["Every lesson on the site"])]));
    }
    if (opts.custom) nodes.push(el("optgroup", { label: "Other" }, [el("option", { value: "__custom" }, ["Type a path\u2026"])]));
    return nodes;
  }
  // Swap a <select>'s options in place (keeps the rest of the form as the teacher left it).
  function refillSelect(sel, nodes) {
    var keep = sel.value;
    sel.innerHTML = "";
    nodes.forEach(function (n) { sel.appendChild(n); });
    sel.value = keep;
    if (sel.value !== keep) sel.value = "";
  }

  // The real "every lesson on the site" list (from GitHub), falling back to whatever
  // the Videos/Quizzes sheets happen to know about if GITHUB_REPO isn't set yet or the
  // GitHub read failed for this load — so the dashboard degrades instead of breaking.
  function allLessonsList(d) {
    if (d.all_lessons && d.all_lessons.length) return d.all_lessons;
    var seen = {}, out = [];
    (d.videos || []).forEach(function (v) { if (!seen[v.lesson]) { seen[v.lesson] = 1; out.push({ lesson: v.lesson, track: v.lesson.split("/")[0] }); } });
    (d.quizzes || []).forEach(function (q) { if (!seen[q.lesson]) { seen[q.lesson] = 1; out.push({ lesson: q.lesson, track: q.lesson.split("/")[0] }); } });
    return out.sort(function (a, b) { return cmpLessons(a.lesson, b.lesson); });
  }
  function allTracksList(d) {
    if (d.tracks && d.tracks.length) return d.tracks;
    var seen = {};
    allLessonsList(d).forEach(function (l) { seen[l.track] = 1; });
    return Object.keys(seen).sort();
  }
})(window.AccessPage = window.AccessPage || {});
