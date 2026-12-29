"""
The windows for deleting a lesson, bringing one back, and emptying the trash.
"""

import tkinter as tk
from tkinter import messagebox

from modules import trash, window_size


class DeleteConfirmDialog(tk.Toplevel):
    def __init__(self, parent, subject_slug, lesson_slug):
        super().__init__(parent)
        self.title("Delete lesson?")
        self.confirmed = False
        window_size.fit_geometry(self, 460, 280, min_w=360, min_h=260)
        self.resizable(True, True)

        pad = {"padx": 14, "pady": 6}
        warn = ("This removes:\n\n"
                "  {}/{}/\n"
                "  (index.html, quiz.html, assignment.html, attachments.json)\n\n"
                "and its card from {}/index.html.\n\n"
                "It's moved to a _deleted-lessons/ folder next to your site "
                "(not published, not permanently erased) — not hard-deleted.\n"
                "Anything already uploaded to Drive is not touched.").format(
                    subject_slug, lesson_slug, subject_slug)
        tk.Label(self, text=warn, justify="left", anchor="w", wraplength=420).pack(fill="x", **pad)

        tk.Label(self, text='Type the lesson name ("{}") to confirm:'.format(lesson_slug),
                 anchor="w").pack(fill="x", padx=14)
        self.confirm_var = tk.StringVar()
        entry = tk.Entry(self, textvariable=self.confirm_var)
        entry.pack(fill="x", padx=14, pady=(2, 10))
        entry.focus_set()

        self.lesson_slug = lesson_slug
        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=8, padx=14)
        self.delete_btn = tk.Button(btn_row, text="Delete", command=self._on_confirm,
                                     state="disabled", fg="#8a1f1f")
        self.delete_btn.pack(side="right")
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right", padx=6)

        self.confirm_var.trace_add("write", self._on_type)

        window_size.lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_type(self, *_args):
        matches = self.confirm_var.get().strip() == self.lesson_slug
        self.delete_btn.config(state=("normal" if matches else "disabled"))

    def _on_confirm(self):
        self.confirmed = True
        self.destroy()


class RecoverDialog(tk.Toplevel):
    def __init__(self, parent, site_root):
        super().__init__(parent)
        self.title("Recover a deleted lesson")
        self.result = None
        window_size.fit_geometry(self, 560, 420, min_w=420, min_h=320)
        self.resizable(True, True)

        entries = trash.list_deleted_lessons(site_root)
        self.entries = entries

        if not entries:
            tk.Label(self, text="Nothing in _deleted-lessons/ — trash is empty.",
                     anchor="w").pack(fill="x", padx=14, pady=20)
            tk.Button(self, text="Close", command=self.destroy).pack(pady=10)
            self.transient(parent)
            self.grab_set()
            return

        tk.Label(self, text="Select a deleted lesson to move back into the site:",
                 anchor="w").pack(fill="x", padx=14, pady=(12, 4))

        list_frame = tk.Frame(self)
        list_frame.pack(fill="both", expand=True, padx=14, pady=4)
        self.listbox = tk.Listbox(list_frame)
        self.listbox.pack(side="left", fill="both", expand=True)
        scrollbar = tk.Scrollbar(list_frame, command=self.listbox.yview)
        scrollbar.pack(side="right", fill="y")
        self.listbox.config(yscrollcommand=scrollbar.set)

        for e in entries:
            self.listbox.insert("end", "{}/{}  —  deleted {}".format(
                e["subject"], e["lesson"], e["deleted_at"] or "unknown time"))

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", padx=14, pady=10)
        tk.Button(btn_row, text="Recover", command=self._on_recover).pack(side="right")
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right", padx=6)

        window_size.lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_recover(self):
        sel = self.listbox.curselection()
        if not sel:
            messagebox.showinfo("No selection", "Select a lesson to recover.", parent=self)
            return
        self.result = self.entries[sel[0]]["name"]
        self.destroy()


class EmptyTrashDialog(tk.Toplevel):
    def __init__(self, parent, site_root):
        super().__init__(parent)
        self.title("Empty trash")
        self.confirmed = False
        window_size.fit_geometry(self, 440, 220, min_w=360, min_h=200)

        entries = trash.list_deleted_lessons(site_root)
        msg = ("{} lesson(s) currently in _deleted-lessons/.\n\n"
               "This PERMANENTLY deletes them — unlike the lesson delete "
               "above, there is no recovery after this.").format(len(entries))
        tk.Label(self, text=msg, justify="left", anchor="w", wraplength=400).pack(
            fill="x", padx=14, pady=14)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", padx=14, pady=10)
        tk.Button(btn_row, text="Empty trash permanently", command=self._on_confirm,
                  fg="#8a1f1f", state=("normal" if entries else "disabled")).pack(side="right")
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right", padx=6)

        window_size.lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_confirm(self):
        self.confirmed = True
        self.destroy()
