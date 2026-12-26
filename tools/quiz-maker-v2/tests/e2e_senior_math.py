#!/usr/bin/env python3
"""
e2e_senior_math.py - a signed-in Senior student never sees that the Math teacher also teaches Prep; everyone else does.

    python tests/e2e_senior_math.py [folder for screenshots]        (run from tools/quiz-maker-v2)
"""
import json, os, re, sys, threading
from functools import partial
from http.server import ThreadingHTTPServer
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_support_reset as S

PREP = re.compile(r"prep|إعدادي|اعدادي", re.I)
GRADE = "/math/preparatory/grade-3-preparatory/"
PAGES = [GRADE, GRADE + "chapter-1-lesson-1/", GRADE + "chapter-1-lesson-4/quiz.html"]


def person(year, role="student"):
    return {"student_id": "01000000001", "student_name": "Test", "session_token": "t", "role": role, "is_admin": role == "admin",
            "year": year, "parent_phone": "01100000009", "site_v": 99999999}


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(S.Quiet, directory=S.REPO)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_port
    key = re.search(r'SESSION_KEY\s*=\s*"([^"]+)"', open(os.path.join(S.REPO, "assets", "auth.js"), encoding="utf-8").read()).group(1)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def visit(who, path, width=1280):
            c = b.new_context(viewport={"width": width, "height": 900})
            c.route(lambda u: not u.startswith(base), lambda r: r.abort())
            if who: c.add_init_script("localStorage.setItem(%s, %s)" % (json.dumps(key), json.dumps(json.dumps(who))))
            pg = c.new_page(); pg.goto(base + path, wait_until="load"); pg.wait_for_timeout(300)
            return pg
        for year in ("Senior 1", "Senior 2", "Senior 3"):
            for width in (390, 1280):
                pg = visit(person(year), "/math/", width); t = pg.inner_text("body")
                S.check("%s %d: no Prep on the Math page" % (year, width), not PREP.search(t) and pg.locator(".senior-empty").is_visible() and "Sherif" in t)
                if len(sys.argv) > 1 and year == "Senior 1": pg.screenshot(path=os.path.join(sys.argv[1], "senior-math-%d.png" % width))
                pg.context.close()
        for path in PAGES:
            pg = visit(person("Senior 1"), path)
            S.check("Senior 1 is sent from %s to /math/" % path, pg.evaluate("location.pathname") == "/math/"); pg.context.close()
        for name, who in (("signed out", None), ("Prep 3", person("Prep 3")), ("teacher", person("Senior 1", "teacher")), ("owner", person("Senior 1", "admin"))):
            pg = visit(who, "/math/")
            S.check("%s: the Math page still shows Prep 3" % name, "Prep 3" in pg.inner_text(".lede") and pg.locator('.lesson-card[href*="preparatory"]').is_visible() and not pg.locator(".senior-empty").is_visible()); pg.context.close()
            pg = visit(who, GRADE)
            S.check("%s: the Prep 3 page opens" % name, pg.evaluate("location.pathname") == GRADE); pg.context.close()
        pg = visit(person("Senior 1"), "/science/")
        S.check("Science is untouched for a Senior", "Prep 3" in pg.inner_text("body")); pg.context.close()
        pg = visit(person("Senior 1"), "/")
        S.check("home page: the Math card doesn't mention Prep", not PREP.search(pg.inner_text('a[data-subject="math"]')))
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (S.passed, S.failed))
    sys.exit(1 if S.failed else 0)


if __name__ == "__main__":
    main()
