"""
The "Bulk paste" window: paste many questions at once, with the format help beside the box.
"""

import tkinter as tk
from tkinter import ttk, messagebox

from modules import qlist
from modules.bulk_parser import GRADED_BULK_HELP, parse_bulk_graded_questions
from modules.window_size import fit_geometry

BULK_EXAMPLES = (
    ("Multiple choice", "Q: What does the def keyword do?\nA) Deletes a variable\nB) Starts a function definition *\n"
                        "C) Defines a class\nD) Imports a module\nE: def marks the start of a function definition.\n"),
    ("True/False", "TF: Python is a compiled language.\nCorrect: False\nE: Python is interpreted, not compiled.\n"),
    ("Matching", "MATCH: Match each term to its definition\n- Variable -> Stores a value\n- Loop -> Repeats code\n"
                 "- Function -> Named block of code\n"),
    ("Written", "WRITTEN: Explain the difference between a list and a tuple.\nMarks: 4\n"
                "Model: A list is mutable, a tuple is not.\n"),
    ("Chapter line", "Ch: 2\n"),
)


class GradedBulkDialog(tk.Toplevel):
    """Paste several questions at once instead of clicking through one at a time. Results land in the same list
    the +Multiple choice / +True-False / +Matching / +Written buttons fill, so it is a shortcut into the visual
    editor, not a separate storage format.

    Layout: the paste box on the left; the format help on the right in its own scrolling panel (it is long, and
    used to run off the bottom of the screen) that can be hidden; "insert an example" buttons; and a live line
    that says what will be added as you type."""

    def __init__(self, parent, current_chapter=None):
        super().__init__(parent)
        self.title("Bulk paste questions")
        self.result = None
        self.current_chapter = current_chapter
        fit_geometry(self, 1060, 680, min_w=640, min_h=420)
        self.resizable(True, True)

        head = tk.Frame(self)
        head.pack(fill="x", padx=14, pady=(12, 4))
        tk.Label(head, text="Paste your questions", font=("TkDefaultFont", 12, "bold"), anchor="w").pack(side="left")
        self.help_btn = tk.Button(head, text="Hide format help \u25b8", command=self._toggle_help)
        self.help_btn.pack(side="right")

        body = tk.Frame(self)
        body.pack(fill="both", expand=True, padx=14)
        self.left = tk.Frame(body)
        self.left.pack(side="left", fill="both", expand=True)
        tk.Label(self.left, text="One block per question, separated by a blank line. Questions before the first "
                                 "\u201cCh: N\u201d line get the chapter chosen on the page.",
                 fg="gray30", font=("TkDefaultFont", 8), anchor="w", justify="left", wraplength=560).pack(fill="x",
                                                                                                  pady=(0, 4))
        box = tk.Frame(self.left)
        box.pack(fill="both", expand=True)
        self.text = tk.Text(box, height=16, wrap="word", undo=True, autoseparators=True, maxundo=-1,
                            font=("Consolas", 10))
        sb = ttk.Scrollbar(box, orient="vertical", command=self.text.yview)
        self.text.configure(yscrollcommand=sb.set)
        self.text.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        ex = tk.Frame(self.left)
        ex.pack(fill="x", pady=(6, 0))
        tk.Label(ex, text="Insert an example:", fg="gray30", font=("TkDefaultFont", 8)).pack(side="left", padx=(0, 6))
        for label, snippet in BULK_EXAMPLES:
            tk.Button(ex, text=label, command=lambda t=snippet: self._insert_example(t)).pack(side="left", padx=(0, 4))

        self.right = tk.Frame(body, width=420)
        self.right.pack(side="right", fill="y", padx=(14, 0))
        self.right.pack_propagate(False)
        tk.Label(self.right, text="Format help", font=("TkDefaultFont", 10, "bold"), anchor="w").pack(fill="x",
                                                                                                    pady=(0, 4))
        hbox = tk.Frame(self.right)
        hbox.pack(fill="both", expand=True)
        help_text = tk.Text(hbox, wrap="word", font=("TkDefaultFont", 9), height=10, cursor="arrow")
        hsb = ttk.Scrollbar(hbox, orient="vertical", command=help_text.yview)
        help_text.configure(yscrollcommand=hsb.set)
        help_text.insert("1.0", GRADED_BULK_HELP)
        help_text.configure(state="disabled")
        help_text.pack(side="left", fill="both", expand=True)
        hsb.pack(side="right", fill="y")
        self.help_text = help_text

        foot = tk.Frame(self)
        foot.pack(fill="x", padx=14, pady=12)
        self.preview_var = tk.StringVar(value="Nothing recognised yet.")
        tk.Label(foot, textvariable=self.preview_var, anchor="w", font=("TkDefaultFont", 9, "bold")).pack(side="left")
        tk.Button(foot, text="Add questions", command=self._on_add).pack(side="right", padx=(6, 0))
        tk.Button(foot, text="Cancel", command=self.destroy).pack(side="right")

        self._preview_job = None
        self.text.bind("<KeyRelease>", lambda _e: self._schedule_preview())
        self.text.bind("<<Paste>>", lambda _e: self.after(50, self._schedule_preview))
        self.text.focus_set()

        self.transient(parent)
        self.grab_set()

    def _toggle_help(self):
        if self.right.winfo_manager():
            self.right.pack_forget()
            self.help_btn.configure(text="Show format help \u25c2")
        else:
            self.right.pack(side="right", fill="y", padx=(14, 0))
            self.help_btn.configure(text="Hide format help \u25b8")

    def _insert_example(self, snippet):
        current = self.text.get("1.0", "end").rstrip("\n")
        sep = "\n\n" if current.strip() else ""
        self.text.insert("end", sep + snippet if current else snippet)
        self.text.see("end")
        self._schedule_preview()

    def _schedule_preview(self):
        if self._preview_job:
            self.after_cancel(self._preview_job)
        self._preview_job = self.after(350, self._update_preview)

    def _update_preview(self):
        self._preview_job = None
        try:
            items = parse_bulk_graded_questions(self.text.get("1.0", "end"), current_chapter=self.current_chapter)
        except Exception:                      # half-typed text: say nothing rather than fail
            items = []
        if not items:
            self.preview_var.set("Nothing recognised yet — see the format help for the shapes it reads."
                                 if self.text.get("1.0", "end").strip() else "Nothing recognised yet.")
            return
        self.preview_var.set("Will add: " + qlist.summary(items))

    def _on_add(self):
        items = parse_bulk_graded_questions(self.text.get("1.0", "end"), current_chapter=self.current_chapter)
        if not items:
            messagebox.showerror("Nothing parsed", "No valid questions were found in that text.", parent=self)
            return
        no_model = [it for it in items if it.get("type") == "written" and not it.get("model_answer")]
        if no_model:
            messagebox.showwarning(
                "Written question without a model answer",
                "{} written question(s) have no \"Model:\" line. They are added, but the grading page will "
                "have nothing to compare against until you edit them and add one.".format(len(no_model)), parent=self)
        self.result = items
        self.destroy()
