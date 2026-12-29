#!/usr/bin/env python3
"""
app_main.py — Handasa Lesson Maker for teaching.ezznasr.dev: one hub window. The left sidebar has

  LESSON         Lesson       — open / new / Load for editing, the lesson's details and assignment switch
                 Attachments  — upload files to your Drive, embedded on the lesson page
                 Quiz         — the quiz questions, the quiz-page video, Generate lesson files
                 Assignment   — submission type, description, graded questions and videos
                 Lesson tags  — chapter/term tags for the grade subscriptions
  TOOLS          WhatsApp phone, Settings (site folder, Drive bridge, Claude key, backend, site tools)

The Lesson sub-pages share one selected lesson: what you pick on one is picked on the next one you open.

Run:  python3 app_main.py
Requires only the Python standard library (tkinter, urllib).
"""

import os
import sys
import tkinter as tk
from tkinter import messagebox, filedialog

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from modules import background, common, deploy_runner, preview_server, teacher_mode, test_runner, theme, widgets, window_size
from modules.app_nav import AppNav, PAGES, PAGE_KEYS, LESSON_PAGES  # noqa: F401  (tests read the page lists here)
from modules.app_shell import AppShell
from modules.app_site_tools import AppSiteTools


class App(AppShell, AppNav, AppSiteTools, tk.Tk):
    """The hub window. Start-up, closing, the backend buttons and the settings are here; the rest is in the parents."""

    def __init__(self):
        super().__init__()
        self.title("Handasa · Lesson Maker — teaching.ezznasr.dev")
        theme.apply(self)                       # the site's palette, Segoe UI, flat cards (modules/theme.py)
        self.configure(bg=theme.P["bg"])

        # -- window sizing: fit the screen, and never shrink below a size where controls get pushed out of view.
        window_size.fit_geometry(self, 1180, 820, min_w=900, min_h=560)

        self.config_data = common.load_config()
        saved = self.config_data.get("ui_window_geometry")
        if isinstance(saved, str):
            try:                                   # where you left it last time, if a connected monitor still shows it
                if window_size.geometry_visible(saved, self.winfo_screenwidth(), self.winfo_screenheight(),
                                           window_size._monitor_rects()):
                    self.geometry(saved)
            except (ValueError, tk.TclError):
                pass
        self.protocol("WM_DELETE_WINDOW", self._on_close)

        resolved_path, self._resolved_source = common.resolve_site_root(self.config_data.get("site_root", ""))
        self.site_root_var = tk.StringVar(value=resolved_path or "")
        if resolved_path and self._resolved_source != "config":
            self.config_data["site_root"] = resolved_path
            common.update_config(site_root=resolved_path)

        self._build_shell()

        # Teacher mode (Phase 4): a teacher token limits the subjects every tab offers. Must run BEFORE the tabs
        # are built (they read common.SUBJECTS once). Never raises; an unreachable server just means no filtering.
        # It pings the backend (up to ~8 s offline), so it runs in the background behind a small "checking"
        # panel, and the rest of the window is built when it answers (_finish_startup).
        self._show_startup_panel()

        background.run_in_background(
            self, self._check_token, self._finish_startup,
            lambda e: self._finish_startup((None, "", "Could not check the token: %s" % e)),
            name="Checking the Drive bridge token")

    def _check_token(self, job):
        """Ask the server who the saved token belongs to (at start-up and after the settings change)."""
        return teacher_mode.startup(self.config_data, common.SUBJECTS, common.get_drive_config)

    def _finish_startup(self, result):
        self.teacher_identity, self.teacher_badge, self.teacher_problem = result
        self._startup_panel.destroy()
        self._build_top_bar()
        self._install_busy_indicator()     # before the tabs: the Tags tab starts loading as it is built
        self._build_notebook()
        # Teacher mode (Phase 2.5 step G): a teacher fills in the owner's lessons; nothing that renames, adds,
        # deletes or rewrites a lesson page is offered.
        self.quiz_tab.apply_teacher_lock(teacher_mode.locks_lessons())
        self.assignment_tab.apply_teacher_lock(teacher_mode.locks_lessons())
        if teacher_mode.is_restricted(teacher_mode.current_identity()):
            self.settings_page.claude_card.pack_forget()      # the Claude key is the owner's
        theme.skin(self.content)
        self.quiz_tab.on_dirty_changed = self._show_dirty
        last = self.config_data.get("ui_last_page", "lesson")
        self.show_page(last if last in PAGE_KEYS else "lesson")
        widgets.enable_select_all_shortcut(self)
        self._bind_shortcuts()
        self._toast = None
        self._toast_host = self._show_toast
        if not common.is_valid_site_root(self.site_root_var.get().strip()):
            self.after(300, self._configure_drive)        # first run / moved folder: open Settings

    def _on_close(self):
        job = background.runner_for(self).current
        if job is not None and job.name != "Checking the Drive bridge token" and not messagebox.askyesno(
                "Still working",
                "“{}” is still running. If you close now it stops halfway "
                "(a lesson may be left half-written or a change only half-sent).\n\nClose anyway?".format(job.name),
                icon="warning"):
            return
        quiz = getattr(self, "quiz_tab", None)
        if quiz is not None and getattr(quiz, "dirty", False) and job is None and not messagebox.askyesno(
                "Unsaved changes",
                "The lesson (Lesson / Quiz pages) has changes that were not generated yet.\n\nClose anyway and lose them?",
                icon="warning"):
            return
        try:
            self.config_data["ui_window_geometry"] = self.geometry()
            self.config_data["ui_last_page"] = getattr(self, "_page", "lesson")
            common.update_config(ui_window_geometry=self.config_data["ui_window_geometry"],
                                 ui_last_page=self.config_data["ui_last_page"])
        except Exception:
            pass
        preview_server.stop_preview_server()
        self.destroy()

    def _run_tests(self, mode):
        """Open a terminal window running the master test gate; the app stays usable meanwhile."""
        err = test_runner.launch(self.site_root_var.get().strip(), mode)
        if err:
            messagebox.showerror("Run tests", err)
        else:
            self.status_var.set("Tests running in a separate terminal window...")

    def _deploy_backend(self, mode):
        """Open a terminal running the backend deploy (dry run, or the real deploy after two confirmations)."""
        if mode == "deploy" and not messagebox.askyesno(
                "Deploy backend",
                "This replaces the LIVE backend (Apps Script) with the code in your site folder.\n\n"
                "- Not during a class or an open quiz window.\n"
                "- Run 'Check only' first.\n"
                "- The window will ask you to type DEPLOY.\n\nOpen the deploy window?", icon="warning"):
            return
        err = deploy_runner.launch(self.site_root_var.get().strip(), mode)
        if err:
            messagebox.showerror("Deploy backend", err)
        else:
            self.status_var.set("Backend %s running in a separate terminal window..." % ("check" if mode == "check" else "deploy"))

    def _pick_site_root(self, parent=None):
        path = filedialog.askdirectory(title="Select your teaching-site repo folder", parent=parent or self)
        if path:
            self.site_root_var.set(path)
            self.config_data["site_root"] = path
            common.update_config(site_root=path)
            self.status_var.set("Site: " + path)
            for tab in (self.quiz_tab, self.assignment_tab, self.attachment_tab, self.tags_tab):
                if hasattr(tab, "_refresh_groups"):
                    tab._refresh_groups()
                elif hasattr(tab, "_refresh_lessons"):
                    tab._refresh_lessons()

    def _update_drive_status(self):
        drive_cfg = common.get_drive_config(self.config_data)
        if drive_cfg["web_app_url"]:
            self.drive_status_var.set("Connected")
            self._drive_dot.configure(fg=theme.P["success"])
        else:
            self.drive_status_var.set("Not set up yet")
            self._drive_dot.configure(fg=theme.P["warn"])

    def _configure_drive(self):
        """Show the Settings page (sidebar, Ctrl+, , or a click on the Drive bridge status)."""
        self.show_page("settings")

    def _apply_drive_settings(self, url, token):
        """Save the Drive bridge URL/token (from the Settings window) and re-check who the token belongs to."""
        common.save_drive_config(self.config_data, url, token)   # sets the keys on the start-up copy...
        common.update_config(drive_web_app_url=url.strip(), drive_admin_token=token.strip())   # ...and saves only them
        self._update_drive_status()

        def done(result):
            ident, badge, problem = result
            self.teacher_badge_var.set(badge or problem)
            self.status_var.set("Drive bridge settings saved.")
            if badge:
                messagebox.showinfo("Restart needed", "If you changed the token, restart the app so the subject "
                                    "lists on every tab match it.")

        if background.run_in_background(
                self, self._check_token, done,
                lambda e: self.status_var.set("Drive bridge settings saved; token check failed: %s" % e),
                name="Checking the new token") is None:
            self.status_var.set("Drive bridge settings saved.")


if __name__ == "__main__":
    app = App()
    app.mainloop()
