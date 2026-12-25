/* site-shell.js: ONE header + sidebar for every staff dashboard page (Dec 2026, replaces biz-nav.js and the per-page menus).
   Design: work/nav-mock (v3, approved 2026-12-14). Google Sans; light/dark and ع/EN in the same place on every page.

   - PAGES below is the ONLY list of dashboard pages for the menu: name (ar/en), section, icon and who may see it.
     `roles` must equal staff-guard.js PAGES (tests/test_site_shell.js checks it), so the menu never shows a page the
     guard refuses. Visibility only: staff-guard.js and Code.gs still check every page and every call.
   - The page's old header keeps its title and action buttons; its logo, old menu and old switches are hidden, but stay in
     the page so theme.js / i18n.js / the page's own scripts keep working. A header with nothing else left is hidden.
   - Wide (>= 820px): fixed header + sidebar. Phone: header + a bottom bar (Today, Students, Teaching, Money, Search).
   - Search (Ctrl+K or the search box): the pages this account may open. (Students come in step 3.) */
(function () {
  "use strict";
  if (window.__siteShell) return; window.__siteShell = true;

  var ALL_STAFF = ["admin", "teacher", "assistant", "sassistant"], WORK = ["admin", "teacher", "sassistant"];
  var OWNER_TEAM = ["admin", "assistant"]; OWNER_TEAM.noExpand = true;
  var SECTIONS = [
    { id: "students", en: "Students", ar: "الطلاب", c: "#2f6fed", ic: "grad" },
    { id: "teaching", en: "Teaching", ar: "التدريس", c: "#8b5cf6", ic: "book" },
    { id: "money", en: "Money", ar: "الفلوس", c: "#18a865", ic: "wallet" },
    { id: "team", en: "Team", ar: "الفريق", c: "#d9921f", ic: "team" }
  ];
  // p: the page (clean address); href if it differs; s: section ("" = top); roles: as staff-guard.js PAGES
  var PAGES = [
    { p: "staff", en: "Today", ar: "شغل النهارده", s: "", ic: "home", roles: ALL_STAFF, home: ["admin", "teacher", "assistant", "sassistant"] },
    { p: "master", en: "Results", ar: "النتايج", s: "students", ic: "chart", roles: WORK },
    { p: "followup", en: "Follow-up", ar: "المتابعة", s: "students", ic: "list", roles: ALL_STAFF },
    { p: "student-summary", en: "Student summary", ar: "ملخص الطالب", s: "students", ic: "user", roles: ALL_STAFF, noMenu: true },
    { p: "requirements", en: "Requirements", ar: "المطلوبات", s: "students", ic: "check", roles: OWNER_TEAM },
    { p: "attend-admin", href: "/attend/admin/", en: "Attendance", ar: "الحضور", s: "students", ic: "pin", roles: ["admin"], ext: true },
    { p: "wrong-questions", en: "Wrong questions", ar: "الأسئلة الغلط", s: "students", ic: "x", roles: ["admin"] },
    { p: "my-lessons", en: "Lessons and questions", ar: "الدروس والأسئلة", s: "teaching", ic: "book", roles: ["teacher", "admin"] },
    { p: "grading", en: "Grading", ar: "التصحيح", s: "teaching", ic: "pen", roles: ALL_STAFF, count: "grading" },
    { p: "centre", en: "Centre results", ar: "درجات السنتر", s: "teaching", ic: "pen", roles: ALL_STAFF },
    { p: "my-messages", en: "Marks on WhatsApp", ar: "رسايل الدرجات", s: "teaching", ic: "msg", roles: ["teacher", "admin"] },
    { p: "access-requests", href: "access?tab=requests", en: "Pending payments", ar: "طلبات الدفع", s: "money", ic: "card", roles: WORK, page: "access", count: "payments" },
    { p: "access", en: "Lesson access", ar: "الوصول للدروس", s: "money", ic: "key", roles: WORK },
    { p: "packages", en: "Packages", ar: "الباقات", s: "money", ic: "box", roles: ["teacher", "admin"] },
    { p: "my-revenue", en: "My revenue", ar: "إيراداتي", s: "money", ic: "wallet", roles: ["teacher", "admin"] },
    { p: "revenue", en: "Site revenue", ar: "إيرادات الموقع", s: "money", ic: "trend", roles: ["admin"] },
    { p: "teacher-stats", en: "Teacher stats", ar: "أرقام المدرسين", s: "money", ic: "chart", roles: ["admin"] },
    { p: "team", en: "Team", ar: "الفريق", s: "team", ic: "team", roles: ["admin"] },
    { p: "support", en: "Technical support", ar: "الدعم الفني", s: "team", ic: "key", roles: ["admin"] },
    { p: "my-team", en: "My team", ar: "فريقي", s: "team", ic: "team", roles: ["teacher"] }
  ];
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    list: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    check: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
    pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M19 19v2H6"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    msg: '<path d="M4 5h16v11H9l-5 4z"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-3 3 3 3"/>',
    box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    wallet: '<path d="M4 7h15a1 1 0 0 1 1 1v11H5a1 1 0 0 1-1-1z"/><path d="M4 7l11-3v3M16 13h2"/>',
    trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.3 0 4 1.5 4.6 4"/>',
    grad: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z"/>',
    out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'
  };
  // Icons and menus are built with DOM calls, never from HTML strings (the project's tests forbid that).
  var SVGNS = "http://www.w3.org/2000/svg";
  function icon(n) {
    if (!document.createElementNS) return document.createElement("span");
    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "hs-i"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
    var re = /<(\w+) ([^>]*?)\/>/g, m;
    while ((m = re.exec(ICONS[n] || ""))) {
      var e = document.createElementNS(SVGNS, m[1]);
      m[2].replace(/([\w-]+)="([^"]*)"/g, function (_, k, v) { e.setAttribute(k, v); return ""; });
      svg.appendChild(e);
    }
    return svg;
  }
  // el("a.cls", {href: x}, [child, "text", ...]): one element; strings become text nodes
  function el(spec, attrs, kids) {
    var parts = spec.split("."), n = document.createElement(parts[0]);
    if (parts.length > 1) n.className = parts.slice(1).join(" ");
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : String(attrs[k])); });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  var CSS = [
    "@import url('https://fonts.googleapis.com/css2?family=Google+Sans:wght@400..700&display=swap');",
    ":root{--sans:'Google Sans',system-ui,sans-serif;--arabic:'Google Sans','Cairo',system-ui,sans-serif;",
    "--hs-red:#e2574c;--hs-red-soft:#fdecea;--hs-amber:#d9921f;--hs-amber-soft:#fdf3e1}",
    "html[data-theme=dark]{--hs-red:#ff7a6e;--hs-red-soft:#3a1f22;--hs-amber:#f2b44f;--hs-amber-soft:#3a2d16}",
    "#hs-top,#hs-side,#hs-tabs,#hs-pal{font-family:'Google Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;box-sizing:border-box}",
    "#hs-top *,#hs-side *,#hs-tabs *,#hs-pal *{box-sizing:border-box}",
    ".hs-i{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}",
    "#hs-top{position:fixed;inset:0 0 auto 0;height:64px;z-index:1000;display:flex;align-items:center;gap:14px;padding:0 20px;",
    "background:color-mix(in srgb,var(--panel) 86%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid var(--line);color:var(--ink)}",
    "#hs-top a{color:inherit;text-decoration:none}",
    ".hs-brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px;min-width:236px;white-space:nowrap}",
    ".hs-logo{width:34px;height:34px;border-radius:10px;flex:none;background:url(/assets/brand/handasa-mark.svg) center/contain no-repeat}",
    ".hs-brand small{font-size:11px;font-weight:600;color:var(--ink-dim);border:1px solid var(--line-strong);border-radius:6px;padding:1px 6px}",
    ".hs-crumb{color:var(--ink-dim);font-size:14px;white-space:nowrap;display:flex;gap:8px;align-items:center}.hs-crumb .hs-cur{color:var(--ink);font-weight:600}",
    ".hs-sp{flex:1}",
    ".hs-search{display:flex;align-items:center;gap:10px;flex:0 1 340px;min-width:40px;height:40px;padding:0 12px;border-radius:12px;background:var(--panel-soft);",
    "border:1px solid var(--line);color:var(--ink-dim);font:inherit;font-size:14px;cursor:pointer;overflow:hidden;white-space:nowrap}",
    ".hs-search .hs-sl{overflow:hidden;text-overflow:ellipsis}",
    ".hs-search kbd{margin-inline-start:auto;font:600 11px 'Google Sans',sans-serif;color:var(--ink-dim);background:var(--panel);border:1px solid var(--line-strong);border-radius:6px;padding:2px 6px;direction:ltr}",
    ".hs-seg{display:flex;background:var(--panel-soft);border:1px solid var(--line);border-radius:11px;padding:3px;height:40px;flex:none}",
    ".hs-seg button{border:0;background:none;color:var(--ink-dim);font:600 13px 'Google Sans',sans-serif;padding:0 11px;border-radius:8px;cursor:pointer;display:flex;align-items:center}",
    ".hs-seg button[aria-pressed=true]{background:var(--panel);color:var(--ink);box-shadow:0 1px 3px rgba(15,29,51,.14)}",
    ".hs-me{display:flex;align-items:center;gap:10px;white-space:nowrap;flex:none}",
    ".hs-av{width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#ffb36b,#ff6f91);color:#fff;display:grid;place-items:center;font-weight:700;font-size:14px}",
    ".hs-me .hs-who{line-height:1.15;font-size:13.5px;font-weight:600}.hs-me small{display:block;color:var(--ink-dim);font-weight:500;font-size:12px}",
    "#hs-side{position:fixed;top:64px;bottom:0;inset-inline-start:0;width:264px;padding:14px 12px 20px;overflow-y:auto;z-index:999;",
    "border-inline-end:1px solid var(--line);background:var(--panel);color:var(--ink)}",
    "#hs-side a{position:relative;display:flex;align-items:center;gap:12px;min-height:40px;padding:8px 12px;border-radius:10px;color:var(--ink-dim);font-weight:500;font-size:14.5px;text-decoration:none}",
    "#hs-side a:hover{background:var(--panel-soft);color:var(--ink)}",
    "#hs-side a[aria-current=page]{background:var(--accent-soft);color:var(--accent-strong);font-weight:700}",
    "#hs-side a[aria-current=page]::before{content:'';position:absolute;inset-inline-start:-7px;top:9px;bottom:9px;width:3px;border-radius:3px;background:var(--accent)}",
    ".hs-sec{background:var(--panel-soft);border:1px solid var(--line);border-radius:14px;padding:6px;margin-top:12px}",
    ".hs-sec a:hover{background:var(--panel)!important}",
    ".hs-g{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:var(--ink-dim);padding:8px 10px 6px}",
    ".hs-g::before{content:'';width:8px;height:8px;border-radius:3px;background:var(--gc)}",
    ".hs-pill{margin-inline-start:auto;min-width:22px;height:20px;padding:0 7px;border-radius:99px;font-size:11.5px;font-weight:700;display:grid;place-items:center;background:var(--hs-red-soft);color:var(--hs-red)}",
    ".hs-foot{margin-top:14px;border-top:1px solid var(--line);padding-top:10px}",
    "#hs-tabs{display:none}",
    "#hs-pal{display:none;position:fixed;inset:0;z-index:1100;background:rgba(10,20,36,.38);backdrop-filter:blur(3px);justify-content:center;align-items:flex-start;padding-top:110px}",
    "#hs-pal.on{display:flex}",
    ".hs-box{width:min(640px,92vw);background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:18px;box-shadow:0 24px 60px rgba(15,29,51,.25);overflow:hidden}",
    ".hs-in{display:flex;align-items:center;gap:12px;padding:0 18px;height:60px;border-bottom:1px solid var(--line)}",
    ".hs-in input{flex:1;border:0;outline:0;background:none;color:var(--ink);font:500 17px 'Google Sans',sans-serif}",
    ".hs-res{max-height:52vh;overflow-y:auto;padding:6px 0}",
    ".hs-res a{display:flex;align-items:center;gap:12px;padding:10px 18px;font-size:14.5px;color:var(--ink);text-decoration:none}",
    ".hs-res a.on{background:var(--accent-soft)}.hs-res small{margin-inline-start:auto;color:var(--ink-dim);font-size:12.5px}",
    ".hs-ft{display:flex;gap:16px;padding:10px 18px;border-top:1px solid var(--line);font-size:12px;color:var(--ink-dim);background:var(--panel-soft)}",
    /* the page under the shell */
    "body.hs-on{padding-top:64px!important;padding-left:264px!important}body.hs-on.hs-rtl{padding-left:0!important;padding-right:264px!important}",
    "body.hs-on .d-bar,body.hs-on header:has(>.titlebar){display:none!important}",
    "body.hs-on .brand-home,body.hs-on #theme-toggle,body.hs-on #themeToggle,body.hs-on #lang-toggle,body.hs-on [data-home],body.hs-on .rq-ibtn[href=staff],body.hs-on .rq-ibtn[href=followup]{display:none!important}",
    "body.hs-on .fu-top,body.hs-on .rq-top{position:static!important;top:auto!important}",
    "body.hs-on #biz-nav{display:none!important}",
    /* one font everywhere (code stays monospace) */
    "body.hs-on,body.hs-on *:not(code):not(pre):not(kbd):not(samp):not(svg):not(svg *){font-family:'Google Sans','Cairo',system-ui,sans-serif}",
    /* the account button (auth.js) sits in the header's end corner instead of floating over it */
    "body.hs-on #auth-engine-widget{position:fixed!important;top:12px!important;bottom:auto!important;z-index:1001!important;margin:0!important;transform:none!important;opacity:1!important;right:20px!important;left:auto!important}",
    "body.hs-on.hs-rtl #auth-engine-widget{left:20px!important;right:auto!important}",
    "body.hs-on #auth-engine-widget .aew-dash{display:none!important}",
    "body.hs-on.hs-aw #hs-top .hs-me{display:none}body.hs-on.hs-aw #hs-top{padding-inline-end:190px}",
    "@media(max-width:1320px){.hs-me .hs-who{display:none}}",
    "@media(max-width:1180px){.hs-crumb,.hs-search kbd{display:none}}",
    "@media(max-width:1000px){.hs-search .hs-sl{display:none}.hs-search{flex:0 0 40px;justify-content:center;padding:0}.hs-brand{min-width:0}",
    "#hs-side{width:232px}body.hs-on{padding-left:232px!important}body.hs-on.hs-rtl{padding-left:0!important;padding-right:232px!important}}",
    "@media(max-width:819px){.hs-brand span:not(.hs-logo){display:none}body.hs-on.hs-aw #hs-top{padding-inline-end:120px}body.hs-on #auth-engine-widget .aew-name{display:none!important}#hs-side,.hs-search,.hs-brand small,.hs-me{display:none}#hs-top{padding:0 12px;gap:8px}.hs-seg button{padding:0 9px}",
    "body.hs-on,body.hs-on.hs-rtl{padding-left:0!important;padding-right:0!important;padding-bottom:84px!important}",
    "#hs-tabs{display:flex;position:fixed;inset:auto 0 0 0;z-index:1000;background:color-mix(in srgb,var(--panel) 92%,transparent);backdrop-filter:blur(14px);border-top:1px solid var(--line);padding:6px 4px 10px}",
    "#hs-tabs a,#hs-tabs button{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;font:600 11.5px 'Google Sans',sans-serif;color:var(--ink-dim);text-decoration:none;background:none;border:0;padding-top:4px;cursor:pointer}",
    "#hs-tabs [aria-current=page]{color:var(--accent)}#hs-tabs .hs-i{width:22px;height:22px}}",
    "@media print{#hs-top,#hs-side,#hs-tabs,#hs-pal{display:none!important}body.hs-on{padding:0!important}}"
  ].join("");

  // ---------- who, where, which language ----------
  function session() { try { return JSON.parse(localStorage.getItem("teaching_session") || "null") || null; } catch (e) { return null; } }
  function roleOf(s) {
    var G = window.StaffGuard;
    if (G && G.STATE && G.STATE.role) return G.STATE.role;
    if (G && G.roleOf) return G.roleOf(s);
    if (!s) return "";
    if (s.is_admin || s.role === "admin") return "admin";
    if (s.role === "teacher") return "teacher";
    if (s.role === "assistant") return s.principal_name ? "sassistant" : "assistant";
    return "";
  }
  function expand(list) {
    if (list.noExpand) return list.slice();
    var out = list.slice();
    if (out.indexOf("assistant") !== -1) ["sassistant", "teacher"].forEach(function (r) { if (out.indexOf(r) === -1) out.push(r); });
    return out;
  }
  function may(p, role) { return !!role && expand(p.roles).indexOf(role) !== -1; }
  function lang() { try { return localStorage.getItem("teaching-lang") === "en" ? "en" : "ar"; } catch (e) { return "ar"; } }
  function T(o) { return lang() === "en" ? o.en : o.ar; }
  function hrefOf(p) { return p.href || p.p; }
  function here() {
    var m = /([^\/]+?)(?:\.html)?\/?$/.exec(location.pathname || ""), name = m ? m[1] : "";
    if (/\/attend\/admin\/?$/.test(location.pathname)) name = "attend-admin";
    if (name === "access" && /tab=requests/.test(location.search)) name = "access-requests";
    return name;
  }
  // Counts for the badges: written by the Today page (dashboard/staff.html), kept for 30 minutes.
  function counts() { try { var c = JSON.parse(sessionStorage.getItem("hs-counts") || "null"); return c && Date.now() - c.at < 1800000 ? c : null; } catch (e) { return null; } }
  function homeFor(role) { var h = PAGES.filter(function (p) { return p.home && p.home.indexOf(role) !== -1; })[0]; return h || PAGES[0]; }

  // ---------- theme + language: drive the page's own switches so every existing script stays in step ----------
  function theme() { return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"; }
  function setTheme(t) {
    if (theme() === t) return paint();
    var old = document.getElementById("theme-toggle") || document.getElementById("themeToggle");
    if (old) old.click();
    if (theme() !== t) document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("teaching-theme", t); localStorage.setItem("master-dashboard-theme", t); } catch (e) {}
    paint();
  }
  function setLang(l) {
    if (window.I18n && I18n.set) I18n.set(l);
    else { try { localStorage.setItem("teaching-lang", l); } catch (e) {} location.reload(); return; }
    draw();
  }

  // ---------- drawing ----------
  var role = "";
  function draw() {
    role = roleOf(session());
    if (!role) return;   // not signed in yet (the page shows its own sign-in); drawn again once it is
    if (!document.getElementById("hs-css")) { var st = document.createElement("style"); st.id = "hs-css"; st.textContent = CSS; document.head.appendChild(st); }
    ["hs-top", "hs-side", "hs-tabs"].forEach(function (id) { var n = document.getElementById(id); if (n) n.remove(); });
    var L = lang(), cur = here(), mine = PAGES.filter(function (p) { return may(p, role); });
    var curP = PAGES.filter(function (p) { return p.p === cur; })[0], home = homeFor(role);
    var sec = curP && SECTIONS.filter(function (s) { return s.id === curP.s; })[0];
    var s = session() || {}, name = s.name || s.display_name || "", ROLE = { admin: ["Owner", "المالك"], teacher: ["Teacher", "مدرس"], assistant: ["Assistant", "مساعد"], sassistant: ["Assistant", "مساعد"] }[role] || ["", ""];
    var roleTxt = L === "en" ? ROLE[0] : ROLE[1];

    var dir = L === "en" ? "ltr" : "rtl", own = { translate: "no", "data-i18n-skip": true, dir: dir, lang: L };
    function shellNode(tag, id, extra) { var o = { id: id }; Object.keys(own).forEach(function (k) { o[k] = own[k]; }); Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return el(tag, o); }
    var top = shellNode("header", "hs-top");
    [
      el("a.hs-brand", { href: "/" }, [el("span.hs-logo", { "aria-hidden": "true" }), el("span", {}, [L === "en" ? "Handasa" : "هندسة"]), el("small", {}, [roleTxt])]),
      el("div.hs-crumb", {}, sec ? [el("span", {}, [T(sec)]), el("span", {}, ["/"]), el("span.hs-cur", {}, [curP ? T(curP) : ""])] : [el("span.hs-cur", {}, [curP ? T(curP) : document.title.split(" — ")[0]])]),
      el("div.hs-sp"),
      el("button.hs-search", { type: "button", "data-hs": "search" }, [icon("search"), el("span.hs-sl", {}, [L === "en" ? "Search pages…" : "دوّر على صفحة…"]), el("kbd", {}, ["Ctrl K"])]),
      el("div.hs-seg", { role: "group", "aria-label": "Language" }, [
        el("button", { type: "button", "data-hs": "ar", "aria-pressed": String(L !== "en") }, ["ع"]),
        el("button", { type: "button", "data-hs": "en", "aria-pressed": String(L === "en") }, ["EN"])]),
      el("div.hs-seg", { role: "group", "aria-label": "Theme" }, [
        el("button", { type: "button", "data-hs": "light", "aria-label": "Light" }, [icon("sun")]),
        el("button", { type: "button", "data-hs": "dark", "aria-label": "Dark" }, [icon("moon")])]),
      el("div.hs-me", {}, [el("div.hs-av", {}, [(name || roleTxt || "?").trim().charAt(0)]), el("div.hs-who", {}, [name, el("small", {}, [roleTxt])])])
    ].forEach(function (n) { top.appendChild(n); });

    var side = shellNode("nav", "hs-side", { "aria-label": L === "en" ? "Dashboard" : "لوحة التحكم" });
    var C = counts(), total = 0;
    function pill(nm) { var v = C && p_(C[nm]); if (!v) return null; total += v; return el("span", { "class": "hs-pill" }, [String(v)]); }
    function p_(x) { return typeof x === "number" && x > 0 ? x : 0; }
    function link(p, label, ic, on, badge) { return el("a", { href: hrefOf(p), "aria-current": on ? "page" : null }, [icon(ic || p.ic), el("span", {}, [label || T(p)]), badge === undefined ? (p.count ? pill(p.count) : null) : badge]); }
    var homeLink = link(home, null, null, home.p === cur, null);
    side.appendChild(homeLink);
    SECTIONS.forEach(function (sc) {
      var list = mine.filter(function (p) { return p.s === sc.id && !p.noMenu; });
      if (!list.length) return;
      var box = el("div.hs-sec", { style: "--gc:" + sc.c }, [el("div.hs-g", {}, [T(sc)])]);
      list.forEach(function (p) { box.appendChild(link(p, null, null, p.p === cur)); });
      side.appendChild(box);
    });
    if (total) homeLink.appendChild(el("span", { "class": "hs-pill" }, [String(total)]));
    side.appendChild(el("div.hs-foot", {}, [el("a", { href: "/" }, [icon("out"), el("span", {}, [L === "en" ? "Open the site" : "افتح الموقع"])])]));

    var tabs = shellNode("nav", "hs-tabs");
    tabs.appendChild(link(home, L === "en" ? "Today" : "النهارده", "home", home.p === cur));
    SECTIONS.slice(0, 3).forEach(function (sc) {
      var first = mine.filter(function (p) { return p.s === sc.id && !p.noMenu; })[0];
      if (first) tabs.appendChild(link(first, T(sc), sc.ic, !!curP && curP.s === sc.id));
    });
    tabs.appendChild(el("button", { type: "button", "data-hs": "search" }, [icon("search"), el("span", {}, [L === "en" ? "Search" : "بحث"])]));

    document.body.insertBefore(side, document.body.firstChild);
    document.body.insertBefore(top, document.body.firstChild);
    document.body.appendChild(tabs);
    document.body.classList.add("hs-on");
    document.body.classList.toggle("hs-rtl", L !== "en");
    document.body.classList.toggle("hs-aw", !!document.getElementById("auth-engine-widget"));
    paint();
  }
  function paint() {
    var t = theme();
    document.querySelectorAll('#hs-top [data-hs=light],#hs-top [data-hs=dark]').forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-hs") === t)); });
  }

  // ---------- search (pages for now) ----------
  var sel = 0;
  function openPal() {
    var pal = document.getElementById("hs-pal");
    if (!pal) {
      pal = el("div", { id: "hs-pal", translate: "no", "data-i18n-skip": true }, [
        el("div.hs-box", { role: "dialog", "aria-modal": "true" }, [
          el("div.hs-in", {}, [icon("search"), el("input", { type: "search", autocomplete: "off" })]), el("div.hs-res"), el("div.hs-ft")])]);
      document.body.appendChild(pal);
      pal.addEventListener("click", function (e) { if (e.target === pal) closePal(); });
      var inp = pal.querySelector("input");
      inp.addEventListener("input", function () { sel = 0; results(); });
      inp.addEventListener("keydown", function (e) {
        var as = pal.querySelectorAll(".hs-res a");
        if (e.key === "ArrowDown") { sel = Math.min(as.length - 1, sel + 1); results(true); e.preventDefault(); }
        else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); results(true); e.preventDefault(); }
        else if (e.key === "Enter" && as[sel]) { location.href = as[sel].getAttribute("href"); }
        else if (e.key === "Escape") closePal();
      });
    }
    var L = lang();
    pal.dir = L === "en" ? "ltr" : "rtl";
    pal.querySelector("input").placeholder = L === "en" ? "Search pages…" : "دوّر على صفحة…";
    var ft = pal.querySelector(".hs-ft"); ft.textContent = "";
    (L === "en" ? ["↑↓ move", "Enter open", "Esc close"] : ["↑↓ تنقّل", "Enter افتح", "Esc اقفل"]).forEach(function (t) { ft.appendChild(el("span", {}, [t])); });
    pal.querySelector("input").value = ""; sel = 0; results();
    pal.classList.add("on"); pal.querySelector("input").focus();
  }
  function closePal() { var p = document.getElementById("hs-pal"); if (p) p.classList.remove("on"); }
  function results(keepScroll) {
    var pal = document.getElementById("hs-pal"); if (!pal) return;
    var q = pal.querySelector("input").value.trim().toLowerCase();
    var list = PAGES.filter(function (p) { return may(p, role) && (!q || (p.ar + " " + p.en).toLowerCase().indexOf(q) !== -1); });
    var res = pal.querySelector(".hs-res"); res.textContent = "";
    list.forEach(function (p, i) {
      var sc = SECTIONS.filter(function (x) { return x.id === p.s; })[0];
      res.appendChild(el("a", { href: hrefOf(p), "class": i === sel ? "on" : null }, [icon(p.ic), el("span", {}, [T(p)]), el("small", {}, [sc ? T(sc) : ""])]));
    });
    if (keepScroll) { var a = pal.querySelector(".hs-res a.on"); if (a) a.scrollIntoView({ block: "nearest" }); }
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-hs]"); if (!b) return;
    var v = b.getAttribute("data-hs");
    if (v === "search") openPal(); else if (v === "ar" || v === "en") setLang(v); else if (v === "light" || v === "dark") setTheme(v);
  });
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K") && role) { e.preventDefault(); openPal(); }
  });
  var MO = typeof MutationObserver === "function" ? MutationObserver : null;
  if (MO) new MO(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("storage", function (e) { if (e.key === "teaching-lang" || e.key === "teaching_session") draw(); });
  if (window.I18n && I18n.onChange) I18n.onChange(draw);
  if (MO) new MO(function () {
    if (role) document.body.classList.toggle("hs-aw", !!document.getElementById("auth-engine-widget"));
  }).observe(document.body || document.documentElement, { childList: true });
  function start() { draw(); if (!role) { var n = 0, iv = setInterval(function () { draw(); if (role || ++n > 120) clearInterval(iv); }, 1000); } }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

  window.SiteShell = { PAGES: PAGES, SECTIONS: SECTIONS, redraw: draw, expand: expand };
})();
