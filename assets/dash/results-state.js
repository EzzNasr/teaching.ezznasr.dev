/* Results page: what is chosen (year, student, search, tab) and the rows that match it. */
(function (Results) {
  "use strict";

  var normalizePhone = Results.normalizePhone, displayPhone = Results.displayPhone,
      phonesMatch = Results.phonesMatch, trackForRow = Results.trackForRow,
      tsStudentHasSubject = Results.tsStudentHasSubject;

  Results.matchesSearch = matchesSearch; Results.matchesPhoneSearch = matchesPhoneSearch;
  Results.statusOf = statusOf; Results.digitsInScope = digitsInScope;
  Results.studentYearByDigits = studentYearByDigits; Results.yearScopedStudents = yearScopedStudents;
  Results.yearScopedQuiz = yearScopedQuiz; Results.yearScopedSubs = yearScopedSubs;
  Results.lessonInYearScope = lessonInYearScope; Results.getFilteredQuiz = getFilteredQuiz;
  Results.getFilteredSubs = getFilteredSubs;

  // -- App state ------------------------------------------------------------

  var STATE = {
    students: [],
    quizRows: [],
    subRows: [],
    catalog: [],        // assignment catalog from GitHub, [] until (if ever) it loads
    catalogError: null,
    lessonPaths: [],     // every lesson on the site: decides which year tabs a teacher gets
    dupQuiz: 0, dupSubs: 0, blankRows: 0, excludedRows: 0,   // rows hidden by dedupeQuiz/dedupeSubs
    filterPhone: "",     // "" = all students
    filterSubject: "",   // "" = all subjects
    filterYear: "",      // "" = all years | "Senior 1" | "Prep 3" | ... | NO_YEAR
    filterTrack: "",     // "" = all tracks/programmes (e.g. "baccalaureate")
    search: "",          // matched against lesson / quiz_title / question text
    attribution: null,   // owner only: who teaches whom (see tsApply)
    teacher: "",         // "" = everyone | "owner" = my students | a teacher's phone key
    allStudents: [], allQuiz: [], allSubs: [], allCatalog: [],   // before the teacher switch
    activeTab: "sec-chapters", // which section tab is open below the filters
  };
  Results.STATE = STATE;

  var NO_YEAR = "__none__";
  Results.NO_YEAR = NO_YEAR;

  function yearMatches(year) {
    if (!STATE.filterYear) return true;
    if (STATE.filterYear === NO_YEAR) return !year;
    return year === STATE.filterYear;
  }

  function matchesSearch(text) {
    if (!STATE.search) return true;
    return String(text == null ? "" : text).toLowerCase().indexOf(STATE.search.toLowerCase()) !== -1;
  }

  // Search box for phone fields: also matches digits typed with Arabic
  // numerals, and a number the Sheet stored without its leading 0.
  function matchesPhoneSearch(value) {
    if (!STATE.search) return true;
    if (matchesSearch(value)) return true;
    var q = normalizePhone(STATE.search);
    if (!q) return false;
    return normalizePhone(displayPhone(value)).indexOf(q) !== -1;
  }

  // Was a straight object-map keyed by exact normalized phone — replaced
  // with a tolerant scan for the same reason as everywhere else on this
  // page: a strict-key lookup silently returns "" (no year) for any
  // student whose QuizResults student_id digits don't exactly match
  // their current Students-sheet phone digits, which is exactly the
  // mismatch phonesMatch exists to tolerate.
  // A status (set in the roster below) moves an account out of the year tabs into
  // its own tab, so every account is counted exactly once. Unknown values = other.
  var STATUS_TABS = [["archived", "Archived"], ["managerial", "Managerial"], ["other", "Other accounts"]];
  Results.STATUS_TABS = STATUS_TABS;
  function statusOf(s) {
    var v = String((s && s.status) || "").trim().toLowerCase();
    if (!v || v === "active") return "";
    return (v === "archived" || v === "managerial") ? v : "other";
  }
  function studentInScope(s) {
    var tab = STATE.filterYear;
    if (!tsStudentHasSubject(STATE.attribution, s, STATE.filterSubject)) return false;
    if (tab.indexOf("st:") === 0) return statusOf(s) === tab.slice(3);
    return !statusOf(s) && yearMatches((s && s.year) || "");
  }
  function digitsInScope(digits) {
    for (var i = 0; i < STATE.students.length; i++) {
      if (phonesMatch(STATE.students[i].phone, digits)) return studentInScope(STATE.students[i]);
    }
    return studentInScope(null);
  }

  function studentYearByDigits(digits) {
    for (var i = 0; i < STATE.students.length; i++) {
      if (phonesMatch(STATE.students[i].phone, digits)) return STATE.students[i].year || "";
    }
    return "";
  }

  // The year tabs at the top scope EVERYTHING below them — roster, stats and
  // every list — so these three are the base the other filters narrow further.
  function yearScopedStudents() {
    return STATE.students.filter(studentInScope);
  }
  function yearScopedQuiz() {
    return STATE.quizRows.filter(function (r) { return digitsInScope(normalizePhone(r.student_id)); });
  }
  function yearScopedSubs() {
    return STATE.subRows.filter(function (r) { return digitsInScope(normalizePhone(r.student_id)); });
  }
  function lessonInYearScope(c) {
    if (!STATE.filterYear || STATE.filterYear.indexOf("st:") === 0 || !c.year) return true;   // year-agnostic lessons apply to everyone
    return c.year === STATE.filterYear;
  }

  function getFilteredQuiz() {
    return STATE.quizRows.filter(function (r) {
      if (STATE.filterPhone && !phonesMatch(r.student_id, STATE.filterPhone)) return false;
      if (STATE.filterSubject && r.subject !== STATE.filterSubject) return false;
      if (!digitsInScope(normalizePhone(r.student_id))) return false;
      if (STATE.filterTrack && trackForRow(r) !== STATE.filterTrack) return false;
      if (STATE.search && !(matchesSearch(r.quiz_title) || matchesSearch(r.lesson) || matchesSearch(r.name))) return false;
      return true;
    });
  }

  function getFilteredSubs() {
    return STATE.subRows.filter(function (r) {
      if (STATE.filterPhone && !phonesMatch(r.student_id, STATE.filterPhone)) return false;
      if (STATE.filterSubject && r.subject !== STATE.filterSubject) return false;
      if (!digitsInScope(normalizePhone(r.student_id))) return false;
      if (STATE.filterTrack && trackForRow(r) !== STATE.filterTrack) return false;
      if (STATE.search && !(matchesSearch(r.lesson) || matchesSearch(r.name) || matchesSearch(r.text))) return false;
      return true;
    });
  }
})(window.ResultsPage = window.ResultsPage || {});
