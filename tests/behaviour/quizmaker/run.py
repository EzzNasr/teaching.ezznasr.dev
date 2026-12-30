"""Runs every Quiz Maker behaviour test and prints one total.

    python tests/behaviour/quizmaker/run.py              check
    python tests/behaviour/quizmaker/run.py --update     rewrite golden/ from what the app makes now

After --update, read the diff of golden/ (and open a changed page) before committing: the saved pages are what
students get, so every changed line has to be one you meant.
Needs a display (the real tabs are built in a hidden window). Nothing is sent anywhere.
"""
import glob
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1",
               QM_UPDATE="1" if "--update" in sys.argv[1:] else "")
    passed = failed = 0
    bad = []
    start = time.time()
    for path in sorted(glob.glob(os.path.join(HERE, "test_*.py"))):
        name = os.path.basename(path)
        print("=== " + name, flush=True)
        try:
            r = subprocess.run([sys.executable, path], env=env, capture_output=True, text=True, encoding="utf-8",
                               errors="replace", timeout=300)
            out, code = r.stdout + r.stderr, r.returncode
        except subprocess.TimeoutExpired:
            out, code = "timed out", 1
        lines = out.splitlines()
        p = sum(1 for x in lines if x.startswith("PASS "))
        f = sum(1 for x in lines if x.startswith("FAIL "))
        for x in lines:
            if not x.startswith("PASS "):
                print(x)
        if code and not f:
            f = 1
            print("FAIL %s stopped with exit code %s" % (name, code))
        passed, failed = passed + p, failed + f
        if code:
            bad.append(name)
    print("\nTOTAL: %d passed, %d failed, %.0f s%s" % (passed, failed, time.time() - start,
                                                       "  (" + ", ".join(bad) + ")" if bad else ""))
    sys.exit(1 if failed or bad else 0)


if __name__ == "__main__":
    main()
