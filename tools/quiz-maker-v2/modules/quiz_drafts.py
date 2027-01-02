"""
Drafts: save the form to a .json file and load it again.
"""

import json
from tkinter import filedialog

from modules import common


class QuizDrafts:
    """Drafts of QuizTab."""

    # -- draft save/load --------------------------------------------------

    def _current_state(self):
        return {
            "subject": self.subject_var.get(),
            "lesson_name": self.lesson_name_var.get(),
            "section": self._section_id(),
            "lesson_desc": self.lesson_desc_var.get(),
            "time_limit": self.time_limit_var.get(),
            "video_url": self.video_url_var.get(),
            "include_assignment": self.include_assignment_var.get(),
            "assign_prompt": self.assign_prompt_var.get(),
            "questions": self.questions,
        }

    def _save_draft(self):
        path = filedialog.asksaveasfilename(defaultextension=".json",
                                             filetypes=[("JSON draft", "*.json")])
        if not path:
            return
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self._current_state(), f, indent=2)
        self.status_var.set("Draft saved to " + path)

    def _load_draft(self):
        path = filedialog.askopenfilename(filetypes=[("JSON draft", "*.json")])
        if not path:
            return
        with open(path, "r", encoding="utf-8") as f:
            state = json.load(f)
        self.subject_var.set(state.get("subject", common.SUBJECTS[0][1]))
        self.lesson_name_var.set(state.get("lesson_name", ""))
        self._set_section(state.get("section", ""))
        self.lesson_desc_var.set(state.get("lesson_desc", ""))
        self.time_limit_var.set(state.get("time_limit", ""))
        self.video_url_var.set(state.get("video_url", ""))
        self.include_assignment_var.set(state.get("include_assignment", True))
        self.assign_prompt_var.set(state.get("assign_prompt", ""))
        self._snapshot()
        self.questions = state.get("questions", [])
        self._refresh_listbox()
        self.status_var.set("Draft loaded from " + path)
