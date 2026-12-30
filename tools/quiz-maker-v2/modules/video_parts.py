"""The "Parts..." window: one lesson video split into several parts (title + link each, in order).

The list is loaded from the server and saved back whole (admin_set_video_parts), so adding, renaming, moving and
removing a part are all the same Save. All parts share the lesson's one lock and one access.
"""
import tkinter as tk
from tkinter import messagebox

from modules import background, common, drive_bridge, theme
from modules import video_slots, window_size

MAX_PARTS = 20


class PartsDialog(tk.Toplevel):
    def __init__(self, parent, web_app_url, admin_token, lesson_key, title, index_path, on_saved=None):
        super().__init__(parent)
        self.title("Video parts: {}".format(title))
        self._cfg = (web_app_url, admin_token)
        self._parent, self._lesson_key, self._lesson_title = parent, lesson_key, title
        self._index_path, self._on_saved = index_path, on_saved
        self.rows = []       # [(title StringVar, url StringVar)]
        window_size.fit_geometry(self, 820, 460, min_w=620, min_h=320)

        tk.Label(self, text="Students see these parts as a list above the player, in this order. One lock, one payment, "
                            "one quiz and one assignment cover all of them. A title is optional (\u201cPart 2\u201d is "
                            "shown without one).", justify="left", anchor="w", wraplength=780).pack(fill="x", padx=14, pady=(12, 6))
        self.body = tk.Frame(self)
        self.body.pack(fill="both", expand=True, padx=14)
        self.status_var = tk.StringVar(value="Loading the parts\u2026")
        tk.Label(self, textvariable=self.status_var, anchor="w").pack(fill="x", padx=14)
        foot = tk.Frame(self)
        foot.pack(fill="x", padx=14, pady=12)
        self.add_btn = tk.Button(foot, text="+ Add a part", command=self.add, state="disabled")
        self.add_btn.pack(side="left")
        self.save_btn = tk.Button(foot, text="Save parts", command=self.save, state="disabled")
        self.save_btn.pack(side="right")
        tk.Button(foot, text="Cancel", command=self.destroy).pack(side="right", padx=6)
        self.transient(parent)
        self.grab_set()
        # Nothing can be saved until the current list has been read, so a failed read never wipes the parts.
        if background.run_in_background(parent, lambda job: drive_bridge.get_video(*self._cfg, lesson_key, "lesson"),
                                        self._loaded, self._load_failed, name="Reading the video parts") is None:
            self.status_var.set("Another task is still running. Close this window and try again when it is done.")

    def _loaded(self, row):
        if not self.winfo_exists():
            return
        row = row or {}
        parts = row.get("parts") or ([{"title": "", "embed_url": row["embed_url"]}] if row.get("embed_url") else [])
        self.set_parts([(p.get("title", ""), p.get("embed_url", "")) for p in parts] or [("", "")])
        self.status_var.set("")
        self.save_btn.config(state="normal")

    def _load_failed(self, e):
        if self.winfo_exists():
            self.status_var.set("Couldn't read the parts: {}".format(e))

    def set_parts(self, parts):
        self.rows = [(tk.StringVar(value=t), tk.StringVar(value=u)) for t, u in parts]
        self._draw()

    def parts(self):
        return [(" ".join(t.get().split()), u.get().strip()) for t, u in self.rows]

    def add(self):
        self.rows.append((tk.StringVar(), tk.StringVar()))
        self._draw()

    def move(self, i, step):
        j = i + step
        if 0 <= j < len(self.rows):
            self.rows[i], self.rows[j] = self.rows[j], self.rows[i]
            self._draw()

    def remove(self, i):
        del self.rows[i]
        self._draw()

    def _draw(self):
        for w in self.body.winfo_children():
            w.destroy()
        self.body.columnconfigure(1, weight=1)
        self.body.columnconfigure(2, weight=2)
        tk.Label(self.body, text="Title", anchor="w").grid(row=0, column=1, sticky="w")
        tk.Label(self.body, text="YouTube or Vimeo link", anchor="w").grid(row=0, column=2, sticky="w", padx=6)
        n = len(self.rows)
        for i, (title, url) in enumerate(self.rows):
            tk.Label(self.body, text=str(i + 1), width=3).grid(row=i + 1, column=0)
            tk.Entry(self.body, textvariable=title).grid(row=i + 1, column=1, sticky="ew", pady=2)
            tk.Entry(self.body, textvariable=url).grid(row=i + 1, column=2, sticky="ew", padx=6, pady=2)
            for col, text, cmd, on in ((3, "Up", lambda i=i: self.move(i, -1), i > 0),
                                       (4, "Down", lambda i=i: self.move(i, 1), i < n - 1),
                                       (5, "Remove", lambda i=i: self.remove(i), n > 1)):
                tk.Button(self.body, text=text, command=cmd, state="normal" if on else "disabled").grid(
                    row=i + 1, column=col, padx=2, pady=2)
        self.add_btn.config(state="normal" if n < MAX_PARTS else "disabled")

    def save(self):
        parts = self.parts()
        empty = [i + 1 for i, (_t, u) in enumerate(parts) if not u]
        if empty:
            messagebox.showerror("A link is missing", "Part {} has no video link. Paste one, or remove the part.".format(empty[0]),
                                 parent=self)
            return
        self.status_var.set("Saving\u2026")
        if background.run_in_background(
                self._parent, lambda job: video_slots.set_lesson_video_parts(
                    *self._cfg, self._lesson_key, parts, self._lesson_title, self._index_path),
                self._saved, self._save_failed, name="Saving the video parts", disable=[self.save_btn, self.add_btn]) is None:
            self.status_var.set("Another task is still running. Try again when it is done.")

    def _saved(self, saved):
        if self._on_saved:
            self._on_saved(saved)
        theme.notify(self._parent, "Done", "Saved {} part{} for this lesson.{}".format(
            len(saved["parts"]), "" if len(saved["parts"]) == 1 else "s",
            " Locked for students until you open it from the dashboard." if saved.get("locked") else ""))
        if self.winfo_exists():
            self.destroy()

    def _save_failed(self, e):
        if self.winfo_exists():
            self.status_var.set("Not saved.")
            messagebox.showerror("Parts not saved", str(e), parent=self)


def open_parts(parent, lesson_key, title, index_path, on_saved=None):
    """Open the window, or explain why it can't. Returns the dialog or None."""
    cfg = common.get_drive_config(common.load_config())
    if not (cfg["web_app_url"] and cfg["admin_token"]):
        messagebox.showerror("Drive bridge not set", "A lesson in parts needs the Drive bridge (Settings \u2192 Drive bridge).")
        return None
    return PartsDialog(parent, cfg["web_app_url"], cfg["admin_token"], lesson_key, title, index_path, on_saved)
