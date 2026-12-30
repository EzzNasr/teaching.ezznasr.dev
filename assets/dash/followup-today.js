/* Follow-up page: the Today tab, reminder time settings and links to a step. */
(function (Followup) {
  "use strict";

  var TODAY_TAB = Followup.TODAY_TAB, STATE = Followup.STATE, el = Followup.el, clear = Followup.clear,
      fmtTime12 = Followup.fmtTime12, tzLabel = Followup.tzLabel, dayWord = Followup.dayWord, dmOf = Followup.dmOf,
      api = Followup.api, errText = Followup.errText, toast = Followup.toast, closeSheet = Followup.closeSheet,
      openSheet = Followup.openSheet, groupByKey = Followup.groupByKey, visibleMembers = Followup.visibleMembers,
      visibleGroups = Followup.visibleGroups, renderTabs = Followup.renderTabs, selectTab = Followup.selectTab,
      openReminder = Followup.openReminder, todayOn = Followup.todayOn, EV_ORDER = Followup.EV_ORDER,
      EV = Followup.EV, eventsOf = Followup.eventsOf, dueList = Followup.dueList, evTitle = Followup.evTitle,
      evSub = Followup.evSub, nextLine = Followup.nextLine, goAttendance = Followup.goAttendance,
      goSetup = Followup.goSetup, openWalk = Followup.openWalk;

  Followup.todayCount = todayCount; Followup.renderToday = renderToday; Followup.timePicker12 = timePicker12;
  Followup.openNotify = openNotify; Followup.readHashStep = readHashStep;
  Followup.applyHashStep = applyHashStep;

  // ---- Today tab ("what to do now", across groups) -------------------------------------------
  function todayItems() {
    return visibleGroups().map(function (g) {
      var R = eventsOf(g), top = dueList(R)[0] || null;
      return { g: g, R: R, top: top, due: dueList(R) };
    });
  }
  function todayCount() { return todayItems().filter(function (x) { return x.top; }).length; }
  function goStep(g, key) { STATE.step = key || null; STATE.stepGroup = g.key; selectTab(g.key, true); }
  function renderToday(root) {
    var items = todayItems(), busy = items.filter(function (x) { return x.top; }), idle = items.filter(function (x) { return !x.top; });
    busy.sort(function (a, b) {
      return EV_ORDER.indexOf(a.top.key) - EV_ORDER.indexOf(b.top.key) || String(a.top.fire_at_iso).localeCompare(String(b.top.fire_at_iso)) || a.g.group.localeCompare(b.g.group);
    });
    root.appendChild(el("h2", { class: "fu-today-h", id: "fu-today-h" }, [busy.length ? "اللي محتاج تعمله دلوقتي" : "مفيش حاجة مطلوبة دلوقتي 🎉"]));
    var list = el("div", { id: "fu-today" });
    busy.forEach(function (x) {
      var e = x.top, start = e.key === "parents_watch" || e.key === "parents_hw";
      var more = x.due.length > 1 ? " · +" + (x.due.length - 1) + " كمان" : "";
      list.appendChild(el("div", { class: "fu-card fu-inrow", "data-group": x.g.key, "data-step": e.key }, [
        el("button", { class: "fu-inrow-main", type: "button", onclick: function () { goStep(x.g, e.key); } }, [
          el("span", { class: "fu-inrow-g", dir: "auto" }, [x.g.group]),
          el("span", { class: "fu-inrow-t" }, [evTitle(e)]),
          el("span", { class: "fu-inrow-s" }, [evSub(x.g, x.R, e) + more]),
        ]),
        el("button", { class: "fu-btn " + (start ? "wa" : "primary") + " fu-inrow-go", type: "button", "data-go": e.key, onclick: function () { todayGo(x.g, e); } }, [start ? "ابدأ" : "افتح"]),
      ]));
    });
    root.appendChild(list);
    if (idle.length) {
      root.appendChild(el("h2", { class: "fu-today-h dim" }, ["مفيش حاجة مطلوبة"]));
      var il = el("div", { id: "fu-today-clear" });
      idle.forEach(function (x) {
        var nl = nextLine(x.R);
        il.appendChild(el("button", { class: "fu-card fu-inrow clear", type: "button", "data-group": x.g.key, onclick: function () { goStep(x.g, null); } }, [
          el("span", { class: "fu-inrow-main static" }, [
            el("span", { class: "fu-inrow-g", dir: "auto" }, [x.g.group]),
            el("span", { class: "fu-inrow-t" }, ["✅ كله تمام"]),
            el("span", { class: "fu-inrow-s" }, [nl ? "الجاي: " + nl : (x.R ? "مفيش مواعيد جاية" : "")]),
          ]),
        ]));
      });
      root.appendChild(il);
    }
  }
  // the row's button = the hero's primary action, after switching to that group
  function todayGo(g, e) {
    goStep(g, e.key);
    var V = STATE.view;
    if (e.key === "parents_watch" || e.key === "parents_hw") openWalk(g, V, e);
    else if (e.key === "attendance") goAttendance(g);
    else if (e.key === "remind_watch" || e.key === "remind_hw") openReminder(g, V, { watch: e.key === "remind_watch", ev: e });
    else if (e.key === "setup_missing") goSetup(g);
  }

  // ---- 12-hour pickers -----------------------------------------------------------------------
  function timePicker12(id, hhmm, step) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "") || [0, "18", "00"], H = +m[1], M = +m[2];
    var h = el("select", { class: "fu-field fu-tp", id: id + "-h", "aria-label": "الساعة" }), mi = el("select", { class: "fu-field fu-tp", id: id + "-m", "aria-label": "الدقيقة" }), ap = el("select", { class: "fu-field fu-tp", id: id + "-ap", "aria-label": "صباحًا أو مساءً" });
    for (var i = 1; i <= 12; i++) h.appendChild(el("option", { value: String(i) }, [String(i)]));
    var mins = []; for (var j = 0; j < 60; j += (step || 5)) mins.push(j); if (mins.indexOf(M) < 0) { mins.push(M); mins.sort(function (a, b) { return a - b; }); }
    mins.forEach(function (x) { var s = String(x).padStart(2, "0"); mi.appendChild(el("option", { value: s }, [s])); });
    ap.appendChild(el("option", { value: "am" }, ["ص"])); ap.appendChild(el("option", { value: "pm" }, ["م"]));
    h.value = String((H % 12) || 12); mi.value = String(M).padStart(2, "0"); ap.value = H >= 12 ? "pm" : "am";
    var node = el("div", { class: "fu-tp-row", id: id, role: "group", "aria-label": "الساعة", dir: "ltr" }, [h, el("span", { class: "fu-tp-sep", "aria-hidden": "true" }, [":"]), mi, ap]);
    return { node: node, value: function () { var hh = (+h.value % 12) + (ap.value === "pm" ? 12 : 0); return String(hh).padStart(2, "0") + ":" + mi.value; } };
  }
  function hourSelect(id, hour) {   // reminder hour: 8:00 AM .. 10:00 PM, hourly
    var s = el("select", { class: "fu-field fu-hoursel", id: id, "aria-label": "وقت التذكير" });
    for (var hh = 8; hh <= 22; hh++) s.appendChild(el("option", { value: String(hh) }, [fmtTime12(String(hh).padStart(2, "0") + ":00", "ar")]));
    var hv = Number(hour); if (!(hv >= 8 && hv <= 22)) { s.insertBefore(el("option", { value: String(hv) }, [fmtTime12(String(hv).padStart(2, "0") + ":00", "ar")]), s.firstChild); }
    s.value = String(isFinite(hv) ? hv : 16);
    return s;
  }

  // ---- notification settings ------------------------------------------------------------------
  function addDaysYmd(ymd, n) { var p = ymd.split("-").map(Number), t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return t.toISOString().slice(0, 10); }
  function openNotify(g) {
    var draft = Object.assign({ enabled: true, hour: 16, snooze_until: "" }, g.notify || {}), state = { loading: true, err: "" };
    openSheet(function (sheet) {
      var body = el("div", { id: "fu-notify-body" }); sheet.appendChild(body);
      function paint() {
        clear(body);
        body.appendChild(el("div", { class: "fu-row fu-between" }, [el("h2", {}, ["إعدادات الجروب · ", el("bdi", {}, [g.group])]), el("button", { class: "fu-ibtn", id: "fu-close", type: "button", "aria-label": "إغلاق", onclick: closeSheet }, ["✕"])]));
        if (state.loading) { body.appendChild(el("div", { class: "fu-skel" })); return; }
        if (state.err) body.appendChild(el("div", { class: "fu-warnbox", id: "fu-notify-error", role: "alert" }, [state.err]));
        var chk = el("input", { type: "checkbox", id: "fu-notify-enabled", role: "switch" }); chk.checked = draft.enabled !== false;
        chk.addEventListener("change", function () { draft.enabled = chk.checked; paint(); });
        var hs = hourSelect("fu-notify-hour", draft.hour); hs.addEventListener("change", function () { draft.hour = +hs.value; paint(); });
        body.appendChild(el("section", { class: "fu-card fu-compact", style: "margin-top:12px" }, [
          el("label", { class: "fu-switch" }, [el("span", {}, ["🔔 الإشعارات"]), chk, el("span", { class: "trk", "aria-hidden": "true" })]),
          el("div", { class: "fu-dim" }, ["تيليجرام ليك وللمساعدين"]),
          el("div", { class: "fu-role" }, [el("span", { class: "fu-label" }, ["وقت التذكير"]),
            el("div", { class: "fu-row fu-notify-hour" }, [el("div", { style: "flex:1" }, [hs]), el("span", { class: "fu-chip grey", id: "fu-notify-tz" }, [tzLabel()])]),
            el("div", { class: "fu-dim" }, ["الاختيارات: " + fmtTime12("08:00", "ar") + " … " + fmtTime12("22:00", "ar") + " (كل ساعة)"])]),
        ]));
        var today = STATE.data.today, R = eventsOf(g), ns = R && R.next_session, snoozed = draft.snooze_until && draft.snooze_until > today;
        var sn = el("section", { class: "fu-card fu-compact" }, [el("h3", {}, ["⏸ إيقاف مؤقت"]), el("div", { class: "fu-dim", style: "margin:4px 0 10px" }, ["مش هيجيلك إشعار لحد التاريخ ده"])]);
        var d1 = addDaysYmd(today, 1), dS = ns ? addDaysYmd(ns.date, 1) : "";
        sn.appendChild(el("div", { class: "fu-btns two" }, [
          el("button", { class: "fu-btn", id: "fu-snooze-day", type: "button", "aria-pressed": String(draft.snooze_until === d1), onclick: function () { draft.snooze_until = d1; paint(); } }, ["يوم واحد"]),
          el("button", { class: "fu-btn", id: "fu-snooze-session", type: "button", disabled: dS ? null : "", "aria-pressed": String(!!dS && draft.snooze_until === dS), onclick: function () { draft.snooze_until = dS; paint(); } }, ["لحد بعد الحصة"]),
        ]));
        if (snoozed) sn.appendChild(el("button", { class: "fu-btn", id: "fu-snooze-clear", type: "button", style: "margin-top:10px", onclick: function () { draft.snooze_until = ""; paint(); } }, ["▶ إلغاء الإيقاف"]));
        var status;
        if (draft.enabled === false) status = "حاليًا: متوقفة";
        else if (snoozed) status = "حاليًا: موقوفة لحد " + dayWord(draft.snooze_until) + " " + dmOf(draft.snooze_until);
        else { var nl = nextLine(R); status = "حاليًا: شغّالة" + (nl ? " · " + nl : ""); }
        sn.appendChild(el("div", { class: "fu-dim", id: "fu-notify-status", style: "margin-top:10px" }, [status]));
        body.appendChild(sn);
        var save = el("button", { class: "fu-btn primary", id: "fu-notify-save", type: "button", onclick: function () {
          save.disabled = true;
          api({ action: "admin_fu2_notify_settings_save", group: g.key, enabled: draft.enabled !== false, hour: +draft.hour, snooze_until: draft.snooze_until || "" }).then(function (res) {
            g.notify = Object.assign({}, draft, res.settings || {}); closeSheet(); Followup.refreshPage(); renderTabs(); toast("تم حفظ الإشعارات ✓");
          }, function (err) { save.disabled = false; toast(errText(err), { err: true }); });
        } }, ["حفظ"]);
        body.appendChild(save);
      }
      paint();
      api({ action: "admin_fu2_notify_settings_get" }).then(function (res) {
        var cur = res.groups && res.groups[g.key];
        if (cur) { draft = Object.assign({ enabled: true, hour: 16, snooze_until: "" }, cur); g.notify = Object.assign({}, cur); }
        state.loading = false; paint();
      }, function (err) {
        state.loading = false;
        state.err = /Unknown action/i.test((err && err.message) || "") ? "الإشعارات لسه مش متفعلة على السيرفر (محتاجة نشر Follow-up v2)." : errText(err);
        paint();
      });
    }, { label: "إعدادات الإشعارات" });
  }

  // ---- deep links: #g=<group_key>&step=<event key> | #today ----
  function readHashStep() {
    var h = location.hash || "", g = /[#&]g=([^&]*)/.exec(h), s = /[#&]step=([^&]*)/.exec(h);
    if (/^#today\b/.test(h) || /[#&]today\b/.test(h)) return { today: true };
    if (!g) return null;
    var key = ""; try { key = decodeURIComponent(g[1].replace(/\+/g, " ")).toLowerCase(); } catch (e) { key = g[1].toLowerCase(); }
    var step = s ? decodeURIComponent(s[1]) : "";
    return { group: key, step: EV[step] ? step : null };
  }
  function applyHashStep(hs) {
    if (!hs || !STATE.data) return false;
    if (hs.today) { if (todayOn()) { STATE.tab = TODAY_TAB; STATE.step = null; } return todayOn(); }
    var g = groupByKey(hs.group); if (!g) return false;
    if (STATE.year !== "all" && !visibleMembers(g).length) { STATE.year = "all"; try { localStorage.setItem("fu-year", "all"); } catch (e) {} }
    STATE.tab = g.key; STATE.step = hs.step; STATE.stepGroup = g.key; STATE.open = null; STATE.filter = "all"; STATE.focus = null;
    return true;
  }
})(window.FollowupPage = window.FollowupPage || {});
