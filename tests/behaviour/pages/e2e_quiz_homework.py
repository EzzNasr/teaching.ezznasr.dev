"""A student takes a quiz to the end, photographs a written answer, hands in homework and reads "my results"."""
import re

from _site import run, button, photo


def mcq_quiz(t):
    with t.step("a student takes a three question quiz to the end and sees 2 out of 3 with the right answer to the missed one"):
        page = t.open("/%s/quiz" % t.lessons["locked"], who="hana")
        button(page, "begin quiz").click()
        for n, answer in enumerate(["Web pages", "A plug", "encrypted"], 1):
            t.see(page, "Question %d of 3" % n)
            button(page, answer).click()
            button(page, "next" if n < 3 else "submit").click()
        t.see(page, re.compile(r"2 / 3"))
        t.see(page, "67%")
        t.see(page, re.compile("correct answer:?", re.I))
        t.see(page, "A URL")
        t.see(page, "You can close this page now.")
        saved = t.rows("QuizResults", name="Hana Tarek")
        assert len(saved) == 1 and (saved[0]["score"], saved[0]["total"]) == (2, 3), "saved: %s" % saved

    with t.step("her results page shows the average, the missed question, her answer and the right one, in English too"):
        page = t.open("/dashboard/student.html", who="hana")
        button(page, "English").click()
        t.see(page, "Hi, Hana Tarek")
        t.see(page, "67%")
        t.see(page, "1 question worth another look")
        t.see(page, re.compile("Web Applications"))
        t.see(page, "Which one is a web address?")
        t.see(page, "A plug")
        t.see(page, "A URL")

    with t.step("another student's results page shows none of those answers"):
        page = t.open("/dashboard/student.html", who="nour")
        button(page, "English").click()
        t.see(page, "Hi, Nour Samir")
        t.not_see(page, "67%")
        t.not_see(page, "Hana Tarek")


def written_quiz(t):
    with t.step("a written question takes a photo, can be removed and added again, and is then waiting for the teacher"):
        page = t.open("/%s/quiz" % t.lessons["open"], who="omar")
        button(page, "begin quiz").click()
        button(page, "long").click()
        button(page, "next").click()
        t.see(page, "Explain what a firewall does.")
        for again in (False, True):
            with page.expect_file_chooser() as chooser:
                button(page, "From gallery").click()
            chooser.value.set_files(photo())
            button(page, "Remove").wait_for()
            if not again:
                button(page, "Remove").click()
                button(page, "Remove").wait_for(state="hidden")
        button(page, "submit quiz").click()
        t.see(page, "1 answer waiting for your teacher to grade")
        t.see(page, re.compile("pending grading", re.I))
        t.see(page, "[1 photo]")
        t.wait_rows(page, "WrittenAnswers", "the photo saved", student_id="01000000003")
        saved = t.rows("WrittenAnswers", student_id="01000000003")[0]
        assert saved["drive_file_id"] and len(str(saved["image_ids"]).split(",")) == 1, saved


def homework(t):
    with t.step("a student hands in typed homework and is told it was received"):
        page = t.open("/%s/assignment" % t.lessons["locked"], who="nour")
        page.get_by_role("textbox", name=re.compile("assignment", re.I)).or_(page.locator("textarea")).first.fill("My homework about web pages")
        button(page, "submit assignment").click()
        t.see(page, "Received")
        row = t.wait_rows(page, "Submissions", "the homework saved", name="Nour Samir")[0]
        assert row["text"] == "My homework about web pages" and row["lesson_path"] == t.lessons["locked"], row

    with t.step("graded homework is marked at once, counts written answers without a photo and can be tried again"):
        page = t.open("/programming/baccalaureate/grade-1-secondary/chapter-1-lesson-1-information-and-media/assignment", who="nour")
        page.locator("select").first.wait_for()
        for box in page.locator("select").all():
            box.select_option(index=1)
        button(page, "submit assignment").click()
        t.see(page, "4 / 14")
        t.see(page, "29% correct")
        t.see(page, "No photo was attached for 7 written answers")
        button(page, "Submit another attempt").wait_for()
        rows = t.wait_rows(page, "Submissions", "the graded homework saved", name="Nour Samir", submission_type="graded")
        assert (rows[0]["score"], rows[0]["total"]) == (4, 14), rows


run(mcq_quiz, written_quiz, homework)
