# Moving from Google Sheets to Node.js and PostgreSQL

A plan, not a record: nothing has been moved, deployed or connected. For one person who maintains the site alone.

**(C)** = checked in the code of this repository, December 2026. **(A)** = an assumption: test it before you rely on it.

What is ready now, in `server/schema/`:

| File | What it is |
|---|---|
| `001_tables.sql` | the new tables (PostgreSQL 15 or newer) |
| `questions.js` | the five main questions as SQL: access, lesson lock, a teacher's students, group follow-up, revenue |
| `import/` | turns exported tabs into one `load.sql` and a report of every row that was not simply placed |
| `tests/` | `cd server/schema`, `npm ci`, `npm test`. Runs a PostgreSQL inside Node (PGlite), with invented people |

What each table holds: [tables.md](tables.md).

## The idea in five lines

1. Build the new server beside the old one. The old one keeps running and stays the only one with real students.
2. The pages do not change: same actions, same answers. Only the address they call changes.
3. The behaviour tests decide when the new server is ready.
4. Rehearse the import with real data until its report holds no surprise.
5. Switch in one evening. Do **not** run half the tables in Sheets and half in PostgreSQL: one request often reads five tabs,
   and two half-truths cannot be backed up or rolled back. The QR attendance is the exception: it has its own spreadsheet and
   page settings **(C)**, so it can go first as a small real trial.

## What moves, and how

### The data layer

`Tables.gs` offers `db_("Payments").rows()`, `.row()`, `.objects()`, `.add()`, `.addAll()`, `.update()`, `.remove()`,
`.count()`, `.exists()`, `.has()`, `.need()`, `.prepare()`. Write one `server/db.js` with the same names:

- **Same old names out.** `db_("Payments").rows()` must return `payment_id`, `phone`, `scope`... although the new table has `id`,
  `student_id`, `lesson_id`. One small map per tab does it (tables.md gives them). The handlers then stay as they are.
- **`_row` becomes the row's id.** Handlers use it only to change or delete the row they just read.
- `exists`, `has`, `need`, `prepare` always say yes: the tables are made by `001_tables.sql`.
- **Every call becomes `await`.** Sheets answers at once; PostgreSQL does not. So `db_(...)` gets `await`, and each function that
  uses it becomes `async`. This is mechanical but touches almost every handler. The danger is one forgotten `await`: turn on the
  lint rule for it (`no-floating-promises`).
- **`_withLock` becomes a transaction** that first takes one shared lock (`pg_advisory_xact_lock(1)`). That is today's rule: one
  writer at a time **(C)**. It also undoes half-finished work after an error, which Sheets cannot. Keep it until everything runs.
- When that works, replace the slow spots with SQL (`questions.js`): today a check of access reads whole tabs.

Before you start, everything must go through `db_()`. On this branch only `Audit.gs` and `WatchProgress.gs` do **(C)**; the rest
still opens the sheets itself. Finish that on Apps Script first: it can be tested and deployed there, in small steps.
QR attendance has its own small set of functions (`att_rows_`, `att_append_`, `att_update_`) that need the same treatment.

### Code that moves, code that depends on Google **(C)**

| Part | Moves |
|---|---|
| Follow-up rules (`FollowupLogic.gs`, made from `assets/followup-events.js`) | unchanged |
| Quiz marking, centre marks, written-answer totals, reading a payment message and matching it, what a scope opens, permission decisions, requirement rules, phone and lesson-name cleaning, attendance flags, distances and tickets | the rules unchanged; only the reading and saving around them changes |
| The router (`doPost` in `Code.gs`) | the list of actions unchanged; the entry becomes an ordinary web route |
| `Utilities` (hashes, random ids, dates) | small replacements with Node's `crypto` and `Intl`. The format must match to the letter: tokens and password hashes depend on it |
| `CacheService` | a table in the memory of the one server process. A restart clears it, so sign-in and reset counters start again |
| `LockService` | the transaction above |
| `PropertiesService` | secrets to the server's environment; settings the dashboard changes to `app_settings` |
| `UrlFetchApp` (Telegram, GitHub, the scheduled inbox task) | `fetch` |
| `MailApp` | a mail service: needs an account (open question) |
| `DriveApp` | stays on Google at first, through Google's API: see Files |
| `ScriptApp` timers | the server's own timers: see Timers |
| `SheetTools.gs`, `Maintenance.gs`, `Recovery.gs`, cell formats, `STUDENTS_TAB_PIN` | not needed any more |

## The order of work

Each stage ends with something that works, and nothing before stage 6 touches the live site.

| Stage | Do | Done when | Going back |
|---|---|---|---|
| 0 | Finish `db_()` on Apps Script | all tests pass, live for two quiet weeks | redeploy the previous version |
| 1 | Server skeleton: one route, `ping`, `db.js`, a nightly dump that you have restored once | the restored copy opens | delete it |
| 2 | QR attendance on the new server (own tabs, own page address in `contract/att_config.js`) | one real lecture went well | point `att_config.js` back; bring that lecture over by hand |
| 3 | The other tables, in the order below, each with its behaviour tests | all behaviour tests pass on the new server | nothing to undo |
| 4 | Import rehearsal with a fresh export, on your PC, then on the server | no unexplained line in the report; the checks below agree | empty the database, load again |
| 5 | Write the way back: new tables -> tabs. Test it: sheet -> new -> sheet gives the same rows | the two exports are equal | - |
| 6 | The switch evening | a week without a surprise | see "Going back after the switch" |
| 7 | Clean up: Sheets read-only, old timers gone, later the files | after a month | - |

### Table by table (stage 3)

A table comes after those it points to.

1. **People:** `students`, `teacher_subjects`, `sessions`, `teacher_telegram`, `student_edit_log`, `audit_log`, `app_settings`,
   `service_tokens`. Tests: `people/accounts`, `sign-in`, `staff`, `edit-student`.
2. **Lessons:** `lessons`, `lesson_aliases`, `quiz_contents`, `videos`, `attachments`, `written_models`. Tests: `lessons/quiz-locks`,
   `quiz-content`, `video-admin`, `lesson-files`, `renamed-lessons`.
3. **Money and access, together:** `packages`, `package_items`, `sub_cards`, `payments`, `pay_txns`, `entitlements`, `quiz_access`.
   Access asks for the payment's status, so they cannot be split. Tests: `people/access`, `packages`, `payments`, `payment-sms`,
   `subscriptions`, `revenue`, `lessons/video-access`.
4. **Results:** `quiz_results`, `submissions`, `written_answers`, `written_photos`, `watch_progress`. Tests: the rest of `lessons/`.
5. **Groups and follow-up:** `groups` and its tables, `lesson_attendance`, `followup_templates`, `parent_notifications`,
   `monthly_reviews`, `requirements` and its tables, `month_plans`, `followup_done`, `followup_notifications`. Tests: `followup/`
   and `people/teacher-scope`.
6. **Messages last** (they reach real people): `wa_outbox`, `wa_inbox`, `reset_requests`, Telegram.

## What must stay equal, and how to check it

**1. The behaviour tests.** They send requests as a page does and look at the answers, the saved rows and the messages that went out,
so they can be pointed at a new server **(C)**. What that takes:

- a second `tests/behaviour/_backend.js` with the same functions: `send` calls the new server; `rows`, `edit`, `seed`, `columns`,
  `hasTab` and `deleteRows` use the old tab and column names through the same maps as `db.js`; `telegram`, `mails`, `http` and
  `files` record what the server would send; `setNow` and `wait` set the server's clock;
- `await` in the tests too, because the calls are not instant any more;
- a few tests describe Google Sheets itself and go: `tables.test.js`, `lessons/sheet-upkeep`, and the parts of `lost-homework`
  that rebuild a sheet. Write down each one you drop and why.

**2. Row counts.** For every tab the import proves: rows in = placed + merged + left out + rejected. It stops if that is not so.
`load.sql` counts every new table at the end and undoes everything if one is wrong.

**3. Totals.** `summary.json` gives approved payments, their sum, unpriced ones, waiting ones, people without an account. Compare the
revenue sum with the revenue page on the same evening.

**4. The same question to both.** After a rehearsal, ask the old and the new server the same reading actions and compare the answers:
every student's access to every lesson, `admin_revenue_report`, the follow-up page of each group, the student summary for ten
students, and what each teacher sees. A difference is a bug or a deliberate change below. Nothing else.

**Deliberate differences**

- A group that lost its last member leaves its settings, teacher and requirements behind today, and a new group with the same name
  finds them again **(C)**. The import does not bring those leftovers.
- A phone change follows through everywhere. Today it reaches eleven tabs **(C)**; monthly requirement ticks are not among them.
- A quiz mark can point at its lesson for certain. Old rows hold only a short name; where two grades share it, the row stays
  "unclear", as it does today.
- A student in two groups of the same teacher is refused by the database. The import lists such rows for you.

## The import

**Export.** Prefer JSON made by a small Apps Script function over "Download as CSV". A CSV holds what the cell *shows*, so a date
or a long number may already be changed. For each tab: `getDataRange().getValues()`, each date cell turned into text with
`Utilities.formatDate(d, "Africa/Cairo", "yyyy-MM-dd HH:mm:ss")`, saved as `<Tab name>.json` (a list of rows, header first). This
function does not exist yet. Take all three spreadsheets **(C)**: students, quiz data, attendance.

**Run** (both folders outside the repository, which is public; the program refuses anything else):

```
node server/schema/import/run.js <folder with the tabs> <result folder> --lessons lessons.json
psql -v ON_ERROR_STOP=1 -f server/schema/001_tables.sql -f <result folder>/load.sql
```

`lessons.json` is the list of the site's lesson folders. Without it no short lesson name is resolved. With dates like `3/4/2026`,
say `--day-first` or `--month-first`; otherwise they are rejected, not guessed.

**Read** `report.csv`. *rejected*: decide, fix it **in the sheet**, export again. *merged*: a duplicate, which row won is named.
*skipped*: left out on purpose. *note*: placed, but a cell was emptied or changed. Also read the two lists of unknown tabs and
columns printed at the end.

**The rules it follows**

- An end date nobody can read is rejected. It never becomes "for ever". The code closes such access today too **(C)**.
- An unreadable lock stays locked. An assistant whose teacher is missing becomes a plain student.
- For a doubled phone the first row wins, because that is the one that signs in today **(C)**.
- The same attempt with two different marks is never merged: you decide.
- Open password resets are not moved. WhatsApp messages still waiting are rejected, so that none is sent twice.
- Students stay signed in: session tokens come over as hashes, so the new server must compare hashes.

**After the load:** homework whose text was too long for a cell is marked `text_truncated`. The full text is in the JSON file in the
Submissions folder on Drive **(C)**. Fetch those texts before you give up access to that folder. The report lists them.

## The switch evening

Choose a night without a lesson or an exam the next morning.

1. The day before: rehearse once more with a fresh export. Tell students the site rests for two hours.
2. Send or cancel every waiting WhatsApp message. Decide the open payments, or accept that they move as waiting.
3. Stop the old side's timers. Deploy a version that answers every action with "maintenance, try again at ..." . Stop the WhatsApp phone.
4. Export, import, load. Compare counts and totals. **Any unexplained difference: stop, and put the old version back.**
5. Set the Telegram webhooks (below). Change the address in the site's files and push.
6. Try it yourself: a student signs in, opens a lesson, sends a quiz; you approve a payment; a teacher sees his own students only.
7. Deploy the last Apps Script version: it passes every request on to the new server. Old pages that phones still hold in their
   cache, the payment phones and a Quiz Maker nobody updated then keep working. Allowed volume per day is limited **(A)**.
8. Start the WhatsApp phone in test mode, then live.

The address is written in several files, not one **(C)**: `assets/auth.js`, `quiz.js`, `assign.js`, `attachments.js`, `subscribe.js`,
`video.js`, their copies in `tools/quiz-maker-v2/assets_templates/`, `contract/att_config.js`, the Quiz Maker's settings, the WhatsApp
phone's config and the payment phones. Worth doing now: one own address (for example `api.` + your domain) that you can point
anywhere. The server must also accept requests from the site's domain (CORS). The pages send `text/plain` **(C)**, so accept that
as JSON.

### Going back after the switch

- **Before the address changed:** put the old version back. Nothing is lost.
- **In the first days:** stop the new server for writing, run the way back (stage 5) into fresh copies of the spreadsheets, point
  the old script at the copies (`STUDENTS_SHEET_ID`, `DATA_SHEET_ID`, `ATT_SHEET_ID`), put the old version and the old address back.
  Without stage 5, going back loses everything since the switch. **So do not switch before stage 5 is done.**
- Keep the original spreadsheets untouched and read-only for at least one school term.

## Everything that is not a table

**Drive files.** **(C)** Lesson files (pages link to drive.google.com directly), homework files, one JSON per quiz and homework,
photos of written answers, WhatsApp pictures and phone backups. Leave them all on Drive at the switch and let the server use
Google's API with one account that may open those folders. The tables keep the Drive ids. Moving them to other storage is a
separate, later job: copy, compare sizes, change the ids, then delete. The server no longer needs the JSON copy of each
attempt as a safety net once its own backups work, but keep the old ones.

**Timers.** **(C)** Seven today:

| Today | Does | New server |
|---|---|---|
| `weeklyBackup`, Sunday 03:00; `att_backupNow`, daily 03:00 | copy the spreadsheets | one nightly database dump |
| `pi_dailySummary`, 21:00 | payments of the day | same time, Cairo |
| `fu2_notify_tick`, hourly | follow-up reminders | same |
| `fu2_wa_watchdog`, hourly | is the WhatsApp phone alive, inbox mail | same |
| `iw_tick`, every 5 minutes | wakes the cloud task that reads the inbox | same |
| the attendance digest, every minute | groups flags into one Telegram message | same |

Two servers must never run them together: reminders would arrive twice. Use the time zone `Africa/Cairo`, not a fixed +2.

**Telegram.** **(C)** The main bot, one bot per subject, your own-students bot and the attendance bot. A bot sends its button taps to
one address only, so set all webhooks to the new server in step 5, and back when you go back. Taps on old messages keep working
if the button texts keep their form.

**The WhatsApp phone** (`tools/wa-sender`). It asks the server for work with a plain request **(C)**. Change `api_url` in its config.
Its pairing with WhatsApp stays on the phone. Its backups go to a Drive folder through the server: decide where they go next.

**The payment phones** post each message to the address in their app or shortcut. Change it by hand on each phone, or let the old
script pass them on for a while.

**The desktop Quiz Maker** sends quizzes, files and videos with the admin token **(C)**. Change its address. Its "deploy backend" window
talks to Apps Script and has no use afterwards: hide it.

**GitHub.** The list of lessons comes from the repository's file list **(C)**. Unchanged. The site itself stays on GitHub Pages.

**Secrets.** Copy by hand, from the Script Properties to the server's environment, never through a file in the repository:

- must stay the same: `PASSWORD_PEPPER` (without it no teacher or assistant can sign in), `ADMIN_TOKEN` until the Quiz Maker has a
  new one, `ATT_MASTER_SECRET` (without it no lecturer can sign in to attendance), `PAYMENT_SOURCE_KEYS`, `WA_DEVICE_TOKEN`, the
  Telegram bot tokens;
- make new ones: the webhook secrets, `GITHUB_TOKEN`, the database password;
- change the bot and admin tokens once the old script is retired.

**Settings** (prices, fee, reminders, on/off switches) go to `app_settings`. Teacher links (`P4_TEACHER_TOKENS`) go to `service_tokens`.
The import does not do this: they are not in the spreadsheets. Copy them by hand and check them off against the list in `Code.gs`.

**Backups.** Every night `pg_dump` to a place that is **not** the same company or machine, kept for 14 days and one per month. Once a
month, load the newest into an empty database and look at the counts. A backup nobody has restored is a hope. Before every change
to the tables, one extra dump.

## Not decided: questions for you

1. **Where does the server run?** A small rented machine (cheap, but you update and repair it), or a service that runs the program for
   you (dearer, less to look after)? For one person I suggest the second.
2. **Where does the database run?** With the same service, with automatic backups, in a region close to Egypt?
3. **What may it cost per month?** Today the backend is free. Prices were not looked up for this plan.
4. **Is it time?** The reasons to move are speed, the limits of Sheets and safety of the data. If none of them hurts yet, stage 0
   already gives half the benefit for no monthly cost.
5. **What happens at night when it stops?** Google repairs its own servers. Who gets the alarm, and how?
6. **Which mail service** sends the inbox mails?
7. **Do the files stay on Drive** for good, or move later?
8. **One own address** (`api.` + your domain): may it be set up now?
9. **A student leaves:** how long are marks, messages and phone numbers kept? The tables keep everything until you decide.
10. **Two hours of maintenance** in one evening: which part of the year?
11. **A student in two groups of one teacher:** is that really never wanted? The code refuses it; the database would now too.

## What was not checked

- No real data was seen. How many rows there are and how dirty they are is unknown until the first rehearsal.
- The tests run on PGlite, which is PostgreSQL 19 inside Node. Run `npm test`'s two SQL files once on the real server's version.
- The server itself, the map of old names, the export function and the way back are not written.
- Speed was not measured.
