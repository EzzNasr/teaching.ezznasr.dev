/* Results page, owner only: which students and results belong to which teacher. */
(function (Results) {
  "use strict";

  var phoneKey = Results.phoneKey;

  Results.tsTeacher = tsTeacher; Results.tsStudentInfo = tsStudentInfo; Results.tsStudentIn = tsStudentIn;
  Results.tsStudentHasSubject = tsStudentHasSubject; Results.tsLabel = tsLabel;
  Results.tsTeacherNames = tsTeacherNames; Results.tsApply = tsApply;

  // -- Who teaches whom (owner only) ------------------------------------------
  // admin_get_all gives the owner an `attribution` (p4_attribution_ in Code.gs): per student, the subjects they
  // have and the teachers who have them ("owner" = you: the subjects no teacher covers, plus anyone who is nobody
  // else's). The teacher switch keeps only that teacher's students and only rows from that teacher's subjects, so
  // your Senior 1 programming students and Mr. Adam's science students are never counted together. Teachers'
  // own logins never get it (the server already gives them only their own), so for them nothing changes.
  var TS_SUBJECTS = ["programming", "math", "science", "english"];
  Results.TS_SUBJECTS = TS_SUBJECTS;
  function tsSubjectOf(v) {
    var seg = String(v == null ? "" : v).trim().toLowerCase().replace(/\\/g, "/").replace(/^\/+/, "").split("/")[0];
    return TS_SUBJECTS.indexOf(seg) !== -1 ? seg : "";
  }
  // Same order as the backend's p4_subjectOf on the lesson; the row's own subject column only when the lesson says nothing.
  function tsRowSubject(r) { return tsSubjectOf(r && r.lesson) || tsSubjectOf(r && r.subject); }
  function tsTeacher(att, key) {
    var list = (att && att.teachers) || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return null;
  }
  function tsStudentInfo(att, phone) {
    var k = phoneKey(phone);
    return (att && att.students && att.students[k]) || { subjects: [], teachers: ["owner"] };
  }
  // key "" = everyone. A row whose lesson has no known subject is yours, as on the stats page.
  function tsRowIn(att, key, r) {
    var t = key ? tsTeacher(att, key) : null;
    if (!t) return true;
    var sub = tsRowSubject(r);
    return sub ? t.subjects.indexOf(sub) !== -1 : !!t.is_owner;
  }
  function tsStudentIn(att, key, s) {
    if (!key || !tsTeacher(att, key)) return true;
    return tsStudentInfo(att, s && s.phone).teachers.indexOf(key) !== -1;
  }
  function tsStudentHasSubject(att, s, subject) {
    if (!att || !subject || !s) return true;
    return tsStudentInfo(att, s.phone).subjects.indexOf(subject) !== -1;
  }
  function tsLabel(t) { return t.is_owner ? "My students" : (t.name || "Teacher"); }
  function tsTeacherNames(att, s) {
    return tsStudentInfo(att, s && s.phone).teachers.map(function (k) { var t = tsTeacher(att, k); return t ? (t.is_owner ? "You" : (t.name || "Teacher")) : ""; }).filter(Boolean);
  }
  // Narrows the working lists to one teacher; everything below reads STATE.students / quizRows / subRows / catalog.
  function tsApply(state) {
    var att = state.attribution, key = state.teacher;
    state.students = state.allStudents.filter(function (s) { return tsStudentIn(att, key, s); });
    state.quizRows = state.allQuiz.filter(function (r) { return tsRowIn(att, key, r); });
    state.subRows = state.allSubs.filter(function (r) { return tsRowIn(att, key, r); });
    state.catalog = state.allCatalog.filter(function (c) { return tsRowIn(att, key, { subject: c.subject }); });
  }
})(window.ResultsPage = window.ResultsPage || {});
