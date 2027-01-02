# Backend deploys

*Written by `scripts/deploy_backend.js`, one row per scripted deploy (newest last). Commit this file after a deploy.
Roll back: `git checkout <commit of the previous row>` then `node scripts/deploy_backend.js --yes --allow-branch`.
Older, hand-pasted deploys are recorded in `docs/attendance/decisions.md`.*

| Date (Cairo) | Version | Commit | Previous version | Files changed | Result |
|---|---|---|---|---|---|
| 2026-11-16 13:34 | 70 | `1b53af0` | 69 | AttendanceAll, Code | smoke green |
| 2026-11-19 15:34 | 71 | `ac091b4` | 70 | AttendanceAll | smoke green |
| 2026-11-20 00:38 | 72 | `0681cfb` | 71 | AttendanceAll | smoke green |
| 2026-11-20 13:10 | 73 | `d48be25` | 72 | AttendanceAll | smoke green |
| 2026-11-23 13:19 | 74 | `acebdbf` | 73 | Code, Revenue.gs | smoke green |
| 2026-11-25 01:48 | 75 | `a23b4d5` | 74 | Code | smoke green |
| 2026-12-03 12:24 | 76 | `68bdad4` | 75 | AttendanceAll | smoke green |
| 2026-12-04 16:21 | 77 | `9fcc63b` | 76 | Code, Revenue.gs | smoke green |
| 2026-12-04 16:47 | 78 | `1403485` | 77 | Code | ROLLED BACK to Version 77: the live smoke test failed |
| 2026-12-04 16:54 | 79 | `09309c7` | 77 | Code | smoke green |
| 2026-12-05 00:21 | 80 | `8c49ebf` | 79 | Code, Revenue.gs, Packages (new) | smoke green |
| 2026-12-05 12:04 | 81 | `9389f9d` | 80 | Code, Packages | smoke green |
| 2026-12-05 12:33 | 82 | `102a6ea` | 81 | Code | smoke green |
| 2026-12-05 13:14 | 83 | `0a2ac39` | 82 | Code | smoke green |
| 2026-12-06 16:04 | 84 | `4975737` | 83 | Code | smoke green |
| 2026-12-06 16:40 | 85 | `a4a7978` | 84 | Revenue.gs | smoke green |
| 2026-12-06 19:00 | 86 | `d9d66fd` | 85 | Code, Revenue.gs | smoke green |
| 2026-12-06 22:19 | 87 | `f0f08ba` | 86 | Code | smoke green |
| 2026-12-06 23:21 | 88 | `fcdeed5` | 87 | Code | smoke green |
| 2026-12-07 06:33 | 89 | `a68206b` | 88 | Code, FollowupWhatsApp, Followuprouter, FollowupTeacher (new), PaymentIntake (new) | smoke green |
| 2026-12-07 15:32 | 90 | `ce36071` | 89 | Code, PaymentIntake | smoke green |
| 2026-12-07 16:36 | 91 | `fdcdf04` | 90 | Code, PaymentIntake | smoke green |
| 2026-12-07 16:39 | 92 | `d3ea420` | 91 | none | smoke green |
| 2026-12-07 20:41 | 93 | `777be87` | 92 | Code, PaymentIntake | smoke green |
| 2026-12-07 20:42 | 94 | `777be87` | 92 | Code, PaymentIntake | smoke green |
| 2026-12-07 20:49 | 95 | `a49f153` | 94 | PaymentIntake | smoke green |
| 2026-12-07 20:49 | 95 | `a49f153` | 94 | PaymentIntake | smoke green |
| 2026-12-11 14:10 | 96 | `b39519f` | 95 | PaymentIntake | smoke green |
| 2026-12-14 01:23 | 97 | `9b39ce2` | 96 | FollowupWhatsApp | smoke green |
| 2026-12-14 03:57 | 98 | `9da11f8` | 97 | FollowupWhatsApp | smoke green |
| 2026-12-14 05:29 | 99 | `5c60589` | 98 | FollowupWhatsApp | smoke green |
| 2026-12-14 23:44 | 100 | `c24a773` | 99 | Code, FollowupWhatsApp, PaymentIntake | smoke green |
| 2026-12-15 17:35 | 101 | `bf76394` | 100 | FollowupWhatsApp, Followuprouter, InboxWake (new) | smoke green |
| 2026-12-15 21:23 | 102 | `79b280c` | 101 | Code | smoke green |
| 2026-12-15 21:45 | 103 | `e8fc717` | 102 | Code | smoke green |
| 2026-12-15 21:49 | 104 | `d75583c` | 103 | Code | smoke green |
| 2026-12-16 01:14 | 105 | `2a41081` | 104 | FollowupWhatsApp | smoke green |
| 2026-12-20 08:04 | 106 | `dfca1f3` | 105 | Code | smoke green |
| 2026-12-23 10:24 | 107 | `2eec1d0` | 106 | Code, FollowupTeacher, FollowupWhatsApp | smoke green |
| 2026-12-25 04:13 | 108 | `cb9d893` | 107 | Code, FollowupTeacher, FollowupWhatsApp, Followuprouter, SupportReset (new) | smoke green |
| 2026-12-25 06:26 | 109 | `2575eeb` | 108 | Code, FollowupTeacher, Followuprouter | smoke green |
| 2026-12-25 06:51 | 110 | `3199735` | 109 | Code, SupportReset | smoke green |
| 2026-12-26 14:55 | 111 | `10c6429` | 110 | Code, Packages | smoke green |
| 2026-12-29 14:17 | 112 | `d56d5ee` | 111 | Code | smoke green |
| 2026-12-29 22:44 | 113 | `d9eafbb` | 112 | Code | smoke green |
| 2026-12-30 03:18 | 114 | `a42fa37` | 113 | AttendanceAll, Code, FollowupTeacher, FollowupWhatsApp, Followuplogic, Followupnotify, InboxWake, Packages, PaymentIntake, Requirements, Revenue.gs, SupportReset, Access (new), AccessOverview (new), Accounts (new), Attachments (new), Audit (new), BulkAccess (new), CentreExams (new), Core (new), Flags (new), Followup (new), Grading (new), Groups (new), LessonKeys (new), LessonLocks (new), Maintenance (new), Payments (new), Permissions (new), QuizAccess (new), Quizzes (new), Recovery (new), Results (new), Roles (new), Routes (new), SheetTools (new), StudentSummary (new), Students (new), Subscriptions (new), Tables (new), TeacherScope (new), TeacherStats (new), TeacherTelegram (new), Teachers (new), TelegramNotify (new), Uploads (new), Videos (new), WatchProgress (new), WrittenAnswers (new) | smoke green |
| 2026-12-31 00:27 | 115 | `cf3e37d` | 114 | AccessOverview, SheetTools, StudentSummary | smoke green |
| 2026-12-31 03:51 | 116 | `cfc2c64` | 115 | AccessOverview, SheetTools, StudentSummary, Tables | smoke green |
| 2027-01-01 16:49 | 117 | `061a4ef` | 116 | Access, Packages, Revenue.gs, Videos | smoke green |
| 2027-01-02 02:12 | 118 | `30bb6f5` | 117 | LessonKeys, Permissions, Quizzes, Routes, Tables, Teachers, TelegramNotify, ExamTimer (new) | smoke green |
