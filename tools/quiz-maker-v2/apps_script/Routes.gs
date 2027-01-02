// Routes: which function answers which request. To add an action: write its function, add one line here, and add its rule to
// P4_ACTIONS in Permissions.gs (an action without a rule is refused to teachers and their assistants).
//
//   run     the function. It gets the request and returns the answer, for example { ok: true, ... }.
//   audit   write one line in the AuditLog when it worked
//   limit   a teacher or a teacher's assistant only gets the rows of their own subjects and students back
//   role    add the person's staff role to the answer (sign-in screens use it)
//
// Three groups of actions have their own lists: admin_fu2_* and admin_req_* (FollowupRouter.gs), att_* (AttendanceAll.gs).
var ROUTES = {
  // Signing in and the student's own account
  check_student: { run: "handleCheckStudent" },
  register_student: { run: "handleRegisterStudent", role: true },
  login_student: { run: "handleLoginStudent", role: true },
  reset_password: { run: "handleResetPassword", role: true },
  reset_start: { run: "sr_start" },
  reset_status: { run: "sr_status" },
  reset_manual: { run: "sr_manual" },
  reset_finish: { run: "sr_finish", role: true },
  support_info: { run: "sr_info" },
  update_profile: { run: "handleUpdateProfile" },
  check_session: { run: "handleCheckSession" },
  get_my_results: { run: "handleGetMyResults" },

  // What a lesson page loads and sends
  get_video: { run: "handleGetVideo" },
  record_watch: { run: "handleRecordWatch" },
  get_attachments: { run: "handleGetAttachments" },
  get_quiz_state: { run: "handleGetQuizState" },
  get_quiz: { run: "handleGetQuizForPage" },
  start_exam: { run: "handleStartExam" },
  upload_quiz_result: { run: "handleGradeAndUploadQuizResult" },
  get_quiz_review: { run: "p2_get_quiz_review" },
  upload_submission: { run: "handleUploadSubmission" },
  upload_written_image: { run: "p2_upload_written_image" },
  get_written_image: { run: "p2_get_written_image" },
  report_photos: { run: "handleReportPhotos" },

  // Buying access
  request_access: { run: "handleRequestAccess" },
  get_subscription_options: { run: "handleGetSubscriptionOptions" },
  request_subscription: { run: "handleRequestSubscription" },
  payment_notice: { run: "pi_handleNotice_" },

  // Payments, packages and revenue
  admin_list_payments: { run: "handleAdminListPayments", limit: true },
  admin_decide_payment: { run: "handleAdminDecidePayment" },
  admin_revenue_report: { run: "admin_revenue_report" },
  admin_revenue_set_price: { run: "admin_revenue_set_price" },
  admin_revenue_fill_old: { run: "admin_revenue_fill_old" },
  admin_revenue_set_fee: { run: "admin_revenue_set_fee" },
  admin_revenue_by_teacher: { run: "admin_revenue_by_teacher" },
  admin_package_list: { run: "admin_package_list" },
  admin_package_save: { run: "admin_package_save" },
  admin_package_remove: { run: "admin_package_remove" },
  admin_subcard_save: { run: "admin_subcard_save" },
  teacher_revenue_report: { run: "teacher_revenue_report" },

  // Giving and removing access
  admin_access_overview: { run: "handleAdminAccessOverview", limit: true },
  admin_grant_access: { run: "handleAdminGrantAccess", audit: true, limit: true },
  admin_revoke_access: { run: "handleAdminRevokeAccess", audit: true },
  admin_grant_quiz_access: { run: "handleAdminGrantQuizAccess", audit: true, limit: true },
  admin_revoke_quiz_access: { run: "handleAdminRevokeQuizAccess", audit: true },
  p3_admin_bulk_preview: { run: "p3_admin_bulk_preview" },
  p3_admin_bulk_grant: { run: "p3_admin_bulk_grant" },
  p3_admin_bulk_revoke: { run: "p3_admin_bulk_revoke" },

  // Groups
  admin_list_groups: { run: "handleAdminListGroups", limit: true },
  admin_group_add: { run: "handleAdminGroupAdd", limit: true },
  admin_group_remove: { run: "handleAdminGroupRemove" },
  admin_group_grant_access: { run: "handleAdminGroupGrantAccess", audit: true },
  admin_group_revoke_access: { run: "handleAdminGroupRevokeAccess", audit: true },
  admin_group_grant_quiz_access: { run: "handleAdminGroupGrantQuizAccess", audit: true },
  admin_group_revoke_quiz_access: { run: "handleAdminGroupRevokeQuizAccess", audit: true },

  // Lessons, videos, quizzes and files
  ping: { run: "handlePing" },
  upload_attachment: { run: "handleUploadAttachment" },
  delete_attachment: { run: "handleDeleteAttachment" },
  admin_set_attachments: { run: "handleAdminSetAttachments" },
  admin_list_lessons: { run: "handleAdminListLessons", limit: true },
  admin_set_lesson_lock: { run: "handleAdminSetLessonLock" },
  admin_set_video: { run: "handleAdminSetVideo", audit: true },
  admin_set_video_parts: { run: "handleAdminSetVideoParts", audit: true },
  admin_list_videos: { run: "handleAdminListVideos", limit: true },
  admin_set_quiz_lock: { run: "handleAdminSetQuizLock", audit: true },
  admin_set_quiz_content: { run: "handleAdminSetQuizContent" },
  admin_get_quiz_content: { run: "handleAdminGetQuizContent" },
  admin_set_lesson_tags: { run: "handleAdminSetLessonTags" },
  admin_list_lesson_tags: { run: "handleAdminListLessonTags", limit: true },
  admin_migrate_lesson_keys: { run: "p2_admin_migrate_lesson_keys" },

  // Results and grading
  admin_get_all: { run: "handleAdminGetAll", limit: true },
  admin_centre_exams: { run: "handleAdminCentreExams" },
  admin_centre_exam: { run: "handleAdminCentreExam" },
  admin_centre_record: { run: "handleAdminCentreRecord" },
  admin_remark_saved: { run: "handleAdminRemarkSaved" },
  admin_grading_queue: { run: "p2_admin_grading_queue", limit: true },
  admin_grade_written: { run: "p2_admin_grade_written" },
  admin_set_written_models: { run: "p2_admin_set_written_models" },
  admin_get_written_models: { run: "p2_admin_get_written_models" },
  p3_admin_diagnose_submissions: { run: "p3_admin_diagnose_submissions" },
  p3_admin_restore_submissions: { run: "p3_admin_restore_submissions" },
  p3_admin_backfill_submission: { run: "p3_admin_backfill_submission" },

  // Follow-up
  admin_followup_overview: { run: "p2_admin_followup_overview", limit: true },
  admin_followup_set_attendance: { run: "p2_admin_followup_set_attendance" },
  admin_followup_save_group: { run: "handleAdminFollowupSaveGroup" },
  admin_followup_save_templates: { run: "handleAdminFollowupSaveTemplates" },
  admin_student_summary: { run: "p2_admin_student_summary", limit: true },
  admin_monthly_review: { run: "p2_admin_monthly_review", limit: true },
  admin_set_requirement: { run: "p2_admin_set_requirement" },
  admin_log_parent_notification: { run: "p2_admin_log_parent_notification" },
  admin_list_parent_notifications: { run: "p2_admin_list_parent_notifications", limit: true },

  // Staff, teachers and students' records
  p4_session_scope: { run: "p4_session_scope" },
  p3_session_role: { run: "p3_action_session_role" },
  p3_admin_set_role: { run: "p3_admin_set_role" },
  p3_admin_list_staff: { run: "p3_admin_list_staff" },
  p3_admin_flag_status: { run: "p3_admin_flag_status" },
  admin_set_student_status: { run: "handleAdminSetStudentStatus", audit: true },
  p4_admin_set_teacher: { run: "p4_admin_set_teacher" },
  p4_admin_list_teachers: { run: "p4_admin_list_teachers" },
  p4_admin_set_group_owner: { run: "p4_admin_set_group_owner" },
  p4_admin_tg_unlink: { run: "p4_admin_tg_unlink" },
  p4_admin_list_edit_log: { run: "p4_admin_list_edit_log" },
  p4_teacher_update_student: { run: "p4_teacher_update_student" },
  p4_teacher_set_assistant: { run: "p4_teacher_set_assistant" },
  p4_teacher_list_assistants: { run: "p4_teacher_list_assistants" },
  p4_teacher_revoke_assistant: { run: "p4_teacher_revoke_assistant" },
  p4_tg_link_start: { run: "p4_tg_link_start" },
  p4_tg_status: { run: "p4_tg_status" },
  p4_tg_unlink: { run: "p4_tg_unlink" },
  p4_admin_teacher_stats: { run: "p4_admin_teacher_stats" }
};

/** The answer to one request whose sender has already passed p4_gate. */
function answerRequest_(payload) {
  var action = String(payload.action || "");
  if (/^admin_(fu2|req)_/.test(action) && typeof fu2_dispatch_ === "function") return fu2_dispatch_(payload);
  if (action.indexOf("att_") === 0) return att_dispatch_(payload);
  if (!Object.prototype.hasOwnProperty.call(ROUTES, action)) return { ok: false, error: "Unknown action: " + payload.action };

  var route = ROUTES[action], handler = p4_global_(route.run);
  if (typeof handler !== "function") return { ok: false, error: "Not implemented yet: " + action, not_implemented: true };
  var answer = handler(payload);
  if (route.audit) answer = auditAnswer_(action, payload, answer);
  if (route.limit) answer = p4_filter(answer, payload);
  if (route.role) answer = p3_withRole(answer, payload);
  return answer;
}

function handlePing(payload) {
  _requireAdmin(payload);
  return p4_pingDecorate({ ok: true, message: "pong" }, payload);
}

/** The quiz as the page may see it: without the answers when the server does the marking. */
function handleGetQuizForPage(payload) {
  return exam_forPage_(p2c_decorate_quiz(handleGetQuiz(payload), payload), payload);
}

/** Marks the answers on the server when that is switched on, then saves the result. */
function handleGradeAndUploadQuizResult(payload) {
  var exam = exam_checkSubmit_(payload);      // null: a quiz without a time limit
  var saved = handleUploadQuizResult(p2c_prepare_quiz_payload(exam ? exam.payload : payload));
  if (exam) exam_handedIn_(exam);
  return saved;
}
