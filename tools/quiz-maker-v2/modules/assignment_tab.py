#!/usr/bin/env python3
"""
assignment_tab.py — Tab 2: Assignment Maker.

Works on a lesson that already exists (created via the Quiz Maker tab).
Lets you write a longer assignment description and pick how students
submit: paste text, a link, a file upload, either link-or-file, or a
set of auto-graded questions (MCQ/True-False/Matching — the dialogs for
those live in modules/common.py, shared with the Quiz Maker tab so
building a question feels the same in both places).

File uploads go through the Drive bridge (Apps Script Web App) configured
at the top of the window — students only ever see this site, never
drive.google.com. See apps_script/Code.gs for the server side.
"""

import json
import os
import re
import tkinter as tk
from tkinter import ttk, messagebox

import copy

from modules import common, drive_bridge, background, theme, video_parts
from modules.question_panel import QuestionPanel
from modules import lesson_paths, question_data, site_assets, video_slots, widgets
from modules.question_dialogs import MCQItemDialog, TrueFalseItemDialog, MatchItemDialog
from modules.bulk_dialog import GradedBulkDialog
from modules.written_dialog import WrittenItemDialog

class AssignmentTab(ttk.Frame):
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
        tk.Button(graded_btn_row, text="+ Bulk paste...", command=self._bulk_add_graded).pack(side="left", padx=6)
        # multi-select list (modules/question_panel.py): edit, duplicate, move, re-chapter, remove many at once
        self.gpanel = QuestionPanel(graded_frame, get_items=lambda: self.graded_items,
                                    set_items=self._set_graded, on_edit=self._edit_graded_at,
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

    # -- graded questions list ---------------------------------------------

    def _current_chapter(self):
        try:
            return int(self.chapter_var.get())
        except (AttributeError, ValueError):
            return 1

    def _chapter_choices(self):
        return list(range(1, 21))

    def _refresh_graded_listbox(self, select=None):
        self.gpanel.refresh(select=select)

    def _set_graded(self, items):
        self.graded_items = items

    # -- undo / redo for the graded list (Ctrl+Z / Ctrl+Y), same rules as the Quiz page's ---------------------

    def _bind_undo_redo(self):
        top = self.winfo_toplevel()
        for seq, fn in (("<Control-z>", self._handle_undo), ("<Control-y>", self._handle_redo),
                        ("<Control-Shift-Z>", self._handle_redo), ("<Control-Shift-z>", self._handle_redo)):
            top.bind_all(seq, fn, add="+")      # add: the Quiz page binds the same keys for its own list

    # Set by the hub (app_main) to "is this tab's page showing"; on its own the tab is always active.
    is_shown = None

    def _is_active_tab(self):
        try:
            return self.is_shown() if self.is_shown else True
        except Exception:
            return False

    def _snapshot(self):
        self._undo_stack.append(copy.deepcopy(self.graded_items))
        del self._undo_stack[:-50]
        self._redo_stack.clear()

    def _undo_redo(self, src, dst, done):
        if not self._is_active_tab():
            return None
        focus = self.focus_get()
        if isinstance(focus, (tk.Text, tk.Entry, ttk.Entry, ttk.Combobox, tk.Spinbox)):
            return None
        if not src:
            self.status_var.set("Nothing to {}.".format(done))
            return "break"
        dst.append(copy.deepcopy(self.graded_items))
        self.graded_items = src.pop()
        self._refresh_graded_listbox()
        self.status_var.set("{} last graded-question change.".format("Undid" if done == "undo" else "Redid"))
        return "break"

    def _handle_undo(self, event=None):
        return self._undo_redo(self._undo_stack, self._redo_stack, "undo")

    def _handle_redo(self, event=None):
        return self._undo_redo(self._redo_stack, self._undo_stack, "redo")

    def _add_mcq(self):
        dlg = MCQItemDialog(self, chapter_choices=self._chapter_choices(), default_chapter=self._current_chapter(), show_marks=False)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self.graded_items.append(dlg.result)
            self._refresh_graded_listbox(select=[len(self.graded_items) - 1])

    def _add_truefalse(self):
        dlg = TrueFalseItemDialog(self, chapter_choices=self._chapter_choices(), default_chapter=self._current_chapter(), show_marks=False)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self.graded_items.append(dlg.result)
            self._refresh_graded_listbox(select=[len(self.graded_items) - 1])

    def _add_match(self):
        dlg = MatchItemDialog(self, chapter_choices=self._chapter_choices(), default_chapter=self._current_chapter(), show_marks=False)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self.graded_items.append(dlg.result)
            self._refresh_graded_listbox(select=[len(self.graded_items) - 1])

    def _add_written(self):
        dlg = WrittenItemDialog(self, chapter_choices=self._chapter_choices(), default_chapter=self._current_chapter(), show_marks=False)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self.graded_items.append(dlg.result)
            self._refresh_graded_listbox(select=[len(self.graded_items) - 1])

    def _bulk_add_graded(self):
        dlg = GradedBulkDialog(self, current_chapter=self._current_chapter())
        self.wait_window(dlg)
        if dlg.result:
            for it in dlg.result:
                it.pop("marks", None)   # "Marks:" / "Bonus:" lines count in quizzes only; assignments score each question as 1
                it.pop("bonus", None)
            self._snapshot()
            self.graded_items.extend(dlg.result)
            self._refresh_graded_listbox(
                select=list(range(len(self.graded_items) - len(dlg.result), len(self.graded_items))))
            self.status_var.set("Added {} question(s) from bulk paste.".format(len(dlg.result)))

    def _edit_graded(self):
        sel = self.gpanel.selection()
        if len(sel) != 1:
            messagebox.showinfo("No selection", "Select one question to edit." if sel else "Select a question to edit.")
            return
        self._edit_graded_at(sel[0])

    def _edit_graded_at(self, idx):
        item = self.graded_items[idx]
        dialog_cls = {"mcq": MCQItemDialog, "truefalse": TrueFalseItemDialog, "match": MatchItemDialog,
                      "written": WrittenItemDialog}[item["type"]]
        extra = {"show_marks": False}   # assignments score each question as 1, and have no bonus questions
        dlg = dialog_cls(self, existing=item, chapter_choices=self._chapter_choices(),
                          default_chapter=self._current_chapter(), **extra)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self.graded_items[idx] = dlg.result
            self._refresh_graded_listbox(select=[idx])

    def _remove_graded(self):
        """Remove every selected question (one undo step)."""
        if not self.gpanel.selection():
            messagebox.showinfo("No selection", "Select one or more questions to remove.")
            return
        self.gpanel.remove_selected()

    # -- helpers ----------------------------------------------------------

    def _subject_slug(self):
        label = self.subject_var.get()
        for slug, name in common.SUBJECTS:
            if name == label:
                return slug
        return common.slugify(label)

    def _mode_slug(self):
        label = self.mode_label_var.get()
        for slug, name in common.SUBMIT_MODES:
            if name == label:
                return slug
        return "text"

    def _refresh_groups(self):
        site_root = self.site_root_var.get().strip()
        subject_slug = self._subject_slug()
        relpaths = lesson_paths.list_lesson_groups(site_root, subject_slug) if site_root else []
        if not relpaths:
            relpaths = [""]
        self._group_map = {lesson_paths.group_display_name(rp): rp for rp in relpaths}
        display_values = list(self._group_map.keys())
        self.group_combo["values"] = display_values
        if display_values and self.group_var.get() not in display_values:
            self.group_var.set(display_values[0])
        elif not display_values:
            self.group_var.set("")
        self._refresh_lessons()

    def _group_relpath(self):
        return self._group_map.get(self.group_var.get(), "")

    def _lesson_dir(self):
        site_root = self.site_root_var.get().strip()
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_slug = self.lesson_var.get().strip()
        if not (site_root and lesson_slug):
            return None
        return os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)

    def _refresh_lessons(self):
        site_root = self.site_root_var.get().strip()
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lessons = lesson_paths.list_existing_lessons(site_root, subject_slug, group_relpath) if site_root else []
        self.lesson_combo["values"] = lessons
        if lessons and self.lesson_var.get() not in lessons:
            self.lesson_var.set(lessons[0])
        elif not lessons:
            self.lesson_var.set("")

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
            prompt_match = re.search(r'<p class="lede">(.*?)</p>', content, re.DOTALL)
            if prompt_match:
                a["prompt"] = prompt_match.group(1).strip()
            mode_match = re.search(r'data-mode="([a-z]+)"', content)
            if mode_match:
                a["mode_slug"] = mode_match.group(1)
            graded_items = []
            if mode_match and mode_match.group(1) == "graded":
                q_match = re.search(r'id="assign-questions">\s*(\{.*?\})\s*</script>', content, re.DOTALL)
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
                self.prompt_text.delete("1.0", "end")
                self.prompt_text.insert("1.0", "Paste your completed assignment below.")
                self.mode_label_var.set(common.submit_mode_label(common.DEFAULT_SUBMIT_MODE))
                self.solution_video_url_var.set("")
                self.graded_items = []
                self._refresh_graded_listbox()
                self.status_var.set("No assignment.html yet for this lesson — fill in the form and click Update.")

        def failed(e):
            self.status_var.set("Couldn't load the assignment settings.")
            messagebox.showerror("Couldn't load the assignment settings", "{}: {}".format(e.__class__.__name__, e))

        background.run_in_background(self, fetch, apply, failed,
                                     name="Loading assignment settings for " + lesson_name,
                                     disable=[self.load_btn], cancellable=True)

    # Kept as aliases for backwards compatibility (some older code paths /
    # muscle memory may reach for these); the real implementations now
    # live in modules/common.py, shared with the Quiz Maker tab.
    _MEDIA_SLOT_RE = video_slots.MEDIA_SLOT_RE
    _VIDEO_PLACEHOLDER = video_slots.VIDEO_PLACEHOLDER
    _normalize_video_url = staticmethod(video_slots.normalize_video_url)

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
        if "assignment.html" in content:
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
