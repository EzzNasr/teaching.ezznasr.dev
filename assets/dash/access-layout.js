/* Lesson access page: the message line, the number cards, the help text and the tab buttons. */
(function (Access) {
  "use strict";

  var TERMS = Access.TERMS, STATE = Access.STATE, el = Access.el, addDays = Access.addDays, isOwner = Access.isOwner,
      isAsst = Access.isAsst;

  Access.termControls = termControls; Access.toastNode = toastNode; Access.statCard = statCard;
  Access.helpBlock = helpBlock; Access.tabsNode = tabsNode; Access.cancelBtn = cancelBtn;
  Access.openPanel = openPanel;

  // ---- shared pieces -----------------------------------------------------------------------------

  function termControls(idPrefix, onChange, defaultTerm) {
    var select = el("select", { class: "ac-input", id: idPrefix + "-term", "aria-label": "How long" },
      TERMS.map(function (t) { return el("option", { value: t[0] }, [t[1]]); }));
    select.value = defaultTerm || "30";
    var until = el("input", { class: "ac-input", type: "date", id: idPrefix + "-until", "aria-label": "End date" });
    var untilLabel = el("label", { hidden: "" }, ["End date", until]);
    function sync() { untilLabel.hidden = select.value !== "until"; onChange(); }
    select.addEventListener("change", sync);
    until.addEventListener("input", onChange);
    return {
      node: el("div", { class: "ac-row" }, [el("label", {}, ["Access lasts", select]), untilLabel]),
      term: function () {
        if (select.value === "never") return { never: true };
        if (select.value === "until") return until.value ? { expires_at: until.value } : null;
        return { days: Number(select.value) };
      },
      describe: function (today, base) {
        if (select.value === "never") return "with no end date";
        if (select.value === "until") return until.value ? "until " + until.value : "(pick an end date)";
        var start = base && base > today ? base : today;
        return "until " + addDays(start, Number(select.value)) + (base && base > today ? " (added to the end date they already have)" : "");
      },
    };
  }

  function toastNode() {
    if (!STATE.toast) return null;
    return el("div", { class: "ac-toast " + (STATE.toast.ok ? "is-ok" : "is-err"), role: "status", "aria-live": "polite" }, [STATE.toast.text]);
  }

  function statCard(n, label, sub) { return el("div", { class: "dash-stat" }, [el("span", {}, [label]), el("b", {}, [n]), sub ? el("em", {}, [sub]) : null]); }

  function helpBlock() {
    return el("details", { class: "ac-help" }, [
      el("summary", {}, ["How this works"]),
      el("ul", {}, [
        el("li", {}, [el("b", {}, ["A student presses \u201cI paid\u201d"]), " on a locked video \u2192 it appears under Requests. Nothing is unlocked until you approve it \u2014 check your wallet or bank app first, then match the reference."]),
        el("li", {}, [el("b", {}, ["Approving"]), " unlocks that lesson's three videos (lesson, quiz solution, assignment solution), or a whole folder / everything if you choose that."]),
        el("li", {}, [el("b", {}, ["Access ends by itself"]), " on its end date. ", el("b", {}, ["Revoke"]), " ends it right now: the video closes the next time they load the page (or press \u201cCheck again\u201d)."]),
        el("li", {}, ["Changing a payment's status in the Google Sheet to anything but \u201capproved\u201d also switches its access off. Deleting the payment row does not."]),
        el("li", {}, [el("b", {}, ["Lock a lesson"]), " (Lessons tab) and every video in it needs access, whether or not that video exists yet; leave it open and each video still follows its own lock if you set one."]),
        el("li", {}, [el("b", {}, ["Quiz gate"]), " is separate from the lesson lock and always wins for the quiz itself \u2014 lock a quiz and it stays locked even if the lesson is open; leave it ungated and it stays open even if the lesson is locked."]),
        el("li", {}, [el("b", {}, ["Groups remember what they give."]), " Give a group access and anyone you add to it later gets the same access, ending on the group\u2019s end date. Revoking from the group stops that too. Removing a student never takes their access away."]),
        el("li", {}, [el("b", {}, ["Years"]), " \u2014 every tab has a year bar at the top (All years, then each year that has lessons) with a count on each button, and lists are split under a coloured heading per year. Access that covers a whole folder or the whole site sits under \u201cWide access\u201d, and also shows when you pick a year it reaches. Student lists (Groups) follow the year on each student's account."]),
        el("li", {}, [el("b", {}, ["Who has access"]), " can be grouped by ", el("b", {}, ["lesson"]), " (who can watch each lesson) or by ", el("b", {}, ["person"]), " (what each student can watch). Click a group to fold it, or use Expand all / Collapse all."]),
        el("li", {}, ["Revoking stops new views. Someone who already saved the video's link could still use it \u2014 that can't be taken back."]),
      ]),
    ]);
  }

  // ---- the tabs -------------------------------------------------------------------------------------

  function tabsNode(d) {
    var c = d.counts;
    var list = [
      ["requests", "Requests", c.pending],
      ["access", "Who has access", c.active + c.expired + c.cancelled + c.invalid],
      ["history", "Payment history", d.payments.length],
      ["lessons", "Lessons", c.lessons_locked],
      ["quizzes", "Quiz gate", c.quizzes_locked],
      ["groups", "Groups", c.groups],
      ["bulk", "Bulk access", null],
      ["grant", "Give access", null],
    ];
    list = list.filter(function (t) { return t[0] === "bulk" ? isOwner() : !((t[0] === "requests" || t[0] === "history") && isAsst()); });
    return el("div", { class: "dash-tabs ac-tabs", role: "group", "aria-label": "Sections" }, list.map(function (t) {
      var b = el("button", { class: "dash-tab" + (STATE.tab === t[0] ? " is-active" : ""), type: "button", "data-tab": t[0], "aria-pressed": String(STATE.tab === t[0]) },
        [t[1], t[2] === null ? null : el("small", {}, [t[2]])]);
      b.addEventListener("click", function () { STATE.tab = t[0]; try { sessionStorage.setItem("access-tab", t[0]); } catch (e) {} STATE.open = null; STATE.toast = null; Access.render(); });
      return b;
    }));
  }

  function cancelBtn() {
    var b = el("button", { class: "ac-btn", type: "button" }, ["Cancel"]);
    b.addEventListener("click", function () { STATE.open = null; Access.render(); });
    return b;
  }
  function openPanel(key) { STATE.open = key; Access.render(); }
})(window.AccessPage = window.AccessPage || {});
