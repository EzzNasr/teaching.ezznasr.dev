"""The Arabic / English switch and the light / dark switch change what a person sees and are remembered."""
from _site import run

LESSON = "/programming/baccalaureate/grade-1-secondary/chapter-3-lesson-1-web-applications/"


def settled(page):
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(300)


def direction(page):
    return page.evaluate("getComputedStyle(document.body).direction")


def background(page):
    """How light the page looks behind the text, 0 (black) to 255 (white)."""
    return page.evaluate("""() => {
      for (const el of [document.body, document.documentElement]) {
        const n = getComputedStyle(el).backgroundColor.match(/[\\d.]+/g).map(Number);
        if (n.length < 4 || n[3] > 0) return (n[0] + n[1] + n[2]) / 3;
      }
      return 255;
    }""")


def language(t):
    with t.step("a student switches her page to English and back, and the choice survives a reload"):
        page = t.open("/dashboard/student.html", who="sara")
        t.see(page, "كويزات اتحلّت")
        assert direction(page) == "rtl"
        page.get_by_role("button", name="Switch to English").click()
        t.see(page, "Quizzes taken")
        assert direction(page) == "ltr"
        page.reload()
        settled(page)
        t.see(page, "Quizzes taken")
        t.not_see(page, "كويزات اتحلّت")
        page.get_by_role("button", name="العربية").or_(page.get_by_text("العربية", exact=True)).filter(visible=True).first.click()
        t.see(page, "كويزات اتحلّت")
        assert direction(page) == "rtl"

    with t.step("the owner switches the staff pages to English, and the next staff page is in English too"):
        page = t.open("/dashboard/staff.html", who="owner")
        settled(page)
        t.see(page, "شغل النهارده")
        page.get_by_role("button", name="EN", exact=True).click()
        t.see(page, "Lessons and questions")
        t.not_see(page, "شغل النهارده")
        page.get_by_role("link", name="Follow-up").first.click()
        settled(page)
        t.see(page, "Lessons and questions")
        t.not_see(page, "شغل النهارده")
        assert direction(page) == "ltr"
        page.get_by_role("button", name="ع", exact=True).click()
        t.see(page, "الدروس والأسئلة")
        assert direction(page) == "rtl"


def theme(t):
    for where, who in ((LESSON, None), ("/dashboard/student.html", "sara"), ("/dashboard/staff.html", "owner")):
        name = {None: "a lesson page", "sara": "the student's page", "owner": "the staff pages"}[who]
        with t.step("dark mode on %s darkens it, survives a reload, and can be switched off" % name):
            page = t.open(where, who=who)
            settled(page)
            assert background(page) > 180, "starts dark: %s" % background(page)
            dark = {None: "Switch to dark mode", "sara": "التبديل للوضع الداكن", "owner": "Dark"}[who]
            page.get_by_role("button", name=dark, exact=True).click()
            t.wait_until(page, lambda: background(page) < 90, "the page turns dark")
            page.reload()
            settled(page)
            assert background(page) < 90, "the dark choice was forgotten"
            if who == "owner":
                page.get_by_role("button", name="Light", exact=True).click()
            elif who == "sara":
                page.locator("button[aria-pressed='true']").filter(visible=True).first.click()
            else:
                page.get_by_role("button", name="Switch to light mode").click()
            t.wait_until(page, lambda: background(page) > 180, "the page turns light again")

    with t.step("dark mode chosen on a lesson is also on when the home page is opened"):
        ctx = t.context()
        page = t.open(LESSON, ctx=ctx)
        page.get_by_role("button", name="Switch to dark mode").click()
        page.goto(t.base + "/")
        settled(page)
        page.get_by_role("button", name="Switch to light mode").wait_for()
        assert background(page) < 90, background(page)


run(language, theme)
