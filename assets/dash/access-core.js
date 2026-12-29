/* Lesson access page: what every part uses (page state, building elements, calling the server). */
(function (Access) {
  "use strict";

  Access.el = el; Access.api = api;

  var SLOT_LABEL = { lesson: "Lesson video", quiz: "Quiz solution video", assignment: "Assignment solution video" };
  Access.SLOT_LABEL = SLOT_LABEL;
  var TERMS = [["30", "30 days"], ["60", "60 days"], ["90", "90 days"], ["120", "120 days"], ["180", "180 days"], ["365", "365 days"], ["until", "Until a date\u2026"], ["never", "Never expires"]];
  Access.TERMS = TERMS;

  var STATE = {
    session: null,
    data: null,
    tab: null,
    year: "",                   // year filter shared by every tab: "" all | "Senior 1" | ... | "__none__"
    view: { access: "lesson" }, // Who-has-access grouping: "lesson" | "person"
    collapsed: {},              // folded groups, by key
    open: null,                 // which inline panel is open: "<kind>:<id>"
    toast: null,                // { ok: true|false, text }
    filters: { access: { q: "", status: "active" }, history: { q: "", status: "all" }, quizAdd: { track: "", q: "", year: "" }, lessons: { track: "", q: "", year: "" }, grant: { year: "" }, groupScope: { year: "" } },
  };
  Access.STATE = STATE;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else if (k === "value") node.value = attrs[k];
      else if (k === "checked") node.checked = !!attrs[k];
      else if (k === "disabled") node.disabled = !!attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      node.appendChild(typeof c === "object" && typeof c.nodeType === "number" ? c : document.createTextNode(String(c)));
    });
    return node;
  }

  function api(payload) {
    if (!window.AuthEngine || typeof window.AuthEngine.adminCall !== "function") {
      return Promise.reject(new Error("This page needs the newest assets/auth.js \u2014 run \u201cSync site assets\u201d in the Quiz Maker."));
    }
    return window.AuthEngine.adminCall(STATE.session, payload);
  }
})(window.AccessPage = window.AccessPage || {});
