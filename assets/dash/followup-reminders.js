/* Follow-up page: group reminders, message templates and the help sheet. */
(function (Followup) {
  "use strict";

  var T = Followup.T, STATE = Followup.STATE, el = Followup.el, clone = Followup.clone,
      fmtTime12 = Followup.fmtTime12, tzLabel = Followup.tzLabel, nowD = Followup.nowD, dlState = Followup.dlState,
      composeMsg = Followup.composeMsg, errText = Followup.errText, stageOp = Followup.stageOp,
      toast = Followup.toast, closeSheet = Followup.closeSheet, openSheet = Followup.openSheet, copy = Followup.copy,
      currentGroup = Followup.currentGroup, hwOf = Followup.hwOf, missingNames = Followup.missingNames;

  Followup.openReminder = openReminder; Followup.openTemplates = openTemplates; Followup.openHelp = openHelp;

  // remind_watch: the watch part of the group reminder. Built from the same placeholders as template 4; when the
  // owner's own group_reminder already uses {watch_list}, that template is used instead.
  var WATCH_REMINDER = ["السلام عليكم 👋", "", "📣 *تذكير مهم*", "", "من فضلكم نشاهد الحصة على المنصة 🎬", "", "{watch_list}", "", "{parents_contacted_line}", "",
    "⏰ *{deadline_when} آخر معاد* للمشاهدة بإذن الله، وبعدها هيتم التواصل مع أولياء الأمور 🙏"].join("\n");
  function watchReminderText(g, V) {
    var t = T(), own = (STATE.data.templates || {}).group_reminder;
    var tpl = own && own.indexOf("{watch_list}") >= 0 ? own : WATCH_REMINDER;
    var dls = Object.assign({}, V.dl.raw || {}); dls.hw = (V.dl.raw || {}).watch;   // {deadline_when} = the watch deadline here
    if (t.setLessonTitles) t.setLessonTitles(Followup.TITLES);
    var c = t.buildContext({ student: {}, group: g, lesson: g.settings.current_lesson, kind: "group_reminder", facts: null, deadlines: dls, now: nowD(), lessons: STATE.data.lessons });
    var r = t.render(tpl, c);
    return { text: (r && r.text) || "", missing: (r && r.missing) || [] };
  }
  function openReminder(g, V, opts) {
    opts = opts || {};
    var res, err = null, rv = hwOf(g.settings), watch = !!opts.watch;
    try {
      if (watch && T().buildContext && T().render) res = watchReminderText(g, V);
      else {
        var ctx = { student: {}, group: g, lesson: rv[0] || g.settings.current_lesson, verdicts: null, facts: null, deadlines: V.dl.raw, now: nowD(), lessons: STATE.data && STATE.data.lessons };
        res = composeMsg(null, "group_reminder", ctx);
      }
    } catch (e) { console.error(e); err = e; res = { text: "", missing: [] }; }
    var st = dlState(watch ? V.dl.watch : V.dl.hw), stTxt = { upcoming: "قبل الميعاد", today: "النهارده", overdue: "انتهى", none: "بدون ميعاد" }[st];
    var names = watch ? V.rows.filter(function (r) { return r.tags.unwatched; }).map(function (r) { return r.st.name; }) : missingNames(V);
    openSheet(function (sheet) {
      sheet.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, [(watch ? "تذكير المشاهدة · " : "تذكير الجروب · ") + g.group]), el("span", { class: "fu-chip " + (st === "overdue" ? "red" : st === "today" ? "amber" : "green"), id: "fu-reminder-state" }, [stTxt])]));
      if (err) sheet.appendChild(el("div", { class: "fu-warnbox", role: "alert" }, ["تعذّر تجهيز الرسالة: " + err.message]));
      if (res.missing.length) sheet.appendChild(el("div", { class: "fu-warnbox" }, ["متغيرات غير معروفة في القالب: " + res.missing.join(" ")]));
      var bubble = el("div", { class: "fu-bubble", translate: "no", id: "fu-preview", dir: "auto" });
      try { bubble.innerHTML = T().formatPreview(res.text); } catch (e) { bubble.textContent = res.text; }
      sheet.appendChild(bubble);
      sheet.appendChild(el("div", { class: "fu-dim", style: "margin-bottom:12px" }, ["الجروبات مفيهاش رابط مباشر — اضغط «نسخ» والصق الرسالة في جروب واتساب."]));
      sheet.appendChild(el("div", { class: "fu-stack" }, [
        el("button", { class: "fu-btn primary", id: "fu-copy", type: "button", onclick: function () { copy(res.text); } }, ["📋 نسخ الرسالة"]),
        el("button", { class: "fu-btn", id: "fu-copy-names2", type: "button", onclick: function () { if (names.length) copy(names.join("\n")); else toast(watch ? "كله شاف الحصة 🎉" : "كله سلّم الواجب 🎉"); } }, [(watch ? "📋 نسخ أسماء اللي لسه ما شافوش (" : "📋 نسخ أسماء اللي لسه ما سلّموش (") + names.length + ")"]),
        opts.ev && Followup.DONE_KIND[opts.ev.key] ? el("button", { class: "fu-btn", id: "fu-reminder-sent", type: "button", onclick: function () { closeSheet(); Followup.markDone(g, opts.ev); } }, ["✔ تم إرسال التذكير"]) : null,
        el("button", { class: "fu-btn", id: "fu-close", type: "button", onclick: closeSheet }, ["إغلاق"]),
      ]));
    }, { label: "تذكير الجروب" });
  }
  function openTemplates() {
    var g = currentGroup(), V = STATE.view, sample = {};
    try {
      var r = V && V.rows[0];
      if (r && g) sample = T().buildContext({ student: r.st, group: g, lesson: g.settings.current_lesson, verdict: (r.sm.verdicts || {}).session || null, facts: (STATE.data.facts[r.st.key] || {})[g.settings.current_lesson] || null, deadlines: V.dl.raw, now: nowD() });
    } catch (e) { sample = {}; }
    openSheet(function (sheet) {
      sheet.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["قوالب الرسائل"]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
      var host = el("div", { id: "fu-editor", style: "margin-top:12px" });
      sheet.appendChild(host);
      if (!T().mountEditor) { host.appendChild(el("div", { class: "fu-err" }, ["محرر القوالب غير متاح (followup-templates.js)."])); return; }
      T().mountEditor(host, { templates: clone(STATE.data.templates || {}), defaults: T().DEFAULTS, sample: sample,
        onSave: function (changes) {
          var prevT = window.Draft.get("tpl");
          var merged = Object.assign({}, prevT ? prevT.payload.templates : {}, changes);
          STATE.data.templates = STATE.data.templates || {};
          Object.keys(changes).forEach(function (k) { var v = changes[k]; if (v) STATE.data.templates[k] = v; else delete STATE.data.templates[k]; });
          stageOp({ id: "tpl", label: "Message templates", action: "admin_followup_save_templates", payload: { templates: merged },
            onSaved: function (res) { STATE.data.templates = res.templates || {}; toast("تم حفظ القوالب ✓"); },
            onFailed: function (res) { toast(errText(new Error((res && res.error) || "")), { err: true }); } });
          return Promise.resolve({ ok: true, staged: true, templates: clone(STATE.data.templates) });
        } });
    }, { full: true, label: "قوالب الرسائل" });
  }
  // "How does the page know what is required?" — mirrors the server rule (Code.gs handleAdminFollowupOverview / _p2fuSummaryFor).
  function requiredGuide() {
    var box = el("section", { class: "fu-sec fu-reqguide", id: "fu-help-required" });
    box.appendChild(el("h3", { style: "margin:0 0 8px" }, ["🧭 إزاي الصفحة بتحدد إيه المطلوب والناقص؟"]));
    box.appendChild(el("ol", { class: "fu-reqlist" }, [
      ["الدروس المتوقعة", "لكل جروب الطالب فيه، الصفحة بتاخد قايمة «واجب» وقايمة «كويز» (ولو لسه ما اتفصلوش بتاخد «المراجعة» للاتنين). وأي درس ليه ميعاد مخصص بيتحسب كمان."],
      ["مطلوب ولا اختياري؟", "مفتاحي «الواجب مطلوب» و«الكويز مطلوب» تحت كل درس. الدرس اللي ملوش إعداد محفوظ يعتبر الاتنين مطلوبين."],
      ["الميعاد", "لو الدرس ليه ميعاد مخصص بيتحسب هو. غير كده بيتحسب ميعاد واجب الجروب (من يوم وساعة الحصة وعدد أيام التسليم)."],
      ["اتسلّم ولا لأ؟", "الصفحة بتدوّر في تسليمات الواجب ونتايج الكويز على نفس رقم الطالب + نفس المادة + نفس الدرس (آخر جزء في مسار الدرس). أي تسجيل مطابق = اتسلّم. لو فيه أكتر من واحد بنعتمد آخر نتيجة."],
      ["الناقص", "ناقص = مطلوب + ما اتسلّمش + الميعاد عدّى. قبل الميعاد بيظهر «لسه بدري» ومش بيتحسب."],
    ].map(function (x) { return el("li", {}, [el("b", {}, [x[0]]), el("span", {}, [" — " + x[1]])]); })));
    box.appendChild(el("div", { class: "fu-hint", id: "fu-help-example" }, [
      el("b", {}, ["مثال: "]),
      "جروب «Sat 6pm» واجبه Ch 2 · L1، وميعاد التسليم الأحد. سارة سلّمت يوم الخميس فتظهر ✓ تم. عمر ما سلّمش: قبل الأحد يظهر «لسه بدري»، وبعد الأحد يظهر ✕ لم يُسلَّم ويتحسب «واجب ناقص». لو الدرس ده مفتاح «الواجب مطلوب» عليه مقفول، عمر مش هيتحسب عليه أصلًا.",
    ]));
    box.appendChild(el("div", { class: "fu-dim", style: "margin-top:8px" }, [
      "لو طالب بيقول إنه سلّم وبرضه ظاهر ناقص: ده معناه إن مفيش تسجيل مطابق وصل للسيرفر (مثلًا التسليم ما اكتملش، أو الدرس متسجّل بمفتاح مختلف). اطلب منه يفتح صفحة الدرس تاني من نفس الجهاز، وراجع تبويب التسليمات في الشيت.",
    ]));
    return box;
  }
  function openHelp(focus) {
    var steps = [
      ["اختار السنة", "من الشريط اللي فوق: الكل، أو سنة من السنين اللي ليها دروس. الاختيار بيفلتر الجروبات والطلاب وقوائم الدروس في الصفحة كلها، وبيتفكر لحد ما تغيّره."],
      ["اختار الجروب", "من التبويبات تحت العنوان. الرقم جنب الاسم = عدد الطلاب الظاهرين في السنة المختارة."],
      ["حدد الدروس", "«الحصة الحالية» = حضور ومشاهدة. «واجب وكويز» = الحصة السابقة. أسماء الدروس بتظهر بالفصل والدرس (مثلًا Ch 2 · L1). حرّكهم لقدّام بعد كل حصة."],
      ["سجّل الحضور", "افتح الطالب واختار أونلاين أو سنتر، أو استخدم «الكل سنتر / الكل أونلاين» (بيطبّق على الطلاب الظاهرين بس)."],
      ["ابعت لولي الأمر", "الأزرار تحت كل طالب بتجهّز رسالة جاهزة. راجعها وعدّل لو عايز، وبعدين «فتح واتساب» — الإرسال دايمًا بإيدك."],
      ["عدّل القوالب", "زرار ✏️ فوق بيفتح محرر قوالب الرسائل."],
    ];
    openSheet(function (sheet) {
      sheet.appendChild(el("h2", {}, ["دليل الاستخدام"]));
      var rg = requiredGuide();
      if (focus === "required") { sheet.appendChild(rg); sheet.appendChild(el("h3", { style: "margin:16px 0 8px" }, ["خطوات الاستخدام"])); }
      sheet.appendChild(el("ol", { class: "fu-help fu-guide" }, steps.map(function (x) {
        return el("li", {}, [el("b", {}, [x[0]]), el("span", {}, [" — " + x[1]])]);
      })));
      sheet.appendChild(el("h3", { style: "margin:16px 0 8px" }, ["قواعد الرسائل"]));
      sheet.appendChild(el("ol", { class: "fu-help" }, [
        "الإرسال يدوي بس — مفيش بوتات ولا أتمتة غير رسمية لواتساب (خطر حظر الحساب).",
        "ما تبعتش عشرات الرسائل في دقايق — وزّعها.",
        "تجنّب الإرسال متأخر بالليل (بعد " + fmtTime12("22:00", "ar") + " بتوقيت " + tzLabel() + ").",
        "رسالة الجروب الأول، ورسالة ولي الأمر بعد الميعاد بس.",
        "بيانات الطلاب وأولياء الأمور تفضل ورا تسجيل دخول الأدمن، ومتتحطش في الريبو.",
      ].map(function (t) { return el("li", {}, [t]); })));
      if (focus !== "required") sheet.appendChild(rg);
      sheet.appendChild(el("button", { class: "fu-btn", id: "fu-close", type: "button", onclick: closeSheet }, ["تمام"]));
    }, { label: "دليل الاستخدام", full: true });
  }
})(window.FollowupPage = window.FollowupPage || {});
