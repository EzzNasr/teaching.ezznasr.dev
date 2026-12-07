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

You make **one shortcut** that sends a text to the backend, then a few **automations** that hand it every wallet SMS.
That way you can test the shortcut by hand, and every automation uses the same one.

### 2a. The shortcut "Forward payment SMS"

1. Open **Shortcuts** → **Shortcuts** tab → **+** (top right). Rename it (tap the name at the top) to
   `Forward payment SMS`.
2. Tap the **(i)** / settings button → turn on **Show in Share Sheet** → under **Share Sheet Types** keep only
   **Text**. Back in the editor, the first line now reads *Receive **Text** from **Share Sheet***: tap
   **If there's no input** → choose **Ask For** → **Text** (this is what lets you test it by hand).
3. Add the action **Format Date** (search "Format Date"). Date = **Current Date**, Date Format = **ISO 8601**.
4. Add the action **Get Contents of URL**.
   - URL: `https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec`
   - Tap **Show More** (the arrow). Method: **POST**. Headers: none. Request Body: **JSON**.
   - Tap **Add new field** → **Text** four times and fill them in (key on the left, value on the right):

     | Key | Value |
     |---|---|
     | `action` | `payment_notice` |
     | `source_key` | your 16-character iPhone key (exactly as in `PAYMENT_SOURCE_KEYS`, without `iphone:`) |
     | `text` | the blue variable **Shortcut Input** (tap the value box → pick it from the variable bar above the keyboard) |
     | `received_at` | the blue variable **Formatted Date** |

5. While testing, add **Show Result** at the end (it shows the backend's answer). Delete it once everything works.
6. **Test it now:** tap ▶. Paste one real payment SMS you already have (from Messages: long-press → Copy).
   The answer should start with `{"ok":true`, and the `PayTxns` tab gets a new row.
   - `Unknown source` → the key in `source_key` does not match `PAYMENT_SOURCE_KEYS`.
   - An HTML page / error → the URL or Method is wrong.
   - Pasting the same SMS again is harmless (one row per transaction number).

### 2b. The automations (they run by themselves)

iOS can only filter wallet SMS by **words in the message** (the "Sender" box needs a contact, and wallet senders are
names, not numbers). Make one automation per phrase below. If two automations catch the same SMS it is sent twice,
which is harmless.

| Automation | "Message Contains" | Catches |
|---|---|---|
| 1 | `رصيدك` | Vodafone Cash and Orange Cash, in and out (Arabic) |
| 2 | `balance` | Vodafone Cash and Orange Cash money out (English) |
| 3 | `تحويل لحظي` | InstaPay to/from your bank account |

For each one:

1. **Shortcuts** → **Automation** tab → **+** (or **New Automation**) → **Message**.
2. **Message Contains** → type the phrase from the table. Leave Sender empty.
3. Choose **Run Immediately** (not "Run After Confirmation"), and turn **Notify When Run** off. Tap **Next**.
4. Tap **New Blank Automation** → add the action **Run Shortcut** → pick **Forward payment SMS**.
5. Tap the arrow on that action → **Input** → choose the blue variable **Shortcut Input**, then tap it once more and
   pick **Content** (so the shortcut gets the message text, not the whole message). Tap **Done**.

### 2c. Check it end to end

1. Ask someone to send you a small amount (or send 1 EGP from another wallet).
2. Within a minute the `PayTxns` tab should show a row with the amount, the sender's number and the transaction number.
3. If no row appears: open **Shortcuts** → **Automation**, check the automation is on and set to **Run Immediately**,
   then test the shortcut by hand again (2a step 6).

**Keep in mind:** this works only while your iPhone is on and has internet. A missed SMS approves nobody: that payment
waits for your normal Approve tap on Telegram, as before. You can also forward a missed SMS later by hand:
long-press it in Messages → **Copy** → run **Forward payment SMS** → paste.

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
