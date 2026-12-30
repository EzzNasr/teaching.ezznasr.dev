"""Buying a subscription from the grade page: the offer, the payment form, waiting, approval, open lessons."""
import re

from _site import run

GRADE = "programming/baccalaureate/grade-1-secondary"


def offer(t):
    """The owner puts an invented package of two lessons on sale (the packages page has its own test)."""
    owner = t.login("owner")
    r = t.api(student_id=owner["student_id"], session_token=owner["session_token"], action="admin_package_save",
              grade=GRADE, name="Invented two lessons", price=180, section="featured", on=True,
              pay_info="Send the money to 01200000000.",
              lessons=[t.world["lessons"]["open"], t.world["lessons"]["parts"]])
    t.check("setup: the package is on sale", r.get("ok"), r)


def grade_page(t, who):
    page = t.open("/" + GRADE + "/", who=who)
    page.wait_for_load_state("networkidle")
    more = page.get_by_role("button", name="عرض الاشتراكات")
    page.get_by_role("button", name=re.compile("الاشتراكات|تسجيل الدخول")).first.wait_for()
    if more.count():
        more.click()
    return page


def pay_form(t):
    page = grade_page(t, "nour")
    page.get_by_role("button", name="اشتراك", exact=True).click()
    return page


def waiting(t):
    return [r for r in t.rows("Payments") if "#p" in r["scope"]]


def subscribe(t):
    offer(t)

    with t.step("a visitor is asked to sign in before seeing subscriptions"):
        page = t.open("/" + GRADE + "/")
        t.see(page, "سجّل الدخول برقم هاتفك لعرض خيارات الاشتراك المتاحة لهذا الصف.")
        t.not_see(page, "Invented two lessons")

    with t.step("a student sees the package with its price and lessons, and is told how to pay"):
        page = grade_page(t, "nour")
        t.see(page, "Invented two lessons")
        t.see(page, "180 جنيه")
        page.get_by_role("button", name="اشتراك", exact=True).click()
        t.see(page, "المبلغ المطلوب: 180 جنيه")
        t.see(page, "Send the money to")

    with t.step("a wrong payer number or a missing transaction number is explained and nothing is sent"):
        page = pay_form(t)
        before = len(waiting(t))
        send = page.get_by_role("button", name="اشترك", exact=True)
        send.click()
        t.see(page, "اكتب رقم الموبايل اللي اتحوّلت منه الفلوس (11 رقم")
        page.get_by_role("textbox", name="رقم الموبايل اللي اتحوّل منه").fill("01000000004")
        send.click()
        t.see(page, "وبعدين اكتب رقم العملية")
        assert len(waiting(t)) == before, "a request was saved"

    with t.step("a complete request is saved and the card says it is waiting"):
        page = pay_form(t)
        page.get_by_role("textbox", name="رقم الموبايل اللي اتحوّل منه").fill("01000000004")
        page.get_by_role("tab", name="فودافون كاش").click()
        page.get_by_role("textbox", name="رقم العملية من إيصال الدفع").fill("020000000123")
        page.get_by_role("button", name="اشترك", exact=True).click()
        t.see(page, "بانتظار موافقة المعلم")
        t.wait_until(page, lambda: len(waiting(t)) == 1, "one payment row is saved")
        assert "020000000123" in str(waiting(t)) or "020000000123" in str(t.rows("PayTxns")), waiting(t)

    with t.step("the owner approves it and the student sees the package as active"):
        page = t.open("/dashboard/access.html", who="owner")
        page.wait_for_load_state("networkidle")
        t.see(page, "Nour Samir will be able to watch Senior 1 Programming - Invented two lessons")
        page.get_by_role("button", name="Approve", exact=True).click()
        t.wait_until(page, lambda: waiting(t)[0]["status"] == "approved", "the payment row is approved")
        page = grade_page(t, "nour")
        t.see(page, re.compile("مفعّل حتى"))
        assert not page.get_by_role("button", name="اشتراك", exact=True).count(), "still offered for sale"


run(subscribe)
