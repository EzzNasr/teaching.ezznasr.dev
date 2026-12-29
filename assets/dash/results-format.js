/* Results page: building elements, scores, phone numbers, times and dropping duplicate rows. */
(function (Results) {
  "use strict";

  Results.el = el; Results.fmtPct = fmtPct; Results.scoreClass = scoreClass;
  Results.isTruthyFlag = isTruthyFlag; Results.normalizePhone = normalizePhone;
  Results.displayPhone = displayPhone; Results.phonesMatch = phonesMatch; Results.fmtWhen = fmtWhen;
  Results.whenMs = whenMs; Results.durationLabel = durationLabel; Results.phoneKey = phoneKey;
  Results.dedupeQuiz = dedupeQuiz; Results.dedupeSubs = dedupeSubs;

  // -- Small helpers (same conventions as student.html) -------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else if (k === "html") node.innerHTML = attrs[k];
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

  function isTruthyFlag(v) {
    return v === true || String(v).toUpperCase() === "TRUE";
  }

  // Digits only. Arabic-Indic (\u0660-\u0669) and Eastern Arabic-Indic
  // (\u06F0-\u06F9) digits are converted first (same as Code.gs's _normalizePhone),
  // so a phone typed on an Arabic keyboard still means the same number.
  function normalizePhone(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x0660; })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return d.charCodeAt(0) - 0x06F0; })
      .replace(/[^0-9]/g, "");
  }

  // A phone the Sheet stored as a number has lost its leading 0 (1012345678).
  function displayPhone(v) {
    var s = String(v == null ? "" : v).trim();
    return /^1[0125]\d{8}$/.test(s) ? "0" + s : s;
  }

  // Mirrors Code.gs's _phonesMatch exactly (see that file for the full
  // rationale). Needed here too, independently — this page never asks
  // the server "does this row belong to this student," it does that join
  // itself against the raw quiz_results/submissions/students arrays
  // admin_get_all hands back, so a mismatch here (a leading-zero drop, a
  // country-code prefix, a hand-corrected phone) shows up as exactly what
  // a "0 quizzes" roster row despite real recorded attempts looks like.
  // Same rule as the server: identical, or (for 10+ digit numbers) the same
  // LAST 10 digits. Shorter numbers must match exactly.
  function phonesMatch(a, b) {
    var da = normalizePhone(a), db = normalizePhone(b);
    if (!da || !db) return false;
    if (da === db) return true;
    if (da.length < 10 || db.length < 10) return false;
    return da.slice(-10) === db.slice(-10);
  }

  // -- Time display ---------------------------------------------------------
  // Timestamps reach this page in three shapes: "yyyy-MM-dd HH:mm:ss" (Cairo
  // wall-clock text — what Code.gs writes now), a full ISO string ending in
  // Z (older rows, or before Code.gs is redeployed), or a bare date. All
  // three are shown as Cairo time, e.g. "18 Sep 2026 \u00b7 12:41 AM".
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var CAIRO_FMT = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", hourCycle: "h23",
  });
  var TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z)?$/;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  // -> { y, mo, d, h, mi, s, hasTime } in Cairo wall-clock, or null.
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
    var out = p.d + " " + MONTHS[p.mo - 1] + " " + p.y;
    if (p.hasTime) {
      var h12 = p.h % 12 || 12;
      out += " \u00b7 " + h12 + ":" + (p.mi < 10 ? "0" : "") + p.mi + " " + (p.h < 12 ? "AM" : "PM");
    }
    return out;
  }

  // Cairo wall-clock as a comparable number (NaN if unparseable). Only ever
  // used for ordering and "within 2 minutes" checks, never displayed.
  function whenMs(v) {
    var p = whenParts(v);
    return p ? Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) : NaN;
  }

  // "8m 03s" between a quiz's start and end time; "" if either is missing.
  function durationLabel(start, end) {
    var a = whenMs(start), b = whenMs(end);
    if (isNaN(a) || isNaN(b) || b < a) return "";
    var sec = Math.round((b - a) / 1000);
    if (sec >= 86400) return "";
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
    if (h) return h + "h " + (m < 10 ? "0" : "") + m + "m";
    return m + "m " + (r < 10 ? "0" : "") + r + "s";
  }

  // -- Duplicate / blank row handling ---------------------------------------
  // Belt and braces alongside Code.gs's server-side check: rows that were
  // saved twice BEFORE that fix (double-click, or a re-send after a dropped
  // connection) are collapsed here so every count and average is per real
  // attempt. First copy wins. removeDuplicates() in Apps Script deletes
  // them from the sheet itself.
  function phoneKey(s) { return normalizePhone(s).slice(-10); }
  function isBlankRow(r) { return !normalizePhone(r.student_id) && !r.lesson; }

  function dedupeQuiz(rows) {
    var seen = {}, out = [], dup = 0, blank = 0;
    (rows || []).forEach(function (r) {
      if (isBlankRow(r)) { blank++; return; }
      var t = whenMs(r.start_time);
      if (!isNaN(t)) {
        var k = [phoneKey(r.student_id), r.subject, r.lesson, t].join("|");
        if (seen[k]) { dup++; return; }
        seen[k] = true;
      }
      out.push(r);
    });
    return { rows: out, dup: dup, blank: blank };
  }

  function submissionContent(r) {
    var t = r.submission_type;
    return t === "graded" ? String(r.answers_json || "")
      : t === "url" ? String(r.url || "")
      : t === "file" ? String(r.file_name || "")
      : String(r.text || "");
  }

  function dedupeSubs(rows) {
    var last = {}, out = [], dup = 0, blank = 0;
    (rows || []).forEach(function (r) {
      if (isBlankRow(r)) { blank++; return; }
      var t = whenMs(r.submitted_time);
      if (!isNaN(t)) {
        var k = [phoneKey(r.student_id), r.subject, r.lesson, r.submission_type, submissionContent(r)].join("|");
        if (last[k] !== undefined && Math.abs(t - last[k]) <= 120000) { dup++; return; }
        last[k] = t;
      }
      out.push(r);
    });
    return { rows: out, dup: dup, blank: blank };
  }

  Results.SESSION = null;
  var R = window.DashReview.create({ el: el, fmtWhen: fmtWhen, whenMs: whenMs, isTruthyFlag: isTruthyFlag, photo: function (sid, qid) {   // the photo of a written answer (the owner, or the student who wrote it)
      return window.AuthEngine.adminCall(Results.SESSION, { action: "get_written_image", submission_id: sid, question_id: qid }).then(function (r) {
        if (!r || r.ok === false) throw new Error((r && r.error) || "failed");
        return "data:" + r.content_type + ";base64," + r.data_base64;
      });
    } });
  Results.R = R;
})(window.ResultsPage = window.ResultsPage || {});
