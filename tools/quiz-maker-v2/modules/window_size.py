"""
Window and dialog sizes: fit the screen, remember a position only while a monitor still shows it, never clip content.
"""

import re
import sys
import tkinter as tk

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
