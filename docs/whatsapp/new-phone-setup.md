# The new phone: three sending numbers (ezz-main, Mr Sherif, Mr Adam)

> **Easier way (2026-12-14):** after step B1-B2, run the one setup line from `phone-manager-plan.md` in Termux and do the
> rest from the Quiz Maker app, tab **5. WhatsApp phone** (Let this PC in, Test, Save to phone, Link, backups, Migrate).
> The manual steps below still work and explain what the app does.

Written 2026-12-13. The new phone replaces the old spare phone. It runs three WhatsApp sessions, all **send** only:

| Session | Number | Sends |
|---|---|---|
| `ezz-main` | the main number (moves from the old phone) | the owner's queued parent messages, as today |
| `sherif-01` | Mr Sherif's number | his own queued messages (quiz marks today) |
| `adam-01` | Mr Adam's number | his own queued messages (quiz marks today) |

The personal number (the inbox, receive only) is **not** on this phone yet. When it is added: README section F.

Each number is linked as a **linked device** (like WhatsApp Web). Mr Sherif and Mr Adam keep using WhatsApp on their own phones
as normal. To link a number, someone has to type an 8-character code into **that number's** WhatsApp within about 3 minutes, so
call each teacher while you do step B7. A linked device logs out if the number's own phone stays offline for about 14 days.

## A. Apps Script (on the PC, about 5 minutes)

1. Check that the live backend has `fu2_wa_setupDevice` and `fu2_wa_setTeacherSession` (the editor's function list). If not, deploy first.
2. Run **`fu2_wa_setupDevice("ezz-main,sherif-01,adam-01")`**. The log shows the **device token** (`wa_token`). If the old phone
   already used `WA_DEVICE_TOKEN`, this is the same token: the old phone must be stopped (step B6) before the new one starts.
3. Point each teacher at their number (their account phone, as on the Students sheet):
   `fu2_wa_setTeacherSession("01xxxxxxxxx", "sherif-01")` and `fu2_wa_setTeacherSession("01xxxxxxxxx", "adam-01")`.
   Until a teacher has a `wa_session`, their messages wait; they are never sent from somebody else's number.
4. Leave `WA_MODE` as it is. Messages for a number that is not linked yet simply wait.

## B. The phone (about 40 minutes)

1. **Battery and Wi-Fi (Samsung).** Keep it on the charger and on home Wi-Fi.
   - Settings > Apps > Termux > Battery > **Unrestricted** (same for Termux:Boot and Termux:API).
   - Battery and device care > Battery > Background usage limits: **Put unused apps to sleep** off; the three Termux apps in
     **Never sleeping apps**.
   - Battery > More battery settings: **Adaptive battery** off, **Protect battery** on (stops at 85% on the charger).
   - Device care > Auto optimization: **Auto restart** off.
   - Wi-Fi > ⋮ > Advanced: keep Wi-Fi on during sleep. Recent apps: Termux icon > **Lock this app**.
2. **Apps.** Install **F-Droid** (f-droid.org), then from F-Droid: **Termux**, **Termux:Boot** and **Termux:API** (not the Play Store
   versions). Open Termux:Boot once.
3. **Termux packages and SSH** (so the PC can reach it, port 8022):
   ```bash
   pkg update && pkg install -y nodejs-lts git openssh termux-api
   passwd            # choose the SSH password
   sshd && whoami    # note the user name; the phone's IP is under Wi-Fi details
   ```
4. **The code:**
   ```bash
   git clone https://github.com/EzzNasr/teaching.ezznasr.dev.git ~/teaching.ezznasr.dev
   cd ~/teaching.ezznasr.dev/tools/wa-sender
   echo "allow-git=all" > .npmrc      # Baileys pulls libsignal from GitHub (npm EALLOWGIT otherwise)
   npm install --omit=optional
   npm test                           # 30 + 38 + 53 checks should pass
   cp config.example.json config.json && nano config.json
   ```
5. **config.json.** It already lists the three sessions. Fill in:
   - `api_url`: the `/exec` URL (from `contract/att_config.js`);
   - `wa_token`: the device token from A2;
   - each `phone_number`, with the country code (`2010…`).
   Keep `daily_cap` at **10** for `sherif-01` and `adam-01` for the first two weeks (new senders are the ones WhatsApp watches;
   README section 5), then raise it. `ezz-main` keeps 20.
6. **Move `ezz-main` from the old phone** (keeps its login and its journal, so nothing is sent twice). Do this when the old phone
   is idle (no messages being sent).
   - On the **old** phone, in Termux, stop it for good (otherwise its 15-minute watchdog starts it again):
     ```bash
     termux-job-scheduler --cancel-all
     rm -f ~/.termux/boot/00-wa-up.sh && sed -i '/wa-up.sh/d' ~/.bashrc
     pkill -f start-wa-sender; pkill -f "node sender.js"
     ```
   - On the **PC**, copy the old phone's login folder to the new phone (OLD / NEW = the phones' IPs, U = the Termux user names).
     If the old phone has `sessions/ezz-main/`:
     ```powershell
     scp -P 8022 -r U@OLD:teaching.ezznasr.dev/tools/wa-sender/sessions/ezz-main $env:TEMP\ezz-main
     ```
     ```powershell
     ssh -p 8022 U@NEW "mkdir -p teaching.ezznasr.dev/tools/wa-sender/sessions"
     ```
     ```powershell
     scp -P 8022 -r $env:TEMP\ezz-main U@NEW:teaching.ezznasr.dev/tools/wa-sender/sessions/
     ```
     If it is an older install with `auth/` and `data/` instead, copy those two folders into `tools/wa-sender/` on the new phone:
     the first start moves them into `sessions/ezz-main/` by itself.
     Then delete `$env:TEMP\ezz-main` (it is a WhatsApp login).
   - **Or** start fresh instead: `npm run pair -- --session ezz-main` on the new phone, then on the main number's WhatsApp
     remove the old phone under **Linked devices**.
   - Never run the same login on both phones at once: the two connections throw each other out.
7. **Link Mr Sherif and Mr Adam**, one at a time, with the teacher on the phone:
   ```bash
   npm run pair -- --session sherif-01
   ```
   Read him the 8-character code. On **his** phone: **WhatsApp > ⋮ > Linked devices > Link a device > Link with phone number
   instead**, and he types it. When Termux says "Linked and connected", press Ctrl+C. Then the same with `--session adam-01`.
8. **Check each number** (optional). `npm run selftest -- --session sherif-01` sends ONE message to that number's own
   "Message yourself" chat, so **the teacher will see it on his phone**: tell him first. `ezz-main` was checked before.
9. **Start by itself** (boot, opening Termux, a 15-minute watchdog):
   ```bash
   cp termux/wa-up.sh termux/start-wa-sender.sh ~/.termux/ && chmod +x ~/.termux/*.sh
   mkdir -p ~/.termux/boot && printf '#!/data/data/com.termux/files/usr/bin/sh\nsh ~/.termux/wa-up.sh boot\n' > ~/.termux/boot/00-wa-up.sh && chmod +x ~/.termux/boot/00-wa-up.sh
   echo 'sh ~/.termux/wa-up.sh opened >/dev/null 2>&1' >> ~/.bashrc
   termux-job-scheduler --job-id 1 --period-ms 900000 --persisted true --script ~/.termux/wa-up.sh
   ```
10. **Reboot**, then check:
    ```bash
    tail -n 30 ~/teaching.ezznasr.dev/tools/wa-sender/data/sender.log
    ```
    Expect `[ezz-main] WhatsApp connected`, `[sherif-01] WhatsApp connected`, `[adam-01] WhatsApp connected`, each number's
    `daily cap … sends 9:00-21:00`, and an `idle:` line. The follow-up page's WhatsApp status shows all three numbers.

## C. First real use
- In **test** mode (`fu2_wa_modeTest`) every message goes to `WA_TEST_TO` with `[TEST]`, from whichever number would send it.
  Queue one teacher's quiz marks and check that the test message comes **from that teacher's number**.
- Then back to live. Emergency stop: `fu2_wa_modeOff`.

## D. Updating the code later
From the PC: `ssh -p 8022 U@NEW`, then `cd ~/teaching.ezznasr.dev && git pull && cd tools/wa-sender && npm install --omit=optional`,
then `pkill -f "node sender.js"` (the loop starts it again within 30 s).
