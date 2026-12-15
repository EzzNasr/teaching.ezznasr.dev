#!/usr/bin/env python3
"""R-QM-HUB: the Quiz Maker hub window (app_main.App): the sidebar pages, the Lesson / Quiz split of the old Quiz
Maker tab, one selected lesson shared across the Lesson pages, the Settings page (no popup) with the Claude inbox
task key moved there from the WhatsApp phone page, and the teacher lock inside the hub.

Builds the real App against a temp copy of the site and a local fake backend. Only fake tokens and a fake key.
Skipped without tkinter or a display (CI). No real network; dialogs are answered automatically.
"""
import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
QM = os.path.abspath(os.path.join(HERE, ".."))
SITE_SRC = os.path.abspath(os.path.join(QM, "..", ".."))
sys.path.insert(0, QM)

fails = 0


def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  " + str(detail)))
    fails += 0 if ok else 1


try:
    import tkinter as tk
    _probe = tk.Tk()
    _probe.destroy()
except Exception as e:
    print("SKIP no tkinter / no display (%s)" % e.__class__.__name__)
    sys.exit(0)

BODIES = []
KEY = {"set": False}


class Backend(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        BODIES.append(body)
        a = body.get("action")
        r = {"ok": True}
        if a == "admin_list_lesson_tags":
            r["tags"] = []
        elif a == "admin_list_videos":
            r["videos"] = []
        elif a == "admin_fu2_wa_claude_key_set":
            KEY.clear()
            KEY.update({"set": False} if body.get("clear") else
                       {"set": True, "ends_with": body["key"][-4:], "saved_at": "2026-12-15 10:00"})
            r.update(KEY)
        elif a == "admin_fu2_wa_claude_key_status":
            r.update(KEY)
        out = json.dumps(r).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Backend)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/exec" % srv.server_address[1]

tmp = tempfile.mkdtemp(prefix="qm_hub_")
site = os.path.join(tmp, "site")
os.makedirs(site)
for name in ("CNAME", "index.html"):
    shutil.copy(os.path.join(SITE_SRC, name), site)
for name in ("assets", "programming"):
    shutil.copytree(os.path.join(SITE_SRC, name), os.path.join(site, name))

from modules import common, background  # noqa: E402
common.CONFIG_PATH = os.path.join(tmp, "config.json")
json.dump({"site_root": site, "drive_web_app_url": URL, "drive_admin_token": "fake-admin-token"},
          open(common.CONFIG_PATH, "w"))

from tkinter import messagebox  # noqa: E402
DIALOGS = []
for _n in ("showinfo", "showerror", "showwarning", "askyesno"):
    setattr(messagebox, _n, (lambda n: lambda title, msg="", **kw: DIALOGS.append((n, title)) or True)(_n))

import app_main  # noqa: E402

app = app_main.App()
app.withdraw()


def pump_until(cond, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        app.update()
        if cond():
            return True
        time.sleep(0.005)
    return False


def idle():
    return pump_until(lambda: not background.runner_for(app).busy)


packed = lambda w: w.winfo_manager() != ""          # noqa: E731

try:
    check("startup: the pages are built after the token check", pump_until(lambda: hasattr(app, "settings_page")))
    idle()

    # 1. the sidebar: LESSON with its five sub-pages, then TOOLS
    check("sidebar: seven pages in order",
          app_main.PAGE_KEYS == ["lesson", "attachments", "quiz", "assignment", "tags", "whatsapp", "settings"])
    check("sidebar: Lesson group holds Lesson, Attachments, Quiz, Assignment, Lesson tags",
          [p[0] for p in app_main.PAGES if p[1] == "LESSON"] == list(app_main.LESSON_PAGES))
    check("sidebar: an entry per page", sorted(app._nav_items) == sorted(app_main.PAGE_KEYS))
    caps = [w.cget("text") for w in app.nav_frame.winfo_children() if w.winfo_class() == "Label"]
    check("sidebar: group captions", caps == ["LESSON", "TOOLS"], caps)
    check("startup: opens on the Lesson page", app._page == "lesson", app._page)

    # 2. every page shows on its own, with its header
    q = app.quiz_tab
    for key in app_main.PAGE_KEYS:
        app.show_page(key)
        app.update()
        shown = [k for k, w in app._page_widgets.items() if packed(w)]
        check("page %s: only its widget is shown" % key,
              all(app._page_widgets[k] is app._page_widgets[key] for k in shown) and shown, shown)
    app.show_page("lesson")
    check("Lesson page: open/new/details/assignment, no questions",
          packed(q.lesson_page) and not packed(q.quiz_page) and packed(q.load_btn) and packed(q.new_lesson_btn))
    check("Lesson page: header action is Generate", packed(app.page_action_btn)
          and app.page_action_btn.cget("text") == "Generate lesson files")
    app.show_page("quiz")
    check("Quiz page: questions + Generate, no lesson picker",
          packed(q.quiz_page) and not packed(q.lesson_page) and packed(q.generate_btn))
    check("Quiz page: title sits under Lesson", app.page_title_var.get() == "Lesson  ›  Quiz", app.page_title_var.get())
    check("Quiz page: says which lesson the questions belong to", q.lesson_banner_var.get().startswith("New lesson"),
          q.lesson_banner_var.get())
    q.lesson_name_var.set("Hub Check")
    check("Quiz page: banner follows the lesson name and marks unsaved", "Hub Check" in q.lesson_banner_var.get()
          and "unsaved" in q.lesson_banner_var.get(), q.lesson_banner_var.get())
    check("header: unsaved marker on the Quiz page", "Unsaved" in app.dirty_var.get())
    app.show_page("whatsapp")
    check("header: no unsaved marker off the Lesson pages", app.dirty_var.get() == "")
    check("undo: the question list ignores Ctrl+Z off its page", not q._is_active_tab())
    app.show_page("quiz")
    check("undo: works on the Quiz page", q._is_active_tab())
    app.show_section(3)
    check("Ctrl+4 opens Assignment", app._page == "assignment")
    app._configure_drive()
    check("Ctrl+, / Drive bridge click opens the Settings page (no popup window)", app._page == "settings"
          and not [w for w in app.winfo_children() if isinstance(w, tk.Toplevel)])

    # 3. one lesson shared across the Lesson pages
    q._new_lesson()
    app.show_page("lesson")
    lessons = list(q.delete_lesson_combo["values"])
    check("site copy has lessons to pick", len(lessons) >= 2, lessons)
    pick = lessons[1]
    q.delete_lesson_var.set(pick)
    app.show_page("attachments")
    check("pick on Lesson -> same lesson on Attachments", app.attachment_tab.lesson_var.get() == pick,
          app.attachment_tab.lesson_var.get())
    app.show_page("assignment")
    check("...and on Assignment", app.assignment_tab.lesson_var.get() == pick)
    app.assignment_tab.lesson_var.set(lessons[0])
    app.show_page("lesson")
    check("pick on Assignment -> back on Lesson (form empty)", q.delete_lesson_var.get() == lessons[0])
    q._editing = {"subject_slug": "programming", "group_relpath": "", "lesson_slug": lessons[0]}
    app.show_page("attachments")
    app.attachment_tab.lesson_var.set(pick)
    app.show_page("lesson")
    check("a lesson loaded for editing is never switched from another page", q.delete_lesson_var.get() == lessons[0])
    q._editing = None

    # 4. Settings: the Claude key lives here now, never on the WhatsApp page
    sp = app.settings_page
    check("WhatsApp page has no Claude key box any more", not hasattr(app.wa_phone_tab, "ck_var"))
    check("Settings: Claude key entry is masked", sp.ck_entry.cget("show") == "•")
    check("Settings: the old cards are there", all(hasattr(sp, n) for n in ("url_var", "token_var", "site_path_var",
                                                                          "backend_info_var")) and app.sync_btn is not None)
    app.show_page("settings")
    sp.ck_var.set("fake-claude-key-9876")
    sp._ck_save()
    check("Claude key: entry cleared at once", sp.ck_var.get() == "")
    idle()
    sent = [b for b in BODIES if b.get("action") == "admin_fu2_wa_claude_key_set"]
    check("Claude key: sent once with the admin token", len(sent) == 1 and sent[0]["key"] == "fake-claude-key-9876"
          and sent[0]["token"] == "fake-admin-token", sent)
    check("Claude key: shown as set + last 4", sp.ck_state.get().startswith("Set, ending ...9876"), sp.ck_state.get())
    sp._ck_check()
    idle()
    check("Claude key: Check asks the status", BODIES[-1].get("action") == "admin_fu2_wa_claude_key_status")
    sp._ck_clear()
    idle()
    check("Claude key: Remove sends clear, never a key", BODIES[-1].get("clear") is True and "key" not in BODIES[-1])
    check("Claude key: shown as not set", sp.ck_state.get().startswith("Not set"), sp.ck_state.get())

    # 5. teacher lock inside the hub
    q.apply_teacher_lock(True)
    check("teacher: Save quiz questions on the Quiz page, no Generate / New lesson",
          packed(q.save_questions_btn) and not packed(q.generate_btn) and not packed(q.new_lesson_btn))
    q.apply_teacher_lock(False)
    check("owner again: assignment card back on the Lesson page",
          packed(q._frames["assign"]) and q._frames["assign"].pack_info()["in"] is q.lesson_page)
finally:
    app.destroy()
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)

print("\n%s" % ("all passed" if not fails else "%d failed" % fails))
sys.exit(1 if fails else 0)
