/* My lessons page: a lesson's quiz questions, one by one or pasted in bulk. */
(function (Lessons) {
  "use strict";

  var tr = Lessons.tr, el = Lessons.el, clear = Lessons.clear, data = Lessons.data, say = Lessons.say,
      courseOf = Lessons.courseOf, courseName = Lessons.courseName, lessonName = Lessons.lessonName,
      api = Lessons.api;

  Lessons.quizCard = quizCard;

  // quiz questions
  function quizCard(key) {
    var card = el("section", { class: "l-card", id: "ml-quiz" }, [el("h2", { text: "أسئلة الكويز" }),
      el("p", { class: "sub", text: "اختيار من متعدد أو صح وغلط. علّم الإجابة الصح، وبعدين اضغط «احفظ الأسئلة». الطلاب بيشوفوا الأسئلة الجديدة على طول." })]);
    var list = el("div", { id: "ml-qlist" }, [el("p", { class: "l-state", text: "بنجيب الأسئلة…" })]);
    var msg = el("span", { class: "l-msg", role: "status", id: "ml-quiz-msg" });
    var quiz = null;
    var addMcq = el("button", { class: "l-btn ghost", type: "button", id: "ml-add-mcq", text: "+ اختيار من متعدد" });
    var addTf = el("button", { class: "l-btn ghost", type: "button", id: "ml-add-tf", text: "+ صح وغلط" });
    var bulkBtn = el("button", { class: "l-btn ghost", type: "button", id: "ml-bulk-open", "aria-expanded": "false", text: "+ لصق مجموعة أسئلة" });
    var save = el("button", { class: "l-btn", type: "button", id: "ml-save-quiz", text: "احفظ الأسئلة" });
    [addMcq, addTf, bulkBtn, save].forEach(function (b) { b.disabled = true; });
    // the add and save buttons come first, the questions after them in a list that folds up
    card.appendChild(el("div", { class: "l-actions" }, [addMcq, addTf, bulkBtn, save, msg]));
    var bulk = bulkPanel(key, function (items) { quiz.questions = quiz.questions.concat(items); fold.open = true; draw(); });
    card.appendChild(bulk);
    var foldTitle = el("span", { text: "الأسئلة" });
    var fold = el("details", { class: "l-qfold", id: "ml-qfold", open: "" }, [el("summary", {}, [foldTitle]), list]);
    card.appendChild(fold);
    bulkBtn.addEventListener("click", function () {
      bulk.hidden = !bulk.hidden; bulkBtn.setAttribute("aria-expanded", bulk.hidden ? "false" : "true");
      if (!bulk.hidden) bulk.querySelector("textarea").focus();
    });

    function draw() {
      foldTitle.textContent = tr("الأسئلة ({0})", [quiz.questions.length]);
      clear(list);
      if (!quiz.questions.length) list.appendChild(el("p", { class: "l-state", text: "لسه مفيش أسئلة." }));
      quiz.questions.forEach(function (q, i) { list.appendChild(questionBox(q, i)); });
    }
    function move(i, d) { var j = i + d; if (j < 0 || j >= quiz.questions.length) return; var t = quiz.questions[i]; quiz.questions[i] = quiz.questions[j]; quiz.questions[j] = t; draw(); }
    function questionBox(q, i) {
      var kind = q.type === "truefalse" ? tr("صح وغلط") : q.type === "mcq" ? tr("اختيار من متعدد") : q.type === "match" ? tr("توصيل") : q.type === "written" ? tr("مقالي") : tr("سؤال من نوع تاني");
      var tools = el("span", { class: "tools" }, [
        el("button", { class: "l-btn ghost small", type: "button", "aria-label": tr("لفوق"), text: "↑", on: { click: function () { move(i, -1); } } }),
        el("button", { class: "l-btn ghost small", type: "button", "aria-label": tr("لتحت"), text: "↓", on: { click: function () { move(i, 1); } } }),
        el("button", { class: "l-btn danger small", type: "button", text: "امسح", on: { click: function () { quiz.questions.splice(i, 1); draw(); } } })
      ]);
      var box = el("div", { class: "l-q", "data-type": q.type || "" }, [el("div", { class: "head" }, [el("span", { text: tr("سؤال {0}", [i + 1]) + " · " + kind }), tools])]);
      if (q.type !== "mcq" && q.type !== "truefalse") {
        box.appendChild(el("p", { dir: "auto" }, [data(String(q.prompt || q.q || ""))]));
        if (q.type === "match" && Array.isArray(q.rows)) {
          box.appendChild(el("ul", { dir: "auto" }, q.rows.map(function (r) { return el("li", {}, [data(String(r.label) + "  \u2192  " + String(r.correct))]); })));
        }
        if (q.type === "written") {
          box.appendChild(el("p", { class: "small", text: tr("مقالي: الطالب بيصوّر إجابته وإنت بتصححها. الدرجة: {0}", [q.max_marks || 1]) }));
          if (q.model_answer) box.appendChild(el("p", { class: "small", dir: "auto" }, [tr("الإجابة النموذجية (مش بتظهر للطلاب): "), data(q.model_answer)]));
        }
        box.appendChild(el("p", { class: "small", text: "السؤال ده بيتغير من «لصق مجموعة أسئلة» بس؛ هنا تقدر تمسحه أو تغيّر مكانه." }));
        return box;
      }
      var prompt = el("textarea", { dir: "auto", "aria-label": tr("نص السؤال"), placeholder: tr("اكتب السؤال هنا") });
      prompt.value = String(q.prompt || "");
      prompt.addEventListener("input", function () { q.prompt = prompt.value; });
      box.appendChild(prompt);
      if (q.type === "truefalse") {
        var name = "tf" + i + "-" + Math.random().toString(36).slice(2, 7);
        var t = el("input", { type: "radio", name: name, checked: q.correct === true }), f = el("input", { type: "radio", name: name, checked: q.correct === false });
        t.addEventListener("change", function () { q.correct = true; }); f.addEventListener("change", function () { q.correct = false; });
        box.appendChild(el("div", { class: "l-tf" }, [el("label", {}, [t, " ", tr("صح")]), el("label", {}, [f, " ", tr("غلط")])]));
        return box;
      }
      q.options = Array.isArray(q.options) ? q.options : [];
      q.correct = Array.isArray(q.correct) ? q.correct : [];
      var opts = el("div");
      function drawOpts() {
        clear(opts);
        q.options.forEach(function (o, k) {
          var c = el("input", { type: "checkbox", "aria-label": tr("إجابة صح"), checked: q.correct.indexOf(k) !== -1 });
          c.addEventListener("change", function () { q.correct = q.correct.filter(function (x) { return x !== k; }); if (c.checked) q.correct.push(k); q.correct.sort(); });
          var txt = el("input", { type: "text", dir: "auto", "aria-label": tr("اختيار {0}", [k + 1]), placeholder: tr("اختيار {0}", [k + 1]) });
          txt.value = String(o == null ? "" : o);
          txt.addEventListener("input", function () { q.options[k] = txt.value; });
          var del = el("button", { class: "l-btn ghost small", type: "button", text: "×", "aria-label": tr("امسح الاختيار") });
          del.addEventListener("click", function () {
            q.options.splice(k, 1);
            q.correct = q.correct.filter(function (x) { return x !== k; }).map(function (x) { return x > k ? x - 1 : x; });
            drawOpts();
          });
          opts.appendChild(el("div", { class: "l-opt" }, [c, txt, del]));
        });
      }
      drawOpts();
      box.appendChild(opts);
      box.appendChild(el("button", { class: "l-btn ghost small", type: "button", text: "+ اختيار", on: { click: function () { q.options.push(""); drawOpts(); } } }));
      box.appendChild(el("p", { class: "small", text: "علّم المربع جنب كل إجابة صح (أكتر من واحدة = «اختار كل الصح»)." }));
      return box;
    }
    function problems() {
      for (var i = 0; i < quiz.questions.length; i++) {
        var q = quiz.questions[i], n = i + 1;
        if (q.type !== "mcq" && q.type !== "truefalse") continue;
        if (!String(q.prompt || "").trim()) return tr("سؤال {0}: اكتب نص السؤال.", [n]);
        if (q.type === "truefalse" && typeof q.correct !== "boolean") return tr("سؤال {0}: اختار صح ولا غلط.", [n]);
        if (q.type === "mcq") {
          q.options = q.options.map(function (o) { return String(o == null ? "" : o).trim(); });
          if (q.options.length < 2 || q.options.some(function (o) { return !o; })) return tr("سؤال {0}: محتاج اختيارين على الأقل، ومفيش اختيار فاضي.", [n]);
          if (!q.correct.length) return tr("سؤال {0}: علّم الإجابة الصح.", [n]);
        }
      }
      return "";
    }
    function added() {   // open the list and bring the new question into view
      fold.open = true; draw();
      var last = list.lastElementChild; if (!last) return;
      last.scrollIntoView({ block: "center" }); var t = last.querySelector("textarea"); if (t) t.focus({ preventScroll: true });
    }
    addMcq.addEventListener("click", function () { quiz.questions.push({ type: "mcq", prompt: "", options: ["", ""], correct: [], explain: "" }); added(); });
    addTf.addEventListener("click", function () { quiz.questions.push({ type: "truefalse", prompt: "", correct: null, explain: "" }); added(); });
    save.addEventListener("click", function () {
      var p = problems();
      if (p) { say(msg, p, "err"); return; }
      save.disabled = true; say(msg, tr("بنحفظ…"));
      quiz.title = lessonName(key); quiz.subject = key.split("/")[0]; quiz.lesson = key.split("/").pop();
      // A written question's model answer goes to the WrittenModels tab (the grading page), never into the quiz students get.
      var models = [], pub = JSON.parse(JSON.stringify(quiz));
      pub.questions.forEach(function (q) {
        if (q.type === "written" && q.model_answer !== undefined) {
          models.push({ question_id: q.qid, max_marks: q.max_marks || 1, model_answer: q.model_answer, prompt: q.prompt || "" });
        }
        if (q.type === "written") delete q.model_answer;
      });
      api({ action: "admin_set_quiz_content", lesson: key, content_json: JSON.stringify(pub) })
        .then(function () { return models.length ? api({ action: "admin_set_written_models", lesson: key, models: models }) : null; })
        .then(function () { say(msg, tr("اتحفظ: {0} سؤال.", [quiz.questions.length]), "ok"); }, function (e) { say(msg, e.message, "err"); })
        .then(function () { save.disabled = false; });
    });
    api({ action: "admin_get_quiz_content", lesson: key }).then(function (r) {
      quiz = r.quiz && Array.isArray(r.quiz.questions) ? r.quiz : { title: lessonName(key), subject: key.split("/")[0], lesson: key.split("/").pop(), questions: [] };
      fold.open = quiz.questions.length <= 3;   // a long list starts folded
      draw(); [addMcq, addTf, bulkBtn, save].forEach(function (b) { b.disabled = false; });
    }, function (e) { clear(list).appendChild(el("p", { class: "l-state err", text: e.message })); });
    return card;
  }

  // bulk paste: the Quiz Maker's format (assets/bulk-parse.js), with the instructions to copy to an AI agent
  function chapterOf(key) { var m = /chapter-(\d+)-lesson-\d+$/.exec(key); return m ? parseInt(m[1], 10) : null; }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, bad) {
      var ta = el("textarea", { style: "position:fixed;top:-1000px;opacity:0" }); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy") ? ok() : bad(new Error("copy")); } catch (e) { bad(e); } finally { ta.remove(); }
    });
  }
  function bulkPanel(key, onAdd) {
    var text = window.BulkParse ? window.BulkParse.instructions({ title: lessonName(key), course: courseName(courseOf(key)) }) : "";
    var pre = el("pre", { id: "ml-bulk-instructions", translate: "no", text: text });
    var copyMsg = el("span", { class: "l-msg", role: "status", id: "ml-bulk-copy-msg" });
    var copy = el("button", { class: "l-btn ghost small", type: "button", id: "ml-bulk-copy", text: "انسخ التعليمات" });
    copy.addEventListener("click", function () {
      copyText(text).then(function () { say(copyMsg, tr("اتنسخت. الصقها لمساعد الذكاء الاصطناعي، وانسخ رده هنا تحت."), "ok"); },
        function () { say(copyMsg, tr("ما قدرناش ننسخ. علّم النص بالماوس وانسخه."), "err"); });
    });
    var details = el("details", { id: "ml-bulk-help" }, [
      el("summary", { text: "التعليمات: الشكل اللي الأسئلة لازم تتكتب بيه (تقدر تبعتها لمساعد الذكاء الاصطناعي)" }),
      el("p", { class: "l-note", text: "انسخ التعليمات وابعتها لأي مساعد ذكاء اصطناعي (زي ChatGPT أو Claude) مع شرح الدرس، وهو هيرد بالأسئلة في الشكل ده. انسخ رده والصقه في المربع اللي تحت." }),
      pre, el("div", { class: "l-actions" }, [copy, copyMsg])
    ]);
    var box = el("textarea", { id: "ml-bulk-text", "aria-label": tr("الأسئلة بالشكل ده"), placeholder: "Q: ...\nA) ...\nB) ... *\n\nTF: ...\nCorrect: True" });
    var msg = el("span", { class: "l-msg", role: "status", id: "ml-bulk-msg" });
    var add = el("button", { class: "l-btn", type: "button", id: "ml-bulk-add", text: "ضيف الأسئلة دي" });
    add.addEventListener("click", function () {
      if (!window.BulkParse) { say(msg, tr("ما قدرناش نحمّل {0}", ["/assets/bulk-parse.js"]), "err"); return; }
      var items = window.BulkParse.parse(box.value, chapterOf(key));
      if (!items.length) { say(msg, tr("مفيش ولا سؤال اتفهم. راجع الشكل في التعليمات."), "err"); return; }
      var n = { mcq: 0, truefalse: 0, match: 0, written: 0 };
      items.forEach(function (q) { n[q.type] = (n[q.type] || 0) + 1; });
      onAdd(items);
      box.value = "";
      say(msg, tr("اتضاف {0} سؤال ({1} اختيار من متعدد، {2} صح وغلط، {3} توصيل، {4} مقالي). راجعهم واضغط «احفظ الأسئلة».", [items.length, n.mcq, n.truefalse, n.match, n.written]), "ok");
    });
    return el("div", { class: "l-bulk", id: "ml-bulk", hidden: "" }, [details, box, el("div", { class: "l-actions" }, [add, msg])]);
  }
})(window.MyLessonsPage = window.MyLessonsPage || {});
