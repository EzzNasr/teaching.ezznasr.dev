/* Grading page: one written answer with its photo, and the full-screen photo viewer. */
(function (Grading) {
  "use strict";

  var root = Grading.root, S = Grading.S, el = Grading.el, clear = Grading.clear, key = Grading.key,
      lessonLabel = Grading.lessonLabel, api = Grading.api, applyView = Grading.applyView, load = Grading.load,
      setKind = Grading.setKind;

  Grading.render = render; Grading.loadImage = loadImage; Grading.fitPhoto = fitPhoto;
  Grading.openViewer = openViewer;

  // ---------- rendering ----------
  function select(label, value, options, onchange) {
    var s = el("select", { on: { change: function () { onchange(s.value); } } }, options.map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    s.value = value; return el("label", {}, [label, s]);
  }
  function render() {
    clear(root);
    var O = S.opts[S.kind], lessons = Object.keys(O.lessons).sort(), students = Object.keys(O.students).sort(function (a, b) { return O.students[a] < O.students[b] ? -1 : 1; });
    var set = function (k) { return function (v) { S.f[k] = v; load(); }; };
    var groupIn = el("input", { type: "text", value: S.f.group, placeholder: "e.g. Sat 5pm", on: { change: function () { S.f.group = groupIn.value.trim(); load(); } } });
    var kinds = el("div", { class: "g-kinds", role: "tablist", "aria-label": "Quizzes, homework or general exams" }, [["quiz", "Quizzes"], ["homework", "Homework"], ["exam", "General exams"]].map(function (k) {
      return el("button", { class: "g-kind", type: "button", role: "tab", "aria-selected": String(S.kind === k[0]), on: { click: function () { setKind(k[0]); } } },
        [k[1], S.kindCounts[k[0]] ? el("span", { class: "g-n", text: String(S.kindCounts[k[0]]), title: "waiting for marks" }) : null]);
    }));
    root.appendChild(kinds);
    root.appendChild(el("div", { class: "g-bar" }, [
      select("Year", S.f.year, [["", "All"]].concat(S.years.map(function (y) { return [y, y]; })), set("year")),
      el("label", {}, ["Group", groupIn]),
      select("Lesson", S.f.lesson, [["", "All lessons"]].concat(lessons.map(function (l) { return [l, lessonLabel(l)]; })), set("lesson")),
      select("Student", S.f.student_id, [["", "All students"]].concat(students.map(function (s) { return [s, O.students[s]]; })), set("student_id")),
      el("div", { class: "g-tabs" }, ["pending", "graded", "all"].map(function (s) {
        var n = s === "pending" ? S.counts.pending : s === "graded" ? S.counts.graded : S.counts.pending + S.counts.graded;
        return el("button", { class: "g-tab", type: "button", text: s + " " + n, "aria-pressed": String(S.status === s), on: { click: function () { S.status = s; applyView(); render(); } } });
      }))
    ]));
    if (S.kind === "exam") return Grading.renderExam();
    if (!S.items.length) {
      root.appendChild(el("div", { class: "g-state", text: S.status === "pending" ? "Nothing waiting for grading in " + (S.kind === "homework" ? "homework" : "quizzes") + ". 🎉" : "Nothing here with these filters." }));
      return;
    }
    if (S.truncated) root.appendChild(el("div", { class: "g-state", text: "Showing the first 500. Narrow the filters to see the rest." }));
    var list = el("div", { class: "g-list", role: "listbox" }, S.items.map(function (it, i) {
      return el("button", { class: "g-row" + (Grading.isDone(it) ? " is-done" : ""), type: "button", "aria-current": String(i === S.i),
        on: { click: function () { Grading.go(i); } } }, [it.name || it.student_id, el("small", { text: lessonLabel(it.lesson) + " · " + it.question_id + (Grading.stagedOf(it) ? " · staged" : "") })]);
    }));
    root.appendChild(el("div", { class: "g-layout" }, [list, card(S.items[S.i])]));
    var cur = list.querySelector('[aria-current="true"]'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
    var m = document.getElementById("g-marks"); if (m) { m.focus(); m.select(); }
    loadImage(S.items[S.i]);
  }
  function card(it) {
    var max = it.max, marks = el("input", { id: "g-marks", type: "number", min: 0, max: max == null ? "" : max, step: 0.5, value: (Grading.stagedOf(it) ? Grading.stagedOf(it).awarded : (it.awarded === null ? "" : it.awarded)), "aria-label": "Marks" });
    var note = el("input", { id: "g-note", type: "text", value: (Grading.stagedOf(it) ? Grading.stagedOf(it).note : (it.note || "")), placeholder: "Note for the student (optional)", dir: "auto" });
    var msg = el("span", { id: "g-msg", class: "g-saved", text: Grading.stagedOf(it) ? "Staged. Use Save at the bottom to send." : "" });
    var save = el("button", { class: "g-btn primary", type: "button", id: "g-save", text: "Stage & next", on: { click: function () { Grading.saveCur(); } } });
    var imgBox = el("div", { id: "g-img" }, [el("div", { class: "g-state", text: it.has_image ? "Loading photo…" : "No photo uploaded for this answer." })]);
    return el("div", { class: "g-card" }, [
      el("div", { class: "g-meta", text: (it.name || it.student_id) + " · " + it.year + " · " + lessonLabel(it.lesson) + " · " + (S.i + 1) + "/" + S.items.length }),
      el("p", { class: "g-q", dir: "auto", text: it.prompt || "(question text not synced)" }),
      el("div", { class: "g-pair" }, [
        el("div", { class: "g-box" }, [el("h3", { text: "Model answer" }), el("div", { class: "g-model", dir: "auto", text: it.model_answer || "(no model answer synced — open the quiz in Quiz Maker and sync)" })]),
        el("div", { class: "g-box" }, [el("h3", { text: "Student's answer" }), imgBox,
          el("div", { class: "g-photo-tools" }, [
            el("button", { class: "g-btn", type: "button", text: "🔍 Zoom", on: { click: function () { var u = S.imgCache[key(it)]; if (u) openViewer(u, S.rot); } } }),
            el("button", { class: "g-btn", type: "button", text: "Rotate", on: { click: function () { S.rot = (S.rot + 90) % 360; fitPhoto(); } } })])])
      ]),
      el("div", { class: "g-mark" }, [
        marks, el("span", { text: "/ " + (max == null ? "?" : max) }),
        el("button", { class: "g-btn", type: "button", text: "0", on: { click: function () { marks.value = 0; } } }),
        el("button", { class: "g-btn", type: "button", text: "Full", on: { click: function () { if (max != null) marks.value = max; } } }),
        note, save, msg
      ]),
      el("div", { class: "g-keys" }, [el("kbd", { text: "Enter" }), " stage & next · ", el("kbd", { text: "Alt+←/→" }), " previous / next · ", el("kbd", { text: "Alt+F" }), " full marks · ", el("kbd", { text: "Alt+Z" }), " zero"])
    ]);
  }
  function loadImage(it, examBox) {
    if (!it.has_image) return;
    var k = key(it), box = examBox || document.getElementById("g-img");
    if (examBox) return Grading.loadExamImage(it, examBox);
    function show(url) {
      if (key(S.items[S.i] || {}) !== k || !box) return;
      var img = el("img", { class: "g-photo", src: url, alt: "Student's written answer", on: { click: function () { openViewer(url, S.rot); }, load: fitPhoto } });
      clear(box).appendChild(el("div", { class: "g-frame" }, [img]));
      if (img.complete) fitPhoto();
    }
    if (S.imgCache[k]) return show(S.imgCache[k]);
    api({ action: "get_written_image", submission_id: it.submission_id, question_id: it.question_id }).then(function (r) {
      S.imgCache[k] = "data:" + r.content_type + ";base64," + r.data_base64; show(S.imgCache[k]);
    }).catch(function (e) { if (box && key(S.items[S.i]) === k) clear(box).appendChild(el("div", { class: "g-state g-err", text: "Couldn't load the photo: " + e.message })); });
  }

  // Size the photo and its frame for the current rotation: the turned photo always fits the box width and
  // (unless zoomed) 62% of the screen height, and the frame is exactly as tall as the turned photo.
  function fitPhoto(img, rot) {
    if (!img || !img.tagName) { Array.prototype.forEach.call(document.querySelectorAll(".g-photo"), function (p) { fitPhoto(p, p.getAttribute("data-k") ? (S.rots[p.getAttribute("data-k")] || 0) : S.rot); }); return; }
    var frame = img.parentNode;
    if (!frame || !img.naturalWidth) return;
    var W = frame.clientWidth || 1, M = window.innerHeight * (S.kind === "exam" ? 0.5 : 0.62);
    var w = img.naturalWidth, h = img.naturalHeight, side = rot === 90 || rot === 270;
    var k = side ? Math.min(W / h, M / w) : Math.min(W / w, M / h);
    img.style.width = Math.round(w * k) + "px";
    img.style.height = Math.round(h * k) + "px";
    frame.style.height = Math.round((side ? w : h) * k) + "px";
    img.style.transform = "translate(-50%,-50%) rotate(" + rot + "deg)";
  }
  window.addEventListener("resize", function () { fitPhoto(); });

  // ---------- full-screen photo viewer ----------
  function openViewer(url, rot0) {
    var old = document.querySelector(".g-view"); if (old) old.remove();
    var z = 1, fit = 1, x = 0, y = 0, rot = rot0 || 0, img = el("img", { src: url, alt: "Student's written answer", draggable: false });
    var stage = el("div", { class: "g-view-stage" }, [img]);
    var pct = el("span", { text: "" });
    function W() { return img.naturalWidth || 1; } function H() { return img.naturalHeight || 1; }
    function side() { return rot === 90 || rot === 270; }
    function box() { return { w: side() ? H() : W(), h: side() ? W() : H() }; }       // the turned photo's size at scale 1
    function draw() {
      var s = fit * z, b = box();
      // rotate about the photo's centre, then place the turned box's top-left at (x, y)
      img.style.width = W() + "px"; img.style.height = H() + "px";
      img.style.transform = "translate(" + x + "px," + y + "px) scale(" + s + ") translate(" + (b.w / 2) + "px," + (b.h / 2) + "px) rotate(" + rot + "deg) translate(" + (-W() / 2) + "px," + (-H() / 2) + "px)";
      pct.textContent = Math.round(z * 100) + "%";
    }
    function reset() {
      var r = stage.getBoundingClientRect(), b = box();
      fit = Math.min(r.width / b.w, r.height / b.h) * 0.96; z = 1;
      x = (r.width - b.w * fit) / 2; y = (r.height - b.h * fit) / 2; draw();
    }
    function zoomAt(f, cx, cy) {
      var r = stage.getBoundingClientRect(), nz = Math.max(1, Math.min(8, z * f));
      if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
      var k = nz / z; x = cx - (cx - x) * k; y = cy - (cy - y) * k; z = nz;
      if (z === 1) return reset();
      draw();
    }
    function close() { view.remove(); document.removeEventListener("keydown", keys, true); }
    function keys(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomAt(1.25); }
      else if (e.key === "-") { e.preventDefault(); zoomAt(0.8); }
      else if (e.key === "r" || e.key === "R") { e.preventDefault(); rot = (rot + 90) % 360; reset(); }
      else if (e.key === "0") { e.preventDefault(); reset(); }
    }
    var view = el("div", { class: "g-view", role: "dialog", "aria-modal": "true", "aria-label": "Photo viewer" }, [
      el("div", { class: "g-view-bar" }, [
        el("button", { type: "button", text: "−", title: "Zoom out (-)", on: { click: function () { zoomAt(0.8); } } }), pct,
        el("button", { type: "button", text: "+", title: "Zoom in (+)", on: { click: function () { zoomAt(1.25); } } }),
        el("button", { type: "button", text: "Fit", title: "Fit to screen (0)", on: { click: reset } }),
        el("button", { type: "button", text: "Rotate", title: "Rotate (R)", on: { click: function () { rot = (rot + 90) % 360; reset(); } } }),
        el("span", { class: "g-sp" }),
        el("span", { text: "Wheel to zoom · drag to move · Esc to close" }),
        el("button", { type: "button", text: "✕", title: "Close (Esc)", on: { click: close } })]),
      stage]);
    stage.addEventListener("wheel", function (e) { e.preventDefault(); var r = stage.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    stage.addEventListener("dblclick", function (e) { var r = stage.getBoundingClientRect(); if (z > 1) reset(); else zoomAt(2.5, e.clientX - r.left, e.clientY - r.top); });
    var drag = null;
    stage.addEventListener("pointerdown", function (e) { drag = { x: e.clientX - x, y: e.clientY - y }; stage.classList.add("is-drag"); stage.setPointerCapture(e.pointerId); });
    stage.addEventListener("pointermove", function (e) { if (!drag) return; x = e.clientX - drag.x; y = e.clientY - drag.y; draw(); });
    stage.addEventListener("pointerup", function () { drag = null; stage.classList.remove("is-drag"); });
    document.addEventListener("keydown", keys, true);
    document.body.appendChild(view);
    if (img.complete && img.naturalWidth) reset(); else img.addEventListener("load", reset);
  }
})(window.GradingPage = window.GradingPage || {});
