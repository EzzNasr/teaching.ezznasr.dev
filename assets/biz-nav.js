/* biz-nav.js: one sidebar for the money and content pages (Dec 2026).
   Teacher stats is the main page; revenue, pending payments, packages, lessons and the teacher's own
   revenue hang off it. The owner sees every link, a teacher only his own pages. Visibility only:
   staff-guard.js and Code.gs still check every page and every call. Drawn on DOMContentLoaded. */
(function () {
  "use strict";
  var LINKS = [
    { href: "teacher-stats.html", text: "Teacher stats", ar: "أرقام المدرسين", who: "admin" },
    { href: "teacher-stats.html#subjects", text: "Course stats", ar: "أرقام المواد", who: "admin", sub: true },
    { href: "revenue.html", text: "Revenue", ar: "الإيرادات", who: "admin" },
    { href: "my-revenue.html", text: "My revenue", ar: "إيراداتي", who: "teacher" },
    { href: "access.html?tab=requests", text: "Pending payments", ar: "طلبات الدفع", who: "both" },
    { href: "my-lessons.html", text: "Lessons & questions", ar: "الدروس والأسئلة", who: "both" },
    { href: "packages.html", text: "Packages", ar: "الباقات", who: "both" },
    { href: "grading.html", text: "Grading", ar: "التصحيح", who: "both" },
    { href: "my-team.html", text: "My team", ar: "فريقي", who: "teacher" },
    { href: "master.html", text: "Back to dashboard", ar: "رجوع للوحة", who: "both", back: true }
  ];
  function role() {
    try {
      var s = JSON.parse(localStorage.getItem("teaching_session") || "null") || {};
      if (s.is_admin || s.role === "admin") return "admin";
      return s.role === "teacher" ? "teacher" : "";
    } catch (e) { return ""; }
  }
  function draw() {
    var r = role();
    if (!r || document.getElementById("biz-nav")) return;
    var here = (location.pathname.split("/").pop() || "") + location.hash;
    var page = location.pathname.split("/").pop() || "";
    var css = document.getElementById("biz-nav-css") || document.createElement("style");
    css.id = "biz-nav-css";
    css.textContent =
      "#biz-nav{position:fixed;top:84px;inset-inline-start:12px;width:190px;z-index:20;padding:10px;border-radius:14px;" +
      "border:1px solid rgba(127,127,127,.25);background:var(--surface,var(--fu-card,rgba(20,30,50,.92)));font-size:14px}" +
      "#biz-nav h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;opacity:.7;margin:2px 6px 8px}" +
      "#biz-nav a{display:block;padding:7px 10px;border-radius:9px;color:inherit;text-decoration:none;font-weight:600}" +
      "#biz-nav a.sub{padding-inline-start:22px;font-weight:500;opacity:.85}" +
      "#biz-nav a.back{margin-top:8px;border-top:1px solid rgba(127,127,127,.25);border-radius:0;opacity:.75}" +
      "#biz-nav a:hover{background:rgba(127,127,127,.15)}" +
      "#biz-nav a[aria-current=page]{background:var(--accent,var(--fu-teal,#14b8a6));color:#fff}" +
      "#biz-nav small{display:block;font-weight:400;opacity:.7;font-size:12px}" +
      "@media(min-width:1100px){body.has-biz-nav main{margin-inline-start:220px}}" +
      "@media(max-width:1099px){#biz-nav{position:static;width:auto;margin:10px 12px;display:flex;flex-wrap:wrap;gap:4px}" +
      "#biz-nav h2{width:100%}#biz-nav a.sub{padding-inline-start:10px}#biz-nav a.back{margin-top:0;border-top:0}#biz-nav small{display:none}}";
    document.head.appendChild(css);
    var nav = document.createElement("nav");
    nav.id = "biz-nav"; nav.setAttribute("aria-label", "Business");
    var h = document.createElement("h2"); h.textContent = r === "admin" ? "Business" : "My work"; nav.appendChild(h);
    LINKS.forEach(function (l) {
      if (l.who !== "both" && l.who !== r) return;
      var a = document.createElement("a");
      a.href = l.href; a.textContent = l.text;
      if (l.sub) a.className = "sub"; if (l.back) a.className = "back";
      var s = document.createElement("small"); s.lang = "ar"; s.textContent = l.ar; a.appendChild(s);
      var file = l.href.split(/[?#]/)[0];
      var exact = LINKS.some(function (x) { return x.href === here; });
      if (l.href === here || (!exact && !l.sub && file === page)) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    var main = document.querySelector("main");
    if (!main) { nav.style.position = "static"; nav.style.width = "auto"; nav.style.margin = "10px 12px"; nav.style.display = "flex"; nav.style.flexWrap = "wrap"; nav.style.gap = "4px"; }
    (main && main.parentNode ? main.parentNode : document.body).insertBefore(nav, main || document.body.firstChild);
    document.body.classList.add("has-biz-nav");
    window.addEventListener("hashchange", function () { var n = document.getElementById("biz-nav"); if (n) { n.remove(); draw(); } });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw); else draw();
})();
