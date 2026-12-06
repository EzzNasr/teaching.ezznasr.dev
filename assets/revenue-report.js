/* revenue-report.js: the owner's revenue reports (Dec 2026). Builds a print-ready page (open it, Ctrl+P, Save as PDF)
   and a CSV from the data of admin_revenue_by_teacher. Pure functions: no network, no storage.

   Money rules (the same as the server): only approved website payments count. A sale's platform fee is the owner's
   cut of a TEACHER's sale (percent, or a fixed amount per sale); the owner's own subjects carry no fee.
   A sale without a recorded price shows 0.00 and is counted in "no price" so it is never silently dropped.

   RevenueReport.siteHtml / siteCsv(data, ctx)                     the whole site: summary, by teacher, by course, every purchase
   RevenueReport.teacherHtml / teacherCsv(data, ctx, bucketIds)    purchases of the chosen teacher buckets, with fee and net
   ctx = { lang: "ar"|"en", today: "yyyy-mm-dd", nameOf(purchase), courseName(courseKey) }                              */
(function (root) {
  "use strict";

  var TXT = {
    en: {
      siteTitle: "Whole-site revenue report", teacherTitle: "Teacher revenue report", asOf: "As of {0}", generated: "Generated {0}",
      currency: "Amounts in Egyptian pounds (EGP). Only approved website payments are counted.",
      feeNone: "No platform fee is set.", feePercent: "Platform fee: {0}% of every sale of a teacher.", feeFixed: "Platform fee: {0} EGP per sale of a teacher (never more than the sale).",
      feeOwner: "Your own subjects carry no fee.",
      sTotal: "Total sales", sTeachers: "Teachers' share", sFees: "Platform fees", sOwn: "Your own sales", sYours: "Your total (own + fees)", sCount: "Purchases",
      sGross: "Sales", sFee: "Platform fee", sNet: "Teacher's share",
      byWho: "Revenue by teacher", byCourse: "By course", allPurchases: "All purchases", purchases: "Purchases",
      who: "Earned by", subjects: "Subjects", count: "Purchases", gross: "Sales", fee: "Platform fee", net: "Net", netTeacher: "Teacher's net",
      course: "Course", date: "Date", student: "Student", item: "Item", type: "Type", amount: "Amount", method: "Payment method", website: "Website",
      total: "Total", owner: "You (owner)", ownerNote: "no fee", shared: "Shared subject", sharedNote: "two or more teachers teach it, so it cannot be split",
      lesson: "Lesson", chapter: "Chapter", term: "Term", year: "Year", package: "Package", other: "Other",
      pending: "{0} payment request(s) worth {1} EGP are waiting for approval and are not included.",
      unpriced: "{0} approved sale(s) have no recorded price: they are counted as purchases but shown as 0.00.",
      none: "No approved purchases yet.", save: "To save as PDF: print this page (Ctrl+P) and choose Save as PDF.", noName: "(no name)",
      subjectsOf: "Subjects: {0}", csvAmount: "Amount (EGP)", csvFee: "Platform fee (EGP)", csvNet: "Net (EGP)", totalFor: "TOTAL, {0}", totalAll: "TOTAL"
    },
    ar: {
      siteTitle: "تقرير إيرادات الموقع كله", teacherTitle: "تقرير إيرادات المدرّس", asOf: "حتى يوم {0}", generated: "اتعمل {0}",
      currency: "المبالغ بالجنيه المصري. المحسوب: المدفوعات اللي اتقبلت على الموقع بس.",
      feeNone: "مفيش نسبة للمنصة متحددة.", feePercent: "نسبة المنصة: {0}% من كل بيعة للمدرّس.", feeFixed: "نسبة المنصة: {0} جنيه على كل بيعة للمدرّس (ومش أكتر من سعر البيعة).",
      feeOwner: "موادك إنت مفيهاش نسبة.",
      sTotal: "إجمالي المبيعات", sTeachers: "نصيب المدرّسين", sFees: "نسبة المنصة", sOwn: "مبيعات موادك", sYours: "إجماليك (موادك + النسبة)", sCount: "عمليات الشراء",
      sGross: "المبيعات", sFee: "نسبة المنصة", sNet: "نصيب المدرّس",
      byWho: "الإيراد لكل مدرّس", byCourse: "حسب الكورس", allPurchases: "كل المشتريات", purchases: "المشتريات",
      who: "لمين", subjects: "المواد", count: "عمليات الشراء", gross: "المبيعات", fee: "نسبة المنصة", net: "الصافي", netTeacher: "صافي المدرّس",
      course: "الكورس", date: "التاريخ", student: "الطالب", item: "اشترى", type: "النوع", amount: "المبلغ", method: "طريقة الدفع", website: "الموقع",
      total: "الإجمالي", owner: "إنت (صاحب الموقع)", ownerNote: "من غير نسبة", shared: "مادة مشتركة", sharedNote: "أكتر من مدرّس بيدرّسها فمش بتتقسم",
      lesson: "درس", chapter: "فصل", term: "ترم", year: "سنة", package: "باقة", other: "حاجة تانية",
      pending: "{0} طلب دفع بقيمة {1} جنيه مستني موافقة ومش محسوب.",
      unpriced: "{0} عملية شراء اتقبلت من غير سعر مسجّل: محسوبة كعملية شراء لكن بقيمة 0.00.",
      none: "لسه مفيش مشتريات اتقبلت.", save: "علشان تحفظه PDF: اطبع الصفحة (Ctrl+P) واختار «Save as PDF».", noName: "(من غير اسم)",
      subjectsOf: "المواد: {0}", csvAmount: "المبلغ (جنيه)", csvFee: "نسبة المنصة (جنيه)", csvNet: "الصافي (جنيه)", totalFor: "الإجمالي، {0}", totalAll: "الإجمالي"
    }
  };
  var SUBJ_AR = { programming: "برمجة", english: "إنجليزي", math: "رياضيات", science: "Science" };

  function tf(lang) {
    var D = TXT[lang === "en" ? "en" : "ar"];
    return function (k, v) { return String(D[k] == null ? k : D[k]).replace(/\{(\d+)\}/g, function (m, i) { return v && v[i] != null ? v[i] : m; }); };
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function m2(n) { return r2(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function raw2(n) { return r2(n).toFixed(2); }
  // CSV: UTF-8 with BOM (Excel), CRLF, quoted when needed, and a leading = + - @ is neutralised so a typed name can never be a formula.
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csv(rows) { return "﻿" + rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n"; }

  function subjectLabel(list, lang) { return (list || []).map(function (s) { return lang === "ar" && SUBJ_AR[s] ? SUBJ_AR[s] : s; }).join(lang === "ar" ? "، " : ", "); }
  function bucketName(b, t) { return b.kind === "owner" ? t("owner") : b.kind === "shared" ? t("shared") + ": " + subjectLabel(b.scope, t("lesson") === "Lesson" ? "en" : "ar") : (b.name || t("noName")); }
  function feeLine(fee, t) {
    if (!fee || !fee.value) return t("feeNone");
    return fee.mode === "fixed" ? t("feeFixed", [m2(fee.value)]) : t("feePercent", [String(fee.value)]);
  }
  function kindLabel(k, t) { return k === "lesson" || k === "chapter" || k === "term" || k === "year" || k === "package" ? t(k) : t("other"); }

  // Cross-check the data against itself. [] = every number ties out; otherwise a list of what does not.
  function check(data) {
    var bad = [], tot = { gross: 0, fee: 0, net: 0, count: 0 };
    (data.buckets || []).forEach(function (b) {
      var g = 0, f = 0, n = 0, cg = 0;
      (b.purchases || []).forEach(function (p) { g += p.amount || 0; f += p.fee || 0; n += p.net || 0; });
      (b.courses || []).forEach(function (c) { cg += c.gross || 0; });
      if (r2(g) !== r2(b.gross)) bad.push(b.name + ": purchases add up to " + r2(g) + ", total says " + r2(b.gross));
      if (r2(f) !== r2(b.fee)) bad.push(b.name + ": fees add up to " + r2(f) + ", total says " + r2(b.fee));
      if (r2(g - f) !== r2(b.net)) bad.push(b.name + ": net is not sales minus fee");
      if (r2(cg) !== r2(b.gross)) bad.push(b.name + ": courses add up to " + r2(cg) + ", total says " + r2(b.gross));
      if ((b.purchases || []).length !== b.count) bad.push(b.name + ": purchase count differs");
      tot.gross += b.gross; tot.fee += b.fee; tot.net += b.net; tot.count += b.count;
    });
    if (data.totals && (r2(tot.gross) !== r2(data.totals.gross) || r2(tot.fee) !== r2(data.totals.fee) || tot.count !== data.totals.count)) bad.push("site totals differ from the sum of the buckets");
    return bad;
  }

  var CSS = "@page{size:A4;margin:14mm}*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
    "body{font:12.5px/1.55 'Segoe UI',Tahoma,Arial,sans-serif;color:#15181d;margin:0;padding:22px;max-width:960px;margin:auto}" +
    "h1{font-size:21px;margin:0 0 3px}h2{font-size:14.5px;margin:20px 0 7px;padding-bottom:4px;border-bottom:2px solid #15181d}h3{font-size:13px;margin:14px 0 5px}" +
    ".meta{color:#555;font-size:11.5px;margin:0 0 3px}.rule{background:#f4f6f8;border:1px solid #dde1e6;border-radius:6px;padding:6px 10px;margin:8px 0;font-size:12px}" +
    ".tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}.tile{border:1px solid #c9ced4;border-radius:8px;padding:8px 10px;background:#fafbfc}" +
    ".tile span{display:block;font-size:11px;color:#555}.tile b{display:block;font-size:17px;margin-top:2px;font-variant-numeric:tabular-nums}" +
    "table{width:100%;border-collapse:collapse;margin:0 0 8px}thead{display:table-header-group}tr{page-break-inside:avoid}" +
    "th,td{border:1px solid #c9ced4;padding:4px 7px;text-align:start;vertical-align:top}th{background:#eef1f4;font-size:11.5px}" +
    "td.n,th.n{text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate}" +
    "tfoot td,tr.tot td{font-weight:700;background:#f4f6f8}.sub{color:#666;font-size:11px}.warn{color:#8a4b00;font-size:11.5px;margin:4px 0}" +
    ".sec{page-break-before:always}.sec:first-of-type{page-break-before:auto}.foot{color:#777;font-size:10.5px;margin-top:16px}" +
    ".noprint{background:#fff8d6;border:1px solid #d8c970;padding:6px 10px;border-radius:6px;margin:0 0 12px}@media print{body{padding:0}.noprint{display:none}}";

  function page(t, lang, title, body) {
    return "<!DOCTYPE html><html lang=\"" + lang + "\" dir=\"" + (lang === "ar" ? "rtl" : "ltr") + "\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>" + esc(title) + "</title><style>" + CSS + "</style></head><body><p class=\"noprint\">" + esc(t("save")) + "</p>" + body + "</body></html>";
  }
  function th(cells) { return "<tr>" + cells.map(function (c) { return "<th" + (c[1] ? " class=\"n\"" : "") + ">" + esc(c[0]) + "</th>"; }).join("") + "</tr>"; }
  function tr(cells) { return "<tr>" + cells.map(function (c) { return typeof c === "object" ? "<td class=\"n\">" + esc(c.n) + "</td>" : "<td>" + esc(c) + "</td>"; }).join("") + "</tr>"; }
  function tile(label, value) { return "<div class=\"tile\"><span>" + esc(label) + "</span><b>" + esc(value) + "</b></div>"; }
  function whoCell(b, t, lang) {
    var note = b.kind === "owner" ? t("ownerNote") : b.kind === "shared" ? t("sharedNote") : "";
    return bucketName(b, t) + (note ? " (" + note + ")" : "");
  }
  function courseTable(b, ctx, t) {
    if (!b.courses.length) return "";
    return "<table><thead>" + th([[t("course")], [t("count"), 1], [t("gross"), 1], [t("fee"), 1], [t("net"), 1]]) + "</thead><tbody>" +
      b.courses.map(function (c) { return tr([ctx.courseName(c.course), { n: c.count }, { n: m2(c.gross) }, { n: m2(c.fee) }, { n: m2(c.net) }]); }).join("") +
      "</tbody><tfoot>" + tr([t("total"), { n: b.count }, { n: m2(b.gross) }, { n: m2(b.fee) }, { n: m2(b.net) }]) + "</tfoot></table>";
  }
  function purchaseRows(list, ctx, t, withWho) {
    return list.map(function (x) {
      var p = x.p, b = x.b;
      return tr([p.date || "—", p.student || t("noName")].concat(withWho ? [whoCell(b, t)] : []).concat([ctx.nameOf(p), ctx.courseName(p.course), { n: p.amount == null ? "0.00" : m2(p.amount) }, { n: m2(p.fee) }, { n: m2(p.net) }]));
    }).join("");
  }
  function flat(buckets) {
    var out = [];
    buckets.forEach(function (b) { (b.purchases || []).forEach(function (p) { out.push({ p: p, b: b }); }); });
    out.sort(function (a, b) { return a.p.date < b.p.date ? 1 : a.p.date > b.p.date ? -1 : (a.b.name < b.b.name ? -1 : 1); });
    return out;
  }
  function sums(buckets) {
    var s = { gross: 0, fee: 0, net: 0, count: 0, unpriced: 0, pending: { count: 0, amount: 0 } };
    buckets.forEach(function (b) { s.gross += b.gross; s.fee += b.fee; s.net += b.net; s.count += b.count; s.unpriced += b.unpriced || 0; s.pending.count += b.pending ? b.pending.count : 0; s.pending.amount += b.pending ? b.pending.amount : 0; });
    s.gross = r2(s.gross); s.fee = r2(s.fee); s.net = r2(s.net); s.pending.amount = r2(s.pending.amount);
    return s;
  }
  function notes(s, t) {
    return (s.pending.count ? "<p class=\"warn\">" + esc(t("pending", [s.pending.count, m2(s.pending.amount)])) + "</p>" : "") +
      (s.unpriced ? "<p class=\"warn\">" + esc(t("unpriced", [s.unpriced])) + "</p>" : "");
  }
  function head(t, title, ctx, data) {
    return "<h1>" + esc(title) + "</h1><p class=\"meta\">" + esc(t("asOf", [ctx.today])) + " · " + esc(t("currency")) + "</p>" +
      "<div class=\"rule\">" + esc(feeLine(data.fee, t)) + " " + esc(t("feeOwner")) + "</div>";
  }
  function foot(data) { return "<p class=\"foot\">teaching.ezznasr.dev · " + esc(data.generated_at || "") + "</p>"; }

  /* ---------------------------------------------------------------- the whole site */
  function siteHtml(data, ctx) {
    var lang = ctx.lang === "en" ? "en" : "ar", t = tf(lang), B = data.buckets || [], s = sums(B);
    var owner = B.filter(function (b) { return b.kind === "owner"; })[0] || { gross: 0, net: 0 };
    var others = B.filter(function (b) { return b.kind !== "owner"; }), teachersNet = r2(others.reduce(function (n, b) { return n + b.net; }, 0));
    var body = head(t, t("siteTitle"), ctx, data) +
      "<div class=\"tiles\">" + tile(t("sTotal"), m2(s.gross)) + tile(t("sTeachers"), m2(teachersNet)) + tile(t("sFees"), m2(s.fee)) + tile(t("sOwn"), m2(owner.gross)) +
      tile(t("sYours"), m2(r2(owner.net + s.fee))) + tile(t("sCount"), String(s.count)) + "</div>" + notes(s, t) +
      "<h2>" + esc(t("byWho")) + "</h2><table><thead>" + th([[t("who")], [t("subjects")], [t("count"), 1], [t("gross"), 1], [t("fee"), 1], [t("net"), 1]]) + "</thead><tbody>" +
      B.map(function (b) { return tr([whoCell(b, t), subjectLabel(b.scope, lang), { n: b.count }, { n: m2(b.gross) }, { n: b.kind === "owner" ? "—" : m2(b.fee) }, { n: m2(b.net) }]); }).join("") +
      "</tbody><tfoot>" + tr([t("total"), "", { n: s.count }, { n: m2(s.gross) }, { n: m2(s.fee) }, { n: m2(s.net) }]) + "</tfoot></table>" +
      "<h2>" + esc(t("byCourse")) + "</h2>" +
      B.filter(function (b) { return b.courses.length; }).map(function (b) { return "<h3>" + esc(whoCell(b, t)) + "</h3>" + courseTable(b, ctx, t); }).join("") +
      "<h2>" + esc(t("allPurchases")) + "</h2>";
    var rows = flat(B);
    body += rows.length ? "<table><thead>" + th([[t("date")], [t("student")], [t("who")], [t("item")], [t("course")], [t("amount"), 1], [t("fee"), 1], [t("net"), 1]]) + "</thead><tbody>" +
      purchaseRows(rows, ctx, t, true) + "</tbody><tfoot>" + tr([t("total"), "", "", "", "", { n: m2(s.gross) }, { n: m2(s.fee) }, { n: m2(s.net) }]) + "</tfoot></table>" : "<p>" + esc(t("none")) + "</p>";
    return page(t, lang, t("siteTitle") + " — " + ctx.today, body + foot(data));
  }
  function csvHead(t) { return [t("date"), t("student"), t("who"), t("item"), t("type"), t("course"), t("csvAmount"), t("csvFee"), t("csvNet"), t("method")]; }
  function csvRows(list, ctx, t) {
    return list.map(function (x) {
      var p = x.p;
      return [p.date || "", p.student || "", bucketName(x.b, t), ctx.nameOf(p), kindLabel(p.kind, t), ctx.courseName(p.course), raw2(p.amount == null ? 0 : p.amount), raw2(p.fee), raw2(p.net), t("website")];
    });
  }
  function siteCsv(data, ctx) {
    var t = tf(ctx.lang), B = data.buckets || [], s = sums(B);
    return csv([csvHead(t)].concat(csvRows(flat(B), ctx, t), [["", "", "", t("totalAll"), "", "", raw2(s.gross), raw2(s.fee), raw2(s.net), ""]]));
  }

  /* ---------------------------------------------------------------- chosen teachers */
  function pick(data, ids) {
    var B = data.buckets || [];
    return B.filter(function (b) { return ids ? ids.indexOf(b.id) !== -1 : b.kind !== "owner"; });
  }
  function teacherHtml(data, ctx, ids) {
    var lang = ctx.lang === "en" ? "en" : "ar", t = tf(lang), B = pick(data, ids);
    var body = B.map(function (b, i) {
      var rows = flat([b]);
      return "<section class=\"sec\">" + head(t, t("teacherTitle") + ": " + whoCell(b, t), ctx, data) +
        "<p class=\"meta\">" + esc(t("subjectsOf", [subjectLabel(b.scope, lang)])) + (b.who && b.who.length ? " · " + esc(b.who.join(lang === "ar" ? "، " : ", ")) : "") + "</p>" +
        "<div class=\"tiles\">" + tile(t("sGross"), m2(b.gross)) + tile(t("sFee"), m2(b.fee)) + tile(t("sNet"), m2(b.net)) + tile(t("sCount"), String(b.count)) + "</div>" + notes(sums([b]), t) +
        "<h2>" + esc(t("byCourse")) + "</h2>" + (courseTable(b, ctx, t) || "<p>" + esc(t("none")) + "</p>") +
        "<h2>" + esc(t("purchases")) + "</h2>" +
        (rows.length ? "<table><thead>" + th([[t("date")], [t("student")], [t("item")], [t("course")], [t("amount"), 1], [t("fee"), 1], [t("net"), 1]]) + "</thead><tbody>" +
          purchaseRows(rows, ctx, t, false) + "</tbody><tfoot>" + tr([t("total"), "", "", "", { n: m2(b.gross) }, { n: m2(b.fee) }, { n: m2(b.net) }]) + "</tfoot></table>" : "<p>" + esc(t("none")) + "</p>") +
        (i === B.length - 1 ? foot(data) : "") + "</section>";
    }).join("");
    return page(t, lang, t("teacherTitle") + " — " + ctx.today, body || "<p>" + esc(t("none")) + "</p>");
  }
  function teacherCsv(data, ctx, ids) {
    var t = tf(ctx.lang), B = pick(data, ids), out = [csvHead(t)];
    B.forEach(function (b) {
      out = out.concat(csvRows(flat([b]), ctx, t), [["", "", bucketName(b, t), t("totalFor", [bucketName(b, t)]), "", "", raw2(b.gross), raw2(b.fee), raw2(b.net), ""]]);
    });
    return csv(out);
  }

  /* ---------------------------------------------------------------- browser helpers */
  // Opens the report in a new tab and starts printing (PDF). Returns false when the browser blocked the tab.
  function openPrint(html) {
    var w = window.open("", "_blank");
    if (!w) return false;
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (e) { /* the user can press Ctrl+P */ } }, 500);
    return true;
  }
  function download(name, type, text) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function fileSafe(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "teacher"; }

  var API = { siteHtml: siteHtml, siteCsv: siteCsv, teacherHtml: teacherHtml, teacherCsv: teacherCsv, check: check, openPrint: openPrint, download: download, fileSafe: fileSafe, feeLine: function (fee, lang) { return feeLine(fee, tf(lang)); }, csvCell: csvCell };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.RevenueReport = API;
})(typeof window !== "undefined" ? window : this);
