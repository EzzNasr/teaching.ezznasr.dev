#!/usr/bin/env python3
"""wa_phone.py - the WhatsApp sender phone, driven from the PC (docs/whatsapp/phone-manager-plan.md). No Tk here: the tab
(modules/wa_phone_tab.py) calls these from a worker thread, and tests/test_wa_phone.py tests them without a phone.

  - SSH / SCP through Windows' own OpenSSH client, with a key of this PC (%USERPROFILE%\\.handasa\\wa_phone_key). The first
    time, "Let this PC in" opens a console where the owner types the phone's SSH password once (this code never sees it).
  - Every phone command is a small sh script sent on stdin ("sh -s"), so nothing needs shell quoting on Windows.
  - Backend calls go through drive_bridge._post_json with the app's admin token (the same URL and token as the other tabs).
  - The phone's data/hold file keeps the sender from starting (termux/start-wa-sender.sh): linking, backups and moves use it.
"""
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time

from modules import drive_bridge

REMOTE_DIR = "teaching.ezznasr.dev/tools/wa-sender"     # under Termux's $HOME
KEY_PATH = os.path.join(os.path.expanduser("~"), ".handasa", "wa_phone_key")
PLACEHOLDER_TOKEN = "0" * 64                           # until the backend gives the real one; the phone then says Unauthorized
MODES = ("send", "receive", "both")
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,29}$")
HOURS_RE = re.compile(r"^\d{1,2}-\d{1,2}$")
PAIR_CODE_RE = re.compile(r"Pairing code for (\S+) \((\d+)\):\s+([A-Z0-9]{4}-[A-Z0-9]{4})")
DEFAULT_SESSIONS = [
    {"name": "ezz-main", "phone": "", "teacher": "", "mode": "send", "cap": 20, "hours": "9-21", "chats": ""},
    {"name": "sherif-01", "phone": "", "teacher": "", "mode": "send", "cap": 10, "hours": "9-21", "chats": ""},
    {"name": "adam-01", "phone": "", "teacher": "", "mode": "send", "cap": 10, "hours": "9-21", "chats": ""},
]
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class PhoneError(Exception):
    pass


# -- settings ------------------------------------------------------------------------------------------------

def phone_settings(cfg):
    """The tab's saved settings (quiz_maker_config.json "wa_phone"), with defaults."""
    w = dict(cfg.get("wa_phone") or {})
    w.setdefault("host", "")
    w.setdefault("port", 8022)
    w.setdefault("user", "")
    w.setdefault("device_name", "phone")
    w.setdefault("token", "")
    if not w.get("sessions"):
        w["sessions"] = [dict(s) for s in DEFAULT_SESSIONS]
    return w


def digits(v):
    return re.sub(r"\D", "", str(v or ""))


def check_sessions(sessions):
    """-> list of problems (empty = fine)."""
    out, seen = [], set()
    if not sessions:
        out.append("Add at least one number.")
    for s in sessions:
        n = str(s.get("name", "")).strip().lower()
        if not NAME_RE.match(n):
            out.append("Name \"%s\": lowercase letters, digits, - or _ (e.g. sherif-01)." % s.get("name", ""))
        if n in seen:
            out.append("Name %s is listed twice." % n)
        seen.add(n)
        if not re.match(r"^[1-9]\d{10,14}$", digits(s.get("phone"))):
            out.append("%s: the WhatsApp number with the country code (2010...)." % n)
        if s.get("mode", "send") not in MODES:
            out.append("%s: mode must be send, receive or both." % n)
        try:
            cap = int(s.get("cap", 20))
            if not 1 <= cap <= 500:
                raise ValueError
        except (TypeError, ValueError):
            out.append("%s: daily cap must be a whole number from 1 to 500." % n)
        h = str(s.get("hours", "9-21")).replace(" ", "")
        if not HOURS_RE.match(h) or not int(h.split("-")[0]) < int(h.split("-")[1]) <= 24:
            out.append("%s: hours like 9-21." % n)
        if s.get("teacher") and len(digits(s.get("teacher"))) < 10:
            out.append("%s: the teacher's account phone (01...), or leave it empty." % n)
    return out


def build_config(api_url, token, sessions, device_name="phone"):
    """The phone's config.json (tools/wa-sender/lib/sessions.js reads it)."""
    out = []
    for s in sessions:
        e = {"name": s["name"].strip().lower(), "phone_number": digits(s["phone"]), "daily_cap": int(s.get("cap", 20)),
             "hours": str(s.get("hours", "9-21")).replace(" ", ""), "mode": s.get("mode", "send")}
        chats = [c.strip() for c in re.split(r"[,\n]", s.get("chats") or "") if c.strip()]
        if e["mode"] != "send" or chats:
            e["inbox_chats"] = chats
        out.append(e)
    return {"api_url": api_url, "wa_token": token or PLACEHOLDER_TOKEN, "device_name": device_name or "phone", "sessions": out}


# -- SSH -----------------------------------------------------------------------------------------------------

def _exe(name):
    """Windows' own OpenSSH first (one known_hosts, one behaviour); another ssh on PATH (Git's) only when it is missing."""
    win = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "OpenSSH", name + ".exe")
    if os.path.exists(win):
        return win
    p = shutil.which(name)
    if p:
        return p
    raise PhoneError("%s was not found. Windows Settings > Apps > Optional features > add \"OpenSSH Client\"." % name)


def ensure_key():
    """This PC's key for the phone (made once). -> path of the private key."""
    if not os.path.exists(KEY_PATH):
        os.makedirs(os.path.dirname(KEY_PATH), exist_ok=True)
        subprocess.run([_exe("ssh-keygen"), "-t", "ed25519", "-N", "", "-q", "-C", "handasa-quiz-maker", "-f", KEY_PATH],
                       check=True, capture_output=True, creationflags=_NO_WINDOW)
    return KEY_PATH


def _target(phone):
    host, user = str(phone.get("host", "")).strip(), str(phone.get("user", "")).strip()
    if not host or not user:
        raise PhoneError("Fill in the phone's address and user first (the setup line printed both).")
    return "%s@%s" % (user, host), str(int(phone.get("port") or 8022))


def ssh_argv(phone, timeout=10):
    t, port = _target(phone)
    return [_exe("ssh"), "-p", port, "-i", ensure_key(), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=%d" % timeout, "-o", "ServerAliveInterval=15", t, "sh -s"]


def run(phone, script, timeout=180, on_line=None, connect_timeout=10):
    """Runs a sh script on the phone. -> (exit code, all output). on_line(text) gets each line as it comes."""
    try:
        p = subprocess.Popen(ssh_argv(phone, connect_timeout), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, creationflags=_NO_WINDOW)
    except OSError as e:
        raise PhoneError("Could not start ssh: %s" % e)
    p.stdin.write(script.replace("\r\n", "\n").encode("utf-8"))
    p.stdin.close()
    lines, killed = [], []
    timer = threading.Timer(timeout, lambda: (killed.append(1), p.kill()))   # a phone that goes quiet cannot hang the app
    timer.start()
    try:
        for raw in iter(p.stdout.readline, b""):
            line = raw.decode("utf-8", "replace").rstrip("\r\n")
            lines.append(line)
            if on_line:
                on_line(line)
        code = p.wait()
    finally:
        timer.cancel()
    if killed:
        raise PhoneError("The phone did not finish within %d s." % timeout)
    out = "\n".join(lines)
    if code == 255:
        raise PhoneError(explain_ssh_failure(out))
    return code, out


def explain_ssh_failure(out):
    if re.search(r"Permission denied", out):
        return "The phone does not know this PC yet: press \"Let this PC in\" and type the phone's SSH password there."
    if re.search(r"timed out|No route|refused|unreachable|Could not resolve", out, re.I):
        return ("Can't reach the phone. Is it on the same Wi-Fi, is the address right, and is Termux open? "
                "(Open Termux once: it starts SSH by itself.)\n" + out[-300:])
    if re.search(r"REMOTE HOST IDENTIFICATION HAS CHANGED", out):
        return ("A different phone answers at this address. If you really changed phones, remove its old line from "
                "%%USERPROFILE%%\\.ssh\\known_hosts (the line with this address) and try again.")
    return "SSH failed:\n" + out[-400:]


def scp_to(phone, local, remote_name, timeout=300):
    t, port = _target(phone)
    argv = [_exe("scp"), "-P", port, "-i", ensure_key(), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=10", local, "%s:%s" % (t, remote_name)]
    r = subprocess.run(argv, capture_output=True, timeout=timeout, creationflags=_NO_WINDOW)
    if r.returncode != 0:
        raise PhoneError(explain_ssh_failure((r.stdout + r.stderr).decode("utf-8", "replace")))


LET_IN_PS1 = os.path.join(os.path.dirname(KEY_PATH), "wa_let_in.ps1")


def _ps_quote(v):
    """A PowerShell single-quoted string (a ' inside is doubled)."""
    return "'" + str(v).replace("'", "''") + "'"


def let_in_script(phone):
    """The PowerShell script the "Let this PC in" console runs (the owner types the SSH password in that window).
    Written to a .ps1 and started with -File: no double quotes ever pass through cmd.exe (which broke them)."""
    t, port = _target(phone)
    pub = ensure_key() + ".pub"
    remote = "mkdir -p ~/.ssh && chmod 700 ~/.ssh && tr -d '\\r' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && echo PC-LET-IN"
    return "\r\n".join([
        "Write-Host 'Type the phone''s SSH password only where it asks for it (password: ). It does not show while you type.'",
        "Get-Content -Raw %s | & %s -p %s -o StrictHostKeyChecking=accept-new %s %s" % (_ps_quote(pub), _ps_quote(_exe("ssh")), port, _ps_quote(t), _ps_quote(remote)),
        "Write-Host ''",
        "if ($LASTEXITCODE -eq 0) { Write-Host 'Done: this PC is let in. Close this window and press Test connection.' -ForegroundColor Green }",
        "else { Write-Host 'Not let in. Connection refused / timed out = SSH is not running on the phone: open Termux there (or type sshd),' -ForegroundColor Red;",
        "       Write-Host 'check the address in its Wi-Fi details, then press Let this PC in again.' -ForegroundColor Red }",
        "Write-Host 'Press any key to close this window.'",
        "[void][Console]::ReadKey($true)",   # no prompt is left open: nothing typed after this shows on screen
        ""])


def _powershell():
    """Windows PowerShell by its full path (a venv or a trimmed PATH may not find a bare "powershell"); then pwsh."""
    p = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    if os.path.exists(p):
        return p
    p = shutil.which("powershell") or shutil.which("pwsh")
    if p:
        return p
    raise PhoneError("PowerShell was not found on this PC.")


def let_in_argv(ps1_path):
    return [_powershell(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1_path]


def open_let_in_window(phone):
    script = let_in_script(phone)
    os.makedirs(os.path.dirname(LET_IN_PS1), exist_ok=True)
    with open(LET_IN_PS1, "w", encoding="utf-8-sig") as f:
        f.write(script)
    subprocess.Popen(let_in_argv(LET_IN_PS1), creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))


# -- phone scripts (sh, sent on stdin) -------------------------------------------------------------------------

D = '"$HOME/%s"' % REMOTE_DIR
_CD = "cd %s || { echo NO_CODE; exit 3; }\n" % D


def script_test():
    return _CD + 'echo "CODE_OK $(node -v 2>/dev/null)"\n'


def script_stop(wait_s=150):
    """Clean stop + hold: the message being sent is finished and reported (sender.js on SIGTERM), then nothing restarts it."""
    return _CD + ("mkdir -p data && touch data/hold\n"
                  "pkill -TERM -f 'node sender.js' 2>/dev/null\n"
                  "i=0; while pgrep -f 'node sender.js' >/dev/null; do i=$((i+1)); "
                  "if [ $i -gt %d ]; then echo STOP_TIMEOUT; exit 4; fi; sleep 1; done\n"
                  "echo STOPPED\n" % wait_s)


def script_resume():
    return _CD + ("rm -f data/hold\n"
                  "sh \"$HOME/.termux/wa-up.sh\" app >/dev/null 2>&1\n"
                  "echo RESUMED\n")


def script_push_config(cfg):
    b64 = base64.b64encode(json.dumps(cfg, indent=2).encode("utf-8")).decode("ascii")
    return _CD + ("printf '%%s' '%s' | base64 -d > config.json.tmp && mv config.json.tmp config.json && echo CONFIG_OK\n" % b64)


def script_pair(name):
    if not NAME_RE.match(name):
        raise PhoneError("bad number name")
    # One pairing at a time: an earlier one still waiting would spoil this code. A login that never finished linking is
    # thrown away, so the new code is made from fresh keys (a half-done login makes WhatsApp call the code wrong).
    return _CD + ('pkill -f "node pair.js" 2>/dev/null; sleep 2\n'
                  'grep -q \'"registered":true\' sessions/%s/auth/creds.json 2>/dev/null || rm -rf sessions/%s/auth\n'
                  'node pair.js --session %s\n' % (name, name, name))


def script_backup(kind):
    if kind not in ("prepared", "manual"):
        raise PhoneError("bad backup kind")
    return _CD + "node backup.js --kind %s\n" % kind


def script_status(lines=40):
    return _CD + ('echo "HOLD=$([ -f data/hold ] && echo yes || echo no)"\n'
                  'echo "RUNNING=$(pgrep -f \'node sender.js\' >/dev/null && echo yes || echo no)"\n'
                  'for s in sessions/*/; do [ -d "$s" ] || continue; n=$(basename "$s"); '
                  'if grep -q \'"registered":true\' "$s/auth/creds.json" 2>/dev/null; then echo "LINKED $n"; else echo "NOT_LINKED $n"; fi; done\n'
                  'echo ---LOG---\n'
                  'tail -n %d data/sender.log 2>/dev/null\n' % lines)


def script_restore(remote_name):
    return _CD + ('mkdir -p data sessions && touch data/hold\n'
                  'tar -xzf "$HOME/%s" || { echo RESTORE_FAILED; exit 5; }\n'
                  'rm -f "$HOME/%s"\n'
                  'echo RESTORED\n' % (remote_name, remote_name))


def script_wipe_logins():
    return _CD + ("touch data/hold\n"
                  "rm -rf sessions/*/auth\n"
                  "echo WIPED\n")


def parse_status(out):
    """-> {"hold": bool, "running": bool, "linked": [...], "not_linked": [...], "log": [...]}"""
    st = {"hold": False, "running": False, "linked": [], "not_linked": [], "log": []}
    in_log = False
    for line in out.splitlines():
        if in_log:
            st["log"].append(line)
        elif line == "---LOG---":
            in_log = True
        elif line.startswith("HOLD="):
            st["hold"] = line.endswith("yes")
        elif line.startswith("RUNNING="):
            st["running"] = line.endswith("yes")
        elif line.startswith("LINKED "):
            st["linked"].append(line[7:].strip())
        elif line.startswith("NOT_LINKED "):
            st["not_linked"].append(line[11:].strip())
    return st


def connected_in_log(log_lines, names):
    """The numbers whose LAST connection line in the log says connected."""
    last = {}
    for line in log_lines:
        m = re.search(r"\[([a-z0-9_-]+)\] WhatsApp (connected|closed|LOGGED OUT)", line)
        if m:
            last[m.group(1)] = m.group(2)
    return [n for n in names if last.get(n) == "connected"]


# -- backend ---------------------------------------------------------------------------------------------------

def _post(drive, action, extra=None, timeout=drive_bridge.DEFAULT_TIMEOUT):
    if not drive.get("web_app_url") or not drive.get("admin_token"):
        raise PhoneError("Set the Web App URL and the admin token in Settings first.")
    payload = {"action": action, "token": drive["admin_token"]}
    payload.update(extra or {})
    try:
        return drive_bridge._post_json(drive["web_app_url"], payload, timeout=timeout)
    except drive_bridge.DriveBridgeError as e:
        if "Unknown action" in str(e):
            raise PhoneError("The live backend does not have %s yet: deploy the backend first (Settings > Deploy)." % action)
        raise PhoneError(str(e))


def backend_claude_key_set(drive, key):
    """Save the key that lets the backend start the cloud inbox task (FollowupWhatsApp.gs, admin_fu2_wa_claude_key_*). Answers set/ends_with."""
    return _post(drive, "admin_fu2_wa_claude_key_set", {"key": key})


def backend_claude_key_clear(drive):
    return _post(drive, "admin_fu2_wa_claude_key_set", {"clear": True})


def backend_claude_key_status(drive):
    return _post(drive, "admin_fu2_wa_claude_key_status")


def claude_key_text(st):
    if not st.get("set"):
        return "Not set: the backend cannot start the inbox task."
    return "Set, ending ...%s (saved %s)." % (st.get("ends_with", ""), st.get("saved_at", "") or "?")


def backend_setup_device(drive, names, rotate=False):
    return _post(drive, "admin_fu2_wa_setup_device", {"sessions": names, "rotate": bool(rotate)})


def backend_set_teacher(drive, teacher_phone, session):
    return _post(drive, "admin_fu2_wa_set_teacher_session", {"phone": teacher_phone, "session": session})


def backend_backups(drive):
    return _post(drive, "admin_fu2_wa_backup_list").get("backups", [])


def backend_status(drive):
    return _post(drive, "admin_fu2_wa_status")


def download_backup(drive, entry):
    """-> path of a temp .tgz whose sha256 matches the index (raises otherwise)."""
    r = _post(drive, "admin_fu2_wa_backup_get", {"id": entry["id"]}, timeout=drive_bridge.UPLOAD_TIMEOUT)
    data = base64.b64decode(r.get("data_b64") or "")
    if hashlib.sha256(data).hexdigest() != str(entry.get("sha256", "")).lower():
        raise PhoneError("The downloaded backup does not match its checksum: try again.")
    fd, path = tempfile.mkstemp(prefix="wa-restore-", suffix=".tgz")
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return path


def choose_backup(backups, now_ms=None, prepared_max_age_h=72):
    """The backup a move should use. -> (entry, warning or "").
    The newest "prepared" one if it is recent (made by Prepare migration, exact); else the newest of any kind, with a warning."""
    now_ms = now_ms if now_ms is not None else time.time() * 1000
    if not backups:
        return None, "There is no backup in Drive yet."
    newest_first = sorted(backups, key=lambda b: b.get("ms", 0), reverse=True)
    prep = [b for b in newest_first if b.get("kind") == "prepared"]
    if prep and now_ms - prep[0].get("ms", 0) <= prepared_max_age_h * 3600000 and prep[0] is newest_first[0]:
        return prep[0], ""
    b = newest_first[0]
    return b, ("This is a %s backup from %s, not one made by Prepare migration. If the old phone kept running after it, some "
               "chats may show \"Waiting for this message\" for a while, and a number may need linking again." % (b.get("kind"), b.get("at")))
