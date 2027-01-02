// TelegramNotify: messages from the site's Telegram bots to the owner (new payments, submissions, results) and what happens
// when the owner taps Approve or Reject there.

// Telegram ping to the admin. Needs Script Properties TELEGRAM_BOT_TOKEN and
// TELEGRAM_ADMIN_CHAT_ID (one id, or several separated by commas); silently does
// nothing if either is missing. Never throws, so a Telegram outage can't fail a
// student's request. Call it OUTSIDE _withLock.
// paymentId (optional) adds Approve / Reject buttons under the message.
// subject (optional, student updates only): a lesson path or subject; the owner's OWN lessons go to "My students".
// opts (optional, PaymentIntake.gs): {txn} = the SMS the Approve / Free buttons use up; {rows} = extra button rows on top.
function _notifyAdmin(text, paymentId, subject, opts) {
  try {
    var p = _props();
    // "" = main bot (unchanged); a subject = that subject's payments bot; "mine" = the owner's own students' updates
    var botKey = paymentId ? _tgBotKeyFor_(paymentId) : _tgUpdatesKeyFor_(subject);
    var token = botKey ? (p.getProperty("TELEGRAM_BOT_TOKEN_" + botKey.toUpperCase()) || (botKey === "mine" ? p.getProperty("TELEGRAM_BOT_TOKEN") : "")) : p.getProperty("TELEGRAM_BOT_TOKEN");
    var chat = _tgAdminIds(botKey).join(",");
    if (!token || !chat) return;
    var body = { text: String(text).slice(0, 3500), parse_mode: "HTML", disable_web_page_preview: true };
    if (paymentId) {
      var tail = opts && opts.txn ? ":" + String(opts.txn).replace(/[^A-Za-z0-9]/g, "").slice(0, 40) : "";
      body.reply_markup = { inline_keyboard: [[
        { text: "\u2705 Approve", callback_data: "ap:" + paymentId + tail },
        { text: "\u274c Reject", callback_data: "rj:" + paymentId },
        { text: "\ud83c\udf81 Free access", callback_data: "fr:" + paymentId + tail },
      ]] };
      if (opts && opts.rows && opts.rows.length) body.reply_markup.inline_keyboard = opts.rows.concat(body.reply_markup.inline_keyboard);
    } else if (opts && opts.rows && opts.rows.length) {
      body.reply_markup = { inline_keyboard: opts.rows };   // buttons with no payment (e.g. «SMS already counted»)
    }
    var sent = [];
    _tgAdminIds(botKey).forEach(function (id) {
      try {
        body.chat_id = id;
        var resp = _tgCall("sendMessage", body, botKey);
        if (paymentId) { var mid = JSON.parse(resp.getContentText()).result.message_id; if (mid) sent.push({ c: id, m: mid, k: botKey || "", t: body.text }); }
      } catch (err) {
        console.error("notifyAdmin failed for " + id + ": " + err);
      }
    });
    if (paymentId && sent.length) _tgRememberPaymentMsgs_(paymentId, sent);
    if (paymentId) {   // P4/S6: also ping linked teachers whose subject covers this payment (never throws)
      try { if (typeof p4_tg_notifyPayment === "function") p4_tg_notifyPayment(paymentId); } catch (e) {}
    }
  } catch (err) {
    console.error("notifyAdmin failed: " + err);
  }
}

// Dec 2026: every admin message sent for a payment (request, "would approve", "check it") is remembered for 6 h, so once
// the payment is decided (a tap, the dashboard or auto-approve) those messages are EDITED to show the outcome and lose
// their buttons, instead of staying open next to a new message.
function _tgRememberPaymentMsgs_(pid, list) {
  try {
    var cache = CacheService.getScriptCache(), key = "tgpay:" + pid, old = JSON.parse(cache.get(key) || "[]");
    cache.put(key, JSON.stringify(old.concat(list).slice(-12)), 21600);
  } catch (e) {}
}
/** Edits the remembered messages of a decided payment: original text + the verdict line, buttons removed. -> count edited */
function _tgSettlePaymentMsgs_(pid, verdictHtml) {
  var n = 0;
  try {
    var cache = CacheService.getScriptCache(), key = "tgpay:" + pid, list = JSON.parse(cache.get(key) || "[]");
    cache.remove(key);
    list.forEach(function (x) {
      try {
        var r = _tgCall("editMessageText", { chat_id: x.c, message_id: x.m, parse_mode: "HTML", disable_web_page_preview: true,
          text: String(x.t || "").slice(0, 3500) + "\n\n" + verdictHtml }, x.k);
        if (r.getResponseCode() === 200) n++;
      } catch (e) {}
    });
  } catch (e) {}
  return n;
}

// Text goes to Telegram as HTML, so anything a student typed must be escaped.
function _esc(v) {
  return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// "programming/baccalaureate/grade-1-secondary/loops-intro" -> "Grade 1 Secondary \u203a Loops Intro"
function _prettyLesson(path) {
  var parts = String(path || "").split("/").filter(function (x) {
    return x && x !== "programming" && x !== "baccalaureate";
  });
  return parts.map(function (x) {
    return x.replace(/[-_]+/g, " ").replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
  }).join(" \u203a ") || String(path || "");
}

// "Grade 2 Secondary › Chapter 2 Lesson 3 Incident Response…" + quiz title "Chapter 2 Lesson 3 | Incident Response…":
// the title names the same lesson, so it replaces the last part instead of being added after an em dash (the
// lesson name used to appear twice in the Telegram message). A title that says something else is still added.
function _lessonWithTitle_(pretty, title) {
  pretty = String(pretty || ""); title = String(title == null ? "" : title).trim();
  if (!title) return pretty;
  var norm = function (x) { return String(x).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ""); };
  var parts = pretty.split(" \u203a "), last = parts[parts.length - 1], nt = norm(title), nl = norm(last);
  if (!nt) return pretty;
  if (nt === nl || nl.indexOf(nt) === 0 || nt.indexOf(nl) === 0 || norm(pretty).indexOf(nt) !== -1) {
    parts[parts.length - 1] = title.length >= last.length || nt === nl ? title : last;
    return parts.join(" \u203a ");
  }
  return pretty + " \u2014 " + title;
}

// Telegram pings for a finished homework / quiz. Called OUTSIDE the lock, only for a
// freshly saved attempt (never a duplicate). _notifyAdmin never throws.
//
// The score shown is ONLY the auto-graded part (MCQ / true-false / matching). Written
// (handwritten) answers are teacher-graded and join the score later, so they are listed
// on their own line: how many written questions, and how many have a photo attached.
// Photos upload AFTER the answers, so the ping says "photos on their way"; a second ping
// (report_photos -> handleReportPhotos) confirms how many actually arrived.
function _autoScoreLine(entries, fallbackScore, fallbackTotal) {
  var auto = (entries || []).filter(function (q) { return q && q.type !== "written"; });
  var score, total;
  if (auto.length) {
    total = auto.length;
    score = auto.filter(function (q) { return q.is_correct === true || q.correct === true; }).length;
  } else if (typeof fallbackScore === "number" && typeof fallbackTotal === "number") {
    score = fallbackScore; total = fallbackTotal;
  } else { return ""; }
  return "\n🎯 MCQ " + score + "/" + total + (total ? " (" + Math.round(score / total * 100) + "%)" : "");
}

function _writtenLine(entries, claims) {
  var w = (entries || []).filter(function (q) { return q && q.type === "written"; });
  if (!w.length) return "";
  var withPhoto = 0, marks = 0;
  w.forEach(function (q) {
    var id = q.qid !== undefined ? q.qid : q.id;
    var n = Math.max(Number(q.image_count) || 0, claims && id !== undefined ? (Number(claims[String(id)]) || 0) : 0);
    if (n > 0) withPhoto++;
    marks += Number(q.max) || 0;
  });
  var line = "\n✍️ Written: " + withPhoto + "/" + w.length + " with a photo" + (marks ? " (" + marks + " marks, teacher-graded)" : "");
  return line + (withPhoto ? "\n📷 photos uploading — a confirmation follows" : "\n⚠️ no handwritten photo attached");
}

function _notifySubmission(payload, res) {
  try {
    if (!res || !res.ok || res.duplicate) return;
    var lesson = _prettyLesson(payload.lesson_path || payload.lesson);
    var answers = Array.isArray(payload.answers) ? payload.answers : [];
    var score = _autoScoreLine(answers, payload.score, payload.total) + _writtenLine(answers, null);
    var kind = "📝 <b>Homework submitted</b>";
    var how = payload.submission_type ? "\n📦 " + _esc(payload.submission_type) : "";
    _notifyAdmin(kind + "\n\n👤 " + _esc(payload.name || payload.student_id) +
      "\n📘 " + _esc(lesson) + score + how, undefined, _tgSubjectOfPayload_(payload));
  } catch (err) {
    console.error("notifySubmission failed: " + err);
  }
}

function _notifyQuiz(payload, res) {
  try {
    if (!res || !res.ok || res.duplicate) return;
    var lesson = _prettyLesson(payload.lesson_path || payload.lesson);
    var qs = Array.isArray(payload.questions) ? payload.questions : [];
    var score = _autoScoreLine(qs, payload.score, payload.total) + _writtenLine(qs, payload.photo_counts);
    _notifyAdmin("🧠 <b>Quiz completed</b>\n\n👤 " + _esc(payload.name || payload.student_id) +
      "\n📘 " + _esc(_lessonWithTitle_(lesson, payload.quiz_title)) + score +
      (payload.late_min ? "\n⏱ Arrived " + payload.late_min + " min after the time ended" : ""), undefined, _tgSubjectOfPayload_(payload));
  } catch (err) {
    console.error("notifyQuiz failed: " + err);
  }
}

// The student's page calls this once its photo uploads have settled. The count of photos
// that arrived is read from the WrittenAnswers sheet (the server's own record), not from
// the browser, so the message can be trusted. One message per distinct outcome per attempt.
function handleReportPhotos(payload) {
  if (!payload.student_id) throw new Error("Missing student_id.");
  var attempt = String(payload.attempt_id || "");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(attempt)) throw new Error("Missing or invalid attempt_id.");
  var student = _normalizePhone(payload.student_id);
  var expected = Math.max(0, Math.min(60, parseInt(payload.expected, 10) || 0));
  var counts = _p2cImageCounts(student, attempt), got = 0;
  Object.keys(counts).forEach(function (k) { got += counts[k]; });
  // Nothing to upload (expected 0): no "Photos incomplete 0/0" ping. The quiz / homework ping already went.
  if (!expected) return { ok: true, received: got, skipped: true };
  var cache = CacheService.getScriptCache();
  var ck = "rph:" + attempt + ":" + got + ":" + expected;
  if (cache.get(ck)) return { ok: true, received: got, duplicate: true };
  cache.put(ck, "1", 21600);
  var lesson = _prettyLesson(payload.lesson_path || payload.lesson);
  var who = _esc(payload.name || student);
  var kind = payload.kind === "assignment" ? "Homework" : "Quiz";
  var subj = _tgSubjectOfPayload_(payload);
  if (expected && got >= expected) {
    _notifyAdmin("📷 <b>Photos received</b> " + got + "/" + expected + "\n\n👤 " + who + "\n📘 " + _esc(lesson) + " (" + kind + ")", undefined, subj);
  } else {
    var why = String(payload.error || "").slice(0, 160);
    _notifyAdmin("⚠️ <b>Photos incomplete</b> " + got + "/" + expected + "\n\n👤 " + who + "\n📘 " + _esc(lesson) + " (" + kind + ")" +
      (why ? "\n❗ " + _esc(why) : "") + "\nThe student can retry from the same page.", undefined, subj);
  }
  return { ok: true, received: got };
}

// Lets a page ask "is my saved sign-in still the live one?" before the student does any
// work. Login issues one token per account, so signing in on another device ends this one.
function handleCheckSession(payload) {
  var st = _sessionState(payload);
  return { ok: true, valid: st === "student" || st === "admin", state: st };
}

// Per-subject payment bots. Script Properties (all optional; missing = the main bot is used, as before):
//   TELEGRAM_BOT_TOKEN_PROGRAMMING / _MATH / _SCIENCE   token of that subject's payments bot
//   TELEGRAM_ADMIN_CHAT_ID_<SUBJECT>                    who gets that bot's messages (default: TELEGRAM_ADMIN_CHAT_ID)
// Each bot's webhook URL is the main one plus &bot=programming|math|science.
var TG_SUBJECT_BOTS = ["programming", "math", "science"];

function _tgBotKeyFor_(paymentId) {
  try {
    if (!paymentId || typeof p4tg_payment_ !== "function") return "";
    var pay = p4tg_payment_(String(paymentId));
    var s = pay && typeof p4_subjectOf === "function" ? p4_subjectOf(pay.scope) : "";
    return s && TG_SUBJECT_BOTS.indexOf(s) !== -1 && _props().getProperty("TELEGRAM_BOT_TOKEN_" + s.toUpperCase()) ? s : "";
  } catch (e) { return ""; }
}

function _tgAdminIds(botKey) {
  var v = botKey ? _props().getProperty("TELEGRAM_ADMIN_CHAT_ID_" + String(botKey).toUpperCase()) : "";
  return String(v || _props().getProperty("TELEGRAM_ADMIN_CHAT_ID") || "")
    .split(",").map(function (x) { return x.trim(); }).filter(Boolean);
}

// "My students": updates (homework, quiz, photos) from the owner's OWN lessons = a subject no teacher has in
// teacher_scope (Mr. Adam's science stays in the general Student Updates). Off until the owner sets
// TELEGRAM_BOT_TOKEN_MINE (a separate bot) and/or TELEGRAM_ADMIN_CHAT_ID_MINE (a chat/group; the main bot sends
// there when there is no MINE token). Unknown subject, or not set up: "" = the general Student Updates, so nothing is lost.
function _tgUpdatesKeyFor_(subject) {
  try {
    var s = typeof p4_subjectOf === "function" ? p4_subjectOf(String(subject == null ? "" : subject)) : "";
    if (!s) return "";
    var p = _props();
    if (!p.getProperty("TELEGRAM_BOT_TOKEN_MINE") && !p.getProperty("TELEGRAM_ADMIN_CHAT_ID_MINE")) return "";
    return _tgTeacherSubjects_().indexOf(s) === -1 ? "mine" : "";
  } catch (e) { return ""; }
}

// Subjects some teacher (not the owner) covers, from Students.teacher_scope. Cached 10 minutes.
function _tgTeacherSubjects_() {
  var cache = CacheService.getScriptCache(), hit = cache.get("tg:teacher_subjects");
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* re-read */ } }
  var S = p4_readStudents_(), out = [];
  for (var i = 1; i < S.values.length; i++) {
    if (p4_roleOf_(S, i) !== "teacher") continue;
    if (S.c.is_admin && _isTruthyFlag(p4_cell_(S, i, "is_admin"))) continue;
    p4_scopeOf_(S, i).forEach(function (x) { if (out.indexOf(x) === -1) out.push(x); });
  }
  cache.put("tg:teacher_subjects", JSON.stringify(out), 600);
  return out;
}

// The first of lesson_path / lesson / subject that names a known subject.
function _tgSubjectOfPayload_(payload) {
  var c = [payload && payload.lesson_path, payload && payload.lesson, payload && payload.subject];
  for (var i = 0; i < c.length; i++) { var s = typeof p4_subjectOf === "function" ? p4_subjectOf(String(c[i] == null ? "" : c[i])) : ""; if (s) return s; }
  return "";
}

function _tgCall(method, body, botKey) {
  var token = botKey && TG_SUBJECT_BOTS.indexOf(botKey) !== -1
    ? _props().getProperty("TELEGRAM_BOT_TOKEN_" + botKey.toUpperCase())
    : botKey === "mine"
    ? (_props().getProperty("TELEGRAM_BOT_TOKEN_MINE") || _props().getProperty("TELEGRAM_BOT_TOKEN"))
    : _props().getProperty("TELEGRAM_BOT_TOKEN");
  return UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "post", contentType: "application/json",
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
}

// The live /exec URL (same deployment the main bot uses). getUrl() can return the editor-only /dev URL, which Telegram can never use.
function _tgExecUrl_() {
  var u = String(_props().getProperty("ATT_WEBAPP_URL") || (typeof ATT_DEFAULT_WEBAPP_URL !== "undefined" ? ATT_DEFAULT_WEBAPP_URL : "") || "");
  return /\/exec$/.test(u) ? u : String(ScriptApp.getService().getUrl()).replace(/\/dev$/, "/exec");
}

/** Shows, per subject bot, what Telegram has: webhook host/path (secret hidden), pending taps, last error. Run after tg_setSubjectWebhooks. */
function tg_subjectWebhookInfo() {
  var out = TG_SUBJECT_BOTS.map(function (k) {
    if (!_props().getProperty("TELEGRAM_BOT_TOKEN_" + k.toUpperCase())) return k + ": token missing";
    var r = JSON.parse(_tgCall("getWebhookInfo", {}, k).getContentText()).result || {};
    return k + ": url=" + String(r.url || "(none)").replace(/tg=[^&]+/, "tg=***") + " pending=" + r.pending_update_count + " last_error=" + (r.last_error_message || "none");
  });
  Logger.log(out.join("\n"));
  return out;
}

/** Run once from the Apps Script editor after adding the TELEGRAM_BOT_TOKEN_* properties: points every subject bot
 *  at this web app (&bot=<subject>). Tokens never leave the script. Returns/logs one line per bot. */
function tg_setSubjectWebhooks() {
  var secret = _props().getProperty("TELEGRAM_WEBHOOK_SECRET");
  if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set");
  var base = _tgExecUrl_();
  var out = TG_SUBJECT_BOTS.map(function (k) {
    if (!_props().getProperty("TELEGRAM_BOT_TOKEN_" + k.toUpperCase())) return k + ": token missing";
    var r = _tgCall("setWebhook", { url: base + "?tg=" + encodeURIComponent(secret) + "&bot=" + k, allowed_updates: ["callback_query"], drop_pending_updates: true }, k);
    return k + ": " + r.getContentText();
  });
  Logger.log(out.join("\n"));
  return out;
}

// Telegram webhook entry: a tap on Approve / Reject. Two checks before anything
// happens: the webhook URL must carry ?tg=<TELEGRAM_WEBHOOK_SECRET>, and the tapper
// must be one of the ids in TELEGRAM_ADMIN_CHAT_ID. Always returns ok so Telegram
// doesn't retry.
function handleTelegramUpdate(e, update) {
  try {
    var secret = _props().getProperty("TELEGRAM_WEBHOOK_SECRET");
    if (!secret || !e || !e.parameter || e.parameter.tg !== secret) return _json({ ok: true });
    var botKey = e.parameter.bot && TG_SUBJECT_BOTS.indexOf(String(e.parameter.bot)) !== -1 ? String(e.parameter.bot) : "";   // which subject bot this webhook belongs to
    if (!botKey && typeof p4_tg_handleUpdate === "function" && p4_tg_handleUpdate(update)) return _json({ ok: true });   // P4/S6: teacher /start links and teacher-chat taps (main bot only)
    var cq = update && update.callback_query;
    if (!cq || !cq.from || !cq.data) return _json({ ok: true });

    // ap:/rj: = payment approve/reject (payments bot); ad:/dd: = attendance device approve/deny (attendance bot, AttTelegram.gs).
    // FU2: fu: = follow-up notification buttons (snooze / done), handled by fu2_notify_telegramCallback_ (FollowupNotify.gs).
    // sx: = mark a forwarded SMS as already counted (PaymentIntake.gs); approves nothing.
    // sa:/sd: = approve/deny a manual password reset request (SupportReset.gs).
    // Only fu: carries a group name, which can have spaces.
    var m = /^(ap|rj|fr|ad|dd|sx|sa|sd):(\S+)$/.exec(String(cq.data)) || /^(fu):(.+)$/.exec(String(cq.data));
    if (!m) return _json({ ok: true });
    var isAtt = m[1] === "ad" || m[1] === "dd";
    var isFu = m[1] === "fu";   // FU2:
    var isReset = m[1] === "sa" || m[1] === "sd";
    if (botKey && (isAtt || isFu || isReset)) return _json({ ok: true });   // subject bots only carry payment buttons
    var adminIds = isAtt ? attt_adminIds_() : _tgAdminIds(botKey);
    var call = isAtt ? attt_call_ : function (method, body) { return _tgCall(method, body, botKey); };
    if (adminIds.indexOf(String(cq.from.id)) === -1) return _json({ ok: true });

    // Apps Script answers a POST with a redirect, which Telegram counts as a failure and
    // RETRIES. Each update_id is handled once; retries are ignored.
    var seenKey = "tgu:" + botKey + ":" + update.update_id, cache = CacheService.getScriptCache();
    if (cache.get(seenKey)) return _json({ ok: true });
    cache.put(seenKey, "1", 21600);
    var approve = m[1] === "ap" || m[1] === "ad" || m[1] === "fr";
    console.log("telegram tap: " + m[1] + " " + m[2] + " from " + cq.from.id);
    // Clear the button spinner FIRST — the sheet work below can take several seconds
    // and Telegram drops the spinner-clearing call if it comes too late.
    call("answerCallbackQuery", { callback_query_id: cq.id });
    var chatId = cq.message && cq.message.chat ? cq.message.chat.id : cq.from.id;
    try {
      var verdict;
      if (m[1] === "sx") {
        verdict = typeof pi_closeSmsFromTelegram_ === "function" ? pi_closeSmsFromTelegram_(m[2]) : "Not available.";
      } else if (isReset) {   // returns the verdict line itself, never throws
        verdict = typeof sr_decideFromTelegram_ === "function" ? sr_decideFromTelegram_(m[2], m[1] === "sa") : "Not available.";
      } else if (isFu) {   // FU2: returns the verdict line itself, never throws
        verdict = typeof fu2_notify_telegramCallback_ === "function" ? fu2_notify_telegramCallback_(cq) : "Not available.";
      } else if (isAtt) {
        verdict = att_decideFromTelegram_(m[2], approve);   // returns the verdict line itself, never throws
      } else {
        handleAdminDecidePayment({
          token: _props().getProperty("ADMIN_TOKEN"),
          payment_id: String(m[2]).split(":")[0],
          txn_hint: String(m[2]).split(":")[1] || "",   // "ap:<payment>:<SMS txn>" = also use up that SMS
          decision: m[1] === "fr" ? "free" : approve ? "approve" : "reject",
        });
        verdict = m[1] === "fr" ? "\ud83c\udf81 Free access (not a sale)" : approve ? "\u2705 Approved" : "\u274c Rejected";
      }
      if (cq.message) {
        call("editMessageText", {
          chat_id: chatId, message_id: cq.message.message_id,
          text: String(cq.message.text || "") + "\n\n" + verdict,
          entities: cq.message.entities || [],
        });
      } else {
        call("sendMessage", { chat_id: chatId, text: verdict });
      }
    } catch (err) {
      console.error("telegram decision failed: " + err);
      var msg = String(err.message || err);
      if (!/already (approved|rejected|revoked|free)/i.test(msg)) {   // a stale tap is not worth a message
        call("sendMessage", { chat_id: chatId, text: "\u26a0\ufe0f " + msg.slice(0, 300) });
      }
    }
  } catch (err) {
    console.error("telegram update failed: " + err);
  }
  return _json({ ok: true });
}
