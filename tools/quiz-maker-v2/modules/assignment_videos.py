"""
The video buttons of the Assignment page: the lesson video, its parts, and the assignment page's solution video.
"""

import os
import re
from tkinter import messagebox

from modules import common, drive_bridge, background, theme, video_parts, lesson_paths, video_slots


class AssignmentVideos:
    """Video actions of AssignmentTab."""

    def _lesson_key(self):
        return lesson_paths.lesson_url_path(self._subject_slug(), self._group_relpath(), self.lesson_var.get().strip())

    def _edit_video_parts(self):
        """Split the lesson's video into several parts (modules/video_parts.py)."""
        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first.")
            return
        video_parts.open_parts(self, self._lesson_key(), self._lesson_title(lesson_dir),
                               os.path.join(lesson_dir, "index.html"),
                               lambda saved: self.video_url_var.set(saved["parts"][0]["embed_url"]))

    def _update_video(self):
        """Update the video on this lesson's main page (index.html)."""
        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first (generate it in the "
                                                         "Quiz & lesson section if it doesn't exist yet).")
            return

        index_path = os.path.join(lesson_dir, "index.html")
        lesson_title = self._lesson_title(lesson_dir)
        raw_url = self.video_url_var.get().strip()
        drive_cfg = common.get_drive_config(common.load_config())
        lesson_key = self._lesson_key()
        done_status = "Updated video for {}/{}".format(self._subject_slug(), self.lesson_var.get())

        def failed(e):
            self.status_var.set("Video not updated.")
            if isinstance(e, FileNotFoundError):
                messagebox.showerror("No lesson page found", "This lesson has no index.html to update.")
            elif isinstance(e, ValueError):
                messagebox.showerror("Couldn't find the video area",
                                      "This lesson's index.html doesn't have the expected media-slot section — "
                                      "it may have been hand-edited or use an older template.")
            elif isinstance(e, drive_bridge.DriveBridgeError):
                messagebox.showerror("Couldn't reach the Drive bridge", str(e))
            else:
                messagebox.showerror("Video not updated", "{}: {}".format(e.__class__.__name__, e))

        def done(result):
            embed_url, used_backend = result
            if embed_url and embed_url != raw_url:
                self.video_url_var.set(embed_url)

            self.status_var.set(done_status)
            if not embed_url:
                theme.notify(self, "Done", "Video removed — back to a placeholder box.")
            elif used_backend:
                theme.notify(self, "Done", "Video embed updated (starts locked if new — unlock it from the "
                                             "dashboard once you're ready).")
            else:
                theme.notify(self, "Done", "Video embed updated.\n\nNote: the Drive bridge Web App URL/admin token "
                                             "aren't set (Settings → Drive bridge), so this video was baked in as a plain, "
                                             "unprotected embed — configure the Drive bridge to make it lockable.")

        background.run_in_background(
            self, lambda job: video_slots.set_lesson_video(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "lesson",
                raw_url, lesson_title, index_path),
            done, failed, name="Updating the lesson video", disable=[self.video_btn])

    def _update_solution_video(self):
        """Update the solution/walkthrough video embedded directly on
        this lesson's assignment.html page — independent of the lesson
        page's own video above."""
        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first (generate it in the "
                                                         "Quiz & lesson section if it doesn't exist yet).")
            return

        assignment_path = os.path.join(lesson_dir, "assignment.html")
        lesson_title = self._lesson_title(lesson_dir)
        raw_url = self.solution_video_url_var.get().strip()
        drive_cfg = common.get_drive_config(common.load_config())
        lesson_key = self._lesson_key()
        done_status = "Updated solution video for {}/{} assignment page".format(
            self._subject_slug(), self.lesson_var.get())

        def failed(e):
            self.status_var.set("Solution video not updated.")
            if isinstance(e, FileNotFoundError):
                messagebox.showerror("No assignment page found",
                                      "This lesson has no assignment.html yet — click \u201cUpdate assignment page\u201d "
                                      "below at least once first (with a submission type chosen) to create it.")
            elif isinstance(e, ValueError):
                messagebox.showerror("Couldn't find the video area",
                                      "This lesson's assignment.html doesn't have the expected media-slot section — "
                                      "it may have been hand-edited or use an older template.")
            elif isinstance(e, drive_bridge.DriveBridgeError):
                messagebox.showerror("Couldn't reach the Drive bridge", str(e))
            else:
                messagebox.showerror("Solution video not updated", "{}: {}".format(e.__class__.__name__, e))

        def done(result):
            embed_url, used_backend = result
            if embed_url and embed_url != raw_url:
                self.solution_video_url_var.set(embed_url)

            self.status_var.set(done_status)
            if not embed_url:
                theme.notify(self, "Done", "Video removed — back to a placeholder box.")
            elif used_backend:
                theme.notify(self, "Done", "Assignment solution video updated (starts locked if new — unlock it "
                                             "from the dashboard once you're ready).")
            else:
                theme.notify(self, "Done", "Assignment solution video updated.\n\nNote: the Drive bridge Web App "
                                             "URL/admin token aren't set (Settings → Drive bridge), so this video was "
                                             "baked in as a plain, unprotected embed — configure the Drive bridge "
                                             "to make it lockable.")

        background.run_in_background(
            self, lambda job: video_slots.set_lesson_video(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "assignment",
                raw_url, lesson_title, assignment_path),
            done, failed, name="Updating the assignment solution video", disable=[self.solution_btn])

    def _lesson_title(self, lesson_dir):
        index_path = os.path.join(lesson_dir, "index.html")
        if os.path.exists(index_path):
            with open(index_path, "r", encoding="utf-8") as f:
                content = f.read()
            m = re.search(r"<h1>(.*?)</h1>", content, re.DOTALL)
            if m:
                # strip any inner tags like <strong>
                return re.sub(r"<[^>]+>", "", m.group(1)).strip()
        return self.lesson_var.get().replace("-", " ").title()
