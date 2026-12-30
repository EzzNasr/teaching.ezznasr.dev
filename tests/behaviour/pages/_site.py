"""What every page test uses: the local site with its invented school, a sealed browser, and PASS/FAIL lines.

    from _site import run
    def test(t):
        with t.step("a student sees her name"):
            page = t.open("/dashboard/student.html", who="sara")
            t.see(page, "Sara Mahmoud")
    run(test)

`who` is a key of the school (owner, math, code, helper, sara, omar, nour, hana, ali) or None for a visitor.
"""
import json
import os
import re
import struct
import subprocess
import sys
import traceback
import urllib.request
import zlib
from contextlib import contextmanager

from playwright.sync_api import sync_playwright, expect

HERE = os.path.dirname(os.path.abspath(__file__))
SIZES = {"desktop": {"width": 1280, "height": 800}, "phone": {"width": 390, "height": 844},
         "common phone": {"width": 360, "height": 780}, "small phone": {"width": 320, "height": 568}}
BACKEND = "https://script.google.com/"
CORS = {"Access-Control-Allow-Origin": "*"}
TIMEOUT = 7000
NOISE = "Transition was aborted because of invalid state"   # the browser giving up a page-change animation


class Failed(Exception):
    pass


class T:
    def __init__(self, browser, base, world):
        self.browser, self.base, self.world = browser, base, world
        self.lessons = world["lessons"]
        self.passed = self.failed = 0
        self.errors, self.notfound, self.dialogs = [], [], []
        self.contexts = []

    # ---- the school
    def person(self, who):
        return self.world["people"][who]

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=10) as r:
            return json.loads(r.read().decode("utf-8"))

    def rows(self, tab, **where):
        """Saved rows of a tab, by column name, keeping only those that match `where` (compared as text)."""
        return [r for r in self.get("/__test/rows?tab=" + urllib.request.quote(tab))
                if all(str(r.get(k)) == str(v) for k, v in where.items())]

    def api(self, **body):
        req = urllib.request.Request(self.base + "/__api", data=json.dumps(body).encode("utf-8"), method="POST")
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode("utf-8"))

    def login(self, who):
        """Signs the person in at the backend and returns what a page keeps after signing in."""
        p = self.person(who)
        r = self.api(action="login_student", phone=p["phone"], password_hash=p["hash"])
        if not r.get("ok"):
            raise Failed("could not sign in %s: %s" % (who, r))
        keys = ("student_id", "student_name", "session_token", "year", "parent_phone", "is_admin", "role")
        return dict({k: r.get(k) for k in keys}, site_v=99999999)

    # ---- the browser
    def context(self, who=None, size="desktop", storage=None):
        items = dict(storage or {})
        if who:
            items["teaching_session"] = json.dumps(self.login(who))
        ctx = self.browser.new_context(
            viewport=SIZES[size], service_workers="block", locale="en-GB", timezone_id="Africa/Cairo",
            has_touch=size != "desktop",
            storage_state={"cookies": [], "origins": [{"origin": self.base, "localStorage": [
                {"name": k, "value": v} for k, v in items.items()]}]})
        ctx.set_default_timeout(TIMEOUT)
        ctx.clock.install(time=self.world["now"])          # the school's day, so "today" never depends on the PC
        ctx.route("**/*", self._route)
        ctx.on("page", self._watch)
        self.contexts.append(ctx)
        return ctx

    def _route(self, route):
        req = route.request
        url = req.url
        if url.startswith(self.base) or url.startswith("data:") or url.startswith("blob:"):
            return route.continue_()
        if url.startswith(BACKEND):
            query = url.split("?", 1)[1] if "?" in url else ""
            call = urllib.request.Request(self.base + "/__api" + ("?" + query if query else ""), data=req.post_data_buffer, method=req.method)
            with urllib.request.urlopen(call, timeout=10) as r:
                body = r.read()
            try:
                return route.fulfill(status=200, headers=dict(CORS, **{"Content-Type": "application/json; charset=utf-8"}), body=body)
            except Exception:
                return None          # the page was closed while waiting
        if url.startswith("https://api.github.com/") and "/git/trees/" in url:     # the list of the site's files
            with urllib.request.urlopen(self.base + "/__test/tree", timeout=10) as r:
                return route.fulfill(status=200, content_type="application/json", headers=CORS, body=r.read())
        # nothing else leaves this computer: fonts, video players and the like get an empty answer
        kind = "text/css" if ".css" in url or "fonts.googleapis" in url else "text/html" if req.resource_type == "document" else "text/javascript"
        return route.fulfill(status=200, content_type=kind, headers=CORS, body="")

    def _watch(self, page):
        page.on("pageerror", lambda e: NOISE not in str(e) and self.errors.append("%s: %s" % (page.url.split(self.base)[-1], e)))
        page.on("console", lambda m: m.type == "error" and NOISE not in m.text and self.errors.append("%s: %s" % (page.url.split(self.base)[-1], m.text)))
        page.on("response", lambda r: r.url.startswith(self.base) and r.status >= 400 and self.notfound.append("%d %s" % (r.status, r.url[len(self.base):])))
        page.on("dialog", self._dialog)

    def _dialog(self, d):
        self.dialogs.append(d.message)
        d.accept(getattr(self, "prompt_answer", None) or d.default_value) if d.type == "prompt" else d.accept()

    def open(self, path, who=None, size="desktop", storage=None, ctx=None):
        ctx = ctx or self.context(who, size, storage)
        page = ctx.new_page()
        page.goto(self.base + path)
        return page

    # ---- looking
    def see(self, page_or_locator, text, timeout=TIMEOUT):
        """The person can see this text (a string or a compiled pattern)."""
        loc = page_or_locator.get_by_text(text).filter(visible=True).first
        try:
            loc.wait_for(state="visible", timeout=timeout)
        except Exception:
            raise Failed("does not show %r; the page shows: %s" % (getattr(text, "pattern", text), self.text(page_or_locator)[-700:]))
        return loc

    def not_see(self, page_or_locator, text):
        n = page_or_locator.get_by_text(text).filter(visible=True).count()
        if n:
            raise Failed("shows %r and should not" % getattr(text, "pattern", text))

    def text(self, page_or_locator):
        try:
            loc = page_or_locator.locator("body") if hasattr(page_or_locator, "goto") else page_or_locator
            return re.sub(r"\s+", " ", loc.first.inner_text(timeout=2000))
        except Exception as e:
            return "(no text: %s)" % e

    def wait_until(self, page, fn, what, timeout=TIMEOUT):
        """Waits for something on the server or the page to become true."""
        for _ in range(int(timeout / 100)):
            v = fn()
            if v:
                return v
            page.wait_for_timeout(100)
        raise Failed("never happened: " + what)

    def wait_rows(self, page, tab, what, **where):
        return self.wait_until(page, lambda: self.rows(tab, **where), what)

    def no_sideways_scroll(self, page):
        over = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        if over > 1:
            wide = page.evaluate("""(() => { const w = document.documentElement.clientWidth;
                return [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > w + 1 && e.offsetParent)
                  .slice(0, 4).map(e => e.tagName + '.' + e.className + ' "' + (e.innerText || '').slice(0, 30) + '"'); })()""")
            raise Failed("scrolls sideways by %dpx (%s)" % (over, "; ".join(wide)))

    # ---- reporting
    def check(self, name, cond, why=""):
        if cond:
            self.passed += 1
            print("PASS " + name, flush=True)
        else:
            self.failed += 1
            print("FAIL %s -> %s" % (name, str(why)[:700]), flush=True)

    @contextmanager
    def step(self, name):
        errors, missing = len(self.errors), len(self.notfound)
        try:
            yield
            if self.errors[errors:]:
                raise Failed("JavaScript errors: " + " | ".join(self.errors[errors:][:4]))
            if self.notfound[missing:]:
                raise Failed("missing files: " + ", ".join(self.notfound[missing:][:4]))
        except Exception as e:
            msg = str(e).split("\nCall log:")[0] if not isinstance(e, Failed) else str(e)
            if not isinstance(e, (Failed, AssertionError)):
                where = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.startswith(HERE) and not f.filename.endswith("_site.py")]
                msg = "%s (line %s: %s) %s" % (type(e).__name__, where[-1].lineno if where else "?", where[-1].line if where else "", msg)
            self.check(name, False, msg.replace("\n", " "))
        else:
            self.check(name, True)
        finally:
            for c in self.contexts:
                try:
                    c.close()
                except Exception:
                    pass
            self.contexts = []


@contextmanager
def server():
    proc = subprocess.Popen(["node", os.path.join(HERE, "_server.js"), "0"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="utf-8")
    try:
        line = proc.stdout.readline()
        if not line.startswith("ready "):
            raise RuntimeError("the test server did not start: " + line)
        yield "http://127.0.0.1:" + line.split()[1]
    finally:
        proc.kill()


def run(*tests):
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", errors="replace")
    with server() as base, sync_playwright() as p:
        browser = p.chromium.launch()
        with urllib.request.urlopen(base + "/__test/world", timeout=10) as r:
            world = json.loads(r.read().decode("utf-8"))
        t = T(browser, base, world)
        for test in tests:
            try:
                test(t)
            except Exception as e:
                t.check(test.__name__, False, repr(e))
        browser.close()
    print("\n%d pass, %d fail" % (t.passed, t.failed))
    sys.exit(1 if t.failed or not t.passed else 0)


def photo():
    """A small invented picture, for the pages that ask for a photo of a written answer."""
    w, h = 600, 800
    raw = b"".join(b"\0" + bytes((x * y) % 251 for x in range(w)) for y in range(h))
    chunk = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    return {"name": "answer.png", "mimeType": "image/png", "buffer": data}


def button(where, name):
    """A button or tab by the words on it (a string means "contains", any case)."""
    name = re.compile(re.escape(name), re.I) if isinstance(name, str) else name
    return where.get_by_role("button", name=name).or_(where.get_by_role("tab", name=name)).filter(visible=True).first


def card(page, text, control):
    """The smallest box on the page that holds both this text and a button or link with this name."""
    has = page.get_by_role("button", name=control).or_(page.get_by_role("link", name=control))
    return page.locator("div, article, li, section, tr, details, form").filter(has_text=text).filter(has=has).filter(visible=True).last
