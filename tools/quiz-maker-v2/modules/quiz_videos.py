"""
The video buttons of the Lesson and Quiz pages: the lesson video, its parts, and the quiz page's solution video.
"""

import os
from tkinter import messagebox

from modules import common, drive_bridge, background, theme, video_parts, lesson_paths, video_slots


class QuizVideos:
    """Video actions of QuizTab."""

    def _update_quiz_solution_video(self):
        """Embed (or clear) a video directly on this lesson's quiz.html
        page — independent of the lesson's intro video and independent
        of regenerating the questions. Targets whichever lesson is
        selected in the 'Open an existing lesson' combo."""
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return
        lesson_slug = self.delete_lesson_var.get().strip()
        if not lesson_slug:
            messagebox.showinfo("No lesson selected", "Pick a lesson in \u201cExisting lessons\u201d below first.")
            return
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_dir = os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)
        quiz_path = os.path.join(lesson_dir, "quiz.html")
        lesson_key = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        drive_cfg = common.get_drive_config(common.load_config())
        video_url = self.quiz_solution_video_var.get()

        # The backend call (and the page write after it) runs off the Tk thread; see modules/background.py.
        def task(job):
            return video_slots.set_lesson_video(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "quiz",
                video_url, lesson_slug.replace("-", " ").title(), quiz_path)

        def failed(e):
            self.status_var.set("Solution video not updated.")
            if isinstance(e, FileNotFoundError):
                messagebox.showerror("No quiz page found",
                                      "{}/quiz.html doesn't exist yet \u2014 generate this lesson first.".format(lesson_slug))
            elif isinstance(e, ValueError):
                messagebox.showerror("Couldn't find the video area",
                                      "This lesson's quiz.html doesn't have the expected media-slot section \u2014 "
                                      "it may have been hand-edited or use an older template.")
            elif isinstance(e, drive_bridge.DriveBridgeError):
                messagebox.showerror("Couldn't reach the Drive bridge", str(e))
            else:
                messagebox.showerror("Solution video not updated", "{}: {}".format(e.__class__.__name__, e))

        def done(result):
            embed_url, used_backend = result
            if embed_url != self.quiz_solution_video_var.get().strip():
                self.quiz_solution_video_var.set(embed_url)
            self.status_var.set("Updated solution video for {}/{} quiz page".format(subject_slug, lesson_slug))
            if not embed_url:
                theme.notify(self, "Done", "Quiz solution video cleared.")
            elif used_backend:
                theme.notify(self, "Done", "Quiz solution video updated (starts locked if new \u2014 unlock it from "
                                             "the dashboard once you're ready).")
            else:
                theme.notify(self, "Done", "Quiz solution video updated.\n\nNote: the Drive bridge Web App URL/admin "
                                             "token aren't set (Settings → Drive bridge), so this video was baked in as a "
                                             "plain, unprotected embed \u2014 configure the Drive bridge to make it "
                                             "lockable.")

        background.run_in_background(self, task, done, failed, name="Updating the quiz solution video",
                                     disable=[self.solution_update_btn])

    def _update_lesson_video(self):
        """Set (or clear) the video on the lesson's main page without regenerating anything. For a teacher it only
        goes to the backend (video_slots.set_lesson_video); the owner's page gets the usual placeholder."""
        sel = self._selected_lesson()
        if not sel:
            return
        _site, subject_slug, group_relpath, lesson_slug, lesson_dir = sel
        index_path = os.path.join(lesson_dir, "index.html")
        lesson_key = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        drive_cfg = common.get_drive_config(common.load_config())
        video_url = self.video_url_var.get()
        title = self.lesson_name_var.get().strip() or lesson_slug.replace("-", " ").title()

        def failed(e):
            self.status_var.set("Lesson video not updated.")
            if isinstance(e, FileNotFoundError):
                messagebox.showerror("No lesson page found", "{}/index.html doesn't exist.".format(lesson_slug))
            elif isinstance(e, drive_bridge.DriveBridgeError):
                messagebox.showerror("Couldn't reach the Drive bridge", str(e))
            else:
                messagebox.showerror("Lesson video not updated", "{}: {}".format(e.__class__.__name__, e))

        def done(result):
            embed_url, used_backend = result
            if embed_url != self.video_url_var.get().strip():
                self.video_url_var.set(embed_url)
            self.status_var.set("Updated the lesson video for {}".format(lesson_key))
            if not embed_url:
                theme.notify(self, "Done", "Lesson video cleared.")
            elif used_backend:
                theme.notify(self, "Done", "Lesson video saved (starts locked if new \u2014 unlock it from the dashboard when "
                                           "ready).")
            else:
                theme.notify(self, "Done", "Lesson video updated.\n\nNote: the Drive bridge Web App URL/admin token aren't set "
                                           "(Settings \u2192 Drive bridge), so anyone can watch this video: it can't be locked.")

        background.run_in_background(
            self, lambda job: video_slots.set_lesson_video(drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key,
                                                      "lesson", video_url, title, index_path),
            done, failed, name="Updating the lesson video", disable=[self.video_update_btn])

    def _edit_video_parts(self):
        """Split the lesson's video into several parts (modules/video_parts.py)."""
        sel = self._selected_lesson()
        if not sel:
            return
        _site, subject_slug, group_relpath, lesson_slug, lesson_dir = sel
        title = lesson_slug.replace("-", " ").title()
        # The URL box shows part 1, but only if the form holds this lesson (it may hold another one being written).
        ours = self._editing == {"subject_slug": subject_slug, "group_relpath": group_relpath, "lesson_slug": lesson_slug}
        video_parts.open_parts(self, lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug), title,
                               os.path.join(lesson_dir, "index.html"),
                               lambda saved: ours and self.video_url_var.set(saved["parts"][0]["embed_url"]))
