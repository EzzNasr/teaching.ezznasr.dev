"""
assignment_tab.py - the Assignment page. It works on a lesson that already exists (made on the Lesson page): the
description and how students submit (text, a link, a file, either, or auto-graded questions).

File uploads go through the Drive bridge set in Settings; students only ever see this site, never drive.google.com.
The server side is in apps_script/.
"""

import copy
import re
import tkinter as tk
from tkinter import ttk

from modules import common, question_data, widgets
from modules.question_panel import QuestionPanel
from modules.lesson_picker import LessonPicker
from modules.question_actions import QuestionActions
from modules.assignment_load import AssignmentLoad
from modules.assignment_videos import AssignmentVideos
from modules.assignment_publish import AssignmentPublish


class AssignmentTab(AssignmentLoad, AssignmentVideos, AssignmentPublish, QuestionActions, LessonPicker, ttk.Frame):
    """The Assignment page: the screen is here, the actions are in the parent classes."""

    # the question list, for QuestionActions
    LIST, SHOW_MARKS = "graded_items", False
    UNDONE, REDONE = "Undid last graded-question change.", "Redid last graded-question change."

    def __init__(self, parent, site_root_var, status_var):
        super().__init__(parent)
        self.site_root_var = site_root_var
        self.status_var = status_var
        self._group_map = {}
        self.graded_items = []
        self._undo_stack, self._redo_stack = [], []
        widgets.enable_clipboard_shortcuts(self)
        self._build_form()
        self._bind_undo_redo()

    def _build_form(self):
        pad = {"padx": 10, "pady": 6}

        pick_frame = tk.LabelFrame(self, text="Lesson")
        pick_frame.pack(fill="x", **pad)

        row1 = tk.Frame(pick_frame)
        row1.pack(fill="x", padx=8, pady=4)
        tk.Label(row1, text="Subject:", width=14, anchor="w").pack(side="left")
        self.subject_var = tk.StringVar(value=common.SUBJECTS[0][1])
        subject_combo = ttk.Combobox(row1, textvariable=self.subject_var, state="readonly",
                                      values=[label for _, label in common.SUBJECTS])
        subject_combo.pack(side="left", fill="x", expand=True)
        subject_combo.bind("<<ComboboxSelected>>", lambda e: self._refresh_groups())

        row1b = tk.Frame(pick_frame)
        row1b.pack(fill="x", padx=8, pady=4)
        tk.Label(row1b, text="Group:", width=14, anchor="w").pack(side="left")
        self.group_var = tk.StringVar()
        self.group_combo = ttk.Combobox(row1b, textvariable=self.group_var, state="readonly", values=[])
        self.group_combo.pack(side="left", fill="x", expand=True)
        self.group_combo.bind("<<ComboboxSelected>>", lambda e: self._refresh_lessons())
        tk.Label(pick_frame,
                 text="Where the lesson lives inside the subject \u2014 e.g. \u201c(subject root)\u201d for flat "
                      "subjects, or a nested folder like \u201cBaccalaureate / Grade 1 Secondary\u201d. Must "
                      "match what the lesson was actually generated under (Quiz & lesson section) or it won't show "
                      "up below.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(anchor="w", padx=8, pady=(0, 6))

        row2 = tk.Frame(pick_frame)
        row2.pack(fill="x", padx=8, pady=4)
        tk.Label(row2, text="Lesson:", width=14, anchor="w").pack(side="left")
        self.lesson_var = tk.StringVar()
        self.lesson_combo = ttk.Combobox(row2, textvariable=self.lesson_var, state="readonly", values=[])
        self.lesson_combo.pack(side="left", fill="x", expand=True)
        tk.Button(row2, text="Refresh", command=self._refresh_lessons).pack(side="left", padx=6)
        self.load_btn = tk.Button(row2, text="Load current settings", command=self._load_current)
        self.load_btn.pack(side="left")

        video_frame = tk.LabelFrame(self, text="Video")
        video_frame.pack(fill="x", **pad)
        vrow = tk.Frame(video_frame)
        vrow.pack(fill="x", padx=8, pady=4)
        tk.Label(vrow, text="Video URL:", width=14, anchor="w").pack(side="left")
        self.video_url_var = tk.StringVar()
        tk.Entry(vrow, textvariable=self.video_url_var).pack(side="left", fill="x", expand=True)
        self.video_btn = tk.Button(vrow, text="Update video", command=self._update_video)
        self.video_btn.pack(side="left", padx=6)
        self.video_parts_btn = tk.Button(vrow, text="Parts\u2026", command=self._edit_video_parts)
        self.video_parts_btn.pack(side="left")
        tk.Label(video_frame,
                 text="Paste any YouTube link (watch/share/shorts URL, or an embed URL directly) — it's "
                      "converted automatically. Leave blank and click Update video to remove the video and "
                      "go back to a placeholder box. This only touches the video; it doesn't affect the "
                      "assignment prompt or submission mode below.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(anchor="w", padx=8, pady=(0, 6))

        solution_frame = tk.LabelFrame(self, text="Solution video (shown on the assignment page itself)")
        solution_frame.pack(fill="x", **pad)
        srow = tk.Frame(solution_frame)
        srow.pack(fill="x", padx=8, pady=4)
        tk.Label(srow, text="Video URL:", width=14, anchor="w").pack(side="left")
        self.solution_video_url_var = tk.StringVar()
        tk.Entry(srow, textvariable=self.solution_video_url_var).pack(side="left", fill="x", expand=True)
        self.solution_btn = tk.Button(srow, text="Update solution video", command=self._update_solution_video)
        self.solution_btn.pack(side="left", padx=6)
        tk.Label(solution_frame,
                 text="A homework-solving/walkthrough video embedded directly on this lesson's assignment.html "
                      "page \u2014 separate from the video above, which lives on the lesson's main page instead. "
                      "Paste any YouTube link \u2014 it's converted automatically. Leave blank and click Update "
                      "to remove it. This only touches the assignment page's video; it doesn't affect the prompt "
                      "or submission mode below.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(anchor="w", padx=8, pady=(0, 6))

        prompt_frame = tk.LabelFrame(self, text="Assignment description")
        prompt_frame.pack(fill="both", expand=True, **pad)
        tk.Label(prompt_frame, text="This is shown to students on the assignment page. Multiple paragraphs are fine.",
                 fg="gray30", font=("TkDefaultFont", 8)).pack(anchor="w", padx=8, pady=(6, 0))
        self.prompt_text = tk.Text(prompt_frame, height=10, wrap="word",
                                    undo=True, autoseparators=True, maxundo=-1)
        self.prompt_text.pack(fill="both", expand=True, padx=8, pady=8)

        mode_frame = tk.LabelFrame(self, text="How students submit")
        mode_frame.pack(fill="x", **pad)
        row3 = tk.Frame(mode_frame)
        row3.pack(fill="x", padx=8, pady=6)
        tk.Label(row3, text="Submission type:", width=14, anchor="w").pack(side="left")
        self.mode_label_var = tk.StringVar(value=common.submit_mode_label(common.DEFAULT_SUBMIT_MODE))
        mode_combo = ttk.Combobox(row3, textvariable=self.mode_label_var, state="readonly",
                                   values=[label for _, label in common.SUBMIT_MODES])
        mode_combo.pack(side="left", fill="x", expand=True)
        tk.Label(mode_frame,
                 text="Paste text: works with no setup. Link/File/Both: requires the Drive bridge "
                      "configured above (files upload to your Drive folder \u2014 students never see it). "
                      "Graded questions: auto-marked MCQ/True-False/Matching, scored the instant the "
                      "student submits \u2014 fill in the Graded questions section below.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(anchor="w", padx=8, pady=(0, 6))

        graded_frame = tk.LabelFrame(self, text="Graded questions (only used when Submission type = Graded questions)")
        graded_frame.pack(fill="both", expand=True, **pad)

        chapter_row = tk.Frame(graded_frame)
        chapter_row.pack(fill="x", padx=8, pady=(6, 0))
        tk.Label(chapter_row, text="Chapter:", width=14, anchor="w").pack(side="left")
        self.chapter_var = tk.StringVar(value="1")
        self.chapter_combo = ttk.Combobox(chapter_row, textvariable=self.chapter_var, state="readonly",
                                           values=[str(c) for c in self._chapter_choices()], width=6)
        self.chapter_combo.pack(side="left")
        tk.Label(chapter_row,
                 text="Tags new questions below with this chapter so a student's wrong answers on this "
                      "assignment show up under the right chapter on their dashboard, alongside quiz misses "
                      "for that same chapter. A \u201cCh: N\u201d line in a bulk paste overrides this per-question.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(side="left", padx=(8, 0))

        graded_btn_row = tk.Frame(graded_frame)
        graded_btn_row.pack(fill="x", padx=8, pady=6)
        tk.Button(graded_btn_row, text="+ Multiple choice", command=self._add_mcq).pack(side="left")
        tk.Button(graded_btn_row, text="+ True/False", command=self._add_truefalse).pack(side="left", padx=6)
        tk.Button(graded_btn_row, text="+ Matching", command=self._add_match).pack(side="left")
        tk.Button(graded_btn_row, text="+ Written (photo)", command=self._add_written).pack(side="left", padx=6)
        tk.Button(graded_btn_row, text="+ Bulk paste...", command=self._bulk_add).pack(side="left", padx=6)
        # multi-select list (modules/question_panel.py): edit, duplicate, move, re-chapter, remove many at once
        self.gpanel = QuestionPanel(graded_frame, get_items=lambda: self.graded_items,
                                    set_items=self._set_graded, on_edit=self._edit_at,
                                    before_change=self._snapshot, status_var=self.status_var,
                                    new_qid=question_data.new_written_qid, chapters=self._chapter_choices())
        self.gpanel.pack(fill="both", expand=True, padx=8, pady=(0, 6))

        tk.Label(graded_frame,
                 text="Multiple choice: check every correct box (checking more than one makes it a "
                      "\u201cselect all that apply\u201d question). Matching: type each row's term and its "
                      "correct match \u2014 students see a dropdown per row built from every row's answers. "
                      "Double-click a question above to edit it. Note: existing questions aren't reloaded by "
                      "\u201cLoad current settings\u201d (only the generated JSON is stored on the page) \u2014 "
                      "keep this list open if you'll need to edit it later, or re-add from a saved bulk-paste "
                      "copy.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=700).pack(anchor="w", padx=8, pady=(0, 6))

        gen_row = tk.Frame(self)
        gen_row.pack(fill="x", padx=10, pady=12)
        self.update_btn = tk.Button(gen_row, text="Update assignment page", command=self._update,
                                    font=("TkDefaultFont", 10, "bold"), height=2)
        self.update_btn.pack(fill="x")
        # Teacher mode (apply_teacher_lock): the assignment's text, type and questions live in the lesson's page,
        # which the owner makes; only the two video controls above stay.
        self._page_frames = (prompt_frame, mode_frame, graded_frame, gen_row)
        self.teacher_locked = False
        self.teacher_note = tk.Label(self, fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=640,
                                     text="Teacher mode: the assignment page (its text, submission type and questions) "
                                          "is made by the owner. You can set its two videos above.")

        self._refresh_groups()

    def apply_teacher_lock(self, locked):
        """Restricted teacher (Phase 2.5 step G): hide everything that writes assignment.html; videos stay."""
        locked = bool(locked)
        if locked == self.teacher_locked:
            return
        self.teacher_locked = locked
        if locked:
            self._saved_pack = [(w, w.pack_info()) for w in self._page_frames]
            for w, _ in self._saved_pack:
                w.pack_forget()
            self.teacher_note.pack(anchor="w", padx=10, pady=12)
        else:
            self.teacher_note.pack_forget()
            for w, info in self._saved_pack:
                info.pop("in", None)
                w.pack(**info)

    def _refresh_graded_listbox(self, select=None):
        self.gpanel.refresh(select=select)

    _show_questions = _refresh_graded_listbox

    def _prepare_pasted(self, items):
        for it in items:
            it.pop("marks", None)   # "Marks:" / "Bonus:" lines count in quizzes only; assignments score each question as 1
            it.pop("bonus", None)

    def _set_graded(self, items):
        self.graded_items = items

    # -- undo / redo for the graded list (Ctrl+Z / Ctrl+Y), same rules as the Quiz page's ---------------------

    def _bind_undo_redo(self):
        top = self.winfo_toplevel()
        for seq, fn in (("<Control-z>", self._handle_undo), ("<Control-y>", self._handle_redo),
                        ("<Control-Shift-Z>", self._handle_redo), ("<Control-Shift-z>", self._handle_redo)):
            top.bind_all(seq, fn, add="+")      # add: the Quiz page binds the same keys for its own list

    def _mode_slug(self):
        label = self.mode_label_var.get()
        for slug, name in common.SUBMIT_MODES:
            if name == label:
                return slug
        return "text"

    def _refresh_lessons(self):
        self._fill_combo(self.lesson_combo, self.lesson_var, self._lessons_in_group())

    def _reset_to_new_assignment(self):
        """The form as it starts for a lesson with no assignment page yet."""
        self.prompt_text.delete("1.0", "end")
        self.prompt_text.insert("1.0", "Paste your completed assignment below.")
        self.mode_label_var.set(common.submit_mode_label(common.DEFAULT_SUBMIT_MODE))
        self.solution_video_url_var.set("")
        self.graded_items = []
        self._refresh_graded_listbox()
        self.status_var.set("No assignment.html yet for this lesson — fill in the form and click Update.")
