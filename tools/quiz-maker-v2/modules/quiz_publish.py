"""
Publishing from the Quiz page: "Generate lesson files" (checks, then the writing in the background, then the
messages), and a teacher's "Save quiz questions", which sends to the server and writes no page.
"""

import copy
import os
from tkinter import messagebox

from modules import common, drive_bridge, background, theme, lesson_paths, question_data


class QuizPublish:
    """Publishing actions of QuizTab."""

    def _generate(self):
        if self._teacher_refuses("Generating lesson pages"):
            return
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return

        lesson_name = self.lesson_name_var.get().strip()
        if not lesson_name:
            messagebox.showerror("Missing lesson name", "Enter a lesson name.")
            return

        if not self.questions:
            messagebox.showerror("No questions", "Add at least one question before generating.")
            return

        try:
            time_limit = self._time_limit()
        except ValueError as e:
            messagebox.showerror("Time limit", str(e))
            return

        subject_slug = self._subject_slug()
        subject_title = self.subject_var.get()
        group_relpath = self._group_relpath()
        lesson_slug = common.slugify(lesson_name)
        # A loaded lesson keeps its folder when its name changes: the owner's seeded lessons live
        # in neutral folders (chapter-1-lesson-2) under a topic name, and a new name must not fork a second lesson.
        if (self._editing and self._editing["subject_slug"] == self._subject_slug()
                and self._editing["group_relpath"] == self._group_relpath()):
            lesson_slug = self._editing["lesson_slug"]
        if not lesson_slug:
            messagebox.showerror("Invalid lesson name", "Lesson name must contain at least one letter or number.")
            return

        lesson_dir = os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)
        location_label = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        editing_same_lesson = (self._editing == {
            "subject_slug": subject_slug, "group_relpath": group_relpath, "lesson_slug": lesson_slug,
        })
        if os.path.exists(lesson_dir) and not editing_same_lesson:
            if not messagebox.askyesno("Folder exists",
                                        "{}  already exists. Overwrite its files?".format(location_label)):
                return

        # Everything the files are made from, read from the form NOW: the writing (and the backend calls in
        # between) runs in a worker thread, which must never touch a widget (modules/background.py).
        inp = {
            "site_root": site_root, "lesson_name": lesson_name, "subject_slug": subject_slug,
            "subject_title": subject_title, "group_relpath": group_relpath, "lesson_slug": lesson_slug,
            "lesson_dir": lesson_dir, "location_label": location_label,
            "include_assignment": self.include_assignment_var.get(),
            "questions": copy.deepcopy(self.questions),
            "time_limit_min": time_limit,
            "lesson_desc": self.lesson_desc_var.get().strip(),
            "section": self._section_id(),
            "assign_prompt": self.assign_prompt_var.get().strip(),
            "video_url": self.video_url_var.get(),
            "rev": self._dirty_rev,            # edits made while it generates stay "unsaved"
        }
        background.run_in_background(
            self, lambda job: self._write_lesson_files(inp),
            lambda res: self._on_generated(inp, res), lambda e: self._on_generate_failed(inp, e),
            name="Generating {}".format(location_label), disable=[self.generate_btn])

    def _on_generate_failed(self, inp, e):
        """Main thread: an unexpected error while writing (disk full, permission denied...)."""
        self.status_var.set("Generating {} failed: {}".format(inp["location_label"], e))
        messagebox.showerror("Generate lesson files failed",
                             "Something went wrong while writing {}:\n\n{}: {}\n\nSome of its files may "
                             "already have been written; fix the problem and click Generate again.".format(
                                 inp["lesson_dir"], e.__class__.__name__, e))

    def _on_generated(self, inp, res):
        """Main thread: show what the worker collected, then refresh the lesson lists."""
        subject_slug, group_relpath, lesson_slug = inp["subject_slug"], inp["group_relpath"], inp["lesson_slug"]
        lesson_dir, location_label = inp["lesson_dir"], inp["location_label"]
        index_path = res["index_path"]
        if res["sync_error"] is not None:
            messagebox.showerror(
                "Couldn't reach the Drive bridge",
                "The quiz's questions weren't sent to the server, so students see no questions yet "
                "(they are never put in the page, where anyone could read the answers). "
                "Click Generate lesson files again in a minute:\n{}".format(res["sync_error"]))
        if res["new_video_url"] and self.video_url_var.get() == inp["video_url"]:
            self.video_url_var.set(res["new_video_url"])

        if res["card_error"] is not None:
            self.status_var.set("Generated {}/ but couldn't update the listing page.".format(location_label))
            messagebox.showerror("Couldn't update the listing page",
                                  "Lesson files were generated at:\n{}\n\nBut inserting the card into\n{}\n"
                                  "failed:\n\n{}".format(lesson_dir, index_path, res["card_error"]))
            self._editing = {"subject_slug": subject_slug, "group_relpath": group_relpath, "lesson_slug": lesson_slug}
            self._clear_dirty(if_rev=inp["rev"])
            self._refresh_lessons()
            if self.on_lessons_changed:
                self.on_lessons_changed()
            return

        video_warning = res["video_warning"]
        status = "Generated {}/ ({} files) and updated {} ({} style)".format(
            location_label, 3 if res["include_assignment"] else 2, index_path, res["style_used"])
        self.status_var.set(status + (" \u2014 video not saved, see popup" if video_warning else ""))
        done_msg = ("Lesson files created at:\n{}\n\nListing page updated:\n{}\n\n"
                     "Tip: the Attachments and Assignment sections add files or change how students "
                     "submit for this lesson.".format(lesson_dir, index_path))
        if video_warning:
            messagebox.showwarning("Done, with a video issue", done_msg + "\n\n" + video_warning)
        else:
            theme.notify(self, "Done", done_msg)
        self._editing = {"subject_slug": subject_slug, "group_relpath": group_relpath, "lesson_slug": lesson_slug}
        self._clear_dirty(if_rev=inp["rev"])
        self._refresh_lessons()
        if lesson_slug in self.delete_lesson_combo["values"]:
            self.delete_lesson_var.set(lesson_slug)
        if self.on_lessons_changed:
            self.on_lessons_changed()

    def _save_questions(self):
        """Teacher mode: send the question list to the server (get_quiz serves it), write no page."""
        sel = self._selected_lesson()
        if not sel:
            return
        _site, subject_slug, group_relpath, lesson_slug, lesson_dir = sel
        if self._editing != {"subject_slug": subject_slug, "group_relpath": group_relpath, "lesson_slug": lesson_slug}:
            messagebox.showinfo("Load the lesson first", "Click \u201cLoad for editing\u201d on {} first, so its "
                                "saved questions are not replaced by mistake.".format(lesson_slug))
            return
        if not os.path.isfile(os.path.join(lesson_dir, "quiz.html")):
            messagebox.showerror("Not a lesson", "{} has no quiz page; the owner adds lessons.".format(lesson_slug))
            return
        drive_cfg = common.get_drive_config(common.load_config())
        if not (drive_cfg["web_app_url"] and drive_cfg["admin_token"]):
            messagebox.showerror("Drive bridge not set", "Set the Drive bridge URL and your token in Settings first.")
            return
        lesson_key = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        public, models = question_data.split_written_models(copy.deepcopy(self.questions))
        quiz_json = {"title": self.lesson_name_var.get().strip() or lesson_slug, "subject": subject_slug,
                     "lesson": lesson_slug, "questions": public}
        try:
            if self._time_limit() is not None:
                quiz_json["time_limit_min"] = self._time_limit()
        except ValueError as e:
            messagebox.showerror("Time limit", str(e))
            return
        rev = self._dirty_rev

        def task(job):
            drive_bridge.set_quiz_content(drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, quiz_json)
            if models:
                drive_bridge.set_written_models(drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, models)
            return len(public)

        def done(n):
            self._clear_dirty(if_rev=rev)
            self.status_var.set("Saved {} quiz question(s) for {}".format(n, lesson_key))
            theme.notify(self, "Done", "Saved {} quiz question(s). Students see them on the quiz page now.".format(n))

        def failed(e):
            self.status_var.set("Quiz questions not saved.")
            messagebox.showerror("Quiz questions not saved", "{}: {}".format(e.__class__.__name__, e))

        background.run_in_background(self, task, done, failed, name="Saving quiz questions for " + lesson_key,
                                     disable=[self.save_questions_btn])
