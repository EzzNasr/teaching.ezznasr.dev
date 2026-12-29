"""
"Load for editing": read a lesson back from its pages and the server into the form.
"""

import copy
import json
import os
import re
from tkinter import messagebox

from modules import common, drive_bridge, background, grade_page, lesson_paths, question_data, video_slots


class QuizLoad:
    """Loading a lesson into QuizTab."""

    def _load_lesson_for_edit(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return
        lesson_slug = self.delete_lesson_var.get().strip()
        if not lesson_slug:
            messagebox.showinfo("No lesson selected", "Pick a lesson to load first.")
            return
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_dir = os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)

        quiz_path = os.path.join(lesson_dir, "quiz.html")
        if not os.path.isfile(quiz_path):
            messagebox.showerror("No quiz.html found",
                                  "{}/quiz.html doesn't exist \u2014 this lesson may have been created "
                                  "outside this tool, or its files were hand-edited.".format(lesson_slug))
            return

        with open(quiz_path, "r", encoding="utf-8") as f:
            quiz_content = f.read()
        json_match = re.search(r'<script type="application/json" id="quiz-data">\s*(.*?)\s*</script>',
                                quiz_content, re.DOTALL)
        if not json_match:
            messagebox.showerror("Couldn't read quiz data",
                                  "quiz.html doesn't have the expected embedded JSON block \u2014 it may use an "
                                  "older template or have been hand-edited.")
            return
        try:
            quiz_json = json.loads(json_match.group(1))
        except ValueError as e:
            messagebox.showerror("Couldn't parse quiz data", "quiz.html's embedded JSON is invalid:\n{}".format(e))
            return

        questions = quiz_json.get("questions", [])
        if not isinstance(questions, list):
            questions = []

        # -- video (lesson page) and solution video (quiz.html), preferring
        # the Drive-bridge Videos sheet over whatever's baked in the page --
        lesson_key = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        drive_cfg = common.get_drive_config(common.load_config())
        index_path = os.path.join(lesson_dir, "index.html")

        # Everything that asks the backend runs off the Tk thread (modules/background.py); only reads, so the
        # user may cancel it. The form is only touched afterwards, in _apply_loaded_lesson().
        def fetch(job):
            out = {"questions": questions, "models_error": None}
            # Once a lesson's quiz content has been synced (set_quiz_content, in
            # _generate() below), quiz.html itself may only carry meta (title/
            # subject/lesson) — the questions live server-side instead, same as
            # a synced video's URL isn't baked into the page either. Prefer that
            # stored copy here so re-opening a synced lesson for editing doesn't
            # show an empty question list; falls back to whatever's already in
            # the page (legacy pages, or no Drive bridge configured) otherwise.
            if drive_cfg["web_app_url"] and drive_cfg["admin_token"]:
                try:
                    synced_quiz = drive_bridge.get_quiz_content(
                        drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key)
                except drive_bridge.DriveBridgeError:
                    synced_quiz = None
                if synced_quiz and isinstance(synced_quiz.get("questions"), list):
                    out["questions"] = synced_quiz["questions"]
                    if any(isinstance(q, dict) and q.get("type") == "written" for q in out["questions"]):
                        try:   # model answers live in WrittenModels, not in the quiz content
                            question_data.merge_written_models(out["questions"], drive_bridge.get_written_models(
                                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key))
                        except drive_bridge.DriveBridgeError as e:
                            out["models_error"] = str(e)
            if job.cancelled:
                return out
            out["video_url"] = video_slots.get_lesson_video_url(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "lesson", index_path)
            out["quiz_solution_video_url"] = video_slots.get_lesson_video_url(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "quiz", quiz_path)
            return out

        def failed(e):
            self.status_var.set("Couldn't load {}.".format(lesson_slug))
            messagebox.showerror("Couldn't load the lesson", "{}: {}".format(e.__class__.__name__, e))

        background.run_in_background(
            self, fetch,
            lambda out: self._apply_loaded_lesson(out, quiz_json, subject_slug, group_relpath, lesson_slug,
                                                  lesson_dir, index_path),
            failed, name="Loading {} for editing".format(lesson_slug), disable=[self.load_btn], cancellable=True)

    def _apply_loaded_lesson(self, out, quiz_json, subject_slug, group_relpath, lesson_slug, lesson_dir, index_path):
        """Main thread: the second half of _load_lesson_for_edit, once the backend has answered."""
        questions = out["questions"]
        if out["models_error"] is not None:
            messagebox.showwarning("Model answers not loaded",
                                   "Couldn't read the written questions' model answers:\n{}".format(out["models_error"]))

        if self.questions or self.lesson_name_var.get().strip():
            if not messagebox.askyesno(
                    "Replace current form?",
                    "This replaces the lesson name, description, video, assignment prompt, and question "
                    "list currently in the form below with {}'s saved content.\n\n"
                    "Anything you've typed here that hasn't been generated yet will be lost. Continue?".format(
                        lesson_slug)):
                self.status_var.set("Load cancelled \u2014 the form was left as it was.")
                return

        # -- description, from index.html (best-effort; quiz.html alone
        # doesn't carry it) --------------------------------------------
        lesson_desc = ""
        if os.path.isfile(index_path):
            with open(index_path, "r", encoding="utf-8") as f:
                index_content = f.read()
            desc_match = re.search(r'<h1>.*?</h1>\s*<p class="lede">(.*?)</p>', index_content, re.DOTALL)
            if desc_match:
                lesson_desc = desc_match.group(1).strip()

        video_url = out["video_url"]
        quiz_solution_video_url = out["quiz_solution_video_url"]

        # -- assignment prompt + whether one exists, from assignment.html --
        # (submission mode itself is left alone here — see _generate(),
        # which preserves it automatically when this lesson is saved)
        include_assignment = False
        assign_prompt = "Paste your completed assignment below."
        assignment_path = os.path.join(lesson_dir, "assignment.html")
        if os.path.isfile(assignment_path):
            include_assignment = True
            with open(assignment_path, "r", encoding="utf-8") as f:
                assignment_content = f.read()
            prompt_match = re.search(r'<p class="lede">(.*?)</p>', assignment_content, re.DOTALL)
            if prompt_match:
                assign_prompt = prompt_match.group(1).strip()

        self._snapshot()
        self.lesson_name_var.set(quiz_json.get("title") or lesson_slug.replace("-", " ").title())
        self.lesson_desc_var.set(lesson_desc)
        self._set_section(grade_page.lesson_section(
            lesson_paths.group_index_path(self.site_root_var.get().strip(), subject_slug, group_relpath), lesson_slug))
        self.video_url_var.set(video_url)
        self.quiz_solution_video_var.set(quiz_solution_video_url)
        self.include_assignment_var.set(include_assignment)
        self.assign_prompt_var.set(assign_prompt)
        self.questions = copy.deepcopy(questions)
        self._refresh_listbox()

        self._editing = {
            "subject_slug": subject_slug,
            "group_relpath": group_relpath,
            "lesson_slug": lesson_slug,
        }
        self.status_var.set(
            "Loaded {} for editing ({} question(s)). Make your changes, then Generate lesson files to "
            "save them in place.".format(lesson_slug, len(self.questions)))
        self._clear_dirty()
