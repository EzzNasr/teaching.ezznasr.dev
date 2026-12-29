"""The owner's lesson access page: payment requests, access by hand, revoking, locks, quiz gate, groups, bulk access."""
import re

from _site import run, button, card

PAGE = "/dashboard/access.html"


def access(t):
    page = t.open(PAGE, who="owner")
    button(page, re.compile(r"^Requests")).wait_for()
    return page


def tab(page, name):
    button(page, re.compile("^" + name)).click()


def save(page, n=1):
    """Locks and group changes wait in a bar until Save is pressed."""
    button(page, re.compile(r"^Save \(%d\)" % n)).click()


def can_watch(t, who, lesson):
    s = t.login(who)
    return bool(t.api(action="get_video", lesson=lesson, slot="lesson", student_id=s["student_id"], session_token=s["session_token"]).get("embed_url"))


def payments(t):
    with t.step("waiting payment requests are listed with who, what and the reference"):
        page = access(t)
        t.see(page, "Payment requests waiting for you")
        for words in ["Nour Samir", "wallet 222222", "Hana Tarek", "wallet 333333", "Chapter 3 · Lesson 1"]:
            t.see(page, words)
        button(page, re.compile(r"^Requests 2")).wait_for()

    with t.step("approving a request saves it, gives the student the lesson and takes it off the list"):
        page = access(t)
        button(card(page, "wallet 222222", "Approve…"), "Approve…").click()
        t.see(page, "Nour Samir will be able to watch")
        button(page, "Approve & unlock").click()
        button(page, re.compile(r"^Requests 1")).wait_for()
        t.not_see(page, "wallet 222222")
        assert t.rows("Payments", phone="01000000004")[0]["status"] == "approved"
        assert can_watch(t, "nour", t.lessons["locked"])

    with t.step("rejecting asks first, saves the rejection and gives nothing"):
        page = access(t)
        button(card(page, "wallet 333333", "Reject…"), "Reject…").click()
        t.see(page, "Reject this request?")
        button(page, "Cancel").click()
        assert t.rows("Payments", phone="01000000005")[0]["status"] == "pending"
        button(card(page, "wallet 333333", "Reject…"), "Reject…").click()
        button(page, "Yes, reject it").click()
        t.wait_rows(page, "Payments", "the rejection saved", phone="01000000005", status="rejected")
        page.get_by_text("wallet 333333").filter(visible=True).wait_for(state="hidden")
        assert not can_watch(t, "hana", t.lessons["locked"])

    with t.step("payment history shows every request with what was decided"):
        page = access(t)
        tab(page, "Payment history")
        for words in ["wallet 111111", "wallet 222222", "wallet 333333", re.compile("^rejected$", re.I), re.compile("^approved$", re.I)]:
            t.see(page, words)


def by_hand(t):
    lesson = t.lessons["math"]

    with t.step("access given by hand is saved for that phone and lesson and shows under Who has access"):
        page = access(t)
        tab(page, "Give access")
        page.get_by_role("textbox", name=re.compile("phone", re.I)).fill("01000000006")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text=lesson)).first.select_option(label="Chapter 1 · Lesson 1 (%s)" % lesson)
        button(page, re.compile(r"^Give access$")).wait_for()
        page.get_by_role("button", name="Give access").filter(visible=True).last.click()
        t.wait_rows(page, "Entitlements", "the access saved", phone="01000000006", scope=lesson)
        tab(page, "Who has access")
        t.see(page, "Chapter 1 · Lesson 1")
        assert can_watch(t, "ali", lesson)

    with t.step("revoking takes the access away after asking"):
        page = access(t)
        tab(page, "Who has access")
        page.get_by_text(t.lessons["locked"]).filter(visible=True).first.click()
        t.see(page, "Omar Adel")
        t.see(page, "30 days left")
        assert can_watch(t, "omar", t.lessons["locked"])
        button(card(page, "Omar Adel", "Revoke…"), "Revoke…").click()
        page.get_by_role("button", name=re.compile("^(Yes|Revoke)")).filter(visible=True).last.click()
        t.wait_until(page, lambda: not can_watch(t, "omar", t.lessons["locked"]), "Omar loses the lesson")


def lesson_box(page, lesson):
    """The card of one lesson in the Lessons tab."""
    return page.locator("div, article, li, section").filter(has_text=lesson).filter(has=page.locator("button")).filter(visible=True).last


def video(t, lesson):
    return t.api(action="get_video", lesson=lesson, slot="lesson")


def locks(t):
    lesson = t.lessons["locked"]

    with t.step("opening a locked lesson asks first and, cancelled, changes nothing"):
        page = access(t)
        tab(page, "Lessons")
        t.see(lesson_box(page, lesson), "Video")
        button(lesson_box(page, lesson), "Open it…").click()
        t.see(page, "Locking closes every video in this lesson")
        button(page, "Cancel").click()
        page.wait_for_timeout(300)
        assert not video(t, lesson).get("embed_url")

    with t.step("opening a locked lesson together with its locked video lets anyone watch it"):
        page = access(t)
        tab(page, "Lessons")
        button(lesson_box(page, lesson), "Open it…").click()
        page.get_by_role("checkbox", name=re.compile("lesson video", re.I)).filter(visible=True).first.check()
        button(page, re.compile("^Open it$")).click()
        button(page, re.compile(r"^Save \(")).wait_for()
        assert not video(t, lesson).get("embed_url"), "saved before Save was pressed"
        button(page, re.compile(r"^Save \(")).click()
        t.wait_until(page, lambda: video(t, lesson).get("embed_url"), "the lesson opened")

    with t.step("locking an open lesson closes it to visitors again"):
        page = access(t)
        tab(page, "Lessons")
        t.see(lesson_box(page, t.lessons["open"]), "LESSON OPEN")
        button(lesson_box(page, t.lessons["open"]), "Lock it…").click()
        button(page, re.compile("^Lock it$")).click()
        button(page, "Discard").click()
        assert t.dialogs and "Discard 1" in t.dialogs[-1], t.dialogs
        page.wait_for_timeout(500)
        assert video(t, t.lessons["open"]).get("embed_url"), "discarded and still saved"
        button(lesson_box(page, t.lessons["open"]), "Lock it…").click()
        button(page, re.compile("^Lock it$")).click()
        save(page)
        t.wait_until(page, lambda: not video(t, t.lessons["open"]).get("embed_url"), "the lesson locked")
        t.see(lesson_box(page, t.lessons["open"]), re.compile("LESSON LOCKED", re.I))

    with t.step("gating a quiz closes the quiz to students and lists it under Quiz gate"):
        page = access(t)
        tab(page, "Quiz gate")
        t.see(page, "No quiz has been gated yet.")
        page.get_by_role("combobox").filter(has=page.locator("option", has_text=lesson)).first.select_option(value=lesson)
        button(page, "Gate this quiz").click()
        t.see(page, "This lesson has no quiz gate yet.")
        button(page, "Add gate, start locked").click()
        save(page)
        t.wait_until(page, lambda: t.api(action="get_quiz", lesson=lesson).get("locked"), "the quiz gated")
        t.see(page, re.compile("1 locked of 1"))


def groups(t):
    with t.step("the groups tab lists each group with its students"):
        page = access(t)
        tab(page, "Groups")
        for words in ["Sunday Group", "4 students", "Math Group", "Ali Fathy"]:
            t.see(page, words)

    with t.step("a student added to another group moves there, and can be removed again"):
        page = access(t)
        tab(page, "Groups")
        group = lambda: page.locator("div, article, li, section").filter(has=page.get_by_text("Math Group", exact=True)).filter(has=page.get_by_role("button", name="Give this group access…")).last
        group().get_by_text("Choose students to add").click()
        group().locator("input[type=checkbox][value='01000000002']").filter(visible=True).check()
        group().get_by_role("button", name=re.compile(r"^Add")).filter(visible=True).last.click()
        t.wait_until(page, lambda: button(page, re.compile(r"^Save \(")).count() or t.rows("Groups", group="Math Group", phone="01000000002"), "the add")
        if button(page, re.compile(r"^Save \(")).count():
            save(page)
        t.wait_rows(page, "Groups", "Sara added", group="Math Group", phone="01000000002")
        assert not t.rows("Groups", group="Sunday Group", phone="01000000002"), "she is in two groups"
        t.see(page, "2 students")
        group().get_by_text("Choose members to remove").click()
        group().locator("input[type=checkbox][value='01000000002']").filter(visible=True).check()
        group().get_by_role("button", name=re.compile(r"^Remove")).filter(visible=True).last.click()
        page.wait_for_timeout(300)
        yes = page.get_by_role("button", name=re.compile("^Yes")).filter(visible=True)
        if yes.count():
            yes.first.click()
        if button(page, re.compile(r"^Save \(")).count():
            save(page)
        t.wait_until(page, lambda: not t.rows("Groups", group="Math Group", phone="01000000002"), "Sara removed")


def bulk(t):
    with t.step("bulk access previews first and only then gives a whole group a lesson"):
        page = access(t)
        tab(page, "Bulk access")
        t.see(page, "Nothing changes until you press Apply after the preview.")
        lesson = t.lessons["math"]
        page.locator("input[type=checkbox][value='%s']" % lesson).check()
        page.get_by_role("checkbox", name=re.compile("Sunday Group")).filter(visible=True).first.check()
        before = len(t.rows("Entitlements"))
        button(page, "Preview").click()
        apply = button(page, re.compile("^Apply"))
        apply.wait_for()
        t.see(page, "4 students = 4 grants")
        assert len(t.rows("Entitlements")) == before, "something was granted before Apply: %s" % t.rows("Entitlements")
        apply.click()
        t.wait_until(page, lambda: can_watch(t, "hana", lesson) and can_watch(t, "sara", lesson), "the group got the lesson")
        got = sorted(r["phone"] for r in t.rows("Entitlements", scope=lesson) if r["phone"] != "01000000006")
        assert got == ["01000000002", "01000000003", "01000000004", "01000000005"], "granted to %s" % got


run(payments, by_hand, locks, bulk, groups)
