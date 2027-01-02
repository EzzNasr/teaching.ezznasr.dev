# The tables, one by one

Old tab -> new table, from `Tables.gs` and `AttendanceAll.gs`. The columns are in `server/schema/001_tables.sql`.

"Size" says what makes it grow; real numbers were not looked up. A spreadsheet holds ten million cells and one cell 50,000 characters.

**Everywhere:** in the tabs a person is a phone, a group is its name, a lesson is its address. In the new tables each is a number, and
the phone, name or address is written once. "Person" below means `student_id`. A `scope` is anything that opens more than one lesson
(`*`, `folder/*`, `grade#ch3`, `#t1`, `#y1`, `#p12`); one single lesson is `lesson_id`.

## People

### Students -> `students`, `teacher_subjects`, `sessions`
- **Holds:** accounts of students, assistants, teachers and the owner. **Key:** the phone; two phones are the same when their last 10 digits are.
- **Written by:** sign-up, sign-in (the session), "my account", the owner's and teachers' edit pages. `is_admin` only by hand.
- **Size:** one row per person. Small.
- **Traps:** people without an account exist in other tabs (access, groups, centre marks). They are rows here with no password, and
  signing up must fill that row, not add one. Year and role are text. An assistant with an empty `assistant_of` works for the
  owner and has more rights, so never empty it by accident. `teacher_scope` was a comma list. `wa_session` (a teacher's own WhatsApp
  line) is written by the code but missing from `Tables.gs`.

### TeacherTelegram -> `teacher_telegram`
- **Holds:** which chat belongs to which teacher. **Key:** teacher; a chat belongs to one teacher too. **Written by:** the link button. **Size:** tiny.
- **Trap:** a new link replaces the old one, so for duplicates the last row counts.

### StudentEditLog -> `student_edit_log`
- **Holds:** changes of name, phone, parent phone. **Key:** none, a log. **Written by:** the edit pages. **Size:** slow.
- **Trap:** old and new phone stay as text: it is history.

### AuditLog -> `audit_log`
- **Holds:** who changed what, before and after. **Key:** none. **Written by:** most staff actions. **Size:** grows steadily; the page reads the last 3000.
- **Trap:** before/after are text or JSON. The time has a zone written in it.

### Script Properties -> `app_settings`, `service_tokens`
- **Holds:** settings the dashboard changes, and links for teachers without an account. Not a tab, so not in the import. Secrets never go here.

## Lessons

### Lessons, Quizzes, LessonTags, LessonRequirements -> `lessons`
- **Holds:** the lesson's lock, the quiz's lock, chapter and term, what is required. **Key:** the lesson address in small letters.
- **Written by:** the locks page, the tags page, the follow-up page. **Size:** one row per lesson.
- **Traps:** no row is an answer too: the lesson is open, or closed if a teacher has the subject; the quiz is open. That is `null` here.
  An empty or odd lock cell means locked. Science takes chapter and term from the folder name, not from here. The four `updated_at`
  became two (the locks); the other two were shown nowhere **(assumption: search the pages again before you drop them)**.
- The full list of lessons is not here: it comes from the site's files.

### (assets/lesson-aliases.json) -> `lesson_aliases`
- **Holds:** old addresses of renamed lessons. The import writes those whose lesson is used somewhere; the file remains the source.

### QuizContent -> `quiz_contents`
- **Holds:** the questions and answers of a quiz, as JSON. **Key:** lesson. **Written by:** the Quiz Maker. **Size:** few rows, big cells.
- **Traps:** the answers are in it: never send it to a page whole. Kept as `json`, letter for letter.

### Videos -> `videos`
- **Holds:** video addresses. **Key:** lesson + slot (`lesson`, `lesson-2` to `lesson-20`, `quiz`, `assignment`). **Written by:** video pages, Quiz Maker. **Size:** small.
- **Trap:** the address is given only to who may watch.

### Attachments -> `attachments`
- **Holds:** a lesson's files. **Key:** one row per file now; was one JSON cell per lesson. **Written by:** the files page. **Size:** at most 40 per lesson.
- **Trap:** the order counts (`position`). Files from the Quiz Maker are in `attachments.json` in the site, not here.

### WrittenModels -> `written_models`
- **Holds:** marks and model answer of a written question. **Key:** lesson + question. **Written by:** the Quiz Maker, the marking page. **Size:** small.
- **Trap:** no row means the question has no marks yet.

## Money

### Payments -> `payments`
- **Holds:** a student's "I paid" and the decision. **Key:** `payment_id`, kept because people and messages quote it.
- **Written by:** the student, the owner or teacher, Telegram buttons, automatic approval. **Size:** one row per purchase.
- **Traps:** one waiting request per student and thing. `free` opens like `approved` but is not income. For subscriptions the price
  was only at the end of the note; the import puts it in `amount`. No amount = unpriced, not zero. The month is the day of the decision
  in Cairo.

### PayTxns -> `pay_txns`
- **Holds:** payment messages from the phones. **Key:** the transfer number, compared without leading zeros. **Written by:** the payment phones, matching. **Size:** one row per message.
- **Traps:** a message settles one payment. The phone's own time is free text. The note "would approve p..." is read by the code:
  do not reword it. `raw_text` is personal.

### Packages -> `packages`, `package_items`
- **Holds:** packages made by the owner or a teacher. **Key:** the number, which is inside `#p12` in access and payments: never renumber.
- **Written by:** the packages page. **Size:** tiny.
- **Trap:** rows are versions. Taking a lesson out makes a new row and buyers keep the old one. Never delete.

### SubCards -> `sub_cards`
- **Holds:** changes to the built-in subscription cards. **Key:** grade + card. **Written by:** the packages page. **Size:** tiny. **Trap:** empty = built-in value.

## Access

### Entitlements -> `entitlements`
- **Holds:** what each person may open and until when. **Key:** person + thing; a centre visit may have a second row that ends on Friday.
- **Written by:** approving a payment, the access page, groups, centre attendance, by hand. **Size:** the busiest small table: people x purchases.
- **Traps:** no end date = for ever; the last day counts whole, in Cairo; a date nobody can read = closed. `source` was text such as
  `payment:p1`, now a word and a link. Access from a payment stops when the payment is revoked, but goes on if the payment row is gone.

### QuizAccess -> `quiz_access`
- The same for locked quizzes, always one lesson. **Written by:** the quiz access page, groups, centre attendance.

### ExamStarts -> `exam_starts`
- **Holds:** when a student started a timed exam, its minutes, and when it was handed in. **Key:** student + lesson (one try each).
  **Written by:** the exam page. **Size:** small.
- **Traps:** `started_ms` is the real start, `started_at` is only for reading. Deleting a row gives that student a new try.

## Groups

### Groups, GroupOwners, GroupSettings, NotifySettings -> `groups`, `group_members`, `group_lessons`
- **Holds:** the groups, their teacher, day, lessons and reminders. **Key:** the name without regard to capitals and spaces, for all teachers together.
- **Written by:** the groups page, the follow-up page, Telegram (snooze). **Size:** small.
- **Traps:** a group was there only while it had a member; an empty group can now exist, so delete it on purpose. No teacher = the
  owner's group. A student is in one group per teacher: `teacher_key` lets the database hold that rule. Empty homework or quiz
  list = follow the review list; `[]` = none: two switches keep the difference. For doubled reminders the last row counts.
- Changing a group's teacher is refused when a member is already in another group of that teacher.

### GroupGrants -> `group_grants`
- **Holds:** what a group was given, for those who join later. **Key:** group + kind + thing. **Written by:** the groups page. **Size:** small.
- **Trap:** leaving a group, or deleting it, takes no access away.

## Results

### QuizResults -> `quiz_results`
- **Holds:** every attempt, online and centre. **Key:** `dedupe_key`, now `attempt_key`; old rows have none. **Written by:** the quiz page, the centre exam page, marking.
- **Size:** the biggest with Submissions: students x quizzes x attempts, each with the questions as JSON.
- **Traps:** the score may be above the total. `lesson` is only a short name and two grades share some. The old keys contain phones:
  treat them as plain text. A centre mark for the same day is corrected, not added.

### Submissions -> `submissions`
- **Holds:** homework: marks, text, link or file. **Key:** as above. **Written by:** the homework page, marking. **Size:** as above.
- **Trap:** a long text was cut at 49,000 characters; the rest is only in the JSON file on Drive.

### WrittenAnswers -> `written_answers`, `written_photos`
- **Holds:** photos of written answers and their marks. **Key:** attempt + question + person. **Written by:** the quiz and homework pages, marking. **Size:** students x written questions.
- **Trap:** the photo can come before its attempt, so `attempt_key` is not checked by the database. After marking, the total in the
  attempt changes too: both in one transaction.

### WatchProgress -> `watch_progress`
- **Holds:** how much of a lesson was watched. **Key:** person + lesson. **Written by:** the video player. **Size:** students x lessons; written most often of all.
- **Trap:** the percentage only goes up. Lessons in parts keep one value per video.

## Follow-up

### Attendance -> `lesson_attendance`
- **Holds:** who was at the centre and who watches online. **Key:** lesson + person. **Written by:** the follow-up page. **Size:** students x lessons.
- **Trap:** not the QR attendance. Clearing deletes the row.

### FollowupTemplates -> `followup_templates`
- **Holds:** message texts. **Key:** name, per teacher. **Written by:** the follow-up page. **Size:** tiny. **Trap:** a teacher sees the owner's text until he writes his own.

### ParentNotifications -> `parent_notifications`
- **Holds:** what parents were told. **Key:** person + kind + reference; a repeat edits the row. **Written by:** the follow-up page, a WhatsApp message once sent. **Size:** students x messages.
- **Trap:** the reference is a lesson, a month or a free id, so it is text. Renaming a lesson must change it here too.

### MonthlyReviews -> `monthly_reviews`
- **Holds:** the state of each student's month. **Key:** person + month. **Written by:** the monthly page. **Size:** students x months.
- **Trap:** the states are pending, ready, sent, closed (contract.md says otherwise). A sent month shows the requirements as they were then.

### Requirements, GroupRequirements, RequirementChecks -> `requirements`, `group_requirements`, `requirement_checks`
- **Holds:** what a month asks of a student, exceptions per group, ticks made by hand. **Keys:** name; group + name; person + name + month.
- **Written by:** the requirements page. **Size:** tiny; ticks: students x months.
- **Traps:** the built-in ones live in the code, so their names are not checked. An empty tick is "not looked at", not "no".

### MonthLessons -> `month_plans`, `month_plan_lessons`
- **Holds:** the lessons of a month, for all (`*`, now null) or one group. **Key:** month + group. **Written by:** the requirements page. **Size:** tiny.
- **Trap:** an empty list is not the same as no row.

### FollowupNotifications, FollowupDone -> `followup_notifications`, `followup_done`
- **Holds:** reminders already sent; steps marked done. **Key:** group + day + event or kind. **Written by:** the hourly timer; the page and Telegram. **Size:** groups x weeks.
- **Trap:** move them, or old reminders are sent again.

## Messages

### ResetRequests -> `reset_requests`
- **Holds:** forgotten passwords. **Key:** a hash. **Written by:** the reset page, the WhatsApp phone, the owner. **Size:** deleted after 30 days. **Trap:** not moved; starts empty.

### WaOutbox -> `wa_outbox`
- **Holds:** WhatsApp messages to send and sent. **Key:** `id`; the same message once per mode. **Written by:** the follow-up page, the phone. **Size:** students x messages.
- **Traps:** two phones must not take the same message: take it with a deadline (`lease_until`). `unknown` = perhaps sent, so do not
  repeat it by itself. Name and phone are kept as they were.

### WaInbox -> `wa_inbox`
- **Holds:** messages that came in and what was done with them. **Key:** WhatsApp's own id per line. **Written by:** the phone, the inbox task. **Size:** deleted after 90 days, with the pictures on Drive.

## QR attendance (its own spreadsheet)

A person here is a university id, not a phone, and `0600925` is not `600925`. These people are not in `students`.

| Tab -> table | Holds, key | Written by, size | Traps |
|---|---|---|---|
| AttUsers -> `att_users` | teachers of lectures; `U-...` | the owner; tiny | `ADMIN` is the owner, made by the schema. Passwords need `ATT_MASTER_SECRET` |
| AttStudents -> `att_students` | id and name; the id | sign-up, entry by hand; one per student | `device_id` was a second copy of the active device and is gone |
| AttDevices -> `att_devices` | phones; hash of the phone's key | sign-up, check-in; about one per student | a phone can pass to another student. A student may have several active |
| AttRooms -> `att_rooms` | measured rooms; owner + name | the teacher; tiny | |
| AttSessions -> `att_sessions` | lectures; `S-...` | the teacher; one per lecture | keeps its own copy of the place. The owner's name now comes from `att_users` |
| AttRequests -> `att_requests` | "I have a new phone"; `R-...` | students; small | one open request per student |
| AttCheckins -> `att_checkins` | who was there; lecture + student | students, all in the same minute; students x lectures | a refused attempt is a row too and may have an id nobody registered. A later good one replaces it |
| AttFlagLog -> `att_flag_log` | what looked odd; none | the server; grows | the code reads details such as `owner=...` out of the text |

Test and demo rows (ids 9997, 9998, 9999 and four digits; names starting with `ATT-TEST` or `DEMO `) stay behind.
