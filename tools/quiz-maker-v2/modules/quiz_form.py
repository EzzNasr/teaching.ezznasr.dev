"""
The screen of the Lesson and Quiz pages: the fields and buttons, the two-page split, the "unsaved" mark and what a
teacher account is not shown.
"""

import tkinter as tk
from tkinter import ttk, messagebox

from modules import common, grade_page, question_data
from modules.question_panel import QuestionPanel


SECTION_AUTO = "By chapter (from the lesson name)"


class QuizForm:
    """The widgets of QuizTab."""

    def _build_form(self):
        pad = {"padx": 10, "pady": 6}
        # The hub shows this tab as two pages (show_part): "lesson" = open / new / details / assignment, and
        # "quiz" = the questions, the quiz-page video and Generate. Made first, so the cards packed into them
        # (pack in_=) stack above them. On its own (no hub) both are shown, one under the other.
        self.lesson_page = ttk.Frame(self)
        self.quiz_page = ttk.Frame(self)
        self.part = None
        self.lesson_banner_var = tk.StringVar(value="")

        info_frame = tk.LabelFrame(self, text="Lesson")
        info_frame.pack(fill="x", **pad)

        row1 = tk.Frame(info_frame)
        row1.pack(fill="x", padx=8, pady=4)
        tk.Label(row1, text="Subject:", width=14, anchor="w").pack(side="left")
        self.subject_var = tk.StringVar(value=common.SUBJECTS[0][1])
        subject_combo = ttk.Combobox(row1, textvariable=self.subject_var, state="readonly",
                                      values=[label for _, label in common.SUBJECTS])
        subject_combo.pack(side="left", fill="x", expand=True)
        subject_combo.bind("<<ComboboxSelected>>", lambda e: self._refresh_groups())

        row1b = tk.Frame(info_frame)
        row1b.pack(fill="x", padx=8, pady=4)
        tk.Label(row1b, text="Group:", width=14, anchor="w").pack(side="left")
        self.group_var = tk.StringVar()
        self.group_combo = ttk.Combobox(row1b, textvariable=self.group_var, state="readonly", values=[])
        self.group_combo.pack(side="left", fill="x", expand=True)
        self.group_combo.bind("<<ComboboxSelected>>", lambda e: self._refresh_lessons())
        tk.Label(info_frame,
                 text="Where the lesson lives inside the subject — e.g. \u201c(subject root)\u201d for flat "
                      "subjects, or a nested folder like \u201cBaccalaureate / Grade 1 Secondary\u201d.",
                 fg="gray30", font=("TkDefaultFont", 8)).pack(anchor="w", padx=8, pady=(0, 6))

        row1c = tk.Frame(info_frame)
        row1c.pack(fill="x", padx=8, pady=4)
        tk.Label(row1c, text="Section:", width=14, anchor="w").pack(side="left")
        self.section_var = tk.StringVar(value=SECTION_AUTO)
        self.section_combo = ttk.Combobox(row1c, textvariable=self.section_var, state="readonly",
                                          values=[SECTION_AUTO] + [en for en, _ar in grade_page.GRID_SECTIONS.values()])
        self.section_combo.pack(side="left", fill="x", expand=True)

        row2 = tk.Frame(info_frame)
        row2.pack(fill="x", padx=8, pady=4)
        tk.Label(row2, text="Lesson name:", width=14, anchor="w").pack(side="left")
        self.lesson_name_var = tk.StringVar()
        self.lesson_name_entry = tk.Entry(row2, textvariable=self.lesson_name_var)
        self.lesson_name_entry.pack(side="left", fill="x", expand=True)

        row2b = tk.Frame(info_frame)
        row2b.pack(fill="x", padx=8, pady=4)
        tk.Label(row2b, text="Time limit:", width=14, anchor="w").pack(side="left")
        self.time_limit_var = tk.StringVar()
        self.time_limit_entry = tk.Entry(row2b, textvariable=self.time_limit_var, width=6)
        self.time_limit_entry.pack(side="left")
        tk.Label(row2b, text="minutes. Makes the quiz a timed exam: one try, a clock on screen, locked at the end. "
                             "Blank = no limit.", fg="gray30", font=("TkDefaultFont", 8), justify="left",
                 wraplength=430).pack(side="left", padx=6)

        row3 = tk.Frame(info_frame)
        row3.pack(fill="x", padx=8, pady=4)
        tk.Label(row3, text="Description:", width=14, anchor="w").pack(side="left")
        self.lesson_desc_var = tk.StringVar()
        self.lesson_desc_entry = tk.Entry(row3, textvariable=self.lesson_desc_var)
        self.lesson_desc_entry.pack(side="left", fill="x", expand=True)

        row4 = tk.Frame(info_frame)
        row4.pack(fill="x", padx=8, pady=4)
        tk.Label(row4, text="Video embed URL:", width=14, anchor="w").pack(side="left")
        self.video_url_var = tk.StringVar()
        tk.Entry(row4, textvariable=self.video_url_var).pack(side="left", fill="x", expand=True)
        self.video_update_btn = tk.Button(row4, text="Update", command=self._update_lesson_video)
        self.video_update_btn.pack(side="left", padx=6)
        self.video_parts_btn = tk.Button(row4, text="Parts\u2026", command=self._edit_video_parts)
        self.video_parts_btn.pack(side="left")
        tk.Label(info_frame, text="Leave blank to keep a placeholder box (YouTube embed URL, e.g. https://www.youtube.com/embed/VIDEO_ID)",
                 fg="gray30", font=("TkDefaultFont", 8)).pack(anchor="w", padx=8, pady=(0, 6))

        assign_frame = tk.LabelFrame(self, text="Assignment")
        assign_frame.pack(fill="x", **pad)
        self.include_assignment_var = tk.BooleanVar(value=True)
        tk.Checkbutton(assign_frame, text="Include an assignment page for this lesson",
                        variable=self.include_assignment_var).pack(anchor="w", padx=8, pady=4)
        row5 = tk.Frame(assign_frame)
        row5.pack(fill="x", padx=8, pady=4)
        tk.Label(row5, text="Prompt text:", width=14, anchor="w").pack(side="left")
        self.assign_prompt_var = tk.StringVar(value="Paste your completed assignment below.")
        tk.Entry(row5, textvariable=self.assign_prompt_var).pack(side="left", fill="x", expand=True)
        tk.Label(assign_frame, text="A new assignment page uses graded questions (auto-marked) by default; an "
                                     "existing one keeps its submission type. Add its questions, or switch to text / "
                                     "link / file, in the Assignment section after generating this lesson.",
                 fg="gray30", font=("TkDefaultFont", 8)).pack(anchor="w", padx=8, pady=(0, 6))

        solution_frame = tk.LabelFrame(self, text="Solution video (shown on the quiz page itself)")
        solution_frame.pack(fill="x", **pad)
        row_sol = tk.Frame(solution_frame)
        row_sol.pack(fill="x", padx=8, pady=4)
        tk.Label(row_sol, text="Video URL:", width=14, anchor="w").pack(side="left")
        self.quiz_solution_video_var = tk.StringVar()
        tk.Entry(row_sol, textvariable=self.quiz_solution_video_var).pack(side="left", fill="x", expand=True)
        self.solution_update_btn = tk.Button(row_sol, text="Update", command=self._update_quiz_solution_video)
        self.solution_update_btn.pack(side="left", padx=6)
        tk.Label(solution_frame,
                 text="A homework-solving/walkthrough video embedded directly on this lesson's quiz.html page "
                      "(separate from the intro video above, which lives on the lesson's main page). Paste any "
                      "YouTube link \u2014 it's converted automatically. Requires the lesson to already exist "
                      "(Generate lesson files at least once first); leave blank and click Update to remove it. "
                      "This only touches the quiz page's video, nothing else.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=640).pack(anchor="w", padx=8, pady=(0, 6))

        del_frame = tk.LabelFrame(self, text="Open an existing lesson")
        del_frame.pack(fill="x", **pad)
        row_del = tk.Frame(del_frame)
        row_del.pack(fill="x", padx=8, pady=4)
        tk.Label(row_del, text="Lesson:", width=14, anchor="w").pack(side="left")
        self.delete_lesson_var = tk.StringVar()
        self.delete_lesson_combo = ttk.Combobox(row_del, textvariable=self.delete_lesson_var,
                                                 state="readonly", values=[])
        self.delete_lesson_combo.pack(side="left", fill="x", expand=True)
        tk.Button(row_del, text="Refresh", command=self._refresh_lessons).pack(side="left", padx=6)

        btn_row_del = tk.Frame(del_frame)
        btn_row_del.pack(fill="x", padx=8, pady=(0, 4))
        self.load_btn = tk.Button(btn_row_del, text="Load for editing", command=self._load_lesson_for_edit,
                                  font=("TkDefaultFont", 9, "bold"))
        self.load_btn.pack(side="left")
        tk.Button(btn_row_del, text="Preview in browser", command=self._preview_lesson).pack(side="left", padx=6)
        self.new_lesson_btn = tk.Button(btn_row_del, text="New lesson / clear form", command=self._new_lesson)
        self.new_lesson_btn.pack(side="right")
        # the destructive / recovery actions on their own row, away from the everyday ones
        btn_row_del2 = self.lesson_admin_row = tk.Frame(del_frame)
        btn_row_del2.pack(fill="x", padx=8, pady=(2, 4))
        self.delete_lesson_btn = tk.Button(btn_row_del2, text="Delete lesson...", command=self._delete_lesson,
                                           fg="#8a1f1f")
        self.delete_lesson_btn.pack(side="left")
        tk.Button(btn_row_del2, text="Recover deleted lesson...", command=self._recover_lesson).pack(side="left", padx=6)
        tk.Button(btn_row_del2, text="Empty trash...", command=self._empty_trash,
                  fg="#8a1f1f").pack(side="left")
        self.open_help = tk.Label(del_frame,
                 text="Preview/Load/Delete use the Subject and Group in the Lesson card below. \u201cLoad for editing\u201d pulls that "
                      "lesson's questions, chapters, name, description, video and assignment prompt back into "
                      "the form below \u2014 change what you need, then Generate lesson files to save it in place "
                      "(existing files are overwritten, its listing card is updated, nothing is duplicated). "
                      "Deleted lessons move to _deleted-lessons/ next to your site (not published, recoverable) "
                      "until emptied.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=640)
        self.open_help.pack(anchor="w", padx=8, pady=(0, 6))

        q_frame = tk.LabelFrame(self, text="Questions")
        q_frame.pack(fill="both", expand=True, **pad)

        chapter_row = tk.Frame(q_frame)
        chapter_row.pack(fill="x", padx=8, pady=(6, 0))
        tk.Label(chapter_row, text="Chapter:", width=14, anchor="w").pack(side="left")
        self.chapter_var = tk.StringVar(value="1")
        self.chapter_combo = ttk.Combobox(chapter_row, textvariable=self.chapter_var, state="readonly",
                                           values=[str(i) for i in range(1, 21)], width=6)
        self.chapter_combo.pack(side="left")
        tk.Label(chapter_row,
                 text="Applies to new questions added below (bulk paste can override per-block with \"Ch: N\").",
                 fg="gray30", font=("TkDefaultFont", 8), wraplength=330, justify="left").pack(side="left", padx=8)
        tk.Button(chapter_row, text="Save draft...", command=self._save_draft).pack(side="right", padx=(6, 0))
        tk.Button(chapter_row, text="Load draft...", command=self._load_draft).pack(side="right")

        btn_row = tk.Frame(q_frame)
        btn_row.pack(fill="x", padx=8, pady=6)
        tk.Button(btn_row, text="+ Multiple choice", command=self._add_mcq).pack(side="left")
        tk.Button(btn_row, text="+ True/False", command=self._add_truefalse).pack(side="left", padx=6)
        tk.Button(btn_row, text="+ Matching", command=self._add_match).pack(side="left")
        tk.Button(btn_row, text="+ Written (photo)", command=self._add_written).pack(side="left", padx=6)
        tk.Button(btn_row, text="+ Bulk paste...", command=self._bulk_add).pack(side="left", padx=6)
        # the list: select several (Shift/Ctrl+click, Ctrl+A) and edit, duplicate, move, re-chapter or
        # remove them together (modules/question_panel.py); every change is one Ctrl+Z step
        self.qpanel = QuestionPanel(q_frame, get_items=lambda: self.questions, set_items=self._set_questions,
                                    on_edit=self._edit_at, before_change=self._snapshot,
                                    status_var=self.status_var, new_qid=question_data.new_written_qid)
        self.qpanel.pack(fill="both", expand=True, padx=8, pady=(4, 8))

        gen_row = tk.Frame(self)
        gen_row.pack(fill="x", padx=10, pady=12)
        self.generate_btn = tk.Button(gen_row, text="Generate lesson files", command=self._generate,
                                      font=("TkDefaultFont", 10, "bold"), height=2)
        self.generate_btn.pack(fill="x")
        # Teacher mode only (apply_teacher_lock): sends the questions to the server, writes no page.
        self.save_questions_btn = tk.Button(gen_row, text="Save quiz questions", command=self._save_questions,
                                            font=("TkDefaultFont", 10, "bold"), height=2)
        self.teacher_note = tk.Label(gen_row, fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=640,
                                     text="Teacher mode: the owner makes the lessons and their names. Open a "
                                          "lesson above, then add its videos (Update), its quiz questions (Save quiz "
                                          "questions) and its files (Attachment section). Nothing here changes the "
                                          "lesson pages.")
        self.teacher_locked = False
        self._frames = {"info": info_frame, "assign": assign_frame, "gen": gen_row}

        # The Quiz page starts with which lesson these questions belong to (the lesson is picked on the Lesson page).
        banner = self.lesson_banner = tk.Frame(self)
        tk.Label(banner, textvariable=self.lesson_banner_var, anchor="w", justify="left",
                 font=("TkDefaultFont", 10, "bold")).pack(side="left", fill="x", expand=True)

        # Page order, top to bottom, the way a lesson is made. Lesson page: open (or start) a lesson, its details,
        # its assignment. Quiz page: which lesson, the questions, the quiz-page video, then Generate.
        for page, frames in ((self.lesson_page, (del_frame, info_frame, assign_frame)),
                             (self.quiz_page, (banner, q_frame, solution_frame, gen_row))):
            for frame in frames:
                info = frame.pack_info() if frame.winfo_manager() == "pack" else dict(pad, fill="x")
                info.pop("in", None)
                frame.pack_forget()
                frame.pack(in_=page, **info)
                frame.lift(page)
        self.lesson_name_var.trace_add("write", lambda *_a: self._update_banner())
        self.show_part(None)

        self._refresh_groups()

    # -- the two pages (hub) --------------------------------------------------

    def show_part(self, part):
        """"lesson", "quiz", or None for both (the tab on its own)."""
        self.part = part
        self.lesson_page.pack_forget()
        self.quiz_page.pack_forget()
        if part in (None, "lesson"):
            self.lesson_page.pack(fill="x")
        if part in (None, "quiz"):
            self.quiz_page.pack(fill="both", expand=True)
        self._update_banner()

    def _update_banner(self):
        name = self.lesson_name_var.get().strip() if hasattr(self, "lesson_name_var") else ""
        if getattr(self, "_editing", None):
            text = "Lesson: {}   ({} \u203a {})".format(name or self._editing["lesson_slug"],
                                                       self._editing["subject_slug"], self._editing["lesson_slug"])
        elif name:
            text = "New lesson: {}   (not generated yet)".format(name)
        else:
            text = "New lesson. Pick or name it on the Lesson page first."
        if getattr(self, "dirty", False):
            text += "   \u25cf unsaved"
        self.lesson_banner_var.set(text)

    # -- teacher mode: the owner makes lessons, the teacher fills them in --------------

    def apply_teacher_lock(self, locked):
        """Restricted teacher: no renaming (name/description read-only), no new/deleted/recovered lessons, no
        assignment settings and no Generate (they write lesson pages). Videos (Update buttons, backend only) and
        quiz questions (Save quiz questions, backend only) stay. Owner: everything as before."""
        locked = bool(locked)
        if locked == self.teacher_locked:
            return
        self.teacher_locked = locked
        state = "readonly" if locked else "normal"
        if not hasattr(self, "_owner_help"):
            self._owner_help = self.open_help.cget("text")
        self.open_help.configure(text=(
            "Pick one of the owner's lessons and click “Load for editing”: its name, videos and quiz "
            "questions come into the form below. The name is fixed. Change a video and click its Update button; "
            "change the questions and click Save quiz questions. Files go in the Attachment section."
        ) if locked else self._owner_help)
        self.lesson_name_entry.configure(state=state)
        self.lesson_desc_entry.configure(state=state)
        if locked:
            self._saved_pack = {w: w.pack_info() for w in (self.new_lesson_btn, self.lesson_admin_row,
                                                           self._frames["assign"], self.generate_btn)}
            for w in self._saved_pack:
                w.pack_forget()
            self.save_questions_btn.pack(fill="x")
            self.teacher_note.pack(anchor="w", pady=(6, 0))
        else:
            self.save_questions_btn.pack_forget()
            self.teacher_note.pack_forget()
            for w, info in self._saved_pack.items():
                w.pack(**info)                 # same place (its "in" kept: the cards live on the two pages)

    def _teacher_refuses(self, what):
        if self.teacher_locked:
            messagebox.showinfo("Made by the owner", "{} is done by the owner. In teacher mode you add a lesson's "
                                "videos, quiz questions and files.".format(what))
            return True
        return False

    def _mark_dirty(self):
        self._dirty_rev = getattr(self, "_dirty_rev", 0) + 1
        if not getattr(self, "dirty", True):
            self.dirty = True
            if self.on_dirty_changed:
                self.on_dirty_changed(True)
            self._update_banner()

    def _clear_dirty(self, if_rev=None):
        """Mark the form saved; with if_rev, only when nothing changed since that revision."""
        if if_rev is not None and if_rev != self._dirty_rev:
            return
        self.dirty = False
        if self.on_dirty_changed:
            self.on_dirty_changed(False)
        self._update_banner()

    # -- generation ---------------------------------------------------------

    def _time_limit(self):
        """Minutes for the quiz content: a number, 0 to remove the limit the loaded lesson had, None when it never had one.
        Raises ValueError when the box holds something else."""
        text = self.time_limit_var.get().strip()
        if not text or text == "0":
            return 0 if self._loaded_time_limit else None
        if not text.isdigit() or int(text) > 600:
            raise ValueError("The time limit is a whole number of minutes, up to 600 (or blank for no limit).")
        return int(text)

    def _set_time_limit(self, minutes):
        self._loaded_time_limit = minutes or 0
        self.time_limit_var.set(str(minutes) if minutes else "")

    def _section_id(self):
        """The Section box as grade_page.GRID_SECTIONS knows it; "" = by chapter."""
        label = self.section_var.get()
        return next((k for k, (en, _ar) in grade_page.GRID_SECTIONS.items() if en == label), "")

    def _set_section(self, section):
        self.section_var.set(grade_page.GRID_SECTIONS[section][0] if section in grade_page.GRID_SECTIONS else SECTION_AUTO)
