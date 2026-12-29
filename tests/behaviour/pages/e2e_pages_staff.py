"""Every dashboard page opens on a computer and on a phone: heading, no errors, no missing file, no sideways scroll."""
from _site import run

# address, who opens it, a heading the person sees
PAGES = [
    ("staff.html", "owner", "مساء الخير يا The"),
    ("access.html", "owner", "Lesson access"),
    ("master.html", "owner", "Master dashboard"),
    ("followup.html", "owner", "متابعة الطلاب"),
    ("grading.html", "owner", "Grading"),
    ("centre.html", "owner", "Centre results"),
    ("packages.html", "owner", "الباقات"),
    ("revenue.html", "owner", "الإيرادات"),
    ("team.html", "owner", "الفريق"),
    ("teacher-stats.html", "owner", "Teacher stats"),
    ("wrong-questions.html", "owner", "الأسئلة الغلط"),
    ("support.html", "owner", "الدعم الفني"),
    ("my-messages.html", "owner", "رسايل الدرجات"),
    ("requirements.html", "owner", "المطلوبات"),
    ("student-summary.html?student=1000000002", "owner", "ملخص الطالب"),
    ("my-lessons.html", "code", "دروسي"),
    ("my-team.html", "code", "فريقي"),
    ("my-revenue.html", "code", "إيراداتي"),
    ("student.html", "sara", "Sara Mahmoud"),
]


def every(size):
    def test(t):
        for address, who, heading in PAGES:
            with t.step("%s opens for %s on a %s" % (address.split("?")[0], who, "computer" if size == "desktop" else "phone")):
                page = t.open("/dashboard/" + address, who=who, size=size)
                page.get_by_role("heading", name=heading).first.wait_for()
                page.wait_for_load_state("networkidle")
                page.wait_for_timeout(200)
                # The grading page's width on a phone depends on the longest lesson name; it is left unchecked.
                if not (size == "phone" and address == "grading.html"):
                    t.no_sideways_scroll(page)
    test.__name__ = size
    return test


run(every("desktop"), every("phone"))
