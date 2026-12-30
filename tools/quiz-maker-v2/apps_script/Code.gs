/**
 * Code.gs — Drive bridge for teaching.ezznasr.dev
 *
 * One Apps Script Web App handles:
 *   1. Admin attachment uploads    (action: "upload_attachment", token required)
 *   2. Student assignment uploads  (action: "upload_submission", no token)
 *   3. Student quiz results        (action: "upload_quiz_result", no token)
 *   4. Student login/register      (check_student / register_student / login_student
 *                                   / reset_password)
 *   5. Dashboards                  (get_my_results / admin_get_all)
 *
 * Files are no longer served back out through this script. Uploaded
 * attachments are set to "anyone with the link can view" and the site
 * links straight to drive.google.com's own preview/view/download URLs
 * (see assets/attachments.js). That's what Drive is built for — it
 * avoids the Apps Script HTML sandbox, which blocks downloads
 * (missing `allow-downloads`) and made the old base64 data-URI
 * approach unreliable.
 *
 * ---- One-time setup ----------------------------------------------------
 *
 * 1. Create three folders in your own Drive:
 *      - one for lesson attachments (e.g. "Teaching / Attachments")
 *      - one for student submissions (e.g. "Teaching / Submissions")
 *      - one for quiz results (e.g. "Teaching / Quiz Results")
 *    Open each folder and copy its ID from the URL
 *    (drive.google.com/drive/folders/<THIS PART>).
 *
 * 1b. Login + dashboards — create ONE Google Sheet (e.g. "Teaching /
 *    Students"), copy its ID from the URL the same way. Leave it empty —
 *    the first call to _students() writes the Students header row itself,
 *    and _sheetByName() below creates the QuizResults and Submissions
 *    tabs automatically the first time each is needed. No separate
 *    spreadsheets or extra Script Properties required for those — though
 *    see the optional DATA_SHEET_ID note below once that data grows.
 *
 * 2. In script.google.com, create a new project, paste this file in as
 *    Code.gs, then go to Project Settings → Script Properties and add:
 *      ATTACHMENTS_FOLDER_ID   = <folder id from step 1>
 *      SUBMISSIONS_FOLDER_ID   = <folder id from step 1>
 *      QUIZ_RESULTS_FOLDER_ID  = <folder id from step 1>
 *      STUDENTS_SHEET_ID       = <sheet id from step 1b>
 *      ADMIN_TOKEN             = <any long random string you make up>
 *
 * 2b. Optional, once QuizResults/Submissions have grown a lot — every
 *    action opens the whole Students spreadsheet (SpreadsheetApp.openById
 *    loads the entire workbook), so once those two tabs pile up rows with
 *    large questions_json/answers_json blobs, even a plain login gets
 *    slower. To split them out:
 *      - Create a second Google Sheet (e.g. "Teaching / Quiz Data").
 *      - Right-click the QuizResults tab in the Students spreadsheet →
 *        Copy to → Existing spreadsheet → pick the new one. Same for
 *        Submissions. Then delete both tabs from the Students spreadsheet
 *        (Students keeps just its own one tab).
 *      - Add Script Property DATA_SHEET_ID = <new sheet's id>.
 *    Skipping this is fine — QuizResults/Submissions just stay in the
 *    Students spreadsheet, same as today.
 *
 * 3. Deploy → New deployment → type "Web app".
 *      Execute as:      Me
 *      Who has access:  Anyone
 *    Copy the deployment URL (ends in /exec) — that's your Web App URL.
 *
 * 4. Existing attachments uploaded before the sharing change were NOT
 *    auto-shared — that only applies to new uploads going forward. For
 *    older files, share them manually once: right-click the file in
 *    Drive → Share → change to "Anyone with the link" → Viewer.
 *
 * 5. Mark yourself as admin for the master dashboard: open the Students
 *    tab, find your own row, put TRUE in the is_admin column. Nothing
 *    web-facing ever writes that column — it's a manual, one-time step.
 *
 * ---- Duplicates & timestamps (added) -----------------------------------
 * - Every quiz attempt / submission now carries a client_id from the
 *   browser. A second POST with the same id (double-click, auto-retry
 *   after a dropped connection, "Retry sending") is acknowledged but NOT
 *   written again. Stored in a new "dedupe_key" column (added
 *   automatically to QuizResults and Submissions).
 * - Times are written as plain Cairo text ("2026-09-17 21:42:10") and the
 *   time columns are forced to Plain Text so Sheets can't turn them into
 *   Date cells any more (that's what produced 2026-09-17T21:00:00.000Z).
 *   Old rows that were already converted are formatted back to Cairo
 *   text on the way out.
 * - Clean up rows that were duplicated BEFORE this fix: in the Apps Script
 *   editor pick previewDuplicates (logs only) or removeDuplicates
 *   (makes a Drive backup copy of the data spreadsheet first) from the
 *   function dropdown and press Run. cleanEverything = removeDuplicates +
 *   tidySheets (converts old date cells to text, restores dropped leading
 *   zeros on phone numbers, freezes/bolds the header, clips the big JSON
 *   columns, hides dedupe_key, trims empty rows).
 * - Lost rows? Quiz results and submissions are ALSO saved as JSON files in
 *   your Drive folders. fixEverything() repairs the sheet layout, puts back
 *   every attempt/submission that has a Drive file but no sheet row, then
 *   removes duplicates and tidies (with a backup first). Run it twice if
 *   the log says it stopped early.
 *
 * ---- Class-sized bursts (added) ------------------------------------------
 * - Quiz / submission uploads no longer hold the script lock while Drive files
 *   are created. Order: quick duplicate look (no lock) -> create Drive files
 *   (no lock) -> lock only to re-check and write the row. Files made by a
 *   request that then turns out to be a duplicate, or fails, are trashed again.
 * - If the lock can't be had within 20 s (30 s for register / reset) the answer
 *   is {ok:false, retryable:true, error:"The server is busy right now ..."};
 *   quiz.js / assign.js wait 2 / 5 / 10 / 20 s (randomised) and resend the SAME
 *   record, showing "Still saving ..." instead of an error.
 *
 * ---- Password reset (added) ---------------------------------------------
 * - "Forgot password?" on the login step calls action "reset_password" with
 *   the student's phone, their parent's phone number, and the NEW password's
 *   hash. If the parent number matches the one on file (last 10 digits), the
 *   password_hash cell is replaced — that and the session_token (rotated, so
 *   old sessions are signed out) are the only cells touched. QuizResults,
 *   Submissions, name, year, parent_phone, everything else stays as it was.
 * - 5 wrong parent numbers per student locks resets for that student for an
 *   hour (CacheService), so the number can't be guessed by trial and error.
 * - Login has its own limit: 10 wrong passwords for one account pauses login
 *   for that account for 30 minutes (CacheService). "Forgot password?" still
 *   works while login is paused. An admin account that gets locked simply
 *   waits out the 30 minutes.
 * - Never available for is_admin accounts (fix those by hand in the Sheet),
 *   and not for accounts with no parent_phone on file, or one that's the
 *   student's own number — type the parent's number into the parent_phone
 *   column of that row and the link works for them.
 *
 * ---- Sheet safety, phone numbers, weekly backup (added) -------------------
 * - Text columns are stored EXACTLY as typed. Sheets used to reinterpret what
 *   was written (a name "123" became a number, a parent phone lost its leading
 *   0, a note starting with "=" became a formula). Every text-like column is
 *   now forced to Plain Text on write (PLAIN_TEXT_HEADERS), and everything sent
 *   back out to the site is coerced to text (_cellOut), so old rows that were
 *   already converted still reach the pages as text.
 * - The Students tab is found by a remembered tab id (falls back to a tab named
 *   "Students", then the first tab) — adding or re-ordering tabs no longer
 *   changes which tab is "Students". Its columns are found by HEADER NAME, so
 *   inserting or re-ordering columns is safe. A missing core header gives a
 *   readable error instead of writing into the wrong cell.
 * - Phone numbers: Arabic-Indic digits are converted, +20 / 0020 / a missing
 *   leading 0 all mean the same number, and two numbers are "the same person"
 *   only when their last 10 digits are equal (was: also whenever one number
 *   was the 7+ digit tail of another, so a short or partial number could
 *   match a stranger). check_student now returns only the first name.
 * - weeklyBackup() copies the spreadsheet(s) into a Drive folder and keeps the
 *   last 4. Run installWeeklyBackupTrigger() once to schedule it.
 *
 *   ONE-TIME STEPS after pasting this version (editor -> function dropdown ->
 *   Run; Apps Script will ask you to authorise the new "triggers" permission):
 *     1. findPhoneCollisions()        read-only. Run it BEFORE deploying the new
 *                                     version — it compares the old and new
 *                                     phone-matching rules on your real data.
 *     2. auditSheets()                read-only. Lists cells Sheets already
 *                                     converted (numbers in names, formulas,
 *                                     phones missing their 0).
 *     3. setupSheets()                formats the text columns. Safe to re-run.
 *     4. repairSheets()               backs the spreadsheet up first, then turns
 *                                     numbers back into text and restores dropped
 *                                     phone zeros. Formulas / dates are only
 *                                     listed — fix those by hand.
 *     5. installWeeklyBackupTrigger() schedules weeklyBackup() (Sundays, ~3am).
 *   Then Deploy -> Manage deployments -> pencil -> New version.
 *
 * ---- Video lock (added) ---------------------------------------------------
 * - Lesson videos no longer live in the page HTML. Each one is a row in a
 *   "Videos" tab (created on first use, in the Students spreadsheet): lesson
 *   (path, e.g. programming/other/functions), slot (lesson | quiz | assignment
 *   = index.html | quiz.html | assignment.html), embed_url, locked, updated_at.
 * - get_video {lesson, slot, student_id?, session_token?} is what a page calls.
 *   Unlocked video: anyone gets embed_url. Locked video: the URL is only sent to
 *   an admin session (the teacher previewing); everyone else gets
 *   {locked:true, need:"login"|"payment"} and NO url (a student with an active
 *   entitlement, see "Access" below, gets it too). The lock FAILS CLOSED: only
 *   an explicit FALSE in the locked cell opens a video; blank/typo stays locked.
 * - admin_set_video {lesson, slot, video_url?, locked?} adds/updates/clears a
 *   slot (video_url "" clears it). New videos start LOCKED. admin_list_videos
 *   lists them all. Both take EITHER the desktop app's ADMIN_TOKEN ("token")
 *   OR an admin session (student_id + session_token).
 * - admin_set_video_parts {lesson, parts:[{video_url, title?}]} sets a lesson's
 *   WHOLE list of parts (slots lesson, lesson-2, ...). One lock and one access
 *   for all of them; get_video and admin_list_videos return them as parts:[...]
 *   on the "lesson" slot. record_watch {video: "<id>"} says which part.
 * - Looked-up rows are cached for VIDEO_CACHE_SECONDS; admin_set_video clears the
 *   cache entry at once, but flipping the locked cell by hand in the Sheet can
 *   take up to that long to show.
 *
 * ---- Access: who has paid for what (added) --------------------------------
 * - "Entitlements" tab (Students spreadsheet): phone | scope | expires_at |
 *   granted_at | source. scope is ONE lesson path (covers that lesson's three
 *   videos), or "some/folder/*" (everything under it, e.g. a whole grade), or "*"
 *   (everything). expires_at is a Cairo date "2026-12-31" (access lasts through
 *   that whole day); BLANK = never expires; anything unreadable = no access.
 *   You can add/edit/delete rows by hand in the Sheet: that is a valid way to
 *   unlock someone (e.g. after a cash payment).
 * - "Payments" tab: payment_id | phone | name | scope | reference | note | status |
 *   created_at | decided_at. status: pending / approved / rejected.
 * - request_access {student_id, session_token, lesson, reference, note?} is the
 *   student's "I paid" button. It only adds a PENDING row (nothing unlocks yet),
 *   is idempotent while one is pending, and a student may have at most
 *   MAX_PENDING_REQUESTS waiting.
 * - admin_list_payments {status?}, admin_decide_payment {payment_id, decision:
 *   "approve"|"reject", scope?, expires_at?, days?}, admin_grant_access {phone,
 *   scope, expires_at?, days?}: desktop token OR admin session, like the video
 *   actions. Approving writes the entitlement; a grant NEVER shortens access the
 *   student already has (renewals add to the later of today / current expiry).
 * - How long a grant lasts: expires_at, else days, else the DEFAULT_ACCESS_DAYS
 *   Script Property, else it never expires.
 * - A grant made by approving a payment remembers that payment (source =
 *   "payment:<id>"). If that payment's status is later changed to ANYTHING but
 *   "approved" — by hand in the Payments tab (approved -> rejected), or by
 *   admin_revoke_access, which writes "revoked" — the access stops at once.
 *   (Deleting the Payments row does NOT revoke it; a grant whose source is
 *   "manual" is only ended by deleting its row or by admin_revoke_access.)
 * - admin_revoke_access {phone, scope} (or {payment_id}) deletes that student's
 *   entitlement row(s) and marks the payment behind it "revoked". It never
 *   touches other scopes: a student who also holds "folder/*" keeps that.
 * - admin_access_overview returns everything the access dashboard
 *   (dashboard/access.html) shows in one call: counts, videos, every payment
 *   request, and every entitlement with its student's name and a plain state
 *   (active / expired / cancelled / invalid) and days left.
 * - Approve / grant take {never:true} to force "never expires" (otherwise the
 *   DEFAULT_ACCESS_DAYS property would apply when no term is given).
 * - What the lock box tells people about paying ("Send 200 EGP to 010… then tap
 *   I paid") is the PAY_INSTRUCTIONS Script Property (plain text, max 1000
 *   characters). get_video returns it as pay_info with every locked answer that
 *   has no URL, so you can change it any time without touching the site.
 *
 * ---- Quiz gate (added) -----------------------------------------------------
 * - Separate from the video lock: a "Quizzes" tab (lesson | locked | updated_at)
 *   controls whether a lesson's QUIZ ITSELF can be opened and submitted, for
 *   locking it until the actual test time. A lesson with NO row here behaves
 *   exactly as before (open) — this only applies once you explicitly gate a
 *   lesson, and a newly-gated lesson starts LOCKED.
 * - get_quiz_state {lesson} (public) -> {locked}. admin_set_quiz_lock
 *   {lesson, locked} creates/updates the row (desktop token or admin session).
 * - upload_quiz_result is refused server-side while locked ("retryable" is NOT
 *   set — resending the same attempt would just fail again), so a page left
 *   open from before the lock can't sneak a submission through. get_quiz_state
 *   is what quiz.js checks before showing the quiz at all. Cached briefly like
 *   the video lock; admin_set_quiz_lock clears the cache at once.
 *
 * ---- Lesson lock (added) -----------------------------------------------------
 * - A "Lessons" tab (lesson | locked | updated_at), same shape/convention as the
 *   Quizzes tab: no row = open, a newly-gated lesson starts LOCKED, fails closed
 *   on a damaged tab. Locks the WHOLE lesson without needing a video to exist
 *   first — admin_set_lesson_lock {lesson, locked}.
 * - Only ADDS restriction: get_video's effective lock is
 *   (that video's own "locked" cell) OR (its lesson locked here). Unlocking the
 *   lesson never opens a video that was locked on its own; locking the lesson
 *   locks every video under it even if none has been toggled individually, and
 *   a video added afterward is born locked (it already starts locked by
 *   default, and this makes locking-the-lesson-first the normal way to gate a
 *   lesson before its video even exists).
 * - get_video now answers found:true (with need:"login"/"payment", no_video:true)
 *   for a lesson locked this way even when it has NO video row at all, so
 *   video.js shows a lock box instead of silently showing nothing. Admin
 *   preview is the one exception: with no video row, an admin gets found:false
 *   (nothing to preview, and they already see the lock state on the dashboard).
 * - Deliberately separate from the Quiz gate above: locking/unlocking a lesson
 *   never touches its Quizzes row. A locked quiz stays locked even when its
 *   lesson is unlocked, and an open quiz stays open even when its lesson is
 *   locked — the quiz gate always overrides the lesson-wide setting for the quiz
 *   specifically. Use the lesson lock for "can they get into this lesson at
 *   all" and the quiz gate for "can the quiz be submitted right now."
 *
 * ---- Student groups (added) ------------------------------------------------
 * - A "Groups" tab (group | phone | name | added_at): one row per membership,
 *   so a student can be in several groups. admin_group_add / admin_group_remove
 *   manage membership; admin_list_groups lists every group with its members
 *   (name/known_student joined from Students, same as the access overview).
 * - admin_group_grant_access / admin_group_revoke_access apply
 *   admin_grant_access / admin_revoke_access to every member of a group in one
 *   call. Revoking is quiet about members who don't hold that access — it
 *   skips them rather than failing the whole batch.
 * - Groups are RETROACTIVE: a grant made to a group is also remembered in a
 *   "GroupGrants" tab (group_key | group | kind | target | expires_at | granted_at;
 *   kind = access (target = scope) or quiz (target = lesson)). Adding a student to
 *   the group later applies every live group grant to them, ending on the SAME date
 *   the group's grant ends (an already-ended grant is skipped). Revoking from the
 *   group deletes the remembered grant too. Removing a student does NOT take their
 *   access away (revoke it by hand if you want that). A group that loses its last
 *   member forgets its grants.
 * - Group names are matched without regard to case/spacing ("Grade 2" and
 *   "grade  2" are the same group); the first spelling used is kept for
 *   display so every row of one group reads the same way.
 *
 * ---- Follow-up dashboard (added; dashboard/followup.html) ---------------------
 * Four tabs, all created lazily by _sheetByName the first time they're needed:
 *   "Attendance"        lesson | phone | mode | marked_at
 *                       One row per (lesson path, student). mode = center | online.
 *                       No row = unmarked.
 *   "WatchProgress"     phone | lesson | pct | duration_s | first_at | updated_at | parts
 *                       One row per (student, lesson path). pct = the most the
 *                       player ever reported (0-100); it only goes up.
 *   "GroupSettings"     group_key | group | weekday | time | current_lesson |
 *                       review_lessons | note | parents_contacted |
 *                       watch_deadline_override | hw_deadline_override | updated_at
 *                       One row per WhatsApp group (= a Groups tab group). weekday
 *                       0=Sun..6=Sat, time "HH:MM" Cairo, current_lesson = one full
 *                       lesson path (attendance + watch + free center unlock),
 *                       review_lessons = JSON array of lesson paths (union of homework + quiz). hw_lessons / quiz_lessons = optional JSON arrays (blank = follow review_lessons).
 *   "FollowupTemplates" key | body | updated_at   (saved overrides only; a missing
 *                       row = the built-in default wording kept in the page)
 * - admin_followup_overview {} -> raw facts for every group's lessons in ONE round
 *   trip (no verdicts: the rules live in assets/followup-logic.js). Each sheet is
 *   read once and access is worked out in memory — it never calls _accessState in a
 *   loop. Quiz/homework rows join on student phone + the lesson's last path segment
 *   (the "slug"), and on subject too when the row has one.
 * - admin_followup_set_attendance {lesson, items:[{phone, mode}], grant?} saves the
 *   attendance radio. "center" also gives that student free video + quiz access for
 *   the lesson (rows with source "attendance", never expiring) UNLESS they already
 *   hold live access that covers it; "online" or "" removes ONLY source "attendance"
 *   rows, never a paid, manual or group grant.
 * - admin_followup_save_group / admin_followup_save_templates edit the two settings
 *   tabs. record_watch {lesson, pct, duration_s} is the STUDENT's player reporting
 *   progress (max-merged, throttled, ignored while the video is locked for them).
 *
 * ---- Redeploying after editing this file --------------------------------
 * Apps Script Web Apps don't auto-update on save. After changing this
 * file: Deploy → Manage deployments → pencil (edit) → Version: "New
 * version" → Deploy. Picking "New deployment" instead mints a brand new
 * URL and breaks every page still pointing at the old one.
 * ------------------------------------------------------------------------
 */

// -- doGet: no longer serves files, just a health check --------------------
// version: APP_VERSION from Version.gs, which scripts/deploy_backend.js generates at deploy time (commit + time; public,
// the repo is public). null when the code was pasted by hand. The live smoke test checks it after every scripted deploy.

function doGet(e) {
  return _json({ ok: true, message: "Drive bridge is running. POST an action to use it.",
    version: (typeof APP_VERSION !== "undefined") ? APP_VERSION : null });
}

// -- doPost: uploads --------------------------------------------------------

function doPost(e) {
  var payload;
  try {
    payload = JSON.parse(e.postData.contents);
  } catch (err) {
    return _json({ ok: false, error: "Invalid JSON body." });
  }
  // A session is always text. Anything else is refused here, before any function compares it with the saved one.
  if (payload && payload.session_token != null && typeof payload.session_token !== "string") return _json({ ok: false, error: "Missing session." });

  _lessonTagsCache = null;   // per-request cache — see _lessonTagsMap
  _packagesCache = null;     // same, for the owner's packages (Packages.gs)
  _subCardsCache = null;

  var attOut = att_route_(e, payload);   // AttendanceAll.gs: att_* actions + the attendance bot webhook (?att_tg=); null for everything else
  if (attOut) return attOut;
  if (payload && payload.update_id !== undefined) return handleTelegramUpdate(e, payload);   // Telegram webhook

  try {
    var __g = (typeof p4_gate === "function") ? p4_gate(payload) : null; if (__g && __g.deny) return _json(__g.deny);
    switch (payload.action) {
      case "p4_session_scope":
        return _json(p4_session_scope(payload));

      case "p4_admin_set_teacher":
        return _json(p4_admin_set_teacher(payload));

      case "p4_admin_list_teachers":
        return _json(p4_admin_list_teachers(payload));

      case "p4_admin_set_group_owner":
        return _json(p4_admin_set_group_owner(payload));

      case "p4_admin_tg_unlink":
        return _json(p4_admin_tg_unlink(payload));

      case "p4_admin_list_edit_log":
        return _json(p4_admin_list_edit_log(payload));

      case "p4_teacher_update_student":
        return _json(p4_teacher_update_student(payload));

      case "p4_teacher_set_assistant":
        return _json(p4_teacher_set_assistant(payload));

      case "p4_teacher_list_assistants":
        return _json(p4_teacher_list_assistants(payload));

      case "p4_teacher_revoke_assistant":
        return _json(p4_teacher_revoke_assistant(payload));

      case "p4_tg_link_start":
        return _json(p4_tg_link_start(payload));

      case "p4_tg_status":
        return _json(p4_tg_status(payload));

      case "p4_tg_unlink":
        return _json(p4_tg_unlink(payload));

      case "p4_admin_teacher_stats":
        return _json(p4_admin_teacher_stats(payload));

      // Revenue page (Revenue.gs, owner only). A missing Revenue.gs reads as "not implemented yet".
      case "admin_revenue_report":
      case "admin_revenue_set_price":
      case "admin_revenue_fill_old":
      case "admin_revenue_set_fee":
      case "admin_revenue_by_teacher":
        if (typeof admin_revenue_report !== "function") throw new Error("Not implemented yet: " + payload.action);
        return _json(payload.action === "admin_revenue_report" ? admin_revenue_report(payload)
          : payload.action === "admin_revenue_set_price" ? admin_revenue_set_price(payload)
          : payload.action === "admin_revenue_set_fee" ? admin_revenue_set_fee(payload)
          : payload.action === "admin_revenue_by_teacher" ? admin_revenue_by_teacher(payload) : admin_revenue_fill_old(payload));

      // Subscription cards (Packages.gs: the owner, or a teacher inside their subjects).
      case "admin_package_list":
      case "admin_package_save":
      case "admin_package_remove":
      case "admin_subcard_save":
        if (typeof admin_package_list !== "function") throw new Error("Not implemented yet: " + payload.action);
        return _json(payload.action === "admin_package_list" ? admin_package_list(payload)
          : payload.action === "admin_package_save" ? admin_package_save(payload)
          : payload.action === "admin_subcard_save" ? admin_subcard_save(payload) : admin_package_remove(payload));

      // Phase 2.5 F: a teacher's own read-only revenue page (dashboard/my-revenue.html), filtered to his subjects.
      case "teacher_revenue_report":
        if (typeof teacher_revenue_report !== "function") throw new Error("Not implemented yet: " + payload.action);
        return _json(teacher_revenue_report(payload));

      case "ping":
        _requireAdmin(payload);
        return _json(_p2Post("p4_pingDecorate", { ok: true, message: "pong" }, payload));

      case "upload_attachment":
        return _json(handleUploadAttachment(payload));

      case "delete_attachment":
        return _json(handleDeleteAttachment(payload));

      // Phase 2.5 step G: a lesson's file list kept on the server (the teacher's browser page "My lessons"),
      // shown by attachments.js next to the lesson's attachments.json.
      case "get_attachments":
        return _json(handleGetAttachments(payload));

      case "admin_set_attachments":
        return _json(handleAdminSetAttachments(payload));

      case "upload_submission":
        return _json(handleUploadSubmission(payload));

      case "upload_quiz_result":
        return _json(handleUploadQuizResult(_p2Pre("p2c_prepare_quiz_payload", payload)));   // S3: server-side grading when FF_DEFERRED_ANSWERS

      case "check_student":
        return _json(handleCheckStudent(payload));

      case "register_student":
        return _json(_p2Post("p3_withRole", handleRegisterStudent(payload), payload));

      case "login_student":
        return _json(_p2Post("p3_withRole", handleLoginStudent(payload), payload));

      case "reset_password":
        return _json(_p2Post("p3_withRole", handleResetPassword(payload), payload));

      // Password reset through Platform Technical Support · الدعم الفني (SupportReset.gs, Dec 2026)
      case "support_info":
        return _json(_p2Post("sr_info", { ok: false, error: "Not available." }, payload));
      case "reset_start":
        return _json(_p2Post("sr_start", { ok: true, off: true }, payload));
      case "reset_status":
        return _json(_p2Post("sr_status", { ok: false, error: "Not available." }, payload));
      case "reset_manual":
        return _json(_p2Post("sr_manual", { ok: false, error: "Not available." }, payload));
      case "reset_finish":
        return _json(_p2Post("p3_withRole", _p2Post("sr_finish", { ok: false, error: "Not available." }, payload), payload));

      case "update_profile":
        return _json(handleUpdateProfile(payload));

      case "get_my_results":
        return _json(handleGetMyResults(payload));

      case "admin_get_all":
        return _json(_p2Post("p4_filter", handleAdminGetAll(payload), payload));

      case "admin_set_student_status":
        return _json(_p2AuditWrap("admin_set_student_status", payload, handleAdminSetStudentStatus(payload)));

      case "get_video":
        return _json(handleGetVideo(payload));

      case "admin_set_video":
        return _json(_p2AuditWrap("admin_set_video", payload, handleAdminSetVideo(payload)));

      case "admin_set_video_parts":
        return _json(_p2AuditWrap("admin_set_video_parts", payload, handleAdminSetVideoParts(payload)));

      case "admin_list_videos":
        return _json(_p2Post("p4_filter", handleAdminListVideos(payload), payload));

      case "admin_set_lesson_lock":
        return _json(handleAdminSetLessonLock(payload));

      case "request_access":
        return _json(handleRequestAccess(payload));

      case "payment_notice":                                                 // PaymentIntake.gs: forwarded Vodafone Cash SMS (per-phone key)
        return _json(pi_handleNotice_(payload));

      case "admin_list_payments":
        return _json(_p2Post("p4_filter", handleAdminListPayments(payload), payload));

      case "admin_decide_payment":
        return _json(handleAdminDecidePayment(payload));

      case "admin_grant_access":
        return _json(_p2Post("p4_filter", _p2AuditWrap("admin_grant_access", payload, handleAdminGrantAccess(payload)), payload));

      case "admin_revoke_access":
        return _json(_p2AuditWrap("admin_revoke_access", payload, handleAdminRevokeAccess(payload)));

      case "admin_access_overview":
        return _json(_p2Post("p4_filter", handleAdminAccessOverview(payload), payload));

      case "get_quiz_state":
        return _json(handleGetQuizState(payload));

      case "admin_set_quiz_lock":
        return _json(_p2AuditWrap("admin_set_quiz_lock", payload, handleAdminSetQuizLock(payload)));

      case "get_quiz":
        return _json(_p2Post("p2c_decorate_quiz", handleGetQuiz(payload), payload));   // S3: strips answers when FF_DEFERRED_ANSWERS

      case "admin_set_quiz_content":
        return _json(handleAdminSetQuizContent(payload));

      case "admin_get_quiz_content":
        return _json(handleAdminGetQuizContent(payload));

      case "admin_list_groups":
        return _json(_p2Post("p4_filter", handleAdminListGroups(payload), payload));

      case "admin_group_add":
        return _json(_p2Post("p4_filter", handleAdminGroupAdd(payload), payload));

      case "admin_group_remove":
        return _json(handleAdminGroupRemove(payload));

      case "admin_group_grant_access":
        return _json(_p2AuditWrap("admin_group_grant_access", payload, handleAdminGroupGrantAccess(payload)));

      case "admin_group_revoke_access":
        return _json(_p2AuditWrap("admin_group_revoke_access", payload, handleAdminGroupRevokeAccess(payload)));

      case "admin_list_lessons":
        return _json(_p2Post("p4_filter", handleAdminListLessons(payload), payload));

      case "admin_grant_quiz_access":
        return _json(_p2Post("p4_filter", _p2AuditWrap("admin_grant_quiz_access", payload, handleAdminGrantQuizAccess(payload)), payload));

      case "admin_revoke_quiz_access":
        return _json(_p2AuditWrap("admin_revoke_quiz_access", payload, handleAdminRevokeQuizAccess(payload)));

      case "admin_group_grant_quiz_access":
        return _json(_p2AuditWrap("admin_group_grant_quiz_access", payload, handleAdminGroupGrantQuizAccess(payload)));

      case "admin_group_revoke_quiz_access":
        return _json(_p2AuditWrap("admin_group_revoke_quiz_access", payload, handleAdminGroupRevokeQuizAccess(payload)));

      case "admin_set_lesson_tags":
        return _json(handleAdminSetLessonTags(payload));

      case "admin_list_lesson_tags":
        return _json(_p2Post("p4_filter", handleAdminListLessonTags(payload), payload));

      case "get_subscription_options":
        return _json(handleGetSubscriptionOptions(payload));

      case "request_subscription":
        return _json(handleRequestSubscription(payload));

      case "admin_followup_overview":
        return _json(_p2Post("p4_filter", _p2CallOr("p2_admin_followup_overview", handleAdminFollowupOverview, payload), payload));   // S2 wraps it (requirements, parent log, week)

      case "admin_followup_set_attendance":
        return _json(_p2CallOr("p2_admin_followup_set_attendance", handleAdminFollowupSetAttendance, payload));   // S2: weekly center rule

      case "admin_followup_save_group":
        return _json(handleAdminFollowupSaveGroup(payload));

      case "admin_followup_save_templates":
        return _json(handleAdminFollowupSaveTemplates(payload));

      case "record_watch":
        return _json(handleRecordWatch(payload));

      case "check_session":
        return _json(handleCheckSession(payload));

      case "report_photos":
        return _json(handleReportPhotos(payload));

      // ---- Phase 2 (see docs/contract.md). Handlers live in Phase2_*.gs; Phase2_Core.gs owns _p2Call.
      case "admin_student_summary":   // S2
        return _json(_p2Post("p4_filter", _p2Call("p2_admin_student_summary", payload), payload));

      case "admin_monthly_review":   // S2
        return _json(_p2Post("p4_filter", _p2Call("p2_admin_monthly_review", payload), payload));

      case "admin_set_requirement":   // S2
        return _json(_p2Call("p2_admin_set_requirement", payload));

      case "admin_log_parent_notification":   // S2
        return _json(_p2Call("p2_admin_log_parent_notification", payload));

      case "admin_list_parent_notifications":   // S2
        return _json(_p2Post("p4_filter", _p2Call("p2_admin_list_parent_notifications", payload), payload));

      case "upload_written_image":   // S3
        return _json(_p2Call("p2_upload_written_image", payload));

      case "get_quiz_review":   // S3
        return _json(_p2Call("p2_get_quiz_review", payload));

      case "admin_grading_queue":   // S4
        return _json(_p2Post("p4_filter", _p2Call("p2_admin_grading_queue", payload), payload));

      case "admin_centre_exams":   // centre (paper) results
        return _json(handleAdminCentreExams(payload));

      case "admin_centre_exam":
        return _json(handleAdminCentreExam(payload));

      case "admin_centre_record":
        return _json(handleAdminCentreRecord(payload));

      case "admin_remark_saved":   // recalculate saved results after a question's marks change (dry run unless apply)
        return _json(handleAdminRemarkSaved(payload));

      case "admin_grade_written":   // S4
        return _json(_p2Call("p2_admin_grade_written", payload));

      case "admin_set_written_models":   // S4 (added at integration; Quiz Maker authoring)
        return _json(_p2Call("p2_admin_set_written_models", payload));

      case "admin_get_written_models":   // S4 (added at integration)
        return _json(_p2Call("p2_admin_get_written_models", payload));

      case "get_written_image":   // S4 (added at integration; admin or the owning student)
        return _json(_p2Call("p2_get_written_image", payload));

      case "admin_migrate_lesson_keys":   // S1
        return _json(_p2Call("p2_admin_migrate_lesson_keys", payload));

      // ---- Phase 3 (Phase3_*.gs). Each handler lives in its own file; see HANDOFF-S1/S3/S4.
      case "p3_session_role":                                                // S3
        return _json(_p2Call("p3_action_session_role", payload));
      case "p3_admin_set_role":                                              // S3
        return _json(_p2Call("p3_admin_set_role", payload));
      case "p3_admin_list_staff":                                            // S3
        return _json(_p2Call("p3_admin_list_staff", payload));
      case "p3_admin_bulk_preview": return _json(p3_admin_bulk_preview(payload));   // S4 (audits itself)
      case "p3_admin_bulk_grant":   return _json(p3_admin_bulk_grant(payload));     // S4
      case "p3_admin_bulk_revoke":  return _json(p3_admin_bulk_revoke(payload));    // S4
      case "p3_admin_diagnose_submissions":                                  // S2 (admin only: keep OFF P3_STAFF_ALLOW)
        return _json(_p2Call("p3_admin_diagnose_submissions", payload));
      case "p3_admin_restore_submissions":                                   // S2
        return _json(_p2Call("p3_admin_restore_submissions", payload));
      case "p3_admin_backfill_submission":                                   // S2
        return _json(_p2Call("p3_admin_backfill_submission", payload));
      case "p3_admin_flag_status":                                           // S1 (optional, admin only)
        return _json(p3_admin_flag_status(payload));

      default:
        // FU2: follow-up v2 actions (admin_fu2_* / admin_req_*) -> FollowupRouter.gs (merges FollowupNotify.gs, Requirements.gs and its own).
        if (/^admin_(fu2|req)_/.test(String(payload.action || "")) && typeof fu2_dispatch_ === "function") return _json(fu2_dispatch_(payload));
        // Attendance system (Attendance.gs): every action is prefixed att_ and answers its own {ok, code} shape.
        if (String(payload.action || "").indexOf("att_") === 0) return _json(att_dispatch_(payload));
        return _json({ ok: false, error: "Unknown action: " + payload.action });
    }
  } catch (err) {
    var out = { ok: false, error: String(err.message || err) };
    if (err && err.retryable) out.retryable = true;   // lock was busy — the browser may resend the same record
    if (err && err.disabled) out.disabled = true;     // Phase 2 feature flag is off (p2_requireFlag)
    return _json(out);
  }
}
