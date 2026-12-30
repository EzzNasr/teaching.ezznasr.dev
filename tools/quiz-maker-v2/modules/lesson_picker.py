"""
The Subject / Group / Lesson drop-downs, the same on the Lesson, Assignment and Attachment pages.
"""

import os

from modules import common, lesson_paths


class LessonPicker:
    """For a tab with site_root_var, subject_var, group_var, group_combo and _refresh_lessons()."""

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

    def _lessons_in_group(self):
        """The lesson folders of the chosen subject and group."""
        site_root = self.site_root_var.get().strip()
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        return lesson_paths.list_existing_lessons(site_root, subject_slug, group_relpath) if site_root else []

    @staticmethod
    def _fill_combo(combo, var, lessons):
        """Offer these lessons, keeping the chosen one when it is still there."""
        combo["values"] = lessons
        if lessons and var.get() not in lessons:
            var.set(lessons[0])
        elif not lessons:
            var.set("")

    def _lesson_dir(self):
        """The folder of the lesson in the "Lesson" box, or None (Assignment and Attachment pages)."""
        site_root = self.site_root_var.get().strip()
        subject_slug = self._subject_slug()
        group_relpath = self._group_relpath()
        lesson_slug = self.lesson_var.get().strip()
        if not (site_root and lesson_slug):
            return None
        return os.path.join(lesson_paths.group_dir(site_root, subject_slug, group_relpath), lesson_slug)
