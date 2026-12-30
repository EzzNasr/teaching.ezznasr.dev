"""Marking a written answer, and the owner's results page: whose students, filters, opening one result."""
import re

from _site import run, button

SUBMITTED = "c:seed-quiz-sara-1"


def results_page(t, who="owner"):
    page = t.open("/dashboard/master.html", who=who)
    button(page, "Everyone").wait_for()
    return page


def stat(page, label):
    """The big number above a label such as "Quiz attempts"."""
    text = re.sub(r"\s+", " ", page.locator("body").inner_text())
    found = re.search(label + r" (\S+)", text, re.I)
    return found.group(1) if found else None


def count(page, tab):
    """The number on a section tab, which follows the filters."""
    return "".join(c for c in button(page, re.compile("^" + tab)).inner_text() if c.isdigit())


def results(t):
    with t.step("the owner starts on his own subjects and can look at everyone"):
        page = results_page(t)
        t.see(page, "Signed in as The Owner")
        assert stat(page, "Quiz attempts") == "0", stat(page, "Quiz attempts")
        button(page, "Everyone").click()
        t.wait_until(page, lambda: stat(page, "Quiz attempts") == "2", "both quiz attempts counted")
        assert (stat(page, "Average score"), stat(page, "Submissions")) == ("75%", "1")

    with t.step("choosing a student and a year narrows the numbers, and Clear filters brings them back"):
        page = results_page(t)
        button(page, "Everyone").click()
        who = page.get_by_role("combobox").filter(has=page.locator("option", has_text="All students"))
        who.select_option(label="Sara Mahmoud")
        t.wait_until(page, lambda: count(page, "Quiz attempts") == "1", "only Sara's attempt")
        button(page, "Clear filters").click()
        t.wait_until(page, lambda: count(page, "Quiz attempts") == "2", "both again")
        button(page, "Prep 3").click()
        t.wait_until(page, lambda: stat(page, "Quiz attempts") == "0", "no Prep 3 attempts")
        button(page, "Senior 1").click()
        t.wait_until(page, lambda: stat(page, "Quiz attempts") == "2", "Senior 1 attempts")

    with t.step("opening one quiz attempt shows the question, what the student chose and the right answer"):
        page = results_page(t)
        button(page, "Everyone").click()
        button(page, re.compile("^Quiz attempts")).click()
        t.see(page, "Information Security")
        t.see(page, "Sara Mahmoud —")
        t.see(page, "waiting for grading")
        page.get_by_text("Omar Adel —").filter(visible=True).first.click()
        t.see(page, "Omar Adel —")
        t.see(page, "Which one is a web address?")
        t.see(page, "A plug")
        t.see(page, "A URL")

    with t.step("Most missed lists the wrong answer, not the written one still waiting for a mark"):
        page = results_page(t)
        button(page, "Everyone").click()
        button(page, re.compile("^Most missed")).click()
        missed = page.locator("#sec-missed")
        t.wait_until(page, lambda: "Which one is a web address?" in missed.inner_text(), "the missed question is listed")
        assert "Explain" not in missed.inner_text(), missed.inner_text()

    with t.step("submissions, students and the assignment table list what was handed in"):
        page = results_page(t)
        button(page, "Everyone").click()
        button(page, re.compile("^Submissions")).click()
        t.see(page, "Web Applications")
        t.see(page, "Sara Mahmoud —")
        button(page, re.compile("^Students$")).click()
        t.see(page, "01100000002")
        t.see(page, "Hana Tarek")
        button(page, "Assignment completion").click()
        t.see(page, re.compile("Web Applications", re.I))
        t.not_see(page, "No assignment.html files found")

    with t.step("a programming teacher's results page lists the students who bought or solved his lessons, with their work"):
        page = t.open("/dashboard/master.html", who="code")
        t.see(page, "Signed in as Karim Teacher")
        t.wait_until(page, lambda: stat(page, "Students") == "4", "four students")
        assert (stat(page, "Quiz attempts"), stat(page, "Submissions")) == ("2", "1")
        button(page, re.compile("^Students$")).click()
        for name in ["Omar Adel", "Nour Samir", "Hana Tarek", "Sara Mahmoud"]:
            t.see(page, name)
        t.not_see(page, "Ali Fathy")

    with t.step("a math teacher's results page has no programming student work"):
        page = t.open("/dashboard/master.html", who="math")
        t.see(page, "Signed in as Mona Teacher")
        page.wait_for_timeout(800)
        for words in ["Sara Mahmoud", "Omar Adel", "Which one is a web address?"]:
            t.not_see(page, words)


def grading(t):
    def page_of(who):
        page = t.open("/dashboard/grading.html", who=who)
        return page

    with t.step("the waiting written answer shows the student, the photo area and the model answer"):
        page = page_of("owner")
        page.get_by_role("spinbutton").wait_for()
        t.see(page, "Sara Mahmoud")
        t.see(page, "It filters traffic.")
        button(page, re.compile("^pending 1")).wait_for()

    with t.step("a teacher of another subject has nothing to grade"):
        page = page_of("math")
        t.see(page, "Nothing waiting for grading")
        t.not_see(page, "Sara Mahmoud")

    with t.step("a mark is only sent when Save is pressed, then it is stored with the note and the quiz score grows"):
        page = page_of("owner")
        page.get_by_role("spinbutton").fill("4")
        page.get_by_role("textbox", name=re.compile("note", re.I)).or_(page.get_by_placeholder("Note for the student (optional)")).first.fill("Good, mention rules")
        button(page, "Stage & next").click()
        t.see(page, "Staged. Use Save at the bottom to send.")
        assert t.rows("WrittenAnswers", submission_id=SUBMITTED)[0]["awarded"] == "", "saved before Save"
        button(page, "Save (1)").click()
        t.see(page, "Nothing waiting for grading")
        button(page, re.compile("^graded 1")).wait_for()
        row = t.wait_rows(page, "WrittenAnswers", "the mark saved", submission_id=SUBMITTED, awarded=4)[0]
        assert (row["max"], row["note"]) == (5, "Good, mention rules"), row
        score = t.rows("QuizResults", name="Sara Mahmoud")[0]
        assert (score["score"], score["total"]) == (5, 6), score

    with t.step("the student then reads her mark and the teacher's note"):
        page = t.open("/dashboard/student.html", who="sara")
        button(page, "English").click()
        t.see(page, "83%")
        t.see(page, re.compile(r"4\s*/\s*5"))
        t.see(page, "Good, mention rules")


run(results, grading)
