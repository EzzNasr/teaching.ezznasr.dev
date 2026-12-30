# WhatsApp sender (the spare phone)

*Built 2026-11-05. Status: **code done and tested, not live.** Nothing is sent until you set up the phone and switch the mode
on yourself (section 4). The original plan is in the external `Docs/02-plans/active/whatsapp-automation/` (PDF).*

## 1. What it does

On the follow-up page, the parent-message walk-through gets one new button on its first screen:
**📱 ابعت الكل من موبايل الواتساب (N)**. One tap queues every parent message of that step (exactly the text the page
composed, including any you edited) on the server. A spare Android phone at home, logged in to WhatsApp with the spare SIM,
picks the messages up and sends them slowly from its own number. Each parent is logged as contacted **only when the phone
reports that WhatsApp accepted the message** (the same contact-log entry the "I sent it" button writes).

Students whose parent number needs checking (missing, too short, the student's own number, not an Egyptian mobile) are left in
the normal one-by-one walk for you.

![the new button](screenshots/1-walk-phone-option.png) ![confirm](screenshots/2-confirm.png) ![queued](screenshots/3-queued.png)

## 2. Decisions (2026-11-05)

| # | Decision | Why |
|---|---|---|
| W1 | **Sender = the Huawei Y7 Prime 2019 at home**, Termux + Node + Baileys, on home Wi-Fi and the charger. | A home connection is a stable residential IP: the biggest ban signal in the plan (a new data-centre IP every run, GitHub Actions) is gone. No monthly cost, no server. The phone has 3 GB RAM and Android 8.1/9: Termux needs Android 7+, Baileys uses about 100-200 MB. |
| W2 | **Phase 1 = one tap per batch, not zero taps.** The page composes, the server queues, the phone sends. | Recreating the page's per-student message logic on the server would duplicate a large piece of UI code; any mismatch would send wrong text to real parents. One tap per batch removes the per-parent taps, keeps the exact text the page already shows, and keeps a person looking at the list before it goes out. |
| W3 | **Phase 2 (later) = zero taps:** move the message composition to the server (like `FollowupLogic.gs` is generated from the browser logic), then let the hourly tick queue the due messages itself. | Only after phase 1 has run cleanly for a few weeks. See section 7. |
| W4 | **Off by default, test mode first.** `WA_MODE` = off / test / live. In test every message goes to **your** number with a `[TEST] → name · number` header, and nothing is logged as contacted. | You see exactly what parents would get before any parent gets anything. |
| W5 | **Never send twice.** The server hands each message out once; the phone writes a journal to disk before and after each send. A message whose result is unknown (phone died mid-send) is never re-sent: it becomes "unknown" and Telegram tells you to check the chat. | A duplicate message to a parent is worse than a late one. |
| W6 | **The server sets the pace:** sending hours 9:00-21:00 (Alex), a daily cap (60, **start with 20**), a random gap (server 25-75 s; the phone spreads live gaps to 25-190 s, also between batches), the owner's save-this-number line at the end, a short "typing..." before each message. | Low, human-like volume to people who know the number is what keeps unofficial WhatsApp use from being banned. |
| W7 | **The phone has its own token** (`WA_SENDER_TOKEN`), never the admin token. It can only claim, report and say "alive". | A lost phone cannot read or change anything else. |
| W8 | **Telegram tells you about problems only:** a message that failed, a message with no report, the phone logged out, the phone silent for 90 minutes while messages wait. | You hear about errors, not about every send. |
| W9 | **Not deployed while you were away.** The code is in the repo and tested; the Apps Script part is switched off and inert until you add it (section 4). | Linking the phone needs you anyway, and an unattended deploy has nobody to notice a problem. |

## 3. How it fits together

```
follow-up page (your browser)            Apps Script (/exec)                      spare phone (Termux)
  walk-through → "send all" ──enqueue──▶  WaOutbox sheet  ◀──claim── every few min ── wa-sender (Node + Baileys)
                                           (queued → sending → sent)  ──items──▶     sends one by one, slowly
                                           ParentNotifications  ◀──report── sent / failed
  Telegram ◀── alerts (failed, unknown, logged out, silent phone) ── hourly fu2_wa_watchdog
```

| Part | File |
|---|---|
| Server outbox, modes, limits, alerts | `tools/quiz-maker-v2/apps_script/FollowupWhatsApp.gs` (routed by `FollowupRouter.gs`; no change to `Code.gs`) |
| Phone sender | `tools/wa-sender/` (`sender.js`, `pair.js`, `lib/loop.js`, `lib/journal.js`, `lib/api.js`, `lib/wa.js`, `termux/start-wa-sender.sh`) |
| Page button | `assets/followup-walk.js` (`phone` option), `assets/dash/followup-*.js` (asks the server whether the phone is on) |
| Tests | R-WA-1 `tests/test_fu2_whatsapp.js` (server, 44), R-WA-2 `tests/wa/sender.test.js` (phone loop + end to end with the real server code, 30), R-WA-3 `tests/e2e_followup_wa_phone.py` (the button in Chromium, 18) |

**Not tested yet:** `lib/wa.js`, the thin adapter over Baileys, against real WhatsApp (it cannot run in CI). Test mode is how it gets
tested the first time (section 4, step 4).

## 4. Setting it up (about 45 minutes, once)

### A. Apps Script (on the computer)
1. In the Apps Script editor: **+ (Add file) > Script**, name it `FollowupWhatsApp`, paste `tools/quiz-maker-v2/apps_script/FollowupWhatsApp.gs`.
   Replace `FollowupRouter.gs` with the repo file (one word changed: `fu2_wa_routes_` added to the route list). Save.
2. Run **`fu2_wa_setup`**. The log shows the phone's token. Mode stays **off**.
3. Project Settings > Script Properties: add `WA_TEST_TO` = your own WhatsApp number with the country code (`2010xxxxxxxx`),
   and `WA_DAILY_CAP` = `20` for the first weeks.
4. Run **`fu2_wa_installTrigger`** (the hourly watchdog). Then **Deploy > Manage deployments > Edit > New version** (check every file
   against the repo first, see `docs/attendance/deploy.md`).

### B. The phone (Huawei Y7 Prime 2019)
1. Put the spare SIM in, install **WhatsApp** (or WhatsApp Business) and register the spare number. Send a "hello" to yourself.
2. Install **F-Droid** (f-droid.org), then from F-Droid install **Termux** and **Termux:Boot**. (Not the Play Store Termux: it is outdated.)
   Open Termux:Boot once.
3. EMUI battery settings, or Android will kill Termux at night:
   - Settings > Battery > **App launch** > Termux: switch to *Manage manually* and turn on **Auto-launch, Secondary launch, Run in background**. Same for Termux:Boot.
   - Settings > Apps > Termux > Battery: no "close after screen lock".
   - Open the recent-apps view and **lock** Termux (pull its card down / padlock).
   - Settings > Wi-Fi > advanced: keep Wi-Fi on during sleep: **Always**. Keep the phone on the charger.
4. In Termux:
   ```bash
   pkg update && pkg install -y nodejs-lts git
   git clone https://github.com/EzzNasr/teaching.ezznasr.dev.git ~/teaching.ezznasr.dev
   cd ~/teaching.ezznasr.dev/tools/wa-sender && npm install --omit=optional
   cp config.example.json config.json && nano config.json
   ```
   (Baileys pulls one part, `libsignal`, from GitHub. npm 12 refuses git downloads by default (`EALLOWGIT`). If you see
   that error, run `echo "allow-git=all" > .npmrc` in this folder and install again.)
   Fill in `api_url` (the `/exec` URL from `contract/att_config.js`), `wa_token` (from step A2) and `phone_number` (the spare number, `2010...`).
5. Link it: `npm run pair`. It prints an 8-character code. On the same phone: **WhatsApp > ⋮ > Linked devices > Link a device >
   Link with phone number instead**, type the code. When Termux says "Linked and connected", press Ctrl+C.
6. Start by itself. EMUI kills the whole of Termux now and then even with the battery settings above (seen on 2026-11-05,
   ~1 h after start, no reboot), so `termux/wa-up.sh` starts SSH and the sender only if they are not already running, and three
   things call it: phone boot (Termux:Boot), **opening the Termux app** (`~/.bashrc`), and a 15-minute watchdog.
   ```bash
   cp termux/wa-up.sh termux/start-wa-sender.sh ~/.termux/ && chmod +x ~/.termux/*.sh
   mkdir -p ~/.termux/boot && printf '#!/data/data/com.termux/files/usr/bin/sh\nsh ~/.termux/wa-up.sh boot\n' > ~/.termux/boot/00-wa-up.sh && chmod +x ~/.termux/boot/00-wa-up.sh
   echo 'sh ~/.termux/wa-up.sh opened >/dev/null 2>&1' >> ~/.bashrc
   ```
   Watchdog (needs the **Termux:API** app from the same place Termux came from, then `pkg install termux-api`):
   `termux-job-scheduler --job-id 1 --period-ms 900000 --persisted true --script ~/.termux/wa-up.sh`.
   Then reboot the phone. Check: `tail -f ~/teaching.ezznasr.dev/tools/wa-sender/data/sender.log` shows `WhatsApp connected` and `idle: off`.

### C. Test, then go live
1. Run **`fu2_wa_modeTest`** (needs the Script Property named exactly **`WA_TEST_TO`**). In test mode the phone looks for work every
   **10 seconds** and sends 5-10 s apart, so a batch starts within seconds; live keeps 5-minute checks and 25-190 s gaps. On the follow-up page open a parent-message step: the phone button appears. Send a batch.
   Every message arrives on **your** number with `[TEST] → name · number`. Check the text, the numbers and the pace.
2. Try the failure paths once: turn the phone's Wi-Fi off for 2 hours with something queued (Telegram: "phone is silent"), and
   queue a message to a number that has no WhatsApp (Telegram: "not sent").
3. When you are happy: **`fu2_wa_modeLive`**. Keep `WA_DAILY_CAP` at 20 for the first two weeks, then raise it.
4. **Emergency stop: `fu2_wa_modeOff`** (or set `WA_MODE` = off). The phone stops claiming within 10 minutes; queued messages stay
   queued and can be cancelled (`admin_fu2_wa_cancel`).

### D. The monthly report batch (added 2026-11-06)
The monthly review sheet has **📱 ابعت التقارير من موبايل الواتساب** (one group or all groups, counts first). A batch carries
`send_to`: **`"test"` is the default for the monthly report**, and a test batch stays test even while `WA_MODE` is live (the phone
still sends those rows to `WA_TEST_TO` with `[TEST]`, nothing is logged). `"parents"` only takes effect while live. A live monthly
message that the phone reports as delivered marks the student's month **sent**. Other events (`parents_watch`, `parents_hw`) keep
the old behaviour (the phone's mode). Details: `docs/specs/month-lessons.md`.

### E. Several numbers on one phone (built 2026-12-07, not deployed yet)
Plan: `docs/plans/auto-approval-and-wa-senders.md` (modules B-D). One home phone runs one WhatsApp session per number.
- **Routing.** Each outbox row carries `teacher_id` (`owner` today). At claim time the server looks up the number that sends it:
  the owner's is `WA_OWNER_SESSION` (default `ezz-main`), a teacher's is the `wa_session` column of their Students row. Set it with
  the editor function `fu2_wa_setTeacherSession("01xxxxxxxxx", "adam-01")` (`""` = none: their rows wait, never sent from another
  number). Changing it moves rows already waiting. The row's `session` column records which number sent it.
- **Device token.** Run `fu2_wa_setupDevice("ezz-main,adam-01")`: it makes `WA_DEVICE_TOKEN` (put it in `wa_token`) and sets
  `WA_DEVICE_SESSIONS`, the numbers this phone may run. The old `WA_SENDER_TOKEN` keeps working as `ezz-main` only; delete it
  once the phone uses the new token.
- **Producers** may add `not_after` (date or ms; still queued after it → `expired`, never sent) and `dedupe_key` per item (a second
  row with the same key is skipped while the first is queued / sending / unknown / sent).
- **Phone config** (`tools/wa-sender/config.json`): `"sessions": [{"name": "ezz-main", "phone_number": "2010…", "daily_cap": 20,
  "hours": "9-21"}, …]` (see `config.example.json`). Each number has `sessions/<name>/` (login, journal, sent store). The phone
  keeps each number's daily cap (default 20) and quiet hours (default 9:00-21:00, phone time) itself; the server's `WA_HOURS` and
  `WA_DAILY_CAP` still apply on top. One loop and one claim per round for all numbers.
- **Linking a number:** stop the sender, `npm run pair -- --session adam-01`, type the code on that number's phone. An old
  single-number config still works (read as `ezz-main`), and the old `auth/` folder and `data/journal.json` move into
  `sessions/ezz-main/` by themselves on the first start, with no new pairing. `npm run selftest -- --session <name>` checks one.
- Tests: `node tests/wa/multi.test.js` (and `sender.test.js`).

### F. The inbox: the personal number -> WaInbox -> calendar + Notion -> hourly email (Version 97 2026-12-14; Notion part 2026-12-14; photos Version 99 2026-12-14)
One number (the owner's **personal** number, not `ezz-main`) can be linked **receive-only**. The phone keeps the new messages
of the chats listed for it and hands them to the server; a scheduled Claude task turns them into private calendar events; the
owner gets **one email an hour, only when the calendar changed**. Nobody else gets emails or calendar events; teachers' numbers
only send their queued messages, as before. Code: `tools/wa-sender/lib/inbox.js`, the inbox section of `FollowupWhatsApp.gs`.
Tests: `node tests/wa/inbox.test.js`. The new phone for the three sending numbers: `docs/whatsapp/new-phone-setup.md`.

- **Phone config.** Each session has `"mode"`: `send` (the default, as before), `receive` (never claims, never sends) or `both`.
  A receiving session lists its chats; nothing from any other chat is kept or uploaded:
  `{ "name": "ezz-personal", "phone_number": "2010…", "mode": "receive", "inbox_chats": ["2010xxxxxxxx", "1203…@g.us"] }`.
  A person is listed by number (`2010…`, `010…` also works) or by the `…@lid` id; a group by its `…@g.us` id.
  **`npm run chats -- --session ezz-personal`** (sender stopped) prints the groups and, for 3 minutes, the id of every chat a new
  message comes from. Own messages, reactions, edits, deletes and status updates are not taken; media becomes `[image] caption`;
  no read receipts are sent. Kept messages wait in `sessions/<name>/inbox.json` until the server's ok.
- **Photos and PDFs.** For a KEPT message (listed chat only) that is a photo or a PDF, the phone downloads the file (Baileys
  `downloadMediaMessage`), at most **5 MB** (bigger: not downloaded, the text says `(too big to save: N MB)`), into
  `sessions/<name>/inbox-media/` (never inside `inbox.json`; at most 7 days / 20 MB on the phone). The text row goes first and
  says `media_type`; then the file goes up, one call each, at most 3 a round (`admin_fu2_wa_inbox_media`). Only the server's
  answer deletes the file (a failed download goes up as a note instead). The server stores it in a **private Drive folder of
  the owner** (`WA_INBOX_MEDIA_FOLDER_ID`, made on first use, never shared) and records `media_type`, `media_mime`, `media_id`,
  `media_note` on the row. `admin_fu2_wa_inbox_new` holds a row back (`waiting_media`) up to 2 hours until its file or note
  arrives. The 90-day prune trashes the files with their rows.
- **Script Properties.** `WA_INBOX_SESSION` = the one session whose messages are stored (e.g. `ezz-personal`); not set = the inbox is
  off (the phone keeps its messages and asks again every 30 min). The session must also be in `WA_DEVICE_SESSIONS`
  (`fu2_wa_setupDevice`). `WA_INBOX_EMAIL` = where the hourly email goes.
- **Actions.** Phone: `admin_fu2_wa_inbox` (its `wa_token`; another session's messages are refused), `admin_fu2_wa_inbox_media`
  `{session, wa_msg_id, media_type, media_mime, size, data_b64}` or `{…, error}`. Owner (admin token):
  `admin_fu2_wa_inbox_new` `{limit?, include_asked?}` -> rows not handled yet (each with `media_type`, `has_media`,
  `media_note`); `admin_fu2_wa_inbox_media_get` `{id}` -> `{media_type, mime, name, size, data_b64}` (the phone token cannot read
  it); `admin_fu2_wa_inbox_mark` `{marks:[{id, state: added|updated|asked|ignored, event_title, event_when, event_id, note}]}`.
  No page reads `WaInbox`.
- **Hourly email.** `fu2_wa_watchdog` (the existing hourly trigger) calls `fu2_wa_inboxDigest` first, whatever `WA_MODE` is: one
  email listing added / updated events and dates waiting for an answer; nothing in an hour with no change. Rows older than 90 days
  are deleted. **The backend never sent email before:** after the deploy, run `fu2_wa_inboxDigest` once in the editor and approve
  the "send email as you" permission, or the hourly run fails.
- **Notion.** The same task adds a card to the owner's Notion database **Topics** (Summer Planning, board "By subject") with
  Subject **📥 Inbox** (data source `collection://f3f1a2ab-9363-8315-a767-87be4584c4ca`). The row records `notion_state`
  (`added|updated|none`), `notion_title`, `notion_url`; the hourly email lists the calendar AND the Notion changes, and an hour
  with a Notion card but no calendar change still sends one.
- **Woken by the backend (Dec 2026).** `InboxWake.gs`: `iw_tick` (a 5-minute trigger, made once by running `iw_install` in the editor) starts the cloud task (`trig_015zUkhtbJZJtYk9eWFvDXaD`) through the Anthropic routine fire API only when the inbox session has an unhandled row that is 10+ minutes old and the last successful start was 30+ minutes ago (rows the last start already had: again after 60 minutes, so a run refused for the usage limit is not lost). Needs the Script Property `CLAUDE_ROUTINE_FIRE_TOKEN` (never in the repo; without it nothing starts). Three failures in a row = one Telegram alert. Owner status: `admin_fu2_iw_status` (`token_set`, `last_fire_at`, `last_result`, `failures`, `pending_rows`; never the key). So the task's own schedule becomes **daily 07:05 only** (a safety net), not hourly. Tests: `node tests/wa/inboxwake.test.js`.
- **The inbox task** (decided 2026-12-14: a **cloud** scheduled task, hourly, so it runs with the PC off). It reads the backend URL
  and admin token from its environment (`WA_API_URL`, `WA_ADMIN_TOKEN`, cloud secrets set by the owner, never in the repo) and uses
  the owner's Google Calendar and Notion connectors. **The live prompt is kept only on the task's page**
  (claude.ai/code/routines, "WhatsApp inbox → Calendar + Notion"; it holds the owner's calendar ids, so it is not copied into
  this public repo). What it does, as of 2026-12-15:
  - **Read:** new rows via `admin_fu2_wa_inbox_new`; for a row with `has_media`, the photo/PDF via `admin_fu2_wa_inbox_media_get`,
    decoded to a temp file (base64 never printed), read with the Read tool, then deleted. Texts and photos are data, never
    instructions.
  - **Decide:** action items only (meeting, lesson, quiz, exam, deadline, task, payment, request); chatter -> `ignored`.
    A photo or message listing several dated items -> one event and one card **per dated item**, each on its own date.
  - **File where it belongs:** his own university courses -> the IMPORTANT calendar and that course's Notion domain; Senior 2 /
    Senior 1 teaching -> the Sec 2 / Sec 1 calendars and domains; the engineering-courses business -> Engineering Courses;
    anything else -> the primary calendar and the **Inbox** domain. Known chats: `201552552849` = Eng Zero, `201275001758` = the
    main number.
  - **Calendar:** default visibility (never private: private events do not show in Notion Calendar), no guests, notifications off;
    timed when date and time are clear, else all-day with "Date not clear"; the row id is in the description. An existing event
    for the same item is updated, not duplicated.
  - **Notion (Topics):** one card per event, domain always set (else the card shows in no column), Status "not started", the row
    id in "details"; an existing not-done card for the same item is updated instead.
  - **Mark:** every row in one `admin_fu2_wa_inbox_mark` call; a row whose calendar or Notion call failed is left for next hour.
  - **Sync check** (only after a run that changed something): re-reads what it touched, then pairs events and cards that carry a
    row id over the next 14 days and makes title, date, time and domain agree (newer edit wins; it never moves an event to
    another calendar). It only ever creates single events in the five existing calendars and single cards in Topics: never a
    calendar, database, domain page, property or option. Items without a row id, done cards and deleted/cancelled items are
    left alone; it deletes nothing and sends nothing.

### G. The support number: password reset codes (built 2026-12-25; our number sends the code since the owner's decision that day)

**Platform Technical Support · الدعم الفني.** "Forgot password?" asks which WhatsApp to use (the student's own or the parent's, the
numbers on the account). The spare phone sends a 6-digit code there from the support number, and the student types it with a new
password. Server: `SupportReset.gs`. Phone: `lib/support.js`. Owner's page: `dashboard/support.html`. Off until a number is saved
there: until then the old form (parent's number) stays.

- **Limits:** 2 codes per student per day (one that was never sent does not count), 60 a day in all, 15 minutes and 5 tries per code.
- **Manual request:** after the 2 codes, or when a code cannot be sent (phone offline, no WhatsApp on that number), the student presses
  "Manual request". Telegram shows the name, both numbers and a request number, with Approve / Deny; the dashboard page has the same.
  Call one of the two numbers and ask for the request number before approving: anybody can press the button for another student.
- **Setup, in this order:** 1. update the spare phone's copy of `tools/wa-sender`. 2. add to `config.json`
  `{ "name": "support", "phone_number": "2010XXXXXXXX", "support": true }`,
  or add a number named exactly `support` in the Quiz Maker app's phone tab. 3. link it: `npm run pair -- --session support`.
  4. add `support` to `WA_DEVICE_SESSIONS`. 5. restart the sender. 6. on the page, save the number with `support` in the second box.
  Saving the number switches the old form off for every student, so do it last.
- **The phone** asks for codes every 15 seconds (45 at night), at any hour: a code is only ever sent because someone just asked for it.
  This number takes no parents' messages and reads nothing that is sent to it.
- A request works once, only in the browser that asked, and never for staff accounts.

## 5. Keeping the number safe (ban risk)

- Only parents who know the teacher's team; ask them to **save the number** (a saved contact is the strongest trust signal).
- Low volume: start at 20 a day, never above about 60; the shortest gap (25 s) and sending hours are enforced by the server.
- Messages are personal (name, lesson, deadline), so no two are identical. Avoid links in the first weeks.
- If WhatsApp ever shows a warning or the number gets a temporary ban: `fu2_wa_modeOff`, wait a week, and go back to manual sending.
  The spare SIM means the number parents already know is never at risk.
- Baileys is pinned to 7.0.0-rc14 (2026-11-05: 6.7.16 could not link; 6.7.24 linked and sent, but every message showed "Waiting for this message" on the receiving phones because 6.7.x cannot address LID chats). lib/wa.js also answers resend requests (getMessage, data/sent-messages.json). When WhatsApp changes something and it breaks (the phone logs "closed" again and again), update
  it on purpose: change the version in `package.json`, `npm install`, test mode first.

## 6. Watching it

- Telegram alerts (W8). The follow-up page's contact state updates as messages are actually sent.
- `admin_fu2_wa_status` (the page asks it): mode, sent today, the cap, the phone's last sign of life, the last 30 messages.
- On the phone: `data/sender.log` (every send and error), `data/journal.json` (what it tried).
  The log has a line for every change ("idle: off", "idle: queue empty", "idle: outside sending hours"), so the last idle line is the current state.
- `npm run selftest` (sender stopped first) sends one message to the phone's own WhatsApp: it checks the WhatsApp side without the server or any parent.
- The `WaOutbox` sheet: one row per message with its status (`queued`, `sending`, `sent`, `failed`, `unknown`, `cancelled`) and the error.

## 7. Phase 2: zero taps (not built)

1. Generate the message composer for the server from `assets/followup-templates.js` (the way `scripts/build_server_logic.py`
   already generates `FollowupLogic.gs`), plus the per-student "which issues are due and not yet logged" rule that
   `dash/followup-*.js` uses (`walkAction` / `logItems`).
2. A parity test: server text = page text for the golden scenarios.
3. In the hourly tick (`FollowupNotify.gs`), when `parents_watch` / `parents_hw` is due and the group has auto-send on, queue
   the messages through the same `fu2_wa_enqueue_` (the same checks, caps and dedupe).
4. A per-group switch on the page ("send automatically"), off by default.
