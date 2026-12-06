/* biz-nav.js: one sidebar for the money and content pages (Dec 2026).
   Teacher stats is the main page; revenue, pending payments, packages, lessons and grading hang off it.
   The owner sees every link, a teacher only his own pages. Visibility only: staff-guard.js and Code.gs
   still check every page and every call.
   One label per link, in the site language (localStorage "teaching-lang", Arabic by default, same key as
   i18n.js). The nav is translate="no" so i18n.js never translates it a second time.
   When the margin beside the page content is wide enough, a panel sits right next to the content (its top in line
   with the page title); otherwise a strip above the content, as wide as it. Re-placed on resize. */
(function () {
  "use strict";
  var LINKS = [
    { href: "teacher-stats.html", en: "Teacher stats", ar: "أرقام المدرسين", who: "admin" },
    { href: "teacher-stats.html#subjects", en: "Course stats", ar: "أرقام المواد", who: "admin", sub: true },
    { href: "revenue.html", en: "Revenue (whole site)", ar: "إيرادات الموقع كله", who: "admin" },
    { href: "my-revenue.html", en: "My revenue", ar: "إيراداتي", who: "both" },
    { href: "access.html?tab=requests", en: "Pending payments", ar: "طلبات الدفع", who: "both" },
    { href: "my-lessons.html", en: "Lessons and questions", ar: "الدروس والأسئلة", who: "both" },
    { href: "packages.html", en: "Packages", ar: "الباقات", who: "both" },
    { href: "grading.html", en: "Grading", ar: "التصحيح", who: "both" },
    { href: "my-team.html", en: "My team", ar: "فريقي", who: "teacher" },
    { href: "master.html", en: "Back to dashboard", ar: "رجوع للوحة", who: "both", back: true }
  ];
  var CSS =
    "#biz-nav{box-sizing:border-box;font-size:14px;line-height:1.3;z-index:20;" +
    "border:1px solid rgba(127,127,127,.22);border-radius:14px;background:var(--surface,var(--fu-card,rgba(16,26,46,.96)));" +
    "display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:8px;max-width:var(--bn-w,1100px);margin:12px auto}" +
    "#biz-nav .bn-h{flex:0 0 auto;font-size:12px;font-weight:700;letter-spacing:.04em;opacity:.6;padding:0 10px 0 6px}" +
    "#biz-nav a{display:block;box-sizing:border-box;padding:8px 12px;border-radius:10px;color:inherit;text-decoration:none;font-weight:600;white-space:nowrap}" +
    "#biz-nav a:hover{background:rgba(127,127,127,.14)}" +
    "#biz-nav a[aria-current=page]{background:var(--accent,var(--fu-teal,#14b8a6));color:#fff}" +
    "#biz-nav a.back{opacity:.75;font-weight:500}" +
    "#biz-nav.bn-side{position:fixed;width:216px;max-width:none;margin:0;" +
    "flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:2px;padding:12px;max-height:calc(100vh - 120px);overflow:auto}" +
    "#biz-nav.bn-side .bn-h{padding:2px 12px 8px}#biz-nav.bn-side a{text-align:start}" +
    "#biz-nav.bn-side a.sub{padding-inline-start:28px;font-weight:500;opacity:.85}" +
    "#biz-nav.bn-side a.back{margin-top:8px;padding-top:12px;border-top:1px solid rgba(127,127,127,.22);border-radius:0 0 10px 10px}";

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
    var L = lang(), page = location.pathname.split("/").pop() || "", here = page + location.search + location.hash;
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
    var main = document.querySelector("main");
    if (main && main.parentNode) main.parentNode.insertBefore(nav, main);
    else document.body.insertBefore(nav, document.body.firstChild);
    place(); setTimeout(place, 400);   // again once the page has drawn its content
  }
  var GAP = 28, W = 216;
  function place() {
    var nav = document.getElementById("biz-nav"), main = document.querySelector("main");
    if (!nav) return;
    var ref = main && (main.querySelector("h1") || main), rect = ref ? ref.getBoundingClientRect() : null;
    var rtl = nav.dir === "rtl" || getComputedStyle(document.documentElement).direction === "rtl";
    var room = rect ? (rtl ? window.innerWidth - rect.right : rect.left) : 0;
    if (rect && room >= W + GAP + 16) {
      nav.classList.add("bn-side");
      var head = document.querySelector("header"), hb = head ? head.getBoundingClientRect().bottom + window.scrollY : 0;
      nav.style.top = Math.max(16, hb + 24, rect.top + window.scrollY) + "px";   // in line with the page title, below the header
      if (rtl) { nav.style.right = Math.round(room - W - GAP) + "px"; nav.style.left = "auto"; }
      else { nav.style.left = Math.round(rect.left - W - GAP) + "px"; nav.style.right = "auto"; }
    } else {
      nav.classList.remove("bn-side"); nav.style.top = nav.style.left = nav.style.right = "";
      if (main) { var w = main.getBoundingClientRect().width; if (w > 300) nav.style.setProperty("--bn-w", Math.round(w) + "px"); }
    }
  }
  window.addEventListener("resize", place);
  window.addEventListener("hashchange", draw);
  window.addEventListener("storage", function (e) { if (e.key === "teaching-lang") draw(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw); else draw();
})();
