/* Follow-up page: assigning students to groups and the numbers at the top of a group. */
(function (Followup) {
  "use strict";

  var STATE = Followup.STATE, el = Followup.el, pkOf = Followup.pkOf, yearLabel = Followup.yearLabel,
      lessonYear = Followup.lessonYear, offYear = Followup.offYear, dmOf = Followup.dmOf, isAsst = Followup.isAsst,
      stageOp = Followup.stageOp, toast = Followup.toast, confirmDialog = Followup.confirmDialog,
      closeSheet = Followup.closeSheet, openSheet = Followup.openSheet, copy = Followup.copy,
      allGroups = Followup.allGroups, groupByKey = Followup.groupByKey, flag = Followup.flag,
      groupOptGroups = Followup.groupOptGroups, yearPass = Followup.yearPass,
      visibleMembers = Followup.visibleMembers, visibleGroups = Followup.visibleGroups,
      setAttendance = Followup.setAttendance, saveGroup = Followup.saveGroup, hwOf = Followup.hwOf,
      quizOf = Followup.quizOf, allOf = Followup.allOf;

  Followup.borrowCard = borrowCard; Followup.noGroupsCard = noGroupsCard;
  Followup.checkYearLessons = checkYearLessons; Followup.groupActions = groupActions;
  Followup.missingNames = missingNames; Followup.bannerAndTiles = bannerAndTiles;

  function borrowCard() {
    var sel = el("select", { class: "fu-field", id: "fu-borrow", "aria-label": "اعرض بحصص جروب", style: "direction:rtl;font:inherit" }, groupOptGroups(visibleGroups()));
    sel.value = (visibleGroups().filter(function (g) { return g.key === STATE.borrow; })[0] || visibleGroups()[0] || {}).key || "";
    sel.addEventListener("change", function () { STATE.borrow = sel.value; STATE.open = null; Followup.refreshPage(); });
    return el("section", { class: "fu-card" }, [el("label", {}, [el("span", { class: "fu-label" }, ["اعرض بحصص جروب ▾"]), sel]),
      el("div", { class: "fu-hint" }, ["الاختيار ده محلي ومش بيتحفظ — بيحدد بس الحصة الحالية وحصة الواجب والكويز المستخدمة في الحالات تحت."])]);
  }

  function noGroupsCard() {
    return el("section", { class: "fu-card", id: "fu-nogroups" }, [
      el("h3", {}, ["مفيش جروبات" + (STATE.year !== "all" ? " لـ " + yearLabel(STATE.year) : "") + " لسه"]),
      el("p", { class: "fu-dim", style: "margin:8px 0 12px" }, ["الطلاب اللي تحت لسه من غير جروب. اعمل جروب جديد أو ضمّهم لجروب موجود، وبعدها تظهر حصصهم ومتابعتهم."]),
      el("button", { class: "fu-btn primary", id: "fu-assign", type: "button", style: isAsst() ? "display:none" : "", onclick: openAssign }, ["➕ اعمل جروب وضيف الطلاب"]),
    ]);
  }
  function openAssign() {
    if (isAsst()) return;   // assistants cannot create groups
    var d = STATE.data, pool = (d.unclassified || []).filter(yearPass), groups = allGroups();
    openSheet(function (sheet) {
      sheet.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["تعيين طلاب لجروب"]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
      var sel = el("select", { class: "fu-field", id: "fu-assign-group", "aria-label": "الجروب", style: "direction:rtl;font:inherit" }, groupOptGroups(groups));
      sel.appendChild(el("option", { value: "__new" }, ["＋ جروب جديد…"]));
      var nm = el("input", { class: "fu-field", id: "fu-assign-name", placeholder: "اسم الجروب الجديد (مثال: Sun 4pm)", dir: "auto", "aria-label": "اسم الجروب الجديد" });
      function sync() { nm.hidden = sel.value !== "__new"; }
      sel.value = groups.length ? groups[0].key : "__new"; sync(); sel.addEventListener("change", sync);
      sheet.appendChild(el("label", {}, [el("span", { class: "fu-label" }, ["الجروب"]), sel]));
      sheet.appendChild(nm);
      sheet.appendChild(el("div", { class: "fu-label", style: "margin-top:14px" }, ["الطلاب (" + pool.length + ")"]));
      var list = el("div", { id: "fu-assign-list" });
      pool.forEach(function (m) {
        var c = el("input", { type: "checkbox", value: m.phone, checked: true });
        list.appendChild(el("label", { class: "fu-check" }, [c, el("span", {}, [m.name || m.phone])]));
      });
      if (!pool.length) list.appendChild(el("div", { class: "fu-empty" }, ["مفيش طلاب من غير جروب" + (STATE.year !== "all" ? " في " + yearLabel(STATE.year) : "")]));
      sheet.appendChild(list);
      var go = el("button", { class: "fu-btn primary", id: "fu-assign-go", type: "button", style: "margin-top:14px", onclick: function () {
        var phones = Array.prototype.filter.call(list.querySelectorAll("input:checked"), function () { return true; }).map(function (i) { return i.value; });
        var gname = sel.value === "__new" ? nm.value.trim() : (groupByKey(sel.value) || {}).group;
        if (!gname) { toast("اكتب اسم الجروب", { err: true }); return; }
        if (!phones.length) { toast("اختار طالب واحد على الأقل", { err: true }); return; }
        phones.forEach(function (ph) {
          var who = (STATE.data.students[pkOf(ph)] || {}).name || ph;
          stageOp({ id: "gadd:" + gname.toLowerCase() + ":" + pkOf(ph), label: "Add " + who + " to " + gname, action: "admin_group_add", payload: { group: gname, phone: ph },
            onSaved: function () { Followup.NEED_RELOAD = true; Followup.OPEN_AFTER_SAVE = gname; } });
        });
        closeSheet();
        toast("جاهز للحفظ: تعيين " + phones.length + " طالب لجروب " + gname + " — اضغط Save تحت");
      } }, ["تعيين"]);
      sheet.appendChild(go);
    }, { label: "تعيين طلاب لجروب" });
  }

  // switching the year with lessons of the OTHER year selected: ask once, then clear them (or keep them, the warning stays)
  function checkYearLessons() {
    if (!STATE.data || !lessonYear()) return;
    var bad = [];
    visibleGroups().forEach(function (g) {
      var s = g.settings, off = offYear;
      var cur = off(s.current_lesson), rv = allOf(s).filter(off);
      if (cur || rv.length) bad.push({ g: g, cur: cur, rv: rv });
    });
    if (!bad.length) return;
    confirmDialog("الجروبات دي فيها دروس من سنة تانية غير " + yearLabel(STATE.year) + ": " + bad.map(function (b) { return b.g.group; }).join("، ") + ". تمسح الدروس دي؟", "امسحها", { cancelLabel: "سيبها" }).then(function (ok) {
      if (!ok) return;
      bad.reduce(function (p, b) {
        return p.then(function () {
          var s = b.g.settings;
          var keep = function (arr) { return arr.filter(function (x) { return b.rv.indexOf(x) < 0; }); }, nh = keep(hwOf(s)), nq = keep(quizOf(s));
          return saveGroup(b.g, { current_lesson: b.cur ? "" : s.current_lesson, review_lessons: keep(s.review_lessons || []), hw_lessons: nh, quiz_lessons: nq }, { quiet: true });
        });
      }, Promise.resolve()).then(function () { return Followup.load(true); }).then(function () { toast("تم مسح الدروس من السنة التانية ✓"); });
    });
  }

  function groupActions(g, V) {
    var wrap = el("div", { class: "fu-stack", style: "margin-bottom:14px" });
    wrap.appendChild(el("button", { class: "fu-btn primary", id: "fu-reminder", type: "button", onclick: function () { Followup.openReminder(g, V); } }, ["📣 رسالة تذكير للجروب"]));
    wrap.appendChild(el("button", { class: "fu-btn", id: "fu-copy-names", type: "button", onclick: function () { copyMissingNames(V); } }, ["📋 نسخ أسماء اللي لسه ما سلّموش"]));
    var cur = g.settings.current_lesson;
    if (flag("FF_MONTHLY")) wrap.appendChild(el("button", { class: "fu-btn", id: "fu-monthly", type: "button", onclick: function () { Followup.openMonthly(g); } }, ["📅 المراجعة الشهرية"]));
    wrap.appendChild(el("div", { class: "fu-btns two" }, [
      el("button", { class: "fu-btn", id: "fu-all-center", type: "button", onclick: function () { bulk(g, "center"); } }, ["الكل سنتر"]),
      el("button", { class: "fu-btn", id: "fu-all-online", type: "button", onclick: function () { bulk(g, "online"); } }, ["الكل أونلاين"]),
    ]));
    if (!cur) wrap.lastChild.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
    return wrap;
  }
  function bulk(g, mode) {
    var vis = visibleMembers(g), n = vis.length;
    if (!n) { toast("مفيش طلاب ظاهرين في الجروب ده", { err: true }); return; }
    var wk = STATE.data.week, needWeek = mode === "center" && n > 1 && wk;
    confirmDialog("تسجيل " + n + " طالب" + (STATE.year !== "all" ? " (" + yearLabel(STATE.year) + " بس)" : "") + " كـ «" + (mode === "center" ? "سنتر" : "أونلاين") + "»؟" + (mode === "center" ? " هيتفتح الفيديو والكويز مجانًا للكل، وبينتهي يوم الجمعة." : ""), "تأكيد",
      needWeek ? { check: "أؤكد إن أسبوع " + dmOf(wk.start) + " ← " + dmOf(wk.end) + " (السبت–الجمعة) سنتر للـ " + n + " طالب" } : null).then(function (ok) {
      if (ok) setAttendance(g, vis.map(function (m) { return { phone: m.phone, mode: mode }; }), needWeek ? { week_confirm: wk.start } : {});
    });
  }
  function missingNames(V) {
    return V.rows.filter(function (r) { return r.tags.hwmissing; }).map(function (r) { return r.st.name; });
  }
  function copyMissingNames(V) {
    var names = missingNames(V);
    if (!names.length) { toast("كله سلّم الواجب 🎉"); return; }
    copy(names.join("\n"));
  }

  function bannerAndTiles(V) {
    var f = document.createDocumentFragment(), c = V.counts;
    if (c.unmarked > 0) f.appendChild(el("button", { class: "fu-banner", id: "fu-unmarked", type: "button", onclick: function () { STATE.filter = "unmarked"; STATE.open = null; Followup.refreshPage(); } }, ["⚠️ " + c.unmarked + " " + (c.unmarked === 1 ? "طالب" : "طلاب") + " لم يتم تحديد حضورهم"]));
    var t = el("div", { class: "fu-tiles" });
    [["unwatched", "لم يشاهدوا"], ["hwmissing", "واجب ناقص"], ["quizabsent", "غياب كويز"]].forEach(function (x) {
      t.appendChild(el("button", { class: "fu-tile" + (c[x[0]] ? "" : " zero"), type: "button", "data-tile": x[0], "aria-pressed": String(STATE.filter === x[0]), onclick: function () {
        STATE.filter = STATE.filter === x[0] ? "all" : x[0]; STATE.open = null; Followup.refreshPage();
      } }, [el("b", {}, [String(c[x[0]])]), el("span", {}, [x[1]])]));
    });
    f.appendChild(t);
    if (flag("FF_PARENT_LOG") && V.cc.total > 0) {
      f.appendChild(el("button", { class: "fu-contactline" + (V.cc.pending ? "" : " done"), id: "fu-contactline", type: "button", "aria-pressed": String(STATE.contact === "pending"), onclick: function () { Followup.setContact(STATE.contact === "pending" ? "all" : "pending"); } },
        [el("b", {}, [(V.cc.contacted) + " من " + V.cc.total]), el("span", {}, [" تم التواصل مع ولي الأمر" + (V.cc.pending ? " · اضغط تشوف اللي لسه" : " 🎉")])]));
    }
    f.appendChild(el("button", { class: "fu-infolink", id: "fu-info-required", type: "button", onclick: function () { Followup.openHelp("required"); } }, ["ℹ️ إزاي الصفحة بتحدد إيه الناقص؟"]));
    return f;
  }
})(window.FollowupPage = window.FollowupPage || {});
