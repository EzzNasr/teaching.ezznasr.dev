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
    def __init__(self): self.on, self.status, self.calls, self.rows, self.wa, self.session, self.n, self.block, self.note = True, "sent", [], [], "201099990000", "", 0, "", ""

    def answer(self, p):
        a = p.get("action"); self.calls.append(p)
        if a == "check_student": return {"known": p["phone"][-1] == "2", "display_name": "Sara"}
        if a == "support_info": return {"wa": self.wa if self.on else "", "name_en": "Platform Technical Support", "name_ar": "الدعم الفني"}
        if a == "reset_start":
            if self.block: return {"manual": self.block}
            self.n += 1
            return {"request": "r%d" % self.n, "minutes": 15, "left": 1}
        if a == "reset_manual": self.status = "pending"; return {"request": "m1", "ref": "4821", "hours": 24}
        if a == "reset_status": return {"status": self.status, "note": self.note}
        if a == "reset_finish" and p.get("code", "482911") != "482911": return {"ok": False, "error": "Wrong code. Check the WhatsApp message and try again."}
        if a == "reset_finish": return {"student_id": "STU-1", "student_name": "Sara", "session_token": "t1", "role": "student", "is_admin": False, "phone": "01000000002", "year": "Senior 1", "parent_phone": "01100000002"}
        if a == "p4_session_scope": return {"role": "admin", "kind": "owner", "scope": ["*"]}
        if a == "p3_session_role": return {"role": "admin"}
        if a == "admin_fu2_sr_decide":
            for r in self.rows:
                if r["id"] == p["id"]: r.update(status="verified" if p["approve"] else "rejected", by="owner", code="", phone="", parent_phone="")
            return {"status": "verified"}
        if a == "admin_fu2_sr_set": self.wa, self.session = "2" + p["wa"] if p["wa"] else "", p["session"]
        if a in ("admin_fu2_sr_list", "admin_fu2_sr_set"): return {"wa": self.wa, "session": self.session, "online": bool(self.session), "rows": self.rows}
        return {}


def page(b, base, back, width, scheme="light", session=None):
    ctx = b.new_context(viewport={"width": width, "height": 844}, color_scheme=scheme)
    def route(r):
        u = r.request.url
        if u.startswith(base): return r.continue_()
        if u.startswith("https://script.google.com/"):
            try: p = json.loads(r.request.post_data or "{}")
            except ValueError: p = {}
            return r.fulfill(status=200, content_type="application/json", body=json.dumps(dict({"ok": True}, **back.answer(p))))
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
    again = lambda: (pg.reload(), None if inline else pg.evaluate("AuthEngine.openSignIn ? AuthEngine.openSignIn() : document.querySelector('#auth-engine-widget button').click()"),
                     pg.wait_for_selector(root + " input[type=tel]"), to_reset(pg, root))
    name = "%s-%d-%s" % ("quiz" if inline else "window", width, scheme)
    to_reset(pg, root); pg.wait_for_selector(".rs-own")
    check(tag + "it asks which WhatsApp, and never for the parent's number", pg.locator(".rs-parent").is_visible() and pg.locator(root + " input").count() == 0)
    small = pg.eval_on_selector_all(".rs-host .rs-own, .rs-host .rs-parent", "bs => bs.filter(b => b.getBoundingClientRect().height < 44).length")
    check(tag + "the buttons are big enough for a finger", small == 0, small); shot(pg, "reset-where-" + name)
    # the code cannot reach that number
    back.status, back.note = "failed", "no_whatsapp"; pg.click(".rs-own"); pg.wait_for_selector(".rs-manual")
    check(tag + "a number without WhatsApp says so and offers the manual way", "not on WhatsApp" in pg.inner_text(".rs-host"))
    back.status, back.note = "sent", ""; pg.get_by_text("Try a code again").click()
    pg.click(".rs-parent"); pg.wait_for_function("/Sent/.test(document.querySelector('.rs-wait').textContent)")
    starts = [c for c in back.calls if c["action"] == "reset_start"]
    check(tag + "own and parent are sent as chosen", [c["to"] for c in starts] == ["own", "parent"], starts)
    check(tag + "no sideways scroll", wide(pg) <= 0, wide(pg)); shot(pg, "reset-code-" + name)
    again(); pg.wait_for_selector(".rs-input")
    check(tag + "coming back keeps the same request", back.n == 2, back.n)
    pw = pg.locator(".rs-host input[autocomplete=new-password]"); code = pg.locator(".rs-input"); finishes = lambda: [c for c in back.calls if c["action"] == "reset_finish"]
    code.fill("4829"); pw.fill("new-pass-1"); pw.press("Enter")
    check(tag + "a short code is refused here", "6-digit" in pg.inner_text(".rs-host") and not finishes())
    code.fill("482911"); pw.fill("short"); pw.press("Enter")
    check(tag + "a short password is refused", "8+" in pg.inner_text(".rs-host") and not finishes())
    code.fill("111111"); pw.fill("new-pass-1"); pw.press("Enter"); pg.get_by_text("Wrong code").wait_for()
    check(tag + "a wrong code can be corrected", code.is_visible())
    code.fill("\u0664\u0668\u0662 \u0669\u0661\u0661"); pw.press("Enter"); pg.wait_for_function("!!localStorage.getItem('teaching_session')")
    sent = finishes()[-1]
    check(tag + "Arabic digits work; the password is sent hashed", sent["request"] == "r2" and sent["code"] == "482911" and len(sent["new_password_hash"]) == 64 and "new-pass-1" not in json.dumps(back.calls), sent)
    check(tag + "the saved request is cleared", pg.evaluate("localStorage.getItem('teaching_reset')") is None)
    check(tag + "no page errors", not pg.errors, pg.errors)
    pg.context.close()


def by_hand(b, base, width, scheme):
    """Two codes used: the manual request, closed and opened again, denied, asked again, approved."""
    back, tag = Back(), "manual %dpx %s: " % (width, scheme); back.block = "limit"
    pg = page(b, base, back, width, scheme); root = ".qz-card"
    def again(): pg.goto(base + QUIZ); pg.wait_for_selector(root + " input[type=tel]"); to_reset(pg, root)
    again(); pg.click(".rs-own"); pg.wait_for_selector(".rs-manual")
    check(tag + "the limit is explained and only the manual way is left", "2 codes" in pg.inner_text(".rs-host") and pg.get_by_text("Try a code again").count() == 0)
    pg.click(".rs-manual"); pg.wait_for_selector(".rs-code")
    check(tag + "the request number is shown", pg.inner_text(".rs-code") == "4821"); shot(pg, "reset-manual-%d-%s" % (width, scheme))
    again(); pg.wait_for_selector(".rs-code")
    check(tag + "coming back keeps the same request", len([c for c in back.calls if c["action"] == "reset_manual"]) == 1)
    back.status = "rejected"; pg.get_by_text("Check now").click(); pg.get_by_text("did not approve").wait_for()
    check(tag + "a denied request says so", True)
    pg.get_by_text("Try again").click(); pg.click(".rs-own"); pg.click(".rs-manual"); pg.wait_for_selector(".rs-code")
    back.status = "verified"; pg.get_by_text("Check now").click()
    pw = pg.locator(".rs-host input[autocomplete=new-password]"); pw.fill("new-pass-1"); pw.press("Enter")
    pg.wait_for_function("!!localStorage.getItem('teaching_session')")
    f = [c for c in back.calls if c["action"] == "reset_finish"]
    check(tag + "approved: the password is set without a code", len(f) == 1 and f[0]["request"] == "m1" and "code" not in f[0], f)
    check(tag + "no sideways scroll, no page errors", wide(pg) <= 0 and not pg.errors, pg.errors); pg.context.close()


def off(b, base):
    back = Back(); back.on = False
    pg = page(b, base, back, 390); pg.goto(base + QUIZ); pg.wait_for_selector(".qz-card input[type=tel]")
    to_reset(pg, ".qz-card"); pg.wait_for_selector("input[placeholder*='arent']")
    check("no support number: the old parent-number form is shown", pg.locator(".rs-own").count() == 0)
    pg.reload(); pg.wait_for_selector(".qz-card input[type=tel]")
    pg.locator(".qz-card input[type=tel]").fill("01000000003"); pg.locator(".qz-card input[type=tel]").press("Enter")
    check("a new account links to the privacy page", pg.locator(".rs-privacy a[href='/privacy/']").is_visible() if pg.wait_for_selector(".rs-privacy") else False)
    pg.context.close()


def owner(b, base, width, scheme):
    back, tag = Back(), "owner %dpx %s: " % (width, scheme)
    back.wa = ""
    back.rows = [{"id": "A", "kind": "manual", "status": "pending", "name": "Sara", "code": "4821", "phone": "01000000002", "parent_phone": "01100000002", "created_at": "2026-12-25 10:00:00", "note": "limit", "by": ""},
                 {"id": "B", "kind": "code", "status": "used", "name": "Omar", "code": "", "phone": "", "parent_phone": "", "created_at": "2026-12-24 10:00:00", "note": "", "by": "auto"}]
    pg = page(b, base, back, width, scheme, {"student_id": "ADM", "student_name": "Owner", "session_token": "x", "role": "admin", "is_admin": True, "phone": "01000000001", "year": "Senior 1", "parent_phone": "01100000001", "site_v": 99999999})
    pg.on("dialog", lambda d: d.accept())
    pg.goto(base + "/dashboard/support.html"); pg.wait_for_selector("#su-open .su-req")
    box = pg.inner_text("#su-open")
    check(tag + "the request shows its number, both phones and why", all(x in box for x in ("الكودين", "4821", "01000000002", "01100000002")), box)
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
                lambda: by_hand(b, base, 390, "light"), lambda: by_hand(b, base, 1280, "dark"), lambda: off(b, base), lambda: owner(b, base, 390, "light"), lambda: owner(b, base, 1280, "dark"), lambda: privacy(b, base, 390, "light"), lambda: privacy(b, base, 1280, "dark")]
        for i, j in enumerate(jobs):
            try: j()
            except Exception as e: check("part %d ran to the end" % (i + 1), False, e)
        b.close()
    srv.shutdown()
    print("\n%d passed, %d failed" % (passed, failed))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
