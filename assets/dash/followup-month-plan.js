/* Follow-up page: the month's required lessons and the mass send. */
(function (Followup) {
  "use strict";

  var STATE = Followup.STATE, el = Followup.el, $ = Followup.$, clear = Followup.clear,
      titleCase = Followup.titleCase, lessonLabel = Followup.lessonLabel, lessonChip = Followup.lessonChip,
      parentCheck = Followup.parentCheck, api = Followup.api, errText = Followup.errText, toast = Followup.toast,
      confirmDialog = Followup.confirmDialog, closeSheet = Followup.closeSheet, openSheet = Followup.openSheet,
      monthLabelOf = Followup.monthLabelOf, monthlyText = Followup.monthlyText,
      monthContacted = Followup.monthContacted, openMonthly = Followup.openMonthly;

  Followup.monthPlanCard = monthPlanCard; Followup.openMonthSend = openMonthSend;

  // ---- the month's required lessons + the mass send -----------------------------------------------
  // Lists: Requirements.gs req_month_* (general list + one list per group that replaces it). Pure helpers: assets/followup-month.js.
  function FM() { return window.FollowupMonth; }
  function lessonMeta(p) { return (STATE.data.lessons || {})[p] || {}; }
  function allLessonRows() {
    var seen = {}, rows = [];
    (STATE.data.all_lessons || []).concat(Object.keys(STATE.data.lessons || {}).map(function (p) { return { path: p }; })).forEach(function (r) {
      var p = String((r && r.path) || "").toLowerCase(); if (p && !seen[p]) { seen[p] = 1; rows.push({ path: p }); }
    });
    return rows;
  }
  function folderLabel(f) {   // "programming/baccalaureate/grade-2-secondary" -> "Programming · Grade 2 Secondary"
    var parts = String(f || "").split("/"), last = parts[parts.length - 1] || "";
    return titleCase(((parts[0] || "") + (last && last !== parts[0] ? " · " + last : "")).replace(/-/g, " "));
  }
  // {source, lessons} for this group, from admin_req_month_get (same rule as the server: own list, else general, else none)
  function planFor(mp, g) {
    if (!mp) return null;
    var e = (mp.effective || {})[g.key];
    if (e) return e;
    if (mp.groups && mp.groups[g.key]) return { source: "group", lessons: mp.groups[g.key].lessons };
    if (mp.general) return { source: "general", lessons: mp.general.lessons };
    return { source: "none", lessons: [] };
  }
  function planCounts(lessons) {
    var h = 0, q = 0; (lessons || []).forEach(function (l) { if (l.homework) h++; if (l.quiz) q++; });
    return (lessons || []).length + " درس · " + h + " واجب · " + q + " كويز";
  }
  var PLAN_SRC = { group: ["👥 قائمة خاصة بالمجموعة", "amber"], general: ["🌐 ماشية على القائمة العامة", "green"], none: ["لسه ما اتحددش", "grey"] };
  function monthPlanCard(g, month, mp) {
    var sec = el("div", { class: "fu-sec fu-mplan", id: "fu-mplan", style: "margin-top:12px" });
    sec.appendChild(el("h4", {}, [el("span", {}, ["📚 المطلوب في " + monthLabelOf(month)])]));
    if (!mp) { sec.appendChild(el("div", { class: "fu-dim", id: "fu-mplan-off" }, ["اختيار دروس الشهر محتاج تحديث Apps Script (Requirements.gs) — لحد كده بنحسب دروس المراجعة الأسبوعية للمجموعة."])); return sec; }
    var pl = planFor(mp, g), src = PLAN_SRC[pl.source] || PLAN_SRC.none;
    sec.appendChild(el("div", { class: "fu-chips" }, [el("span", { class: "fu-chip " + src[1], id: "fu-mplan-source", "data-source": pl.source }, [src[0]]),
      pl.source !== "none" ? el("span", { class: "fu-chip grey", id: "fu-mplan-counts" }, [planCounts(pl.lessons)]) : null]));
    if (pl.source === "none") sec.appendChild(el("p", { class: "fu-dim", style: "margin:8px 0 0" }, ["مفيش دروس متحددة للشهر ده، فالتقرير بيحسب دروس المراجعة الأسبوعية بتاعة المجموعة. اختار دروس الشهر عشان التقرير يتحسب عليها."]));
    else {
      var ul = el("ul", { class: "fu-mplan-list", id: "fu-mplan-list" });
      pl.lessons.forEach(function (l) {
        ul.appendChild(el("li", {}, [lessonChip(l.lesson), el("span", { class: "fu-mplan-parts" }, [(l.homework ? "✓" : "✗") + " واجب", " · ", (l.quiz ? "✓" : "✗") + " كويز"])]));
      });
      if (!pl.lessons.length) ul.appendChild(el("li", { class: "fu-dim" }, ["القائمة فاضية: مفيش واجب ولا كويز مطلوب الشهر ده."]));
      sec.appendChild(ul);
    }
    if (window.FollowupMonth) sec.appendChild(el("button", { class: "fu-btn", id: "fu-mplan-edit", type: "button", style: "margin-top:10px", onclick: function () { openMonthEditor(g, month, mp, pl.source === "group" ? "group" : "general"); } }, ["✏️ اختار الدروس المطلوبة"]));
    return sec;
  }

  // Every tick / part switch is saved at once (like the Requirements page); there is no Save button to forget.
  // Saves run one at a time; a change made while one is running is sent right after it (the latest list wins).
  function openMonthEditor(g, month, mp, scope0) {
    var scope = scope0 || "general", q = "", fork = false;
    var general = mp.general ? mp.general.lessons : [], own = mp.groups && mp.groups[g.key] ? mp.groups[g.key].lessons : null;
    var sv = { busy: false, again: false, err: "", done: false, waiters: [] };
    function base() { return scope === "general" ? general : (own || (fork ? general : null)); }
    var draft = FM().draftFrom(base() || []);
    function editable() { return scope === "general" || !!own || fork; }
    function idle() { return new Promise(function (res) { if (!sv.busy) res(); else sv.waiters.push(res); }); }
    var paint = function () {};
    function saveNow() {
      if (sv.busy) { sv.again = true; return; }
      var forScope = scope, list = FM().draftFrom(draft);
      sv.busy = true; sv.err = ""; paint();
      api({ action: "admin_req_month_save", month: month, group: forScope === "group" ? g.group : "", lessons: list }).then(function () {
        if (forScope === "general") { general = list; mp.general = { lessons: list }; }
        else { own = list; mp.groups = mp.groups || {}; mp.groups[g.key] = { lessons: list }; fork = false; }
        sv.done = true;
      }, function (e) { sv.err = errText(e); toast("ما اتحفظش: " + sv.err, { err: true }); }).then(function () {
        sv.busy = false;
        if (sv.again && !sv.err) { sv.again = false; saveNow(); return; }
        sv.again = false; paint();
        var w = sv.waiters; sv.waiters = []; w.forEach(function (f) { f(); });
      });
    }
    function change(next) { draft = next; paint(); saveNow(); }
    openSheet(function (sheet) {
      var body = el("div", { id: "fu-medit" }); sheet.appendChild(body);
      function back() { idle().then(function () { openMonthly(g, month); }); if (sv.busy) paint(); }
      function setScope(s) {
        if (s === scope) return;
        idle().then(function () { scope = s; fork = false; draft = FM().draftFrom(base() || []); paint(); });
      }
      function backToGeneral() {
        confirmDialog("ترجّع " + g.group + " للقائمة العامة؟ القائمة الخاصة بيها هتتمسح.", "↩ رجّعها للعام").then(function (ok) {
          if (!ok) return;
          idle().then(function () {
            sv.busy = true; paint();
            api({ action: "admin_req_month_save", month: month, group: g.group, clear: true }).then(function () { sv.busy = false; toast(g.group + " رجعت للقائمة العامة ✓"); openMonthly(g, month); },
              function (e) { sv.busy = false; paint(); toast(errText(e), { err: true }); });
          });
        });
      }
      paint = function () {
        var keepFocus = document.activeElement && document.activeElement.id === "fu-medit-q";
        clear(body);
        body.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["الدروس المطلوبة · " + monthLabelOf(month)]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
        var seg = el("div", { class: "fu-seg", role: "radiogroup", "aria-label": "لمين القائمة", style: "margin-top:10px" });
        [["general", "🌐 العام (كل المجموعات)"], ["group", "👥 " + g.group]].forEach(function (x) {
          seg.appendChild(el("button", { type: "button", role: "radio", "aria-checked": String(scope === x[0]), "data-scope": x[0], onclick: function () { setScope(x[0]); } }, [x[1]]));
        });
        body.appendChild(seg);
        // where this list applies, said plainly
        if (scope === "general") {
          var owners = Object.keys(mp.groups || {}).map(function (k) { return (mp.group_names || {})[k] || k; });
          body.appendChild(el("div", { class: "fu-hint", id: "fu-medit-where" }, ["القائمة دي لكل المجموعات اللي ملهاش قائمة خاصة." + (owners.length ? " ليهم قائمة خاصة (مش بيتأثروا): " + owners.join("، ") + "." : "")]));
        } else if (own) {
          body.appendChild(el("div", { class: "fu-hint", id: "fu-medit-where", "data-own": "1" }, ["👥 " + g.group + " ليها قائمة خاصة بدل العام — تعديل العام مش بيأثر عليها."]));
          body.appendChild(el("button", { class: "fu-btn warn", id: "fu-medit-inherit", type: "button", disabled: sv.busy, onclick: backToGeneral }, ["↩ رجّعها للقائمة العامة"]));
        } else if (!fork) {
          body.appendChild(el("div", { class: "fu-hint", id: "fu-medit-where", "data-own": "0" }, ["👥 " + g.group + " ماشية على القائمة العامة (" + planCounts(general) + "). أي تعديل في العام بيمشي عليها."]));
          body.appendChild(el("button", { class: "fu-btn primary", id: "fu-medit-fork", type: "button", disabled: sv.busy, onclick: function () { fork = true; change(FM().draftFrom(general)); } }, ["اعمل قائمة خاصة بـ " + g.group + " (بتبدأ من العام)"]));
        } else {
          body.appendChild(el("div", { class: "fu-hint", id: "fu-medit-where", "data-own": "new" }, ["قائمة جديدة خاصة بـ " + g.group + " — بدل العام للمجموعة دي بس."]));
        }
        var on = editable();
        var qIn = el("input", { class: "fu-field", id: "fu-medit-q", type: "search", placeholder: "🔎 دوّر على درس", "aria-label": "دوّر على درس", value: q, style: "margin-top:12px" });
        qIn.addEventListener("input", function () { q = qIn.value; paint(); });
        body.appendChild(qIn);
        var shown = on ? draft : (base() || general);
        var list = el("div", { class: "fu-medit-list", id: "fu-medit-list" });
        var folders = FM().byFolder(allLessonRows(), q, lessonLabel);
        folders.forEach(function (f) {
          list.appendChild(el("div", { class: "fu-medit-folder", dir: "ltr" }, [folderLabel(f.folder)]));
          f.lessons.forEach(function (p) {
            var e = FM().entry(shown, p), meta = lessonMeta(p);
            var cb = el("input", { type: "checkbox", "data-lesson": p, disabled: !on });
            cb.checked = !!e;
            cb.addEventListener("change", function () { change(FM().toggle(draft, p, cb.checked, meta)); });
            var row = el("div", { class: "fu-medit-row" + (e ? " on" : ""), "data-row": p }, [el("label", { class: "fu-check" }, [cb, lessonChip(p)])]);
            if (e) {
              var parts = el("div", { class: "fu-medit-parts" });
              [["homework", "واجب"], ["quiz", "كويز"]].forEach(function (x) {
                parts.appendChild(el("button", { type: "button", class: "fu-chip " + (e[x[0]] ? "green" : "grey"), "aria-pressed": String(!!e[x[0]]), "data-part": x[0], disabled: !on,
                  onclick: function () { change(FM().setPart(draft, p, x[0], !e[x[0]])); } }, [(e[x[0]] ? "✓ " : "✗ ") + x[1] + (e[x[0]] ? " مطلوب" : " مش مطلوب")]));
              });
              row.appendChild(parts);
            }
            list.appendChild(row);
          });
        });
        // ticked lessons that are not in the lesson list any more (renamed / hidden): still shown so they can be removed
        if (!q) shown.filter(function (l) { return !folders.some(function (f) { return f.lessons.indexOf(l.lesson) >= 0; }); }).forEach(function (l) {
          var cb = el("input", { type: "checkbox", "data-lesson": l.lesson, disabled: !on }); cb.checked = true;
          cb.addEventListener("change", function () { change(FM().toggle(draft, l.lesson, false)); });
          list.appendChild(el("div", { class: "fu-medit-row on", "data-row": l.lesson }, [el("label", { class: "fu-check" }, [cb, lessonChip(l.lesson), el("span", { class: "fu-dim" }, [" (مش في قائمة الدروس)"])])]));
        });
        if (!list.childNodes.length) list.appendChild(el("div", { class: "fu-empty" }, [q ? "مفيش درس بالاسم ده" : "مفيش دروس"]));
        body.appendChild(list);
        var st = sv.busy ? ["saving", "… بيتحفظ"] : sv.err ? ["error", "⚠️ ما اتحفظش: " + sv.err] : sv.done ? ["saved", "✓ اتحفظ"] : ["idle", on ? "أي علامة بتتحفظ على طول." : ""];
        body.appendChild(el("div", { class: "fu-medit-foot" }, [
          el("div", { class: "fu-row fu-between" }, [el("span", { class: "fu-dim", id: "fu-medit-count" }, [planCounts(shown)]),
            el("span", { class: "fu-medit-status " + st[0], id: "fu-medit-status", "data-state": st[0], role: "status" }, [st[1]])]),
          sv.err ? el("button", { class: "fu-btn primary", id: "fu-medit-retry", type: "button", onclick: function () { sv.err = ""; saveNow(); } }, ["جرّب الحفظ تاني"]) : null,
          el("button", { class: "fu-btn", id: "fu-medit-back", type: "button", onclick: back }, [sv.busy ? "… بيتحفظ، استنى ثانية" : "رجوع للتقرير الشهري"]),
        ]));
        if (keepFocus) { var n = $("fu-medit-q"); if (n) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (e) {} } }
      };
      paint();
    }, { full: true, label: "الدروس المطلوبة" });
  }

  // revs0 = this group's reviews (each with .group). "All groups" loads every group's review, one request each.
  function openMonthSend(g, month, revs0) {
    var scope = "group", revsAll = null, loadingAll = false, loadMsg = "", allErr = "", sendTo = "test", wa, view = null, busy = false, paintIt = function () {};
    function revs() { return scope === "group" ? revs0 : (revsAll || []); }
    function plan() {
      return FM().sendPlan(revs(), { contacted: function (r) { return monthContacted(r, month); },
        check: function (r) { return parentCheck({ phone: r.student.phone, parent_phone: r.student.parent_phone }); },
        text: function (r) { return monthlyText(r, month).text; } });
    }
    function loadAll() {
      var groups = (STATE.data.groups || []).slice(), out = [], i = 0;
      loadingAll = true; allErr = ""; paintIt();
      return groups.reduce(function (p, gg) {
        return p.then(function () {
          i++; loadMsg = "بنجهّز " + gg.group + " (" + i + " من " + groups.length + ")"; paintIt();
          if (gg.key === g.key) { out = out.concat(revs0); return; }
          return api({ action: "admin_monthly_review", month: month, group: gg.group }).then(function (r) {
            out = out.concat((r.reviews || []).map(function (x) { return Object.assign({ group: { group: gg.group, key: gg.key } }, x); }));
          });
        });
      }, Promise.resolve()).then(function () { revsAll = out; loadingAll = false; paintIt(); }, function (e) { loadingAll = false; allErr = errText(e); paintIt(); });
    }
    openSheet(function (sheet) {
      var body = el("div", { id: "fu-msend" }); sheet.appendChild(body);
      function send() {
        var P = plan(), payloads = FM().enqueuePayloads(P.ready, month, sendTo), res = { queued: 0, skipped: [], mode: "" };
        busy = true; paint();
        payloads.reduce(function (p, pl) {
          return p.then(function () { return api(pl).then(function (r) { res.queued += r.queued || 0; res.mode = r.mode || res.mode; res.skipped = res.skipped.concat(r.skipped || []); }); });
        }, Promise.resolve()).then(function () { busy = false; view = { result: res }; paint(); }, function (e) { busy = false; view = { error: errText(e), partial: res }; paint(); });
      }
      function paint() {
        clear(body);
        body.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["إرسال تقرير " + monthLabelOf(month)]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
        if (view && view.result) {
          var r = view.result, test = r.mode !== "live";
          body.appendChild(el("div", { class: "fu-sec", id: "fu-msend-done", "data-mode": r.mode || "", style: "margin-top:12px" }, [
            el("div", { class: "fu-big" }, ["✓ اتحطّ " + r.queued + " رسالة في الطابور"]),
            el("p", { class: test ? "fu-warnbox" : "fu-dim" }, [test ? "وضع التجربة: كل الرسايل هتروح لرقمك انت، ومش هيتسجّل تواصل." : "الموبايل هيبعتهم واحدة واحدة على مهله، وكل تقرير يتعلّم «اتبعت» لوحده لما يوصل."]),
            r.skipped.length ? el("ul", { class: "fu-mplan-list", id: "fu-msend-skipped" }, r.skipped.map(function (s) { return el("li", {}, [s.name + ": " + s.reason]); })) : null,
          ]));
          body.appendChild(el("button", { class: "fu-btn", id: "fu-msend-back", type: "button", style: "margin-top:12px", onclick: function () { openMonthly(g, month); } }, ["رجوع للتقرير الشهري"]));
          return;
        }
        if (view && view.error) body.appendChild(el("div", { class: "fu-err", id: "fu-msend-error", role: "alert" }, ["ماتحطّوش كلهم في الطابور: " + view.error + (view.partial && view.partial.queued ? " (اتحط " + view.partial.queued + " قبل الخطأ)" : "")]));
        var seg = el("div", { class: "fu-seg", role: "radiogroup", "aria-label": "مين", style: "margin-top:10px" });
        [["group", "👥 " + g.group], ["all", "🌐 كل المجموعات"]].forEach(function (x) {
          seg.appendChild(el("button", { type: "button", role: "radio", "aria-checked": String(scope === x[0]), "data-sscope": x[0], disabled: busy || loadingAll, onclick: function () {
            if (scope === x[0]) return; scope = x[0]; view = null; if (scope === "all" && !revsAll) loadAll(); else paint();
          } }, [x[1]]));
        });
        body.appendChild(seg);
        if (scope === "all" && loadingAll) { body.appendChild(el("div", { class: "fu-hint", id: "fu-msend-loading" }, ["… " + loadMsg])); body.appendChild(el("div", { class: "fu-skel" })); return; }
        if (scope === "all" && allErr) { body.appendChild(el("div", { class: "fu-err", role: "alert" }, [allErr])); return; }
        var P = plan(), c = P.counts;
        body.appendChild(el("p", { class: "fu-dim", style: "margin:10px 0 4px" }, ["كل طالب بيتحسب على الدروس المطلوبة من مجموعته (قائمتها الخاصة، أو العامة لو ملهاش)."]));
        var tiles = el("div", { class: "fu-msend-kpis", id: "fu-msend-counts" });
        [["students", "طالب", ""], ["ready", "هيتبعتلهم", "green"], ["complete", "مكمّلين كل المطلوب", "green"], ["missing", "عندهم ناقص", "amber"], ["held", "محتاجين مراجعة رقم", "red"], ["already", "اتبعتلهم قبل كده", "grey"]].forEach(function (x) {
          tiles.appendChild(el("div", { class: "fu-msend-kpi " + x[2], "data-count": x[0] }, [el("b", {}, [String(c[x[0]])]), el("span", {}, [x[1]])]));
        });
        body.appendChild(tiles);
        if (scope === "all") {
          var byG = {}, order = [];
          revs().forEach(function (r) { var k = r.group.key; if (!byG[k]) { byG[k] = { name: r.group.group, n: 0, src: (r.summary && r.summary.month_plan || {}).source || "" }; order.push(k); } byG[k].n++; });
          body.appendChild(el("ul", { class: "fu-mplan-list", id: "fu-msend-groups" }, order.map(function (k) { var x = byG[k], s0 = PLAN_SRC[x.src]; return el("li", {}, [x.name + " · " + x.n + " طالب" + (s0 ? " · " + s0[0] : "")]); })));
        }
        if (P.held.length) {
          body.appendChild(el("details", { class: "fu-sec", id: "fu-msend-held", style: "margin-top:10px" }, [el("summary", {}, ["مش هيتبعتلهم من الموبايل (" + P.held.length + ") — ابعتلهم بإيدك"]),
            el("ul", { class: "fu-mplan-list" }, P.held.map(function (h) { return el("li", {}, [h.r.student.name + ": " + h.reason]); }))]));
        }
        if (wa === undefined) { body.appendChild(el("div", { class: "fu-skel" })); return; }
        if (!wa) { body.appendChild(el("div", { class: "fu-warnbox", id: "fu-msend-nophone", style: "margin-top:12px" }, ["موبايل الواتساب مش شغّال (WA_MODE = off أو مش متجهّز) — تقدر تنسخ الرسايل أو تبعت كل واحدة من «معاينة وإرسال»."])); return; }
        // where the messages go: TEST (your own number) unless you pick parents; parents only when the phone is live
        var live = wa.mode === "live"; if (!live) sendTo = "test";
        var dest = el("div", { class: "fu-seg", role: "radiogroup", "aria-label": "الرسايل تروح لمين", style: "margin-top:12px" });
        [["test", "📵 لرقمي أنا (تجربة)"], ["parents", "👪 لأولياء الأمور"]].forEach(function (x) {
          dest.appendChild(el("button", { type: "button", role: "radio", "aria-checked": String(sendTo === x[0]), "data-dest": x[0], disabled: busy || (x[0] === "parents" && !live), onclick: function () { sendTo = x[0]; paint(); } }, [x[1]]));
        });
        body.appendChild(dest);
        body.appendChild(el("p", { class: sendTo === "test" ? "fu-warnbox" : "fu-dim", id: "fu-msend-mode" }, [!live ? "الموبايل في وضع التجربة: كل الرسايل هتروح لرقمك انت بعنوان [TEST]، ومش هيتسجّل تواصل. (لأولياء الأمور: شغّل fu2_wa_modeLive في Apps Script.)"
          : sendTo === "test" ? "تجربة: الرسايل هتروح لرقمك انت بعنوان [TEST] باسم ورقم كل ولي أمر، ومش هيتسجّل تواصل." : "هتروح لأولياء الأمور فعلًا. كل تقرير يتعلّم «اتبعت» لما الموبايل يأكد إنه وصل."]));
        body.appendChild(el("button", { class: "fu-btn " + (sendTo === "parents" ? "wa" : "primary"), id: "fu-msend-go", type: "button", disabled: busy || !c.ready, style: "margin-top:10px", onclick: function () {
          var msg = sendTo === "parents" ? "هتتبعت " + c.ready + " رسالة لأولياء الأمور من موبايل الواتساب. متأكد؟" : "هتتبعت " + c.ready + " رسالة تجربة لرقمك انت. تمام؟";
          confirmDialog(msg, sendTo === "parents" ? "✓ ابعت لأولياء الأمور" : "✓ ابعت التجربة").then(function (ok) { if (ok) send(); });
        } }, [busy ? "… بنحطّهم في الطابور" : "📱 ابعت " + c.ready + " رسالة" + (sendTo === "test" ? " (تجربة)" : "")]));
        body.appendChild(el("button", { class: "fu-btn", id: "fu-msend-back", type: "button", style: "margin-top:10px", onclick: function () { openMonthly(g, month); } }, ["رجوع"]));
      }
      paintIt = paint;
      paint();
      Followup.WA.at = 0;   // ask the server again: the mode may have been switched since the page loaded
      Followup.waStatus().then(function (w) { wa = w; paint(); });
    }, { full: true, label: "إرسال التقرير الشهري" });
  }
})(window.FollowupPage = window.FollowupPage || {});
