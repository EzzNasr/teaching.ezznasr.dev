#!/usr/bin/env python3
"""R-VPARTS-2: a lesson in several parts, in a real browser. The lesson page (real video.js + real Code.gs behind it,
a fake YouTube player that "plays" 60 s at once): the list above the player, switching, the watched ticks, what is
reported to record_watch, titles only while locked, one-video lessons unchanged, 390 px. Then the teacher page
dashboard/my-lessons.html (?mock=1): split, add, reorder, remove, save, reload.
Optional argument: a folder for screenshots."""
import json
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import e2e_video as E
from playwright.sync_api import sync_playwright
from _hermetic import seal

SHOTS = sys.argv[1] if len(sys.argv) > 1 else ""
LESSON = "zz-test/step3"
ID = ["PARTonePART", "PARTtwoPART", "PARTthrPART"]
check = E.check
NOSCROLL = "document.documentElement.scrollWidth <= window.innerWidth + 1"
PLAYER = """<script>
addEventListener('message', function (e) {
  var d = JSON.parse(e.data); if (d.event !== 'listening') return;
  function say(i) { parent.postMessage(JSON.stringify({ event: 'infoDelivery', info: i }), '*'); }
  say({ playerState: 1, duration: 60, currentTime: 0 });
  for (var t = 5; t < 60; t += 5) say({ currentTime: t });
  say({ playerState: 0 });
});</script>"""


def shot(pg, name):
    if SHOTS:
        pg.screenshot(path=os.path.join(SHOTS, name + ".png"))


def site(browser, session=None):
    s = E.Site(browser, session)
    s.ctx.route("https://www.youtube-nocookie.com/**", lambda r: r.fulfill(status=200, content_type="text/html", body=PLAYER))
    return s


def lesson_page(browser):
    set_parts = lambda parts: E.api(dict(E.TOK, action="admin_set_video_parts", lesson=LESSON, parts=parts))
    student = E.session_for("01000000021", "pw", "Sara")
    r = set_parts([{"video_url": "https://youtu.be/" + ID[0], "title": "Prim's algorithm"}, {"video_url": "https://youtu.be/" + ID[1], "title": "خوارزمية كروسكال"},
                   {"video_url": "https://youtu.be/" + ID[2]}])
    check("three parts saved", r.get("ok"), r)

    s = site(browser, student)
    pg = s.open()
    pg.wait_for_selector(".vp-parts")
    pg.wait_for_selector(".vp-paywall")
    check("locked: the titles are a plain list, not buttons", pg.locator(".vp-parts div.vp-part").count() == 3 and pg.locator(".vp-parts button").count() == 0)
    check("locked: no video id reached the browser", not any(i in b for i in ID for b in s.bodies))
    shot(pg, "locked")
    s.close()

    E.api(dict(E.TOK, action="admin_grant_access", phone="01000000021", scope=LESSON, never=True))
    s = site(browser, student)
    pg = s.open()
    pg.wait_for_selector(".vp-parts button")
    txt = pg.locator(".vp-part-t").all_inner_texts()
    check("the parts are listed in order; a part without a title is Part 3", txt == ["Prim's algorithm", "خوارزمية كروسكال", "Part 3"], txt)
    check("the list is above the player", pg.evaluate("document.querySelector('.vp-parts').nextElementSibling === document.querySelector('.media-slot')"))
    check("part 1 shows first, marked as current", E.slot_video_id(pg) == ID[0] and pg.locator(".vp-part").nth(0).get_attribute("aria-current") == "true")
    shot(pg, "open")
    pg.click(".media-slot .vp-poster")
    pg.wait_for_selector(".vp-part.is-done")
    check("a watched part gets a tick", pg.locator(".vp-part-n").all_inner_texts() == ["\u2713", "2", "3"], pg.locator(".vp-part-n").all_inner_texts())
    check("one part watched does not mark the lesson watched", not pg.evaluate("localStorage.getItem('handasa:watched')"))
    pg.locator(".vp-part").nth(1).click()
    pg.wait_for_function("document.querySelectorAll('.vp-part.is-done').length === 2")
    check("pressing part 2 plays it at once (no second press), one player only", E.slot_video_id(pg) == ID[1] and pg.locator(".media-slot iframe").count() == 1)
    check("the keyboard focus stays on the pressed part", pg.evaluate("document.activeElement.classList.contains('is-on')"))
    pg.locator(".vp-part").nth(2).click()
    pg.wait_for_function("localStorage.getItem('handasa:watched')")
    check("the lesson is marked watched after the last part", True)
    pg.wait_for_timeout(400)
    sent = [c.get("video") for c in s.calls if c.get("action") == "record_watch"]
    check("each part is reported with its own video", set(sent) == set(ID), sent)
    shot(pg, "all-watched")
    before = len(sent)
    pg.reload()
    pg.wait_for_function("document.querySelectorAll('.vp-part.is-done').length === 3")
    check("the ticks survive a reload", True)
    pg.set_viewport_size({"width": 390, "height": 800})
    check("390 px: no sideways scroll, parts are easy to press", pg.evaluate(NOSCROLL) and pg.evaluate("[...document.querySelectorAll('.vp-part')].every(b => b.offsetHeight >= 44)"))
    shot(pg, "phone")
    s.close()

    set_parts([{"video_url": "https://youtu.be/" + ID[0], "title": "x"}])
    s = site(browser, student)
    pg = s.open()
    pg.wait_for_selector(".vp-poster")
    check("one part = an ordinary lesson: no list", pg.locator(".vp-parts").count() == 0)
    pg.click(".vp-poster")
    pg.wait_for_function("localStorage.getItem('handasa:watched')")
    check("one video: reported as before, without a part", all("video" not in c for c in s.calls if c.get("action") == "record_watch"))
    s.close()


def teacher_page(browser):
    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=E.SITE_ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    seal(ctx, (base,))
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.set_default_timeout(7000)
    pg.goto(base + "/dashboard/my-lessons.html?mock=1#/lesson/" + "science/secondary/grade-1-secondary/chapter-1-lesson-1".replace("/", "%2F"))
    if not pg.locator("#ml-videos").count():
        pg.wait_for_timeout(500)
    pg.click("#ml-split")
    row = lambda i: pg.locator(".l-part").nth(i)
    check("splitting starts with today's video as part 1 and an empty part 2", pg.locator(".l-part").count() == 2 and "aaaaaaaaaaa" in row(0).locator("input[type=url]").input_value())
    pg.click("#ml-parts-save")
    check("a part without a link is not saved", pg.locator("#ml-vparts .l-msg.err").count() == 1)
    row(0).locator("input[type=text]").fill("A")
    row(1).locator("input[type=text]").fill("B")
    row(1).locator("input[type=url]").fill("https://youtu.be/bbbbbbbbbbb")
    pg.click("#ml-part-add")
    row(2).locator("input[type=text]").fill("C")
    row(2).locator("input[type=url]").fill("https://youtu.be/ccccccccccc")
    row(2).locator("button").nth(0).click()            # C up: A C B
    row(0).locator("button").nth(2).click()            # remove A: C B
    pg.click("#ml-parts-save")
    pg.wait_for_selector("#ml-vparts .l-msg.ok")
    vals = [row(i).locator("input[type=text]").input_value() for i in range(pg.locator(".l-part").count())]
    check("add, move and remove, then save", vals == ["C", "B"], vals)
    shot(pg, "teacher")
    pg.set_viewport_size({"width": 390, "height": 800})
    check("teacher page at 390 px: no sideways scroll", pg.evaluate(NOSCROLL))
    pg.locator("#ml-vparts").scroll_into_view_if_needed()
    shot(pg, "teacher-phone")
    check("no script errors", not errs, errs)
    ctx.close()
    srv.shutdown()


backend = E.start_backend()
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        lesson_page(b)
        teacher_page(b)
        b.close()
finally:
    backend.terminate()
print("\n%d passed, %d failed" % (E.passed, E.failed))
sys.exit(1 if E.failed else 0)
