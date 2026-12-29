#!/usr/bin/env python3npm run deploy:backend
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
from tkinter import ttk, messagebox, filedialog

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from modules import common, drive_bridge, test_runner, teacher_mode, background, theme, deploy_runner
from modules.settings_window import SettingsPage
from modules.quiz_tab import QuizTab
from modules.assignment_tab import AssignmentTab
from modules.attachment_tab import AttachmentTab
from modules.tags_tab import TagsTab
from modules.wa_phone_tab import WaPhoneTab
from modules import preview_server, site_assets, widgets, window_size


class DriveConfigDialog(tk.Toplevel):
    def __init__(self, parent, current_url, current_token):
        super().__init__(parent)
        self.title("Drive bridge settings")
        self.result = None
        window_size.fit_geometry(self, 520, 240, min_w=380, min_h=220)

        pad = {"padx": 12, "pady": 6}
        tk.Label(self, text="Apps Script Web App URL", anchor="w").pack(fill="x", **pad)
        self.url_var = tk.StringVar(value=current_url)
        tk.Entry(self, textvariable=self.url_var).pack(fill="x", padx=12)

        tk.Label(self, text="Admin token (from Code.gs Script Properties)", anchor="w").pack(fill="x", **pad)
        self.token_var = tk.StringVar(value=current_token)
        tk.Entry(self, textvariable=self.token_var, show="*").pack(fill="x", padx=12)

        tk.Label(self, text="See apps_script/Code.gs and apps_script/DEPLOY.md for how to get these.",
                 fg="gray30", font=("TkDefaultFont", 8), justify="left").pack(anchor="w", padx=12, pady=(10, 0))

        btn_row = tk.Frame(self)
        btn_row.pack(fill="x", pady=14, padx=12)
        self.test_btn = tk.Button(btn_row, text="Test connection", command=self._test)
        self.test_btn.pack(side="left")
        save_btn = tk.Button(btn_row, text="Save", command=self._save, font=("TkDefaultFont", 10, "bold"))
        save_btn.pack(side="right", padx=6)
        tk.Button(btn_row, text="Cancel", command=self.destroy).pack(side="right")

        window_size.lock_min_width_to_content(self)
        self.transient(parent)
        self.grab_set()

    def _test(self):
        url, token = self.url_var.get().strip(), self.token_var.get().strip()

        def done(info):
            if not self.winfo_exists():       # the dialog was closed while the test ran
                return
            who = teacher_mode.badge_text(teacher_mode.identity_from_ping(info))
            messagebox.showinfo("Connected", "The Drive bridge responded successfully."
                                + ("\n\n" + who if who else ""), parent=self)

        def failed(e):
            if not self.winfo_exists():
                return
            messagebox.showerror("Connection failed", str(e) or e.__class__.__name__, parent=self)

        background.run_in_background(self, lambda job: drive_bridge.test_connection(url, token), done, failed,
                                     name="Testing the Drive bridge connection", disable=[self.test_btn])

    def _save(self):
        self.result = (self.url_var.get().strip(), self.token_var.get().strip())
        self.destroy()


# The hub's pages: (key, sidebar group, icon, title, subtitle). Ctrl+1 … Ctrl+7 follow this order.
PAGES = (
    ("lesson", "LESSON", "\u270e", "Lesson", "Open a lesson to edit, or start a new one: its name, description, video "
                                          "and assignment page."),
    ("attachments", "LESSON", "\u21ea", "Attachments", "Upload files to your Drive and show them on a lesson page."),
    ("quiz", "LESSON", "\u2611", "Quiz", "The lesson's quiz questions and quiz-page video, then Generate lesson files."),
    ("assignment", "LESSON", "\u270d", "Assignment", "How students submit, the description, graded questions and videos."),
    ("tags", "LESSON", "#", "Lesson tags", "Chapter and term tags on grade 1 and 2 lessons, for the subscriptions."),
    ("whatsapp", "TOOLS", "\u260e", "WhatsApp phone", "The sender phone: its numbers, linking, backups in Drive, and "
                                                   "moving to another phone."),
    ("settings", "TOOLS", "\u2699", "Settings", "Set once, rarely changed: site folder, Drive bridge, Claude key, backend "
                                            "and site tools. Changes apply right away."),
)
PAGE_KEYS = [p[0] for p in PAGES]
LESSON_PAGES = ("lesson", "attachments", "quiz", "assignment", "tags")


class App(tk.Tk):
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

        def check_token(job):
            return teacher_mode.startup(self.config_data, common.SUBJECTS, common.get_drive_config)

        background.run_in_background(
            self, check_token, self._finish_startup,
            lambda e: self._finish_startup((None, "", "Could not check the token: %s" % e)),
            name="Checking the Drive bridge token")

    # -- the frame of the window: sidebar | header / pages / status bar ------------------------------------

    def _build_shell(self):
        P = theme.P
        self.sidebar = tk.Frame(self, bg=P["nav"], width=260)
        self.sidebar._themed = True
        self.sidebar.pack(side="left", fill="y")
        self.sidebar.pack_propagate(False)
        brand = tk.Frame(self.sidebar, bg=P["nav"])
        brand.pack(fill="x", padx=20, pady=(22, 18))
        tk.Label(brand, text="Handasa · هندسة", bg=P["nav"], fg="#ffffff", font=theme.FONTS["brand"],
                 anchor="w").pack(fill="x")
        tk.Label(brand, text="Lesson Maker · teaching.ezznasr.dev", bg=P["nav"], fg=P["nav_dim"], font=theme.FONTS["small"],
                 anchor="w").pack(fill="x")
        self.nav_frame = tk.Frame(self.sidebar, bg=P["nav"])
        self.nav_frame.pack(fill="x")
        self.tools_frame = tk.Frame(self.sidebar, bg=P["nav"])
        self.tools_frame.pack(side="bottom", fill="x", pady=(0, 16))

        main = tk.Frame(self, bg=P["bg"])
        main._themed = True
        main.pack(side="left", fill="both", expand=True)

        header = tk.Frame(main, bg=P["panel"])
        header._themed = True
        header.pack(side="top", fill="x")
        tk.Frame(main, bg=P["line"], height=1).pack(side="top", fill="x")
        actions = tk.Frame(header, bg=P["panel"])
        actions.pack(side="right", padx=24)
        # the current page's main action (Generate / Update), so it is never a long scroll away
        self.page_action_btn = tk.Button(actions, text="", command=self._page_action)
        theme.style_button(self.page_action_btn, "primary")
        self.page_action_tip = theme.Tooltip(self.page_action_btn, lambda: self._page_action_tip)
        self._page_action_tip = ""
        self.dirty_var = tk.StringVar(value="")
        self.dirty_lbl = tk.Label(actions, textvariable=self.dirty_var, bg=P["panel"], fg=P["warn"],
                                  font=theme.FONTS["bold"])
        self.dirty_lbl.pack(side="left", padx=(0, 12))
        titles = tk.Frame(header, bg=P["panel"])
        titles.pack(side="left", fill="x", expand=True, padx=28, pady=(16, 14))
        self.page_title_var = tk.StringVar(value="Lesson Maker")
        self.page_sub_var = tk.StringVar(value="")
        tk.Label(titles, textvariable=self.page_title_var, bg=P["panel"], fg=P["ink"], font=theme.FONTS["title"],
                 anchor="w").pack(fill="x")
        tk.Label(titles, textvariable=self.page_sub_var, bg=P["panel"], fg=P["ink_dim"],
                 font=theme.FONTS["subtitle"], anchor="w", justify="left", wraplength=520).pack(fill="x")

        status_row = tk.Frame(main, bg=P["panel"])
        status_row._themed = True
        status_row.pack(side="bottom", fill="x")
        tk.Frame(main, bg=P["line"], height=1).pack(side="bottom", fill="x")
        self.status_var = tk.StringVar(value="Ready.")
        tk.Label(status_row, textvariable=self.status_var, anchor="w", bg=P["panel"], fg=P["ink_dim"],
                 font=theme.FONTS["small"], justify="left", wraplength=700).pack(
            side="left", fill="x", expand=True, padx=(24, 8), pady=8)
        # shown only while a background job runs (see _on_job_start)
        self.cancel_btn = tk.Button(status_row, text="Cancel", command=self._cancel_job)
        theme.style_button(self.cancel_btn, "secondary")
        self.cancel_btn.configure(pady=3)
        self.busy_bar = ttk.Progressbar(status_row, mode="indeterminate", length=160,
                                        style="Accent.Horizontal.TProgressbar")

        scroll = widgets.ScrollableFrame(main, bg=P["bg"])
        scroll.canvas.configure(bg=P["bg"])
        scroll.pack(fill="both", expand=True)
        self._scroll = scroll
        self.content = scroll.inner
        self.content.configure(bg=P["bg"])

        source, path = self._resolved_source, self.site_root_var.get()
        if source == "config":
            self.status_var.set("Site: " + path)
        elif source == "relative":
            self.status_var.set("Site found automatically near this app: " + path)
        elif source == "absolute-fallback":
            self.status_var.set("Site found at fallback location: " + path)
        else:
            self.status_var.set("Site folder not found automatically — open Settings (Ctrl+,) to "
                                "choose it (needs assets/ and CNAME inside).")

    def _show_startup_panel(self):
        P = theme.P
        self._startup_panel = tk.Frame(self.content, bg=P["panel"], highlightthickness=1,
                                       highlightbackground=P["line"])
        self._startup_panel._themed = True
        self._startup_panel.pack(padx=60, pady=80, ipadx=40, ipady=30)
        tk.Label(self._startup_panel, text="Starting…", bg=P["panel"], fg=P["ink"],
                 font=theme.FONTS["card"]).pack(pady=(0, 4))
        tk.Label(self._startup_panel, text="Checking your Drive bridge token", bg=P["panel"], fg=P["ink_dim"],
                 font=theme.FONTS["body"]).pack(pady=(0, 14))
        bar = ttk.Progressbar(self._startup_panel, mode="indeterminate", length=320,
                              style="Accent.Horizontal.TProgressbar")
        bar.pack()
        bar.start(12)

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

    # -- busy state: one shared progress bar for every background job (modules/background.py) -------------

    def _install_busy_indicator(self):
        runner = background.runner_for(self)
        runner.set_indicator(self._on_job_start, self._on_job_end)
        runner.on_rejected = self._on_job_rejected

    def _on_job_start(self, job):
        self.status_var.set(job.name + "…")
        if job.cancellable:
            self.cancel_btn.pack(side="right", padx=(0, 20), pady=6)
        self.busy_bar.pack(side="right", padx=(0, 12))
        self.busy_bar.start(12)
        self.configure(cursor="watch")

    def _on_job_end(self, job):
        self.busy_bar.stop()
        self.busy_bar.pack_forget()
        self.cancel_btn.pack_forget()
        self.configure(cursor="")

    def _on_job_rejected(self, busy_name, _new_name):
        self.bell()
        self.status_var.set("Still working on “{}” — please wait for it to finish.".format(busy_name))

    def _cancel_job(self):
        runner = background.runner_for(self)
        job = runner.current
        if job is not None and runner.cancel():
            self.status_var.set("Cancelled: {}.".format(job.name))

    # -- sidebar: site tools + Drive bridge connection ----------------------------------------------------

    def _sidebar_button(self, parent, text, command, tip=None):
        P = theme.P
        b = tk.Button(parent, text=text, command=command, anchor="w", bg=P["nav"], fg=P["nav_ink"],
                      activebackground=P["nav_hover"], activeforeground="#ffffff", relief="flat", bd=0,
                      highlightthickness=0, padx=20, pady=6, cursor="hand2", font=theme.FONTS["body"],
                      disabledforeground=P["nav_dim"])
        b.bind("<Enter>", lambda _e: b.configure(bg=P["nav_hover"]) if str(b.cget("state")) != "disabled" else None)
        b.bind("<Leave>", lambda _e: b.configure(bg=P["nav"]))
        b._themed = True
        if tip:
            theme.Tooltip(b, tip)
        return b

    def _build_top_bar(self):
        """Sidebar footer: the Drive bridge status (a click opens the Settings page). The site folder, the bridge's
        URL and token, the Claude key and the site tools live on the Settings page (modules/settings_window.py)."""
        P = theme.P
        self.sync_btn = self.resync_btn = None        # set by the Settings page when it is built
        tools = self.tools_frame
        conn = tk.Frame(tools, bg=P["nav_hover"], cursor="hand2")
        conn.pack(fill="x", padx=14, pady=(14, 8))
        tk.Label(conn, text="DRIVE BRIDGE", bg=P["nav_hover"], fg=P["nav_dim"], font=theme.FONTS["caps"],
                 anchor="w").pack(fill="x", padx=12, pady=(10, 0))
        row = tk.Frame(conn, bg=P["nav_hover"])
        row.pack(fill="x", padx=12, pady=(2, 2))
        self._drive_dot = tk.Label(row, text="\u25cf", bg=P["nav_hover"], font=theme.FONTS["body"])
        self._drive_dot.pack(side="left")
        self.drive_status_var = tk.StringVar()
        status_lbl = tk.Label(row, textvariable=self.drive_status_var, bg=P["nav_hover"], fg="#ffffff",
                              font=theme.FONTS["bold"], anchor="w")
        status_lbl.pack(side="left", padx=(6, 0))
        self.teacher_badge_var = tk.StringVar(value=self.teacher_badge or self.teacher_problem)
        tk.Label(conn, textvariable=self.teacher_badge_var, bg=P["nav_hover"], fg=P["nav_ink"],
                 font=theme.FONTS["small"], anchor="w", justify="left", wraplength=200).pack(fill="x", padx=12,
                                                                                             pady=(0, 10))
        for w in (conn, row, status_lbl, self._drive_dot):
            w.bind("<Button-1>", lambda _e: self._configure_drive())
        theme.Tooltip(conn, "Open Settings to change the Drive bridge, the site folder, or run the site tools")
        self._update_drive_status()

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

        def recheck(job):
            return teacher_mode.startup(self.config_data, common.SUBJECTS, common.get_drive_config)

        def done(result):
            ident, badge, problem = result
            self.teacher_badge_var.set(badge or problem)
            self.status_var.set("Drive bridge settings saved.")
            if badge:
                messagebox.showinfo("Restart needed", "If you changed the token, restart the app so the subject "
                                    "lists on every tab match it.")

        if background.run_in_background(
                self, recheck, done,
                lambda e: self.status_var.set("Drive bridge settings saved; token check failed: %s" % e),
                name="Checking the new token") is None:
            self.status_var.set("Drive bridge settings saved.")

    # -- toasts: success messages that don't need a click (theme.notify) -----------------------------------

    def _show_toast(self, title, message, kind="success"):
        P = theme.P
        if self._toast is not None:
            self._toast.destroy()
        self.last_toast = (title, message)
        t = tk.Frame(self, bg=P["ink"], cursor="hand2")
        t._themed = True
        tk.Frame(t, bg=P["success"] if kind == "success" else P["accent"], width=5).pack(side="left", fill="y")
        box = tk.Frame(t, bg=P["ink"])
        box.pack(side="left", fill="both", padx=(12, 16), pady=10)
        tk.Label(box, text=("\u2713  " if kind == "success" else "") + title, bg=P["ink"], fg="#ffffff",
                 font=theme.FONTS["bold"], anchor="w").pack(fill="x")
        if message:
            tk.Label(box, text=message, bg=P["ink"], fg=P["nav_ink"], font=theme.FONTS["small"], anchor="w",
                     justify="left", wraplength=380).pack(fill="x", pady=(2, 0))
        tk.Label(box, text="click to close", bg=P["ink"], fg=P["nav_dim"], font=theme.FONTS["caps"],
                 anchor="e").pack(fill="x", pady=(4, 0))
        t.place(relx=1.0, rely=1.0, x=-24, y=-52, anchor="se")
        t.lift()
        self._toast = t

        def close(_e=None, me=t):
            if self._toast is me:
                self._toast = None
            if me.winfo_exists():
                me.destroy()
        for w in [t, box] + list(box.winfo_children()):
            w.bind("<Button-1>", close)
        self.after(8000 if len(message) < 160 else 14000, close)

    # -- keyboard shortcuts, page action, unsaved marker --------------------------------------------------------

    def _bind_shortcuts(self):
        for i in range(len(PAGES)):
            self.bind_all("<Control-Key-%d>" % (i + 1), lambda _e, i=i: self.show_section(i))
        self.bind_all("<Control-comma>", lambda _e: self._configure_drive())
        self.bind_all("<Control-g>", lambda _e: self._page_action())
        self.bind_all("<F5>", lambda _e: self._on_tab_changed())

    def _page_action(self):
        if teacher_mode.locks_lessons():
            return          # Generate / Update assignment page write lesson pages: the owner's job
        if self._page in ("lesson", "quiz"):
            self.quiz_tab._generate()
        elif self._page == "assignment":
            self.assignment_tab._update()

    def _sync_assets(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site root folder first.")
            return
        drive_cfg = common.get_drive_config(self.config_data)
        if not drive_cfg["web_app_url"]:
            if not messagebox.askyesno("Drive bridge not configured",
                                        "No Web App URL set — synced assets will have URL/File submission "
                                        "and attachment embeds disabled until you configure it.\n\nSync anyway?"):
                return
        # Sync overwrites assets/ from assets_templates/. If a live file was
        # edited directly (not in its template) that edit would be lost, so
        # say which files will really change and let the user stop first.
        # Both the comparison and the writing run in the background.
        web_app_url = drive_cfg["web_app_url"]
        background.run_in_background(
            self, lambda job: site_assets.preview_site_assets_changes(site_root, web_app_url),
            lambda changes: self._sync_assets_confirm(site_root, web_app_url, changes),
            lambda e: self._job_failed("Sync site assets", e),
            name="Comparing site assets", disable=[self.sync_btn, self.resync_btn])

    def _sync_assets_confirm(self, site_root, web_app_url, changes):
        replaced = [c for c in changes if c[1] == "changed"]
        if replaced:
            listing = "\n".join("  {}   (+{} / -{} lines)".format(n, a, r) for n, _s, a, r in replaced)
            if not messagebox.askyesno(
                    "Replace live files?",
                    "These files in assets/ differ from the versions in assets_templates/ and will be "
                    "REPLACED by the template versions:\n\n" + listing + "\n\n"
                    "If you edited any of them directly in assets/ instead of in assets_templates/, "
                    "that edit will be lost. (Run  python check_asset_drift.py  to see the differences.)\n\n"
                    "Continue?"):
                self.status_var.set("Sync cancelled.")
                return

        def synced(written):
            self.status_var.set("Synced: " + ", ".join(os.path.basename(p) for p in written))
            theme.notify(self, "Synced", "Updated:\n" + "\n".join(written))

        background.run_in_background(
            self, lambda job: site_assets.sync_site_assets(site_root, web_app_url), synced,
            lambda e: self._job_failed("Sync site assets", e),
            name="Syncing site assets", disable=[self.sync_btn, self.resync_btn])

    def _job_failed(self, title, e):
        text = str(e) or e.__class__.__name__
        self.status_var.set("{} failed: {}".format(title, text.splitlines()[0]))
        messagebox.showerror(title, "{} failed:\n\n{}".format(title, text))

    def _resync_lesson_stylesheets(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site root folder first.")
            return

        def resynced(touched):
            self.status_var.set("Resynced base.css/forms.css into {} lesson folder(s).".format(len(touched)))
            theme.notify(self, "Resynced", "Updated base.css + forms.css in {} lesson folder(s).".format(len(touched)))

        background.run_in_background(
            self, lambda job: site_assets.sync_all_lesson_stylesheets(site_root), resynced,
            lambda e: self._job_failed("Resync lesson stylesheets", e),
            name="Resyncing lesson stylesheets", disable=[self.sync_btn, self.resync_btn])

    # -- the hub: sidebar entries and the page area ------------------------------------------------------------

    def _build_notebook(self):
        """Build every page (all at once, as before: each keeps its state while hidden) and the sidebar entries."""
        P = theme.P
        area = self.page_area = ttk.Frame(self.content)
        area.pack(fill="both", expand=True, padx=28, pady=(20, 28))

        self.quiz_tab = QuizTab(area, self.site_root_var, self.status_var,
                                on_lessons_changed=self._refresh_all_lessons)
        self.assignment_tab = AssignmentTab(area, self.site_root_var, self.status_var)
        self.attachment_tab = AttachmentTab(area, self.site_root_var, self.status_var)
        self.tags_tab = TagsTab(area, self.site_root_var, self.status_var)
        self.wa_phone_tab = WaPhoneTab(area, self.site_root_var, self.status_var)
        self.settings_page = SettingsPage(area, self)
        self._page_widgets = {"lesson": self.quiz_tab, "attachments": self.attachment_tab, "quiz": self.quiz_tab,
                              "assignment": self.assignment_tab, "tags": self.tags_tab,
                              "whatsapp": self.wa_phone_tab, "settings": self.settings_page}
        for tab in (self.quiz_tab, self.assignment_tab):          # undo/redo only on the page that shows
            tab.is_shown = lambda t=tab: self._page_widgets.get(self._page) is t
        self._page = None
        self._shown_widget = None

        # The sidebar: a caption per group, then its entries (the Lesson ones indented as its sub-pages).
        self._nav_items = {}
        group = None
        for key, grp, icon, label, _sub in PAGES:
            if grp != group:
                group = grp
                tk.Label(self.nav_frame, text=grp, bg=P["nav"], fg=P["nav_dim"], font=theme.FONTS["caps"],
                         anchor="w").pack(fill="x", padx=22, pady=(14 if key != PAGES[0][0] else 4, 4))
            row = tk.Frame(self.nav_frame, bg=P["nav"])
            row.pack(fill="x", pady=1)
            bar = tk.Frame(row, bg=P["nav"], width=4)
            bar.pack(side="left", fill="y")
            btn = tk.Button(row, text="{}    {}".format(icon, label), anchor="w", bg=P["nav"], fg=P["nav_ink"],
                            activebackground=P["nav_hover"], activeforeground="#ffffff", relief="flat", bd=0,
                            highlightthickness=0, padx=18 if grp != "LESSON" else 26, pady=8, cursor="hand2",
                            font=theme.FONTS["nav"], command=lambda k=key: self.show_page(k))
            btn.pack(side="left", fill="x", expand=True)
            btn.bind("<Enter>", lambda _e, k=key: self._nav_hover(k, True))
            btn.bind("<Leave>", lambda _e, k=key: self._nav_hover(k, False))
            n = PAGE_KEYS.index(key) + 1
            theme.Tooltip(btn, "{} (Ctrl+{})".format(label, n) if key != "settings" else "Settings (Ctrl+,)")
            self._nav_items[key] = (bar, btn)

    def show_section(self, index):
        """Ctrl+1 … Ctrl+7: the page at this place in the sidebar."""
        if 0 <= index < len(PAGES):
            self.show_page(PAGE_KEYS[index])

    def show_page(self, key):
        """Switch the page (sidebar click): carry the selected lesson over, show the page, light up its sidebar
        entry, set the header."""
        if key not in PAGE_KEYS:
            return
        old = self._shown_widget
        pick = self._lesson_pick(old) if old is not None else None
        widget = self._page_widgets[key]
        if widget is not old:
            if old is not None:
                old.pack_forget()
            widget.pack(fill="both", expand=True)
            self._shown_widget = widget
        self._page = key
        if widget is self.quiz_tab:
            self.quiz_tab.show_part("quiz" if key == "quiz" else "lesson")
        if widget is not old:
            self._on_tab_changed()                          # rescan the site for lessons
            if pick:
                self._apply_lesson_pick(widget, pick)
        if widget is self.settings_page:
            self.settings_page.refresh()

        P = theme.P
        for k, (bar, btn) in self._nav_items.items():
            on = k == key
            bar.configure(bg=P["accent"] if on else P["nav"])
            btn.configure(bg=P["nav_active"] if on else P["nav"], fg="#ffffff" if on else P["nav_ink"],
                          font=(theme.FONTS["nav"][0], theme.FONTS["nav"][1], "bold") if on else theme.FONTS["nav"])
        action = {"lesson": ("Generate lesson files", "Write this lesson's files and send its quiz (Ctrl+G)"),
                  "quiz": ("Generate lesson files", "Write this lesson's files and send its quiz (Ctrl+G)"),
                  "assignment": ("Update assignment page", "Write assignment.html for the selected lesson (Ctrl+G)")
                  }.get(key)
        if teacher_mode.locks_lessons():
            action = None
        if action:
            self.page_action_btn.configure(text=action[0])
            self._page_action_tip = action[1]
            self.page_action_btn.pack(side="left")
        else:
            self.page_action_btn.pack_forget()
        lesson_page = key in ("lesson", "quiz")
        self.dirty_var.set("\u25cf  Unsaved changes" if lesson_page and getattr(self.quiz_tab, "dirty", False) else "")
        _k, grp, _i, title, sub = PAGES[PAGE_KEYS.index(key)]
        self.page_title_var.set(("Lesson  \u203a  " + title) if grp == "LESSON" and key != "lesson" else title)
        self.page_sub_var.set(sub)
        self._scroll.canvas.yview_moveto(0)

    def _show_dirty(self, dirty):
        self.dirty_var.set("\u25cf  Unsaved changes" if dirty and self._page in ("lesson", "quiz") else "")

    def _nav_hover(self, key, inside):
        if key == self._page:
            return
        bar, btn = self._nav_items[key]
        btn.configure(bg=theme.P["nav_hover"] if inside else theme.P["nav"])

    # -- one selected lesson across the Lesson pages -------------------------------------------------------------

    def _lesson_vars(self, tab):
        """(subject, group, lesson) StringVars of a tab's lesson picker, or None (pages with no picker)."""
        if tab is self.quiz_tab:
            return tab.subject_var, tab.group_var, tab.delete_lesson_var
        if tab in (self.assignment_tab, self.attachment_tab):
            return tab.subject_var, tab.group_var, tab.lesson_var
        return None

    def _lesson_pick(self, tab):
        v = self._lesson_vars(tab)
        return tuple(x.get() for x in v) if v else None

    def _apply_lesson_pick(self, tab, pick):
        """Select the same subject / group / lesson on `tab`, when it has them. The Lesson/Quiz form is never moved
        while it holds a loaded lesson or unsaved changes (Generate writes to the subject picked there)."""
        v = self._lesson_vars(tab)
        subject, group, lesson = pick
        if not v or not lesson or self._lesson_pick(tab) == pick:
            return
        if tab is self.quiz_tab and (tab.dirty or tab._editing):
            return
        subject_var, group_var, lesson_var = v
        if subject != subject_var.get():
            if subject not in [label for _s, label in common.SUBJECTS]:
                return
            subject_var.set(subject)
            tab._refresh_groups()
        if group != group_var.get():
            if group not in tab.group_combo["values"]:
                return
            group_var.set(group)
            tab._refresh_lessons()
        combo = tab.delete_lesson_combo if tab is self.quiz_tab else tab.lesson_combo
        if lesson in combo["values"] and lesson != lesson_var.get():
            lesson_var.set(lesson)
            if tab is self.attachment_tab:
                tab._refresh_attachment_list()

    def _on_tab_changed(self, event=None):
        tab = getattr(self, "_shown_widget", None)
        if tab is not None and hasattr(tab, "_refresh_lessons"):
            tab._refresh_lessons()

    def _refresh_all_lessons(self):
        """Called by the Quiz Maker tab right after generating or deleting
        a lesson, so the other tabs' lesson pickers update immediately —
        not just the next time you switch into them."""
        for tab in (self.quiz_tab, self.assignment_tab, self.attachment_tab):
            if hasattr(tab, "_refresh_lessons"):
                tab._refresh_lessons()


if __name__ == "__main__":
    app = App()
    app.mainloop()
