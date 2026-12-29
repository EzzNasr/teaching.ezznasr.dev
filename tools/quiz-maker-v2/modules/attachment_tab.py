#!/usr/bin/env python3
"""
attachment_tab.py — Tab 3: Attachment Maker.

Uploads a local file to a predefined Google Drive folder (configured
server-side in apps_script/Code.gs — this app never sees or stores the
folder itself) through the Drive bridge Web App, then appends
{title, drive_file_id, type} to that lesson's attachments.json.

The lesson's index.html (see templates/lesson_index.html +
assets_templates/attachments.js) reads attachments.json at page-load
and renders each entry as an inline, proxied preview/download — the
student's browser only ever talks to your site and the Apps Script
Web App URL, never drive.google.com directly.
"""

import json
import os
import tkinter as tk
from tkinter import ttk, messagebox, filedialog

from modules import common, drive_bridge, background, theme
from modules import lesson_paths, widgets


def _msg(e):
    """The text for an error dialog: the bridge's own message, or the exception's type when it has none."""
    return str(e) or e.__class__.__name__


class AttachmentTab(ttk.Frame):
    def __init__(self, parent, site_root_var, status_var):
        super().__init__(parent)
        self.site_root_var = site_root_var
        self.status_var = status_var
        self.selected_file_path = tk.StringVar(value="")
        self._group_map = {}
        widgets.enable_clipboard_shortcuts(self)
        self._build_form()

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
        self.lesson_combo.bind("<<ComboboxSelected>>", lambda e: self._refresh_attachment_list())
        tk.Button(row2, text="Refresh", command=self._refresh_lessons).pack(side="left", padx=6)

        upload_frame = tk.LabelFrame(self, text="Upload a file")
        upload_frame.pack(fill="x", **pad)

        row3 = tk.Frame(upload_frame)
        row3.pack(fill="x", padx=8, pady=4)
        tk.Label(row3, text="File:", width=14, anchor="w").pack(side="left")
        tk.Entry(row3, textvariable=self.selected_file_path, state="readonly").pack(side="left", fill="x", expand=True)
        tk.Button(row3, text="Browse...", command=self._pick_file).pack(side="left", padx=6)

        row4 = tk.Frame(upload_frame)
        row4.pack(fill="x", padx=8, pady=4)
        tk.Label(row4, text="Display title:", width=14, anchor="w").pack(side="left")
        self.title_var = tk.StringVar()
        tk.Entry(row4, textvariable=self.title_var).pack(side="left", fill="x", expand=True)

        btn_row = tk.Frame(upload_frame)
        btn_row.pack(fill="x", padx=8, pady=8)
        self.upload_btn = tk.Button(btn_row, text="Upload to Drive & add to lesson",
                                     command=self._upload, font=("TkDefaultFont", 10, "bold"))
        self.upload_btn.pack(fill="x")
        tk.Label(upload_frame,
                 text="Uses the Drive bridge set up in Settings. The file lands in the "
                      "attachments folder set in Code.gs — students see it embedded on the lesson page, "
                      "never a drive.google.com link.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left").pack(anchor="w", padx=8, pady=(0, 6))

        list_frame = tk.LabelFrame(self, text="Attachments already on this lesson")
        list_frame.pack(fill="both", expand=True, **pad)
        inner = tk.Frame(list_frame)
        inner.pack(fill="both", expand=True, padx=8, pady=6)
        self.attach_listbox = tk.Listbox(inner)
        self.attach_listbox.pack(side="left", fill="both", expand=True)
        scrollbar = tk.Scrollbar(inner, command=self.attach_listbox.yview)
        scrollbar.pack(side="right", fill="y")
        self.attach_listbox.config(yscrollcommand=scrollbar.set)

        list_btn_row = tk.Frame(list_frame)
        list_btn_row.pack(fill="x", padx=8, pady=(0, 4))
        self.replace_btn = tk.Button(list_btn_row, text="Replace selected file...", command=self._replace_selected)
        self.replace_btn.pack(side="left")
        self.delete_btn = tk.Button(list_btn_row, text="Delete selected (Drive + list)",
                                     command=self._delete_selected, fg="#8b1a1a")
        self.delete_btn.pack(side="left", padx=6)
        tk.Button(list_btn_row, text="Remove from list only (leaves file in Drive)",
                  command=self._remove_selected).pack(side="left")
        tk.Label(list_frame,
                 text="\u201cReplace\u201d re-uploads a new file into the same slot (same title/position) and "
                      "trashes the old Drive file \u2014 use this after re-syncing a changed document. "
                      "\u201cDelete\u201d trashes the file in Drive and removes it from this lesson's list in one "
                      "step.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left", wraplength=560).pack(anchor="w", padx=8, pady=(0, 8))

        self._refresh_groups()

    # -- helpers ----------------------------------------------------------

    def _subject_slug(self):
        label = self.subject_var.get()
        for slug, name in common.SUBJECTS:
            if name == label:
                return slug
        return common.slugify(label)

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

    def _attachments_path(self):
        lesson_dir = self._lesson_dir()
        return os.path.join(lesson_dir, "attachments.json") if lesson_dir else None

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
        self._refresh_attachment_list()

    def _load_attachments(self):
        path = self._attachments_path()
        if not path or not os.path.exists(path):
            return []
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []

    def _save_attachments(self, items):
        path = self._attachments_path()
        if not path:
            return
        with open(path, "w", encoding="utf-8") as f:
            json.dump(items, f, indent=2)

    def _refresh_attachment_list(self):
        self.attach_listbox.delete(0, "end")
        for item in self._load_attachments():
            self.attach_listbox.insert("end", "{}  ({})".format(item.get("title", "untitled"), item.get("type", "?")))

    def _pick_file(self):
        path = filedialog.askopenfilename(title="Choose a file to attach")
        if path:
            self.selected_file_path.set(path)
            if not self.title_var.get().strip():
                self.title_var.set(os.path.splitext(os.path.basename(path))[0])

    # -- upload -------------------------------------------------------------

    def _upload(self):
        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first (generate it in the "
                                                         "Quiz & lesson section if it doesn't exist yet).")
            return

        file_path = self.selected_file_path.get().strip()
        if not file_path or not os.path.isfile(file_path):
            messagebox.showerror("No file chosen", "Pick a file to upload first.")
            return

        title = self.title_var.get().strip() or os.path.basename(file_path)

        drive_cfg = self._drive_cfg_or_error()
        if not drive_cfg:
            return

        subject_slug = self._subject_slug()
        lesson_slug = self.lesson_var.get().strip()

        # The upload runs off the Tk thread; the result comes back through modules/background.py.
        job = background.run_in_background(
            self, lambda job: drive_bridge.upload_attachment(
                drive_cfg["web_app_url"], drive_cfg["admin_token"], subject_slug, lesson_slug, file_path, title),
            lambda result: self._on_upload_done(result, file_path, title),
            lambda e: self._on_upload_failed(_msg(e)),
            name="Uploading " + os.path.basename(file_path) + " to Drive")
        if job is None:
            return                      # another job is still running (the status bar says which)
        self.upload_btn.config(state="disabled", text="Uploading...")
        self.status_var.set("Uploading " + os.path.basename(file_path) + " to Drive...")

    def _on_upload_done(self, result, file_path, title):
        self.upload_btn.config(state="normal", text="Upload to Drive & add to lesson")
        ext = os.path.splitext(file_path)[1].lower().lstrip(".")
        items = self._load_attachments()
        items.append({
            "title": title,
            "drive_file_id": result.get("file_id"),
            "type": ext or "file",
        })
        self._save_attachments(items)
        self._refresh_attachment_list()
        self.selected_file_path.set("")
        self.title_var.set("")
        self.status_var.set("Uploaded and added \"{}\" to {}/{}/attachments.json".format(
            title, self._subject_slug(), self.lesson_var.get()))
        theme.notify(self, "Uploaded", "\"{}\" is now attached to this lesson.".format(title))

    def _on_upload_failed(self, error_message):
        self.upload_btn.config(state="normal", text="Upload to Drive & add to lesson")
        self.status_var.set("Upload failed.")
        messagebox.showerror("Upload failed", error_message)

    def _drive_cfg_or_error(self):
        drive_cfg = common.get_drive_config(common.load_config())
        if not drive_cfg["web_app_url"] or not drive_cfg["admin_token"]:
            messagebox.showerror("Drive bridge not configured",
                                  "Set the Drive bridge Web App URL and admin token first (Settings → Drive bridge; "
                                  "see apps_script/Code.gs for deployment steps).")
            return None
        return drive_cfg

    def _set_list_buttons_busy(self, busy, label=None):
        state = "disabled" if busy else "normal"
        self.replace_btn.config(state=state)
        self.delete_btn.config(state=state)
        if busy and label:
            self.status_var.set(label)

    def _remove_selected(self):
        sel = self.attach_listbox.curselection()
        if not sel:
            messagebox.showinfo("No selection", "Select an attachment to remove.")
            return
        idx = sel[0]
        items = self._load_attachments()
        if 0 <= idx < len(items):
            removed = items.pop(idx)
            self._save_attachments(items)
            self._refresh_attachment_list()
            self.status_var.set("Removed \"{}\" from this lesson's list. (The file itself still exists "
                                 "in Drive — delete it there separately if you want it gone entirely.)".format(
                                     removed.get("title", "")))

    def _delete_selected(self):
        sel = self.attach_listbox.curselection()
        if not sel:
            messagebox.showinfo("No selection", "Select an attachment to delete.")
            return
        idx = sel[0]
        items = self._load_attachments()
        if not (0 <= idx < len(items)):
            return
        item = items[idx]
        title = item.get("title", "untitled")
        file_id = item.get("drive_file_id")

        if not messagebox.askyesno("Delete attachment",
                                    "Trash \"{}\" in Drive and remove it from this lesson? "
                                    "This can't be undone from here.".format(title)):
            return

        drive_cfg = self._drive_cfg_or_error()
        if not drive_cfg:
            return

        def task(job):
            if file_id:
                drive_bridge.delete_attachment(drive_cfg["web_app_url"], drive_cfg["admin_token"], file_id)

        if background.run_in_background(self, task, lambda _r: self._on_delete_done(idx, title),
                                        lambda e: self._on_delete_failed(_msg(e)),
                                        name="Deleting \"{}\"".format(title)) is None:
            return
        self._set_list_buttons_busy(True, "Deleting \"{}\"...".format(title))

    def _on_delete_done(self, idx, title):
        self._set_list_buttons_busy(False)
        items = self._load_attachments()
        if 0 <= idx < len(items):
            items.pop(idx)
            self._save_attachments(items)
        self._refresh_attachment_list()
        self.status_var.set("Deleted \"{}\" from Drive and this lesson's list.".format(title))

    def _on_delete_failed(self, error_message):
        self._set_list_buttons_busy(False)
        self.status_var.set("Delete failed.")
        messagebox.showerror("Delete failed", error_message)

    def _replace_selected(self):
        sel = self.attach_listbox.curselection()
        if not sel:
            messagebox.showinfo("No selection", "Select an attachment to replace.")
            return
        idx = sel[0]
        items = self._load_attachments()
        if not (0 <= idx < len(items)):
            return
        item = items[idx]
        title = item.get("title", "untitled")
        old_file_id = item.get("drive_file_id")

        new_path = filedialog.askopenfilename(title="Choose the updated file for \"{}\"".format(title))
        if not new_path:
            return

        drive_cfg = self._drive_cfg_or_error()
        if not drive_cfg:
            return

        lesson_dir = self._lesson_dir()
        if not lesson_dir or not os.path.isdir(lesson_dir):
            messagebox.showerror("No lesson selected", "Pick a subject and lesson first.")
            return

        subject_slug = self._subject_slug()
        lesson_slug = self.lesson_var.get().strip()

        def task(job):
            result = drive_bridge.upload_attachment(
                drive_cfg["web_app_url"], drive_cfg["admin_token"],
                subject_slug, lesson_slug, new_path, title)
            # Upload first, then trash the old file — if the upload
            # fails, the lesson keeps its working attachment instead
            # of ending up with neither.
            if old_file_id:
                try:
                    drive_bridge.delete_attachment(drive_cfg["web_app_url"], drive_cfg["admin_token"], old_file_id)
                except drive_bridge.DriveBridgeError:
                    pass  # new file is already live; a stale old one in Drive trash isn't worth failing over
            return result

        if background.run_in_background(self, task, lambda result: self._on_replace_done(idx, result, new_path, title),
                                        lambda e: self._on_replace_failed(_msg(e)),
                                        name="Replacing \"{}\"".format(title)) is None:
            return
        self._set_list_buttons_busy(True, "Replacing \"{}\"...".format(title))

    def _on_replace_done(self, idx, result, new_path, title):
        self._set_list_buttons_busy(False)
        ext = os.path.splitext(new_path)[1].lower().lstrip(".")
        items = self._load_attachments()
        if 0 <= idx < len(items):
            items[idx]["drive_file_id"] = result.get("file_id")
            items[idx]["type"] = ext or "file"
            self._save_attachments(items)
        self._refresh_attachment_list()
        self.status_var.set("Replaced \"{}\" with the new file \u2014 same slot on the lesson page.".format(title))
        theme.notify(self, "Replaced", "\"{}\" now points at the newly uploaded file.".format(title))

    def _on_replace_failed(self, error_message):
        self._set_list_buttons_busy(False)
        self.status_var.set("Replace failed.")
        messagebox.showerror("Replace failed", error_message)
