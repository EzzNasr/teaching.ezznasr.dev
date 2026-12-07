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

## 2. iPhone (Shortcuts), button by button

Do this on the iPhone that gets the wallet SMS. About 15 minutes. Have ready: your 16-character iPhone key (from
`Get-Key16` / the PowerShell line), and this guide open on Telegram so you can copy the URL and the Arabic words.

If a button on your iPhone has a slightly different name, tap the closest one. The app **Shortcuts** is Apple's, with a
blue-and-pink squares icon. If it is not on the phone, get it free from the App Store.

### Part A: make the shortcut (does the sending)

1. Open **Shortcuts**.
2. At the bottom, tap **Shortcuts** (left tab).
3. Top right, tap **+**. An empty screen called **New Shortcut** opens.
4. **Name it:** tap the words **New Shortcut** at the very top → tap **Rename** → delete the text → type
   `Forward payment SMS` → tap **Done** on the keyboard.
5. **Let it receive a message:** at the bottom of the screen tap the **ⓘ** button (a small "i" in a circle) →
   switch on **Show in Share Sheet** → tap **Done** (top right).
6. A new line appeared at the top: *Receive **Images and 18 more** input from **Share Sheet***.
   - Tap the blue words **Images and 18 more** → tap **Clear** (top) → tap **Text** so it gets a tick → tap anywhere
     outside the list.
   - Under that line it says *If there's no input: **Continue***. Tap the blue word **Continue** → tap **Get Clipboard**.
     (This lets you test it: copy an SMS, then run the shortcut.)
7. **Add the sending step:** at the bottom tap the search box **Search for apps and actions** → type `Get Contents of URL`
   → tap **Get Contents of URL** in the results. It is added as *Get contents of **URL***.
8. **Put in the address:**
   - Tap the blue word **URL** (if it shows **Shortcut Input** instead, tap that, then tap **Clear**, then tap the empty
     box).
   - Paste this address (copy it from Telegram):
     `https://script.google.com/macros/s/AKfycbzpyJWSI9aRseig5JBmydzo34ogfNYv9qQH1HrzIUGcgETF1rk4pE8qO8j7Hp3FrVjCvw/exec`
   - Tap **Done** on the keyboard.
9. **Open its settings:** tap the small arrow **›** at the right end of that action. New lines appear: **Method**,
   **Headers**, **Request Body**.
10. Tap **GET** next to Method → tap **POST**. Request Body now says **JSON**. Leave Headers alone.
11. **Add field 1:** tap **Add new field** → tap **Text**. A row with two grey boxes appears.
    - Tap the left box (**Key**) → type `action`.
    - Tap the right box (**Text**) → type `payment_notice`.
12. **Add field 2:** tap **Add new field** → **Text**.
    - Left box: `source_key`
    - Right box: your 16-character key (only the key, not `iphone:`). Check every letter: capitals matter.
13. **Add field 3:** tap **Add new field** → **Text**.
    - Left box: `text`
    - Right box: tap it, then look **just above the keyboard**: a row of blue choices appears. Tap **Shortcut Input**.
      The box now shows a blue **Shortcut Input** token (not typed letters).
14. **Show the answer while testing:** tap the search box at the bottom → type `Show Result` → tap **Show Result**.
    It is added as *Show **Contents of URL***.
15. Tap **Done** (top right). The shortcut is saved as a tile on the Shortcuts tab.

### Part B: test the shortcut by hand

1. Open **Messages** → open the Vodafone Cash chat → **press and hold** one payment message (money received) → tap **Copy**.
2. Open **Shortcuts** → **Shortcuts** tab → tap the tile **Forward payment SMS** once.
3. A box pops up with the answer:
   - starts with `{"ok":true` → it works. Check the `PayTxns` tab in the Sheet: a new row is there.
   - `Unknown source` → the key in field 2 is not the same as in `PAYMENT_SOURCE_KEYS`. Fix it (step 12).
   - a long HTML page, or an error → the address (step 8) or POST (step 10) is wrong.
   Running it twice on the same SMS is harmless.
4. **Remove the answer box** (so it does not pop up every time): press and hold the tile → **Edit** (or tap the **⋯**
   on the tile) → on the **Show Result** action tap the **ⓧ** at its right end → **Done**.

### Part C: make it run by itself (3 automations)

Make these three, one after the other. Copy each word from Telegram.

| # | Word to type in "Message Contains" | Catches |
|---|---|---|
| 1 | `رصيدك` | Vodafone Cash and Orange Cash, in and out (Arabic) |
| 2 | `balance` | money-out SMS in English |
| 3 | `تحويل لحظي` | InstaPay |

For each one:

1. **Shortcuts** → at the bottom tap **Automation** (middle tab).
2. Tap **+** top right (or the big **New Automation** button the first time).
3. Scroll the list and tap **Message**.
4. Next to **Message Contains** tap **Choose** → paste the word → tap **Done**. Leave **Sender** empty.
5. Lower on the same screen tap **Run Immediately** (so it gets the tick, not "Run After Confirmation").
   Switch **Notify When Run** off.
6. Tap **Next** (top right).
7. Tap **New Blank Automation**.
8. Tap the search box at the bottom → type `Run Shortcut` → tap **Run Shortcut**. It shows *Run **Shortcut***.
9. Tap the blue word **Shortcut** → tap **Forward payment SMS**.
10. Tap the arrow **›** at the right end of that action → next to **Input** tap **Choose** → tap **Shortcut Input**.
11. Now tap the blue **Shortcut Input** token you just added → a list appears → tap **Content**. The token should now
    read **Content** (the message text). Leave **Show While Running** off.
12. Tap **Done** (top right). The automation shows in the Automation list.

### Part D: check it for real

1. Get a small payment (or send 1 EGP from another wallet to yours).
2. Wait a minute, then look at the `PayTxns` tab: a new row with the amount, the number it came from and the transaction
   number.
3. Nothing there? Open **Shortcuts** → **Automation** → tap the automation → make sure **Run Immediately** is ticked.
   Then repeat Part B to check the shortcut itself.

**Good to know:**
- It works only while the iPhone is on and has internet. A missed SMS approves nobody: that payment waits for your
  normal Approve tap on Telegram.
- Forward a missed SMS by hand any time: press and hold it in Messages → **Copy** → tap the tile **Forward payment SMS**.
- If an SMS matches two automations it is sent twice; the backend keeps it once.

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
