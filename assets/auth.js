/* ==========================================================================
   auth.js — phone+password student identity for teaching.ezznasr.dev

   Backed by Code.gs's "check_student" / "register_student" / "login_student"
   / "reset_password" actions and a Students Google Sheet (phone |
   password_hash | display_name | created_at). The password itself never leaves the browser — only a
   SHA-256 hash of it does (crypto.subtle.digest). The server just compares
   hashes; it never sees the plaintext.

   Session — { student_id, student_name, session_token, year,
   parent_phone, is_admin, role } — is cached in localStorage under
   "teaching_session" so a returning student on the same device/browser
   skips straight past this gate on their next quiz/assignment.
   session_token is what proves a "give me my data" call (dashboards)
   actually came from that student having logged in, since student_id
   alone is just their phone number's digits — not a secret. is_admin is
   server-reported only (set by hand on one Sheet row, never writable
   through any action here) — student.html/master.html use it to decide
   which dashboard a signed-in account should land on, but it is NOT
   itself a security boundary: Code.gs's admin_get_all re-checks
   is_admin server-side on every call regardless of what the client
   thinks it knows.

   Forgot password — the login step has a "Forgot password?" link. The
   student re-types the parent phone number they registered with plus a new
   password; Code.gs's reset_password checks the parent number and, if it
   matches, replaces ONLY the password hash (nothing else on their account
   or in their quiz/assignment history changes) and signs them in.

   Two independent things happen here:

   1. AuthEngine.mount(rootSelector, onReady) — the phone -> login/register
      GATE. Only relevant on pages that actually need to know who's
      answering (quiz.html, assignment.html). Renders into rootSelector
      while signed out; once signed in, calls onReady(session) and leaves
      rootSelector alone (the caller's own engine takes over from there).

   2. The global corner widget — a small "Signed in as X" pill (or "Sign
      in" pill when signed out) fixed to the bottom-right corner, present
      on ANY page that loads this script. Clicking it when signed out opens
      the same phone -> login/register flow in a floating modal. Its own
      CSS is injected by this file — no per-page <style> block needed.
   ========================================================================== */

(function () {
  "use strict";

  var SESSION_KEY = "teaching_session";
  // SITE VERSION STAMP. Every saved session carries the site version it was made under (site_v).
  // A session older than MIN_SESSION_VERSION (or with no stamp) is dropped on read and the person
  // is asked to sign in again - instead of failing silently on a photo upload with a token the
  // server no longer accepts. Raise both numbers (and the ?v= on the shared <script> tags, which
  // must equal SITE_VERSION - test R-SESS-VER) whenever sessions must be renewed.
  var SITE_VERSION = 20261125;
  var MIN_SESSION_VERSION = 20261125;
  var NOTICE_KEY = "teaching_session_notice";
  var DRIVE_ENDPOINT = "https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec";

  // Handasa logo + name on top of every sign-in screen (modal and inline gate).
  function brandHead() {
    return el("div", { class: "aew-brand", translate: "no" }, [
      el("img", { src: "/assets/brand/handasa-mark.svg", alt: "", width: "26", height: "26" }),
      el("span", {}, ["Handasa"]),
      el("span", { class: "aew-brand-ar", lang: "ar" }, ["هندسة"])
    ]);
  }

  var CLOSE_ICON =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function backIcon() {
    return el("span", {
      class: "aew-back-icon",
      html: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    });
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else if (k === "html") node.innerHTML = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      // null/undefined/false are skipped; DOM nodes pass through; anything
      // else (a number like 0 or 123, a value the Sheet turned into a
      // number) is shown as text instead of throwing inside appendChild.
      if (c === null || c === undefined || c === false) return;
      node.appendChild(
        typeof c === "object" && typeof c.nodeType === "number"
          ? c
          : document.createTextNode(String(c)),
      );
    });
    return node;
  }

  // Toggles a button between idle and "working" — working dims the button
  // (kept visible, just disabled-looking) and inserts a real progress-bar
  // element right after it in the DOM. This is a plain sibling, not a
  // positioned ::after — it can't detach from the button and render
  // somewhere else on the page, unlike the old ring approach.
  function setBusy(btn, busy) {
    btn.disabled = busy;
    if (busy) {
      btn.classList.add("is-loading");
      if (!btn._qzLoadbar) {
        var bar = el("div", { class: "qz-loadbar" }, [
          el("div", { class: "qz-loadbar__fill" }),
        ]);
        btn.insertAdjacentElement("afterend", bar);
        btn._qzLoadbar = bar;
      }
    } else {
      btn.classList.remove("is-loading");
      if (btn._qzLoadbar) {
        btn._qzLoadbar.remove();
        btn._qzLoadbar = null;
      }
    }
  }

  function maskPhone(phone) {
    var digits = normalizeDigits(phone);
    if (digits.length <= 4) return digits;
    return "\u2022\u2022\u2022\u2022 " + digits.slice(-4);
  }

  // Shared checkmark-draw success content, used by both the inline gate
  // and the floating modal so the animation/timing feels identical.
  var SUCCESS_ANIM_MS = 1100; // must match the CSS: circle .5s + check .3s@.5s + msg .35s@.75s
  function buildSuccessContent(name) {
    var svg =
      '<svg viewBox="0 0 52 52" class="qz-success__check" aria-hidden="true">' +
      '<circle cx="26" cy="26" r="24"/>' +
      '<path d="M14 27l7 7 16-16"/>' +
      "</svg>";
    return [
      el("div", { class: "qz-success__badge", html: svg }),
      el("p", { class: "qz-success__msg" }, [
        name ? "Welcome, " + name + "!" : "You're signed in!",
      ]),
    ];
  }

  // -- Phone numbers -----------------------------------------------------------
  // These mirror Code.gs (_normalizePhone / _canonicalPhone) — keep the two in
  // step. Digits only, with Arabic-Indic (\u0660-\u0669) and Eastern Arabic-Indic
  // (\u06F0-\u06F9) digits converted first: a student on an Arabic keyboard
  // types those, and stripping "everything that isn't 0-9" left them with no
  // number at all ("Enter a valid phone number" with nothing to fix).
  function normalizeDigits(value) {
    return String(value == null ? "" : value)
      .replace(/[\u0660-\u0669]/g, function (d) {
        return d.charCodeAt(0) - 0x0660;
      })
      .replace(/[\u06F0-\u06F9]/g, function (d) {
        return d.charCodeAt(0) - 0x06f0;
      })
      .replace(/[^0-9]/g, "");
  }

  // The one canonical form of an Egyptian mobile: 01XXXXXXXXX.
  // "+20 101 234 5678", "0020 1012345678", "201012345678", "+2001012345678"
  // and "1012345678" (leading 0 lost) all become "01012345678". Anything that
  // doesn't look like an Egyptian mobile is returned as plain digits.
  function canonicalPhone(value) {
    var d = normalizeDigits(value);
    var m = /^(?:0020|20)(0?1\d{9})$/.exec(d);
    if (m) d = m[1];
    if (/^1[0125]\d{8}$/.test(d)) d = "0" + d;
    return d;
  }

  function isEgyptMobile(digits) {
    return /^01[0125]\d{8}$/.test(digits);
  }

  var PHONE_HELP = "Phone numbers are 11 digits starting with 01.";

  // Lenient: an existing account may have been created with an older,
  // odder number format, so the first screen only asks for "some digits".
  function looksLikePhone(value) {
    return normalizeDigits(value).length >= 6;
  }

  // Password reset compares the parent number on its last 10 digits
  // (Code.gs handleResetPassword), so it needs the full number.
  function looksLikeFullPhone(value) {
    return normalizeDigits(value).length >= 10;
  }

  // What the student typed, in its canonical form, and whether it is good
  // enough to REGISTER a new account with: an Egyptian mobile, or an explicit
  // international number (starts with "+", 8-15 digits).
  function readPhone(raw) {
    var text = String(raw == null ? "" : raw).trim();
    var digits = normalizeDigits(text);
    var phone = canonicalPhone(text);
    return {
      ok: digits.length >= 6,
      phone: phone,
      registrable:
        isEgyptMobile(phone) ||
        (text.charAt(0) === "+" && digits.length >= 8 && digits.length <= 15),
    };
  }

  function samePhone(a, b) {
    var x = normalizeDigits(a),
      y = normalizeDigits(b);
    if (!x || !y) return false;
    if (x === y) return true;
    return x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10);
  }

  // The parent's number, checked and canonicalised. It has to be a full
  // number (password reset matches on it) and can't be the student's own —
  // kids often type their own number, and then reset can never work.
  function checkParentPhone(raw, ownPhone) {
    if (!looksLikeFullPhone(raw)) {
      return {
        error:
          "Enter your parent's full phone number (11 digits starting with 01).",
      };
    }
    var parent = canonicalPhone(raw);
    if (ownPhone && samePhone(parent, ownPhone)) {
      return {
        error: "That's your own number \u2014 enter your parent's phone number.",
      };
    }
    return { phone: parent };
  }

  // A password <input> plus a "Show"/"Hide" toggle, wrapped together so
  // the toggle can be positioned inside the field. inputClass is applied
  // to the <input> itself (callers use different class names: "qz-input"
  // inline vs. none in the floating modal, which styles via ".aew-modal
  // input" instead); toggleClass picks which button skin to use.
  function passwordField(
    placeholder,
    inputClass,
    toggleClass,
    autocompleteValue,
  ) {
    var input = el("input", {
      class: inputClass || "",
      type: "password",
      placeholder: placeholder,
      required: "required",
      autocomplete: autocompleteValue || "current-password",
    });
    var toggle = el(
      "button",
      { class: toggleClass, type: "button", tabindex: "-1" },
      ["Show"],
    );
    toggle.addEventListener("click", function () {
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.textContent = show ? "Hide" : "Show";
    });
    var wrap = el("div", { class: "qz-pwfield" }, [input, toggle]);
    return { wrap: wrap, input: input };
  }

  // Turns a login/register/reset response (or a stored session) into the
  // session we keep. Names and phones are ALWAYS text: a name the Sheet had
  // turned into a number ("123") used to reach the page as a number and
  // crash the sign-in widget on every page.
  function sessionFromResponse(data) {
    return {
      student_id: String(data.student_id == null ? "" : data.student_id),
      student_name: String(data.student_name == null ? "" : data.student_name),
      session_token: data.session_token,
      year: String(data.year || ""),
      parent_phone: canonicalPhone(data.parent_phone || ""),
      is_admin: !!data.is_admin,
      // Phase 3: "admin" | "assistant" | "teacher" | "student". Staff keep is_admin false, so pages
      // must read role, never infer it from is_admin alone. A reply or cached session from
      // before roles existed has none: admin if is_admin, else student.
      role: normalizeRole(data.role, data.is_admin),
      site_v: Number(data.site_v) || SITE_VERSION,
    };
  }

  function normalizeRole(role, isAdmin) {
    if (isAdmin) return "admin";
    return role === "assistant" || role === "admin" || role === "teacher" ? role : "student";
  }

  function getSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      // A cached session from before session_token existed (or one that
      // otherwise lost it) can't authenticate anything server-side —
      // treat it as no session at all so the person re-logs in and gets
      // a real token, instead of landing on completeProfile with a
      // session that fails with "Missing session." the moment it POSTs.
      if (!(parsed && parsed.student_id && parsed.session_token)) return null;
      // Made under an older site version: expire it (checked BEFORE sessionFromResponse, which
      // would otherwise stamp it as current).
      if ((Number(parsed.site_v) || 0) < MIN_SESSION_VERSION) { expireSession(); return null; }
      // A session saved before names/phones were forced to text can hold a
      // number — repair it once, here, so nothing downstream ever sees one.
      var clean = sessionFromResponse(parsed);
      if (JSON.stringify(clean) !== JSON.stringify(parsed)) saveSession(clean);
      return clean;
    } catch (e) {
      return null;
    }
  }

  function saveSession(session) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {
      /* localStorage unavailable — session just won't persist across reloads */
    }
  }

  // Clears the stored session and leaves a one-time note so the next render (this page or the
  // reload) can say why. Used for stale-version sessions and for tokens the server refused.
  function expireSession() {
    clearSession();
    try { localStorage.setItem(NOTICE_KEY, "1"); } catch (e) { /* no storage: no note */ }
    showSignInAgainNotice();
  }

  function showSignInAgainNotice() {
    try {
      if (localStorage.getItem(NOTICE_KEY) !== "1" || !document.body) return;
      if (document.getElementById("auth-relogin-note")) return;
      localStorage.removeItem(NOTICE_KEY);
      var box = document.createElement("div");
      box.id = "auth-relogin-note";
      box.setAttribute("role", "alert");
      box.setAttribute("dir", "auto");
      box.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;padding:12px 16px;text-align:center;" +
        "background:#fff3cd;color:#533f03;border-bottom:2px solid #e0a800;font:600 15px/1.5 system-ui,sans-serif";
      box.appendChild(document.createTextNode("سجّل الدخول تاني من فضلك — الجلسة القديمة انتهت. / Please sign in again — your old session has ended. "));
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "تسجيل الدخول / Sign in";
      btn.style.cssText = "margin:0 8px;padding:6px 14px;font:inherit;cursor:pointer";
      btn.onclick = function () { box.remove(); openSignInModal(btn); };
      box.appendChild(btn);
      document.body.appendChild(box);
    } catch (e) { /* a note is a courtesy, never an error */ }
  }

  function clearSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) {
      /* nothing to clear */
    }
  }

  function sha256Hex(text) {
    var enc = new TextEncoder().encode(text);
    return crypto.subtle.digest("SHA-256", enc).then(function (buf) {
      return Array.prototype.map
        .call(new Uint8Array(buf), function (b) {
          return ("0" + b.toString(16)).slice(-2);
        })
        .join("");
    });
  }

  function postToDrive(payload, isRetry) {
    if (!DRIVE_ENDPOINT) return Promise.reject(new Error("not-configured"));
    return fetch(DRIVE_ENDPOINT, {
      method: "POST",
      // text/plain avoids a CORS preflight against Apps Script — see
      // quiz.js/assign.js for the full note. doPost JSON.parses regardless.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    }).then(function (resp) {
      return resp.text().then(function (raw) {
        var data;
        try {
          data = JSON.parse(raw);
        } catch (e) {
          // Apps Script Web Apps occasionally return an HTML page instead
          // of JSON — a transient Google-side hiccup (seen right after
          // redeploys, under load), not a login/deploy bug. One silent
          // retry clears it almost every time; the student just sees the
          // loading state run slightly longer, not an error.
          if (!isRetry) return postToDrive(payload, true);
          throw new Error(
            "The server sent back something unexpected. Please try again.",
          );
        }
        if (!data || !data.ok)
          throw new Error((data && data.error) || "Request failed.");
        return data;
      });
    });
  }

  // Hashes the new password in the browser (same SHA-256 as register/login)
  // and asks Code.gs to swap it in, verified by the parent's phone number.
  // Resolves with the same shape as login_student, so callers can sign the
  // student straight in.
  function resetPasswordRequest(phone, parentPhone, newPassword) {
    return sha256Hex(newPassword).then(function (hash) {
      return postToDrive({
        action: "reset_password",
        phone: canonicalPhone(phone),
        parent_phone: canonicalPhone(parentPhone),
        new_password_hash: hash,
      });
    });
  }

  // -- Password reset through Platform Technical Support (SupportReset.gs, Dec 2026) ------------------
  // A 6-digit code goes by WhatsApp from the support number to a number on the account (the student's own or the parent's);
  // it is typed here with the new password. Two codes a day; after that, or when a code cannot be sent, the student may ask
  // for a manual request, which the owner approves or denies. The request is remembered on this device, so closing the page
  // loses nothing. While the owner has not set a support number the old parent-number form is shown (o.legacy).
  var RESET_KEY = "teaching_reset";
  var RESET_POLL_MS = 4000, RESET_POLL_MAX = 60;          // a code: about four minutes
  var RESET_SLOW_MS = 10000, RESET_SLOW_MAX = 60;         // a manual request: about ten minutes, then the button checks

  function savedReset(phone) {
    try {
      var r = JSON.parse(localStorage.getItem(RESET_KEY) || "null");
      return r && r.request && r.kind && samePhone(r.phone, phone) && Date.now() - r.at < (r.kind === "manual" ? 48 * 3600000 : 18 * 60000) ? r : null;
    } catch (e) { return null; }
  }
  function saveReset(r) {
    try { if (r) localStorage.setItem(RESET_KEY, JSON.stringify(r)); else localStorage.removeItem(RESET_KEY); } catch (e) {}
  }

  // The privacy page, linked where a new account is made.
  function privacyLink() {
    return el("p", { class: "rs-privacy" }, [el("a", { href: "/privacy/", target: "_blank", rel: "noopener" }, ["Privacy \u00b7 \u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629"])]);
  }

  // host: an element already on the page. o: {phone, primary, link, error, field, input, toggle (class names), legacy(), onDone(data)}
  function supportReset(host, o) {
    var polls = 0, timer = null;
    var WHY = {
      limit: ["You have used today's 2 codes.", "استخدمت الكودين بتوع النهارده."],
      offline: ["The code can't be sent on WhatsApp right now.", "مش هنقدر نبعت الكود على واتساب دلوقتي."],
      busy: ["No more codes can be sent today.", "مش هينفع نبعت أكواد تانية النهارده."],
      no_whatsapp: ["That number is not on WhatsApp.", "الرقم ده مش على واتساب."],
      not_sent: ["The code could not be sent.", "الكود متبعتش."],
    };
    function show(nodes) { clearTimeout(timer); host.textContent = ""; nodes.forEach(function (n) { if (n) host.appendChild(n); }); }
    function both(en, ar) { return el("div", { class: "rs-text" }, [el("p", {}, [en]), el("p", { dir: "rtl", lang: "ar" }, [ar])]); }
    function button(text, cls, fn) { var b = el("button", { class: cls, type: "button" }, [text]); b.addEventListener("click", function () { fn(b); }); return b; }
    function api(p) { return postToDrive(p); }
    function wait(text) { show([el("p", { class: "rs-wait", role: "status" }, [text])]); }
    function failed(message) { show([el("div", { class: o.error, role: "alert" }, [message]), button("Try again", o.link, where)]); }

    // 1. which WhatsApp
    function where() {
      saveReset(null);
      show([
        both("We will send a code on WhatsApp to a number on this account. Where should it go?", "هنبعتلك كود على واتساب على رقم متسجل على الحساب. نبعته فين؟"),
        button("My WhatsApp · واتساب بتاعي", o.primary + " rs-own", function () { send("own"); }),
        button("My parent's WhatsApp · واتساب ولي الأمر", o.primary + " rs-parent", function () { send("parent"); }),
      ]);
    }
    function send(to) {
      wait("Sending your code…");
      api({ action: "reset_start", phone: canonicalPhone(o.phone), to: to }).then(function (d) {
        if (!host.isConnected) return;
        if (d.off) return o.legacy();
        if (d.manual) return offer(d.manual);
        var r = { kind: "code", phone: canonicalPhone(o.phone), request: d.request, to: to, minutes: d.minutes, left: d.left, at: Date.now() };
        saveReset(r); typeCode(r);
      }, function (e) { if (host.isConnected) failed(e.message || "Couldn't send the code."); });
    }

    // 2. the code and the new password
    function typeCode(r) {
      var status = el("p", { class: "rs-wait", role: "status" }, ["Sending the code…"]);
      var code = el("input", { class: (o.input + " rs-input").trim(), type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "10", placeholder: "6-digit code", "aria-label": "6-digit code", dir: "ltr" });
      var form = passwordForm(r, "Save the new password", code);
      show([
        both("Type the code from " + (r.to === "parent" ? "your parent's" : "your") + " WhatsApp and choose a new password.",
          "اكتب الكود اللي وصل على واتساب " + (r.to === "parent" ? "ولي أمرك" : "بتاعك") + " واختار كلمة سر جديدة."),
        status, el("div", { class: o.field }, [code]),
      ].concat(form, [
        button("Get a new code", o.link, where),
        both("Never give this code to anyone, even if they say they are from support.", "متديش الكود لأي حد، حتى لو قال إنه من الدعم الفني."),
      ]));
      polls = 0; code.focus(); follow();
      function follow() {
        api({ action: "reset_status", request: r.request }).then(function (d) { return d; }, function () { return { status: "queued" }; }).then(function (d) {
          if (!host.isConnected || !status.isConnected) return;
          if (d.status === "failed") { saveReset(null); return offer(WHY[d.note] ? d.note : "not_sent"); }
          if (d.status === "expired" || d.status === "locked" || d.status === "used") { saveReset(null); return failed("This code has ended."); }
          if (d.status === "sent") { status.textContent = "Sent ✓ The code works for " + (r.minutes || 15) + " minutes."; return; }
          if (++polls < RESET_POLL_MAX) timer = setTimeout(follow, RESET_POLL_MS);
          else status.textContent = "Check WhatsApp. If nothing arrived, get a new code.";
        });
      }
    }
    // the new password, with the code field above it when there is one -> [nodes]
    function passwordForm(r, label, code) {
      var pw = passwordField("New password", o.input, o.toggle, "new-password"), error = el("div", { class: o.error, role: "alert" }), busy = false;
      var btn = button(label, o.primary + " rs-save", submit);
      function digits() { return code ? code.value.replace(/[٠-٩]/g, function (c) { return c.charCodeAt(0) - 0x0660; }).replace(/\D/g, "") : ""; }
      function submit() {
        if (busy) return;
        if (code && digits().length !== 6) { error.textContent = "Type the 6-digit code."; code.focus(); return; }
        if (pw.input.value.length < 8) { error.textContent = "Choose a password (8+ characters)."; pw.input.focus(); return; }
        busy = true; setBusy(btn, true); error.textContent = "";
        sha256Hex(pw.input.value).then(function (hash) {
          var p = { action: "reset_finish", request: r.request, new_password_hash: hash };
          if (code) p.code = digits();
          return api(p);
        }).then(function (d) { clearTimeout(timer); saveReset(null); o.onDone(d); }, function (e) {
          busy = false; setBusy(btn, false);
          if (/Start again/.test(e.message || "")) { saveReset(null); return failed(e.message); }
          error.textContent = e.message || "Couldn't save the password.";
        });
      }
      [code, pw.input].forEach(function (i) { if (i) i.addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); }); });
      return [el("div", { class: o.field }, [pw.wrap]), error, btn];
    }

    // 3. no code possible: a manual request
    function offer(why) {
      var w = WHY[why] || WHY.not_sent;
      show([
        both(w[0], w[1]),
        both("You can send a manual request. A person checks it and may call you or your parent.", "ممكن تبعت طلب يدوي. حد هيراجعه، وممكن يكلمك أو يكلم ولي أمرك."),
        button("Manual request · طلب يدوي", o.primary + " rs-manual", ask),
        why === "limit" || why === "busy" ? null : button("Try a code again", o.link, where),
      ]);
    }
    function ask() {
      wait("Sending your request…");
      api({ action: "reset_manual", phone: canonicalPhone(o.phone) }).then(function (d) {
        if (!host.isConnected) return;
        if (d.off) return o.legacy();
        var r = { kind: "manual", phone: canonicalPhone(o.phone), request: d.request, ref: d.ref, at: Date.now() };
        saveReset(r); waiting(r);
      }, function (e) { if (host.isConnected) failed(e.message || "Couldn't send the request."); });
    }
    function waiting(r) {
      var status = el("p", { class: "rs-wait", role: "status" }, ["Waiting for approval…"]);
      show([
        both("Your request was sent. If support calls you, tell them this request number:", "طلبك اتبعت. لو الدعم الفني كلمك، قوله رقم الطلب ده:"),
        el("div", { class: "rs-code", "aria-label": "Request number" }, [r.ref]),
        status,
        button("Check now", o.link, function () { check(r, status, true); }),
        both("You can close this page and come back on this same device.", "ممكن تقفل الصفحة وترجعلها بعدين من نفس الجهاز."),
      ]);
      polls = 0; check(r, status, false);
    }
    function check(r, status, pressed) {
      clearTimeout(timer);
      if (!host.isConnected) return;
      if (pressed) { polls = 0; status.textContent = "Checking…"; }
      api({ action: "reset_status", request: r.request }).then(function (d) { return d.status; }, function () { return "pending"; }).then(function (st) {
        if (!host.isConnected || !status.isConnected) return;
        if (st === "verified") {
          var form = passwordForm(r, "Save the new password", null);
          show([both("Approved. Choose a new password.", "تمت الموافقة. اختار كلمة سر جديدة.")].concat(form));
          return host.querySelector("input").focus();
        }
        if (st !== "pending") { saveReset(null); return failed(st === "rejected" ? "Support did not approve this request. Please talk to your teacher." : "This request has ended."); }
        status.textContent = pressed ? "Not approved yet." : "Waiting for approval…";
        if (++polls < RESET_SLOW_MAX) timer = setTimeout(function () { check(r, status, false); }, RESET_SLOW_MS);
      });
    }

    var r0 = savedReset(o.phone);
    if (r0) return r0.kind === "manual" ? waiting(r0) : typeCode(r0);
    wait("One moment…");
    api({ action: "support_info" }).then(function (d) { if (host.isConnected) { if (d.wa) where(); else o.legacy(); } },
      function (e) { if (host.isConnected) failed(e.message || "Couldn't start the reset."); });
  }

  // -- Dashboard data calls -----------------------------------------------
  // Thin wrappers around postToDrive so hand-built dashboard pages never
  // need to know DRIVE_ENDPOINT themselves — they just call
  // AuthEngine.getMyResults(session) with whatever AuthEngine.getSession()
  // gave them. Session shape is { student_id, student_name, session_token }.

  function requireSession(session) {
    if (!session || !session.student_id || !session.session_token) {
      return Promise.reject(new Error("Not signed in."));
    }
    return null;
  }

  function getMyResults(session) {
    var missing = requireSession(session);
    if (missing) return missing;
    return postToDrive({
      action: "get_my_results",
      student_id: session.student_id,
      session_token: session.session_token,
    });
  }

  function adminSetStudentStatus(session, target, status) {
    var missing = requireSession(session);
    if (missing) return missing;
    return postToDrive({ action: "admin_set_student_status", student_id: session.student_id, session_token: session.session_token, target: target, status: status });
  }

  function adminGetAll(session) {
    var missing = requireSession(session);
    if (missing) return missing;
    return postToDrive({
      action: "admin_get_all",
      student_id: session.student_id,
      session_token: session.session_token,
    });
  }

  // -- Global corner widget ---------------------------------------------

  var WIDGET_ID = "auth-engine-widget";
  var WIDGET_STYLE_ID = "auth-engine-widget-style";
  var WIDGET_CSS =
    "#" +
    WIDGET_ID +
    "{position:fixed;top:var(--aew-top,64px);right:16px;z-index:9999;font-family:var(--mono,monospace);}" +
    "#" +
    WIDGET_ID +
    " .aew-toggle{display:flex;align-items:center;gap:8px;background:var(--panel-soft,#f2f2f2);border:1px solid var(--line,#ddd);border-radius:999px;padding:7px 14px 7px 7px;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.14);color:var(--ink,#111);font-size:12.5px;font-family:inherit;}" +
    "#" +
    WIDGET_ID +
    " .aew-toggle:hover{border-color:var(--accent,#7c5cff);}" +
    "#" +
    WIDGET_ID +
    " .aew-avatar{width:24px;height:24px;border-radius:50%;background:var(--accent,#7c5cff);color:#fff;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;flex-shrink:0;}" +
    "#" +
    WIDGET_ID +
    " .aew-name{max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}" +
    "#" +
    WIDGET_ID +
    " .aew-menu{position:absolute;right:0;top:calc(100% + 8px);min-width:200px;background:var(--panel-soft,#fff);border:1px solid var(--line,#ddd);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);overflow:hidden;display:none;}" +
    "#" +
    WIDGET_ID +
    " .aew-menu.open{display:block;}" +
    "#" +
    WIDGET_ID +
    " .aew-menu-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;text-align:left;background:none;border:none;padding:11px 14px;font-family:inherit;font-size:12.5px;color:var(--ink,#111);cursor:pointer;}" +
    "#" +
    WIDGET_ID +
    " .aew-menu-item:hover:not(:disabled){background:var(--line,#eee);}" +
    "#" +
    WIDGET_ID +
    " .aew-menu-item:disabled{color:var(--ink-dim,#888);cursor:default;}" +
    "#" +
    WIDGET_ID +
    " .aew-menu-item+.aew-menu-item{border-top:1px solid var(--line,#eee);}" +
    "#" +
    WIDGET_ID +
    " .aew-soon{font-size:9.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--ink-dim,#888);border:1px solid var(--line,#ddd);border-radius:5px;padding:2px 5px;flex-shrink:0;}" +
    "#" +
    WIDGET_ID +
    " .aew-logout{color:var(--status-fail,#c1443b);}" +
    ".aew-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;}" +
    ".aew-modal{background:var(--panel-soft,#fff);border:1px solid var(--line,#ddd);border-radius:16px;padding:28px 26px;max-width:340px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.28);font-family:var(--sans,sans-serif);position:relative;box-sizing:border-box;text-align:left;}" +
    ".aew-brand{display:flex;align-items:center;gap:9px;margin:0 0 18px;font:800 15px/1 Manrope,Cairo,var(--sans,sans-serif);color:var(--ink,#0e2240);letter-spacing:-.01em;}" +
    ".aew-brand img{width:26px;height:26px;border-radius:7px;display:block;}" +
    ".aew-brand .aew-brand-ar{font-family:Cairo,sans-serif;font-weight:700;opacity:.65;}" +
    ".aew-modal h3{margin:0 0 4px;font-size:16px;color:var(--ink,#111);font-family:var(--sans,sans-serif);}" +
    ".aew-modal .aew-sub{margin:0 0 16px;font-size:12.5px;color:var(--ink-dim,#888);font-family:var(--mono,monospace);}" +
    ".aew-modal .aew-field{margin-bottom:12px;}" +
    ".aew-modal input{width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--line,#ddd);border-radius:9px;background:var(--panel,#fff);color:var(--ink,#111);font-size:14px;font-family:inherit;}" +
    ".aew-modal input:focus{outline:none;border-color:var(--accent,#7c5cff);}" +
    ".aew-modal .qz-pwfield{position:relative;}" +
    ".aew-modal .qz-pwfield input{padding-right:52px;}" +
    ".aew-modal .aew-error{color:var(--status-fail,#c1443b);font-size:12.5px;margin:2px 0 10px;min-height:1em;}" +
    ".aew-modal .aew-primary{width:100%;padding:11px;border:none;border-radius:9px;background:var(--accent,#7c5cff);color:#fff;font-size:13.5px;font-weight:600;cursor:pointer;font-family:inherit;position:relative;}" +
    ".aew-modal .aew-error:empty{min-height:0;margin:0;}" +
    "html[data-theme=dark] .aew-modal .aew-primary{color:#06152b;}" +
    ".aew-modal .aew-primary:disabled{opacity:.85;cursor:default;}" +
    ".aew-modal .aew-link{display:flex;width:fit-content;align-items:center;gap:5px;margin:14px auto 0;background:none;border:none;border-radius:8px;padding:5px 10px;color:var(--ink-dim,#888);font-size:13px;font-weight:600;cursor:pointer;text-decoration:none;font-family:inherit;transition:color .15s ease,background .15s ease;}" +
    ".aew-modal .aew-link+.aew-link{margin-top:4px;}" +
    ".aew-modal .aew-link:hover{color:var(--ink,#111);background:var(--line,#eee);}" +
    ".aew-back-icon{display:inline-flex;flex:none;}" +
    ".qz-authswitch.aew-back{display:inline-flex;align-items:center;gap:5px;text-decoration:none;}" +
    ".aew-modal .aew-close{position:absolute;top:25px;right:20px;width:32px;height:32px;display:grid;place-items:center;background:none;border:none;border-radius:50%;color:var(--ink-dim,#888);cursor:pointer;padding:0;transition:color .15s ease,background .15s ease;}" +
    ".aew-modal .aew-close:hover{color:var(--ink,#111);background:var(--line,#eee);}" +
    ".aew-modal button:focus-visible{outline:2px solid var(--accent,#7c5cff);outline-offset:2px;}" +
    ".aew-pwtoggle{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--ink-dim,#888);font-family:var(--mono,monospace);font-size:11px;cursor:pointer;padding:4px 6px;}" +
    ".aew-pwtoggle:hover{color:var(--accent,#7c5cff);}" +
    // Loading indicator: a real block-level bar inserted after the button
    // (see setBusy() below), not a positioned ::after ring — a normal
    // sibling in document flow has no position/inset to break, so it
    // can't fall back to the viewport and render as a giant line the way
    // the ring did.
    ".rs-text p{margin:0 0 6px;font-size:13.5px;line-height:1.6;color:var(--ink,#111);}.rs-text p[dir=rtl]{font-family:Cairo,var(--sans,sans-serif);}" +
    ".rs-code{margin:12px 0;padding:12px;text-align:center;border:1px dashed var(--line-strong,#bbb);border-radius:10px;font:700 28px/1.2 var(--mono,monospace);letter-spacing:.18em;color:var(--ink,#111);user-select:all;}" +
    ".rs-host .rs-own,.rs-host .rs-parent,.rs-host .rs-manual,.rs-host .rs-save{display:block;box-sizing:border-box;width:100%;min-height:44px;margin-top:10px;text-align:center;}" +
    ".rs-host .rs-input{letter-spacing:.14em;font-size:18px;}" +
    ".rs-privacy{margin:12px 0 0;text-align:center;font-size:12.5px;}.rs-privacy a{color:var(--ink-dim,#666);text-decoration:underline;}" +
    ".rs-wait{margin:12px 0 4px;text-align:center;font-size:13px;color:var(--ink-dim,#666);}" +
    ".rs-host .rs-text:last-child{margin-top:14px;}.rs-host .rs-text:last-child p{font-size:12.5px;color:var(--ink-dim,#666);}" +
    ".rs-host .qz-authswitch{display:block;margin:8px auto 0;}" +
    ".is-loading{opacity:.7;pointer-events:none;}" +
    ".qz-loadbar{margin-top:8px;height:4px;width:100%;background:var(--line,#ddd);border-radius:999px;overflow:hidden;}" +
    ".qz-loadbar__fill{height:100%;width:40%;background:var(--accent-strong,var(--accent,#7c5cff));border-radius:999px;animation:qz-loadbar-slide 1.1s ease-in-out infinite;}" +
    "@keyframes qz-loadbar-slide{0%{transform:translateX(-100%);}50%{transform:translateX(75%);}100%{transform:translateX(220%);}}" +
    // Sign-in success (checkmark draw-in) — same shapes/timing as forms.css
    // so the modal and the inline gate feel identical.
    ".aew-modal .qz-success{padding:14px 0 6px;text-align:center;}" +
    ".qz-success__badge{width:64px;height:64px;margin:0 auto 14px;}" +
    ".qz-success__check{width:100%;height:100%;}" +
    ".qz-success__check circle{stroke:var(--status-shipped,#2f9e6f);stroke-width:2;fill:none;stroke-dasharray:151;stroke-dashoffset:151;animation:qz-circle .5s ease-out forwards;}" +
    ".qz-success__check path{stroke:var(--status-shipped,#2f9e6f);stroke-width:3;stroke-linecap:round;stroke-linejoin:round;fill:none;stroke-dasharray:36;stroke-dashoffset:36;animation:qz-check .3s .5s ease-out forwards;}" +
    ".qz-success__msg{font-family:var(--mono,monospace);font-size:14px;color:var(--ink,#111);margin:0;opacity:0;animation:qz-fadeup .35s .75s ease-out forwards;}" +
    "@keyframes qz-circle{to{stroke-dashoffset:0;}}" +
    "@keyframes qz-check{to{stroke-dashoffset:0;}}" +
    "@keyframes qz-fadeup{from{opacity:0;transform:translateY(6px);}to{opacity:1;transform:translateY(0);}}" +
    // Custom select chrome — a bare <select> ignores qz-input/modal input
    // theming entirely (background, radius, and especially the OS-drawn
    // arrow), which is what made the year dropdown look untouched next to
    // the styled fields around it. This can't restyle the native open
    // popup list (that's OS chrome, no CSS reaches it), only the closed
    // control — but that's the part that actually looked out of place.
    '.qz-select,.aew-modal select{appearance:none;-webkit-appearance:none;-moz-appearance:none;cursor:pointer;background-repeat:no-repeat;background-position:right 14px center;background-size:11px 7px;padding-right:38px !important;background-image:url(\'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 8"><path d="M1 1l5 5 5-5" stroke="%23888a99" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>\');}' +
    ".aew-modal select{width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--line,#ddd);border-radius:9px;background-color:var(--panel,#fff);color:var(--ink,#111);font-size:14px;font-family:inherit;}" +
    ".aew-modal select:focus{outline:none;border-color:var(--accent,#7c5cff);}" +
    ".qz-select:invalid,.aew-modal select:invalid{color:var(--ink-dim,#888);}" +
    // Sign-out confirmation — brief, then reload. Mirrors the sign-in
    // success checkmark's motion language (same fade+rise) without the
    // full animated checkmark, since "signed out" is a neutral action,
    // not an achievement.
    ".aew-signedout{cursor:default;gap:8px;animation:qz-fadeup .25s ease-out;}" +
    ".aew-signedout .aew-avatar{background:var(--ink-dim,#888);}";

  // ---- compact signed-in pill (dashboard-first) ----
  WIDGET_CSS += [
    "#auth-engine-widget{right:12px;transition:transform .28s ease,opacity .28s ease;}",
    "#auth-engine-widget.aew-hide{transform:translateY(-170%);opacity:0;pointer-events:none;}",
    "#auth-engine-widget .aew-pill{display:flex;align-items:center;gap:3px;padding:3px;border-radius:999px;background:var(--panel-soft,#fff);border:1px solid var(--line,#ddd);box-shadow:0 2px 10px rgba(0,0,0,.10);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);}",
    "#auth-engine-widget .aew-av{display:flex;align-items:center;gap:7px;height:30px;padding:0 9px 0 0;border:none;background:transparent;border-radius:999px;color:var(--ink,#111);font-family:inherit;font-size:12px;cursor:pointer;}",
    "#auth-engine-widget .aew-av:hover{background:var(--line,#eee);}",
    "#auth-engine-widget .aew-av .aew-avatar{width:28px;height:28px;font-size:10.5px;}",
    "#auth-engine-widget .aew-av .aew-name{max-width:110px;font-size:12px;}",
    "#auth-engine-widget .aew-chev{width:9px;height:9px;opacity:.55;flex-shrink:0;}",
    "#auth-engine-widget .aew-dash{display:flex;align-items:center;gap:6px;height:30px;padding:0 13px;border-radius:999px;background:var(--accent,#7c5cff);color:#fff;font-family:inherit;font-size:12.5px;font-weight:600;letter-spacing:.01em;text-decoration:none;white-space:nowrap;transition:filter .15s ease;}",
    "#auth-engine-widget .aew-dash:hover{filter:brightness(1.1);}",
    "#auth-engine-widget .aew-dash svg{width:14px;height:14px;flex-shrink:0;}",
    "#auth-engine-widget .aew-menu{min-width:170px;border-radius:14px;}",
    "#auth-engine-widget .aew-menu-name{padding:11px 14px 8px;font-size:11.5px;color:var(--ink-dim,#888);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px;}",
    "#auth-engine-widget .aew-menu-item{padding:11px 14px;font-size:13px;}",
    "@media (max-width:640px){#auth-engine-widget .aew-av .aew-name{display:none;}#auth-engine-widget .aew-av{padding:0 7px 0 0;gap:5px;}}",
    "@media (max-width:520px){#auth-engine-widget{right:8px;}#auth-engine-widget .aew-dash{padding:0 11px;font-size:12px;}}",
    // docked: inside the site header, just before the theme toggle (see dockSlot)
    "#auth-engine-widget.aew-docked{position:relative;top:auto;right:auto;z-index:20;transform:none;opacity:1;flex:0 0 auto;margin-inline-start:auto;margin-inline-end:10px;}",
    "#auth-engine-widget.aew-docked .aew-toggle{box-shadow:none;padding:6px 14px;font-size:12px;line-height:1.2;}",
    "#auth-engine-widget.aew-docked .aew-pill{box-shadow:none;}",
    "#auth-engine-widget.aew-docked .aew-menu{right:0;left:auto;}",
    "html[dir=rtl] #auth-engine-widget.aew-docked .aew-menu{left:0;right:auto;}",
    "@media (max-width:520px){#auth-engine-widget.aew-docked{margin-inline-end:6px;}#auth-engine-widget.aew-docked .aew-toggle{padding:6px 11px;font-size:11.5px;}#auth-engine-widget.aew-docked .aew-dash{font-size:0;gap:0;padding:0 9px;}}"
  ].join("");

  // The site header (home, subject, grade, lesson, quiz and assignment pages,
  // the my-* dashboards) has a theme toggle: the pill sits just before it, in
  // the header's own row, instead of floating over it. Pages without one
  // (compact staff tools) keep the fixed corner pill.
  function dockSlot() {
    var toggle = document.querySelector("header .titlebar #theme-toggle, header .topbar #theme-toggle, header .titlebar .theme-toggle, header .topbar .theme-toggle");
    return toggle && toggle.parentNode ? toggle : null;
  }

  function injectWidgetStyle() {
    if (document.getElementById(WIDGET_STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = WIDGET_STYLE_ID;
    style.textContent = WIDGET_CSS;
    document.head.appendChild(style);
  }

  function initials(name) {
    var parts = String(name || "?")
      .trim()
      .split(/\s+/);
    var a = parts[0] ? parts[0][0] : "?";
    var b = parts.length > 1 ? parts[parts.length - 1][0] : "";
    return (a + b).toUpperCase();
  }

  function mountGlobalWidget() {
    var existingNode = document.getElementById(WIDGET_ID);
    if (existingNode) existingNode.remove();
    if (!document.body) {
      // Script tag ran before <body> existed (e.g. placed in <head>
      // without defer). Try again once the DOM is actually ready instead
      // of silently giving up.
      document.addEventListener("DOMContentLoaded", mountGlobalWidget, {
        once: true,
      });
      return;
    }

    injectWidgetStyle();

    var session = getSession();
    var widget;

    if (session) {
      var dashLink = el("a", { class: "aew-dash", href: "/dashboard/student.html" }, [
        "Dashboard",
      ]);
      dashLink.insertAdjacentHTML(
        "afterbegin",
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
      );

      var menu = el("div", { class: "aew-menu" }, [
        el("div", { class: "aew-menu-name" }, [session.student_name]),
        el("button", { class: "aew-menu-item aew-logout", type: "button" }, [
          "Log out",
        ]),
      ]);

      var toggleBtn = el(
        "button",
        {
          class: "aew-av",
          type: "button",
          "aria-haspopup": "true",
          "aria-expanded": "false",
          "aria-label": "Account menu for " + session.student_name,
        },
        [
          el("span", { class: "aew-avatar" }, [initials(session.student_name)]),
          el("span", { class: "aew-name" }, [session.student_name]),
        ],
      );
      toggleBtn.insertAdjacentHTML(
        "beforeend",
        '<svg class="aew-chev" viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l5 5 5-5"/></svg>',
      );

      widget = el("div", { id: WIDGET_ID }, [
        el("div", { class: "aew-pill" }, [toggleBtn, dashLink]),
        menu,
      ]);

      toggleBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        var open = menu.classList.toggle("open");
        toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      });

      menu.querySelector(".aew-logout").addEventListener("click", function () {
        clearSession();
        widget.innerHTML = "";
        widget.appendChild(
          el("div", { class: "aew-toggle aew-signedout" }, [
            el("span", { class: "aew-avatar" }, ["\u2713"]),
            el("span", { class: "aew-name" }, ["Signed out"]),
          ]),
        );
        setTimeout(function () {
          location.reload();
        }, 700);
      });

      document.addEventListener("click", function (e) {
        if (!widget.contains(e.target)) menu.classList.remove("open");
      });
    } else {
      var signInBtn = el("button", { class: "aew-toggle", type: "button" }, [
        "Sign in",
      ]);
      signInBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        openSignInModal(signInBtn);
      });
      widget = el("div", { id: WIDGET_ID }, [signInBtn]);
    }

    var slot = dockSlot();
    if (slot) {
      widget.classList.add("aew-docked");
      slot.parentNode.insertBefore(widget, slot);
    } else {
      document.body.appendChild(widget);
    }
    // Slide the floating pill out of the way while scrolling down; it returns on scroll up.
    if (!window.__aewScroll) {
      window.__aewScroll = true;
      var lastY = window.scrollY || 0;
      window.addEventListener("scroll", function () {
        var w = document.getElementById(WIDGET_ID);
        if (!w || w.classList.contains("aew-docked")) return;
        var y = window.scrollY || 0;
        if (y > lastY + 8 && y > 120) {
          w.classList.add("aew-hide");
          var m = w.querySelector(".aew-menu");
          if (m) m.classList.remove("open");
        } else if (y < lastY - 8 || y <= 120) {
          w.classList.remove("aew-hide");
        }
        lastY = y;
      }, { passive: true });
    }
  }

  // Reusable phone -> login/register flow, rendered inside a floating
  // modal so it can be triggered from the corner widget on ANY page
  // (subject pages, lesson pages, home) — not just quiz.html/
  // assignment.html, which still use their own inline version further
  // below (unchanged in shape, since that one already matches each
  // page's own forms.css styling, just sharing the same polish).
  function openSignInModal(triggerEl) {
    if (document.getElementById("aew-overlay")) return;
    injectWidgetStyle();

    var phone = "";
    var knownName = null; // filled in from check_student's response, once we have it
    var step = "phone";
    var busy = false; // guards against a double-fire (Enter + click racing the disabled flag)
    var previouslyFocused = triggerEl || document.activeElement;

    var modal = el("div", {
      class: "aew-modal",
      dir: "ltr", // English text, also on right-to-left pages
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Sign in",
    });
    var closeBtn = el(
      "button",
      { class: "aew-close", type: "button", "aria-label": "Close", html: CLOSE_ICON },
      [],
    );
    var overlay = el("div", { id: "aew-overlay", class: "aew-overlay" }, [
      modal,
    ]);

    function closeModal() {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.removeEventListener("keydown", onKeydown);
      if (previouslyFocused && typeof previouslyFocused.focus === "function")
        previouslyFocused.focus();
    }
    function onKeydown(e) {
      if (e.key === "Escape") closeModal();
    }
    document.addEventListener("keydown", onKeydown);

    closeBtn.addEventListener("click", closeModal);
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeModal();
    });

    function renderStep() {
      modal.innerHTML = "";
      modal.appendChild(closeBtn);
      if (step === "login") renderLoginStep();
      else if (step === "register") renderRegisterStep();
      else if (step === "reset") renderResetStep();
      else if (step === "resetParent") renderParentResetStep();
      else renderPhoneStep();
    }

    function showModalSuccess(name) {
      modal.innerHTML = "";
      modal.appendChild(closeBtn);
      modal.appendChild(
        el("div", { class: "qz-success" }, buildSuccessContent(name)),
      );
    }

    function renderPhoneStep() {
      var input = el("input", {
        type: "tel",
        inputmode: "tel",
        placeholder: "Phone number",
        autocomplete: "tel",
      });
      var error = el("div", { class: "aew-error" });
      var btn = el("button", { class: "aew-primary", type: "button" }, [
        "Continue",
      ]);

      function submit() {
        if (busy) return;
        var entered = readPhone(input.value);
        if (!entered.ok) {
          error.textContent = "Enter a valid phone number.";
          input.focus();
          return;
        }
        phone = entered.phone;
        busy = true;
        setBusy(btn, true);
        postToDrive({ action: "check_student", phone: phone })
          .then(function (data) {
            // An existing account may have any older number format, so it always
            // gets to log in; only a NEW account has to look like a real phone
            // number. That catches a mistyped digit before it "registers".
            if (!data.known && !entered.registrable) {
              busy = false;
              setBusy(btn, false);
              error.textContent =
                "No account found for that number. " + PHONE_HELP;
              input.focus();
              return;
            }
            knownName = data.display_name || null;
            step = data.known ? "login" : "register";
            busy = false;
            renderStep();
          })
          .catch(function (err) {
            busy = false;
            setBusy(btn, false);
            error.textContent =
              err.message === "not-configured"
                ? "Login isn't set up yet \u2014 let your instructor know."
                : err.message || "Couldn't reach the server. Try again.";
          });
      }

      btn.addEventListener("click", submit);
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      modal.appendChild(brandHead());
      modal.appendChild(el("h3", {}, ["Sign in"]));
      modal.appendChild(el("div", { class: "aew-field" }, [input]));
      modal.appendChild(error);
      modal.appendChild(btn);
      input.focus();
    }

    function renderLoginStep() {
      var pw = passwordField("Password", "", "aew-pwtoggle");
      var error = el("div", { class: "aew-error" });
      var btn = el("button", { class: "aew-primary", type: "button" }, [
        "Log in",
      ]);
      var back = el("button", { class: "aew-link aew-back", type: "button" }, [
        backIcon(),
        knownName ? "Not " + knownName + "?" : "Change number",
      ]);

      back.addEventListener("click", function () {
        step = "phone";
        renderStep();
      });

      function submit() {
        if (busy) return;
        var val = pw.input.value;
        if (!val) {
          error.textContent = "Enter your password.";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(btn, true);
        sha256Hex(val)
          .then(function (hash) {
            return postToDrive({
              action: "login_student",
              phone: phone,
              password_hash: hash,
            });
          })
          .then(function (data) {
            saveSession(sessionFromResponse(data));
            showModalSuccess(data.student_name);
            setTimeout(function () {
              location.reload();
            }, SUCCESS_ANIM_MS);
          })
          .catch(function (err) {
            busy = false;
            setBusy(btn, false);
            error.textContent = err.message || "Couldn't log in.";
          });
      }

      btn.addEventListener("click", submit);
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      modal.appendChild(brandHead());
      modal.appendChild(
        el("h3", {}, [
          knownName ? "Welcome back, " + knownName : "Welcome back",
        ]),
      );
      modal.appendChild(el("p", { class: "aew-sub" }, [maskPhone(phone)]));
      modal.appendChild(el("div", { class: "aew-field" }, [pw.wrap]));
      modal.appendChild(error);
      var forgot = el("button", { class: "aew-link", type: "button" }, [
        "Forgot password?",
      ]);
      forgot.addEventListener("click", function () {
        step = "reset";
        renderStep();
      });

      modal.appendChild(btn);
      modal.appendChild(forgot);
      modal.appendChild(back);
      pw.input.focus();
    }

    function renderResetStep() {
      var host = el("div", { class: "rs-host" });
      var back = el("button", { class: "aew-link aew-back", type: "button" }, [backIcon(), "Back to login"]);
      back.addEventListener("click", function () { step = "login"; renderStep(); });
      modal.appendChild(brandHead());
      modal.appendChild(el("h3", {}, ["Reset password"]));
      modal.appendChild(el("p", { class: "aew-sub" }, [maskPhone(phone)]));
      modal.appendChild(host);
      modal.appendChild(back);
      supportReset(host, { phone: phone, primary: "aew-primary", link: "aew-link", error: "aew-error", field: "aew-field", input: "", toggle: "aew-pwtoggle",
        legacy: function () { step = "resetParent"; renderStep(); },
        onDone: function (data) {
          saveSession(sessionFromResponse(data));
          showModalSuccess(data.student_name);
          setTimeout(function () { location.reload(); }, SUCCESS_ANIM_MS);
        } });
    }

    // The old way (the parent's number), only while no support number is set.
    function renderParentResetStep() {
      var parentInput = el("input", {
        type: "tel",
        inputmode: "tel",
        placeholder: "Parent's phone number",
        autocomplete: "off",
      });
      var pw = passwordField(
        "New password",
        "",
        "aew-pwtoggle",
        "new-password",
      );
      var error = el("div", { class: "aew-error" });
      var btn = el("button", { class: "aew-primary", type: "button" }, [
        "Reset password",
      ]);
      var back = el("button", { class: "aew-link aew-back", type: "button" }, [
        backIcon(),
        "Back to login",
      ]);

      back.addEventListener("click", function () {
        step = "login";
        renderStep();
      });

      function submit() {
        if (busy) return;
        var parentPhone = parentInput.value.trim();
        var val = pw.input.value;
        if (!looksLikeFullPhone(parentPhone)) {
          error.textContent = "Enter your parent's full phone number.";
          parentInput.focus();
          return;
        }
        if (!val || val.length < 8) {   // new passwords only; sign-in accepts any older, shorter one
          error.textContent = "Choose a password (8+ characters).";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(btn, true);
        resetPasswordRequest(phone, parentPhone, val)
          .then(function (data) {
            saveSession(sessionFromResponse(data));
            showModalSuccess(data.student_name);
            setTimeout(function () {
              location.reload();
            }, SUCCESS_ANIM_MS);
          })
          .catch(function (err) {
            busy = false;
            setBusy(btn, false);
            error.textContent = err.message || "Couldn't reset your password.";
          });
      }

      btn.addEventListener("click", submit);
      parentInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      modal.appendChild(brandHead());
      modal.appendChild(el("h3", {}, ["Reset password"]));
      modal.appendChild(
        el("p", { class: "aew-sub" }, [
          maskPhone(phone) + " \u2014 confirm with your parent's number",
        ]),
      );
      modal.appendChild(el("div", { class: "aew-field" }, [parentInput]));
      modal.appendChild(el("div", { class: "aew-field" }, [pw.wrap]));
      modal.appendChild(error);
      modal.appendChild(btn);
      modal.appendChild(back);
      parentInput.focus();
    }

    function renderRegisterStep() {
      var nameInput = el("input", {
        type: "text",
        placeholder: "Your name",
        autocomplete: "name",
      });
      var yearSelect = el("select", { class: "qz-select", required: "required", "aria-label": "Grade" }, [
        el(
          "option",
          { value: "", disabled: "disabled", selected: "selected" },
          ["Grade"],
        ),
      ].concat(yearOptions()));
      var parentPhoneInput = el("input", {
        type: "tel",
        inputmode: "tel",
        placeholder: "Parent's phone number",
        autocomplete: "tel",
      });
      var pw = passwordField("Set a password", "", "aew-pwtoggle");
      var error = el("div", { class: "aew-error" });
      var btn = el("button", { class: "aew-primary", type: "button" }, [
        "Create account",
      ]);
      var back = el("button", { class: "aew-link aew-back", type: "button" }, [
        backIcon(),
        "Change number",
      ]);

      back.addEventListener("click", function () {
        step = "phone";
        renderStep();
      });

      function submit() {
        if (busy) return;
        var name = nameInput.value.trim();
        var year = yearSelect.value;
        var parentPhone = parentPhoneInput.value.trim();
        var val = pw.input.value;
        if (!name) {
          error.textContent = "Enter your name.";
          nameInput.focus();
          return;
        }
        if (!year) {
          error.textContent = "Choose your grade.";
          yearSelect.focus();
          return;
        }
        var parentCheck = checkParentPhone(parentPhoneInput.value, phone);
        if (parentCheck.error) {
          error.textContent = parentCheck.error;
          parentPhoneInput.focus();
          return;
        }
        parentPhone = parentCheck.phone;
        if (!val || val.length < 8) {   // new passwords only; sign-in accepts any older, shorter one
          error.textContent = "Choose a password (8+ characters).";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(btn, true);
        sha256Hex(val)
          .then(function (hash) {
            return postToDrive({
              action: "register_student",
              phone: phone,
              password_hash: hash,
              display_name: name,
              year: year,
              parent_phone: parentPhone,
            });
          })
          .then(function (data) {
            saveSession(sessionFromResponse(data));
            showModalSuccess(data.student_name);
            setTimeout(function () {
              location.reload();
            }, SUCCESS_ANIM_MS);
          })
          .catch(function (err) {
            busy = false;
            setBusy(btn, false);
            error.textContent = err.message || "Couldn't create your account.";
          });
      }

      btn.addEventListener("click", submit);
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      modal.appendChild(brandHead());
      modal.appendChild(el("h3", {}, ["First time here"]));
      modal.appendChild(el("p", { class: "aew-sub" }, [maskPhone(phone)]));
      modal.appendChild(el("div", { class: "aew-field" }, [nameInput]));
      modal.appendChild(el("div", { class: "aew-field" }, [yearSelect]));
      modal.appendChild(el("div", { class: "aew-field" }, [parentPhoneInput]));
      modal.appendChild(el("div", { class: "aew-field" }, [pw.wrap]));
      modal.appendChild(error);
      modal.appendChild(btn);
      modal.appendChild(privacyLink());
      modal.appendChild(back);
      nameInput.focus();
    }

    document.body.appendChild(overlay);
    renderStep();
  }

  function autoMountGlobalWidget() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountGlobalWidget);
    } else {
      mountGlobalWidget();
    }
    // Keeps the widget in sync if the session is cleared/set in another
    // tab on the same site — cheap to support, not load-bearing.
    window.addEventListener("storage", function (e) {
      if (e.key === SESSION_KEY) mountGlobalWidget();
    });
  }

  autoMountGlobalWidget();
  // A session dropped before the page body existed (or on the previous page) is announced once here.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showSignInAgainNotice);
  else showSignInAgainNotice();

  // What a student can sign up as. Stored as-is in the Students sheet's "year" column; assets/grades.js has the same list.
  var STUDENT_YEARS = ["Prep 3", "Senior 1", "Senior 2", "Senior 3", "Engineering Student", "Other"];
  // `current`: a value already on the account is kept even if it is not on the list.
  function yearOptions(current) {
    var list = STUDENT_YEARS.slice();
    if (current && list.indexOf(current) === -1) list.push(current);
    return list.map(function (y) { return el("option", { value: y }, [y]); });
  }

  // -- Login/register gate (per-page, opt-in) -----------------------------

  // opts.staff: staff pages (assistant/teacher/admin accounts) never ask for a student's year / parent phone.
  function needsProfile(session, opts) {
    if (opts && opts.staff && session && (session.role === "assistant" || session.role === "teacher" || session.role === "admin" || session.is_admin)) return false;
    return !session.year || !session.parent_phone;
  }

  function mount(rootSelector, onReady, opts) {
    var existing = getSession();
    var root = document.querySelector(rootSelector);
    if (!root) return;

    // A cached session with both fields already on file skips the gate
    // entirely, same as before — zero extra network calls for the common
    // case. Missing either one (old account, or one that only ever went
    // through the corner-widget flow before it collected these) routes
    // straight to the completeProfile step below instead of onReady —
    // no password re-entry needed, the existing session_token is already
    // proof enough, it just needs these two fields filled in once.
    if (existing && !needsProfile(existing, opts)) {
      onReady(existing);
      return;
    }

    var step = existing ? "completeProfile" : "phone"; // "phone" | "login" | "register" | "completeProfile"
    var phone = "";
    var knownName = null;
    var busy = false;
    var sessionForProfile = existing || null;

    function renderSuccessThenReady(session) {
      root.innerHTML = "";
      var card = el(
        "div",
        { class: "qz-card frame qz-success" },
        [
          el("span", { class: "tick-br" }),
          el("span", { class: "tick-bl" }),
        ].concat(buildSuccessContent(session.student_name)),
      );
      root.appendChild(card);
      setTimeout(function () {
        onReady(session);
      }, SUCCESS_ANIM_MS);
    }

    // Shared by both the login and register submit handlers: saves the
    // session, then either continues straight to the success screen (the
    // common case), or — if year/parent_phone are still missing on this
    // account — routes to completeProfile before onReady ever fires.
    function proceedAfterAuth(data) {
      var session = sessionFromResponse(data);
      saveSession(session);
      mountGlobalWidget();
      if (needsProfile(session, opts)) {
        sessionForProfile = session;
        step = "completeProfile";
        render();
        return;
      }
      renderSuccessThenReady(session);
    }

    render();

    function render() {
      root.innerHTML = "";
      if (step === "completeProfile")
        renderCompleteProfileStep(sessionForProfile);
      else if (step === "login") renderLoginStep();
      else if (step === "register") renderRegisterStep();
      else if (step === "reset") renderResetStep();
      else if (step === "resetParent") renderParentResetStep();
      else renderPhoneStep();
    }

    function renderCompleteProfileStep(session) {
      var yearSelect = el(
        "select",
        { class: "qz-input qz-select", required: "required", "aria-label": "Grade" },
        [
          el("option", { value: "" }, ["Grade"]),
        ].concat(yearOptions(session.year)),
      );
      if (session.year) yearSelect.value = session.year;
      var parentPhoneInput = el("input", {
        class: "qz-input",
        type: "tel",
        inputmode: "tel",
        autocomplete: "tel",
        placeholder: "Parent's phone number",
        required: "required",
      });
      if (session.parent_phone)
        parentPhoneInput.value = canonicalPhone(session.parent_phone);
      var errorMsg = el("div", { class: "qz-error" });
      var submitBtn = el("button", { class: "qz-next", type: "button" }, [
        "Save & continue",
      ]);

      function submit() {
        if (busy) return;
        var year = yearSelect.value;
        var parentPhone = parentPhoneInput.value.trim();
        if (!year) {
          errorMsg.textContent = "Choose your grade.";
          yearSelect.focus();
          return;
        }
        var parentCheck = checkParentPhone(parentPhoneInput.value, session.student_id);
        if (parentCheck.error) {
          errorMsg.textContent = parentCheck.error;
          parentPhoneInput.focus();
          return;
        }
        parentPhone = parentCheck.phone;
        busy = true;
        setBusy(submitBtn, true);
        postToDrive({
          action: "update_profile",
          student_id: session.student_id,
          session_token: session.session_token,
          year: year,
          parent_phone: parentPhone,
        })
          .then(function () {
            session.year = year;
            session.parent_phone = parentPhone;
            saveSession(session);
            onReady(session);
          })
          .catch(function (err) {
            busy = false;
            setBusy(submitBtn, false);
            errorMsg.textContent =
              err.message || "Couldn't save \u2014 try again.";
          });
      }

      submitBtn.addEventListener("click", submit);

      var card = el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, [
          "A couple of details we still need",
        ]),
        el("p", { class: "qz-subtle" }, [
          "Signed in as " + session.student_name,
        ]),
        el("div", { class: "qz-field" }, [yearSelect]),
        el("div", { class: "qz-field" }, [parentPhoneInput]),
        errorMsg,
        el("div", { class: "qz-actions" }, [submitBtn]),
      ]);
      root.appendChild(card);
    }

    function renderPhoneStep() {
      var phoneInput = el("input", {
        class: "qz-input",
        type: "tel",
        inputmode: "tel",
        autocomplete: "tel",
        placeholder: "Phone number",
        required: "required",
      });
      var errorMsg = el("div", { class: "qz-error" });
      var nextBtn = el("button", { class: "qz-next", type: "button" }, [
        "Continue",
      ]);

      function submit() {
        if (busy) return;
        var entered = readPhone(phoneInput.value);
        if (!entered.ok) {
          errorMsg.textContent = "Enter a valid phone number.";
          phoneInput.focus();
          return;
        }
        phone = entered.phone;
        busy = true;
        setBusy(nextBtn, true);
        postToDrive({ action: "check_student", phone: phone })
          .then(function (data) {
            // An existing account may have any older number format, so it always
            // gets to log in; only a NEW account has to look like a real phone
            // number. That catches a mistyped digit before it "registers".
            if (!data.known && !entered.registrable) {
              busy = false;
              setBusy(nextBtn, false);
              errorMsg.textContent =
                "No account found for that number. " + PHONE_HELP;
              phoneInput.focus();
              return;
            }
            knownName = data.display_name || null;
            step = data.known ? "login" : "register";
            busy = false;
            render();
          })
          .catch(function (err) {
            busy = false;
            setBusy(nextBtn, false);
            errorMsg.textContent =
              err.message === "not-configured"
                ? "Login isn't set up on this page yet \u2014 let your instructor know."
                : err.message || "Couldn't reach the server. Try again.";
          });
      }

      nextBtn.addEventListener("click", submit);
      phoneInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      var card = el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        brandHead(),
        el("p", { class: "qz-question" }, ["Sign in with your phone number"]),
        el("div", { class: "qz-field" }, [phoneInput]),
        errorMsg,
        el("div", { class: "qz-actions" }, [nextBtn]),
      ]);
      root.appendChild(card);
    }

    function renderLoginStep() {
      var pw = passwordField("Password", "qz-input", "qz-pwtoggle");
      var errorMsg = el("div", { class: "qz-error" });
      var backBtn = el("button", { class: "qz-authswitch aew-back", type: "button" }, [
        backIcon(),
        knownName ? "Not " + knownName + "?" : "Change number",
      ]);
      var loginBtn = el("button", { class: "qz-next", type: "button" }, [
        "Log in",
      ]);

      backBtn.addEventListener("click", function () {
        step = "phone";
        render();
      });

      function submit() {
        if (busy) return;
        var val = pw.input.value;
        if (!val) {
          errorMsg.textContent = "Enter your password.";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(loginBtn, true);
        sha256Hex(val)
          .then(function (hash) {
            return postToDrive({
              action: "login_student",
              phone: phone,
              password_hash: hash,
            });
          })
          .then(function (data) {
            proceedAfterAuth(data);
          })
          .catch(function (err) {
            busy = false;
            setBusy(loginBtn, false);
            errorMsg.textContent = err.message || "Couldn't log in.";
          });
      }

      var forgotBtn = el("button", { class: "qz-authswitch", type: "button" }, [
        "Forgot password?",
      ]);
      forgotBtn.addEventListener("click", function () {
        step = "reset";
        render();
      });

      loginBtn.addEventListener("click", submit);
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      var card = el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, [
          knownName ? "Welcome back, " + knownName : "Welcome back",
        ]),
        el("p", { class: "qz-subtle" }, [maskPhone(phone)]),
        el("div", { class: "qz-field" }, [pw.wrap]),
        errorMsg,
        el("div", { class: "qz-actions-row" }, [backBtn, loginBtn]),
        el("div", { class: "qz-field" }, [forgotBtn]),
      ]);
      root.appendChild(card);
    }

    function renderResetStep() {
      var host = el("div", { class: "rs-host" });
      var backBtn = el("button", { class: "qz-authswitch aew-back", type: "button" }, [backIcon(), "Back to login"]);
      backBtn.addEventListener("click", function () { step = "login"; render(); });
      root.appendChild(el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }), el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, ["Reset your password"]),
        el("p", { class: "qz-subtle" }, [maskPhone(phone)]),
        host, el("div", { class: "qz-actions-row" }, [backBtn]),
      ]));
      supportReset(host, { phone: phone, primary: "qz-next", link: "qz-authswitch", error: "qz-error", field: "qz-field", input: "qz-input", toggle: "qz-pwtoggle",
        legacy: function () { step = "resetParent"; render(); }, onDone: function (data) { proceedAfterAuth(data); } });
    }

    // The old way (the parent's number), only while no support number is set.
    function renderParentResetStep() {
      var parentInput = el("input", {
        class: "qz-input",
        type: "tel",
        inputmode: "tel",
        autocomplete: "off",
        placeholder: "Parent's phone number",
        required: "required",
      });
      var pw = passwordField(
        "New password",
        "qz-input",
        "qz-pwtoggle",
        "new-password",
      );
      var errorMsg = el("div", { class: "qz-error" });
      var backBtn = el("button", { class: "qz-authswitch aew-back", type: "button" }, [
        backIcon(),
        "Back to login",
      ]);
      var resetBtn = el("button", { class: "qz-next", type: "button" }, [
        "Reset password",
      ]);

      backBtn.addEventListener("click", function () {
        step = "login";
        render();
      });

      function submit() {
        if (busy) return;
        var parentPhone = parentInput.value.trim();
        var val = pw.input.value;
        if (!looksLikeFullPhone(parentPhone)) {
          errorMsg.textContent = "Enter your parent's full phone number.";
          parentInput.focus();
          return;
        }
        if (!val || val.length < 8) {   // new passwords only; sign-in accepts any older, shorter one
          errorMsg.textContent = "Choose a password (8+ characters).";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(resetBtn, true);
        resetPasswordRequest(phone, parentPhone, val)
          .then(function (data) {
            proceedAfterAuth(data);
          })
          .catch(function (err) {
            busy = false;
            setBusy(resetBtn, false);
            errorMsg.textContent = err.message || "Couldn't reset your password.";
          });
      }

      resetBtn.addEventListener("click", submit);
      parentInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      var card = el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, ["Reset your password"]),
        el("p", { class: "qz-subtle" }, [
          maskPhone(phone) + " \u2014 confirm with your parent's number",
        ]),
        el("div", { class: "qz-field" }, [parentInput]),
        el("div", { class: "qz-field" }, [pw.wrap]),
        errorMsg,
        el("div", { class: "qz-actions-row" }, [backBtn, resetBtn]),
      ]);
      root.appendChild(card);
    }

    function renderRegisterStep() {
      var nameInput = el("input", {
        class: "qz-input",
        type: "text",
        placeholder: "Your name",
        required: "required",
        autocomplete: "name",
      });
      var yearSelect = el(
        "select",
        { class: "qz-input qz-select", required: "required", "aria-label": "Grade" },
        [
          el(
            "option",
            { value: "", disabled: "disabled", selected: "selected" },
            ["Grade"],
          ),
        ].concat(yearOptions()),
      );
      var parentPhoneInput = el("input", {
        class: "qz-input",
        type: "tel",
        inputmode: "tel",
        placeholder: "Parent's phone number",
        required: "required",
        autocomplete: "tel",
      });
      var pw = passwordField("Set a password", "qz-input", "qz-pwtoggle");
      var errorMsg = el("div", { class: "qz-error" });
      var backBtn = el("button", { class: "qz-authswitch aew-back", type: "button" }, [
        backIcon(),
        "Change number",
      ]);
      var registerBtn = el("button", { class: "qz-next", type: "button" }, [
        "Create account",
      ]);

      backBtn.addEventListener("click", function () {
        step = "phone";
        render();
      });

      function submit() {
        if (busy) return;
        var name = nameInput.value.trim();
        var year = yearSelect.value;
        var parentPhone = parentPhoneInput.value.trim();
        var val = pw.input.value;
        if (!name) {
          errorMsg.textContent = "Enter your name.";
          nameInput.focus();
          return;
        }
        if (!year) {
          errorMsg.textContent = "Choose your grade.";
          yearSelect.focus();
          return;
        }
        var parentCheck = checkParentPhone(parentPhoneInput.value, phone);
        if (parentCheck.error) {
          errorMsg.textContent = parentCheck.error;
          parentPhoneInput.focus();
          return;
        }
        parentPhone = parentCheck.phone;
        if (!val || val.length < 8) {   // new passwords only; sign-in accepts any older, shorter one
          errorMsg.textContent = "Choose a password (8+ characters).";
          pw.input.focus();
          return;
        }
        busy = true;
        setBusy(registerBtn, true);
        sha256Hex(val)
          .then(function (hash) {
            return postToDrive({
              action: "register_student",
              phone: phone,
              password_hash: hash,
              display_name: name,
              year: year,
              parent_phone: parentPhone,
            });
          })
          .then(function (data) {
            proceedAfterAuth(data);
          })
          .catch(function (err) {
            busy = false;
            setBusy(registerBtn, false);
            errorMsg.textContent =
              err.message || "Couldn't create your account.";
          });
      }

      registerBtn.addEventListener("click", submit);
      pw.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      var card = el("div", { class: "qz-card frame", dir: "ltr" }, [
        el("span", { class: "tick-br" }),
        el("span", { class: "tick-bl" }),
        el("p", { class: "qz-question" }, [
          "First time here \u2014 set up your account",
        ]),
        el("p", { class: "qz-subtle" }, [maskPhone(phone)]),
        el("div", { class: "qz-field" }, [nameInput]),
        el("div", { class: "qz-field" }, [yearSelect]),
        el("div", { class: "qz-field" }, [parentPhoneInput]),
        el("div", { class: "qz-field" }, [pw.wrap]),
        errorMsg,
        el("div", { class: "qz-actions-row" }, [backBtn, registerBtn]),
        privacyLink(),
      ]);
      root.appendChild(card);
    }
  }

  // Server errors name the internal step ("Unknown action: admin_fu2_mark_done"). People should
  // never see those names: keep the English key words (pages still test for "Unknown action")
  // but say what it means instead of the code name.
  function plainServerError(err) {
    var m = String((err && err.message) || "");
    var out = m;
    if (/^Unknown action\b/i.test(m)) out = "Unknown action: the server doesn't have this step yet. The owner needs to deploy the newest Apps Script.";
    else if (/^Not implemented yet\b/i.test(m)) out = "Not implemented yet on the server. The owner needs to deploy the newest Apps Script.";
    else out = m.replace(/\b(?:admin|fu2|p[0-9]|att)_[a-z0-9_]+\b/g, "this step");
    if (out === m) return err;
    var e2 = new Error(out); e2.raw = m; return e2;
  }

  window.AuthEngine = {
    mount: mount,
    getSession: getSession,
    clearSession: clearSession,
    supportInfo: function () { return postToDrive({ action: "support_info" }); },   // {wa, name_en, name_ar}; wa "" = not set
    expireSession: expireSession,
    siteVersion: SITE_VERSION,
    getMyResults: getMyResults,
    adminGetAll: adminGetAll,
    adminSetStudentStatus: adminSetStudentStatus,
    // Phone helpers, exposed so other pages (and tests) use the same rules.
    normalizeDigits: normalizeDigits,
    canonicalPhone: canonicalPhone,
    // Opens the same sign-in modal as the corner widget (used by video.js's
    // "Sign in" button). The page reloads itself after a successful login.
    openSignIn: function () {
      openSignInModal(document.activeElement);
    },
    // The signed-in session, with its role ("admin" | "assistant" | "student"). Same object
    // getSession() returns; null when nobody is signed in.
    get session() { return getSession(); },
    getRole: function () { var s = getSession(); return s ? s.role : null; },
    // Any admin action from a dashboard page: sends the signed-in session along with it.
    // Code.gs re-checks the role on every call (admins: everything; assistants: only the
    // staff allow-list), so this is only plumbing and works the same for assistants.
    adminCall: function (session, payload) {
      var missing = requireSession(session);
      if (missing) return missing;
      return postToDrive(Object.assign({}, payload, { student_id: session.student_id, session_token: session.session_token }))
        .catch(function (err) { throw plainServerError(err); });
    },
    plainServerError: plainServerError,
  };

  // Owner, 2026-12-26: a signed-in Senior student must not see that the Math teacher also teaches Prep.
  // Math only: /math/ gets a class its style.css uses to hide the Prep parts, and the Prep Math pages
  // send them back to /math/. Display only; staff, Prep students and signed-out visitors see everything.
  (function hidePrepMathFromSeniors() {
    var path = String(location.pathname || "");
    if (!/^\/math(\/|$)/.test(path)) return;
    var s = getSession();
    if (!s || s.role !== "student" || !/^Senior\b/.test(s.year)) return;
    document.documentElement.classList.add("senior-student");
    if (/^\/math\/preparatory(\/|$)/.test(path)) location.replace("/math/");
  })();
})();
