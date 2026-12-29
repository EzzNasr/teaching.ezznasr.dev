"""Ctrl+Z and Ctrl+Y on the question lists, in the whole window as it starts."""
import os
from tkinter import ttk

import _qm as qm
from _check import check, run
from _keys import press_keys

G1 = ("Programming", "Baccalaureate / Grade 1 Secondary")


def tf(name):
    return "TF: %s\nCorrect: True\n" % name


def names(items):
    return [q["prompt"] for q in items]


class app:
    """The app as the owner starts it, on the Quiz page."""

    def __enter__(self):
        d = self.d = qm.Desk(tabs=False, bridge=False)
        d.app = d.start_app()
        d.app.show_page("quiz")
        d.q, d.a = d.app.quiz_tab, d.app.assignment_tab
        return d

    def __exit__(self, *a):
        self.d.close()


def key(d, sequence, tab=None):
    """Press the keys with the cursor on the page's question list."""
    tab = tab or d.q
    press_keys(d.app, next(qm.find(tab, ttk.Treeview)), sequence)


def reword(d, text):
    def change(dlg):
        box = next(qm.find(dlg, qm.tk.Text))
        box.delete("1.0", "end")
        box.insert("1.0", text)
    d.edit_and_save(d.q, 0, change)


def edits():
    """an edited question can be put back, and the edit made again"""
    with app() as d:
        d.paste(d.q, tf("first") + "\n" + tf("second"))
        reword(d, "reworded")
        key(d, "<Control-z>")
        check("Ctrl+Z after editing a question brings back its old wording",
              names(d.q.questions) == ["first", "second"], names(d.q.questions))
        key(d, "<Control-y>")
        check("Ctrl+Y makes the edit again", names(d.q.questions) == ["reworded", "second"], names(d.q.questions))
        key(d, "<Control-z>")
        key(d, "<Control-Shift-Z>")
        check("Ctrl+Shift+Z also makes it again", names(d.q.questions) == ["reworded", "second"], names(d.q.questions))


def one_step_at_a_time():
    """each Ctrl+Z takes back only the last change"""
    with app() as d:
        for name in ("one", "two", "three"):
            d.paste(d.q, tf(name))
        key(d, "<Control-z>")
        check("one Ctrl+Z takes back only the last questions added",
              names(d.q.questions) == ["one", "two"], names(d.q.questions))
        key(d, "<Control-z>")
        check("a second Ctrl+Z takes back the ones before", names(d.q.questions) == ["one"], names(d.q.questions))


def redo_after_a_new_change():
    """a new change after an undo leaves nothing to redo"""
    with app() as d:
        d.paste(d.q, tf("kept"))
        d.paste(d.q, tf("dropped"))
        key(d, "<Control-z>")
        d.paste(d.q, tf("new"))
        key(d, "<Control-y>")
        check("Ctrl+Y after a new change keeps the new question and does not bring back the old one",
              names(d.q.questions) == ["kept", "new"], names(d.q.questions))


def in_a_text_box():
    """Ctrl+Z while typing stays in the box"""
    with app() as d:
        d.paste(d.q, tf("q"))
        d.fill(d.q, lesson_name="typed")
        d.app.show_page("lesson")
        press_keys(d.app, d.q.lesson_name_entry, "<Control-z>")
        check("Ctrl+Z in the lesson name box does not remove questions", names(d.q.questions) == ["q"], d.q.questions)
        d.app.show_page("assignment")
        d.paste(d.a, tf("homework"))
        press_keys(d.app, d.a.prompt_text, "<Control-z>")
        check("Ctrl+Z in the assignment description does not remove questions",
              names(d.a.graded_items) == ["homework"], d.a.graded_items)


def only_the_page_on_screen():
    """Ctrl+Z changes the list you are looking at, not the other page's"""
    with app() as d:
        d.paste(d.q, tf("quiz question"))
        d.app.show_page("assignment")
        d.paste(d.a, tf("homework"))
        key(d, "<Control-z>", d.a)
        check("Ctrl+Z on the Assignment page takes back the homework question", d.a.graded_items == [], d.a.graded_items)
        check("and leaves the quiz questions alone", names(d.q.questions) == ["quiz question"], d.q.questions)
        d.app.show_page("quiz")
        key(d, "<Control-z>")
        d.app.show_page("assignment")
        key(d, "<Control-y>", d.a)
        check("Ctrl+Y on the Assignment page brings back the homework, not the quiz",
              names(d.a.graded_items) == ["homework"] and d.q.questions == [], (d.a.graded_items, d.q.questions))


def loading_a_lesson():
    """the questions replaced by "Load for editing" can be brought back"""
    with app() as d:
        d.choose(d.q, subject=G1[0], group=G1[1])
        d.paste(d.q, tf("saved one"))
        d.fill(d.q, lesson_name="Chapter 1 Lesson 1")
        d.press(d.q, "Generate lesson files")
        d.press(d.q, "New lesson / clear form")
        d.paste(d.q, tf("not saved yet"))
        d.choose(d.q, lesson="chapter-1-lesson-1")
        d.press(d.q, "Load for editing")
        loaded = names(d.q.questions)
        key(d, "<Control-z>")
        check("Ctrl+Z after loading a lesson brings back the questions that were in the form",
              loaded == ["saved one"] and names(d.q.questions) == ["not saved yet"], (loaded, d.q.questions))


def loading_a_draft():
    """the questions replaced by "Load draft" can be brought back"""
    with app() as d:
        d.paste(d.q, tf("in the draft"))
        path = os.path.join(d.tmp, "draft.json")
        qm.FILES.append(path)
        d.press(d.q, "Save draft...")
        d.press(d.q, "New lesson / clear form")
        d.paste(d.q, tf("not saved yet"))
        qm.FILES.append(path)
        d.press(d.q, "Load draft...")
        loaded = names(d.q.questions)
        key(d, "<Control-z>")
        check("Ctrl+Z after loading a draft brings back the questions that were in the form",
              loaded == ["in the draft"] and names(d.q.questions) == ["not saved yet"], (loaded, d.q.questions))


run([edits, one_step_at_a_time, redo_after_a_new_change, in_a_text_box, only_the_page_on_screen, loading_a_lesson,
     loading_a_draft])
