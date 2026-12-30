"""
Add or edit one auto-marked question (multiple choice, true/false, matching), for quizzes and assignments.

chapter_choices adds a Chapter box; without it the saved question has no "chapter". show_marks=False (assignments)
hides Marks and Bonus, because assignments score every question as 1.
"""

import tkinter as tk
from tkinter import ttk, messagebox

from modules.question_data import clean_question_marks
from modules.window_size import fit_geometry, lock_min_width_to_content

def _add_chapter_row(dialog, chapter_choices, default_chapter, existing_chapter):
    """Shared by MCQItemDialog/TrueFalseItemDialog/MatchItemDialog — only
    added when chapter_choices is given (both Quiz Maker and Assignment
    Maker pass it). Returns the StringVar so _on_save can read it back."""
    row = tk.Frame(dialog)
    row.pack(fill="x", padx=10, pady=(6, 0))
    tk.Label(row, text="Chapter:", width=14, anchor="w").pack(side="left")
    value = str(existing_chapter if existing_chapter is not None else (default_chapter or 1))
    chapter_var = tk.StringVar(value=value)
    ttk.Combobox(row, textvariable=chapter_var, state="readonly",
                 values=[str(c) for c in chapter_choices], width=6).pack(side="left")
    return chapter_var


def _add_marks_row(dialog, existing, show_marks):
    """Shared by MCQItemDialog/TrueFalseItemDialog/MatchItemDialog. A question is worth 1 mark unless
    set here. Only Quiz Maker shows it (assignments still score every question as 1). Returns the
    StringVar, or None when hidden."""
    if not show_marks:
        return None
    row = tk.Frame(dialog)
    row.pack(fill="x", padx=10, pady=(6, 0))
    tk.Label(row, text="Marks:", width=14, anchor="w").pack(side="left")
    marks_var = tk.StringVar(value=str(clean_question_marks((existing or {}).get("marks", 1))))
    tk.Spinbox(row, from_=0.5, to=100, increment=0.5, width=6, textvariable=marks_var).pack(side="left")
    tk.Label(row, text="a right answer gets all of them", fg="#666").pack(side="left", padx=8)
    marks_var.bonus_var = _add_bonus_check(dialog, existing)
    return marks_var


def _add_bonus_check(dialog, existing):
    """"Bonus question": what it earns adds to the score, nothing is added to the total (so missing it costs nothing)."""
    bonus_var = tk.BooleanVar(value=bool((existing or {}).get("bonus")))
    tk.Checkbutton(dialog, variable=bonus_var,
                   text="Bonus question: adds to the score, not to the total (missing it costs nothing)").pack(anchor="w", padx=10)
    return bonus_var


def _apply_marks(result, marks_var, existing=None):
    """Writes "marks" into a saved question (left out when it is 1, the default)."""
    if marks_var is None:
        if existing and existing.get("marks") not in (None, 1):   # edited where the field is hidden: keep it
            result["marks"] = existing["marks"]
        if existing and existing.get("bonus"):
            result["bonus"] = True
        return result
    m = clean_question_marks(marks_var.get())
    if m != 1:
        result["marks"] = m
    if getattr(marks_var, "bonus_var", None) is not None and marks_var.bonus_var.get():
        result["bonus"] = True
    return result


class MCQItemDialog(tk.Toplevel):
    """Add/edit one multiple-choice graded question. Checkboxes (not a
    single radio) so more than one choice can be marked correct."""

    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("Multiple choice question")
        self.result = None
        fit_geometry(self, 560, 560, min_w=380, min_h=400)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Question text (HTML ok, e.g. <code>...</code>)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Choices \u2014 check every box that's a correct answer:").pack(anchor="w", **pad)
        self.choices_frame = tk.Frame(self)
        self.choices_frame.pack(fill="both", expand=True, **pad)
        self.choice_rows = []  # list of (correct_var, text_var, row_frame)

        add_row = tk.Frame(self)
        add_row.pack(fill="x", padx=10)
        tk.Button(add_row, text="+ Add choice", command=self._add_choice_row).pack(side="left")

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            options = existing.get("options", ["", ""])
            correct = set(existing.get("correct", []))
            for i, opt in enumerate(options):
                self._add_choice_row(text=opt, checked=(i in correct))
            self.explain_text.insert("1.0", existing.get("explain", ""))
        else:
            self._add_choice_row()
            self._add_choice_row()

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _add_choice_row(self, text="", checked=False):
        row = tk.Frame(self.choices_frame)
        row.pack(fill="x", pady=2)
        correct_var = tk.BooleanVar(value=checked)
        tk.Checkbutton(row, variable=correct_var).pack(side="left")
        text_var = tk.StringVar(value=text)
        tk.Entry(row, textvariable=text_var).pack(side="left", fill="x", expand=True)
        tk.Button(row, text="\u2212", width=2, command=lambda: self._remove_choice_row(row)).pack(side="left", padx=(4, 0))
        self.choice_rows.append((correct_var, text_var, row))

    def _remove_choice_row(self, row):
        if len(self.choice_rows) <= 2:
            messagebox.showinfo("Minimum 2 choices", "A multiple choice question needs at least 2 choices.", parent=self)
            return
        self.choice_rows = [r for r in self.choice_rows if r[2] is not row]
        row.destroy()

    def _on_save(self):
        q = self.q_text.get("1.0", "end").strip()
        if not q:
            messagebox.showerror("Missing question", "Enter the question text.", parent=self)
            return
        options = [tv.get().strip() for _, tv, _ in self.choice_rows]
        if any(not o for o in options):
            messagebox.showerror("Missing choice", "All choice fields must be filled in.", parent=self)
            return
        correct = [i for i, (cv, _, _) in enumerate(self.choice_rows) if cv.get()]
        if not correct:
            messagebox.showerror("No correct answer", "Check at least one choice as correct.", parent=self)
            return
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "mcq", "prompt": q, "options": options, "correct": correct, "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


class TrueFalseItemDialog(tk.Toplevel):
    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("True / False question")
        self.result = None
        fit_geometry(self, 480, 380, min_w=360, min_h=320)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Statement (HTML ok)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Correct answer:").pack(anchor="w", **pad)
        self.correct_var = tk.StringVar(value="")
        radio_row = tk.Frame(self)
        radio_row.pack(anchor="w", padx=10)
        tk.Radiobutton(radio_row, text="True", variable=self.correct_var, value="True").pack(side="left")
        tk.Radiobutton(radio_row, text="False", variable=self.correct_var, value="False").pack(side="left", padx=10)

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            self.correct_var.set("True" if existing.get("correct") else "False")
            self.explain_text.insert("1.0", existing.get("explain", ""))

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_save(self):
        q = self.q_text.get("1.0", "end").strip()
        if not q:
            messagebox.showerror("Missing statement", "Enter the statement text.", parent=self)
            return
        if not self.correct_var.get():
            messagebox.showerror("No correct answer", "Choose True or False as the correct answer.", parent=self)
            return
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "truefalse", "prompt": q, "correct": self.correct_var.get() == "True", "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


class MatchItemDialog(tk.Toplevel):
    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("Matching question")
        self.result = None
        fit_geometry(self, 600, 520, min_w=420, min_h=380)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Instructions (HTML ok, e.g. \u201cMatch each term to its definition\u201d)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=2, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Rows \u2014 term on the left, its correct match on the right:").pack(anchor="w", **pad)
        header = tk.Frame(self)
        header.pack(fill="x", padx=10)
        tk.Label(header, text="Term", width=28, anchor="w").pack(side="left")
        tk.Label(header, text="Correct match", anchor="w").pack(side="left", fill="x", expand=True)

        self.rows_frame = tk.Frame(self)
        self.rows_frame.pack(fill="both", expand=True, **pad)
        self.row_vars = []  # list of (label_var, answer_var, row_frame)

        add_row = tk.Frame(self)
        add_row.pack(fill="x", padx=10)
        tk.Button(add_row, text="+ Add row", command=self._add_row).pack(side="left")

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=2, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            for row in existing.get("rows", []):
                self._add_row(label=row.get("label", ""), answer=row.get("correct", ""))
            self.explain_text.insert("1.0", existing.get("explain", ""))
        else:
            self._add_row()
            self._add_row()

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _add_row(self, label="", answer=""):
        row = tk.Frame(self.rows_frame)
        row.pack(fill="x", pady=2)
        label_var = tk.StringVar(value=label)
        tk.Entry(row, textvariable=label_var, width=28).pack(side="left")
        answer_var = tk.StringVar(value=answer)
        tk.Entry(row, textvariable=answer_var).pack(side="left", fill="x", expand=True, padx=(6, 0))
        tk.Button(row, text="\u2212", width=2, command=lambda: self._remove_row(row)).pack(side="left", padx=(4, 0))
        self.row_vars.append((label_var, answer_var, row))

    def _remove_row(self, row):
        if len(self.row_vars) <= 2:
            messagebox.showinfo("Minimum 2 rows", "A matching question needs at least 2 rows.", parent=self)
            return
        self.row_vars = [r for r in self.row_vars if r[2] is not row]
        row.destroy()

    def _on_save(self):
        prompt = self.q_text.get("1.0", "end").strip()
        if not prompt:
            messagebox.showerror("Missing instructions", "Enter the matching instructions.", parent=self)
            return
        rows = []
        for label_var, answer_var, _ in self.row_vars:
            label = label_var.get().strip()
            answer = answer_var.get().strip()
            if not label or not answer:
                messagebox.showerror("Incomplete row", "Every row needs both a term and its correct match.", parent=self)
                return
            rows.append({"label": label, "correct": answer})
        options = sorted(set(r["correct"] for r in rows))
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "match", "prompt": prompt, "rows": rows, "options": options, "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()
