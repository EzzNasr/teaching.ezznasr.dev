/* Student page: the numbers, review, quiz history, homework and tabs. */
(function (Student) {
  "use strict";

  var x = Student.x, el = Student.el, isTruthyFlag = Student.isTruthyFlag, fmtWhen = Student.fmtWhen,
      durationLabel = Student.durationLabel, newestFirst = Student.newestFirst,
      parseJsonList = Student.parseJsonList, trail = Student.trail, attemptRow = Student.attemptRow,
      attemptChapter = Student.attemptChapter, lessonTrail = Student.lessonTrail;

  Student.renderStats = renderStats; Student.renderReviewSection = renderReviewSection;
  Student.renderQuizSection = renderQuizSection; Student.renderSubmissionsSection = renderSubmissionsSection;
  Student.initials = initials; Student.renderTabs = renderTabs;

  function renderStats(quizRows, subRows, toReview) {
    var totalScore = 0, totalMax = 0;
    quizRows.forEach(function (r) {
      totalScore += Number(r.score) || 0;
      totalMax += Number(r.total) || 0;
    });
    var avg = totalMax ? Math.round((totalScore / totalMax) * 100) : null;
    function stat(label, value, cls) {
      return el("div", { class: "dash-stat" }, [el("span", {}, [label]), el("b", { class: cls || "" }, [value])]);
    }
    return el("div", { class: "dash-stats" }, [
      stat(x("كويزات اتحلّت", "Quizzes taken"), String(quizRows.length)),
      stat(x("متوسط الدرجات", "Average score"), avg === null ? "\u2014" : avg + "%", avg === null ? "" : (avg >= 80 ? "is-good" : (avg < 50 ? "is-low" : ""))),
      stat(x("واجبات اتسلّمت", "Assignments submitted"), String(subRows.length)),
      stat(x("أسئلة للمراجعة", "Questions to review"), String(toReview), toReview ? "is-low" : "is-good"),
    ]);
  }

  function sectionHead(title, count, note) {
    var h = el("div", { class: "d-sec-head" }, [el("h2", {}, [title, count === null ? null : el("span", { class: "d-count" }, [String(count)])])]);
    var out = [h];
    if (note) out.push(el("p", { class: "dash-section-note" }, [note]));
    return out;
  }

  function renderReviewSection(tree) {
    var section = el("section", { class: "dash-section", id: "sec-review" }, sectionHead(x("مراجعة الغلطات حسب الباب", "Review by chapter"), null,
      x("كل سؤال غلطت فيه، مقسّم حسب الباب والدرس. الشريط بيوضّح نسبة إجاباتك الصح في الكويزات.",
        "Every question you missed, grouped by chapter and lesson. The bar shows your share of correct quiz answers.")));
    if (!tree.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [x("مفيش نتايج لسه. خلّص كويز وهتلاقي الأسئلة اللي غلطت فيها هنا مقسّمة حسب الباب والدرس.",
        "No results yet. Finish a quiz and the questions you missed will appear here, grouped by chapter and lesson.")]));
      return section;
    }
    section.appendChild(Student.R.renderChapters(tree, { mode: "student" }));
    return section;
  }

  function renderQuizSection(quizRows) {
    var section = el("section", { class: "dash-section", id: "sec-quizzes" }, sectionHead(x("سجل الكويزات", "Quiz history"), quizRows.length));
    if (!quizRows.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [x("لسه ماحليتش أي كويز. هتلاقيها هنا أول ما تخلّص كويز.", "You haven't taken a quiz yet. It will show up here once you finish one.")]));
      return section;
    }
    var list = el("div", { class: "d-list" });
    newestFirst(quizRows).forEach(function (r) {
      var score = Number(r.score) || 0, total = Number(r.total) || 0;
      var centre = String(r.source || "") === "centre";   // solved on paper at the centre, entered by staff (admin_centre_record)
      var took = centre ? "" : durationLabel(r.start_time, r.end_time);
      var qs = parseJsonList(r.questions_json);
      qs.forEach(function (q) { if (q && typeof q === "object") q._sid = r.dedupe_key; });
      var slug = r.lesson || "";
      var info = Student.R.lessonInfo(slug);
      list.appendChild(attemptRow({
        breakdown: Student.R.markBreakdown(r, qs),
        title: info.name || r.quiz_title || r.lesson || x("كويز", "Quiz"),
        trail: [Student.R.chip("quiz", x("كويز", "Quiz"))].concat(centre ? [Student.R.chip("centre", x("سنتر · ورقي", "Centre · paper"))] : [],
          lessonTrail(r.subject, slug, attemptChapter(qs, slug)),
          [fmtWhen(centre ? r.date : (r.start_time || r.date)), took ? x("المدة ", "Time ") + took : "", centre && r.note ? "📝 " + r.note : ""]),
        score: score, total: total,
        items: function () { return qs; },
      }));
    });
    section.appendChild(limitRows(list, 10));
    return section;
  }

  function subLabel(t) {
    var m = { text: ["إجابة مكتوبة", "Written answer"], url: ["رابط", "Link"], file: ["ملف", "File"], both: ["إجابة + ملف", "Answer + file"], graded: ["مصحَّح", "Graded"] };
    return m[t] ? x(m[t][0], m[t][1]) : (t || x("تسليم", "Submission"));
  }

  function renderSubmissionsSection(subRows) {
    var section = el("section", { class: "dash-section", id: "sec-assignments" }, sectionHead(x("الواجبات", "Assignments"), subRows.length));
    if (!subRows.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [x("لسه ماسلّمتش أي واجب.", "You haven't submitted any assignments yet.")]));
      return section;
    }
    var list = el("div", { class: "d-list" });
    newestFirst(subRows).forEach(function (r) {
      var when = fmtWhen(r.submitted_time || r.date);
      var slug = r.lesson || "";
      var info = Student.R.lessonInfo(slug);
      var answers = r.submission_type === "graded" ? parseJsonList(r.answers_json) : [];
      answers.forEach(function (q) { if (q && typeof q === "object") q._sid = r.dedupe_key; });
      var chapter = attemptChapter(answers, slug);
      var tr = [Student.R.chip("assign", x("واجب", "Assignment"))].concat(lessonTrail(r.subject, slug, chapter), [when]);
      var title = info.name || r.lesson || x("واجب", "Assignment");
      if (r.submission_type === "graded" && Number(r.total) > 0) {
        list.appendChild(attemptRow({
          title: title, trail: tr, breakdown: Student.R.markBreakdown(r, answers),
          score: Number(r.score) || 0, total: Number(r.total),
          items: function () { return answers; },
        }));
        return;
      }
      var main = el("div", { class: "dash-row-main" }, [
        el("div", { class: "at-title" }, [el("div", { class: "dash-row-title", dir: "auto" }, [title])]),
        trail(tr),
      ]);
      if (r.submission_type === "text" && r.text) {
        var truncNote = isTruthyFlag(r.text_truncated) ? x(" (معاينة فقط — النص الكامل محفوظ)", " (preview only — full text is saved)") : "";
        main.appendChild(el("div", { class: "dash-sub-text", dir: "auto" }, [r.text + truncNote]));
      }
      var row = el("div", { class: "dash-row" }, [main, el("div", { class: "dash-badge" }, [subLabel(r.submission_type)])]);
      if (r.submission_type === "url" && r.url) {
        row.insertBefore(el("a", { class: "dash-link", href: r.url, target: "_blank", rel: "noopener" }, [x("فتح الرابط", "Open link")]), row.lastChild);
      }
      if (r.submission_type === "file" && r.file_id) {
        row.insertBefore(el("a", { class: "dash-link", href: "https://drive.google.com/file/d/" + r.file_id + "/view", target: "_blank", rel: "noopener" }, [x("فتح الملف", "Open file")]), row.lastChild);
      }
      list.appendChild(row);
    });
    section.appendChild(limitRows(list, 10));
    return section;
  }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    var first = Array.from(parts[0])[0] || "";
    var second = parts.length > 1 ? (Array.from(parts[1])[0] || "") : "";
    return (first + second).toUpperCase();
  }

  var curTab = "sec-review";
  function renderTabs(counts) {
    var items = [["sec-review", x("مراجعة الغلطات", "Review by chapter"), counts.review], ["sec-quizzes", x("سجل الكويزات", "Quiz history"), counts.quizzes], ["sec-assignments", x("الواجبات", "Assignments"), counts.assignments]];
    var links = items.map(function (it) {
      var a = el("a", { href: "#" + it[0] }, [it[1], el("small", {}, [String(it[2])])]);
      a.addEventListener("click", function (e) { e.preventDefault(); show(it[0]); });
      return a;
    });
    function show(id) {
      curTab = id;
      items.forEach(function (it, i) {
        var n = document.getElementById(it[0]);
        if (n) n.hidden = it[0] !== id;
        links[i].classList.toggle("is-on", it[0] === id);
      });
    }
    setTimeout(function () { show(curTab); }, 0);
    return el("div", { class: "d-tabs-wrap" }, [el("nav", { class: "d-tabs", "aria-label": x("الأقسام", "Sections") }, links)]);
  }

  function limitRows(list, n) {
    var kids = Array.prototype.slice.call(list.children);
    if (kids.length <= n) return list;
    kids.slice(n).forEach(function (k) { k.style.display = "none"; });
    var label = function (left) { return x("عرض المزيد (" + left + " متبقي)", "Show more (" + left + " left)"); };
    var more = el("button", { class: "dash-more", type: "button" }, [label(kids.length - n)]);
    more.addEventListener("click", function () {
      var hid = kids.filter(function (k) { return k.style.display === "none"; });
      hid.slice(0, n).forEach(function (k) { k.style.display = ""; });
      if (hid.length > n) more.textContent = label(hid.length - n); else more.hidden = true;
    });
    return el("div", {}, [list, more]);
  }
})(window.StudentPage = window.StudentPage || {});
