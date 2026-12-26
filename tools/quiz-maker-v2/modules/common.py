#!/usr/bin/env python3
"""
common.py — shared helpers for the Quiz Maker / Assignment Maker /
Attachment Maker tabs: site-root resolution, config load/save, slugify,
and template loading. Split out of the original quiz_maker.py so all
three tabs stay in sync on one site_root + one Drive bridge config.

Also home to a couple of small UI helpers (ScrollableFrame, fit_geometry)
used by every window in the app so windows/dialogs behave consistently
on small or scaled-up screens.
"""

import difflib
import functools
import http.server
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
import tkinter as tk
from tkinter import ttk, messagebox

from modules import drive_bridge, teacher_mode

# --------------------------------------------------------------------------
# Path resolution — has to work both as a raw script AND as a frozen
# PyInstaller --onefile exe, where __file__ / cwd point somewhere temporary.
# --------------------------------------------------------------------------


def _is_frozen():
    return getattr(sys, "frozen", False)


if _is_frozen():
    EXE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    TEMPLATES_BASE = getattr(sys, "_MEIPASS", EXE_DIR)
else:
    # this file lives in <app_root>/modules/common.py — app root is one up
    EXE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    TEMPLATES_BASE = EXE_DIR

TEMPLATES_DIR = os.path.join(TEMPLATES_BASE, "templates")
ASSETS_TEMPLATES_DIR = os.path.join(TEMPLATES_BASE, "assets_templates")
CONFIG_PATH = os.path.join(EXE_DIR, "quiz_maker_config.json")

# Known-good absolute fallback for the site root, used only if the relative
# search below can't find it (e.g. the app got moved somewhere unrelated).
ABS_FALLBACK_SITE_ROOT = r"D:\projects\teaching-site-new\teaching.ezznasr.dev"

SUBJECTS = [("programming", "Programming"), ("english", "English"), ("math", "Math"), ("science", "Science")]

SUBMIT_MODES = [
    ("text", "Paste text"),
    ("url", "Link (URL)"),
    ("file", "File upload"),
    ("both", "Link or file upload"),
    ("graded", "Graded questions (auto-marked)"),
]
# A new assignment starts as graded questions; the teacher can still pick "Paste text" etc.
DEFAULT_SUBMIT_MODE = "graded"


def submit_mode_label(slug):
    return next((label for s, label in SUBMIT_MODES if s == slug), SUBMIT_MODES[0][1])


# --------------------------------------------------------------------------
# Shared "media-slot" video embed helpers.
#
# Any generated page (lesson index, assignment, quiz) can carry a single
# <div class="media-slot">...</div> — either a placeholder box or an
# <iframe> embed. These helpers are shared so every tab that lets someone
# paste a video URL (lesson video, assignment solution video, quiz
# solution video) behaves identically.
# --------------------------------------------------------------------------

MEDIA_SLOT_RE = re.compile(r'(<div class="media-slot">)(.*?)(</div>)', re.DOTALL)
VIDEO_PLACEHOLDER = "Video coming soon"
# Baked into a backend-managed slot instead of VIDEO_PLACEHOLDER: a video DOES
# exist there, video.js just hasn't fetched it yet, so the "add a URL" text
# would be actively wrong for the split second (or the JS-disabled case)
# before it runs.
VIDEO_LOADING_PLACEHOLDER = "Loading video&hellip;"


def normalize_video_url(url):
    """Accept whatever a person is likely to paste — a normal watch link,
    a youtu.be share link, a Shorts link, or an already-correct embed
    URL — and return a proper https://www.youtube.com/embed/ID URL.
    Anything that isn't recognizably YouTube (e.g. a Vimeo embed URL
    someone pastes on purpose) is passed through unchanged, since the
    iframe wrapper works with any embeddable video URL, not just
    YouTube's."""
    url = url.strip()
    if not url:
        return ""

    if re.search(r"youtube\.com/embed/", url) or re.search(r"player\.vimeo\.com", url):
        return url  # already an embed URL (or a non-YouTube embed) — leave as-is

    m = re.search(r"youtu\.be/([A-Za-z0-9_-]{6,})", url)
    if not m:
        m = re.search(r"youtube\.com/shorts/([A-Za-z0-9_-]{6,})", url)
    if not m:
        m = re.search(r"[?&]v=([A-Za-z0-9_-]{6,})", url)
    if m:
        video_id = m.group(1)
        return "https://www.youtube.com/embed/" + video_id

    return url  # not recognized as YouTube — pass through unchanged


def video_block_for(embed_url, title, placeholder=None):
    """Return the markup that belongs inside a <div class="media-slot">
    for a given (already-normalized) embed URL — an <iframe> if there is
    one, otherwise a placeholder box (VIDEO_PLACEHOLDER by default; pass
    placeholder= to use a different one, e.g. VIDEO_LOADING_PLACEHOLDER
    for a slot that's backend-managed but not yet fetched)."""
    if embed_url:
        return '<iframe src="{}" title="{}" allowfullscreen></iframe>'.format(embed_url, title)
    return VIDEO_PLACEHOLDER if placeholder is None else placeholder


def read_media_slot_url(html_path):
    """Return the iframe src currently sitting in html_path's media-slot,
    or "" if the file doesn't exist, has no media-slot, or the slot is
    just the placeholder."""
    if not os.path.isfile(html_path):
        return ""
    with open(html_path, "r", encoding="utf-8") as f:
        content = f.read()
    slot_match = MEDIA_SLOT_RE.search(content)
    if not slot_match:
        return ""
    iframe_match = re.search(r'<iframe src="([^"]+)"', slot_match.group(2))
    return iframe_match.group(1) if iframe_match else ""


def update_media_slot(html_path, raw_url, title, placeholder=None):
    """Find the <div class="media-slot">...</div> in html_path and swap
    its contents for an iframe embedding raw_url (normalized first), or
    back to the placeholder if raw_url is blank (see video_block_for for
    what placeholder= does). Returns the normalized embed_url ("" if
    cleared). Raises FileNotFoundError if html_path doesn't exist, or
    ValueError if it has no media-slot section."""
    if not os.path.isfile(html_path):
        raise FileNotFoundError(html_path)

    with open(html_path, "r", encoding="utf-8") as f:
        content = f.read()

    if not MEDIA_SLOT_RE.search(content):
        raise ValueError("no media-slot section found in {}".format(html_path))

    embed_url = normalize_video_url(raw_url)
    video_block = video_block_for(embed_url, title, placeholder)

    new_content = MEDIA_SLOT_RE.sub(
        lambda m: m.group(1) + "\n      " + video_block + "\n    " + m.group(3), content, count=1)

    with open(html_path, "w", encoding="utf-8") as f:
        f.write(new_content)

    return embed_url


# --------------------------------------------------------------------------
# Drive-bridge-backed video slots.
#
# Going forward, a *new or changed* video should be registered with the
# backend's Videos sheet (via drive_bridge.set_video) instead of being
# baked into the page as a raw, public <iframe> — the Videos sheet is what
# lets a video be locked behind entitlements (see Code.gs's "Videos"
# section) and what video.js reads at view time. update_media_slot() /
# video_block_for() above are unchanged and still used for CLEARING a slot
# to the placeholder and for legacy (not-yet-migrated) pages — the change
# is only in how a new video gets set.
#
# lesson here is a URL path like "programming/other/functions" (see
# lesson_url_path()); slot is "lesson" | "quiz" | "assignment".
# --------------------------------------------------------------------------


def set_lesson_video(web_app_url, admin_token, lesson, slot, video_url, title, html_path):
    """Register (or clear) a lesson's video. If the Drive bridge is
    configured, this calls drive_bridge.set_video first and, only if that
    succeeds, clears html_path's media-slot back to the placeholder —
    video.js fetches and renders the real thing (locked or not) at view
    time, so the page's own HTML never carries a live embed for this slot
    again. If the Drive bridge ISN'T configured, falls back to the old
    direct-iframe behavior (update_media_slot) so the app keeps working
    for anyone who hasn't set that up yet — that fallback video is a
    plain public iframe, not lock-protected.

    Returns (embed_url, used_backend): embed_url is "" if cleared;
    used_backend is False when the fallback path ran.

    Raises drive_bridge.DriveBridgeError if the backend call itself
    fails — html_path is left untouched in that case, so a failed call
    never leaves the page and the backend disagreeing about the video.
    Raises FileNotFoundError / ValueError exactly as update_media_slot
    does if html_path doesn't exist / has no media-slot section.
    """
    if not (web_app_url and admin_token):
        return update_media_slot(html_path, video_url, title), False

    embed_url = normalize_video_url(video_url)
    drive_bridge.set_video(web_app_url, admin_token, lesson, slot, embed_url)
    if teacher_mode.locks_lessons():
        # A teacher never changes lesson pages (Phase 2.5 step G): the backend row is all video.js needs.
        return embed_url, True
    # The video IS set now — just not fetched into this page yet — so bake
    # "Loading video…", not "add a YouTube embed URL to replace this box".
    update_media_slot(html_path, "", title, placeholder=VIDEO_LOADING_PLACEHOLDER)
    return embed_url, True


def set_lesson_video_parts(web_app_url, admin_token, lesson, parts, title, html_path):
    """Save a lesson video's whole list of parts ([(title, url), ...]) on the server, then put the page's
    "Loading video" box back (as set_lesson_video does). A teacher's copy of the page is never changed."""
    saved = drive_bridge.set_video_parts(web_app_url, admin_token, lesson,
                                         [(t, normalize_video_url(u)) for t, u in parts])
    if not teacher_mode.locks_lessons():
        update_media_slot(html_path, "", title, placeholder=VIDEO_LOADING_PLACEHOLDER)
    return saved


def get_lesson_video_url(web_app_url, admin_token, lesson, slot, html_path=None):
    """The embed URL currently set for (lesson, slot), for pre-filling a
    "Video URL" field when re-opening a lesson for editing. Prefers the
    Drive-bridge Videos sheet (the source of truth for anything set via
    set_lesson_video); falls back to whatever iframe is still baked into
    html_path for legacy/not-yet-migrated lessons, or if the Drive bridge
    isn't configured or isn't reachable right now. Returns "" if nothing
    is set either way."""
    if web_app_url and admin_token:
        try:
            row = drive_bridge.get_video(web_app_url, admin_token, lesson, slot)
        except drive_bridge.DriveBridgeError:
            row = None
        if row is not None:
            return row.get("embed_url", "")
    return read_media_slot_url(html_path) if html_path else ""


def video_block_for_regen(web_app_url, admin_token, lesson, slot, html_path, title):
    """What to write into a template's {{VIDEO_BLOCK}} when regenerating a
    page whose video (if any) was set independently of this regeneration
    (e.g. quiz.html/assignment.html's solution video, carried forward
    while the questions/prompt are rewritten). If this slot is backend-
    managed (a row exists in the Videos sheet), always returns the
    placeholder — video.js renders the real, possibly-locked video
    client-side, so baking it back into raw HTML on every regen would
    defeat the lock. Otherwise, preserves exactly what's already baked
    into html_path (a legacy iframe if this slot hasn't been migrated
    yet, or the placeholder if there's nothing)."""
    if web_app_url and admin_token:
        try:
            if drive_bridge.get_video(web_app_url, admin_token, lesson, slot) is not None:
                return VIDEO_LOADING_PLACEHOLDER
        except drive_bridge.DriveBridgeError:
            pass  # backend unreachable right now — fall back to preserving what's on the page
    return video_block_for(read_media_slot_url(html_path), title)


def call_soon(fn, *args, parallel=True):
    """Start fn(*args) now in a helper thread and return a function that waits for it and gives its result
    (or raises its error). Generate uses it to run read-only Drive bridge lookups (video_block_for_regen) at
    the same time as the quiz upload instead of one after another: each Apps Script call takes 1-3 s.
    parallel=False runs fn right away in this thread (nothing to wait on, e.g. no Drive bridge)."""
    box = {}

    def run():
        try:
            box["value"] = fn(*args)
        except BaseException as e:   # handed back to the caller by wait()
            box["error"] = e

    if not parallel:
        run()
        thread = None
    else:
        thread = threading.Thread(target=run, name="call_soon", daemon=True)
        thread.start()

    def wait():
        if thread is not None:
            thread.join()
        if "error" in box:
            raise box["error"]
        return box["value"]
    return wait


def fit_geometry(win, want_w, want_h, min_w=480, min_h=360, margin=80):
    """Size + center a Tk window (or Toplevel) so it always fits on the
    current screen, and set a sane minsize so the window can never be
    shrunk small enough to push controls out of view.

    want_w/want_h are the "ideal" size; if the screen is smaller than
    that (small laptop, scaled-up display), the window shrinks to fit
    instead of running off-screen — down to min_w/min_h, at which point
    ScrollableFrame content (see below) takes over via scrolling.
    """
    win.update_idletasks()
    screen_w = win.winfo_screenwidth()
    screen_h = win.winfo_screenheight()
    w = min(want_w, max(min_w, screen_w - margin))
    h = min(want_h, max(min_h, screen_h - margin))
    x = max(0, (screen_w - w) // 2)
    y = max(0, (screen_h - h) // 2)
    win.geometry("{}x{}+{}+{}".format(w, h, x, y))
    win.minsize(min(min_w, w), min(min_h, h))


_GEOM_RE = re.compile(r"^(\d+)x(\d+)\+(-?\d+)\+(-?\d+)$")


def parse_geometry(geom):
    """'WxH+X+Y' (Tk's form, offsets may be negative as '+-1920') -> (w, h, x, y); None for anything else."""
    m = _GEOM_RE.match(geom.strip()) if isinstance(geom, str) else None
    return tuple(int(g) for g in m.groups()) if m else None


def _monitor_rects():
    """(left, top, right, bottom) of every monitor connected now (Windows only); None elsewhere or on any error."""
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes
        rects = []
        proc = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HMONITOR, wintypes.HDC,
                                  ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

        def _cb(hmon, hdc, prect, lparam):
            r = prect.contents
            rects.append((r.left, r.top, r.right, r.bottom))
            return 1

        if not ctypes.windll.user32.EnumDisplayMonitors(None, None, proc(_cb), 0):
            return None
        return rects or None
    except Exception:
        return None


def geometry_visible(geom, screen_w, screen_h, monitors=None, grab=(120, 40)):
    """True if a saved 'WxH+X+Y' still opens where you can see and grab it: it parses, it is no bigger than the
    screen and at least 100x100, and its title-bar corner (x, y)..(x+grab_w, y+grab_h) lies inside one monitor
    (default: the primary screen). A window saved on a display that is now unplugged fails this."""
    g = parse_geometry(geom)
    if not g:
        return False
    w, h, x, y = g
    if w > screen_w or h > screen_h or w < 100 or h < 100:
        return False
    gw, gh = grab
    for left, top, right, bottom in (monitors or [(0, 0, screen_w, screen_h)]):
        if left <= x and top <= y and x + gw <= right and y + gh <= bottom:
            return True
    return False


def safe_grab(win, tries=20):
    """Make `win` modal without crashing when it is not viewable yet. On X11 (Linux, and CI under xvfb) grab_set
    raises "grab failed: window not viewable" until the window is mapped; Windows never does. Retry briefly,
    then give up quietly: the dialog still works, it is just not modal."""
    try:
        win.grab_set()
    except tk.TclError:
        if tries > 0:
            try:
                win.after(50, lambda: safe_grab(win, tries - 1))
            except tk.TclError:
                pass


def lock_min_width_to_content(win, extra=24):
    """Call once, after all of a window's widgets are built, to raise its
    minimum width to whatever its content actually needs. fit_geometry()
    has to guess a min_w/min_h before any widgets exist, so a button row
    added later (e.g. three buttons in a row) can easily need more width
    than that guess — and since ScrollableFrame only scrolls vertically,
    resizing narrower than that leaves those buttons clipped off the
    right edge with no way to reach them. This closes that gap by
    deriving the real floor from win.winfo_reqwidth() instead of a guess.

    Only ever raises the floor, never lowers it — takes the max of the
    content-derived width and whatever min_w was already set, so a small
    dialog's content-derived width can't accidentally shrink a minimum
    that was deliberately set larger for other reasons."""
    win.update_idletasks()
    needed_w = win.winfo_reqwidth() + extra
    try:
        existing_min_w, existing_min_h = win.wm_minsize()
    except Exception:
        existing_min_w, existing_min_h = 0, win.winfo_height()
    new_min_w = max(existing_min_w, needed_w)
    cur_w, cur_h = win.winfo_width(), win.winfo_height()
    if new_min_w > cur_w:
        win.geometry("{}x{}".format(new_min_w, cur_h))
    win.minsize(new_min_w, existing_min_h)


def enable_clipboard_shortcuts(win):
    """Make Ctrl+A/C/X/V/Z/Y (select-all / copy / cut / paste / undo /
    redo) work reliably in every Entry, ttk.Combobox, and Text widget in
    the app — regardless of the active keyboard language/layout.

    Why this is needed: Tk's built-in clipboard bindings (and the old
    version of this function, which bound the literal "<Control-a>")
    match on the *keysym* a keypress produces. On some keyboard layouts
    — Arabic being the one reported here — holding Ctrl and pressing the
    physical A/C/X/V/Z/Y key does not produce the plain ASCII keysym Tk
    expects, so Tk's built-in Ctrl+C/Ctrl+V/Ctrl+X *and* this app's own
    Ctrl+A binding silently never fire, even though the right physical
    key is being pressed.

    Fix: bind the general "a key was pressed while Control is held"
    pattern instead of a specific letter, then identify *which* key it
    was using the numeric keycode — the physical key position, which
    stays the same no matter what character the active layout types
    there — falling back to the keysym only if the keycode is missing.

    Bound at the Tk *class* level (Entry/TCombobox/Text), so this is
    interpreter-wide: call it once, anywhere, after the root window
    exists (each tab's __init__ does this defensively, so it's covered
    no matter which tab loads first — calling it more than once is
    harmless, the later call just replaces the same class binding).
    """
    # Windows virtual-key codes / X11 keycodes for the physical A/C/X/V/Z/Y
    # keys. These identify the physical key, not the character the active
    # layout produces there, so Arabic (or any other) layout doesn't matter.
    KEYCODE_ACTIONS = {65: "selectall", 67: "copy", 88: "cut", 86: "paste", 90: "undo", 89: "redo"}
    KEYSYM_ACTIONS = {"a": "selectall", "c": "copy", "x": "cut", "v": "paste", "z": "undo", "y": "redo"}

    def _select_all(widget):
        if isinstance(widget, tk.Text):
            widget.tag_add("sel", "1.0", "end-1c")
            widget.mark_set("insert", "end-1c")
            return True
        if isinstance(widget, (tk.Entry, ttk.Entry)):  # ttk.Combobox is a ttk.Entry subclass
            widget.selection_range(0, "end")
            widget.icursor("end")
            return True
        return False

    def _on_ctrl_key(event):
        action = KEYCODE_ACTIONS.get(event.keycode) or KEYSYM_ACTIONS.get(event.keysym.lower())
        if action is None:
            return None  # not one of ours — let normal Ctrl+<key> handling continue
        if action == "selectall":
            return "break" if _select_all(event.widget) else None
        if action in ("copy", "cut", "paste"):
            event.widget.event_generate("<<{}>>".format(action.capitalize()))
            return "break"
        if action in ("undo", "redo"):
            try:
                event.widget.event_generate("<<{}>>".format(action.capitalize()))
            except tk.TclError:
                pass  # widget wasn't created with undo=True — nothing to do
            return "break"
        return None

    def _on_ctrl_shift_key(event):
        # Ctrl+Shift+Z is the common alternate chord for "redo".
        if event.keycode == 90 or event.keysym.lower() == "z":
            try:
                event.widget.event_generate("<<Redo>>")
            except tk.TclError:
                pass
            return "break"
        return None

    for widget_class in ("Entry", "TEntry", "TCombobox", "Text"):
        win.bind_class(widget_class, "<Control-KeyPress>", _on_ctrl_key)
        win.bind_class(widget_class, "<Control-Shift-KeyPress>", _on_ctrl_shift_key)


# Old name, kept so any existing call sites (or a main app.py not shown
# here) keep working unchanged.
enable_select_all_shortcut = enable_clipboard_shortcuts


class ScrollableFrame(tk.Frame):
    """A vertically-scrolling container. Put your content inside
    `.inner` (a plain tk.Frame) instead of packing directly into this
    frame. A scrollbar only appears once content is actually taller
    than the visible area, and the mouse wheel scrolls while the
    pointer is over it — so on a roomy window this is invisible, and on
    a small/cramped screen nothing ever gets clipped off-window.
    """

    def __init__(self, parent, *args, **kwargs):
        super().__init__(parent, *args, **kwargs)
        self.canvas = tk.Canvas(self, highlightthickness=0)
        self.vscroll = tk.Scrollbar(self, orient="vertical", command=self.canvas.yview)
        self.canvas.configure(yscrollcommand=self.vscroll.set)
        self.canvas.pack(side="left", fill="both", expand=True)
        self._scrollbar_visible = False

        self.inner = tk.Frame(self.canvas)
        self._window = self.canvas.create_window((0, 0), window=self.inner, anchor="nw")

        self.inner.bind("<Configure>", self._on_inner_configure)
        self.canvas.bind("<Configure>", self._on_canvas_configure)

        # Mousewheel scrolling: bound at the application level (not just on
        # the bare canvas) and filtered by whether the pointer is actually
        # over this widget's subtree, so the wheel works no matter which
        # button/field/label the cursor happens to be over — binding only
        # to the canvas itself misses almost the whole window, since it's
        # covered edge-to-edge by child widgets.
        self.bind_all("<MouseWheel>", self._on_mousewheel, add="+")   # Windows / macOS
        self.bind_all("<Button-4>", self._on_mousewheel, add="+")     # Linux scroll up
        self.bind_all("<Button-5>", self._on_mousewheel, add="+")     # Linux scroll down

    def _on_mousewheel(self, event):
        try:
            widget_under = self.winfo_containing(event.x_root, event.y_root)
        except KeyError:
            # A ttk.Combobox's open dropdown list is an internal widget
            # named "popdown" that isn't registered in the normal widget
            # tree winfo_containing walks — hovering the wheel over an
            # open dropdown throws here instead of just returning None.
            # Nothing to scroll in that case either way.
            return
        w = widget_under
        while w is not None and w is not self:
            # over a list / table / text box that can scroll itself: let it scroll, not the whole page
            if w.winfo_class() in ("Treeview", "Listbox", "Text"):
                try:
                    if tuple(round(f, 3) for f in w.yview()) != (0.0, 1.0):
                        return
                except (tk.TclError, AttributeError):
                    pass
            w = w.master
        if w is not self:
            return  # pointer is over a different window (e.g. a dialog) — ignore
        if getattr(event, "num", None) == 4:
            delta = -1
        elif getattr(event, "num", None) == 5:
            delta = 1
        else:
            delta = -1 if event.delta > 0 else 1
        self.canvas.yview_scroll(delta, "units")

    def _on_inner_configure(self, _event=None):
        self.canvas.configure(scrollregion=self.canvas.bbox("all"))
        self._update_scrollbar_visibility()

    def _on_canvas_configure(self, event):
        self.canvas.itemconfig(self._window, width=event.width)
        self._update_scrollbar_visibility()

    def _update_scrollbar_visibility(self):
        bbox = self.canvas.bbox("all")
        if not bbox:
            return
        needed = (bbox[3] - bbox[1]) > self.canvas.winfo_height()
        if needed and not self._scrollbar_visible:
            self.vscroll.pack(side="right", fill="y")
            self._scrollbar_visible = True
        elif not needed and self._scrollbar_visible:
            self.vscroll.pack_forget()
            self._scrollbar_visible = False


def _lesson_card_pattern(lesson_slug, subject_slug=None):
    """Match a lesson card by its href, accepting both the current relative
    form (href="./lesson-slug/") and the legacy absolute form
    (href="/subject-slug/lesson-slug/") so old, not-yet-regenerated subject
    index pages still work with delete/recover/update."""
    rel = r'href="\./{}/"'.format(re.escape(lesson_slug))
    if subject_slug:
        legacy = r'href="/{}/{}/"'.format(re.escape(subject_slug), re.escape(lesson_slug))
        href = "(?:{}|{})".format(rel, legacy)
    else:
        href = rel
    return r'\s*(<a class="lesson-card frame" {}>.*?</a>)\s*'.format(href)


def _extract_lesson_card(content, lesson_slug, subject_slug=None):
    """Pull a lesson's <a class="lesson-card"...> block out of a group/
    subject index.html content between the LESSON_CARDS markers, returning
    (content_with_card_removed, exact_card_markup_or_None). Keeping the
    exact markup (not reconstructing it later) is what lets recovery
    restore the card byte-for-byte instead of guessing at its fields."""
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"
    if start_marker not in content or end_marker not in content:
        return content, None
    before = content.split(start_marker)[0]
    after = content.split(end_marker)[1]
    middle = content.split(start_marker)[1].split(end_marker)[0]
    pattern = _lesson_card_pattern(lesson_slug, subject_slug)
    m = re.search(pattern, middle, re.DOTALL)
    card_markup = m.group(1) if m else None
    new_middle = re.sub(pattern, "\n", middle, flags=re.DOTALL)
    new_content = before + start_marker + "\n" + new_middle.strip("\n") + "\n" + end_marker + after
    return new_content, card_markup


def delete_lesson(site_root, subject_slug, group_relpath, lesson_slug):
    """Remove a lesson's card from its group/subject index and move its
    folder OUT of the site — into a `_deleted-lessons/` folder that sits
    next to (not inside) site_root, so it never gets published, but
    nothing is permanently erased on disk. The exact card markup is
    stashed inside the moved folder (`_card.html`) so recover_lesson() can
    restore it byte-for-byte. Returns the path it was moved to.

    Note: this only touches local files. Anything already uploaded via
    the Attachment Maker's Drive bridge stays in Drive untouched — delete
    those there separately if you want them gone too.
    """
    lesson_dir = os.path.join(group_dir(site_root, subject_slug, group_relpath), lesson_slug)
    if not os.path.isdir(lesson_dir):
        raise FileNotFoundError(lesson_dir)

    index_path = group_index_path(site_root, subject_slug, group_relpath)
    card_markup = None
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if is_grid_style_index(content):
            card_markup = remove_grid_lesson_card(index_path, lesson_slug)
        else:
            new_content, card_markup = _extract_lesson_card(content, lesson_slug, subject_slug)
            with open(index_path, "w", encoding="utf-8") as f:
                f.write(new_content)

    trash_root = os.path.join(os.path.dirname(os.path.abspath(site_root)), "_deleted-lessons")
    os.makedirs(trash_root, exist_ok=True)
    group_enc = group_relpath.replace("/", "~") if group_relpath else "_"
    dest_name = "{}__{}__{}__{}".format(subject_slug, group_enc, lesson_slug, time.strftime("%Y%m%d-%H%M%S"))
    dest = os.path.join(trash_root, dest_name)
    shutil.move(lesson_dir, dest)

    if card_markup:
        with open(os.path.join(dest, "_card.html"), "w", encoding="utf-8") as f:
            f.write(card_markup)

    return dest


def _trash_root(site_root):
    return os.path.join(os.path.dirname(os.path.abspath(site_root)), "_deleted-lessons")


def list_deleted_lessons(site_root):
    """List entries in _deleted-lessons/, newest first. Each entry:
    {"name": <trash-folder-name>, "dir": <full path>, "subject": ...,
    "lesson": ..., "deleted_at": "YYYY-MM-DD HH:MM:SS" or ""}."""
    trash_root = _trash_root(site_root)
    if not os.path.isdir(trash_root):
        return []
    out = []
    for name in sorted(os.listdir(trash_root), reverse=True):
        full = os.path.join(trash_root, name)
        if not os.path.isdir(full):
            continue
        parts = name.split("__")
        group_relpath = ""
        if len(parts) == 4:
            subject_slug, group_enc, lesson_slug, stamp = parts
            group_relpath = "" if group_enc == "_" else group_enc.replace("~", "/")
        elif len(parts) == 3:
            # legacy trash entries created before group support existed
            subject_slug, lesson_slug, stamp = parts
        else:
            subject_slug, lesson_slug, stamp = "?", name, ""
        if stamp:
            try:
                deleted_at = time.strftime("%Y-%m-%d %H:%M:%S", time.strptime(stamp, "%Y%m%d-%H%M%S"))
            except ValueError:
                deleted_at = stamp
        else:
            deleted_at = ""
        out.append({"name": name, "dir": full, "subject": subject_slug, "group": group_relpath,
                     "lesson": lesson_slug, "deleted_at": deleted_at})
    return out


def recover_lesson(site_root, trash_dir_name):
    """Move a trashed lesson folder back into the site and, if a stashed
    `_card.html` sidecar exists, re-insert its exact original card into
    the subject index. Returns (subject_slug, lesson_slug).
    Raises FileExistsError if a lesson already occupies that slot."""
    trash_root = _trash_root(site_root)
    src = os.path.join(trash_root, trash_dir_name)
    if not os.path.isdir(src):
        raise FileNotFoundError(src)
    parts = trash_dir_name.split("__")
    if len(parts) == 4:
        subject_slug, group_enc, lesson_slug, _stamp = parts
        group_relpath = "" if group_enc == "_" else group_enc.replace("~", "/")
    elif len(parts) == 3:
        # legacy trash entries created before group support existed
        subject_slug, lesson_slug, _stamp = parts
        group_relpath = ""
    else:
        raise ValueError("Unrecognized trash folder name: " + trash_dir_name)

    dest_dir = os.path.join(group_dir(site_root, subject_slug, group_relpath), lesson_slug)
    if os.path.exists(dest_dir):
        raise FileExistsError(dest_dir)

    card_sidecar = os.path.join(src, "_card.html")
    card_markup = None
    if os.path.exists(card_sidecar):
        with open(card_sidecar, "r", encoding="utf-8") as f:
            card_markup = f.read()

    os.makedirs(group_dir(site_root, subject_slug, group_relpath), exist_ok=True)
    shutil.move(src, dest_dir)

    moved_sidecar = os.path.join(dest_dir, "_card.html")
    if os.path.exists(moved_sidecar):
        os.remove(moved_sidecar)  # don't leave our bookkeeping file inside the live lesson folder

    if card_markup:
        index_path = group_index_path(site_root, subject_slug, group_relpath)
        if os.path.exists(index_path):
            with open(index_path, "r", encoding="utf-8") as f:
                content = f.read()
            if is_grid_style_index(content):
                m = _GRID_CONTAINER_RE.search(content)
                if m:
                    open_tag, cards_block, close_tag = m.group(1), m.group(2), m.group(3)
                    rebuilt = cards_block.rstrip("\n ") + "\n" + card_markup + "\n"
                    new_content = content[:m.start()] + open_tag + "\n" + rebuilt + close_tag + content[m.end():]
                    with open(index_path, "w", encoding="utf-8") as f:
                        f.write(new_content)
                    normalize_grid_index(index_path)      # back under its own section and number
            else:
                start_marker = "<!-- LESSON_CARDS_START -->"
                end_marker = "<!-- LESSON_CARDS_END -->"
                if start_marker in content and end_marker in content:
                    before = content.split(start_marker)[0]
                    after = content.split(end_marker)[1]
                    middle = content.split(start_marker)[1].split(end_marker)[0]
                    new_middle = middle.rstrip("\n ") + "\n" + card_markup + "\n"
                    new_content = before + start_marker + "\n" + new_middle + end_marker + after
                    with open(index_path, "w", encoding="utf-8") as f:
                        f.write(new_content)

    return subject_slug, lesson_slug


def purge_deleted_lessons(site_root, older_than_days=None):
    """Permanently erase entries from _deleted-lessons/. With
    older_than_days set, only entries older than that survive the cut;
    with it left None, everything in the trash is purged. Returns the
    list of trash-folder names that were removed."""
    trash_root = _trash_root(site_root)
    if not os.path.isdir(trash_root):
        return []
    cutoff = time.time() - older_than_days * 86400 if older_than_days else None
    removed = []
    for name in os.listdir(trash_root):
        full = os.path.join(trash_root, name)
        if not os.path.isdir(full):
            continue
        if cutoff is not None and os.path.getmtime(full) > cutoff:
            continue
        shutil.rmtree(full)
        removed.append(name)
    return removed


# --------------------------------------------------------------------------
# Local preview server — lets "Preview in browser" resolve a lesson's
# absolute-rooted links (/assets/..., /programming/x/assignment.html)
# correctly, which a plain file:// open of index.html cannot do.
# --------------------------------------------------------------------------

_preview_state = {"root": None, "httpd": None, "thread": None}


def _find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_preview_server(site_root):
    """Start (or reuse) a local HTTP server rooted at site_root. Reuses
    the running server across calls as long as site_root hasn't changed;
    restarts it if it has. Returns the base URL, e.g. 'http://127.0.0.1:PORT'."""
    if _preview_state["root"] == site_root and _preview_state["httpd"]:
        return "http://127.0.0.1:{}".format(_preview_state["httpd"].server_address[1])

    stop_preview_server()

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=site_root)
    port = _find_free_port()
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    _preview_state["root"] = site_root
    _preview_state["httpd"] = httpd
    _preview_state["thread"] = thread
    return "http://127.0.0.1:{}".format(port)


def stop_preview_server():
    httpd = _preview_state.get("httpd")
    if httpd:
        httpd.shutdown()
        httpd.server_close()
    _preview_state["root"] = None
    _preview_state["httpd"] = None
    _preview_state["thread"] = None


def is_valid_site_root(path):
    """A real teaching-site root has an assets/ folder and a CNAME file."""
    if not path or not os.path.isdir(path):
        return False
    return os.path.isdir(os.path.join(path, "assets")) and os.path.exists(os.path.join(path, "CNAME"))


def find_site_root_relative():
    """Look near the running exe/script for the site folder: itself, its
    parent, its grandparent, and one level of subfolders under each."""
    seen = set()
    bases = [EXE_DIR, os.path.dirname(EXE_DIR), os.path.dirname(os.path.dirname(EXE_DIR))]
    for base in bases:
        if not base or base in seen or not os.path.isdir(base):
            continue
        seen.add(base)
        if is_valid_site_root(base):
            return base
        try:
            for name in os.listdir(base):
                sub = os.path.join(base, name)
                if is_valid_site_root(sub):
                    return sub
        except OSError:
            pass
    return None


def resolve_site_root(configured):
    """relative (near the app) -> absolute fallback -> not found, in that order."""
    if is_valid_site_root(configured):
        return configured, "config"
    found = find_site_root_relative()
    if found:
        return found, "relative"
    if is_valid_site_root(ABS_FALLBACK_SITE_ROOT):
        return ABS_FALLBACK_SITE_ROOT, "absolute-fallback"
    return None, "not-found"


def slugify(text):
    text = text.strip().lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


# --------------------------------------------------------------------------
# Lesson "groups" — a group is any listing folder inside a subject that has
# its own index.html with the LESSON_CARDS_START/END markers and houses
# lesson folders directly inside it. This is how programming/ now works:
#
#   programming/other/index.html + style.css              <- group ""      -> "other"
#   programming/baccalaureate/grade-1-secondary/index.html <- group "baccalaureate/grade-1-secondary"
#   programming/baccalaureate/grade-2-secondary/index.html <- group "baccalaureate/grade-2-secondary"
#
# Groups are discovered dynamically (nothing hardcoded), so new grades or a
# "Courses" folder for another subject show up automatically once they
# exist on disk with an index.html containing the markers.
#
# A subject can ALSO still be flat (english/, math/ today): if the subject
# root's own index.html has the markers, that's group "" (empty string =
# root), rendered with the ORIGINAL subject_index.html + shared
# /assets/base.css — unchanged behavior for subjects that were never
# restructured. Nested groups always use group_index.html + a local,
# self-contained style.css instead.
# --------------------------------------------------------------------------

LESSON_CARDS_MARKER = "<!-- LESSON_CARDS_START -->"

_SKIP_DIR_NAMES = {"assets", "_deleted-lessons", "__pycache__"}


def _dir_has_group_index(full_dir):
    index_path = os.path.join(full_dir, "index.html")
    if not os.path.exists(index_path):
        return False
    try:
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
    except OSError:
        return False
    return LESSON_CARDS_MARKER in content or is_grid_style_index(content)


def list_lesson_groups(site_root, subject_slug):
    """Return sorted relative paths (posix-style, '' for the subject root
    itself) of every group folder found under <site_root>/<subject_slug>/.
    A lesson folder (has quiz.html) is never itself treated as a group."""
    subject_dir = os.path.join(site_root, subject_slug)
    if not os.path.isdir(subject_dir):
        return []

    groups = []
    if _dir_has_group_index(subject_dir) and not os.path.exists(os.path.join(subject_dir, "quiz.html")):
        groups.append("")

    for dirpath, dirnames, _filenames in os.walk(subject_dir):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIR_NAMES and not d.startswith(".")]
        rel = os.path.relpath(dirpath, subject_dir)
        if rel == ".":
            continue
        if os.path.exists(os.path.join(dirpath, "quiz.html")):
            continue  # this is a lesson folder, not a group
        if _dir_has_group_index(dirpath):
            groups.append(rel.replace(os.sep, "/"))

    return sorted(groups, key=lambda g: (g != "", g))


def group_display_name(group_relpath):
    """Human label for a group combobox, e.g. 'baccalaureate/grade-1-secondary'
    -> 'Baccalaureate / Grade 1 Secondary'; '' -> '(subject root)'."""
    if not group_relpath:
        return "(subject root)"
    parts = group_relpath.split("/")
    return " / ".join(p.replace("-", " ").title() for p in parts)


def group_dir(site_root, subject_slug, group_relpath):
    if group_relpath:
        return os.path.join(site_root, subject_slug, *group_relpath.split("/"))
    return os.path.join(site_root, subject_slug)


def group_index_path(site_root, subject_slug, group_relpath):
    return os.path.join(group_dir(site_root, subject_slug, group_relpath), "index.html")


def group_url_path(subject_slug, group_relpath):
    """Root-relative URL path (no leading/trailing slash) for a group's
    listing page, used only for canonical/meta tags and human-readable
    footer notes — actual navigation links stay relative."""
    parts = [subject_slug] + ([group_relpath] if group_relpath else [])
    return "/".join(parts)


def lesson_url_path(subject_slug, group_relpath, lesson_slug):
    return group_url_path(subject_slug, group_relpath) + "/" + lesson_slug


# --------------------------------------------------------------------------
# Accent "tracks" for individual lesson pages (quiz.html/assignment.html/
# lesson_index.html). These link ONE shared /assets/base.css site-wide, so
# per-group recoloring works by stamping a class onto <body> and letting
# base.css's body.track-* rules override just the --accent/-strong/-soft
# trio (see assets_templates/base.css) — same technique the group portal
# pages already use in their own style.css, just centralized instead of
# duplicated per subject.
#
# Add an entry here any time a new group needs its own accent; anything
# not listed falls back to no class (base.css's default blue).
# --------------------------------------------------------------------------

TRACK_CLASS_BY_GROUP = {
    ("programming", "baccalaureate/grade-1-secondary"): "track-one",   # orange
    ("programming", "baccalaureate/grade-2-secondary"): "track-two",   # blue (= default)
    ("science", "preparatory/grade-3-preparatory"): "track-one",      # Science, 3rd Prep
    ("math", "preparatory/grade-3-preparatory"): "track-one",         # Math, 3rd Prep
    ("science", "secondary/grade-1-secondary"): "track-two",          # Integrated Science, 1st Secondary
}


def track_class_for_group(subject_slug, group_relpath):
    return TRACK_CLASS_BY_GROUP.get((subject_slug, group_relpath), "")


_OLD_CSS_LINK_RE = {
    "/assets/base.css": "./base.css",
    "/assets/forms.css": "./forms.css",
}


def _patch_lesson_html_css_links(lesson_dir):
    """Rewrite <link href="/assets/base.css"|"/assets/forms.css"> to the
    bundled relative ./base.css|./forms.css in any of a lesson's own HTML
    files that still use the old absolute, shared-file path — e.g. a
    lesson generated before CSS bundling existed. Safe/idempotent: files
    already using the relative path are left untouched. Returns True if
    anything was changed."""
    changed_any = False
    for html_name in ("index.html", "quiz.html", "assignment.html"):
        path = os.path.join(lesson_dir, html_name)
        if not os.path.exists(path):
            continue
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()
        original = content
        for old, new in _OLD_CSS_LINK_RE.items():
            content = content.replace('href="{}"'.format(old), 'href="{}"'.format(new))
        if content != original:
            with open(path, "w", encoding="utf-8") as f:
                f.write(content)
            changed_any = True
    return changed_any


def write_lesson_stylesheets(lesson_dir):
    """Copy base.css + forms.css straight into a lesson's own folder, so
    the lesson page is self-contained and never depends on someone
    remembering to click 'Sync site assets' to push /assets/base.css
    live. Lesson pages link these as ./base.css and ./forms.css
    (relative — works at any folder depth automatically, and unlike an
    absolute /assets/... path, also resolves when a file is opened
    directly in a browser rather than served by a webserver). Also
    patches any of the lesson's own HTML files still pointing at the old
    absolute /assets/base.css|forms.css path, so pre-existing lessons
    get fixed the moment this runs, not just newly generated ones."""
    os.makedirs(lesson_dir, exist_ok=True)
    for name in ("base.css", "forms.css"):
        content = load_asset_template(name)
        with open(os.path.join(lesson_dir, name), "w", encoding="utf-8") as f:
            f.write(content)
    _patch_lesson_html_css_links(lesson_dir)


def sync_all_lesson_stylesheets(site_root):
    """Re-copy the current base.css/forms.css templates into every
    existing lesson folder across every subject/group, and patch any
    old absolute /assets/base.css links in those lessons' HTML files to
    the bundled relative path. Use this after editing
    assets_templates/base.css (e.g. a new track color), or once after
    upgrading to bundled per-lesson stylesheets, so already-generated
    lessons pick up the change without regenerating one by one.

    Deliberately does its own folder scan here instead of reusing
    list_existing_lessons() — that one only counts a folder as a lesson
    if it has quiz.html (used to populate the quiz-editing dropdowns),
    which would silently skip older, content-only lessons that were
    never given a quiz. Here, anything with an index.html qualifies.
    Returns the list of lesson dirs touched."""
    touched = []
    for subject_slug, _label in SUBJECTS:
        groups = list_lesson_groups(site_root, subject_slug)
        if not groups:
            groups = [""]
        for group_relpath in groups:
            gdir = group_dir(site_root, subject_slug, group_relpath)
            if not os.path.isdir(gdir):
                continue
            try:
                names = sorted(os.listdir(gdir))
            except OSError:
                continue
            for name in names:
                full = os.path.join(gdir, name)
                if os.path.isdir(full) and os.path.exists(os.path.join(full, "index.html")):
                    write_lesson_stylesheets(full)
                    touched.append(full)
    return touched


def create_group(site_root, subject_slug, group_relpath, group_title, group_lede):
    """Create a new nested group folder (e.g. 'baccalaureate/grade-3-secondary')
    with its own self-contained index.html + style.css. Raises FileExistsError
    if that folder already has an index.html (won't overwrite silently)."""
    if not group_relpath:
        raise ValueError("group_relpath is required to create a new group")
    gdir = group_dir(site_root, subject_slug, group_relpath)
    index_path = os.path.join(gdir, "index.html")
    if os.path.exists(index_path):
        raise FileExistsError(index_path)
    os.makedirs(gdir, exist_ok=True)

    group_slug = group_relpath.split("/")[-1]
    index_html = load_template("group_index.html")
    index_html = (index_html
                  .replace("{{GROUP_TITLE}}", group_title)
                  .replace("{{GROUP_LEDE}}", group_lede)
                  .replace("{{GROUP_SLUG}}", group_slug)
                  .replace("{{GROUP_URL_PATH}}", group_url_path(subject_slug, group_relpath))
                  .replace("{{ABOUT_BLOCK}}", ""))
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(index_html)

    style_css = load_asset_template("group_style.css")
    with open(os.path.join(gdir, "style.css"), "w", encoding="utf-8") as f:
        f.write(style_css)

    return gdir


def sync_group_stylesheets(site_root):
    """Refresh style.css in every existing nested group folder (across all
    subjects) from the current assets_templates/group_style.css — so a
    global design tweak propagates to every grade/Courses page. Subject-root
    ('') groups are untouched here; they use the shared /assets/base.css
    via sync_site_assets() instead. Returns the list of paths written."""
    written = []
    template = load_asset_template("group_style.css")
    for subject_slug, _label in SUBJECTS:
        for group_relpath in list_lesson_groups(site_root, subject_slug):
            if not group_relpath:
                continue
            gdir = group_dir(site_root, subject_slug, group_relpath)
            out_path = os.path.join(gdir, "style.css")
            with open(out_path, "w", encoding="utf-8") as f:
                f.write(template)
            written.append(out_path)
    return written


# --------------------------------------------------------------------------
# "Grid" lesson cards — the newer visual format used by hand-built nested
# group pages (programming/baccalaureate/grade-1-secondary,
# grade-2-secondary, programming/other), which looks like:
#
#   <div class="lessons">
#   <a class="lesson" href="./slug/"><span class="number">01</span>
#     <h3>Title</h3><p>Desc</p><span class="open">Open lesson</span></a>
#   ...
#   </div></div></section>
#
# This is NOT the legacy .lesson-card.frame + LESSON_CARDS_START/END
# system (still used by flat subjects like english/math via
# subject_index.html/lesson_card.html). Detection is automatic — no
# markers to maintain by hand. The "Open lesson" label text is copied
# from whatever card already exists in the file, so Arabic vs English
# group pages each keep their own wording without the app hardcoding it.
# --------------------------------------------------------------------------

_GRID_CONTAINER_RE = re.compile(r'(<div class="lessons">)(.*?)(</div>\s*</div>\s*</section>)', re.DOTALL)
_GRID_CARD_RE = re.compile(
    r'<a class="lesson" href="\./([^/"]+)/"(?: data-section="([a-z-]+)")?>\s*'
    r'<span class="number">(\d+)</span>\s*'
    r'<h3>(.*?)</h3>\s*'
    r'<p>(.*?)</p>\s*'
    r'<span class="open">(.*?)</span>\s*</a>',
    re.DOTALL,
)


def is_grid_style_index(content):
    """True if this group index.html uses the newer '.lesson' grid card
    format instead of the legacy '.lesson-card.frame' + marker system."""
    return bool(_GRID_CONTAINER_RE.search(content)) and "lesson-card" not in content


def _parse_grid_cards(cards_block):
    return [
        {"slug": m.group(1), "section": m.group(2) or "", "number": m.group(3), "title": m.group(4),
         "desc": m.group(5), "open_label": m.group(6), "raw": m.group(0)}
        for m in _GRID_CARD_RE.finditer(cards_block)
    ]


# --- chapter sections, order and numbers -----------------------------------
# A grid index whose lessons carry chapter numbers (slug "chapter-2-lesson-3-...") is laid out BY CHAPTER, whatever order the
# lessons were created or pushed in: lessons without a chapter (an introductory session) first, then chapter 1, 2, 3 ...,
# each chapter's lessons by lesson number (ties by slug). The visible number is the position in that final order, and each
# chapter gets a heading row. A page with no chapter lessons at all (programming/other) keeps the old append-only behaviour.
_CHAPTER_SLUG_RE = re.compile(r'^chapter-(\d+)-lesson-(\d+)(?:-|$)')
_CHAPTER_TITLE_RE = re.compile(r'chap\w*\s*(\d+)', re.I)
_LESSON_TITLE_RE = re.compile(r'lesson\s*(\d+)', re.I)
# Sections that are not a chapter (Dec 2026): the owner picks one in the Quiz Maker's "Section" box and the lesson's card keeps
# it as data-section="...". They sit after the introduction and before chapter 1, in this order. id -> (English, Arabic).
GRID_SECTIONS = {
    "revisions": ("Revisions", "\u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0627\u062a"),
    "practice-exams": ("Practice exams", "\u0627\u0644\u0646\u0645\u0627\u0630\u062c \u0627\u0644\u0627\u0633\u062a\u0631\u0634\u0627\u062f\u064a\u0629"),
}
_AR_ORDINALS = {1: "الأول", 2: "الثاني", 3: "الثالث", 4: "الرابع", 5: "الخامس", 6: "السادس", 7: "السابع", 8: "الثامن", 9: "التاسع", 10: "العاشر"}


def lesson_position(slug, title=""):
    """(chapter, lesson) numbers of a lesson from its slug (title as a fallback); (None, None) when it has no chapter."""
    m = _CHAPTER_SLUG_RE.match(slug or "")
    if m:
        return int(m.group(1)), int(m.group(2))
    c = _CHAPTER_TITLE_RE.search(title or "")
    if c:
        l = _LESSON_TITLE_RE.search(title or "")
        return int(c.group(1)), (int(l.group(1)) if l else 0)
    return None, None


_UNIT_QUIZ_ICON = ('<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" '
                   'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3 8-8"/>'
                   '<path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>')


def _unit_quiz_link(chapter, href):
    return ('<a class="unit-quiz" href="{h}" aria-label="Unit {n} quiz">{icon}<span>Quiz</span></a>'
            .format(h=href, n=chapter, icon=_UNIT_QUIZ_ICON))


def _chapter_heading(chapter, quiz_href=None):
    # English first (big), the Arabic name small after it (Dec 2026).
    if chapter is None:
        return ('<div class="chapter-head" role="heading" aria-level="3" id="intro">'
                '<span>Introduction</span><i lang="ar">\u0645\u0642\u062f\u0645\u0629</i></div>')
    if chapter in GRID_SECTIONS:
        return ('<div class="chapter-head" role="heading" aria-level="3" id="{}"><span>{}</span><i lang="ar">{}</i></div>'
                .format(chapter, *GRID_SECTIONS[chapter]))
    ar = "\u0627\u0644\u0641\u0635\u0644 " + _AR_ORDINALS.get(chapter, str(chapter))
    quiz = _unit_quiz_link(chapter, quiz_href) if quiz_href else ""
    return ('<div class="chapter-head" role="heading" aria-level="3" id="chapter-{n}">'
            '<span>Chapter {n}</span><i lang="ar">{ar}</i>{quiz}</div>').format(n=chapter, ar=ar, quiz=quiz)


_QUIZ_LINK_RE = re.compile(r'class="lesson-link[^"]*"\s+href="[^"]*/quiz(?:\.html)?"')


def unit_quizzes(index_path, cards):
    """{chapter: "./slug/quiz.html"} for each chapter of 2+ lessons in which exactly ONE lesson links a quiz (a unit whose only quiz is
    its exam, like 3rd Prep Science). Chapters with a quiz in several lessons (programming) get none. Read from each
    lesson's own page next to the grade page."""
    found, size = {}, {}
    base = os.path.dirname(index_path)
    for c in cards:
        chap, _ = lesson_position(c["slug"], c["title"])
        if chap is None or c.get("section") in GRID_SECTIONS:
            continue
        size[chap] = size.get(chap, 0) + 1
        try:
            with open(os.path.join(base, c["slug"], "index.html"), "r", encoding="utf-8") as f:
                html = f.read()
        except OSError:
            continue
        if _QUIZ_LINK_RE.search(html):
            found.setdefault(chap, []).append(c["slug"])
    return {ch: "./" + slugs[0] + "/quiz.html" for ch, slugs in found.items() if len(slugs) == 1 and size[ch] > 1}


def layout_grid_cards(cards, quizzes=None):
    """cards: dicts with slug/number/title/desc/open_label. Returns the inner HTML of <div class="lessons"> (cards sorted by chapter
    and lesson, renumbered, with a heading row per chapter). With no chaptered lesson the cards are left in the given order.
    A card with a section (GRID_SECTIONS) goes under that section's heading, whatever chapter its name mentions."""
    pos = [(c["section"], 0) if c.get("section") in GRID_SECTIONS else lesson_position(c["slug"], c["title"]) for c in cards]
    chaptered = any(p[0] is not None for p in pos)
    items = list(zip(cards, pos))
    if chaptered:
        num = lambda c: int(c["number"]) if str(c["number"]).isdigit() else 0
        intro = sorted([cp for cp in items if cp[1][0] is None], key=lambda cp: (num(cp[0]), cp[0]["slug"]))   # keep their current order
        named = sorted([cp for cp in items if cp[1][0] in GRID_SECTIONS],
                       key=lambda cp: (list(GRID_SECTIONS).index(cp[1][0]), num(cp[0]), cp[0]["slug"]))
        chap = sorted([cp for cp in items if isinstance(cp[1][0], int)], key=lambda cp: (cp[1][0], cp[1][1] or 0, cp[0]["slug"]))
        items = intro + named + chap
        width = max([len(str(c["number"])) for c in cards] + [len(str(len(cards)))])
    out, last = [], object()
    for n, (c, (chap, _les)) in enumerate(items, 1):
        if chaptered and chap != last:
            out.append(_chapter_heading(chap, (quizzes or {}).get(chap))); last = chap
        num = str(n).zfill(width) if chaptered else str(c["number"])
        out.append('<a class="lesson" href="./{slug}/"{section}><span class="number">{num}</span>'
                   '<h3>{title}</h3><p>{desc}</p><span class="open">{open_label}</span></a>'.format(
                       slug=c["slug"], section=' data-section="{}"'.format(c["section"]) if c.get("section") else "", num=num, title=c["title"], desc=c["desc"], open_label=c["open_label"]))
    return "\n".join(out) + "\n"


def _write_grid_index(content, m, cards, index_path=None):
    quizzes = unit_quizzes(index_path, cards) if index_path else None
    return content[:m.start()] + m.group(1) + "\n" + layout_grid_cards(cards, quizzes) + m.group(3) + content[m.end():]


def lesson_section(index_path, lesson_slug):
    """The section id ("revisions"...) on a lesson's card, "" when it has none (it goes by its chapter)."""
    try:
        with open(index_path, "r", encoding="utf-8") as f:
            m = _GRID_CONTAINER_RE.search(f.read())
    except OSError:
        return ""
    return next((c["section"] for c in _parse_grid_cards(m.group(2)) if c["slug"] == lesson_slug), "") if m else ""


def upsert_grid_lesson_card(index_path, lesson_slug, lesson_title, lesson_desc, section=None):
    """Insert or update a lesson's card in a grid-style group index.html, then lay the whole list out again (chapter sections,
    order, numbers; see layout_grid_cards). section: an id of GRID_SECTIONS, "" = by chapter, None = leave it as it is.
    Raises ValueError if the file isn't grid-style / the container can't be found."""
    if section and section not in GRID_SECTIONS:
        raise ValueError("Unknown section: " + section)
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        raise ValueError('No <div class="lessons">...</div></div></section> block found in ' + index_path)
    cards = _parse_grid_cards(m.group(2))
    open_label = cards[0]["open_label"] if cards else "Open lesson"
    existing = next((c for c in cards if c["slug"] == lesson_slug), None)
    if existing:
        existing["title"], existing["desc"] = lesson_title, lesson_desc
        if section is not None:
            existing["section"] = section
    else:
        width = max((len(c["number"]) for c in cards), default=2)
        next_n = max((int(c["number"]) for c in cards), default=0) + 1
        cards.append({"slug": lesson_slug, "section": section or "", "number": str(next_n).zfill(width), "title": lesson_title, "desc": lesson_desc, "open_label": open_label})
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(_write_grid_index(content, m, cards, index_path))


def normalize_grid_index(index_path):
    """Re-lay-out an existing grid index (sections, order, numbers) without adding anything. True if the file changed."""
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        return False
    cards = _parse_grid_cards(m.group(2))
    if not cards:
        return False
    new = _write_grid_index(content, m, cards, index_path)
    if new == content:
        return False
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(new)
    return True


def remove_grid_lesson_card(index_path, lesson_slug):
    """Remove a lesson's card from a grid-style group index.html (the rest is laid out again, so numbers stay consecutive).
    Returns the removed card's raw markup (stashed for trash recovery), or None if no matching card was found."""
    if not os.path.exists(index_path):
        return None
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        return None
    cards = _parse_grid_cards(m.group(2))
    removed = next((c for c in cards if c["slug"] == lesson_slug), None)
    if not removed:
        return None
    remaining = [c for c in cards if c["slug"] != lesson_slug]
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(_write_grid_index(content, m, remaining, index_path))
    return removed["raw"]


def upsert_lesson_card(site_root, subject_slug, group_relpath, lesson_slug, lesson_title, lesson_desc,
                        question_count=None, section=None):
    """Single entry point quiz_tab._generate() calls after writing a
    lesson's files: figures out whether the target group index.html is
    grid-style or legacy-style and inserts/updates the card accordingly.
    Creates the group's index.html + style.css first if this is a brand
    new nested group that doesn't exist on disk yet (legacy style only —
    grid-style group pages are hand-built, so a missing one is an error
    the caller should surface, not silently paper over)."""
    index_path = group_index_path(site_root, subject_slug, group_relpath)

    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if is_grid_style_index(content):
            upsert_grid_lesson_card(index_path, lesson_slug, lesson_title, lesson_desc, section)
            return "grid"

    # legacy style (flat subject root like english/math, or a nested group
    # that was created through this app rather than hand-built)
    if not group_relpath:
        subject_title = dict(SUBJECTS).get(subject_slug, subject_slug.title())
        _upsert_legacy_subject_card(index_path, subject_slug, subject_title, lesson_slug,
                                     lesson_title, lesson_desc, question_count or 0)
    else:
        if not os.path.exists(index_path):
            create_group(site_root, subject_slug, group_relpath,
                          group_display_name(group_relpath), "")
        _upsert_legacy_group_card(index_path, subject_slug, lesson_slug, lesson_title,
                                   lesson_desc, question_count or 0)
    return "legacy"


def _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count):
    card = load_template("lesson_card.html")
    return (card
            .replace("{{SUBJECT_SLUG}}", subject_slug)
            .replace("{{LESSON_SLUG}}", lesson_slug)
            .replace("{{LESSON_TITLE}}", lesson_title)
            .replace("{{LESSON_DESC}}", lesson_desc)
            .replace("{{QUESTION_COUNT}}", str(question_count)))


def _upsert_legacy_subject_card(index_path, subject_slug, subject_title, lesson_slug, lesson_title,
                                 lesson_desc, question_count):
    card = _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count)
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"

    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if start_marker in content and end_marker in content:
            before = content.split(start_marker)[0]
            after = content.split(end_marker)[1]
            middle = content.split(start_marker)[1].split(end_marker)[0]
            middle = re.sub(_lesson_card_pattern(lesson_slug, subject_slug), "\n", middle, flags=re.DOTALL)
            new_middle = middle.rstrip() + "\n" + card
            new_content = before + start_marker + "\n" + new_middle + end_marker + after
            with open(index_path, "w", encoding="utf-8") as f:
                f.write(new_content)
            return
        raise ValueError(index_path + " exists but has no LESSON_CARDS_START/END markers.")

    os.makedirs(os.path.dirname(index_path), exist_ok=True)
    subj = load_template("subject_index.html")
    subj = (subj
            .replace("{{SUBJECT_TITLE}}", subject_title)
            .replace("{{SUBJECT_SLUG}}", subject_slug)
            .replace("{{SUBJECT_LEDE}}", "{} lessons, quizzes, and assignments.".format(subject_title))
            .replace("{{DWG_NO}}", "01")
            .replace("{{ABOUT_BLOCK}}", ""))
    subj = subj.replace(start_marker + "\n" + end_marker, start_marker + "\n" + card + end_marker)
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(subj)


def _upsert_legacy_group_card(index_path, subject_slug, lesson_slug, lesson_title, lesson_desc, question_count):
    card = _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count)
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    if start_marker not in content or end_marker not in content:
        raise ValueError(index_path + " has no LESSON_CARDS_START/END markers.")
    before = content.split(start_marker)[0]
    after = content.split(end_marker)[1]
    middle = content.split(start_marker)[1].split(end_marker)[0]
    middle = re.sub(_lesson_card_pattern(lesson_slug), "\n", middle, flags=re.DOTALL)
    new_middle = middle.rstrip() + "\n" + card
    new_content = before + start_marker + "\n" + new_middle + end_marker + after
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(new_content)


SEO_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "seo"))


def site_name():
    """The one place the site's name lives: tools/seo/seo_config.json -> "site_name"."""
    try:
        with open(os.path.join(SEO_DIR, "seo_config.json"), "r", encoding="utf-8") as f:
            return json.load(f).get("site_name") or "Handasa"
    except Exception:
        return "Handasa"


def run_seo_build(site_root):
    """Re-stamp titles/meta/robots/JSON-LD on every page and rewrite sitemap.xml.
    Called after the Quiz/Assignment makers save a lesson so new pages are never
    published without SEO. Never raises: a failure here must not block saving."""
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location("seo_build", os.path.join(SEO_DIR, "seo_build.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.run(site_root, quiet=True)
        return True
    except Exception as e:  # pragma: no cover - best effort
        print("SEO build skipped:", e)
        return False


def load_template(name):
    path = os.path.join(TEMPLATES_DIR, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read().replace("{{SITE_NAME}}", site_name())


def load_asset_template(name):
    path = os.path.join(ASSETS_TEMPLATES_DIR, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def load_config():
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def save_config(cfg):
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception:
        pass


def update_config(**keys):
    """Save only these keys, on top of the file as it is NOW. The app's start-up copy must not be written back whole:
    it would wipe what a tab saved meanwhile (the WhatsApp phone's address and numbers were lost on every close)."""
    cfg = load_config()
    cfg.update(keys)
    save_config(cfg)
    return cfg


def get_drive_config(cfg):
    """Drive bridge (Apps Script Web App) settings, shared across the
    Assignment and Attachment tabs. admin_token gates privileged actions
    (attachment uploads); student assignment submissions don't need it."""
    return {
        "web_app_url": cfg.get("drive_web_app_url", ""),
        "admin_token": cfg.get("drive_admin_token", ""),
    }


def save_drive_config(cfg, web_app_url, admin_token):
    cfg["drive_web_app_url"] = web_app_url.strip()
    cfg["drive_admin_token"] = admin_token.strip()


def list_existing_lessons(site_root, subject_slug, group_relpath=""):
    """Scan <site_root>/<subject>/<group_relpath>/ for lesson folders
    (anything containing a quiz.html), used by the Assignment/Attachment
    tabs to populate a 'pick an existing lesson' dropdown instead of
    retyping the slug. group_relpath="" scans the subject root directly
    (legacy flat subjects like english/math)."""
    scan_dir = group_dir(site_root, subject_slug, group_relpath)
    if not os.path.isdir(scan_dir):
        return []
    out = []
    try:
        for name in sorted(os.listdir(scan_dir)):
            full = os.path.join(scan_dir, name)
            if os.path.isdir(full) and os.path.exists(os.path.join(full, "quiz.html")):
                out.append(name)
    except OSError:
        pass
    return out


def _site_asset_contents(drive_web_app_url):
    """[(filename, content)] for every file sync_site_assets writes, exactly
    as it writes them. Shared by sync_site_assets and
    preview_site_assets_changes so the "what would change" check can never
    disagree with what the sync really does."""
    out = []
    for name in ("auth.js", "quiz.js", "assign.js", "attachments.js", "video.js", "subscribe.js", "capture.js", "upload-guard.js", "math-render.js"):
        content = load_asset_template(name)
        content = content.replace("{{DRIVE_ENDPOINT}}", drive_web_app_url.strip())
        out.append((name, content))
    for name in ("base.css", "forms.css"):
        out.append((name, load_asset_template(name)))
    return out


def preview_site_assets_changes(site_root, drive_web_app_url):
    """What "Sync site assets" would do to <site_root>/assets/, WITHOUT
    writing anything: a list of (filename, "new" | "changed", lines_added,
    lines_removed), one per file that would differ. Line endings are ignored
    (Windows CRLF vs LF), so only real content differences show up.

    The point: sync overwrites assets/ from assets_templates/. A file edited
    directly in assets/ (instead of in its template) would be silently lost
    by the next sync — this makes that visible first."""
    assets_dir = os.path.join(site_root, "assets")
    changes = []
    for name, content in _site_asset_contents(drive_web_app_url):
        path = os.path.join(assets_dir, name)
        if not os.path.exists(path):
            changes.append((name, "new", len(content.splitlines()), 0))
            continue
        with open(path, "r", encoding="utf-8") as f:   # universal newlines: CRLF -> LF
            existing = f.read()
        if existing == content:
            continue
        added = removed = 0
        for line in difflib.unified_diff(existing.splitlines(), content.splitlines(), lineterm="", n=0):
            if line.startswith("+") and not line.startswith("+++"):
                added += 1
            elif line.startswith("-") and not line.startswith("---"):
                removed += 1
        changes.append((name, "changed", added, removed))
    return changes


def sync_site_assets(site_root, drive_web_app_url):
    """Write auth.js / quiz.js / assign.js / attachments.js from
    assets_templates/ into <site_root>/assets/, substituting the Drive
    bridge endpoint. Each engine carries its own el()/postToDrive() copy
    (common.js was tried as a shared home for these and rolled back —
    left in assets_templates/ unreferenced, not deleted, in case it's
    revisited later).
    Also copies the shared stylesheets (base.css, forms.css) the same
    way, kept in step with the shipped copy in assets_templates/.
    Call this after (re)configuring the Drive bridge or updating the
    generator so the live site picks up the new engine code.

    assets_templates/ is the ONLY place these files are edited — anything
    changed directly in <site_root>/assets/ is overwritten here. See
    preview_site_assets_changes() and check_asset_drift.py."""
    assets_dir = os.path.join(site_root, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    written = []

    for name, content in _site_asset_contents(drive_web_app_url):
        out_path = os.path.join(assets_dir, name)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(content)
        written.append(out_path)

    return written


# ==========================================================================
# Graded-question editor — shared by Quiz Maker and Assignment Maker.
# Three question types (mcq/truefalse/match), each addable one-at-a-time
# via a dialog or in bulk via GradedBulkDialog. chapter_choices/
# default_chapter are passed by both Quiz Maker and Assignment Maker
# (both are chapter-tagged, so the student dashboard can group wrong
# answers from either origin under the same chapter heading). Any
# caller that omits them simply gets no "chapter" key back.
# ==========================================================================

GRADED_BULK_HELP = """Bulk paste format for graded questions \u2014 one block per question:

MCQ (same syntax on the Quiz & lesson and Assignment pages):
Q: What does the def keyword do?
A) Deletes a variable
B) Starts a function definition *
C) Defines a class
D) Imports a module
E: def marks the start of a function definition.

True/False:
TF: Python is a compiled language.
Correct: False
E: Python is interpreted, not compiled.

Matching (shows one dropdown per row, options shared across rows):
MATCH: Match each term to its definition
- Variable -> Stores a value
- Loop -> Repeats code
- Function -> Named block of code
E: optional explanation

Written (the student photographs a handwritten answer; you grade it later, by hand):
WRITTEN: Explain the difference between a list and a tuple.
Marks: 8
Model: A list is mutable, a tuple is not. (can continue on the next lines)
E: optional explanation shown to the student after grading.
- "W:" works instead of "WRITTEN:", and "Max:" instead of "Marks:". Marks defaults to 1.
- The model answer is kept on the server for the grading page; students never receive it.
- Until you grade it, the written question is NOT counted: a quiz with 12 auto questions
  and 8 written marks reads 12/12 now, then (say) 17/20 once you grade it.

Marks on any question: a "Marks: 2" line under a multiple choice, true/false or matching
question makes it worth 2 (halves are fine: 1.5). Left out, it is worth 1. It is all or
nothing: a right answer gets every mark. (Quiz Maker only; assignments count each as 1.)
Bonus question: a "Bonus: 2" line instead makes it a bonus worth 2: what the student earns adds
to the score, nothing is added to the total, so missing it costs nothing. Works on written too.

Separate questions with a blank line or a line of ---.
Mark correct MCQ option(s) with a * right after them (up to 6 options,
A-F) \u2014 star more than one for a "select all that apply" question.
"Correct:" for True/False takes True or False (case-insensitive).
Each "- label -> answer" line under MATCH is one row; the dropdown options
shown to students are every row's answer, alphabetized (so position never
gives the answer away).
"E:" (explanation) is optional on every question type.

Math (equations): write \\( ... \\) for inline math and \\[ ... \\] for display math, on ONE line.
"$...$" is NOT a delimiter (a price like $5 stays $5). A "*" inside the math is
never an answer marker; only a "*" after the option (outside the math) is. For a
literal star at the very end of an option, write \\* instead of *. In a question
prompt (it is HTML) write \\lt and \\gt instead of < and >. Math is not rendered
inside the answer dropdowns of a MATCH question.

In both the Quiz & lesson and Assignment sections, a "Ch: N" line on its
own sets the chapter for every question after it, until the next "Ch:"
line \u2014 same convention in both places. Questions before the first
"Ch:" line use the chapter selected in the dropdown above this box."""


def _split_option_marker(text):
    """(clean_text, is_correct) for one MCQ option line (the text after "A) ").

    The correct-answer marker is a "*" at the very end of the option, OUTSIDE any math. A "*" inside
    \\( ... \\) or \\[ ... \\] (for example \\(x^*\\) or \\(a*b\\)) is part of the equation, and so is a
    "*" that sits in math that is never closed. A trailing "\\*" is a literal star: the backslash is
    dropped, the star stays, and the option is not marked. Every other backslash is left exactly as
    typed (the scan skips each backslash pair, so "a\\\\*" is "a\\\\" plus a real marker)."""
    s = text.rstrip()
    closer = None            # None = outside math; ")" or "]" = inside \\( or \\[
    last = None              # (index, kind, inside_math) of the final token
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n:
            d = s[i + 1]
            if closer is None and d in "([":
                closer = ")" if d == "(" else "]"
                last = (i, "open", False)
            elif closer is not None and d == closer:
                closer = None
                last = (i, "close", True)
            else:
                last = (i, "escstar" if d == "*" else "other", closer is not None)
            i += 2
            continue
        last = (i, "star" if c == "*" else "other", closer is not None)
        i += 1
    if last is None:
        return s.strip(), False
    idx, kind, in_math = last
    if in_math:
        return s.strip(), False
    if kind == "star":
        return s[:idx].strip(), True
    if kind == "escstar":
        return (s[:idx] + "*").strip(), False
    return s.strip(), False


def parse_bulk_graded_questions(text, current_chapter=None):
    """Parses the MCQ / True-False / Matching bulk-paste block above into
    a flat list of typed question dicts ready for JSON embedding. Mirrors
    quiz_tab.py's old parse_bulk_questions() structurally (same block-flush
    pattern) but supports three question shapes instead of one.

    current_chapter is None only if the caller omits it (items then get
    no "chapter" key at all). Both Quiz Maker and Assignment Maker pass
    the tab's currently-selected chapter; a "Ch: N" line overrides it
    from that point on, same convention in both places."""
    text = text.strip()
    if not text:
        return []

    items = []
    counter = [0]
    chapter = current_chapter

    def next_id():
        counter[0] += 1
        return "g" + str(counter[0])

    mode = None  # "mcq" | "tf" | "match" | None
    q_text, options, correct, explain = None, [], [], ""
    tf_text, tf_correct, tf_explain = None, None, ""
    match_prompt, match_rows, match_explain = None, [], ""
    w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
    marks = [1]   # "Marks: 2" under a choice / true-false / matching question (1 when left out)
    bonus = [False]   # "Bonus: 2" under any question: a bonus question worth 2 (adds to the score, not the total)

    def flush():
        item = None
        if mode == "written" and w_prompt:
            item = {
                "type": "written", "qid": new_written_qid(), "prompt": w_prompt.strip(),
                "max_marks": w_marks, "model_answer": w_model.strip(), "explain": w_explain.strip(),
            }
        elif mode == "mcq" and q_text and len(options) >= 2:
            item = {
                "id": next_id(), "type": "mcq", "prompt": q_text,
                "options": list(options), "correct": list(correct) if correct else [0],
                "explain": explain,
            }
        elif mode == "tf" and tf_text and tf_correct is not None:
            item = {
                "id": next_id(), "type": "truefalse", "prompt": tf_text,
                "correct": tf_correct, "explain": tf_explain,
            }
        elif mode == "match" and match_prompt and len(match_rows) >= 2:
            pool = sorted(set(r["correct"] for r in match_rows))
            item = {
                "id": next_id(), "type": "match", "prompt": match_prompt,
                "rows": list(match_rows), "options": pool, "explain": match_explain,
            }
        if item is not None:
            if item["type"] != "written" and marks[0] != 1:
                item["marks"] = marks[0]
            if bonus[0]:
                item["bonus"] = True
            if chapter is not None:
                item["chapter"] = chapter
            items.append(item)
        marks[0] = 1
        bonus[0] = False

    for raw_line in text.split("\n"):
        line = raw_line.strip()
        if not line:
            continue

        if re.match(r"^-{3,}$", line):
            flush()
            mode = None
            q_text, options, correct, explain = None, [], [], ""
            tf_text, tf_correct, tf_explain = None, None, ""
            match_prompt, match_rows, match_explain = None, [], ""
            w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
            continue

        ch_match = re.match(r"^Ch:\s*(\d+)", line, re.IGNORECASE)
        if ch_match:
            flush()
            mode = None
            q_text, options, correct, explain = None, [], [], ""
            tf_text, tf_correct, tf_explain = None, None, ""
            match_prompt, match_rows, match_explain = None, [], ""
            w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
            chapter = int(ch_match.group(1))
            continue

        wm = re.match(r"^(WRITTEN|W):\s*(.*)$", line, re.IGNORECASE)
        if wm:
            flush()
            mode = "written"
            w_prompt, w_marks, w_model, w_explain, w_field = wm.group(2).strip(), 1, "", "", "prompt"
            continue

        bn = re.match(r"^BONUS:\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
        if bn and mode in ("mcq", "tf", "match", "written"):
            bonus[0] = True
            if mode == "written":
                v = float(bn.group(1))
                w_marks = (int(v) if v == int(v) else v) if 0 < v <= 100 else 1
            else:
                marks[0] = clean_question_marks(bn.group(1))
            continue

        if mode == "written":
            mk = re.match(r"^(MARKS|MAX):\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
            if mk:
                v = float(mk.group(2))
                w_marks = (int(v) if v == int(v) else v) if 0 < v <= 100 else 1
                continue
            md = re.match(r"^MODEL:\s*(.*)$", line, re.IGNORECASE)
            if md:
                w_model, w_field = md.group(1), "model"
                continue
            if line.startswith("E:"):
                w_explain, w_field = line[2:].strip(), "explain"
                continue
            if not re.match(r"^(Q:|TF:|MATCH:|Ch:)", line, re.IGNORECASE):   # a continuation line of the current field
                if w_field == "model":
                    w_model += "\n" + line
                elif w_field == "explain":
                    w_explain += "\n" + line
                else:
                    w_prompt += "\n" + line
                continue

        if mode in ("mcq", "tf", "match"):
            mk = re.match(r"^(MARKS|MAX):\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
            if mk:
                marks[0] = clean_question_marks(mk.group(2))
                continue

        if line.startswith("Q:"):
            flush()
            mode = "mcq"
            q_text, options, correct, explain = line[2:].strip(), [], [], ""
            continue

        if line.startswith("TF:"):
            flush()
            mode = "tf"
            tf_text, tf_correct, tf_explain = line[3:].strip(), None, ""
            continue

        if line.upper().startswith("MATCH:"):
            flush()
            mode = "match"
            match_prompt = line.split(":", 1)[1].strip()
            match_rows, match_explain = [], ""
            continue

        opt_match = re.match(r"^([A-Fa-f])\)", line)
        if mode == "mcq" and opt_match:
            opt_text, is_correct = _split_option_marker(line[2:].strip())
            options.append(opt_text)
            if is_correct:
                correct.append(len(options) - 1)
            continue

        if mode == "tf" and line.lower().startswith("correct:"):
            tf_correct = line.split(":", 1)[1].strip().lower().startswith("t")
            continue

        if mode == "match" and line.startswith("-") and "->" in line:
            label, ans = line[1:].split("->", 1)
            match_rows.append({"label": label.strip(), "correct": ans.strip()})
            continue

        if line.startswith("E:"):
            explain_text = line[2:].strip()
            if mode == "mcq":
                explain = explain_text
            elif mode == "tf":
                tf_explain = explain_text
            elif mode == "match":
                match_explain = explain_text
            continue

    flush()
    return items


def _add_chapter_row(dialog, chapter_choices, default_chapter, existing_chapter):
    """Shared by MCQItemDialog/TrueFalseItemDialog/MatchItemDialog — only
    added when chapter_choices is given (both Quiz Maker and Assignment
    Maker pass it). Returns the StringVar so _on_save can read it back."""
    row = tk.Frame(dialog)
    row.pack(fill="x", padx=10, pady=(6, 0))
    tk.Label(row, text="Chapter:", width=14, anchor="w").pack(side="left")
    value = str(existing_chapter if existing_chapter is not None else (default_chapter or 1))
    chapter_var = tk.StringVar(value=value)
    ttk.Combobox(row, textvariable=chapter_var, state="readonly",
                 values=[str(c) for c in chapter_choices], width=6).pack(side="left")
    return chapter_var


def clean_question_marks(value):
    """Marks for a choice / true-false / matching question: a number from 0.5 to 100, in halves.
    Anything else (blank, 0, text) is the old default, 1. Same rule as the server's _p2cMarks."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 1
    if v != v or not (v > 0):
        return 1
    v = min(100.0, int(v * 2 + 0.5) / 2)   # halves, rounded half up like the server and the browser
    if v < 0.5:
        return 1
    return int(v) if v == int(v) else v


def _add_marks_row(dialog, existing, show_marks):
    """Shared by MCQItemDialog/TrueFalseItemDialog/MatchItemDialog. A question is worth 1 mark unless
    set here. Only Quiz Maker shows it (assignments still score every question as 1). Returns the
    StringVar, or None when hidden."""
    if not show_marks:
        return None
    row = tk.Frame(dialog)
    row.pack(fill="x", padx=10, pady=(6, 0))
    tk.Label(row, text="Marks:", width=14, anchor="w").pack(side="left")
    marks_var = tk.StringVar(value=str(clean_question_marks((existing or {}).get("marks", 1))))
    tk.Spinbox(row, from_=0.5, to=100, increment=0.5, width=6, textvariable=marks_var).pack(side="left")
    tk.Label(row, text="a right answer gets all of them", fg="#666").pack(side="left", padx=8)
    marks_var.bonus_var = _add_bonus_check(dialog, existing)
    return marks_var


def _add_bonus_check(dialog, existing):
    """"Bonus question": what it earns adds to the score, nothing is added to the total (so missing it costs nothing)."""
    bonus_var = tk.BooleanVar(value=bool((existing or {}).get("bonus")))
    tk.Checkbutton(dialog, variable=bonus_var,
                   text="Bonus question: adds to the score, not to the total (missing it costs nothing)").pack(anchor="w", padx=10)
    return bonus_var


def _apply_marks(result, marks_var, existing=None):
    """Writes "marks" into a saved question (left out when it is 1, the default)."""
    if marks_var is None:
        if existing and existing.get("marks") not in (None, 1):   # edited where the field is hidden: keep it
            result["marks"] = existing["marks"]
        if existing and existing.get("bonus"):
            result["bonus"] = True
        return result
    m = clean_question_marks(marks_var.get())
    if m != 1:
        result["marks"] = m
    if getattr(marks_var, "bonus_var", None) is not None and marks_var.bonus_var.get():
        result["bonus"] = True
    return result


class MCQItemDialog(tk.Toplevel):
    """Add/edit one multiple-choice graded question. Checkboxes (not a
    single radio) so more than one choice can be marked correct."""

    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("Multiple choice question")
        self.result = None
        fit_geometry(self, 560, 560, min_w=380, min_h=400)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Question text (HTML ok, e.g. <code>...</code>)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Choices \u2014 check every box that's a correct answer:").pack(anchor="w", **pad)
        self.choices_frame = tk.Frame(self)
        self.choices_frame.pack(fill="both", expand=True, **pad)
        self.choice_rows = []  # list of (correct_var, text_var, row_frame)

        add_row = tk.Frame(self)
        add_row.pack(fill="x", padx=10)
        tk.Button(add_row, text="+ Add choice", command=self._add_choice_row).pack(side="left")

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            options = existing.get("options", ["", ""])
            correct = set(existing.get("correct", []))
            for i, opt in enumerate(options):
                self._add_choice_row(text=opt, checked=(i in correct))
            self.explain_text.insert("1.0", existing.get("explain", ""))
        else:
            self._add_choice_row()
            self._add_choice_row()

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _add_choice_row(self, text="", checked=False):
        row = tk.Frame(self.choices_frame)
        row.pack(fill="x", pady=2)
        correct_var = tk.BooleanVar(value=checked)
        tk.Checkbutton(row, variable=correct_var).pack(side="left")
        text_var = tk.StringVar(value=text)
        tk.Entry(row, textvariable=text_var).pack(side="left", fill="x", expand=True)
        tk.Button(row, text="\u2212", width=2, command=lambda: self._remove_choice_row(row)).pack(side="left", padx=(4, 0))
        self.choice_rows.append((correct_var, text_var, row))

    def _remove_choice_row(self, row):
        if len(self.choice_rows) <= 2:
            messagebox.showinfo("Minimum 2 choices", "A multiple choice question needs at least 2 choices.", parent=self)
            return
        self.choice_rows = [r for r in self.choice_rows if r[2] is not row]
        row.destroy()

    def _on_save(self):
        q = self.q_text.get("1.0", "end").strip()
        if not q:
            messagebox.showerror("Missing question", "Enter the question text.", parent=self)
            return
        options = [tv.get().strip() for _, tv, _ in self.choice_rows]
        if any(not o for o in options):
            messagebox.showerror("Missing choice", "All choice fields must be filled in.", parent=self)
            return
        correct = [i for i, (cv, _, _) in enumerate(self.choice_rows) if cv.get()]
        if not correct:
            messagebox.showerror("No correct answer", "Check at least one choice as correct.", parent=self)
            return
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "mcq", "prompt": q, "options": options, "correct": correct, "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


class TrueFalseItemDialog(tk.Toplevel):
    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("True / False question")
        self.result = None
        fit_geometry(self, 480, 380, min_w=360, min_h=320)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Statement (HTML ok)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Correct answer:").pack(anchor="w", **pad)
        self.correct_var = tk.StringVar(value="")
        radio_row = tk.Frame(self)
        radio_row.pack(anchor="w", padx=10)
        tk.Radiobutton(radio_row, text="True", variable=self.correct_var, value="True").pack(side="left")
        tk.Radiobutton(radio_row, text="False", variable=self.correct_var, value="False").pack(side="left", padx=10)

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            self.correct_var.set("True" if existing.get("correct") else "False")
            self.explain_text.insert("1.0", existing.get("explain", ""))

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_save(self):
        q = self.q_text.get("1.0", "end").strip()
        if not q:
            messagebox.showerror("Missing statement", "Enter the statement text.", parent=self)
            return
        if not self.correct_var.get():
            messagebox.showerror("No correct answer", "Choose True or False as the correct answer.", parent=self)
            return
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "truefalse", "prompt": q, "correct": self.correct_var.get() == "True", "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


class MatchItemDialog(tk.Toplevel):
    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self._existing = existing
        self.title("Matching question")
        self.result = None
        fit_geometry(self, 600, 520, min_w=420, min_h=380)
        self.resizable(True, True)

        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)
        self.marks_var = _add_marks_row(self, existing, show_marks)

        tk.Label(self, text="Instructions (HTML ok, e.g. \u201cMatch each term to its definition\u201d)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=2, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        tk.Label(self, text="Rows \u2014 term on the left, its correct match on the right:").pack(anchor="w", **pad)
        header = tk.Frame(self)
        header.pack(fill="x", padx=10)
        tk.Label(header, text="Term", width=28, anchor="w").pack(side="left")
        tk.Label(header, text="Correct match", anchor="w").pack(side="left", fill="x", expand=True)

        self.rows_frame = tk.Frame(self)
        self.rows_frame.pack(fill="both", expand=True, **pad)
        self.row_vars = []  # list of (label_var, answer_var, row_frame)

        add_row = tk.Frame(self)
        add_row.pack(fill="x", padx=10)
        tk.Button(add_row, text="+ Add row", command=self._add_row).pack(side="left")

        tk.Label(self, text="Explanation (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=2, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            for row in existing.get("rows", []):
                self._add_row(label=row.get("label", ""), answer=row.get("correct", ""))
            self.explain_text.insert("1.0", existing.get("explain", ""))
        else:
            self._add_row()
            self._add_row()

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _add_row(self, label="", answer=""):
        row = tk.Frame(self.rows_frame)
        row.pack(fill="x", pady=2)
        label_var = tk.StringVar(value=label)
        tk.Entry(row, textvariable=label_var, width=28).pack(side="left")
        answer_var = tk.StringVar(value=answer)
        tk.Entry(row, textvariable=answer_var).pack(side="left", fill="x", expand=True, padx=(6, 0))
        tk.Button(row, text="\u2212", width=2, command=lambda: self._remove_row(row)).pack(side="left", padx=(4, 0))
        self.row_vars.append((label_var, answer_var, row))

    def _remove_row(self, row):
        if len(self.row_vars) <= 2:
            messagebox.showinfo("Minimum 2 rows", "A matching question needs at least 2 rows.", parent=self)
            return
        self.row_vars = [r for r in self.row_vars if r[2] is not row]
        row.destroy()

    def _on_save(self):
        prompt = self.q_text.get("1.0", "end").strip()
        if not prompt:
            messagebox.showerror("Missing instructions", "Enter the matching instructions.", parent=self)
            return
        rows = []
        for label_var, answer_var, _ in self.row_vars:
            label = label_var.get().strip()
            answer = answer_var.get().strip()
            if not label or not answer:
                messagebox.showerror("Incomplete row", "Every row needs both a term and its correct match.", parent=self)
                return
            rows.append({"label": label, "correct": answer})
        options = sorted(set(r["correct"] for r in rows))
        explain = self.explain_text.get("1.0", "end").strip()
        self.result = _apply_marks({"type": "match", "prompt": prompt, "rows": rows, "options": options, "explain": explain},
                                   self.marks_var, self._existing)
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


# ---- Written (photo) questions -------------------------------------------------------
# A written question is graded by hand from a photo of the student's answer. Its model
# answer must never reach the public quiz JSON (get_quiz serves that to every student), so
# it is split out here and stored in the backend's WrittenModels tab instead.
def new_written_qid():
    import uuid
    return "w" + uuid.uuid4().hex[:8]


def split_written_models(questions):
    """-> (public_questions, models). public_questions has model_answer removed from
    every written question; models is the list admin_set_written_models takes."""
    public, models = [], []
    for q in questions:
        if isinstance(q, dict) and q.get("type") == "written":
            pub = {k: v for k, v in q.items() if k != "model_answer"}
            public.append(pub)
            models.append({"question_id": q["qid"], "max_marks": q.get("max_marks", 1),
                           "model_answer": q.get("model_answer", ""), "prompt": q.get("prompt", "")})
        else:
            public.append(q)
    return public, models


def merge_written_models(questions, models):
    """Put model answers (and max marks) back onto written questions after loading a lesson."""
    by_id = {m.get("question_id"): m for m in models or []}
    for q in questions:
        if isinstance(q, dict) and q.get("type") == "written":
            m = by_id.get(q.get("qid"))
            if m:
                q["model_answer"] = m.get("model_answer", "")
                if m.get("max_marks"):
                    q["max_marks"] = m["max_marks"]
    return questions


class WrittenItemDialog(tk.Toplevel):
    """Add/edit one written (photo) question: prompt, max marks, and the model answer you
    grade against. The model answer stays server-side; students never receive it."""

    def __init__(self, parent, existing=None, chapter_choices=None, default_chapter=None, show_marks=True):
        super().__init__(parent)
        self.title("Written question (photo answer)")
        self._existing = existing
        self.result = None
        self._qid = (existing or {}).get("qid") or new_written_qid()
        fit_geometry(self, 560, 560, min_w=380, min_h=420)
        self.resizable(True, True)
        pad = {"padx": 10, "pady": 6}

        self.chapter_var = None
        if chapter_choices:
            self.chapter_var = _add_chapter_row(self, chapter_choices, default_chapter,
                                                 existing.get("chapter") if existing else None)

        tk.Label(self, text="Question text (HTML ok)").pack(anchor="w", **pad)
        self.q_text = tk.Text(self, height=3, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.q_text.pack(fill="x", **pad)

        marks_row = tk.Frame(self)
        marks_row.pack(fill="x", **pad)
        tk.Label(marks_row, text="Max marks").pack(side="left")
        self.max_var = tk.StringVar(value=str((existing or {}).get("max_marks", 1)))
        tk.Spinbox(marks_row, from_=0.5, to=100, increment=0.5, width=6, textvariable=self.max_var).pack(side="left", padx=8)
        self.bonus_var = _add_bonus_check(self, existing) if show_marks else None   # quizzes only; assignments score as before

        tk.Label(self, text="Model answer \u2014 shown only to you while grading, never to students").pack(anchor="w", **pad)
        self.model_text = tk.Text(self, height=6, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.model_text.pack(fill="both", expand=True, **pad)

        tk.Label(self, text="Explanation shown to the student after grading (optional)").pack(anchor="w", **pad)
        self.explain_text = tk.Text(self, height=2, wrap="word", undo=True, autoseparators=True, maxundo=-1)
        self.explain_text.pack(fill="x", **pad)

        tk.Label(self, fg="gray30", font=("TkDefaultFont", 8), justify="left",
                 text="Students answer by photo, so the site needs the camera-capture update before a quiz with\n"
                      "written questions goes live.").pack(anchor="w", padx=10)

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=12)
        tk.Button(btn_row, text="Save question", command=self._on_save).pack(side="right", padx=10)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        if existing:
            self.q_text.insert("1.0", existing.get("prompt", ""))
            self.model_text.insert("1.0", existing.get("model_answer", ""))
            self.explain_text.insert("1.0", existing.get("explain", ""))

        lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _on_save(self):
        q = self.q_text.get("1.0", "end").strip()
        if not q:
            messagebox.showerror("Missing question", "Enter the question text.", parent=self)
            return
        try:
            mx = float(self.max_var.get())
        except ValueError:
            mx = 0
        if mx <= 0 or mx > 100:
            messagebox.showerror("Max marks", "Max marks must be a number between 0 and 100.", parent=self)
            return
        model = self.model_text.get("1.0", "end").strip()
        if not model:
            messagebox.showerror("Missing model answer", "Write the model answer you will grade against.", parent=self)
            return
        self.result = {"type": "written", "qid": self._qid, "prompt": q,
                       "max_marks": int(mx) if mx == int(mx) else mx,
                       "model_answer": model, "explain": self.explain_text.get("1.0", "end").strip()}
        if (self.bonus_var.get() if self.bonus_var is not None else bool((self._existing or {}).get("bonus"))):
            self.result["bonus"] = True
        if self.chapter_var is not None:
            self.result["chapter"] = int(self.chapter_var.get())
        self.destroy()


BULK_EXAMPLES = (
    ("Multiple choice", "Q: What does the def keyword do?\nA) Deletes a variable\nB) Starts a function definition *\n"
                        "C) Defines a class\nD) Imports a module\nE: def marks the start of a function definition.\n"),
    ("True/False", "TF: Python is a compiled language.\nCorrect: False\nE: Python is interpreted, not compiled.\n"),
    ("Matching", "MATCH: Match each term to its definition\n- Variable -> Stores a value\n- Loop -> Repeats code\n"
                 "- Function -> Named block of code\n"),
    ("Written", "WRITTEN: Explain the difference between a list and a tuple.\nMarks: 4\n"
                "Model: A list is mutable, a tuple is not.\n"),
    ("Chapter line", "Ch: 2\n"),
)


class GradedBulkDialog(tk.Toplevel):
    """Paste several questions at once instead of clicking through one at a time. Results land in the same list
    the +Multiple choice / +True-False / +Matching / +Written buttons fill, so it is a shortcut into the visual
    editor, not a separate storage format.

    Layout: the paste box on the left; the format help on the right in its own scrolling panel (it is long, and
    used to run off the bottom of the screen) that can be hidden; "insert an example" buttons; and a live line
    that says what will be added as you type."""

    def __init__(self, parent, current_chapter=None):
        super().__init__(parent)
        self.title("Bulk paste questions")
        self.result = None
        self.current_chapter = current_chapter
        fit_geometry(self, 1060, 680, min_w=640, min_h=420)
        self.resizable(True, True)

        head = tk.Frame(self)
        head.pack(fill="x", padx=14, pady=(12, 4))
        tk.Label(head, text="Paste your questions", font=("TkDefaultFont", 12, "bold"), anchor="w").pack(side="left")
        self.help_btn = tk.Button(head, text="Hide format help \u25b8", command=self._toggle_help)
        self.help_btn.pack(side="right")

        body = tk.Frame(self)
        body.pack(fill="both", expand=True, padx=14)
        self.left = tk.Frame(body)
        self.left.pack(side="left", fill="both", expand=True)
        tk.Label(self.left, text="One block per question, separated by a blank line. Questions before the first "
                                 "\u201cCh: N\u201d line get the chapter chosen on the page.",
                 fg="gray30", font=("TkDefaultFont", 8), anchor="w", justify="left", wraplength=560).pack(fill="x",
                                                                                                  pady=(0, 4))
        box = tk.Frame(self.left)
        box.pack(fill="both", expand=True)
        self.text = tk.Text(box, height=16, wrap="word", undo=True, autoseparators=True, maxundo=-1,
                            font=("Consolas", 10))
        sb = ttk.Scrollbar(box, orient="vertical", command=self.text.yview)
        self.text.configure(yscrollcommand=sb.set)
        self.text.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        ex = tk.Frame(self.left)
        ex.pack(fill="x", pady=(6, 0))
        tk.Label(ex, text="Insert an example:", fg="gray30", font=("TkDefaultFont", 8)).pack(side="left", padx=(0, 6))
        for label, snippet in BULK_EXAMPLES:
            tk.Button(ex, text=label, command=lambda t=snippet: self._insert_example(t)).pack(side="left", padx=(0, 4))

        self.right = tk.Frame(body, width=420)
        self.right.pack(side="right", fill="y", padx=(14, 0))
        self.right.pack_propagate(False)
        tk.Label(self.right, text="Format help", font=("TkDefaultFont", 10, "bold"), anchor="w").pack(fill="x",
                                                                                                    pady=(0, 4))
        hbox = tk.Frame(self.right)
        hbox.pack(fill="both", expand=True)
        help_text = tk.Text(hbox, wrap="word", font=("TkDefaultFont", 9), height=10, cursor="arrow")
        hsb = ttk.Scrollbar(hbox, orient="vertical", command=help_text.yview)
        help_text.configure(yscrollcommand=hsb.set)
        help_text.insert("1.0", GRADED_BULK_HELP)
        help_text.configure(state="disabled")
        help_text.pack(side="left", fill="both", expand=True)
        hsb.pack(side="right", fill="y")
        self.help_text = help_text

        foot = tk.Frame(self)
        foot.pack(fill="x", padx=14, pady=12)
        self.preview_var = tk.StringVar(value="Nothing recognised yet.")
        tk.Label(foot, textvariable=self.preview_var, anchor="w", font=("TkDefaultFont", 9, "bold")).pack(side="left")
        tk.Button(foot, text="Add questions", command=self._on_add).pack(side="right", padx=(6, 0))
        tk.Button(foot, text="Cancel", command=self.destroy).pack(side="right")

        self._preview_job = None
        self.text.bind("<KeyRelease>", lambda _e: self._schedule_preview())
        self.text.bind("<<Paste>>", lambda _e: self.after(50, self._schedule_preview))
        self.text.focus_set()

        self.transient(parent)
        self.grab_set()

    def _toggle_help(self):
        if self.right.winfo_manager():
            self.right.pack_forget()
            self.help_btn.configure(text="Show format help \u25c2")
        else:
            self.right.pack(side="right", fill="y", padx=(14, 0))
            self.help_btn.configure(text="Hide format help \u25b8")

    def _insert_example(self, snippet):
        current = self.text.get("1.0", "end").rstrip("\n")
        sep = "\n\n" if current.strip() else ""
        self.text.insert("end", sep + snippet if current else snippet)
        self.text.see("end")
        self._schedule_preview()

    def _schedule_preview(self):
        if self._preview_job:
            self.after_cancel(self._preview_job)
        self._preview_job = self.after(350, self._update_preview)

    def _update_preview(self):
        self._preview_job = None
        try:
            items = parse_bulk_graded_questions(self.text.get("1.0", "end"), current_chapter=self.current_chapter)
        except Exception:                      # half-typed text: say nothing rather than fail
            items = []
        if not items:
            self.preview_var.set("Nothing recognised yet — see the format help for the shapes it reads."
                                 if self.text.get("1.0", "end").strip() else "Nothing recognised yet.")
            return
        from modules import qlist
        self.preview_var.set("Will add: " + qlist.summary(items))

    def _on_add(self):
        items = parse_bulk_graded_questions(self.text.get("1.0", "end"), current_chapter=self.current_chapter)
        if not items:
            messagebox.showerror("Nothing parsed", "No valid questions were found in that text.", parent=self)
            return
        no_model = [it for it in items if it.get("type") == "written" and not it.get("model_answer")]
        if no_model:
            messagebox.showwarning(
                "Written question without a model answer",
                "{} written question(s) have no \"Model:\" line. They are added, but the grading page will "
                "have nothing to compare against until you edit them and add one.".format(len(no_model)), parent=self)
        self.result = items
        self.destroy()


