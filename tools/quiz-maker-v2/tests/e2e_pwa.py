#!/usr/bin/env python3
"""R-PWA-1: the site as a home-screen app, in a real browser. sw.js shows offline.html when there is no internet (the
server is really stopped), caches nothing else, and the page comes back by itself; brand.js registers it on the live
host only; app.html opens on the right phone's steps, offers Chrome's install button, and says so when already
installed; the home page links to it, except when opened from the icon."""
import os, re, sys, threading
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
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else "  " + str(detail)[:300]))
    fails += 0 if ok else 1

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def serve(port=0):
    s = ThreadingHTTPServer(("127.0.0.1", port), partial(Quiet, directory=REPO))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s

SHOTS = os.environ.get("PWA_SHOTS")
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"

srv = serve()
port = srv.server_address[1]
base = "http://127.0.0.1:%d" % port

brand = open(os.path.join(REPO, "assets", "brand.js"), encoding="utf-8").read()
check("brand.js registers /sw.js, on the live host only",
      re.search(r"hostname !== 'teaching\.ezznasr\.dev'.{0,80}return;.*register\('/sw\.js'", brand, re.S) is not None)

with sync_playwright() as p:
    browser = p.chromium.launch()

    # ---- no internet. No seal() here: request routing and service workers do not mix; blocking other hosts by DNS does.
    b2 = p.chromium.launch(args=["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
    ctx = b2.new_context(viewport={"width": 390, "height": 800}, color_scheme="dark")
    pg = ctx.new_page()
    pg.goto(base + "/app.html", wait_until="load")
    check("a test server gets no service worker by itself", pg.evaluate("navigator.serviceWorker.getRegistrations().then(r => r.length)") == 0)
    pg.evaluate("""async () => { await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r)); }""")
    pg.goto(base + "/math/", wait_until="load")
    check("with internet, pages open as usual", "مفيش إنترنت" not in pg.inner_text("body"))
    kept = pg.evaluate("""async () => { const out = []; for (const k of await caches.keys())
        for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; }""")
    check("only the offline page is stored on the phone", kept == ["/offline.html"], kept)
    resp = pg.goto(base + "/no-such-page", wait_until="load")
    check("a missing page is still a 404, not 'no internet'", resp.status == 404 and "مفيش إنترنت" not in pg.inner_text("body"), resp.status)
    srv.shutdown(); srv.server_close()
    pg.goto(base + "/science/", wait_until="load")
    check("no internet: the Arabic offline page, at the page's own address",
          "مفيش إنترنت" in pg.inner_text("h1") and pg.url.endswith("/science/"), pg.url)
    check("offline page follows dark mode", pg.evaluate("document.documentElement.dataset.theme") == "dark")
    check("offline page: no sideways scroll", pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
    if SHOTS: pg.screenshot(path=os.path.join(SHOTS, "offline.png"))
    srv = serve(port)
    pg.click("#retry")
    pg.wait_for_function("!document.getElementById('retry')", timeout=8000)
    check("internet back: 'try again' opens the page", pg.title() and "مفيش إنترنت" not in pg.title(), pg.title())
    b2.close()

    # ---- the guide
    for name, ua, on, off in (("iPhone", IPHONE, "#iphone", "#android"), ("Android", ANDROID, "#android", "#iphone")):
        for width, dark in ((320, False), (390, True)):
            tag = "%s %dpx: " % (name, width)
            ctx = browser.new_context(viewport={"width": width, "height": 800}, user_agent=ua, color_scheme="dark" if dark else "light")
            seal(ctx, allow=(base,))
            pg = ctx.new_page()
            errors = []
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.goto(base + "/app.html", wait_until="load")
            check(tag + "its own steps are open", pg.is_visible(on) and not pg.is_visible(off))
            check(tag + "no sideways scroll", pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
            if SHOTS: pg.screenshot(path=os.path.join(SHOTS, "app-%s-%d.png" % (name, width)), full_page=True)
            pg.click("#tabs button[data-os='%s']" % off[1:])
            check(tag + "the other phone is one tap away", pg.is_visible(off) and not pg.is_visible(on))
            check(tag + "no script errors", not errors, errors)
            ctx.close()

    ctx = browser.new_context(viewport={"width": 390, "height": 800}, user_agent=ANDROID)
    seal(ctx, allow=(base,))
    pg = ctx.new_page()
    pg.goto(base + "/app.html", wait_until="load")
    check("no install button until Chrome offers it", not pg.is_visible("#install"))
    pg.evaluate("""() => { const e = new Event('beforeinstallprompt', {cancelable: true}); e.prompt = () => { window.asked = (window.asked || 0) + 1; }; window.dispatchEvent(e); }""")
    check("Chrome offers it: the button shows", pg.is_visible("#install"))
    pg.click("#install")
    check("tapping it asks Chrome once, then hides", pg.evaluate("window.asked") == 1 and not pg.is_visible("#install"))
    pg.evaluate("window.dispatchEvent(new Event('appinstalled'))")
    check("installed: 'all set', no steps left", pg.is_visible("#installed") and not pg.is_visible("#android") and not pg.is_visible("#tabs"))

    pg.goto(base + "/", wait_until="load")
    link = pg.locator("a.app-link")
    check("home page links to the guide", link.count() == 1 and link.is_visible() and link.get_attribute("href") == "/app")
    check("home page link is a comfortable tap", link.bounding_box()["height"] >= 44, link.bounding_box())
    if SHOTS: pg.screenshot(path=os.path.join(SHOTS, "home.png"), full_page=True)
    browser.close()

srv.shutdown()
print("\n%d failure(s)" % fails)
sys.exit(1 if fails else 0)
