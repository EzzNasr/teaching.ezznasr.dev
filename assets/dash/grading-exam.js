/* Grading page, General exams: one paper per student. */
(function (Grading) {
  "use strict";

  var root = Grading.root, S = Grading.S, el = Grading.el, clear = Grading.clear, key = Grading.key,
      lessonLabel = Grading.lessonLabel, api = Grading.api, kindOf = Grading.kindOf, render = Grading.render,
      loadImage = Grading.loadImage, fitPhoto = Grading.fitPhoto, openViewer = Grading.openViewer;

  Grading.examView = examView; Grading.renderExam = renderExam; Grading.loadExamImage = loadExamImage;

  // ---------- General exam: one paper per student (all written questions of one submission) ----------
  function qNum(q) { var m = /(\d+)/.exec(String(q)); return m ? +m[1] : 0; }
  function examView(keepId) {
    S.all.forEach(function (x) { var k = kindOf(x); if (x.awarded === null) S.kindCounts[k]++; });
    var by = {}, order = [];
    S.all.forEach(function (x) {
      if (kindOf(x) !== "exam") return;
      if (!by[x.submission_id]) { by[x.submission_id] = { id: x.submission_id, name: x.name || x.student_id, year: x.year, lesson: x.lesson, qs: [] }; order.push(x.submission_id); }
      by[x.submission_id].qs.push(x);
    });
    var papers = order.map(function (id) { var p = by[id]; p.qs.sort(function (a, b) { return qNum(a.question_id) - qNum(b.question_id) || (a.question_id < b.question_id ? -1 : 1); }); return p; });
    papers.forEach(function (p) { p.graded = p.qs.every(function (q) { return q.awarded !== null; }); });
    S.counts = { pending: papers.filter(function (p) { return !p.graded; }).length, graded: papers.filter(function (p) { return p.graded; }).length };
    S.papers = papers.filter(function (p) { return S.status === "all" || (S.status === "graded" ? p.graded : !p.graded); });
    S.items = [];
    var at = keepId ? S.papers.map(function (p) { return p.id; }).indexOf(keepId) : -1;
    S.p = at >= 0 ? at : Math.min(S.p || 0, Math.max(0, S.papers.length - 1));
  }
  function paperSum(p) {
    var got = 0, max = 0, done = 0;
    p.qs.forEach(function (q) { var st = Grading.stagedOf(q), v = st ? st.awarded : q.awarded; if (q.max != null) max += +q.max; if (v !== null && v !== undefined) { got += +v; done++; } });
    return { got: got, max: max, done: done };
  }
  function renderExam() {
    if (!S.papers.length) {
      root.appendChild(el("div", { class: "g-state", text: S.status === "pending" ? "No general exam waiting for marks. 🎉" : "Nothing here with these filters." }));
      return;
    }
    var list = el("div", { class: "g-list", role: "listbox", "aria-label": "Exam papers" }, S.papers.map(function (p, i) {
      var t = paperSum(p), all = t.done === p.qs.length;
      return el("button", { class: "x-row" + (all ? " is-done" : ""), type: "button", "aria-current": String(i === S.p), on: { click: function () { S.p = i; render(); window.scrollTo(0, 0); } } }, [
        el("span", { text: p.name }), el("small", { text: lessonLabel(p.lesson) + " · " + t.done + "/" + p.qs.length + " marked" }),
        el("span", { class: "x-prog" }, [el("i", { style: "width:" + Math.round(100 * t.done / p.qs.length) + "%" })])]);
    }));
    root.appendChild(el("div", { class: "x-layout" }, [list, paper(S.papers[S.p])]));
    var cur = list.querySelector('[aria-current="true"]'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
  }
  function paper(p) {
    var t = paperSum(p), inputs = [];
    var score = el("div", { class: "x-score" }, [el("b", { text: t.got + " / " + t.max }), el("span", { text: t.done + " of " + p.qs.length + " questions marked" })]);
    function refresh() {
      var got = 0, done = 0;
      inputs.forEach(function (r) { var v = r.marks.value.trim(); if (v !== "" && !isNaN(+v)) { got += +v; done++; } });
      score.firstChild.textContent = got + " / " + t.max; score.lastChild.textContent = done + " of " + p.qs.length + " questions marked";
    }
    var qs = p.qs.map(function (q, i) {
      var st = Grading.stagedOf(q), val = st ? st.awarded : (q.awarded === null ? "" : q.awarded);
      var marks = el("input", { type: "number", min: 0, max: q.max == null ? "" : q.max, step: 0.5, value: val, "aria-label": "Marks for question " + (i + 1),
        on: { input: refresh, keydown: function (e) { if (e.key === "Enter") { e.preventDefault(); var n = inputs[i + 1]; if (n) { n.marks.focus(); n.marks.select(); n.sec.scrollIntoView({ block: "center", behavior: "smooth" }); } else stagePaper(); } } } });
      var note = el("input", { type: "text", value: st ? st.note : (q.note || ""), placeholder: "Note for the student (optional)", dir: "auto" });
      var msg = el("span", { class: "g-saved", text: st ? "staged" : q.awarded !== null ? "saved" : "" });
      var photo = el("div", {}, [el("div", { class: "g-state", text: q.has_image ? "Loading photo…" : "No photo uploaded for this answer." })]);
      var k = key(q);
      var sec = el("section", { class: "x-q" + (q.awarded !== null || st ? " is-done" : "") }, [
        el("div", { class: "x-qh" }, [el("span", { class: "x-num", text: String(i + 1) }), el("p", { dir: "auto", text: q.prompt || "(question text not synced)" }), el("span", { class: "x-max", text: (q.max == null ? "?" : q.max) + " marks" })]),
        el("div", { class: "x-pair" }, [
          el("div", { class: "g-box" }, [el("h3", { text: "Model answer" }), el("div", { class: "g-model", dir: "auto", text: q.model_answer || "(no model answer synced — open the exam in Quiz Maker and sync)" })]),
          el("div", { class: "g-box" }, [el("h3", { text: "Student's answer" }), photo,
            q.has_image ? el("div", { class: "g-photo-tools" }, [
              el("button", { class: "g-btn", type: "button", text: "🔍 Zoom", on: { click: function () { var u = S.imgCache[k]; if (u) openViewer(u, S.rots[k] || 0); } } }),
              el("button", { class: "g-btn", type: "button", text: "Rotate", on: { click: function () { S.rots[k] = ((S.rots[k] || 0) + 90) % 360; fitPhoto(photo.querySelector(".g-photo"), S.rots[k]); } } })]) : null])]),
        el("div", { class: "g-mark" }, [marks, el("span", { text: "/ " + (q.max == null ? "?" : q.max) }),
          el("button", { class: "g-btn", type: "button", text: "0", on: { click: function () { marks.value = 0; refresh(); } } }),
          el("button", { class: "g-btn", type: "button", text: "Full", on: { click: function () { if (q.max != null) marks.value = q.max; refresh(); } } }),
          note, msg])]);
      inputs.push({ q: q, marks: marks, note: note, msg: msg, sec: sec });
      loadImage(q, photo);
      return sec;
    });
    var err = el("span", { class: "g-saved g-err" });
    function stagePaper() {
      var bad = null, n = 0;
      inputs.forEach(function (r) {
        var v = r.marks.value.trim(); if (v === "") return;
        if (isNaN(+v) || +v < 0 || (r.q.max != null && +v > r.q.max)) { bad = bad || r; return; }
        var st = Grading.stagedOf(r.q), was = st ? st.awarded : r.q.awarded, wasNote = st ? st.note : (r.q.note || "");
        if (was === +v && wasNote === r.note.value) return;
        Grading.stageGrade(r.q, +v, r.note.value); n++;
      });
      if (bad) { err.textContent = "Question " + (inputs.indexOf(bad) + 1) + ": marks must be 0 to " + bad.q.max + "."; bad.marks.focus(); return; }
      var left = inputs.filter(function (r) { return r.marks.value.trim() === ""; }).length;
      var next = -1;
      for (var d = 1; d <= S.papers.length; d++) { var j = (S.p + d) % S.papers.length; if (paperSum(S.papers[j]).done < S.papers[j].qs.length) { next = j; break; } }
      if (!left && next >= 0) S.p = next;
      render(); window.scrollTo(0, 0);
      if (left) { var e2 = document.querySelector(".x-foot .g-err"); if (e2) e2.textContent = (n ? n + " staged. " : "") + left + " question" + (left > 1 ? "s" : "") + " still without marks."; }
    }
    return el("div", { class: "x-paper" }, [
      el("div", { class: "x-head" }, [el("div", {}, [el("h2", { text: p.name }), el("div", { class: "x-sub", text: p.year + " · " + lessonLabel(p.lesson) + " · paper " + (S.p + 1) + " of " + S.papers.length })]), score]),
      el("div", {}, qs),
      el("div", { class: "x-foot" }, [
        el("button", { class: "g-btn primary", type: "button", text: "Stage this paper & next student", on: { click: stagePaper } }),
        el("button", { class: "g-btn", type: "button", text: "← Previous student", on: { click: function () { if (S.p > 0) { S.p--; render(); window.scrollTo(0, 0); } } } }),
        err,
        el("span", { class: "g-keys", text: "Enter in a mark box jumps to the next question; on the last one it stages the paper. Use Save at the bottom to send." })])]);
  }
  function loadExamImage(it, box) {
    var k = key(it);
    function show(url) {
      var img = el("img", { class: "g-photo", src: url, alt: "Student's written answer", "data-k": k, on: { click: function () { openViewer(url, S.rots[k] || 0); }, load: function () { fitPhoto(img, S.rots[k] || 0); } } });
      clear(box).appendChild(el("div", { class: "g-frame" }, [img]));
      if (img.complete) fitPhoto(img, S.rots[k] || 0);
    }
    if (S.imgCache[k]) return show(S.imgCache[k]);
    api({ action: "get_written_image", submission_id: it.submission_id, question_id: it.question_id }).then(function (r) {
      S.imgCache[k] = "data:" + r.content_type + ";base64," + r.data_base64; if (box.isConnected !== false) show(S.imgCache[k]);
    }).catch(function (e) { clear(box).appendChild(el("div", { class: "g-state g-err", text: "Couldn't load the photo: " + e.message })); });
  }
})(window.GradingPage = window.GradingPage || {});
