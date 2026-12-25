#!/usr/bin/env python3
"""
e2e_packages.py - real-browser (Chromium) test of packages the owner makes.

1. dashboard/packages.html in ?mock=1 mode: list, make, edit, stop selling, remove; Arabic and English.
2. A grade page with a stubbed backend: the package is a card in the subscription banner, and buying it sends the
   package id and the reference only (no scope, no lessons).
3. The access dashboard: a request shows subject and grade, which subscription, and the amount due.
Desktop and phone, light and dark.

    python tests/e2e_packages.py        (run from tools/quiz-maker-v2; SHOTS=<folder> also saves pictures)
"""
import json, os, re, sys, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
SHOTS = os.environ.get("SHOTS", "")
SCI = "science/secondary/grade-1-secondary"
passed = failed = 0


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1; print("PASS " + name)
    else:
        failed += 1; print("FAIL " + name + ("  -> " + str(extra) if extra != "" else ""))


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def serve():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def shot(pg, name):
    if SHOTS:
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=True)


def no_side_scroll(pg):
    return pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


def owner_page(b, base, width, scheme):
    tag = "owner %dpx %s: " % (width, scheme)
    ctx = b.new_context(viewport={"width": width, "height": 900}, color_scheme=scheme)
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    pg = ctx.new_page()
    errors, dialogs = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    pg.goto(base + "/dashboard/packages.html?mock=1")
    pg.wait_for_selector("[data-package]", timeout=10000)
    first = pg.inner_text("[data-package='1']")
    check(tag + "a package shows its name, price, grade, lessons and buyers", all(x in first for x in ["مراجعة ليلة الامتحان", "150 جنيه", "Senior 1 Science", "الفصل 3 كله", "اشتراها 4", "معروضة للطلاب"]), first)
    check(tag + "no sideways scroll", no_side_scroll(pg))
    shot(pg, "owner-list-%d-%s" % (width, scheme))

    # make one
    sci = pg.locator("[data-builtin='" + SCI + "']")
    check(tag + "every built-in card is listed with its price and its controls", pg.locator("[data-builtin]").count() == 4 and "500 جنيه" in sci.inner_text() and sci.locator("[data-card=y1] button").count() == 3, sci.inner_text())
    shot(pg, "owner-builtin-%d-%s" % (width, scheme))
    sci.locator("[data-card=y1] [data-act=toggle]").click()
    pg.wait_for_function("window.__CARD_LAST && window.__CARD_LAST.state === 'off'")
    sci.locator("[data-card=y1]", has_text="مخفي").wait_for()
    sci.locator("[data-card=t1] [data-act=edit]").click()
    pg.fill("#pk-card-price", "350")
    check(tag + "no sideways scroll in the card form", no_side_scroll(pg))
    shot(pg, "owner-cardform-%d-%s" % (width, scheme))
    pg.click("#pk-card-save")
    sci.locator("[data-card=t1]", has_text="350").wait_for()
    sent = pg.evaluate("window.__CARD_LAST")
    check(tag + "editing a card sends only what changed", sent["price"] == "350" and "name" not in sent and "pay_info" not in sent, sent)
    sci.locator("[data-card=ch1] [data-act=remove]").click()
    sci.locator("[data-card=ch1] [data-act=restore]").click()
    sci.locator("[data-card=ch1] [data-act=remove]").wait_for()
    sci.locator("[data-card=y1] [data-act=edit]").click()
    pg.click("#pk-card-opens")
    check(tag + "changing what a card opens starts a new card from it", pg.input_value("#pk-grade") == SCI and pg.input_value("#pk-price") == "500" and pg.is_checked("[data-item='%s/*']" % SCI))
    pg.click("#pk-cancel")
    dialogs.clear()
    pg.click("#pk-new")
    pg.click("#pk-save")
    pg.wait_for_function("document.getElementById('pk-msg').className.includes('err')")
    check(tag + "an empty form says what is missing", "اسم الباقة" in pg.inner_text("#pk-msg"))
    pg.select_option("#pk-grade", SCI)
    pg.fill("#pk-name", "نص الشهر"); pg.fill("#pk-price", "90")
    pg.check("[data-item='%s/chapter-1-lesson-1']" % SCI)
    pg.check("[data-item='%s#ch2']" % SCI)
    check(tag + "a whole chapter ticks and locks its lessons", pg.is_checked("[data-item='%s/chapter-2-lesson-1']" % SCI) and pg.is_disabled("[data-item='%s/chapter-2-lesson-1']" % SCI))
    check(tag + "no sideways scroll in the form", no_side_scroll(pg))
    check(tag + "a subject with no payment text says so", "مفيش نص دفع" in pg.inner_text("#pk-form"))
    check(tag + "a new package has nobody to share with", pg.is_hidden("#pk-share-row"))
    shot(pg, "owner-form-%d-%s" % (width, scheme))
    pg.click("#pk-save")
    pg.wait_for_selector("[data-package='3']")
    sent = pg.evaluate("window.__PKG_LAST")
    check(tag + "saves exactly what was ticked", sent["lessons"] == [SCI + "/chapter-1-lesson-1", SCI + "#ch2"] and sent["grade"] == SCI and sent["on"] is True, sent)

    # edit, stop, remove
    pg.click("[data-package='1'] [data-act=edit]")
    check(tag + "editing: the grade is fixed", pg.is_disabled("#pk-grade"))
    pg.check("[data-item='%s/chapter-1-lesson-2']" % SCI)
    check(tag + "adding a lesson offers it to earlier buyers, on by default", pg.is_visible("#pk-share-row") and pg.is_checked("#pk-share"))
    pg.click("#pk-cancel")
    pg.click("[data-package='1'] [data-act=toggle]")
    pg.wait_for_function("document.querySelector(\"[data-package='1']\").textContent.includes('متوقفة')")
    pg.click("[data-package='1'] [data-act=remove]")
    pg.wait_for_selector("[data-package='1']", state="detached")
    check(tag + "removing asks first and says buyers keep their lessons", len(dialogs) == 1 and "هيفضل معاهم" in dialogs[0], dialogs)
    check(tag + "no script errors", errors == [], errors)
    pg.goto(base + "/dashboard/packages.html?mock=1&role=teacher")
    pg.wait_for_selector("[data-builtin]")
    pg.locator("[data-card=y1] [data-act=edit]").first.click()
    check(tag + "a teacher sees their subject only and has no payment text field", pg.locator("#pk-card-pay").count() == 0 and "Programming" not in pg.inner_text("#pk-root"))
    shot(pg, "teacher-%d-%s" % (width, scheme))
    ctx.close()


def student_card(b, base, width, scheme):
    tag = "student %dpx %s: " % (width, scheme)
    calls = []
    state = {"v": "available"}
    card = lambda s: {"lessons": 1, "price": 100, "state": s}

    def backend(route):
        p = json.loads(route.request.post_data or "{}")
        calls.append(p)
        if p.get("action") == "get_subscription_options":
            out = {"ok": True, "grade": SCI, "signed_in": True, "viewer": "student", "year_end": "2027-08-01", "pay_info": "Pay to 0100",
                   "chapters": [dict(card("available"), chapter=1)], "half": card("available"), "year": card("available"),
                   "packages": [{"id": 7, "name": "مراجعة ليلة الامتحان", "price": 150, "state": state["v"], "pay_info": "Pay to 0100",
                                 "lessons": [SCI + "/chapter-1-lesson-1", SCI + "#ch2"]}]}
        elif p.get("action") == "request_subscription":
            state["v"] = "pending"; out = {"ok": True, "status": "pending"}
        else:
            out = {"ok": True}
        route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(out))

    ctx = b.new_context(viewport={"width": width, "height": 900}, color_scheme=scheme)
    ctx.route("**/*", lambda r: backend(r) if "script.google.com" in r.request.url else r.continue_() if r.request.url.startswith(base) else r.abort())
    ctx.add_init_script("localStorage.setItem('teaching_session', JSON.stringify({student_id:'s1',session_token:'tok',display_name:'Sara',year:'Senior 1',parent_phone:'01100000009',site_v:%s}))" % site_version())
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(base + "/" + SCI + "/")
    pg.wait_for_selector(".sp-toggle", timeout=10000)
    pg.click(".sp-toggle")
    box = pg.locator(".sp-card", has_text="مراجعة ليلة الامتحان")
    check(tag + "the package is a card in the banner with its price and lessons", box.count() == 1 and "150 جنيه" in box.inner_text() and "Chapter 2" in box.inner_text(), box.all_inner_texts())
    check(tag + "packages, half year and full year are apart from the chapters, and first",
          pg.locator(".sp-sec").count() == 2 and pg.locator(".sp-sec").first.locator(".sp-card").count() == 3 and pg.locator(".sp-chapters .sp-card").count() == 1)
    check(tag + "no sideways scroll", no_side_scroll(pg))
    shot(pg, "student-%d-%s" % (width, scheme))
    box.locator("button", has_text="اشتراك").first.click()
    check(tag + "the payment side names the amount", "المبلغ المطلوب: 150 جنيه" in box.locator(".sp-pay-ar").text_content())
    pg.wait_for_timeout(700)
    shot(pg, "student-pay-%d-%s" % (width, scheme))
    box.locator(".sp-input:not(.sp-txn)").fill("01099998888")      # step 1: the number the money came from
    box.locator(".pg-tab").first.click()                           # step 2: how it was paid; shows step 3
    box.locator(".sp-txn").fill("123456789")
    box.locator(".sp-face-back .sp-btn").first.click()
    pg.wait_for_selector("text=بانتظار موافقة المعلم", state="attached")
    sent = [c for c in calls if c.get("action") == "request_subscription"]
    check(tag + "buying sends the package id and the reference, never a scope or lessons", len(sent) == 1 and sent[0]["package"] == 7 and sent[0]["reference"] == "01099998888" and sent[0]["txn_id"] == "123456789" and not {"scope", "lessons", "price"} & set(sent[0]), sent)
    check(tag + "no script errors", errors == [], errors)
    ctx.close()


def access_page(b, base, width, scheme):
    tag = "access dashboard %dpx %s: " % (width, scheme)
    pay = lambda i, scope, note, info: {"payment_id": i, "phone": "01000000002", "name": "Sara", "known_student": True, "scope": scope, "reference": "TX-1",
                                        "note": note, "status": "pending", "created_at": "2026-12-04 10:00:00", "decided_at": "", "info": info}
    overview = {"ok": True, "today": "2026-12-04", "counts": {"pending": 2}, "videos": [], "quizzes": [], "groups": [], "roster": [], "access": [], "all_lessons": [],
                "tracks": [], "lessons_error": "", "quiz_access": [], "lesson_locks": [], "year_ends": {},
                "payments": [pay("p1", SCI + "#p7", "Senior 1 Science · Exam night · 150 EGP", {"course": "Senior 1 Science", "plan": "Exam night", "due": "150 EGP"}),
                             pay("p2", "programming/baccalaureate/grade-1-secondary#t1", "Grade 1 · Term 1 · 1000 EGP",
                                 {"course": "Senior 1 Programming", "plan": "Half year (Term 1)", "due": "1000 EGP"})]}

    def backend(route):
        a = json.loads(route.request.post_data or "{}").get("action")
        out = overview if a == "admin_access_overview" else {"ok": True, "kind": "owner", "scope": ["*"]}
        route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(out))

    ctx = b.new_context(viewport={"width": width, "height": 900}, color_scheme=scheme)
    ctx.route("**/*", lambda r: backend(r) if "script.google.com" in r.request.url else r.continue_() if r.request.url.startswith(base) else r.abort())
    ctx.add_init_script("localStorage.setItem('teaching_session', JSON.stringify({student_id:'a',session_token:'tok',display_name:'Owner',year:'Other',parent_phone:'01100000009',is_admin:true,role:'admin',site_v:%s}))" % site_version())
    pg = ctx.new_page()
    pg.goto(base + "/dashboard/access.html")
    pg.wait_for_selector("[data-payment=p1]", timeout=15000)
    one, two = pg.inner_text("[data-payment=p1]"), pg.inner_text("[data-payment=p2]")
    has = lambda text, *words: all(w.lower() in text.lower() for w in words)
    check(tag + "a package request shows subject, package and amount due", has(one, "Senior 1 Science", "Exam night", "Should have paid", "150 EGP"), one)
    check(tag + "an old Programming request shows its subject and half year", has(two, "Senior 1 Programming", "Half year (Term 1)", "1000 EGP"), two)
    check(tag + "no sideways scroll", no_side_scroll(pg))
    shot(pg, "access-%d-%s" % (width, scheme))
    ctx.close()


def site_version():
    auth = open(os.path.join(REPO, "assets", "auth.js"), encoding="utf-8").read()
    return re.search(r"SITE_VERSION\s*=\s*([^;]+);", auth).group(1).strip()


if __name__ == "__main__":
    srv = serve(); base = "http://127.0.0.1:%d" % srv.server_address[1]
    with sync_playwright() as p:
        b = p.chromium.launch()
        for width, scheme in [(1280, "light"), (1280, "dark"), (390, "light"), (390, "dark")]:
            owner_page(b, base, width, scheme)
            student_card(b, base, width, scheme)
            access_page(b, base, width, scheme)
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (passed, failed))
    sys.exit(1 if failed else 0)
