"""A teacher's own pages: adding videos, quiz questions and files, the team, the revenue, and nothing of other subjects."""
import re

from _site import run, button, card

NEW_LESSON = "programming/baccalaureate/grade-1-secondary/chapter-1-lesson-1-information-and-media"


def my_lessons(t, who="code"):
    page = t.open("/dashboard/my-lessons.html", who=who)
    page.get_by_role("link", name=re.compile("Lesson 1")).first.wait_for()
    return page


def lesson(t, title, who="code"):
    page = my_lessons(t, who)
    page.get_by_role("link", name=re.compile(title)).first.click()
    page.get_by_role("textbox", name="فيديو الدرس").or_(page.get_by_role("button", name=re.compile("احفظ الأجزاء"))).first.wait_for()
    return page


def unfold(page, title, inside):
    """Opens a folded section of the lesson unless it is already open."""
    page.wait_for_timeout(700)
    if not inside.first.is_visible():
        button(page, title).click()
    inside.first.wait_for()


def own_subject(t):
    with t.step("a programming teacher sees programming lessons only, a math teacher math lessons only"):
        page = my_lessons(t, "code")
        t.see(page, "Chapter 3 Lesson 1 – Web Applications")
        t.see(page, re.compile("برمجة · الصف الأول الثانوي"))
        t.not_see(page, re.compile("رياضيات"))
        page = my_lessons(t, "math")
        t.see(page, "Unit 1 – Lesson 1")
        t.not_see(page, "Chapter 3 Lesson 1 – Web Applications")

    with t.step("another subject's lesson cannot be opened by its address"):
        page = t.open("/dashboard/my-lessons.html?lesson=" + t.lessons["math"].replace("/", "%2F"), who="code")
        page.get_by_role("link", name=re.compile("Web Applications")).first.wait_for()
        t.not_see(page, "Unit 1 – Lesson 1")


def videos(t):
    with t.step("a video link saved for a lesson is stored for that lesson and starts locked"):
        page = lesson(t, "Chapter 1 Lesson 1")
        box = page.get_by_role("textbox", name="فيديو الدرس")
        box.fill("https://youtu.be/GGGGGGGGGGG")
        button(page, re.compile("^حفظ$")).click()
        t.see(page, "اتحفظ. مقفول للطلاب لحد ما تفتحه.")
        row = t.wait_rows(page, "Videos", "the video saved", lesson=NEW_LESSON, slot="lesson")[0]
        assert "GGGGGGGGGGG" in row["embed_url"] and str(row["locked"]) == "True", row
        page = lesson(t, "Chapter 1 Lesson 1")
        assert "GGGGGGGGGGG" in page.get_by_role("textbox", name="فيديو الدرس").input_value()

    with t.step("emptying the box and saving takes the video off"):
        page = lesson(t, "Chapter 1 Lesson 1")
        page.get_by_role("textbox", name="فيديو الدرس").fill("")
        button(page, re.compile("^حفظ$")).click()
        t.see(page, "اتشال الفيديو.")
        t.wait_until(page, lambda: not t.rows("Videos", lesson=NEW_LESSON), "the video removed")

    with t.step("a video is split into two named parts and both are stored in order"):
        page = lesson(t, "Chapter 1 Lesson 1")
        button(page, "قسّم فيديو الدرس على أجزاء").click()
        for n, (name, vid) in enumerate([("First half", "HHHHHHHHHHH"), ("Second half", "IIIIIIIIIII")], 1):
            page.get_by_role("textbox", name="اسم الجزء %d" % n).fill(name)
            page.get_by_role("textbox", name="لينك الجزء %d" % n).fill("https://youtu.be/" + vid)
        button(page, "احفظ الأجزاء").click()
        rows = t.wait_until(page, lambda: len(t.rows("Videos", lesson=NEW_LESSON)) == 2 and t.rows("Videos", lesson=NEW_LESSON), "two parts saved")
        assert [r["title"] for r in rows] == ["First half", "Second half"] and "IIIIIIIIIII" in rows[1]["embed_url"], rows


def quiz(t):
    with t.step("the saved quiz questions are shown, and a new one is added after them"):
        page = lesson(t, "Chapter 3 Lesson 1")
        unfold(page, "أسئلة الكويز", page.get_by_role("button", name="+ اختيار من متعدد"))
        texts = page.get_by_role("textbox", name="نص السؤال")
        t.wait_until(page, lambda: texts.count() == 3, "three saved questions")
        assert texts.first.input_value() == "What does a web browser show?"
        button(page, "+ اختيار من متعدد").click()
        texts.nth(3).fill("Which tag makes a link?")
        options = page.get_by_role("textbox", name=re.compile("^اختيار [12]$"))
        options.nth(options.count() - 2).fill("a")
        options.nth(options.count() - 1).fill("p")
        ticks = page.get_by_role("checkbox", name="إجابة صح")
        ticks.nth(ticks.count() - 2).check()
        button(page, "احفظ الأسئلة").click()
        t.wait_until(page, lambda: "Which tag makes a link?" in str(t.rows("QuizContent", lesson=t.lessons["locked"])), "the question saved")
        got = t.api(action="get_quiz", lesson=t.lessons["locked"])
        assert len(got["quiz"]["questions"] if "quiz" in got else got["questions"]) == 4, got

    with t.step("a student is then asked four questions"):
        page = t.open("/%s/quiz" % t.lessons["locked"], who="hana")
        button(page, "begin quiz").click()
        t.see(page, "Question 1 of 4")


def files(t):
    with t.step("a file uploaded to a lesson appears there and on the lesson page"):
        page = lesson(t, "Chapter 3 Lesson 1")
        chooser = page.get_by_label("اختار ملف · صفحة الدرس")
        unfold(page, "الملفات", chooser)
        chooser.set_input_files({"name": "notes.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4\n% invented\n"})
        page.get_by_role("textbox", name="اسم الملف · صفحة الدرس").fill("Invented notes")
        button(page, "ارفع").click()
        t.see(page, "Invented notes")
        page = t.open("/%s/" % t.lessons["locked"], who="omar")
        t.see(page, "Invented notes")


def team(t):
    with t.step("a teacher adds an assistant by phone and removes him again"):
        r = t.api(action="register_student", phone="01000000060", password_hash="0" * 64, display_name="Invented Aide", year="Senior 2", parent_phone="01100000060")
        assert r.get("ok"), r
        page = t.open("/dashboard/my-team.html", who="code")
        t.see(page, "لسه مفيش مساعدين.")
        page.get_by_label("رقم موبايل المساعد").fill("01000000060")
        button(page, "ضيفه مساعد").click()
        t.wait_rows(page, "Students", "the assistant saved", phone="01000000060", role="assistant")
        t.see(page, "Invented Aide")
        button(card(page, "Invented Aide", re.compile("شيل")), re.compile("شيل")).click()
        page.wait_for_timeout(300)
        yes = page.get_by_role("button", name=re.compile("^(أيوه|نعم)")).filter(visible=True)
        if yes.count():
            yes.first.click()
        t.wait_until(page, lambda: t.rows("Students", phone="01000000060")[0]["role"] != "assistant", "the assistant removed")

    with t.step("the Telegram link is offered to a teacher who has not connected it"):
        page = t.open("/dashboard/my-team.html", who="code")
        t.see(page, "مش متوصّل.")
        button(page, "اربط التليجرام").wait_for()


def revenue(t):
    with t.step("a teacher's revenue shows his own sales only"):
        page = t.open("/dashboard/my-revenue.html", who="code")
        t.see(page, "Chapter 3 Lesson 1")
        t.see(page, re.compile("برمجة · الصف الأول الثانوي"))
        t.not_see(page, re.compile("رياضيات"))
        page = t.open("/dashboard/my-revenue.html", who="math")
        t.see(page, "لسه مفيش مشتريات.")
        t.not_see(page, "Omar Adel")
        t.not_see(page, re.compile("برمجة"))


def other_pages(t):
    with t.step("a math teacher's access page lists no programming requests and no programming lessons"):
        page = t.open("/dashboard/access.html", who="math")
        button(page, re.compile("^Requests")).wait_for()
        for words in ["wallet 222222", "Nour Samir", t.lessons["locked"]]:
            t.not_see(page, words)
        button(page, re.compile("^Lessons")).click()
        t.see(page, t.lessons["math"])
        t.not_see(page, t.lessons["locked"])


run(own_subject, videos, quiz, files, team, revenue, other_pages)
