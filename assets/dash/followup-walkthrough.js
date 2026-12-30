/* Follow-up page: moving to the next lesson and sending parent messages one after another. */
(function (Followup) {
  "use strict";

  var L = Followup.L, DAYS_AR = Followup.DAYS_AR, STATE = Followup.STATE, el = Followup.el, $ = Followup.$,
      pkOf = Followup.pkOf, lessonSlug = Followup.lessonSlug, lessonNo = Followup.lessonNo,
      lessonTitle = Followup.lessonTitle, lessonChip = Followup.lessonChip, tt = Followup.tt,
      fmtTime12 = Followup.fmtTime12, weekdayOfYmd = Followup.weekdayOfYmd, nowD = Followup.nowD,
      reqOn = Followup.reqOn, composeMsg = Followup.composeMsg, api = Followup.api, errText = Followup.errText,
      toast = Followup.toast, flag = Followup.flag, logItems = Followup.logItems, loggedFor = Followup.loggedFor,
      makeRow = Followup.makeRow, saveGroup = Followup.saveGroup, renderTabs = Followup.renderTabs,
      writeHash = Followup.writeHash, hwOf = Followup.hwOf, quizOf = Followup.quizOf,
      openMessage = Followup.openMessage, EV = Followup.EV, nParents = Followup.nParents, evTitle = Followup.evTitle,
      evSub = Followup.evSub, addPendingDone = Followup.addPendingDone, dropPendingDone = Followup.dropPendingDone,
      flushPendingDone = Followup.flushPendingDone;

  Followup.advanceCard = advanceCard; Followup.waStatus = waStatus; Followup.openWalk = openWalk;

  // ---- advance lessons -----------------------------------------------------------------------
  function lessonNum(p, re) { var m = re.exec(lessonSlug(p)); return m ? +m[1] : 999; }
  // the lesson after `cur` in track order (same folder, then chapter / lesson number), or "" at the end of the track
  function nextLessonOf(cur) {
    if (!cur) return "";
    var dir = cur.slice(0, cur.lastIndexOf("/") + 1), seen = {};
    var list = (STATE.data.all_lessons || []).map(function (l) { return l.path; }).filter(function (p) {
      if (!p || seen[p] || p.slice(0, p.lastIndexOf("/") + 1) !== dir) return false; seen[p] = 1; return true;
    });
    if (list.indexOf(cur) < 0) list.push(cur);
    list.sort(function (a, b) { return lessonNum(a, /chapter-(\d+)/i) - lessonNum(b, /chapter-(\d+)/i) || lessonNum(a, /lesson-(\d+)/i) - lessonNum(b, /lesson-(\d+)/i) || a.localeCompare(b); });
    return list[list.indexOf(cur) + 1] || "";
  }
  function moveRow(label, from, to, id) {
    return el("div", { class: "fu-hero-box fu-move", id: id }, [
      el("span", { class: "fu-dim" }, [label]),
      el("span", { class: "fu-move-pair" }, (from.length ? from.map(function (p) { return lessonChip(p); }) : [el("span", { class: "fu-dim" }, ["—"])])
        .concat([el("span", { class: "fu-arrow", "aria-label": "يتغير إلى" }, ["←"]), to ? lessonChip(to) : el("span", { class: "fu-dim" }, ["—"])])),
    ]);
  }
  function advanceCard(g, V, R, e, card) {
    var s = g.settings || {}, cur = s.current_lesson || "", next = nextLessonOf(cur), oldHw = hwOf(s), oldQz = quizOf(s);
    var oldReview = []; oldHw.concat(oldQz).forEach(function (p) { if (oldReview.indexOf(p) < 0) oldReview.push(p); });
    card.appendChild(el("h2", { class: "fu-hero-title", id: "fu-hero-title" }, [evTitle(e)]));
    card.appendChild(el("div", { class: "fu-hero-sub", id: "fu-hero-sub" }, [evSub(g, R, e)]));
    card.appendChild(moveRow("الحصة الحالية", cur ? [cur] : [], next, "fu-adv-current"));
    card.appendChild(moveRow("واجب + كويز", oldReview, cur, "fu-adv-review"));
    if (!next) card.appendChild(el("div", { class: "fu-hint", id: "fu-adv-nonext" }, ["مفيش درس بعده في ترتيب المسار — اختار الدرس بنفسك من «تعديل»."]));
    var live = e.state === "due";
    var confirm = el("button", { class: "fu-btn primary", id: "fu-adv-confirm", type: "button", disabled: (!next || !live) ? "" : null, onclick: function () {
      confirm.disabled = true;
      // P4 Save model: the lesson change is STAGED (sent by the Save bar). The step is shown done right away and is
      // marked done on the server only once the group change is really saved (or dropped if it is discarded).
      addPendingDone(g, "advance|" + e.session_date);
      saveGroup(g, { current_lesson: next, review_lessons: [cur], hw_lessons: [cur], quiz_lessons: [cur] }, { quiet: true,
        onSaved: function () { flushPendingDone(); },
        onFailed: function () { dropPendingDone(g.key); Followup.refreshPage(); renderTabs(); } });
      if (STATE.step === e.key) STATE.step = null;
      Followup.refreshPage(); renderTabs();
      toast("جاهز للحفظ: الدرس التالي لجروب " + g.group + " — اضغط «حفظ»");
    } }, ["✔ تأكيد"]);
    var edit = el("button", { class: "fu-btn", id: "fu-adv-edit", type: "button", onclick: function () {
      var a = $("fu-role-a"); if (a) { a.scrollIntoView({ block: "start", behavior: "smooth" }); var b = a.querySelector("button,select"); if (b) b.focus({ preventScroll: true }); }
    } }, ["✏️ تعديل"]);
    card.appendChild(el("div", { class: "fu-btns two fu-hero-btns" }, [confirm, edit]));
    var dl = null; try { dl = L().groupDeadlines(s, nowD(), STATE.data.settings, STATE.data); } catch (x) { dl = null; }
    function dlTxt(d) { return d && d.date ? tt(DAYS_AR[weekdayOfYmd(d.date)]) + " " + fmtTime12("23:59", "ar") : "—"; }
    if (dl && (dl.watch || dl.hw)) card.appendChild(el("div", { class: "fu-hero-next", id: "fu-adv-deadlines" }, ["الميعاد الجديد للمشاهدة: " + dlTxt(dl.watch) + " · للواجب: " + dlTxt(dl.hw)]));
    // what is already done for the session that just ended
    var rows = V.rows, marked = rows.filter(function (r) { return !r.tags.unmarked; }).length;
    var hwDone = rows.filter(function (r) { return !r.tags.hwmissing; }).length;
    var doneBox = el("div", { class: "fu-also fu-done-box", id: "fu-adv-done" }, [el("div", { class: "fu-also-h" }, ["تم"])]);
    if (reqOn(g, "attendance") && rows.length) doneBox.appendChild(el("div", { class: "fu-also-row static" }, [(marked === rows.length ? "✅" : "⏳") + " الحضور اتسجّل (" + marked + " من " + rows.length + ")"]));
    if (reqOn(g, "homework") && oldHw.length && rows.length) doneBox.appendChild(el("div", { class: "fu-also-row static" }, [(hwDone === rows.length ? "✅" : "⏳") + " واجب " + (lessonNo(oldHw[0]) || lessonTitle(oldHw[0])) + ": " + hwDone + " من " + rows.length]));
    var frag = document.createDocumentFragment(); frag.appendChild(card);
    if (doneBox.childNodes.length > 1) frag.appendChild(doneBox);
    return frag;
  }

  // ---- the WhatsApp phone (FollowupWhatsApp.gs, docs/whatsapp/README.md): is it switched on? ----
  var WA = { at: 0, st: null, p: null };
  Followup.WA = WA;
  function waStatus() {
    if (WA.p) return WA.p;
    if (Date.now() - WA.at < 600000) return Promise.resolve(WA.st);
    return (WA.p = api({ action: "admin_fu2_wa_status" }).then(function (r) { WA.p = null; WA.st = r && r.mode && r.mode !== "off" && r.configured ? r : null; WA.at = Date.now(); return WA.st; },
      function () { WA.p = null; WA.st = null; WA.at = Date.now(); return null; }));   // an older server (Unknown action) or "off": no phone option
  }

  // ---- parent-message walk-through (FollowupWalk; falls back to the single-message flow) ----
  function walkAction(r, kind, cur) {
    var pool = r.ac.neg.filter(function (a) { return !a.blocked && !a.stub && (kind === "parents_watch" ? a.session : !a.session); });
    if (flag("FF_PARENT_LOG")) pool = pool.filter(function (a) { return logItems(a).some(function (it) { return !loggedFor(r.st.key, it); }); });
    if (pool.length >= 2) return { kind: "combined", lesson: cur, label: "💬 رسالة مجمّعة لولي الأمر (" + pool.length + ")", due: true, issues: pool };
    return pool[0] || null;
  }
  function composeFor(r, g, a, V) {
    var ctx = { student: r.st, group: g, lesson: a.lesson, facts: (STATE.data.facts[r.st.key] || {})[a.lesson] || null, deadlines: V.dl.raw, now: nowD(), lessons: STATE.data.lessons };
    var sm = Object.assign({}, r.sm, { dueIssues: (a.issues || []).map(function (i) { return { kind: i.kind, lesson: i.lesson }; }) });
    try { return composeMsg(sm, a.kind, ctx).text; } catch (e) { console.error(e); return ""; }
  }
  function logSent(st, a) {
    if (!flag("FF_PARENT_LOG")) return Promise.resolve();
    var d = STATE.data; d.parent_log = d.parent_log || {};
    return logItems(a).reduce(function (p, it) {
      return p.then(function () {
        if (loggedFor(st.key, it)) return;
        return api({ action: "admin_log_parent_notification", student: st.phone, kind: it.kind, ref: it.ref, note: "" }).then(function (res) {
          var arr = d.parent_log[st.key] = (d.parent_log[st.key] || []).filter(function (n) { return !(n.kind === it.kind && String(n.ref).toLowerCase() === String(it.ref).toLowerCase()); });
          arr.unshift({ kind: it.kind, ref: String(it.ref).toLowerCase(), sent_at: (res.notification || {}).sent_at || (d.today + " 00:00:00"), note: "" });
        });
      });
    }, Promise.resolve());
  }
  function openWalk(g, V, e) {
    var cur = g.settings.current_lesson, keys = e.student_keys || [], byKey = {};
    (g.members || []).forEach(function (m) { byKey[pkOf(m.phone)] = m; });
    var built = [];
    keys.forEach(function (pk) {
      var m = byKey[pk]; if (!m) return;
      var r = makeRow(g, m, V.dl), a = walkAction(r, e.key, cur); if (!a) return;
      built.push({ r: r, a: a });
    });
    if (!built.length) { toast("مفيش رسائل مستنية دلوقتي ✓"); return; }
    if (!window.FollowupWalk || typeof window.FollowupWalk.open !== "function") {   // fallback: the list of those students + the first message
      var only = {}; built.forEach(function (b) { only[b.r.st.key] = 1; });
      STATE.focus = { keys: only, label: EV[e.key].short }; STATE.filter = "all"; STATE.open = built[0].r.st.key; writeHash(); Followup.refreshPage();
      openMessage(built[0].r, g, built[0].a, V);
      return;
    }
    var byPk = {}; built.forEach(function (b) { byPk[b.r.st.key] = b; });
    waStatus().then(function (wa) { openWalkSheet(g, e, built, byPk, V, cur, wa); });
  }
  function openWalkSheet(g, e, built, byPk, V, cur, wa) {
    var phone = wa ? { mode: wa.mode, sendAll: function (list) {
      var items = list.map(function (x) {
        var b = byPk[x.row.key]; if (!b) return null;
        return { student_key: b.r.st.key, student_phone: b.r.st.phone, name: b.r.st.name, to: L().waDigits(b.r.st.parent_phone || ""), text: x.text, log_items: logItems(b.a) };
      }).filter(Boolean);
      return api({ action: "admin_fu2_wa_enqueue", group: g.group, group_key: g.key, event: e.key, items: items });
    } } : null;
    window.FollowupWalk.open({
      group: g, kind: e.key, templates: STATE.data.templates || {}, phone: phone,
      rows: built.map(function (b) {
        return { key: b.r.st.key, name: b.r.st.name, parent_phone: b.r.st.parent_phone || "",
          issues: (b.a.issues || [b.a]).map(function (i) { return { kind: i.kind, lesson: i.lesson, label: String(i.label || "").replace(/^[^\s]+\s/, "") }; }),
          message: composeFor(b.r, g, b.a, V) };
      }),
      onDone: function (res) {
        var sent = (res && res.sent) || [];
        sent.reduce(function (p, pk) { var b = byPk[pk]; return b ? p.then(function () { return logSent(b.r.st, b.a); }) : p; }, Promise.resolve()).then(function () {
          Followup.refreshPage(); renderTabs();
          if (sent.length) toast(flag("FF_PARENT_LOG") ? "اتسجّل التواصل مع " + nParents(sent.length) + " ✓" : "تمام ✓");
        }, function (err) { Followup.refreshPage(); toast(errText(err), { err: true }); });
      },
      onClose: function () {},
    });
  }
})(window.FollowupPage = window.FollowupPage || {});
