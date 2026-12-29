"""The owner's other pages: packages, revenue, team, centre exams, wrong questions, support, messages, requirements, summary."""
import re

from _site import run, button, card


def owner(t, name):
    return t.open("/dashboard/%s" % name, who="owner")


def packages(t):
    with t.step("the basic subscriptions are listed with their prices, and a new price is saved and shown"):
        page = owner(t, "packages.html")
        t.see(page, "Senior 1 Programming")
        t.see(page, "كل الفصول (الأساس لأي فصل)")
        t.see(page, "لسه مفيش باقات.")
        button(page, re.compile("^تعديل$")).click()
        page.get_by_role("spinbutton").or_(page.get_by_label(re.compile("السعر بالجنيه"))).filter(visible=True).first.fill("275")
        button(page, re.compile("^حفظ$")).click()
        t.see(page, re.compile("275"))
        assert "275" in str(t.rows("SubCards")), t.rows("SubCards")

    with t.step("a new package is saved with its grade, price and lessons and appears in the list"):
        page = owner(t, "packages.html")
        button(page, "باقة جديدة").click()
        page.get_by_role("combobox", name=re.compile("المادة والصف")).select_option(label="Senior 1 Programming")
        page.get_by_label(re.compile("اسم الباقة")).fill("Invented revision pack")
        page.get_by_label(re.compile("^السعر بالجنيه")).filter(visible=True).first.fill("180")
        page.get_by_role("checkbox", name=re.compile("Chapter 3 Lesson 1")).check()
        button(page, re.compile("^حفظ$")).click()
        t.see(page, "Invented revision pack")
        row = t.wait_rows(page, "Packages", "the package saved", name="Invented revision pack")[0]
        assert str(row["price"]) == "180" and "chapter-3-lesson-1" in str(row), row


def money(t):
    with t.step("revenue shows the waiting payments and saves the platform share"):
        page = owner(t, "revenue.html")
        page.get_by_role("link", name=re.compile("دفعتين مستنية موافقتك")).wait_for()
        t.see(page, "Chapter 3 Lesson 1 – Web Applications")
        page.get_by_label("قيمة النسبة").fill("10")
        button(page, "احفظ النسبة").click()
        t.see(page, "اتحفظت نسبة المنصة.")
        t.see(page, "نسبة المنصة: 10%")
        t.see(page, "Karim Teacher")

    with t.step("teacher stats list every teacher with their scope"):
        page = owner(t, "teacher-stats.html")
        for words in ["Mona Teacher", "Karim Teacher", "You (owner)", "math", "programming"]:
            t.see(page, words)


def team(t):
    with t.step("the team page lists owner, teachers and the assistant"):
        page = owner(t, "team.html")
        for words in ["The Owner", "Mona Teacher", "Karim Teacher", "Laila Helper"]:
            t.see(page, words)

    with t.step("an assistant is added by phone number, and removed again after asking"):
        page = owner(t, "team.html")
        button(page, "ضيف حد للفريق").click()
        page.get_by_label("رقم الموبايل").or_(page.get_by_placeholder("رقم الموبايل")).filter(visible=True).first.fill("01000000005")
        button(page, "ضيفه مساعد").click()
        t.wait_rows(page, "Students", "the new assistant saved", phone="01000000005", role="assistant")
        button(card(page, "01000000005", "شيل الصلاحية"), "شيل الصلاحية").click()
        page.wait_for_timeout(300)
        yes = page.get_by_role("button", name=re.compile("^(أيوه|نعم|شيله)")).filter(visible=True)
        if yes.count():
            yes.first.click()
        t.wait_until(page, lambda: t.rows("Students", phone="01000000005")[0]["role"] != "assistant", "the assistant removed")


def centre(t):
    with t.step("a paper exam is recorded for a student by ticking what was wrong"):
        page = owner(t, "centre.html")
        page.get_by_label("SUBJECT").or_(page.locator("select").first).first.select_option(label="Programming")
        button(page, re.compile("^All$")).click()
        exam = page.get_by_role("combobox").filter(has=page.locator("option", has_text="Web Applications"))
        exam.select_option(label="Web Applications · 3 questions")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text="Sunday Group")).select_option(label="Sunday Group (4)")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text="Nour Samir")).select_option(label="Nour Samir")
        page.get_by_role("checkbox", name="Question 2 wrong").check()
        t.see(page, "2 / 3")
        button(page, "Save result").click()
        row = t.wait_rows(page, "QuizResults", "the centre result saved", name="Nour Samir")[0]
        assert (row["score"], row["total"]) == (2, 3) and str(row["dedupe_key"]).startswith("centre:"), row


def wrong(t):
    with t.step("wrong questions shows the missed question with how many missed it, and the filters"):
        page = owner(t, "wrong-questions.html")
        t.see(page, "Which one is a web address?")
        t.see(page, re.compile(r"عدد الأسئلة: \d"))
        page.get_by_label(re.compile("^المادة")).select_option(label="البرمجة")
        t.see(page, "Which one is a web address?")


def support(t):
    with t.step("the support number is saved"):
        page = owner(t, "support.html")
        t.see(page, "لسه مفيش رقم.")
        page.get_by_label("رقم الواتساب").fill("01000000077")
        button(page, "احفظ").click()
        t.see(page, "اتحفظ.")
        page = owner(t, "support.html")
        assert page.get_by_label("رقم الواتساب").input_value() == "01000000077"

    with t.step("a manual password request shows who asked and the request number, and can be refused"):
        asked = t.api(action="reset_manual", phone="01000000004")
        assert asked.get("ok") and asked.get("ref"), asked
        page = owner(t, "support.html")
        for words in ["Nour Samir", str(asked["ref"]), "01100000004", re.compile(r"مستنيين موافقتك \(1\)")]:
            t.see(page, words)
        button(page, "ارفض").click()
        t.see(page, re.compile(r"مستنيين موافقتك \(0\)"))
        assert t.api(action="reset_status", request=asked["request"]).get("status") == "rejected"


def messages(t):
    with t.step("score messages list the exam's students with their marks and say sending is off"):
        page = owner(t, "my-messages.html")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text="Web Applications")).first.select_option(index=1)
        t.see(page, "إرسال واتساب مقفول دلوقتي")
        t.see(page, "Omar Adel")
        t.see(page, "2 / 3")

    with t.step("the requirements page shows the rules the follow-up uses"):
        page = owner(t, "requirements.html")
        t.see(page, "المطلوبات العامة")
        t.see(page, "مشاهدة الفيديو")
        assert page.get_by_role("spinbutton", name=re.compile("نسبة المشاهدة")).input_value() == "80"

    with t.step("a student summary shows the month's quizzes and homework"):
        page = owner(t, "student-summary.html?student=1000000002")
        t.see(page, "Sara Mahmoud")
        t.see(page, "01100000002")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text="نوفمبر 2026")).select_option(label="نوفمبر 2026")
        t.see(page, "Information Security")
        t.see(page, "Web Applications")


run(packages, money, team, centre, wrong, support, messages)
