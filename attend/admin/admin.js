(function () {
  "use strict";
  var CFG = window.ATT_CONFIG, api = window.attApi, T = window.ATT_TOKEN;
  var BASE = "https://teaching.ezznasr.dev/attend/";   // QR target (spec)
  var DEBUG = /[?&]debug=1/.test(location.search);
  // Mock (with admin extension) until a real API_URL is set in att_config.js.
  if (/^REPLACE_/.test(CFG.API_URL)) window.ATT_FETCH = window.attMockExt || window.attMockFetch;

  var $ = function (i) { return document.getElementById(i); };
  var S = { tok: null, user: null, role: "teacher", sess: null, key: null, closeMs: 0, offset: 0, win: -1, liveTimer: null, tickTimer: null, syncTimer: null, roomId: "", closed: false, course: "", room: "", wake: null };

  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} return null; }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }
  // A status line. "Loading..." style text (ending in an ellipsis, no kind) gets a small spinner.
  function msg(id, text, kind) {
    var e = $(id); e.textContent = text || "";
    e.className = "msg" + (kind ? " " + kind : (/(…|\.\.\.)$/.test(text || "") ? " loading" : ""));
  }
  // A button waiting for the server: disabled, with a spinner in place of its label.
  function wait(b, on) { b.disabled = !!on; if (on) b.setAttribute("aria-busy", "true"); else if (b.removeAttribute) b.removeAttribute("aria-busy"); else b.setAttribute("aria-busy", "false"); }
  // Replays a one-shot CSS animation (badge pop, counter bump).
  function replay(e, cls) { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); }
  function setBadge(e, n) { var was = e.textContent; e.hidden = !n; e.textContent = n; if (n && String(n) !== was) replay(e, "pop"); }
  function srvNow() { return Date.now() + S.offset; }
  function mmss(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return ("0" + Math.floor(s / 60)).slice(-2) + ":" + ("0" + (s % 60)).slice(-2); }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  function mk(tag, text, cls) { var e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }

  // ---------- API ----------
  function A(action, payload) {
    return api.call(action, Object.assign({ token: S.tok }, payload || {})).then(function (r) {
      // Only a rejected/disabled account signs the user out. FORBIDDEN (a teacher calling an admin action) must not.
      if (!r.ok && (r.code === "UNAUTHORIZED" || r.code === "USER_DISABLED")) { logout(r.code === "USER_DISABLED" ? "This account is disabled." : "Session expired. Sign in again."); }
      return r;
    });
  }

  // ---------- login ----------
  // A teacher signs in with their ID + password; the admin pastes the token and leaves the ID empty. We ask att_me first (it never
  // counts as a failed login), and only if the server says the value is not a valid token do we try it as a password (att_login).
  // Wrong passwords are counted per teacher ID (2026-11-16), so one person typing rubbish cannot lock every teacher out.
  function showLogin(text) { $("panel").hidden = true; $("proj").hidden = true; $("login").hidden = false; wait($("loginBtn"), false); msg("loginMsg", text, text ? "err" : ""); }
  function enter(user, tok) {
    S.tok = tok; S.user = user; S.role = user.role === "admin" ? "admin" : "teacher";
    ss("att_admin", tok); $("tok").value = ""; wait($("loginBtn"), false); msg("loginMsg", "");
    $("login").hidden = true; $("panel").hidden = false;
    initPanel();
  }
  function login(saved) {
    var t = saved || $("tok").value.trim(), uid = saved ? "" : $("uid").value.trim();
    if (!t) return msg("loginMsg", "Enter your password or the admin token.", "err");
    msg("loginMsg", "Checking\u2026"); wait($("loginBtn"), true);
    function fail(text) { S.tok = null; if (saved) ss("att_admin", null); showLogin(text); }
    api.call("att_me", { token: t }).then(function (r) {
      if (r.ok) return enter(r.user, t);
      if (r.code === "NETWORK") return fail("No connection.");
      if (r.code === "USER_DISABLED") return fail("This account is disabled.");
      if (saved) return fail("");   // a stale saved token is never sent to att_login as a password
      if (!uid) return fail("Type your teacher ID as well (the admin gives it to you with the password).");
      return api.call("att_login", { user_id: uid, password: t }).then(function (l) {
        if (l.ok) { ls("att_uid", l.user.user_id); return enter(l.user, l.token); }
        fail(l.code === "NETWORK" ? "No connection." : l.code === "LOCKED" ? (l.error || "Too many attempts. Wait a few minutes.") : l.code === "USER_DISABLED" ? "This account is disabled." : "Wrong ID or password.");
      });
    });
  }
  function logout(text) {
    stopSession(); S.tok = null; S.user = null; S.sess = null; H.items = []; H.cursor = null; H.sel = null; ss("att_admin", null);
    $("secret").hidden = true; $("secretPw").textContent = "";
    showLogin(typeof text === "string" ? text : "");
  }

  // ---------- panel ----------
  function fillList(id, key) {
    var dl = $(id); clear(dl);
    (JSON.parse(ls(key) || "[]")).forEach(function (v) { var o = document.createElement("option"); o.value = v; dl.appendChild(o); });
  }
  function remember(key, v) {
    if (!v) return; var a = JSON.parse(ls(key) || "[]").filter(function (x) { return x !== v; }); a.unshift(v); ls(key, JSON.stringify(a.slice(0, 10)));
  }
  function loadRooms() {
    return A("att_rooms", {}).then(function (r) {
      var sel = $("room"), dl = $("roomNames"), keep = sel.value || ls("att_room_id") || "";
      clear(sel); clear(dl);
      if (!r.ok) return msg("startMsg", "Could not load rooms: " + (r.code || "error"), "err");
      r.rooms.forEach(function (x) {
        var o = document.createElement("option"); o.value = x.room_id; o.textContent = x.name || x.room_id; sel.appendChild(o);
        var d = document.createElement("option"); d.value = x.name || ""; dl.appendChild(d);
      });
      if (keep && Array.prototype.some.call(sel.options, function (o) { return o.value === keep; })) sel.value = keep;
    });
  }
  function initPanel() {
    fillList("courses", "att_courses");
    var cs = JSON.parse(ls("att_courses") || "[]");
    if (!$("course").value && cs[0]) $("course").value = cs[0];
    var adm = S.role === "admin";
    var who = $("who"); clear(who); who.appendChild(mk("span", adm ? "Admin" : (S.user && S.user.name ? S.user.name : ""))); who.appendChild(mk("span", adm ? "Admin" : "Teacher", "role"));
    $("tabOverview").hidden = !adm; $("tabUsers").hidden = !adm; $("hisUserWrap").hidden = !adm;
    loadRooms(); tab("session");
    A("att_flagged", {}).then(function (r) { if (r.ok) setFlagBadge(r.rows.filter(function (x) { return !x.review_status; }).length); });
  }
  function tab(name) {
    if ((name === "users" || name === "overview") && S.role !== "admin") name = "session";   // the server refuses these anyway
    ["session", "manual", "requests", "flagged", "roster", "calib", "history", "overview", "users"].forEach(function (n) { $("t-" + n).hidden = n !== name; });
    Array.prototype.forEach.call(document.querySelectorAll("nav [data-tab]"), function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === name); });
    if (name === "manual") loadManual();
    if (name === "requests") loadRequests();
    if (name === "flagged") loadFlagged();
    if (name === "roster") loadRoster();
    if (name === "history") {
      showHisList();
      // the teacher <select> must have its options BEFORE a drill-down value is set (a browser resets an unknown value to "")
      fillHisUsers().then(function () {
        var f = H.pending; H.pending = null;
        if (f) { $("hisUser").value = f.user || ""; $("hisFrom").value = f.from || ""; $("hisTo").value = f.to || ""; $("hisCourse").value = ""; }
        loadHistory(true);
      });
    }
    if (name === "overview") loadOverview();
    if (name === "users") loadUsers();
  }

  // ---------- session + projector ----------
  function startSession() {
    var course = $("course").value.trim(), roomId = $("room").value, room = $("room").selectedOptions[0] ? $("room").selectedOptions[0].textContent : "";
    if (!course || !roomId) return msg("startMsg", "Type the course and pick a room. No rooms in the list? Set one up first in Rooms.", "err");
    wait($("startBtn"), true); msg("startMsg", "Starting…");
    var t0 = Date.now();
    A("att_start_session", { course: course, room_id: roomId }).then(function (r) {
      wait($("startBtn"), false);
      if (!r.ok) return msg("startMsg", "Could not start: " + (r.code || "error"), "err");
      var t1 = Date.now();
      S.sess = r.session_id; S.key = r.session_key; seenEv = null; arriveQ = [];
      ["pAtt", "pReg", "pBad", "pLook"].forEach(function (id) { $(id)._v = 0; $(id).textContent = "0"; }); clear($("parrive")); S.closed = false; S.course = course; S.room = room; S.roomId = roomId;
      S.offset = Date.parse(r.start_utc) - (t0 + t1) / 2;
      S.closeMs = Date.parse(r.close_utc); S.win = -1;
      remember("att_courses", course); ls("att_room_id", roomId);
      msg("startMsg", ""); $("summary").hidden = true; $("resumeBtn").hidden = false;
      showProjector();
    });
  }
  function showProjector() {
    $("panel").hidden = true; $("proj").hidden = false; $("closeBtn").disabled = S.closed; $("extBtn").disabled = S.closed;
    $("pinfo").textContent = S.course + " · " + S.room;
    clearInterval(S.tickTimer); clearInterval(S.liveTimer);
    clearInterval(S.syncTimer);
    S.tickTimer = setInterval(tick, 200); S.liveTimer = setInterval(poll, CFG.LIVE_POLL_MS || 8000);   // 8 s (was 4 s): each poll reads five tabs and competes with students' saves for Google's ~30 parallel requests S.syncTimer = setInterval(syncClock, 30000);
    tick(); poll(); syncClock(); wake();
  }
  // Refine clock offset with att_status.server_utc (spec 4); drives the QR window and countdown.
  function syncClock() {
    if (!S.sess) return;
    var t0 = Date.now();
    A("att_status", { session_id: S.sess }).then(function (r) {
      if (r.ok && r.server_utc) S.offset = Date.parse(r.server_utc) - (t0 + Date.now()) / 2;
    });
  }
  function hideProjector(tabName) { $("proj").hidden = true; $("panel").hidden = false; tab(tabName || "session"); }
  function stopSession() {
    clearInterval(S.tickTimer); clearInterval(S.liveTimer); clearInterval(S.syncTimer); S.tickTimer = S.liveTimer = S.syncTimer = null;
    try { if (S.wake) S.wake.release(); } catch (e) {} S.wake = null;
  }
  function wake() { try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { S.wake = l; }).catch(function () {}); } catch (e) {} }

  function tick() {
    var now = srvNow(), left = S.closeMs - now;
    $("pclock").textContent = mmss(left);
    var win = T.windowOf(now);
    if (!S.closed && left > 0) {
      if (win !== S.win) { S.win = win; drawFor(win); }
      var into = (now / 1000) % CFG.WINDOW_SEC;
      $("protbar").style.transform = "scaleX(" + (1 - into / CFG.WINDOW_SEC).toFixed(3) + ")";
    } else {
      blankQR(S.closed ? "Attendance ended" : "Time is up");
    }
  }
  function drawFor(win) {
    T.token(S.key, S.sess, win).then(function (t) {
      if (S.win !== win) return;   // a newer window already took over
      drawQR(BASE + "?s=" + encodeURIComponent(S.sess) + "&t=" + t);
    });
  }
  function drawQR(text) {
    var q = window.qrcode(0, "M"); q.addData(text); q.make();
    var n = q.getModuleCount(), quiet = 4, total = n + quiet * 2;
    var px = Math.min(window.innerWidth * 0.9, window.innerHeight * (window.innerWidth > window.innerHeight ? 0.38 : 0.44));   // landscape: leave room for the counters
    var scale = Math.max(2, Math.floor(px / total)), size = total * scale;
    var c = $("qr"); c.width = size; c.height = size; c.style.width = size + "px"; c.style.height = size + "px";
    var g = c.getContext("2d"); if (!g) return;
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size); g.fillStyle = "#000";
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + quiet) * scale, (r + quiet) * scale, scale, scale);
    $("qr").hidden = false; $("prot").hidden = false;
  }
  function blankQR(text) { $("qr").hidden = true; $("prot").hidden = true; $("pinfo").textContent = text + " · " + S.course + " · " + S.room; }

  // The lecture is over (its close time plus the late grace, plus a margin): one last poll, then stop asking (D25). A projector tab left
  // open no longer keeps calling the server all day. "+2 minutes" (only possible before this point) starts the polling again.
  function lectureOver() { return S.closeMs > 0 && srvNow() > S.closeMs + ((CFG.LATE_GRACE_SEC || 120) + 30) * 1000; }
  function poll() {
    if (S.sess && lectureOver() && S.liveTimer) { clearInterval(S.liveTimer); clearInterval(S.syncTimer); S.liveTimer = S.syncTimer = null; }
    if (!S.sess || S.polling) return;   // the last answer is not back yet (busy server during the rush): skip this round, never pile up
    S.polling = true;
    var done = function () { S.polling = false; };
    setTimeout(done, 30000);   // safety: a lost answer never stops the counters for good
    A("att_live", { session_id: S.sess }).then(function (r) {
      done();
      if (!r.ok) return;
      var feed = r.feed || [], nReg = 0, nBad = 0;
      feed.forEach(function (e) { if (e.k === "reg") nReg++; else if (e.k === "bad") nBad++; });
      var line = "Present " + r.present + " · New sign-ups " + nReg + " · Cheating caught " + nBad + " · Need a look " + r.flagged;
      if ($("pcount").textContent !== line) $("pcount").textContent = line;
      countTo($("pAtt"), r.present); countTo($("pReg"), nReg); countTo($("pBad"), nBad); countTo($("pLook"), r.flagged);
      renderFeed(r.feed || []);
      var p = r.pending | 0;
      ["pBadge", "pendBadge"].forEach(function (id) { setBadge($(id), 0); });   // D28: nothing waits for approval any more
    });
  }
  // Activity feed: registered = yellow, attended = green, attempted cheating = red (server sends only first letter + last 2 digits).
  var fTimeS = new Intl.DateTimeFormat("en-GB", { timeZone: CFG.TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  // ---------- QR screen: numbers that count up, a card for every arrival ----------
  var RAF = window.requestAnimationFrame || function (f) { return setTimeout(function () { f(Date.now()); }, 16); };
  /** Shows n in a counter tile. On the QR screen a rise counts up, the tile glows and "+k" floats off it. */
  function countTo(el, n) {
    n = n | 0; var from = el._v == null ? n : el._v; el._v = n;
    el.textContent = String(n);   // the final value is always there at once (animation is only decoration)
    if (n <= from || $("proj").hidden) return;
    var tile = el.parentNode, t0 = Date.now(), dur = Math.min(900, 250 + 120 * (n - from));
    replay(tile, "hit");
    var plus = mk("i", "+" + (n - from), "plus"); tile.appendChild(plus); setTimeout(function () { if (plus.parentNode) plus.parentNode.removeChild(plus); }, 1300);
    (function step() {
      var k = Math.min(1, (Date.now() - t0) / dur), v = Math.round(from + (n - from) * (1 - Math.pow(1 - k, 3)));
      if (el._v !== n) return;            // a newer value took over
      el.textContent = String(k < 1 ? v : n);
      if (k < 1) RAF(step);
    })();
  }
  var arriveQ = [], arriveBusy = false;
  /** New feed events become big cards on the QR screen, one after another (oldest first). */
  function arrive(list) {
    if ($("proj").hidden) return;
    list.forEach(function (e) { arriveQ.push(e); });
    if (!arriveBusy) nextArrival();
  }
  function nextArrival() {
    var e = arriveQ.shift(); if (!e) { arriveBusy = false; return; }
    arriveBusy = true;
    var box = $("parrive"), kind = e.k === "bad" ? "bad" : e.k === "reg" ? "reg" : "att";
    var card = mk("div", null, "arr " + kind), ic = mk("div", kind === "bad" ? "!" : kind === "reg" ? "★" : "✓", "ic"), tx = mk("div", null, "tx");
    tx.appendChild(mk("b", kind === "bad" ? "Cheating attempt caught" : (e.n || "Student")));
    tx.appendChild(mk("span", kind === "bad" ? "Flagged · " + (e.l || "?") + " · ID ••" + (e.d || "") : kind === "reg" ? "New student registered · " + e.id : "Checked in · " + e.id));
    card.appendChild(ic); card.appendChild(tx);
    box.insertBefore(card, box.firstChild);
    while (box.children.length > 4) box.removeChild(box.lastChild);
    if (kind === "bad") replay($("proj"), "alarm"); else replay($("qr"), "ripple");
    setTimeout(function () { card.className += " out"; setTimeout(function () { if (card.parentNode) card.parentNode.removeChild(card); }, 450); }, kind === "bad" ? 5000 : 3600);
    setTimeout(nextArrival, arriveQ.length > 6 ? 180 : 420);   // a burst of check-ins plays faster
  }
  function evKey(e) { return [e.t, e.k, e.id || "", e.d || ""].join("|"); }
  function mark(row, e) { var k = evKey(e); if (seenEv && !seenEv[k] && !mark.first) row.className += " new"; mark.now[k] = 1; }
  var seenEv = null;   // keys of feed lines already shown; null = first draw (nothing animates)
  function renderFeed(list) {
    var first = seenEv === null; if (first) seenEv = {};
    mark.first = first; mark.now = {};
    var fresh = first ? [] : list.filter(function (e) { return !seenEv[evKey(e)]; });
    ["pfeed", "sfeed"].forEach(function (id) {
      var box = $(id); if (!box) return; clear(box);
      if (!list.length) { if (id === "sfeed") box.appendChild(mk("div", "No activity yet.", "msg")); return; }
      list.forEach(function (e) {
        var d = new Date(e.t), when = isNaN(d) ? "" : fTimeS.format(d), row, text;
        if (e.k === "bad") { row = mk("div", null, "ev ev-bad"); mark(row, e); text = "Attempted cheating detected and flagged \u00b7 " + (e.l || "?") + " \u00b7 ID \u2022\u2022" + (e.d || ""); }
        else if (e.k === "reg") { row = mk("div", null, "ev ev-reg"); mark(row, e); text = "Registered \u00b7 " + (e.n || "(no name)") + " \u00b7 " + e.id; }
        else { row = mk("div", null, "ev ev-att"); mark(row, e); text = "Attended \u00b7 " + (e.n || "(no name)") + " \u00b7 " + e.id; }
        row.appendChild(mk("time", when)); row.appendChild(mk("span", text)); box.appendChild(row);
      });
    });
  Object.keys(mark.now).forEach(function (k) { seenEv[k] = 1; });
    if (fresh.length) arrive(fresh.slice().reverse());
  }
  // "+2 minutes": the server moves the close time; the QR comes back if the time had just run out.
  function extendSession() {
    if (!S.sess || S.closed) return;
    wait($("extBtn"), true);
    A("att_extend_session", { session_id: S.sess }).then(function (r) {
      wait($("extBtn"), false);
      if (!r.ok) return alert(r.code === "MAX_REACHED" ? "Attendance cannot stay open any longer." : r.code === "SESSION_CLOSED" ? "This attendance has already ended. Start a new one." : "Could not add time: " + (r.code || "error"));
      S.closeMs = Date.parse(r.close_utc); S.win = -1;
      if (!S.liveTimer) { S.liveTimer = setInterval(poll, CFG.LIVE_POLL_MS || 8000); S.syncTimer = setInterval(syncClock, 30000); }
      $("pinfo").textContent = S.course + " · " + S.room;
      $("extBtn").disabled = r.can_extend === false;
      tick();
    });
  }
  function closeSession() {
    if (!S.sess || S.closed || !confirm("End attendance now? New students can no longer check in (anyone already saving gets 2 more minutes).")) return;
    A("att_close_session", { session_id: S.sess }).then(function (r) {
      if (!r.ok) return alert("Could not close: " + (r.code || "error"));
      S.closed = true; S.closeMs = Math.min(S.closeMs || Infinity, srvNow()); $("closeBtn").disabled = true; $("extBtn").disabled = true; tick(); poll();   // ended early: the late grace counts from now
      var s = r.summary || {};
      hideProjector("session");
      $("summary").hidden = false;
      $("sumText").textContent = S.course + " / " + S.room + ": " + (s.present | 0) + " present, " + (s.flagged | 0) + " need a look, " + (s.pending | 0) + " phone-change request" + ((s.pending | 0) === 1 ? "" : "s") + " waiting.";
      msg("csvMsg", "");
    });
  }

  // ---------- manual entry: mark a student present from the laptop (no phone, or the student page failed) ----------
  var M = { sessions: [] };
  function loadManual() {
    msg("manMsg", "Loading lectures…");
    return A("att_sessions", { limit: 30 }).then(function (r) {
      var sel = $("manSession"), keep = sel.value; clear(sel);
      if (!r.ok) return msg("manMsg", "Could not load lectures: " + (r.error || r.code || "error"), "err");
      M.sessions = r.sessions || [];
      if (!M.sessions.length) { msg("manMsg", "No lectures yet. Start a session first.", "err"); clear($("manList")); return; }
      M.sessions.forEach(function (x) {
        var o = mk("option", when(x.start_utc) + " · " + (x.course || "") + (x.room_name ? " · " + x.room_name : "") + (x.status === "open" ? " · open now" : "")
          + (S.role === "admin" && x.owner_name ? " · " + x.owner_name : ""));
        o.value = x.session_id; sel.appendChild(o);
      });
      // default: the lecture on the projector, else the one picked before, else the newest
      var want = [S.sess, keep].filter(function (v) { return v && M.sessions.some(function (x) { return x.session_id === v; }); })[0];
      sel.value = want || M.sessions[0].session_id;
      msg("manMsg", "");
      loadManualList();
    });
  }
  function loadManualList() {
    var sid = $("manSession").value, box = $("manList"); clear(box);
    if (!sid) return;
    A("att_session_detail", { session_id: sid }).then(function (r) {
      if (sid !== $("manSession").value) return;   // another lecture was picked meanwhile
      clear(box);
      if (!r.ok) return box.appendChild(mk("div", "Could not load: " + (r.error || r.code || "error"), "msg err"));
      var all = r.checkins || [], man = all.filter(function (c) { return /(^|,)MANUAL(,|$)/.test(c.flags || ""); });
      var present = all.filter(function (c) { return c.review_status !== "rejected" && !(c.status === "blocked" && c.review_status !== "accepted"); }).length;
      $("manListTitle").textContent = "Entered by hand in this lecture: " + man.length + " (present in total: " + present + ")";
      if (!man.length) return box.appendChild(mk("div", "Nobody entered by hand yet.", "msg"));
      var t = mk("table", null, "his"), h = mk("tr");
      ["Time", "Student", "Reason", "Entered by"].forEach(function (x) { h.appendChild(mk("th", x)); }); t.appendChild(h);
      man.slice().reverse().forEach(function (c) {
        var tr = mk("tr"); tr.appendChild(mk("td", when(c.server_utc)));
        var s = mk("td"); s.appendChild(mk("b", c.name || "(no name)")); s.appendChild(mk("div", String(c.student_id), "msg")); tr.appendChild(s);
        tr.appendChild(mk("td", String(c.review_note || "").replace(/^Manual entry: /, ""), "dec"));
        tr.appendChild(mk("td", c.reviewed_by_name || c.reviewed_by || "")); t.appendChild(tr);
      });
      box.appendChild(t);
    });
  }
  function saveManual() {
    var sid = $("manSession").value, id = $("manId").value.trim(), reason = $("manReason").value, note = $("manNote").value.trim(), name = $("manName").value.trim();
    if (!sid) return msg("manMsg", "Pick the lecture first.", "err");
    if (!CFG.ID_REGEX.test(id)) { msg("manMsg", "Enter a valid student ID (4-12 digits).", "err"); try { $("manId").focus(); } catch (e) {} return; }
    if (reason === "OTHER" && !note) { msg("manMsg", "Write the reason in the note.", "err"); try { $("manNote").focus(); } catch (e) {} return; }
    wait($("manSave"), true); msg("manMsg", "Saving…");
    A("att_manual_checkin", { session_id: sid, student_id: id, reason: reason, note: note, name: name }).then(function (r) {
      wait($("manSave"), false);
      if (!r.ok) {
        if (r.code === "NAME_REQUIRED") { msg("manMsg", "ID " + id + " is not registered yet. Type the student's name, then Mark present again.", "err"); try { $("manName").focus(); } catch (e) {} return; }
        return msg("manMsg", "Not saved: " + (r.error || r.code || "error"), "err");
      }
      var who = (r.name ? r.name + " (" + id + ")" : id), at = fTimeS.format(new Date(r.server_utc));
      if (r.overrode_reject) msg("manMsg", "\u2713 Marked present: " + who + ". Their phone check-in had been rejected or blocked; it now counts as present.", "ok");
      else if (r.status === "already") msg("manMsg", who + " is already present (" + (r.manual ? "entered by hand" : "checked in by phone") + " at " + at + "). Nothing changed.", "ok");
      else msg("manMsg", "✓ Marked present: " + who + " at " + at + (r.new_student ? ". New student added to the roster." : "."), "ok");
      $("manId").value = ""; $("manName").value = ""; $("manNote").value = "";
      try { $("manId").focus(); } catch (e) {}
      loadManualList(); poll();
    });
  }

  // ---------- requests ----------
  function loadRequests() {
    msg("reqMsg", "Loading…");
    A("att_requests", {}).then(function (r) {
      var box = $("reqList"); clear(box);
      if (!r.ok) return msg("reqMsg", "Could not load: " + (r.code || "error"), "err");
      // D28: phone changes are no longer needed (a student can check in from any phone or browser); old requests stay as history.
      box.appendChild(mk("div", "Phone changes are no longer needed: a student can check in from any phone or browser. A move shows as a grey note on that check-in. Old requests are kept below for reference.", "msg"));
      var list = r.requests.slice(0, 50);
      msg("reqMsg", list.length ? "" : "No old requests.");
      list.forEach(function (q) {
        var row = mk("div", null, "card"), top = mk("div", "ID " + q.student_id + " · " + (q.status || "pending"));
        top.style.fontWeight = "700";
        var when = mk("div", q.created_at ? new Date(q.created_at).toLocaleString("en-GB", { timeZone: CFG.TZ }) : "", "msg");
        [top, when].forEach(function (x) { row.appendChild(x); });
        box.appendChild(row);
      });
    });
  }
  function decide(id, decision, btns) {
    Array.prototype.forEach.call(btns.children, function (b) { b.disabled = true; });
    A("att_decide_request", { req_id: id, decision: decision }).then(function (r) {
      if (!r.ok) { msg("reqMsg", "Failed: " + (r.code || "error"), "err"); }
      loadRequests(); poll();
    });
  }

  // ---------- needs review: every flagged check-in, decided right here (Accept / Reject + note) ----------
  // Plain words for the flag codes (the codes stay in the CSV export).
  var FLAG_TEXT = { GEO_FAR: "Outside the hall", GEO_DENIED: "Location off or blocked on the phone", GEO_UNAVAILABLE: "The phone gave no location",
    GEO_SKIPPED: "Checked in without location", GEO_WEAK: "Weak location signal", SAME_PHONE_MULTI_ID: "Same phone as another student",
    IDENTICAL_COORDS: "Exactly the same location as other students", REPEATED: "Flagged 3 or more times before", MANUAL: "Entered by hand",
    DEVICE_UNKNOWN: "Phone not registered to this ID", ID_BOUND_OTHER_DEVICE: "This ID is registered to another phone",
    DEVICE_ID_CONFLICT: "Phone registered to another student", DEVICE_BOUND_OTHER_ID: "Phone registered to another student",
    // D28 (2026-12-02)
    SAME_DEVICE_TWO_IDS: "Cheating: this browser already checked in another student", POSSIBLE_SAME_PHONE: "Possibly the same phone as another student (new browser)",
    NEW_DEVICE: "Checked in from a new phone or browser" };
  function flagText(c) { return FLAG_TEXT[c] || c; }
  function setFlagBadge(n) { setBadge($("flagBadge"), n); }
  var F = { lect: {} };
  function loadFlagged() {
    msg("flagMsg", "Loading…");
    return Promise.all([A("att_flagged", {}), A("att_sessions", { limit: 200 })]).then(function (rs) {
      var r = rs[0], box = $("flagList"); clear(box);
      if (!r.ok) return msg("flagMsg", "Could not load: " + (r.error || r.code || "error"), "err");
      if (rs[1].ok) (rs[1].sessions || []).forEach(function (x) { F.lect[x.session_id] = x; });
      var open = r.rows.filter(function (x) { return !x.review_status; }), list = $("flagAll").checked ? r.rows : open;
      setFlagBadge(open.length);
      msg("flagMsg", open.length ? open.length + " check-in" + (open.length === 1 ? "" : "s") + " waiting for your decision." : "Nothing is waiting for a decision.", open.length ? "" : "ok");
      if (!list.length) return;
      // "Accept all" per lecture (D22): for a lecture where the system misfired, accept every undecided row at once.
      var per = {}; open.forEach(function (x) { per[x.session_id] = (per[x.session_id] || 0) + 1; });
      Object.keys(per).filter(function (k) { return per[k] >= 2; }).forEach(function (k) {
        var L = F.lect[k], line = mk("div", null, "row bulk");
        line.appendChild(mk("span", (L ? (L.course || "") + " \u00b7 " + when(L.start_utc) : k) + ": " + per[k] + " waiting"));
        var all = mk("button", "Accept all " + per[k], "ok");
        all.onclick = function () {
          if (!confirm("Accept all " + per[k] + " waiting check-ins of this lecture? They will count as present.")) return;
          all.disabled = true;
          A("att_review_bulk", { session_id: k }).then(function (r) {
            if (!r.ok) { all.disabled = false; return msg("flagMsg", "Could not save: " + (r.error || r.code || "error"), "err"); }
            loadFlagged().then(function () { msg("flagMsg", "Accepted " + (r.accepted | 0) + ". " + $("flagMsg").textContent, "ok"); });
          });
        };
        line.appendChild(all); box.appendChild(line);
      });
      var t = mk("table", null, "his"), h = mk("tr");
      ["Lecture", "Student", "What looked unusual", "Decision"].forEach(function (x) { h.appendChild(mk("th", x)); }); t.appendChild(h);
      list.forEach(function (x) {
        var tr = mk("tr", null, x.review_status === "rejected" ? "rej" : ""), L = F.lect[x.session_id];
        var lt = mk("td"); lt.appendChild(mk("b", L ? (L.course || "") : "")); lt.appendChild(mk("div", when(x.server_utc), "msg")); tr.appendChild(lt);
        var st = mk("td"); st.appendChild(mk("b", x.name || "(no name)")); st.appendChild(mk("div", String(x.student_id), "msg")); tr.appendChild(st);
        var why = mk("td", null, "dec");
        String(x.flags || "").split(/[\s,;|]+/).filter(Boolean).forEach(function (c) { why.appendChild(mk("span", flagText(c), tagClass(c))); });
        if (x.dist_m !== "" && x.dist_m != null) why.appendChild(mk("div", Math.round(Number(x.dist_m)) + " m from the hall", "msg"));
        if (x.status === "blocked" && !x.review_status) why.appendChild(mk("div", "Counted absent until you accept", "msg"));
        tr.appendChild(why);
        var d = mk("td", null, "dec");
        if (x.review_status) d.appendChild(mk("div", (x.review_status === "accepted" ? "Accepted" : "Rejected \u00b7 counted absent") + (x.review_note ? ": " + x.review_note : ""), "tag " + (x.review_status === "accepted" ? "good" : "bad")));
        var note = mk("input", null, "note"); note.setAttribute("placeholder", "note (optional)"); note.value = x.review_note || "";
        var ok = mk("button", "Accept", "ok"), no = mk("button", "Reject", "bad");
        ok.onclick = function () { decideFlag(x, "accepted", note, [ok, no]); }; no.onclick = function () { decideFlag(x, "rejected", note, [ok, no]); };
        d.appendChild(note); d.appendChild(ok); d.appendChild(no); tr.appendChild(d);
        t.appendChild(tr);
      });
      box.appendChild(t);
    });
  }
  function decideFlag(x, decision, noteEl, btns) {
    btns.forEach(function (b) { b.disabled = true; });
    A("att_review", { checkin_id: x.checkin_id, decision: decision, note: noteEl.value }).then(function (r) {
      if (!r.ok) { btns.forEach(function (b) { b.disabled = false; }); return msg("flagMsg", "Could not save: " + (r.error || r.code || "error"), "err"); }
      loadFlagged().then(function () { msg("flagMsg", (x.name || x.student_id) + ": " + (decision === "accepted" ? "accepted" : "rejected") + ". " + $("flagMsg").textContent, "ok"); });
    });
  }

  // ---------- roster: every student x every lecture ----------
  var R = { d: null };
  var fDay = new Intl.DateTimeFormat("en-GB", { timeZone: CFG.TZ, weekday: "short", day: "2-digit", month: "short" });
  var fDate = new Intl.DateTimeFormat("en-CA", { timeZone: CFG.TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  var fTime = new Intl.DateTimeFormat("en-GB", { timeZone: CFG.TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  function loadRoster() {
    msg("rosMsg", "Loading...");
    // Always fetch plenty of sessions; "show last N" is applied after same-day sessions are merged into one lecture.
    A("att_roster", { course: $("rosCourse").value, limit: 200 }).then(function (r) {
      if (!r.ok) return msg("rosMsg", "Could not load: " + (r.code || "error"), "err");
      R.d = r;
      var sel = $("rosCourse"), keep = sel.value; clear(sel);
      var all = mk("option", "All courses"); all.value = ""; sel.appendChild(all);
      (r.courses || []).forEach(function (c) { var o = mk("option", c); o.value = c; sel.appendChild(o); });
      sel.value = keep;
      renderRoster();
    });
  }
  // One lecture = one course on one (Cairo) day, however many sessions were started for it.
  function rosterModel() {
    var d = R.d, q = $("rosSearch").value.trim().toLowerCase(), lim = Number($("rosLimit").value) || 30;
    var groups = [], idx = {};
    d.sessions.forEach(function (x) {
      var k = (x.course || "") + "|" + fDate.format(new Date(x.start_utc));
      if (!(k in idx)) { idx[k] = groups.length; groups.push({ start_utc: x.start_utc, course: x.course, ids: {} }); }
      groups[idx[k]].ids[x.session_id] = 1;
    });
    groups = groups.slice(-lim);
    var gOf = {}; groups.forEach(function (g, i) { Object.keys(g.ids).forEach(function (id) { gOf[id] = i; }); });
    var here = {}, rej = {}; // "groupIndex|studentId" -> attended / rejected by the teacher (counted absent, D20)
    d.marks.forEach(function (m) { if (m[0] in gOf) here[gOf[m[0]] + "|" + m[1]] = true; });
    (d.rejected || []).forEach(function (m) { if (m[0] in gOf) rej[gOf[m[0]] + "|" + m[1]] = true; });
    var blk = {}; (d.blocked || []).forEach(function (m) { if (m[0] in gOf) blk[gOf[m[0]] + "|" + m[1]] = true; });
    var rows = d.students.filter(function (s) { return !q || String(s.student_id).toLowerCase().indexOf(q) >= 0 || String(s.name || "").toLowerCase().indexOf(q) >= 0; })
      .map(function (s) {
        var cells = groups.map(function (g, i) { var k = i + "|" + s.student_id; return here[k] ? true : rej[k] ? "rej" : blk[k] ? "blk" : false; });   // a same-day phone or hand check-in wins over a rejected one
        var n = cells.filter(function (c) { return c === true; }).length;
        return { id: s.student_id, name: s.name || "", cells: cells, n: n, pct: groups.length ? Math.round(100 * n / groups.length) : 0 };
      }).sort(function (a, b) { return (a.name || "\uffff").localeCompare(b.name || "\uffff") || String(a.id).localeCompare(String(b.id)); });
    return { sessions: groups, rows: rows };
  }
  function renderRoster() {
    var box = $("rosTable"); clear(box);
    var m = rosterModel();
    msg("rosMsg", m.rows.length + " student" + (m.rows.length === 1 ? "" : "s") + " · " + m.sessions.length + " lecture" + (m.sessions.length === 1 ? "" : "s") + " · ✓ = present · ✗ = rejected · ? = phone did not match, waiting in Needs review (both counted absent)");
    if (!m.rows.length) return;
    var t = mk("table", null, "ros"), h = mk("tr");
    h.appendChild(mk("th", "Student", "l")); h.appendChild(mk("th", "Attended")); h.appendChild(mk("th", "%"));
    m.sessions.forEach(function (x) {
      var th = mk("th", fDay.format(new Date(x.start_utc))); th.appendChild(mk("small", x.course || "")); h.appendChild(th);
    });
    t.appendChild(h);
    m.rows.forEach(function (r) {
      var tr = mk("tr"), td0 = mk("td", null, "l");
      td0.appendChild(mk("b", r.name || "(no name)")); td0.appendChild(mk("small", String(r.id))); tr.appendChild(td0);
      tr.appendChild(mk("td", r.n + " / " + m.sessions.length)); tr.appendChild(mk("td", r.pct + "%"));
      r.cells.forEach(function (c) {
        if (c === "blk") { var y = mk("td", "?", "abs blkc"); y.setAttribute("title", "Phone did not match: counted absent until accepted in Needs review"); tr.appendChild(y); }
        else if (c === "rej") { var x = mk("td", "\u2717", "abs rejc"); x.setAttribute("title", "Rejected by the teacher: counted absent"); tr.appendChild(x); }
        else tr.appendChild(c ? mk("td", "\u2713", "pre") : mk("td", "\u2013", "abs"));
      });
      t.appendChild(tr);
    });
    box.appendChild(t);
  }
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportRoster() {
    if (!R.d) return msg("rosMsg", "Nothing loaded yet.", "err");
    var m = rosterModel();
    var head = ["student_id", "name", "present", "total", "percent"].concat(m.sessions.map(function (x) { return fDate.format(new Date(x.start_utc)) + " " + (x.course || ""); }));
    var lines = [head.map(csvCell).join(",")];
    m.rows.forEach(function (r) {
      lines.push([r.id, r.name, r.n, m.sessions.length, r.pct].concat(r.cells.map(function (c) { return c === true ? "Present" : c === "rej" ? "Absent (rejected)" : c === "blk" ? "Absent (waiting for review)" : "Absent"; })).map(csvCell).join(","));
    });
    var blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = "roster_" + fDate.format(new Date()) + ".csv"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    msg("rosMsg", "Downloaded.", "ok");
  }

  // ---------- CSV ----------
  function exportCSV(sid, msgId) {
    sid = typeof sid === "string" ? sid : S.sess; msgId = msgId || "csvMsg";
    A("att_export", { session_id: sid }).then(function (r) {
      if (!r.ok) return msg(msgId, "Export failed: " + (r.code || "error"), "err");
      var blob = new Blob(["\ufeff" + r.csv], { type: "text/csv;charset=utf-8" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = "attendance_" + (sid || "session") + ".csv"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      msg(msgId, "Downloaded.", "ok");
    });
  }

  // ---------- calibration ----------
  function calibrate() {
    var room = $("calRoom").value.trim();
    if (!room) return msg("calMsg", "Type the room name first (for example Hall B).", "err");
    if (!navigator.geolocation) return msg("calMsg", "Location is not available on this device.", "err");
    var N = 10, got = [], tries = 0;
    wait($("calBtn"), true);
    (function next() {
      if (got.length >= N || tries >= N + 6) return finish();
      tries++; msg("calMsg", "Reading " + (got.length + 1) + " of " + N + "…");
      navigator.geolocation.getCurrentPosition(function (p) {
        got.push({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: p.timestamp });
        setTimeout(next, 1000);
      }, function (e) {
        if (e && e.code === 1) { wait($("calBtn"), false); return msg("calMsg", "Location permission denied.", "err"); }
        setTimeout(next, 1000);
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 });
    })();
    function finish() {
      if (got.length < 5) { wait($("calBtn"), false); return msg("calMsg", "Only " + got.length + " usable readings. Try again outdoors/near a window.", "err"); }
      var accs = got.map(function (g) { return g.acc; }).sort(function (a, b) { return a - b; }), med = accs[Math.floor(accs.length / 2)];
      A("att_calibrate_room", { name: room, samples: got.map(function (g) { return { lat: g.lat, lng: g.lng, acc: g.acc }; }) }).then(function (r) {
        wait($("calBtn"), false);
        if (!r.ok) return msg("calMsg", "Save failed: " + (r.code || "error"), "err");
        loadRooms();
        msg("calMsg", "Saved " + got.length + " readings for " + room + ". Median accuracy " + Math.round(med) + " m" + (med > CFG.GEO_WEAK_ACC_M ? " (weak: retry in a better spot)" : "") + ".", med > CFG.GEO_WEAK_ACC_M ? "err" : "ok");
      });
    }
  }

  // ---------- history: past sessions, per-session check-ins, accept / reject ----------
  var H = { items: [], cursor: null, sel: null, rows: [], users: null };
  var fWhen = new Intl.DateTimeFormat("en-GB", { timeZone: CFG.TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  function when(iso) { var d = new Date(iso); return isNaN(d) ? "" : fWhen.format(d); }
  var WARN = { GEO_UNAVAILABLE: 1, GEO_SKIPPED: 1, GEO_WEAK: 1, GEO_UPGRADED: 1, POSSIBLE_SAME_PHONE: 1, GEO_DENIED: 1, GEO_FAR: 1, IDENTICAL_COORDS: 1, REPEATED: 1 };
  // D28: notes, not problems (grey); only SAME_DEVICE_TWO_IDS (and old device codes) stay red.
  var SOFTTAG = { NEW_DEVICE: 1, SAME_PHONE_MULTI_ID: 1 };
  function tagClass(c) { return "tag " + (SOFTTAG[c] ? "soft" : WARN[c] ? "warn" : "bad"); }
  function tagFor(code) { return code === "MANUAL" ? mk("span", "Entered by hand", "tag good") : mk("span", flagText(code), tagClass(code)); }
  function isFlagged(r) { return String(r.flags || "").split(",").some(function (c) { return c && c !== "MANUAL"; }); }
  function geoTags(g) { var td = mk("td"); Object.keys(g || {}).forEach(function (k) { if (g[k]) td.appendChild(mk("span", k.replace("GEO_", "") + " " + g[k], "tag " + (WARN[k] ? "warn" : "bad"))); }); return td; }
  function showHisList() { $("hisList").hidden = false; $("hisDetail").hidden = true; H.sel = null; }
  function fillHisUsers() {
    if (S.role !== "admin" || H.users) return Promise.resolve();
    return A("att_users", {}).then(function (r) {
      if (!r.ok) return;
      H.users = r.users; var sel = $("hisUser"), keep = sel.value;
      var a = mk("option", "Admin (legacy sessions)"); a.value = "ADMIN"; sel.appendChild(a);
      r.users.forEach(function (u) { var o = mk("option", u.name + (u.status === "active" ? "" : " (disabled)")); o.value = u.user_id; sel.appendChild(o); });
      sel.value = keep;
    });
  }
  function loadHistory(reset) {
    if (reset) { H.items = []; H.cursor = null; }
    msg("hisMsg", "Loading…");
    var p = { limit: 30 };
    if (H.cursor) p.cursor = H.cursor;
    if ($("hisCourse").value.trim()) p.course = $("hisCourse").value.trim();
    if ($("hisFrom").value) p.from = $("hisFrom").value;
    if ($("hisTo").value) p.to = $("hisTo").value;
    if (S.role === "admin" && $("hisUser").value) p.user_id = $("hisUser").value;
    A("att_sessions", p).then(function (r) {
      if (!r.ok) return msg("hisMsg", "Could not load: " + (r.error || r.code || "error"), "err");
      H.items = H.items.concat(r.sessions || []); H.cursor = r.next_cursor || null;
      $("hisMore").hidden = !H.cursor;
      msg("hisMsg", H.items.length ? H.items.length + " lecture" + (H.items.length === 1 ? "" : "s") + (H.cursor ? " shown (more below)" : "") : "No lectures match.");
      renderHistory();
    });
  }
  function renderHistory() {
    var box = $("hisTable"); clear(box);
    if (!H.items.length) return;
    var adm = S.role === "admin", t = mk("table", null, "his"), h = mk("tr");
    ["When", "Course", "Room"].concat(adm ? ["Teacher"] : []).concat(["Present", "Unusual", "Still to decide", "Location problems", ""]).forEach(function (x) { h.appendChild(mk("th", x)); });
    t.appendChild(h);
    H.items.forEach(function (x) {
      var tr = mk("tr");
      tr.appendChild(mk("td", when(x.start_utc))); tr.appendChild(mk("td", x.course || "")); tr.appendChild(mk("td", x.room_name || ""));
      if (adm) tr.appendChild(mk("td", x.owner_name || x.owner_user_id || ""));
      tr.appendChild(mk("td", String(x.present | 0), "n")); tr.appendChild(mk("td", String(x.flagged | 0), "n")); tr.appendChild(mk("td", String(x.unreviewed | 0), "n"));
      tr.appendChild(geoTags(x.geo));
      var td = mk("td"), b = mk("button", "Open"); b.onclick = function () { openDetail(x.session_id); }; td.appendChild(b); tr.appendChild(td);
      t.appendChild(tr);
    });
    box.appendChild(t);
  }
  function openDetail(id) {
    $("hisList").hidden = true; $("hisDetail").hidden = false; H.sel = id; H.rows = [];
    $("detTitle").textContent = "Loading…"; $("detSummary").textContent = ""; clear($("detTable")); msg("detMsg", "");
    A("att_session_detail", { session_id: id }).then(function (r) {
      if (!r.ok) { msg("detMsg", "Could not load: " + (r.error || r.code || "error"), "err"); $("detTitle").textContent = "Session"; return; }
      var s = r.session, t = r.summary || {};
      H.rows = r.checkins || [];
      $("detTitle").textContent = (s.course || "") + " · " + (s.room_name || "") + " · " + when(s.start_utc) + (S.role === "admin" ? " · " + (s.owner_name || s.owner_user_id || "") : "");
      $("detSummary").textContent = (t.present | 0) + " present · " + (t.flagged | 0) + " looked unusual · " + (t.unreviewed | 0) + " still to decide" + ((t.rejected | 0) ? " · " + t.rejected + " rejected (counted absent)" : "") + ((t.blocked | 0) ? " · " + t.blocked + " phone did not match (absent until accepted)" : "");
      renderDetail();
    });
  }
  function renderDetail() {
    var box = $("detTable"); clear(box);
    var only = $("detFlagOnly").checked, list = H.rows.filter(function (r) { return !only || isFlagged(r); });
    if (!list.length) return msg("detMsg", H.rows.length ? "Nothing unusual in this lecture." : "Nobody checked in to this lecture.");
    msg("detMsg", list.length + " check-in" + (list.length === 1 ? "" : "s"));
    var t = mk("table", null, "his"), h = mk("tr");
    ["Time", "Student", "Unusual", "Distance", "Accuracy", "Location", "Review", "Decision"].forEach(function (x) { h.appendChild(mk("th", x)); });
    t.appendChild(h);
    list.forEach(function (r) {
      var tr = mk("tr", null, r.review_status === "rejected" ? "rej" : "");
      tr.appendChild(mk("td", when(r.server_utc)));
      var s = mk("td"); s.appendChild(mk("b", r.name || "(no name)")); s.appendChild(mk("div", String(r.student_id), "msg")); tr.appendChild(s);
      var f = mk("td"); String(r.flags || "").split(/[\s,;|]+/).filter(Boolean).forEach(function (c) { f.appendChild(tagFor(c)); }); tr.appendChild(f);
      tr.appendChild(mk("td", r.dist_m == null ? "" : Math.round(r.dist_m) + " m", "n")); tr.appendChild(mk("td", r.acc == null ? "" : Math.round(r.acc) + " m", "n"));
      tr.appendChild(mk("td", r.geo_reason || ""));
      var rv = mk("td");
      if (r.review_status) { rv.appendChild(mk("span", r.review_status === "rejected" ? "rejected \u00b7 counted absent" : r.review_status, "tag " + (r.review_status === "accepted" ? "good" : "bad"))); if (r.review_note) rv.appendChild(mk("div", r.review_note, "msg")); if (r.reviewed_by_name || r.reviewed_at) rv.appendChild(mk("div", (r.reviewed_by_name || "") + (r.reviewed_at ? " · " + when(r.reviewed_at) : ""), "msg")); }
      else rv.appendChild(mk("span", isFlagged(r) ? "to review" : "", "msg"));
      tr.appendChild(rv);
      var d = mk("td", null, "dec"), note = mk("input", null, "note"); note.setAttribute("placeholder", "note (optional)"); note.value = r.review_note || "";
      var ok = mk("button", "Accept", "ok"), no = mk("button", "Reject", "bad");
      ok.onclick = function () { review(r, "accepted", note, [ok, no]); }; no.onclick = function () { review(r, "rejected", note, [ok, no]); };
      d.appendChild(note); d.appendChild(ok); d.appendChild(no); tr.appendChild(d);
      t.appendChild(tr);
    });
    box.appendChild(t);
  }
  function review(r, decision, noteEl, btns) {
    btns.forEach(function (b) { b.disabled = true; });
    A("att_review", { checkin_id: r.checkin_id, decision: decision, note: noteEl.value }).then(function (x) {
      if (!x.ok) { btns.forEach(function (b) { b.disabled = false; }); return msg("detMsg", "Could not save: " + (x.error || x.code || "error"), "err"); }
      r.review_status = x.review_status; r.review_note = x.review_note; r.reviewed_by = x.reviewed_by; r.reviewed_by_name = x.reviewed_by_name; r.reviewed_at = x.reviewed_at;
      renderDetail(); msg("detMsg", "Saved: " + r.student_id + " " + decision + ".", "ok");
    });
  }

  // ---------- admin: all sessions overview ----------
  function geoLine(g) { return Object.keys(g || {}).filter(function (k) { return g[k]; }).map(function (k) { return k.replace("GEO_", "") + " " + g[k]; }).join(" · "); }
  function loadOverview() {
    msg("ovMsg", "Loading…");
    var p = {}; if ($("ovFrom").value) p.from = $("ovFrom").value; if ($("ovTo").value) p.to = $("ovTo").value;
    A("att_overview", p).then(function (r) {
      if (!r.ok) return msg("ovMsg", "Could not load: " + (r.error || r.code || "error"), "err");
      msg("ovMsg", "");
      var tot = r.totals || {}, box = $("ovTotals"); clear(box);
      [["Lectures", tot.sessions], ["Present", tot.present], ["Unusual", tot.flagged], ["Still to decide", tot.unreviewed]].forEach(function (x) {
        var c = mk("div", null, "stat"); c.appendChild(mk("b", String(x[1] | 0))); c.appendChild(mk("span", x[0])); box.appendChild(c);
      });
      var gl = geoLine(tot.geo); if (gl) box.appendChild(mk("div", "Location problems: " + gl, "msg"));
      ovTable($("ovUsers"), r.by_user || [], "Teacher", function (b) { return b.name + (b.status === "active" ? "" : " (disabled)"); }, function (b) { openHistory({ user: b.user_id }); });
      ovTable($("ovDays"), r.by_day || [], "Day (UTC)", function (b) { return b.day; }, function (b) { openHistory({ from: b.day, to: b.day }); });
    });
  }
  function ovTable(box, rows, first, label, open) {
    clear(box);
    if (!rows.length) return box.appendChild(mk("div", "Nothing in this range.", "msg"));
    var t = mk("table", null, "his"), h = mk("tr");
    [first, "Lectures", "Present", "Unusual", "Still to decide", "Location problems", ""].forEach(function (x) { h.appendChild(mk("th", x)); }); t.appendChild(h);
    rows.forEach(function (b) {
      var tr = mk("tr"); tr.appendChild(mk("td", label(b)));
      [b.sessions, b.present, b.flagged, b.unreviewed].forEach(function (n) { tr.appendChild(mk("td", String(n | 0), "n")); });
      tr.appendChild(geoTags(b.geo));
      var td = mk("td"), btn = mk("button", "Lectures"); btn.onclick = function () { open(b); }; td.appendChild(btn); tr.appendChild(td); t.appendChild(tr);
    });
    box.appendChild(t);
  }
  function openHistory(f) {
    H.pending = f; tab("history");
  }

  // ---------- admin: teacher accounts ----------
  function loadUsers() {
    msg("userMsg", "Loading…");
    A("att_users", {}).then(function (r) {
      if (!r.ok) return msg("userMsg", "Could not load: " + (r.error || r.code || "error"), "err");
      msg("userMsg", r.users.length ? "" : "No teacher accounts yet. Create the first one above.");
      H.users = null;   // history's teacher filter is rebuilt next time
      var box = $("userList"); clear(box);
      if (!r.users.length) return;
      var t = mk("table", null, "his"), h = mk("tr");
      ["Name", "ID", "Status", "Created", "Last login", ""].forEach(function (x) { h.appendChild(mk("th", x)); }); t.appendChild(h);
      r.users.forEach(function (u) {
        var on = u.status === "active", tr = mk("tr");
        tr.appendChild(mk("td", u.name)); tr.appendChild(mk("td", u.user_id)); tr.appendChild(mk("td", on ? "active" : "disabled", on ? "" : "pill-off"));
        tr.appendChild(mk("td", when(u.created_at))); tr.appendChild(mk("td", u.last_login ? when(u.last_login) : "never"));
        var td = mk("td"), ren = mk("button", "Rename"), tog = mk("button", on ? "Disable" : "Enable", on ? "bad" : "ok"), rst = mk("button", "Reset password");
        ren.onclick = function () { var n = prompt("New name for " + u.name, u.name); if (n && n.trim() && n.trim() !== u.name) userCall("att_user_update", { user_id: u.user_id, name: n.trim() }); };
        tog.onclick = function () { if (!on || confirm("Disable " + u.name + "? They are signed out within a minute.")) userCall("att_user_update", { user_id: u.user_id, status: on ? "disabled" : "active" }); };
        rst.onclick = function () { if (confirm("Reset the password of " + u.name + "? Their current password and sessions stop working.")) userCall("att_user_reset", { user_id: u.user_id }, "Password reset"); };
        [ren, tog, rst].forEach(function (b) { td.appendChild(b); }); tr.appendChild(td); t.appendChild(tr);
      });
      box.appendChild(t);
    });
  }
  function userCall(action, payload, what) {
    A(action, payload).then(function (r) {
      if (!r.ok) return msg("userMsg", "Failed: " + (r.error || r.code || "error"), "err");
      if (r.password) showSecret(r.user.name + " · ID " + r.user.user_id, r.password, what || "Account created");
      else msg("userMsg", "Saved.", "ok");
      loadUsers();
    });
  }
  function showSecret(name, pw, what) {
    $("secretWho").textContent = what + " — " + name; $("secretPw").textContent = pw; $("secret").hidden = false;
    msg("userMsg", "");
  }
  function createUser() {
    var n = $("userName").value.trim();
    if (n.length < 2) return msg("userMsg", "Enter the teacher's name.", "err");
    wait($("userCreate"), true);
    A("att_user_create", { name: n }).then(function (r) {
      wait($("userCreate"), false);
      if (!r.ok) return msg("userMsg", "Failed: " + (r.error || r.code || "error"), "err");
      $("userName").value = ""; showSecret(r.user.name + " · ID " + r.user.user_id, r.password, "Account created"); loadUsers();
    });
  }
  function copySecret() {
    var pw = $("secretPw").textContent;
    function done(ok) { msg("userMsg", ok ? "Password copied." : "Could not copy: select it and copy by hand.", ok ? "ok" : "err"); }
    try { navigator.clipboard.writeText(pw).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
  }

  // ---------- boot ----------
  function boot() {
    $("loginBtn").onclick = function () { login(); };
    $("tok").addEventListener("keydown", function (e) { if (e.key === "Enter") login(); });
    $("hisGo").onclick = function () { showHisList(); loadHistory(true); };
    $("hisReset").onclick = function () { $("hisCourse").value = ""; $("hisFrom").value = ""; $("hisTo").value = ""; $("hisUser").value = ""; showHisList(); loadHistory(true); };
    $("hisMore").onclick = function () { loadHistory(false); };
    $("hisBack").onclick = function () { showHisList(); };
    $("detCsv").onclick = function () { if (H.sel) exportCSV(H.sel, "detMsg"); };
    $("detFlagOnly").addEventListener("change", renderDetail);
    $("ovGo").onclick = loadOverview;
    $("userCreate").onclick = createUser;
    $("userName").addEventListener("keydown", function (e) { if (e.key === "Enter") createUser(); });
    $("secretCopy").onclick = copySecret;
    $("secretDone").onclick = function () { $("secret").hidden = true; $("secretPw").textContent = ""; };
    $("logout").onclick = function () { logout(""); };
    $("startBtn").onclick = startSession;
    $("resumeBtn").onclick = function () { if (S.sess) showProjector(); };
    $("closeBtn").onclick = closeSession;
    $("extBtn").onclick = extendSession;
    $("csvBtn").onclick = function () { exportCSV(); };
    $("calBtn").onclick = calibrate;
    $("manSave").onclick = saveManual;
    $("manRefresh").onclick = loadManual;
    $("manSession").onchange = loadManualList;
    ["manId", "manName", "manNote"].forEach(function (i) { $(i).addEventListener("keydown", function (e) { if (e.key === "Enter") saveManual(); }); });
    $("manId").addEventListener("input", function () { $("manId").value = $("manId").value.replace(/\D/g, ""); });
    $("flagRefresh").onclick = loadFlagged;
    $("flagAll").addEventListener("change", loadFlagged);
    $("rosRefresh").onclick = loadRoster;
    $("rosCsv").onclick = exportRoster;
    $("rosCourse").onchange = loadRoster;
    $("rosLimit").onchange = function () { if (R.d) renderRoster(); else loadRoster(); };
    $("rosSearch").addEventListener("input", function () { if (R.d) renderRoster(); });
    $("fsBtn").onclick = function () { var d = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : (d.requestFullscreen && d.requestFullscreen())); };
    $("reqBtn").onclick = function () { hideProjector("requests"); };
    $("hideBtn").onclick = function () { hideProjector("session"); };
    Array.prototype.forEach.call(document.querySelectorAll("nav [data-tab]"), function (b) { b.onclick = function () { tab(b.getAttribute("data-tab")); }; });
    window.addEventListener("resize", function () { S.win = -1; });
    document.addEventListener("visibilitychange", function () { if (!document.hidden && !$("proj").hidden) wake(); });
    if (DEBUG) T.selfTest().then(function (ok) { console.assert(ok, "TOKEN VECTOR MISMATCH (spec section 2)"); if (ok) console.log("token vector OK"); });
    $("uid").value = ls("att_uid") || "";   // the teacher types the ID once per device
    var saved = ss("att_admin");
    if (saved) login(saved); else showLogin("");
  }
  boot();
})();
