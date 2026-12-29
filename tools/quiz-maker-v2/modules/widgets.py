"""
Widgets every window shares: clipboard shortcuts that work on any keyboard layout, and a frame that scrolls.
"""

import tkinter as tk
from tkinter import ttk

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
