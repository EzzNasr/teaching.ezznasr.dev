"""Key presses that need no visible window and no keyboard focus, so the tests also pass on a locked screen or while
somebody types. Each runs what the app has bound to the key, in Tk's own order."""
import re
import tkinter
from unittest import mock


def press_keys(widget, sequence):
    """Press `sequence` (e.g. "<Control-z>") with the cursor in `widget`."""
    for tag in widget.bindtags():
        script = widget.tk.call("bind", tag, sequence)
        if not script:
            continue
        values = {"%W": str(widget)}
        action = re.sub("%.", lambda m: values.get(m.group(0), "0"), str(script))
        with mock.patch.object(tkinter.Misc, "focus_get", lambda _any: widget):     # where the app finds the cursor
            ended = widget.tk.eval("catch {%s}" % action)
        if ended == "1":
            raise AssertionError("the key's action failed: " + widget.tk.eval("set ::errorInfo"))
        if ended == "3":        # "break": the widgets around it do not get the key
            break
    widget.update()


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
