"""A timed exam: the rules, the clock, a refresh in the middle, time running out, handing in early, and the lock afterwards."""
import json
import re

from _site import run, button, photo

EXAM = "programming/baccalaureate/grade-2-secondary/mid-year-general-exam"
QUESTIONS = [
    {"id": "1", "type": "mcq", "prompt": "Which one is a web address?", "options": ["A plug", "A URL", "A mouse"], "correct": [1]},
    {"id": "2", "type": "truefalse", "prompt": "HTTPS is encrypted", "correct": True},
    {"id": "3", "type": "match", "prompt": "Match them", "options": ["A) Web", "B) Paper"], "marks": 2,
     "rows": [{"label": "HTML", "correct": "A) Web"}, {"label": "Book", "correct": "B) Paper"}]},
    {"qid": "w1", "type": "written", "prompt": "Explain what a firewall does.", "max_marks": 4},
]


WHITE, BLUE, YELLOW = "rgb(255, 255, 255)", "rgb(29, 78, 216)", "rgb(253, 224, 71)"
GREEN, RED, GREY = "rgb(21, 128, 61)", "rgb(185, 28, 28)", "rgb(203, 213, 225)"


def colour_of(cell):
    return cell.evaluate("e => getComputedStyle(e).backgroundColor")


def save_exam(t, minutes=30):
    me = t.login("owner")
    r = t.api(action="admin_set_quiz_content", lesson=EXAM, student_id=me["student_id"], session_token=me["session_token"],
              content_json=json.dumps({"title": "Mid-Year Exam", "subject": "programming", "lesson": EXAM.split("/")[-1],
                                       "time_limit_min": minutes, "questions": QUESTIONS}))
    assert r.get("ok"), r


def kept(t, who, size="desktop"):
    """A browser that stays open from one step to the next (a step closes the ones it opened)."""
    ctx = t.context(who, size)
    t.contexts.remove(ctx)
    return ctx


def clock(page):
    return page.locator("#qz-clock [role=timer]").inner_text()


def add_photo(page):
    with page.expect_file_chooser() as chooser:
        button(page, "From gallery").click()
    chooser.value.set_files(photo())
    button(page, "Remove").wait_for()


def time_runs_out(t):
    save_exam(t)
    ctx = kept(t, "sara", "phone")
    with t.step("before the start the student reads the rules and sees no question and no clock"):
        page = t.open("/%s/quiz" % EXAM, ctx=ctx)
        t.see(page, re.compile("30 minutes · 4 questions"))
        t.see(page, re.compile("only once"))
        t.see(page, re.compile("محاولة واحدة"))
        t.not_see(page, "Which one is a web address?")
        assert page.locator("#qz-clock").count() == 0 and not t.rows("ExamStarts")
        t.no_sideways_scroll(page)

    with t.step("Start shows the first question and a clock that counts down and stays in view"):
        button(page, "Start the exam").click()
        t.see(page, "Question 1 of 4")
        assert re.match(r"(30:00|29:\d\d)$", clock(page)), clock(page)
        ctx.clock.fast_forward("02:00")
        page.wait_for_timeout(700)
        assert re.match(r"2[78]:\d\d$", clock(page)), clock(page)
        page.evaluate("window.scrollTo(0, 400)")
        assert page.locator("#qz-clock").bounding_box()["y"] >= 0, "the clock scrolled away"
        t.no_sideways_scroll(page)

    with t.step("a question can be skipped, and the list of questions shows which are answered and jumps to one"):
        button(page, "A URL").click()
        button(page, "Next").click()
        button(page, "Next").click()
        t.see(page, "Question 3 of 4")
        button(page, "Bookmark").click()
        for n, words, colour in ((1, "answered", BLUE), (2, "not answered", WHITE), (3, "not answered, bookmarked", YELLOW)):
            cell = button(page, re.compile("^Question %d, %s$" % (n, words)))
            assert colour_of(cell) == colour, (n, colour_of(cell))
        button(page, re.compile("Question 4, not answered")).click()
        t.see(page, "Explain what a firewall does.")
        add_photo(page)

    with t.step("a refresh goes back to the same question, with the answers, the photo and the server's clock"):
        page.reload()
        t.see(page, "Question 4 of 4")
        button(page, "Remove").wait_for()
        button(page, re.compile("^Question 3, not answered, bookmarked$")).wait_for()
        button(page, re.compile("^Question 4, answered$")).wait_for()
        assert re.match(r"(29|30):\d\d$", clock(page)), "the server's time has hardly moved: " + clock(page)
        assert len(t.rows("ExamStarts")) == 1

    with t.step("at zero the answers and the photo are sent without a tap, and the exam is locked"):
        ctx.clock.fast_forward("31:00")
        t.see(page, re.compile("this exam is now locked"), timeout=20000)
        t.see(page, "1 / 4")
        t.see(page, re.compile("1 answer waiting for your teacher"))
        saved = t.rows("QuizResults", lesson_path=EXAM)
        assert len(saved) == 1 and (saved[0]["score"], saved[0]["total"]) == (1, 4), saved
        assert len(t.rows("WrittenAnswers", lesson=EXAM)) == 1
        for n, words, colour in ((1, "right", GREEN), (2, "wrong", RED), (4, "waiting for your teacher", GREY)):
            cell = button(page, re.compile("^Question %d, %s$" % (n, words)))
            assert colour_of(cell) == colour, (n, colour_of(cell))
        t.no_sideways_scroll(page)
        assert page.locator("#qz-clock").count() == 0
        assert button(page, "Try again").count() == 0

    with t.step("opening it again shows the result, never a new start"):
        page = t.open("/%s/quiz" % EXAM, ctx=ctx)
        t.see(page, re.compile("this exam is now locked"))
        t.see(page, "1 / 4")
        assert button(page, "Start the exam").count() == 0


def hand_in_early(t):
    with t.step("finishing early says how many are not answered, can go back, and hands in only after the second tap"):
        page = t.open("/%s/quiz" % EXAM, who="nour")
        button(page, "Start the exam").click()
        button(page, "A URL").click()
        button(page, "Finish and hand in").click()
        t.see(page, "3 questions not answered yet")
        assert not t.rows("QuizResults", name="Nour Samir", lesson_path=EXAM)
        button(page, "Keep solving").click()
        t.see(page, "Question 1 of 4")
        button(page, "Next").click()
        button(page, "True").click()
        button(page, "Next").click()
        for i, box in enumerate(page.locator("select").all()):
            box.select_option(["A) Web", "B) Paper"][i])
        button(page, "Next").click()
        button(page, "Finish").click()
        t.see(page, "1 question not answered yet")
        button(page, "Hand in the exam").click()
        t.see(page, "4 / 4")
        t.see(page, re.compile("this exam is now locked"))


def closed_page(t):
    ctx = kept(t, "omar")
    with t.step("a page closed before the end sends what was answered when it is opened after the time"):
        page = t.open("/%s/quiz" % EXAM, ctx=ctx)
        button(page, "Start the exam").click()
        button(page, "A URL").click()
        page.close()
        t.get("/__test/wait?minutes=40")
        page = t.open("/%s/quiz" % EXAM, ctx=ctx)
        t.see(page, re.compile("this exam is now locked"), timeout=20000)
        assert str(t.rows("ExamStarts")[-1]["late_min"]) in ("10", "11"), t.rows("ExamStarts")

    with t.step("with nothing on the device it says the time is up and the exam is locked"):
        page = t.open("/%s/quiz" % EXAM, who="hana")
        button(page, "Start the exam").click()
        t.see(page, "Question 1 of 4")
        t.get("/__test/wait?minutes=40")
        page = t.open("/%s/quiz" % EXAM, who="hana")
        t.see(page, re.compile("Time is up: this exam is locked"))
        assert not t.rows("QuizResults", name="Hana Tarek", lesson_path=EXAM)


if __name__ == "__main__":
    run(time_runs_out, hand_in_early, closed_page)
