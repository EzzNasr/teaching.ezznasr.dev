"""Keyboard shortcuts while another keyboard language is on."""
import _qm as qm
from _check import check, run
from _keys import press_control_key, private_clipboard

C, V = 67, 86          # the physical keys, whatever letter the keyboard language puts on them


def arabic_layout():
    """copy and paste still work with an Arabic keyboard"""
    with qm.Desk(tabs=False, bridge=False) as d:
        app = d.start_app()
        app.show_page("lesson")
        clipboard = private_clipboard(app)
        name, about = app.quiz_tab.lesson_name_entry, app.quiz_tab.lesson_desc_entry
        d.fill(app.quiz_tab, lesson_name="درس أول")
        name.selection_range(0, "end")
        press_control_key(name, C, "Arabic_waw")
        check("Ctrl+C on an Arabic keyboard copies the selected words", clipboard() == "درس أول", clipboard())
        press_control_key(about, V, "Arabic_ra")
        check("Ctrl+V on an Arabic keyboard pastes them",
              app.quiz_tab.lesson_desc_var.get() == "درس أول", app.quiz_tab.lesson_desc_var.get())


run([arabic_layout])
