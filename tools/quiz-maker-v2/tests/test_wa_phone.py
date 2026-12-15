#!/usr/bin/env python3
"""R-WA-PHONE: the Quiz Maker's WhatsApp phone tab logic (modules/wa_phone.py). No phone, no network, no ssh is run.

Settings checks, the phone's config.json, the sh scripts (hold, clean stop, restore, wipe), reading the phone's status,
the pairing-code line, choosing the backup a move uses, the checksum on download, and "backend not deployed" in plain words.
A real sh (Git for Windows' or Linux's) runs the hold/restore scripts against a fake phone folder when it is available.
"""
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
QM = os.path.abspath(os.path.join(HERE, ".."))
sys.path.insert(0, QM)
from modules import wa_phone as W, drive_bridge  # noqa: E402

fails = 0


def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  -> " + str(detail)))
    if not ok:
        fails += 1


good = [{"name": "ezz-main", "phone": "2010 1234 5678", "teacher": "", "mode": "send", "cap": 20, "hours": "9-21", "chats": ""},
        {"name": "sherif-01", "phone": "201112223334", "teacher": "01000000055", "mode": "send", "cap": "10", "hours": "9-21", "chats": ""},
        {"name": "ezz-personal", "phone": "201000000009", "teacher": "", "mode": "receive", "cap": 1, "hours": "0-24", "chats": "201012345678, 120363@g.us"}]
check("good settings pass", W.check_sessions(good) == [], W.check_sessions(good))
bad = W.check_sessions([{"name": "Bad Name", "phone": "123", "mode": "talk", "cap": 0, "hours": "21-9", "teacher": "12"},
                        {"name": "x1", "phone": "201112223334"}, {"name": "x1", "phone": "201112223334"}])
check("bad name, number, mode, cap, hours, teacher, duplicate: each named", len(bad) == 7, bad)

cfg = W.build_config("https://script.google.com/macros/s/X/exec", "", good, "tab-a7")
check("config.json: placeholder token until the server gives one", cfg["wa_token"] == W.PLACEHOLDER_TOKEN and len(cfg["wa_token"]) >= 32)
s0, s2 = cfg["sessions"][0], cfg["sessions"][2]
check("config.json: digits only, cap as a number, mode kept", s0["phone_number"] == "201012345678" and cfg["sessions"][1]["daily_cap"] == 10 and s0["mode"] == "send")
check("config.json: a send-only number has no inbox list; a receiving one has its chats", "inbox_chats" not in s0 and s2["inbox_chats"] == ["201012345678", "120363@g.us"])
check("config.json: device name", cfg["device_name"] == "tab-a7")

st = W.parse_status("HOLD=yes\nRUNNING=no\nLINKED ezz-main\nNOT_LINKED sherif-01\n---LOG---\n2026-12-14 10:00:00  [ezz-main] WhatsApp connected\n2026-12-14 10:05:00  [adam-01] WhatsApp connected\n2026-12-14 10:06:00  [adam-01] WhatsApp closed (428), reconnecting in 5 s")
check("status: hold, running, linked / not linked, log", st["hold"] and not st["running"] and st["linked"] == ["ezz-main"] and st["not_linked"] == ["sherif-01"] and len(st["log"]) == 3)
check("status: a number counts as connected only if its LAST line says so", W.connected_in_log(st["log"], ["ezz-main", "adam-01", "sherif-01"]) == ["ezz-main"])
m = W.PAIR_CODE_RE.search("   Pairing code for sherif-01 (201112223334):  AB12-CD34")
check("the pairing-code line is recognised", m and m.group(1) == "sherif-01" and m.group(3) == "AB12-CD34")

stop = W.script_stop()
check("clean stop: hold first, SIGTERM (not kill -9), wait until gone", stop.index("touch data/hold") < stop.index("pkill -TERM") and "-9" not in stop and "STOPPED" in stop)
pr = W.script_pair("ezz-main")
check("link: an older pairing is stopped first, and a half-done login is dropped (never a linked one)",
      pr.index('pkill -f "node pair.js"') < pr.index("node pair.js --session ezz-main")
      and "|| rm -rf sessions/ezz-main/auth" in pr and '"registered":true' in pr)
for fn, arg in ((W.script_pair, "x; rm -rf ~"), (W.script_backup, "nightly")):
    try:
        fn(arg)
        check("refused: %s(%r)" % (fn.__name__, arg), False)
    except W.PhoneError:
        check("refused: %s(%r)" % (fn.__name__, arg), True)

# "Let this PC in": a .ps1 started with -File, never a quoted -Command through cmd.exe (cmd broke the quotes)
argv = W.let_in_argv(r"C:\x\wa_let_in.ps1")
check("let in: PowerShell by its full path (a venv PATH may not find it)", os.path.isabs(argv[0]) and argv[0].lower().endswith(("powershell.exe", "pwsh.exe", "pwsh")), argv[0])
check("let in: powershell -File, no -Command, no cmd /c start", "-File" in argv and "-Command" not in argv and "cmd" not in argv and not any('"' in a for a in argv), argv)
W.ensure_key = lambda: os.path.join(tempfile.gettempdir(), "k")
W._exe = lambda n: r"C:\Windows\System32\OpenSSH\%s.exe" % n
ps = W.let_in_script({"host": "192.168.1.9", "port": 8022, "user": "u0_a300"})
cmd_line = ps.splitlines()[1]
check("let in: no prompt is left open after it (-NoExit would echo a password typed there)", "-NoExit" not in argv and "ReadKey($true)" in W.let_in_script({"host": "h", "port": 8022, "user": "u"}))
check("let in: every argument single-quoted, no double quotes", '"' not in ps and "'u0_a300@192.168.1.9'" in cmd_line and "-p 8022" in cmd_line, ps)
check("let in: the remote command keeps its quotes for the phone (tr -d '\\r')", "tr -d ''\\r''" in cmd_line, cmd_line)

now = 1_000_000_000_000
H = 3600000
bk = [{"id": "n1", "kind": "nightly", "ms": now - 10 * H, "at": "a"}, {"id": "p1", "kind": "prepared", "ms": now - 1 * H, "at": "b"}]
e, warn = W.choose_backup(bk, now)
check("a move uses the fresh prepared backup, no warning", e["id"] == "p1" and warn == "")
e, warn = W.choose_backup(bk + [{"id": "n2", "kind": "nightly", "ms": now - 0.5 * H, "at": "c"}], now)
check("a nightly newer than the prepared one wins, with a warning", e["id"] == "n2" and "Waiting for this message" in warn)
e, warn = W.choose_backup([{"id": "p0", "kind": "prepared", "ms": now - 100 * H, "at": "d"}], now)
check("an old prepared backup comes with a warning", e["id"] == "p0" and warn)
check("no backup: says so", W.choose_backup([], now)[0] is None)

# download: checksum, and "not deployed" in plain words
data = b"tgz bytes"
real_post = drive_bridge._post_json
drive_bridge._post_json = lambda url, p, timeout=0: {"ok": True, "data_b64": base64.b64encode(data).decode()}
path = W.download_backup({"web_app_url": "u", "admin_token": "t"}, {"id": "x", "sha256": hashlib.sha256(data).hexdigest()})
check("download: the bytes, checked against the index checksum", open(path, "rb").read() == data)
os.remove(path)
try:
    W.download_backup({"web_app_url": "u", "admin_token": "t"}, {"id": "x", "sha256": "0" * 64})
    check("download: a wrong checksum is refused", False)
except W.PhoneError:
    check("download: a wrong checksum is refused", True)


def unknown(url, p, timeout=0):
    raise drive_bridge.DriveBridgeError("Unknown action: " + p["action"])
drive_bridge._post_json = unknown
try:
    W.backend_setup_device({"web_app_url": "u", "admin_token": "t"}, ["ezz-main"])
    check("backend not deployed: plain words", False)
except W.PhoneError as e:
    check("backend not deployed: plain words", "deploy the backend" in str(e), e)
try:
    W.backend_backups({"web_app_url": "", "admin_token": ""})
    check("no Web App URL: says where to set it", False)
except W.PhoneError as e:
    check("no Web App URL: says where to set it", "Settings" in str(e))
drive_bridge._post_json = real_post

# the Claude inbox task key (admin_fu2_wa_claude_key_*): what is sent, and what the owner sees
sent = []
drive_bridge._post_json = lambda url, p, timeout=0: (sent.append(p), {"ok": True, "set": True, "ends_with": "wxyz", "saved_at": "2026-12-15 17:00"})[1]
st = W.backend_claude_key_set({"web_app_url": "u", "admin_token": "t"}, "sk-ant-oat01-abc")
check("claude key: saved through admin_fu2_wa_claude_key_set with the admin token", sent[-1]["action"] == "admin_fu2_wa_claude_key_set"
      and sent[-1]["key"] == "sk-ant-oat01-abc" and sent[-1]["token"] == "t", sent[-1])
W.backend_claude_key_clear({"web_app_url": "u", "admin_token": "t"})
check("claude key: remove sends clear", sent[-1].get("clear") is True and "key" not in sent[-1])
W.backend_claude_key_status({"web_app_url": "u", "admin_token": "t"})
check("claude key: status action", sent[-1]["action"] == "admin_fu2_wa_claude_key_status")
check("claude key: shown as set + last 4, never the key", W.claude_key_text(st) == "Set, ending ...wxyz (saved 2026-12-15 17:00).")
check("claude key: not set says what it means", "cannot start" in W.claude_key_text({"ok": True, "set": False}))
drive_bridge._post_json = real_post

# the scripts against a fake phone folder, with a real sh when there is one
sh = shutil.which("sh")
if sh:
    home = tempfile.mkdtemp()
    d = os.path.join(home, *W.REMOTE_DIR.split("/"))
    os.makedirs(os.path.join(d, "sessions", "ezz-main", "auth"))
    open(os.path.join(d, "sessions", "ezz-main", "auth", "creds.json"), "w").write('{"registered":true}')
    env = dict(os.environ, HOME=home)

    def run_sh(script):
        return subprocess.run([sh, "-s"], input=script.encode(), capture_output=True, env=env).stdout.decode()
    out = run_sh(W.script_push_config(cfg))
    check("push config: written exactly", "CONFIG_OK" in out and json.load(open(os.path.join(d, "config.json")))["device_name"] == "tab-a7")
    out = run_sh(W.script_status())
    check("status script: reads the login as linked", "LINKED ezz-main" in out and "HOLD=no" in out, out)
    tgz = os.path.join(home, "wa-restore.tgz")
    src = tempfile.mkdtemp()
    os.makedirs(os.path.join(src, "sessions", "sherif-01", "auth"))
    open(os.path.join(src, "sessions", "sherif-01", "auth", "creds.json"), "w").write('{"registered":true}')
    with tarfile.open(tgz, "w:gz") as t:
        t.add(os.path.join(src, "sessions"), arcname="sessions")
    out = run_sh(W.script_restore("wa-restore.tgz"))
    check("restore: unpacks into the sender folder, on hold, removes the copy", "RESTORED" in out and os.path.exists(os.path.join(d, "sessions", "sherif-01", "auth", "creds.json"))
          and os.path.exists(os.path.join(d, "data", "hold")) and not os.path.exists(tgz), out)
    out = run_sh(W.script_resume())
    check("resume: lifts the hold", "RESUMED" in out and not os.path.exists(os.path.join(d, "data", "hold")))
    out = run_sh(W.script_wipe_logins())
    check("wipe: the old phone's logins are gone and it stays held", "WIPED" in out and not os.path.exists(os.path.join(d, "sessions", "ezz-main", "auth"))
          and os.path.exists(os.path.join(d, "data", "hold")))
    shutil.rmtree(home, ignore_errors=True)
    out = subprocess.run([sh, "-s"], input=W.script_test().encode(), capture_output=True, env=dict(os.environ, HOME=tempfile.mkdtemp())).stdout.decode()
    check("no code on the phone yet: NO_CODE", "NO_CODE" in out)
else:
    print("SKIP the sh scripts (no sh on this machine)")

print("\n%d failed" % fails)
sys.exit(1 if fails else 0)
