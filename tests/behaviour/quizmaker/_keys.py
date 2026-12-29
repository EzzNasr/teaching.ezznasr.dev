"""Real key presses. Keys only reach a window that is on screen and has the keyboard, so the window is shown fully
see-through for the rest of the test (Desk.close removes it)."""


def press_keys(app, widget, sequence, **details):
    """Press `sequence` (e.g. "<Control-z>") with the cursor in `widget`."""
    app.attributes("-alpha", 0.0)
    app.deiconify()
    app.update()
    widget.focus_force()
    app.update()
    if app.focus_get() is not widget:
        raise AssertionError("the window could not get the keyboard")
    widget.event_generate(sequence, **details)
    app.update()
