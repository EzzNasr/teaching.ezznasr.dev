/* Results page: chapter averages, most missed questions, the student list and homework completion. */
(function (Results) {
  "use strict";

  var normalizePhone = Results.normalizePhone,
      phonesMatch = Results.phonesMatch, whenMs = Results.whenMs, R = Results.R, rowYear = Results.rowYear,
      parseQuestions = Results.parseQuestions, normQ = Results.normQ;

  Results.aggregateMostMissed = aggregateMostMissed; Results.catalogOf = catalogOf;
  Results.yearForRow = yearForRow; Results.buildRoster = buildRoster;
  Results.assignmentStatusForStudent = assignmentStatusForStudent;
  Results.assignmentStatusAggregate = assignmentStatusAggregate; Results.distinctSubjects = distinctSubjects;

  // -- Aggregation (all client-side, over whatever's currently filtered) --

  // Keyed on lesson + exact question text, so identical wording in two different
  // lessons is never merged.
  function aggregateMostMissed(quizRows) {
    var byKey = {};
    quizRows.forEach(function (row) {
      parseQuestions(row).forEach(function (q) {
        var answer = normQ(q);
        if (answer.pending) return;   // a written answer with no mark yet is not a mistake
        var key = (row.lesson || "") + "||" + (q.question || "");
        if (!byKey[key]) {
          byKey[key] = {
            question: q.question || "(untitled question)", lesson: row.lesson || "", subject: row.subject || "",
            chapter: R.chapterOf(q.chapter, row.lesson), type: q.type || "", wrong: 0, total: 0,
          };
        }
        byKey[key].total += 1;
        if (!answer.ok) byKey[key].wrong += 1;
      });
    });
    return Object.keys(byKey)
      .map(function (k) { return byKey[k]; })
      .filter(function (x) { return x.wrong > 0; })
      .sort(function (a, b) { return b.wrong - a.wrong; })
      .slice(0, 15);
  }

  // Which course a lesson belongs to ("Senior 1" / "Senior 2"), read from the
  // assignment catalog's folder layout. "" when the catalog hasn't loaded or
  // the lesson sits outside the year split.
  // Two grades can have a lesson with the same folder name (science chapter-1-lesson-1): the server's lesson_path says
  // which one a row is; when it can't tell, the student's own year decides, else the row belongs to neither grade.
  function catalogOf(r) {
    var same = Results.STATE.catalog.filter(function (c) { return c.subject === r.subject && c.lesson === r.lesson; });
    if (same.length < 2) return same[0] || null;
    var exact = same.filter(function (c) { return c.path === r.lesson_path; });
    if (exact.length) return exact[0];
    var y = rowYear(r), own = same.filter(function (c) { return c.year === y; });
    return own.length === 1 ? own[0] : null;
  }
  function yearForRow(r) { var c = catalogOf(r); return (c && c.year) || ""; }
  // Does this row count for catalog lesson c? A row nobody can place counts for each lesson with its name.
  function rowIsFor(r, c) {
    if (r.subject !== c.subject || r.lesson !== c.lesson) return false;
    var own = catalogOf(r);
    return !own || own === c;
  }

  function buildRoster(students, quizRows, subRows) {
    return (students || []).map(function (s) {
      var digits = normalizePhone(s.phone);
      var sq = quizRows.filter(function (r) { return phonesMatch(r.student_id, digits); });
      var ss = subRows.filter(function (r) { return phonesMatch(r.student_id, digits); });
      var totalScore = 0, totalMax = 0;
      sq.forEach(function (r) { totalScore += Number(r.score) || 0; totalMax += Number(r.total) || 0; });
      return {
        phone: s.phone,
        digits: digits,
        display_name: s.display_name || digits,
        parent_phone: s.parent_phone || "",
        created_at: s.created_at,
        year: s.year || "",
        status: Results.statusOf(s),
        quizzes: sq.length,
        avgPct: totalMax ? Math.round((totalScore / totalMax) * 100) + "%" : "\u2014",
        submissions: ss.length,
      };
    }).sort(function (a, b) { return String(a.display_name).localeCompare(String(b.display_name)); });
  }

  // For a given student, which catalog assignments apply to them (their
  // own year's grade-split lessons, plus every year-agnostic one), and
  // whether they've submitted each. Matches on subject+lesson against the
  // Submissions sheet — "lesson" there is the same folder slug the site
  // generates, so this is an exact string match, not fuzzy.
  function assignmentStatusForStudent(rosterEntry, catalog, subRows) {
    var applicable = catalog.filter(function (c) { return !c.year || c.year === rosterEntry.year; });
    var mySubs = subRows.filter(function (r) { return phonesMatch(r.student_id, rosterEntry.digits); });
    return applicable.map(function (c) {
      var match = mySubs.filter(function (r) { return rowIsFor(r, c); });
      match.sort(function (a, b) { return (whenMs(a.submitted_time) || 0) - (whenMs(b.submitted_time) || 0); });
      var latest = match.length ? match[match.length - 1] : null;
      var graded = latest && Number(latest.total) > 0;
      return {
        subject: c.subject, lesson: c.lesson, year: c.year, submitted: !!latest,
        when: latest ? (latest.submitted_time || latest.date) : null,
        score: graded ? Number(latest.score) || 0 : null,
        total: graded ? Number(latest.total) : null,
        attempts: match.length,
      };
    }).sort(function (a, b) {
      if (a.submitted !== b.submitted) return a.submitted ? 1 : -1; // not-yet-submitted first
      return (a.subject + a.lesson).localeCompare(b.subject + b.lesson);
    });
  }

  // Aggregate view (no student selected): per catalog lesson, how many of
  // the applicable roster have submitted vs. the size of that pool.
  function assignmentStatusAggregate(roster, catalog, subRows) {
    return catalog.map(function (c) {
      var pool = roster.filter(function (r) { return !c.year || r.year === c.year; });
      var submittedDigits = {};
      subRows.forEach(function (r) {
        if (rowIsFor(r, c)) submittedDigits[normalizePhone(r.student_id)] = true;
      });
      var submittedCount = pool.filter(function (r) { return submittedDigits[r.digits]; }).length;
      return { subject: c.subject, lesson: c.lesson, year: c.year, submitted: submittedCount, pool: pool.length };
    }).sort(function (a, b) {
      var ar = a.pool ? a.submitted / a.pool : 1, br = b.pool ? b.submitted / b.pool : 1;
      if (ar !== br) return ar - br; // lowest completion first
      return (a.subject + a.lesson).localeCompare(b.subject + b.lesson);
    });
  }

  function distinctSubjects(quizRows, subRows) {
    var set = {};
    quizRows.forEach(function (r) { if (r.subject) set[r.subject] = true; });
    subRows.forEach(function (r) { if (r.subject) set[r.subject] = true; });
    return Object.keys(set).sort();
  }
})(window.ResultsPage = window.ResultsPage || {});
