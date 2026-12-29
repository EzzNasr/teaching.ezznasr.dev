"""
"Load current settings": read the assignment page (and the server) back into the Assignment page's form.
"""

import json
import os
from tkinter import messagebox

from modules import common, drive_bridge, background, question_data, video_slots
from modules.page_patterns import ASSIGN_PROMPT_RE, SUBMIT_MODE_RE, ASSIGN_QUESTIONS_RE


class AssignmentLoad:
    """Loading a lesson's assignment into AssignmentTab."""

    def _load_current(self):
        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showinfo("No lesson selected", "Pick a subject and lesson first.")
            return

        drive_cfg = common.get_drive_config(common.load_config())
        lesson_key = self._lesson_key()
        lesson_name = self.lesson_var.get()

        # Backend reads (videos, model answers) run off the Tk thread and may be cancelled; the form is only
        # filled in afterwards, on the main thread, by apply().
        def fetch(job):
            out = {"video_url": None, "assignment": None}
            index_path = os.path.join(lesson_dir, "index.html")
            if os.path.exists(index_path):
                out["video_url"] = video_slots.get_lesson_video_url(
                    drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "lesson", index_path)
            assignment_path = os.path.join(lesson_dir, "assignment.html")
            if not os.path.exists(assignment_path) or job.cancelled:
                return out
            with open(assignment_path, "r", encoding="utf-8") as f:
                content = f.read()
            a = {"solution_url": video_slots.get_lesson_video_url(
                     drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key, "assignment", assignment_path),
                 "prompt": None, "mode_slug": None, "graded_items": [], "models_error": None}
            prompt_match = ASSIGN_PROMPT_RE.search(content)
            if prompt_match:
                a["prompt"] = prompt_match.group(1).strip()
            mode_match = SUBMIT_MODE_RE.search(content)
            if mode_match:
                a["mode_slug"] = mode_match.group(1)
            graded_items = []
            if mode_match and mode_match.group(1) == "graded":
                q_match = ASSIGN_QUESTIONS_RE.search(content)
                if q_match:
                    try:
                        loaded = json.loads(q_match.group(1)).get("items", [])
                        # Strip the generation-time "id" field — it's reassigned
                        # fresh on every Update, so it's not part of the editable shape.
                        graded_items = [{k: v for k, v in item.items() if k != "id"} for item in loaded]
                        # A written question's id IS its stable question id (the grading page pairs
                        # photos, model answer and marks by it), so it must survive a reload.
                        for src, item in zip(loaded, graded_items):
                            if item.get("type") == "written":
                                item["qid"] = src.get("id") or item.get("qid") or question_data.new_written_qid()
                    except Exception:
                        graded_items = []
                if any(i.get("type") == "written" for i in graded_items) and drive_cfg["web_app_url"] and drive_cfg["admin_token"]:
                    try:   # model answers live on the server (WrittenModels), never in the page
                        question_data.merge_written_models(graded_items, drive_bridge.get_written_models(
                            drive_cfg["web_app_url"], drive_cfg["admin_token"], lesson_key))
                    except drive_bridge.DriveBridgeError as e:
                        a["models_error"] = str(e)
            a["graded_items"] = graded_items
            out["assignment"] = a
            return out

        def apply(out):
            if out["video_url"] is not None:
                self.video_url_var.set(out["video_url"])
            a = out["assignment"]
            if a is not None:
                self.solution_video_url_var.set(a["solution_url"])
                if a["prompt"] is not None:
                    self.prompt_text.delete("1.0", "end")
                    self.prompt_text.insert("1.0", a["prompt"])
                if a["mode_slug"] is not None:
                    for slug, label in common.SUBMIT_MODES:
                        if slug == a["mode_slug"]:
                            self.mode_label_var.set(label)
                            break
                self.graded_items = a["graded_items"]
                if a["models_error"] is not None:
                    messagebox.showwarning("Model answers not loaded",
                                           "Couldn't read the written questions' model answers:\n{}".format(a["models_error"]))
                self._refresh_graded_listbox()
                self.status_var.set("Loaded current assignment settings for " + lesson_name)
            else:
                self._reset_to_new_assignment()

        def failed(e):
            self.status_var.set("Couldn't load the assignment settings.")
            messagebox.showerror("Couldn't load the assignment settings", "{}: {}".format(e.__class__.__name__, e))

        background.run_in_background(self, fetch, apply, failed,
                                     name="Loading assignment settings for " + lesson_name,
                                     disable=[self.load_btn], cancellable=True)
