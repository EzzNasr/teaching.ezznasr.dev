"""
The "Open an existing lesson" card: list, preview, delete, recover, empty the trash, and start a new lesson.
"""

import os
import webbrowser
from tkinter import messagebox

from modules import theme, lesson_paths, preview_server, trash
from modules.trash_dialogs import DeleteConfirmDialog, RecoverDialog, EmptyTrashDialog


class QuizLessons:
    """Lesson actions of QuizTab."""

    def _refresh_lessons(self):
        self._fill_combo(self.delete_lesson_combo, self.delete_lesson_var, self._lessons_in_group())

    def _selected_lesson(self):
        """(site_root, subject_slug, group_relpath, lesson_slug, lesson_dir) of the lesson picked in "Open an
        existing lesson", or None after telling the user what is missing."""
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings \u2192 Site folder, Ctrl+,).")
            return None
        lesson_slug = self.delete_lesson_var.get().strip()
        if not lesson_slug:
            messagebox.showinfo("No lesson selected", "Pick a lesson in \u201cOpen an existing lesson\u201d first.")
            return None
        subject_slug, group_relpath = self._subject_slug(), self._group_relpath()
        return (site_root, subject_slug, group_relpath, lesson_slug,
                os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug))

    def _delete_lesson(self):
        if self._teacher_refuses("Deleting a lesson"):
            return
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return
        lesson_slug = self.delete_lesson_var.get().strip()
        if not lesson_slug:
            messagebox.showinfo("No lesson selected", "Pick a lesson to delete first.")
            return
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()

        dlg = DeleteConfirmDialog(self, subject_slug, lesson_slug)
        self.wait_window(dlg)
        if not dlg.confirmed:
            return

        try:
            moved_to = trash.delete_lesson(site_root, subject_slug, group_relpath, lesson_slug)
        except FileNotFoundError:
            messagebox.showerror("Not found", "That lesson folder no longer exists.")
            self._refresh_lessons()
            return
        except OSError as e:
            messagebox.showerror("Delete failed", "Couldn't move the lesson folder:\n{}".format(e))
            return

        self._refresh_lessons()
        self.status_var.set("Deleted lesson {}/{}/{} — moved to {}".format(
            subject_slug, group_relpath, lesson_slug, moved_to))
        theme.notify(self, "Deleted", "Removed {}/{}/{} from the site.\n\nMoved to:\n{}".format(
            subject_slug, group_relpath, lesson_slug, moved_to))
        if self.on_lessons_changed:
            self.on_lessons_changed()

    def _preview_lesson(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return
        lesson_slug = self.delete_lesson_var.get().strip()
        if not lesson_slug:
            messagebox.showinfo("No lesson selected", "Pick a lesson to preview first.")
            return
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_dir = os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)
        if not os.path.isdir(lesson_dir):
            messagebox.showerror("Not found", "That lesson folder doesn't exist.")
            self._refresh_lessons()
            return

        try:
            base_url = preview_server.start_preview_server(site_root)
        except OSError as e:
            messagebox.showerror("Preview failed", "Couldn't start the local preview server:\n{}".format(e))
            return

        url = "{}/{}/".format(base_url, lesson_paths.lesson_url_path(subject_slug, group_relpath, lesson_slug))
        webbrowser.open(url)
        self.status_var.set("Previewing at " + url + " (served locally so /assets/... links resolve correctly)")

    def _new_lesson(self):
        if self._teacher_refuses("Starting a new lesson"):
            return
        if self.questions or self.lesson_name_var.get().strip():
            if not messagebox.askyesno("Clear form?",
                                        "This clears the lesson name, description, video, assignment prompt, "
                                        "and all questions currently in the form. Continue?"):
                return
        self._snapshot()
        self.lesson_name_var.set("")
        self._set_section("")
        self.lesson_desc_var.set("")
        self._set_time_limit(0)
        self.video_url_var.set("")
        self.quiz_solution_video_var.set("")
        self.include_assignment_var.set(True)
        self.assign_prompt_var.set("Paste your completed assignment below.")
        self.questions = []
        self._refresh_listbox()
        self._editing = None
        self._clear_dirty()
        self.status_var.set("Form cleared \u2014 ready for a new lesson.")

    def _recover_lesson(self):
        if self._teacher_refuses("Recovering a lesson"):
            return
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return

        dlg = RecoverDialog(self, site_root)
        self.wait_window(dlg)
        if not dlg.result:
            return

        try:
            subject_slug, lesson_slug = trash.recover_lesson(site_root, dlg.result)
        except FileExistsError as e:
            messagebox.showerror("Already exists", "A lesson already exists at that location:\n{}\n\n"
                                                     "Delete or rename it first.".format(e))
            return
        except (FileNotFoundError, ValueError, OSError) as e:
            messagebox.showerror("Recover failed", str(e))
            return

        self._refresh_lessons()
        self.status_var.set("Recovered {}/{} from trash.".format(subject_slug, lesson_slug))
        theme.notify(self, "Recovered", "{}/{} is back on the site.".format(subject_slug, lesson_slug))
        if self.on_lessons_changed:
            self.on_lessons_changed()

    def _empty_trash(self):
        if self._teacher_refuses("Emptying the trash"):
            return
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site folder first (Settings → Site folder, Ctrl+,).")
            return

        dlg = EmptyTrashDialog(self, site_root)
        self.wait_window(dlg)
        if not dlg.confirmed:
            return

        removed = trash.purge_deleted_lessons(site_root)
        self.status_var.set("Emptied trash — permanently removed {} lesson(s).".format(len(removed)))
        theme.notify(self, "Trash emptied",
                             "Permanently removed {} lesson(s) from _deleted-lessons/.".format(len(removed)))
