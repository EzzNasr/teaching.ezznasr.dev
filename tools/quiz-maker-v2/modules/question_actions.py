"""
Adding, editing, bulk pasting, undo and redo for a question list: the Quiz page and the Assignment page.
"""

import copy
import tkinter as tk
from tkinter import ttk

from modules.question_dialogs import MCQItemDialog, TrueFalseItemDialog, MatchItemDialog
from modules.written_dialog import WrittenItemDialog
from modules.bulk_dialog import GradedBulkDialog


UNDO_LIMIT = 50


class QuestionActions:
    """For a tab with a question list. The tab says where the list is (LIST), its panel (PANEL), how to redraw it
    (_show_questions), and whether questions carry marks (SHOW_MARKS: quizzes yes, assignments no)."""

    # Set by the hub (app_main) to "is this tab's page showing"; on its own the tab is always active.
    is_shown = None

    def _current_chapter(self):
        try:
            return int(self.chapter_var.get())
        except (AttributeError, ValueError):
            return 1

    def _chapter_choices(self):
        return list(range(1, 21))

    def _items(self):
        return getattr(self, self.LIST)

    def _append_from(self, dialog_cls):
        """Open an "add a question" window; put its result at the end of the list and select it."""
        dlg = dialog_cls(self, chapter_choices=self._chapter_choices(), default_chapter=self._current_chapter(),
                         show_marks=self.SHOW_MARKS)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self._items().append(dlg.result)
            self._show_questions(select=[len(self._items()) - 1])

    def _add_mcq(self):
        self._append_from(MCQItemDialog)

    def _add_truefalse(self):
        self._append_from(TrueFalseItemDialog)

    def _add_match(self):
        self._append_from(MatchItemDialog)

    def _add_written(self):
        self._append_from(WrittenItemDialog)

    def _bulk_add(self):
        dlg = GradedBulkDialog(self, current_chapter=self._current_chapter())
        self.wait_window(dlg)
        if dlg.result:
            self._prepare_pasted(dlg.result)
            self._snapshot()
            self._items().extend(dlg.result)
            self._show_questions(select=list(range(len(self._items()) - len(dlg.result), len(self._items()))))
            self.status_var.set("Added {} question(s) from bulk paste.".format(len(dlg.result)))

    def _prepare_pasted(self, items):
        pass

    def _editable(self, item):
        return item

    def _edit_at(self, idx):
        existing = self._editable(self._items()[idx])
        dialog_cls = {"mcq": MCQItemDialog, "truefalse": TrueFalseItemDialog, "match": MatchItemDialog,
                      "written": WrittenItemDialog}[existing["type"]]
        dlg = dialog_cls(self, existing=existing, chapter_choices=self._chapter_choices(),
                         default_chapter=self._current_chapter(), show_marks=self.SHOW_MARKS)
        self.wait_window(dlg)
        if dlg.result:
            self._snapshot()
            self._items()[idx] = dlg.result
            self._show_questions(select=[idx])

    # -- undo / redo for the question list --------------------------------
    # Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo and redo changes to the list. A focused text box keeps its own
    # undo, so the two never fight over the same key.

    def _is_active_tab(self):
        try:
            return self.is_shown() if self.is_shown else True
        except Exception:
            return False

    def _snapshot(self):
        self._undo_stack.append(copy.deepcopy(self._items()))
        del self._undo_stack[:-UNDO_LIMIT]
        self._redo_stack.clear()

    def _undo_redo(self, src, dst, empty_message, done_message):
        if not self._is_active_tab():
            return None
        focus = self.focus_get()
        if isinstance(focus, (tk.Text, tk.Entry, ttk.Entry, ttk.Combobox, tk.Spinbox)):
            return None  # let the focused widget's own native undo handle it
        if not src:
            self.status_var.set(empty_message)
            return "break"
        dst.append(copy.deepcopy(self._items()))
        setattr(self, self.LIST, src.pop())
        self._show_questions()
        self.status_var.set(done_message)
        return "break"

    def _handle_undo(self, event=None):
        return self._undo_redo(self._undo_stack, self._redo_stack, "Nothing to undo.", self.UNDONE)

    def _handle_redo(self, event=None):
        return self._undo_redo(self._redo_stack, self._undo_stack, "Nothing to redo.", self.REDONE)
