(function () {
  "use strict";
  var CFG = window.ATT_CONFIG, api = window.attApi;
  // Real backend once API_URL is set; mock otherwise.
  if (/^REPLACE_/.test(CFG.API_URL)) window.ATT_FETCH = window.attMockFetch;

  // Tunables live in att_config.js; the fallbacks keep the page working if a stale cached config is served.
  var K = {
    GEO_HIGH_TIMEOUT_MS: CFG.GEO_HIGH_TIMEOUT_MS || 20000,
    GEO_LOW_TIMEOUT_MS: CFG.GEO_LOW_TIMEOUT_MS || 10000,
    GEO_MAX_AGE_MS: CFG.GEO_MAX_AGE_MS || 60000,
    GEO_SKIP_AFTER_FAILS: CFG.GEO_SKIP_AFTER_FAILS || 1,   // 2026-11-19 (D24): one try that brings no location is enough to continue without it
    HELP_AFTER_FAILS: 2,          // the help (text + drawn iPhone / Android screens) appears after this many tries with no location
    SKIP_WHILE_WORKING_MS: CFG.SKIP_WHILE_WORKING_MS || 12000,   // "Continue without location" also appears if one try is still running after this long
    PROMPT_SLACK_MS: CFG.GEO_PROMPT_SLACK_MS || 25000,          // extra time before the hard stop while the browser's question may be on screen
    SUBMIT_WATCHDOG_MS: CFG.SUBMIT_WATCHDOG_MS || 30000,
    // Automatic retry (2026-11-04): waits between tries (then the last value repeats), each spread +-25 % at random. The page keeps
    // trying until the server's late grace runs out (LATE_GRACE_SEC after the QR ticket expires / the session closes), minus a margin.
    RETRY_DELAYS_MS: CFG.RETRY_DELAYS_MS || [2000, 4000, 8000, 12000, 15000],
    LATE_GRACE_MS: (CFG.LATE_GRACE_SEC || 120) * 1000,
    DEADLINE_MARGIN_MS: 4000
  };
  var PEND_KEY = "att_pending", TITLE = (function () { try { return document.title || "Attendance"; } catch (e) { return "Attendance"; } })();

  // Wording is the agreed message table (S5). Students only ever see their OWN id; flags are never revealed.
  // {id} is only ever this device's own stored/typed ID.
  var MESSAGES = {
    RECORDED: "Attendance recorded",
    NEED_QR: "Scan the QR on the screen to check in.",
    QR_EXPIRED: "QR expired. Scan the screen again.",
    SESSION_CLOSED: "Attendance closed for this lecture.",
    NO_SESSION: "Session not found. Scan the screen again.",
    BAD_ID: "Enter a valid student ID (4-12 digits).",
    ID_TAKEN: "This ID is already registered. Tap Change device to request approval.",
    ID_BOUND_OTHER_DEVICE: "DETECTED: ID {id} is registered to a different device. This attempt and both IDs have been recorded and sent to the instructor for review. If you changed phones, tap Change device.",
    TOKEN_EXPIRED: "QR expired. Scan the screen again.",
    TICKET_EXPIRED: "QR expired. Scan the screen again.",
    DEVICE_BOUND_OTHER_ID: "DETECTED: this device is registered to another student. Both IDs have been recorded and sent for review.",
    DEVICE_ID_CONFLICT: "DETECTED: this device is registered to another student. Both IDs have been recorded and sent for review.",
    UNKNOWN_STUDENT: "This ID is not registered yet. Check your ID and name, then tap SAVE ATTENDANCE.",
    NAME_REQUIRED: "Type your name, then tap SAVE ATTENDANCE.",
    DEVICE_UNKNOWN: "This device is not recognized for that ID. Tap Change device to request approval.",
    CHANGE_PENDING: "Request sent. Show your student ID to the instructor.",
    GEO_NOTE: "Your location could not be verified inside the lecture hall. This has been recorded for review.",
    NO_STORAGE: "Open this page in Chrome or Safari. This in-app browser can't save your device.",
    NETWORK: "No connection. Check your internet and try again.",
    GENERIC: "Something went wrong. Try again.",
    // Retry card (nothing was confirmed by the server, so we never say "saved"). The page retries by itself (2026-11-04).
    // Nov 2026: every save-flow message also has an Arabic line (AR below). The overlay is amber while NOTHING is saved and the
    // done screen is green, so a student can tell the two apart without reading.
    NOT_SAVED_T: "NOT saved yet",
    DONT_CLOSE: "Don't close this page. Wait for the green screen.",
    STAY: "Stay on this page. It keeps trying by itself.",
    NETWORK_RETRY: "No connection. Check your internet.",
    BUSY_RETRY: "The server is busy right now.",
    SERVER_RETRY: "The server had a problem.",
    AUTO_SERVER: "Something went wrong.",
    UNCONFIRMED: "This is taking too long: the server has not confirmed it yet.",
    RETRY_IN: "Trying again in {s} s (try {n}).",
    TRY_NOW: "Try now",
    RESUMING: "Your check-in was not saved yet. Trying again\u2026",
    GAVE_UP: "Your attendance could NOT be saved: the server could not be reached in time. Show this screen to your instructor now (ID {id}).",
    TAB_PENDING: "NOT saved yet - Attendance",
    // S1: location gate
    GATE_ASK_T: "Turn on location to check in",
    GATE_ASK: "Attendance only counts inside the lecture hall. Your location is read when you save.",
    GATE_WORK_T: "Finding your location",
    GATE_WORK: "Keep this page open. Indoors this can take up to 30 seconds.",
    GATE_DENIED_T: "Location is blocked",
    GATE_DENIED: "This page can't see your location. Turn it on for this site, then tap Try again.",
    GATE_WEAK_T: "Couldn't find your location",
    GATE_WEAK: "Your phone didn't return a location in time. Fix the items below, then tap Try again.",
    GATE_UNSUP_T: "This browser can't share location",
    GATE_UNSUP: "Open this page in Chrome or Safari, then scan the QR again.",
    GATE_FAIL_1: "Location is still unavailable.",
    // The browser refused at once, without showing its "Allow location?" question: location is off for the browser itself (phone settings).
    GATE_DEVICE_T: "Your phone did not ask: location is off",
    GATE_DEVICE: "Location is switched off for this browser in the phone's settings, so it could not ask you. Turn it on with the steps below, then tap Try again.",
    EXTENDED: "More time was added. Scan the QR on the screen again.",
    // D28 (2026-12-02): the two refusals left, and private tabs.
    SAME_DEVICE_TWO_IDS: "This phone already checked in another student in this lecture. Each student must use their own phone.",
    POSSIBLE_SAME_PHONE: "This phone already checked in another student a moment ago. Your instructor will review this check-in.",
    PRIVATE_TAB: "Attendance can't be taken in a private tab or inside another app. Open the link in a normal Safari or Chrome tab.",
    HELP_BLOCKED: "How to turn location on",
    HELP_WEAK: "To get a better location signal"
  };
  // Arabic for the save flow (same keys as MESSAGES). Shown on its own line under the English one.
  var AR = {
    UNKNOWN_STUDENT: "هذا الرقم غير مسجل بعد. راجع رقمك واسمك ثم اضغط SAVE ATTENDANCE.",
    // Location step (2026-11-16): every title, text, button and help step also has Arabic, shown under the English.
    GATE_ASK_T: "\u0634\u063a\u0651\u0644 \u0627\u0644\u0645\u0648\u0642\u0639 \u0644\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062d\u0636\u0648\u0631",
    GATE_ASK: "\u0627\u0644\u062d\u0636\u0648\u0631 \u064a\u064f\u062d\u062a\u0633\u0628 \u062f\u0627\u062e\u0644 \u0642\u0627\u0639\u0629 \u0627\u0644\u0645\u062d\u0627\u0636\u0631\u0629 \u0641\u0642\u0637. \u064a\u064f\u0642\u0631\u0623 \u0645\u0648\u0642\u0639\u0643 \u0639\u0646\u062f \u0627\u0644\u062d\u0641\u0638.",
    GATE_WORK_T: "\u062c\u0627\u0631\u064d \u062a\u062d\u062f\u064a\u062f \u0645\u0648\u0642\u0639\u0643",
    GATE_WORK: "\u0627\u062a\u0631\u0643 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629 \u0645\u0641\u062a\u0648\u062d\u0629. \u062f\u0627\u062e\u0644 \u0627\u0644\u0645\u0628\u0646\u0649 \u0642\u062f \u064a\u0633\u062a\u063a\u0631\u0642 \u0630\u0644\u0643 \u062d\u062a\u0649 30 \u062b\u0627\u0646\u064a\u0629.",
    GATE_DENIED_T: "\u0627\u0644\u0645\u0648\u0642\u0639 \u0645\u062d\u0638\u0648\u0631",
    GATE_DENIED: "\u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629 \u0644\u0627 \u062a\u0631\u0649 \u0645\u0648\u0642\u0639\u0643. \u0627\u0633\u0645\u062d \u0644\u0647\u0627 \u0628\u0627\u0644\u0645\u0648\u0642\u0639\u060c \u062b\u0645 \u0627\u0636\u063a\u0637 \u00ab\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u00bb.",
    GATE_WEAK_T: "\u062a\u0639\u0630\u0651\u0631 \u062a\u062d\u062f\u064a\u062f \u0645\u0648\u0642\u0639\u0643",
    GATE_WEAK: "\u0644\u0645 \u064a\u064f\u0631\u0633\u0644 \u0647\u0627\u062a\u0641\u0643 \u0645\u0648\u0642\u0639\u064b\u0627 \u0641\u064a \u0627\u0644\u0648\u0642\u062a \u0627\u0644\u0645\u062d\u062f\u062f. \u0627\u062a\u0628\u0639 \u0627\u0644\u062e\u0637\u0648\u0627\u062a \u0623\u062f\u0646\u0627\u0647\u060c \u062b\u0645 \u0627\u0636\u063a\u0637 \u00ab\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u00bb.",
    GATE_UNSUP_T: "\u0647\u0630\u0627 \u0627\u0644\u0645\u062a\u0635\u0641\u062d \u0644\u0627 \u064a\u0633\u062a\u0637\u064a\u0639 \u0645\u0634\u0627\u0631\u0643\u0629 \u0627\u0644\u0645\u0648\u0642\u0639",
    GATE_UNSUP: "\u0627\u0641\u062a\u062d \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629 \u0641\u064a Chrome \u0623\u0648 Safari\u060c \u062b\u0645 \u0627\u0645\u0633\u062d \u0631\u0645\u0632 QR \u0645\u0631\u0629 \u0623\u062e\u0631\u0649.",
    GATE_DEVICE_T: "\u0647\u0627\u062a\u0641\u0643 \u0644\u0645 \u064a\u0633\u0623\u0644\u0643: \u0627\u0644\u0645\u0648\u0642\u0639 \u0645\u063a\u0644\u0642",
    GATE_DEVICE: "\u0627\u0644\u0645\u0648\u0642\u0639 \u0645\u063a\u0644\u0642 \u0644\u0647\u0630\u0627 \u0627\u0644\u0645\u062a\u0635\u0641\u062d \u0641\u064a \u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0627\u0644\u0647\u0627\u062a\u0641\u060c \u0644\u0630\u0644\u0643 \u0644\u0645 \u064a\u0638\u0647\u0631 \u0644\u0643 \u0633\u0624\u0627\u0644 \u0627\u0644\u0633\u0645\u0627\u062d. \u0634\u063a\u0651\u0644\u0647 \u0628\u0627\u0644\u062e\u0637\u0648\u0627\u062a \u0623\u062f\u0646\u0627\u0647\u060c \u062b\u0645 \u0627\u0636\u063a\u0637 \u00ab\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u00bb.",
    GATE_FAIL_1: "\u0645\u0627 \u0632\u0627\u0644 \u0627\u0644\u0645\u0648\u0642\u0639 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d.",
    HELP_BLOCKED: "\u0637\u0631\u064a\u0642\u0629 \u062a\u0634\u063a\u064a\u0644 \u0627\u0644\u0645\u0648\u0642\u0639",
    HELP_WEAK: "\u0644\u062a\u062d\u0633\u064a\u0646 \u0625\u0634\u0627\u0631\u0629 \u0627\u0644\u0645\u0648\u0642\u0639",
    BTN_ALLOW: "\u0627\u0644\u0633\u0645\u0627\u062d \u0628\u0627\u0644\u0645\u0648\u0642\u0639",
    BTN_AGAIN: "\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649",
    BTN_WORK: "\u062c\u0627\u0631\u064d \u062a\u062d\u062f\u064a\u062f \u0645\u0648\u0642\u0639\u0643\u2026",
    SAVING: "\u062c\u0627\u0631\u064d \u062d\u0641\u0638 \u0627\u0644\u062d\u0636\u0648\u0631\u2026",
    LOCATING: "\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u0645\u0648\u0642\u0639\u2026",
    DEVICE: "\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u062c\u0647\u0627\u0632\u2026",
    REGISTERING: "\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u0633\u062c\u064a\u0644\u2026",
    SENDING: "\u062c\u0627\u0631\u064d \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0637\u0644\u0628\u2026",
    TRY_N: "(\u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629 {n})",
    NOT_SAVED_T: "\u0644\u0645 \u064a\u062a\u0645 \u062d\u0641\u0638 \u0627\u0644\u062d\u0636\u0648\u0631 \u0628\u0639\u062f",
    DONT_CLOSE: "\u0644\u0627 \u062a\u063a\u0644\u0642 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629. \u0627\u0646\u062a\u0638\u0631 \u0627\u0644\u0634\u0627\u0634\u0629 \u0627\u0644\u062e\u0636\u0631\u0627\u0621.",
    STAY: "\u0627\u0628\u0642\u064e \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629. \u0633\u062a\u062a\u0643\u0631\u0631 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629 \u062a\u0644\u0642\u0627\u0626\u064a\u064b\u0627.",
    NETWORK_RETRY: "\u0644\u0627 \u064a\u0648\u062c\u062f \u0627\u062a\u0635\u0627\u0644. \u062a\u062d\u0642\u0651\u0642 \u0645\u0646 \u0627\u0644\u0625\u0646\u062a\u0631\u0646\u062a.",
    BUSY_RETRY: "\u0627\u0644\u062e\u0627\u062f\u0645 \u0645\u0634\u063a\u0648\u0644 \u0627\u0644\u0622\u0646.",
    SERVER_RETRY: "\u062d\u062f\u062b\u062a \u0645\u0634\u0643\u0644\u0629 \u0641\u064a \u0627\u0644\u062e\u0627\u062f\u0645.",
    AUTO_SERVER: "\u062d\u062f\u062b \u062e\u0637\u0623 \u0645\u0627.",
    UNCONFIRMED: "\u0627\u0644\u0623\u0645\u0631 \u064a\u0633\u062a\u063a\u0631\u0642 \u0648\u0642\u062a\u064b\u0627 \u0637\u0648\u064a\u0644\u064b\u0627: \u0644\u0645 \u064a\u0624\u0643\u0651\u062f \u0627\u0644\u062e\u0627\u062f\u0645 \u0627\u0644\u062d\u0641\u0638 \u0628\u0639\u062f.",
    RETRY_IN: "\u0645\u062d\u0627\u0648\u0644\u0629 \u062c\u062f\u064a\u062f\u0629 \u062e\u0644\u0627\u0644 {s} \u062b\u0627\u0646\u064a\u0629 (\u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629 {n}).",
    TRY_NOW: "\u062d\u0627\u0648\u0644 \u0627\u0644\u0622\u0646",
    RESUMING: "\u0644\u0645 \u064a\u062a\u0645 \u062d\u0641\u0638 \u0627\u0644\u062d\u0636\u0648\u0631 \u0628\u0639\u062f. \u062c\u0627\u0631\u064d \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u2026",
    GAVE_UP: "\u062a\u0639\u0630\u0651\u0631 \u062d\u0641\u0638 \u062d\u0636\u0648\u0631\u0643: \u0644\u0645 \u0646\u062a\u0645\u0643\u0646 \u0645\u0646 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u062e\u0627\u062f\u0645 \u0641\u064a \u0627\u0644\u0648\u0642\u062a \u0627\u0644\u0645\u062d\u062f\u062f. \u0627\u0639\u0631\u0636 \u0647\u0630\u0647 \u0627\u0644\u0634\u0627\u0634\u0629 \u0639\u0644\u0649 \u0627\u0644\u0645\u062d\u0627\u0636\u0631 \u0627\u0644\u0622\u0646 (\u0631\u0642\u0645 \u0627\u0644\u0637\u0627\u0644\u0628 {id}).",
    TAB_PENDING: "\u0644\u0645 \u064a\u064f\u062d\u0641\u0638 \u0628\u0639\u062f",
    SESSION_CLOSED: "\u0627\u0646\u062a\u0647\u0649 \u0648\u0642\u062a \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062d\u0636\u0648\u0631 \u0644\u0647\u0630\u0647 \u0627\u0644\u0645\u062d\u0627\u0636\u0631\u0629.",
    SAME_DEVICE_TWO_IDS: "\u0647\u0630\u0627 \u0627\u0644\u0647\u0627\u062a\u0641 \u0633\u062c\u0651\u0644 \u062d\u0636\u0648\u0631 \u0637\u0627\u0644\u0628 \u0622\u062e\u0631 \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u0645\u062d\u0627\u0636\u0631\u0629. \u064a\u062c\u0628 \u0623\u0646 \u064a\u0633\u062c\u0651\u0644 \u0643\u0644 \u0637\u0627\u0644\u0628 \u0645\u0646 \u0647\u0627\u062a\u0641\u0647.",
    POSSIBLE_SAME_PHONE: "\u0647\u0630\u0627 \u0627\u0644\u0647\u0627\u062a\u0641 \u0633\u062c\u0651\u0644 \u062d\u0636\u0648\u0631 \u0637\u0627\u0644\u0628 \u0622\u062e\u0631 \u0645\u0646\u0630 \u0644\u062d\u0638\u0627\u062a. \u0633\u064a\u0631\u0627\u062c\u0639 \u0627\u0644\u0645\u062d\u0627\u0636\u0631 \u062a\u0633\u062c\u064a\u0644\u0643.",
    PRIVATE_TAB: "\u0644\u0627 \u064a\u0645\u0643\u0646 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062d\u0636\u0648\u0631 \u0645\u0646 \u0646\u0627\u0641\u0630\u0629 \u062e\u0627\u0635\u0629 \u0623\u0648 \u0645\u0646 \u062f\u0627\u062e\u0644 \u062a\u0637\u0628\u064a\u0642 \u0622\u062e\u0631. \u0627\u0641\u062a\u062d \u0627\u0644\u0631\u0627\u0628\u0637 \u0641\u064a \u0646\u0627\u0641\u0630\u0629 \u0639\u0627\u062f\u064a\u0629 \u0641\u064a Safari \u0623\u0648 Chrome.",
    EXTENDED: "\u062a\u0645\u062a \u0625\u0636\u0627\u0641\u0629 \u0648\u0642\u062a. \u0627\u0645\u0633\u062d \u0631\u0645\u0632 QR \u0639\u0644\u0649 \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649.",
    QR_EXPIRED: "\u0627\u0646\u062a\u0647\u062a \u0635\u0644\u0627\u062d\u064a\u0629 \u0631\u0645\u0632 QR. \u0627\u0645\u0633\u062d \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649."
  };
  var STEPS = {
    blocked: {
      ios: ["Tap aA in the address bar, then Website Settings.", "Set Location to Allow.", "If Location is missing: Settings > Privacy & Security > Location Services. Turn it on and set Safari Websites to While Using."],
      android: ["Tap the lock icon next to the address.", "Tap Permissions, then Location, and choose Allow.", "Make sure Location is on in your phone's quick settings."],
      inapp: ["Tap the menu in the corner of this screen.", "Choose Open in browser (Chrome or Safari).", "Scan the QR on the screen again."],
      other: ["Click the lock icon next to the address.", "Set Location to Allow for this site."]
    },
    // Refused without a question: the phone-level switch first, then the site-level one.
    device: {
      ios: ["Open the phone's Settings > Privacy & Security > Location Services and turn it on.", "In the same list tap Safari Websites and choose While Using the App.", "Come back to this page and tap Try again. When Safari asks, tap Allow.", "Still blocked? Tap aA in the address bar > Website Settings > Location > Allow."],
      android: ["Swipe down from the top of the screen and turn Location on.", "Open Settings > Apps > Chrome > Permissions > Location and choose Allow only while using the app.", "Come back to this page and tap Try again. When Chrome asks, tap Allow.", "Still blocked? Tap the lock icon next to the address > Permissions > Location > Allow."],
      inapp: ["Tap the menu in the corner of this screen.", "Choose Open in browser (Chrome or Safari).", "Scan the QR on the screen again."],
      other: ["Turn on location services on this device.", "Click the lock icon next to the address and set Location to Allow."]
    },
    weak: {
      ios: ["Turn on Location Services in Settings > Privacy & Security.", "Move near a window or doorway.", "Turn Wi-Fi on. It improves indoor location even if you aren't connected."],
      android: ["Turn on Location (GPS) in your phone's quick settings.", "Move near a window or doorway.", "Turn Wi-Fi on. It improves indoor location even if you aren't connected."],
      inapp: ["Tap the menu in the corner of this screen.", "Choose Open in browser (Chrome or Safari).", "Scan the QR on the screen again."],
      other: ["Turn on location services on this device.", "Move near a window or doorway."]
    }
  };

  // Arabic help steps (same shape as STEPS). Desktop ("other") stays English only.
  var STEPS_AR = {"blocked": {"ios": ["\u0627\u0636\u063a\u0637 aA \u0641\u064a \u0634\u0631\u064a\u0637 \u0627\u0644\u0639\u0646\u0648\u0627\u0646\u060c \u062b\u0645 \u00ab\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0645\u0648\u0642\u0639 \u0627\u0644\u0648\u064a\u0628\u00bb.", "\u0627\u062c\u0639\u0644 \u00ab\u0627\u0644\u0645\u0648\u0642\u0639\u00bb \u0639\u0644\u0649 \u00ab\u0633\u0645\u0627\u062d\u00bb.", "\u0625\u0646 \u0644\u0645 \u062a\u062c\u062f \u00ab\u0627\u0644\u0645\u0648\u0642\u0639\u00bb: \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a > \u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629 \u0648\u0627\u0644\u0623\u0645\u0646 > \u062e\u062f\u0645\u0627\u062a \u0627\u0644\u0645\u0648\u0642\u0639. \u0634\u063a\u0651\u0644\u0647\u0627 \u0648\u0627\u062c\u0639\u0644 \u00ab\u0645\u0648\u0627\u0642\u0639 Safari\u00bb \u0639\u0644\u0649 \u00ab\u0623\u062b\u0646\u0627\u0621 \u0627\u0644\u0627\u0633\u062a\u062e\u062f\u0627\u0645\u00bb."], "android": ["\u0627\u0636\u063a\u0637 \u0631\u0645\u0632 \u0627\u0644\u0642\u0641\u0644 \u0628\u062c\u0648\u0627\u0631 \u0627\u0644\u0639\u0646\u0648\u0627\u0646.", "\u0627\u0636\u063a\u0637 \u00ab\u0627\u0644\u0623\u0630\u0648\u0646\u0627\u062a\u00bb \u062b\u0645 \u00ab\u0627\u0644\u0645\u0648\u0642\u0639\u00bb \u0648\u0627\u062e\u062a\u0631 \u00ab\u0633\u0645\u0627\u062d\u00bb.", "\u062a\u0623\u0643\u062f \u0623\u0646 \u0627\u0644\u0645\u0648\u0642\u0639 \u0645\u064f\u0634\u063a\u0651\u0644 \u0645\u0646 \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0627\u0644\u0633\u0631\u064a\u0639\u0629 \u0641\u064a \u0647\u0627\u062a\u0641\u0643."], "inapp": ["\u0627\u0636\u063a\u0637 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0641\u064a \u0632\u0627\u0648\u064a\u0629 \u0627\u0644\u0634\u0627\u0634\u0629.", "\u0627\u062e\u062a\u0631 \u00ab\u0641\u062a\u062d \u0641\u064a \u0627\u0644\u0645\u062a\u0635\u0641\u062d\u00bb (Chrome \u0623\u0648 Safari).", "\u0627\u0645\u0633\u062d \u0631\u0645\u0632 QR \u0639\u0644\u0649 \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649."]}, "device": {"ios": ["\u0627\u0641\u062a\u062d \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a > \u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629 \u0648\u0627\u0644\u0623\u0645\u0646 > \u062e\u062f\u0645\u0627\u062a \u0627\u0644\u0645\u0648\u0642\u0639 \u0648\u0634\u063a\u0651\u0644\u0647\u0627.", "\u0641\u064a \u0646\u0641\u0633 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0636\u063a\u0637 \u00ab\u0645\u0648\u0627\u0642\u0639 Safari\u00bb \u0648\u0627\u062e\u062a\u0631 \u00ab\u0623\u062b\u0646\u0627\u0621 \u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u0627\u0644\u062a\u0637\u0628\u064a\u0642\u00bb.", "\u0627\u0631\u062c\u0639 \u0644\u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629 \u0648\u0627\u0636\u063a\u0637 \u00ab\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u00bb. \u0639\u0646\u062f\u0645\u0627 \u064a\u0633\u0623\u0644\u0643 Safari \u0627\u0636\u063a\u0637 \u00ab\u0633\u0645\u0627\u062d\u00bb.", "\u0645\u0627 \u0632\u0627\u0644 \u0645\u062d\u0638\u0648\u0631\u064b\u0627\u061f \u0627\u0636\u063a\u0637 aA \u0641\u064a \u0634\u0631\u064a\u0637 \u0627\u0644\u0639\u0646\u0648\u0627\u0646 > \u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0645\u0648\u0642\u0639 \u0627\u0644\u0648\u064a\u0628 > \u0627\u0644\u0645\u0648\u0642\u0639 > \u0633\u0645\u0627\u062d."], "android": ["\u0627\u0633\u062d\u0628 \u0645\u0646 \u0623\u0639\u0644\u0649 \u0627\u0644\u0634\u0627\u0634\u0629 \u0648\u0634\u063a\u0651\u0644 \u00ab\u0627\u0644\u0645\u0648\u0642\u0639\u00bb.", "\u0627\u0641\u062a\u062d \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a > \u0627\u0644\u062a\u0637\u0628\u064a\u0642\u0627\u062a > Chrome > \u0627\u0644\u0623\u0630\u0648\u0646\u0627\u062a > \u0627\u0644\u0645\u0648\u0642\u0639 \u0648\u0627\u062e\u062a\u0631 \u00ab\u0627\u0644\u0633\u0645\u0627\u062d \u0623\u062b\u0646\u0627\u0621 \u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u0627\u0644\u062a\u0637\u0628\u064a\u0642 \u0641\u0642\u0637\u00bb.", "\u0627\u0631\u062c\u0639 \u0644\u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629 \u0648\u0627\u0636\u063a\u0637 \u00ab\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649\u00bb. \u0639\u0646\u062f\u0645\u0627 \u064a\u0633\u0623\u0644\u0643 Chrome \u0627\u0636\u063a\u0637 \u00ab\u0633\u0645\u0627\u062d\u00bb.", "\u0645\u0627 \u0632\u0627\u0644 \u0645\u062d\u0638\u0648\u0631\u064b\u0627\u061f \u0627\u0636\u063a\u0637 \u0631\u0645\u0632 \u0627\u0644\u0642\u0641\u0644 \u0628\u062c\u0648\u0627\u0631 \u0627\u0644\u0639\u0646\u0648\u0627\u0646 > \u0627\u0644\u0623\u0630\u0648\u0646\u0627\u062a > \u0627\u0644\u0645\u0648\u0642\u0639 > \u0633\u0645\u0627\u062d."], "inapp": ["\u0627\u0636\u063a\u0637 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0641\u064a \u0632\u0627\u0648\u064a\u0629 \u0627\u0644\u0634\u0627\u0634\u0629.", "\u0627\u062e\u062a\u0631 \u00ab\u0641\u062a\u062d \u0641\u064a \u0627\u0644\u0645\u062a\u0635\u0641\u062d\u00bb (Chrome \u0623\u0648 Safari).", "\u0627\u0645\u0633\u062d \u0631\u0645\u0632 QR \u0639\u0644\u0649 \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649."]}, "weak": {"ios": ["\u0634\u063a\u0651\u0644 \u00ab\u062e\u062f\u0645\u0627\u062a \u0627\u0644\u0645\u0648\u0642\u0639\u00bb \u0645\u0646 \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a > \u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629 \u0648\u0627\u0644\u0623\u0645\u0646.", "\u0627\u0642\u062a\u0631\u0628 \u0645\u0646 \u0646\u0627\u0641\u0630\u0629 \u0623\u0648 \u0628\u0627\u0628.", "\u0634\u063a\u0651\u0644 \u0627\u0644\u0648\u0627\u064a \u0641\u0627\u064a\u060c \u0641\u0647\u0648 \u064a\u062d\u0633\u0651\u0646 \u062a\u062d\u062f\u064a\u062f \u0627\u0644\u0645\u0648\u0642\u0639 \u062f\u0627\u062e\u0644 \u0627\u0644\u0645\u0628\u0646\u0649 \u062d\u062a\u0649 \u0644\u0648 \u0644\u0645 \u062a\u0643\u0646 \u0645\u062a\u0635\u0644\u064b\u0627."], "android": ["\u0634\u063a\u0651\u0644 \u00ab\u0627\u0644\u0645\u0648\u0642\u0639\u00bb (GPS) \u0645\u0646 \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0627\u0644\u0633\u0631\u064a\u0639\u0629 \u0641\u064a \u0647\u0627\u062a\u0641\u0643.", "\u0627\u0642\u062a\u0631\u0628 \u0645\u0646 \u0646\u0627\u0641\u0630\u0629 \u0623\u0648 \u0628\u0627\u0628.", "\u0634\u063a\u0651\u0644 \u0627\u0644\u0648\u0627\u064a \u0641\u0627\u064a\u060c \u0641\u0647\u0648 \u064a\u062d\u0633\u0651\u0646 \u062a\u062d\u062f\u064a\u062f \u0627\u0644\u0645\u0648\u0642\u0639 \u062f\u0627\u062e\u0644 \u0627\u0644\u0645\u0628\u0646\u0649 \u062d\u062a\u0649 \u0644\u0648 \u0644\u0645 \u062a\u0643\u0646 \u0645\u062a\u0635\u0644\u064b\u0627."], "inapp": ["\u0627\u0636\u063a\u0637 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0641\u064a \u0632\u0627\u0648\u064a\u0629 \u0627\u0644\u0634\u0627\u0634\u0629.", "\u0627\u062e\u062a\u0631 \u00ab\u0641\u062a\u062d \u0641\u064a \u0627\u0644\u0645\u062a\u0635\u0641\u062d\u00bb (Chrome \u0623\u0648 Safari).", "\u0627\u0645\u0633\u062d \u0631\u0645\u0632 QR \u0639\u0644\u0649 \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649."]}};

  var IN_APP = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|GSA\//i;
  var RETRYABLE = { NETWORK: "NETWORK_RETRY", BUSY: "BUSY_RETRY", SERVER_ERROR: "SERVER_RETRY" };

  var $ = function (i) { return document.getElementById(i); };
  var el = { clock: $("clock"), sub: $("sub"), welcome: $("welcome"), sid: $("sid"), save: $("save"),
    change: $("change"), msg: $("msg"), name: $("name"), namebox: $("namebox"),
    gate: $("gate"), gateTitle: $("gateTitle"), gateText: $("gateText"), gateTitleAr: $("gateTitleAr"), gateTextAr: $("gateTextAr"), gateStepsAr: $("gateStepsAr"),
    gateHelpTitleAr: $("gateHelpTitleAr"), gateMsgAr: $("gateMsgAr"), gateBtn: $("gateBtn"), gateHelp: $("gateHelp"),
    gateGuide: $("gateGuide"),
    gateHelpTitle: $("gateHelpTitle"), gateSteps: $("gateSteps"), gateMsg: $("gateMsg"), gateSkipBox: $("gateSkipBox"), gateSkip: $("gateSkip"),
    form: $("form"), done: $("done"), doneName: $("doneName"), doneTime: $("doneTime"), doneNote: $("doneNote"),
    busy: $("busy"), spin: $("spin"), busyStep: $("busyStep"), busyWarn: $("busyWarn"), busyErr: $("busyErr"), busyRetry: $("busyRetry"),
    busyAlert: $("busyAlert"), busyStepAr: $("busyStepAr"), busyWarnAr: $("busyWarnAr"), busyErrAr: $("busyErrAr"),
    busyNext: $("busyNext"), busyNextAr: $("busyNextAr"), msgAr: $("msgAr") };
  var st = { secret: null, fp: null, id: null, name: "", recognized: false, ticket: null, ticketExp: 0,
    closeMs: 0, offset: 0, busy: false, dead: false, done: false,
    view: "none", perm: "unknown", fix: null, geoFail: null, geoAttempts: 0, geoFails: 0, skipped: false, acquiring: false, noPrompt: false, closing: false,
    run: 0, lastKind: "attend", wd: null, wl: null, sess: "", pend: null, rt: null, retryAt: 0 };

  // ar: the Arabic line shown under the English one (optional).
  function say(text, kind, ar) {
    el.msg.textContent = text || ""; el.msg.className = (kind || "info") + (ar ? " has-ar" : "");
    el.msgAr.textContent = ar || ""; el.msgAr.className = kind || "info";
  }
  function fmt(tpl, id) { return tpl.replace("{id}", id || ""); }
  var tf = new Intl.DateTimeFormat("en-GB", { timeZone: CFG.TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  function srvNow() { return Date.now() + st.offset; }

  // ---------- device identity: localStorage + cookie + IndexedDB ----------
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return localStorage.getItem(k) === v; } catch (e) { return false; } }
  function ckGet(k) { var m = document.cookie.match(new RegExp("(?:^|; )" + k + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : null; }
  function ckSet(k, v) {
    try {
      document.cookie = k + "=" + encodeURIComponent(v) + ";max-age=63072000;path=/;SameSite=Lax" + (location.protocol === "https:" ? ";Secure" : "");
      return ckGet(k) === v;
    } catch (e) { return false; }
  }
  function idb() {
    return new Promise(function (res, rej) {
      try {
        var r = indexedDB.open("att_dev", 1);
        r.onupgradeneeded = function () { r.result.createObjectStore("kv"); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    });
  }
  function idbGet(k) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var q = db.transaction("kv").objectStore("kv").get(k);
        q.onsuccess = function () { res(q.result == null ? null : q.result); };
        q.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function idbSet(k, v) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k);
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { res(false); };
      });
    }).catch(function () { return false; });
  }
  // Persist k=v to all stores; resolves to number of stores that kept it.
  function saveAll(k, v) {
    return idbSet(k, v).then(function (a) { return [lsSet(k, v), ckSet(k, v), a].filter(Boolean).length; });
  }
  function loadAll(k) {
    return idbGet(k).then(function (a) { return lsGet(k) || ckGet(k) || a || null; });
  }
  var HEX64 = /^[0-9a-f]{64}$/;
  function initDevice() {
    return loadAll("att_secret").then(function (s) {
      if (!HEX64.test(s || "")) { s = hex(crypto.getRandomValues(new Uint8Array(32))); }
      st.secret = s;
      return saveAll("att_secret", s);
    }).then(function (n) {
      if (n === 0) throw new Error("NO_STORAGE");
      return loadAll("att_id");
    }).then(function (id) {
      if (id && CFG.ID_REGEX.test(id)) { st.id = id; st.recognized = true; saveAll("att_id", id); }
      return loadAll("att_name");
    }).then(function (n) { if (st.recognized && n) st.name = String(n).slice(0, 60); });
  }
  // Spec 4: fp = SHA-256 hex of screen|tz|lang|hwConcurrency|webglRenderer.
  // ASSUMPTION: "screen" = widthxheight (CSS px).
  function webglRenderer() {
    try {
      var c = document.createElement("canvas"), g = c.getContext("webgl") || c.getContext("experimental-webgl");
      if (!g) return "na";
      var x = g.getExtension("WEBGL_debug_renderer_info");
      return String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER) || "na");
    } catch (e) { return "na"; }
  }
  function fingerprint() {
    var raw = [screen.width + "x" + screen.height, Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language,
      navigator.hardwareConcurrency, webglRenderer()].join("|");
    if (window.crypto && crypto.subtle) {
      return crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)).then(hex).catch(function () { return "na"; });
    }
    return Promise.resolve("na");
  }

  // ---------- geolocation ----------
  // The page keeps the REASON a fix failed (the server used to see only "denied"):
  // PERMISSION_DENIED | POSITION_UNAVAILABLE | TIMEOUT | UNSUPPORTED | INSECURE_CONTEXT  (+ USER_SKIPPED when the student continues without).
  var GEO_REASON = { 1: "PERMISSION_DENIED", 2: "POSITION_UNAVAILABLE", 3: "TIMEOUT" };
  function permState() {
    try {
      if (navigator.permissions && navigator.permissions.query) {
        return navigator.permissions.query({ name: "geolocation" }).then(function (s) { return s.state || "unknown"; }, function () { return "unknown"; });
      }
    } catch (e) {}
    return Promise.resolve("unknown");
  }
  // One getCurrentPosition call -> {ok:true,pos} | {ok:false,reason}.
  // Every try has a hard stop (2026-11-19, D24): some browsers (in-app browsers, a dismissed or hidden question) never answer at all,
  // and the page must never wait forever. guard = permission already granted: stop shortly after the browser's own timeout;
  // otherwise allow extra time, because the student may still be reading the browser's question.
  function getFix(o, guard) {
    return new Promise(function (res) {
      if (window.isSecureContext === false) return res({ ok: false, reason: "INSECURE_CONTEXT" });
      if (!navigator.geolocation) return res({ ok: false, reason: "UNSUPPORTED" });
      var done = false, gt = null;
      function fin(r) { if (done) return; done = true; if (gt) clearTimeout(gt); res(r); }
      gt = setTimeout(function () { fin({ ok: false, reason: "TIMEOUT" }); }, o.timeout + (guard ? 5000 : K.PROMPT_SLACK_MS));
      try {
        navigator.geolocation.getCurrentPosition(function (p) {
          fin({ ok: true, pos: { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: Date.now() } });
        }, function (e) {
          fin({ ok: false, reason: GEO_REASON[e && e.code] || "POSITION_UNAVAILABLE" });
        }, { enableHighAccuracy: !!o.high, maximumAge: o.maxAge, timeout: o.timeout });
      } catch (e) { fin({ ok: false, reason: "UNSUPPORTED" }); }
    });
  }
  // Stage 1: GPS-quality fix. Stage 2 (only after a timeout / unavailable): any recent coarse fix. A real denial stops at once.
  function acquire(guard) {
    return getFix({ high: true, timeout: K.GEO_HIGH_TIMEOUT_MS, maxAge: 0 }, guard).then(function (r) {
      if (r.ok || r.reason === "PERMISSION_DENIED" || r.reason === "UNSUPPORTED" || r.reason === "INSECURE_CONTEXT") return r;
      return getFix({ high: false, timeout: K.GEO_LOW_TIMEOUT_MS, maxAge: K.GEO_MAX_AGE_MS }, guard);
    });
  }
  function fixFresh() { return !!st.fix && Date.now() - st.fix.ts <= K.GEO_MAX_AGE_MS; }
  function refreshPerm() { return permState().then(function (s) { st.perm = s; return s; }); }
  // What the server receives (contract 4.1): coordinates, or {denied:true, reason}.
  function geoPayload() {
    if (st.fix) return { lat: st.fix.lat, lng: st.fix.lng, acc: st.fix.acc };
    return { denied: true, reason: st.skipped ? "USER_SKIPPED" : ((st.geoFail && st.geoFail.reason) || "PERMISSION_DENIED") };
  }
  function diag() {
    var d = { perm: st.perm, attempts: st.geoAttempts, online: navigator.onLine !== false, inapp: IN_APP.test(navigator.userAgent || ""), noprompt: !!st.noPrompt };
    if (!st.fix && st.geoFail) d.fail_reason = st.geoFail.reason;   // additive (see HANDOFF-S1): why the skipped/failed fix failed
    return d;
  }

  // ---------- ticket + countdown ----------
  function fetchTicket(sess, tok) {
    var t0 = Date.now();
    return api.call("att_ticket", { session_id: sess, token: tok }).then(function (r) {
      var t1 = Date.now();
      if (!r.ok) return r;
      if (r.server_utc) st.offset = Date.parse(r.server_utc) - (t0 + t1) / 2;
      st.ticket = r.ticket;
      // Trust the server's own expiry (server clock) so a config/server mismatch can't make the page lie about the countdown.
      st.ticketExp = (isFinite(Number(r.expires_at)) && Number(r.expires_at) > 0) ? Number(r.expires_at) : srvNow() + CFG.TICKET_SEC * 1000;
      st.closeMs = Date.parse(r.close_utc);
      return r;
    });
  }
  function mmss(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return ("0" + Math.floor(s / 60)).slice(-2) + ":" + ("0" + (s % 60)).slice(-2); }
  function kill(msg, ar) {
    st.dead = true; st.busy = false; clearTimeout(st.wd); hideBusy(); unlock();
    el.save.disabled = true; el.change.disabled = true; el.gateBtn.disabled = true; el.gateSkip.disabled = true;
    if (st.view === "gate") view("none");
    if (msg) say(msg, "err", ar);
  }
  function tick() {
    if (!st.closeMs) return;
    var left = st.closeMs - srvNow();
    el.clock.textContent = mmss(left);
    if (st.retryAt && st.busy) nextLine();
    if (st.dead || st.done) return;
    // A check-in that is still being saved (or retried) is allowed to finish: the server's late grace decides, not our countdown.
    if (left <= 0 && st.busy) { el.sub.textContent = "Still saving your check-in\u2026"; return; }
    if (left <= 0) { el.sub.textContent = ""; return closedOrExtended(); }
    // A request already in flight is allowed to finish: the server decides, not our countdown.
    if (st.ticketExp <= srvNow() && !st.busy) { el.sub.textContent = ""; return kill(MESSAGES.QR_EXPIRED, AR.QR_EXPIRED); }
    el.sub.textContent = "QR valid " + mmss(st.ticketExp - srvNow());
  }

  // Our countdown ended. The instructor may have added time ("+2 minutes") after this page got its ticket: ask the server once.
  // More time means a new scan (the ticket ended at the old close time); otherwise attendance really is closed.
  function closedOrExtended() {
    if (st.closing) return;
    st.closing = true; setBtns();
    function closed() { if (!st.dead && !st.done && !st.busy) kill(MESSAGES.SESSION_CLOSED, AR.SESSION_CLOSED); }
    var q; try { q = api.call("att_status", { session_id: st.sess }); } catch (e) { q = null; }
    if (!q || !q.then) return closed();
    q.then(function (r) {
      if (st.dead || st.done || st.busy) return;
      if (r && r.ok && r.status === "open" && Date.parse(r.close_utc) > st.closeMs + 1000) return kill(MESSAGES.EXTENDED, AR.EXTENDED);
      closed();
    }, closed);
  }

  // ---------- views: gate -> form -> done ----------
  function view(name) {
    st.view = name;
    el.gate.hidden = name !== "gate"; el.form.hidden = name !== "form"; el.done.hidden = name !== "done";
  }
  function platform() {
    var ua = navigator.userAgent || "";
    if (IN_APP.test(ua)) return "inapp";
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
    if (/Android/i.test(ua)) return "android";
    return "other";
  }
  function setSteps(list, listAr) {
    el.gateSteps.textContent = ""; el.gateStepsAr.textContent = "";
    list.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; el.gateSteps.appendChild(li); });
    (listAr || []).forEach(function (t) { var li = document.createElement("li"); li.textContent = t; el.gateStepsAr.appendChild(li); });
    el.gateStepsAr.hidden = !(listAr && listAr.length);
  }
  // mode: ask | working | denied | weak | unsupported
  function gateUi(mode) {
    var p = platform(), device = mode === "denied" && st.noPrompt;
    // Help only once the student has tried several times with nothing back (they are not seeing the question or it is blocked).
    var help = (mode === "denied" || mode === "weak") && st.geoFails >= K.HELP_AFTER_FAILS;
    var guide = help && (p === "ios" || p === "android") && (mode === "denied" || (st.geoFail && st.geoFail.reason === "TIMEOUT"));
    var T = { ask: [MESSAGES.GATE_ASK_T, MESSAGES.GATE_ASK], working: [MESSAGES.GATE_WORK_T, MESSAGES.GATE_WORK],
      denied: device ? [MESSAGES.GATE_DEVICE_T, MESSAGES.GATE_DEVICE] : [MESSAGES.GATE_DENIED_T, MESSAGES.GATE_DENIED], weak: [MESSAGES.GATE_WEAK_T, MESSAGES.GATE_WEAK],
      unsupported: [MESSAGES.GATE_UNSUP_T, MESSAGES.GATE_UNSUP] }[mode];
    var TA = { ask: [AR.GATE_ASK_T, AR.GATE_ASK], working: [AR.GATE_WORK_T, AR.GATE_WORK], denied: device ? [AR.GATE_DEVICE_T, AR.GATE_DEVICE] : [AR.GATE_DENIED_T, AR.GATE_DENIED],
      weak: [AR.GATE_WEAK_T, AR.GATE_WEAK], unsupported: [AR.GATE_UNSUP_T, AR.GATE_UNSUP] }[mode];
    el.gateTitle.textContent = T[0]; el.gateText.textContent = T[1];
    el.gateTitleAr.textContent = TA[0]; el.gateTextAr.textContent = TA[1];
    el.gateBtn.hidden = mode === "unsupported";
    el.gateBtn.disabled = mode === "working" || st.dead;
    el.gateBtn.textContent = mode === "working" ? "Finding your location\u2026  \u00b7  " + AR.BTN_WORK : (mode === "ask" ? "Allow location  \u00b7  " + AR.BTN_ALLOW : "Try again  \u00b7  " + AR.BTN_AGAIN);
    el.gateHelp.hidden = !help;
    if (help) {
      var kind = device ? "device" : mode === "denied" ? "blocked" : "weak";
      el.gateHelpTitle.textContent = mode === "denied" ? MESSAGES.HELP_BLOCKED : MESSAGES.HELP_WEAK;
      el.gateHelpTitleAr.textContent = mode === "denied" ? AR.HELP_BLOCKED : AR.HELP_WEAK;
      setSteps(STEPS[kind][p], STEPS_AR[kind][p]);
    }
    showGuide(guide, p);
    var failed = (mode === "denied" || mode === "weak") && st.geoFails > 0;
    el.gateMsg.textContent = failed ? MESSAGES.GATE_FAIL_1 : ""; el.gateMsgAr.textContent = failed ? AR.GATE_FAIL_1 : "";
    el.gateSkipBox.hidden = !(st.geoFails >= K.GEO_SKIP_AFTER_FAILS || mode === "unsupported" || st.longTry);
  }
  // The drawn iPhone / Android screens (location-help.js). Built once; the tab of the student's own phone is open first.
  function showGuide(on, p) {
    if (!el.gateGuide) return;
    if (on && !el.gateGuide.firstChild && window.ATT_LOC_HELP) { el.gateGuide.innerHTML = window.ATT_LOC_HELP.html(p); window.ATT_LOC_HELP.bind(el.gateGuide); }
    el.gateGuide.hidden = !(on && el.gateGuide.firstChild);
  }
  function enterForm() {
    view("form"); render(); el.save.disabled = st.dead; say("", "info"); tick();
  }
  function startGate() {
    view("gate");
    return refreshPerm().then(function (s) {
      watchPerm();
      if (s === "granted") return gateAttempt(true);   // already allowed: no tap needed, nothing to ask
      gateUi(s === "denied" ? "denied" : "ask");
    });
  }
  // A tap (or a silent attempt when permission is already granted).
  function gateAttempt(guard) {
    if (st.dead || st.acquiring || st.view !== "gate") return Promise.resolve();
    st.acquiring = true; st.geoAttempts++; st.longTry = false;
    var t0 = Date.now(), before = st.perm;
    gateUi("working");
    // Still waiting after a while (no question on screen, no answer): let the student continue without location (D24).
    var lt = setTimeout(function () { if (st.acquiring && st.view === "gate") { st.longTry = true; el.gateSkipBox.hidden = false; } }, K.SKIP_WHILE_WORKING_MS);
    return acquire(guard).then(function (r) {
      st.acquiring = false; clearTimeout(lt); st.longTry = false;
      // Refused in under a second while the browser had NOT recorded a "Block" for this site: the student was never asked.
      // Location is off for the browser itself (phone settings). Show how to turn it on; it is reported as such, not as a refusal.
      st.noPrompt = !r.ok && r.reason === "PERMISSION_DENIED" && before !== "denied" && Date.now() - t0 < 1000;
      refreshPerm();
      if (st.dead) return;
      if (r.ok) { st.fix = r.pos; st.geoFail = null; st.skipped = false; return enterForm(); }
      st.geoFail = { reason: r.reason }; st.geoFails++;
      gateUi(r.reason === "PERMISSION_DENIED" ? "denied" : (r.reason === "UNSUPPORTED" || r.reason === "INSECURE_CONTEXT") ? "unsupported" : "weak");
    });
  }
  function skipLocation() {
    if (st.dead || st.view !== "gate") return;
    if (st.acquiring && !st.geoFail) st.geoFail = { reason: "TIMEOUT" };   // skipped while a try was still waiting for the browser
    st.skipped = true; enterForm();
  }
  // If the student flips the setting (or comes back from the settings screen) while the gate is open, continue by itself.
  var permWatched = false;
  function watchPerm() {
    if (permWatched) return; permWatched = true;
    try {
      navigator.permissions.query({ name: "geolocation" }).then(function (s) {
        s.addEventListener("change", function () { st.perm = s.state; if (s.state === "granted" && st.view === "gate" && !st.acquiring) gateAttempt(true); });
      }).catch(function () {});
    } catch (e) {}
  }
  function onVisible() {
    if (!document.hidden && st.rt && Date.now() >= st.retryAt - 1000) fireRetry();   // the phone was locked during the wait: try at once
    if (document.hidden || st.view !== "gate" || st.acquiring || st.dead) return;
    refreshPerm().then(function (s) { if (s === "granted" && st.view === "gate" && !st.acquiring) gateAttempt(true); });
  }

  // ---------- form UI ----------
  function render() {
    el.sid.value = st.id || el.sid.value;
    el.sid.readOnly = st.recognized;
    el.welcome.textContent = st.recognized ? "Welcome, " + (st.name || st.id) : "";
    el.change.hidden = true;   // D28: no phone-change requests any more; a registered student can check in from any browser
    el.namebox.hidden = st.recognized;
  }
  function readId() { var v = el.sid.value.trim(); return CFG.ID_REGEX.test(v) ? v : null; }
  function setBtns() { [el.save, el.change].forEach(function (x) { x.disabled = st.busy || st.dead || st.done || st.closing; }); }
  // D28: a private tab (or an in-app browser that keeps nothing) is refused. Only signals that cannot come from a normal tab count:
  // Safari / every iOS browser rejects storage.getDirectory() with "unknown transient reason" in a private tab; Firefox rejects it with
  // "Security error" in a private window. Chrome on Android has no reliable signal (only a timing guess that misfires), so it is not
  // refused here: its private tab is a new browser key, which the server's "possibly the same phone" rule covers.
  function detectPrivate() {
    return new Promise(function (res) {
      var done = false; function fin(v) { if (!done) { done = true; res(!!v); } }
      setTimeout(function () { fin(false); }, 2500);
      try {
        var stg = navigator.storage, ua = navigator.userAgent || "";
        if (!stg || typeof stg.getDirectory !== "function") return fin(false);
        stg.getDirectory().then(function () { fin(false); }, function (e) {
          var m = String((e && e.message) || e || "");
          fin(/unknown transient reason/i.test(m) || (/Firefox\//.test(ua) && /security error/i.test(m)));
        });
      } catch (e) { fin(false); }
    });
  }
  function errMsg(r, id) {
    if (r.code === "SESSION_CLOSED") { kill(MESSAGES.SESSION_CLOSED, AR.SESSION_CLOSED); return; }
    if (r.code === "TICKET_EXPIRED" || r.code === "TOKEN_EXPIRED") { kill(MESSAGES.QR_EXPIRED, AR.QR_EXPIRED); return; }
    var own = st.recognized ? st.id : id;
    if (r.code === "UNKNOWN_STUDENT") firstTime();
    say(fmt(MESSAGES[r.code] || (r.code === "NETWORK" ? MESSAGES.NETWORK : MESSAGES.GENERIC), own), "err", AR[r.code] || "");
  }
  // The server does not know this ID, so this is a first registration, even if this phone remembered the student (their record was
  // removed or changed since). Drop the greeting, keep what is known in editable fields, and forget the stale memory. Nothing is
  // registered until the student has seen the ID and name and tapped SAVE ATTENDANCE again.
  function firstTime() {
    if (st.recognized) {
      el.sid.value = st.id;
      if (!el.name.value) el.name.value = st.name;
      st.recognized = false; st.id = null; st.name = "";
      saveAll("att_id", ""); saveAll("att_name", "");
    }
    render();
    if (!el.name.value) { try { el.name.focus(); } catch (e) {} }
  }
  function success(r) {
    st.done = true;
    if (r.name) { st.name = String(r.name).slice(0, 60); saveAll("att_name", st.name); render(); }
    el.save.classList.add("ok"); el.save.textContent = "\u2713 Saved"; setBtns();
    el.clock.hidden = true; el.sub.hidden = true;
    el.doneName.textContent = st.name ? "Welcome, " + st.name : "";
    el.doneTime.textContent = "Recorded at " + (r.server_utc ? tf.format(new Date(r.server_utc)) : tf.format(new Date(srvNow())));
    el.doneNote.textContent = st.fix ? "" : MESSAGES.GEO_NOTE;
    say("", "info"); view("done");
  }

  // ---------- blocking overlay: from tap to server answer ----------
  // Steps shown while a request is on its way: [English, Arabic].
  var STEP = { loc: ["Checking location\u2026", AR.LOCATING], dev: ["Verifying device\u2026", AR.DEVICE], reg: ["Registering\u2026", AR.REGISTERING],
    save: ["Saving attendance\u2026", AR.SAVING], req: ["Sending request\u2026", AR.SENDING] };
  function stepText(k, n) {
    var t = STEP[k] || STEP.save;
    return n ? [t[0] + " (try " + (n + 1) + ")", t[1] + " " + AR.TRY_N.replace("{n}", n + 1)] : t;
  }
  function showBusy(k, n) {
    var t = stepText(k, n);
    el.busy.hidden = false; el.busy.className = "saving"; el.spin.hidden = false; el.busyAlert.hidden = true;
    el.busyStep.textContent = t[0]; el.busyStepAr.textContent = t[1];
    el.busyWarn.hidden = false; el.busyWarn.textContent = MESSAGES.DONT_CLOSE; el.busyWarnAr.textContent = AR.DONT_CLOSE;
    el.busyErr.hidden = true; el.busyErrAr.hidden = true; el.busyNext.hidden = true; el.busyNextAr.hidden = true; el.busyRetry.hidden = true;
    try { el.busy.focus(); } catch (e) {}
  }
  function setStep(k) { if (st.busy && el.busyRetry.hidden) { var t = stepText(k, st.pend && st.pend.n); el.busyStep.textContent = t[0]; el.busyStepAr.textContent = t[1]; } }
  // Waiting between two automatic tries: the overlay turns amber and says plainly, in both languages, that NOTHING is saved yet.
  function showWaiting(key) {
    el.busy.hidden = false; el.busy.className = "waiting"; el.spin.hidden = true; el.busyAlert.hidden = false;
    el.busyStep.textContent = MESSAGES.NOT_SAVED_T; el.busyStepAr.textContent = AR.NOT_SAVED_T;
    el.busyWarn.hidden = false; el.busyWarn.textContent = MESSAGES.STAY; el.busyWarnAr.textContent = AR.STAY;
    el.busyErr.textContent = MESSAGES[key] || MESSAGES.AUTO_SERVER; el.busyErr.hidden = false;
    el.busyErrAr.textContent = AR[key] || AR.AUTO_SERVER; el.busyErrAr.hidden = false;
    el.busyRetry.textContent = MESSAGES.TRY_NOW + "  \u00b7  " + AR.TRY_NOW; el.busyRetry.hidden = false;
    el.busyNext.hidden = false; el.busyNextAr.hidden = false; nextLine();
  }
  function nextLine() {
    var s = Math.max(0, Math.ceil((st.retryAt - Date.now()) / 1000)), n = ((st.pend && st.pend.n) || 0) + 2;
    el.busyNext.textContent = MESSAGES.RETRY_IN.replace("{s}", s).replace("{n}", n);
    el.busyNextAr.textContent = AR.RETRY_IN.replace("{s}", s).replace("{n}", n);
  }
  function hideBusy() { el.busy.hidden = true; el.busy.className = ""; }
  function lock() {
    try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { if (st.busy) st.wl = l; else { try { l.release(); } catch (e) {} } }).catch(function () {}); } catch (e) {}
  }
  function unlock() { try { if (st.wl) st.wl.release(); } catch (e) {} st.wl = null; }
  function begin(k) {
    st.busy = true; setBtns(); say("", "info"); showBusy(k); lock();
  }
  // No answer within SUBMIT_WATCHDOG_MS: the request may still arrive (its late "recorded" is honoured), but a new try is scheduled.
  function armWatchdog() {
    clearTimeout(st.wd);
    st.wd = setTimeout(function () { if (st.busy && !st.done && !st.dead && st.pend && !st.rt) autoRetry("UNCONFIRMED"); }, K.SUBMIT_WATCHDOG_MS);
  }
  function end() { clearTimeout(st.wd); clearTimeout(st.rt); st.rt = null; st.retryAt = 0; st.busy = false; hideBusy(); unlock(); setBtns(); }

  // ---------- the pending check-in: re-sent as-is on every try, kept on the phone so a reload resumes it ----------
  // Same ticket, same location and fingerprint every time: retrying never waits for GPS again, and the server de-duplicates.
  function deadline(kind) {
    var close = isFinite(st.closeMs) && st.closeMs > 0 ? st.closeMs : Infinity;
    if (kind === "change") return st.ticketExp - 2000;                                  // device requests get no late grace
    return Math.min(st.ticketExp, close) + K.LATE_GRACE_MS - K.DEADLINE_MARGIN_MS;      // the server's late grace (ATT_C.LATE_GRACE_SEC)
  }
  function savePend() {
    if (!st.pend || st.pend.kind === "change") return;
    var P = st.pend;
    lsSet(PEND_KEY, JSON.stringify({ v: 1, s: st.sess, ticket: st.ticket, ticketExp: st.ticketExp, closeMs: st.closeMs, offset: st.offset,
      kind: P.kind, id: P.id, name: P.name || "", c: P.c, n: P.n || 0 }));
  }
  function clearPend() { st.pend = null; lsSet(PEND_KEY, ""); try { document.title = TITLE; } catch (e) {} }
  function loadPend(sess) {
    var p = null; try { p = JSON.parse(lsGet(PEND_KEY) || "null"); } catch (e) { p = null; }
    if (!p || p.v !== 1 || p.s !== sess || !p.ticket || !p.id || !p.c || (p.kind !== "attend" && p.kind !== "signup")) { if (p) lsSet(PEND_KEY, ""); return null; }
    return p;
  }
  function markPending() { try { document.title = MESSAGES.TAB_PENDING.replace(" - ", " / " + AR.TAB_PENDING + " - "); } catch (e) {} }

  // Retryable problem (busy, no connection, server error, no answer): try again by itself until the deadline, with growing waits.
  function autoRetry(key) {
    if (st.done || st.dead || !st.pend) return;
    clearTimeout(st.wd); clearTimeout(st.rt);
    var left = deadline(st.pend.kind) - srvNow();
    if (!(left > 0)) return giveUp();
    var n = st.pend.n || 0, d = K.RETRY_DELAYS_MS[Math.min(n, K.RETRY_DELAYS_MS.length - 1)];
    d = Math.max(500, Math.min(Math.round(d * (0.75 + Math.random() * 0.5)), left));   // random spread so a whole class doesn't retry in step
    st.retryAt = Date.now() + d;
    showWaiting(key);
    st.rt = setTimeout(fireRetry, d);
  }
  function fireRetry() {
    clearTimeout(st.rt); st.rt = null; st.retryAt = 0;
    if (st.done || st.dead || !st.pend) return;
    if (!(deadline(st.pend.kind) - srvNow() > 0)) return giveUp();
    st.pend.n = (st.pend.n || 0) + 1; savePend();
    attempt();
  }
  function giveUp() {
    var id = st.pend ? st.pend.id : st.id;
    clearPend(); end();
    kill(fmt(MESSAGES.GAVE_UP, id), fmt(AR.GAVE_UP, id));
  }
  function attempt() {
    var my = ++st.run;
    st.busy = true; setBtns(); lock();
    showBusy(st.pend.kind === "change" ? "req" : "save", st.pend.n);
    return send(my).catch(function () { if (my === st.run && !st.done) autoRetry("AUTO_SERVER"); });
  }
  function retry() { if (st.rt) fireRetry(); }   // "Try now": skip the wait

  // ---------- flows ----------
  function guard() {
    if (st.dead || st.busy || st.done) return false;
    if (!st.ticket || st.ticketExp <= srvNow()) { kill(MESSAGES.QR_EXPIRED, AR.QR_EXPIRED); return false; }
    return true;
  }
  function pAttend(id, c) { return { ticket: st.ticket, student_id: id, secret: st.secret, fp: c.fp, geo: c.geo, diag: diag() }; }
  function pSignup(id, c) { var p = pAttend(id, c), n = st.pend && st.pend.name; if (n) p.name = n; return p; }
  function pChange(id, c) { return { ticket: st.ticket, student_id: id, new_secret: st.secret, fp: c.fp }; }
  // Make sure a recent fix exists at submit time. Failure never blocks the check-in: it is sent with its reason.
  function ensureFix(need) {
    if (!need || fixFresh()) return Promise.resolve();
    if (st.skipped && !st.fix) {
      // "Continue without location" was tapped. Ask ONE more time at save, when that can still work: the student turned location on
      // meanwhile (granted), or the earlier refusal was not a recorded "Block" (the browser can still show its question). A site the
      // browser has blocked, or a phone that simply found no signal, is not asked again: that would only add a wait.
      return refreshPerm().then(function (s) {
        var refused = !!st.geoFail && st.geoFail.reason === "PERMISSION_DENIED";
        if (s !== "granted" && !(refused && s !== "denied")) return;
        st.geoAttempts++;
        return acquire(s === "granted").then(function (r) {
          if (r.ok) { st.fix = r.pos; st.geoFail = null; st.skipped = false; st.noPrompt = false; }
        });
      });
    }
    return acquire(st.perm === "granted").then(function (r) {
      if (r.ok) { st.fix = r.pos; st.geoFail = null; } else st.geoFail = { reason: r.reason };   // an older fix, if any, is still used
    });
  }
  // A failed answer: retryable problems keep the overlay and retry by themselves (never claim success); anything else is final.
  function fail(r, id, my) {
    if (my !== st.run || st.done) return;
    var k = RETRYABLE[r.code];
    if (k) return autoRetry(k);
    clearPend(); end(); errMsg(r, id);
  }
  function finishAttend(r, id, my) {
    if (st.done) return;
    if (!r.ok) return fail(r, id, my);
    clearPend(); end();         // also covers a late "recorded" answer for an attempt that was already retried or given up on
    st.dead = false; st.id = id; st.recognized = true; saveAll("att_id", id); success(r);
  }
  function doAttend(id, c, my) {
    setStep("save");
    return api.call("att_attend", pAttend(id, c)).then(function (r) { return finishAttend(r, id, my); });
  }
  // One try of the pending request (st.pend).
  function send(my) {
    var P = st.pend, id = P.id, c = P.c;
    armWatchdog();
    if (P.kind === "change") {
      return api.call("att_change_device", pChange(id, c)).then(function (r) {
        if (!r.ok) return fail(r, id, my);
        if (my !== st.run) return;
        clearPend(); end(); el.change.hidden = true; el.save.hidden = false; say(MESSAGES.CHANGE_PENDING, "info"); el.save.disabled = true;
      });
    }
    if (P.kind === "signup") {
      setStep("reg");
      return api.call("att_signup", pSignup(id, c)).then(function (r) {
        if (!r.ok) return fail(r, id, my);
        if (my !== st.run || st.done) return;    // a newer try is already on its way
        st.id = id; st.recognized = true; st.name = (P.name || "").slice(0, 60); if (st.name) saveAll("att_name", st.name);
        P.kind = "attend"; savePend();           // from now on only the check-in is retried (never the sign-up again)
        return saveAll("att_id", id).then(function () {
          render(); return doAttend(id, c, my);   // the same ticket covers sign-up then attend (overlay stays up across both calls)
        });
      });
    }
    return doAttend(id, c, my);
  }
  // kind: attend | signup | change
  function run(kind) {
    if (!guard()) return Promise.resolve();
    var id = (kind === "attend" && st.recognized) ? st.id : readId();
    if (!id) return say(MESSAGES.BAD_ID, "err"), Promise.resolve();
    // First-timer (ID + name typed): the one big button registers them, then records the attendance.
    if (kind === "attend" && !st.recognized && el.name.value.trim()) kind = "signup";
    if (kind === "signup" && !el.name.value.trim()) { say(MESSAGES.NAME_REQUIRED, "err"); return Promise.resolve(); }
    var need = kind !== "change", my = ++st.run;
    st.lastKind = kind;
    begin(need ? "loc" : "req");
    return ensureFix(need).then(function () {
      if (my !== st.run) return null;
      setStep("dev");
      return fingerprint();
    }).then(function (fp) {
      if (fp === null || my !== st.run) return null;
      st.pend = { kind: kind, id: id, name: kind === "signup" ? el.name.value.trim().slice(0, 60) : "", c: { geo: need ? geoPayload() : null, fp: fp }, n: 0 };
      savePend(); if (need) markPending();
      return send(my);
    }).catch(function () {
      if (my !== st.run || st.done) return;
      if (st.pend) return autoRetry("AUTO_SERVER");
      end(); say(MESSAGES.GENERIC, "err");
    });
  }
  // The page was closed / reloaded while a check-in was still trying: carry on with the SAME request (no new scan, no new location).
  function resume(p) {
    st.ticket = p.ticket; st.ticketExp = Number(p.ticketExp) || 0; st.closeMs = Number(p.closeMs) || 0; st.offset = Number(p.offset) || 0;
    if (!(deadline(p.kind) - srvNow() > 0)) { lsSet(PEND_KEY, ""); return false; }
    st.pend = { kind: p.kind, id: String(p.id), name: String(p.name || "").slice(0, 60), c: p.c, n: Number(p.n) || 0 };
    if (p.c && p.c.geo && !p.c.geo.denied) st.fix = { lat: p.c.geo.lat, lng: p.c.geo.lng, acc: p.c.geo.acc, ts: Date.now() };
    view("form"); render();
    el.sid.value = st.pend.id; if (st.pend.kind === "signup") el.name.value = st.pend.name;
    tick(); markPending(); say(MESSAGES.RESUMING, "info", AR.RESUMING);
    st.lastKind = st.pend.kind;
    attempt();
    return true;
  }

  // ---------- boot ----------
  function boot() {
    var q = new URLSearchParams(location.search), sess = q.get("s"), tok = q.get("t");
    st.sess = sess || "";
    el.save.addEventListener("click", function () { run("attend"); });
    el.change.addEventListener("click", function () { run("change"); });
    el.gateBtn.addEventListener("click", function () { gateAttempt(st.perm === "granted"); });
    el.gateSkip.addEventListener("click", skipLocation);
    el.busyRetry.addEventListener("click", retry);
    el.sid.addEventListener("input", function () { el.sid.value = el.sid.value.replace(/\D/g, ""); });
    // Closing during a save is the one thing that loses an attendance: ask the browser to confirm.
    window.addEventListener("beforeunload", function (e) { if (st.busy && !st.done) { e.preventDefault(); e.returnValue = ""; return ""; } });
    document.addEventListener("visibilitychange", onVisible);
    setInterval(tick, 250);
    if (!sess || !tok) { kill(MESSAGES.NEED_QR); return; }
    detectPrivate().then(function (priv) {
      if (priv) { kill(MESSAGES.PRIVATE_TAB, AR.PRIVATE_TAB); throw new Error("PRIVATE"); }
      return initDevice();
    }).catch(function (e) {
      if (e && e.message === "NO_STORAGE") { kill(MESSAGES.NO_STORAGE); throw e; }
      throw e;
    }).then(function () {
      if (IN_APP.test(navigator.userAgent)) say(MESSAGES.NO_STORAGE, "info");
      render();
      var pend = loadPend(sess);
      if (pend && resume(pend)) return { resumed: true };
      return fetchTicket(sess, tok);
    }).then(function (r) {
      if (r && r.resumed) return;   // carrying on with a check-in that was still trying when the page closed
      if (!r.ok) { kill(MESSAGES[r.code] || MESSAGES.GENERIC); return; }
      tick();
      // Location comes first. No auto check-in any more: a returning student sees "Welcome back" and taps once, after the gate.
      return startGate();
    }).catch(function () {});
  }
  boot();
})();
