"""The lesson page: locked, open and several-part videos, and asking to buy a locked one."""
import re

from _site import run, button

PANEL = "هذا الفيديو متاح للطلاب المشتركين فقط"


def frames(page):
    return page.evaluate("[...document.querySelectorAll('iframe')].map(f => f.src)")


def visitor(t):
    with t.step("a visitor is asked to sign in for a locked video and gets no video"):
        page = t.open("/%s/" % t.lessons["locked"])
        t.see(page, "Sign in to watch this video")
        t.see(page, "Send the price to 01200000000")
        assert not frames(page) and "AAAAAAAAAAA" not in page.content(), "the locked video is on the page"

    with t.step("an open video plays for a visitor, with no payment box"):
        page = t.open("/%s/" % t.lessons["open"])
        button(page, "Play video").click()
        page.wait_for_selector("iframe[src*='CCCCCCCCCCC']", state="attached")
        t.not_see(page, PANEL)


def parts(t):
    with t.step("a video in two parts lists both, and choosing the second plays the second"):
        page = t.open("/%s/" % t.lessons["parts"], who="sara")
        first = button(page, "Passwords")
        first.wait_for()
        assert "Now showing" in first.inner_text() and "Now showing" not in button(page, "Firewalls").inner_text()
        button(page, "Play video").click()
        page.wait_for_selector("iframe[src*='DDDDDDDDDDD']", state="attached")
        button(page, "Firewalls").click()
        page.wait_for_selector("iframe[src*='EEEEEEEEEEE']", state="attached")
        assert "Now showing" in button(page, "Firewalls").inner_text()
        assert len(frames(page)) == 1, frames(page)


def buying(t):
    lesson = t.lessons["locked"]

    with t.step("a student sees how to pay, and is told what is missing when she presses subscribe too early"):
        page = t.open("/%s/" % lesson, who="sara")
        t.see(page, PANEL)
        t.see(page, "Send the price to 01200000000")
        button(page, "اشترك").click()
        t.see(page, "اكتب رقم الموبايل اللي اتحوّلت منه الفلوس")
        assert not frames(page)
        assert not t.rows("Payments", phone="01000000002"), "a request was saved"

    with t.step("asking for access with the transaction number saves a waiting request and says so"):
        page = t.open("/%s/" % lesson, who="sara")
        page.get_by_role("textbox").first.fill("01012345678")
        page.get_by_role("tab", name="إنستاباي").click()
        page.get_by_role("textbox", name=re.compile("رقم العملية")).or_(page.get_by_placeholder("رقم العملية من إيصال الدفع")).first.fill("987654321012")
        button(page, "اشترك").click()
        t.see(page, "Payment note received")
        row = t.wait_rows(page, "Payments", "the request saved", phone="01000000002")[0]
        assert (row["status"], row["scope"], str(row["pay_txn_id"])) == ("pending", lesson, "987654321012"), row
        assert "01012345678" in str(row["reference"]), row

    with t.step("the request is still shown when she comes back"):
        page = t.open("/%s/" % lesson, who="sara")
        t.see(page, "Payment note received")
        assert not frames(page)

    with t.step("once the owner approves it, Check status opens the video"):
        page = t.open("/%s/" % lesson, who="sara")
        t.see(page, "Payment note received")
        owner = t.login("owner")
        pay = t.rows("Payments", phone="01000000002")[0]["payment_id"]
        r = t.api(action="admin_decide_payment", student_id=owner["student_id"], session_token=owner["session_token"],
                  payment_id=pay, decision="approve", days=30)
        assert r.get("ok"), r
        button(page, "Check status").click()
        button(page, "Play video").click()
        page.wait_for_selector("iframe[src*='AAAAAAAAAAA']", state="attached")

    with t.step("a student who already paid watches without seeing the payment box"):
        page = t.open("/%s/" % lesson, who="omar")
        button(page, "Play video").wait_for()
        t.not_see(page, PANEL)

    with t.step("a student of another year is taken to the subject page, which has no lessons for her"):
        page = t.open("/%s/" % t.lessons["math"], who="sara")
        page.wait_for_url(re.compile(r"/math/?$"))
        t.see(page, "No Math lessons for your grade yet.")


run(visitor, parts, buying)
