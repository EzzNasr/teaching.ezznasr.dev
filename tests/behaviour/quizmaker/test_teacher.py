"""Teacher mode: what a teacher may and may not do, in the whole window as it starts."""
import json
import os
import tkinter as tk
from tkinter import ttk

import _qm as qm
from _check import check, run

LESSON = "chapter-1-lesson-1"
KEY = qm.MATH + "/" + LESSON
GROUP = "Preparatory / Grade 3 Preparatory"
EMBED = "https://www.youtube.com/embed/abcDEF12345"
QUESTION = {"type": "truefalse", "prompt": "old question", "correct": True, "explain": "", "chapter": 1}


def add_lesson(d):
    """A lesson the owner made."""
    quiz = {"title": "Chapter 1 Lesson 1 | Sets", "subject": "math", "lesson": LESSON}
    qm.put(d.site, KEY + "/index.html", '<h1>Chapter 1 Lesson 1 | Sets</h1>\n<p class="lede">About sets</p>\n'
                                        '<div class="media-slot">\n      Video coming soon\n    </div>\n')
    qm.put(d.site, KEY + "/quiz.html", '<div class="media-slot">\n      Video coming soon\n    </div>\n'
                                       '<script type="application/json" id="quiz-data">\n%s\n</script>\n' % json.dumps(quiz))
    qm.put(d.site, KEY + "/assignment.html", '<p class="lede">Do it</p>\n<div class="media-slot">\n      Video coming soon\n'
                                             '    </div>\n<div data-mode="text"></div>\n')


class start:
    """The app, started with a token the server knows as `ping`."""

    def __init__(self, ping):
        self.ping = ping

    def __enter__(self):
        d = self.d = qm.Desk(tabs=False)
        add_lesson(d)
        if self.ping is None:
            d.backend.offline = True
        else:
            d.backend.reply["ping"] = self.ping
            d.backend.reply["admin_get_quiz_content"] = {"ok": True, "quiz": {"questions": [QUESTION]}}
        d.app = d.start_app()
        d.backend.offline = False
        return d

    def __exit__(self, *a):
        self.d.close()


def teacher(*subjects):
    return {"ok": True, "kind": "teacher", "subjects": list(subjects), "name": "Mr Test"}


OWNER = {"ok": True, "kind": "owner", "subjects": ["*"], "name": ""}


def subjects_offered(tab):
    for box in qm.find(tab, ttk.Combobox):
        if str(box.cget("textvariable")) == str(tab.subject_var):
            return list(box.cget("values"))


def everywhere(d):
    return (d.app.quiz_tab, d.app.assignment_tab, d.app.attachment_tab)


def visible(d):
    """The owner-only and everyone buttons that are on screen."""
    q, a, att = everywhere(d)
    q.show_part(None)
    out = set()
    for tab, names in ((q, ("Generate lesson files", "New lesson / clear form", "Delete lesson...",
                            "Recover deleted lesson...", "Empty trash...", "Save quiz questions", "Load for editing",
                            "Update", "+ Bulk paste...")),
                       (a, ("Update assignment page", "Update video", "Update solution video", "+ Bulk paste...")),
                       (att, ("Upload to Drive & add to lesson", "Replace selected file...", "Delete selected (Drive + list)"))):
        for name in names:
            if qm.button_shown(tab, name):
                out.add(("quiz " if tab is q else "assignment " if tab is a else "files ") + name)
    return out


OWNER_ONLY = {"quiz Generate lesson files", "quiz New lesson / clear form", "quiz Delete lesson...",
              "quiz Recover deleted lesson...", "quiz Empty trash...", "assignment Update assignment page",
              "assignment + Bulk paste..."}
EVERYONE = {"quiz Load for editing", "quiz Update", "quiz + Bulk paste...", "assignment Update video",
            "assignment Update solution video", "files Upload to Drive & add to lesson",
            "files Replace selected file...", "files Delete selected (Drive + list)"}


def as_owner():
    """the owner sees everything"""
    with start(OWNER) as d:
        check("asks the server who the token is", d.backend.calls[0] == {"action": "ping", "token": qm.TOKEN}, d.backend.calls)
        check("every subject on every page",
              all(subjects_offered(t) == ["Programming", "English", "Math", "Science"] for t in everywhere(d)),
              [subjects_offered(t) for t in everywhere(d)])
        got = visible(d)
        check("all the owner's buttons, and no 'Save quiz questions'", got == OWNER_ONLY | EVERYONE, got ^ (OWNER_ONLY | EVERYONE))
        d.app.show_page("lesson")
        d.app.update()
        check("the header has Generate", d.app.page_action_btn.winfo_manager() == "pack")
        check("the Claude key card is there", d.app.settings_page.claude_card.winfo_manager() != "")


def as_teacher():
    """a math teacher: only math, no lesson making"""
    with start(teacher("math")) as d:
        check("only Math is offered everywhere", all(subjects_offered(t) == ["Math"] for t in everywhere(d)),
              [subjects_offered(t) for t in everywhere(d)])
        check("the badge says who", "Mr Test" in d.app.teacher_badge_var.get() and "math" in d.app.teacher_badge_var.get(),
              d.app.teacher_badge_var.get())
        got = visible(d)
        want = EVERYONE | {"quiz Save quiz questions"}
        check("videos, questions and files only", got == want, got ^ want)
        q = d.app.quiz_tab
        check("name and description cannot be edited",
              str(q.lesson_name_entry.cget("state")) == "readonly" and str(q.lesson_desc_entry.cget("state")) == "readonly")
        for page in ("lesson", "quiz", "assignment"):
            d.app.show_page(page)
            check("no Generate / Update in the header (%s page)" % page, d.app.page_action_btn.winfo_manager() == "")
        check("the Claude key card is hidden", d.app.settings_page.claude_card.winfo_manager() == "")
        before = d.files()
        d.backend.calls.clear()
        d.fill(q, lesson_name="Mine")
        q.questions = [dict(QUESTION)]
        # the hidden buttons can still be reached by a shortcut: they must refuse
        for tab, name in ((q, "Generate lesson files"), (q, "New lesson / clear form"), (q, "Delete lesson..."),
                          (q, "Recover deleted lesson..."), (q, "Empty trash..."),
                          (d.app.assignment_tab, "Update assignment page")):
            qm.MESSAGES.clear()
            d.press(tab, name)
            check("%s: told the owner does this" % name, d.heard("owner"), d.said())
        check("nothing was written or sent", d.files() == before and d.backend.calls == [], d.backend.calls)


def teacher_fills_a_lesson():
    """a teacher adds questions, videos and files; lesson pages never change"""
    with start(teacher("math")) as d:
        q = d.app.quiz_tab
        d.app.show_page("lesson")
        d.choose(q, subject="Math", group=GROUP, lesson=LESSON)
        d.press(q, "Save quiz questions")
        check("saving before loading is refused (saved questions would be replaced)",
              d.heard("Load", "first") and not d.backend.sent("admin_set_quiz_content"), d.said())
        d.press(q, "Load for editing")
        check("loads the owner's name and the saved questions",
              q.lesson_name_var.get() == "Chapter 1 Lesson 1 | Sets" and q.questions == [QUESTION], q.questions)
        before = d.files()
        d.backend.calls.clear()
        d.paste(q, "WRITTEN: prove it\nModel: secretmodel")
        d.press(q, "Save quiz questions")
        check("sends the questions, then the model answers, and nothing else",
              d.backend.actions() == ["admin_set_quiz_content", "admin_set_written_models"], d.backend.actions())
        sent = d.backend.calls[0]
        body = json.loads(sent["content_json"])
        check("for this lesson, without the model answer",
              sent["lesson"] == KEY and (body["title"], body["subject"], body["lesson"]) ==
              ("Chapter 1 Lesson 1 | Sets", "math", LESSON) and [x["prompt"] for x in body["questions"]] ==
              ["old question", "prove it"] and "secretmodel" not in sent["content_json"], sent)
        check("and the model answer for the grading page",
              d.backend.calls[1]["models"][0]["model_answer"] == "secretmodel", d.backend.calls[1])
        check("no file changed", d.files() == before)
        d.backend.calls.clear()
        d.backend.refuse("admin_set_quiz_content", "Quiz is open.")
        d.paste(q, "TF: later\nCorrect: True")
        d.press(q, "Save quiz questions")
        check("a refusal is shown, model answers are not sent after it",
              d.heard("Quiz is open.", kind="error") and d.backend.actions() == ["admin_set_quiz_content"], d.backend.actions())
        check("and the form still counts as unsaved", q.dirty is True)
        d.backend.reply = {}
        d.backend.calls.clear()
        d.fill(q, video_url=EMBED)
        d.press(q, "Update")
        d.choose(d.app.assignment_tab, subject="Math", group=GROUP, lesson=LESSON)
        d.fill(d.app.assignment_tab, video_url=EMBED, solution_video_url=EMBED)
        d.press(d.app.assignment_tab, "Update video")
        d.press(d.app.assignment_tab, "Update solution video")
        check("the videos go to the server",
              [(c["lesson"], c["slot"], c["video_url"]) for c in d.backend.sent("admin_set_video")] ==
              [(KEY, "lesson", EMBED), (KEY, "lesson", EMBED), (KEY, "assignment", EMBED)], d.backend.calls)
        check("and no page changed", d.files() == before, sorted(k for k in before if before[k] != d.files()[k]))
        att = d.app.attachment_tab
        d.choose(att, subject="Math", group=GROUP)
        d.press(att, "Refresh")
        d.choose(att, lesson=LESSON)
        path = os.path.join(d.tmp, "sheet.pdf")
        with open(path, "wb") as f:
            f.write(b"x")
        att.selected_file_path.set(path)
        d.press(att, "Upload to Drive & add to lesson")
        changed = {k for k in set(d.files()) - set(before)}
        check("a file can be attached", changed == {"sheet.pdf", "site/" + KEY + "/attachments.json"}, changed)


def another_subject():
    """work on a subject the token does not cover is stopped before it is sent"""
    with start(teacher("math")) as d:
        qm.put(d.site, qm.GRADE1 + "/x/index.html", '<div class="media-slot">\n      Video coming soon\n    </div>\n')
        qm.put(d.site, qm.GRADE1 + "/x/quiz.html", "<div></div>")
        q = d.app.quiz_tab
        d.choose(q, subject="Programming", group="Baccalaureate / Grade 1 Secondary", lesson="x")
        before = d.files()
        d.backend.calls.clear()
        d.fill(q, video_url=EMBED)
        d.press(q, "Update")
        check("refused with the teacher's scope", d.heard("only covers math", kind="error"), d.said())
        check("nothing sent, nothing changed", d.backend.calls == [] and d.files() == before, d.backend.calls)


def two_subjects():
    """a teacher of two subjects gets both"""
    with start(teacher("science", "Math")) as d:
        check("Math and Science", all(subjects_offered(t) == ["Math", "Science"] for t in everywhere(d)),
              [subjects_offered(t) for t in everywhere(d)])
        check("still no lesson making", not (visible(d) & OWNER_ONLY), visible(d) & OWNER_ONLY)


def cannot_tell():
    """an old server or no internet: nothing is limited here (the server still decides)"""
    for name, ping in (("an old server", {"ok": True, "message": "pong"}), ("no internet", None)):
        with start(ping) as d:
            check(name + ": all subjects and the owner's buttons",
                  subjects_offered(d.app.quiz_tab) == ["Programming", "English", "Math", "Science"]
                  and OWNER_ONLY <= visible(d), visible(d))
            if ping is None:
                check("no internet: says the token could not be checked", "Could not verify" in d.app.teacher_badge_var.get(),
                      d.app.teacher_badge_var.get())


def nameless_refusal():
    """a token check that fails without saying why still opens the app"""
    with start({"ok": False, "error": ""}) as d:
        check("the pages are there, not only the checking panel", hasattr(d.app, "quiz_tab"))
        check("and it says the token could not be checked",
              "Could not check" in getattr(d.app, "teacher_problem", ""), getattr(d.app, "teacher_problem", None))


run([nameless_refusal, as_owner, as_teacher, teacher_fills_a_lesson, another_subject, two_subjects, cannot_tell])
