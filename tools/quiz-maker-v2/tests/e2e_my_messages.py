#!/usr/bin/env python3
"""R-WA-B2-3: dashboard/my-messages.html (?mock=1) in a real browser: «ابعت الدرجات» and «فكّر اللي لسه ما حلّوش».
Switching kinds keeps the picked exam and each kind's own message; the unsolved list shows the count, the rule, who was
already texted (unticked) and the number of messages; preview, test send by default; every request carries its kind; an
older server that ignores kind is refused. 390 px and 1280 px, light and dark, Arabic and English, no sideways scroll."""
import os, sys, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, HERE)
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print("SKIP: playwright is not installed")
    sys.exit(0)
from _hermetic import seal   # noqa: E402

fails = 0
def check(name, ok, detail=""):
    global fails
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  " + str(detail)[:400]))
    fails += 0 if ok else 1

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=REPO))
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_address[1]
URL = base + "/dashboard/my-messages.html"
SHOTS = os.environ.get("MM_SHOTS")
FITS = "document.documentElement.scrollWidth <= window.innerWidth + 1"

AUTH_STUB = """window.CALLS = [];
window.AuthEngine = { mount: function (s, cb) { cb({ session_token: "t", student_name: "T" }); },
  adminCall: function (s, p) { window.CALLS.push(p); return Promise.resolve({ ok: true, quizzes: [{ id: "math|l1", title: "Q", subject: "math", lesson: "l1", takers: 1, last_date: "" }], wa: { mode: "live", ready: true } }); } };"""
GUARD_STUB = "window.StaffGuard = { require: function () { return Promise.resolve('teacher'); } };"

with sync_playwright() as p:
    browser = p.chromium.launch()
    for width, dark in ((390, False), (390, True), (1280, False), (1280, True)):
        tag = "%dpx %s: " % (width, "dark" if dark else "light")
        ctx = browser.new_context(viewport={"width": width, "height": 900}, color_scheme="dark" if dark else "light")
        seal(ctx, allow=(base,))
        pg = ctx.new_page()
        errors, asked = [], []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("dialog", lambda d: (asked.append(d.message), d.accept()))
        pg.goto(URL + "?mock=1")
        pg.select_option("select.m-in", "math|math/sat/lesson-1")
        pg.wait_for_selector("table.m-table")
        check(tag + "marks: three students, the sent and queued ones unticked", pg.locator("tbody tr").count() == 3 and pg.locator("tbody input:checked").count() == 0, pg.inner_text("tbody"))
        check(tag + "marks: results of an unclear exam are counted", "ومش واضح أنهي واحد، فمش في القايمة: 1" in pg.inner_text("#mm-root"))
        pg.fill("textarea", "marks text {mark}")
        check(tag + "marks: no sideways scroll", pg.evaluate(FITS))
        pg.get_by_text("شوف مين لسه ما حلّش الامتحان ده").click()
        pg.wait_for_selector("text=لسه ما حلّوش (3)")
        txt = pg.inner_text("#mm-root")
        check(tag + "unsolved: the same exam is picked, with who should have solved it", pg.input_value("select.m-in") == "math/sat/lesson-1" and "حلّه 3 من 6" in txt, txt[:300])
        check(tag + "unsolved: the rule and who was left out are written", "ومفيش ليهم نتيجة فيه" in txt and "سنتهم مش متسجلة، فمش في القايمة: 2" in txt and "الدرس ده مفتوح للكل" in txt)
        check(tag + "unsolved: already texted is shown and unticked", "اتبعتت ✓" in txt and pg.locator("tbody input:checked").count() == 2)
        check(tag + "unsolved: own message and no mark placeholders", "{link}" in pg.input_value("textarea") and "{mark}" not in txt and pg.locator(".m-chip").count() == 4)
        check(tag + "message count: 2, and 4 for both", "عدد الرسايل: 2." in pg.inner_text("#mm-count") and (pg.check("input[value=both]"), "عدد الرسايل: 4." in pg.inner_text("#mm-count"))[1], pg.inner_text("#mm-count"))
        pg.locator("tbody input:checked").first.uncheck()
        check(tag + "unticking lowers the count", "عدد الرسايل: " in pg.inner_text("#mm-count") and "4" not in pg.inner_text("#mm-count"), pg.inner_text("#mm-count"))
        check(tag + "test send is the default", pg.is_checked("input[value=test]"))
        pg.get_by_role("button", name="اعرض الرسايل").click()
        pg.wait_for_selector(".m-prev")
        check(tag + "preview has the link", "/math/sat/lesson-1/quiz" in pg.inner_text("#mm-out"))
        check(tag + "unsolved: no sideways scroll", pg.evaluate(FITS))
        if SHOTS:
            pg.screenshot(path=os.path.join(SHOTS, "mm-%d-%s.png" % (width, "dark" if dark else "light")), full_page=True)
        pg.get_by_role("button", name="ابعت على واتساب").click()
        pg.wait_for_selector(".m-state.ok:has-text('في الطابور')")
        check(tag + "send asks first with the number of messages", len(asked) == 1 and "تجربة" in asked[0] and "رسالة" in asked[0], asked)
        pg.evaluate("I18n.set('en')")
        pg.wait_for_selector("text=Haven't solved it (3)")
        left = pg.evaluate("I18n.untranslated()")
        check(tag + "English: nothing left in Arabic, no sideways scroll", not left and pg.evaluate(FITS), left)
        if SHOTS:
            pg.screenshot(path=os.path.join(SHOTS, "mm-%d-%s-en.png" % (width, "dark" if dark else "light")), full_page=True)
        pg.click("[data-kind=marks]")
        pg.wait_for_selector("text=2. Marks (3)")
        left = pg.evaluate("I18n.untranslated()")
        check(tag + "back to marks: same exam, its own typed message, all in English", pg.input_value("textarea") == "marks text {mark}" and pg.input_value("select.m-in") == "math|math/sat/lesson-1" and not left, left)
        pg.evaluate("I18n.set('ar')")
        pg.click("[data-kind=unsolved]")
        pg.wait_for_selector("text=لسه ما حلّوش (3)")
        pg.select_option("select.m-in", "math/sat/lesson-2")
        pg.wait_for_selector("text=لسه ما حلّوش (0)")
        check(tag + "nobody on the list: says so, no send box", "مفيش طالب عنده الدرس ده" in pg.inner_text("#mm-root") and pg.locator("textarea").count() == 0)
        check(tag + "no page errors", not errors, errors)
        ctx.close()

    # An older server answers with marks whatever the kind: the page must say so instead of using it.
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    seal(ctx, allow=(base,))
    ctx.route("**/assets/auth.js*", lambda r: r.fulfill(body=AUTH_STUB, content_type="application/javascript"))
    ctx.route("**/assets/staff-guard.js*", lambda r: r.fulfill(body=GUARD_STUB, content_type="application/javascript"))
    pg = ctx.new_page()
    pg.goto(URL)
    pg.wait_for_selector("select.m-in")
    pg.click("[data-kind=unsolved]")
    pg.wait_for_selector(".m-state.err")
    check("older server: says it needs the update, shows no list", "السيرفر لسه ما اتحدّثش" in pg.inner_text("#mm-root") and pg.locator("select.m-in").count() == 0, pg.inner_text("#mm-root"))
    kinds = pg.evaluate("CALLS.map(function (c) { return c.kind; })")
    check("one call per kind, each says its kind", kinds == ["marks", "unsolved"], kinds)
    browser.close()

print("\n%s" % ("ALL PASS" if not fails else "%d FAILED" % fails))
sys.exit(1 if fails else 0)
