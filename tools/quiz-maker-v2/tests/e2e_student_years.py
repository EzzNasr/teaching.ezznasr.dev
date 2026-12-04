#!/usr/bin/env python3
"""R-YEARS-2: sign-up choices and grade tabs in a real browser, at 390 and 1280 px, light and dark.
Sign-up (real auth.js): the list has the six choices and the picked one is sent; the profile form keeps a value that is
already on the account. Dashboards (stubbed backend): a science teacher gets Prep 3 and Senior 1 only on master, access,
grading and follow-up, even when a student of his signed up as something else; the owner also gets the other years.
No page errors and no sideways scroll.   --shots DIR saves a picture of each page."""
import json, os, sys, threading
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

SHOTS = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
YEARS = ["Prep 3", "Senior 1", "Senior 2", "Senior 3", "Engineering Student", "Other"]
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
read = lambda *p: open(os.path.join(REPO, *p), encoding="utf-8").read()

PATHS = list(json.loads(read("assets", "lesson-titles.json")))
STUDENTS = [("0101000000%d" % i, "Student %d" % i, y) for i, y in enumerate(["Prep 3", "Senior 1", "Senior 2", "Engineering Student"])]

def answers(scope):
    """What the server would send this account: lessons of its subjects only."""
    mine = [p for p in PATHS if scope == ["*"] or p.split("/")[0] in scope]
    fu = json.loads(read("dashboard", "_fixtures", "followup-overview.json"))
    fu = fu.get("overview", fu)
    fu["all_lessons"] = [{"path": p} for p in mine]
    fu["lessons"] = {k: v for k, v in fu["lessons"].items() if k in mine}
    for s, (_, _, y) in zip(fu["students"].values(), STUDENTS):
        s["year"] = y
    return {
        "p4_session_scope": {"ok": True, "kind": "owner" if scope == ["*"] else "teacher", "role": "admin" if scope == ["*"] else "teacher", "scope": scope},
        "admin_get_all": {"ok": True, "quiz_results": [], "submissions": [],
                          "students": [{"phone": p, "display_name": n, "year": y, "parent_phone": "", "created_at": "2026-12-01"} for p, n, y in STUDENTS]},
        "admin_grading_queue": {"ok": True, "items": [], "counts": {"pending": 0, "graded": 0}},
        "admin_followup_overview": fu,
        "admin_access_overview": {"ok": True, "today": "2026-12-04", "access": [], "payments": [], "videos": [], "quizzes": [], "lesson_locks": [],
                                  "counts": {"pending": 0, "ending_soon": 0, "lessons_locked": 0, "videos_locked": 0, "videos_open": 0, "quizzes_locked": 0},
                                  "all_lessons": [{"lesson": p, "track": p.split("/")[0]} for p in mine],
                                  "roster": [{"phone": p, "name": n, "year": y} for p, n, y in STUDENTS],
                                  "groups": [{"group": "G1", "grants": [], "members": [{"phone": p, "name": n, "known_student": True} for p, n, _ in STUDENTS]}]},
        "admin_fu2_group_duplicates": {"ok": True, "duplicates": []},
    }

AUTH_STUB = """(function(){var A=%s, S={student_id:'01000000009',student_name:'Test',session_token:'t',year:'Senior 1',parent_phone:'01100000009',role:'%s',is_admin:%s};
function call(s,p){return Promise.resolve(JSON.parse(JSON.stringify(A[p.action]||{ok:true})));}
window.AuthEngine={mount:function(q,cb){setTimeout(function(){cb(S)},0)},getSession:function(){return S},clearSession:function(){},adminCall:call,
adminGetAll:function(s){return call(s,{action:'admin_get_all'})}};})();"""

def tabs(pg, sel, attr=None):
    return pg.eval_on_selector_all(sel, "(ns, a) => ns.map(n => a ? n.getAttribute(a) : Array.from(n.childNodes).filter(c => c.nodeType === 3).map(c => c.data).join('').trim())", attr)

# page, wait for, tabs selector, attribute, the fixed first entry, science teacher, owner's extra years (subset check)
PAGES = [
    ("master", "#dashboard .dash-tab", "#dashboard .dash-tabs .dash-tab", None, "All years", ["Prep 3", "Senior 1"], ["Prep 3", "Senior 1", "Senior 2", "Engineering Student"]),
    ("access", ".ac-yearbar", ".ac-yearbar .ac-seg-btn", "data-year", "all", ["Prep 3", "Senior 1"], ["Prep 3", "Senior 1", "Senior 2", "Engineering Student"]),
    ("grading", "#g-root .g-bar", "#g-root .g-bar label:first-child option", "value", "", ["Prep 3", "Senior 1"], YEARS),
    ("followup", "#fu-year button", "#fu-year button", "data-year", "all", ["p3", "1"], ["p3", "1", "2", "eng"]),
]

with sync_playwright() as p:
    browser = p.chromium.launch()

    def ctx_for(width, theme, stub=None, gas=None, store=None):
        ctx = browser.new_context(viewport={"width": width, "height": 900})
        ctx.add_init_script("try{['teaching-theme','master-dashboard-theme','student-dashboard-theme'].forEach(function(k){localStorage.setItem(k,'%s')});"
                            "sessionStorage.setItem('access-tab','groups');%s}catch(e){}" % (theme, store or ""))
        if stub:
            ctx.route("**/assets/auth.js*", lambda r: r.fulfill(status=200, content_type="text/javascript", body=stub))
        if gas:
            ctx.route("https://script.google.com/**", gas)
        seal(ctx, allow=(base,) + (("https://script.google.com/",) if gas else ()))
        pg = ctx.new_page()
        pg.set_default_timeout(8000)
        pg.errors = []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        return ctx, pg

    def finish(pg, tag, shot):
        check(tag + ": theme applied", pg.evaluate("document.documentElement.getAttribute('data-theme')") == shot.rsplit("-", 1)[1])
        check(tag + ": no page errors", not pg.errors, pg.errors)
        over = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(tag + ": no sideways scroll", over <= 1, over)
        if SHOTS:
            pg.screenshot(path=os.path.join(SHOTS, shot + ".jpg"), type="jpeg", quality=60)

    for width in (390, 1280):
        for theme in ("light", "dark"):
            for who, scope in (("teacher", ["science"]), ("owner", ["*"])):
                stub = AUTH_STUB % (json.dumps(answers(scope)), "teacher" if who == "teacher" else "admin", "false" if who == "teacher" else "true")
                for page, ready, sel, attr, first, teacher, owner in PAGES:
                    tag = "%s %s %d %s" % (page, who, width, theme)
                    # follow-up remembers the chosen year: one that is not on this account's bar must not hide everything
                    ctx, pg = ctx_for(width, theme, stub, store="localStorage.setItem('fu-year','3');")
                    pg.goto(base + "/dashboard/" + page + ".html", wait_until="load")
                    try:
                        pg.wait_for_selector(ready)
                        got = tabs(pg, sel, attr)
                        check(tag + ": the right years", got == [first] + (teacher if who == "teacher" else owner), got)
                        if page == "followup":
                            check(tag + ": a remembered year that is not here falls back to all", pg.get_attribute("#fu-year button[data-year='all']", "aria-checked") == "true")
                        finish(pg, tag, "%s-%s-%d-%s" % (page, who, width, theme))
                    except Exception as e:
                        check(tag + ": page opens", False, "%s | %s" % (e, pg.errors))
                    ctx.close()

            # ---- sign-up, with the real auth.js
            sent = []
            def gas(route):
                body = json.loads(route.request.post_data or "{}")
                sent.append(body)
                a = body.get("action")
                out = {"ok": True}
                if a == "check_student":
                    out["known"] = False
                if a in ("register_student", "update_profile"):
                    out.update(student_id="01012345678", student_name="New", session_token="t", year=body["year"], parent_phone=body["parent_phone"], is_admin=False)
                if a == "get_my_results":
                    out.update(quiz_results=[], submissions=[])
                route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(out))
            tag = "sign-up %d %s" % (width, theme)
            ctx, pg = ctx_for(width, theme, gas=gas)
            pg.goto(base + "/dashboard/student.html", wait_until="load")
            pg.fill("#authgate input[type=tel]", "01012345678")
            pg.press("#authgate input[type=tel]", "Enter")
            pg.wait_for_selector("#authgate select")
            opts = pg.eval_on_selector_all("#authgate select option", "ns => ns.map(n => n.value)")
            check(tag + ": the six choices", opts == [""] + YEARS, opts)
            finish(pg, tag, "signup-%d-%s" % (width, theme))
            pg.fill("#authgate input[autocomplete=name]", "New Student")
            pg.fill("#authgate input[type=tel]", "01198765432")
            pg.fill("#authgate input[type=password]", "longenough1")
            pg.select_option("#authgate select", "Engineering Student")
            pg.press("#authgate input[type=password]", "Enter")
            pg.wait_for_timeout(600)
            reg = [b for b in sent if b.get("action") == "register_student"]
            check(tag + ": the choice is sent", len(reg) == 1 and reg[0]["year"] == "Engineering Student", reg or pg.inner_text("#authgate"))
            ctx.close()

    # ---- an account with an older value and no parent number: the profile form keeps the value
    ver = read("assets", "auth.js").split("SITE_VERSION = ")[1].split(";")[0].strip('" ')
    sess = {"student_id": "01012345678", "student_name": "Old", "session_token": "t", "year": "Grade 9", "parent_phone": "", "is_admin": False, "site_v": ver}
    ctx, pg = ctx_for(390, "light", gas=gas, store="localStorage.setItem('teaching_session',%s);" % json.dumps(json.dumps(sess)))
    pg.goto(base + "/dashboard/student.html", wait_until="load")
    pg.wait_for_selector("#authgate select")
    check("profile form: the value already on the account stays chosen", pg.input_value("#authgate select") == "Grade 9", pg.input_value("#authgate select"))
    ctx.close()
    browser.close()

print("\n%s" % ("ALL PASSED" if not fails else "%d FAILED" % fails))
sys.exit(1 if fails else 0)
