"""Making an account, signing in and out, a forgotten password, and who lands where."""
import re

from _site import run, button

LESSON = "/programming/baccalaureate/grade-1-secondary/chapter-3-lesson-1-web-applications/"


def modal(page):
    return page.get_by_role("dialog", name="Sign in")


def open_modal(page):
    button(page, re.compile(r"^Sign in$")).click()
    modal(page).wait_for()
    return modal(page)


def give_phone(box, phone):
    box.get_by_placeholder("Phone number").fill(phone)
    button(box, "Continue").click()


def session(page):
    return page.evaluate("JSON.parse(localStorage.getItem('teaching_session'))")


def sign_up(t):
    with t.step("a new student is asked for name, grade, parent phone and password, told what is missing, and gets an account"):
        page = t.open(LESSON)
        box = open_modal(page)
        give_phone(box, "01000000050")
        button(box, "Create account").click()
        t.see(box, "Enter your name.")
        box.get_by_placeholder("Your name").fill("Yara Invented")
        button(box, "Create account").click()
        t.see(box, "Choose your grade.")
        box.get_by_role("combobox", name="Grade").select_option("Senior 1")
        box.get_by_placeholder("Parent's phone number").fill("01000000050")
        button(box, "Create account").click()
        t.see(box, "That's your own number")
        box.get_by_placeholder("Parent's phone number").fill("01100000050")
        box.get_by_placeholder("Set a password").fill("short")
        button(box, "Create account").click()
        t.see(box, "Choose a password (8+ characters).")
        assert not t.rows("Students", phone="01000000050"), "an account was saved too early"
        box.get_by_placeholder("Set a password").fill("yara-password")
        button(box, "Create account").click()
        t.see(page, "Welcome, Yara Invented!")
        button(page, "Account menu for Yara Invented").wait_for()
        row = t.rows("Students", phone="01000000050")[0]
        assert (row["display_name"], row["year"], row["parent_phone"]) == ("Yara Invented", "Senior 1", "01100000050"), row
        assert row["password_hash"] != "yara-password", "the password itself was saved"

    with t.step("a number that is not a phone number is not turned into an account"):
        page = t.open(LESSON)
        box = open_modal(page)
        give_phone(box, "12345678")
        t.see(box, "No account found for that number.")


def sign_in(t):
    with t.step("a wrong password is refused and nobody is signed in"):
        page = t.open(LESSON)
        box = open_modal(page)
        give_phone(box, "01000000002")
        t.see(box, "Welcome back, Sara")
        t.see(box, "0002")
        box.get_by_placeholder("Password").fill("not-her-password")
        button(box, "Log in").click()
        t.see(box, re.compile("wrong|incorrect|doesn't match", re.I))
        assert session(page) is None

    with t.step("the right password signs her in, and Log out signs her out again"):
        page = t.open(LESSON)
        box = open_modal(page)
        give_phone(box, "+20 100 000 0002")
        box.get_by_placeholder("Password").fill("sara-password")
        button(box, "Log in").click()
        t.see(page, "Welcome, Sara Mahmoud!")
        button(page, "Account menu for Sara Mahmoud").click()
        button(page, "Log out").click()
        t.see(page, "Signed out")
        button(page, re.compile(r"^Sign in$")).wait_for()
        assert session(page) is None

    with t.step("the sign-in window can be closed with the cross and with Escape"):
        page = t.open(LESSON)
        box = open_modal(page)
        button(box, "Close").click()
        box.wait_for(state="hidden")
        open_modal(page)
        page.keyboard.press("Escape")
        box.wait_for(state="hidden")


def forgot(t):
    with t.step("forgot password asks for the parent's number, refuses a wrong one and accepts the right one"):
        page = t.open(LESSON)
        box = open_modal(page)
        give_phone(box, "01000000003")
        button(box, "Forgot password?").click()
        t.see(box, "Reset password")
        box.get_by_placeholder("Parent's phone number").fill("01199999999")
        box.get_by_placeholder("New password").fill("omar-new-password")
        button(box, re.compile("^Reset password$")).click()
        t.see(box, re.compile("parent", re.I))
        page.wait_for_timeout(500)
        assert session(page) is None, "signed in with the wrong parent number"
        button(box, "Back to login").click()
        button(box, "Forgot password?").click()
        box.get_by_placeholder("Parent's phone number").fill("01100000003")
        box.get_by_placeholder("New password").fill("omar-new-password")
        button(box, re.compile("^Reset password$")).click()
        t.see(page, "Welcome, Omar Adel!")
        assert t.api(action="login_student", phone="01000000003", password_hash=sha("omar-new-password")).get("ok")


def sha(text):
    import hashlib
    return hashlib.sha256(text.encode()).hexdigest()


def start_pages(t):
    for who, address, words in [("sara", "student.html", "Sara Mahmoud"), ("owner", "staff.html", "مساء الخير يا The"),
                                ("math", "staff.html", "مساء الخير يا Mona"), ("helper", "staff.html", "Laila")]:
        with t.step("after signing in, Dashboard takes %s to %s" % (who, address)):
            page = t.open("/", who=who)
            page.get_by_role("link", name=re.compile("^Dashboard$", re.I)).first.click()
            page.wait_for_url(re.compile(address))
            t.see(page, words)


OWNER_ONLY = ["access", "master", "packages", "revenue", "team", "support", "teacher-stats"]


def turned_away(t):
    with t.step("a student who opens a staff page ends up on her own page and sees none of its content"):
        for name in ["access", "master", "grading", "followup", "packages", "revenue", "team", "my-lessons", "staff", "support"]:
            page = t.open("/dashboard/%s.html" % name, who="sara")
            page.wait_for_url(re.compile(r"student\.html"), timeout=6000)
            t.not_see(page, "Omar Adel")
            page.context.close()

    with t.step("a visitor who opens a staff page is asked to sign in and sees no students"):
        for name in ["access", "master", "grading", "followup", "packages", "revenue", "team", "my-lessons"]:
            page = t.open("/dashboard/%s.html" % name)
            page.get_by_placeholder("Phone number").first.wait_for()
            t.not_see(page, "Sara Mahmoud")
            page.context.close()

    for who in ("math", "helper"):
        with t.step("owner-only pages show %s no money, team or support numbers" % who):
            for name in ["team", "support", "revenue", "teacher-stats"]:
                page = t.open("/dashboard/%s.html" % name, who=who)
                page.wait_for_timeout(1500)
                for secret in ["Karim Teacher", "إيرادات ديسمبر", "REVENUE ALL TIME", "رقم الدعم الفني"]:
                    t.not_see(page, secret)
                page.context.close()


run(sign_up, sign_in, forgot, start_pages, turned_away)
