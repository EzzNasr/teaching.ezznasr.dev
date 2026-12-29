/* Follow-up page: the "what is the next step?" card and its buttons. */
(function (Followup) {
  "use strict";

  var DAYS_AR = Followup.DAYS_AR, STATE = Followup.STATE, el = Followup.el, $ = Followup.$,
      lessonChip = Followup.lessonChip, tt = Followup.tt, fmtTime12 = Followup.fmtTime12, wallOf = Followup.wallOf,
      weekdayOfYmd = Followup.weekdayOfYmd, whenText = Followup.whenText, nowD = Followup.nowD, api = Followup.api,
      errText = Followup.errText, toast = Followup.toast, allGroups = Followup.allGroups,
      groupByKey = Followup.groupByKey, renderTabs = Followup.renderTabs, writeHash = Followup.writeHash,
      openReminder = Followup.openReminder;

  Followup.v2On = v2On; Followup.todayOn = todayOn; Followup.nParents = nParents; Followup.eventsOf = eventsOf;
  Followup.dueList = dueList; Followup.evTitle = evTitle; Followup.evSub = evSub; Followup.nextLine = nextLine;
  Followup.heroCard = heroCard; Followup.alsoCard = alsoCard; Followup.goAttendance = goAttendance;
  Followup.goSetup = goSetup; Followup.markDone = markDone; Followup.addPendingDone = addPendingDone;
  Followup.dropPendingDone = dropPendingDone; Followup.applyPendingDone = applyPendingDone;
  Followup.flushPendingDone = flushPendingDone;

  // ===========================================================================================
  // "What is the next step?"
  //   Renders what FollowupEvents.eventsFor(...) returns. It never decides what is due itself.
  //   Without window.FollowupEvents the page keeps the old layout (no Today tab, no hero, no dots).
  // ===========================================================================================
  function v2On() { return !!(window.FollowupEvents && typeof window.FollowupEvents.eventsFor === "function"); }
  function todayOn() { return v2On() && allGroups().length > 0; }   // no groups at all -> the old "no groups yet" empty state
  var EV_ORDER = ["attendance", "parents_watch", "parents_hw", "remind_watch", "remind_hw", "advance_lessons", "setup_missing"];
  Followup.EV_ORDER = EV_ORDER;
  var EV = {
    attendance: { icon: "🙋", short: "سجّل الحضور", tone: "red" },
    parents_watch: { icon: "👨‍👩‍👧", short: "كلّم أولياء الأمور (المشاهدة)", tone: "red" },
    parents_hw: { icon: "👨‍👩‍👧", short: "كلّم أولياء الأمور (الواجب والكويز)", tone: "red" },
    remind_watch: { icon: "📣", short: "فكّر الجروب بمشاهدة الحصة", tone: "amber" },
    remind_hw: { icon: "📝", short: "ذكّر الجروب بالواجب", tone: "amber" },
    advance_lessons: { icon: "📚", short: "انقل الدرس التالي", tone: "amber" },
    setup_missing: { icon: "⚙️", short: "كمّل إعداد الجروب", tone: "amber" },
  };
  Followup.EV = EV;
  var DONE_KIND = { remind_watch: "watch", remind_hw: "hw", advance_lessons: "advance" };
  Followup.DONE_KIND = DONE_KIND;
  function nStu(n) { return n === 1 ? "طالب واحد" : (n === 2 ? "طالبين" : n + (n >= 3 && n <= 10 ? " طلاب" : " طالب")); }
  function nParents(n) { return n === 1 ? "ولي أمر واحد" : n + " أولياء أمور"; }

  function eventsOf(g) {
    if (!v2On() || !g || g.unclassified) return null;
    try { return window.FollowupEvents.eventsFor(STATE.data, g.key, nowD().toISOString()) || null; }
    catch (e) { console.error("FollowupEvents.eventsFor failed", e); return null; }
  }
  function dueList(R) { return ((R && R.events) || []).filter(function (e) { return e.state === "due"; }).sort(function (a, b) { return EV_ORDER.indexOf(a.key) - EV_ORDER.indexOf(b.key); }); }
  // the event the hero shows: the deep-linked / tapped step when it exists, else the top due event, else null (all clear)
  function heroEvent(g, R) {
    var ev = (R && R.events) || [];
    if (STATE.step && STATE.stepGroup === g.key) { var s = ev.filter(function (e) { return e.key === STATE.step; })[0]; if (s) return s; }
    return dueList(R)[0] || null;
  }
  function evTitle(e) {
    var n = e.count || 0;
    switch (e.key) {
      case "attendance": return "سجّل الحضور";
      case "parents_watch": return "كلّم " + nParents(n);
      case "parents_hw": return "كلّم " + nParents(n);
      case "remind_watch": return "فكّر الجروب بمشاهدة الحصة";
      case "remind_hw": return "ذكّر الجروب بالواجب";
      case "advance_lessons": return "الحصة خلصت 🎉 ننقل للدرس التالي؟";
      case "setup_missing": return "كمّل إعداد الجروب";
    }
    return e.key;
  }
  function evSub(g, R, e) {
    var n = e.count || 0, s = g.settings || {}, parts = [];
    if (e.state === "upcoming") return "لسه بدري · تبدأ " + whenText(e.fire_at_iso);
    if (e.state === "done") return "✓ اتعملت";
    if (e.state === "expired") return "الوقت بتاعها عدّى";
    switch (e.key) {
      case "attendance":
        parts.push(nStu(n) + " لسه مش متحدد");
        if (R.prev_session && R.prev_session.at_iso) parts.push("الحصة خلصت " + fmtTime12((wallOf(R.prev_session.at_iso) || {}).hhmm, "ar"));
        break;
      case "parents_watch": parts.push("لم يشاهدوا الحصة", "الميعاد عدّى"); break;
      case "parents_hw": parts.push("واجب ناقص أو غياب كويز", "الميعاد عدّى"); break;
      case "remind_watch": parts.push(nStu(n) + " لسه ما شافوش الحصة"); if (e.expires_at_iso) parts.push("الميعاد " + whenText(e.expires_at_iso, false)); break;
      case "remind_hw": parts.push(nStu(n) + " لم يسلّموا"); if (e.expires_at_iso) parts.push("الميعاد " + whenText(e.expires_at_iso, false)); break;
      case "advance_lessons":
        if (R.prev_session && R.prev_session.at_iso) {
          var w = wallOf(R.prev_session.at_iso), hrs = Math.max(0, Math.round((nowD() - w.date) / 3600000));
          parts.push(tt(DAYS_AR[weekdayOfYmd(w.ymd)]) + " " + fmtTime12(w.hhmm, "ar"), hrs < 1 ? "خلصت دلوقتي" : (hrs < 24 ? "انتهت من " + (hrs === 1 ? "ساعة" : hrs === 2 ? "ساعتين" : hrs + (hrs <= 10 ? " ساعات" : " ساعة")) : "انتهت من " + (function (dd) { return dd === 1 ? "يوم" : dd === 2 ? "يومين" : dd + " أيام"; }(Math.round(hrs / 24)))));
        }
        break;
      case "setup_missing":
        parts.push(s.weekday === null || s.weekday === undefined || !s.time ? "الجروب ملوش ميعاد حصة" : "مفيش حصة حالية مختارة"); break;
    }
    var line = parts.join(" · ");
    if (e.blocked_count) line += " · " + nStu(e.blocked_count) + " مستنيين تحديد الحضور";
    return line;
  }
  function nextLine(R) {
    if (!R || !R.next_event_at_iso) return "";
    var nx = (R.events || []).filter(function (e) { return e.state === "upcoming" && e.fire_at_iso === R.next_event_at_iso; })[0];
    return (nx ? tt(EV[nx.key].short) + " " : "") + whenText(R.next_event_at_iso);
  }

  // ---- hero card -----------------------------------------------------------------------------
  function heroCard(g, V, R) {
    var e = heroEvent(g, R), key = e ? e.key : "all_clear";
    var card = el("section", { class: "fu-card fu-hero" + (e ? "" : " clear"), id: "fu-hero", "data-phase": key, "data-state": e ? e.state : "clear", "aria-label": "الخطوة الجاية" });
    card.appendChild(el("div", { class: "fu-eyebrow" }, ["الخطوة الجاية"]));
    if (!e) {
      card.appendChild(el("h2", { class: "fu-hero-title", id: "fu-hero-title" }, ["✅ كله تمام"]));
      var nl = nextLine(R);
      card.appendChild(el("div", { class: "fu-hero-sub", id: "fu-hero-sub" }, [nl ? "الجاي: " + nl : "مفيش حاجة مطلوبة دلوقتي"]));
      return card;
    }
    if (key === "advance_lessons" && e.state !== "done") return Followup.advanceCard(g, V, R, e, card);
    card.appendChild(el("h2", { class: "fu-hero-title", id: "fu-hero-title" }, [evTitle(e) + " " + EV[key].icon]));
    card.appendChild(el("div", { class: "fu-hero-sub", id: "fu-hero-sub" }, [evSub(g, R, e)]));
    if ((key === "remind_hw" || key === "remind_watch") && e.lesson) card.appendChild(el("div", { class: "fu-hero-box" }, [el("span", { class: "fu-dim" }, ["الدرس"]), lessonChip(e.lesson)]));
    var btns = el("div", { class: "fu-stack fu-hero-btns" });
    var live = e.state === "due";
    function primary(label, cls, fn) { btns.appendChild(el("button", { class: "fu-btn " + cls, id: "fu-hero-go", type: "button", "data-step": key, disabled: live ? null : "", onclick: fn }, [label])); }
    if (key === "attendance") primary("🙋 افتح الحضور", "primary", function () { goAttendance(g); });
    else if (key === "parents_watch" || key === "parents_hw") primary("💬 ابدأ (" + (e.count || 0) + ")", "wa", function () { Followup.openWalk(g, STATE.view, e); });
    else if (key === "remind_watch" || key === "remind_hw") {
      primary("💬 افتح رسالة الجروب", "wa", function () { openReminder(g, STATE.view, { watch: key === "remind_watch", ev: e }); });
      btns.appendChild(el("button", { class: "fu-btn", id: "fu-hero-sent", type: "button", disabled: live ? null : "", onclick: function () { markDone(g, e); } }, ["✔ تم إرسال التذكير"]));
    } else if (key === "setup_missing") primary("⚙️ " + (evSub(g, R, e).indexOf("ميعاد") >= 0 ? "حدد ميعاد الحصة" : "اختار الحصة الحالية"), "primary", function () { goSetup(g); });
    if (btns.childNodes.length) card.appendChild(btns);
    var nl2 = nextLine(R);
    if (nl2) card.appendChild(el("div", { class: "fu-hero-next", id: "fu-hero-next" }, ["⏭ بعده: " + nl2]));
    if (STATE.step && STATE.stepGroup === g.key && dueList(R)[0] && dueList(R)[0].key !== key) {
      card.appendChild(el("button", { class: "fu-infolink", id: "fu-hero-back", type: "button", onclick: function () { STATE.step = null; Followup.refreshPage(); } }, ["↩ ارجع للخطوة الأهم"]));
    }
    return card;
  }
  // "also waiting": the other due events (priority order), then the next upcoming ones, muted
  function alsoCard(g, R) {
    var hero = heroEvent(g, R), due = dueList(R).filter(function (e) { return !hero || e.key !== hero.key; });
    var up = ((R && R.events) || []).filter(function (e) { return e.state === "upcoming" && e.count !== 0 && (!hero || e.key !== hero.key); })
      .sort(function (a, b) { return String(a.fire_at_iso).localeCompare(String(b.fire_at_iso)); }).slice(0, 2);
    if (!due.length && !up.length) return null;
    var box = el("section", { class: "fu-also", id: "fu-also", "aria-label": "كمان مستني" }, [el("div", { class: "fu-also-h" }, ["كمان مستني"])]);
    due.concat(up).forEach(function (e) {
      var tail = e.state === "due" ? (e.count ? " (" + e.count + ")" : "") : " — " + whenText(e.fire_at_iso);
      box.appendChild(el("button", { class: "fu-also-row" + (e.state === "due" ? " due" : ""), type: "button", "data-also": e.key, "data-state": e.state, onclick: function () {
        STATE.step = e.key; STATE.stepGroup = g.key; Followup.refreshPage(); var h = $("fu-hero"); if (h && h.scrollIntoView) h.scrollIntoView({ block: "start", behavior: "smooth" });
      } }, [EV[e.key].icon + " " + EV[e.key].short + tail]));
    });
    return box;
  }

  // ---- hero actions --------------------------------------------------------------------------
  function goAttendance(g) {
    STATE.focus = null; STATE.filter = "unmarked"; STATE.q = "";
    var first = (STATE.view && STATE.view.rows || []).filter(function (r) { return r.tags.unmarked; })[0];
    STATE.open = first ? first.st.key : null; writeHash(); Followup.refreshPage();
    var n = first ? $("stu-" + first.st.key) : $("fu-rows");
    if (n && n.scrollIntoView) n.scrollIntoView({ block: "start", behavior: "smooth" });
    if (!first) toast("كل الحضور متسجّل ✓");
  }
  function goSetup(g) {
    var s = g.settings || {};
    if (s.weekday === null || s.weekday === undefined || !s.time) {
      STATE.editTime[g.key] = true; Followup.refreshPage();
      var n = $("fu-wd"); if (n) { n.scrollIntoView({ block: "center", behavior: "smooth" }); n.focus({ preventScroll: true }); }
    } else {
      var a = $("fu-role-a"); if (a) { a.scrollIntoView({ block: "center", behavior: "smooth" }); var b = a.querySelector("button,select"); if (b) b.focus({ preventScroll: true }); }
    }
  }
  function markDone(g, e) {
    var kind = DONE_KIND[e.key]; if (!kind) return Promise.resolve(false);
    return api({ action: "admin_fu2_mark_done", group: g.key, kind: kind, session_date: e.session_date }).then(function (res) {
      g.done = res.done || (g.done || []).concat([kind + "|" + e.session_date]);
      if (STATE.step === e.key) STATE.step = null;
      Followup.refreshPage(); renderTabs();
      toast(kind === "advance" ? "اتنقل الجروب للدرس التالي ✓" : "اتسجّل إن التذكير اتبعت ✓");
      return true;
    }, function (err) { toast(errText(err), { err: true }); return false; });
  }

  // ---- pending "done" marks for staged edits (Save model) ------------------------------------
  // {group key: ["advance|<date>", ...]} kept in sessionStorage, because restored drafts lose their callbacks.
  var PENDING_KEY = "fu2-pending-done";
  function pendingAll() { try { return JSON.parse(sessionStorage.getItem(PENDING_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function pendingPut(o) { try { if (Object.keys(o).length) sessionStorage.setItem(PENDING_KEY, JSON.stringify(o)); else sessionStorage.removeItem(PENDING_KEY); } catch (e) {} }
  function addPendingDone(g, tok) {
    var o = pendingAll(); o[g.key] = (o[g.key] || []).filter(function (t) { return t !== tok; }).concat([tok]); pendingPut(o);
    g.done = (g.done || []).concat((g.done || []).indexOf(tok) < 0 ? [tok] : []);
  }
  function dropPendingDone(gk) {
    var o = pendingAll(), toks = o[gk] || []; delete o[gk]; pendingPut(o);
    var g = groupByKey(gk); if (g) g.done = (g.done || []).filter(function (t) { return toks.indexOf(t) < 0; });
  }
  function groupStaged(g) { return !!(window.Draft && window.Draft.has && window.Draft.has("group:" + g.group)); }
  function applyPendingDone() {
    var o = pendingAll();
    Object.keys(o).forEach(function (gk) { var g = groupByKey(gk); if (g) o[gk].forEach(function (t) { if ((g.done || []).indexOf(t) < 0) g.done = (g.done || []).concat([t]); }); });
  }
  // after a Save: send the marks whose group change is no longer staged (it was saved); after a discard: drop them
  function flushPendingDone(discarded) {
    var o = pendingAll();
    Object.keys(o).forEach(function (gk) {
      var g = groupByKey(gk); if (!g) { dropPendingDone(gk); return; }
      if (groupStaged(g)) return;
      if (discarded) { dropPendingDone(gk); return; }
      var toks = o[gk]; dropPendingDone(gk);
      toks.forEach(function (t) {
        var kind = t.split("|")[0], date = t.split("|")[1], key = { watch: "remind_watch", hw: "remind_hw", advance: "advance_lessons" }[kind];
        if (key) markDone(g, { key: key, session_date: date });
      });
    });
  }
})(window.FollowupPage = window.FollowupPage || {});
