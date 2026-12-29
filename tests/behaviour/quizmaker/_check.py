"""PASS / FAIL lines, the exit code, and the golden files."""
import os
import sys
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
GOLDEN = os.path.join(HERE, "golden")
UPDATE = os.environ.get("QM_UPDATE") == "1"
COUNT = [0, 0]

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass


def check(name, ok, detail=""):
    COUNT[0 if ok else 1] += 1
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  -> " + str(detail)[:600]), flush=True)
    return ok


def golden(name, data):
    """The published file, byte for byte. Saved with LF; the app writes this system's line ending."""
    path = os.path.join(GOLDEN, name)
    check(name + ": UTF-8 without a byte order mark", not data.startswith(b"\xef\xbb\xbf") and _utf8(data))
    if UPDATE:
        with open(path, "wb") as f:
            f.write(data.replace(b"\r\n", b"\n"))
    if not os.path.isfile(path):
        return check(name + ": matches the saved page", False, "no golden file; run.py --update, then read it")
    with open(path, "rb") as f:
        want = f.read().replace(b"\r\n", b"\n").replace(b"\n", os.linesep.encode())
    if data == want:
        return check(name + ": matches the saved page", True)
    a, b = data.split(b"\n"), want.split(b"\n")
    n = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    return check(name + ": matches the saved page", False,
                 "line %d: got %r, saved %r" % (n + 1, a[n:n + 1], b[n:n + 1]))


def _utf8(data):
    try:
        data.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def run(tests):
    """Each test is a function; an exception in one is a failure and the rest still run."""
    for t in tests:
        print("# " + (t.__doc__ or t.__name__).strip().splitlines()[0], flush=True)
        try:
            t()
        except Exception:
            check(t.__name__ + " ran to the end", False, traceback.format_exc()[-900:])
    print("\n%d passed, %d failed" % tuple(COUNT))
    sys.exit(1 if COUNT[1] else 0)
