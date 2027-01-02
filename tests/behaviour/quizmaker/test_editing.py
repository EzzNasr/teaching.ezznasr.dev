"""Editing what already exists: the grade list, reopening a lesson, saving again, delete and recover."""
import contextlib
import http.client
import io
import json
import os
import re
import shutil
import socket
import tkinter as tk
from tkinter import ttk
import urllib.parse

import _qm as qm
from _check import check, run

G1 = ("Programming", "Baccalaureate / Grade 1 Secondary")
BY_CHAPTER = "By chapter (from the lesson name)"

QUESTIONS = """Q: Pick the <code>even</code> numbers & keep "quotes"
A) 2 *
B) 3
C) 4 *
Marks: 2
E: 2 and 4.

Ch: 4
TF: ما هو صحيح
Correct: False
Bonus: 1.5

MATCH: Match them
- b -> two
- a -> one
Marks: 0.5
E: order

WRITTEN: Explain it
and say why.
Marks: 7.5
Model: first line
second line
E: later
"""


def cards(d, grade=qm.GRADE1):
    """(folder, number, title, description) of each lesson card on the grade page, in order."""
    return re.findall(r'<a class="lesson" href="\./([^/]+)/"[^>]*><span class="number">(\d+)</span><h3>(.*?)</h3><p>(.*?)</p>',
                      d.text(grade + "/index.html"))


def new_lesson(d, name, text="TF: ok\nCorrect: True\n", subject=G1[0], group=G1[1], **fields):
    d.choose(d.quiz, subject=subject, group=group)
    d.press(d.quiz, "New lesson / clear form")
    d.paste(d.quiz, text)
    d.fill(d.quiz, lesson_name=name, **fields)
    d.press(d.quiz, "Generate lesson files")


def load(d, folder, group=G1):
    d.choose(d.quiz, subject=group[0], group=group[1])
    d.press(d.quiz, "Refresh")
    d.choose(d.quiz, lesson=folder)
    d.press(d.quiz, "Load for editing")


class Stored:
    """A backend that keeps what it is sent, like the real Videos / QuizContent / WrittenModels sheets."""

    def __init__(self, backend):
        self.videos, self.quiz, self.models = {}, {}, {}
        backend.reply.update(admin_set_video=self.set_video, admin_list_videos=self.list_videos,
                             admin_set_quiz_content=self.set_quiz, admin_get_quiz_content=self.get_quiz,
                             admin_set_written_models=self.set_models, admin_get_written_models=self.get_models)

    def set_video(self, p):
        key = (p["lesson"], p["slot"])
        if p["video_url"]:
            self.videos[key] = p["video_url"]
        else:
            self.videos.pop(key, None)
        return {"ok": True}

    def list_videos(self, p):
        return {"ok": True, "videos": [{"lesson": l, "slot": s, "embed_url": u, "locked": True}
                                       for (l, s), u in self.videos.items()]}

    def set_quiz(self, p):
        self.quiz[p["lesson"]] = json.loads(p["content_json"])
        return {"ok": True}

    def get_quiz(self, p):
        return {"ok": True, "quiz": self.quiz.get(p["lesson"])}

    def set_models(self, p):
        self.models[p["lesson"]] = p["models"]
        return {"ok": True}

    def get_models(self, p):
        return {"ok": True, "models": self.models.get(p["lesson"], [])}


def grade_list():
    """adding lessons: order by chapter, no duplicates, hand-written cards and their wording kept"""
    with qm.Desk(bridge=False) as d:
        old = ('<a class="lesson" href="./chapter-2-lesson-1-old/"><span class="number">01</span><h3>Old one</h3>'
               '<p>kept &amp; whole</p><span class="open">افتح الدرس</span></a>\n')
        qm.put(d.site, qm.GRADE1 + "/index.html", qm.grid_page("Grade 1", old))
        new_lesson(d, "Chapter 1 Lesson 2", lesson_desc="second")
        new_lesson(d, "Chapter 10 Lesson 1")
        new_lesson(d, "Chapter 1 Lesson 1", lesson_desc="first")
        got = cards(d)
        check("lessons are listed by chapter then lesson, numbered in that order",
              [(c[0], c[1]) for c in got] == [("chapter-1-lesson-1", "01"), ("chapter-1-lesson-2", "02"),
                                              ("chapter-2-lesson-1-old", "03"), ("chapter-10-lesson-1", "04")], got)
        page = d.text(qm.GRADE1 + "/index.html")
        check("the old card keeps its title and description", got[2][2:] == ("Old one", "kept &amp; whole"), got)
        check("new cards use the page's own open wording", page.count("افتح الدرس") == 4, page)
        check("one heading per chapter", re.findall(r'id="(chapter-\d+)"', page) == ["chapter-1", "chapter-2", "chapter-10"])
        before = d.files()
        d.press(d.quiz, "Generate lesson files")
        check("generating the same lesson again changes nothing and adds no second card",
              d.files() == before and len(cards(d)) == 4,
              sorted(k for k in set(before) | set(d.files()) if before.get(k) != d.files().get(k)))


def rename_and_move():
    """a loaded lesson keeps its folder when renamed, and can move to a section and back"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1", lesson_desc="old words")
        new_lesson(d, "Chapter 1 Lesson 2")
        load(d, "chapter-1-lesson-1")
        d.fill(d.quiz, lesson_name="Variables", lesson_desc="new words")
        d.press(d.quiz, "Generate lesson files")
        got = cards(d)
        check("the card shows the new title and description, once",
              [c[0] for c in got] == ["chapter-1-lesson-1", "chapter-1-lesson-2"] and got[0][2:] == ("Variables", "new words"), got)
        check("no second folder is made for the new name", not d.exists(qm.GRADE1 + "/variables"))
        check("the lesson page heading changed", "<h1>Variables</h1>" in d.text(qm.GRADE1 + "/chapter-1-lesson-1/index.html"))
        d.fill(d.quiz, section="Revisions")
        d.press(d.quiz, "Generate lesson files")
        check("moved to Revisions: listed once, before the chapters",
              [c[0] for c in cards(d)] == ["chapter-1-lesson-1", "chapter-1-lesson-2"]
              and 'data-section="revisions"' in d.text(qm.GRADE1 + "/index.html"))
        load(d, "chapter-1-lesson-2")
        load(d, "chapter-1-lesson-1")
        check("reopening shows the section it is in", d.quiz.section_var.get() == "Revisions", d.quiz.section_var.get())
        d.fill(d.quiz, section=BY_CHAPTER)
        d.press(d.quiz, "Generate lesson files")
        page = d.text(qm.GRADE1 + "/index.html")
        check("moved back by chapter", "data-section" not in page and "Revisions" not in page, page)


def overwrite_is_asked():
    """writing onto an existing folder asks first, and No changes nothing"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1")
        before = d.files()
        qm.MESSAGES.clear()
        qm.ANSWERS.extend([True, False])          # clear the form: yes; overwrite: no
        new_lesson(d, "Chapter 1 Lesson 1", "TF: other\nCorrect: False\n")
        check("the overwrite question names the lesson", d.heard("chapter-1-lesson-1", "Overwrite", kind="ask"), d.said())
        check("answering No leaves every file as it was", d.files() == before)


def missing_things():
    """Generate refuses and writes nothing without a name, questions or a site"""
    with qm.Desk(bridge=False) as d:
        d.choose(d.quiz, subject=G1[0], group=G1[1])
        before = d.files()
        d.press(d.quiz, "Generate lesson files")
        check("no name: told to enter one", d.heard("lesson name", kind="error"), d.said())
        d.fill(d.quiz, lesson_name="A lesson")
        d.press(d.quiz, "Generate lesson files")
        check("no questions: told to add one", d.heard("question", kind="error"), d.said())
        d.paste(d.quiz, "TF: ok\nCorrect: True\n")
        d.fill(d.quiz, lesson_name="???")
        d.press(d.quiz, "Generate lesson files")
        check("a name with no letter or number is refused", d.heard("letter or number", kind="error"), d.said())
        d.fill(d.quiz, lesson_name="A lesson")
        d.site_var.set(os.path.join(d.tmp, "nowhere"))
        d.press(d.quiz, "Generate lesson files")
        check("a missing site folder is reported", d.heard("Site location", kind="error"), d.said())
        check("nothing was written", d.files() == before and d.backend.calls == [])


def question_dialogs_keep_everything():
    """opening each question in its dialog and saving it loses nothing"""
    with qm.Desk() as d:
        d.paste(d.quiz, QUESTIONS)
        before = json.loads(json.dumps(d.quiz.questions))
        for i in range(len(before)):
            d.edit_and_save(d.quiz, i)
            check("question %d (%s) is unchanged after edit and save" % (i + 1, before[i]["type"]),
                  without_ids(d.quiz.questions)[i] == without_ids(before)[i], (before[i], d.quiz.questions[i]))

        def reword(dlg):
            box = next(qm.find(dlg, tk.Text))
            box.delete("1.0", "end")
            box.insert("1.0", "New wording")
        d.edit_and_save(d.quiz, 0, reword)
        changed = dict(without_ids(before)[0], prompt="New wording")
        check("changing the text changes only the text", without_ids(d.quiz.questions)[0] == changed,
              d.quiz.questions[0])
        d.paste(d.assign, QUESTIONS)
        before = json.loads(json.dumps(d.assign.graded_items))
        for i in range(len(before)):
            d.edit_and_save(d.assign, i)
        check("the assignment page's dialogs keep everything too (marks and bonus hidden there)",
              without_ids(d.assign.graded_items) == without_ids(before), (before, d.assign.graded_items))


def reopen_and_save_again():
    """Load for editing then Generate: the server gets the same quiz and the pages do not change"""
    with qm.Desk() as d:
        stored = Stored(d.backend)
        new_lesson(d, "Chapter 1 Lesson 1", QUESTIONS, lesson_desc="Words & more",
                   video_url="https://youtu.be/abcDEF12345", assign_prompt="Do it & send it")
        key = qm.GRADE1 + "/chapter-1-lesson-1"
        quiz, models, videos = stored.quiz[key], stored.models[key], dict(stored.videos)
        pages = d.files()
        d.press(d.quiz, "New lesson / clear form")
        load(d, "chapter-1-lesson-1")
        f = d.quiz
        check("the form comes back: name, description, video, assignment",
              (f.lesson_name_var.get(), f.lesson_desc_var.get(), f.video_url_var.get(), f.include_assignment_var.get(),
               f.assign_prompt_var.get()) == ("Chapter 1 Lesson 1", "Words & more",
                                              "https://www.youtube.com/embed/abcDEF12345", True, "Do it & send it"),
              (f.lesson_desc_var.get(), f.video_url_var.get(), f.assign_prompt_var.get()))
        check("all four questions come back, the written one with its model answer",
              len(f.questions) == 4 and f.questions[3]["model_answer"] == "first line\nsecond line", f.questions)
        d.press(d.quiz, "Generate lesson files")
        check("the server gets the same quiz", stored.quiz[key] == quiz, stored.quiz[key])
        check("and the same model answers", stored.models[key] == models, stored.models[key])
        check("and keeps the video", stored.videos == videos, stored.videos)
        check("no page changed", d.files() == pages,
              sorted(k for k in pages if pages[k] != d.files().get(k)))
        d.backend.calls.clear()
        qm.ANSWERS.append(False)
        d.fill(d.quiz, lesson_name="typed but not saved")
        d.press(d.quiz, "Load for editing")
        check("answering No to 'replace the form' keeps what was typed",
              d.quiz.lesson_name_var.get() == "typed but not saved" and not d.backend.sent("admin_set_quiz_content"))


def reopen_without_bridge():
    """with no bridge the questions are read back from the page itself"""
    with qm.Desk(bridge=False) as d:
        text = QUESTIONS.split("WRITTEN:")[0]
        new_lesson(d, "Chapter 1 Lesson 1", text, include_assignment=False)
        want = json.loads(json.dumps(d.quiz.questions))
        pages = d.files()
        d.press(d.quiz, "New lesson / clear form")
        load(d, "chapter-1-lesson-1")
        check("the questions are read back whole", d.quiz.questions == want, d.quiz.questions)
        check("a lesson without an assignment stays without", d.quiz.include_assignment_var.get() is False)
        d.press(d.quiz, "Generate lesson files")
        check("saving again changes no file", d.files() == pages)


def older_quiz():
    """a quiz made before question types existed can still be opened and edited"""
    with qm.Desk(bridge=False) as d:
        data = {"title": "Old", "subject": "programming", "lesson": "old",
                "questions": [{"q": "Two?", "options": ["1", "2"], "correct": 1, "explain": "yes"}]}
        qm.put(d.site, qm.GRADE1 + "/old/quiz.html",
               '<script type="application/json" id="quiz-data">\n%s\n</script>\n' % json.dumps(data))
        load(d, "old")
        check("its question is loaded", d.quiz.questions == data["questions"] and d.quiz.lesson_name_var.get() == "Old",
              d.quiz.questions)


def drafts():
    """Save draft / Load draft"""
    with qm.Desk(bridge=False) as d:
        d.paste(d.quiz, QUESTIONS)
        values = dict(lesson_name="Draft name", lesson_desc="about", section="Practice exams",
                      video_url="https://youtu.be/abcDEF12345", include_assignment=False, assign_prompt="p")
        d.fill(d.quiz, **values)
        questions = json.loads(json.dumps(d.quiz.questions))
        path = os.path.join(d.tmp, "draft.json")
        qm.FILES.append(path)
        d.press(d.quiz, "Save draft...")
        d.press(d.quiz, "New lesson / clear form")
        qm.FILES.append(path)
        d.press(d.quiz, "Load draft...")
        got = {k: getattr(d.quiz, k + "_var").get() for k in values}
        check("every field comes back from the draft", got == values, got)
        check("every question comes back from the draft", d.quiz.questions == questions)


def without_ids(items):
    """A question's "id" is given again on every update; everything else must survive."""
    return [{k: v for k, v in i.items() if k != "id"} for i in items]


def split_page(html):
    """(the page without its question data, the question data)"""
    return (re.sub(r'(id="assign-questions">).*?(</script>)', r"\1\2", html, flags=re.DOTALL),
            qm.page_json(html, "assign-questions"))


def assignment_settings():
    """the assignment's settings survive reloading, updating and regenerating the lesson"""
    with qm.Desk() as d:
        stored = Stored(d.backend)
        new_lesson(d, "Chapter 1 Lesson 1", assign_prompt="x")
        d.choose(d.assign, subject=G1[0], group=G1[1], lesson="chapter-1-lesson-1")
        d.press(d.assign, "Refresh")
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Line one\nLine two", solution_video_url="https://youtu.be/zzzDEF12345")
        d.press(d.assign, "Update assignment page")
        d.press(d.assign, "Update solution video")
        lesson = qm.GRADE1 + "/chapter-1-lesson-1"
        page = d.text(lesson + "/assignment.html")
        items = without_ids(d.assign.graded_items)
        d.assign.graded_items = []
        d.fill(d.assign, prompt="", mode_label="Paste text", solution_video_url="")
        d.press(d.assign, "Load current settings")
        a = d.assign
        check("prompt, type, solution video and questions come back",
              (a.prompt_text.get("1.0", "end").strip(), a.mode_label_var.get(), a.solution_video_url_var.get())
              == ("Line one\nLine two", "Graded questions (auto-marked)", "https://www.youtube.com/embed/zzzDEF12345")
              and without_ids(a.graded_items) == items, (a.mode_label_var.get(), a.graded_items, items))
        d.press(d.assign, "Update assignment page")
        check("updating again writes the same page and questions",
              split_page(d.text(lesson + "/assignment.html")) == split_page(page))
        load(d, "chapter-1-lesson-1")
        d.press(d.quiz, "Generate lesson files")
        now = d.text(lesson + "/assignment.html")
        check("regenerating the lesson keeps the assignment's questions and type",
              split_page(now)[1] == split_page(page)[1]
              and 'data-mode="graded"' in now)
        check("the lesson page still has one assignment link",
              d.text(lesson + "/index.html").count("/assignment.html") == 1)


def assignment_added_later():
    """a lesson made without an assignment gets its link when the assignment page is made"""
    with qm.Desk() as d:
        new_lesson(d, "Chapter 1 Lesson 1", include_assignment=False)
        lesson = qm.GRADE1 + "/chapter-1-lesson-1"
        before = d.text(lesson + "/index.html")
        check("no assignment, no link", 'href="/{}/assignment.html"'.format(lesson) not in before)
        d.choose(d.assign, subject=G1[0], group=G1[1], lesson="chapter-1-lesson-1")
        d.press(d.assign, "Refresh")
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Solve these")
        d.press(d.assign, "Update assignment page")
        check("the assignment page is made", d.exists(lesson + "/assignment.html"))
        after, link = d.text(lesson + "/index.html"), 'href="/{}/assignment.html"'.format(lesson)
        links = after[after.find('<div class="lesson-links">'):after.find('<div class="attachments"')]
        check("the lesson page links to the new assignment, among its other links", link in links, links)
        check("nothing else on the page changed",
              "".join(re.sub(r'<a class="lesson-link frame" href="[^"]*assignment\.html">.*?</a>', "", after, flags=re.S).split())
              == "".join(before.split()))
        d.press(d.assign, "Update assignment page")
        check("updating again does not add a second link", d.text(lesson + "/index.html").count(link) == 1)


def with_search_stamping():
    """with the real SEO step: the new lesson is stamped, listed in the sitemap, and can still be reopened"""
    with qm.Desk(bridge=False) as d:
        qm.common.run_seo_build = qm.REAL_SEO_BUILD
        new_lesson(d, "Chapter 1 Lesson 1", "TF: ok\nCorrect: True\n", lesson_desc="About it", assign_prompt="Send it")
        lesson = qm.GRADE1 + "/chapter-1-lesson-1"
        page = d.text(lesson + "/index.html")
        check("the lesson page is stamped for search", "<!-- SEO:START" in page and "About it" in page)
        check("the sitemap lists the lesson", lesson + "/" in d.text("sitemap.xml"))
        check("the quiz page is kept out of search", 'content="noindex' in d.text(lesson + "/quiz.html"))
        d.press(d.quiz, "New lesson / clear form")
        load(d, "chapter-1-lesson-1")
        check("reopening a published lesson gets the fields back",
              (d.quiz.lesson_name_var.get(), d.quiz.lesson_desc_var.get(), d.quiz.assign_prompt_var.get(),
               len(d.quiz.questions)) == ("Chapter 1 Lesson 1", "About it", "Send it", 1),
              (d.quiz.lesson_desc_var.get(), d.quiz.assign_prompt_var.get(), d.quiz.questions))


def delete_and_recover():
    """delete moves the lesson out of the site; recover puts it back exactly"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1")
        new_lesson(d, "Chapter 1 Lesson 2")
        before = d.files()
        d.choose(d.quiz, lesson="chapter-1-lesson-1")
        states = []

        def confirm(dlg):
            entry = next(qm.find(dlg, tk.Entry))
            states.append(d.state(dlg, "Delete"))
            entry.insert(0, "chapter-1-lesson")
            states.append(d.state(dlg, "Delete"))
            entry.delete(0, "end")
            entry.insert(0, "chapter-1-lesson-1")
            states.append(d.state(dlg, "Delete"))
            d.button_in(dlg, "Delete")
        d.press_with_dialog(d.quiz, "Delete lesson...", confirm)
        check("Delete only unlocks once the exact name is typed", states == ["disabled", "disabled", "normal"], states)
        check("the lesson folder left the site", not d.exists(qm.GRADE1 + "/chapter-1-lesson-1"))
        check("and is kept outside it", any(k.startswith("_deleted-lessons/") and k.endswith("/quiz.html") for k in d.files()))
        got = cards(d)
        check("its card is gone and the rest renumbered", [(c[0], c[1]) for c in got] == [("chapter-1-lesson-2", "01")], got)

        def recover(dlg):
            box = next(qm.find(dlg, tk.Listbox))
            box.selection_set(0)
            d.button_in(dlg, "Recover")
        d.press_with_dialog(d.quiz, "Recover deleted lesson...", recover)
        after = d.files()
        check("recover puts every file and the grade page back byte for byte", after == before,
              sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k)))
        d.choose(d.quiz, lesson="chapter-1-lesson-2")

        def type_and_delete(dlg):
            next(qm.find(dlg, tk.Entry)).insert(0, "chapter-1-lesson-2")
            d.button_in(dlg, "Delete")
        d.press_with_dialog(d.quiz, "Delete lesson...", type_and_delete)
        d.press_with_dialog(d.quiz, "Empty trash...", lambda dlg: d.button_in(dlg, "Cancel"))
        check("cancelling Empty trash keeps it", any(k.startswith("_deleted-lessons/") for k in d.files()))
        d.press_with_dialog(d.quiz, "Empty trash...", lambda dlg: d.button_in(dlg, "Empty trash permanently"))
        check("emptying the trash removes it and nothing else",
              not any(k.startswith("_deleted-lessons/") for k in d.files()) and d.exists(qm.GRADE1 + "/chapter-1-lesson-1/quiz.html"))


def refresh_keeps_the_choice():
    """Refresh leaves the chosen lesson chosen"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1")
        new_lesson(d, "Chapter 1 Lesson 2")
        d.choose(d.quiz, lesson="chapter-1-lesson-2")
        d.press(d.quiz, "Refresh")
        check("after Refresh the same lesson is still chosen",
              d.quiz.delete_lesson_var.get() == "chapter-1-lesson-2", d.quiz.delete_lesson_var.get())


def recover_onto_a_new_lesson():
    """recovering a lesson whose place was taken again says so"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1")

        def delete(dlg):
            next(qm.find(dlg, tk.Entry)).insert(0, "chapter-1-lesson-1")
            d.button_in(dlg, "Delete")
        d.press_with_dialog(d.quiz, "Delete lesson...", delete)
        new_lesson(d, "Chapter 1 Lesson 1", "TF: the newer one\nCorrect: True\n")
        before = d.files()

        def recover(dlg):
            next(qm.find(dlg, tk.Listbox)).selection_set(0)
            d.button_in(dlg, "Recover")
        d.press_with_dialog(d.quiz, "Recover deleted lesson...", recover)
        check("told that a lesson is already there", d.heard("lesson already exists", kind="error"), d.said())
        check("the newer lesson is left as it is", d.files() == before)


def model_answers_not_read():
    """loading says when the written questions' model answers could not be read"""
    with qm.Desk() as d:
        Stored(d.backend)
        new_lesson(d, "Chapter 1 Lesson 1", QUESTIONS)
        d.press(d.quiz, "New lesson / clear form")
        d.backend.refuse("admin_get_written_models", "Busy, try later.")
        qm.MESSAGES.clear()
        load(d, "chapter-1-lesson-1")
        check("Load for editing warns that the model answers are missing",
              d.heard("Model answers not loaded", "Busy, try later.", kind="warning"), d.said())
        d.choose(d.assign, subject=G1[0], group=G1[1], lesson="chapter-1-lesson-1")
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Answer these.")
        d.press(d.assign, "Update assignment page")
        qm.MESSAGES.clear()
        d.press(d.assign, "Load current settings")
        check("Load current settings warns that the model answers are missing",
              d.heard("Model answers not loaded", "Busy, try later.", kind="warning"), d.said())


def another_assignment():
    """loading a lesson with no assignment page yet empties the assignment form"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1")
        new_lesson(d, "Chapter 1 Lesson 2", include_assignment=False)
        d.choose(d.assign, subject=G1[0], group=G1[1], lesson="chapter-1-lesson-1")
        d.paste(d.assign, "TF: homework of lesson one\nCorrect: True\n")
        d.fill(d.assign, prompt="Answer these.")
        d.press(d.assign, "Update assignment page")
        d.press(d.assign, "Load current settings")
        check("lesson one's homework is in the form", len(d.assign.graded_items) == 1, d.assign.graded_items)
        d.choose(d.assign, lesson="chapter-1-lesson-2")
        d.press(d.assign, "Load current settings")
        check("the other lesson's questions are no longer in the form", d.assign.graded_items == [],
              d.assign.graded_items)


def fetch(url):
    """The text at a page served by this computer (every other connection stays blocked)."""
    blocked = socket.socket.connect
    del socket.socket.connect
    try:
        conn = http.client.HTTPConnection(urllib.parse.urlsplit(url).netloc, timeout=10)
        conn.request("GET", urllib.parse.urlsplit(url).path)
        text = conn.getresponse().read().decode("utf-8")
        conn.close()
        return text
    finally:
        socket.socket.connect = blocked


def preview_after_changing_folder():
    """Preview shows the site folder that is chosen now"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Chapter 1 Lesson 1", lesson_desc="from the first folder")
        d.press(d.quiz, "Preview in browser")
        other = os.path.join(d.tmp, "other")
        shutil.copytree(d.site, other)
        page = qm.GRADE1 + "/chapter-1-lesson-1/index.html"
        qm.put(other, page, "<p>from the second folder</p>")
        d.site_var.set(other)
        d.press(d.quiz, "Preview in browser")
        try:
            with contextlib.redirect_stderr(io.StringIO()):         # the small server prints each request
                shown = fetch(qm.OPENED[-1])
            check("the preview opened after changing the folder shows the new folder's page",
                  "from the second folder" in shown, shown[:200])
        finally:
            qm.stop_preview()


def subject_list_page():
    """a subject with no grades: one card per lesson however often it is saved, and delete removes it"""
    with qm.Desk(bridge=False) as d:
        new_lesson(d, "Present Simple", subject="English", group=None, lesson_desc="one")
        new_lesson(d, "Past Simple", subject="English", group=None)
        load(d, "present-simple", ("English", None))
        d.fill(d.quiz, lesson_desc="two")
        d.press(d.quiz, "Generate lesson files")
        page = d.text("english/index.html")
        check("one card each, with the new description",
              page.count('href="/english/present-simple/"') == 1 and page.count('href="/english/past-simple/"') == 1
              and "<p>two</p>" in page and "<p>one</p>" not in page, page[-2500:])
        d.choose(d.quiz, lesson="past-simple")

        def confirm(dlg):
            next(qm.find(dlg, tk.Entry)).insert(0, "past-simple")
            d.button_in(dlg, "Delete")
        d.press_with_dialog(d.quiz, "Delete lesson...", confirm)
        page = d.text("english/index.html")
        check("delete removes only that card", "past-simple" not in page and page.count('href="/english/present-simple/"') == 1)


def timed_exam():
    """the time limit: saved with the quiz, comes back on load, and an emptied box removes it"""
    with qm.Desk() as d:
        stored = Stored(d.backend)
        key = qm.GRADE1 + "/mid-year-exam"
        new_lesson(d, "Mid Year Exam", time_limit="90")
        check("the minutes go to the server with the quiz", stored.quiz[key].get("time_limit_min") == 90, stored.quiz[key])
        d.press(d.quiz, "New lesson / clear form")
        check("a new lesson starts without a limit", d.quiz.time_limit_var.get() == "")
        load(d, "mid-year-exam")
        check("loading the lesson shows its limit", d.quiz.time_limit_var.get() == "90", d.quiz.time_limit_var.get())
        d.fill(d.quiz, time_limit="two hours")
        d.backend.calls.clear()
        d.press(d.quiz, "Generate lesson files")
        check("words instead of a number are refused and nothing is sent", not d.backend.sent("admin_set_quiz_content"))
        d.fill(d.quiz, time_limit="")
        d.press(d.quiz, "Generate lesson files")
        check("emptying the box removes the limit", stored.quiz[key].get("time_limit_min") == 0, stored.quiz[key])
        new_lesson(d, "Plain Quiz")
        check("an ordinary quiz says nothing about time", "time_limit_min" not in stored.quiz[qm.GRADE1 + "/plain-quiz"])


run([timed_exam, grade_list, rename_and_move, overwrite_is_asked, missing_things, question_dialogs_keep_everything,
     reopen_and_save_again, reopen_without_bridge, older_quiz, drafts, assignment_settings, assignment_added_later,
     with_search_stamping, delete_and_recover, subject_list_page, refresh_keeps_the_choice, recover_onto_a_new_lesson,
     model_answers_not_read, another_assignment, preview_after_changing_folder])
