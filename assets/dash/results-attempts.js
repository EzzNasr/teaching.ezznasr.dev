/* Results page: one attempt with its questions, long lists in pages and lists split by year. */
(function (Results) {
  "use strict";

  var el = Results.el, fmtPct = Results.fmtPct, scoreClass = Results.scoreClass, isTruthyFlag = Results.isTruthyFlag,
      normalizePhone = Results.normalizePhone, R = Results.R;

  Results.parseJsonList = parseJsonList; Results.trail = trail; Results.attemptChapter = attemptChapter;
  Results.lessonTrail = lessonTrail; Results.attemptRow = attemptRow; Results.appendByYear = appendByYear;
  Results.rowYear = rowYear; Results.newestFirst = newestFirst; Results.parseQuestions = parseQuestions; Results.normQ = normQ;
  Results.maskPhone = maskPhone;

  // -- Per-question detail ---------------------------------------------------
  // Quizzes store {question, your_answer, correct_answer, is_correct,
  // chapter}; graded assignments store {prompt, chosen, correct_answer,
  // is_correct, chapter}. One shape for both. A row saved by the very old
  // wrong-only format has no is_correct at all — every entry in it is a miss.
  function normQ(q) {
    return {
      question: q.question || q.prompt || "(untitled question)",
      chosen: q.your_answer !== undefined ? q.your_answer : q.chosen,
      correct: q.correct_answer,
      ok: (q.type === "written" && q.awarded !== undefined && q.awarded !== null && q.awarded !== "") ? Number(q.awarded) >= (Number(q.max) || 1)
        : q.is_correct !== undefined ? isTruthyFlag(q.is_correct) : false,
      chapter: (q.chapter === undefined || q.chapter === null || q.chapter === "") ? "" : String(q.chapter),
      type: q.type || "",
      group: "", label: "",
      // written (teacher-graded) answers: marks + note once graded; pending until then (never a mistake)
      awarded: q.awarded, max: q.max, note: q.note || "",
      sid: q._sid || "", qid: q.id != null ? String(q.id) : (q.qid != null ? String(q.qid) : ""),
      pending: q.type === "written" && isTruthyFlag(q.pending) && (q.awarded === undefined || q.awarded === null || q.awarded === ""),
    };
  }

  // A matching row is saved as "<instruction> \u2014 <the item>". Split it so the
  // item is what's shown, with the shared instruction printed once above.
  function splitMatch(n) {
    if (n.type !== "match") return n;
    var i = n.question.lastIndexOf(" \u2014 ");
    if (i > 0) { n.group = n.question.slice(0, i); n.label = n.question.slice(i + 3); }
    return n;
  }

  function parseJsonList(str) {
    try {
      var parsed = JSON.parse(str || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }


  // Appends items, printing a matching question's shared instruction once
  // above its rows instead of repeating it on every row.
  function appendItems(container, list) {
    var lastGroup = null;
    list.forEach(function (q) {
      if (q.label && q.group !== lastGroup) container.appendChild(el("div", { class: "dash-q-group", dir: "auto" }, [q.group]));
      lastGroup = q.label ? q.group : null;
      q.suppressInstr = !!q.label;
      container.appendChild(R.attemptQuestion(q));
    });
  }

  function buildDetail(items, total) {
    var box = el("div", { class: "dash-detail" });
    if (!items.length) {
      box.appendChild(el("div", { class: "dash-detail-h" }, ["No per-question detail was saved for this attempt."]));
      return box;
    }
    var pending = items.filter(function (q) { return q.pending; });
    var wrong = items.filter(function (q) { return !q.ok && !q.pending; });
    var right = items.filter(function (q) { return q.ok; });
    // total is in MARKS; once a written answer is in the list, count questions instead (pending ones aside)
    var hasWritten = items.some(function (q) { return q.type === "written"; });
    var of = hasWritten ? items.length - pending.length : (total || items.length);
    if (pending.length) {
      box.appendChild(el("div", { class: "dash-detail-h" }, ["Waiting for grading: " + pending.length]));
      appendItems(box, pending);
    }
    box.appendChild(el("div", { class: "dash-detail-h" }, [wrong.length ? (wrong.length + " wrong of " + of) : ("All " + of + " correct")]));
    appendItems(box, wrong);
    if (right.length) {
      var okList = el("details", { class: "dash-ok-list" }, [el("summary", {}, ["Show " + right.length + " correct"])]);
      appendItems(okList, right);
      box.appendChild(okList);
    }
    return box;
  }

  // One quiz attempt / graded submission: the row itself plus a detail panel
  // (built on first open, so hundreds of rows stay cheap).
  function trail(parts) {
    var kids = [];
    parts.filter(function (p) { return p !== null && p !== undefined && p !== ""; }).forEach(function (p, i) {
      if (i) kids.push(el("i", { "aria-hidden": "true" }));
      kids.push(typeof p === "object" ? p : el("span", {}, [p]));
    });
    return el("div", { class: "at-trail" }, kids);
  }

  // The chapter an attempt belongs to: the first tagged question, else the
  // chapter named in the lesson's folder/title.
  function attemptChapter(list, slug) {
    var tagged = "";
    for (var i = 0; i < list.length; i++) {
      var c = list[i].chapter;
      if (c !== undefined && c !== null && String(c) !== "") { tagged = c; break; }
    }
    return R.chapterOf(tagged, slug);
  }

  function lessonTrail(subject, slug, chapter) {
    var info = R.lessonInfo(slug);
    var where = [chapter ? "Chapter " + chapter : "", info.num ? "Lesson " + info.num : ""].filter(Boolean).join(" \u00b7 ");
    return [R.subjectName(subject), where];
  }

  // One quiz attempt / graded submission: the row itself plus a detail panel
  // (built on first open, so hundreds of rows stay cheap).
  function attemptRow(o) {
    var wrongCount = o.total ? Math.max(0, o.total - o.score) : 0;
    var toggle = el("div", { class: "dash-toggle" }, [o.total ? (wrongCount ? wrongCount + " wrong" : "All correct") : "Details"]);
    var row = el("div", { class: "dash-row is-clickable", role: "button", tabindex: "0", "aria-expanded": "false" }, [
      el("div", { class: "dash-row-main" }, [
        el("div", { class: "at-title" }, [el("div", { class: "dash-row-title", dir: "auto" }, [o.title])]),
        trail(o.trail),
        o.breakdown ? el("div", { class: "dash-breakdown", dir: "auto" }, [o.breakdown]) : null,
      ]),
      el("div", { class: "dash-score " + scoreClass(o.score, o.total) }, [o.score + "/" + o.total, el("small", {}, [fmtPct(o.score, o.total)])]),
      toggle,
    ]);
    var wrap = el("div", { class: "dash-attempt" }, [row]);
    var detail = null;
    function flip() {
      if (!detail) {
        detail = buildDetail(o.items().map(normQ).map(splitMatch), o.total);
        wrap.appendChild(detail);
      } else {
        detail.hidden = !detail.hidden;
      }
      toggle.className = "dash-toggle" + (detail.hidden ? "" : " is-open");
      row.setAttribute("aria-expanded", String(!detail.hidden));
    }
    row.addEventListener("click", flip);
    row.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); }
    });
    return wrap;
  }

  var PAGE_SIZE = 40;
  function appendPaged(section, rows, buildRow) {
    var shown = 0;
    var holder = el("div", { class: "d-list" });
    var more = el("button", { class: "dash-more", type: "button" });
    function showMore() {
      rows.slice(shown, shown + PAGE_SIZE).forEach(function (r) { holder.appendChild(buildRow(r)); });
      shown = Math.min(rows.length, shown + PAGE_SIZE);
      more.hidden = shown >= rows.length;
      more.textContent = "Show more (" + (rows.length - shown) + " left)";
    }
    more.addEventListener("click", showMore);
    section.appendChild(holder);
    section.appendChild(more);
    showMore();
  }

  // Splits rows into one block per year (in the order of assets/grades.js,
  // then the no-year bucket), keeping each block's row order.
  function groupByYear(rows, yearOf, emptyLabel) {
    var groups = {}, order = [];
    rows.forEach(function (r) {
      var y = yearOf(r) || "";
      if (!groups[y]) { groups[y] = []; order.push(y); }
      groups[y].push(r);
    });
    order = window.Grades.sort(order).concat(groups[""] ? [""] : []);
    return order.map(function (y) { return { label: y || emptyLabel || "No year on file", rows: groups[y] }; });
  }

  // When "All years" is selected, lists are split into a block per year.
  // When a single year tab is active, the list is shown as one block.
  function appendByYear(section, rows, yearOf, buildRow, opts) {
    opts = opts || {};
    var groups = Results.STATE.filterYear ? [] : groupByYear(rows, yearOf, opts.emptyLabel);
    if (groups.length < 2) {
      if (opts.paged === false) {
        var single = el("div", { class: "d-list" });
        rows.forEach(function (r) { single.appendChild(buildRow(r)); });
        section.appendChild(single);
      } else {
        appendPaged(section, rows, buildRow);
      }
      return;
    }
    groups.forEach(function (g) {
      var block = el("div", { class: "dash-year-group" }, [
        el("h3", { class: "dash-year-head" }, [g.label, el("span", { class: "d-count" }, [String(g.rows.length)])]),
      ]);
      if (opts.paged === false) {
        var list = el("div", { class: "d-list" });
        g.rows.forEach(function (r) { list.appendChild(buildRow(r)); });
        block.appendChild(list);
      } else {
        appendPaged(block, g.rows, buildRow);
      }
      section.appendChild(block);
    });
  }

  function rowYear(r) { return Results.studentYearByDigits(normalizePhone(r.student_id)); }

  function newestFirst(rows) {
    return (rows || []).slice().reverse();
  }

  function parseQuestions(row) {
    try {
      var parsed = JSON.parse(row.questions_json || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function maskPhone(phone) {
    var digits = normalizePhone(phone);
    if (digits.length <= 4) return digits;
    return "\u2022\u2022\u2022\u2022 " + digits.slice(-4);
  }
})(window.ResultsPage = window.ResultsPage || {});
