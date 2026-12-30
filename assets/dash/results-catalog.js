/* Results page: the list of lessons and homework read from the site's files. */
(function (Results) {
  "use strict";

  var catalogOf = Results.catalogOf;

  Results.isExcluded = isExcluded; Results.catalogTag = catalogTag;
  Results.fetchAssignmentCatalog = fetchAssignmentCatalog; Results.distinctTracks = distinctTracks;
  Results.trackForRow = trackForRow;

  // -- Assignment catalog (GitHub tree) --------------------------------
  // Year folders (see assets/grades.js for their names), e.g.
  // programming/baccalaureate/grade-2-secondary/loops-iteration/assignment.html
  // Any assignment.html NOT under a grade folder (English, Math, and any
  // Programming lesson outside the year split) applies to every year. This is read straight from the live repo tree, so it's
  // always current with zero manifest to maintain.
  // Lessons left out of EVERY number on this page (quiz attempts, submissions,
  // averages, chapters, most-missed, assignment completion, roster counts).
  // Add a lesson's folder name here to exclude another one.
  var EXCLUDED_LESSONS = ["introductory-session"];
  Results.EXCLUDED_LESSONS = EXCLUDED_LESSONS;
  function isExcluded(lesson) { return EXCLUDED_LESSONS.indexOf(String(lesson || "")) !== -1; }

  var GITHUB_REPO = "EzzNasr/teaching.ezznasr.dev";

  // A catalog entry with no year folder (English, Math, and any
  // ungrouped Programming lesson) used to just render as "both years" —
  // true, but useless as a tag, since it told you nothing about WHICH
  // subject that was and merged all three into one indistinct bucket.
  // This gives every such entry its own subject-based tag instead:
  // "English" / "Math" / "Other Programming" (the "Other" distinguishes
  // it from a grade-split Programming lesson, which already gets a real
  // "Senior 1"/"Prep 3" tag from its folder). A year-tagged
  // entry keeps showing its year exactly as before — this only changes
  // the year-less fallback.
  var SUBJECT_TAG_LABELS = { programming: "Other Programming", english: "English", math: "Math", science: "Science" };
  function catalogTag(c) {
    if (c.year) return c.year;
    if (SUBJECT_TAG_LABELS[c.subject]) return SUBJECT_TAG_LABELS[c.subject];
    // Any future subject added to common.SUBJECTS that isn't in the map
    // above yet still gets a readable tag instead of silently falling
    // through to "both years" again.
    return c.subject ? (c.subject.charAt(0).toUpperCase() + c.subject.slice(1)) : "Unspecified";
  }

  function fetchAssignmentCatalog() {
    var branches = ["main", "master"];
    function tryBranch(i) {
      if (i >= branches.length) return Promise.resolve([]);
      var url = "https://api.github.com/repos/" + GITHUB_REPO + "/git/trees/" + branches[i] + "?recursive=1";
      return fetch(url).then(function (resp) {
        if (!resp.ok) return tryBranch(i + 1);
        return resp.json().then(function (data) {
          if (!data || !Array.isArray(data.tree)) return tryBranch(i + 1);
          return parseCatalog(data.tree);
        });
      }).catch(function () { return tryBranch(i + 1); });
    }
    return tryBranch(0);
  }

  function parseCatalog(tree) {
    var catalog = [];
    tree.forEach(function (entry) {
      if (entry.type !== "blob" || !/\/assignment\.html$/.test(entry.path)) return;
      var segments = entry.path.split("/");
      if (segments.length < 3) return; // need at least subject/lesson/assignment.html
      var subject = segments[0];
      var lesson = segments[segments.length - 2];
      if (isExcluded(lesson)) return;
      if (!window.Grades.inScope(entry.path, window.StaffGuard.STATE.scope)) return;   // a teacher: his own subjects only
      var year = null;
      var track = null;
      for (var i = 1; i < segments.length - 2; i++) {
        var y = window.Grades.ofPath(segments[i]);
        if (y) {
          year = y;
        } else if (!track) {
          // First non-year folder between subject and the lesson itself —
          // e.g. "baccalaureate" in programming/baccalaureate/grade-2-
          // secondary/.../assignment.html. A lesson with no such folder
          // (subject/lesson/assignment.html directly) has no track, same
          // as it has no year.
          track = segments[i];
        }
      }
      catalog.push({ subject: subject, lesson: lesson, year: year, track: track, path: segments.slice(0, -1).join("/") });
    });
    return catalog;
  }

  function distinctTracks() {
    var set = {};
    Results.STATE.catalog.forEach(function (c) { if (c.track) set[c.track] = true; });
    return Object.keys(set).sort();
  }

  // Quiz/submission rows only ever carried subject+lesson, never the
  // folder structure above them — so a Track filter can't read r.track
  // directly off a quiz/submission row the way it can off a catalog
  // entry. This looks it up by joining back to the catalog on
  // subject+lesson instead. Returns "" (no match) if the catalog hasn't
  // loaded yet, or the lesson's assignment.html has since been removed/
  // renamed in the repo — those rows just won't match any specific track
  // filter, same as they wouldn't match a specific year filter either.
  function trackForRow(r) { var c = catalogOf(r); return (c && c.track) || ""; }
})(window.ResultsPage = window.ResultsPage || {});
