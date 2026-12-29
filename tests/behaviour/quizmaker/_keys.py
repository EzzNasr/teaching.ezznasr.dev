"""Real key presses. Keys only reach a window that is on screen and has the keyboard, so the window is shown fully
see-through for the rest of the test (Desk.close removes it)."""
import re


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


def press_control_key(widget, keycode, keysym):
    """Ctrl with the physical key `keycode` while another keyboard language makes it type `keysym`. A made-up event
    cannot carry a letter of a language that is not installed, so the widget's binding is run with the values Windows
    would hand it."""
    script = widget.bind_class(widget.winfo_class(), "<Control-KeyPress>")
    values = {"%k": str(keycode), "%K": keysym, "%W": str(widget)}
    widget.tk.eval("foreach _once 1 {%s}" % re.sub("%.", lambda m: values.get(m.group(0), "0"), script))
    widget.update()


def private_clipboard(app):
    """Give this app a clipboard of its own, so a test never reads or replaces what the user has copied.
    -> a function that returns what is on it."""
    app.tk.eval("""
        set ::test_clipboard ""
        rename ::clipboard ::real_clipboard
        proc ::clipboard {what args} {
            if {$what eq "clear"} { set ::test_clipboard "" }
            if {$what eq "append"} { append ::test_clipboard [lindex $args end] }
            if {$what eq "get"} { return $::test_clipboard }
        }
        auto_load ::tk::GetSelection
        proc ::tk::GetSelection {w {sel PRIMARY}} { return $::test_clipboard }
    """)
    return lambda: app.tk.eval("set ::test_clipboard")
