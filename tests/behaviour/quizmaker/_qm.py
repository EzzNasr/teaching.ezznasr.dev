"""The only file in this folder that imports the Quiz Maker. After the big modules are split, edit this one.

It builds the real tabs in a hidden window over a made-up site in a temp folder, and replaces everything that would
leave the computer or ask the user something: the backend (urlopen), sockets, subprocesses (git, node, ssh), the web
browser, message boxes and file pickers, the config file and the SEO build. Tests press the app's own buttons.
"""
import gc
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import webbrowser

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
APP_DIR = os.path.join(REPO, "tools", "quiz-maker-v2")
sys.path.insert(0, APP_DIR)

import tkinter as tk                                        # noqa: E402
from tkinter import ttk, messagebox, filedialog             # noqa: E402

# ---- the app (every import from it is here) --------------------------------------------------------------------------
from modules import common, background, theme, teacher_mode, deploy_flow, deploy_runner, deploy_window  # noqa: E402
from modules import bulk_parser, site_assets, video_slots, preview_server   # noqa: E402
from modules.quiz_tab import QuizTab                        # noqa: E402
from modules.assignment_tab import AssignmentTab            # noqa: E402
from modules.attachment_tab import AttachmentTab            # noqa: E402
from modules.tags_tab import TagsTab                        # noqa: E402
import app_main                                             # noqa: E402

parse_bulk = bulk_parser.parse_bulk_graded_questions             # (text, current_chapter) -> questions
sync_assets = site_assets.sync_site_assets                       # (site, url)
preview_assets = site_assets.preview_site_assets_changes         # (site, url)
video_url = video_slots.normalize_video_url
stop_preview = preview_server.stop_preview_server
REAL_SEO_BUILD = common.run_seo_build
ALL_SUBJECTS = list(common.SUBJECTS)

BRIDGE_URL = "https://bridge.invalid/exec"
TOKEN = "test-token"


# ---- nothing leaves this computer ------------------------------------------------------------------------------------
def _no_network(self, address, *a, **k):
    raise OSError("blocked by the test: %r" % (address,))


socket.socket.connect = _no_network

PROCESSES = []        # every argv the app tried to start
STARTED_IN = []       # (argv, folder) of each program it tried to run alongside itself
GIT = {}              # "rev-parse HEAD" -> (code, stdout): the stand-in git


def _fake_run(argv, *a, **k):
    PROCESSES.append(list(argv))
    if argv and os.path.basename(str(argv[0])).lower().startswith("git"):
        code, out = GIT.get(" ".join(argv[1:]), (1, ""))
        return subprocess.CompletedProcess(argv, code, out, "")
    raise OSError("blocked by the test: %r" % (argv,))


class _NoPopen:
    def __init__(self, argv, *a, **k):
        PROCESSES.append(list(argv))
        STARTED_IN.append((list(argv), k.get("cwd")))
        raise OSError("blocked by the test")


subprocess.run, subprocess.Popen = _fake_run, _NoPopen
subprocess.call = lambda argv, *a, **k: (PROCESSES.append(list(argv)), 1)[1]
OPENED = []
webbrowser.open = lambda url, *a, **k: OPENED.append(url)


class Backend:
    """Stands in for the Apps Script /exec. calls: every payload, in order. reply[action]: dict or fn(payload)."""

    def __init__(self):
        self.calls, self.reply, self.offline, self.urls = [], {}, False, []

    def urlopen(self, req, timeout=None):
        payload = json.loads(req.data.decode("utf-8"))
        self.calls.append(payload)
        self.urls.append((req.full_url, req.get_method(), req.get_header("Content-type")))
        if self.offline:
            raise urllib.error.URLError("no internet")
        out = self.reply.get(payload["action"], self.default)
        out = out(payload) if callable(out) else out

        class Resp:
            def __enter__(s):
                return s

            def __exit__(s, *a):
                return False

            def read(s):
                return out if isinstance(out, bytes) else json.dumps(out).encode("utf-8")
        return Resp()

    @staticmethod
    def default(payload):
        return {
            "admin_list_videos": {"ok": True, "videos": []},
            "admin_get_quiz_content": {"ok": True, "quiz": None},
            "admin_get_written_models": {"ok": True, "models": []},
            "upload_attachment": {"ok": True, "file_id": "1FileIdForTests", "view_url": "https://x.invalid/f"},
            "admin_list_lesson_tags": {"ok": True, "tags": []},
        }.get(payload["action"], {"ok": True})

    def refuse(self, action, why="Not allowed."):
        self.reply[action] = {"ok": False, "error": why}

    def actions(self):
        return [c["action"] for c in self.calls]

    def sent(self, action):
        return [c for c in self.calls if c["action"] == action]


# ---- message boxes and file pickers ----------------------------------------------------------------------------------
MESSAGES = []         # (kind, title, text)
ANSWERS = []          # answers for the next yes/no questions (True when empty)
FILES = []            # paths the next file pickers return


def _box(kind):
    def show(title, message, *a, **k):
        MESSAGES.append((kind, title, str(message)))
        if kind == "ask":
            return ANSWERS.pop(0) if ANSWERS else True
        return "ok"
    return show


messagebox.showinfo, messagebox.showerror, messagebox.showwarning = _box("info"), _box("error"), _box("warning")
messagebox.askyesno = _box("ask")
filedialog.askopenfilename = filedialog.asksaveasfilename = lambda *a, **k: (FILES.pop(0) if FILES else "")

_REAL_UUID4 = uuid.uuid4


def freeze_ids():
    """Written-question ids become w00000001, w00000002, ... from here on."""
    n = [0]

    def fake():
        n[0] += 1
        return uuid.UUID(int=n[0] << 96)
    uuid.uuid4 = fake


# ---- made-up site ----------------------------------------------------------------------------------------------------
def grid_page(title, cards=""):
    return ('<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="UTF-8"><title>%s</title></head>\n<body>\n<main>\n'
            '<section>\n  <div class="wrap">\n    <div class="lessons">\n%s</div>\n  </div>\n</section>\n</main>\n'
            '</body>\n</html>\n') % (title, cards)


GRADE1 = "programming/baccalaureate/grade-1-secondary"
SCIENCE = "science/preparatory/grade-3-preparatory"
MATH = "math/preparatory/grade-3-preparatory"


def make_site(root):
    for d in ("assets", "programming/baccalaureate/grade-1-secondary", "science/preparatory/grade-3-preparatory",
              "math/preparatory/grade-3-preparatory", "english"):
        os.makedirs(os.path.join(root, d), exist_ok=True)
    put(root, "CNAME", "test.invalid\n")
    for g, t in ((GRADE1, "Grade 1"), (SCIENCE, "Science"), (MATH, "Math")):
        put(root, g + "/index.html", grid_page(t))


def put(root, rel, text):
    path = os.path.join(root, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


# ---- the app on a desk -----------------------------------------------------------------------------------------------
def walk(widget):
    yield widget
    for child in widget.winfo_children():
        yield from walk(child)


def find(widget, cls=None, text=None):
    for w in walk(widget):
        if cls is not None and not isinstance(w, cls):
            continue
        if text is not None:
            try:
                if str(w.cget("text")) != text:
                    continue
            except tk.TclError:
                continue
        yield w


def shown(widget, inside):
    """True when the widget and everything holding it up to `inside` is packed (the window itself stays hidden)."""
    while widget is not None and widget is not inside:
        manager = widget.winfo_manager()
        if not manager:
            return False
        widget = widget.pack_info()["in"] if manager == "pack" else widget.master
    return True


def button_shown(tab, text):
    return any(shown(b, tab) for b in find(tab, tk.Button, text))


class Desk:
    """One run of the app over a fresh made-up site. tabs=False leaves building the window to the caller."""

    def __init__(self, bridge=True, tabs=True):
        self.tmp = tempfile.mkdtemp(prefix="qm-test-")
        self.site = os.path.join(self.tmp, "site")
        make_site(self.site)
        self.backend = Backend()
        urllib.request.urlopen = self.backend.urlopen
        del MESSAGES[:], ANSWERS[:], FILES[:], PROCESSES[:], STARTED_IN[:], OPENED[:]
        GIT.clear()
        freeze_ids()
        common.SUBJECTS[:] = ALL_SUBJECTS
        teacher_mode.reset()
        common.CONFIG_PATH = os.path.join(self.tmp, "config.json")
        self.configure(bridge)
        self.seo_runs = []
        common.run_seo_build = lambda root: self.seo_runs.append(root)
        self.root = None
        if tabs:
            self.root = tk.Tk()
            self.root.withdraw()
            theme.apply(self.root)
            self.site_var = tk.StringVar(master=self.root, value=self.site)
            self.status = tk.StringVar(master=self.root)
            self.quiz = QuizTab(self.root, self.site_var, self.status)
            self.assign = AssignmentTab(self.root, self.site_var, self.status)
            self.attach = AttachmentTab(self.root, self.site_var, self.status)
            for t in (self.quiz, self.assign, self.attach):
                t.pack()

    def configure(self, bridge, **extra):
        cfg = {"site_root": self.site}
        if bridge:
            cfg.update(drive_web_app_url=BRIDGE_URL, drive_admin_token=TOKEN)
        cfg.update(extra)
        with open(common.CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f)

    def close(self):
        teacher_mode.reset()
        common.SUBJECTS[:] = ALL_SUBJECTS
        uuid.uuid4 = _REAL_UUID4
        if self.root is not None:
            try:
                for job in self.root.tk.splitlist(self.root.tk.call("after", "info")):
                    self.root.after_cancel(job)         # timers still waiting when the window goes
                self.root.destroy()
            except tk.TclError:
                pass
        # drop the old window's variables here, on the main thread, not later inside a worker thread
        for name in ("quiz", "assign", "attach", "site_var", "status", "root"):
            self.__dict__.pop(name, None)
        gc.collect()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()

    def start_app(self):
        """The whole window, as the user starts it (hidden)."""
        self.root = app_main.App()
        self.root.withdraw()
        self.wait()
        return self.root

    # -- driving ---------------------------------------------------------------------------------------------------
    def wait(self, limit=20):
        end = time.time() + limit
        runner = background.runner_for(self.root)
        while True:
            self.root.update()
            if not runner.busy:
                break
            if time.time() > end:
                raise AssertionError("background job never finished: " + runner.current.name)
            time.sleep(0.005)
        self.root.update()

    def press(self, where, text):
        buttons = list(find(where, tk.Button, text))
        if not buttons:
            raise AssertionError("no button %r" % text)
        buttons[0].invoke()
        self.wait()

    def state(self, where, text):
        return str(next(find(where, tk.Button, text)).cget("state"))

    def press_with_dialog(self, where, text, fill):
        """Press a button that opens a dialog; fill(dialog) works in it (and presses its button)."""
        errors, seen = [], []

        def act():
            dialogs = [w for w in walk(self.root) if isinstance(w, tk.Toplevel) and w.winfo_exists()
                       and w.winfo_class() == "Toplevel" and list(find(w, tk.Button))]
            if not dialogs:
                self.root.after(20, act)
                return
            seen.append(dialogs[-1])
            try:
                fill(dialogs[-1])
            except Exception as e:
                errors.append(e)
            if dialogs[-1].winfo_exists():
                dialogs[-1].destroy()
        job = self.root.after(20, act)
        next(find(where, tk.Button, text)).invoke()
        end = time.time() + 5           # some dialogs do not hold the button's call open
        while not seen and time.time() < end:
            self.root.update()
            time.sleep(0.005)
        if not seen:
            self.root.after_cancel(job)
            raise AssertionError("%r opened no dialog" % text)
        self.wait()
        if errors:
            raise errors[0]

    def button_in(self, dialog, text):
        next(find(dialog, tk.Button, text)).invoke()

    def paste(self, tab, text):
        """"+ Bulk paste...": paste, press Add questions."""
        def fill(dlg):
            box = next(w for w in find(dlg, tk.Text) if str(w.cget("state")) == "normal")
            box.insert("1.0", text)
            self.button_in(dlg, "Add questions")
        self.press_with_dialog(tab, "+ Bulk paste...", fill)

    def edit_and_save(self, tab, index, change=None):
        """Select question number `index`, press Edit, press Save question in its dialog."""
        tree = next(find(tab, ttk.Treeview))
        tree.selection_set(tree.get_children()[index])
        self.root.update()

        def fill(dlg):
            if change:
                change(dlg)
            self.button_in(dlg, "Save question")
        self.press_with_dialog(tab, "✎  Edit", fill)

    def choose(self, tab, subject=None, group=None, lesson=None):
        """Pick from the drop-downs, as the labels read on screen."""
        for value, name in ((subject, "subject_var"), (group, "group_var"),
                            (lesson, "delete_lesson_var" if isinstance(tab, QuizTab) else "lesson_var")):
            if value is None:
                continue
            var = getattr(tab, name)
            var.set(value)
            for box in find(tab, ttk.Combobox):
                if str(box.cget("textvariable")) == str(var):
                    box.event_generate("<<ComboboxSelected>>")
        self.root.update()

    def fill(self, tab, **values):
        for name, value in values.items():
            if name == "prompt":
                tab.prompt_text.delete("1.0", "end")
                tab.prompt_text.insert("1.0", value)
            else:
                getattr(tab, name + "_var").set(value)

    # -- looking ---------------------------------------------------------------------------------------------------
    def path(self, rel):
        return os.path.join(self.site, *rel.split("/"))

    def exists(self, rel):
        return os.path.exists(self.path(rel))

    def raw(self, rel):
        with open(self.path(rel), "rb") as f:
            return f.read()

    def text(self, rel):
        return self.raw(rel).decode("utf-8").replace("\r\n", "\n")

    def files(self):
        """{path: bytes} of everything under the temp folder except the config."""
        out = {}
        for dirpath, _dirs, names in os.walk(self.tmp):
            for n in names:
                p = os.path.join(dirpath, n)
                if p != common.CONFIG_PATH:
                    with open(p, "rb") as f:
                        out[os.path.relpath(p, self.tmp).replace(os.sep, "/")] = f.read()
        return out

    def said(self, kind=None):
        return [m for m in MESSAGES if kind in (None, m[0])]

    def heard(self, *words, kind=None):
        return any(all(w in m[1] + "\n" + m[2] for w in words) for m in self.said(kind))


def page_json(html, element_id):
    import re
    m = re.search(r'<script type="application/json" id="%s">\s*(.*?)\s*</script>' % element_id, html, re.DOTALL)
    return json.loads(m.group(1))
