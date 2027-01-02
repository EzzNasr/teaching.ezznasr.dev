"""
quiz_tab.py - the Lesson and Quiz pages: open or start a lesson, write its questions, and generate index.html,
quiz.html and (if wanted) assignment.html, plus the lesson's card on the grade or subject page.
"""

import json
import os
import re
from tkinter import ttk

from modules import common, drive_bridge, background, lesson_paths, listing_pages, question_data, site_assets, video_slots, widgets
from modules.page_patterns import SUBMIT_MODE_RE, ASSIGN_QUESTIONS_RE
from modules.lesson_picker import LessonPicker
from modules.question_actions import QuestionActions
from modules.quiz_form import QuizForm
from modules.quiz_lessons import QuizLessons
from modules.quiz_videos import QuizVideos
from modules.quiz_load import QuizLoad
from modules.quiz_publish import QuizPublish
from modules.quiz_drafts import QuizDrafts


class QuizTab(QuizForm, QuizLessons, QuizVideos, QuizLoad, QuizDrafts, QuizPublish, QuestionActions, LessonPicker,
              ttk.Frame):
    """The Lesson and Quiz pages. Each parent class holds one subject; this file has the set-up, the hooks the
    shared question list needs, and the writing of a lesson's files."""

    # the question list, for QuestionActions
    LIST, SHOW_MARKS = "questions", True
    UNDONE, REDONE = "Undid last question-list change.", "Redid question-list change."

    def __init__(self, parent, site_root_var, status_var, on_lessons_changed=None):
        super().__init__(parent)
        self.site_root_var = site_root_var
        self.status_var = status_var
        self.on_lessons_changed = on_lessons_changed
        self.questions = []
        self._undo_stack = []
        self._redo_stack = []
        self._group_map = {}
        # Set by _load_lesson_for_edit() — {"subject_slug", "group_relpath",
        # "lesson_slug"} of the lesson currently loaded into the form, so
        # _generate() can tell "save this edit in place" apart from
        # "this happens to reuse an existing folder name". Cleared by
        # _new_lesson() or whenever the form no longer matches it.
        self._editing = None
        self._loaded_time_limit = 0           # the exam time of the loaded lesson, so an emptied box removes it
        widgets.enable_clipboard_shortcuts(self)
        self._build_form()
        self._bind_undo_redo()
        # "Unsaved changes": any edit to the form or the question list since the last load / generate / clear
        self.dirty = False
        self._dirty_rev = 0
        self.on_dirty_changed = None          # app_main shows the marker in the header
        for var in (self.section_var, self.lesson_name_var, self.lesson_desc_var, self.time_limit_var, self.video_url_var, self.include_assignment_var,
                    self.assign_prompt_var):
            var.trace_add("write", lambda *_a: self._mark_dirty())

    def _refresh_listbox(self, select=None):
        self.qpanel.refresh(select=select)
        if hasattr(self, "_mark_dirty"):
            self._mark_dirty()

    _show_questions = _refresh_listbox

    def _set_questions(self, items):
        self.questions = items

    @staticmethod
    def _editable(q):
        """Old quizzes (generated before graded question types existed)
        store {q, options, correct: int, explain, chapter} with no "type"
        key. Editing one needs it converted to the unified mcq shape the
        shared MCQItemDialog understands — saving it back then upgrades
        that question to the new shape permanently, in place, one at a
        time as each is touched."""
        if "type" in q:
            return q
        return {
            "type": "mcq",
            "prompt": q.get("q", ""),
            "options": q.get("options", ["", ""]),
            "correct": [q.get("correct", 0)],
            "explain": q.get("explain", ""),
            "chapter": q.get("chapter", 1),
        }

    # -- undo / redo for the question list --------------------------------
    # Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo/redo add/edit/remove/bulk-paste
    # changes to the question list. The Text boxes inside the Question and
    # Bulk-paste dialogs have their own native undo (undo=True) — this only
    # takes over when the focus isn't in a Text/Entry field, so the two
    # never fight over the same keystroke.

    def _bind_undo_redo(self):
        top = self.winfo_toplevel()
        top.bind_all("<Control-z>", self._handle_undo)
        top.bind_all("<Control-y>", self._handle_redo)
        top.bind_all("<Control-Shift-Z>", self._handle_redo)
        top.bind_all("<Control-Shift-z>", self._handle_redo)

    @staticmethod
    def _write_lesson_files(inp):
        """Write the lesson's files and call the server. Runs in a worker thread, so it shows no dialogs: what to
        tell the user is collected in `res` and shown by _on_generated."""
        site_root, lesson_name = inp["site_root"], inp["lesson_name"]
        subject_slug, subject_title = inp["subject_slug"], inp["subject_title"]
        group_relpath, lesson_slug = inp["group_relpath"], inp["lesson_slug"]
        lesson_dir, location_label = inp["lesson_dir"], inp["location_label"]
        questions = inp["questions"]
        res = {"sync_error": None, "new_video_url": None, "video_warning": None, "card_error": None,
               "include_assignment": inp["include_assignment"]}
        os.makedirs(lesson_dir, exist_ok=True)
        site_assets.write_lesson_stylesheets(lesson_dir)

        include_assignment = inp["include_assignment"]

        # Determined once, used both when (re)writing assignment.html below
        # and for the lesson-card link's description text further down.
        submit_mode = common.DEFAULT_SUBMIT_MODE
        # Preserve any graded questions already embedded on assignment.html
        # (set via the Assignment Maker tab) across regeneration here —
        # this tab has no knowledge of graded items, so without this the
        # {{ASSIGN_QUESTIONS_JSON}} placeholder would get written out
        # unreplaced, silently wiping the assignment's questions.
        existing_assign_questions_json = json.dumps({"items": []})
        if include_assignment:
            assignment_path = os.path.join(lesson_dir, "assignment.html")
            if os.path.isfile(assignment_path):
                with open(assignment_path, "r", encoding="utf-8") as f:
                    existing_assignment = f.read()
                mode_match = SUBMIT_MODE_RE.search(existing_assignment)
                if mode_match:
                    submit_mode = mode_match.group(1)
                q_match = ASSIGN_QUESTIONS_RE.search(existing_assignment)
                if q_match:
                    existing_assign_questions_json = q_match.group(1)

        # ---- quiz.html ----
        # Written questions: the model answer goes to the WrittenModels tab, never into the
        # quiz JSON (get_quiz serves that to every student) or the page.
        public_questions, written_models = question_data.split_written_models(questions)
        quiz_json = {
            "title": lesson_name,
            "subject": subject_slug,
            "lesson": lesson_slug,
            "questions": public_questions,
        }
        if inp.get("time_limit_min") is not None:      # a timed exam; left out, the server keeps the limit it has
            quiz_json["time_limit_min"] = inp["time_limit_min"]
        track_class = site_assets.track_class_for_group(subject_slug, group_relpath)
        drive_cfg = common.get_drive_config(common.load_config())

        # The solution-video lookups below (quiz, assignment) only READ the Videos sheet, so they start now and
        # run while the quiz content is sent, instead of one Apps Script round-trip after another. They read the
        # pages as they are before this generate writes them.
        quiz_path = os.path.join(lesson_dir, "quiz.html")
        bridge_on = bool(drive_cfg["web_app_url"] and drive_cfg["admin_token"])
        quiz_video_wait = background.call_soon(
            video_slots.video_block_for_regen, drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label,
            "quiz", quiz_path, lesson_name, parallel=bridge_on)
        assign_video_wait = None
        if include_assignment:
            assign_video_wait = background.call_soon(
                video_slots.video_block_for_regen, drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label,
                "assignment", assignment_path, lesson_name, parallel=bridge_on)

        # The questions (and their correct answers) now live behind the same
        # lock the "Quiz gate" lock/unlock control sets — get_quiz only hands
        # them to a viewer the server has actually cleared, the same way a
        # video's URL only ever reaches someone allowed to watch it. Baking
        # them into the static page too (the old behavior) meant a "locked"
        # quiz still put its full answer key in the page's own source for
        # anyone to read regardless of what the on-screen lock said. If no
        # Drive bridge is configured there's nowhere else for them to live,
        # so they're kept in the page as a fallback — same as
        # quiz_video_block below falling back to a plain iframe with no
        # bridge configured.
        content_synced = False
        if drive_cfg["web_app_url"] and drive_cfg["admin_token"]:
            try:
                drive_bridge.set_quiz_content(
                    drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label, quiz_json)
                content_synced = True
                if written_models:
                    drive_bridge.set_written_models(
                        drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label, written_models)
            except drive_bridge.DriveBridgeError as e:
                res["sync_error"] = str(e)      # shown by _on_generated, before the "Done" message

        quiz_meta = {"title": lesson_name, "subject": subject_slug, "lesson": lesson_slug}
        if not content_synced and not (drive_cfg["web_app_url"] and drive_cfg["admin_token"]):
            # Only with no Drive bridge at all do the questions go in the page. With a bridge, a failed sync
            # never puts the answers in the HTML: the page waits for the server, and Generate again sends them.
            quiz_meta["questions"] = public_questions

        # Preserve a solution video already set on this quiz page (via the
        # standalone "Solution video" control below) across regeneration —
        # regenerating the questions shouldn't wipe it out. If it's backend-
        # managed (Videos sheet), always write the placeholder here — video.js
        # renders the real thing client-side, so baking it back in on every
        # regen would defeat any lock on it. Otherwise preserve whatever's
        # already baked into the page (legacy, not-yet-migrated video, or none).
        quiz_video_block = quiz_video_wait()     # started above, next to drive_cfg

        quiz_html = common.load_template("quiz.html")
        quiz_html = (quiz_html
                     .replace("{{SUBJECT_SLUG}}", subject_slug)
                     .replace("{{LESSON_SLUG}}", lesson_slug)
                     .replace("{{LESSON_TITLE}}", lesson_name)
                     .replace("{{QUESTION_COUNT}}", str(len(questions)))
                     .replace("{{QUIZ_JSON}}", json.dumps(quiz_meta, indent=2))
                     .replace("{{VIDEO_BLOCK}}", quiz_video_block)
                     .replace("{{TRACK_CLASS}}", track_class)
                     .replace("{{LESSON_URL_PATH}}", location_label))
        if not questions:   # only the owner's seeded lessons (seed_lessons.py) start empty; the teacher adds them later
            quiz_html = quiz_html.replace("0 questions. Instant feedback.", "Instant feedback.")
        with open(quiz_path, "w", encoding="utf-8") as f:
            f.write(quiz_html)

        # ---- assignment.html — preserve an already-configured submission
        #      mode (set via the Assignment Maker tab) instead of resetting
        #      it back to plain text every time the quiz is regenerated.
        #      Brand-new lessons default to graded questions (submit_mode
        #      computed above, next to include_assignment).
        if include_assignment:
            # Preserve a solution video already set on this assignment page
            # (via the Assignment Maker tab's "Solution video" control)
            # across regeneration, same as submit_mode above — and same
            # backend-managed-vs-legacy handling as quiz_video_block above.
            assign_video_block = assign_video_wait()     # started above, next to drive_cfg

            assignment_html = common.load_template("assignment.html")
            assignment_html = (assignment_html
                                .replace("{{SUBJECT_SLUG}}", subject_slug)
                                .replace("{{LESSON_SLUG}}", lesson_slug)
                                .replace("{{LESSON_TITLE}}", lesson_name)
                                .replace("{{SUBMIT_MODE}}", submit_mode)
                                .replace("{{ASSIGN_PROMPT}}", inp["assign_prompt"] or
                                         "Paste your completed assignment below.")
                                .replace("{{VIDEO_BLOCK}}", assign_video_block)
                                .replace("{{TRACK_CLASS}}", track_class)
                     .replace("{{LESSON_URL_PATH}}", location_label)
                     .replace("{{ASSIGN_QUESTIONS_JSON}}", existing_assign_questions_json))
            with open(assignment_path, "w", encoding="utf-8") as f:
                f.write(assignment_html)

        # ---- lesson index.html ----
        # The video field is written from scratch here every time (not
        # preserved from the file, unlike the quiz/assignment solution
        # videos above), so the template always gets the placeholder;
        # the actual video (if any) is applied via set_lesson_video just
        # below, once the file exists on disk for it to update.
        video_block = video_slots.VIDEO_PLACEHOLDER

        if include_assignment:
            mode_desc = {"text": "Paste your work as text", "url": "Submit a link",
                         "file": "Upload a file", "both": "Submit a link or file",
                         "graded": "Answer the questions"}.get(
                submit_mode, "Paste your work as text")
            assign_link_block = (
                '      <a class="lesson-link frame" href="/{}/assignment.html">\n'
                '        <div class="ll-title">Assignment</div>\n'
                '        <div class="ll-desc">{}</div>\n'
                '        <span class="ll-go">Submit</span>\n'
                '      </a>'
            ).format(location_label, mode_desc)
        else:
            assign_link_block = ""

        lesson_index_html = common.load_template("lesson_index.html")
        lesson_index_html = (lesson_index_html
                              .replace("{{SUBJECT_SLUG}}", subject_slug)
                              .replace("{{SUBJECT_TITLE}}", subject_title)
                              .replace("{{LESSON_SLUG}}", lesson_slug)
                              .replace("{{LESSON_TITLE}}", lesson_name)
                              .replace("{{LESSON_DESC}}", inp["lesson_desc"])
                              .replace("{{VIDEO_BLOCK}}", video_block)
                              .replace("{{QUESTION_COUNT}}", str(len(questions)))
                              .replace("{{ASSIGNMENT_LINK_BLOCK}}", assign_link_block)
                              .replace("{{TRACK_CLASS}}", track_class)
                     .replace("{{LESSON_URL_PATH}}", location_label))
        if not questions:
            lesson_index_html = lesson_index_html.replace("0 questions &middot; instant feedback", "Instant feedback")
        if not inp.get("include_quiz", True):
            # A seeded lesson with no quiz (seed_lessons.py "quiz": false): no Quiz link. quiz.html is still written,
            # because a lesson folder is recognised by it (list_existing_lessons, the teacher publish check).
            lesson_index_html = re.sub(r'\n\s*<a class="lesson-link frame" href="/' + re.escape(location_label) +
                                       r'/quiz\.html">.*?</a>', "", lesson_index_html, count=1, flags=re.DOTALL)
        lesson_index_path = os.path.join(lesson_dir, "index.html")
        with open(lesson_index_path, "w", encoding="utf-8") as f:
            f.write(lesson_index_html)

        # Now that index.html exists on disk (with the placeholder just
        # written above), apply the lesson's own video field — it's set
        # directly by the user every time (not preserved from the file),
        # so it always goes through the Drive bridge when one is configured.
        video_warning = None
        try:
            video_url, video_used_backend = video_slots.set_lesson_video(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label, "lesson",
                inp["video_url"], lesson_name, lesson_index_path)
        except drive_bridge.DriveBridgeError as e:
            video_url, video_used_backend = inp["video_url"].strip(), False
            video_warning = ("The lesson's video couldn't be saved: {}\n\nEverything else was generated "
                              "normally \u2014 fix the Drive bridge connection and click Generate again, or "
                              "paste the video URL again once it's reachable.".format(e))
        else:
            if video_url and video_url != inp["video_url"].strip():
                res["new_video_url"] = video_url     # put back into the form by _on_generated
            if video_url and not video_used_backend:
                video_warning = ("Drive bridge Web App URL/admin token aren't set (Settings → Drive bridge), so the "
                                  "lesson video was baked in as a plain, unprotected embed \u2014 configure the "
                                  "Drive bridge to make it lockable.")

        # ---- attachments.json (empty manifest; Attachment Maker tab fills it in) ----
        attachments_path = os.path.join(lesson_dir, "attachments.json")
        if not os.path.exists(attachments_path):
            with open(attachments_path, "w", encoding="utf-8") as f:
                json.dump([], f)

        res["video_warning"] = video_warning

        # ---- group/subject index.html: create or update the lesson's card ----
        index_path = lesson_paths.group_index_path(site_root, subject_slug, group_relpath)
        res["index_path"] = index_path
        try:
            style_used = listing_pages.upsert_lesson_card(
                site_root, subject_slug, group_relpath, lesson_slug,
                lesson_name, inp["lesson_desc"], len(questions), inp.get("section"))
        except ValueError as e:
            res["card_error"] = str(e)
            return res
        res["style_used"] = style_used

        common.run_seo_build(site_root)  # titles / meta / sitemap for the new lesson
        return res
