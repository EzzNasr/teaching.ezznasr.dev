/* Lesson access page, Lessons tab: locking and opening lessons and their videos. */
(function (Access) {
  "use strict";

  var SLOT_LABEL = Access.SLOT_LABEL, STATE = Access.STATE, el = Access.el, lessonShort = Access.lessonShort,
      pretty = Access.pretty, byChapter = Access.byChapter, chapterHead = Access.chapterHead,
      yearPass = Access.yearPass, sortLessonsByYear = Access.sortLessonsByYear,
      allLessonsList = Access.allLessonsList, allTracksList = Access.allTracksList, badge = Access.badge,
      sectionOf = Access.sectionOf, yearCounts = Access.yearCounts, bySection = Access.bySection,
      sectionHead = Access.sectionHead, yearBar = Access.yearBar, chip = Access.chip, countLabel = Access.countLabel,
      run = Access.run, runMany = Access.runMany, cancelBtn = Access.cancelBtn, openPanel = Access.openPanel,
      quizLockPanel = Access.quizLockPanel;

  Access.lessonsPanel = lessonsPanel;

  // ---- LESSONS ------------------------------------------------------------------------------------------

  function lessonLockPanel(lesson, isNew, ownLocked) {
    ownLocked = ownLocked || [];
    var box = el("div", { class: "ac-panel", "data-panel": "lesson-lock" });
    var note = isNew
      ? "This lesson has no lock yet. Locking it closes every video in it \u2014 existing, or added later from the Quiz Maker \u2014 until you open it. The quiz gate is separate and untouched either way."
      : "Locking closes every video in this lesson at once, including ones you never toggled on their own (those stay closed regardless). Opening lets everyone in, unless a video was locked on its own \u2014 that one stays locked. The quiz gate below is separate and untouched either way.";
    var goLock = el("button", { class: "ac-btn danger solid", type: "button" }, [isNew ? "Add lock, start closed" : "Lock it"]);
    var goOpen = el("button", { class: "ac-btn primary", type: "button" }, [isNew ? "Add row, start open" : "Open it"]);
    // A video can be locked on its own, and opening the lesson does NOT open it. Say so here and
    // let the teacher open those videos in the same click (ticked by default: that is what
    // "open this lesson" almost always means).
    var alsoBox = null, alsoRow = null;
    if (ownLocked.length) {
      alsoBox = el("input", { type: "checkbox", id: "lsn-also-open" });
      alsoBox.checked = true;   // el() drops empty attributes, so set the property
      alsoRow = el("label", { class: "ac-check", for: "lsn-also-open" }, [alsoBox, el("span", {}, ["Also open the " + (ownLocked.length === 1 ? "video" : ownLocked.length + " videos") + " locked on their own: " + ownLocked.map(function (v) { return (SLOT_LABEL[v.slot] || v.slot).toLowerCase(); }).join(", ")])]);
    }
    function fire(locked, btn) {
      btn.disabled = true;
      var calls = [{ action: "admin_set_lesson_lock", lesson: lesson, locked: locked }];
      var alsoVideos = !locked && alsoBox && alsoBox.checked;
      if (alsoVideos) ownLocked.forEach(function (v) { calls.push({ action: "admin_set_video", lesson: lesson, slot: v.slot, locked: false }); });
      runMany(calls, pretty(lesson) + " is now " + (locked ? "locked." : "open.") + (alsoVideos ? " Its videos are open too." : ""), btn);
    }
    goLock.addEventListener("click", function () { fire(true, goLock); });
    goOpen.addEventListener("click", function () { fire(false, goOpen); });
    box.appendChild(el("p", {}, [note]));
    if (alsoRow) box.appendChild(el("p", {}, [alsoRow]));
    box.appendChild(el("div", { class: "ac-actions" }, isNew ? [goOpen, goLock, cancelBtn()] : [goLock, goOpen, cancelBtn()]));
    return box;
  }

  // One video's own lock (the Videos row's "locked" cell). This is the switch that was missing:
  // videos are born locked, and the lesson-level switch above can never open one of them.
  function videoLockPanel(lesson, v, lessonLocked) {
    var label = SLOT_LABEL[v.slot] || v.slot;
    var box = el("div", { class: "ac-panel", "data-panel": "video-lock" });
    var note = v.locked
      ? "Opening the " + label.toLowerCase() + " lets everyone watch it." + (lessonLocked ? " The lesson itself is still locked, so it stays closed until you open the lesson too." : "")
      : "Locking the " + label.toLowerCase() + " closes just this video. Students need approved access to watch it.";
    var go = el("button", { class: "ac-btn " + (v.locked ? "primary" : "danger solid"), type: "button" }, [v.locked ? "Open it" : "Lock it"]);
    go.addEventListener("click", function () {
      go.disabled = true;
      run({ action: "admin_set_video", lesson: lesson, slot: v.slot, locked: !v.locked },
        "The " + label.toLowerCase() + " for " + pretty(lesson) + " is now " + (v.locked ? "open." : "locked."), go);
    });
    box.appendChild(el("p", {}, [note]));
    box.appendChild(el("div", { class: "ac-actions" }, [go, cancelBtn()]));
    return box;
  }

  function lessonsPanel(d) {
    var lockByLesson = {};
    (d.lesson_locks || []).forEach(function (l) { lockByLesson[l.lesson] = l; });
    var quizByLesson = {};
    d.quizzes.forEach(function (q) { quizByLesson[q.lesson] = q; });
    var videosByLesson = {};
    d.videos.forEach(function (v) { (videosByLesson[v.lesson] = videosByLesson[v.lesson] || []).push(v); });

    var f = STATE.filters.lessons;
    var all0 = allLessonsList(d);
    var tracks = allTracksList(d);
    var trackSel = el("select", { class: "ac-input", "aria-label": "Filter by track" },
      [el("option", { value: "" }, ["All tracks"])].concat(tracks.map(function (t) { return el("option", { value: t }, [pretty(t)]); })));
    trackSel.value = f.track;
    var search = el("input", { class: "ac-input", type: "text", placeholder: "Filter by name or path\u2026", "aria-label": "Filter lessons", "data-search": "lessons", value: f.q });
    trackSel.addEventListener("change", function () { f.track = trackSel.value; Access.render(); });
    search.addEventListener("input", function () {
      f.q = search.value;
      var pos = search.selectionStart;
      Access.render();
      var again = document.querySelector('[data-search="lessons"]');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) {} }
    });

    var pre = all0.filter(function (l) {
      if (f.track && l.track !== f.track) return false;
      var q = f.q.trim().toLowerCase();
      if (q && l.lesson.indexOf(q) === -1 && pretty(l.lesson).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var counts = yearCounts(pre, function (flt, l) { return yearPass(flt, l.lesson); });
    var all = sortLessonsByYear(pre.filter(function (l) { return yearPass(STATE.year, l.lesson); }));

    var section = el("div", { class: "dash-section" }, [
      el("h2", {}, ["Lessons", el("span", { class: "ac-count" }, [String(d.counts.lessons_locked) + " locked of " + all0.length])]),
      el("p", { class: "dash-section-note" }, [d.lessons_error
        ? "Couldn't read the full lesson list from GitHub (" + d.lessons_error + ") \u2014 showing only lessons already known here."
        : "Locking a lesson closes every video in it, whether or not a video exists yet. The quiz gate on each card is separate and overrides this \u2014 a quiz can stay locked while its lesson is open, or open while its lesson is locked."]),
      el("div", { class: "ac-row" }, [el("label", {}, ["Track", trackSel]), el("label", {}, ["Search", search])]),
    ]);

    if (!all.length) {
      section.appendChild(el("div", { class: "dash-empty" }, [all0.length ? "Nothing matches this filter." : "No lessons found."]));
      return el("div", {}, [yearBar(counts), section]);
    }

    bySection(all, function (l) { return sectionOf(l.lesson); }).forEach(function (sec) {
      var lockedN = sec.items.filter(function (l) { var k = lockByLesson[l.lesson]; return k && k.locked; }).length;
      section.appendChild(sectionHead(sec.name, lockedN + " locked of " + sec.items.length));
      byChapter(sec.items, function (l) { return l.lesson; }).forEach(function (ch) {
      section.appendChild(chapterHead(ch.title, countLabel(ch.items.length, "lesson", "lessons") + "  ·  " + ch.items.filter(function (l) { return lockByLesson[l.lesson] && lockByLesson[l.lesson].locked; }).length + " locked"));
      ch.items.forEach(function (l) {
        var lock = lockByLesson[l.lesson];
        var locked = !!(lock && lock.locked);
        var quiz = quizByLesson[l.lesson];
        var quizLocked = !!(quiz && quiz.locked);
        var vids = (videosByLesson[l.lesson] || []).slice().sort(function (a, b) { return a.slot < b.slot ? -1 : 1; });
        var key = "lsn:" + l.lesson;
        var qkey = "qz:" + l.lesson;

        var card = el("div", { class: "ac-card", "data-lesson": l.lesson }, [
          el("div", { class: "ac-top" }, [
            el("div", { class: "ac-who" }, [el("b", {}, [lessonShort(l.lesson)]), el("span", {}, [l.lesson])]),
            badge(locked ? { text: lock.default_locked ? "Lesson locked (teacher default)" : "Lesson locked", cls: "is-good" } : { text: "Lesson open", cls: "is-warn" }),
          ]),
        ]);

        var chips = vids.length
          ? vids.map(function (v) {
              var effLocked = v.locked || locked;
              var extra = v.locked ? (locked ? "" : "locked on its own \u2014 the lesson being open doesn't open it") : (locked ? "via lesson lock" : "");
              return chip((SLOT_LABEL[v.slot] || v.slot) + (v.parts ? " \u00b7 " + v.parts.length + " parts" : ""), effLocked ? "Locked" : "Open to everyone", effLocked ? "is-good" : "is-warn", extra);
            })
          : [chip("Videos", "None yet", "", "added from the Quiz Maker \u2014 locking the lesson now means one added later starts locked too")];
        card.appendChild(el("div", { class: "ac-chips" }, chips));

        var lockToggle = el("button", { class: "ac-btn " + (locked ? "" : "primary"), type: "button" }, [lock ? (locked ? "Open it\u2026" : "Lock it\u2026") : "Lock this lesson\u2026"]);
        lockToggle.addEventListener("click", function () { openPanel(key); });
        var quizToggle = el("button", { class: "ac-btn " + (quizLocked ? "" : "danger"), type: "button" }, [quiz ? (quizLocked ? "Open the quiz\u2026" : "Lock the quiz\u2026") : "Gate this quiz\u2026"]);
        quizToggle.addEventListener("click", function () { openPanel(qkey); });
        card.appendChild(el("div", { class: "ac-subrow" }, [el("span", { class: "ac-subtag" }, ["Quiz"]),
          el("span", { class: "ac-subtxt" }, [quiz ? (quizLocked ? "Locked — students need quiz access" : "Open to everyone") : "No gate — open to everyone"]),
          badge(quiz ? (quizLocked ? { text: "Locked", cls: "is-good" } : { text: "Open", cls: "is-warn" }) : { text: "No gate", cls: "" }), quizToggle]));

        var ownLocked = vids.filter(function (v) { return v.locked; });
        var videoToggles = vids.map(function (v) {
          var b = el("button", { class: "ac-btn " + (v.locked ? "primary" : ""), type: "button", "data-video-toggle": v.slot }, [(v.locked ? "Open " : "Lock ") + (SLOT_LABEL[v.slot] || v.slot).toLowerCase() + "\u2026"]);
          b.addEventListener("click", function () { openPanel("vid:" + l.lesson + ":" + v.slot); });
          return b;
        });
        var openVideo = vids.filter(function (v) { return STATE.open === "vid:" + l.lesson + ":" + v.slot; })[0];

        if (STATE.open === key) card.appendChild(lessonLockPanel(l.lesson, !lock, ownLocked));
        else if (STATE.open === qkey) card.appendChild(quizLockPanel(l.lesson, !quiz));
        else if (openVideo) card.appendChild(videoLockPanel(l.lesson, openVideo, locked));
        else card.appendChild(el("div", { class: "ac-actions" }, [lockToggle].concat(videoToggles)));

        section.appendChild(card);
      });
      });
    });
    return el("div", {}, [yearBar(counts), section]);
  }
})(window.AccessPage = window.AccessPage || {});
