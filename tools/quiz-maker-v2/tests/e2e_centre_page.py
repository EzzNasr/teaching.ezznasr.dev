#!/usr/bin/env python3
"""R-CENTRE-2: dashboard/centre.html in a real browser (mock mode): exam and group dropdowns, the student list is the
chosen group's roster, the exam's questions (folded or open) show numbered with their correct answers, ticking or typing
the wrong numbers updates the live score, a written question takes marks (above its max as a bonus), the exam list shows
only "my subjects" by default with a subject dropdown and an Exams / Quizzes / All toggle, grouped by subject and grade in
chapter order, marking updates the page in place (no redraw), recalculating saved results is a dry run first, Save sends exactly the exam / student / date /
wrong qids / marks / note and then moves to the next student, question HTML is shown as text (never markup)."""
import json, os, sys, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, HERE)
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print("SKIP: playwright is not installed")
    sys.exit(0)
from _hermetic import seal   # noqa: E402

fails = 0
def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  " + str(detail)[:300]))
    fails += 0 if ok else 1

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=REPO))
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_address[1]

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1280, "height": 900})
    seal(ctx, allow=(base,))
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(base + "/dashboard/centre.html?mock=1")
    pg.wait_for_selector("#c-exam option[value='math/test/lesson-1']", state="attached")
    vals = lambda: pg.eval_on_selector_all("#c-exam option", "o => o.map(x => x.value).filter(Boolean)")
    check("default: my subjects, exams only (no science, no lesson quiz)", vals() == ["math/test/lesson-1",
          "programming/baccalaureate/grade-2-secondary/chapter-2-general-exam", "programming/baccalaureate/grade-2-secondary/chapter-10-general-exam"], vals())
    groups = pg.eval_on_selector_all("#c-exam optgroup", "o => o.map(x => x.label)")
    check("grouped by subject and grade", groups == ["Math", "Programming · Senior 2"], groups)
    check("subject choices", pg.eval_on_selector_all("#c-subject option", "o => o.map(x => x.value)") == ["mine", "math", "programming", "science", "all"])
    pg.click("#c-kind-quiz")
    check("Quizzes toggle", vals() == ["programming/baccalaureate/grade-2-secondary/chapter-1-lesson-1-intro"], vals())
    pg.select_option("#c-subject", "science"); pg.click("#c-kind-exam")
    check("science exams", vals() == ["science/secondary/grade-1-secondary/ko-exams"], vals())
    pg.select_option("#c-subject", "mine"); pg.click("#c-kind-all")
    check("all kinds, my subjects", len(vals()) == 4, vals())
    check("student list waits for a group", pg.is_disabled("#c-student"))
    pg.select_option("#c-group", "Sat 5pm")
    names = pg.eval_on_selector_all("#c-student option", "o => o.map(x => x.textContent)")
    check("student list = the group's roster", names == ["Choose a student…", "Omar", "Sara"], names)
    pg.select_option("#c-exam", "math/test/lesson-1")
    pg.wait_for_selector("#c-questions .c-q")
    rows = pg.eval_on_selector_all("#c-questions .c-q .c-n", "o => o.map(x => x.textContent)")
    check("questions numbered as printed", rows == ["Q1", "Q2", "Q3", "Q4", "Q5"], rows)
    txt = pg.inner_text("#c-questions")
    check("correct answers shown", "Correct: 4" in txt and "Correct: 2, 3" in txt, txt[:300])
    check("question HTML shown as text", "Pick the primes" in txt and pg.query_selector("#c-questions code") is None)
    check("full marks before anything is ticked", pg.inner_text("#c-score") == "7 / 7", pg.inner_text("#c-score"))
    check("save disabled with no student", pg.is_disabled("#c-save"))
    pg.evaluate("document.getElementById('c-questions').__same = 1")
    pg.fill("#c-quick", "2, 4"); pg.press("#c-quick", "Tab")
    check("typed wrong numbers tick the rows (written wrong = 0)", pg.inner_text("#c-score") == "2 / 7" and len(pg.query_selector_all("#c-questions .c-q.bad")) == 2, pg.inner_text("#c-score"))
    pg.fill("input[aria-label='Marks for question 4']", "3"); pg.press("input[aria-label='Marks for question 4']", "Tab")
    check("written marks count", pg.inner_text("#c-score") == "5 / 7", pg.inner_text("#c-score"))
    pg.fill("input[aria-label='Marks for question 4']", "5"); pg.press("input[aria-label='Marks for question 4']", "Tab")
    check("marks above max kept as a bonus", pg.inner_text("#c-score") == "7 / 7" and "+1 bonus" in pg.inner_text("#c-bonus")
          and pg.input_value("input[aria-label='Marks for question 4']") == "5", pg.inner_text("#c-score"))
    pg.fill("input[aria-label='Marks for question 4']", "3"); pg.press("input[aria-label='Marks for question 4']", "Tab")
    pg.check("input[aria-label='Question 5 right (bonus)']")
    check("a bonus question ticked as right adds to the score, not the total", pg.inner_text("#c-score") == "7 / 7" and "+2 bonus" in pg.inner_text("#c-bonus"), pg.inner_text("#c-score"))
    pg.uncheck("input[aria-label='Question 5 right (bonus)']")
    check("marking updates the page in place (no redraw, scroll and focus kept)", pg.evaluate("document.getElementById('c-questions').__same === 1"))
    pg.click("#c-questions summary")
    check("questions fold", pg.eval_on_selector("#c-questions", "d => !d.open"))
    pg.select_option("#c-student", "0101")
    pg.fill("#c-note", "Revise chapter 1")
    pg.fill("#c-date", "2026-12-14")
    pg.click("#c-save")
    pg.wait_for_selector("#c-msg.c-ok")
    rec = pg.evaluate("window.__lastRecord")
    check("save sends exam, student, date, wrong qids, marks, note",
          rec["lesson"] == "math/test/lesson-1" and rec["student"] == "0101" and rec["date"] == "2026-12-14" and sorted(rec["wrong"]) == ["1", "w4"]
          and rec["marks"] == {"w4": 3} and rec["note"] == "Revise chapter 1", json.dumps(rec))
    check("after save: next student in the roster, marks cleared", pg.eval_on_selector("#c-student", "s => s.value") == "0100" and pg.inner_text("#c-score") == "7 / 7")
    pg.click("#c-remark-card summary")
    pg.click("#c-remark-check")
    pg.wait_for_selector("#c-remark-sum")
    check("recalculate: a dry run first, with examples", "2 of 12 saved results would change" in pg.inner_text("#c-remark-sum")
          and "6/7 → 7/8" in pg.inner_text("#c-remark-ex") and pg.evaluate("window.__lastRemark.apply") is False, pg.inner_text("#c-remark-card"))
    pg.click("#c-remark-apply")
    pg.wait_for_selector("text=Updated 2 saved results")
    check("recalculate: Update writes", pg.evaluate("window.__lastRemark.apply") is True and pg.query_selector("#c-remark-apply") is None)
    check("no page errors", not errs, errs)
    b.close()
srv.shutdown()
print("\n%s" % ("all passed" if not fails else "%d failed" % fails))
sys.exit(1 if fails else 0)
