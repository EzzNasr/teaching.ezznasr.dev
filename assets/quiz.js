/* ==========================================================================
   quiz.js — dependency-free MCQ engine for teaching.ezznasr.dev
   Renders into a container from a <script type="application/json"> block.
   Scoring is client-side. Results are queued into localStorage under
   "teaching_pending_submissions" so a future sync step can POST them.

   v2 change: the browser now remembers each student's *last* attempt per
   lesson (keyed by subject+lesson, stored under "teaching_last_attempt:"),
   and shows it on the start screen instead of forgetting on navigation —
   the actual gap that was reported. This is still per-browser, per-device
   (no server), same limitation as before, just no longer silently lost.

   Login (v2): the free-typed name/email start screen is gone. auth.js
   (must be loaded first — see quiz.html) gates entry with phone+password
   and hands back { student_id, student_name }; every answer now also
   carries the question's chapter, and the full question list (not just
   misses) is what gets recorded, so results can be aggregated by chapter.
   ========================================================================== */

(function () {
  "use strict";

  var QUEUE_KEY = "teaching_pending_submissions";
  var LAST_ATTEMPT_PREFIX = "teaching_last_attempt:";
  var DRIVE_ENDPOINT = "https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec";

  // Claims this page's media-slot for manual mounting (by mount(), below,
  // once the quiz-lock check has actually run) before video.js's own
  // auto-mount — which fires later, on DOMContentLoaded — can reach it.
  // Without this, a locked quiz's solution video would still load (and be
  // visible/inspectable) the instant the page opened, before quiz.js had
  // any chance to say no. quiz.js runs synchronously at parse time, ahead
  // of DOMContentLoaded, which is what makes the timing here reliable.
  (function () {
    var slot = document.querySelector(".media-slot");
    if (slot) slot.setAttribute("data-manual-mount", "1");
  })();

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

  // Unique id per attempt. The server refuses a second row with the same
  // client_id, so re-sending the same record (auto-retry below, or the
  // "Retry sending" button) can never create a duplicate.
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

  // Is this saved sign-in still the live one? One account = one active sign-in: signing in on
  // another device replaces the token. After that, answers are still accepted but photos and
  // videos are refused. Asked before the quiz starts and again before anything is sent.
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

  function isoDate(d) {
    return d.toISOString().slice(0, 10);
  }

  // The full subject/[group/]slug lesson path, derived from the page URL —
  // same approach and same result as video.js's own slotInfo(), used here so
  // the quiz gate check (get_quiz_state / upload_quiz_result) matches the
  // identifier every admin_* lock action actually keys its sheets by. quiz.lesson
  // (from the embedded quiz data) is only ever the bare slug — see the note by
  // this function's one call site below and the matching note in Code.gs's
  // handleUploadQuizResult for why that's a different, intentionally-untouched
  // field.
  function fullLessonPath() {
    var parts = location.pathname.split("/").filter(Boolean).map(function (p) {
      try { return decodeURIComponent(p); } catch (e) { return p; }
    });
    var last = parts.length ? parts[parts.length - 1] : "";
    // ".../lesson/quiz.html" and the clean address ".../lesson/quiz" are the same page: same key.
    if (/\.html?$/i.test(last) || /^(quiz|assignment|index)$/i.test(last)) parts.pop();
    return parts.join("/");
  }

  function lastAttemptKey(quiz) {
    return LAST_ATTEMPT_PREFIX + (quiz.subject || "?") + ":" + (quiz.lesson || "?");
  }

  function loadLastAttempt(quiz) {
    try {
      var raw = localStorage.getItem(lastAttemptKey(quiz));
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveLastAttempt(quiz, attempt) {
    try {
      localStorage.setItem(lastAttemptKey(quiz), JSON.stringify(attempt));
    } catch (e) {
      /* localStorage unavailable — nothing to recover here */
    }
  }

  function queueSubmission(payload) {
    try {
      var existing = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
      existing.push(payload);
      localStorage.setItem(QUEUE_KEY, JSON.stringify(existing));
    } catch (e) {
      /* localStorage unavailable — fail silently, nothing to recover here */
    }
  }

  // Normalizes every question into one shape regardless of source:
  // - legacy quizzes (no "type" field): the original {q, options, correct: int}
  // - new mcq/truefalse/match questions built via the shared Quiz Maker dialogs
  // "kind" drives which renderer runs: "single" keeps the classic
  // click-an-option-for-instant-feedback flow (legacy mcq AND true/false,
  // which is really just a 2-option single-choice question); "multi" and
  // "match" need an explicit Submit step since more than one input has to
  // be filled in before grading makes sense.
  // What a choice / true-false / matching question is worth (1 unless the Quiz Maker set "marks"; all or nothing).
  // Same rule as _p2cMarks on the server.
  function marksOf(q) {
    var m = q && q.type !== "written" && q.marks !== undefined && q.marks !== null && q.marks !== "" ? Number(q.marks) : 1;
    if (!isFinite(m) || !(m > 0)) return 1;
    m = Math.min(100, Math.round(m * 2) / 2);
    return m < 0.5 ? 1 : m;
  }
  function marksLabel(m, bonus) { return bonus ? "bonus +" + m : m === 1 ? "" : m + " marks"; }

  function toChoiceForm(q) {
    var f = toChoiceForm0(q);
    f.marks = marksOf(q);
    f.bonus = q.bonus === true;   // a bonus question adds to the score, not to the total
    return f;
  }
  function toChoiceForm0(q) {
    if (!q.type) {
      return {
        kind: "single", type: "mcq", prompt: q.q, options: q.options,
        correctIndices: [q.correct], explain: q.explain, chapter: q.chapter,
      };
    }
    if (q.type === "truefalse") {
      return {
        kind: "single", type: "truefalse", prompt: q.prompt, options: ["True", "False"],
        correctIndices: [q.correct ? 0 : 1], explain: q.explain, chapter: q.chapter,
      };
    }
    if (q.type === "match") {
      return {
        kind: "match", type: "match", prompt: q.prompt, rows: q.rows, options: q.options,
        explain: q.explain, chapter: q.chapter,
      };
    }
    // mcq
    return {
      kind: q.correct.length > 1 ? "multi" : "single", type: "mcq", prompt: q.prompt,
      options: q.options, correctIndices: q.correct, explain: q.explain, chapter: q.chapter,
    };
  }

  // First option is always the unanswered placeholder, so a match row
  // can't be silently left at a default that happens to be correct.
  function buildSelect(options) {
    var sel = el("select", { class: "qz-select" }, [
      el("option", { value: "" }, ["Choose\u2026"]),
    ].concat(options.map(function (opt) { return el("option", { value: opt }, [opt]); })));
    return sel;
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

  function mount(rootSelector, dataSelector) {
    var root = document.querySelector(rootSelector);
    var dataNode = document.querySelector(dataSelector);
    if (!root || !dataNode) return;
    prefetchGuard();

    // dataNode now holds metadata only (subject/lesson/title/question_count) —
    // never the questions themselves. Those come from the server (get_quiz),
    // and only when this viewer is actually allowed to see them: a locked quiz
    // used to still ship its full Q&A JSON in the page source, visible to
    // anyone regardless of what the on-screen "locked" message said. A page
    // generated before this change may still carry a legacy embedded
    // "questions" array here too; that's kept as a fallback ONLY for the
    // unlocked, nothing-synced-to-the-server-yet case below — never shown
    // while locked.
    var quiz;
    try {
      quiz = JSON.parse(dataNode.textContent);
    } catch (e) {
      root.textContent = "Quiz data could not be loaded.";
      return;
    }
    var legacyQuestions = quiz.questions || null;
    quiz.questions = null;

    if (!window.AuthEngine) {
      root.textContent = "Sign-in couldn't load. Refresh the page to try again.";
      return;
    }

    var mediaSlot = document.querySelector(".media-slot");

    function onSession(session) {
      root.innerHTML = "";
      root.appendChild(el("p", { class: "qz-progress" }, ["…"]));
      sessionStillValid(session).then(function (ok) {
        if (!ok) { signedOut(); return; }
        root.innerHTML = "";
        showResendNotice(root, session);
        checkGateThenStart(session);
      });
    }
    // The saved sign-in was replaced (account opened on another device): drop it and show the
    // sign-in form again, so the quiz is not taken only to fail on photos afterwards.
    function signedOut() {
      try { window.AuthEngine.clearSession(); } catch (e) { /* nothing to clear */ }
      if (root.parentNode) root.parentNode.insertBefore(el("div", { class: "qz-error", role: "alert", dir: "auto" }, [SIGNED_OUT_MSG]), root);
      window.AuthEngine.mount(rootSelector, onSession);
    }
    window.AuthEngine.mount(rootSelector, onSession);

    // The quiz (and its solution video, if this page has one) can be locked
    // separately from its lesson (get_quiz / admin_set_quiz_lock in Code.gs) so
    // a teacher can open it right at test time. A lesson that has never been
    // gated is unaffected. get_quiz withholds the actual questions whenever
    // it says locked, so there is nothing for a locked page to leak via its
    // source — same as the video's own lock. A network error here fails OPEN
    // for the quiz using the legacy embedded copy if this page still has one
    // (older, not-yet-synced lessons) — the server still refuses the
    // submission if it's really locked, so nothing unlocks by accident — but
    // once a lesson's content lives only on the server, a network error
    // means there is nothing to fall back to, so that shows a plain "try
    // again" screen instead of silently starting a quiz with no questions.
    function checkGateThenStart(session) {
      root.innerHTML = "";
      root.appendChild(el("p", { class: "qz-lede" }, ["Checking\u2026"]));
      postToDrive({ action: "get_quiz", lesson: fullLessonPath(), student_id: session.student_id, session_token: freshToken(session) })
        .then(
          function (data) {
            if (data && data.locked && data.session_replaced) { signedOut(); return; }
            if (data && data.locked) { renderLocked(session); return; }
            if (data && data.timed && data.quiz) {      // a timed exam: the server keeps this student's clock
              quiz.timed = data.timed; quiz.deferred = true; quiz.questions = data.quiz.questions || [];
              if (mediaSlot) {                          // no solution video while the exam can still be taken
                mediaSlot.setAttribute("data-vp-mounted", "1");
                mediaSlot.style.display = "none";
              }
              var intro = document.querySelector("main .lede, .lede");
              if (intro && /instant feedback/i.test(intro.textContent)) intro.textContent = "Timed exam · one try";
              startDeferredQuiz(session);
              return;
            }
            var loaded = (data && data.quiz && data.quiz.questions) || legacyQuestions || null;
            if (!loaded || !loaded.length) { renderLoadError(session); return; }
            quiz.questions = loaded;
            // Server-stamped: while true the questions carry NO answers and the server grades.
            quiz.deferred = !!(data && data.quiz && data.quiz.deferred);
            if (mediaSlot && window.VideoSlot) window.VideoSlot.mountSlot(mediaSlot);
            if (quiz.deferred) startDeferredQuiz(session); else startQuiz(session);
          },
          function () {
            if (legacyQuestions && legacyQuestions.length) {
              quiz.questions = legacyQuestions;
              startQuiz(session);
            } else {
              renderLoadError(session);
            }
          }
        );
    }

    function renderLoadError(session) {
      root.innerHTML = "";
      var retry = el("button", { class: "qz-next", type: "button" }, ["Try again"]);
      retry.addEventListener("click", function () { checkGateThenStart(session); });
      root.appendChild(el("div", { class: "qz-card frame" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, ["Couldn't load the quiz"]),
        el("p", { class: "qz-lede" }, ["Check your connection and try again."]),
        el("div", { class: "qz-actions" }, [retry]),
      ]));
    }

    function renderLocked(session) {
      root.innerHTML = "";
      var retry = el("button", { class: "qz-next", type: "button" }, ["Check again"]);
      retry.addEventListener("click", function () { checkGateThenStart(session); });
      root.appendChild(el("div", { class: "qz-card frame" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, ["Quiz locked"]),
        el("p", { class: "qz-lede" }, ["This quiz isn't open yet. Your teacher will unlock it when it's time."]),
        el("div", { class: "qz-actions" }, [retry]),
      ]));
      // Nothing about the solution video is requested from the server while the
      // quiz itself is locked — showing it would defeat the point of the gate.
      if (mediaSlot) {
        mediaSlot.setAttribute("data-vp-mounted", "1"); // keeps video.js from mounting it later on this load
        mediaSlot.innerHTML = "";
        mediaSlot.classList.add("vp-panel", "is-locked");
        var lockIcon = window.VideoSlot && window.VideoSlot.icon ? window.VideoSlot.icon("lock") : null;
        mediaSlot.appendChild(el("div", { class: "vp-box" }, [
          lockIcon ? el("div", { class: "vp-icon-badge", "aria-hidden": "true" }, [lockIcon]) : null,
          el("p", { class: "vp-title" }, ["Solution video locked"]),
          el("p", { class: "vp-text" }, ["It becomes available once this quiz is open and you\u2019ve finished it."]),
        ]));
      }
    }

    // ======================================================================
    // Deferred-answers mode (Phase 2). Used only when the server stamps
    // quiz.deferred = true (FF_DEFERRED_ANSWERS). The questions arrive WITHOUT
    // answers or explanations; the student answers everything, submits once,
    // the server grades, and only then does the page show what was right and
    // wrong (get_quiz_review). "Written" questions are answered with photos
    // (capture.js, loaded on demand). Legacy mode above/below is untouched.
    // ======================================================================
    var deferredCssDone = false;
    function injectDeferredCss() {
      if (deferredCssDone) return;
      deferredCssDone = true;
      var st = document.createElement("style");
      st.textContent =
        ".qz-option--picked{border-color:var(--accent,#2563eb);background:var(--panel,var(--panel-soft))}" +
        ".qz-option--picked .qz-option__tag{color:var(--accent-strong,var(--accent,#2563eb))}" +
        ".qz-verdict__tag--pending{color:var(--ink-dim,#666)}" +
        ".qz-review__item{scroll-margin-top:110px;outline-offset:6px;margin:0 0 18px;padding-bottom:14px;border-bottom:1px dashed var(--line,#ccc)}" +
        ".qz-review__line{font-size:14.5px;margin:4px 0;overflow-wrap:anywhere}" +
        ".qz-nav{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}" +
        // the clock sits under the site's own sticky header and stays in view while the student scrolls
        ".qz-clock{position:sticky;top:0;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;" +
          "padding:10px 16px;margin:0 0 14px;border:1px solid var(--line,#ccc);border-radius:10px;background:var(--panel,var(--bg,#fff));color:var(--ink,inherit)}" +
        ".qz-clock__time{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;direction:ltr}" +
        ".qz-clock__label{font-size:13.5px}" +
        ".qz-clock--low{border-color:#b45309;background:#fef3c7;color:#713f12}" +
        ".qz-clock--last{border-color:#b91c1c;background:#b91c1c;color:#fff}" +
        ".qz-map{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:6px;margin-top:10px}" +
        // fixed colours, the same in light and dark: white, blue, yellow, then green and red; a small sign too, not colour alone
        ".qz-map button{position:relative;min-height:44px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;font:inherit;font-weight:600;cursor:pointer}" +
        ".qz-map .is-done,.qz-legend .is-done{background:#1d4ed8;border-color:#1d4ed8;color:#fff}" +
        ".qz-map .is-marked,.qz-legend .is-marked{background:#fde047;border-color:#ca8a04;color:#422006}" +
        ".qz-map .is-done.is-marked{border:3px solid #1d4ed8}" +
        ".qz-map .is-right,.qz-legend .is-right{background:#15803d;border-color:#15803d;color:#fff}" +
        ".qz-map .is-wrong,.qz-legend .is-wrong{background:#b91c1c;border-color:#b91c1c;color:#fff}" +
        ".qz-map .is-part,.qz-legend .is-part{background:#fdba74;border-color:#c2410c;color:#431407}" +
        ".qz-map .is-wait,.qz-legend .is-wait{background:#cbd5e1;border-color:#64748b;color:#0f172a}" +
        ".qz-map button::after{position:absolute;top:1px;right:4px;font-size:10px;line-height:1.3}" +
        ".qz-map .is-marked::after{content:'\\2605'}.qz-map .is-right::after{content:'\\2713'}.qz-map .is-wrong::after{content:'\\2717'}" +
        ".qz-map button[aria-current]{outline:3px solid var(--accent,#2563eb);outline-offset:2px}" +
        ".qz-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin:6px 0 10px;font-size:13.5px}" +
        ".qz-legend span{display:inline-flex;align-items:center;gap:6px}" +
        ".qz-legend i{width:16px;height:16px;border:1px solid #94a3b8;border-radius:4px;background:#fff}" +
        ".qz-bookmark[aria-pressed=true]{background:#fde047;border-color:#ca8a04;color:#422006}" +
        ".qz-mapbox{margin-top:16px}.qz-mapbox summary{cursor:pointer;padding:10px 0}" +
        ".qz-rules{margin:12px 0;padding-inline-start:20px}.qz-rules li{margin:6px 0}";
      document.head.appendChild(st);
    }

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

    function startDeferredQuiz(session) {
      injectDeferredCss();
      var lessonPath = fullLessonPath();
      var draftKey = "teaching_quiz_draft:" + session.student_id + ":" + lessonPath;
      var qs = quiz.questions;
      var timed = quiz.timed || null;       // { state: ready | running | over, minutes, count, attempt_id, remaining_ms, submitted }
      var st = {
        phase: "start",          // start | quiz | sending | sendfail | review
        index: 0, answers: {}, marks: {}, clientId: null, startTime: null,
        widgets: {},             // qid -> capture widget (kept across navigation)
        error: "", busy: false, review: null, draft: null,
      };

      function loadDraft() {
        try { var d = JSON.parse(localStorage.getItem(draftKey) || "null"); return d && d.clientId && d.answers ? d : null; } catch (e) { return null; }
      }
      function saveDraft() {
        try { localStorage.setItem(draftKey, JSON.stringify({ clientId: st.clientId, startTime: st.startTime, index: st.index, answers: st.answers, marks: st.marks })); } catch (e) { /* no storage: no draft */ }
      }
      function clearDraft() { try { localStorage.removeItem(draftKey); } catch (e) { /* ignore */ } }
      function post(payload, onBusy) {
        return postToDrive(Object.assign({ student_id: session.student_id, session_token: freshToken(session) }, payload), onBusy);
      }

      st.draft = loadDraft();
      if (timed) openExam(); else render();

      function render() { renderPage(); typeset(root); if (timed) showClock(); }

      // ---- timed exam -----------------------------------------------------------------------------------------------
      // The server's clock counts; this page only shows it. At zero the answers are handed in as they are.
      var clock, ticking, deadline, said;
      function openExam() {
        var mine = timed.attempt_id && st.draft && st.draft.clientId === timed.attempt_id ? st.draft : null;
        if (timed.state !== "ready") {
          st.clientId = timed.attempt_id; st.startTime = timed.started_at;
          st.answers = mine ? mine.answers : {}; st.marks = (mine && mine.marks) || {}; st.index = mine ? Math.min(Math.max(0, mine.index || 0), Math.max(0, qs.length - 1)) : 0;
        }
        if (timed.state === "running") { deadline = Date.now() + timed.remaining_ms; st.phase = "quiz"; saveDraft(); render(); startClock(); loadWidgets(); }
        else if (timed.state === "ready") { st.phase = "examstart"; render(); }
        else if (timed.submitted) { st.phase = "sending"; st.sendStep = "review"; render(); fetchReview(); }
        else if (mine) submitD();                     // the time passed while the page was closed: send what was answered
        else { st.phase = "examover"; render(); }
      }

      function renderExamStart() {
        var err = el("div", { class: "qz-error", role: "alert" }, [st.error]);
        var go = el("button", { class: "qz-next", type: "button" }, ["Start the exam / ابدأ الامتحان"]);
        go.addEventListener("click", function () {
          go.disabled = true; go.textContent = "Starting…"; err.textContent = "";
          post({ action: "start_exam", lesson_path: lessonPath }).then(function (data) {
            if (!data || data.locked || !data.timed || !data.quiz) { checkGateThenStart(session); return; }
            timed = data.timed; quiz.questions = qs = data.quiz.questions || []; st.error = "";
            openExam();
          }, function (e) { st.error = (e && e.message) || "Couldn't reach the server. Try again."; render(); });
        });
        root.appendChild(card([
          el("p", { class: "qz-question" }, [quiz.title || "Exam"]),
          el("p", { class: "qz-lede" }, [timed.minutes + " minutes · " + timed.count + " questions · Signed in as " + session.student_name]),
          el("ul", { class: "qz-rules" }, [
            el("li", {}, ["The clock starts when you press Start and doesn't stop, even if you close the page."]),
            el("li", {}, ["You can take this exam only once. When the time ends, your answers are sent and it locks."]),
            el("li", {}, ["Written questions: answer on paper and add a photo before the time ends."]),
          ]),
          el("ul", { class: "qz-rules", dir: "rtl", lang: "ar" }, [
            el("li", {}, ["الوقت بيبدأ لما تدوس ابدأ ومش بيقف حتى لو قفلت الصفحة."]),
            el("li", {}, ["ليك محاولة واحدة بس. لما الوقت يخلص إجاباتك بتتبعت لوحدها والامتحان بيتقفل."]),
            el("li", {}, ["الأسئلة المقالية: حل على ورق وارفع الصورة قبل ما الوقت يخلص."]),
          ]),
          err, el("div", { class: "qz-actions" }, [go]),
        ]));
      }

      function renderExamOver() {
        root.appendChild(card([
          el("p", { class: "qz-question" }, ["Time is up: this exam is locked"]),
          el("p", { class: "qz-lede" }, ["No answers were found on this device. If you took the exam on another device, open this page there to send them."]),
          el("p", { class: "qz-lede", dir: "rtl", lang: "ar" }, ["الوقت خلص والامتحان اتقفل. لو حليت على جهاز تاني، افتح الصفحة دي منه عشان إجاباتك تتبعت."]),
        ]));
      }

      function startClock() { clearInterval(ticking); said = null; ticking = setInterval(tick, 500); tick(); }
      function left() { return Math.max(0, deadline - Date.now()); }
      function clockText(ms) {
        var s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), two = function (n) { return (n < 10 ? "0" : "") + n; };
        return (h ? h + ":" : "") + two(Math.floor(s / 60) % 60) + ":" + two(s % 60);
      }
      function examIsOpen() { return st.phase === "quiz" || st.phase === "confirm"; }
      function showClock() {
        if (!examIsOpen() || !deadline) return;
        if (!clock) {
          clock = el("div", { class: "qz-clock", id: "qz-clock" }, [
            el("span", { class: "qz-clock__label" }, ["Time left / الوقت الباقي"]),
            el("span", { class: "qz-clock__time", role: "timer" }, [""]),
            el("span", { class: "qz-clock__label", role: "status" }, [""]),
          ]);
        }
        var head = document.querySelector("header");      // stay below a header that is itself stuck to the top
        var stuck = head && /sticky|fixed/.test(getComputedStyle(head).position) ? head.offsetHeight : 0;
        clock.style.top = stuck + "px";
        root.insertBefore(clock, root.firstChild);
        paintClock();
      }
      function paintClock() {
        var ms = left(), min = Math.ceil(ms / 60000);
        clock.children[1].textContent = clockText(ms);
        clock.className = "qz-clock" + (ms <= 60000 ? " qz-clock--last" : ms <= 600000 ? " qz-clock--low" : "");
        var mark = min <= 1 ? 1 : min <= 5 ? 5 : min <= 10 ? 10 : null;      // spoken by a screen reader, once each
        if (mark !== said) { said = mark; clock.children[2].textContent = mark ? (mark === 1 ? "Last minute!" : "Less than " + mark + " minutes left") : ""; }
      }
      function tick() {
        if (!examIsOpen()) { clearInterval(ticking); return; }
        paintClock();
        if (left() > 0) return;
        clearInterval(ticking);
        leave(qs[st.index]); st.timeUp = true;
        submitD();
      }

      // Every question at a glance: white = not answered, blue = answered, yellow = bookmarked. Tap one to go to it.
      // After handing in (renderReview) the same map shows green = right and red = wrong.
      function mapGrid(count, paint, go) {
        var grid = el("div", { class: "qz-map" });
        for (var i = 0; i < count; i++) (function (i) {
          var b = el("button", { type: "button" }, [String(i + 1)]);
          b.addEventListener("click", function () { go(i); });
          grid.appendChild(b); paint(b, i);
        })(i);
        return grid;
      }
      function legend(list) {
        return el("div", { class: "qz-legend" }, list.map(function (x) { return el("span", {}, [el("i", { class: x[0], "aria-hidden": "true" }), x[1]]); }));
      }
      function paintCell(b, i) {
        var q = qs[i], ok = done(q), mark = !!st.marks[i];
        b.className = (ok ? "is-done" : "") + (mark ? " is-marked" : "");
        b.setAttribute("aria-label", "Question " + (i + 1) + (ok ? ", answered" : ", not answered") + (mark ? ", bookmarked" : ""));
        if (i === st.index && st.phase === "quiz") b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      }
      function examMap() {
        st.grid = mapGrid(qs.length, paintCell, function (i) { leave(qs[st.index]); st.index = i; st.phase = "quiz"; st.error = ""; saveDraft(); render(); });
        return el("div", {}, [legend([["", "Not solved / لسه"], ["is-done", "Solved / اتحل"], ["is-marked", "Bookmarked / للمراجعة"]]), st.grid]);
      }
      function repaintMap() { if (timed && st.grid) Array.prototype.forEach.call(st.grid.children, paintCell); }

      function resultMap(items, boxes) {
        function kind(it) { return it.status === "pending" ? "is-wait" : it.status === "graded" && !it.is_correct && it.awarded > 0 ? "is-part" : it.is_correct ? "is-right" : "is-wrong"; }
        var words = { "is-right": "Right / صح", "is-wrong": "Wrong / غلط", "is-part": "Part of the marks / جزء من الدرجة", "is-wait": "Waiting for your teacher / مستني التصحيح" };
        var used = Object.keys(words).filter(function (k) { return items.some(function (it) { return kind(it) === k; }); });
        return el("div", { class: "qz-mapbox" }, [legend(used.map(function (k) { return [k, words[k]]; })), mapGrid(items.length, function (b, i) {
          var k = kind(items[i]); b.className = k; b.setAttribute("aria-label", "Question " + (i + 1) + ", " + words[k].split(" /")[0].toLowerCase());
        }, function (i) { boxes[i].scrollIntoView({ block: "start" }); boxes[i].focus({ preventScroll: true }); })]);
      }
      function done(q) { return q.type === "written" ? !!(st.widgets[q.qid] && st.widgets[q.qid].count()) : answered(q); }

      function renderConfirm() {
        root.appendChild(card([el("p", { class: "qz-question" }, ["Checking your photos…"])]));
        loadWidgets().then(function () {
          if (st.phase !== "confirm") return;
          root.innerHTML = "";
          var missing = qs.filter(function (q) { return !done(q); }).length;
          var send = el("button", { class: "qz-next", type: "button" }, ["Hand in the exam / سلّم الامتحان"]);
          send.addEventListener("click", function () { submitD(); });
          var back = el("button", { class: "qz-retry", type: "button" }, ["← Keep solving"]);
          back.addEventListener("click", function () { st.phase = "quiz"; render(); });
          root.appendChild(card([
            el("p", { class: "qz-question" }, [missing ? missing + " question" + (missing > 1 ? "s" : "") + " not answered yet" : "All questions answered"]),
            el("p", { class: "qz-lede" }, ["After you hand it in, you can't change your answers or take it again."]),
            examMap(),
            el("div", { class: "qz-nav" }, [back, send]),
          ]));
          showClock();
        });
      }

      // The photo boxes of all written questions, with the photos kept on this device, also after a refresh.
      function loadWidgets() {
        var written = qs.filter(function (q) { return q.type === "written"; });
        if (!written.length) return Promise.resolve();
        var all = loadCapture().then(function (cap) {
          return Promise.all(written.map(function (q) { return widgetFor(cap, q).ready; }));
        }).catch(function () { /* no camera tools: the answers still go */ });
        return Promise.race([all, new Promise(function (go) { setTimeout(go, 6000); })]);     // never hold the answers back
      }
      // ---------------------------------------------------------------------------------------------------------------

      function widgetFor(cap, q) {
        if (!st.widgets[q.qid]) st.widgets[q.qid] = cap.createWidget({ key: draftKey + ":" + q.qid, max: q.max_images || 3, onChange: repaintMap });
        return st.widgets[q.qid];
      }

      function renderPage() {
        root.innerHTML = "";
        if (st.phase === "start") return renderStartD();
        if (st.phase === "examstart") return renderExamStart();
        if (st.phase === "examover") return renderExamOver();
        if (st.phase === "confirm") return renderConfirm();
        if (st.phase === "review") return renderReview();
        if (st.phase === "sending" || st.phase === "sendfail") return renderSending();
        renderQuestionD();
      }

      function card(children) {
        return el("div", { class: "qz-card frame" }, [el("span", { class: "tick-br" }), el("span", { class: "tick-bl" })].concat(children));
      }

      function renderStartD() {
        var kids = [
          el("p", { class: "qz-question" }, [quiz.title ? (quiz.title + " — before you start") : "Before you start"]),
          el("div", { class: "qz-verdict" }, [el("span", { class: "qz-verdict__explain" }, ["Signed in as " + session.student_name])]),
          el("div", { class: "qz-verdict" }, [el("span", { class: "qz-verdict__explain" },
            ["Answer every question, then submit once. You'll see which answers were right or wrong after you submit."])]),
        ];
        var actions = el("div", { class: "qz-actions" });
        if (st.draft) {
          var resume = el("button", { class: "qz-next", type: "button" }, ["Resume where you stopped →"]);
          resume.addEventListener("click", function () {
            st.clientId = st.draft.clientId; st.startTime = st.draft.startTime; st.answers = st.draft.answers || {};
            st.index = Math.min(Math.max(0, st.draft.index || 0), qs.length - 1); st.phase = "quiz"; render();
          });
          var fresh = el("button", { class: "qz-retry", type: "button" }, ["Start over"]);
          fresh.addEventListener("click", function () { clearDraft(); st.draft = null; begin(); });
          actions.appendChild(resume); actions.appendChild(fresh);
        } else {
          var go = el("button", { class: "qz-next", type: "button" }, ["Begin quiz →"]);
          go.addEventListener("click", begin);
          actions.appendChild(go);
        }
        kids.push(actions);
        root.appendChild(card(kids));
      }

      function begin() {
        st.startTime = new Date().toISOString(); st.clientId = newId();
        st.answers = {}; st.index = 0; st.phase = "quiz"; st.error = "";
        saveDraft(); render();
      }

      function answered(q) {
        var v = st.answers[q._i];
        if (q.type === "written") return true;
        if (q.type === "match") return Array.isArray(v) && v.length === q.rows.length && v.every(function (x) { return x; });
        if (q.multi) return Array.isArray(v) && v.length > 0;
        return typeof v === "number";
      }

      function leave(q) { var w = q && st.widgets[q.qid]; if (w) w.stop(); }

      function renderQuestionD() {
        var q = qs[st.index];
        var body = el("div", { class: "qz-options" });
        var nextBtn = el("button", { class: "qz-next", type: "button" }, [st.index + 1 < qs.length ? "Next →" : timed ? "Finish →" : "Submit quiz →"]);
        function refresh() { nextBtn.disabled = !timed && !answered(q); repaintMap(); }      // in an exam a question may be skipped

        if (q.type === "match") {
          var cur = Array.isArray(st.answers[q._i]) ? st.answers[q._i].slice() : q.rows.map(function () { return ""; });
          q.rows.forEach(function (row, k) {
            var sel = buildSelect(q.options);
            sel.value = cur[k] || "";
            sel.addEventListener("change", function () { cur[k] = sel.value; st.answers[q._i] = cur.slice(); saveDraft(); refresh(); });
            body.appendChild(el("div", { class: "qz-graded-row" }, [el("span", { class: "qz-graded-row__label" }, [row.label]), sel]));
          });
        } else if (q.type === "written") {
          body.appendChild(el("p", { class: "qz-lede" }, ["Write your answer on paper, then take a clear photo of it" +
            (q.max_marks ? " (" + q.max_marks + " mark" + (q.max_marks > 1 ? "s" : "") + ")" : "") + "."]));
          var slot = el("div", {}, [el("p", { class: "qz-progress" }, ["Loading camera tools…"])]);
          body.appendChild(slot);
          if (st.widgets[q.qid]) { slot.innerHTML = ""; slot.appendChild(st.widgets[q.qid].el); }
          else {
            loadCapture().then(function (cap) {
              slot.innerHTML = ""; slot.appendChild(widgetFor(cap, q).el);
            }, function (e) { slot.innerHTML = ""; slot.appendChild(el("div", { class: "qz-error" }, [e.message])); });
          }
        } else if (q.multi) {
          var picks = Array.isArray(st.answers[q._i]) ? st.answers[q._i].slice() : [];
          q.options.forEach(function (opt, i) {
            var cb = el("input", { type: "checkbox", value: String(i) });
            cb.checked = picks.indexOf(i) !== -1;
            cb.addEventListener("change", function () {
              picks = picks.filter(function (x) { return x !== i; });
              if (cb.checked) picks.push(i);
              st.answers[q._i] = picks.slice().sort(); saveDraft(); refresh();
            });
            body.appendChild(el("div", { class: "qz-graded-row" }, [el("label", { class: "qz-graded-check" }, [cb, " " + opt])]));
          });
          body.insertBefore(el("p", { class: "qz-lede" }, ["Select all that apply."]), body.firstChild);
        } else {
          q.options.forEach(function (opt, i) {
            var btn = el("button", { class: "qz-option" + (st.answers[q._i] === i ? " qz-option--picked" : ""), type: "button" }, [
              el("span", { class: "qz-option__tag" }, [String.fromCharCode(65 + i)]), el("span", {}, [opt]),
            ]);
            btn.addEventListener("click", function () {
              st.answers[q._i] = i; saveDraft();
              Array.prototype.forEach.call(body.children, function (c, j) { c.classList.toggle("qz-option--picked", j === i); });
              refresh();
            });
            body.appendChild(btn);
          });
        }

        var nav = el("div", { class: "qz-nav" });
        if (st.index > 0) {
          var back = el("button", { class: "qz-retry", type: "button" }, ["← Back"]);
          back.addEventListener("click", function () { leave(q); st.index--; saveDraft(); render(); });
          nav.appendChild(back);
        }
        nextBtn.addEventListener("click", function () {
          leave(q);
          if (st.index + 1 >= qs.length) { st.error = ""; if (timed) { st.phase = "confirm"; render(); } else submitD(); return; }
          st.index++; saveDraft(); render();
        });
        nav.appendChild(nextBtn);
        if (timed) nav.appendChild(bookmarkButton());
        st.grid = null;
        refresh();

        root.appendChild(el("div", { class: "qz-progress" }, ["Question " + (st.index + 1) + " of " + qs.length +
          (q.bonus === true ? "  \u00b7  bonus" + (q.type !== "written" ? " +" + marksOf(q) : "") : q.type !== "written" && marksOf(q) !== 1 ? "  \u00b7  " + marksLabel(marksOf(q)) : "")]));
        root.appendChild(card([
          el("p", { class: "qz-question", rich: q.prompt }),
          body,
          st.error ? el("div", { class: "qz-error" }, [st.error]) : null,
          nav,
          timed ? examTools() : null,
        ]));
      }

      // Under the question: the map, open unless the student folds it, and handing in early.
      function examTools() {
        var box = el("details", { class: "qz-mapbox" }, [el("summary", {}, ["All questions / كل الأسئلة"]), examMap()]);
        box.open = !st.mapFolded;
        box.addEventListener("toggle", function () { st.mapFolded = !box.open; });
        var fin = el("button", { class: "qz-retry", type: "button", style: "margin-top:12px" }, ["Finish and hand in…"]);
        fin.addEventListener("click", function () { leave(qs[st.index]); st.phase = "confirm"; render(); });
        box.appendChild(fin);
        return box;
      }
      function bookmarkButton() {
        var b = el("button", { class: "qz-retry qz-bookmark", type: "button" }, [""]);
        function paint() {
          var on = !!st.marks[st.index];
          b.textContent = on ? "★ Bookmarked / متعلّم" : "☆ Bookmark / علّم للمراجعة"; b.setAttribute("aria-pressed", String(on));
        }
        b.addEventListener("click", function () {
          if (st.marks[st.index]) delete st.marks[st.index]; else st.marks[st.index] = true;
          saveDraft(); paint(); repaintMap();
        });
        paint();
        return b;
      }

      // 1) the answers, 2) photos for every written question (best effort), 3) the review.
      // The answers go first: a refused or failed photo can never stop them being saved.
      // The server pairs a photo with its answers by attempt_id, so the order is free.
      function submitD() {
        st.phase = "sending"; st.busy = false; st.photosLater = 0; render();
        loadWidgets().then(sendAnswers);      // photos taken before a refresh are sent too
      }

      function sendPhotos() {
        var failed = 0, sent = 0, lastError = "";
        var g = beginGuard({ message: "\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u0635\u0648\u0631\u2026 / Sending your photos\u2026" });
        var written = qs.filter(function (q) { return q.type === "written" && st.widgets[q.qid]; });
        var total = written.reduce(function (n, q) { return n + st.widgets[q.qid].pending(); }, 0);
        g.set({ step: 0, total: total });
        return written.reduce(function (chain, q) {
          return chain.then(function () {
            return st.widgets[q.qid].upload(function (item, b64) {
              g.set({ message: "\u0635\u0648\u0631\u0629 " + (sent + 1) + " \u0645\u0646 " + total + " / Photo " + (sent + 1) + " of " + total, step: sent, total: total });
              return post({ action: "upload_written_image", kind: "quiz", lesson_path: lessonPath, attempt_id: st.clientId,
                            question_id: q.qid, image_id: item.id, data_base64: b64, mime_type: "image/jpeg" }, function () { st.busy = true; g.busy(); })
                .then(function (res) { sent++; g.set({ step: sent, total: total }); return res; });
            }).then(function (r) { if (!r || !r.ok) { failed++; lastError = (r && r.error) || lastError || "Upload failed."; } },
                    function (e) { failed++; lastError = (e && e.message) || lastError || "Upload failed."; });
          });
        }, Promise.resolve()).then(function () {
          st.photosLater = failed; st.photoError = failed ? lastError : "";
          var attached = written.reduce(function (n, q) { return n + (st.widgets[q.qid] ? st.widgets[q.qid].count() : 0); }, 0);
          try {
            postToDrive({ action: "report_photos", kind: "quiz", student_id: session.student_id, name: session.student_name,
              lesson: quiz.lesson || null, lesson_path: lessonPath, attempt_id: st.clientId, expected: attached, error: st.photoError ? (String(st.photoError) + " [" + (navigator.userAgent || "").replace(/^Mozilla\/5\.0 /, "").slice(0, 90) + "]") : "" })
              .catch(function () { /* the ping is optional */ });
          } catch (e) { /* the ping is optional */ }
          return failed;
        });
      }

      // Closes the full-screen screen once answers + photos + review are all settled.
      function finishGuard(g) {
        if (st.phase === "sendfail") {
          g.fail({
            message: "\u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 \u0644\u0633\u0647 / Not sent yet",
            detail: st.error || undefined,
            retry: function () { if (st.sendStep === "review") { st.phase = "sending"; render(); fetchReview().then(function () { finishGuard(g); }); } else sendAnswers(); }
          });
        } else if (st.photosLater) {
          g.fail({
            message: "\u062a\u0645 \u062d\u0641\u0638 \u0625\u062c\u0627\u0628\u0627\u062a\u0643 \u2713 \u0644\u0643\u0646 \u0627\u0644\u0635\u0648\u0631 \u0644\u0633\u0647 \u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 / Answers saved \u2713 \u2014 photos not sent yet",
            detail: "\u0627\u0636\u063a\u0637 \u00ab\u0627\u0628\u0639\u062a \u062a\u0627\u0646\u064a\u00bb \u0644\u0645\u0627 \u0627\u0644\u0646\u062a \u064a\u0628\u0642\u0649 \u0623\u062d\u0633\u0646. / Tap Try again when your connection is better.",
            retry: function () { sendPhotos().then(function () { return fetchReview(); }).then(function () { finishGuard(g); }); }
          });
        } else {
          g.success({});
        }
      }

      function sendAnswers() {
        // Right before sending: if the account was opened on another device meanwhile, stop here
        // (answers are in the draft) instead of submitting and losing the photos.
        st.phase = "sending"; st.error = ""; render();
        return sessionStillValid(session).then(function (ok) {
          if (ok) return sendAnswersNow();
          saveDraft(); signedOut();
        });
      }

      function sendAnswersNow() {
        var g = beginGuard({ message: "بنحفظ إجاباتك… / Saving your answers…" });
        if (!st.endTime) st.endTime = new Date().toISOString();
        var record = {
          action: "upload_quiz_result", type: "quiz", client_id: st.clientId,
          subject: quiz.subject || null, lesson: quiz.lesson || null, lesson_path: lessonPath, quiz_title: quiz.title || null,
          name: session.student_name, email: null, date: isoDate(new Date(st.startTime)), start_time: st.startTime, end_time: st.endTime,
          answers: qs.map(function (q) { var v = st.answers[q._i]; return { i: q._i, v: v === undefined ? null : v }; }),
          // How many photos each written answer has on this device (they upload right after the answers).
          // Used only for the teacher's notification; the real photo count comes from the server.
          photo_counts: qs.reduce(function (o, q) { if (q.type === "written" && st.widgets[q.qid]) o[q.qid] = st.widgets[q.qid].count(); return o; }, {}),
        };
        st.phase = "sending"; st.error = ""; render();
        return post(record, function () { st.busy = true; g.busy(); render(); }).then(function () {
          saveLastAttempt(quiz, { date: record.date, pending: true });   // unlocks the solution video on this page
          return sendPhotos().then(function () { return fetchReview(); }).then(function () { finishGuard(g); });
        }, function (err) {
          st.phase = "sendfail"; st.error = (err && err.message) || "Couldn't reach the server."; st.sendStep = "answers"; render();
          finishGuard(g);
        });
      }

      function fetchReview() {
        return post({ action: "get_quiz_review", lesson_path: lessonPath, client_id: st.clientId }).then(function (data) {
          st.review = data.review;
          if (timed && mediaSlot && mediaSlot.style.display === "none") {      // handed in: the solution may be watched now
            root.parentNode.insertBefore(mediaSlot, root.nextSibling);       // below the result
            mediaSlot.style.display = ""; mediaSlot.removeAttribute("data-vp-mounted");
            if (window.VideoSlot) window.VideoSlot.mountSlot(mediaSlot);
          }
          saveLastAttempt(quiz, { score: data.review.score, total: data.review.total, date: isoDate(new Date(st.startTime)) });
          clearDraft();
          // Photos that did not go through stay on this device (and in the widgets) so they can be re-sent.
          if (!st.photosLater) { Object.keys(st.widgets).forEach(function (k) { st.widgets[k].clear(); }); st.widgets = {}; }
          st.phase = "review"; render();
        }, function (err) {
          st.phase = "sendfail"; st.error = (err && err.message) || "Couldn't load your answers."; st.sendStep = "review"; render();
        });
      }

      function renderSending() {
        var kids = [];
        if (st.phase === "sending") {
          kids.push(el("p", { class: "qz-question" }, [st.sendStep === "review" ? "Loading your answers…" : st.timeUp ? "Time is up. Sending your answers… / الوقت خلص، بنبعت إجاباتك" : "Submitting…"]));
          kids.push(el("div", { class: "qz-progress" }, [st.busy ? "Still saving — lots of results are coming in. Please keep this page open…" : "Sending your answers and photos. Please keep this page open."]));
        } else {
          kids.push(el("p", { class: "qz-question" }, [st.sendStep === "review" ? "Submitted — couldn't load your answers yet" : "Couldn't submit yet"]));
          kids.push(el("div", { class: "qz-error" }, [st.error]));
          var retry = el("button", { class: "qz-next", type: "button" }, [st.sendStep === "review" ? "Show my answers" : "Retry sending"]);
          retry.addEventListener("click", function () { if (st.sendStep === "review") { st.phase = "sending"; render(); fetchReview(); } else sendAnswers(); });
          kids.push(el("div", { class: "qz-actions" }, [retry]));
        }
        root.appendChild(card(kids));
      }

      function renderReview() {
        var rv = st.review, total = rv.total || 0;
        var pct = total ? Math.round((rv.score / total) * 100) : 0;
        var kids = [
          el("div", { class: "qz-summary__score" }, [rv.score + " / " + total]),
          el("div", { class: "qz-summary__label" }, [pct + "% · " + session.student_name + (rv.pending ? " · " + rv.pending + " answer" + (rv.pending > 1 ? "s" : "") + " waiting for your teacher to grade" : "")]),
        ];
        if (timed) kids.push(el("div", { class: "qz-summary__label", dir: "auto" }, ["🔒 Handed in: this exam is now locked. / اتسلّم والامتحان اتقفل."]));
        if (st.photosLater) {
          var again = el("button", { class: "qz-next", type: "button" }, ["Send photos again"]);
          again.addEventListener("click", function () {
            again.disabled = true; again.textContent = "Sending\u2026";
            var g2 = beginGuard({ message: "\u0628\u0646\u0628\u0639\u062a \u0627\u0644\u0635\u0648\u0631\u2026 / Sending your photos\u2026" });
            sendPhotos().then(function () { return fetchReview(); }).then(function () { finishGuard(g2); });
          });
          kids.push(el("div", { class: "qz-error", dir: "auto" }, ["\u062a\u0645 \u062d\u0641\u0638 \u0625\u062c\u0627\u0628\u0627\u062a\u0643 \u2713 \u0627\u0644\u0635\u0648\u0631\u0629 \u0647\u062a\u062a\u0628\u0639\u062a \u0628\u0639\u062f\u064a\u0646. / Your answers are saved. " + st.photosLater + " photo answer" + (st.photosLater > 1 ? "s" : "") + " didn\u2019t go through yet."]));
          if (st.photoError) kids.push(el("div", { class: "qz-error", dir: "ltr" }, ["Reason: " + st.photoError]));
          if (isSessionError(st.photoError)) {
            kids.push(el("div", { class: "qz-error", dir: "auto" }, [SIGNED_OUT_MSG]));
            var inBtn = el("button", { class: "qz-next", type: "button" }, ["Sign in again"]);
            inBtn.addEventListener("click", function () {
              try { window.AuthEngine.clearSession(); } catch (e) { /* nothing to clear */ }
              window.AuthEngine.openSignIn();
            });
            kids.push(inBtn);
          } else kids.push(again);
        }
        var boxes = [], mapAt = kids.length;
        rv.items.forEach(function (it, k) {
          var tagText = it.status === "correct" ? "Correct" : it.status === "pending" ? "Pending grading"
            : it.status === "graded" ? (it.awarded + " / " + it.max) : "Not quite";
          if (it.bonus) tagText = it.type !== "written" ? (it.status === "correct" ? "Bonus +" + it.marks : "Bonus, not this time") : "Bonus · " + tagText;
          else if (it.type !== "written" && it.marks !== undefined && Number(it.marks) !== 1) tagText += " \u00b7 " + (it.status === "correct" ? it.marks : 0) + " / " + it.marks;
          var tagClass = it.status === "correct" || (it.status === "graded" && it.is_correct) ? "pass" : it.status === "pending" ? "pending" : "fail";
          var lines = [];
          if (it.type === "written") {
            lines.push(el("div", { class: "qz-review__line" }, ["Your answer: ", it.your_answer || "no photo attached"]));
            if (it.note) lines.push(el("div", { class: "qz-review__line" }, ["Teacher’s note: ", it.note]));
          } else {
            lines.push(el("div", { class: "qz-review__line" }, ["Your answer: ", it.your_answer || "—"]));
            if (it.status !== "correct") lines.push(el("div", { class: "qz-review__line" }, ["Correct answer: ", it.correct_answer]));
          }
          if (it.explain) lines.push(el("span", { class: "qz-verdict__explain" }, [it.explain]));
          kids.push(boxes[k] = el("div", { class: "qz-review__item", tabindex: "-1" }, [
            el("p", { class: "qz-question", rich: (k + 1) + ". " + it.question }),
            el("span", { class: "qz-verdict__tag qz-verdict__tag--" + tagClass }, [tagText]),
          ].concat(lines)));
        });
        if (timed) kids.splice(mapAt, 0, resultMap(rv.items, boxes));
        kids.push(el("div", { class: "qz-nav" }, [
          el("a", { class: "qz-retry", href: "/dashboard/student.html", style: "text-decoration:none" }, ["My mistakes in the dashboard"]),
          timed ? null : (function () {
            var again = el("button", { class: "qz-retry", type: "button" }, ["Try again"]);
            again.addEventListener("click", function () {
              st.phase = "start"; st.review = null; st.answers = {}; st.index = 0; st.clientId = null; st.startTime = null; st.endTime = null; st.draft = null; render();
            });
            return again;
          })(),
        ]));
        root.appendChild(el("div", { class: "qz-summary frame" }, [el("span", { class: "tick-br" }), el("span", { class: "tick-bl" })].concat(kids)));
      }
    }

    function startQuiz(session) {
      var state = {
        index: 0,
        score: 0,
        started: false,
        finished: false,
        studentId: session.student_id,
        studentName: session.student_name,
        startTime: null,
        endTime: null,
        answers: [], // { question, chosen, correct_answer, is_correct, chapter }
        clientId: null, // one id per attempt — lets the server drop re-sent copies
        record: null,   // the finished attempt, kept so it can be re-sent
        syncStatus: null, // null | "pending" | "ok" | "failed" | "not-configured"
      };

      render();

      function render() { renderPage(); typeset(root); }

      function renderPage() {
        root.innerHTML = "";
        if (!state.started) { renderStart(); return; }
        if (state.index >= quiz.questions.length) { renderSummary(); return; }
        renderQuestion();
      }

      function renderStart() {
        var errorMsg = el("div", { class: "qz-error" });

        var beginBtn = el("button", { class: "qz-next", type: "button" }, ["Begin quiz \u2192"]);
        beginBtn.addEventListener("click", function () {
          state.startTime = new Date().toISOString();
          state.clientId = newId();
          state.started = true;
          render();
        });

        var cardChildren = [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          el("p", { class: "qz-question" }, [quiz.title ? (quiz.title + " — before you start") : "Before you start"]),
          el("div", { class: "qz-verdict" }, [
            el("span", { class: "qz-verdict__explain" }, ["Signed in as " + state.studentName]),
          ]),
        ];

        var last = loadLastAttempt(quiz);
        if (last && typeof last.score === "number" && typeof last.total === "number") {
          var pct = last.total ? Math.round((last.score / last.total) * 100) : 0;
          var whenLabel = last.date ? " \u00b7 " + last.date : "";
          cardChildren.push(el("div", { class: "qz-verdict" }, [
            el("span", { class: "qz-verdict__tag qz-verdict__tag--pass" }, ["Last attempt"]),
            el("span", { class: "qz-verdict__explain" }, [
              last.score + " / " + last.total + " (" + pct + "%)" + whenLabel +
              ". Starting again will record a new attempt."
            ]),
          ]));
        }

        cardChildren.push(errorMsg);
        cardChildren.push(el("div", { class: "qz-actions" }, [beginBtn]));

        var card = el("div", { class: "qz-card frame" }, cardChildren);
        root.appendChild(card);
      }

      function recordAnswer(q, isCorrect, chosenText, correctText) {
        if (isCorrect) state.score = Math.round((state.score + q.marks) * 100) / 100;
        if (!q.bonus) state.answered = Math.round(((state.answered || 0) + q.marks) * 100) / 100;
        state.answers.push({
          i: state.index,
          marks: q.marks,
          is_bonus: q.bonus || undefined,
          question: q.prompt,
          type: q.type,
          chosen: chosenText,
          correct_answer: correctText,
          is_correct: isCorrect,
          chapter: (typeof q.chapter !== "undefined") ? q.chapter : null,
        });
      }

      function showVerdict(card, correct, explain) {
        var verdict = el("div", { class: "qz-verdict" }, [
          el("span", { class: correct ? "qz-verdict__tag qz-verdict__tag--pass" : "qz-verdict__tag qz-verdict__tag--fail" },
            [correct ? "Correct" : "Not quite"]),
          explain ? el("span", { class: "qz-verdict__explain" }, [explain]) : null,
        ]);
        card.appendChild(verdict);
        typeset(verdict);
      }

      function appendNextButton(actions) {
        var isLast = state.index + 1 >= quiz.questions.length;
        var nextBtn = el("button", { class: "qz-next", type: "button" }, [isLast ? "See score \u2192" : "Next \u2192"]);
        nextBtn.addEventListener("click", function () {
          if (isLast && !state.endTime) state.endTime = new Date().toISOString();
          state.index++;
          render();
        });
        actions.appendChild(nextBtn);
      }

      // Legacy mcq (single correct answer) and true/false both render as
      // click-an-option-for-instant-feedback — true/false is really just
      // a 2-option single-choice question, so it reuses this unchanged.
      function renderSingleChoice(q, card, optionsWrap, actions) {
        var answered = false;
        q.options.forEach(function (opt, i) {
          var btn = el("button", { class: "qz-option", type: "button" }, [
            el("span", { class: "qz-option__tag" }, [String.fromCharCode(65 + i)]),
            el("span", {}, [opt]),
          ]);
          btn.addEventListener("click", function () {
            if (answered) return;
            answered = true;

            var correct = q.correctIndices.indexOf(i) !== -1;
            recordAnswer(q, correct, opt, q.options[q.correctIndices[0]]);

            Array.prototype.forEach.call(optionsWrap.children, function (child, j) {
              child.disabled = true;
              if (q.correctIndices.indexOf(j) !== -1) child.classList.add("qz-option--correct");
              else if (j === i) child.classList.add("qz-option--incorrect");
            });

            showVerdict(card, correct, q.explain);
            appendNextButton(actions);
          });
          optionsWrap.appendChild(btn);
        });
      }

      // "Select all that apply" mcq — needs an explicit Submit since
      // grading only makes sense once every checkbox has been decided.
      function renderMultiChoice(q, card, optionsWrap, actions) {
        var checks = q.options.map(function (opt) {
          var cb = el("input", { type: "checkbox", value: opt });
          var label = el("label", { class: "qz-graded-check" }, [cb, " " + opt]);
          optionsWrap.appendChild(el("div", { class: "qz-graded-row" }, [label]));
          return { opt: opt, cb: cb, label: label };
        });
        var errorMsg = el("div", { class: "qz-error" });
        var submitBtn = el("button", { class: "qz-next", type: "button" }, ["Submit answer \u2192"]);
        submitBtn.addEventListener("click", function () {
          if (!checks.some(function (c) { return c.cb.checked; })) {
            errorMsg.textContent = "Choose at least one option.";
            return;
          }
          submitBtn.disabled = true;
          checks.forEach(function (c) { c.cb.disabled = true; });

          var chosenOpts = checks.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.opt; });
          var correctOpts = q.correctIndices.map(function (i) { return q.options[i]; });
          var isCorrect = chosenOpts.length === correctOpts.length &&
            chosenOpts.slice().sort().every(function (v, i) { return v === correctOpts.slice().sort()[i]; });

          checks.forEach(function (c) {
            var shouldBeChecked = correctOpts.indexOf(c.opt) !== -1;
            if (shouldBeChecked || c.cb.checked) {
              c.label.classList.add(shouldBeChecked ? "qz-graded-check--correct" : "qz-graded-check--incorrect");
            }
          });

          recordAnswer(q, isCorrect, chosenOpts.join(", "), correctOpts.join(", "));
          showVerdict(card, isCorrect, q.explain);
          actions.removeChild(submitBtn);
          appendNextButton(actions);
        });
        actions.appendChild(errorMsg);
        actions.appendChild(submitBtn);
      }

      // Matching — one dropdown per row, all graded together on Submit.
      // Scored as one all-or-nothing question (matches the "Score X/N
      // questions" progress line elsewhere), not per-row.
      function renderMatchChoice(q, card, optionsWrap, actions) {
        var rowSelects = q.rows.map(function (row) {
          var sel = buildSelect(q.options);
          var rowEl = el("div", { class: "qz-graded-row" }, [
            el("span", { class: "qz-graded-row__label" }, [row.label]),
            sel,
          ]);
          optionsWrap.appendChild(rowEl);
          return { select: sel, rowEl: rowEl };
        });
        var errorMsg = el("div", { class: "qz-error" });
        var submitBtn = el("button", { class: "qz-next", type: "button" }, ["Submit answer \u2192"]);
        submitBtn.addEventListener("click", function () {
          if (rowSelects.some(function (r) { return r.select.value === ""; })) {
            errorMsg.textContent = "Match every row before submitting.";
            return;
          }
          submitBtn.disabled = true;
          rowSelects.forEach(function (r) { r.select.disabled = true; });

          var allCorrect = true;
          var chosenParts = [], correctParts = [];
          q.rows.forEach(function (row, i) {
            var chosen = rowSelects[i].select.value;
            var ok = chosen === row.correct;
            if (!ok) allCorrect = false;
            chosenParts.push(row.label + ": " + chosen);
            correctParts.push(row.label + ": " + row.correct);
            rowSelects[i].rowEl.classList.add(ok ? "qz-graded-row--correct" : "qz-graded-row--incorrect");
          });

          recordAnswer(q, allCorrect, chosenParts.join("; "), correctParts.join("; "));
          showVerdict(card, allCorrect, q.explain);
          actions.removeChild(submitBtn);
          appendNextButton(actions);
        });
        actions.appendChild(errorMsg);
        actions.appendChild(submitBtn);
      }

      function renderQuestion() {
        var q = toChoiceForm(quiz.questions[state.index]);

        var progress = el("div", { class: "qz-progress" }, [
          "Question " + (state.index + 1) + " of " + quiz.questions.length +
          "  \u00b7  Score " + state.score + "/" + (state.answered || 0) + (q.bonus || q.marks !== 1 ? "  \u00b7  " + marksLabel(q.marks, q.bonus) : ""),
        ]);

        var questionEl = el("p", { class: "qz-question", rich: q.prompt });
        var optionsWrap = el("div", { class: "qz-options" });
        var actions = el("div", { class: "qz-actions" });

        var card = el("div", { class: "qz-card frame" }, [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          questionEl,
          optionsWrap,
          actions,
        ]);

        if (q.kind === "single") renderSingleChoice(q, card, optionsWrap, actions);
        else if (q.kind === "multi") renderMultiChoice(q, card, optionsWrap, actions);
        else renderMatchChoice(q, card, optionsWrap, actions);

        root.appendChild(progress);
        root.appendChild(card);
      }

      // Posts state.record. Safe to call again for the same attempt (retry
      // button): same client_id, so the server ignores it if the first try
      // actually landed.
      function sendResult() {
        state.syncStatus = "pending";
        state.busy = false;
        // The server says "busy" when many students save at once; the send is
        // repeated automatically (same client_id, so never a duplicate) and the
        // page just says it is still saving.
        var lg = beginGuard({ message: "بنحفظ إجاباتك… / Saving your answers…" });
        postToDrive(withSession(session, Object.assign({ action: "upload_quiz_result" }, state.record)), function () { state.busy = true; lg.busy(); render(); })
          .then(function () { state.busy = false; state.syncStatus = "ok"; dequeueSubmission(state.record.client_id); render(); lg.success({}); })
          .catch(function (err) {
            state.busy = false;
            state.syncStatus = (err && err.message === "not-configured") ? "not-configured" : "failed";
            render();
            lg.fail({
              message: "\u0645\u0627\u0627\u062a\u0628\u0639\u062a\u0634 \u0644\u0633\u0647 / Not sent yet",
              detail: state.syncStatus === "not-configured" ? "Saved on this device. Delivery isn't set up yet \u2014 tell your teacher." : undefined,
              retry: state.syncStatus === "failed" ? function () { sendResult(); } : null
            });
          });
      }

      function totalMarks() {
        return Math.round(quiz.questions.reduce(function (n, q) { return n + (q.bonus === true ? 0 : marksOf(q)); }, 0) * 100) / 100;
      }

      function renderSummary() {
        if (!state.finished) {
          state.finished = true;
          if (!state.endTime) state.endTime = new Date().toISOString();

          // Full question list (v2 record shape), not just misses — lets
          // grading aggregate by chapter later. wrong_questions is still
          // sent alongside for Code.gs instances that haven't picked up
          // the v2 handler yet.
          var allQuestions = state.answers.map(function (a) {
            return {
              question: a.question,
              type: a.type,
              your_answer: a.chosen,
              correct_answer: a.correct_answer,
              is_correct: a.is_correct,
              chapter: a.chapter,
              i: a.i,
              marks: a.marks,
              is_bonus: a.is_bonus,
            };
          });
          var wrongQuestions = state.answers
            .filter(function (a) { return !a.is_correct; })
            .map(function (a) {
              return { question: a.question, your_answer: a.chosen, correct_answer: a.correct_answer };
            });

          var record = {
            type: "quiz",
            client_id: state.clientId,
            subject: quiz.subject || null,
            lesson: quiz.lesson || null,
            lesson_path: fullLessonPath(),   // for the quiz-gate re-check server-side — see the note above fullLessonPath()
            quiz_title: quiz.title || null,
            student_id: state.studentId,
            name: state.studentName,
            email: null,
            date: isoDate(new Date(state.startTime)),
            start_time: state.startTime,
            end_time: state.endTime,
            score: state.score,
            total: totalMarks(),
            questions: allQuestions,
            wrong_questions: wrongQuestions,
          };

          queueSubmission(record);
          saveLastAttempt(quiz, record);
          state.record = record;
          sendResult();
        }

        var total = totalMarks();
        var pct = total ? Math.round((state.score / total) * 100) : 0;
        var summaryChildren = [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
          el("div", { class: "qz-summary__score" }, [state.score + " / " + total]),
          el("div", { class: "qz-summary__label" }, [pct + "% correct \u00b7 " + state.studentName]),
        ];
        // Matches assign.js's existing wording/tone for the same two cases,
        // so a student sees consistent language whether it's a quiz or an
        // assignment that didn't make it to the server.
        if (state.syncStatus === "not-configured") {
          summaryChildren.push(el("div", { class: "qz-error" }, [
            "Saved on this device. Result delivery isn't fully set up yet \u2014 let your instructor know.",
          ]));
        } else if (state.syncStatus === "failed") {
          summaryChildren.push(el("div", { class: "qz-error" }, [
            "Saved on this device, but couldn't reach the server just now. It'll still be here if you check back \u2014 consider letting your instructor know just in case.",
          ]));
        }
        if (state.syncStatus === "pending") {
          summaryChildren.push(el("div", { class: "qz-progress" }, [state.busy ? "Still saving \u2014 lots of results are coming in. Please keep this page open\u2026" : "Saving your result\u2026"]));
        }
        if (state.syncStatus === "failed") {
          var resendBtn = el("button", { class: "qz-next", type: "button" }, ["Retry sending"]);
          resendBtn.addEventListener("click", function () { sendResult(); render(); });
          summaryChildren.push(resendBtn);
        }
        summaryChildren.push(el("button", { class: "qz-retry", type: "button" }, ["Try again"]));

        var summary = el("div", { class: "qz-summary frame" }, summaryChildren);
        summary.querySelector(".qz-retry").addEventListener("click", function () {
          state.index = 0;
          state.score = 0; state.answered = 0;
          state.started = false;
          state.finished = false;
          state.startTime = null;
          state.endTime = null;
          state.answers = [];
          state.clientId = null;
          state.record = null;
          state.syncStatus = null;
          render();
        });
        root.appendChild(summary);
      }
    }
  }

  window.QuizEngine = { mount: mount };
})();
