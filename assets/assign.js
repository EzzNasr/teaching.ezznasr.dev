/* ==========================================================================
   assign.js — assignment submission engine for teaching.ezznasr.dev.

   Reads data-subject / data-lesson / data-mode off the mount container.
   data-mode is one of: "text" | "url" | "file" | "both" | "graded".

   Every submission is queued into localStorage ("teaching_pending_submissions",
   same bucket quiz.js uses) as a durability fallback, AND — when the Drive
   bridge endpoint below is configured — POSTed straight to the Apps Script
   Web App, which saves it into your Drive folder. Students only ever talk
   to this site and the Web App URL; they never see drive.google.com.

   DRIVE_ENDPOINT is baked in at build time by app_main.py's "Sync site
   assets" action (see modules/common.py sync_site_assets). If it's empty,
   url/file/both modes will queue locally but tell the student submission
   isn't fully wired up yet — set it up in the Quiz Maker app first.

   Login (v2): the free-typed name/email fields are gone. auth.js (must be
   loaded first — see assignment.html) gates entry with phone+password and
   hands back { student_id, student_name }, which now identifies every
   submission instead.

   Graded mode (new): a fifth submission type, alongside text/url/file/both
   rather than replacing them. Assignment Maker writes a
   <script type="application/json" id="assign-questions"> block into
   assignment.html (same convention as quiz.html's #quiz-data) containing
   { items: [...] } — each item is "mcq", "truefalse", or "match". Every
   item renders as a question with one or more <select> dropdowns in front
   of it (deliberately different from quiz.js's click-to-answer buttons —
   this mirrors how these question types are usually laid out on paper: a
   dropdown per line). Grading is entirely deterministic and happens
   client-side the instant the student submits — no server round trip
   needed to know the score, though the score is still POSTed up alongside
   the answer breakdown so it shows in the Submissions sheet/dashboard.
   ========================================================================== */

(function () {
  "use strict";

  var QUEUE_KEY = "teaching_pending_submissions";
  // Mirrors quiz.js's "last attempt" memory — lets other code on the page
  // (the video-lock script in assignment.html) know this lesson's
  // assignment has been submitted at least once, without re-deriving it
  // from the transient upload queue (which gets drained once synced).
  var LAST_SUBMISSION_PREFIX = "teaching_last_submission:";
  var DRIVE_ENDPOINT = "https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec";
  var MAX_FILE_BYTES = 15 * 1024 * 1024; // 15MB — keep well under Apps Script's request-size ceiling
  // Question text written by staff is HTML (for example <code>def</code>), but only plain formatting tags
  // survive: no attributes, no script, no images or frames. It is parsed in an inert <template>, then rebuilt
  // from fresh elements, so nothing in it can run. Keep this function identical in quiz.js and assign.js
  // (test R-SEC07 checks both).
  var SAFE_TAGS = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, CODE: 1, PRE: 1, KBD: 1, SUB: 1, SUP: 1, BR: 1, P: 1,
    SPAN: 1, SMALL: 1, MARK: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1 };
  var DROP_TAGS = { SCRIPT: 1, STYLE: 1, IFRAME: 1, FRAME: 1, OBJECT: 1, EMBED: 1, TEMPLATE: 1, NOSCRIPT: 1,
    TEXTAREA: 1, SVG: 1, MATH: 1, TITLE: 1, XMP: 1, NOEMBED: 1, NOFRAMES: 1, SELECT: 1, HEAD: 1 };
  function safeHtml(html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = String(html == null ? "" : html);
    var out = document.createDocumentFragment();
    (function copy(from, to) {
      for (var n = from.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) to.appendChild(document.createTextNode(n.nodeValue));
        else if (n.nodeType === 1) {
          var tag = String(n.nodeName).toUpperCase();
          if (DROP_TAGS[tag]) continue;
          if (SAFE_TAGS[tag]) { var e = document.createElement(tag.toLowerCase()); to.appendChild(e); copy(n, e); }
          else copy(n, to);
        }
      }
    })(tpl.content || tpl, out);
    return out;
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else if (k === "rich") node.appendChild(safeHtml(attrs[k]));
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      // null/undefined/false are skipped; DOM nodes pass through; anything else
      // (a number such as 0 or 123 that a Sheet cell turned into) is shown as
      // text instead of throwing inside appendChild.
      if (c === null || c === undefined || c === false) return;
      node.appendChild(
        typeof c === "object" && typeof c.nodeType === "number" ? c : document.createTextNode(String(c))
      );
    });
    return node;
  }

  function isoDate(d) {
    return d.toISOString().slice(0, 10);
  }

  function queueSubmission(payload) {
    try {
      var existing = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
      existing.push(payload);
      localStorage.setItem(QUEUE_KEY, JSON.stringify(existing));
      return true;
    } catch (e) {
      return false;
    }
  }

  // A record leaves the queue the moment the server confirms it. Whatever is
  // still queued was never confirmed, and is re-sent by resendPending() below.
  function dequeueSubmission(clientId) {
    if (!clientId) return;
    try {
      var q = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
      var keep = q.filter(function (r) { return !r || r.client_id !== clientId; });
      if (keep.length !== q.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(keep));
    } catch (e) { /* storage unavailable - nothing to clean */ }
  }

  function saveLastSubmission(subject, lesson, record) {
    try {
      localStorage.setItem(LAST_SUBMISSION_PREFIX + (subject || "?") + ":" + (lesson || "?"),
                            JSON.stringify(record));
    } catch (e) {
      /* localStorage unavailable — nothing to recover here */
    }
  }

  // FileReader is missing in iOS Lockdown Mode: fall back to arrayBuffer().
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      function viaBuffer() {
        var p = null;
        try {
          if (file && typeof file.arrayBuffer === "function") p = file.arrayBuffer();
          else if (typeof Response === "function") p = new Response(file).arrayBuffer();
        } catch (e) { p = null; }
        if (!p) { reject(new Error("Could not read the file.")); return; }
        p.then(function (buf) {
          var u = new Uint8Array(buf), s = "", i;
          for (i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
          resolve(btoa(s));
        }, function () { reject(new Error("Could not read the file.")); });
      }
      if (typeof FileReader === "undefined") { viaBuffer(); return; }
      try {
        var reader = new FileReader();
        reader.onload = function () {
          var result = String(reader.result || ""), comma = result.indexOf(",");
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = function () { viaBuffer(); };
        reader.readAsDataURL(file);
      } catch (e) { viaBuffer(); }
    });
  }

  // Unique id per submission. The server refuses a second row with the same
  // client_id, so re-sending the same record (auto-retry below, the
  // "Retry sending" button, or a double-click) can never create a duplicate.
  function newId() {
    try { if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID(); } catch (e) { /* fall through */ }
    return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  // Retries (same payload, same client_id) when the request never got a
  // usable answer: network drop / timeout, or Apps Script returning an
  // HTML page instead of JSON. Safe because the server dedupes on
  // client_id. A real server-side rejection ({ok:false}) is NOT retried —
  // with one exception: {ok:false, retryable:true} means the server's lock
  // was busy (a whole class saving at once). That is waited out for longer,
  // spread randomly so students don't all retry in the same second, and
  // onBusy() lets the page say "still saving" instead of showing an error.
  var RETRY_DELAYS = [1500, 4000];
  var BUSY_DELAYS = [2000, 5000, 10000, 20000];
  function postToDrive(payload, onBusy, tries) {
    tries = tries || { net: 0, busy: 0 };
    if (!DRIVE_ENDPOINT) return Promise.reject(new Error("not-configured"));
    function resendAfter(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); })
        .then(function () { return postToDrive(payload, onBusy, tries); });
    }
    function again(reason) {
      if (tries.net >= RETRY_DELAYS.length) throw reason;
      return resendAfter(RETRY_DELAYS[tries.net++]);
    }
    function busyAgain(reason) {
      if (tries.busy >= BUSY_DELAYS.length) throw reason;
      if (onBusy) { try { onBusy(); } catch (e) { /* display only */ } }
      return resendAfter(BUSY_DELAYS[tries.busy++] * (0.75 + Math.random() * 0.5));
    }
    return fetch(DRIVE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    })
      .then(function (resp) { return resp.text(); })
      .then(function (raw) { return { raw: raw }; }, function () { return { netFail: true }; })
      .then(function (r) {
        if (r.netFail) return again(new Error("Couldn't reach the server."));
        var data;
        try {
          data = JSON.parse(r.raw);
        } catch (e) {
          return again(new Error("The server sent back something unexpected. Please try again."));
        }
        if (data && data.ok === false && data.retryable) {
          return busyAgain(new Error(data.error || "The server is busy right now. Please try again."));
        }
        if (!data || !data.ok) throw new Error((data && data.error) || "Drive bridge rejected the request.");
        return data;
      });
  }

  // Is this saved sign-in still the live one? One account = one active sign-in: signing in on
  // another device replaces the token. After that, answers are still accepted but photos and
  // videos are refused. Asked before the student starts and again before anything is sent.
  // A network blip or an older server answers "valid", so this check can never block a student.
  function sessionStillValid(session) {
    if (!DRIVE_ENDPOINT || !session) return Promise.resolve(true);
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 8000) : null;
    return fetch(DRIVE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "check_session", student_id: session.student_id, session_token: session.session_token }),
      signal: ctl ? ctl.signal : undefined,
    }).then(function (r) { return r.json(); }).then(
      function (d) { if (timer) clearTimeout(timer); return !(d && d.ok === true && d.valid === false); },
      function () { if (timer) clearTimeout(timer); return true; }
    );
  }
  var SIGNED_OUT_MSG = "اتسجل خروجك لأن الحساب اتفتح على جهاز تاني. ادخل تاني — إجاباتك محفوظة. / You were signed out because this account was opened on another device. Sign in again — your answers are kept.";
  // The token to send NOW: the live one if the student signed in again since this page loaded.
  function freshToken(session) {
    try { var s = window.AuthEngine.getSession(); return (s && s.session_token) || session.session_token; }
    catch (e) { return session.session_token; }
  }
  function isSessionError(msg) { return /session|log in|sign in/i.test(String(msg || "")); }
  function lessonPathFromUrl() {
    // ".../lesson/assignment.html" and the clean address ".../lesson/assignment" are the same page: same key.
    var parts = location.pathname.split("/").filter(Boolean).filter(function (p) { return !/\.html?$/i.test(p); });
    if (parts.length && !/\.html?$/i.test(location.pathname) && /^(quiz|assignment|index)$/i.test(parts[parts.length - 1])) parts.pop();
    return parts.join("/");
  }
  // Tells the server (-> Telegram) how the photo uploads ended. The server counts the photos it
  // really holds, so the message is a confirmation, not a claim. Never blocks anything.
  function reportPhotos(session, lessonSlug, attemptId, expected, error) {
    try {
      postToDrive({ action: "report_photos", kind: "assignment", student_id: session.student_id, name: session.student_name,
        lesson: lessonSlug, lesson_path: lessonPathFromUrl(), attempt_id: attemptId, expected: expected, error: error ? (String(error) + " [" + (navigator.userAgent || "").replace(/^Mozilla\/5\.0 /, "").slice(0, 90) + "]") : "" })
        .catch(function () { /* the ping is optional */ });
    } catch (e) { /* the ping is optional */ }
  }

  // Re-sends records that are still in the queue (the server never confirmed
  // them), for THIS student only, oldest first, at most MAX_RESEND per page
  // load. Same client_id as the first try, so a copy that did land is dropped
  // by the server and can never become a second row.
  var MAX_RESEND = 10;
  function pendingFor(studentId) {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]").filter(function (r) {
        return r && r.client_id && r.student_id && String(r.student_id) === String(studentId) &&
          (r.type === "assignment" || r.type === "quiz");
      }).slice(0, MAX_RESEND);
    } catch (e) { return []; }
  }
  // P4-S1: uploads carry the live session so the server can tell a signed-in student from a bare phone
  // number. The token is attached at send time from the current session and is NEVER written into the
  // offline queue (a stored token would go stale and would sit in localStorage next to the answers).
  function withSession(session, payload) {
    if (session && session.session_token && !payload.session_token) payload.session_token = session.session_token;
    return payload;
  }

  // P4-S1 equations: typesets \( ... \) and \[ ... \] inside `node`. A page with no math loads nothing:
  // /assets/math-render.js (which in turn loads KaTeX) is fetched only the first time some text really
  // contains a delimiter. If it cannot load, the text stays exactly as written.
  var mathLoad = null;     // null until the first math text is seen, then { waiting: [nodes], failed: bool }
  function typeset(node) {
    try {
      if (!node) return;
      if (window.MathRender) { window.MathRender.render(node); return; }
      var t = node.textContent || "";
      if (t.indexOf("\\(") === -1 && t.indexOf("\\[") === -1) return;
      if (mathLoad) { if (!mathLoad.failed) mathLoad.waiting.push(node); return; }
      mathLoad = { waiting: [node], failed: false };
      var s = document.createElement("script");
      s.src = "/assets/math-render.js";
      s.async = true;
      s.onload = function () {
        var list = mathLoad.waiting; mathLoad.waiting = [];
        if (!window.MathRender) { mathLoad.failed = true; return; }
        list.forEach(function (n) { try { window.MathRender.render(n); } catch (e) { /* leave as written */ } });
      };
      s.onerror = function () { mathLoad.waiting = []; mathLoad.failed = true; };
      (document.head || document.documentElement).appendChild(s);
    } catch (e) { /* equations are optional; never break the page over one */ }
  }

  function resendPending(session, notify) {
    var list = pendingFor(session.student_id);
    if (!list.length) return Promise.resolve(0);
    notify({ state: "sending", count: list.length });
    var sent = 0, failed = 0;
    return list.reduce(function (chain, rec) {
      return chain.then(function () {
        var action = rec.type === "quiz" ? "upload_quiz_result" : "upload_submission";
        return postToDrive(withSession(session, Object.assign({}, rec, { action: action }))).then(
          function () { dequeueSubmission(rec.client_id); sent++; },
          function () { failed++; }
        );
      });
    }, Promise.resolve()).then(function () {
      notify({ state: failed ? "failed" : "done", sent: sent, failed: failed });
      return sent;
    });
  }
  // A one-line notice above the page while earlier unsent work is being re-sent.
  function showResendNotice(root, session) {
    if (!root.parentNode || !pendingFor(session.student_id).length) return;
    var box = el("div", { class: "qz-progress", role: "status", dir: "auto" }, []);
    root.parentNode.insertBefore(box, root);
    resendPending(session, function (s) {
      if (s.state === "sending") box.textContent = "\u0641\u064a \u0648\u0627\u062c\u0628 \u0644\u0633\u0647 \u0645\u0627 \u0627\u062a\u0628\u0639\u062a\u0634 \u2014 \u0628\u0646\u0628\u0639\u062a\u0647 \u062f\u0644\u0648\u0642\u062a\u064a\u2026 / Sending your earlier work\u2026";
      else if (s.state === "done") { box.textContent = "\u062a\u0645 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0648\u0627\u062c\u0628 \u2713 / Earlier work sent \u2713"; setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 6000); }
      else { box.className = "qz-error"; box.textContent = "\u0627\u0644\u0648\u0627\u062c\u0628 \u0644\u0633\u0647 \u0645\u0627 \u0627\u062a\u0628\u0639\u062a\u0634 \u2014 \u0647\u0646\u062d\u0627\u0648\u0644 \u062a\u0627\u0646\u064a \u0644\u0645\u0627 \u062a\u0641\u062a\u062d \u0623\u064a \u062f\u0631\u0633 / Earlier work hasn\u2019t been sent yet. It stays on this device and will retry next time you open a lesson page."; }
    });
  }

  function loadGradedQuestions() {
    var node = document.querySelector("#assign-questions");
    if (!node) return null;
    try {
      var data = JSON.parse(node.textContent);
      return (data && Array.isArray(data.items)) ? data : null;
    } catch (e) {
      return null;
    }
  }

  // First option is always the unanswered placeholder (value ""), so a
  // student can't accidentally submit with a dropdown left at its default
  // — onSubmit below checks for value === "" to catch that.
  function buildSelect(options, placeholder) {
    var sel = el("select", { class: "qz-select" }, [
      el("option", { value: "" }, [placeholder || "Choose\u2026"]),
    ].concat(options.map(function (opt) { return el("option", { value: opt }, [opt]); })));
    return sel;
  }

  // Photo answers ("written" items). capture.js is loaded on demand so assignment
  // pages generated before it existed keep working untouched.
  function loadCapture() {
    if (window.TeachingCapture) return Promise.resolve(window.TeachingCapture);
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "/assets/capture.js?v=20261125";
      s.onload = function () { window.TeachingCapture ? resolve(window.TeachingCapture) : reject(new Error("camera tools missing")); };
      s.onerror = function () { reject(new Error("Couldn't load the camera tools. Check your connection and refresh the page.")); };
      document.head.appendChild(s);
    });
  }


  // Full-screen "do not close this page" screen (upload-guard.js). Fetched in the background when the
  // page mounts, so it is ready the moment a student presses Submit. If it can't load, every upload
  // works exactly as before (the no-op handle below).
  var GUARD_LIB = null;
  function prefetchGuard() {
    if (window.UploadGuard) { GUARD_LIB = window.UploadGuard; return; }
    try {
      var s = document.createElement("script");
      s.src = "/assets/upload-guard.js?v=20261125";
      s.onload = function () { GUARD_LIB = window.UploadGuard || null; };
      document.head.appendChild(s);
    } catch (e) { /* uploads still work without the screen */ }
  }
  function beginGuard(opts) {
    if (GUARD_LIB) { try { return GUARD_LIB.begin(opts); } catch (e) { /* fall through */ } }
    var n = { set: function () { return n; }, busy: function () { return n; }, success: function () { return n; }, fail: function () { return n; }, close: function () { return n; } };
    return n;
  }

  function mount(rootSelector) {
    var root = document.querySelector(rootSelector);
    if (!root) return;
    prefetchGuard();

    var subject = root.getAttribute("data-subject") || null;
    var lesson = root.getAttribute("data-lesson") || null;
    var mode = root.getAttribute("data-mode") || "text";

    if (!window.AuthEngine) {
      root.textContent = "Sign-in couldn't load. Refresh the page to try again.";
      return;
    }

    function onSession(session) {
      root.innerHTML = "";
      root.appendChild(el("p", { class: "qz-progress" }, ["…"]));
      sessionStillValid(session).then(function (ok) {
        if (!ok) { signedOut(); return; }
        root.innerHTML = "";
        showResendNotice(root, session);
        if (mode === "graded") startGraded(session);
        else startAssignment(session);
      });
    }
    // The saved sign-in was replaced (account opened on another device): drop it and show the
    // sign-in form again, so nothing is filled in only to fail later on photos.
    function signedOut() {
      try { window.AuthEngine.clearSession(); } catch (e) { /* nothing to clear */ }
      if (root.parentNode) root.parentNode.insertBefore(el("div", { class: "qz-error", role: "alert", dir: "auto" }, [SIGNED_OUT_MSG]), root);
      window.AuthEngine.mount(rootSelector, onSession);
    }
    window.AuthEngine.mount(rootSelector, onSession);

    function startGraded(session) {
      var data = loadGradedQuestions();
      if (!data || !data.items.length) {
        root.innerHTML = "";
        root.appendChild(el("div", { class: "qz-error" }, [
          "This assignment doesn't have any graded questions configured yet.",
        ]));
        return;
      }

      var state = { submitted: false, score: 0, total: 0, answers: [], record: null, syncStatus: null, widgets: {}, photoError: "", photoStatus: null };
      var DRAFT_KEY = "teaching_hw_answers:" + session.student_id + ":" + (lesson || "");
      render();

      function render() { renderPage(); typeset(root); }

      function renderPage() {
        root.innerHTML = "";
        if (state.submitted) { renderResult(); return; }
        renderForm();
      }

      function renderForm() {
        var errorMsg = el("div", { class: "qz-error" });
        var itemsWrap = el("div", {});
        var entries = []; // { item, select } for mcq/truefalse, { item, rowSelects } for match

        data.items.forEach(function (item) {
          var block = el("div", { class: "qz-graded-item" }, [
            el("p", { class: "qz-question", rich: item.prompt }),
          ]);

          if (item.type === "mcq") {
            if (item.correct.length > 1) {
              var checks = item.options.map(function (opt) {
                var cb = el("input", { type: "checkbox", value: opt });
                var label = el("label", { class: "qz-graded-check" }, [cb, " " + opt]);
                return { opt: opt, cb: cb, label: label };
              });
              checks.forEach(function (c) { block.appendChild(el("div", { class: "qz-graded-row" }, [c.label])); });
              entries.push({ item: item, checks: checks });
            } else {
              var sel = buildSelect(item.options);
              block.appendChild(el("div", { class: "qz-graded-row" }, [sel]));
              entries.push({ item: item, select: sel });
            }
          } else if (item.type === "truefalse") {
            var sel = buildSelect(["True", "False"]);
            block.appendChild(el("div", { class: "qz-graded-row" }, [sel]));
            entries.push({ item: item, select: sel });
          } else if (item.type === "written") {
            // Answered on paper: the student photographs it. Not auto-graded.
            block.appendChild(el("p", { class: "qz-lede" }, ["Write your answer on paper, then take a clear photo of it" +
              (item.max_marks ? " (" + item.max_marks + " mark" + (item.max_marks > 1 ? "s" : "") + ")" : "") + "."]));
            var slot = el("div", {}, [el("p", { class: "qz-progress" }, ["Loading camera tools\u2026"])]);
            block.appendChild(slot);
            (function (itm, holder) {
              loadCapture().then(function (cap) {
                var w = cap.createWidget({ key: "teaching_hw_draft:" + session.student_id + ":" + (lesson || "") + ":" + itm.id, max: itm.max_images || 3 });
                state.widgets[itm.id] = w; holder.innerHTML = ""; holder.appendChild(w.el);
              }, function (e) { holder.innerHTML = ""; holder.appendChild(el("div", { class: "qz-error" }, [e.message])); });
            })(item, slot);
            entries.push({ item: item, written: true });
          } else if (item.type === "match") {
            var rowSelects = [];
            (item.rows || []).forEach(function (row) {
              var rsel = buildSelect(item.options);
              rowSelects.push(rsel);
              block.appendChild(el("div", { class: "qz-graded-row" }, [
                el("span", { class: "qz-graded-row__label" }, [row.label]),
                rsel,
              ]));
            });
            entries.push({ item: item, rowSelects: rowSelects });
          }

          itemsWrap.appendChild(block);
        });

        // Answers are kept on this device as the student works, so being signed out and back in
        // (or a reload) does not lose them.
        function saveDraft() {
          try {
            localStorage.setItem(DRAFT_KEY, JSON.stringify(entries.map(function (e) {
              if (e.written) return null;
              if (e.checks) return e.checks.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.opt; });
              return e.select ? e.select.value : e.rowSelects.map(function (rs) { return rs.value; });
            })));
          } catch (er) { /* no storage: no draft */ }
        }
        try {
          var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
          if (Array.isArray(d) && d.length === entries.length) {
            entries.forEach(function (e, i) {
              var v = d[i];
              if (e.written || v == null) return;
              if (e.checks) e.checks.forEach(function (c) { c.cb.checked = v.indexOf(c.opt) !== -1; });
              else if (e.select) e.select.value = v;
              else e.rowSelects.forEach(function (rs, k) { rs.value = v[k] || ""; });
            });
          }
        } catch (er) { /* no draft */ }
        itemsWrap.addEventListener("change", saveDraft);

        var submitBtn = el("button", { class: "qz-next", type: "button" }, ["Submit assignment \u2192"]);
        submitBtn.addEventListener("click", function () { onSubmit(); });

        function onSubmit() {
          var incomplete = entries.some(function (e) {
            if (e.written) return false;                      // photos are optional to attach, and never block the submission (sent after it)
            if (e.checks) return !e.checks.some(function (c) { return c.cb.checked; });
            return e.select ? e.select.value === "" : e.rowSelects.some(function (rs) { return rs.value === ""; });
          });
          if (incomplete) {
            errorMsg.textContent = "Please answer every question before submitting.";
            return;
          }
          errorMsg.textContent = "";
          submitBtn.disabled = true;
          // Same check as at page load, right before sending: if the account was opened elsewhere
          // in the meantime, stop HERE (answers kept) instead of submitting and losing the photos.
          sessionStillValid(session).then(function (ok) {
            if (ok) { grade(entries); return; }
            saveDraft();
            signedOut();
          });
        }

        var card = el("div", { class: "qz-card frame" }, [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          el("div", { class: "qz-verdict" }, [
            el("span", { class: "qz-verdict__explain" }, ["Signed in as " + session.student_name]),
          ]),
          itemsWrap,
          errorMsg,
          el("div", { class: "qz-actions" }, [submitBtn]),
        ]);
        root.appendChild(card);
      }

      function grade(entries) {
        var score = 0, total = 0, answers = [];

        entries.forEach(function (e) {
          var item = e.item;
          if (e.written) {
            var w = state.widgets[item.id], n = w ? w.count() : 0, max = Math.max(1, Math.floor(Number(item.max_marks)) || 1);
            // Written answers never count in score/total at submit: the teacher grades them and their marks
            // are added then. score/total is therefore the auto-graded part only (MCQ / true-false / matching),
            // and a photo that is slow or fails can no longer turn into a bad grade.
            answers.push({
              id: item.id, type: "written", prompt: item.prompt,
              chosen: n ? "[" + n + " photo" + (n > 1 ? "s" : "") + "]" : "", correct_answer: "", is_correct: false,
              pending: n > 0, no_photo: !(n > 0), max: max, image_count: n,
              chapter: (typeof item.chapter !== "undefined") ? item.chapter : null,
            });
          } else if (item.type === "match") {
            item.rows.forEach(function (row, i) {
              total++;
              var chosen = e.rowSelects[i].value;
              var isCorrect = chosen === row.correct;
              if (isCorrect) score++;
              answers.push({
                id: item.id + ":" + i, type: "match", prompt: item.prompt + " \u2014 " + row.label,
                chosen: chosen, correct_answer: row.correct, is_correct: isCorrect,
                chapter: (typeof item.chapter !== "undefined") ? item.chapter : null,
              });
            });
          } else if (item.type === "mcq" && e.checks) {
            total++;
            var chosenOpts = e.checks.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.opt; });
            var correctOpts = item.correct.map(function (i) { return item.options[i]; });
            var isCorrect = chosenOpts.length === correctOpts.length &&
              chosenOpts.slice().sort().every(function (v, i) { return v === correctOpts.slice().sort()[i]; });
            if (isCorrect) score++;
            answers.push({
              id: item.id, type: "mcq", prompt: item.prompt,
              chosen: chosenOpts.join(", "), correct_answer: correctOpts.join(", "), is_correct: isCorrect,
              chapter: (typeof item.chapter !== "undefined") ? item.chapter : null,
            });
          } else {
            total++;
            var chosen = e.select.value;
            var correctAnswer = item.type === "truefalse" ? (item.correct ? "True" : "False") : item.options[item.correct[0]];
            var isCorrect = chosen === correctAnswer;
            if (isCorrect) score++;
            answers.push({
              id: item.id, type: item.type, prompt: item.prompt,
              chosen: chosen, correct_answer: correctAnswer, is_correct: isCorrect,
              chapter: (typeof item.chapter !== "undefined") ? item.chapter : null,
            });
          }
        });

        state.score = score;
        state.total = total;
        state.answers = answers;
        state.submitted = true;

        var now = new Date();
        var record = {
          type: "assignment",
          client_id: newId(),
          subject: subject,
          lesson: lesson,
          lesson_path: lessonPathFromUrl(),
          student_id: session.student_id,
          name: session.student_name,
          email: null,
          date: isoDate(now),
          submitted_time: now.toISOString(),
          submission_type: "graded",
          score: score,
          total: total,
          answers: answers,
        };

        queueSubmission(record);
        saveLastSubmission(subject, lesson, record);
        try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
        state.record = record;
        sendRecord();
      }

      // Photo answers go up AFTER the submission itself, under this submission's
      // client_id (the grading queue pairs them by that id, so the order does not
      // matter to the server). A photo that is refused or fails never blocks or
      // loses the submission: photoStatus becomes "later" and the student can
      // tap "Send photos again". Already-sent photos are skipped, and the server
      // ignores a re-sent one, so retrying is safe.
      // Returns a Promise of the full-screen guard handle; the caller finishes it with finishGuard().
      function uploadPhotos() {
        var g = beginGuard({ message: "\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u0635\u0648\u0631\u2026 / Sending your photos\u2026" });
        var written = state.record.answers.filter(function (a) { return a.type === "written" && state.widgets[a.id]; });
        if (!written.length) { state.photoStatus = null; return Promise.resolve(g); }
        var failedCount = 0, sent = 0, lastError = "";
        var total = written.reduce(function (n, a) { return n + state.widgets[a.id].pending(); }, 0);
        g.set({ message: "\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u0635\u0648\u0631\u2026 / Sending your photos\u2026", step: 0, total: total });
        state.photoStatus = "sending"; render();
        return written.reduce(function (chain, a) {
          return chain.then(function () {
            return state.widgets[a.id].upload(function (item, b64) {
              g.set({ message: "\u0635\u0648\u0631\u0629 " + (sent + 1) + " \u0645\u0646 " + total + " / Photo " + (sent + 1) + " of " + total, step: sent, total: total });
              return postToDrive({ action: "upload_written_image", kind: "assignment", student_id: session.student_id, session_token: freshToken(session),
                lesson_path: lessonPathFromUrl(),
                attempt_id: state.record.client_id, question_id: a.id, image_id: item.id, data_base64: b64, mime_type: "image/jpeg" }, function () { g.busy(); })
                .then(function (res) { sent++; g.set({ step: sent, total: total }); return res; });
            }).then(function (r) { if (!r || !r.ok) { failedCount++; lastError = (r && r.error) || lastError || "Upload failed."; } },
                    function (e) { failedCount++; lastError = (e && e.message) || lastError || "Upload failed."; });
          });
        }, Promise.resolve()).then(function () {
          var attached = written.reduce(function (n, a) { return n + (state.widgets[a.id] ? state.widgets[a.id].count() : 0); }, 0);
          reportPhotos(session, lesson, state.record.client_id, attached, failedCount ? lastError : "");
          state.photoError = failedCount ? lastError : "";
          if (failedCount) { state.photoStatus = "later"; }
          else {
            state.photoStatus = "ok";
            Object.keys(state.widgets).forEach(function (k) { state.widgets[k].clear(); });   // delivered: drop the local photo draft
            state.widgets = {};
          }
          render();
          return g;
        });
      }

      // Ends the full-screen screen once the whole send (answers + photos) is settled.
      function finishGuard(g) {
        if (state.syncStatus === "failed" || state.syncStatus === "not-configured") {
          g.fail({
            message: "\u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 \u0644\u0633\u0647 / Not sent yet",
            detail: state.syncStatus === "not-configured"
              ? "Saved on this device. Delivery isn't set up yet \u2014 tell your teacher."
              : "\u0625\u062c\u0627\u0628\u0627\u062a\u0643 \u0645\u062d\u0641\u0648\u0638\u0629 \u0639\u0644\u0649 \u0627\u0644\u062c\u0647\u0627\u0632. \u0627\u0636\u063a\u0637 \u00ab\u0627\u0628\u0639\u062a \u062a\u0627\u0646\u064a\u00bb. / Your answers are saved on this device. Tap Try again.",
            retry: state.syncStatus === "failed" ? function () { sendRecord(); } : null
          });
        } else if (state.photoStatus === "later") {
          g.fail({
            message: "\u062a\u0645 \u062d\u0641\u0638 \u0625\u062c\u0627\u0628\u0627\u062a\u0643 \u2713 \u0644\u0643\u0646 \u0627\u0644\u0635\u0648\u0631 \u0644\u0633\u0647 \u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 / Answers saved \u2713 \u2014 photos not sent yet",
            detail: "\u0627\u0636\u063a\u0637 \u00ab\u0627\u0628\u0639\u062a \u062a\u0627\u0646\u064a\u00bb \u0644\u0645\u0627 \u0627\u0644\u0646\u062a \u064a\u0628\u0642\u0649 \u0623\u062d\u0633\u0646. / Tap Try again when your connection is better.",
            retry: function () { uploadPhotos().then(finishGuard); }
          });
        } else {
          g.success({});
        }
      }

      // Posts state.record. Safe to call again (retry button): same
      // client_id, so the server ignores it if the first try landed.
      function sendRecord() {
        var g = beginGuard({ message: "بنحفظ إجاباتك… / Saving your answers…" });
        state.syncStatus = "pending";
        state.busy = false;
        render();
        // "Busy" replies (a whole class saving at once) are repeated automatically
        // with the same client_id — never a duplicate — while the page says it is
        // still saving.
        // The submission goes FIRST. Nothing about photos can stop it.
        postToDrive(Object.assign({ action: "upload_submission", session_token: session.session_token }, state.record), function () { state.busy = true; g.busy(); render(); })
          .then(function () {
            state.busy = false; state.syncStatus = "ok";
            dequeueSubmission(state.record.client_id);
            render();
            return uploadPhotos().then(finishGuard);
          }, function (err) {
            state.busy = false;
            state.syncStatus = (err && err.message === "not-configured") ? "not-configured" : "failed";
            render();
            finishGuard(g);
          });
      }

      function renderResult() {
        var pct = state.total ? Math.round((state.score / state.total) * 100) : 0;
        var children = [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          el("div", { class: "qz-summary__score" }, [state.score + " / " + state.total]),
          el("div", { class: "qz-summary__label" }, [pct + "% correct (auto-graded questions) \u00b7 " + session.student_name]),
        ];
        var noPhotoCount = (state.answers || []).filter(function (a) { return a.type === "written" && !a.pending; }).length;
        if (noPhotoCount) {
          children.push(el("div", { class: "qz-error", dir: "auto" }, ["\u0645\u0627 \u0627\u062a\u0628\u0639\u062a\u0634 \u0635\u0648\u0631\u0629 \u0644\u0640 " + noPhotoCount + " \u0633\u0624\u0627\u0644 \u0643\u062a\u0627\u0628\u064a. / No photo was attached for " + noPhotoCount + " written answer" + (noPhotoCount > 1 ? "s" : "") + " \u2014 tell your teacher."]));
        }
        var waiting = (state.answers || []).filter(function (a) { return a.type === "written" && a.pending; }).length;
        if (waiting) {
          children.push(el("div", { class: "qz-progress" }, [waiting + (waiting > 1 ? " written answers are" : " written answer is") +
            " waiting for your teacher to grade. This score covers the other questions and will be updated once they are graded."]));
        }
        if (state.syncStatus === "not-configured") {
          children.push(el("div", { class: "qz-error" }, [
            "Saved on this device. Result delivery isn't fully set up yet \u2014 let your instructor know.",
          ]));
        } else if (state.syncStatus === "failed") {
          children.push(el("div", { class: "qz-error" }, [
            "Saved on this device, but couldn't reach the server just now. It'll still be here if you check back \u2014 consider letting your instructor know just in case.",
          ]));
        }
        if (state.photoStatus === "sending") {
          children.push(el("div", { class: "qz-progress", dir: "auto" }, ["\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u0635\u0648\u0631\u2026 / Sending your photos\u2026 keep this page open."]));
        } else if (state.photoStatus === "later") {
          children.push(el("div", { class: "qz-error", dir: "auto" }, ["\u062a\u0645 \u062d\u0641\u0638 \u0625\u062c\u0627\u0628\u0627\u062a\u0643 \u2713 \u0627\u0644\u0635\u0648\u0631\u0629 \u0647\u062a\u062a\u0628\u0639\u062a \u0628\u0639\u062f\u064a\u0646. / Your answers are saved. The photos didn\u2019t go through yet \u2014 tap \u201cSend photos again\u201d."]));
          if (state.photoError) children.push(el("div", { class: "qz-error", dir: "ltr" }, ["Reason: " + state.photoError]));
          if (isSessionError(state.photoError)) {
            children.push(el("div", { class: "qz-error", dir: "auto" }, [SIGNED_OUT_MSG]));
            var inBtn = el("button", { class: "qz-next", type: "button" }, ["Sign in again"]);
            inBtn.addEventListener("click", function () {
              try { window.AuthEngine.clearSession(); } catch (e) { /* nothing to clear */ }
              window.AuthEngine.openSignIn();
            });
            children.push(inBtn);
          } else {
            var photoBtn = el("button", { class: "qz-next", type: "button" }, ["Send photos again"]);
            photoBtn.addEventListener("click", function () { photoBtn.disabled = true; uploadPhotos().then(finishGuard); });
            children.push(photoBtn);
          }
        }
        if (state.syncStatus === "pending") {
          children.push(el("div", { class: "qz-progress" }, [state.busy ? "Still saving \u2014 lots of submissions are coming in. Please keep this page open\u2026" : "Saving your submission\u2026"]));
        }
        if (state.syncStatus === "failed") {
          var resendBtn = el("button", { class: "qz-next", type: "button" }, ["Retry sending"]);
          resendBtn.addEventListener("click", function () { sendRecord(); });
          children.push(resendBtn);
        }
        // Each attempt is its own new row on the Submissions sheet (Code.gs
        // appends a row per new client_id, never overwrites) — retaking isn't
        // blocked, so this is just giving that an actual button instead of
        // forcing a page reload to get back to a blank form.
        children.push(el("button", { class: "qz-retry", type: "button" }, ["Submit another attempt"]));

        var summary = el("div", { class: "qz-summary frame" }, children);
        summary.querySelector(".qz-retry").addEventListener("click", function () {
          state.submitted = false;
          state.score = 0;
          state.total = 0;
          state.answers = [];
          state.record = null;
          state.syncStatus = null;
          state.photoStatus = null;
          Object.keys(state.widgets).forEach(function (k) { state.widgets[k].clear(); });
          state.widgets = {};
          render();
        });
        root.appendChild(summary);
      }
    }

    function startAssignment(session) {
      var uiMode = mode === "both" ? "url" : mode; // for "both", start on the link tab
      var submitting = false; // blocks a second click/tap while one is in flight

      render();

      function render() { renderPage(); typeset(root); }

      function renderPage() {
        root.innerHTML = "";

        var errorMsg = el("div", { class: "qz-error" });

        var fieldsWrap = el("div", {});
        var textArea, urlInput, fileInput, noteArea;

        function buildTextField() {
          textArea = el("textarea", { class: "qz-textarea", rows: "10", placeholder: "Paste your assignment text here\u2026", required: "required" });
          return el("div", { class: "qz-field" }, [textArea]);
        }
        function buildUrlField() {
          urlInput = el("input", { class: "qz-input", type: "url", placeholder: "https:// link to your work (Docs, Drive, GitHub, etc.)", required: "required" });
          noteArea = el("textarea", { class: "qz-textarea", rows: "4", placeholder: "Notes (optional)" });
          return el("div", {}, [
            el("div", { class: "qz-field" }, [urlInput]),
            el("div", { class: "qz-field" }, [noteArea]),
          ]);
        }
        function buildFileField() {
          fileInput = el("input", { class: "qz-input", type: "file", required: "required" });
          noteArea = el("textarea", { class: "qz-textarea", rows: "4", placeholder: "Notes (optional)" });
          return el("div", {}, [
            el("div", { class: "qz-field" }, [fileInput]),
            el("div", { class: "qz-field" }, [noteArea]),
          ]);
        }

        function renderFields() {
          fieldsWrap.innerHTML = "";
          if (uiMode === "text") fieldsWrap.appendChild(buildTextField());
          else if (uiMode === "url") fieldsWrap.appendChild(buildUrlField());
          else if (uiMode === "file") fieldsWrap.appendChild(buildFileField());
        }
        renderFields();

        var toggle = null;
        if (mode === "both") {
          var linkBtn = el("button", { class: "qz-mode-btn" + (uiMode === "url" ? " active" : ""), type: "button" }, ["Submit a link"]);
          var fileBtn = el("button", { class: "qz-mode-btn" + (uiMode === "file" ? " active" : ""), type: "button" }, ["Upload a file"]);
          linkBtn.addEventListener("click", function () { uiMode = "url"; render(); });
          fileBtn.addEventListener("click", function () { uiMode = "file"; render(); });
          toggle = el("div", { class: "qz-mode-toggle" }, [linkBtn, fileBtn]);
        }

        var submitBtn = el("button", { class: "qz-next", type: "button" }, ["Submit assignment \u2192"]);
        submitBtn.addEventListener("click", function () { onSubmit(submitBtn); });

        function onSubmit(btn) {
          if (submitting) return;
          if (uiMode === "text") {
            var text = textArea.value.trim();
            if (!text) {
              errorMsg.textContent = "Please paste your assignment text.";
              return;
            }
            submitRecord({ submission_type: "text", text: text });
            return;
          }

          if (uiMode === "url") {
            var url = urlInput.value.trim();
            if (!url) {
              errorMsg.textContent = "Please paste a link to your work.";
              return;
            }
            submitRecord({ submission_type: "url", url: url, note: noteArea.value.trim() || null });
            return;
          }

          if (uiMode === "file") {
            var file = fileInput.files && fileInput.files[0];
            if (!file) {
              errorMsg.textContent = "Please choose a file.";
              return;
            }
            if (file.size > MAX_FILE_BYTES) {
              errorMsg.textContent = "That file is larger than 15MB \u2014 use a link instead (Drive/Docs share link).";
              return;
            }
            btn.disabled = true;
            btn.textContent = "Uploading\u2026";
            var preGuard = beginGuard({ message: "\u0628\u0646\u062c\u0647\u0632 \u0627\u0644\u0645\u0644\u0641\u2026 / Preparing your file\u2026" });
            fileToBase64(file).then(function (base64) {
              submitRecord({
                submission_type: "file",
                filename: file.name,
                mime_type: file.type || "application/octet-stream",
                data_base64: base64,
                note: noteArea.value.trim() || null,
              });
            }).catch(function (err) {
              preGuard.close();
              btn.disabled = false;
              btn.textContent = "Submit assignment \u2192";
              errorMsg.textContent = err.message || "Could not read that file.";
            });
            return;
          }

          function submitRecord(extra) {
            submitting = true;
            btn.disabled = true;
            btn.textContent = "Submitting\u2026";
            var now = new Date();
            var base = {
              type: "assignment",
              client_id: newId(),
              subject: subject,
              lesson: lesson,
              lesson_path: lessonPathFromUrl(),
              student_id: session.student_id,
              name: session.student_name,
              email: null,
              date: isoDate(now),
              submitted_time: now.toISOString(),
            };
            var record = Object.assign({}, base, extra);

            queueSubmission(record);
            saveLastSubmission(subject, lesson, record);
            sendPlain(record, function () { btn.textContent = "Still saving\u2026 keep this page open"; });
          }
        }

        var card = el("div", { class: "qz-card frame" }, [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          toggle,
          el("div", { class: "qz-verdict" }, [
            el("span", { class: "qz-verdict__explain" }, ["Signed in as " + session.student_name]),
          ]),
          fieldsWrap,
          errorMsg,
          el("div", { class: "qz-actions" }, [submitBtn]),
        ]);

        root.appendChild(card);
      }

      // Posts a text/url/file record. Re-callable for the same record (retry
      // button) — the server drops it if the first try already landed.
      function sendPlain(record, onBusy) {
        var g = beginGuard({ message: "\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u062a\u0633\u0644\u064a\u0645\u2026 / Uploading your submission\u2026" });
        postToDrive(withSession(session, Object.assign({ action: "upload_submission" }, record)), function () { if (onBusy) onBusy(); g.busy(); })
          .then(function () { submitting = false; dequeueSubmission(record.client_id); renderConfirmation(true, true, true, record); g.success({}); })
          .catch(function (err) {
            submitting = false;
            var configured = err.message !== "not-configured";
            renderConfirmation(true, false, configured, record);
            g.fail({
              message: "\u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 \u0644\u0633\u0647 / Not sent yet",
              detail: configured ? undefined : "Saved on this device. Delivery isn't set up yet \u2014 tell your teacher.",
              retry: configured ? function () { submitting = true; sendPlain(record, onBusy); } : null
            });
          });
      }

      function renderConfirmation(ok, synced, driveAttempted, record) {
        root.innerHTML = "";
        var label;
        if (!ok) {
          label = "Something went wrong saving your submission.";
        } else if (synced) {
          label = "Received \u2014 thank you.";
        } else if (driveAttempted === false) {
          label = "Saved on this device. Submission delivery isn't fully set up yet \u2014 let your instructor know.";
        } else {
          label = "Saved on this device, but couldn't reach the server just now. It'll still be here if you check back \u2014 consider letting your instructor know just in case.";
        }
        var summaryChildren = [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          el("div", { class: "qz-summary__label" }, [label]),
        ];
        if (!synced && driveAttempted !== false && record) {
          var resendBtn = el("button", { class: "qz-next", type: "button" }, ["Retry sending"]);
          resendBtn.addEventListener("click", function () {
            resendBtn.disabled = true;
            resendBtn.textContent = "Sending\u2026";
            submitting = true;
            sendPlain(record, function () { resendBtn.textContent = "Still saving\u2026 keep this page open"; });
          });
          summaryChildren.push(resendBtn);
        }
        summaryChildren.push(el("button", { class: "qz-retry", type: "button" }, ["Submit another"]));
        var summary = el("div", { class: "qz-summary frame" }, summaryChildren);
        // Same "each attempt is a new row" story as the graded flow above —
        // every new submission (new client_id) adds a row, so resubmitting
        // (a new text paste, a corrected link, a replacement file) never
        // overwrites the first one.
        summary.querySelector(".qz-retry").addEventListener("click", render);
        root.appendChild(summary);
      }
    }
  }

  window.AssignEngine = { mount: mount };
})();
