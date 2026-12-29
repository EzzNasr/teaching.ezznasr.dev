"""
"Update assignment page": write assignment.html, send written questions' model answers, link it from the lesson.
"""

import json
import os
import re
from tkinter import messagebox

from modules import common, drive_bridge, background, theme, lesson_paths, question_data, site_assets, video_slots


class AssignmentPublish:
    """Publishing actions of AssignmentTab."""

    # -- update -------------------------------------------------------------

    def _update(self):
        if self.teacher_locked:
            messagebox.showinfo("Made by the owner", "The assignment page is made by the owner. In teacher mode you "
                                "set its videos.")
            return
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return

        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first (generate it in the "
                                                         "Quiz & lesson section if it doesn't exist yet).")
            return

        drive_cfg = common.get_drive_config(common.load_config())
        mode_slug = self._mode_slug()
        if mode_slug != "text":
            if not drive_cfg["web_app_url"]:
                if not messagebox.askyesno(
                        "Drive bridge not configured",
                        "This submission type needs the Drive bridge Web App URL (set it in Settings → Drive bridge)"
                        " or student links/files won't be able to reach your Drive.\n\n"
                        "Continue anyway and set it up later?"):
                    return

        prompt = self.prompt_text.get("1.0", "end").strip()
        if not prompt:
            messagebox.showerror("Missing description", "Enter an assignment description.")
            return

        graded_items_out = []
        written_models = []
        if mode_slug == "graded":
            if not self.graded_items:
                messagebox.showerror(
                    "No graded questions",
                    "Submission type is \u201cGraded questions\u201d, but no questions have been added yet. "
                    "Use the + Multiple choice / + True/False / + Matching / + Written / + Bulk paste buttons below "
                    "to add some first.")
                return
            # Written questions keep their own id (= qid): photos, the model answer and the marks are
            # all matched by it. Model answers go to the server, never into the page.
            graded_public, written_models = question_data.split_written_models(self.graded_items)
            graded_items_out = [dict(item, id=(item.get("qid") if item.get("type") == "written" else "g" + str(i + 1)))
                                for i, item in enumerate(graded_public)]

        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_slug = self.lesson_var.get().strip()
        lesson_title = self._lesson_title(lesson_dir)
        location_label = lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug)
        track_class = site_assets.track_class_for_group(subject_slug, group_relpath)

        mode_label = self.mode_label_var.get()

        # The backend calls, the page writes and the SEO build run off the Tk thread (modules/background.py).
        def write(job):
            res = {"models_error": None, "models_unconfigured": False}
            # Preserve a solution video already set on this assignment page
            # (via the "Solution video" control above) across updates — editing
            # the prompt/mode/questions shouldn't wipe it out. If it's backend-
            # managed (Videos sheet), always write the placeholder — video.js
            # renders the real thing client-side, so baking it back into raw
            # HTML here would defeat any lock on it. Otherwise preserve
            # whatever's already baked into the page (legacy/unmigrated, or none).
            assignment_path = os.path.join(lesson_dir, "assignment.html")
            video_block = video_slots.video_block_for_regen(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label, "assignment",
                assignment_path, lesson_title)

            assignment_html = common.load_template("assignment.html")
            assignment_html = (assignment_html
                                .replace("{{SUBJECT_SLUG}}", subject_slug)
                                .replace("{{LESSON_SLUG}}", lesson_slug)
                                .replace("{{LESSON_TITLE}}", lesson_title)
                                .replace("{{SUBMIT_MODE}}", mode_slug)
                                .replace("{{ASSIGN_PROMPT}}", prompt)
                                .replace("{{VIDEO_BLOCK}}", video_block)
                                .replace("{{TRACK_CLASS}}", track_class)
                                .replace("{{LESSON_URL_PATH}}", location_label)
                                .replace("{{ASSIGN_QUESTIONS_JSON}}", json.dumps({"items": graded_items_out})))
            with open(assignment_path, "w", encoding="utf-8") as f:
                f.write(assignment_html)

            if written_models:
                if drive_cfg["web_app_url"] and drive_cfg["admin_token"]:
                    try:
                        drive_bridge.set_written_models(drive_cfg["web_app_url"], drive_cfg["admin_token"], location_label, written_models)
                    except drive_bridge.DriveBridgeError as e:
                        res["models_error"] = str(e)
                else:
                    res["models_unconfigured"] = True

            # Make sure the lesson's index.html actually links to the assignment
            # page (in case this lesson was generated with "include assignment"
            # unchecked, or this is the first time an assignment is being added).
            self._ensure_assignment_link(lesson_dir, location_label)
            common.run_seo_build(site_root)  # keeps robots/meta on the assignment page consistent
            return res

        def done(res):
            if res["models_error"] is not None:
                messagebox.showerror(
                    "Model answers not saved",
                    "assignment.html was written, but the written questions' model answers could not be "
                    "sent to the server, so the grading page won't show them. Click Update again once the "
                    "Drive bridge works:\n{}".format(res["models_error"]))
            elif res["models_unconfigured"]:
                messagebox.showwarning("Model answers not saved",
                                       "The Drive bridge isn't configured, so the written questions' model answers "
                                       "were not saved anywhere. Set it up and click Update again.")
            self.status_var.set("Updated assignment.html for {}/{} (mode: {})".format(
                location_label, lesson_slug, mode_slug))
            theme.notify(self, "Done", "assignment.html updated for {}/{}.\n\nSubmission mode: {}".format(
                subject_slug, lesson_slug, mode_label))

        def failed(e):
            self.status_var.set("Updating assignment.html for {} failed: {}".format(location_label, e))
            messagebox.showerror("Update assignment page failed",
                                 "Something went wrong while updating {}:\n\n{}: {}".format(
                                     location_label, e.__class__.__name__, e))

        background.run_in_background(self, write, done, failed,
                                     name="Updating the assignment page for " + location_label,
                                     disable=[self.update_btn])

    def _ensure_assignment_link(self, lesson_dir, location_label):
        index_path = os.path.join(lesson_dir, "index.html")
        if not os.path.exists(index_path):
            return
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if re.search(r'href="[^"]*assignment(\.html)?"', content):   # the link itself: a style comment names the file too
            return
        link_block = (
            '      <a class="lesson-link frame" href="/{}/assignment.html">\n'
            '        <div class="ll-title">Assignment</div>\n'
            '        <div class="ll-desc">Submit your work</div>\n'
            '        <span class="ll-go">Submit</span>\n'
            '      </a>\n'
        ).format(location_label)
        marker = "{{ASSIGNMENT_LINK_BLOCK}}"
        if marker in content:
            content = content.replace(marker, link_block)
        else:
            # marker was already substituted at generation time (with "") —
            # splice the link back in right before the attachments block.
            content = re.sub(
                r'(\n    </div>\n\n    <div class="attachments")',
                "\n" + link_block + r'    </div>\n\n    <div class="attachments"',
                content, count=1)
        with open(index_path, "w", encoding="utf-8") as f:
            f.write(content)
