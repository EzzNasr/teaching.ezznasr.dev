/* Follow-up page: messages to parents, one by one and the monthly review. */
(function (Followup) {
  "use strict";

  var L = Followup.L, T = Followup.T, STATE = Followup.STATE, el = Followup.el, $ = Followup.$,
      clear = Followup.clear, pkOf = Followup.pkOf, cairo = Followup.cairo, dmOf = Followup.dmOf,
      nowD = Followup.nowD, parentCheck = Followup.parentCheck, composeMsg = Followup.composeMsg, api = Followup.api,
      errText = Followup.errText, toast = Followup.toast, closeSheet = Followup.closeSheet,
      openSheet = Followup.openSheet, copy = Followup.copy, flag = Followup.flag, logItems = Followup.logItems,
      logOf = Followup.logOf, loggedFor = Followup.loggedFor, CONTACT_FILTERS = Followup.CONTACT_FILTERS;

  Followup.openMessage = openMessage; Followup.monthLabelOf = monthLabelOf; Followup.monthlyText = monthlyText;
  Followup.monthContacted = monthContacted; Followup.openMonthly = openMonthly;

  // ---- messages --------------------------------------------------------------------------------
  function isLate() { var h = cairo(nowD()).h; return h >= 22 || h < 6; }
  function openMessage(r, g, a, V) {
    var st = r.st, ctx, res, err = null;
    try {
      ctx = { student: st, group: g, lesson: a.lesson, facts: (STATE.data.facts[st.key] || {})[a.lesson] || null, deadlines: V.dl.raw, now: nowD(), lessons: STATE.data.lessons };
      var sm = Object.assign({}, r.sm, { dueIssues: (a.issues || []).map(function (i) { return { kind: i.kind, lesson: i.lesson }; }) });
      res = composeMsg(sm, a.kind, ctx);
    } catch (e) { console.error(e); err = e; res = { text: "", missing: [] }; }
    var digits = r.ck.wa || (L().waDigits ? L().waDigits(st.parent_phone) : "");
    var title = a.kind === "combined" ? "رسالة مجمّعة" : a.label.replace(/^[^\s]+\s/, "");
    openSheet(function (sheet) {
      var link = el("a", { class: "fu-btn wa", id: "fu-wa-open", target: "_blank", rel: "noopener", href: "#" }, ["فتح واتساب ↗"]);
      var bubble = el("div", { class: "fu-bubble", translate: "no", id: "fu-preview", dir: "auto" });
      var ta = el("textarea", { class: "fu-field fu-msg-edit", id: "fu-msg-text", dir: "auto", "aria-label": "نص الرسالة" }); ta.value = res.text;
      function sync() {
        try { bubble.innerHTML = T().formatPreview(ta.value); } catch (e) { bubble.textContent = ta.value; }
        link.href = digits && T().waLink ? T().waLink(digits, ta.value) : "#";
      }
      ta.addEventListener("input", sync);
      sheet.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, [title + " · " + st.name]), el("span", { class: "fu-chip green", id: "fu-recipient" }, ["ولي الأمر ", el("bdi", { style: "direction:ltr" }, [st.parent_phone || ""])])]));
      if (r.ck.level === "warn") sheet.appendChild(el("div", { class: "fu-warnbox" }, ["⚠️ راجع رقم ولي الأمر قبل الإرسال. " + (r.ck.reason || "")]));
      if (err) sheet.appendChild(el("div", { class: "fu-warnbox", role: "alert" }, ["تعذّر تجهيز الرسالة: " + err.message]));
      if (res.missing.length) sheet.appendChild(el("div", { class: "fu-warnbox", id: "fu-missing" }, ["متغيرات غير معروفة في القالب: " + res.missing.join(" ")]));
      if (isLate()) sheet.appendChild(el("div", { class: "fu-hint", id: "fu-late" }, ["🌙 الوقت متأخر — يُفضّل الإرسال بكرة."]));
      sheet.appendChild(bubble);
      sheet.appendChild(el("label", {}, [el("span", { class: "fu-dim" }, ["✏️ تقدر تعدّل النص قبل الإرسال — التعديل للرسالة دي بس."]), ta]));
      sheet.appendChild(el("div", { class: "fu-dim", style: "margin:6px 0 12px" }, ["النجمة * = خط عريض في واتساب"]));
      sync();
      if (flag("FF_PARENT_LOG")) sheet.appendChild(logBox(st, a));
      sheet.appendChild(el("div", { class: "fu-stack" }, [link, el("div", { class: "fu-btns two" }, [
        el("button", { class: "fu-btn", id: "fu-copy", type: "button", onclick: function () { copy(ta.value); } }, ["📋 نسخ"]),
        el("button", { class: "fu-btn", id: "fu-close", type: "button", onclick: closeSheet }, ["إغلاق"]),
      ])]));
    }, { label: "الرسالة" });
  }
  // "I sent it" -> one ParentNotifications entry per item (a combined message logs each of its issues)
  function logBox(st, a) {
    var items = logItems(a), done = items.every(function (it) { return loggedFor(st.key, it); });
    var note = el("input", { class: "fu-field", id: "fu-log-note", placeholder: "ملاحظة (اختياري) — مثال: ردّت وقالت هتسلّم", dir: "auto", "aria-label": "ملاحظة التواصل" });
    var btn = el("button", { class: "fu-btn", id: "fu-log-send", type: "button" }, [done ? "✓ اتسجّل — تحديث الملاحظة" : "📨 سجّل إني بعتّ الرسالة"]);
    btn.addEventListener("click", function () {
      btn.disabled = true;
      var d = STATE.data; d.parent_log = d.parent_log || {};
      items.reduce(function (p, it) {
        return p.then(function () {
          return api({ action: "admin_log_parent_notification", student: st.phone, kind: it.kind, ref: it.ref, note: note.value }).then(function (res) {
            var arr = d.parent_log[st.key] = (d.parent_log[st.key] || []).filter(function (n) { return !(n.kind === it.kind && String(n.ref).toLowerCase() === String(it.ref).toLowerCase()); });
            var n = res.notification || {};
            arr.unshift({ kind: it.kind, ref: String(it.ref).toLowerCase(), sent_at: n.sent_at || (d.today + " 00:00:00"), note: note.value });
          });
        });
      }, Promise.resolve()).then(function () {
        btn.textContent = "✓ اتسجّل"; btn.disabled = false; toast("اتسجّل التواصل مع ولي الأمر ✓"); Followup.refreshPage();
      }, function (err) { btn.disabled = false; toast(errText(err), { err: true }); });
    });
    return el("div", { class: "fu-logbox" }, [el("span", { class: "fu-dim" }, ["بعد ما تبعت الرسالة في واتساب، سجّلها هنا عشان تعرف مين اتبلّغ."]), note, btn]);
  }

  // ---- monthly review (FF_MONTHLY): one message per student, batch per group, printable ------------
  function monthOptions() {
    var t = STATE.data.today, y = +t.slice(0, 4), m = +t.slice(5, 7), out = [];
    for (var i = 0; i < 6; i++) { out.push(y + "-" + String(m).padStart(2, "0")); m--; if (m < 1) { m = 12; y--; } }
    return out;
  }
  function monthLabelOf(m) { return T().monthLabel ? T().monthLabel(m) : m; }
  function monthlyText(rev, month) {
    try {
      var r = T().composeFull(rev.summary, "monthly_review", { month: month, templates: STATE.data.templates || {} });
      return { text: r.text, missing: r.missing || [] };
    } catch (e) { console.error(e); return { text: "", missing: [], error: e }; }
  }
  var MSTATUS = { pending: ["معلّق", "amber"], ready: ["جاهز", "green"], sent: ["اتبعت", "green"], closed: ["مقفول", "grey"] };
  // group: the group whose list of the month's lessons the snapshot uses (a student in two groups)
  function markMonth(rev, month, status, note, group) {
    var p = { action: "admin_monthly_review", op: "mark", month: month, student: rev.student.phone, status: status, note: note || "" };
    if (group) p.group = group;
    return api(p).then(function (res) {
      rev.review = Object.assign(rev.review || {}, res.review);
      if (status === "sent") {
        var d = STATE.data; d.parent_log = d.parent_log || {};
        var pk = pkOf(rev.student.phone);
        d.parent_log[pk] = (d.parent_log[pk] || []).filter(function (n) { return !(n.kind === "monthly" && n.ref === month); });
        d.parent_log[pk].unshift({ kind: "monthly", ref: month, sent_at: (res.review && res.review.sent_at) || (d.today + " 00:00:00"), note: note || "" });
        Followup.refreshPage();
      }
      return res;
    });
  }
  function printMonthly(reviews, month) {
    var host = el("div", { id: "fu-print", dir: "rtl" });
    reviews.forEach(function (r) {
      var m = monthlyText(r, month);
      host.appendChild(el("section", { class: "fu-print-page" }, [el("h1", {}, ["التقرير الشهري — " + monthLabelOf(month)]), el("h2", {}, [r.student.name]), el("div", { class: "fu-print-body", translate: "no", html: T().formatPreview(m.text) })]));
    });
    document.body.appendChild(host); document.body.classList.add("fu-printing");
    function cleanup() { host.remove(); document.body.classList.remove("fu-printing"); window.removeEventListener("afterprint", cleanup); }
    window.addEventListener("afterprint", cleanup);
    window.print();
  }
  // a student's monthly report counts as "contacted" when marked sent OR a monthly log entry exists for that month
  function monthContacted(r, month) {
    return (r.review || {}).status === "sent" || (L().monthlySent ? L().monthlySent(logOf(pkOf(r.student.phone)), month) : false);
  }
  function openMonthly(g, month0) {
    var month = month0 || STATE.data.today.slice(0, 7), data = null, mp = null, loading = true, err = "";
    var mf = STATE.contact === "pending" || STATE.contact === "contacted" ? STATE.contact : "all", msort = STATE.sort === "nc";   // same filter / sort as the page, adjustable here
    openSheet(function (sheet) {
      var body = el("div", { id: "fu-monthly-body" }); sheet.appendChild(body);
      function fetchIt() {
        loading = true; err = ""; paint();
        // the month's required lessons come with it; an older server (Unknown action) or a teacher without access -> mp = null
        var plans = api({ action: "admin_req_month_get", month: month }).then(function (r) { return r; }, function () { return null; });
        Promise.all([api({ action: "admin_monthly_review", month: month, group: g.group }), plans]).then(function (x) { data = x[0]; mp = x[1]; loading = false; paint(); }, function (e) { loading = false; err = errText(e); paint(); });
      }
      function paint() {
        clear(body);
        body.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["المراجعة الشهرية · " + g.group]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
        var sel = el("select", { class: "fu-field", id: "fu-month", "aria-label": "الشهر", style: "direction:rtl;font:inherit" }, monthOptions().map(function (m) { return el("option", { value: m }, [monthLabelOf(m)]); }));
        sel.value = month; sel.addEventListener("change", function () { month = sel.value; fetchIt(); });
        body.appendChild(el("label", { style: "display:block;margin-top:10px" }, [el("span", { class: "fu-label" }, ["الشهر"]), sel]));
        if (loading) { body.appendChild(el("div", { class: "fu-skel" })); return; }
        if (err) { body.appendChild(el("div", { class: "fu-err", id: "fu-monthly-error", role: "alert" }, [err])); return; }
        var revs = data.reviews || [], sentN = revs.filter(function (r) { return monthContacted(r, month); }).length;
        var logOn = flag("FF_PARENT_LOG"), shownRevs = revs;   // copy-all / print / mark-ready keep using the FULL list; the filter only changes what is listed
        body.appendChild(el("div", { class: "fu-hint" }, [data.closed ? "الشهر خلص — الأرقام نهائية." : "الشهر لسه شغال — الأرقام لحد النهارده (" + dmOf(data.range.to) + ")."]));
        body.appendChild(Followup.monthPlanCard(g, month, mp));
        // only with the new server (it answered admin_req_month_get): an older one ignores send_to, so a live phone would reach parents
        if (mp && window.FollowupMonth) body.appendChild(el("button", { class: "fu-btn wa", id: "fu-monthly-send", type: "button", style: "margin-top:12px", onclick: function () { Followup.openMonthSend(g, month, revs.map(function (r) { return Object.assign({ group: { group: g.group, key: g.key } }, r); })); } }, ["📱 ابعت التقارير من موبايل الواتساب"]));
        body.appendChild(el("div", { class: "fu-stack", style: "margin:12px 0" }, [
          el("button", { class: "fu-btn", id: "fu-monthly-copy-all", type: "button", onclick: function () {
            copy(revs.map(function (r) { return r.student.name + "\n" + monthlyText(r, month).text; }).join("\n\n———\n\n"));
          } }, ["📋 نسخ كل الرسائل"]),
          el("div", { class: "fu-btns two" }, [
            el("button", { class: "fu-btn", id: "fu-monthly-print", type: "button", onclick: function () { printMonthly(revs, month); } }, ["🖨️ طباعة"]),
            el("button", { class: "fu-btn", id: "fu-monthly-ready", type: "button", onclick: function () {
              var todo = revs.filter(function (r) { return (r.review || {}).status === "pending"; });
              todo.reduce(function (p, r) { return p.then(function () { return markMonth(r, month, "ready", "", g.group); }); }, Promise.resolve()).then(function () { paint(); toast("اتعلّم " + todo.length + " كجاهز ✓"); }, function (e) { toast(errText(e), { err: true }); });
            } }, ["✓ الكل جاهز"]),
          ]),
        ]));
        if (logOn) {
          body.appendChild(el("div", { class: "fu-contactline" + (sentN === revs.length ? " done" : ""), id: "fu-monthly-count" }, [el("b", {}, [sentN + " من " + revs.length]), el("span", {}, [" اتبعتلهم تقرير " + monthLabelOf(month)])]));
          var mchips = el("div", { class: "fu-filters fu-cfilters", role: "group", "aria-label": "فلتر التواصل" });
          CONTACT_FILTERS.forEach(function (x) {
            mchips.appendChild(el("button", { class: "fu-chip", type: "button", "data-mfilter": x[0], "aria-pressed": String(mf === x[0]), onclick: function () { mf = x[0]; if (x[0] === "pending") msort = true; paint(); } }, [x[1]]));
          });
          mchips.appendChild(el("button", { class: "fu-chip", type: "button", "data-msort": "nc", "aria-pressed": String(msort), onclick: function () { msort = !msort; paint(); } }, ["↕ غير المتواصَل أولًا"]));
          body.appendChild(mchips);
          shownRevs = revs.filter(function (r) { var c = monthContacted(r, month); return mf === "all" || (mf === "contacted" ? c : !c); });
          if (msort && L().contactSort) {
            var byK = {}; shownRevs.forEach(function (r) { byK[pkOf(r.student.phone)] = r; });
            shownRevs = L().contactSort(shownRevs.map(function (r) { var t0 = r.summary.totals || {}; return { id: pkOf(r.student.phone), state: monthContacted(r, month) ? "contacted" : "pending", severity: (t0.quiz_missed || 0) + (t0.homework_missed || 0), name: r.student.name }; })).map(function (k) { return byK[k]; });
          }
        }
        shownRevs.forEach(function (r) {
          var t = r.summary.totals || {}, st = MSTATUS[(r.review || {}).status] || MSTATUS.pending, ck = parentCheck({ phone: r.student.phone, parent_phone: r.student.parent_phone });
          body.appendChild(el("div", { class: "fu-sec fu-mrow", "data-review": pkOf(r.student.phone) }, [
            el("h4", {}, [el("span", {}, [r.student.name]), el("span", { class: "fu-chip " + st[1], "data-status": (r.review || {}).status || "pending" }, [st[0]])]),
            el("div", { class: "fu-chips" }, [
              el("span", { class: "fu-chip grey" }, ["📝 " + (t.quiz_avg_pct != null ? Math.round(t.quiz_avg_pct) + "%" : "—")]),
              (t.quiz_missed || t.homework_missed) ? el("span", { class: "fu-chip red" }, ["⚠️ ناقص " + ((t.quiz_missed || 0) + (t.homework_missed || 0))]) : el("span", { class: "fu-chip green" }, ["✓ مفيش ناقص"]),
              ck.level === "missing" ? el("span", { class: "fu-chip red" }, ["لا رقم ولي أمر"]) : null,
              logOn ? (monthContacted(r, month) ? el("span", { class: "fu-chip green", "data-contact": "sent" }, ["✅ تم التواصل"]) : el("span", { class: "fu-chip amber", "data-contact": "pending" }, ["⭕ لم يتم التواصل"])) : null,
            ]),
            el("div", { style: "margin-top:10px" }, [el("button", { class: "fu-btn wa", type: "button", "data-open-review": pkOf(r.student.phone), onclick: function () { openMonthlyMessage(g, r, month); } }, ["💬 معاينة وإرسال"])]),
          ]));
        });
        if (!shownRevs.length) body.appendChild(el("div", { class: "fu-empty" }, [revs.length ? "مفيش طلاب بالفلتر ده" : "مفيش طلاب في الجروب ده"]));
      }
      fetchIt();
    }, { full: true, label: "المراجعة الشهرية" });
  }
  function openMonthlyMessage(g, rev, month) {
    var m = monthlyText(rev, month), ck = parentCheck({ phone: rev.student.phone, parent_phone: rev.student.parent_phone });
    var digits = ck.wa || (L().waDigits ? L().waDigits(rev.student.parent_phone) : "");
    openSheet(function (sheet) {
      var link = el("a", { class: "fu-btn wa", id: "fu-wa-open", target: "_blank", rel: "noopener", href: "#" }, ["فتح واتساب ↗"]);
      var bubble = el("div", { class: "fu-bubble", translate: "no", id: "fu-preview", dir: "auto" });
      var ta = el("textarea", { class: "fu-field fu-msg-edit", id: "fu-msg-text", dir: "auto", "aria-label": "نص الرسالة" }); ta.value = m.text;
      function sync() {
        try { bubble.innerHTML = T().formatPreview(ta.value); } catch (e) { bubble.textContent = ta.value; }
        if (digits && ck.level !== "missing" && T().waLink) link.href = T().waLink(digits, ta.value); else { link.removeAttribute("href"); link.setAttribute("aria-disabled", "true"); }
      }
      ta.addEventListener("input", sync);
      var st = MSTATUS[(rev.review || {}).status] || MSTATUS.pending;
      sheet.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["تقرير " + monthLabelOf(month) + " · " + rev.student.name]), el("span", { class: "fu-chip " + st[1], id: "fu-month-status" }, [st[0]])]));
      if (ck.level === "missing") sheet.appendChild(el("div", { class: "fu-warnbox", id: "fu-phonewarn", role: "alert" }, ["⚠️ لا يوجد رقم ولي أمر — زر واتساب متوقف، تقدر تنسخ الرسالة."]));
      else if (ck.level === "warn") sheet.appendChild(el("div", { class: "fu-warnbox" }, ["⚠️ راجع رقم ولي الأمر قبل الإرسال. " + (ck.reason || "")]));
      if (m.missing.length) sheet.appendChild(el("div", { class: "fu-warnbox", id: "fu-missing" }, ["متغيرات غير معروفة في القالب: " + m.missing.join(" ")]));
      if (isLate()) sheet.appendChild(el("div", { class: "fu-hint", id: "fu-late" }, ["🌙 الوقت متأخر — يُفضّل الإرسال بكرة."]));
      sheet.appendChild(bubble);
      sheet.appendChild(el("label", {}, [el("span", { class: "fu-dim" }, ["✏️ تقدر تعدّل النص قبل الإرسال — التعديل للرسالة دي بس."]), ta]));
      sync();
      var chip = function () { var s2 = MSTATUS[(rev.review || {}).status] || MSTATUS.pending; var c = $("fu-month-status"); if (c) { c.textContent = s2[0]; c.className = "fu-chip " + s2[1]; } };
      sheet.appendChild(el("div", { class: "fu-stack", style: "margin-top:12px" }, [link,
        el("div", { class: "fu-btns two" }, [
          el("button", { class: "fu-btn", id: "fu-month-sent", type: "button", onclick: function () { markMonth(rev, month, "sent", "", g.group).then(function () { chip(); toast("اتسجّل إنها اتبعتت ✓"); }, function (e) { toast(errText(e), { err: true }); }); } }, ["✓ تم الإرسال"]),
          el("button", { class: "fu-btn", id: "fu-month-ready", type: "button", onclick: function () { markMonth(rev, month, "ready", "", g.group).then(function () { chip(); toast("اتعلّمت جاهزة ✓"); }, function (e) { toast(errText(e), { err: true }); }); } }, ["جاهزة"]),
        ]),
        el("div", { class: "fu-btns two" }, [
          el("button", { class: "fu-btn", id: "fu-copy", type: "button", onclick: function () { copy(ta.value); } }, ["📋 نسخ"]),
          el("button", { class: "fu-btn", id: "fu-month-back", type: "button", onclick: function () { openMonthly(g, month); } }, ["رجوع للقائمة"]),
        ]),
      ]));
    }, { label: "التقرير الشهري" });
  }
})(window.FollowupPage = window.FollowupPage || {});
