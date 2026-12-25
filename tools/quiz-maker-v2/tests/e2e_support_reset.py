#!/usr/bin/env python3
"""
e2e_support_reset.py - password reset through Platform Technical Support (الدعم الفني), the owner's page for it, and the
privacy page, in a real browser. The backend is a small stand-in here; SupportReset.gs has its own tests
(test_support_reset.js).

    python tests/e2e_support_reset.py [folder for screenshots]        (run from tools/quiz-maker-v2)
"""
import json, os, sys, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else ""
QUIZ = "/science/secondary/grade-1-secondary/chapter-1-lesson-1/quiz.html"
passed = failed = 0


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1; print("PASS " + name)
    else:
        failed += 1; print("FAIL " + name + ("  -> " + str(extra)[:400] if extra != "" else ""))


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


class Back:
    """The few answers these screens need."""
    def __init__(self): self.on, self.status, self.calls, self.rows, self.wa, self.session, self.n = True, "pending", [], [], "201099990000", "", 0

    def answer(self, p):
        a = p.get("action"); self.calls.append(p)
        if a == "check_student": return {"known": p["phone"][-1] == "2", "display_name": "Sara"}
        if a == "support_info": return {"wa": self.wa, "name_en": "Platform Technical Support", "name_ar": "الدعم الفني"}
        if a == "reset_start":
            if not self.on: return {"off": True}
            self.n += 1; self.status = "pending"
            return {"request": "r%d" % self.n, "code": "48291%d" % self.n, "wa": self.wa, "hours": 24}
        if a == "reset_status": return {"status": self.status}
        if a == "reset_finish": return {"student_id": "STU-1", "student_name": "Sara", "session_token": "t1", "role": "student", "is_admin": False, "phone": "01000000002", "year": "Senior 1", "parent_phone": "01100000002"}
        if a == "p4_session_scope": return {"role": "admin", "kind": "owner", "scope": ["*"]}
        if a == "p3_session_role": return {"role": "admin"}
        if a == "admin_fu2_sr_decide":
            for r in self.rows:
                if r["id"] == p["id"]: r.update(status="verified" if p["approve"] else "rejected", by="owner", code="", phone="", parent_phone="")
            return {"status": "verified"}
        if a == "admin_fu2_sr_set": self.wa, self.session = "2" + p["wa"] if p["wa"] else "", p["session"]
        if a in ("admin_fu2_sr_list", "admin_fu2_sr_set"): return {"wa": self.wa, "session": self.session, "session_state": "", "rows": self.rows}
        return {}


def page(b, base, back, width, scheme="light", session=None):
    ctx = b.new_context(viewport={"width": width, "height": 844}, color_scheme=scheme)
    def route(r):
        u = r.request.url
        if u.startswith(base): return r.continue_()
        if u.startswith("https://script.google.com/"):
            try: p = json.loads(r.request.post_data or "{}")
            except ValueError: p = {}
            return r.fulfill(status=200, content_type="application/json", body=json.dumps(dict(back.answer(p), ok=True)))
        return r.abort()
    ctx.route("**/*", route)
    if session: ctx.add_init_script("localStorage.setItem('teaching_session', %s)" % json.dumps(json.dumps(session)))
    pg = ctx.new_page(); pg.set_default_timeout(8000); pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    return pg


def shot(pg, name):
    if SHOTS: pg.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=True)


def wide(pg): return pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def to_reset(pg, root):
    pg.locator(root + " input[type=tel]").first.fill("01000000002")
    pg.locator(root + " input[type=tel]").first.press("Enter")
    pg.get_by_text("Forgot password?").click()


def student(b, base, width, scheme, inline):
    back, tag = Back(), "%s %dpx %s: " % ("quiz" if inline else "window", width, scheme)
    pg = page(b, base, back, width, scheme)
    if inline:
        root = ".qz-card"; pg.goto(base + QUIZ); pg.wait_for_selector(root + " input[type=tel]")
    else:
        root = ".aew-modal"; pg.goto(base + "/privacy/"); pg.wait_for_selector("#auth-engine-widget")
        pg.evaluate("AuthEngine.openSignIn ? AuthEngine.openSignIn() : document.querySelector('#auth-engine-widget button').click()")
    to_reset(pg, root)
    pg.wait_for_selector(".rs-code")
    check(tag + "the code is shown", pg.inner_text(".rs-code") == "482911", pg.inner_text(".rs-code"))
    href = pg.get_attribute(".rs-open", "href")
    check(tag + "the WhatsApp link goes to the support number with the code", href.startswith("https://wa.me/201099990000?text=") and "482911" in href, href)
    check(tag + "the parent's number is not asked for", pg.locator(root + " input").count() == 0)
    check(tag + "no sideways scroll", wide(pg) <= 0, wide(pg))
    shot(pg, "reset-%s-%d-%s" % ("quiz" if inline else "window", width, scheme))
    pg.get_by_text("check now").click()
    pg.wait_for_function("/Not confirmed yet/.test(document.querySelector('.rs-wait').textContent)")
    check(tag + "not confirmed yet says so", True)
    # closed and opened again: the same code comes back
    pg.reload()
    if not inline: pg.evaluate("AuthEngine.openSignIn ? AuthEngine.openSignIn() : document.querySelector('#auth-engine-widget button').click()")
    pg.wait_for_selector(root + " input[type=tel]"); to_reset(pg, root); pg.wait_for_selector(".rs-code")
    check(tag + "coming back keeps the same code", pg.inner_text(".rs-code") == "482911" and back.n == 1, back.n)
    back.status = "rejected"; pg.get_by_text("check now").click(); pg.get_by_text("Try again").click()
    pg.wait_for_selector(".rs-code")
    check(tag + "a rejected request offers a new code", pg.inner_text(".rs-code") == "482912")
    back.status = "verified"; pg.get_by_text("check now").click()
    pw = pg.locator(".rs-host input"); pw.fill("short"); pw.press("Enter")
    check(tag + "a short password is refused", "8+" in pg.inner_text(".rs-host") and not any(c["action"] == "reset_finish" for c in back.calls))
    pw.fill("new-pass-1"); pw.press("Enter")
    pg.wait_for_function("!!localStorage.getItem('teaching_session')")
    sent = [c for c in back.calls if c["action"] == "reset_finish"][0]
    check(tag + "the password is sent hashed with the request", sent["request"] == "r2" and len(sent["new_password_hash"]) == 64 and "new-pass-1" not in json.dumps(back.calls))
    check(tag + "the saved request is cleared", pg.evaluate("localStorage.getItem('teaching_reset')") is None)
    check(tag + "no page errors", not pg.errors, pg.errors)
    pg.context.close()


def off(b, base):
    back = Back(); back.on = False
    pg = page(b, base, back, 390); pg.goto(base + QUIZ); pg.wait_for_selector(".qz-card input[type=tel]")
    to_reset(pg, ".qz-card"); pg.wait_for_selector("input[placeholder*='arent']")
    check("no support number: the old parent-number form is shown", pg.locator(".rs-code").count() == 0)
    pg.reload(); pg.wait_for_selector(".qz-card input[type=tel]")
    pg.locator(".qz-card input[type=tel]").fill("01000000003"); pg.locator(".qz-card input[type=tel]").press("Enter")
    check("a new account links to the privacy page", pg.locator(".rs-privacy a[href='/privacy/']").is_visible() if pg.wait_for_selector(".rs-privacy") else False)
    pg.context.close()


def owner(b, base, width, scheme):
    back, tag = Back(), "owner %dpx %s: " % (width, scheme)
    back.wa = ""
    back.rows = [{"id": "A", "status": "pending", "name": "Sara", "code": "482911", "phone": "201000000002", "parent_phone": "201100000002", "created_at": "2026-12-25 10:00:00", "note": "", "by": ""},
                 {"id": "B", "status": "used", "name": "Omar", "code": "", "phone": "", "parent_phone": "", "created_at": "2026-12-24 10:00:00", "note": "", "by": "auto"}]
    pg = page(b, base, back, width, scheme, {"student_id": "ADM", "student_name": "Owner", "session_token": "x", "role": "admin", "is_admin": True, "phone": "01000000001", "year": "Senior 1", "parent_phone": "01100000001", "site_v": 99999999})
    pg.on("dialog", lambda d: d.accept())
    pg.goto(base + "/dashboard/support.html"); pg.wait_for_selector("#su-open .su-req")
    box = pg.inner_text("#su-open")
    check(tag + "the request shows the code and both numbers", all(x in box for x in ("482911", "01000000002", "01100000002")), box)
    check(tag + "it is in the menu", pg.locator("a[href*='support']").count() > 0)
    check(tag + "no sideways scroll", wide(pg) <= 0, wide(pg))
    small = pg.eval_on_selector_all("#su-root button, #su-root input", "bs => bs.filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent)")
    check(tag + "buttons are big enough for a finger", not small, small)
    shot(pg, "support-%d-%s" % (width, scheme))
    pg.fill("#su-wa", "01099990000"); pg.click("#su-save"); pg.wait_for_function("/اتحفظ/.test(document.querySelector('#su-root').textContent)")
    check(tag + "the number is saved", back.wa == "201099990000" and pg.input_value("#su-wa") == "01099990000", back.wa)
    pg.click("#su-open .su-btn.p"); pg.wait_for_function("!document.querySelector('#su-open .su-req')")
    d = [c for c in back.calls if c["action"] == "admin_fu2_sr_decide"]
    check(tag + "approve sends that request", len(d) == 1 and d[0]["id"] == "A" and d[0]["approve"] is True, d)
    check(tag + "no page errors", not pg.errors, pg.errors)
    pg.context.close()


def privacy(b, base, width, scheme):
    tag = "privacy %dpx %s: " % (width, scheme)
    pg = page(b, base, Back(), width, scheme); pg.goto(base + "/privacy/")
    pg.wait_for_function("document.querySelector('[data-support]').href.indexOf('201099990000') !== -1")
    check(tag + "the contact button uses the support number", True)
    check(tag + "Arabic and English", "الخصوصية" in pg.inner_text("main") and "What we keep" in pg.inner_text("main"))
    check(tag + "no sideways scroll", wide(pg) <= 0, wide(pg)); check(tag + "no page errors", not pg.errors, pg.errors)
    shot(pg, "privacy-%d-%s" % (width, scheme)); pg.context.close()


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=REPO))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    with sync_playwright() as p:
        b = p.chromium.launch()
        jobs = [lambda: student(b, base, 390, "light", False), lambda: student(b, base, 1280, "dark", False), lambda: student(b, base, 390, "dark", True), lambda: student(b, base, 1280, "light", True),
                lambda: off(b, base), lambda: owner(b, base, 390, "light"), lambda: owner(b, base, 1280, "dark"), lambda: privacy(b, base, 390, "light"), lambda: privacy(b, base, 1280, "dark")]
        for i, j in enumerate(jobs):
            try: j()
            except Exception as e: check("part %d ran to the end" % (i + 1), False, e)
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (passed, failed))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
