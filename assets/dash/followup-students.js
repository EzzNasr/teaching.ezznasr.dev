/* Follow-up page: the student list and each student's row. */
(function (Followup) {
  "use strict";

  var MOCK = Followup.MOCK, L = Followup.L, STATE = Followup.STATE, el = Followup.el, $ = Followup.$,
      clear = Followup.clear, lessonNo = Followup.lessonNo, lessonChip = Followup.lessonChip,
      yearOfStudent = Followup.yearOfStudent, yearLabel = Followup.yearLabel, dmOf = Followup.dmOf,
      reqOn = Followup.reqOn, watchPct = Followup.watchPct, lessonInfo = Followup.lessonInfo, flag = Followup.flag,
      KIND_LABEL = Followup.KIND_LABEL, logOf = Followup.logOf, CONTACT_FILTERS = Followup.CONTACT_FILTERS,
      ratio = Followup.ratio, setAttendance = Followup.setAttendance, writeHash = Followup.writeHash,
      hwOf = Followup.hwOf, quizOf = Followup.quizOf, allOf = Followup.allOf;

  Followup.listHead = listHead; Followup.setContact = setContact; Followup.renderRows = renderRows;

  // ---- rendering: student list -----------------------------------------------------------------
  var FILTERS = [["all", "الكل"], ["late", "متأخرين"], ["noparent", "بدون رقم ولي أمر"], ["unmarked", "غير محدد الحضور"]];
  function listHead(V) {
    var f = document.createDocumentFragment();
    f.appendChild(el("div", { class: "fu-listhead" }, [el("h2", { id: "fu-count" }, ["الطلاب · " + V.rows.length])]));
    if (STATE.focus) f.appendChild(el("button", { class: "fu-chip amber fu-focus", id: "fu-focus", type: "button", onclick: function () { STATE.focus = null; Followup.refreshPage(); } }, ["🎯 " + STATE.focus.label + " · ✕ اعرض الكل"]));
    var inp = el("input", { type: "search", id: "fu-q", placeholder: "🔍 ابحث بالاسم…", value: STATE.q, "aria-label": "بحث بالاسم أو الرقم", autocomplete: "off" });
    inp.addEventListener("input", function () { STATE.q = inp.value; renderRows(V); });
    f.appendChild(el("div", { class: "fu-search" }, [inp]));
    var chips = el("div", { class: "fu-filters", role: "group", "aria-label": "فلتر" });
    FILTERS.concat(flag("FF_PARENT_LOG") ? [["notnotified", "لم يُبلَّغ بعد"]] : []).forEach(function (x) {
      chips.appendChild(el("button", { class: "fu-chip", type: "button", "data-filter": x[0], "aria-pressed": String(STATE.filter === x[0]), onclick: function () { STATE.filter = x[0]; STATE.open = null; Followup.refreshPage(); } }, [x[1]]));
    });
    f.appendChild(chips);
    if (flag("FF_PARENT_LOG") && L().contactSummary) {
      var cc = V.cc, cchips = el("div", { class: "fu-filters fu-cfilters", role: "group", "aria-label": "التواصل مع ولي الأمر" });
      CONTACT_FILTERS.forEach(function (x) {
        var n = x[0] === "pending" ? cc.pending : (x[0] === "contacted" ? cc.contacted : null);
        cchips.appendChild(el("button", { class: "fu-chip", type: "button", "data-cfilter": x[0], "aria-pressed": String(STATE.contact === x[0]), onclick: function () { setContact(x[0]); } }, [x[1] + (n === null ? "" : " · " + n)]));
      });
      cchips.appendChild(el("button", { class: "fu-chip", type: "button", "data-sort": "nc", "aria-pressed": String(STATE.sort === "nc"), title: "اللي لسه ما اتكلمش معاهم الأول، وبعدين الأكتر مشاكل", onclick: function () { STATE.sort = STATE.sort === "nc" ? "default" : "nc"; writeHash(); Followup.refreshPage(); } }, ["↕ غير المتواصَل أولًا"]));
      f.appendChild(cchips);
    }
    return f;
  }
  function setContact(v) {
    STATE.contact = v; STATE.open = null;
    if (v === "pending") STATE.sort = "nc";      // sort "not contacted first" is the default while that filter is on
    writeHash(); Followup.refreshPage();
  }
  function passFilter(r) {
    var f = STATE.filter;
    if (STATE.focus && !STATE.focus.keys[r.st.key]) return false;
    if (f !== "all" && !r.tags[f]) return false;
    if (STATE.contact !== "all" && r.contact.state !== STATE.contact) return false;
    var q = (STATE.q || "").trim().toLowerCase();
    if (!q) return true;
    return r.st.name.toLowerCase().indexOf(q) >= 0 || String(r.st.phone).indexOf(q.replace(/\D/g, "") || "\u0000") >= 0;
  }
  function microChips(r, g) {
    var chips = el("div", { class: "fu-chips chips" });
    (r.sm.microChips || []).forEach(function (c) {
      if (g && (c.key === "watch" || c.key === "homework" || c.key === "quiz" || c.key === "attendance") && !reqOn(g, c.key)) return;   // disabled requirement
      chips.appendChild(el("span", { class: "fu-chip t-" + (c.tone || "grey"), "data-chip": c.key }, [c.label]));
    });
    if (STATE.year === "all") { var yk = yearOfStudent(r.st); if (yk) chips.insertBefore(el("span", { class: "fu-chip fu-year-chip", "data-chip": "year" }, [/^\d/.test(yk) ? "S" + yk : /^p/.test(yk) ? yk.toUpperCase() : yearLabel(yk)]), chips.firstChild); }
    if (flag("FF_PARENT_LOG") && logOf(r.st.key)[0]) chips.appendChild(el("span", { class: "fu-chip green", "data-chip": "notified", title: "آخر تواصل مع ولي الأمر" + (r.contact.sum.contacted_month ? "" : " (مش الشهر ده)") }, [(r.contact.state === "contacted" ? "✅ تم التواصل · " : "📨 ") + dmOf(r.contact.sum.last_sent_at || logOf(r.st.key)[0].sent_at)]));
    if (r.contact.state === "pending") chips.appendChild(el("span", { class: "fu-chip amber", "data-chip": "contact-pending", title: "فيه مشكلة مستحقة ولسه ما اتسجّلش تواصل عنها" }, ["⭕ لم يتم التواصل"]));
    var hasParentChip = (r.sm.microChips || []).some(function (c) { return /parent|phone/i.test(c.key || ""); });
    if (!hasParentChip && r.ck.level === "missing") chips.appendChild(el("span", { class: "fu-chip red", "data-chip": "parent" }, ["⚠️ لا رقم ولي أمر"]));
    else if (!hasParentChip && r.ck.level === "warn") chips.appendChild(el("span", { class: "fu-chip amber", "data-chip": "parent" }, ["⚠️ راجع رقم ولي الأمر"]));
    return chips;
  }
  function msgButton(r, g, a, V, primary) {
    var cls = "fu-btn" + (a.reason ? " has-reason" : "") + (primary ? " wa" : "") + (a.warn && !primary ? " warn" : "") + (!a.due && !a.disabled ? " muted" : "");
    var kids = [a.label];
    if (a.reason) kids.push(el("small", {}, [a.reason]));
    var b = el("button", { class: cls, type: "button", "data-kind": a.kind, disabled: a.disabled ? "" : null, "aria-disabled": a.disabled ? "true" : null, onclick: function () { if (!a.disabled) Followup.openMessage(r, g, a, V); } }, kids);
    return b;
  }
  function infoBtn() { return el("button", { class: "fu-ibtn fu-info", type: "button", "data-info": "required", "aria-label": "إزاي بنحدد إن ده ناقص؟", title: "إزاي بنحدد إن ده ناقص؟", onclick: function (e) { e.stopPropagation(); Followup.openHelp("required"); } }, ["ℹ️"]); }
  function studentBody(r, g, V) {
    var d = STATE.data, s = g.settings, cur = s.current_lesson, st = r.st, facts = d.facts[st.key] || {};
    var body = el("div", { class: "fu-stu-body", id: "fu-body-" + st.key });
    // section A
    if (cur) {
      var f = facts[cur] || {}, info = lessonInfo(cur) || {};
      var A = el("div", { class: "fu-sec", "data-sec": "current" });
      A.appendChild(el("h4", {}, [el("span", {}, ["🎬 الحصة الحالية"]), lessonNo(cur) ? el("span", { class: "fu-dim" }, [lessonNo(cur)]) : null]));
      A.appendChild(el("div", { style: "margin-bottom:10px" }, [lessonChip(cur)]));
      var seg = el("div", { class: "fu-seg", role: "radiogroup", "aria-label": "الحضور" });
      [["online", "أونلاين"], ["center", "سنتر"]].forEach(function (x) {
        seg.appendChild(el("button", { type: "button", role: "radio", "aria-checked": String(f.attendance === x[0]), "data-att": x[0], onclick: function () {
          if (f.attendance === x[0]) return; setAttendance(g, [{ phone: st.phone, mode: x[0] }]);
        } }, [x[1]]));
      });
      A.appendChild(seg);
      var wpct = watchPct(g), watchOn = reqOn(g, "watch");
      if (!f.attendance) { if (reqOn(g, "attendance")) A.appendChild(el("div", { class: "fu-hint", style: "background:var(--fu-warn-bg);color:var(--fu-warn)" }, ["⚠️ الحضور غير محدد"])); }
      else if (!watchOn) { /* watching is not a requirement for this group */ }
      else {
        var wd = f.attendance === "center" ? null : ((f.watch_pct || 0) >= wpct);
        A.appendChild(el("div", { class: "fu-chips", style: "margin-top:10px", "data-att-state": f.attendance === "center" ? "center" : (wd ? "watched" : "must") }, [
          f.attendance === "center" ? el("span", { class: "fu-chip green" }, ["🏫 حضر في السنتر"]) : (wd ? el("span", { class: "fu-chip green" }, ["✅ شاهد أونلاين"]) : el("span", { class: "fu-chip amber" }, ["💻 لازم يشاهد أونلاين"]))]));
      }
      if (f.attendance === "center") A.appendChild(el("div", { class: "fu-chips", style: "margin-top:10px" }, [el("span", { class: "fu-chip green" }, ["🔓 الفيديو والكويز مفتوحين مجانًا"])]));
      var watch = el("div", { style: "margin-top:12px", "data-watch": "" });
      var pct = f.watch_pct;
      if (!watchOn) watch.appendChild(el("div", { class: "fu-dim", "data-req-off": "watch" }, ["المشاهدة مش مطلوبة للجروب ده"]));
      else if (f.attendance === "center") watch.appendChild(el("div", { class: "fu-dim" }, ["المشاهدة اختيارية" + (pct !== null && pct !== undefined ? " — اتشاف منها " + pct + "%" : "")]));
      else if (f.can_watch === false) watch.appendChild(el("div", { class: "fu-chips" }, [el("span", { class: "fu-chip red" }, ["🔒 الفيديو مقفول"])]));
      else if (pct === null || pct === undefined) watch.appendChild(el("div", { class: "fu-dim" }, ["لا توجد بيانات"]));
      else {
        watch.appendChild(el("div", { class: "fu-row fu-between" }, [el("span", { class: "fu-label" }, ["مشاهدة الحصة: " + pct + "%"]), el("span", { class: "fu-dim" }, ["المطلوب " + wpct + "%"])]));
        watch.appendChild(el("div", { class: "fu-bar", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100 }, [el("i", { style: "width:" + Math.min(100, pct) + "%" }), el("u", { style: "inset-inline-start:" + wpct + "%" })]));
      }
      A.appendChild(watch);
      if (info.has_video === false) A.appendChild(el("div", { class: "fu-dim" }, ["الحصة دي ملهاش فيديو"]));
      body.appendChild(A);
    }
    // section B (one sub-block per review lesson)
    allOf(s).forEach(function (path) {
      var inHw = hwOf(s).indexOf(path) >= 0 && reqOn(g, "homework"), inQz = quizOf(s).indexOf(path) >= 0 && reqOn(g, "quiz");
      if (!inHw && !inQz) return;   // both requirements of this lesson are switched off for the group
      var f = facts[path] || {}, info = lessonInfo(path) || {}, B = el("div", { class: "fu-sec", "data-sec": "review" });
      B.appendChild(el("h4", {}, [el("span", {}, [inHw && inQz ? "📝 واجب وكويز" : (inHw ? "📝 الواجب" : "❓ الكويز")]), lessonNo(path) ? el("span", { class: "fu-dim" }, [lessonNo(path)]) : null]));
      B.appendChild(el("div", { style: "margin-bottom:8px" }, [lessonChip(path)]));
      if (inHw && info.has_assignment !== false) {
        var ok = f.homework && f.homework.submitted;
        B.appendChild(el("div", { class: "fu-kv" }, [el("span", {}, ["الواجب"]), el("span", { class: "fu-chip " + (ok ? "green" : "red"), "data-hw": ok ? "done" : "missing" }, [ok ? "✓ تم" : "✕ لم يُسلَّم"]), ok ? null : infoBtn()]));
      }
      if (inQz && info.has_quiz !== false) {
        var q = f.quiz || {};
        if (q.taken) B.appendChild(el("div", { class: "fu-kv" }, [el("span", {}, ["الكويز"]), el("span", { class: "fu-chip " + (ratio(q) >= d.settings.praise_quiz_pct ? "green" : "grey"), "data-quiz": "taken" }, ["❓ " + q.score + " / " + q.total])]));
        else B.appendChild(el("div", { class: "fu-absent", "data-quiz": "absent", role: "status" }, ["⚠️ غائب عن الكويز – تعويض ", infoBtn()]));
      }
      body.appendChild(B);
    });
    // parent phone
    var ck = r.ck, ph = el("div", { class: "fu-phone" }, [el("span", {}, ["ولي الأمر"]), ck.level === "missing" ? el("span", {}, ["—"]) : el("bdi", {}, [st.parent_phone || ""]), ck.level === "ok" ? el("span", { class: "fu-chip green" }, ["✓"]) : null]);
    body.appendChild(ph);
    if (ck.level !== "ok") body.appendChild(el("div", { class: "fu-warnbox", id: "fu-phonewarn", role: "alert" }, ["⚠️ " + (ck.level === "missing" ? "لا يوجد رقم ولي أمر — أزرار الرسائل متوقفة. " : "راجع الرقم قبل الإرسال. ") + (ck.reason || "")]));
    // message buttons
    var ac = r.ac, btns = el("div", { class: "fu-btns", "data-buttons": "" });
    if (ac.primary) btns.appendChild(msgButton(r, g, ac.primary, V, true));
    if (ac.singles.length) {
      var row = el("div", { class: "fu-btns two" }); ac.singles.forEach(function (a) { row.appendChild(msgButton(r, g, a, V, false)); }); btns.appendChild(row);
    }
    if (ac.pos.length) {
      var prow = el("div", { class: "fu-btns two" }); ac.pos.forEach(function (a) { prow.appendChild(msgButton(r, g, a, V, false)); }); btns.appendChild(prow);
    }
    if (btns.childNodes.length) body.appendChild(btns);
    if (flag("FF_PARENT_LOG")) {
      var lg = logOf(st.key).slice(0, 3);
      if (lg.length) body.appendChild(el("div", { class: "fu-chips", "data-log": "" }, lg.map(function (n) { return el("span", { class: "fu-chip grey" }, ["📨 " + (KIND_LABEL[n.kind] || n.kind) + " · " + dmOf(n.sent_at) + (n.note ? " — " + n.note : "")]); })));
    }
    body.appendChild(el("a", { class: "fu-btn", id: "fu-summary-link-" + st.key, href: "student-summary.html?student=" + st.key + (MOCK ? "&mock=1" : "") }, ["📊 ملخص الطالب"]));
    return body;
  }
  function renderRows(V) {
    var host = clear($("fu-rows")), shown = V.rows.filter(passFilter);
    if (STATE.sort === "nc" && L().contactSort) {
      var byKey = {}; shown.forEach(function (r) { byKey[r.st.key] = r; });
      shown = L().contactSort(shown.map(function (r) { return { id: r.st.key, state: r.contact.state, severity: r.contact.severity, name: r.st.name }; })).map(function (k) { return byKey[k]; });
    }
    if ($("fu-count")) $("fu-count").textContent = "الطلاب · " + shown.length + (shown.length !== V.rows.length ? " / " + V.rows.length : "");
    if (!shown.length) { host.appendChild(el("div", { class: "fu-empty" }, [V.rows.length ? "مفيش طلاب بالفلتر ده" : (STATE.year !== "all" ? "مفيش طلاب " + yearLabel(STATE.year) + " في الجروب ده" : "مفيش طلاب في الجروب ده")])); return; }
    shown.forEach(function (r) {
      var st = r.st, open = STATE.open === st.key;
      var head = el("button", { class: "fu-stu-head", type: "button", "aria-expanded": String(open), "aria-controls": "fu-body-" + st.key, onclick: function () { toggleStudent(st.key); } }, [
        el("span", { class: "fu-av", "aria-hidden": "true" }, [(st.name || "?").trim().charAt(0).toUpperCase()]),
        el("span", { class: "fu-stu-main" }, [el("div", { class: "fu-stu-name" }, [st.name]), microChips(r, V.g)]),
        el("span", { class: "fu-chev", "aria-hidden": "true" }, [open ? "⌃" : "⌄"]),
      ]);
      var card = el("div", { class: "fu-stu" + (open ? " open" : ""), id: "stu-" + st.key, "data-pk": st.key }, [head]);
      if (open) card.appendChild(studentBody(r, V.g, V));
      host.appendChild(card);
    });
  }
  function toggleStudent(pk) {
    STATE.open = STATE.open === pk ? null : pk; writeHash();
    renderRows(STATE.view);
    if (STATE.open) { var n = $("stu-" + pk); if (n && n.scrollIntoView) n.scrollIntoView({ block: "start", behavior: "smooth" }); }
  }
})(window.FollowupPage = window.FollowupPage || {});
