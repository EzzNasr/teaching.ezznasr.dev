/* My lessons page: folding cards, the list of lessons and one lesson's page. */
(function (Lessons) {
  "use strict";

  var MOCK = Lessons.MOCK, tr = Lessons.tr, el = Lessons.el, clear = Lessons.clear, data = Lessons.data,
      courseOf = Lessons.courseOf, courseName = Lessons.courseName, lessonName = Lessons.lessonName,
      SLOTS = Lessons.SLOTS, MOCK_DB = Lessons.MOCK_DB, myLessons = Lessons.myLessons, videoOf = Lessons.videoOf;

  Lessons.overview = overview; Lessons.lessonPage = lessonPage;

  // Anything with a title folds when the title is pressed. The title row shows a chevron, "press to fold / unfold"
  // and how many things sit inside. Which ones are folded is remembered on this device (localStorage "ml-folded").
  function folded() { try { return JSON.parse(localStorage.getItem("ml-folded") || "{}") || {}; } catch (e) { return {}; } }
  function foldBar(head, box, id, countFn) {
    var b = el("button", { type: "button", class: "l-fold" });
    while (head.firstChild) b.appendChild(head.firstChild);
    var n = el("span", { class: "l-fold-n" }), hint = el("span", { class: "l-fold-hint" });
    b.appendChild(n); b.appendChild(hint); b.appendChild(el("span", { class: "l-chev", "aria-hidden": "true" }));
    head.appendChild(b);
    function set(f) {
      box.classList.toggle("l-folded", f); b.setAttribute("aria-expanded", f ? "false" : "true");
      var c = countFn ? countFn() : null;
      n.textContent = c ? c : ""; n.hidden = !c;
      hint.textContent = f ? tr("اضغط للفتح") : tr("اضغط للطي");
    }
    set(!!folded()[id]);
    b.addEventListener("click", function () {
      var f = !box.classList.contains("l-folded"), all = folded(); set(f);
      if (f) all[id] = 1; else delete all[id];
      try { localStorage.setItem("ml-folded", JSON.stringify(all)); } catch (e) {}
    });
    return b;
  }
  function fold(card, id, countFn) {
    var h = card.querySelector("h2"); if (h) foldBar(h, card, id, countFn);
    return card;
  }
  // chapter number from a lesson key: "…/chapter-3-lesson-2-…" -> 3, or 0 when the key has none
  function chapterNo(key) { var m = /chapter-(\d+)/.exec(String(key).split("/").pop()); return m ? +m[1] : 0; }

  // ---------- the list of lessons (#/) ----------
  function crumbs(list) {
    var nav = el("nav", { class: "l-crumbs", "aria-label": "مكانك" });
    list.forEach(function (c, i) {
      if (i) nav.appendChild(el("span", { class: "sep", "aria-hidden": "true", text: "‹" }));
      nav.appendChild(c.href ? el("a", { href: c.href }, [c.data ? data(c.text) : c.text]) : el("strong", {}, [c.data ? data(c.text) : c.text]));
    });
    return nav;
  }
  function overview() {
    var lessons = myLessons(), out = [crumbs([{ text: "كل الدروس" }])];
    if (!lessons.length) { out.push(el("p", { class: "l-state", id: "ml-none", text: "لسه مفيش دروس في موادك. صاحب الموقع بيضيفها." })); return out; }
    var courses = [];
    lessons.forEach(function (k) { var c = courseOf(k); if (courses.indexOf(c) === -1) courses.push(c); });
    courses.forEach(function (c) {
      var mine = lessons.filter(function (k) { return courseOf(k) === c; });
      var row = function (k) {
        var n = SLOTS.filter(function (s) { return videoOf(k, s[0]); }).length;
        return el("li", { class: "l-row" }, [
          el("a", { class: "name", href: "#/lesson/" + encodeURIComponent(k) }, [data(lessonName(k))]),
          el("span", { class: "l-chip" + (n ? " ok" : ""), text: tr("{0} من 3 فيديو", [n]) })
        ]);
      };
      var nLessons = function (x) { return tr("{0} درس", [x]); };
      var groups = {}, order = [];
      mine.forEach(function (k) { var ch = chapterNo(k); if (!groups[ch]) { groups[ch] = []; order.push(ch); } groups[ch].push(k); });
      order.sort(function (a, b) { return (a || 999) - (b || 999); });
      var card = el("section", { class: "l-card ml-course" }, [el("h2", {}, [data(courseName(c))])]);
      if (order.length === 1 && order[0] === 0) card.appendChild(el("ul", { class: "l-list" }, mine.map(row)));
      else order.forEach(function (ch) {
        var sec = el("div", { class: "l-sec" }, [el("h3", { text: ch ? tr("الفصل {0}", [ch]) : tr("دروس تانية") }), el("ul", { class: "l-list" }, groups[ch].map(row))]);
        foldBar(sec.querySelector("h3"), sec, "sec:" + c + ":" + ch, function () { return nLessons(groups[ch].length); });
        card.appendChild(sec);
      });
      out.push(fold(card, "course:" + c, function () { return nLessons(mine.length); }));
    });
    out.push(el("p", { class: "l-note", text: "أسامي الدروس وترتيبها ثابتة؛ لو محتاج درس جديد أو اسم مختلف كلّم صاحب الموقع." }));
    return out;
  }

  // ---------- one lesson (#/lesson/<key>) ----------
  function lessonPage(key) {
    if (myLessons().indexOf(key) === -1) return [crumbs([{ text: "كل الدروس", href: "#/" }]), el("p", { class: "l-state err", text: "الدرس ده مش من موادك." })];
    var out = [crumbs([{ text: "كل الدروس", href: "#/" }, { text: courseName(courseOf(key)), data: true }, { text: lessonName(key), data: true }])];
    out.push(el("h2", { id: "ml-title", style: "margin:0 0 14px;font-size:22px" }, [data(lessonName(key))]));
    // Which pages this lesson has (the owner decides when seeding: some lessons have no quiz or no assignment).
    var holder = el("div", { id: "ml-parts" }, [el("p", { class: "l-state", text: "بنجيب الدرس…" })]);
    out.push(holder);
    partsOf(key).then(function (parts) {
      if (!holder.isConnected) return;
      clear(holder);
      holder.appendChild(fold(Lessons.videosCard(key, parts), "videos", function () { return tr("{0} من 3 فيديو", [SLOTS.filter(function (x) { return videoOf(key, x[0]); }).length]); }));
      if (parts.quiz) holder.appendChild(fold(Lessons.quizCard(key), "quiz", function () { return tr("{0} سؤال", [document.querySelectorAll("#ml-qlist .l-q").length]); }));
      else holder.appendChild(el("section", { class: "l-card", id: "ml-noquiz" }, [el("h2", { text: "أسئلة الكويز" }),
        el("p", { class: "sub", text: "الدرس ده من غير كويز (صاحب الموقع حدد كده). لو محتاج كويز هنا كلّمه." })]));
      holder.appendChild(fold(Lessons.filesCard(key, parts), "files", function () { return tr("{0} ملف", [document.querySelectorAll("#ml-files .l-file").length]); }));
    });
    return out;
  }
  // The lesson's own page says whether it links a quiz and an assignment. If it cannot be read, everything is offered.
  function partsOf(key) {
    if (MOCK) return Promise.resolve(MOCK_DB.parts[key] || { quiz: true, assignment: true });
    return fetch("/" + key + "/", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
      .then(function (html) {
        return { quiz: html.indexOf('href="/' + key + '/quiz"') !== -1, assignment: html.indexOf('href="/' + key + '/assignment"') !== -1 };
      }, function () { return { quiz: true, assignment: true }; });
  }
})(window.MyLessonsPage = window.MyLessonsPage || {});
