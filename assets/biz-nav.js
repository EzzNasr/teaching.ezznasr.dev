/* biz-nav.js: one sidebar for the money and content pages (Dec 2026).
   Teacher stats is the main page; revenue, pending payments, packages, lessons and grading hang off it.
   The owner sees every link, a teacher only his own pages. Visibility only: staff-guard.js and Code.gs
   still check every page and every call.
   One label per link, in the site language (localStorage "teaching-lang", Arabic by default, same key as
   i18n.js). The nav is translate="no" so i18n.js never translates it a second time.
   From 900px wide: an app sidebar docked to the inline-start edge (left in English, right in Arabic), from under
   the site header to the bottom of the window; the page body is padded by its width so nothing overlaps, and the
   header keeps its full width. Narrower: one scrollable row under the header. Re-placed on resize. */
(function () {
  "use strict";
  var LINKS = [
    { href: "teacher-stats.html", en: "Teacher stats", ar: "أرقام المدرسين", who: "admin" },
    { href: "teacher-stats.html#subjects", en: "Course stats", ar: "أرقام المواد", who: "admin", sub: true },
    { href: "revenue.html", en: "Revenue (whole site)", ar: "إيرادات الموقع كله", who: "admin" },
    { href: "my-revenue.html", en: "My revenue", ar: "إيراداتي", who: "both" },
    { href: "my-messages.html", en: "Marks on WhatsApp", ar: "رسايل الدرجات", who: "both" },
    { href: "access.html?tab=requests", en: "Pending payments", ar: "طلبات الدفع", who: "both" },
    { href: "my-lessons.html", en: "Lessons and questions", ar: "الدروس والأسئلة", who: "both" },
    { href: "packages.html", en: "Packages", ar: "الباقات", who: "both" },
    { href: "grading.html", en: "Grading", ar: "التصحيح", who: "both" },
    { href: "my-team.html", en: "My team", ar: "فريقي", who: "teacher" },
    { href: "master.html", en: "Back to dashboard", ar: "رجوع للوحة", who: "both", back: true }
  ];
  var W = 240, NARROW = 900;
  var HEAD = "header, .d-bar, [role=banner]";
  var CSS =
    "#biz-nav{box-sizing:border-box;font-size:14px;line-height:1.3;z-index:19;" +
    "background:var(--surface,var(--panel,var(--fu-card,rgba(16,26,46,.98))));color:inherit;display:flex}" +
    "#biz-nav .bn-h{flex:0 0 auto;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.6}" +
    "#biz-nav a{display:block;box-sizing:border-box;padding:9px 12px;border-radius:9px;color:inherit;text-decoration:none;font-weight:600;white-space:nowrap}" +
    "#biz-nav a:hover{background:rgba(127,127,127,.14)}" +
    "#biz-nav a[aria-current=page]{background:var(--accent,var(--fu-teal,#14b8a6));color:#fff}" +
    "#biz-nav a.back{opacity:.75;font-weight:500}" +
    /* docked: fixed to the inline-start edge, from under the site header to the bottom of the window */
    "#biz-nav.bn-side{position:fixed;top:var(--bn-top,0);bottom:0;width:" + W + "px;flex-direction:column;gap:2px;" +
    "padding:18px 12px;overflow-y:auto;border:0}" +
    "#biz-nav.bn-side.bn-ltr{left:0;border-right:1px solid rgba(127,127,127,.22)}" +
    "#biz-nav.bn-side.bn-rtl{right:0;border-left:1px solid rgba(127,127,127,.22)}" +
    "#biz-nav.bn-side .bn-h{padding:0 12px 10px}#biz-nav.bn-side a{text-align:start;white-space:normal}" +
    "#biz-nav.bn-side a.sub{padding-inline-start:28px;font-weight:500;opacity:.85}" +
    "#biz-nav.bn-side a.back{margin-top:auto;border-top:1px solid rgba(127,127,127,.22);border-radius:0;padding-top:14px}" +
    "body.bn-pad-ltr{padding-left:" + W + "px}body.bn-pad-rtl{padding-right:" + W + "px}" +
    "body.bn-pad-ltr>.bn-head{margin-left:-" + W + "px}body.bn-pad-rtl>.bn-head{margin-right:-" + W + "px}" +
    /* narrow: one scrollable row above the content, full width, border below */
    "#biz-nav.bn-strip{align-items:center;gap:4px;padding:8px 12px;overflow-x:auto;scrollbar-width:thin;" +
    "border-bottom:1px solid rgba(127,127,127,.22)}" +
    "#biz-nav.bn-strip .bn-h{padding:0 8px 0 4px}#biz-nav.bn-strip a{flex:0 0 auto;padding:7px 11px}";

  function role() {
    try {
      var s = JSON.parse(localStorage.getItem("teaching_session") || "null") || {};
      if (s.is_admin || s.role === "admin") return "admin";
      return s.role === "teacher" ? "teacher" : "";
    } catch (e) { return ""; }
  }
  function lang() { try { return localStorage.getItem("teaching-lang") === "en" ? "en" : "ar"; } catch (e) { return "ar"; } }

  function draw() {
    var r = role();
    if (!r) return;
    var old = document.getElementById("biz-nav"); if (old) old.remove();
    if (!document.getElementById("biz-nav-css")) {
      var css = document.createElement("style"); css.id = "biz-nav-css"; css.textContent = CSS; document.head.appendChild(css);
    }
    var L = lang(), page = location.pathname.split("/").pop() || "";
    if (page && !/\./.test(page)) page += ".html";   // the clean address "revenue" is "revenue.html"
    var here =page + location.search + location.hash;
    var nav = document.createElement("nav");
    nav.id = "biz-nav"; nav.setAttribute("translate", "no"); nav.setAttribute("data-i18n-skip", "");
    nav.setAttribute("aria-label", L === "ar" ? "الإدارة" : "Business");
    nav.dir = L === "ar" ? "rtl" : "ltr"; nav.lang = L;
    var h = document.createElement("span"); h.className = "bn-h";
    h.textContent = r === "admin" ? (L === "ar" ? "الإدارة والفلوس" : "Business") : (L === "ar" ? "شغلي" : "My work");
    nav.appendChild(h);
    var shown = LINKS.filter(function (l) { return l.who === "both" || l.who === r; });
    var exact = shown.some(function (l) { return l.href === here; });
    shown.forEach(function (l) {
      var a = document.createElement("a");
      a.href = l.href; a.textContent = L === "ar" ? l.ar : l.en;
      if (l.sub) a.className = "sub"; if (l.back) a.className = "back";
      if (l.href === here || (!exact && !l.sub && l.href.split(/[?#]/)[0] === page)) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    var head = document.querySelector(HEAD);
    if (head && head.parentNode === document.body) document.body.insertBefore(nav, head.nextSibling);
    else document.body.insertBefore(nav, document.body.firstChild);
    place(); setTimeout(place, 400);   // again once the page has drawn its content
  }
  function place() {
    var nav = document.getElementById("biz-nav"), b = document.body;
    if (!nav) return;
    var rtl = nav.dir === "rtl", head = document.querySelector(HEAD);
    b.classList.remove("bn-pad-ltr", "bn-pad-rtl");
    nav.classList.remove("bn-side", "bn-strip", "bn-ltr", "bn-rtl");
    if (head && head.parentNode === b) head.classList.add("bn-head");
    if (window.innerWidth >= NARROW) {
      nav.classList.add("bn-side", rtl ? "bn-rtl" : "bn-ltr");
      b.classList.add(rtl ? "bn-pad-rtl" : "bn-pad-ltr");
      top();
    } else nav.classList.add("bn-strip");
  }
  function top() {   // dock just under the header; follows it if the header scrolls away
    var nav = document.getElementById("biz-nav"), head = document.querySelector(HEAD);
    if (!nav || !nav.classList.contains("bn-side")) return;
    nav.style.setProperty("--bn-top", Math.max(0, head ? Math.round(head.getBoundingClientRect().bottom) : 0) + "px");
  }
  window.addEventListener("scroll", top, { passive: true });
  window.addEventListener("resize", place);
  window.addEventListener("hashchange", draw);
  window.addEventListener("storage", function (e) { if (e.key === "teaching-lang") draw(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw); else draw();
})();
