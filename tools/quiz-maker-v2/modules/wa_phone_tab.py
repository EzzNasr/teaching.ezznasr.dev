#!/usr/bin/env python3
"""wa_phone_tab.py - Tab 5: WhatsApp phone (docs/whatsapp/phone-manager-plan.md). Owner only.

Sets up and runs the WhatsApp sender phone from the PC: its numbers and their settings, linking a number, status, backups
(Google Drive, through the backend) and moving to another phone (Prepare migration, then Migrate). The work is in
modules/wa_phone.py; this file is the window. Every phone or network step runs in a worker thread; its lines come back
through a queue, so the window never freezes.
"""
import os
import queue
import threading
import time
import tkinter as tk
from tkinter import ttk, messagebox, simpledialog

from modules import common, teacher_mode, wa_phone as W

COLS = (("name", "Name", 90), ("phone", "WhatsApp number", 120), ("teacher", "Teacher (account phone)", 150),
        ("mode", "Mode", 70), ("cap", "Daily cap", 70), ("hours", "Hours", 60), ("chats", "Inbox chats", 160), ("state", "State", 110))


class WaPhoneTab(ttk.Frame):
    def __init__(self, parent, site_root_var, status_var):
        super().__init__(parent)
        self.status_var = status_var
        self._q = queue.Queue()
        self._busy = False
        self._state = {}          # number -> "linked" / "not linked" / "connected"
        cfg = common.load_config()
        self.w = W.phone_settings(cfg)
        common.enable_clipboard_shortcuts(self)
        self._build()
        self._fill()
        self.after(150, self._drain)

    # -- UI -----------------------------------------------------------------------------------------------------

    def _build(self):
        pad = {"padx": 10, "pady": 5}
        ph = tk.LabelFrame(self, text="The phone (the setup line printed the user; the address is in its Wi-Fi details)")
        ph.pack(fill="x", **pad)
        row = tk.Frame(ph)
        row.pack(fill="x", padx=8, pady=6)
        self.host_var = tk.StringVar(value=self.w["host"])
        self.port_var = tk.StringVar(value=str(self.w["port"]))
        self.user_var = tk.StringVar(value=self.w["user"])
        self.dev_var = tk.StringVar(value=self.w["device_name"])
        for label, var, width in (("Address", self.host_var, 16), ("Port", self.port_var, 6), ("User", self.user_var, 12),
                                  ("Phone name", self.dev_var, 10)):
            tk.Label(row, text=label + ":").pack(side="left")
            tk.Entry(row, textvariable=var, width=width).pack(side="left", padx=(3, 12))
        btns = tk.Frame(ph)
        btns.pack(fill="x", padx=8, pady=(0, 6))
        self._btn(btns, "1. Let this PC in", self._let_in)
        self._btn(btns, "2. Test connection", lambda: self._job("Test connection", self._do_test))
        self._btn(btns, "Status", lambda: self._job("Status", self._do_status))

        nb = tk.LabelFrame(self, text="Numbers on this phone")
        nb.pack(fill="both", expand=True, **pad)
        inner = tk.Frame(nb)
        inner.pack(fill="both", expand=True, padx=8, pady=4)
        self.tree = ttk.Treeview(inner, columns=[c[0] for c in COLS], show="headings", height=5, selectmode="browse")
        for key, text, width in COLS:
            self.tree.heading(key, text=text)
            self.tree.column(key, width=width, anchor="w")
        self.tree.pack(fill="both", expand=True)
        self.tree.bind("<<TreeviewSelect>>", self._on_select)
        ed = tk.Frame(nb)
        ed.pack(fill="x", padx=8, pady=4)
        self.vars = {}
        for key, text, width in COLS[:-1]:
            tk.Label(ed, text=text.split(" (")[0] + ":").pack(side="left")
            v = tk.StringVar()
            self.vars[key] = v
            if key == "mode":
                ttk.Combobox(ed, textvariable=v, values=W.MODES, width=8, state="readonly").pack(side="left", padx=(2, 8))
            else:
                tk.Entry(ed, textvariable=v, width=max(6, width // 9)).pack(side="left", padx=(2, 8))
        acts = tk.Frame(nb)
        acts.pack(fill="x", padx=8, pady=(2, 6))
        self._btn(acts, "Add / update", self._upsert)
        self._btn(acts, "Remove", self._remove)
        self._btn(acts, "3. Save to phone", lambda: self._job("Save to phone", self._do_save), bold=True)
        self._btn(acts, "4. Link selected number", self._link)
        self.code_var = tk.StringVar(value="")
        tk.Label(acts, textvariable=self.code_var, font=("TkDefaultFont", 16, "bold"), fg="#0a7d32").pack(side="left", padx=14)

        bk = tk.LabelFrame(self, text="Backups (Google Drive, nightly at 03:10 by the phone) and moving to another phone")
        bk.pack(fill="x", **pad)
        b2 = tk.Frame(bk)
        b2.pack(fill="x", padx=8, pady=6)
        self._btn(b2, "Back up now", lambda: self._job("Back up now", self._do_backup_now))
        self._btn(b2, "Refresh list", lambda: self._job("Backups", self._do_list_backups))
        self._btn(b2, "Prepare migration", self._prepare)
        self._btn(b2, "Cancel prepare (resume)", lambda: self._job("Resume", self._do_resume))
        self._btn(b2, "Migrate to another phone...", self._migrate, bold=True)
        self.bk_tree = ttk.Treeview(bk, columns=("kind", "at", "size", "device"), show="headings", height=4)
        for key, text, width in (("kind", "Kind", 90), ("at", "Made at", 150), ("size", "Size", 80), ("device", "Phone", 100)):
            self.bk_tree.heading(key, text=text)
            self.bk_tree.column(key, width=width, anchor="w")
        self.bk_tree.pack(fill="x", padx=8, pady=(0, 6))

        ck = tk.LabelFrame(self, text="Claude inbox task key (lets the backend wake the WhatsApp inbox task when messages arrive)")
        ck.pack(fill="x", **pad)
        c2 = tk.Frame(ck)
        c2.pack(fill="x", padx=8, pady=6)
        tk.Label(c2, text="Key from claude.ai (task > edit > Add trigger > API > Generate token):").pack(side="left")
        self.ck_var = tk.StringVar()
        tk.Entry(c2, textvariable=self.ck_var, width=34, show="\u2022").pack(side="left", padx=(4, 8))
        self._btn(c2, "Save key", self._ck_save, bold=True)
        self._btn(c2, "Check", lambda: self._job("Claude key", self._do_ck_status))
        self._btn(c2, "Remove key", self._ck_clear)
        self.ck_state = tk.StringVar(value="")
        tk.Label(ck, textvariable=self.ck_state, anchor="w").pack(fill="x", padx=8, pady=(0, 6))

        lg = tk.LabelFrame(self, text="What the phone says")
        lg.pack(fill="both", expand=True, **pad)
        self.log = tk.Text(lg, height=10, wrap="word", font=("Consolas", 9))
        sb = tk.Scrollbar(lg, command=self.log.yview)
        self.log.config(yscrollcommand=sb.set, state="disabled")
        sb.pack(side="right", fill="y")
        self.log.pack(fill="both", expand=True, padx=(8, 0), pady=6)

    def _btn(self, parent, text, cmd, bold=False):
        b = tk.Button(parent, text=text, command=cmd, font=("TkDefaultFont", 9, "bold") if bold else None)
        b.pack(side="left", padx=(0, 6))
        return b

    def _fill(self):
        self.tree.delete(*self.tree.get_children())
        for s in self.w["sessions"]:
            self.tree.insert("", "end", iid=s["name"], values=[s.get(k, "") for k, _t, _w in COLS[:-1]] + [self._state.get(s["name"], "")])

    def _on_select(self, _e=None):
        sel = self.tree.selection()
        s = next((x for x in self.w["sessions"] if sel and x["name"] == sel[0]), None)
        if s:
            for k, v in self.vars.items():
                v.set(str(s.get(k, "")))

    def _upsert(self):
        s = {k: v.get().strip() for k, v in self.vars.items()}
        s["name"] = s["name"].lower()
        s["mode"] = s["mode"] or "send"
        bad = W.check_sessions([s])
        if bad:
            return messagebox.showerror("WhatsApp phone", "\n".join(bad))
        s["cap"] = int(s["cap"])
        others = [x for x in self.w["sessions"] if x["name"] != s["name"]]
        idx = next((i for i, x in enumerate(self.w["sessions"]) if x["name"] == s["name"]), len(others))
        others.insert(idx, s)
        self.w["sessions"] = others
        self._save_local()
        self._fill()

    def _remove(self):
        sel = self.tree.selection()
        if sel and messagebox.askyesno("WhatsApp phone", "Remove %s from this list? (Save to phone applies it; its login "
                                       "stays on the phone until you remove the folder.)" % sel[0]):
            self.w["sessions"] = [x for x in self.w["sessions"] if x["name"] != sel[0]]
            self._save_local()
            self._fill()

    # -- state ----------------------------------------------------------------------------------------------------

    def _phone(self):
        self.w.update(host=self.host_var.get().strip(), user=self.user_var.get().strip(),
                      port=int(self.port_var.get().strip() or 8022), device_name=self.dev_var.get().strip() or "phone")
        return dict(self.w)

    def _save_local(self):
        cfg = common.load_config()
        self._phone()
        cfg["wa_phone"] = self.w
        common.save_config(cfg)

    def _drive(self):
        return common.get_drive_config(common.load_config())

    def _owner_only(self):
        if teacher_mode.is_restricted(teacher_mode.current_identity()):
            messagebox.showerror("WhatsApp phone", "Only the owner can manage the WhatsApp phone.")
            return False
        return True

    # -- the worker -----------------------------------------------------------------------------------------------

    def _say(self, text):
        self._q.put(("line", text))

    def _job(self, name, fn, *args):
        if not self._owner_only():
            return
        if self._busy:
            return messagebox.showinfo("WhatsApp phone", "Still busy with the last step; wait for it to finish.")
        try:
            self._save_local()
        except ValueError:
            return messagebox.showerror("WhatsApp phone", "Port must be a number (usually 8022).")
        self._busy = True
        self.status_var.set("WhatsApp phone: %s..." % name)
        self._say("\n== %s ==" % name)

        def work():
            try:
                fn(*args)
                self._q.put(("done", name, None))
            except W.PhoneError as e:
                self._q.put(("done", name, str(e)))
            except Exception as e:   # noqa: BLE001 - shown to the owner, not swallowed
                self._q.put(("done", name, "%s: %s" % (e.__class__.__name__, e)))
        threading.Thread(target=work, daemon=True).start()

    def _drain(self):
        try:
            while True:
                m = self._q.get_nowait()
                if m[0] == "line":
                    self._append(m[1])
                    hit = W.PAIR_CODE_RE.search(m[1])
                    if hit:
                        self.code_var.set("%s: %s" % (hit.group(1), hit.group(3)))
                elif m[0] == "ui":
                    m[1]()
                elif m[0] == "done":
                    self._busy = False
                    self.status_var.set("WhatsApp phone: %s %s" % (m[1], "failed" if m[2] else "done"))
                    if m[2]:
                        self._append("STOPPED: " + m[2])
                        messagebox.showerror("WhatsApp phone: " + m[1], m[2])
        except queue.Empty:
            pass
        self.after(150, self._drain)

    def _append(self, text):
        self.log.config(state="normal")
        self.log.insert("end", text + "\n")
        self.log.see("end")
        self.log.config(state="disabled")

    def _ui(self, fn):
        self._q.put(("ui", fn))

    def _run(self, phone, script, timeout=180, quiet=False, **kw):
        code, out = W.run(phone, script, timeout=timeout, on_line=None if quiet else self._say, **kw)
        if "NO_CODE" in out:
            raise W.PhoneError("The code is not on the phone yet: run the setup line in Termux first.")
        return code, out

    # -- buttons --------------------------------------------------------------------------------------------------

    def _ck_save(self):
        key = self.ck_var.get().strip()
        if not key:
            return messagebox.showinfo("Claude key", "Paste the key from claude.ai first.")
        self._job("Save Claude key", self._do_ck_save, key)

    def _do_ck_save(self, key):
        st = W.backend_claude_key_set(self._drive(), key)
        if not st.get("ok"):
            raise W.PhoneError(st.get("error") or "The backend refused the key.")
        self._ui(lambda: self.ck_var.set(""))     # never keep the key on screen
        self._show_ck(st)

    def _ck_clear(self):
        if messagebox.askyesno("Claude key", "Remove the key? The backend then stops waking the inbox task "
                                             "(the 07:05 daily run still happens)."):
            self._job("Remove Claude key", self._do_ck_clear)

    def _do_ck_clear(self):
        self._show_ck(W.backend_claude_key_clear(self._drive()))

    def _do_ck_status(self):
        self._show_ck(W.backend_claude_key_status(self._drive()))

    def _show_ck(self, st):
        if not st.get("ok"):
            raise W.PhoneError(st.get("error") or "No answer from the backend.")
        text = W.claude_key_text(st)
        self._say("Claude key: " + text)
        self._ui(lambda: self.ck_state.set(text))

    def _let_in(self):
        if not self._owner_only():
            return
        try:
            W.open_let_in_window(self._phone())
            self._say("A window opened: type the phone's SSH password there, then press Test connection.")
        except W.PhoneError as e:
            messagebox.showerror("WhatsApp phone", str(e))

    def _do_test(self):
        _c, out = self._run(self._phone(), W.script_test())
        if "CODE_OK" not in out:
            raise W.PhoneError("Connected, but the phone did not answer as expected:\n" + out[-300:])
        self._say("The phone answers and the code is there.")

    def _do_status(self):
        phone = self._phone()
        _c, out = self._run(phone, W.script_status(), quiet=True)
        st = W.parse_status(out)
        live = W.connected_in_log(st["log"], [s["name"] for s in self.w["sessions"]])
        self._state = {n: ("connected" if n in live else "linked") for n in st["linked"]}
        self._state.update({n: "not linked" for n in st["not_linked"]})
        self._say("Sender: %s%s" % ("running" if st["running"] else "not running", ", ON HOLD" if st["hold"] else ""))
        for line in st["log"][-25:]:
            self._say(line)
        try:
            bs = W.backend_status(self._drive())
            lb = bs.get("last_backup")
            self._say("Server: mode %s; last backup %s" % (bs.get("mode"), "%s (%s)" % (lb.get("at"), lb.get("kind")) if lb else "none yet"))
        except W.PhoneError as e:
            self._say("Server: " + str(e))
        self._ui(self._fill)

    def _do_save(self):
        phone = self._phone()
        sessions = self.w["sessions"]
        bad = W.check_sessions(sessions)
        if bad:
            raise W.PhoneError("\n".join(bad))
        drive = self._drive()
        names = [s["name"] for s in sessions]
        try:
            r = W.backend_setup_device(drive, names)
            self.w["token"] = r["token"]
            self._say("Phone token from the server (numbers: %s)." % ", ".join(r.get("sessions", names)))
        except W.PhoneError as e:
            self._say("No token from the server (%s). Using %s." % (e, "the last one" if self.w.get("token") else "a placeholder"))
        for s in sessions:
            if s.get("teacher"):
                try:
                    W.backend_set_teacher(drive, s["teacher"], s["name"])
                    self._say("Teacher %s now sends from %s." % (s["teacher"], s["name"]))
                except W.PhoneError as e:
                    self._say("Could not point teacher %s at %s: %s" % (s["teacher"], s["name"], e))
        self._save_local()
        cfg = W.build_config(drive.get("web_app_url", ""), self.w.get("token"), sessions, self.w.get("device_name"))
        self._run(phone, W.script_stop())
        try:
            _c, out = self._run(phone, W.script_push_config(cfg))
            if "CONFIG_OK" not in out:
                raise W.PhoneError("The settings did not reach the phone.")
        finally:
            self._run(phone, W.script_resume())
        self._say("Saved. The sender starts again within a few seconds; press Status in a minute.")

    def _link(self):
        sel = self.tree.selection()
        if not sel:
            return messagebox.showinfo("WhatsApp phone", "Select a number first.")
        name = sel[0]
        if not messagebox.askyesno("Link " + name, "The sender stops for a moment, then a code appears here.\n\nRead it to the "
                                   "person holding %s: WhatsApp > ⋮ > Linked devices > Link a device > Link with phone "
                                   "number instead, then type the code (within 3 minutes).\n\nStart?" % name):
            return
        self.code_var.set("")
        self._job("Link " + name, self._do_link, name)

    def _do_link(self, name):
        phone = self._phone()
        self._run(phone, W.script_stop())
        try:
            code, out = self._run(phone, W.script_pair(name), timeout=240)
            if "Linked and connected" in out or "already linked" in out:
                self._say("%s is linked." % name)
            elif "config.json" in out or "No session" in out:   # the phone's settings do not have this number yet
                raise W.PhoneError("The phone's settings are not ready for %s: press Save to phone first, then Link.\n\n%s"
                                   % (name, next((l for l in out.splitlines() if "config.json" in l or "No session" in l), "")))
            else:
                raise W.PhoneError("%s was not linked (no code typed in time?). Press Link again." % name)
        finally:
            self._run(phone, W.script_resume())
            self._ui(lambda: self.code_var.set(""))

    def _backup(self, phone, kind):
        _c, out = self._run(phone, W.script_backup(kind), timeout=300)
        if "BACKUP OK" not in out:
            raise W.PhoneError("The backup did not reach Drive (see the lines above).")

    def _do_backup_now(self):
        phone = self._phone()
        self._run(phone, W.script_stop())
        try:
            self._backup(phone, "manual")
        finally:
            self._run(phone, W.script_resume())
        self._do_list_backups()

    def _do_list_backups(self):
        bs = W.backend_backups(self._drive())

        def show():
            self.bk_tree.delete(*self.bk_tree.get_children())
            for b in bs:
                self.bk_tree.insert("", "end", values=(b.get("kind"), b.get("at"), "%d KB" % (int(b.get("size", 0)) // 1024), b.get("device")))
        self._ui(show)
        self._say("%d backup(s) in Drive." % len(bs))

    def _prepare(self):
        if messagebox.askyesno("Prepare migration", "This stops the sender on %s and keeps it stopped (no WhatsApp messages go "
                               "out; they wait on the server), then puts an exact backup in Drive.\n\nAfterwards press "
                               "\"Migrate to another phone\", or \"Cancel prepare\" to start this phone again.\n\nGo?"
                               % (self.host_var.get() or "the phone")):
            self._job("Prepare migration", self._do_prepare)

    def _do_prepare(self):
        phone = self._phone()
        self._run(phone, W.script_stop())
        self._backup(phone, "prepared")
        self._do_list_backups()
        self._say("Prepared. The old phone stays stopped. Now set up the new phone (setup line), then Migrate.")

    def _do_resume(self):
        self._run(self._phone(), W.script_resume())
        self._say("The sender starts again within a few seconds.")

    def _migrate(self):
        if not self._owner_only():
            return
        old = self._phone()
        host = simpledialog.askstring("Migrate", "The NEW phone's address (its Wi-Fi IP):", parent=self)
        if not host:
            return
        user = simpledialog.askstring("Migrate", "The NEW phone's user (the setup line printed it, e.g. u0_a123):", parent=self)
        if not user:
            return
        new = dict(old, host=host.strip(), user=user.strip(), port=8022)
        if messagebox.askyesno("Migrate", "Does the new phone already let this PC in?\n\nNo = a window opens now; type the NEW "
                               "phone's SSH password there, close it, then press Migrate again."):
            self._job("Migrate", self._do_migrate, old, new)
        else:
            try:
                W.open_let_in_window(new)
            except W.PhoneError as e:
                messagebox.showerror("Migrate", str(e))

    def _do_migrate(self, old, new):
        drive = self._drive()
        self._run(new, W.script_test())
        entry, warn = W.choose_backup(W.backend_backups(drive))
        if not entry:
            raise W.PhoneError(warn)
        answer = []
        ev = threading.Event()

        def ask():
            answer.append(messagebox.askyesno("Migrate", "Copy this backup to %s and start the numbers there?\n\n%s backup, %s, "
                                              "%d KB.\n%s" % (new["host"], entry.get("kind"), entry.get("at"),
                                                              int(entry.get("size", 0)) // 1024, warn)))
            ev.set()
        self._ui(ask)
        ev.wait()
        if not answer[0]:
            raise W.PhoneError("Stopped: nothing was changed on the new phone.")
        if old.get("host") and old.get("host") != new["host"]:   # never two phones with the same login: hold the old one first
            try:
                self._run(old, W.script_stop(), connect_timeout=6, timeout=200)
            except W.PhoneError as e:
                self._say("Old phone not reachable (%s): going on with the backup." % e)
        self._say("Downloading %s ..." % entry.get("name"))
        local = W.download_backup(drive, entry)
        try:
            self._run(new, W.script_stop())
            W.scp_to(new, local, "wa-restore.tgz")
            _c, out = self._run(new, W.script_restore("wa-restore.tgz"))
            if "RESTORED" not in out:
                raise W.PhoneError("The backup did not unpack on the new phone.")
        finally:
            try:
                os.remove(local)
            except OSError:
                pass
        self._run(new, W.script_resume())
        names = [s["name"] for s in self.w["sessions"]]
        self._say("Started on the new phone. Waiting for every number to connect (up to 3 minutes)...")
        live = []
        for _i in range(18):
            time.sleep(10)
            _c, out = self._run(new, W.script_status(80), quiet=True)
            live = W.connected_in_log(W.parse_status(out)["log"], names)
            if len(live) == len(names):
                break
        self._say("Connected on the new phone: %s" % (", ".join(live) or "none yet"))
        missing = [n for n in names if n not in live]
        self.w.update(host=new["host"], user=new["user"], port=new["port"])
        self._save_local()
        self._ui(lambda: (self.host_var.set(new["host"]), self.user_var.set(new["user"]), self.port_var.set(str(new["port"]))))
        if old.get("host") and old.get("host") != new["host"]:
            try:
                _c, out = self._run(old, W.script_wipe_logins(), connect_timeout=6, timeout=60)
                self._say("Old phone: logins deleted, sender held." if "WIPED" in out else "Old phone: could not delete its logins.")
            except W.PhoneError as e:
                self._say("Old phone not reachable (%s). If it ever comes back, delete its Termux data before turning it on." % e)
        if missing:
            raise W.PhoneError("Moved, but %s did not connect yet. Press Status in a few minutes; if one stays logged out, "
                               "Link it again." % ", ".join(missing))
        self._say("Done: the numbers run on the new phone.")
