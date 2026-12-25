#!/usr/bin/env python3
"""
e2e_wrong_questions.py - dashboard/wrong-questions.html, the owner's list of the questions students miss most, in a real
browser with invented results. Also guards against the page being overwritten by a copy of access.html again (Oct 2026).

    python tests/e2e_wrong_questions.py [folder for screenshots]        (run from tools/quiz-maker-v2)
"""
import json, os, sys, threading
from functools import partial
from http.server import ThreadingHTTPServer
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_support_reset as S

SLUG = "chapter-1-lesson-1"
P3, S1 = "science/preparatory/grade-3-preparatory/" + SLUG, "science/secondary/grade-1-secondary/" + SLUG
STU = [("01000000001", "Mona", ""), ("01000000002", "Omar", ""), ("01000000003", "Laila", ""), ("01000000004", "Old Student", "archived")]


def q(text, ok, mine="wrong pick", **k): return dict({"question": text, "is_correct": ok, "your_answer": mine, "correct_answer": "right pick", "chapter": 1}, **k)


def quiz(i, path, *qs): return {"student_id": STU[i][0].lstrip("0"), "subject": "science", "lesson": SLUG, "lesson_path": path, "questions_json": json.dumps(qs)}


BAD = "<img src=x onerror=window.hacked=1> $x$"
ALL = {"students": [{"phone": p, "display_name": n, "year": "Prep 3", "status": s} for p, n, s in STU],
       "quiz_results": [
           quiz(0, P3, q("Shared", False), q("Retry", False), q("Essay", False, type="written", pending=True)),
           quiz(1, P3, q("Shared", False), q("Essay", False, "text", type="written", awarded=1, max=3)),
           quiz(2, P3, q("Shared", True), q("Essay", True, "text", type="written", awarded=3, max=3)),
           quiz(3, P3, q("Shared", False), q("Only the archived student", False)),
           quiz(0, P3, q("Retry", True)),
           quiz(2, S1, q("Shared", False), q(BAD, False, chapter=2)),
           quiz(1, "", q("Placed nowhere", False)),
           {"student_id": STU[0][0], "subject": "science", "lesson": SLUG, "lesson_path": P3, "questions_json": "not json"}],
       "submissions": [dict(quiz(0, P3), submission_type="graded", answers_json=json.dumps([{"prompt": "HW %02d" % n, "chosen": "", "correct_answer": "z", "is_correct": False, "chapter": 3} for n in range(30)])),
                       dict(quiz(0, P3), submission_type="text", answers_json="")]}


class Back(S.Back):
    fail = False
    def answer(self, p):
        if p.get("action") == "admin_get_all": return {"ok": False, "error": "Busy"} if self.fail else dict(ALL)
        return S.Back.answer(self, p)


def shot(pg, name):
    if len(sys.argv) > 1: pg.screenshot(path=os.path.join(sys.argv[1], "wrong-%s.png" % name))


def main():
    src = open(os.path.join(S.REPO, "dashboard", "wrong-questions.html"), encoding="utf-8").read()
    S.check("the page is not a copy of the access page", "admin_set_" not in src and "admin_grant" not in src and "admin_revoke" not in src)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(S.Quiet, directory=S.REPO)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_port
    owner = {"student_id": "01000000009", "student_name": "Owner", "session_token": "t", "role": "admin", "is_admin": True, "phone": "01000000009", "year": "Senior 1", "parent_phone": "01100000009", "site_v": 99999999}
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def go(width, scheme="light", lang="en", back=None):
            pg = S.page(b, base, back or Back(), width, scheme, owner)
            pg.context.add_init_script("localStorage.setItem('teaching-lang','%s')" % lang)
            pg.goto(base + "/dashboard/wrong-questions.html"); return pg
        pg = go(1280); pg.wait_for_selector("#wq-list"); count = pg.locator("#wq-list details").count(); pg.click("#wq-more")
        first = pg.inner_text("#wq-list details >> nth=0"); texts = pg.evaluate("[...document.querySelectorAll('.wq-t p')].map(p=>p.textContent)")
        S.check("most missed first, counted per student", "Shared" in first and "2/3" in first and "67%" in first, first)
        S.check("the two grades' same-named lessons stay apart", texts.count("Shared") == 2, texts[:8])
        S.check("a later right answer clears the question", "Retry" not in texts)
        S.check("an archived student doesn't count", "Only the archived student" not in texts)
        S.check("question text is never run as code", BAD in texts and not pg.evaluate("window.hacked"), texts[:8])
        pg.click("#wq-list details >> nth=0"); pg.wait_for_selector(".wq-in"); box = pg.inner_text(".wq-in"); shot(pg, "1280-open")
        S.check("open: correct answer, their answers and names", all(w in box for w in ("right pick", "wrong pick", "Mona", "Omar")) and "Laila" not in box, box)
        S.check("25 at a time", count == 25, count)
        S.check("show more brings the rest", pg.locator("#wq-list details").count() == 35 and pg.locator("#wq-more").count() == 0, pg.locator("#wq-list details").count())
        essay = pg.inner_text("details:has(p:text-is('Essay'))")
        S.check("written: waiting for a mark doesn't count, partial marks do", "1/2" in essay, essay)
        pg.select_option("#wq-grade", "Senior 1"); S.check("grade filter", pg.locator("#wq-list details").count() == 2)
        pg.select_option("#wq-chapter", "2"); S.check("chapter filter", pg.locator("#wq-list details").count() == 1)
        pg.select_option("#wq-chapter", ""); pg.select_option("#wq-grade", ""); pg.select_option("#wq-kind", "homework")
        S.check("homework only", pg.inner_text("#wq-count").strip().endswith("30"), pg.inner_text("#wq-count"))
        errs = list(pg.errors)
        for w, sch, lang in ((390, "light", "ar"), (390, "dark", "ar"), (1280, "dark", "ar")):
            p2 = go(w, sch, lang); p2.wait_for_selector("#wq-list"); p2.click("#wq-list details >> nth=0"); shot(p2, "%d-%s" % (w, sch))
            S.check("no sideways scroll at %d %s" % (w, sch), p2.evaluate("document.documentElement.scrollWidth<=innerWidth+1")); errs += p2.errors
        bad = Back(); bad.fail = True; p3 = go(1280, back=bad); p3.wait_for_selector("[role=alert]"); bad.fail = False
        p3.click(".wq-btn"); p3.wait_for_selector("#wq-list"); S.check("a failed load says so and can be tried again", True)
        S.check("no page errors", not errs, errs)
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (S.passed, S.failed))
    sys.exit(1 if S.failed else 0)


if __name__ == "__main__": main()
