/* Student page: the two languages, building elements, times, duplicate rows and counting words. */
(function (Student) {
  "use strict";

  Student.x = x; Student.fmtPct = fmtPct; Student.scoreClass = scoreClass; Student.el = el;
  Student.isTruthyFlag = isTruthyFlag; Student.isExcluded = isExcluded; Student.fmtWhen = fmtWhen;
  Student.durationLabel = durationLabel; Student.dedupeQuiz = dedupeQuiz; Student.dedupeSubs = dedupeSubs;
  Student.newestFirst = newestFirst; Student.nQ = nQ; Student.makeR = makeR;

  var AR_ = function () { return window.PageLang.get() === "ar"; };
  // x("arabic", "english") -> text for the current language
  function x(a, e) { return AR_() ? a : e; }

  function fmtPct(score, total) {
    if (!total) return "\u2014";
    return Math.round((score / total) * 100) + "%";
  }

  function scoreClass(score, total) {
    if (!total) return "is-mid";
    var pct = score / total;
    if (pct >= 0.8) return "is-good";
    if (pct >= 0.5) return "is-mid";
    return "is-low";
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
      if (c === null || c === undefined || c === false) return;
      node.appendChild(
        typeof c === "object" && typeof c.nodeType === "number" ? c : document.createTextNode(String(c))
      );
    });
    return node;
  }

  function isTruthyFlag(v) {
    return v === true || String(v).toUpperCase() === "TRUE";
  }

  var EXCLUDED_LESSONS = ["introductory-session"];
  function isExcluded(lesson) { return EXCLUDED_LESSONS.indexOf(String(lesson || "")) !== -1; }

  // -- Time display ---------------------------------------------------------
  var MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  var MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var CAIRO_FMT = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", hourCycle: "h23",
  });
  var TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z)?$/;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  function whenParts(v) {
    if (v === null || v === undefined || v === "") return null;
    var s = String(v).trim();
    var m = s.match(TIME_RE);
    if (m) {
      if (m[7]) {
        var dt = new Date(s);
        if (isNaN(dt.getTime())) return null;
        var o = {};
        CAIRO_FMT.formatToParts(dt).forEach(function (p) { o[p.type] = p.value; });
        return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: dt.getUTCSeconds(), hasTime: true };
      }
      return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0), hasTime: true };
    }
    m = s.match(DATE_RE);
    if (m) return { y: +m[1], mo: +m[2], d: +m[3], h: 0, mi: 0, s: 0, hasTime: false };
    return null;
  }

  function fmtWhen(v) {
    var p = whenParts(v);
    if (!p) return v === null || v === undefined ? "" : String(v);
    var out = p.d + " " + (AR_() ? MONTHS_AR : MONTHS_EN)[p.mo - 1] + " " + p.y;
    if (p.hasTime) {
      var h12 = p.h % 12 || 12;
      out += " \u00b7 " + h12 + ":" + (p.mi < 10 ? "0" : "") + p.mi + " " + (p.h < 12 ? x("ص", "AM") : x("م", "PM"));
    }
    return out;
  }

  function whenMs(v) {
    var p = whenParts(v);
    return p ? Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) : NaN;
  }

  function durationLabel(start, end) {
    var a = whenMs(start), b = whenMs(end);
    if (isNaN(a) || isNaN(b) || b < a) return "";
    var sec = Math.round((b - a) / 1000);
    if (sec >= 86400) return "";
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    if (h) return h + x("س ", "h ") + pad(m) + x("د", "m");
    return m + x("د ", "m ") + pad(r) + x("ث", "s");
  }

  // -- Duplicate / blank row handling ---------------------------------------
  function phoneKey(s) { return normalizePhone(s).slice(-10); }
  function isBlankRow(r) { return !normalizePhone(r.student_id) && !r.lesson; }
  function normalizePhone(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x0660; })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return d.charCodeAt(0) - 0x06F0; })
      .replace(/[^0-9]/g, "");
  }

  function dedupeQuiz(rows) {
    var seen = {}, out = [];
    (rows || []).forEach(function (r) {
      if (isBlankRow(r)) return;
      var t = whenMs(r.start_time);
      if (!isNaN(t)) {
        var k = [phoneKey(r.student_id), r.subject, r.lesson, t].join("|");
        if (seen[k]) return;
        seen[k] = true;
      }
      out.push(r);
    });
    return out;
  }

  function submissionContent(r) {
    var t = r.submission_type;
    return t === "graded" ? String(r.answers_json || "")
      : t === "url" ? String(r.url || "")
      : t === "file" ? String(r.file_name || "")
      : String(r.text || "");
  }

  function dedupeSubs(rows) {
    var last = {}, out = [];
    (rows || []).forEach(function (r) {
      if (isBlankRow(r)) return;
      var t = whenMs(r.submitted_time);
      if (!isNaN(t)) {
        var k = [phoneKey(r.student_id), r.subject, r.lesson, r.submission_type, submissionContent(r)].join("|");
        if (last[k] !== undefined && Math.abs(t - last[k]) <= 120000) return;
        last[k] = t;
      }
      out.push(r);
    });
    return out;
  }

  function newestFirst(rows) { return (rows || []).slice().reverse(); }

  // -- Plurals ---------------------------------------------------------------
  function arN(n, f) { return n === 1 ? f[0] : n === 2 ? f[1] : n + " " + (n <= 10 ? f[2] : f[3]); }
  var QF = ["سؤال واحد", "سؤالين", "أسئلة", "سؤال"], AF = ["محاولة واحدة", "محاولتين", "محاولات", "محاولة"], LF = ["درس واحد", "درسين", "دروس", "درس"];
  function enN(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function nQ(n) { return AR_() ? arN(n, QF) : enN(n, "question"); }
  function nA(n) { return AR_() ? arN(n, AF) : enN(n, "attempt"); }
  function nL(n) { return AR_() ? arN(n, LF) : enN(n, "lesson"); }

  // "Chapter" / "Lesson" stay in English in both languages, as in the course titles.
  function reviewWording() {
    if (!AR_()) return { srcQuiz: "Quiz mistakes", srcAssign: "Assignment mistakes" };
    return {
      chapter: "Chapter", lesson: "Lesson", other: "دروس أخرى", subjects: { programming: "برمجة", english: "إنجليزي", math: "رياضيات", science: "علوم" },
      srcQuiz: "غلطات الكويز", srcAssign: "غلطات الواجب",
      srcHead: function (w, a) { return w ? "غلطت في " + nQ(w) + " · من " + nA(a) : nA(a) + " · مفيش غلطات"; },
      noMistakes: function () { return "مفيش غلطات هنا — شغل ممتاز!"; },
      chip: function (n) { return n ? n + " للمراجعة" : "كله تمام"; },
      lastMissed: "آخر غلطة: ", yourAnswer: "إجابتك", correctAnswer: "الإجابة الصح",
      marks: "الدرجة", teacherNote: "ملاحظة المدرس", fullMarks: "الدرجة كاملة", partial: "جزء من الدرجة",
      waiting: function (max) { return "مستنية تصحيح المدرس (من " + max + ")"; },
      missedTimes: function (n) { return "غلطت فيه " + n + " مرات"; },
      quizPct: function (p) { return "كويز " + p + "%"; }, assignScore: function (c, t) { return "واجب " + c + "/" + t; },
      meterTitle: function (c, t) { return c + " من " + t + " إجابة صح في الكويزات"; },
      assignOnly: "واجبات بس", noChapter: "من غير باب", lessons: nL,
      showPhoto: "اعرض صورة إجابتك", loadingPhoto: "بنحمّل الصورة…", photoFailed: "الصورة ماتحمّلتش. جرّب تاني.",
      mcq: "اختيار من متعدد", written: "المقالي", totalMark: "المجموع", writtenWaiting: "المقالي مستني تصحيح المدرس"
    };
  }
  Student.R = null;
  Student.SESSION = null;
  function makeR() {
    Student.R = window.DashReview.create({ el: el, fmtWhen: fmtWhen, whenMs: whenMs, isTruthyFlag: isTruthyFlag, t: reviewWording(), photo: function (sid, qid) {   // the photo of a written answer (the owner, or the student who wrote it)
      return window.AuthEngine.adminCall(Student.SESSION, { action: "get_written_image", submission_id: sid, question_id: qid }).then(function (r) {
        if (!r || r.ok === false) throw new Error((r && r.error) || "failed");
        return "data:" + r.content_type + ";base64," + r.data_base64;
      });
    } });
  }
})(window.StudentPage = window.StudentPage || {});
