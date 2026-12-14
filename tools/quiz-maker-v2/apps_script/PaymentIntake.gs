/**
 * PaymentIntake.gs — module A of docs/plans/auto-approval-and-wa-senders.md.
 *
 * A phone forwards each Vodafone Cash SMS to the web app (action "payment_notice"). The SMS is logged in the
 * PayTxns tab (one row per transaction ID) and matched against pending rows of the Payments tab. A sure match is
 * approved through handleAdminDecidePayment (the same function the owner's Telegram tap calls) — there is no
 * second grant path. Anything unclear goes to the owner on Telegram, as today.
 *
 * Script Properties
 *   PAYMENT_SOURCE_KEYS  "iphone:<long random key>,android:<long random key>"  one entry per phone; delete an entry
 *                        to retire that phone. A request with any other key is refused.
 *   AUTO_APPROVE_INSTAPAY  "yes" lets an InstaPay SMS (which shows no balance) be auto-approved, only when the student
 *                        typed its exact reference number. Default: InstaPay is always manual.
 *   AUTO_APPROVE         off    = only log the SMS in PayTxns, nothing else
 *                        shadow = (default) match and tell the owner "would approve", with the usual buttons
 *                        on     = approve sure matches by itself
 *
 * A match is "sure" only when ALL of these hold:
 *   - the SMS is money IN, read by the parser, with a transaction ID;
 *   - its balance continues the balance chain (last balance + amount); the first SMS ever, an SMS with no balance,
 *     or a break in the chain is always manual (a forged SMS cannot know the balance);
 *   - amount == the price stored on the request (Payments "amount" column, or the price at the end of a subscription note);
 *   - the student typed the same transaction ID, or the same paid-from number (reference / pay_txn_id fields);
 *   - exactly one request fits this SMS AND exactly one unused SMS fits that request.
 * A wrong amount is never approved.
 *
 * Editor functions: pi_installDailyTrigger() once, pi_selfTest() any time.
 */

var PI_TXN_TAB = "PayTxns";
var PI_TXN_HEADERS = ["txn_id", "source", "wallet", "direction", "amount", "from_phone", "balance_after", "chain",
                      "received_at", "logged_at", "status", "payment_id", "note", "raw_text"];
// status: unused | used | ignored (money out) | unread (parser could not read it)
// chain:  ok | start (no earlier balance) | none (SMS shows no balance) | break — kept per source + wallet
// txn_id: the ID in the SMS, or "H-<hash of the text>" when the SMS has none (then it is never auto-approved)
var PI_PAY_EXTRA = ["pay_txn_id", "pay_method"];   // extra Payments columns: the transaction ID the student typed, the wallet they picked (both optional)
var PI_WALLET_NAMES = { vf: "Vodafone Cash", orange: "Orange Cash", instapay: "InstaPay", other: "other way" };
var PI_MAX_TEXT = 1000;

// ---------------------------------------------------------------------------------------------------------
// 1. SMS parser, built from the owner's real samples (2026-12-07; blanked copies in tests/test_payment_intake.js):
//    Vodafone Cash in  "تم استلام مبلغ 500 جنيه من رقم 010… المسجل بإسم … رصيدك الحالي: 550.90 جنيه … رقم العملية: 0263…"
//    Vodafone Cash out "450 L.E were successfully transferred to 012… the transfer fee is 2.25 LE, your current Vodafone Cash balance is 28.65 L.E. … Transaction ID: 0265…"
//    Orange Cash in    "تم استلام مبلغ 300.00 جنيه من <name>-012…، رصيدك الحالي 465.92 جنية، رقم المعاملة 2500…"
//    Orange Cash out   "Successful money transfer of EGP 450.00 to 012…, transfer fee EGP 0.00, your current balance is EGP 15.92, transaction ID 2500…"
//    InstaPay (bank)   "تم إضافة تحويل لحظي لحسابكم رقم xxx… بمبلغ 75 جم من <NAME> رقم مرجعي 4802…"  /  "تم تنفيذ تحويل لحظي من حسابكم … إلى …"
//                      (no balance; the sender is a name, not a phone, so only the reference number can match)
//    Everything format-specific lives in this one function; a new wording drops in here (plus a sample in the test).
//    Returns {ok, wallet: "vf"|"orange"|"instapay"|"", direction: "in"|"out", amount, from_phone, txn_id, balance} or {ok:false, why}.
// ---------------------------------------------------------------------------------------------------------
function pi_parseSms_(text) {
  var t = String(text == null ? "" : text)
    .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })   // Arabic-Indic digits
    .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
    .replace(/(\d),(?=\d{3}\b)/g, "$1")                                                       // 1,250.00 -> 1250.00
    .replace(/\s+/g, " ").trim();
  var wallet = /تحويل لحظي|19888/.test(t) ? "instapay" : /vodafone|فودافون|vf\.eg/i.test(t) ? "vf"
    : /orange|اورنچ|اورنج|أورنج|7770/i.test(t) ? "orange" : "";
  t = t.replace(/https?:\/\/\S+/g, " ");
  var num = "(\\d+(?:\\.\\d{1,2})?)", cur = "(?:جنيه|جنية|جم|ج\\.م|EGP|L\\.?E\\.?)";
  var direction = /(تم استلام|تم استقبال|تم إضافة|تم اضافة|استلمت|تم إيداع|تم ايداع|received|deposited)/i.test(t) ? "in"
    : /(تم تنفيذ تحويل|تم تحويل|حولت|تم دفع|تم سحب|transferred|money transfer of|sent|withdr[ae]w|paid)/i.test(t) ? "out" : "";
  var balance = null, mb = new RegExp("(?:رصيدك الحالي|رصيدك|الرصيد الحالي|balance(?: is)?)\\D{0,15}?" + num, "i").exec(t);
  if (mb) { balance = parseFloat(mb[1]); t = t.replace(mb[0], " "); }
  var txn = "", mt = /(?:رقم العملية|رقم المعاملة|رقم مرجعي|transaction (?:id|no\.?|number)|trx(?: id)?)\s*[:#]?\s*([A-Za-z0-9]{6,})/i.exec(t);
  if (mt) { txn = mt[1].toUpperCase(); t = t.replace(mt[0], " "); }
  t = t.replace(/(?:transfer )?fee(?: is)?\s*(?:EGP\s*)?\d+(?:\.\d+)?\s*(?:L\.?E\.?|EGP)?/ig, " ");   // never read the fee as the amount
  var amount = null, ma = new RegExp("(?:مبلغ|amount of|EGP)\\s*" + num + "|" + num + "\\s*" + cur, "i").exec(t);
  if (ma) amount = parseFloat(ma[1] || ma[2]);
  var mp = /(?:\+?20|0)?1[0125]\d{8}/.exec(t);   // the first phone is the sender (the own wallet number comes after it)
  var from = direction === "in" && mp ? _canonicalPhone(mp[0]) : "";
  if (!direction) return { ok: false, why: "no direction (received / sent) found" };
  if (!(amount > 0)) return { ok: false, why: "no amount found" };
  return { ok: true, wallet: wallet, direction: direction, amount: amount, from_phone: from, txn_id: txn, balance: balance };
}

// ---------------------------------------------------------------------------------------------------------
// 2. Small pure helpers (no sheet access) — covered by the node test and pi_selfTest.
// ---------------------------------------------------------------------------------------------------------
function pi_mode_() {
  var v = String(_props().getProperty("AUTO_APPROVE") || "shadow").trim().toLowerCase();
  return v === "off" || v === "on" ? v : "shadow";
}

// The source name for a key, or "" when the key is not on the list.
function pi_sourceFor_(key) {
  var k = String(key == null ? "" : key).trim();
  if (k.length < 16) return "";
  var out = "";
  String(_props().getProperty("PAYMENT_SOURCE_KEYS") || "").split(",").forEach(function (entry) {
    var at = entry.indexOf(":"), name = entry.slice(0, at).trim(), val = entry.slice(at + 1).trim();
    if (at > 0 && val && val === k && !out) out = name;
  });
  return out;
}

// What a student typed as the transaction ID: letters/digits only, upper case, at most 40 chars.
function pi_cleanTxnRef_(v) {
  return String(v == null ? "" : v).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);
}

// IDs are compared by key: the sheet may have turned "026573323383" into the number 26573323383 (leading 0 lost).
function pi_key_(v) { var s = pi_cleanTxnRef_(v); return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : s; }
function pi_sameId_(a, b) { var x = pi_key_(a); return x !== "" && x === pi_key_(b); }

// request_access / request_subscription: the transaction ID is required (Script Property PAY_TXN_OPTIONAL=yes turns this off).
function pi_requireTxn_(payload) {
  if (String(_props().getProperty("PAY_TXN_OPTIONAL") || "").trim().toLowerCase() === "yes") return;
  if (pi_cleanTxnRef_(payload && payload.txn_id).length < 6) {
    throw new Error("اكتب رقم العملية من إيصال الدفع. لو الخانة مش ظاهرة، حدّث الصفحة. / Enter the transaction ID from your receipt (refresh the page if you don't see the box).");
  }
}

function pi_walletName_(w) { return PI_WALLET_NAMES[String(w || "")] || ""; }
// The "How did you pay?" pick from the request form: vf | orange | instapay | other, else "".
function pi_cleanMethod_(v) { v = String(v == null ? "" : v).trim().toLowerCase(); return PI_WALLET_NAMES.hasOwnProperty(v) ? v : ""; }
// "300 EGP via Orange Cash from 012… · txn 2500…" (HTML-escaped)
function pi_smsLine_(t) {
  var w = pi_walletName_(t.wallet);
  return _esc(t.amount) + " EGP" + (w ? " via " + w : "") + " from " + _esc(t.from_phone ? _canonicalPhone(t.from_phone) : "?") + " · txn " + _esc(t.txn_id);
}
// payment_id -> wallet of the PayTxns row used for it (or the one shadow mode would use). For the dashboard. Never throws.
function pi_walletByPayment_(ss) {
  var out = {};
  try {
    var sh = (ss || _ss()).getSheetByName(PI_TXN_TAB);
    if (!sh || sh.getLastRow() < 2) return out;
    _sheetValuesAsObjects(sh).forEach(function (r) {
      if (!r.wallet || String(r.direction) !== "in") return;
      var pid = String(r.payment_id || "").trim();
      if (!pid) { var m = /would approve (p[0-9a-f]+)/.exec(String(r.note || "")); if (m) pid = m[1]; }
      if (pid && !out[pid]) out[pid] = String(r.wallet);
    });
  } catch (e) {}
  return out;
}

function pi_sameAmount_(a, b) { return a !== null && b !== null && isFinite(a) && isFinite(b) && Math.abs(a - b) < 0.005; }

// The price a Payments row should have been paid: its "amount" column, else the price in a subscription note, else null.
function pi_due_(row) {
  var a = String(row.amount == null ? "" : row.amount).trim();
  if (/^\d+(\.\d+)?$/.test(a) && parseFloat(a) > 0) return parseFloat(a);
  var p = typeof _subscriptionNotePrice === "function" ? _subscriptionNotePrice(String(row.scope || ""), row.note) : null;
  return p && p.currency === "EGP" ? p.amount : null;
}

// What the student told us about their payment: {txns: [ids], phones: [paid-from numbers]}.
// The reference field is "reference or the phone number you paid from"; pay_txn_id is the optional new field.
// Owner rule 2026-12-10: students often type the number they paid FROM instead of the transaction ID, in either box.
function pi_studentClaims_(row) {
  var txns = {}, phones = {};
  var typed = pi_cleanTxnRef_(row.pay_txn_id);
  if (typed.length >= 6) txns[typed] = true;
  [row.pay_txn_id, row.reference].forEach(function (field) {
    var s = String(field == null ? "" : field)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
    var whole = pi_asPhone_(s.replace(/[^0-9]/g, ""));   // "010 1234 5678", "+20 10-1234-5678"
    if (whole) phones[whole] = true;
    (s.toUpperCase().match(/[A-Z0-9+]{6,}/g) || []).forEach(function (tok) {
      var digits = tok.replace(/^\+/, "");
      var ph = pi_asPhone_(digits);
      if (ph) phones[ph] = true;
      if (field === row.reference) txns[digits] = true;   // a 12-digit ID can look like a phone: keep it as both
    });
  });
  return { txns: Object.keys(txns), phones: Object.keys(phones) };
}

// Digits that look like an Egyptian mobile (010/011/012/015) -> "01XXXXXXXXX", else "".
// Accepts a lost leading 0 and the prefixes 0020, 002, 020, 02, 20 and +20 in front of it.
function pi_asPhone_(digits) {
  var m = /^(?:00)?(?:0?2)?0?(1[0125]\d{8})$/.exec(String(digits || ""));
  return m ? "0" + m[1] : "";
}

// Does this request fit this transaction? "yes" (amount and txn ID / paid-from number), "wrong_amount" (txn ID or
// paid-from number fits but the amount does not), "amount_only" (same amount, nothing else), else "".
function pi_fit_(txn, row) {
  var c = pi_studentClaims_(row);
  var who = c.txns.some(function (x) { return pi_sameId_(x, txn.txn_id); }) || (txn.from_phone && c.phones.some(function (p) { return _phonesMatch(p, txn.from_phone); }));
  var amt = pi_sameAmount_(pi_due_(row), Number(txn.amount));
  return who && amt ? "yes" : who ? "wrong_amount" : amt ? "amount_only" : "";
}

// The single sure pair, if any. txns = unused money-in rows, rows = pending requests.
// Owner rule 2026-12-07: an exact match of the paid-from number OR the transaction ID is enough to pair (the amount is
// only a warning, see pi_warnings_). Sure = the txn pairs with no other request and the request with no other txn.
// A transaction-ID match beats a number-only match (one parent number may send several SMS).
function pi_pair_(txns, rows, focus) {
  var fits = [];
  txns.forEach(function (t) {
    rows.forEach(function (r) {
      var f = pi_fit_(t, r);
      if (f === "yes" || f === "wrong_amount") fits.push({ t: t, r: r, strong: pi_studentClaims_(r).txns.some(function (x) { return pi_sameId_(x, t.txn_id); }) });
    });
  });
  var hits = fits.filter(function (f) { return focus.txn_id ? pi_sameId_(f.t.txn_id, focus.txn_id) : f.r.payment_id === focus.payment_id; });
  var strongHits = hits.filter(function (f) { return f.strong; });
  if (hits.length > 1 && strongHits.length === 1) hits = strongHits;
  if (hits.length !== 1) return { pair: null, count: hits.length };
  var h = hits[0];
  var others = fits.filter(function (f) {
    return f !== h && (!h.strong || f.strong) && (pi_sameId_(f.t.txn_id, h.t.txn_id) || f.r.payment_id === h.r.payment_id);
  });
  return others.length ? { pair: null, count: 1 + others.length } : { pair: h, count: 1 };
}

// What the owner should double-check on a pair: amount and balance-chain problems ([] = none).
function pi_warnings_(t, r) {
  var out = [], due = pi_due_(r);
  if (due === null) out.push("No price on the request, so the amount was not checked (SMS: " + t.amount + " EGP).");
  else if (!pi_sameAmount_(due, Number(t.amount))) out.push("Amount differs: SMS " + t.amount + " EGP, should be " + due + " EGP.");
  var why = pi_notSureWhy_(t, r);
  if (why) out.push(why);
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// 3. Sheets
// ---------------------------------------------------------------------------------------------------------
function pi_ledger_(ss) {
  var sheet = _sheetByName(ss, PI_TXN_TAB, PI_TXN_HEADERS);
  _ensureColumns(sheet, PI_TXN_HEADERS);
  var col = _headerIndex(sheet), rows = [];
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(function (v, i) {
      var o = { _row: i + 2 };
      PI_TXN_HEADERS.forEach(function (h) { o[h] = v[col[h] - 1]; });
      o.txn_id = String(o.txn_id); o.status = String(o.status).trim().toLowerCase();
      rows.push(o);
    });
  }
  return { sheet: sheet, col: col, rows: rows };
}

function pi_setTxn_(L, txnRow, fields) {
  for (var k in fields) L.sheet.getRange(txnRow, L.col[k]).setNumberFormat("@").setValue(fields[k]);
}

// Pending Payments rows as objects (with the optional pay_txn_id).
function pi_pendingRequests_(ss) {
  var sheet = ss.getSheetByName("Payments");
  if (!sheet || sheet.getLastRow() < 2) return [];
  return _sheetValuesAsObjects(sheet).filter(function (r) {
    return String(r.status || "").trim().toLowerCase() === "pending" && String(r.payment_id || "").trim();
  }).map(function (r) { r.payment_id = String(r.payment_id).trim(); return r; });
}

function pi_paymentStatus_(ss, pid) {
  var sheet = ss.getSheetByName("Payments");
  if (!sheet || sheet.getLastRow() < 2) return "";
  var hit = _sheetValuesAsObjects(sheet).filter(function (r) { return String(r.payment_id).trim() === pid; })[0];
  return hit ? String(hit.status || "").trim().toLowerCase() : "";
}

// Called by Code.gs inside the request lock: adds the pay_txn_id column if missing.
function pi_ensurePayCols_(sheet) { _ensureColumns(sheet, PI_PAY_EXTRA); }

function pi_unusedIn_(L) {
  return L.rows.filter(function (r) { return r.status === "unused" && r.direction === "in"; })
    .map(function (r) { return { txn_id: r.txn_id, amount: Number(r.amount), from_phone: String(r.from_phone || ""), chain: String(r.chain), wallet: String(r.wallet || ""), _row: r._row }; });
}

// ---------------------------------------------------------------------------------------------------------
// 4. The endpoint: payment_notice {source_key, text, received_at}
// ---------------------------------------------------------------------------------------------------------
function pi_handleNotice_(payload) {
  var source = pi_sourceFor_(payload.source_key);
  if (!source) throw new Error("Unknown source.");
  var text = String(payload.text == null ? "" : payload.text).trim().slice(0, PI_MAX_TEXT);
  if (!text) throw new Error("Missing text.");
  var receivedAt = String(payload.received_at == null ? "" : payload.received_at).trim().slice(0, 40);
  var mode = pi_mode_();
  var p = pi_parseSms_(text);
  var ss = _ss();

  var logged = _withLock(function () {
    var L = pi_ledger_(ss);
    var id = p.ok && p.txn_id ? p.txn_id : "H-" + pi_hash_(text);   // no txn ID -> the same text is still logged once
    if (L.rows.some(function (r) { return pi_sameId_(r.txn_id, id); })) return { duplicate: true, txn_id: id };
    var chain = "none", status = !p.ok ? "unread" : p.direction === "out" ? "ignored" : "unused";
    if (p.ok && p.balance !== null) {
      var last = null;
      for (var i = L.rows.length - 1; i >= 0 && last === null; i--) {
        if (String(L.rows[i].source) !== source || String(L.rows[i].wallet) !== p.wallet) continue;   // one chain per wallet
        var b = String(L.rows[i].balance_after).trim();
        if (b !== "" && isFinite(Number(b))) last = Number(b);
      }
      if (last === null) chain = "start";
      else if (p.direction === "in") chain = pi_sameAmount_(last + p.amount, p.balance) ? "ok" : "break";
      else chain = p.balance <= last - p.amount + 0.005 ? "ok" : "break";   // money out may carry a fee
    }
    var rec = { txn_id: id, source: source, wallet: p.ok ? p.wallet : "", direction: p.ok ? p.direction : "", amount: p.ok ? p.amount : "",
                from_phone: p.ok ? p.from_phone : "", balance_after: p.ok && p.balance !== null ? p.balance : "",
                chain: chain, received_at: receivedAt, logged_at: _fmt(new Date(), TZ, true), status: status,
                payment_id: "", note: p.ok ? (p.txn_id ? "" : "no transaction ID in SMS") : "unread: " + p.why, raw_text: text };
    _appendByHeader(L.sheet, rec);
    return { duplicate: false, txn_id: id, rec: rec };
  });
  if (logged.duplicate) return { ok: true, duplicate: true, txn_id: logged.txn_id };
  var rec = logged.rec, out = { ok: true, txn_id: rec.txn_id, status: rec.status, chain: rec.chain, mode: mode };
  if (mode === "off") return out;
  if (rec.status === "unread") {
    _notifyAdmin("❓ <b>SMS I could not read</b> (" + _esc(source) + ")\n\n" + _esc(text.slice(0, 600)) +
      "\n\nApprove the student's request by hand, and send this SMS wording to the developer.");
    return out;
  }
  if (rec.status !== "unused") return out;
  var r = pi_tryMatch_(ss, { txn_id: rec.txn_id }, mode);
  out.match = r.result;
  if (r.payment_id) out.payment_id = r.payment_id;
  return out;
}

// Code.gs calls this right after a new request (request_access / request_subscription). Never throws.
function pi_onNewRequest_(paymentId) {
  try {
    var mode = pi_mode_();
    if (mode === "off" || !paymentId) return null;
    return pi_tryMatch_(_ss(), { payment_id: String(paymentId) }, mode);
  } catch (e) {
    console.error("pi_onNewRequest_ failed: " + e);
    return null;
  }
}

// Looks for the sure pair around one txn (focus.txn_id) or one request (focus.payment_id), then approves, reports
// "would approve" (shadow), or tells the owner the likely match. Returns {result, payment_id?, txn_id?}.
function pi_tryMatch_(ss, focus, mode) {
  var L = pi_ledger_(ss), rows = pi_pendingRequests_(ss), txns = pi_unusedIn_(L);
  var res = pi_pair_(txns, rows, focus);
  if (!res.pair) {
    pi_reportUnclear_(focus, txns, rows, res.count);
    return { result: res.count ? "several" : "none" };
  }
  var t = res.pair.t, r = res.pair.r;
  var warns = pi_warnings_(t, r);
  var warnText = warns.map(function (w) { return "\n⚠️ " + _esc(w); }).join("");
  // Shadow: every exact number / transaction-ID pair goes out as "would approve"; problems show as warnings.
  if (mode !== "on") {
    _withLock(function () {
      var L2 = pi_ledger_(ss), row = L2.rows.filter(function (x) { return pi_sameId_(x.txn_id, t.txn_id); })[0];
      if (row) pi_setTxn_(L2, row._row, { note: "shadow: would approve " + r.payment_id });
    });
    _notifyAdmin(pi_pairText_("👻 <b>Would auto-approve</b> (shadow mode)", t, r) + warnText + "\nTap Approve if this is right.", r.payment_id, undefined, { txn: pi_key_(t.txn_id) });
    return { result: "shadow", payment_id: r.payment_id, txn_id: t.txn_id, warnings: warns.length };
  }
  // ON grants access with no tap, so any warning still stops it.
  if (warns.length) {
    _notifyAdmin(pi_pairText_("🟡 <b>Payment matches, but check it</b>", t, r) + warnText +
      "\nApprove by hand if it is right.", r.payment_id, undefined, { txn: pi_key_(t.txn_id) });
    return { result: "manual_check", payment_id: r.payment_id, txn_id: t.txn_id };
  }
  // ON: claim the txn first (so it can never pay twice), then approve through the owner's own path.
  var claimed = _withLock(function () {
    var L2 = pi_ledger_(ss), row = L2.rows.filter(function (x) { return pi_sameId_(x.txn_id, t.txn_id); })[0];
    if (!row || row.status !== "unused") return false;
    pi_setTxn_(L2, row._row, { status: "used", payment_id: r.payment_id, note: "auto-approved " + _fmt(new Date(), TZ, true) });
    return true;
  });
  if (!claimed) return { result: "raced" };
  try {
    var dec = handleAdminDecidePayment({ token: _props().getProperty("ADMIN_TOKEN"), payment_id: r.payment_id, decision: "approve",
      settle_note: "\u2705 <b>Auto-approved</b> \u00b7 SMS " + _esc(t.txn_id) + " \u00b7 " + _esc(t.amount) + " EGP" });
  } catch (e) {
    _withLock(function () {
      var L3 = pi_ledger_(ss), row = L3.rows.filter(function (x) { return pi_sameId_(x.txn_id, t.txn_id); })[0];
      if (row) pi_setTxn_(L3, row._row, { status: "unused", payment_id: "", note: "auto-approve failed: " + String(e.message || e).slice(0, 150) });
    });
    _notifyAdmin(pi_pairText_("⚠️ <b>Auto-approve failed</b>", t, r) + "\n" + _esc(String(e.message || e)), r.payment_id);
    return { result: "failed", payment_id: r.payment_id, txn_id: t.txn_id };
  }
  if (!(dec && dec.tg_settled)) _notifyAdmin(pi_pairText_("✅ <b>Auto-approved</b>", t, r));   // no open request message to edit
  return { result: "approved", payment_id: r.payment_id, txn_id: t.txn_id };
}

// Why a fitting pair is still not auto-approved, or "" when it is sure.
function pi_notSureWhy_(t, r) {
  if (/^H-/.test(t.txn_id)) return "The SMS has no transaction ID.";
  if (t.chain === "ok") return "";
  if (t.chain === "none" && t.wallet === "instapay" && String(_props().getProperty("AUTO_APPROVE_INSTAPAY") || "").trim().toLowerCase() === "yes" &&
      pi_studentClaims_(r).txns.some(function (x) { return pi_sameId_(x, t.txn_id); })) return "";
  return t.chain === "none" ? "The SMS shows no balance, so it cannot be checked." :
    t.chain === "start" ? "First SMS from this wallet: no earlier balance to check against." :
    "Balance check failed (balance does not continue from the last SMS).";
}

function pi_pairText_(title, t, r) {
  var info = typeof _paymentInfo === "function" ? _paymentInfo(r) : null;
  var what = info ? info.course + (info.plan ? " · " + info.plan : "") : _prettyLesson(String(r.scope || ""));
  var sameTxn = r.pay_txn_id && pi_sameId_(r.pay_txn_id, t.txn_id);
  var sameFrom = t.from_phone && r.reference && pi_sameId_(_canonicalPhone(t.from_phone), _canonicalPhone(r.reference));
  return title + "\n\n👤 " + _esc(r.name) + " · " + _esc(r.phone) + "\n📘 " + _esc(what) +
    "\n\n📩 <b>SMS</b>" +
    "\n💰 " + _esc(t.amount) + " EGP" + (pi_walletName_(t.wallet) ? " · " + pi_walletName_(t.wallet) : "") +
    "\n📲 From: " + (t.from_phone ? _esc(_canonicalPhone(t.from_phone)) : t.wallet === "instapay" ? "not in InstaPay SMS" : "not in the SMS") +
    "\n🔢 Transaction ID: <code>" + _esc(t.txn_id) + "</code>" +
    "\n\n🧾 <b>Student wrote</b>" +
    "\n💰 " + _esc(pi_due_(r) === null ? "no price" : pi_due_(r) + " EGP") + (pi_walletName_(r.pay_method) ? " · student says " + pi_walletName_(r.pay_method) : "") +
    "\n📲 Paid from: " + _esc(r.reference || "—") +
    "\n🔢 Transaction ID: " + (r.pay_txn_id ? "<code>" + _esc(r.pay_txn_id) + "</code>" : "none") +
    "\n\n" + (sameTxn ? "✅ Same transaction ID" : sameFrom ? "✅ Same phone number" : "🔸 Matched on amount only");
}

// No sure pair: tell the owner what is most likely (on the subject's bot when there is a likely request).
function pi_reportUnclear_(focus, txns, rows, count) {
  if (focus.txn_id) {
    var t = txns.filter(function (x) { return pi_sameId_(x.txn_id, focus.txn_id); })[0];
    if (!t) return;
    var ranked = rows.map(function (r) { return { r: r, f: pi_fit_(t, r) }; }).filter(function (x) { return x.f; });
    var order = { yes: 0, wrong_amount: 1, amount_only: 2 };
    ranked.sort(function (a, b) { return order[a.f] - order[b.f]; });
    var head = count > 1 ? "🟠 <b>Money in — more than one request fits</b>"
      : ranked.length && ranked[0].f === "wrong_amount" ? "🟠 <b>Money in — WRONG AMOUNT</b>"
      : "💵 <b>Money in — no request matches yet</b>";
    var text = head + "\n\n💰 " + pi_smsLine_(t);
    if (ranked.length) {
      text += "\n\nLikely:" + ranked.slice(0, 3).map(function (x) {
        return "\n• " + _esc(x.r.name) + " · " + _esc(_prettyLesson(String(x.r.scope || ""))) + " · " +
          _esc(pi_due_(x.r) === null ? "no price" : pi_due_(x.r) + " EGP") + " (" + x.f.replace("_", " ") + ")";
      }).join("");
    } else text += "\nIf the student asks later, it will be matched then.";
    var pid1 = ranked.length === 1 || (ranked.length && ranked[0].f !== "amount_only") ? ranked[0].r.payment_id : undefined;
    var usedUp = [{ text: "🗑 Already counted / not a payment", callback_data: "sx:" + pi_key_(t.txn_id) }];
    _notifyAdmin(text, pid1, undefined, pid1 ? { txn: pi_key_(t.txn_id), rows: [usedUp] } : { rows: [usedUp] });
    return;
  }
  var r = rows.filter(function (x) { return x.payment_id === focus.payment_id; })[0];
  if (!r) return;
  var near = txns.map(function (t) { return { t: t, f: pi_fit_(t, r) }; }).filter(function (x) { return x.f; });
  if (!near.length) return;   // no SMS yet: the normal request message already went out
  var sure = near.some(function (x) { return x.f !== "amount_only"; });
  if (sure) near = near.filter(function (x) { return x.f !== "amount_only"; });
  _notifyAdmin((count > 1 ? "🟠 <b>Request fits more than one SMS</b>" : sure ? "🟠 <b>Request: SMS found, WRONG AMOUNT</b>"
      : "🟡 <b>Request: an SMS with the same amount is waiting</b>\nNothing else confirms it (no matching transaction ID or number). Check, then approve by hand.") +
    "\n\n👤 " + _esc(r.name) + " · should pay " + _esc(pi_due_(r) === null ? "no price" : pi_due_(r) + " EGP") +
    "\n🧾 Student wrote: number " + _esc(r.reference || "—") + " · txn " + _esc(r.pay_txn_id || "none") +
    (pi_walletName_(r.pay_method) ? " · " + pi_walletName_(r.pay_method) : "") +
    near.slice(0, 3).map(function (x, i) { return "\n" + (i + 1) + ". SMS " + pi_smsLine_(x.t) + (x.f === "amount_only" ? " (amount only)" : ""); }).join("") +
    "\n\nIf one of these is the payment, tap «Approve with SMS n» so that SMS is used up.",
    r.payment_id, undefined, { rows: near.slice(0, 3).map(function (x, i) {
      return [{ text: "✅ Approve with SMS " + (i + 1), callback_data: "ap:" + r.payment_id + ":" + pi_key_(x.t.txn_id) },
              { text: "🗑 SMS " + (i + 1) + " already counted", callback_data: "sx:" + pi_key_(x.t.txn_id) }];
    }) });
}

// After any decision (Telegram, dashboard, auto): an approved / free payment uses up its SMS, so it is never offered
// again. Which SMS: the one the owner picked on a Telegram button (txnHint), else the one shadow mode noted for this
// payment, else the single SMS that fits it by transaction ID or number. Never throws.
function pi_onDecided_(out, txnHint) {
  try {
    if (!out || (out.status !== "approved" && out.status !== "free")) return;
    var pid = String(out.payment_id || ""), ss = _ss(), sheet = ss.getSheetByName("Payments");
    var pay = sheet && sheet.getLastRow() >= 2 ? _sheetValuesAsObjects(sheet).filter(function (r) { return String(r.payment_id).trim() === pid; })[0] : null;
    _withLock(function () {
      var L = pi_ledger_(ss);
      if (L.rows.some(function (r) { return r.status === "used" && String(r.payment_id) === pid; })) return;   // already has its SMS
      var open = L.rows.filter(function (r) { return r.status === "unused" && r.direction === "in"; });
      var pick = txnHint ? open.filter(function (r) { return pi_sameId_(r.txn_id, txnHint); }) : [];
      if (!pick.length) pick = open.filter(function (r) { return String(r.note).indexOf("would approve " + pid) !== -1; });
      if (!pick.length && pay) pick = open.filter(function (r) {
        var f = pi_fit_({ txn_id: r.txn_id, amount: Number(r.amount), from_phone: String(r.from_phone || "") }, pay);
        return f === "yes" || f === "wrong_amount";
      });
      if (pick.length !== 1) return;
      pi_setTxn_(L, pick[0]._row, { status: "used", payment_id: pid, note: "approved by hand " + _fmt(new Date(), TZ, true) });
    });
  } catch (e) { console.error("pi_onDecided_ failed: " + e); }
}

// Owner tapped «already counted» (sx:<txn>): that SMS is used up without approving anything, so it is never offered
// for another request (money the owner already counted by hand, a payment from before the intake, a refund...).
// Returns the verdict line for the Telegram message. Never throws.
function pi_closeSmsFromTelegram_(txnKey) {
  try {
    return _withLock(function () {
      var L = pi_ledger_(_ss()), row = L.rows.filter(function (r) { return pi_sameId_(r.txn_id, txnKey); })[0];
      if (!row) return "⚠️ SMS not found.";
      if (row.status !== "unused") return "ℹ️ This SMS was already " + row.status + ".";
      pi_setTxn_(L, row._row, { status: "used", note: "already counted (owner, Telegram) " + _fmt(new Date(), TZ, true) });
      return "🗑 SMS " + row.txn_id + " marked as already counted: it will not be suggested again.";
    });
  } catch (e) { return "⚠️ " + String(e.message || e).slice(0, 200); }
}

/** Editor: marks EVERY open money-in SMS as already counted (the owner checked that all of them were paid for and
 *  counted), then sends the list to Telegram, with the requests still pending. Approves and rejects nothing. */
function pi_closeAllOpenSms() {
  var ss = _ss(), stamp = _fmt(new Date(), TZ, true);
  var closed = _withLock(function () {
    var L = pi_ledger_(ss), out = [];
    L.rows.forEach(function (r) {
      if (r.status !== "unused" || r.direction !== "in") return;
      pi_setTxn_(L, r._row, { status: "used", note: "already counted (owner closed all open SMS) " + stamp });
      out.push(r);
    });
    return out;
  });
  var pending = pi_pendingRequests_(ss);
  _notifyAdmin("🗑 <b>Open SMS closed: " + closed.length + "</b>" +
    closed.slice(0, 20).map(function (r) { return "\n• " + pi_smsLine_(r) + " · " + _esc(String(r.logged_at).slice(0, 16)); }).join("") +
    (closed.length > 20 ? "\n… and " + (closed.length - 20) + " more" : "") +
    "\n\nNone of these will be suggested for a request again." +
    "\n\n🧾 Requests still pending: " + pending.length +
    pending.slice(0, 10).map(function (r) { return "\n• " + _esc(r.name) + " · " + _esc(pi_due_(r) === null ? "no price" : pi_due_(r) + " EGP") + " · " + _esc(String(r.created_at).slice(0, 16)); }).join(""));
  return { closed: closed.length, pending: pending.length };
}

function pi_hash_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ((b + 256) % 256).toString(16).replace(/^(.)$/, "0$1"); }).join("").slice(0, 16).toUpperCase();
}

// ---------------------------------------------------------------------------------------------------------
// 5. Daily summary (time trigger): SMS with no request after 24 h, requests with no SMS after 24 h.
//    Also closes shadow rows whose request the owner already approved by hand.
// ---------------------------------------------------------------------------------------------------------
function pi_dailySummary() {
  if (pi_mode_() === "off") return null;
  var ss = _ss(), cutoff = _fmt(new Date(Date.now() - 24 * 3600 * 1000), TZ, true);
  var oldTxns = _withLock(function () {
    var L = pi_ledger_(ss), left = [];
    L.rows.forEach(function (r) {
      if (r.status !== "unused" || r.direction !== "in") return;
      var m = /would approve (p[0-9a-f]+)/.exec(String(r.note));
      var st = m ? pi_paymentStatus_(ss, m[1]) : "";
      if (st && st !== "pending") { pi_setTxn_(L, r._row, { status: st === "rejected" ? "ignored" : "used", payment_id: m[1] }); return; }
      if (String(r.logged_at) <= cutoff) left.push(r);
    });
    return left;
  });
  var oldReqs = pi_pendingRequests_(ss).filter(function (r) { return String(r.created_at) <= cutoff; });
  if (!oldTxns.length && !oldReqs.length) return { txns: 0, requests: 0 };
  var text = "📊 <b>Payments: open for more than 24 h</b>";
  if (oldTxns.length) text += "\n\n💵 SMS with no request (" + oldTxns.length + "):" + oldTxns.slice(0, 15).map(function (r) {
    return "\n• " + pi_smsLine_(r) + " · " + _esc(String(r.logged_at).slice(0, 16));
  }).join("");
  if (oldReqs.length) text += "\n\n🧾 Requests with no SMS (" + oldReqs.length + "):" + oldReqs.slice(0, 15).map(function (r) {
    return "\n• " + _esc(r.name) + " · " + _esc(pi_due_(r) === null ? "no price" : pi_due_(r) + " EGP") + " · ref " + _esc(r.reference) + (pi_walletName_(r.pay_method) ? " · " + pi_walletName_(r.pay_method) : "") + " · " + _esc(String(r.created_at).slice(0, 16));
  }).join("");
  _notifyAdmin(text);
  return { txns: oldTxns.length, requests: oldReqs.length };
}

/** Editor: run once. Daily summary at 21:00 Cairo. */
function pi_installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === "pi_dailySummary") ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger("pi_dailySummary").timeBased().atHour(21).everyDays(1).inTimezone(TZ).create();
  return "pi_dailySummary trigger set (21:00 daily)";
}

/** Editor: pure checks of the parser and the matching rules (no sheets, no messages). */
function pi_selfTest() {
  var fails = [], t = function (name, ok) { if (!ok) fails.push(name); };
  var p = pi_parseSms_("تم استلام مبلغ 250.00 جنيه من رقم 01012345678. رقم العملية 123456789012. رصيدك الحالي 1,250.00 جنيه");
  t("ar in", p.ok && p.direction === "in" && p.amount === 250 && p.from_phone === "01012345678" && p.txn_id === "123456789012" && p.balance === 1250);
  p = pi_parseSms_("You have received EGP 100 from 01112345678. Transaction ID: AB12CD34. Your balance is EGP 400.50");
  t("en in", p.ok && p.amount === 100 && p.txn_id === "AB12CD34" && p.balance === 400.5);
  t("unread", !pi_parseSms_("hello").ok);
  var txn = { txn_id: "123456789012", amount: 250, from_phone: "01012345678" };
  t("fit by txn", pi_fit_(txn, { amount: 250, reference: "123456789012" }) === "yes");
  t("fit by phone", pi_fit_(txn, { amount: 250, reference: "+201012345678" }) === "yes");
  t("wrong amount", pi_fit_(txn, { amount: 200, reference: "01012345678" }) === "wrong_amount");
  Logger.log("pi_selfTest: " + (fails.length ? "FAIL " + fails.join(", ") : "all passed"));
  return fails.length ? "FAIL " + fails.join(", ") : "ok";
}
