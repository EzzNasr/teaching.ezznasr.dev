"""The follow-up page: choosing a group, this week's lesson, attendance, and messages to parents."""
import re
import urllib.parse

from _site import run, button

PAGE = "/dashboard/followup.html"
NAMES = ["Sara Mahmoud", "Omar Adel", "Nour Samir", "Hana Tarek"]


def followup(t, group, who="owner"):
    page = t.open(PAGE, who=who)
    page.get_by_role("tab", name=re.compile(group)).click()
    return page


def student(page, name):
    """One student's row, opened."""
    return page.locator("div, li, article").filter(has=page.get_by_role("button", name=re.compile(name))).last


def save(page):
    button(page, re.compile(r"^Save \(\d+\)")).click()


def groups(t):
    with t.step("the groups are listed with their sizes, and choosing one shows only its students"):
        page = t.open(PAGE, who="owner")
        for name in ["Math Group · 1", "الأحد الجروب · 4", "طلاب غير مصنفين · 3"]:
            page.get_by_role("tab", name=re.compile(name)).wait_for()
        page.get_by_role("tab", name=re.compile("الأحد الجروب")).click()
        for name in NAMES:
            t.see(page, name)
        t.not_see(page, "Ali Fathy")
        page.get_by_role("tab", name=re.compile("Math Group")).click()
        t.see(page, "Ali Fathy")
        t.not_see(page, "Omar Adel")

    with t.step("this week's lesson and the group note are kept after Save"):
        page = followup(t, "الأحد الجروب")
        button(page, "اختيار الدرس").click()
        page.get_by_role("option", name=re.compile("Unit 1 – Lesson 1")).first.click()
        page.get_by_text("ملاحظات الجروب").filter(visible=True).first.click()
        note = page.get_by_role("textbox", name="ملاحظات الجروب")
        note.fill("Bring the booklet")
        button(page, re.compile("^حفظ$")).click()
        page.wait_for_timeout(500)
        if button(page, re.compile(r"^Save \(")).count():
            save(page)
        row = t.wait_rows(page, "GroupSettings", "the settings saved", group="Sunday Group", note="Bring the booklet")[0]
        assert row["current_lesson"] == t.lessons["math"], row
        page = followup(t, "الأحد الجروب")
        t.see(page, "Unit 1 – Lesson 1")

    with t.step("the group reminder is written out ready to copy"):
        page = followup(t, "الأحد الجروب")
        button(page, "رسالة تذكير للجروب").click()
        box = page.get_by_role("dialog")
        t.see(box, "تذكير الجروب")
        t.see(box, "السلام عليكم")
        button(box, "نسخ الرسالة").wait_for()
        button(box, "إغلاق").click()
        box.wait_for(state="hidden")


def attendance(t):
    with t.step("attendance waits for Save, then each student's way of attending is stored"):
        page = followup(t, "Math Group")
        button(page, "Ali Fathy").click()
        page.get_by_role("radio", name="أونلاين").click()
        t.see(student(page, "Ali Fathy"), "لازم يشاهد أونلاين")
        assert not t.rows("Attendance"), "saved before Save"
        save(page)
        t.wait_rows(page, "Attendance", "online saved", phone="01000000006", mode="online")

    with t.step("changing it to the centre opens the videos for free and is stored"):
        page = followup(t, "Math Group")
        button(page, "Ali Fathy").click()
        assert page.get_by_role("radio", name="أونلاين").get_attribute("aria-checked") == "true"
        page.get_by_role("radio", name="سنتر").click()
        t.see(student(page, "Ali Fathy"), "حضر في السنتر")
        save(page)
        t.wait_rows(page, "Attendance", "centre saved", phone="01000000006", mode="center")


def parents(t):
    with t.step("the message to a parent names the child and what is missing, and opens WhatsApp on the parent's number"):
        page = followup(t, "Math Group")
        button(page, "Ali Fathy").click()
        page.get_by_role("radio", name="أونلاين").click()
        save(page)
        t.wait_rows(page, "Attendance", "online saved", phone="01000000006", mode="online")
        button(student(page, "Ali Fathy"), "رسالة مجمّعة لولي الأمر").click()
        box = page.get_by_role("dialog")
        t.see(box, "01100000006")
        text = box.get_by_role("textbox", name="نص الرسالة").input_value()
        for words in ["Ali Fathy", "Unit 1 – Lesson 1", "لم تُشاهَد", "لم يتم حله"]:
            assert words in text, "%r is not in the message: %s" % (words, text)
        link = box.get_by_role("link", name=re.compile("فتح واتساب")).get_attribute("href")
        assert link.startswith("https://wa.me/201100000006?text="), link[:80]
        assert "Ali Fathy" in urllib.parse.unquote(link)
        box.get_by_role("textbox", name="نص الرسالة").fill("A shorter invented message")
        t.wait_until(page, lambda: "A%20shorter%20invented%20message" in box.get_by_role("link", name=re.compile("فتح واتساب")).get_attribute("href"),
                     "the edited text goes to WhatsApp")

    with t.step("recording that the message was sent is saved and shown on the student"):
        page = followup(t, "Math Group")
        button(page, "Ali Fathy").click()
        button(student(page, "Ali Fathy"), "رسالة مجمّعة لولي الأمر").click()
        box = page.get_by_role("dialog")
        before = t.get("/__test/tabs")
        button(box, "سجّل إني بعتّ الرسالة").click()
        t.wait_until(page, lambda: t.rows("ParentNotifications"), "the notification saved (tabs were %s)" % before)
        assert "1000000006" in str(t.rows("ParentNotifications")[0]["student"]), t.rows("ParentNotifications")
        page = followup(t, "Math Group")
        t.see(student(page, "Ali Fathy"), re.compile("تم التواصل|اتبلّغ|مجمّعة"))
        t.not_see(student(page, "Ali Fathy"), "لم يتم التواصل")


def teachers(t):
    with t.step("a math teacher's follow-up has none of the programming students"):
        page = t.open(PAGE, who="math")
        page.get_by_role("tab").first.wait_for()
        page.wait_for_timeout(800)
        for name in NAMES:
            t.not_see(page, name)


run(groups, attendance, parents, teachers)
