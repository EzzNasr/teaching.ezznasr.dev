/* Student page: one quiz or homework attempt with its questions. */
(function (Student) {
  "use strict";

  var x = Student.x, fmtPct = Student.fmtPct, scoreClass = Student.scoreClass, el = Student.el,
      isTruthyFlag = Student.isTruthyFlag;

  Student.parseJsonList = parseJsonList; Student.trail = trail; Student.attemptRow = attemptRow;
  Student.attemptChapter = attemptChapter; Student.lessonTrail = lessonTrail;

  // -- Per-question detail (one attempt) -------------------------------------
  function normQ(q) {
    return {
      question: q.question || q.prompt || x("(سؤال بدون عنوان)", "(untitled question)"),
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
    } catch (e) { return []; }
  }

  function appendItems(container, list) {
    var lastGroup = null;
    list.forEach(function (q) {
      if (q.label && q.group !== lastGroup) container.appendChild(el("div", { class: "dash-q-group", dir: "auto" }, [q.group]));
      lastGroup = q.label ? q.group : null;
      q.suppressInstr = !!q.label;
      container.appendChild(Student.R.attemptQuestion(q));
    });
  }

  function buildDetail(items, total) {
    var box = el("div", { class: "dash-detail" });
    if (!items.length) {
      box.appendChild(el("div", { class: "dash-detail-h" }, [x("مفيش تفاصيل محفوظة لأسئلة المحاولة دي.", "No question details saved for this attempt.")]));
      return box;
    }
    var pending = items.filter(function (q) { return q.pending; });
    var wrong = items.filter(function (q) { return !q.ok && !q.pending; });
    var right = items.filter(function (q) { return q.ok; });
    // total is in MARKS; once a written answer is in the list, count questions instead (pending ones aside)
    var hasWritten = items.some(function (q) { return q.type === "written"; });
    var of = hasWritten ? items.length - pending.length : (total || items.length);
    if (pending.length) {
      box.appendChild(el("div", { class: "dash-detail-h" }, [x("مستنية تصحيح المدرس: " + pending.length, "Waiting for your teacher to grade: " + pending.length)]));
      appendItems(box, pending);
    }
    box.appendChild(el("div", { class: "dash-detail-h" }, [wrong.length ? x("غلطات: " + wrong.length + " من " + of, "Missed: " + wrong.length + " of " + of) : x("كل الإجابات (" + of + ") صح", "All " + of + " answers correct")]));
    appendItems(box, wrong);
    if (right.length) {
      var okList = el("details", { class: "dash-ok-list" }, [el("summary", {}, [x("عرض الإجابات الصح (" + right.length + ")", "Show correct answers (" + right.length + ")")])]);
      appendItems(okList, right);
      box.appendChild(okList);
    }
    return box;
  }

  function trail(parts) {
    var kids = [];
    parts.filter(function (p) { return p !== null && p !== undefined && p !== ""; }).forEach(function (p, i) {
      if (i) kids.push(el("i", { "aria-hidden": "true" }));
      kids.push(typeof p === "object" ? p : el("span", {}, [p]));
    });
    return el("div", { class: "at-trail" }, kids);
  }

  function attemptRow(o) {
    var wrongCount = o.total ? Math.max(0, o.total - o.score) : 0;
    var toggle = el("div", { class: "dash-toggle" }, [o.total ? (wrongCount ? x(wrongCount + " غلط", wrongCount + " wrong") : x("كلها صح", "All correct")) : x("التفاصيل", "Details")]);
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

  function attemptChapter(list, slug) {
    var tagged = "";
    for (var i = 0; i < list.length; i++) {
      var c = list[i].chapter;
      if (c !== undefined && c !== null && String(c) !== "") { tagged = c; break; }
    }
    return Student.R.chapterOf(tagged, slug);
  }

  // "Chapter 1 · Lesson 3" — English labels, isolated so RTL doesn't reorder them.
  function lessonTrail(subject, slug, chapter) {
    var info = Student.R.lessonInfo(slug);
    var where = [chapter ? "Chapter " + chapter : "", info.num ? "Lesson " + info.num : ""].filter(Boolean).join(" \u00b7 ");
    return [Student.R.subjectName(subject), where ? "\u2066" + where + "\u2069" : ""];
  }
})(window.StudentPage = window.StudentPage || {});
