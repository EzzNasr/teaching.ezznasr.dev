# Backend: setting it up from nothing

*Only for a new Google account or a lost project. The live one is already set up. For a test copy, see
[staging-setup.md](staging-setup.md).*

1. **Drive folders:** one each for attachments, submissions, quiz results, written answers and backups. The ID of a folder is the
   last part of its address.
2. **Three empty spreadsheets:** Students, Data and Attendance. The tabs and headings are made when they are first needed.
3. **A new project** on <https://script.google.com>. In *Project Settings > Script Properties* add:

   | Property | Value |
   |---|---|
   | `STUDENTS_SHEET_ID`, `DATA_SHEET_ID`, `ATT_SHEET_ID` | the three spreadsheets |
   | `ATTACHMENTS_FOLDER_ID`, `SUBMISSIONS_FOLDER_ID`, `QUIZ_RESULTS_FOLDER_ID`, `WRITTEN_FOLDER_ID`, `BACKUPS_FOLDER_ID` | the folders |
   | `ADMIN_TOKEN` | a long random text. The Quiz Maker needs the same one |

   Every other property is optional: [handoff/backend-reference.md](../handoff/backend-reference.md) lists them.
4. **Put the project's id** in `tools/quiz-maker-v2/apps_script/deploy.json`, sign in with clasp and deploy:
   [backend-deploy.md](backend-deploy.md). The first web app is made by hand: *Deploy > New deployment > Web app*, execute as
   **me**, access **anyone**. After that always use the script: another "New deployment" gives a new address and every page breaks.
5. **The address** (it ends in `/exec`) goes into the Quiz Maker's settings; *Sync site assets* writes it into the pages.
6. **Your own account:** register on the site, then write `TRUE` in the `is_admin` column of your row. No page can do this.
7. **Run once from the editor:** `setupSheets`, `installWeeklyBackupTrigger`, and for the features you use:
   `fu2_notify_installTrigger` (reminders), `fu2_wa_installTrigger` (WhatsApp), `pi_installDailyTrigger` (payment messages),
   `att_installTrigger` and `att_installBackup` (attendance).
8. **Check:** `node scripts/smoke_live.js`.

Never put an ID with access, a token or a password in the repository: it is public.
