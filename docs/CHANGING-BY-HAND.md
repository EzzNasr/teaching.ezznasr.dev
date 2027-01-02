# Changing things by hand

*For the person who maintains the site alone. Each recipe: where to edit, what to run, how it goes live.*

Three rules first:

1. Work on a branch, never straight on `main`: what is on `main` is live a few minutes later.
2. Run the tests before you push: `bash scripts/test_all.sh` (seconds), or `npm run test:all` with the browser tests.
3. **Backend first, then the site.** An old page works with a new backend; a new page may not work with an old one.

## Where is it?

| You want to change | Look in |
|---|---|
| What a lesson page does (quiz, homework, videos, sign-in, payments box) | `assets/quiz.js`, `assign.js`, `video.js`, `auth.js`, `subscribe.js` |
| A dashboard page | `dashboard/<page>.html` for the frame, `assets/dash/<page>-*.js` for the parts (`access-`, `results-`, `followup-`, `my-lessons-`, `student-`, `grading-`), one topic per file |
| Arabic / English words on staff pages | `assets/i18n/<page>.js` |
| Colours, header, menu | `assets/theme.js`, `brand.js`, `site-shell.js` and the `.css` files beside them |
| What the server answers | `tools/quiz-maker-v2/apps_script/`: find the action in `Routes.gs`, it names the function; the first lines of each file say what it is for |
| What is saved, and in which column | `Tables.gs` |
| Who may do what | `P4_ACTIONS` in `Permissions.gs` |
| The Quiz Maker window | `tools/quiz-maker-v2/modules/`: `quiz_*.py`, `assignment_*.py`, `app_*.py`, `deploy_*.py` |
| What a generated lesson page looks like | `tools/quiz-maker-v2/templates/` |

To find who uses a function: `git grep -n "functionName"`.

## Change a shared script (`assets/quiz.js` and others)

`auth.js`, `quiz.js`, `assign.js`, `video.js`, `subscribe.js` and a few more exist twice: `assets/` is what visitors get, and
`tools/quiz-maker-v2/assets_templates/` is what the Quiz Maker copies into the site.

1. Edit the file in `assets_templates/`.
2. Quiz Maker > *Sync site assets*, or copy the same change into `assets/`.
3. `python tools/quiz-maker-v2/check_asset_drift.py` says whether the two agree. The tests check it too.

## Change a dashboard page

The files of one page share one object: `AccessPage`, `ResultsPage`, `FollowupPage`, `MyLessonsPage`, `StudentPage`,
`GradingPage`. At the top of a file, `Access.el = el` hands a function to the other files; `Access.STATE` is what the page
remembers. The page loads the files in the order of its `<script>` tags, `-core` first and `-page` last.

- A new file needs its own `<script>` tag, before `-page`.
- Try it without real data: open the page with `?mock=1`. Nothing is saved.
- Show server values with `textContent`, never `innerHTML`.

## Add a backend action

Example: `admin_note_add`, a note about a student.

1. **Write the function** in the file of its topic, here `StudentSummary.gs`. It gets the request and returns the answer:

   ```js
   function handleNoteAdd(payload) {
     _requireAdminAny(payload);                                // who is asking; an error here refuses the request
     var note = String(payload.note || "").trim();
     if (!note) return { ok: false, error: "Write the note first." };
     return _withLock(function () {                            // one writer at a time
       db_("StudentNotes").add({ student: payload.student, note: note, at: _cairoIso(new Date()) });
       return { ok: true };
     });
   }
   ```

2. **Add one line to `Routes.gs`**: `admin_note_add: { run: "handleNoteAdd", audit: true },`
3. **Add its rule** in `Permissions.gs`, next to `admin_student_summary`. This one lets a teacher write about their own students:
   `add("admin_note_add", { rule: "SP", needs: ["SP"], St: ["student"], ses: true });`
   Without a rule, teachers and assistants are refused. The meaning of the letters is above the list.
4. **The table**, one line in `Tables.gs` (next recipe):
   `StudentNotes: { book: "students", columns: ["student", "note", "at"], text: "all" },`
5. **Write a test** in `tests/behaviour/`: the normal case, empty input, somebody who may not do it, and the same request twice.
6. `node scripts/gs_inventory.js --write` records the new function. Commit that file too.

## Add a column or a table

Only `Tables.gs` names tables and columns.

- **A column:** add it at the **end** of the table's list. It appears in the sheet at the next save. If it holds phone numbers,
  codes or dates, list it under `text`, or Sheets turns `0100...` into `100...`.
- **A table:** add one line with `book: "students"` or `book: "data"`, and its columns. The tab is made at the first save.
- Never rename, reorder or reuse a column. Old rows still hold the old meaning.
- Never call `SpreadsheetApp` or `getRange` in a topic file: a test fails, and that line would be lost in the move to a database.

Read, check and write inside **one** `_withLock(...)` when a decision depends on what is saved.

## Put the backend live

`npm run deploy:backend` checks everything and shows what would change; `npm run deploy:backend -- --yes` does it. The Quiz Maker's
**Deploy backend** button does the same. A new `.gs` file must also be listed in `apps_script/deploy.json`. If the live check fails it
goes back to the previous version by itself. Details: [runbooks/backend-deploy.md](runbooks/backend-deploy.md).

## Put the site live

Merge into `main` and push. GitHub publishes in a few minutes. To undo: `git revert <commit>` and push.

## Change the Quiz Maker

Edit, then start it with `python tools/quiz-maker-v2/app_main.py`. Nothing to deploy. `python tests/behaviour/quizmaker/run.py`
builds sample pages and compares them with the saved ones in `golden/`. When you change a template on purpose, those samples must
change too: look at each difference before you save it as the new expected page.

## Timed exams

- **Make one:** in the Quiz Maker, type the minutes in "Time limit". An empty box makes it an ordinary quiz again.
- **More time for one student:** in the `ExamStarts` tab of the Students sheet, make the number in `minutes` larger on
  that student's row. They refresh the page.
- **A new try for one student:** delete their row in `ExamStarts`. Their first result stays in `QuizResults`.
- Changing the time limit later does not change the clock of a student who has already started.

## Files that are made by a script

| File | Made by | Edit instead |
|---|---|---|
| `apps_script/FollowupLogic.gs` | `python scripts/build_server_logic.py` | `assets/followup-events.js`, `followup-logic.js` |
| `docs/REGRESSION.md` | `python scripts/gen_regression_table.py` | `tools/quiz-maker-v2/tests/registry.json` |
| `tests/fixtures/gs_inventory.json` | `node scripts/gs_inventory.js --write` | the `.gs` files |
| `sitemap.xml` and page descriptions | `python tools/seo/seo_build.py` | `tools/seo/seo_config.json` |

## When something breaks

1. **Which commit is live?** `node scripts/smoke_live.js`.
2. **Backend:** redeploy the previous version (the table in [runbooks/backend-deploys.md](runbooks/backend-deploys.md) names it).
3. **Site:** `git revert` and push.
4. **Data:** the weekly backup is in the backups folder in Drive. The tools in `Maintenance.gs` and `Recovery.gs` run from the
   Apps Script editor; the ones that change data make a copy first.
5. Before you fix the code, write a test that fails because of the bug.
