"""
The hub's pages: building them and their sidebar entries, switching between them, keyboard shortcuts, and keeping
the same lesson selected from page to page.
"""

import tkinter as tk
from tkinter import ttk

from modules import common, theme
from modules import teacher_mode
from modules.settings_window import SettingsPage
from modules.quiz_tab import QuizTab
from modules.assignment_tab import AssignmentTab
from modules.attachment_tab import AttachmentTab
from modules.tags_tab import TagsTab
from modules.wa_phone_tab import WaPhoneTab


# The hub's pages: (key, sidebar group, icon, title, subtitle). Ctrl+1 … Ctrl+7 follow this order.
PAGES = (
    ("lesson", "LESSON", "\u270e", "Lesson", "Open a lesson to edit, or start a new one: its name, description, video "
                                          "and assignment page."),
    ("attachments", "LESSON", "\u21ea", "Attachments", "Upload files to your Drive and show them on a lesson page."),
    ("quiz", "LESSON", "\u2611", "Quiz", "The lesson's quiz questions and quiz-page video, then Generate lesson files."),
    ("assignment", "LESSON", "\u270d", "Assignment", "How students submit, the description, graded questions and videos."),
    ("tags", "LESSON", "#", "Lesson tags", "Chapter and term tags on grade 1 and 2 lessons, for the subscriptions."),
    ("whatsapp", "TOOLS", "\u260e", "WhatsApp phone", "The sender phone: its numbers, linking, backups in Drive, and "
                                                   "moving to another phone."),
    ("settings", "TOOLS", "\u2699", "Settings", "Set once, rarely changed: site folder, Drive bridge, Claude key, backend "
                                            "and site tools. Changes apply right away."),
)
PAGE_KEYS = [p[0] for p in PAGES]
LESSON_PAGES = ("lesson", "attachments", "quiz", "assignment", "tags")


class AppNav:
    """Page switching in the App window."""

    # -- the hub: sidebar entries and the page area ------------------------------------------------------------

    def _build_notebook(self):
        """Build every page (all at once, as before: each keeps its state while hidden) and the sidebar entries."""
        P = theme.P
        area = self.page_area = ttk.Frame(self.content)
        area.pack(fill="both", expand=True, padx=28, pady=(20, 28))

        self.quiz_tab = QuizTab(area, self.site_root_var, self.status_var,
                                on_lessons_changed=self._refresh_all_lessons)
        self.assignment_tab = AssignmentTab(area, self.site_root_var, self.status_var)
        self.attachment_tab = AttachmentTab(area, self.site_root_var, self.status_var)
        self.tags_tab = TagsTab(area, self.site_root_var, self.status_var)
        self.wa_phone_tab = WaPhoneTab(area, self.site_root_var, self.status_var)
        self.settings_page = SettingsPage(area, self)
        self._page_widgets = {"lesson": self.quiz_tab, "attachments": self.attachment_tab, "quiz": self.quiz_tab,
                              "assignment": self.assignment_tab, "tags": self.tags_tab,
                              "whatsapp": self.wa_phone_tab, "settings": self.settings_page}
        for tab in (self.quiz_tab, self.assignment_tab):          # undo/redo only on the page that shows
            tab.is_shown = lambda t=tab: self._page_widgets.get(self._page) is t
        self._page = None
        self._shown_widget = None

        # The sidebar: a caption per group, then its entries (the Lesson ones indented as its sub-pages).
        self._nav_items = {}
        group = None
        for key, grp, icon, label, _sub in PAGES:
            if grp != group:
                group = grp
                tk.Label(self.nav_frame, text=grp, bg=P["nav"], fg=P["nav_dim"], font=theme.FONTS["caps"],
                         anchor="w").pack(fill="x", padx=22, pady=(14 if key != PAGES[0][0] else 4, 4))
            row = tk.Frame(self.nav_frame, bg=P["nav"])
            row.pack(fill="x", pady=1)
            bar = tk.Frame(row, bg=P["nav"], width=4)
            bar.pack(side="left", fill="y")
            btn = tk.Button(row, text="{}    {}".format(icon, label), anchor="w", bg=P["nav"], fg=P["nav_ink"],
                            activebackground=P["nav_hover"], activeforeground="#ffffff", relief="flat", bd=0,
                            highlightthickness=0, padx=18 if grp != "LESSON" else 26, pady=8, cursor="hand2",
                            font=theme.FONTS["nav"], command=lambda k=key: self.show_page(k))
            btn.pack(side="left", fill="x", expand=True)
            btn.bind("<Enter>", lambda _e, k=key: self._nav_hover(k, True))
            btn.bind("<Leave>", lambda _e, k=key: self._nav_hover(k, False))
            n = PAGE_KEYS.index(key) + 1
            theme.Tooltip(btn, "{} (Ctrl+{})".format(label, n) if key != "settings" else "Settings (Ctrl+,)")
            self._nav_items[key] = (bar, btn)

    def show_section(self, index):
        """Ctrl+1 … Ctrl+7: the page at this place in the sidebar."""
        if 0 <= index < len(PAGES):
            self.show_page(PAGE_KEYS[index])

    def show_page(self, key):
        """Switch the page (sidebar click): carry the selected lesson over, show the page, light up its sidebar
        entry, set the header."""
        if key not in PAGE_KEYS:
            return
        old = self._shown_widget
        pick = self._lesson_pick(old) if old is not None else None
        widget = self._page_widgets[key]
        if widget is not old:
            if old is not None:
                old.pack_forget()
            widget.pack(fill="both", expand=True)
            self._shown_widget = widget
        self._page = key
        if widget is self.quiz_tab:
            self.quiz_tab.show_part("quiz" if key == "quiz" else "lesson")
        if widget is not old:
            self._on_tab_changed()                          # rescan the site for lessons
            if pick:
                self._apply_lesson_pick(widget, pick)
        if widget is self.settings_page:
            self.settings_page.refresh()

        P = theme.P
        for k, (bar, btn) in self._nav_items.items():
            on = k == key
            bar.configure(bg=P["accent"] if on else P["nav"])
            btn.configure(bg=P["nav_active"] if on else P["nav"], fg="#ffffff" if on else P["nav_ink"],
                          font=(theme.FONTS["nav"][0], theme.FONTS["nav"][1], "bold") if on else theme.FONTS["nav"])
        action = {"lesson": ("Generate lesson files", "Write this lesson's files and send its quiz (Ctrl+G)"),
                  "quiz": ("Generate lesson files", "Write this lesson's files and send its quiz (Ctrl+G)"),
                  "assignment": ("Update assignment page", "Write assignment.html for the selected lesson (Ctrl+G)")
                  }.get(key)
        if teacher_mode.locks_lessons():
            action = None
        if action:
            self.page_action_btn.configure(text=action[0])
            self._page_action_tip = action[1]
            self.page_action_btn.pack(side="left")
        else:
            self.page_action_btn.pack_forget()
        lesson_page = key in ("lesson", "quiz")
        self.dirty_var.set("\u25cf  Unsaved changes" if lesson_page and getattr(self.quiz_tab, "dirty", False) else "")
        _k, grp, _i, title, sub = PAGES[PAGE_KEYS.index(key)]
        self.page_title_var.set(("Lesson  \u203a  " + title) if grp == "LESSON" and key != "lesson" else title)
        self.page_sub_var.set(sub)
        self._scroll.canvas.yview_moveto(0)

    def _show_dirty(self, dirty):
        self.dirty_var.set("\u25cf  Unsaved changes" if dirty and self._page in ("lesson", "quiz") else "")

    def _nav_hover(self, key, inside):
        if key == self._page:
            return
        bar, btn = self._nav_items[key]
        btn.configure(bg=theme.P["nav_hover"] if inside else theme.P["nav"])

    # -- one selected lesson across the Lesson pages -------------------------------------------------------------

    def _lesson_vars(self, tab):
        """(subject, group, lesson) StringVars of a tab's lesson picker, or None (pages with no picker)."""
        if tab is self.quiz_tab:
            return tab.subject_var, tab.group_var, tab.delete_lesson_var
        if tab in (self.assignment_tab, self.attachment_tab):
            return tab.subject_var, tab.group_var, tab.lesson_var
        return None

    def _lesson_pick(self, tab):
        v = self._lesson_vars(tab)
        return tuple(x.get() for x in v) if v else None

    def _apply_lesson_pick(self, tab, pick):
        """Select the same subject / group / lesson on `tab`, when it has them. The Lesson/Quiz form is never moved
        while it holds a loaded lesson or unsaved changes (Generate writes to the subject picked there)."""
        v = self._lesson_vars(tab)
        subject, group, lesson = pick
        if not v or not lesson or self._lesson_pick(tab) == pick:
            return
        if tab is self.quiz_tab and (tab.dirty or tab._editing):
            return
        subject_var, group_var, lesson_var = v
        if subject != subject_var.get():
            if subject not in [label for _s, label in common.SUBJECTS]:
                return
            subject_var.set(subject)
            tab._refresh_groups()
        if group != group_var.get():
            if group not in tab.group_combo["values"]:
                return
            group_var.set(group)
            tab._refresh_lessons()
        combo = tab.delete_lesson_combo if tab is self.quiz_tab else tab.lesson_combo
        if lesson in combo["values"] and lesson != lesson_var.get():
            lesson_var.set(lesson)
            if tab is self.attachment_tab:
                tab._refresh_attachment_list()

    def _on_tab_changed(self, event=None):
        tab = getattr(self, "_shown_widget", None)
        if tab is not None and hasattr(tab, "_refresh_lessons"):
            tab._refresh_lessons()

    def _refresh_all_lessons(self):
        """Called by the Quiz Maker tab right after generating or deleting
        a lesson, so the other tabs' lesson pickers update immediately —
        not just the next time you switch into them."""
        for tab in (self.quiz_tab, self.assignment_tab, self.attachment_tab):
            if hasattr(tab, "_refresh_lessons"):
                tab._refresh_lessons()

    # -- keyboard shortcuts, page action, unsaved marker --------------------------------------------------------

    def _bind_shortcuts(self):
        for i in range(len(PAGES)):
            self.bind_all("<Control-Key-%d>" % (i + 1), lambda _e, i=i: self.show_section(i))
        self.bind_all("<Control-comma>", lambda _e: self._configure_drive())
        self.bind_all("<Control-g>", lambda _e: self._page_action())
        self.bind_all("<F5>", lambda _e: self._on_tab_changed())

    def _page_action(self):
        if teacher_mode.locks_lessons():
            return          # Generate / Update assignment page write lesson pages: the owner's job
        if self._page in ("lesson", "quiz"):
            self.quiz_tab._generate()
        elif self._page == "assignment":
            self.assignment_tab._update()
