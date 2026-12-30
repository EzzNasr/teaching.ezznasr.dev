"""What leaves the computer: the backend calls, git and the deploy script, and what happens when a step fails."""
import base64
import json
import os
import threading
import tkinter as tk
from tkinter import ttk

import _qm as qm
from _check import check, run

G1 = ("Programming", "Baccalaureate / Grade 1 Secondary")
KEY = qm.GRADE1 + "/chapter-1-lesson-1"
EMBED = "https://www.youtube.com/embed/abcDEF12345"
LINK = "https://youtu.be/abcDEF12345"
QUESTIONS = """Q: secret question
A) secretwrong
B) secretright *

WRITTEN: written prompt
Marks: 4
Model: secretmodel
"""
SECRETS = ("secretright", "secretmodel", "secret question")


def generate(d, questions=QUESTIONS, **fields):
    d.choose(d.quiz, subject=G1[0], group=G1[1])
    d.paste(d.quiz, questions)
    fields.setdefault("lesson_name", "Chapter 1 Lesson 1")
    d.fill(d.quiz, **fields)
    d.press(d.quiz, "Generate lesson files")


def pages(d):
    return "".join(v.decode("utf-8", "replace") for k, v in d.files().items() if k.startswith("site/"))


def pick(d):
    d.choose(d.quiz, subject=G1[0], group=G1[1])
    d.press(d.quiz, "Refresh")
    d.choose(d.quiz, lesson="chapter-1-lesson-1")
    d.choose(d.assign, subject=G1[0], group=G1[1], lesson="chapter-1-lesson-1")
    d.choose(d.attach, subject=G1[0], group=G1[1])
    d.press(d.attach, "Refresh")
    d.choose(d.attach, lesson="chapter-1-lesson-1")
    d.backend.calls.clear()
    qm.MESSAGES.clear()


def lesson(bridge=True):
    d = qm.Desk(bridge=bridge)
    generate(d)
    pick(d)
    return d


def on_generate():
    """Generate: which actions, which fields"""
    with qm.Desk() as d:
        generate(d, video_url=LINK)
        b = d.backend
        changes = [a for a in b.actions() if not a.startswith(("admin_list", "admin_get"))]
        check("questions, then model answers, then the video",
              changes == ["admin_set_quiz_content", "admin_set_written_models", "admin_set_video"], b.actions())
        check("every request is a JSON POST to the configured address",
              set(b.urls) == {(qm.BRIDGE_URL, "POST", "application/json")}, set(b.urls))
        check("every request carries the token", all(c["token"] == qm.TOKEN for c in b.calls), b.calls)
        quiz = b.sent("admin_set_quiz_content")[0]
        body = json.loads(quiz["content_json"])
        qid = body["questions"][1]["qid"]
        check("quiz content: the lesson's full path", quiz["lesson"] == KEY and set(quiz) == {"action", "token", "lesson", "content_json"}, quiz)
        check("quiz content: title, subject, folder name and the two questions",
              (body["title"], body["subject"], body["lesson"], [q["type"] for q in body["questions"]]) ==
              ("Chapter 1 Lesson 1", "programming", "chapter-1-lesson-1", ["mcq", "written"])
              and body["questions"][0]["correct"] == [1] and body["questions"][0]["options"] == ["secretwrong", "secretright"],
              body)
        check("the model answer is not in the quiz content students are served", "secretmodel" not in quiz["content_json"])
        models = b.sent("admin_set_written_models")[0]
        check("model answers go separately, matched by the question's id",
              models["lesson"] == KEY and models["models"] == [{"question_id": qid, "max_marks": 4,
                                                                "model_answer": "secretmodel", "prompt": "written prompt"}], models)
        video = b.sent("admin_set_video")[0]
        check("video: lesson, slot and the embed address; the lock is left to the server",
              video == {"action": "admin_set_video", "token": qm.TOKEN, "lesson": KEY, "slot": "lesson", "video_url": EMBED}, video)
        check("no secret and no video address in any file of the site",
              not any(s in pages(d) for s in SECRETS + ("abcDEF12345",)))
        check("the search step runs on the site once", d.seo_runs == [d.site], d.seo_runs)
        check("generating starts no program (no git, no commit, no push)", qm.PROCESSES == [], qm.PROCESSES)
        check("the user is told it is done, with no errors",
              d.heard("Lesson files created") and not d.said("error") and not d.said("warning"), d.said())


def quiz_content_refused():
    """the backend refuses the questions"""
    with qm.Desk() as d:
        d.backend.refuse("admin_set_quiz_content", "Sheet is full.")
        generate(d)
        check("the refusal is shown in the server's words", d.heard("Sheet is full.", kind="error"), d.said())
        check("model answers are not sent after that", not d.backend.sent("admin_set_written_models"), d.backend.actions())
        check("the answers are never put in the pages instead", not any(s in pages(d) for s in SECRETS))


def offline():
    """no internet at all"""
    with qm.Desk() as d:
        d.backend.offline = True
        generate(d, video_url=LINK)
        check("told the server could not be reached", d.heard("no internet", kind="error"), d.said())
        check("told the video was not saved", d.heard("video couldn't be saved", kind="warning"), d.said())
        check("no answers and no video address are written into the site",
              not any(s in pages(d) for s in SECRETS + ("abcDEF12345",)))
        check("model answers not attempted once the questions failed", not d.backend.sent("admin_set_written_models"))


def odd_answers():
    """a server that answers with rubbish or an HTTP error"""
    with qm.Desk() as d:
        d.backend.reply["admin_set_quiz_content"] = b"<html>Google error</html>"
        generate(d)
        check("a non-JSON answer is an error, not a success", d.heard("wasn't JSON", kind="error"), d.said())
    with qm.Desk() as d:
        d.backend.reply["admin_set_quiz_content"] = {"ok": False}
        generate(d)
        check("ok:false without a reason is still an error", d.heard("unknown error", kind="error"), d.said())


def video_buttons():
    """the three video Update buttons"""
    for name, tab, field, button, page, slot in (
            ("lesson video", "quiz", "video_url", "Update", "index.html", "lesson"),
            ("quiz solution video", "quiz", "quiz_solution_video", None, "quiz.html", "quiz"),
            ("assignment solution video", "assign", "solution_video_url", "Update solution video", "assignment.html", "assignment")):
        with lesson() as d:
            t = getattr(d, tab)

            def press():
                if button:
                    d.press(t, button)
                else:
                    buttons = list(qm.find(t, tk.Button, "Update"))
                    buttons[1].invoke()
                    d.wait()
            path = KEY + "/" + page
            d.fill(t, **{field: LINK})
            d.backend.refuse("admin_set_video", "No.")
            before = d.files()
            press()
            check(name + ": refused -> shown, and no file changes", d.heard("No.", kind="error") and d.files() == before, d.said())
            d.backend.reply.clear()
            d.backend.offline = True
            press()
            check(name + ": offline -> no file changes", d.files() == before)
            d.backend.offline = False
            d.backend.calls.clear()
            press()
            sent = d.backend.sent("admin_set_video")
            check(name + ": sends lesson, slot %r and the embed address" % slot,
                  [(c["lesson"], c["slot"], c["video_url"]) for c in sent] == [(KEY, slot, EMBED)], d.backend.calls)
            check(name + ": the page shows the loading box, never the address",
                  "Loading video&hellip;" in d.text(path) and "abcDEF12345" not in d.text(path))
            check(name + ": the box shows the converted address",
                  getattr(t, field + ("_var" if not field.endswith("_var") else "")).get() == EMBED)
            d.backend.calls.clear()
            d.fill(t, **{field: ""})
            press()
            check(name + ": blank clears it on the server",
                  [(c["slot"], c["video_url"]) for c in d.backend.sent("admin_set_video")] == [(slot, "")], d.backend.calls)


def video_without_bridge():
    """with no bridge the video is embedded in the page"""
    with lesson(bridge=False) as d:
        d.fill(d.quiz, video_url="https://www.youtube.com/watch?v=abcDEF12345&t=3")
        d.press(d.quiz, "Update")
        check("the lesson page embeds it", '<iframe src="%s"' % EMBED in d.text(KEY + "/index.html"))
        check("nothing is sent", d.backend.calls == [], d.backend.calls)
        check("it says anyone can watch it, not that it is locked", d.heard("anyone can watch") and not d.heard("starts locked"))
        d.fill(d.quiz, video_url="")
        d.press(d.quiz, "Update")
        check("blank puts the placeholder back", "Video coming soon" in d.text(KEY + "/index.html")
              and "<iframe" not in d.text(KEY + "/index.html"))


def address_forms():
    """the links people paste"""
    for pasted in ("https://youtu.be/abcDEF12345?si=xyz", "https://www.youtube.com/shorts/abcDEF12345",
                   "https://m.youtube.com/watch?list=PL1&v=abcDEF12345", "  " + EMBED + "  "):
        check("%s -> embed address" % pasted.strip(), qm.video_url(pasted) == EMBED, qm.video_url(pasted))
    check("a Vimeo player address is kept", qm.video_url("https://player.vimeo.com/video/1") == "https://player.vimeo.com/video/1")
    check("blank stays blank", qm.video_url("   ") == "")


def video_parts():
    """a video in several parts"""
    with lesson() as d:
        d.backend.reply["admin_list_videos"] = {"ok": True, "videos": [
            {"lesson": KEY, "slot": "lesson", "embed_url": EMBED, "locked": True,
             "parts": [{"title": "One", "embed_url": EMBED}, {"title": "", "embed_url": EMBED + "B"}]}]}
        d.backend.reply["admin_set_video_parts"] = lambda p: {"ok": True, "lesson": p["lesson"], "locked": True, "parts": [
            {"title": x["title"], "embed_url": x["video_url"]} for x in p["parts"]]}
        page = d.raw(KEY + "/index.html")

        def edit(dlg):
            d.wait()
            d.button_in(dlg, "+ Add a part")
            entries = list(qm.find(dlg.winfo_children()[1], tk.Entry))
            check("the two saved parts are listed, plus the new one", len(entries) == 6, len(entries))
            entries[4].insert(0, "  Three   here ")
            entries[5].insert(0, "https://youtu.be/cccDEF12345")
            next(qm.find(dlg, tk.Button, "Down")).invoke()
            d.button_in(dlg, "Save parts")
            d.wait()
        d.press_with_dialog(d.quiz, "Parts…", edit)
        sent = d.backend.sent("admin_set_video_parts")
        check("the whole list is sent in the order shown, addresses converted",
              len(sent) == 1 and sent[0]["lesson"] == KEY and sent[0]["parts"] == [
                  {"title": "", "video_url": EMBED + "B"}, {"title": "One", "video_url": EMBED},
                  {"title": "Three here", "video_url": "https://www.youtube.com/embed/cccDEF12345"}], sent)
        check("the page keeps only the loading box", "abcDEF" not in d.text(KEY + "/index.html") and d.raw(KEY + "/index.html") == page)

        def missing(dlg):
            d.wait()
            d.button_in(dlg, "+ Add a part")
            d.button_in(dlg, "Save parts")
        d.backend.calls.clear()
        d.press_with_dialog(d.quiz, "Parts…", missing)
        check("a part with no link is refused, nothing sent",
              d.heard("Part 3", kind="error") and not d.backend.sent("admin_set_video_parts"), d.said())

        def refused(dlg):
            d.wait()
            d.button_in(dlg, "Save parts")
            d.wait()
        d.backend.refuse("admin_set_video_parts", "Same video twice.")
        d.press_with_dialog(d.quiz, "Parts…", refused)
        check("a refusal is shown and the page is unchanged",
              d.heard("Same video twice.", kind="error") and d.raw(KEY + "/index.html") == page, d.said())

        def unread(dlg):
            d.wait()
            check("if the current list cannot be read, Save stays off (so it cannot be wiped)",
                  d.state(dlg, "Save parts") == "disabled")
        d.backend.offline = True
        d.press_with_dialog(d.quiz, "Parts…", unread)


def changes_while_generating():
    """what is changed while a lesson is being generated is not counted as part of it"""
    with qm.Desk(bridge=False) as d:
        d.choose(d.quiz, subject=G1[0], group=G1[1])
        d.paste(d.quiz, "TF: ok\nCorrect: True\n")
        d.fill(d.quiz, lesson_name="Chapter 1 Lesson 1")
        next(qm.find(d.quiz, tk.Button, "Generate lesson files")).invoke()
        d.fill(d.quiz, lesson_desc="typed while it was still working")
        d.wait()
        check("words typed while generating still show as unsaved", "unsaved" in d.quiz.lesson_banner_var.get(),
              d.quiz.lesson_banner_var.get())
    with qm.Desk() as d:
        release = threading.Event()
        d.backend.reply["admin_set_quiz_content"] = lambda p: (release.wait(10), {"ok": True})[1]
        d.choose(d.quiz, subject=G1[0], group=G1[1])
        d.paste(d.quiz, "TF: one\nCorrect: True\n\nTF: two\nCorrect: True\n")
        d.fill(d.quiz, lesson_name="Chapter 1 Lesson 1")
        next(qm.find(d.quiz, tk.Button, "Generate lesson files")).invoke()

        def add(dlg):
            box = next(w for w in qm.find(dlg, tk.Text) if str(w.cget("state")) == "normal")
            box.insert("1.0", "TF: added later\nCorrect: True\n")
            d.button_in(dlg, "Add questions")
            d.root.after(100, release.set)
        d.press_with_dialog(d.quiz, "+ Bulk paste...", add)
        sent = json.loads(d.backend.sent("admin_set_quiz_content")[0]["content_json"])["questions"]
        check("a question added while generating is not sent", len(sent) == 2, sent)
        check("and the pages count the questions that were sent",
              "2 questions" in d.text(KEY + "/index.html") and "2 questions" in d.text(KEY + "/quiz.html"),
              d.text(KEY + "/index.html")[-900:])


def other_lessons_parts():
    """saving another lesson's video parts leaves the open form alone"""
    with lesson() as d:
        d.choose(d.quiz, lesson="chapter-1-lesson-1")
        d.press(d.quiz, "Load for editing")
        qm.put(d.site, qm.GRADE1 + "/other/index.html", '<div class="media-slot">\n      Video coming soon\n    </div>\n')
        qm.put(d.site, qm.GRADE1 + "/other/quiz.html", "<div></div>")
        d.press(d.quiz, "Refresh")
        d.backend.reply["admin_list_videos"] = {"ok": True, "videos": [
            {"lesson": qm.GRADE1 + "/other", "slot": "lesson", "embed_url": EMBED, "locked": True}]}
        d.backend.reply["admin_set_video_parts"] = lambda p: {"ok": True, "lesson": p["lesson"], "locked": True, "parts": [
            {"title": x["title"], "embed_url": x["video_url"]} for x in p["parts"]]}
        d.choose(d.quiz, lesson="other")
        d.fill(d.quiz, video_url="")

        def save(dlg):
            d.wait()
            d.button_in(dlg, "Save parts")
            d.wait()
        d.press_with_dialog(d.quiz, "Parts…", save)
        check("the parts were saved for the other lesson",
              [c["lesson"] for c in d.backend.sent("admin_set_video_parts")] == [qm.GRADE1 + "/other"], d.backend.calls)
        check("the video box of the open lesson is not filled with them", d.quiz.video_url_var.get() == "",
              d.quiz.video_url_var.get())


def model_answers_with_no_bridge():
    """with no bridge, Update assignment page says the model answers were not saved"""
    with lesson(bridge=False) as d:
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Answer these.")
        d.press(d.assign, "Update assignment page")
        check("warned that the model answers were saved nowhere",
              d.heard("Model answers not saved", kind="warning"), d.said())


def listed(d):
    return json.loads(d.text(KEY + "/attachments.json"))


def attachments():
    """upload, replace, delete and remove a file"""
    with lesson() as d:
        first = os.path.join(d.tmp, "notes.pdf")
        second = os.path.join(d.tmp, "slides.pptx")
        for path, data in ((first, b"%PDF-one"), (second, b"two")):
            with open(path, "wb") as f:
                f.write(data)

        def upload(title, path):
            d.attach.selected_file_path.set(path)
            d.fill(d.attach, title=title)
            d.press(d.attach, "Upload to Drive & add to lesson")
        d.backend.refuse("upload_attachment", "Too big.")
        before = d.files()
        upload("Notes", first)
        check("a refused upload lists nothing", d.heard("Too big.", kind="error") and d.files() == before, d.said())
        d.backend.offline = True
        upload("Notes", first)
        check("an upload with no internet lists nothing", d.files() == before)
        d.backend.offline, d.backend.reply = False, {}
        d.backend.calls.clear()
        upload("ملاحظات", first)
        sent = d.backend.sent("upload_attachment")
        check("upload sends subject, lesson, file name, type, title and the bytes",
              sent and sent[0] == {"action": "upload_attachment", "token": qm.TOKEN, "subject": "programming",
                                   "lesson": "chapter-1-lesson-1", "filename": "notes.pdf", "mime_type": "application/pdf",
                                   "title": "ملاحظات", "data_base64": base64.b64encode(b"%PDF-one").decode()}, sent)
        check("the lesson lists title, file id and type",
              listed(d) == [{"title": "ملاحظات", "drive_file_id": "1FileIdForTests", "type": "pdf"}], listed(d))
        listbox = next(qm.find(d.attach, tk.Listbox))

        def select():
            listbox.selection_clear(0, "end")
            listbox.selection_set(0)
        before = d.files()
        d.backend.calls.clear()
        d.backend.refuse("upload_attachment", "No.")
        qm.FILES.append(second)
        select()
        d.press(d.attach, "Replace selected file...")
        check("a failed replace keeps the old file: nothing deleted, list unchanged",
              not d.backend.sent("delete_attachment") and d.files() == before, d.backend.actions())
        d.backend.reply = {"upload_attachment": {"ok": True, "file_id": "1SecondId"}}
        d.backend.calls.clear()
        qm.FILES.append(second)
        select()
        d.press(d.attach, "Replace selected file...")
        check("replace uploads first, then trashes the old one",
              d.backend.actions() == ["upload_attachment", "delete_attachment"]
              and d.backend.calls[1]["file_id"] == "1FileIdForTests", d.backend.calls)
        check("same title, new file and type",
              listed(d) == [{"title": "ملاحظات", "drive_file_id": "1SecondId", "type": "pptx"}], listed(d))
        before = d.files()
        d.backend.refuse("delete_attachment", "Gone wrong.")
        select()
        d.press(d.attach, "Delete selected (Drive + list)")
        check("a failed delete keeps it listed", d.heard("Gone wrong.", kind="error") and d.files() == before, d.said())
        d.backend.reply = {}
        d.backend.calls.clear()
        qm.ANSWERS.append(False)
        select()
        d.press(d.attach, "Delete selected (Drive + list)")
        check("answering No deletes nothing", d.backend.calls == [] and d.files() == before)
        select()
        d.press(d.attach, "Delete selected (Drive + list)")
        check("delete trashes the file and unlists it",
              d.backend.calls == [{"action": "delete_attachment", "token": qm.TOKEN, "file_id": "1SecondId"}]
              and listed(d) == [], d.backend.calls)
        upload("Keep", first)
        d.backend.calls.clear()
        select()
        d.press(d.attach, "Remove from list only (leaves file in Drive)")
        check("remove from list only sends nothing", listed(d) == [] and d.backend.calls == [])
    with lesson(bridge=False) as d:
        d.attach.selected_file_path.set(os.path.join(d.tmp, "config.json"))
        d.press(d.attach, "Upload to Drive & add to lesson")
        check("with no bridge an upload is refused and nothing is sent",
              d.heard("Drive bridge", kind="error") and d.backend.calls == [], d.said())


def assignment_update():
    """Update assignment page with a written question"""
    with lesson() as d:
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Answer these.")
        d.press(d.assign, "Update assignment page")
        sent = d.backend.sent("admin_set_written_models")
        check("only the model answers are sent, for this lesson",
              len(sent) == 1 and sent[0]["lesson"] == KEY and sent[0]["models"][0]["model_answer"] == "secretmodel"
              and not d.backend.sent("admin_set_quiz_content"), d.backend.actions())
        check("the page has no model answer", "secretmodel" not in d.text(KEY + "/assignment.html"))
        d.backend.refuse("admin_set_written_models", "Denied.")
        qm.MESSAGES.clear()
        d.press(d.assign, "Update assignment page")
        check("a refusal is reported as model answers not saved", d.heard("Model answers not saved", "Denied.", kind="error"), d.said())
        check("and the page still has none", "secretmodel" not in d.text(KEY + "/assignment.html"))
        d.backend.calls.clear()
        before = d.files()
        d.assign.graded_items = []
        d.press(d.assign, "Update assignment page")
        check("graded with no questions: refused, nothing sent or written",
              d.heard("No graded questions", kind="error") and d.backend.calls == [] and d.files() == before)


def lesson_tags():
    """Lesson tags: what is sent and what a refusal does"""
    with lesson() as d:
        tags = qm.TagsTab(d.root, d.site_var, d.status)
        d.wait()
        d.backend.calls.clear()
        tree = next(qm.find(tags, ttk.Treeview))
        tree.selection_set(KEY)
        d.root.update()
        d.fill(tags, chapter="1", term="2")
        d.backend.refuse("admin_set_lesson_tags", "Chapter 1 is in term 1.")
        d.press(tags, "Save tag")
        check("sends lesson, chapter and term",
              d.backend.calls == [{"action": "admin_set_lesson_tags", "token": qm.TOKEN, "lesson": KEY,
                                   "chapter": "1", "term": "2"}], d.backend.calls)
        check("the server's reason is shown and the row stays untagged",
              d.heard("Chapter 1 is in term 1.", kind="error") and str(tree.item(KEY, "values")[2]) == "", tree.item(KEY, "values"))
        d.backend.reply = {"admin_set_lesson_tags": {"ok": True, "chapter": 1, "term": 2}}
        d.press(tags, "Save tag")
        check("a saved tag shows in the list", [str(v) for v in tree.item(KEY, "values")[2:]] == ["1", "2"], tree.item(KEY, "values"))
        d.backend.calls.clear()
        d.fill(tags, chapter="1", term="")
        d.press(tags, "Save tag")
        check("only one of chapter/term is refused before sending", d.backend.calls == [] and d.heard("BOTH", kind="error"))


def site_assets():
    """Sync site assets: the engines get the bridge address; the check beforehand writes nothing"""
    with qm.Desk() as d:
        changes = qm.preview_assets(d.site, qm.BRIDGE_URL)
        check("preview lists every file as new and writes nothing",
              {c[1] for c in changes} == {"new"} and os.listdir(d.path("assets")) == [], changes)
        written = [os.path.basename(p) for p in qm.sync_assets(d.site, "  " + qm.BRIDGE_URL + " ")]
        check("the engines and stylesheets are written",
              set(written) >= {"auth.js", "quiz.js", "assign.js", "attachments.js", "video.js", "base.css", "forms.css"}, written)
        everything = "".join(d.text("assets/" + n) for n in written)
        check("with the address filled in", qm.BRIDGE_URL in everything and "{{DRIVE_ENDPOINT}}" not in everything)
        check("and no token in them", qm.TOKEN not in everything)
        check("afterwards there is nothing to change", qm.preview_assets(d.site, qm.BRIDGE_URL) == [])
        qm.put(d.site, "assets/quiz.js", "edited by hand\n")
        changes = qm.preview_assets(d.site, qm.BRIDGE_URL)
        check("a hand edit is reported before it would be lost", [(c[0], c[1]) for c in changes] == [("quiz.js", "changed")], changes)


def git_and_deploy():
    """the backend deploy: git is only read, and each problem stops a real deploy"""
    with qm.Desk() as d:
        sha = "a" * 40
        good = {"rev-parse HEAD": (0, sha), "rev-parse --abbrev-ref HEAD": (0, "main"),
                "status --porcelain --untracked-files=no": (0, ""), "rev-parse origin/main": (0, sha),
                "branch -r --contains " + sha: (0, "  origin/main")}
        qm.GIT.update(good)
        facts = qm.deploy_flow.git_facts(d.site)
        check("a clean, pushed main has no problem", qm.deploy_flow.problems(facts, False) == [], facts)
        verbs = {p[1] for p in qm.PROCESSES}
        check("git is only asked questions", verbs <= {"rev-parse", "status", "branch"}, qm.PROCESSES)
        for name, change, word in (
                ("uncommitted changes", {"status --porcelain --untracked-files=no": (0, " M x")}, "uncommitted"),
                ("not pushed", {"branch -r --contains " + sha: (0, "")}, "not on GitHub"),
                ("not main", {"rev-parse origin/main": (0, "b" * 40)}, "not origin/main"),
                ("not a checkout", {"rev-parse HEAD": (1, "")}, "not a git checkout")):
            qm.GIT.clear()
            qm.GIT.update(good)
            qm.GIT.update(change)
            probs = qm.deploy_flow.problems(qm.deploy_flow.git_facts(d.site), False)
            check(name + " is named", len(probs) == 1 and word in probs[0], probs)
        check("no script in the folder: no command", qm.deploy_flow.command(d.site)[0] is None)
        qm.put(d.site, "scripts/deploy_backend.js", "//\n")
        os.makedirs(d.path("node_modules/@google/clasp"))
        real_which = qm.deploy_flow.shutil.which
        qm.deploy_flow.shutil.which = lambda name: "node"
        try:
            check("a check is a dry run", qm.deploy_flow.command(d.site, dry_run=True)[0] == ["node", "scripts/deploy_backend.js"])
            check("a deploy says --yes; another branch only when allowed",
                  qm.deploy_flow.command(d.site, dry_run=False)[0] == ["node", "scripts/deploy_backend.js", "--yes"]
                  and qm.deploy_flow.command(d.site, False, True)[0][-2:] == ["--yes", "--allow-branch"])
            ran = []
            call = lambda cmd, **k: ran.append(cmd) or 0
            import contextlib
            import io
            os_system, os.system = os.system, lambda *_a: 0
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    for typed in ("", "deploy", "yes"):
                        qm.deploy_runner._main(d.site, "deploy", ask=lambda _p, t=typed: t, call=call)
                    check("without typing DEPLOY nothing runs", ran == [], ran)
                    qm.deploy_runner._main(d.site, "deploy", ask=lambda _p: "DEPLOY", call=call)
                    qm.deploy_runner._main(d.site, "check", ask=lambda _p: "", call=call)
            finally:
                os.system = os_system
            check("typing DEPLOY deploys; a check runs without it",
                  [c[1:] for c in ran] == [["scripts/deploy_backend.js", "--yes"], ["scripts/deploy_backend.js"]], ran)
        finally:
            qm.deploy_flow.shutil.which = real_which


def deploy_window():
    """the Settings page's deploy window: Deploy is off while something would stop it"""
    with qm.Desk() as d:
        qm.put(d.site, "tools/quiz-maker-v2/apps_script/deploy.json",
               json.dumps({"scriptId": "s", "deploymentId": "dep", "files": []}))
        d.root.site_root_var = d.site_var
        qm.GIT.update({"rev-parse HEAD": (0, "a" * 40), "status --porcelain --untracked-files=no": (0, " M x")})
        state = {}

        def look(dlg):
            state["deploy"] = str(next(qm.find(dlg, tk.Button, "Deploy to live")).cget("state"))
            d.button_in(dlg, "Cancel")
        d.root.after(20, lambda: look(next(w for w in d.root.winfo_children() if isinstance(w, tk.Toplevel))))
        qm.deploy_window.start(d.root, False)
        check("Deploy to live is disabled with uncommitted changes", state == {"deploy": "disabled"}, state)
        check("cancelling runs nothing but git questions", all(os.path.basename(p[0]).startswith("git") for p in qm.PROCESSES), qm.PROCESSES)


def deploy_button():
    """Settings has the Deploy buttons; one press and one confirmation start the deploy script in the chosen folder"""
    with qm.Desk(tabs=False) as d:
        other = os.path.join(d.tmp, "chosen-site")
        qm.make_site(other)
        qm.put(other, "scripts/deploy_backend.js", "//\n")
        qm.put(other, "tools/quiz-maker-v2/apps_script/deploy.json",
               json.dumps({"scriptId": "s", "deploymentId": "dep", "files": [{"repo": "Code.gs", "live": "Code"}]}))
        os.makedirs(os.path.join(other, "node_modules", "@google", "clasp"))
        sha = "a" * 40
        qm.GIT.update({"rev-parse HEAD": (0, sha), "rev-parse --abbrev-ref HEAD": (0, "main"),
                       "status --porcelain --untracked-files=no": (0, ""), "rev-parse origin/main": (0, sha),
                       "branch -r --contains " + sha: (0, "  origin/main")})
        app = d.start_app()
        app.site_root_var.set(other)          # the site folder the user chose
        app.show_page("settings")
        real_which, qm.deploy_flow.shutil.which = qm.deploy_flow.shutil.which, lambda name: "node"
        try:
            for button, go, flags in (("Check only (dry run)", "Run the check", []),
                                      ("Deploy to live…", "Deploy to live", ["--yes"])):
                check("Settings shows %r" % button, qm.button_shown(app.settings_page, button))
                for confirm in (False, True):
                    del qm.STARTED_IN[:]
                    seen = []

                    def answer(dlg):
                        seen.extend(str(w.cget("text")) for w in qm.find(dlg, tk.Label))
                        d.button_in(dlg, go if confirm else "Cancel")
                    d.press_with_dialog(app.settings_page, button, answer)
                    check("%s asks first, naming the chosen folder" % button,
                          any(os.path.join(other, "tools") in t for t in seen), seen)
                    if not confirm:
                        check("%s cancelled: nothing is started" % button, qm.STARTED_IN == [], qm.STARTED_IN)
                    else:
                        check("%s confirmed: the deploy script, once, in the chosen folder" % button,
                              qm.STARTED_IN == [(["node", "scripts/deploy_backend.js"] + flags, other)], qm.STARTED_IN)
        finally:
            qm.deploy_flow.shutil.which = real_which


run([on_generate, quiz_content_refused, offline, odd_answers, video_buttons, video_without_bridge, address_forms,
     video_parts, attachments, assignment_update, lesson_tags, site_assets, git_and_deploy, deploy_window,
     deploy_button, changes_while_generating, other_lessons_parts, model_answers_with_no_bridge])
