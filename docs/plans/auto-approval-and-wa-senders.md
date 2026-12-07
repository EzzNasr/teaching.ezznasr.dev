# Plan: automatic payment approval + per-teacher WhatsApp senders

Status: plan only (2026-12-07). Nothing built yet. Backend live = Version 88.

## Goal

1. A payment is approved by itself when a real incoming-money SMS matches the student's request. Anything unclear still goes to the owner on Telegram, as today.
2. Each teacher's follow-up messages go out from a WhatsApp number chosen per teacher, all hosted on one home phone.
3. The parts are separate modules: changing where SMS come from, or which number sends, touches one setting, not code.

## Keep what already works

| Already built | Reused as |
|---|---|
| `Payments` tab, `request_access`, double-tap check | the request side of matching (unchanged for students) |
| `handleAdminDecidePayment` + `_grantRaw` | the only way access is granted; auto-approve calls the same path |
| Per-subject Telegram bots, `_notifyAdmin` | where unclear payments and daily summaries go |
| `FollowupWhatsApp.gs` outbox (`FU2_WA_HEADERS`), claim → send → report, 15-min lease, TEST/LIVE modes | the outbox; gains a few columns, keeps its flow |
| `tools/wa-sender` (Baileys 7, journal, loop, net fix, Termux boot scripts) | the sender; gains multi-session, keeps its loop and journal |

Nothing is rewritten from scratch.

## Modules

### A. Payment intake (new file `PaymentIntake.gs`)

- **Endpoint** `payment_notice {source_key, text, received_at}`. Any source can call it: an iPhone Shortcut now, Termux on the home phone later. Each source has its own key (script property list); turning a key off retires that source.
- **SMS reader**: one small parser per SMS format (Vodafone Cash first). Pulls amount, sender number, transaction ID, new balance. Unknown wording → saved as "unread" and the owner is told.
- **Ledger tab `PayTxns`**: one row per transaction ID (unique). Columns: txn_id, source, amount, from_phone, balance_after, received_at, status (unused / used / ignored), payment_id, raw_text.
- **Balance check**: if the SMS shows a balance, it must equal the last balance + amount (withdrawal SMS keep the chain). A break → manual.
- **Matching, both ways**: on a new SMS look for the pending request; on a new request look for an unused transaction. Match = same amount (from the scope's price) **and** (same transaction ID typed by the student, **or** same paid-from number). Exactly one candidate → approve through the existing decide path and mark the transaction used. Zero or two+ → nothing automatic; the subject bot shows it to the owner with the likely match.
- **Daily summary** on Telegram: payments with no request after 24 h, requests with no payment after 24 h.
- **Switch** `AUTO_APPROVE` = off / shadow / on. Shadow = match and report "would approve" without approving, for the first week.
- Student form: optional field "transaction ID from your receipt SMS". Existing "reference / paid-from number" field stays.

### B. Message producers (existing follow-up code)

- The follow-up page keeps composing and scheduling. Each queued row now also carries `teacher_id`, `not_after` (drop if not sent by then) and `dedupe_key`.
- Later (phase B2): a teacher can queue their own students' messages from their own pages, scoped by the existing teacher checks. Owner-only today.

### C. Routing (one column, no new module)

- New column `wa_session` on each teacher's record (e.g. `ezz-main`, `adam-01`). The sender reads it **at claim time**, so re-pointing a teacher moves messages already waiting.

### D. Sender on the home phone (extend `tools/wa-sender`)

- One device token (`WA_DEVICE_TOKEN` + allowed session list) replaces the single `WA_SENDER_TOKEN`. Old token keeps working during the switch.
- `sessions/<name>/` folder per WhatsApp number; `npm run pair -- --session adam-01` links one number by pairing code.
- One loop, one backend call per poll for all sessions (Apps Script quota). Each session sends only its own rows, slowly, with its own daily cap and quiet hours, whatever the producers asked for.
- The SMS forwarder is a **separate** Termux program (`termux-sms-list`, sender-ID filter, posts to `payment_notice`), so a WhatsApp crash never stops payments.
- The sender's interface (claim / send / report) stays small, so one number can later move to Meta's official WhatsApp API by swapping only the sending part.

## Rules and risks

- Teachers use **dedicated SIMs**, not personal numbers: a linked session can read all chats of its number, and the unofficial client carries ban risk. Tell each teacher.
- Each number's own phone must come online at least every 14 days to keep the link.
- Payments never depend on WhatsApp.
- Nobody gets access without a matching real payment; every unclear case falls back to today's Telegram approval.
- Backend deploys only through `scripts/deploy_backend.js`, one at a time.

## What the owner provides

1. 2–3 real Vodafone Cash payment SMS (personal details blanked): one from another Vodafone wallet, one from Orange/e& Cash, one via InstaPay.
2. Phone type (iPhone or Android) for the Shortcut / MacroDroid steps.
3. Later: the used Android phone, a new Vodafone line with a Vodafone Cash wallet, one SIM per teacher who wants WhatsApp.
4. Decisions: wrong amount always manual? (proposed yes). Daily cap and quiet hours per number (proposed 20/day, 9:00–21:00).

## Build order and sessions

| # | Session | Does | Files | Depends on | Model |
|---|---|---|---|---|---|
| 1 | **payment-intake** | Module A + Shortcut steps + tests, shadow mode first | `PaymentIntake.gs`, small hook in `Code.gs` request path, student form field | SMS samples | Opus (money logic) |
| 2 | **wa-multi-sender** | Modules B (columns), C, D (multi-session, device token, caps, `not_after`); keeps TEST mode | `FollowupWhatsApp.gs`, teacher record column, `tools/wa-sender/*` | nothing | Sonnet |
| 3 | **home-phone-setup** | Termux on the used phone, SMS forwarder program, move sender, pair numbers | `tools/wa-sender/termux`, new `tools/sms-forwarder` | 1, 2 and the phone | Sonnet |
| 4 | **teacher-queueing** (B2) | Teachers queue their own follow-ups | follow-up pages + router | 2 | Sonnet |

Sessions 1 and 2 touch different files and can run at the same time; their backend deploys go one after the other. 3 waits for the phone. 4 only when a second teacher needs it.

Smallest first step: session 1 in shadow mode, fed by the owner's Shortcut, for one week.
