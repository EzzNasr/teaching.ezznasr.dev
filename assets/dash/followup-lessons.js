/* Follow-up page: choosing the lessons a group is asked for, with their due dates. */
(function (Followup) {
  "use strict";

  var DAYS_AR = Followup.DAYS_AR, STATE = Followup.STATE, el = Followup.el, lessonSlug = Followup.lessonSlug,
      lessonLabel = Followup.lessonLabel, lessonChip = Followup.lessonChip, yearOfLesson = Followup.yearOfLesson,
      yearLabel = Followup.yearLabel, lessonYear = Followup.lessonYear, offYear = Followup.offYear,
      timeAr = Followup.timeAr, fmtTime12 = Followup.fmtTime12, tzLabel = Followup.tzLabel,
      dlState = Followup.dlState, fmtCountdown = Followup.fmtCountdown, dlTileText = Followup.dlTileText,
      errText = Followup.errText, stageOp = Followup.stageOp, toast = Followup.toast,
      lessonInfo = Followup.lessonInfo, lessonsForYear = Followup.lessonsForYear,
      lessonGroupLabel = Followup.lessonGroupLabel, saveGroup = Followup.saveGroup;

  Followup.nextSessionCard = nextSessionCard; Followup.hwOf = hwOf; Followup.quizOf = quizOf;
  Followup.allOf = allOf; Followup.rolesCard = rolesCard; Followup.settingsCard = settingsCard;

  // ---- rendering: group page -------------------------------------------------------------------
  function lockChip(label, locked) { return el("span", { class: "fu-chip " + (locked ? "red" : "green") }, [(locked ? "🔒 " : "🔓 ") + label]); }

  // Words a teacher might type for a lesson besides its title: "ch2 l1", "c2l1", "2.1", "الفصل 2", "سينيور 1" ...
  function pickSearch(p) {
    var s = lessonSlug(p), c = /chapter-(\d+)/i.exec(s), m = /lesson-(\d+)/i.exec(s), out = [s.replace(/-/g, " ")], y = yearOfLesson(p);
    if (c && m) out.push("ch" + c[1], "l" + m[1], "c" + c[1] + "l" + m[1], "ch" + c[1] + "l" + m[1], c[1] + "." + m[1], "الفصل " + c[1], "الدرس " + m[1]);
    else if (m) out.push("l" + m[1], "الدرس " + m[1]);
    if (y) out.push(yearLabel(y), window.Grades.ofPath(p).toLowerCase());
    return out.join(" ");
  }

  // One control: a button showing the lesson name; it opens a searchable list (assets/lesson-combobox.js).
  // opts: { allowEmpty, autoOpen, renderButton(item) } . If the combobox script did not load, a plain <select> is used instead.
  function lessonPicker(id, value, onPick, lessons, opts) {
    opts = opts || {};
    var pool = lessonsForYear(lessons), seen = {}, items = [];
    pool.forEach(function (l) {
      if (seen[l.path]) return; seen[l.path] = 1;
      items.push({ value: l.path, label: lessonLabel(l.path), group: lessonGroupLabel(l.path), search: pickSearch(l.path) });
    });
    if (value && !seen[value]) {   // current value is outside the year filter: keep it visible, flagged
      items.unshift({ value: value, label: lessonLabel(value), group: lessonGroupLabel(value), search: pickSearch(value), flag: offYear(value) ? yearLabel(yearOfLesson(value)) : "" });
    }
    if (window.LessonCombobox) {
      return el("div", { class: "fu-pick" }, [window.LessonCombobox.create({
        id: id, value: value || "", items: items, ariaLabel: "اختيار الدرس", allowEmpty: !!opts.allowEmpty, emptyOptionText: opts.emptyOptionText,
        autoOpen: !!opts.autoOpen, renderButton: opts.renderButton, onPick: onPick,
      })]);
    }
    var sel = el("select", { class: "fu-field fu-lesson-select", id: id, "aria-label": "اختيار الدرس", dir: "ltr" });
    sel.appendChild(el("option", { value: "" }, ["— اختار الدرس —"]));
    var groups = {}, order = [];
    items.forEach(function (it) {
      if (!groups[it.group]) { groups[it.group] = el("optgroup", { label: it.group }); order.push(it.group); }
      groups[it.group].appendChild(el("option", { value: it.value }, [it.label + (it.flag ? "  (" + it.flag + ")" : "")]));
    });
    order.forEach(function (gl) { sel.appendChild(groups[gl]); });
    sel.value = value || "";
    sel.addEventListener("change", function () { onPick(sel.value); });
    return el("div", { class: "fu-pick" }, [sel]);
  }

  function nextSessionCard(g, V) {
    var s = g.settings, card = el("section", { class: "fu-card", "aria-label": "الحصة الجاية" });
    var hasTime = s.weekday !== null && s.weekday !== undefined && s.time;
    card.appendChild(el("div", { class: "fu-row fu-between" }, [
      el("div", {}, [el("div", { class: "fu-dim" }, ["الحصة الجاية"]), el("div", { class: "fu-big", id: "fu-when" }, [hasTime ? DAYS_AR[s.weekday] + " " + timeAr(s.time) : "لم يتحدد الميعاد"])]),
      el("div", { class: "fu-stack", style: "justify-items:end" }, [
        V.dl.next ? el("span", { class: "fu-chip amber", id: "fu-countdown" }, ["⏳ " + fmtCountdown(V.dl.next)]) : null,
        !g.unclassified ? el("button", { class: "fu-chip", type: "button", id: "fu-edit-time", onclick: function () { STATE.editTime[g.key] = !STATE.editTime[g.key]; Followup.refreshPage(); } }, ["✏️ تعديل الميعاد"]) : null,
      ]),
    ]));
    if (STATE.editTime[g.key] && !g.unclassified) {
      var wd = el("select", { class: "fu-field", id: "fu-wd", "aria-label": "اليوم", style: "direction:rtl;font:inherit" }, DAYS_AR.map(function (n, i) { return el("option", { value: i }, [n]); }));
      wd.value = (s.weekday === null || s.weekday === undefined) ? "6" : String(s.weekday);
      var tm = Followup.timePicker12("fu-time", s.time || "18:00", 5);   // 12-hour picker, same on every phone (no <input type=time>)
      card.appendChild(el("div", { class: "fu-role" }, [
        el("div", { class: "fu-row", style: "align-items:flex-end" }, [el("div", { style: "flex:1;min-width:120px" }, [el("span", { class: "fu-label" }, ["اليوم"]), wd]), el("div", { style: "flex:2;min-width:200px" }, [el("span", { class: "fu-label" }, ["الساعة (" + tzLabel() + ")"]), tm.node])]),
        el("div", { style: "margin-top:10px" }, [el("button", { class: "fu-btn primary", id: "fu-save-time", type: "button", onclick: function () {
          STATE.editTime[g.key] = false; saveGroup(g, { weekday: +wd.value, time: tm.value() }, { reload: false });
        } }, ["حفظ الميعاد"])]),
      ]));
    }
    function tile(label, d) {
      var st = dlState(d);
      return el("div", { class: "s-" + st, "data-dl": label }, [el("div", { class: "lbl" }, [label]), el("div", { class: "val" }, [dlTileText(st, d)])]);
    }
    card.appendChild(el("div", { class: "fu-dl" }, [tile("ميعاد المشاهدة", V.dl.watch), tile("ميعاد الواجب", V.dl.hw)]));
    return card;
  }

  function setRequirement(path, patch) {
    var d = STATE.data; d.lessons[path] = d.lessons[path] || lessonInfo(path) || { path: path };
    var meta = d.lessons[path], before = {};
    Object.keys(patch).forEach(function (k) { before[k] = meta[k]; meta[k] = patch[k]; });
    Followup.refreshPage();
    var rid = "req:" + path, prevOp = window.Draft.get(rid);
    stageOp({ id: rid, label: "Lesson requirements · " + path.split("/").pop(), action: "admin_set_requirement",
      payload: Object.assign({}, prevOp ? prevOp.payload : {}, patch, { lesson: path }),
      onSaved: function () { /* the page already shows it; nothing to redraw */ },
      onFailed: function (res) { Object.keys(before).forEach(function (k) { meta[k] = before[k]; }); Followup.refreshPage(); toast(errText(new Error((res && res.error) || "")), { err: true }); } });
    return Promise.resolve();
  }
  // Homework and quiz lessons are separate lists. null / missing = the group was never split: both follow review_lessons.
  function listOf(s, key) { var v = s[key]; return (v === null || v === undefined) ? (s.review_lessons || []) : v; }
  function hwOf(s) { return listOf(s, "hw_lessons"); }
  function quizOf(s) { return listOf(s, "quiz_lessons"); }
  function allOf(s) { var o = []; (s.review_lessons || []).concat(hwOf(s), quizOf(s)).forEach(function (p) { if (p && o.indexOf(p) < 0) o.push(p); }); return o; }
  function saveLists(g, hw, quiz, extra) {
    var u = []; hw.concat(quiz).forEach(function (p) { if (p && u.indexOf(p) < 0) u.push(p); });
    return saveGroup(g, Object.assign({ hw_lessons: hw, quiz_lessons: quiz, review_lessons: u }, extra || {}), { reload: true });
  }
  // Read-only view (an unclassified group): just say when a lesson is optional.
  function reqControls(path, i, ro, kind) {
    var meta = lessonInfo(path) || {}, q = meta.quiz_required !== false, h = meta.homework_required !== false;
    return el("div", { class: "fu-chips", style: "margin-top:6px" }, [kind === "quiz" && !q ? el("span", { class: "fu-chip grey" }, ["الكويز اختياري"]) : null, kind === "hw" && !h ? el("span", { class: "fu-chip grey" }, ["الواجب اختياري"]) : null]);
  }

  // ONE row per homework / quiz lesson: [ lesson name (opens the list) ][ required switch ][ 📅 ][ ✕ ].
  // The custom due date (homework only) is hidden until the 📅 button is tapped. Same ids and same
  // admin_set_requirement / admin_followup_save_group payloads as before.
  function lessonRow(kind, path, i, all, list, commit) {
    var isHw = kind === "hw", meta = lessonInfo(path) || {};
    var req = isHw ? meta.homework_required !== false : meta.quiz_required !== false;
    var reqName = isHw ? "الواجب مطلوب" : "الكويز مطلوب";
    var line = el("div", { class: "fu-lessonline" + (req ? "" : " is-optional"), "data-req": i, "data-kind": kind });
    line.appendChild(lessonPicker("pick-" + kind + "-" + i, path, function (v) { var nx = list.slice(); if (v) nx[i] = v; else nx.splice(i, 1); commit(nx); }, all, {
      renderButton: function (it) {
        var inf = lessonInfo(it.value), kids = [];
        if (!isHw && inf) kids.push(el("span", { class: "fu-lockdot", title: inf.quiz_locked ? "الكويز مقفول" : "الكويز مفتوح" }, [inf.quiz_locked ? "🔒" : "🔓"]));
        kids.push(it.label);
        if (!req) kids.push("  · اختياري");
        return kids;
      },
    }));
    var chk = el("input", { type: "checkbox", id: (isHw ? "req-hw-" : "req-quiz-") + i, role: "switch", "aria-label": reqName });
    chk.checked = req;
    chk.addEventListener("change", function () { setRequirement(path, isHw ? { homework_required: chk.checked } : { quiz_required: chk.checked }); });
    line.appendChild(el("label", { class: "fu-miniswitch", title: reqName }, [chk, el("span", { class: "trk", "aria-hidden": "true" })]));
    var extra = null;
    if (isHw) {
      var due = el("input", { class: "fu-field", type: "date", id: "req-due-" + i, value: meta.due_override || "", "aria-label": "ميعاد تسليم مخصص للدرس", style: "direction:ltr" });
      due.addEventListener("change", function () { setRequirement(path, { due_override: due.value }); });
      extra = el("div", { class: "fu-lessonextra", hidden: "hidden" }, [el("label", {}, [el("span", { class: "fu-dim" }, ["ميعاد تسليم مخصص للدرس ده (اختياري)"]), due])]);
      var cal = el("button", { class: "fu-ibtn" + (meta.due_override ? " has-date" : ""), type: "button", "data-cal": i, "aria-expanded": "false", "aria-controls": "req-due-" + i,
        "aria-label": "ميعاد تسليم مخصص" + (meta.due_override ? ": " + meta.due_override : ""), title: meta.due_override ? "ميعاد مخصص: " + meta.due_override : "ميعاد تسليم مخصص" }, ["📅"]);
      cal.addEventListener("click", function () {
        var opening = extra.hasAttribute("hidden");
        if (opening) extra.removeAttribute("hidden"); else extra.setAttribute("hidden", "hidden");
        cal.setAttribute("aria-expanded", opening ? "true" : "false"); cal.setAttribute("aria-pressed", opening ? "true" : "false");
      });
      line.appendChild(cal);
    }
    line.appendChild(el("button", { class: "fu-ibtn", type: "button", "aria-label": "حذف الدرس", "data-remove": i, "data-kind": kind, onclick: function () { var nx = list.slice(); nx.splice(i, 1); commit(nx); } }, ["✕"]));
    return el("div", { class: "fu-lessonrow", "data-row": i }, [line, extra]);
  }

  function rolesCard(g, V) {
    var d = STATE.data, s = g.settings, all = d.all_lessons || [], card = el("section", { class: "fu-card fu-compact", "aria-label": "الحصص" });
    var ro = !!g.unclassified;
    // role A
    var a = el("div", { class: "fu-role", id: "fu-role-a" });
    a.appendChild(el("div", { class: "fu-row fu-between" }, [el("h3", {}, ["🎬 الحصة الحالية"]), el("span", { class: "fu-dim" }, ["حضور + مشاهدة"])]));
    if (ro) a.appendChild(s.current_lesson ? el("div", { style: "margin-top:8px" }, [lessonChip(s.current_lesson)]) : el("div", { class: "fu-dim" }, ["اختار جروب من «اعرض بحصص جروب»"]));
    else a.appendChild(lessonPicker("pick-current", s.current_lesson, function (v) { saveGroup(g, { current_lesson: v }, { reload: true }); }, all, { allowEmpty: true, emptyOptionText: "— مفيش حصة حالية —" }));
    var ci = lessonInfo(s.current_lesson);
    if (ci) a.appendChild(el("div", { class: "fu-chips", style: "margin-top:8px" }, [lockChip("الحصة", ci.lesson_locked), lockChip("الفيديو", ci.video_locked), lockChip("الكويز", ci.quiz_locked)]));
    if (V.noTracking) a.appendChild(el("div", { class: "fu-hint", id: "fu-notrack" }, ["لا توجد بيانات مشاهدة لهذه الحصة بعد"]));
    card.appendChild(a);
    // roles B and C: homework lessons and quiz lessons are chosen separately
    function kindBlock(kind) {
      var isHw = kind === "hw", list = (isHw ? hwOf(s) : quizOf(s)).slice(), other = (isHw ? quizOf(s) : hwOf(s)).slice();
      var box = el("div", { class: "fu-role", id: isHw ? "fu-role-hw" : "fu-role-quiz", "data-kind": kind });
      box.appendChild(el("div", { class: "fu-row fu-between" }, [el("h3", {}, [isHw ? "📝 الواجب" : "❓ الكويز"]), el("span", { class: "fu-dim" }, ["الحصة السابقة"])]));
      function commit(nx) { return isHw ? saveLists(g, nx, other) : saveLists(g, other, nx); }
      list.forEach(function (path, i) {
        if (ro) box.appendChild(el("div", { class: "fu-lessonrow" }, [lessonChip(path), reqControls(path, i, ro, kind)]));
        else box.appendChild(lessonRow(kind, path, i, all, list, commit));
      });
      if (!ro) {
        var akey = g.key + ":" + kind, adding = !!STATE.adding[akey];
        if (adding || !list.length) box.appendChild(el("div", { class: "fu-lessonrow" }, [lessonPicker("pick-" + kind + "-new", "", function (v) { if (!v) return; STATE.adding[akey] = false; commit(list.concat([v])); }, all, { autoOpen: adding && list.length > 0 })]));
        if (!adding && list.length && list.length < 5) box.appendChild(el("div", { style: "margin-top:8px" }, [el("button", { class: "fu-chip", id: "fu-add-" + kind, type: "button", onclick: function () { STATE.adding[akey] = true; Followup.refreshPage(); } }, ["＋ إضافة درس"])]));
      }
      return box;
    }
    card.appendChild(kindBlock("hw"));
    card.appendChild(kindBlock("quiz"));
    if (!ro && (hwOf(s).length || quizOf(s).length)) card.appendChild(el("div", { class: "fu-colhint", id: "fu-colhint" }, ["المفتاح = مطلوب · 📅 ميعاد تسليم خاص للواجب · ✕ حذف"]));
    card.appendChild(el("div", { class: "fu-hint" }, ["⚠️ حرّك الاختيارين لقدّام بعد كل حصة، وإلا مواعيد الحصة الجديدة ممكن تظهر متأخرة."]));
    if (lessonYear()) {
      var off = [s.current_lesson].concat(allOf(s)).filter(offYear);
      if (off.length) card.appendChild(el("div", { class: "fu-warnbox", id: "fu-year-mismatch", role: "alert" }, ["⚠️ في درس مختار من " + yearLabel(yearOfLesson(off[0])) + " والعرض الحالي " + yearLabel(STATE.year) + " — راجع اختيار الدروس."]));
    }
    return card;
  }

  function settingsCard(g) {
    var s = g.settings;
    var card = el("section", { class: "fu-card fu-compact", "aria-label": "إعدادات الجروب" });
    var chk = el("input", { type: "checkbox", id: "fu-contacted", role: "switch" }); chk.checked = !!s.parents_contacted;
    chk.addEventListener("change", function () { saveGroup(g, { parents_contacted: chk.checked }, { quiet: true }); });
    card.appendChild(el("label", { class: "fu-switch" }, [el("span", {}, ["تم التواصل مع أولياء الأمور"]), chk, el("span", { class: "trk", "aria-hidden": "true" })]));
    var note = el("textarea", { class: "fu-field", id: "fu-note", "aria-label": "ملاحظات الجروب", placeholder: "ملاحظات الجروب…" }); note.value = s.note || "";
    var wo = el("input", { class: "fu-field", type: "date", id: "fu-wo", value: s.watch_deadline_override || "", "aria-label": "تاريخ بديل لميعاد المشاهدة", style: "direction:ltr" });
    var ho = el("input", { class: "fu-field", type: "date", id: "fu-ho", value: s.hw_deadline_override || "", "aria-label": "تاريخ بديل لميعاد الواجب", style: "direction:ltr" });
    var det = el("details", { class: "fu-det" }, [el("summary", {}, ["ملاحظات الجروب"]),
      note,
      el("div", { class: "fu-row", style: "margin-top:10px" }, [
        el("label", { style: "flex:1;min-width:140px" }, [el("span", { class: "fu-label" }, ["بديل ميعاد المشاهدة"]), wo]),
        el("label", { style: "flex:1;min-width:140px" }, [el("span", { class: "fu-label" }, ["بديل ميعاد الواجب"]), ho]),
      ]),
      el("div", { style: "margin-top:10px" }, [el("button", { class: "fu-btn primary", id: "fu-save-settings", type: "button", onclick: function () {
        saveGroup(g, { note: note.value, watch_deadline_override: wo.value, hw_deadline_override: ho.value }, { reload: false });
      } }, ["حفظ"])]),
    ]);
    if (s.note || s.watch_deadline_override || s.hw_deadline_override) det.open = true;
    card.appendChild(det);
    // Per-group Telegram notifications. Owner + owner's assistants only: the server refuses
    // admin_fu2_notify_settings_* for teachers and teacher-appointed assistants (not in P4_ACTIONS), and messages go to the owner's chat.
    var notifyRole = STATE.role !== "teacher" && STATE.role !== "sassistant";
    if (notifyRole && (Followup.v2On() || g.notify)) {
      var nf = g.notify || { enabled: true, hour: 16, snooze_until: "" }, sz = nf.snooze_until && STATE.data.today && nf.snooze_until > STATE.data.today;
      var hourTxt = fmtTime12(String(+nf.hour || 16).padStart(2, "0") + ":00", "ar") + " " + tzLabel();
      card.appendChild(el("button", { class: "fu-btn", id: "fu-notify-open", type: "button", style: "margin-top:10px", onclick: function () { Followup.openNotify(g); } },
        ["🔔 الإشعارات · " + (nf.enabled === false ? "متوقفة" : (sz ? "موقوفة مؤقتًا" : hourTxt))]));
    }
    return card;
  }
})(window.FollowupPage = window.FollowupPage || {});
