/* ==========================================================================
   subscribe.js — fills a grade page's <div id="subscriptions"> with the
   chapter/term subscription cards (see subscription-plan.md). This is the
   *new* student action, separate from the per-lesson "I paid" flow that
   video.js already handles — that one is unchanged.

   Which grade: read from the page path (.../baccalaureate/<grade>/...),
   or from data-subscribe-grade="<grade>" on the mount div if the page
   isn't under that path (e.g. previewing the section somewhere else).

   Draws, in order:
     - not signed in            -> short RTL prompt + "تسجيل الدخول" button
                                    (opens the corner sign-in modal, same
                                    as video.js's locked-video prompt; the
                                    panel reloads once a session appears)
     - signed in                -> get_subscription_options {grade, ...}
                                    (an admin gets the same cards as a
                                    read-only preview: no "اشتراك" button)
                                    one card per returned chapter, plus one
                                    card for the current term, each with a
                                    state:
                                      available       -> price + "اشتراك"
                                                          opens the payment
                                                          form for that card
                                      pending         -> "بانتظار موافقة
                                                          المعلم"
                                      owned           -> "مفعّل حتى <year_end>"
                                      covered_by_term -> "ضمن اشتراك الترم"
     - buying                   -> same payment-instructions block +
                                    reference field as video.js's paywall,
                                    then request_subscription, then the
                                    pending state. One open form at a time;
                                    the button disables while the request
                                    is in flight (one purchase per click).

   Approval is manual, always — there is no "instant unlock" here the way
   request_access sometimes returns status:"active"; a successful
   request_subscription always leaves the item pending until the teacher
   approves it in the dashboard.

   DRIVE_ENDPOINT is baked in by app_main.py's "Sync site assets", like
   assign.js/video.js. Its own CSS is injected here (class prefix "sp-")
   so this never depends on video.js having loaded on the same page.
   ========================================================================== */

(function () {
  "use strict";

  if (window.SubscriptionPanel) return; // loaded twice — the first copy already did the work

  var DRIVE_ENDPOINT = "https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec";
  var SESSION_KEY = "teaching_session";
  var LOCK = "\uD83D\uDD12";

  // What a subscription includes, shown on the front of each card (RTL list).
  var CHAPTER_DETAILS = [
    "جميع فيديوهات ال Chapter شاملة فديو مراجعه ال Chapter",
    "حل ل جميع اسأله الكويز بعد التسليم في فيديو",
    "حل ل جميع اسأله الواجب بعد التسليم",
    "عدد مشاهدات غير محدود طوال العام",
    "امكانيه الدخول على ال Dashboard  ال بتجمع كل الاسئلة الأخطأت فيها طوال السنة عشان توفر وقتك ف المراجعه",
  ];
  var TERM_DETAILS = [
    "جميع فيديوهات ال Chapters الخاصة بالترم شاملة فديو مراجعه كل Chapter",
    "حل ل جميع اسأله الكويز بعد التسليم في فيديو",
    "حل ل جميع اسأله الواجب بعد التسليم",
    "عدد مشاهدات غير محدود طوال العام",
    "امكانيه الدخول على ال Dashboard  ال بتجمع كل الاسئلة الأخطأت فيها طوال السنة عشان توفر وقتك ف المراجعه",
  ];

  // Science packages (Code.gs SCIENCE_PACKAGES): only what they really open.
  var SCI_CHAPTER_DETAILS = ["كل دروس الفصل", "عدد مشاهدات غير محدود طوال العام"];
  var SCI_HALF_DETAILS = ["كل دروس مراجعة نصف السنة (بدون الدروس التي ستضاف لاحقًا)", "عدد مشاهدات غير محدود طوال العام"];
  var SCI_YEAR_DETAILS = ["كل دروس السنة: الموجودة حاليًا والتي ستضاف لاحقًا", "عدد مشاهدات غير محدود طوال العام"];

  // A package the owner made (dashboard/packages.html): what it opens, as the server lists it. titles = lesson names.
  function packageDetails(items, titles) {
    var lines = items.map(function (item) {
      if (item.slice(-2) === "/*") return "كل دروس الصف: الموجودة حاليًا والتي ستضاف لاحقًا";
      var ch = /#ch(\d+)$/.exec(item);
      if (ch) return "كل دروس Chapter " + ch[1];
      return titles[item] || item.split("/").pop().replace(/-/g, " ");
    });
    if (lines.length > 8) lines = lines.slice(0, 7).concat("ودروس أخرى (" + (lines.length - 7) + ")");
    return lines.concat("عدد مشاهدات غير محدود طوال العام");
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      node.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    });
    return node;
  }

  // -- "How did you pay?" picker ------------------------------------------------
  // One tab per wallet; a tab opens a small MOCK receipt (fake values only, never a real
  // screenshot) with the transaction-number row highlighted, so the student knows what to copy
  // into the optional transaction-ID box. Same block in subscribe.js and video.js.
  // Real app screenshots (edited: example amount, a made-up sender and transaction number), next to this script.
  var PG_BASE = ((document.currentScript && document.currentScript.src) || "").replace(/[^/]*$/, "") + "pay-guide/";
  var PG_METHODS = [
    {
      id: "vf", label: "فودافون كاش", color: "#e60000", ltr: true,
      where: "بعد ما تحوّل هتظهر شاشة «Success» في تطبيق فودافون كاش. آخر سطر فيها جنب «Transaction ID» (12 رقم، بيبدأ بـ 02). نفس الرقم موجود كمان في رسالة فودافون كاش اللي بتوصلك بعد الدفع.",
      title: "Vodafone Cash · Success", img: "vf.jpg",
      rows: [["Transfer Amount", "EGP 150"], ["From", "01000000000"], ["To", "01200000000"], ["Fees", "EGP 0.75"], ["Transaction Date", "07 December 2026"], ["Transaction ID", "021234567890", 1]],
    },
    {
      id: "orange", label: "أورنج كاش", color: "#ff7900", ltr: true,
      where: "افتح تطبيق أورنج كاش ← المحفظة ← اضغط على العملية ← شاشة «Transaction Details». انسخ الرقم اللي جنب «Transaction ID» (14 رقم، بيبدأ بـ 2500).",
      title: "Transaction Details", img: "orange.jpg",
      rows: [["Amount", "150 EGP"], ["To", "01200000000"], ["Transaction ID", "25001234567890", 1], ["Date", "07/12/2026"]],
    },
    {
      id: "instapay", label: "إنستاباي", color: "#5b2a86", ltr: true,
      where: "بعد التحويل هتظهر شاشة «Approved Transaction» ← اضغط «More Details» ← انسخ الرقم اللي جنب «Reference» (12 رقم). موجود كمان في سجل المعاملات.",
      title: "Approved Transaction · More Details", img: "instapay.jpg",
      rows: [["Amount", "150 EGP"], ["To", "name@instapay"], ["Reference", "123456789012", 1], ["Date", "07 Dec 2026"]],
    },
    {
      id: "other", label: "طريقة تانية", color: "#63738a",
      where: "اكتب رقم العملية أو الرقم المرجعي اللي في إيصال الدفع. الرقم ده مطلوب عشان نقدر نلاقي الدفع ونفعّل اشتراكك.",
    },
  ];

  function pgStyle() {
    if (document.getElementById("pg-style")) return;
    var css =
      ".pg{width:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;text-align:right;" +
      "font-family:'Cairo',var(--sans,system-ui,sans-serif)}" +
      ".pg-q{margin:0;font-size:13px;font-weight:700;color:var(--ink,#10233f)}" +
      ".pg-tabs{display:flex;flex-wrap:wrap;gap:6px}" +
      ".pg-tab{flex:1 1 auto;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:7px 10px;" +
      "border-radius:999px;border:1px solid var(--line-strong,#b8c9df);background:var(--panel,#fff);color:var(--ink,#10233f);" +
      "font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}" +
      ".pg-dot{width:9px;height:9px;border-radius:50%;flex:none}" +
      '.pg-tab[aria-selected="true"]{border-color:var(--accent,#2f6fed);background:var(--accent-soft,#dce9ff);color:var(--accent-strong,#2056bd)}' +
      ".pg-panel{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:12px;" +
      "background:var(--panel-soft,#eef4fb);border:1px solid var(--line,#d6e1ef)}" +
      ".pg-panel[hidden]{display:none}" +
      ".pg-where{margin:0;font-size:13px;line-height:1.75;color:var(--ink,#10233f)}" +
      ".pg-rcpt{width:100%;max-width:300px;margin:0 auto;box-sizing:border-box;border-radius:14px;overflow:hidden;" +
      "background:var(--panel,#fff);border:1px solid var(--line,#d6e1ef);box-shadow:0 6px 16px rgba(16,35,63,.10);" +
      "font-size:12.5px;line-height:1.4}" +
      ".pg-rhead{padding:8px 12px;color:#fff;font-weight:700}" +
      ".pg-row{display:flex;justify-content:space-between;gap:10px;padding:7px 12px;border-top:1px solid var(--line,#d6e1ef);" +
      "color:var(--ink-dim,#63738a)}" +
      ".pg-row b{color:var(--ink,#10233f);font-family:var(--mono,monospace);font-weight:600;overflow-wrap:anywhere}" +
      ".pg-hit{background:rgba(255,196,0,.22);box-shadow:inset 0 0 0 2px #f0a500}" +
      'html[data-theme="dark"] .pg-hit{background:rgba(255,196,0,.14)}' +
      ".pg-arrow{display:block;padding:5px 12px 8px;text-align:center;font-weight:800;font-size:12.5px;color:#b86e00;" +
      "font-family:'Cairo',var(--sans,system-ui,sans-serif)}" +
      'html[data-theme="dark"] .pg-arrow{color:#ffc24d}' +
      ".pg-steps{display:flex;flex-direction:column;gap:14px;width:100%;box-sizing:border-box;text-align:right;direction:rtl;" +
      "font-family:'Cairo',var(--sans,system-ui,sans-serif)}" +
      ".pg-label{display:flex;flex-direction:column;gap:6px;margin:0;font-size:13px;font-weight:700;color:var(--ink,#10233f)}" +
      ".pg-label input{width:100%;box-sizing:border-box;flex:none}" +
      ".pg-label[hidden]{display:none}" +
      ".pg-num{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-left:6px;border-radius:50%;" +
      "background:var(--accent,#2f6fed);color:#fff;font-size:11.5px;font-weight:800;vertical-align:middle}" +
      'html[data-theme="dark"] .pg-num{color:#0a1a32}' +
      ".pg-steps .pg-go{align-self:stretch;margin-top:2px}" +
      ".pg-ltr{unicode-bidi:isolate;font-weight:800;white-space:nowrap}" +
      ".pg-price{font-size:1.08em;font-weight:800}" +
      ".pg-shot{display:block;width:100%;max-width:290px;height:auto;margin:0 auto;border-radius:22px;" +
      "border:1px solid var(--line,#d6e1ef);box-shadow:0 10px 28px rgba(16,35,63,.18)}";
    var style = el("style", { id: "pg-style" });
    style.appendChild(document.createTextNode(css));
    document.head.appendChild(style);
  }

  function pgReceipt(m) {
    var r = el("div", { class: "pg-rcpt", dir: m.ltr ? "ltr" : "rtl", "aria-hidden": "true" });
    var head = el("div", { class: "pg-rhead", style: "background:" + m.color }, [m.title]);
    r.appendChild(head);
    m.rows.forEach(function (row) {
      r.appendChild(el("div", { class: "pg-row" + (row[2] ? " pg-hit" : "") }, [
        el("span", {}, [row[0]]),
        el("b", { dir: "ltr" }, [row[1]]),
      ]));
      if (row[2]) r.appendChild(el("span", { class: "pg-arrow", dir: "rtl" }, ["↑ انسخ الرقم ده"]));
    });
    return r;
  }

  // Both boxes are required: the mobile number the money was sent FROM, and the transaction ID on the receipt.
  function pgDigits(v) {
    return String(v == null ? "" : v).replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); }).replace(/\D/g, "");
  }
  function pgCheck(fromNum, txn) {
    var p = pgDigits(fromNum).replace(/^20(?=1)/, "0").replace(/^(?=1[0125]\d{8}$)/, "0");
    if (!/^01[0125]\d{8}$/.test(p)) return { field: "from", msg: "اكتب رقم الموبايل اللي اتحوّلت منه الفلوس (11 رقم، مثلاً 01012345678)." };
    if (pgDigits(txn).length < 6) return { field: "txn", msg: "اختار طريقة الدفع (خطوة 2)، وبعدين اكتب رقم العملية من إيصال الدفع." };
    return null;
  }

  function pgNum(n) { return el("span", { class: "pg-num", "aria-hidden": "true" }, [String(n)]); }
  // One labelled step: number, label text, then the input under it.
  // hide = true: the step stays hidden until a payment method is picked (the transaction-ID step).
  function pgField(n, text, input, hide) {
    var lab = el("label", { class: "pg-label" }, [el("span", {}, [pgNum(n), text]), input]);
    if (hide) lab.setAttribute("hidden", "");
    return lab;
  }

  // The owner's payment text, easier to read: one sentence per line, wallet numbers and InstaPay
  // addresses in bold and left-to-right (so "01275001758" and "name@instapay" never get scrambled).
  function pgPayInfo(text) {
    var out = [];
    // Each wallet ("... أو إنستاباي: ...") and the closing "بعد التحويل ..." also get their own line.
    var t = String(text || "").replace(/\s+(أو)\s+/g, "\n$1 ").replace(/\s+(بعد التحويل)/g, "\n$1");
    t.split(/\n|(?:\.\s+)/).forEach(function (line, i, all) {
      line = line.trim();
      if (!line) return;
      if (out.length) out.push("\n");
      if (/^السعر/.test(line)) { out.push(el("b", { class: "pg-price" }, [line.replace(/[.]$/, "")])); return; }
      var re = /(\+?\d[\d\s-]{8,}\d|[\w.\-]+@[\w.\-]+)/g, last = 0, m;
      while ((m = re.exec(line))) {
        if (m.index > last) out.push(line.slice(last, m.index));
        out.push(el("b", { dir: "ltr", class: "pg-ltr" }, [m[0]]));
        last = m.index + m[0].length;
      }
      if (last < line.length) out.push(line.slice(last));
    });
    return out;
  }

  // Returns { node, method() }. Tapping a tab opens its guide; tapping it again closes it.
  function payGuide(txnInput) {
    pgStyle();
    var chosen = "";    var panel = el("div", { class: "pg-panel", hidden: "" });
    var tabs = el("div", { class: "pg-tabs", role: "tablist", "aria-label": "دفعت إزاي؟" });
    var buttons = PG_METHODS.map(function (m) {
      var dot = el("span", { class: "pg-dot", style: "background:" + m.color });
      var b = el("button", { class: "pg-tab", type: "button", role: "tab", "aria-selected": "false" }, [dot, m.label]);
      b.addEventListener("click", function () {
        chosen = chosen === m.id ? "" : m.id;
        var step = txnInput.parentNode;   // the "3. transaction ID" step shows only once a method is picked
        if (step && /pg-label/.test(step.className || "")) { if (chosen) step.removeAttribute("hidden"); else step.setAttribute("hidden", ""); }
        buttons.forEach(function (x, i) {
          x.setAttribute("aria-selected", PG_METHODS[i].id === chosen ? "true" : "false");
        });
        panel.textContent = "";
        if (!chosen) {
          panel.setAttribute("hidden", "");          return;
        }
        panel.removeAttribute("hidden");
        panel.appendChild(el("p", { class: "pg-where" }, [m.where]));
        if (m.img && PG_BASE !== "pay-guide/") {
          panel.appendChild(el("img", { class: "pg-shot", src: PG_BASE + m.img, alt: "مثال: مكان رقم العملية في " + m.label, loading: "lazy", width: "591", height: "1280" }));
        } else if (m.rows) panel.appendChild(pgReceipt(m));      });
      return b;
    });
    buttons.forEach(function (b) { tabs.appendChild(b); });
    var node = el("div", { class: "pg", dir: "rtl" }, [
      el("p", { class: "pg-q" }, [pgNum(2), "دفعت إزاي؟ اختار عشان نوريك مكان رقم العملية"]),
      tabs,
      panel,
    ]);
    return { node: node, method: function () { return chosen; } };
  }

  // -- talking to Code.gs -------------------------------------------------------

  function call(payload, isRetry) {
    if (!DRIVE_ENDPOINT || DRIVE_ENDPOINT.indexOf("{{") === 0) {
      return Promise.reject(new Error("الاشتراكات غير مفعّلة بعد \u2014 برجاء إبلاغ المعلم."));
    }
    return fetch(DRIVE_ENDPOINT, {
      method: "POST",
      // text/plain avoids a CORS preflight against Apps Script; doPost JSON.parses regardless.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    }).then(
      function (resp) {
        return resp.text().then(function (raw) {
          var data;
          try {
            data = JSON.parse(raw);
          } catch (e) {
            // Apps Script occasionally answers with an HTML page instead of JSON
            // (right after a redeploy, under load). One silent retry clears it.
            if (!isRetry) return call(payload, true);
            throw new Error("السيرفر رجّع رد غريب. جرّب تاني.");
          }
          if (!data || !data.ok) throw new Error((data && data.error) || "فشل تنفيذ الطلب.");
          return data;
        });
      },
      function () {
        throw new Error("مش قادرين نوصل للسيرفر. اتأكد من النت وجرّب تاني.");
      },
    );
  }

  function getSession() {
    try {
      if (window.AuthEngine && typeof window.AuthEngine.getSession === "function") {
        return window.AuthEngine.getSession();
      }
      var raw = localStorage.getItem(SESSION_KEY);
      var s = raw ? JSON.parse(raw) : null;
      return s && s.student_id && s.session_token ? s : null;
    } catch (e) {
      return null;
    }
  }

  function isAdminSession(s) {
    return !!(s && (s.role === "admin" || s.is_admin === true));
  }

  // -- which grade is this? ------------------------------------------------

  function gradeFromRoot(root) {
    var override = root.getAttribute("data-subscribe-grade");
    if (override) return override;
    var parts = location.pathname.split("/").filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      if (/^grade-\d+-secondary$/.test(parts[i])) return parts[i];
    }
    return "";
  }

  // -- styles -------------------------------------------------------------------

  function injectStyle() {
    if (document.getElementById("sp-style")) return;
    var css =
      // This section is almost entirely Arabic (headings, buttons, badges, not just the
      // payment paragraph), so it uses Cairo throughout rather than the site's Latin sans.
      "#subscriptions{font-family:'Cairo',var(--sans,system-ui,sans-serif);color:var(--ink,#10233f);margin-top:12px}" +
      ".sp-panel{background:linear-gradient(180deg,var(--accent-soft,#dce9ff) 0%,var(--panel,#fff) 200px);" +
      "border:1px solid var(--line,#d6e1ef);border-radius:20px;padding:28px;" +
      "box-shadow:0 14px 32px rgba(16,35,63,.07)}" +
      ".sp-kicker{display:inline-block;background:var(--accent,#2f6fed);color:#fff;padding:5px 11px;" +
      "border-radius:999px;font:700 11px var(--mono,monospace);letter-spacing:.04em;margin-bottom:10px}" +
      "html[data-theme=\"dark\"] .sp-kicker{color:#0a1a32}" +
      ".sp-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px 24px}" +
      ".sp-head-text{flex:1 1 300px;min-width:0}" +
      ".sp-head h2{font-size:27px;margin:0}" +
      ".sp-head p{margin:4px 0 0;font-size:14px;line-height:1.6}" +
      ".sp-prices{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}" +
      ".sp-prices span{padding:4px 12px;border-radius:999px;border:1px solid currentColor;font-weight:700;font-size:13px}" +
      ".sp-head .sp-btn{align-self:center}" +
      ".sp-body{padding-top:20px}" +
      ".sp-body>.sp-box{margin-bottom:16px}" +
      ".sp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:17px;align-items:start}" +
      ".sp-grid-wide{grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}" +
      "@media(max-width:760px){.sp-grid{grid-template-columns:1fr}}" +
      ".sp-sec h3{margin:0;font-size:20px}.sp-sec-note{margin:2px 0 14px;font-size:14px}" +
      ".sp-sec+.sp-sec{margin-top:26px}" +
      ".sp-featured{padding:18px;border:2px solid var(--accent,#2f6fed);border-radius:18px;background:var(--accent-soft,#dce9ff)}" +
      // The card is a flip card: .sp-card is just the 3D perspective + hover-lift shell;
      // .sp-flip is what actually rotates; .sp-face-front/.sp-face-back are the two faces,
      // stacked in the same grid cell so the card's height is the taller of the two — a
      // longer title or a longer payment text simply makes that face (and so the whole
      // card) taller, never clipped.
      ".sp-card{position:relative;perspective:1400px;transition:transform .25s ease}" +
      ".sp-card:hover{transform:translateY(-5px)}" +
      ".sp-flip{position:relative;display:grid;min-height:148px;" +
      "transition:transform .5s cubic-bezier(.2,.8,.2,1);transform-style:preserve-3d}" +
      ".sp-flip.is-flipped{transform:rotateY(180deg)}" +
      ".sp-face{grid-area:1/1;padding:18px;display:flex;flex-direction:column;gap:10px;" +
      "justify-content:space-between;background:var(--panel,#fff);overflow-wrap:anywhere;" +
      "border:1px solid var(--line,#d6e1ef);border-radius:14px;box-shadow:0 10px 24px rgba(16,35,63,.07);" +
      "backface-visibility:hidden;-webkit-backface-visibility:hidden}" +
      ".sp-card:hover .sp-face{border-color:var(--accent,#2f6fed);box-shadow:0 17px 32px rgba(16,35,63,.14)}" +
      ".sp-face-back{transform:rotateY(180deg)}" +
      ".sp-face>div:first-child{display:flex;flex-direction:column;gap:10px}" +
      ".sp-face h3{margin:0;font-size:16px;line-height:1.3;overflow-wrap:anywhere}" +
      ".sp-details{margin:4px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px;text-align:right}" +
      ".sp-details li{position:relative;padding-right:22px;font-size:13px;line-height:1.6;color:var(--ink-dim,#63738a)}" +
      ".sp-details li::before{content:'\\2713';position:absolute;right:0;top:0;font-weight:700;color:var(--mint-strong,#168a56)}" +
      ".sp-price{font:700 15px var(--mono,monospace);color:var(--accent-strong,#2056bd)}" +
      ".sp-badge{align-self:flex-start;font:600 11px var(--mono,monospace);padding:4px 9px;border-radius:999px;" +
      "background:var(--accent-soft,#dce9ff);color:var(--accent-strong,#2056bd);overflow-wrap:anywhere}" +
      ".sp-badge.sp-badge-owned{background:var(--mint-soft,#d7f5e6);color:var(--mint-strong,#168a56)}" +
      ".sp-note{margin:0;color:var(--ink-dim,#63738a);font-size:13px;line-height:1.5;overflow-wrap:anywhere}" +
      ".sp-btn{padding:10px 16px;border-radius:10px;border:1px solid var(--accent,#2f6fed);" +
      "background:var(--accent,#2f6fed);color:#fff;font:inherit;font-weight:700;cursor:pointer;align-self:flex-start}" +
      'html[data-theme="dark"] .sp-btn{color:#0a1a32}' +
      ".sp-btn[disabled]{opacity:.6;cursor:default}" +
      ".sp-btn.sp-ghost{background:transparent;color:var(--accent,#2f6fed)}" +
      'html[data-theme="dark"] .sp-btn.sp-ghost{color:var(--accent-strong,#9fc2ff)}' +
      // Plain info box (the teacher-preview note) — same look as a card face, but no flip.
      ".sp-box{padding:18px;display:flex;flex-direction:column;gap:10px;background:var(--panel,#fff);" +
      "border:1px solid var(--line,#d6e1ef);border-radius:14px;box-shadow:0 10px 24px rgba(16,35,63,.07)}" +
      ".sp-form{display:flex;flex-direction:column;gap:10px;width:100%;box-sizing:border-box}" +
      ".sp-pay-ar{margin:0;width:100%;box-sizing:border-box;white-space:pre-line;line-height:1.8;" +
      "font-family:'Cairo',var(--sans,system-ui,sans-serif);font-size:14.5px;text-align:right;" +
      "color:var(--ink,#10233f);background:var(--panel-soft,#eef4fb);border:1px solid var(--line,#d6e1ef);" +
      "border-radius:10px;padding:12px 14px}" +
      ".sp-row{display:flex;gap:8px;flex-wrap:wrap}" +
      ".sp-input{flex:1 1 160px;min-width:0;padding:10px 12px;border-radius:10px;" +
      "border:1px solid var(--line-strong,#b8c9df);background:var(--panel,#fff);color:var(--ink,#10233f);font:inherit}" +
      ".sp-status{margin:0;font-size:12.5px;line-height:1.5;color:var(--ink-dim,#63738a)}" +
      ".sp-status:empty{display:none}" +
      ".sp-status.sp-error{color:var(--status-fail,#e2574c)}";
    var style = el("style", { id: "sp-style" });
    style.appendChild(document.createTextNode(css));
    document.head.appendChild(style);
  }

  // Payment instructions (.sp-pay-ar) are set in Cairo, same guard pattern as
  // video.js. If this fails to load (offline, blocked) the font-family falls
  // back to the site's normal sans-serif, so nothing breaks.
  function loadArabicFont() {
    if (document.getElementById("sp-font-cairo")) return;
    var link = el("link", {
      id: "sp-font-cairo",
      rel: "stylesheet",
      href: "https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap",
    });
    document.head.appendChild(link);
  }

  // -- one grade page's Subscriptions section ------------------------------------

  function mount(root) {
    if (root.getAttribute("data-sp-mounted")) return;
    root.setAttribute("data-sp-mounted", "1");
    injectStyle();
    loadArabicFont(); // whole section is Cairo now, not just the payment paragraph — load it up front

    var grade = gradeFromRoot(root);
    var expanded = false; // the cards stay folded under the banner until asked for (kept across reloads of the panel)
    var openForm = null; // the .sp-flip currently flipped open to its payment-details face, if any
    var panel = el("div", { class: "sp-panel" }); // a section of its own, distinct from the lesson grid above
    root.appendChild(panel);

    function clear() {
      openForm = null;
      while (panel.firstChild) panel.removeChild(panel.firstChild);
    }

    // The banner: title, one line of text, the prices (if known) and one button.
    function head(subtitle, action, prices) {
      var text = el("div", { class: "sp-head-text" }, [
        el("span", { class: "sp-kicker" }, ["اشتراكات الفيديو"]),
        el("h2", {}, ["الاشتراكات"]),
        el("p", {}, [subtitle]),
      ]);
      if (prices && prices.length) {
        text.appendChild(
          el("div", { class: "sp-prices" }, prices.map(function (t) { return el("span", {}, [t]); })),
        );
      }
      panel.appendChild(el("div", { class: "sp-head" }, [text, action]));
    }

    function showSignedOut() {
      clear();
      var btn = el("button", { class: "sp-btn", type: "button" }, ["تسجيل الدخول"]);
      btn.addEventListener("click", function () {
        if (window.AuthEngine && typeof window.AuthEngine.openSignIn === "function") {
          window.AuthEngine.openSignIn();
        } else {
          btn.textContent = "استخدم زر تسجيل الدخول أعلى الصفحة";
          btn.disabled = true;
        }
      });
      head("سجّل الدخول برقم هاتفك لعرض خيارات الاشتراك المتاحة لهذا الصف.", btn);
    }

    function showProblem(message) {
      clear();
      var retry = el("button", { class: "sp-btn", type: "button" }, ["إعادة المحاولة"]);
      retry.addEventListener("click", load);
      head(message, retry);
    }

    // -- cards: a click on "اشتراك" flips the card over to show the payment details --------
    // Only one card is flipped open at a time; opening a second one flips the first back.

    function collapseForm() {
      if (openForm) openForm.classList.remove("is-flipped");
      openForm = null;
    }

    function stateBadge(state, yearEnd) {
      if (state === "owned") return el("span", { class: "sp-badge sp-badge-owned" }, ["مفعّل حتى " + yearEnd]);
      if (state === "pending") return el("span", { class: "sp-badge" }, ["بانتظار موافقة المعلم"]);
      if (state === "covered_by_term") return el("span", { class: "sp-badge sp-badge-owned" }, ["ضمن اشتراك الترم"]);
      if (state === "covered") return el("span", { class: "sp-badge sp-badge-owned" }, ["ضمن اشتراكك الحالي"]);
      if (state === "soon") return el("span", { class: "sp-badge" }, ["قريبًا"]);
      return null;
    }

    // The back face: payment instructions, the reference field, and confirm/back buttons.
    function buildBackFace(item) {
      var back = el("div", { class: "sp-face sp-face-back" });
      var due = item.item_type === "package" ? "المبلغ المطلوب: " + item.price + " جنيه\n" : "";
      pgStyle();
      var pay = el("p", { class: "sp-pay-ar" }, pgPayInfo(due + (item.pay_info || "")));
      var input = el("input", {
        class: "sp-input",
        type: "text",
        dir: "auto",
        maxlength: "200",
        autocomplete: "off",
        placeholder: "رقم الموبايل اللي اتحوّل منه",
        "aria-label": "رقم الموبايل اللي اتحوّل منه",
      });
      // Required: the transaction ID from the receipt, so the payment can be matched (and approved) automatically.
      var txnInput = el("input", {
        class: "sp-input sp-txn",
        type: "text",
        dir: "ltr",
        maxlength: "40",
        inputmode: "numeric",
        autocomplete: "off",
        placeholder: "رقم العملية من إيصال الدفع",
        "aria-label": "رقم العملية من إيصال الدفع",
      });
      var guide = payGuide(txnInput);
      var send = el("button", { class: "sp-btn", type: "button" }, ["اشترك"]);
      var back_btn = el("button", { class: "sp-btn sp-ghost", type: "button" }, ["\u2190 رجوع"]);
      var status = el("p", { class: "sp-status", role: "status", "aria-live": "polite" });

      function say(msg, isError) {
        status.textContent = msg || "";
        status.className = "sp-status" + (isError ? " sp-error" : "");
      }

      function submit() {
        var ref = input.value.trim();
        var bad = pgCheck(ref, txnInput.value);
        if (bad) {
          say(bad.msg, true);
          (bad.field === "txn" ? txnInput : input).focus();
          return;
        }
        var s = getSession();
        if (!s) {
          load();
          return;
        }
        send.disabled = true;
        back_btn.disabled = true;
        say("جاري الإرسال\u2026");
        var payload = {
          action: "request_subscription",
          student_id: s.student_id,
          session_token: s.session_token,
          grade: grade,
          item_type: item.item_type,
          reference: ref,
        };
        payload.txn_id = txnInput.value.trim();
        if (guide.method()) payload.pay_method = guide.method(); // ignored by the backend for now
        payload.seen_price = item.price; // only so the server can say "the price changed"; the real price is its own
        if (item.item_type === "chapter") payload.chapter = item.chapter;
        else if (item.item_type === "package") payload.package = item.package;
        else if (item.item_type === "term") payload.term = item.term;
        call(payload).then(
          function () {
            load();
          },
          function (err) {
            send.disabled = false;
            back_btn.disabled = false;
            say(err.message, true);
            if (/session|log in|sign in|تسجيل/i.test(err.message)) load();
          },
        );
      }

      send.addEventListener("click", submit);
      back_btn.addEventListener("click", collapseForm);
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submit();
      });

      back.appendChild(pay);
      send.className += " pg-go";
      back.appendChild(el("div", { class: "pg-steps" }, [
        pgField(1, "رقم الموبايل اللي اتحوّلت منه الفلوس", input),
        guide.node,
        pgField(3, "رقم العملية من إيصال الدفع", txnInput, true),
        el("div", { class: "sp-row" }, [send, back_btn]),
      ]));
      back.appendChild(status);
      return back;
    }

    function buildCard(item, session, yearEnd, preview) {
      var card = el("div", { class: "sp-card" });
      var flip = el("div", { class: "sp-flip" });
      var front = el("div", { class: "sp-face sp-face-front" });
      var top = el("div", {}, [
        el("h3", {}, [item.title]),
        el("span", { class: "sp-price" }, [item.price + " جنيه"]),
      ]);
      var badge = stateBadge(item.state, yearEnd);
      if (badge) top.appendChild(badge);
      if (item.details && item.details.length) {
        top.appendChild(
          el("ul", { class: "sp-details", dir: "rtl" }, item.details.map(function (t) { return el("li", {}, [t]); })),
        );
      }
      front.appendChild(top);
      flip.appendChild(front);
      if (item.state === "available" && !preview) {
        var buy = el("button", { class: "sp-btn", type: "button" }, ["اشتراك"]);
        buy.addEventListener("click", function () {
          var wasOpen = flip === openForm;
          collapseForm();
          if (!wasOpen) {
            loadArabicFont();
            flip.classList.add("is-flipped");
            openForm = flip;
            var input = flip.querySelector(".sp-input");
            if (input) setTimeout(function () { input.focus(); }, 260); // after the flip settles
          }
        });
        front.appendChild(buy);
        flip.appendChild(buildBackFace(item));
      }
      card.appendChild(flip);
      return card;
    }

    function showOptions(data, session, preview, titles) {
      clear();
      var chapters = data.chapters || [];
      var science = /^science\//.test(data.grade || "") || !!(data.half && data.year); // chapter / half-year revision / full year (a hidden card is null)
      var packages = data.packages || [];
      if (!chapters.length && !data.term && !science && !packages.length) {
        head("لا توجد اشتراكات متاحة لهذا الصف حتى الآن.");
        return;
      }
      var body = el("div", { class: "sp-body", id: "sp-body" });
      var toggle = el("button", { class: "sp-btn sp-toggle", type: "button", "aria-controls": "sp-body" });
      function sync() {
        body.hidden = !expanded;
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.textContent = expanded ? "إخفاء الاشتراكات" : "عرض الاشتراكات";
      }
      toggle.addEventListener("click", function () {
        expanded = !expanded;
        if (!expanded) collapseForm();
        sync();
      });
      var prices = [];
      if (chapters.length) prices.push("الفصل " + chapters[0].price + " جنيه");
      if (data.term) prices.push("الترم " + data.term.price + " جنيه");
      if (data.half) prices.push((data.half.name || "مراجعة نصف السنة") + " " + data.half.price + " جنيه");
      if (data.year) prices.push((data.year.name || "السنة كاملة") + " " + data.year.price + " جنيه");
      if (packages.length) prices.push(packages.length === 1 ? packages[0].name + " " + packages[0].price + " جنيه" : "باقات أخرى");
      var owned = data.term && data.term.state === "owned" ? "اشتراك الترم" : data.year && data.year.state === "owned" ? "اشتراك السنة" : "";
      head(
        owned
          ? owned + " مفعّل حتى " + data.year_end + "."
          : !chapters.length && !data.term && !science
            ? "اختر الباقة المناسبة لك."
          : !science
            ? "افتح دروس الفيديو باشتراك في فصل أو في الترم كاملاً."
            : data.year && data.year.state === "soon"
              ? "الاشتراكات ستفتح قريبًا."
              : "افتح دروس الفيديو باشتراك في فصل أو مراجعة نصف السنة أو السنة كاملة.",
        toggle,
        owned ? [] : prices,
      );
      sync();
      if (preview) {
        body.appendChild(
          el("div", { class: "sp-box" }, [
            el("p", { class: "sp-note" }, ["معاينة المعلم: هذه خيارات الاشتراك كما يراها الطالب. الشراء متاح لحسابات الطلاب فقط."]),
          ]),
        );
      }
      // Two sections: the big subscriptions (term, half year, full year, the owner's packages), then chapter by chapter.
      var featured = el("div", { class: "sp-grid sp-grid-wide" });
      var byChapter = el("div", { class: "sp-grid" });
      function section(cls, title, note, grid) {
        if (!grid.children.length) return;
        body.appendChild(el("section", { class: "sp-sec " + cls }, [el("h3", {}, [title]), el("p", { class: "sp-sec-note" }, [note]), grid]));
      }
      chapters.forEach(function (c) {
        byChapter.appendChild(
          buildCard(
            {
              item_type: "chapter",
              chapter: c.chapter,
              title: c.name || c.title || "Chapter " + c.chapter,
              price: c.price,
              state: c.state,
              pay_info: c.pay_info || (science ? data.pay_info : data.pay_info_chapter),
              details: science ? SCI_CHAPTER_DETAILS : CHAPTER_DETAILS,
            },
            session,
            data.year_end,
            preview,
          ),
        );
      });
      if (data.term) {
        featured.appendChild(
          buildCard(
            {
              item_type: "term",
              term: data.term.term,
              title: data.term.name || "اشتراك ترم كامل",
              price: data.term.price,
              state: data.term.state,
              pay_info: data.term.pay_info || data.pay_info_term,
              details: TERM_DETAILS,
            },
            session,
            data.year_end,
            preview,
          ),
        );
      }
      if (science) {
        [["half", "مراجعة نصف السنة", SCI_HALF_DETAILS], ["year", "اشتراك السنة كاملة", SCI_YEAR_DETAILS]].forEach(function (x) {
          var p = data[x[0]];
          if (!p) return; // hidden or removed on the packages page
          featured.appendChild(
            buildCard(
              { item_type: x[0], title: p.name || x[1], price: p.price, state: p.state, pay_info: p.pay_info || data.pay_info, details: x[2] },
              session,
              data.year_end,
              preview,
            ),
          );
        });
      }
      packages.forEach(function (p) {
        (p.section === "chapters" ? byChapter : featured).appendChild(
          buildCard(
            {
              item_type: "package",
              package: p.id,
              title: p.name,
              price: p.price,
              state: p.state,
              pay_info: p.pay_info,
              details: packageDetails(p.lessons || [], titles || {}),
            },
            session,
            data.year_end,
            preview,
          ),
        );
      });
      section("sp-featured", "الباقات المميزة", "اشتراك واحد يفتح لك عدة دروس.", featured);
      section("sp-chapters", "اشتراك الفصول", "اشترك في الفصل الذي تحتاجه فقط.", byChapter);
      panel.appendChild(body);
    }

    function load() {
      var session = getSession();
      if (!session) {
        showSignedOut();
        return;
      }
      if (!grade) return; // page not under a recognised grade folder — nothing to show
      clear();
      head("جاري تحميل خيارات الاشتراك\u2026"); // same banner, so the lessons below don't jump when the answer arrives
      call({
        action: "get_subscription_options",
        student_id: session.student_id,
        session_token: session.session_token,
        grade: grade,
      }).then(
        function (data) {
          // An admin sees the options as a preview (no buy buttons). Code.gs says so with
          // viewer:"admin". A backend from before that field (Version 74 and older) answered
          // signed_in:false for every admin, which put a sign-in prompt in front of a signed-in
          // teacher, so with no viewer field the cached session's role decides instead.
          var preview = data.viewer === "admin" || (!("viewer" in data) && isAdminSession(session));
          // Otherwise signed_in:false means a stale/expired session (no error) — treat it as signed out.
          if (data.signed_in === false && !preview) showSignedOut();
          else if ((data.packages || []).some(function (p) { return p.lessons.some(function (l) { return !/\*$|#ch\d+$/.test(l); }); })) {
            // Only a package of chosen lessons needs the lesson names.
            fetch("/assets/lesson-titles.json")
              .then(function (r) { return r.ok ? r.json() : {}; })
              .catch(function () { return {}; })
              .then(function (titles) { showOptions(data, session, preview, titles); });
          } else showOptions(data, session, preview);
        },
        function (err) {
          showProblem(err.message);
        },
      );
    }

    // Signed in or out in another tab.
    window.addEventListener("storage", function (e) {
      if (e.key === SESSION_KEY) load();
    });

    load();
  }

  function mountAll() {
    var root = document.getElementById("subscriptions");
    if (root) mount(root);
  }

  window.SubscriptionPanel = { mount: mount };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll);
  else mountAll();
})();
