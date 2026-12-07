# Payment SMS forwarding (auto-approval, module A)

The phone that gets the wallet SMS forwards each one to the backend (`payment_notice`). The backend logs it in the
`PayTxns` tab and matches it to a pending payment request. Code: `tools/quiz-maker-v2/apps_script/PaymentIntake.gs`.

## 1. Backend setup (once, after the deploy)

Script Properties (Apps Script editor → Project settings):

| Property | Value |
|---|---|
| `PAYMENT_SOURCE_KEYS` | `iphone:<key>` — one entry per phone, comma separated, e.g. `iphone:k1,android:k2`. A key is any random text of 16+ characters. Delete an entry to retire that phone. |
| `AUTO_APPROVE` | `shadow` (default: reports "would approve", you still tap Approve) → `on` after a good week → `off` to only log. |
| `AUTO_APPROVE_INSTAPAY` | leave empty. `yes` = an InstaPay SMS (no balance) may auto-approve, only when the student typed its exact reference number. |

Then run `pi_installDailyTrigger` once (daily summary at 21:00) and `pi_selfTest` (should log "all passed").

What is auto-approved (`on`): money in, amount = the request's price, the student typed the same transaction /
reference number or the number they paid from, exactly one request and one SMS fit, and the balance continues
from the previous SMS of the same wallet. Everything else (wrong amount, two candidates, first SMS of a wallet,
no balance, balance break, unread wording) comes to Telegram with the Approve buttons, as today.

**Forward money-out SMS too** (transfers, withdrawals): they keep the balance chain going. If one is missed, the next
incoming payment of that wallet goes to manual once, then the chain continues.

## 2. iPhone (Shortcuts)

1. Shortcuts → Automation → **+** → **Message**.
2. Sender: the wallet's sender name exactly as Messages shows it (Vodafone Cash, Orange Cash, your bank for InstaPay).
   Make one automation per sender. Choose **Run Immediately** (turn off "Notify When Run" if you like).
3. Action **Get Contents of URL**:
   - URL: the web app `/exec` URL (the same one the site uses).
   - Method: **POST**. Request Body: **JSON**, four fields:
     - `action` (Text) = `payment_notice`
     - `source_key` (Text) = your iphone key
     - `text` (Text) = **Shortcut Input → Content** (the message text)
     - `received_at` (Text) = **Current Date**
4. Test: send yourself a small amount, check the `PayTxns` tab has a new row.

## 3. Android (MacroDroid)

1. Trigger: **SMS Received** → from the wallet sender (pick it from the list or type the sender name) → any content.
2. Action **Text Manipulation** → Replace all, source `[sms_message]`, regex `[\r\n"\\]`, replace with a space,
   save to a string variable `smsText` (keeps the JSON valid).
3. Action **HTTP Request**: POST, the `/exec` URL, content type `application/json`, body:
   ```json
   {"action":"payment_notice","source_key":"<android key>","text":"[lv=smsText]","received_at":"[year]-[month_digit]-[dayofmonth] [hour]:[minute]"}
   ```
4. Battery: exclude MacroDroid from battery optimisation, so it runs when the screen is off.

## 4. Safety notes

- The key on the phone is the only thing that lets a phone post SMS: keep it private; to change it, edit
  `PAYMENT_SOURCE_KEYS`.
- Filter by **sender name** on the phone. A forged SMS from a normal number is dropped by the filter, and one that
  slips through still fails the balance check.
- Sending the same SMS twice is harmless (one row per transaction ID).
