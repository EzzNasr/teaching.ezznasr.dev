#!/usr/bin/env python3
"""R-VPARTS-3: the Quiz Maker's "Parts..." window (modules/video_parts.py): loads the lesson's parts, add / move / remove,
refuses an empty link, saves the whole list, puts the page's "Loading video" box back, never saves after a failed read,
and leaves a teacher's copy of the page alone. No network. Skipped without a display."""
import gc
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")))
fails = 0
# Python may collect a closed window's tk variables inside the worker thread. Each then waits up to 1 s for a mainloop, which
# this test does not have (the app does), so the window stayed on "Loading" (GitHub, Dec 2026). Collect on the main thread only.
gc.disable()


def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  " + str(detail)))
    fails += 0 if ok else 1


try:
    import tkinter as tk
    root = tk.Tk()
except Exception as e:
    print("SKIP no tkinter / no display (%s)" % e.__class__.__name__)
    sys.exit(0)
from modules import common, drive_bridge, theme, video_parts   # noqa: E402

errors, sent, state = [], [], {"row": None, "fail": False}
video_parts.messagebox.showerror = lambda *a, **k: errors.append(a[1])
theme.notify = lambda *a, **k: None


def fake_get(*_a):
    if state["fail"]:
        raise drive_bridge.DriveBridgeError("offline")
    return state["row"]


def fake_post(_url, payload, *_a, **_k):
    sent.append(payload)
    return {"ok": True, "lesson": payload["lesson"], "locked": True,
            "parts": [{"title": p["title"], "embed_url": p["video_url"]} for p in payload["parts"]]}


drive_bridge.get_video, drive_bridge._post_json = fake_get, fake_post
page = os.path.join(tempfile.mkdtemp(), "index.html")
OLD = '<div class="media-slot">\n      OLD\n    </div>'
open(page, "w", encoding="utf-8").write(OLD)


def wait(cond, secs=5):
    end = time.time() + secs
    while time.time() < end and not cond():
        root.update()
        time.sleep(0.01)
    return cond()


def opened():
    gc.collect()
    d = video_parts.PartsDialog(root, "https://x.test", "tok", "programming/other/x", "X", page, saved.append)
    wait(lambda: not d.status_var.get().startswith("Loading"))
    return d


saved = []
state["row"] = {"embed_url": "https://www.youtube.com/embed/aaaaaaaaaaa"}
d = opened()
check("an ordinary lesson opens as one part", d.parts() == [("", "https://www.youtube.com/embed/aaaaaaaaaaa")], d.parts())
d.add()
d.save()
check("a part without a link is refused, nothing sent", errors and "Part 2" in errors[0] and not sent, errors)
d.rows[0][0].set("  Prim  ")
d.rows[1][0].set("Kruskal")
d.rows[1][1].set("https://youtu.be/bbbbbbbbbbb")
d.move(1, -1)
d.save()
check("the window closes after saving", wait(lambda: not d.winfo_exists()))
check("the whole list is sent in order, links tidied", sent and sent[0]["action"] == "admin_set_video_parts" and sent[0]["parts"] == [
    {"title": "Kruskal", "video_url": "https://www.youtube.com/embed/bbbbbbbbbbb"}, {"title": "Prim", "video_url": "https://www.youtube.com/embed/aaaaaaaaaaa"}], sent)
check("the tab gets the saved list back", saved and saved[0]["parts"][0]["title"] == "Kruskal")
check("the page shows the Loading box, no link", "Loading video" in open(page, encoding="utf-8").read())

state["row"] = {"embed_url": "u1", "parts": [{"title": "A", "embed_url": "u1"}, {"title": "B", "embed_url": "u2"}]}
d = opened()
check("a lesson in parts opens with its parts", d.parts() == [("A", "u1"), ("B", "u2")], d.parts())
d.remove(0)
check("remove", d.parts() == [("B", "u2")])
for _ in range(30):
    if str(d.add_btn["state"]) == "normal":
        d.add()
check("at most 20 parts", len(d.rows) == 20)
d.destroy()

state["fail"] = True
d = opened()
check("a failed read keeps Save off, so the parts can't be wiped", str(d.save_btn["state"]) == "disabled" and "offline" in d.status_var.get())
d.destroy()

open(page, "w", encoding="utf-8").write(OLD)
common.teacher_mode.locks_lessons = lambda: True
common.set_lesson_video_parts("https://x.test", "tok", "programming/other/x", [("", "https://youtu.be/aaaaaaaaaaa")], "X", page)
check("a teacher's copy of the page is untouched", open(page, encoding="utf-8").read() == OLD)
root.destroy()
print("\n%d failure(s)" % fails)
sys.exit(1 if fails else 0)
