"""
The frame of the hub window: sidebar, header, status bar, the busy bar while a job runs, and the success messages.
"""

import tkinter as tk
from tkinter import ttk

from modules import background, theme, widgets


class AppShell:
    """The frame of the App window."""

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
