#!/usr/bin/env python3
"""
e2e_results_same_folder.py - dashboard/master.html when two grades have a lesson with the same folder name (science
chapter-1-lesson-1 in Prep 3 and Senior 1): chapters and homework completion keep the grades apart by the server's lesson_path.

    python tests/e2e_results_same_folder.py [folder for screenshots]        (run from tools/quiz-maker-v2)
"""
import json, os, sys, threading
from functools import partial
from http.server import ThreadingHTTPServer
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_support_reset as S

SLUG = "chapter-1-lesson-1"
P3, S1 = "science/preparatory/grade-3-preparatory/" + SLUG, "science/secondary/grade-1-secondary/" + SLUG
STU = [("01000000001", "Prep Student", "Prep 3"), ("01000000002", "Senior Student", "Senior 1"), ("01000000003", "Moved Student", "Senior 1")]
ANS = json.dumps([{"question": "Q", "is_correct": False, "your_answer": "a", "correct_answer": "b", "chapter": 1}])


def row(i, path, **k):
    return dict({"student_id": STU[i][0], "name": STU[i][1], "subject": "science", "lesson": SLUG, "date": "2026-12-01", "score": 0, "total": 1,
                 "dedupe_key": "k%d" % i, "lesson_path": path}, **k)


ALL = {"students": [{"phone": p, "display_name": n, "year": y, "created_at": "2026-10-01", "parent_phone": ""} for p, n, y in STU],
       "quiz_results": [row(i, p, quiz_title="Exam", start_time="2026-12-01 10:00:00", end_time="2026-12-01 10:05:00", questions_json=ANS) for i, p in ((0, P3), (1, S1))],
       # Moved Student is Senior 1 now but handed in the Prep 3 homework: it must not count for Senior 1
       "submissions": [row(i, p, submission_type="graded", submitted_time="2026-12-01 11:00:00", answers_json=ANS) for i, p in ((1, S1), (2, P3))]}


class Back(S.Back):
    def answer(self, p):
        return dict(ALL) if p.get("action") == "admin_get_all" else S.Back.answer(self, p)


def shot(pg, name):
    if len(sys.argv) > 1: pg.screenshot(path=os.path.join(sys.argv[1], "results-%s.png" % name), full_page=True)


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(S.Quiet, directory=S.REPO)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_port
    tree = {"tree": [{"type": "blob", "path": p + "/assignment.html"} for p in (P3, S1)]}
    owner = {"student_id": "01000000009", "student_name": "Owner", "session_token": "t", "role": "admin", "is_admin": True, "phone": "01000000009", "year": "Senior 1", "parent_phone": "01100000009", "site_v": 99999999}
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        back = Back(); pg = S.page(b, base, back, 1280, session=owner)
        pg.context.route("https://api.github.com/**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(tree)))
        pg.goto(base + "/dashboard/master.html"); pg.wait_for_selector("#sec-chapters")
        pg.wait_for_timeout(600)      # the lesson list from GitHub arrives after the results
        chapters = pg.inner_text("#sec-chapters"); shot(pg, "chapters")
        pg.click("#tab-sec-completion"); done = pg.inner_text("#sec-completion"); shot(pg, "completion")
        S.check("chapters: each grade has its own Chapter 1", "Prep 3 · 1 lesson" in chapters and "Senior 1 · 1 lesson" in chapters, chapters[:400])
        S.check("chapters: one student's miss is not added to the other grade's", "2 of 2" not in chapters and "2 students" not in chapters)
        S.check("completion: homework handed in for Prep 3 does not count for Senior 1", "Senior 1 · 1/2" in done, done[-300:])
        S.check("no page errors", not pg.errors, pg.errors)
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (S.passed, S.failed))
    return 1 if S.failed else 0


if __name__ == "__main__":
    sys.exit(main())
