"""One of every kind of public page opens on a computer, a phone and the smallest phones without errors, gaps or sideways scroll."""
from _site import run

G1 = "/programming/baccalaureate/grade-1-secondary/"
LESSON = G1 + "chapter-3-lesson-1-web-applications/"
PAGES = [
    ("the home page", "/", None),
    ("a subject page", "/programming/", "Baccalaureate"),
    ("a grade page", G1, None),
    ("a lesson page", LESSON, "Web Applications"),
    ("a quiz page", LESSON + "quiz", "Web Applications"),
    ("a homework page", LESSON + "assignment", "Web Applications"),
    ("the math page", "/math/", "Math"),
    ("the science page", "/science/", None),
    ("the English page", "/english/", None),
    ("the attendance page", "/attend/", ""),
    ("the privacy page", "/privacy/", None),
    ("the get-the-app page", "/app", None),
    ("the offline page", "/offline", None),
]


def every(size):
    word = "computer" if size == "desktop" else size

    def test(t):
        for what, address, heading in PAGES:
            with t.step("%s opens on a %s" % (what, word)):
                page = t.open(address, size=size)
                if heading == "":  # opened without the code from the screen: a message, no heading
                    t.see(page, "Scan the QR on the screen to check in")
                else:
                    head = page.get_by_role("heading", name=heading) if heading else page.get_by_role("heading")
                    head.filter(visible=True).first.wait_for()
                page.wait_for_load_state("networkidle")
                page.wait_for_timeout(200)
                assert len(t.text(page)) > 40, "the page is almost empty: " + t.text(page)
                t.no_sideways_scroll(page)

        with t.step("a page that does not exist says so on a %s and offers the way home" % word):
            before_errors, before_missing = len(t.errors), len(t.notfound)
            page = t.open("/no/such/page", size=size)
            page.get_by_role("heading").filter(visible=True).first.wait_for()
            page.wait_for_load_state("networkidle")
            t.see(page, "404")
            assert page.locator("a[href='/']").filter(visible=True).count(), "no link home"
            t.no_sideways_scroll(page)
            extra = [m for m in t.notfound[before_missing:] if not m.endswith("/no/such/page")]
            assert not extra, "missing files: %s" % extra
            del t.errors[before_errors:]
            del t.notfound[before_missing:]
    test.__name__ = size.replace(" ", "_")
    return test


run(every("desktop"), every("phone"), every("common phone"), every("small phone"))
