/* Results page: the lists (students, quizzes, homework, chapters, most missed). */
(function (Results) {
  "use strict";

  var el = Results.el, fmtPct = Results.fmtPct, scoreClass = Results.scoreClass, isTruthyFlag = Results.isTruthyFlag,
      displayPhone = Results.displayPhone, fmtWhen = Results.fmtWhen, durationLabel = Results.durationLabel,
      R = Results.R, parseJsonList = Results.parseJsonList, trail = Results.trail,
      attemptChapter = Results.attemptChapter, lessonTrail = Results.lessonTrail, attemptRow = Results.attemptRow,
      appendByYear = Results.appendByYear, rowYear = Results.rowYear, newestFirst = Results.newestFirst,
      parseQuestions = Results.parseQuestions, aggregateMostMissed = Results.aggregateMostMissed,
      yearForRow = Results.yearForRow, buildRoster = Results.buildRoster,
      assignmentStatusForStudent = Results.assignmentStatusForStudent,
      assignmentStatusAggregate = Results.assignmentStatusAggregate, catalogTag = Results.catalogTag,
      tsStudentInfo = Results.tsStudentInfo, tsTeacherNames = Results.tsTeacherNames, STATE = Results.STATE,
      matchesSearch = Results.matchesSearch, matchesPhoneSearch = Results.matchesPhoneSearch,
      yearScopedStudents = Results.yearScopedStudents, lessonInYearScope = Results.lessonInYearScope;

  Results.renderAssignmentCompletion = renderAssignmentCompletion; Results.renderMostMissed = renderMostMissed;
  Results.renderChapterSection = renderChapterSection; Results.renderQuizSection = renderQuizSection;
  Results.renderSubmissionsSection = renderSubmissionsSection;
  Results.renderStudentsSection = renderStudentsSection; Results.sectionTabs = sectionTabs;

  function renderAssignmentCompletion() {
    var section = el("section", { class: "dash-section", id: "sec-completion" }, sectionHead("Assignment completion", null,
      "Programming lessons in a grade folder count only toward that year; everything else is tagged by subject. " +
      "The catalog is read live from GitHub, so a lesson with no submissions still shows up."));

    if (STATE.catalogError) {
      section.appendChild(el("div", { class: "dash-empty" }, [
        "Couldn't load the assignment catalog from GitHub (" + STATE.catalogError + ") \u2014 completion tracking is unavailable this load. Quiz/submission history above is unaffected."
      ]));
      return section;
    }
    if (!STATE.catalog.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No assignment.html files found in the repo \u2014 check GITHUB_REPO/branch in master.html if this looks wrong."]));
      return section;
    }

    var roster = buildRoster(yearScopedStudents(), STATE.quizRows, STATE.subRows);
    var subjectFilter = STATE.filterSubject;
    var trackFilter = STATE.filterTrack;
    var catalog = STATE.catalog.filter(function (c) {
      return (!subjectFilter || c.subject === subjectFilter) && (!trackFilter || c.track === trackFilter);
    });

    if (STATE.filterPhone) {
      var rosterEntry = roster.filter(function (r) { return r.digits === STATE.filterPhone; })[0];
      if (!rosterEntry) { section.appendChild(el("div", { class: "dash-empty" }, ["Student not found."])); return section; }
      if (!rosterEntry.year) {
        section.appendChild(el("div", { class: "dash-empty" }, [rosterEntry.display_name + " doesn't have a year on file yet, so year-restricted assignments can't be matched \u2014 only year-agnostic ones are shown below."]));
      }
      var perStudent = assignmentStatusForStudent(rosterEntry, catalog, STATE.subRows);
      if (!perStudent.length) {
        section.appendChild(el("div", { class: "dash-empty" }, ["No applicable assignments found for this filter."]));
        return section;
      }
      var list = el("div", { class: "d-list" });
      perStudent.forEach(function (a) {
        var main = [
          el("div", { class: "dash-row-title", dir: "auto" }, [R.lessonLabel(a.lesson)]),
          el("div", { class: "dash-row-sub" }, [a.year ? (a.subject + " \u00b7 " + a.year) : catalogTag(a)]),
        ];
        if (a.submitted && a.when) {
          main.push(el("div", { class: "dash-row-sub" }, ["Submitted " + fmtWhen(a.when) + (a.attempts > 1 ? " \u00b7 " + a.attempts + " attempts" : "")]));
        }
        var right = !a.submitted ? el("div", { class: "dash-score is-low" }, ["Not yet"])
          : a.total ? el("div", { class: "dash-score " + scoreClass(a.score, a.total) }, [a.score + "/" + a.total, el("small", {}, [fmtPct(a.score, a.total)])])
          : el("div", { class: "dash-score is-good" }, ["Submitted"]);
        list.appendChild(el("div", { class: "dash-row" }, [el("div", { class: "dash-row-main" }, main), right]));
      });
      section.appendChild(list);
      return section;
    }

    // Aggregate view — respects the year filter too, but only to narrow
    // which lessons are shown, not to change the roster pool per lesson
    // (that's still each lesson's own applicable-year pool).
    var aggregate = assignmentStatusAggregate(roster, catalog, STATE.subRows)
      .filter(lessonInYearScope);
    if (!aggregate.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No applicable assignments found for this filter."]));
      return section;
    }
    appendByYear(section, aggregate, function (a) { return a.year || ""; }, function (a) {
      var pct = a.pool ? a.submitted / a.pool : 1;
      var barClass = pct >= 0.8 ? "is-good" : (pct < 0.5 ? "is-low" : "");
      return el("div", { class: "dash-chapter" }, [
        el("div", { class: "dash-chapter-top" }, [
          el("b", { dir: "auto" }, [R.lessonLabel(a.lesson)]),
          document.createTextNode((a.year ? (a.subject + " \u00b7 " + a.year) : catalogTag(a)) + " \u00b7 " + a.submitted + "/" + a.pool),
        ]),
        el("div", { class: "dash-bar" }, [
          el("div", { class: "dash-bar-fill " + barClass, style: "width:" + Math.max(3, Math.round(pct * 100)) + "%" }),
        ]),
      ]);
    }, { paged: false, emptyLabel: "Both years" });
    return section;
  }

  function renderMostMissed(quizRows) {
    var section = el("section", { class: "dash-section", id: "sec-missed" }, sectionHead("Most missed questions", null,
      "The 15 questions with the most wrong answers in the current view."));
    var ranked = aggregateMostMissed(quizRows);
    if (!ranked.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No missed questions in the current view."]));
      return section;
    }
    var list = el("div", { class: "d-list" });
    ranked.forEach(function (q, i) {
      var info = R.lessonInfo(q.lesson);
      var text = q.question;
      if (q.type === "match") { var k = text.lastIndexOf(" \u2014 "); if (k > 0) text = text.slice(k + 3) + "  (" + text.slice(0, k) + ")"; }
      list.appendChild(el("div", { class: "dash-row" }, [
        el("div", { class: "dash-rank" }, [String(i + 1)]),
        el("div", { class: "dash-row-main" }, [
          el("div", { class: "dash-missed-q", dir: "auto" }, [text]),
          trail([R.subjectName(q.subject), q.chapter ? "Chapter " + q.chapter : "", info.num ? "Lesson " + info.num : "", info.name, "Quiz"]),
        ]),
        el("div", { class: "dash-score is-low" }, [q.wrong + "/" + q.total, el("small", {}, ["missed"])]),
      ]));
    });
    section.appendChild(list);
    return section;
  }

  function renderChapterSection(quizRows, subRows) {
    var section = el("section", { class: "dash-section", id: "sec-chapters" }, sectionHead("Chapters and lessons", null,
      "Missed questions grouped by chapter and lesson. Bars show quiz accuracy across the current view."));
    var tree = R.buildTree(quizRows, subRows, { groupOf: function (r) { return yearForRow(r); } });
    if (!tree.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No chapter-tagged questions in the current view."]));
      return section;
    }
    section.appendChild(R.renderChapters(tree, { mode: "master" }));
    return section;
  }

  function sectionHead(title, count, note) {
    var out = [el("div", { class: "d-sec-head" }, [el("h2", {}, [title, count === null ? null : el("span", { class: "d-count" }, [String(count)])])])];
    if (note) out.push(el("p", { class: "dash-section-note" }, [note]));
    return out;
  }

  function renderQuizSection(quizRows) {
    var section = el("section", { class: "dash-section", id: "sec-quizzes" }, sectionHead("Quiz attempts", quizRows.length,
      "Select an attempt to see exactly what the student got wrong."));
    if (!quizRows.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No quiz attempts match the current filters."]));
      return section;
    }
    appendByYear(section, newestFirst(quizRows), rowYear, function (r) {
      var score = Number(r.score) || 0, total = Number(r.total) || 0;
      var qs = parseQuestions(r);
      qs.forEach(function (q) { if (q && typeof q === "object") q._sid = r.dedupe_key; });
      var slug = r.lesson || "";
      var info = R.lessonInfo(slug);
      var centre = String(r.source || "") === "centre";   // solved on paper at the centre, entered by staff (admin_centre_record)
      var took = centre ? "" : durationLabel(r.start_time, r.end_time);
      return attemptRow({
        breakdown: R.markBreakdown(r, qs),
        title: (r.name || "Unknown") + " \u2014 " + (info.name || r.quiz_title || "Quiz"),
        trail: [R.chip("quiz", "Quiz")].concat(centre ? [R.chip("centre", "Centre \u00b7 paper")] : [], lessonTrail(r.subject, slug, attemptChapter(qs, slug)),
          [fmtWhen(centre ? r.date : (r.start_time || r.date)), took ? "took " + took : "", centre && r.note ? "\ud83d\udcdd " + r.note : ""]),
        score: score, total: total,
        items: function () { return qs; },
      });
    });
    return section;
  }

  var SUB_LABEL = { text: "Written answer", url: "Link", file: "File", both: "Answer + file", graded: "Graded" };

  function renderSubmissionsSection(subRows) {
    var section = el("section", { class: "dash-section", id: "sec-submissions" }, sectionHead("Submissions", subRows.length));
    if (!subRows.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No submissions match the current filters."]));
      return section;
    }
    appendByYear(section, newestFirst(subRows), rowYear, function (r) {
      var when = fmtWhen(r.submitted_time || r.date);
      var slug = r.lesson || "";
      var info = R.lessonInfo(slug);
      var answers = r.submission_type === "graded" ? parseJsonList(r.answers_json) : [];
      var title = (r.name || "Unknown") + " \u2014 " + (info.name || r.lesson || "Assignment");
      var tr = [R.chip("assign", "Assignment")].concat(lessonTrail(r.subject, slug, attemptChapter(answers, slug)), [when]);
      if (r.submission_type === "graded" && Number(r.total) > 0) {
        answers.forEach(function (q) { if (q && typeof q === "object") q._sid = r.dedupe_key; });
        return attemptRow({ title: title, trail: tr, breakdown: R.markBreakdown(r, answers), score: Number(r.score) || 0, total: Number(r.total), items: function () { return answers; } });
      }
      var main = el("div", { class: "dash-row-main" }, [
        el("div", { class: "at-title" }, [el("div", { class: "dash-row-title", dir: "auto" }, [title])]),
        trail(tr),
      ]);
      if (r.submission_type === "text" && r.text) {
        var truncNote = isTruthyFlag(r.text_truncated) ? " (preview only \u2014 full text saved)" : "";
        main.appendChild(el("div", { class: "dash-sub-text", dir: "auto" }, [r.text + truncNote]));
      }
      var row = el("div", { class: "dash-row" }, [main, el("div", { class: "dash-badge" }, [SUB_LABEL[r.submission_type] || r.submission_type || "Submission"])]);
      if (r.submission_type === "url" && r.url) {
        row.insertBefore(el("a", { class: "dash-link", href: r.url, target: "_blank", rel: "noopener" }, ["Open link"]), row.lastChild);
      }
      if (r.submission_type === "file" && r.file_id) {
        row.insertBefore(el("a", { class: "dash-link", href: "https://drive.google.com/file/d/" + r.file_id + "/view", target: "_blank", rel: "noopener" }, ["Open file"]), row.lastChild);
      }
      return row;
    });
    return section;
  }

  // Student data: contact details plus per-student totals, at the bottom.
  // Follows the year tabs, the Student picker and the search box.
  function renderStudentsSection() {
    var roster = buildRoster(yearScopedStudents(), STATE.quizRows, STATE.subRows).filter(function (r) {
      if (STATE.filterPhone && r.digits !== STATE.filterPhone) return false;
      if (STATE.search && !(matchesSearch(r.display_name) || matchesPhoneSearch(r.phone) || matchesPhoneSearch(r.parent_phone))) return false;
      return true;
    });
    var section = el("section", { class: "dash-section", id: "sec-students" }, sectionHead("Students", roster.length,
      "Contact details and totals for each registered student."));
    if (!roster.length) {
      section.appendChild(el("div", { class: "dash-empty" }, ["No students match the current filters."]));
      return section;
    }
    appendByYear(section, roster, function (r) { return r.year; }, function (r) {
      return el("div", { class: "dash-row" }, [
        el("div", { class: "dash-row-main" }, [
          el("div", { class: "dash-row-title", dir: "auto" }, [r.display_name]),
          trail(["Phone " + (displayPhone(r.phone) || "\u2014"), "Parent " + (displayPhone(r.parent_phone) || "not on file"), r.created_at ? "Joined " + fmtWhen(r.created_at) : ""]),
        ]),
        el("div", { class: "dash-badge" }, [r.year || "No year"]),
        STATE.attribution ? el("div", { class: "dash-badge ts-who", dir: "auto" }, [
          (STATE.teacher ? "" : tsTeacherNames(STATE.attribution, r).join(" + ") + " \u00b7 ") +
          (tsStudentInfo(STATE.attribution, r.phone).subjects.join(", ") || "no subject yet")]) : null,
        el("div", { class: "dash-badge" }, [r.quizzes + " quiz" + (r.quizzes === 1 ? "" : "zes")]),
        el("div", { class: "dash-score" }, [r.avgPct]),
        el("div", { class: "dash-badge" }, [r.submissions + " sub" + (r.submissions === 1 ? "" : "s")]),
      ]);
    }, { paged: false });
    return section;
  }

  // One section is shown at a time; the tab bar switches between them.
  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  function sectionTabs(items, onSelect) {
    var buttons = items.map(function (it) {
      var on = STATE.activeTab === it.id;
      var btn = el("button", {
        type: "button", role: "tab", id: "tab-" + it.id, "aria-controls": "panel-sections",
        "aria-selected": String(on), tabindex: on ? "0" : "-1", class: on ? "is-on" : "",
      }, [it.label, it.count === null || it.count === undefined ? null : el("span", { class: "d-tab-count" }, [String(it.count)])]);
      btn.addEventListener("click", function () { onSelect(it.id, false); });
      return btn;
    });
    var bar = el("div", { class: "d-tabs", role: "tablist", "aria-label": "Sections" }, buttons);
    bar.addEventListener("keydown", function (e) {
      var i = items.map(function (it) { return it.id; }).indexOf(STATE.activeTab);
      var next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      next = (next + items.length) % items.length;
      onSelect(items[next].id, true);
    });
    return el("div", { class: "d-tabs-wrap" }, [bar]);
  }
})(window.ResultsPage = window.ResultsPage || {});
