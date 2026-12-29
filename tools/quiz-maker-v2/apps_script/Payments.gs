// Payments: the owner's list of payment requests, and approving or rejecting one.

// status: pending (default) | approved | rejected | all. Newest first, at most 300.
function handleAdminListPayments(payload) {
  _requireAdminAny(payload);
  var want = String(payload.status || "pending").trim().toLowerCase();
  if (["pending", "approved", "rejected", "all"].indexOf(want) === -1) {
    throw new Error('status must be "pending", "approved", "rejected" or "all".');
  }
  var wallets = typeof pi_walletByPayment_ === "function" ? pi_walletByPayment_() : {};   // PaymentIntake.gs: SMS wallet per payment
  var list = db_("Payments").objects().map(function (r) {
    return { payment_id: String(r.payment_id || ""), phone: String(r.phone || ""), name: String(r.name || ""),
             scope: String(r.scope || ""), reference: String(r.reference || ""), note: String(r.note || ""),
             status: String(r.status || "").trim().toLowerCase(), created_at: String(r.created_at || ""),
             decided_at: String(r.decided_at || ""), info: _paymentInfo(r),
             pay_method: String(r.pay_method || ""), wallet: wallets[String(r.payment_id || "").trim()] || "" };
  }).filter(function (p) { return want === "all" || p.status === want; }).reverse();
  return { ok: true, payments: list.slice(0, 300) };
}

// Approve (writes the entitlement) or reject a PENDING request. scope may widen what
// the student asked for (e.g. their whole grade); expires_at / days / DEFAULT_ACCESS_DAYS
// set how long it lasts.
function handleAdminDecidePayment(payload) {
  _requireAdminAny(payload);
  var id = String(payload.payment_id == null ? "" : payload.payment_id).trim();
  var decision = String(payload.decision == null ? "" : payload.decision).trim().toLowerCase();
  if (!id) throw new Error("Missing payment_id.");
  // "free": the student gets the same access as approve, but the row is stored as "free" so it is never counted as a sale.
  if (decision !== "approve" && decision !== "reject" && decision !== "free") throw new Error('decision must be "approve", "free" or "reject".');
  var scopeOverride = payload.scope ? _normalizeScope(payload.scope) : "";
  var explicit = payload.expires_at ? _cleanYmd(payload.expires_at) : "";
  var days = decision !== "reject" && !explicit && payload.never !== true ? _accessDays(payload) : 0;

  var res = _withLock(function () {
    var payments = db_("Payments");
    if (!payments.count()) throw new Error("No such payment.");
    var row = payments.need(["payment_id", "phone", "name", "scope", "reference", "note", "status", "created_at", "decided_at"]).rows()
      .filter(function (r) { return String(r.payment_id).trim() === id; })[0];
    if (!row) throw new Error("No such payment.");
    var status = _rowStatus(row), phone = _canonicalPhone(row.phone) || String(row.phone);
    if (status !== "pending") throw new Error("This request was already " + status + ".");

    var out = { ok: true, payment_id: id, phone: String(row.phone), name: String(row.name) };
    if (decision !== "reject") {
      var scope = scopeOverride || _normalizeScope(row.scope);
      var g;
      var subSuffix = _subscriptionGradeSuffix(scope);
      if (subSuffix) {
        // Subscription scopes: the manual scope/duration inputs are ignored — access
        // always runs to the grade's year-end.
        var yearEnd = _gradeYearEnd(subSuffix);
        if (_todayCairo() > yearEnd) {
          throw new Error("This grade's year has already ended (" + yearEnd + ") \u2014 update YEAR_END_" + subSuffix + " first.");
        }
        g = _grantRaw(null, phone, scope, yearEnd, 0, "payment:" + id);
      } else {
        g = _grantRaw(null, phone, scope, explicit, days, "payment:" + id);
      }
      out.scope = g.scope; out.expires_at = g.expires_at; out.extended = g.extended;
    }
    out.status = decision === "approve" ? "approved" : decision === "free" ? "free" : "rejected";
    payments.update(row._row, { status: out.status, decided_at: _fmt(new Date(), TZ, true) });
    return out;
  });
  if (typeof pi_onDecided_ === "function") pi_onDecided_(res, payload.txn_hint);   // PaymentIntake.gs: use up its SMS
  var verdict = payload.settle_note ? String(payload.settle_note)
    : decision === "free" ? "\ud83c\udf81 <b>Free access</b> (not a sale)" : decision === "approve" ? "\u2705 Approved" : "\u274c Rejected";
  res.tg_settled = _tgSettlePaymentMsgs_(id, verdict);
  return res;
}
