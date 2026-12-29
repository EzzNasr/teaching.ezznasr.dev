// S1: student page (attend/attend.js + index.html) in a stub browser. node tests/attendance/student_page.test.js
// The stub DOM is built from the REAL index.html ids, so a script reference to a missing element fails loudly.
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const site = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(site, "attend/index.html"), "utf8");
const src = fs.readFileSync(path.join(site, "attend/attend.js"), "utf8");
const BASE_CFG = require(path.join(site, "contract/att_config.js"));
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 1500) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return; await wait(5); } assert.fail("timeout waiting for: " + what); }

function mkEl(id, hidden, disabled) {
  const h = {}, e = { id, hidden: !!hidden, textContent: "", className: "", value: "", readOnly: false, disabled: !!disabled, children: [], style: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener(t, f) { (h[t] = h[t] || []).push(f); }, focus() {}, appendChild(c) { e.children.push(c); return c; },
    click() { if (e.disabled || e.hidden) return; (h.click || []).forEach(f => f({})); }, fire(t, ev) { (h[t] || []).forEach(f => f(ev || {})); } };
  Object.defineProperty(e, "innerHTML", { get() { return e._html || ""; }, set(v) { e._html = String(v); } });
  Object.defineProperty(e, "firstChild", { get() { return e._html ? { html: true } : (e.children[0] || null); } });
  return e;
}
// opts: perm ('granted'|'prompt'|'denied'|undefined=no Permissions API), geo(call#, options) -> {ok,coords}|{code}|'hang', api(action,payload) -> object|Promise, cfg overrides, ls seed, ua
function boot(opts = {}) {
  const ids = {}; for (const m of html.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) ids[m[3]] = [/\bhidden\b/.test(m[2] + " " + m[4]), /\bdisabled\b/.test(m[2] + " " + m[4])];
  const els = {}; Object.keys(ids).forEach(i => els[i] = mkEl(i, ids[i][0], ids[i][1]));
  const ls = Object.assign({}, opts.ls || {}), geoCalls = [], apiCalls = [], docH = {}, winH = {};
  let permChange = null;
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, setInterval, clearInterval, TextEncoder, URLSearchParams, crypto: require("crypto").webcrypto });
  ctx.window = ctx; ctx.self = ctx;
  ctx.ATT_CONFIG = Object.assign({}, BASE_CFG, opts.cfg || {});
  ctx.document = { getElementById: i => els[i] || null, createElement: t => t === "canvas" ? { getContext: () => null } : mkEl("_" + t), cookie: "", hidden: false,
    addEventListener: (t, f) => { (docH[t] = docH[t] || []).push(f); } };
  ctx.addEventListener = (t, f) => { (winH[t] = winH[t] || []).push(f); };
  ctx.localStorage = { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } };
  ctx.location = { search: opts.qs === undefined ? "?s=S-1&t=tok" : opts.qs, protocol: "https:" };
  ctx.screen = { width: 390, height: 844 };
  ctx.isSecureContext = opts.insecure ? false : true;
  const nav = { language: "en", hardwareConcurrency: 4, userAgent: opts.ua || "Mozilla/5.0 (Linux; Android 14) Chrome/120", onLine: opts.online !== false, maxTouchPoints: 5 };
  if (!opts.noGeo) nav.geolocation = { getCurrentPosition(ok2, err, o) {
    const n = geoCalls.push(o); const r = (opts.geo || (() => ({ ok: true, coords: { latitude: 31.2, longitude: 29.9, accuracy: 12 } })))(n, o);
    if (r === "hang") return;
    setTimeout(() => r.coords ? ok2({ coords: r.coords }) : err({ code: r.code }), 1);
  } };
  if (opts.perm) { const state = { state: opts.perm, addEventListener(t, f) { if (t === "change") permChange = f; } }; nav.permissions = { query: async () => state }; ctx._permState = state; }
  if (opts.getDirectory) nav.storage = { getDirectory: opts.getDirectory };   // private-tab check (D28)
  ctx.navigator = nav;
  ctx.attApi = { call: (a, p) => { apiCalls.push({ action: a, payload: p }); const r = opts.api ? opts.api(a, p) : undefined; return Promise.resolve(r === undefined ? defaultApi(a, p) : r); } };
  const now = Date.now();
  function defaultApi(a) {
    if (a === "att_ticket") return { ok: true, ticket: "TK", expires_at: now + 240000, close_utc: new Date(now + 300000).toISOString(), server_utc: new Date().toISOString() };
    if (a === "att_attend") return { ok: true, status: "recorded", server_utc: new Date().toISOString(), name: "Ali" };
    if (a === "att_signup") return { ok: true, status: "registered" };
    if (a === "att_change_device") return { ok: true, status: "pending", req_id: "R1" };
    return { ok: false, code: "UNKNOWN_ACTION" };
  }
  vm.runInContext(fs.readFileSync(path.join(site, "attend/location-help.js"), "utf8"), ctx, { filename: "location-help.js" });
  vm.runInContext(src, ctx, { filename: "attend.js" });
  const page = { els, ls, geoCalls, apiCalls, ctx, docH, winH,
    shown: () => ["gate", "form", "done"].filter(v => !els[v].hidden),
    acts: () => apiCalls.map(c => c.action),
    last: a => apiCalls.filter(c => c.action === a).pop(),
    setPerm(s) { ctx._permState.state = s; if (permChange) permChange(); },
    stop() { vm.runInContext("void 0", ctx); } };
  return page;
}
const AR_RE = /[؀-ۿ]/;
const okGeo = () => ({ coords: { latitude: 31.2, longitude: 29.9, accuracy: 12 } });
const timers = []; const origSI = global.setInterval;

(async () => {
  console.log("boot without a QR");
  let p = boot({ qs: "" }); await wait(20);
  ok(/Scan the QR/.test(p.els.msg.textContent) && p.shown().length === 0, "no QR: message only, no gate/form");
  ok(p.geoCalls.length === 0, "no location request without a QR");

  console.log("gate: permission still to be asked");
  p = boot({ perm: "prompt" }); await until(() => p.shown().join() === "gate", "gate visible");
  ok(p.els.gateBtn.textContent.startsWith("Allow location") && AR_RE.test(p.els.gateBtn.textContent) && !p.els.gateBtn.disabled, "gate shows an Allow location button, with its Arabic label");
  ok(AR_RE.test(p.els.gateTitleAr.textContent) && AR_RE.test(p.els.gateTextAr.textContent), "the gate title and text also show in Arabic");
  ok(p.els.form.hidden && p.els.save.disabled, "ID/name/Save are not usable before the gate passes");
  await wait(30); ok(p.geoCalls.length === 0, "NO location request until the student taps");
  ok(!p.acts().includes("att_attend"), "no auto check-in on load");

  console.log("gate: returning student is NOT auto-checked-in any more");
  p = boot({ perm: "prompt", ls: { att_secret: "a".repeat(64), att_id: "20240001", att_name: "Ali" } });
  await until(() => p.shown().join() === "gate", "gate for a returning student"); await wait(30);
  ok(p.geoCalls.length === 0 && !p.acts().includes("att_attend"), "returning student: no geolocation call and no att_attend before a tap");
  p.els.gateBtn.click(); await until(() => p.shown().join() === "form", "form after allow");
  ok(p.geoCalls.length === 1 && p.geoCalls[0].enableHighAccuracy === true && p.geoCalls[0].maximumAge === 0, "stage 1 = high accuracy, no cache");
  ok(/Welcome, Ali/.test(p.els.welcome.textContent) && !p.els.save.disabled, "form shows Welcome + enabled Save after the gate");
  ok(!p.acts().includes("att_attend"), "still no att_attend until Save is tapped");
  p.els.save.click(); await until(() => p.shown().join() === "done", "done screen");
  let pl = p.last("att_attend").payload;
  ok(pl.geo.lat === 31.2 && pl.geo.lng === 29.9 && pl.geo.acc === 12 && !("denied" in pl.geo), "attend carries the real fix");
  ok(pl.diag.perm && pl.diag.attempts === 1 && pl.diag.online === true && pl.diag.inapp === false, "diag: perm, attempts, online, inapp");
  ok(p.els.doneName.textContent === "Welcome, Ali" && /^Recorded at \d\d:\d\d:\d\d$/.test(p.els.doneTime.textContent) && p.els.doneNote.textContent === "", "success screen: name + recorded time, no location note");
  ok(p.els.busy.hidden, "overlay closed after success");
  ok(/تم تسجيل/.test(html) && /close this page now/.test(html) && /green/.test(html), "page: the Arabic 'recorded' title, 'you can close this page now' and the 'wait for the green screen' hint are in index.html");

  console.log("gate: permission already granted -> silent");
  p = boot({ perm: "granted" }); await until(() => p.shown().join() === "form", "silent pass");
  ok(p.geoCalls.length === 1, "granted: one silent fix, no tap needed");
  ok(!p.acts().includes("att_attend"), "granted: still no auto check-in");

  console.log("gate: denied -> continue after 1 failure, help after 2 (D24)");
  p = boot({ perm: "denied", geo: () => ({ code: 1 }) }); await until(() => p.shown().join() === "gate" && /blocked/i.test(p.els.gateTitle.textContent), "denied wording");
  ok(p.els.gateHelp.hidden && p.els.gateGuide.hidden && p.els.gateSkipBox.hidden, "before any try: no help, no skip (the student taps Allow first)");
  p.els.gateBtn.click(); await until(() => p.els.gateMsg.textContent !== "" && !p.els.gateBtn.disabled, "first failure");
  ok(!p.els.gateSkipBox.hidden && p.geoCalls.length === 1, "1 failure: 'Continue without location' is offered at once (never stuck), and a denial does not retry with a second stage");
  ok(p.els.gateHelp.hidden && p.els.gateGuide.hidden, "1 failure: the help is not shown yet");
  p.els.gateBtn.click(); await until(() => !p.els.gateHelp.hidden, "help appears");
  ok(p.els.gateSteps.children.length >= 2 && p.shown().join() === "gate", "2 failures: the how-to steps appear, student still on the gate");
  p.els.gateSkip.click(); ok(p.shown().join() === "form", "skip -> form");
  p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.acts().includes("att_attend"), "attend sent");
  pl = p.last("att_attend").payload;
  ok(pl.geo.denied === true && pl.geo.reason === "USER_SKIPPED" && pl.diag.fail_reason === "PERMISSION_DENIED" && pl.diag.attempts === 2, "skipped check-in: reason USER_SKIPPED, diag keeps PERMISSION_DENIED + attempts=2");

  console.log("location failure reasons");
  p = boot({ perm: "prompt", geo: (n, o) => o.enableHighAccuracy ? { code: 3 } : okGeo() });
  await until(() => p.shown().join() === "gate", "gate"); p.els.gateBtn.click(); await until(() => p.shown().join() === "form", "recovers via stage 2");
  ok(p.geoCalls.length === 2 && p.geoCalls[1].enableHighAccuracy === false && p.geoCalls[1].maximumAge === 60000, "high-accuracy timeout -> automatic coarse retry (cache <= 60 s)");
  p = boot({ perm: "prompt", geo: () => ({ code: 2 }) });
  await until(() => p.shown().join() === "gate", "gate"); p.els.gateBtn.click(); await until(() => /Couldn't find/.test(p.els.gateTitle.textContent), "weak wording");
  ok(p.geoCalls.length === 2, "unavailable: both stages tried");
  ok(!/blocked/i.test(p.els.gateTitle.textContent), "unavailable is NOT presented as blocked");
  p.els.gateBtn.click(); await until(() => !p.els.gateSkipBox.hidden, "skip");
  p.els.gateSkip.click(); p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.acts().includes("att_attend"), "attend");
  ok(p.last("att_attend").payload.diag.fail_reason === "POSITION_UNAVAILABLE", "server is told POSITION_UNAVAILABLE, not 'denied'");
  p = boot({ noGeo: true, perm: undefined }); await until(() => p.shown().join() === "gate", "gate");
  p.els.gateBtn.click(); await until(() => /can't share/i.test(p.els.gateTitle.textContent), "unsupported wording");
  ok(!p.els.gateSkipBox.hidden, "unsupported browser: skip offered immediately (retrying cannot help)");
  p = boot({ insecure: true }); await until(() => p.shown().join() === "gate", "gate");
  p.els.gateBtn.click(); await until(() => /can't share/i.test(p.els.gateTitle.textContent), "insecure");
  p.els.gateSkip.click(); p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.acts().includes("att_attend"), "attend");
  ok(p.last("att_attend").payload.diag.fail_reason === "INSECURE_CONTEXT", "INSECURE_CONTEXT reported");
  p = boot({ perm: undefined }); await until(() => p.shown().join() === "gate" && p.els.gateTitle.textContent.startsWith("Turn on"), "no Permissions API -> treated as 'ask'");
  ok(p.geoCalls.length === 0, "no Permissions API: still waits for a tap");
  p = boot({ perm: "prompt", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", geo: () => ({ code: 1 }) });
  await until(() => p.shown().join() === "gate", "gate"); p.els.gateBtn.click(); await until(() => p.els.gateMsg.textContent !== "" && !p.els.gateBtn.disabled, "ios try 1");
  ok(p.els.gateSteps.children.length === 0 || p.els.gateHelp.hidden, "one try: no help yet");
  p.els.gateBtn.click(); await until(() => !p.els.gateHelp.hidden && p.els.gateSteps.children.length > 0, "ios steps");
  ok(/did not ask/.test(p.els.gateTitle.textContent) && /Location Services/.test(p.els.gateSteps.children[0].textContent), "refused at once without a question: the page says the phone did not ask, and starts with the phone's Location Services switch");
  ok(p.els.gateSteps.children.some(li => /aA/.test(li.textContent)), "...and still gives the aA / Website Settings step");
  ok(AR_RE.test(p.els.gateTitleAr.textContent) && p.els.gateStepsAr.children.length === p.els.gateSteps.children.length && p.els.gateStepsAr.children.every(li => AR_RE.test(li.textContent)) && !p.els.gateStepsAr.hidden,
    "the 'phone did not ask' title and every help step are also shown in Arabic");
  ok(/Try again/.test(p.els.gateBtn.textContent) && AR_RE.test(p.els.gateBtn.textContent) && AR_RE.test(p.els.gateHelpTitleAr.textContent), "the Try again button and the help heading are bilingual");
  p = boot({ perm: "denied", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", geo: () => ({ code: 1 }) });
  await until(() => p.shown().join() === "gate", "gate");
  for (let i = 0; i < 2; i++) { p.els.gateBtn.click(); await until(() => p.geoCalls.length === i + 1 && !p.els.gateBtn.disabled, "try " + (i + 1)); }
  await until(() => !p.els.gateHelp.hidden && p.els.gateSteps.children.length > 0, "blocked steps");
  ok(/Location is blocked/.test(p.els.gateTitle.textContent) && /aA/.test(p.els.gateSteps.children[0].textContent), "a site the browser has blocked gets the aA / Website Settings instructions first");

  console.log("checked in without location -> asked once more at save");
  const skipThenSave = async (o, per = 1) => {   // per = location requests per attempt (a timeout tries twice: precise, then coarse)
    const q = boot(Object.assign({ ls: { att_secret: "a".repeat(64), att_id: "20240001" } }, o)); await until(() => q.shown().join() === "gate", "gate");
    for (let i = 0; i < 2; i++) { q.els.gateBtn.click(); await until(() => q.geoCalls.length === (i + 1) * per && !q.els.gateBtn.disabled, "attempt " + (i + 1)); }
    await until(() => !q.els.gateSkipBox.hidden, "skip offered"); q.els.gateSkip.click(); await until(() => q.shown().join() === "form", "form");
    q.els.save.click(); await until(() => q.acts().includes("att_attend"), "attend"); return q;
  };
  p = await skipThenSave({ perm: "prompt", geo: n => n <= 2 ? ({ code: 1 }) : okGeo() });
  ok(p.geoCalls.length === 3 && p.last("att_attend").payload.geo.lat === 31.2 && !p.last("att_attend").payload.geo.denied, "the browser could still ask: Save asks once more, and the location it gets is sent (no flag)");
  p = await skipThenSave({ perm: "prompt", geo: () => ({ code: 1 }) });
  ok(p.geoCalls.length === 3 && p.last("att_attend").payload.geo.reason === "USER_SKIPPED" && p.last("att_attend").payload.diag.noprompt === true && p.last("att_attend").payload.diag.fail_reason === "PERMISSION_DENIED",
    "still refused without a question: sent as skipped, and the report says the phone never asked (noprompt)");
  p = await skipThenSave({ perm: "denied", geo: () => ({ code: 1 }) });
  ok(p.geoCalls.length === 2 && p.last("att_attend").payload.geo.reason === "USER_SKIPPED" && p.last("att_attend").payload.diag.noprompt === false, "a site the browser has blocked is NOT asked again at save (it cannot ask)");
  p = await skipThenSave({ perm: "prompt", geo: () => ({ code: 3 }) }, 2);
  ok(p.geoCalls.length === 4 && p.last("att_attend").payload.geo.reason === "USER_SKIPPED", "a phone that found no signal is not made to wait again at save");

  console.log("the lecturer added time (+2 minutes)");
  const soon = () => Date.now() + 500;
  const closing = st => { const c = soon(); return (a) => a === "att_ticket" ? { ok: true, ticket: "T", expires_at: c, close_utc: new Date(c).toISOString(), server_utc: new Date().toISOString() } : a === "att_status" ? st(c) : undefined; };
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: closing(c => ({ ok: true, status: "open", close_utc: new Date(c + 120000).toISOString(), server_utc: new Date().toISOString() })) });
  await until(() => /More time was added/.test(p.els.msg.textContent), "extended message", 10000);
  ok(AR_RE.test(p.els.msgAr.textContent) && p.els.save.disabled, "our countdown ended but the lecturer added time: the page says to scan again, in both languages");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: closing(c => ({ ok: true, status: "closed", close_utc: new Date(c).toISOString(), server_utc: new Date().toISOString() })) });
  await until(() => /Attendance closed/.test(p.els.msg.textContent), "closed message", 10000);
  ok(p.acts().filter(a => a === "att_status").length === 1 && p.els.save.disabled, "no extra time: attendance closed, after ONE att_status question");
  p = boot({ perm: "prompt", ua: "Mozilla/5.0 (iPhone) Instagram 300.0", geo: () => ({ code: 1 }) });
  await until(() => p.shown().join() === "gate", "gate");
  for (let i = 0; i < 2; i++) { p.els.gateBtn.click(); await until(() => p.geoCalls.length === i + 1 && !p.els.gateBtn.disabled, "inapp try " + (i + 1)); }
  await until(() => p.els.gateSteps.children.length > 0, "inapp steps");
  ok(/menu/i.test(p.els.gateSteps.children[0].textContent) && p.els.gateGuide.hidden, "in-app browser is told to open in Chrome/Safari (no drawn phone settings: they cannot help inside an app)");

  console.log("drawn iPhone / Android guide (D24)");
  for (const [ua, want, other] of [["Mozilla/5.0 (Linux; Android 14) Chrome/120", "android", "ios"], ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", "ios", "android"]]) {
    p = boot({ perm: "prompt", ua, geo: () => ({ code: 1 }) }); await until(() => p.shown().join() === "gate", "gate");
    p.els.gateBtn.click(); await until(() => p.geoCalls.length === 1 && !p.els.gateBtn.disabled, "g1");
    ok(p.els.gateGuide.hidden && !p.els.gateGuide.innerHTML, want + ": one try: no drawn guide yet");
    p.els.gateBtn.click(); await until(() => !p.els.gateGuide.hidden, "guide");
    const g = p.els.gateGuide.innerHTML;
    ok(g.includes('data-lh="' + want + '" aria-selected="true"') && g.includes('data-lh="' + other + '" aria-selected="false"'), want + ": after two tries the guide opens on the student's own phone, the other tab is there too");
    ok((g.match(/<svg/g) || []).length === 8 && (g.match(/<figcaption>/g) || []).length === 8 && AR_RE.test(g), want + ": 4 drawn screens per phone, every caption in English and Arabic");
    ok(!p.els.gateSkipBox.hidden, want + ": 'Continue without location' stays available");
  }
  p = boot({ perm: "prompt", geo: () => ({ code: 2 }) }); await until(() => p.shown().join() === "gate", "gate");
  for (let i = 0; i < 2; i++) { p.els.gateBtn.click(); await until(() => p.geoCalls.length === (i + 1) * 2 && !p.els.gateBtn.disabled, "weak " + (i + 1)); }
  await until(() => !p.els.gateHelp.hidden, "weak help");
  ok(p.els.gateGuide.hidden && /window/i.test(p.els.gateSteps.textContent + p.els.gateSteps.children.map(c => c.textContent).join(" ")), "a phone that simply finds no signal gets the 'move near a window' steps, not the permission screens");

  console.log("never stuck: a browser that never answers (D24)");
  p = boot({ perm: "prompt", geo: () => "hang", cfg: { SKIP_WHILE_WORKING_MS: 60, GEO_HIGH_TIMEOUT_MS: 40, GEO_LOW_TIMEOUT_MS: 40, GEO_PROMPT_SLACK_MS: 400 } });
  await until(() => p.shown().join() === "gate", "gate"); p.els.gateBtn.click();
  await until(() => !p.els.gateSkipBox.hidden && p.els.gateBtn.disabled, "skip while still waiting");
  ok(/Finding/.test(p.els.gateBtn.textContent), "still 'Finding your location' with no answer: 'Continue without location' appears anyway");
  await until(() => !p.els.gateBtn.disabled, "the try ends by itself", 10000);
  ok(/Couldn't find/.test(p.els.gateTitle.textContent) && !p.els.gateSkipBox.hidden, "the try is stopped by the page itself (no endless wait) and the student can try again or continue");
  p.els.gateSkip.click(); p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.acts().includes("att_attend"), "attend", 10000);
  ok(p.last("att_attend").payload.geo.reason === "USER_SKIPPED" && p.last("att_attend").payload.diag.fail_reason === "TIMEOUT", "the check-in is sent (saved and flagged for review), with the reason TIMEOUT");
  p = boot({ perm: "prompt", geo: () => "hang", cfg: { SKIP_WHILE_WORKING_MS: 60, GEO_HIGH_TIMEOUT_MS: 5000, GEO_PROMPT_SLACK_MS: 5000 } });
  await until(() => p.shown().join() === "gate", "gate"); p.els.gateBtn.click(); await until(() => !p.els.gateSkipBox.hidden, "skip while waiting");
  p.els.gateSkip.click(); ok(p.shown().join() === "form", "tapping 'Continue without location' DURING the wait goes straight to the form");
  p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.acts().includes("att_attend"), "attend", 10000);
  ok(p.last("att_attend").payload.diag.fail_reason === "TIMEOUT", "...and that check-in reports TIMEOUT (the browser never answered)");

  console.log("settings change while the gate is open");
  p = boot({ perm: "denied", geo: () => okGeo() }); await until(() => p.shown().join() === "gate", "gate");
  p.setPerm("granted"); await until(() => p.shown().join() === "form", "auto-continue when permission flips to granted");
  ok(p.geoCalls.length === 1, "flip to granted -> one automatic attempt");

  console.log("blocking overlay while saving");
  let release; const gate = new Promise(r => release = r);
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: (a, pl2) => a === "att_attend" ? gate.then(() => ({ ok: true, status: "recorded", server_utc: new Date().toISOString() })) : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => !p.els.busy.hidden, "overlay on tap");
  ok(/Don't close/.test(p.els.busyWarn.textContent) && /green/.test(p.els.busyWarn.textContent), "overlay says don't close this page, wait for the green screen");
  ok(AR_RE.test(p.els.busyWarnAr.textContent) && AR_RE.test(p.els.busyStepAr.textContent) && p.els.busy.className === "saving", "overlay: the same in Arabic, in the 'saving' look");
  await until(() => /Saving attendance/.test(p.els.busyStep.textContent), "saving step");
  ok(p.els.save.disabled && p.els.change.disabled, "controls disabled while saving");
  let prevented = false; const ev = { preventDefault() { prevented = true; }, returnValue: undefined };
  p.winH.beforeunload.forEach(f => f(ev)); ok(prevented, "beforeunload asks the browser to confirm while saving");
  p.els.save.click(); await wait(10); ok(p.apiCalls.filter(c => c.action === "att_attend").length === 1, "a second tap while saving sends nothing");
  release(); await until(() => p.shown().join() === "done", "done"); ok(p.els.busy.hidden, "overlay closes only after the server answered");
  prevented = false; p.winH.beforeunload.forEach(f => f(ev)); ok(!prevented, "no unload warning once saved");

  console.log("watchdog + retry (never a false success)");
  let n = 0, late;
  p = boot({ perm: "granted", cfg: { SUBMIT_WATCHDOG_MS: 60 }, ls: { att_secret: "a".repeat(64), att_id: "20240001" },
    api: (a) => { if (a !== "att_attend") return undefined; n++; return n === 1 ? new Promise(r => late = r) : { ok: true, status: "recorded", server_utc: new Date().toISOString() }; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => !p.els.busyRetry.hidden, "retry card after watchdog");
  ok(/not confirmed/i.test(p.els.busyErr.textContent) && p.shown().join() === "form" && !p.els.busy.hidden, "watchdog: 'not confirmed', overlay still blocks, no success shown");
  p.els.busyRetry.click(); await until(() => p.shown().join() === "done", "retry succeeds");
  ok(p.apiCalls.filter(c => c.action === "att_attend").length === 2, "retry sends att_attend again (server de-duplicates per session+student)");
  late({ ok: false, code: "SERVER_ERROR" }); await wait(10); ok(p.shown().join() === "done" && p.els.busy.hidden, "a stale error from the abandoned attempt changes nothing");
  n = 0; p = boot({ perm: "granted", cfg: { SUBMIT_WATCHDOG_MS: 60 }, ls: { att_secret: "a".repeat(64), att_id: "20240001" },
    api: (a) => { if (a !== "att_attend") return undefined; n++; return n === 1 ? new Promise(r => late = r) : new Promise(() => {}); } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => !p.els.busyRetry.hidden, "retry card");
  p.els.busyRetry.click(); await wait(10);
  late({ ok: true, status: "recorded", server_utc: new Date().toISOString() }); await until(() => p.shown().join() === "done", "late success of the first attempt is honoured");

  console.log("network / server errors");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: (a) => a === "att_attend" ? { ok: false, code: "NETWORK" } : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => !p.els.busyRetry.hidden, "retry card on NETWORK");
  ok(/NOT saved yet/.test(p.els.busyStep.textContent) && /connection/i.test(p.els.busyErr.textContent) && p.shown().join() === "form", "NETWORK: 'NOT saved yet' + Retry, never 'recorded'");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: (a) => a === "att_attend" ? { ok: false, code: "BUSY" } : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => !p.els.busyRetry.hidden, "retry card on BUSY");
  ok(/busy/i.test(p.els.busyErr.textContent), "BUSY -> retry card");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: (a) => a === "att_attend" ? { ok: false, code: "SAME_DEVICE_TWO_IDS" } : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => /already checked in another student/.test(p.els.msg.textContent), "hard error message");
  ok(p.els.busy.hidden && p.shown().join() === "form" && AR_RE.test(p.els.msgAr.textContent), "definite server refusal: overlay closes and the message shows, in English and Arabic");

  console.log("fix freshness at submit");
  p = boot({ perm: "granted", cfg: { GEO_MAX_AGE_MS: 40 }, ls: { att_secret: "a".repeat(64), att_id: "20240001" } });
  await until(() => p.shown().join() === "form", "form"); await wait(90);
  p.els.save.click(); await until(() => p.shown().join() === "done", "done");
  ok(p.geoCalls.length === 2, "a stale fix (older than GEO_MAX_AGE_MS, 60 s by default) is re-acquired at submit");
  p = boot({ perm: "granted", cfg: { GEO_MAX_AGE_MS: 40 }, ls: { att_secret: "a".repeat(64), att_id: "20240001" }, geo: (n2) => n2 === 1 ? okGeo() : { code: 3 } });
  await until(() => p.shown().join() === "form", "form"); await wait(90);
  p.els.save.click(); await until(() => p.shown().join() === "done", "done");
  ok(p.last("att_attend").payload.geo.lat === 31.2, "re-acquire fails -> the older real fix is still sent, not 'denied'");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => p.shown().join() === "done", "done");
  ok(p.geoCalls.length === 1, "a fresh fix is reused (no second location request)");

  console.log("sign-up keeps one overlay across both calls");
  let seen = [];
  p = boot({ perm: "granted", api: (a, pl3) => { if (a === "att_attend" && !seen.includes("su")) return { ok: false, code: "UNKNOWN_STUDENT" }; if (a === "att_signup") { seen.push("su"); return { ok: true, status: "registered" }; } return undefined; } });
  await until(() => p.shown().join() === "form", "form");
  p.els.sid.value = "20241234"; p.els.save.click(); await until(() => /not registered yet/.test(p.els.msg.textContent), "UNKNOWN_STUDENT -> first registration");
  ok(p.els.busy.hidden && !p.els.namebox.hidden && !p.acts().includes("att_signup"), "UNKNOWN_STUDENT: overlay closed, name box shown, nothing registered by itself");
  p.els.name.value = "Sara"; p.els.save.click(); await until(() => p.shown().join() === "done", "signup then attend");
  ok(p.acts().filter(a => a === "att_signup").length === 1 && p.acts().filter(a => a === "att_attend").length === 2, "sign-up then attend");
  ok(p.geoCalls.length === 1, "sign-up + attend share one location fix");
  ok(p.last("att_signup").payload.name === "Sara" && p.last("att_signup").payload.geo.lat === 31.2, "sign-up payload carries name + fix");
  p = boot({ perm: "granted" }); await until(() => p.shown().join() === "form", "form");
  p.els.sid.value = "20241234"; p.els.name.value = "Sara"; p.els.save.click(); await until(() => p.shown().join() === "done", "typed ID + name, big button");
  ok(p.acts().includes("att_signup"), "first-timer with ID + name on the big button is registered");

  console.log("remembered by the phone, unknown to the server: moved into first registration, no contradiction");
  let reg = false;
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240009", att_name: "Mona" },
    api: (a) => { if (a === "att_signup") { reg = true; return { ok: true, status: "registered" }; } if (a === "att_attend" && !reg) return { ok: false, code: "UNKNOWN_STUDENT" }; return undefined; } });
  await until(() => p.shown().join() === "form", "form");
  ok(/Welcome, Mona/.test(p.els.welcome.textContent) && p.els.namebox.hidden, "greeted from the phone's memory before the server is asked");
  p.els.save.click(); await until(() => /not registered yet/.test(p.els.msg.textContent), "unknown student");
  ok(p.els.welcome.textContent === "" && !/first time/i.test(p.els.msg.textContent) && AR_RE.test(p.els.msgAr.textContent), "the greeting is removed; the message does not call them a first-timer");
  ok(!p.els.namebox.hidden && p.els.sid.value === "20240009" && p.els.name.value === "Mona" && !p.els.sid.readOnly, "ID and name are filled in and editable");
  ok(!p.acts().includes("att_signup") && !p.ls.att_id && !p.ls.att_name, "nothing registered before the student confirms; the stale memory is forgotten");
  ok(!/id="signup"/.test(html) && !p.els.save.disabled, "there is no separate Sign up button: SAVE ATTENDANCE is the one action");
  p.els.sid.value = "20240010"; p.els.save.click(); await until(() => p.shown().join() === "done", "registered + recorded");
  ok(p.last("att_signup").payload.student_id === "20240010" && p.last("att_signup").payload.name === "Mona" && p.ls.att_id === "20240010", "one tap registers exactly the ID and name on screen");

  console.log("D28: any browser, no phone-change requests");
  p = boot({ perm: "granted" }); await until(() => p.shown().join() === "form", "form");
  ok(p.els.change.hidden, "there is no Change device button");
  p.els.sid.value = "20240001"; p.els.save.click(); await until(() => p.shown().join() === "done", "recorded");
  ok(p.last("att_attend").payload.student_id === "20240001" && !p.acts().includes("att_signup") && p.ls.att_id === "20240001", "a registered student on a NEW browser types the ID and saves: recorded, no sign-up, the ID is remembered here");
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240002" }, api: (a) => a === "att_attend" ? { ok: false, code: "POSSIBLE_SAME_PHONE" } : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => /instructor will review/.test(p.els.msg.textContent), "same-phone message");
  ok(AR_RE.test(p.els.msgAr.textContent) && p.els.busy.hidden, "'possibly the same phone': the student is told the instructor will review it, in English and Arabic");

  console.log("D28: private tabs");
  p = boot({ perm: "granted", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", getDirectory: () => Promise.reject(new Error("UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).")) });
  await until(() => /private tab/.test(p.els.msg.textContent), "private tab refused");
  ok(AR_RE.test(p.els.msgAr.textContent) && !p.acts().includes("att_ticket") && p.shown().length === 0, "Safari private tab: refused before anything else, in English and Arabic (no ticket asked)");
  p = boot({ perm: "granted", ua: "Mozilla/5.0 (Android 14; Mobile; rv:120.0) Gecko/120.0 Firefox/120.0", getDirectory: () => Promise.reject(new Error("Security error when calling GetDirectory")) });
  await until(() => /private tab/.test(p.els.msg.textContent), "firefox private");
  ok(true, "Firefox private window: refused");
  p = boot({ perm: "granted", getDirectory: () => Promise.reject(new Error("Security error when calling GetDirectory")) });
  await until(() => p.shown().join() === "form", "chrome normal");
  ok(!/private/.test(p.els.msg.textContent), "the same error in Chrome is NOT taken as private (no reliable signal there)");
  p = boot({ perm: "granted", getDirectory: () => Promise.resolve({}) });
  await until(() => p.shown().join() === "form", "normal tab");
  ok(p.acts().includes("att_ticket"), "a normal tab carries on as usual");

  console.log("countdown + ticket");
  p = boot({ perm: "granted", api: (a) => a === "att_ticket" ? { ok: true, ticket: "T", expires_at: Date.now() + 5000, close_utc: new Date(Date.now() + 300000).toISOString(), server_utc: new Date().toISOString() } : undefined });
  await until(() => p.shown().join() === "form", "form");
  await until(() => /QR valid/.test(p.els.sub.textContent), "countdown");
  ok(/QR valid 00:0[45]/.test(p.els.sub.textContent), "ticket countdown comes from the server's expires_at (" + p.els.sub.textContent + ")");
  p = boot({ perm: "granted", api: (a) => a === "att_ticket" ? { ok: true, ticket: "T", close_utc: new Date(Date.now() + 300000).toISOString(), server_utc: new Date().toISOString() } : undefined });
  await until(() => p.shown().join() === "form", "form");
  await until(() => /QR valid/.test(p.els.sub.textContent), "countdown");
  ok(/QR valid (04:00|03:59)/.test(p.els.sub.textContent), "no expires_at -> falls back to TICKET_SEC 240 (" + p.els.sub.textContent + ")");
  p = boot({ perm: "prompt", api: (a) => a === "att_ticket" ? { ok: true, ticket: "T", expires_at: Date.now() + 400, close_utc: new Date(Date.now() + 300000).toISOString(), server_utc: new Date().toISOString() } : undefined });
  await until(() => p.shown().join() === "gate", "gate"); await until(() => /expired/i.test(p.els.msg.textContent), "QR expiry while on the gate", 10000);
  ok(p.shown().length === 0 && p.els.gateBtn.disabled, "QR expiring on the gate: gate closes with 'scan again'");
  ok(BASE_CFG.TICKET_SEC === 240, "att_config.TICKET_SEC is 240");
  const closeAt = Date.now() + 900;
  p = boot({ perm: "granted", ls: { att_secret: "a".repeat(64), att_id: "20240001" }, api: (a) => a === "att_ticket" ? { ok: true, ticket: "T", expires_at: Date.now() + 240000, close_utc: new Date(closeAt).toISOString(), server_utc: new Date().toISOString() } : undefined });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => p.shown().join() === "done", "done");
  await wait(1100); ok(p.shown().join() === "done" && p.els.msg.textContent === "", "session closing after a successful save does not overwrite the success screen");

  console.log("skipped check-in shows the review note");
  p = boot({ perm: "denied", geo: () => ({ code: 1 }) }); await until(() => p.shown().join() === "gate", "gate");
  p.els.gateBtn.click(); await until(() => p.els.gateMsg.textContent !== "", "f1"); p.els.gateBtn.click(); await until(() => !p.els.gateSkipBox.hidden, "skip");
  p.els.gateSkip.click(); p.els.sid.value = "20240001"; p.els.name.value = "Ali"; p.els.save.click(); await until(() => p.shown().join() === "done", "done");
  ok(/could not be verified/.test(p.els.doneNote.textContent), "done screen tells a skipped student it was recorded for review");

  // ---------- Nov 2026: automatic retry, "not saved yet", late grace, resume after reload (docs/attendance/decisions.md) ----------
  const ME = { att_secret: "a".repeat(64), att_id: "20240001" }, FAST = { RETRY_DELAYS_MS: [20, 20] };
  const nAtt = pg => pg.apiCalls.filter(c => c.action === "att_attend").length;
  console.log("automatic retry (no tap needed)");
  let k = 0;
  p = boot({ perm: "granted", cfg: { RETRY_DELAYS_MS: [400, 400] }, ls: Object.assign({}, ME), api: (a) => { if (a !== "att_attend") return undefined; k++; return k <= 2 ? { ok: false, code: "BUSY" } : undefined; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => !p.els.busyRetry.hidden, "waiting card");
  ok(/NOT saved yet/.test(p.els.busyStep.textContent) && /stay on this page/i.test(p.els.busyWarn.textContent) && /busy/i.test(p.els.busyErr.textContent), "waiting: 'NOT saved yet' + 'stay on this page' + the reason");
  ok(/Trying again in \d+ s/.test(p.els.busyNext.textContent) && /^Try now/.test(p.els.busyRetry.textContent), "waiting: countdown to the next try + a 'Try now' button");
  ok(AR_RE.test(p.els.busyStepAr.textContent) && AR_RE.test(p.els.busyWarnAr.textContent) && AR_RE.test(p.els.busyErrAr.textContent) && AR_RE.test(p.els.busyNextAr.textContent) && AR_RE.test(p.els.busyRetry.textContent), "waiting: every line also has its Arabic version");
  ok(!p.els.busyErrAr.hidden && !p.els.busyNextAr.hidden, "waiting: the Arabic lines are shown");
  ok(p.els.busy.className === "waiting" && !p.els.busyAlert.hidden && p.els.spin.hidden, "waiting: amber 'waiting' look with the warning icon (not the saving spinner)");
  ok(p.els.busyNextAr.textContent.indexOf(p.els.busyNext.textContent.match(/\d+/)[0]) >= 0, "waiting: the Arabic countdown shows the same seconds");
  ok(/NOT saved yet/.test(p.ctx.document.title) && AR_RE.test(p.ctx.document.title), "the browser tab title says NOT saved yet (English + Arabic)");
  let prev2 = false; p.winH.beforeunload.forEach(f => f({ preventDefault() { prev2 = true; } })); ok(prev2, "closing the page while it retries asks the browser to confirm");
  ok(JSON.parse(p.ls.att_pending).kind === "attend", "the pending check-in is kept on the phone while it retries");
  await until(() => p.shown().join() === "done", "recorded after two automatic retries", 10000);
  ok(nAtt(p) === 3 && p.geoCalls.length === 1, "3 tries, location read once (each retry re-sends the same request)");
  ok(new Set(p.apiCalls.filter(c => c.action === "att_attend").map(c => c.payload.ticket + JSON.stringify(c.payload.geo))).size === 1, "every try carries the same ticket and the same location");
  ok(p.ls.att_pending === "" && !/NOT saved/.test(p.ctx.document.title), "saved: the pending check-in is cleared and the tab title restored");

  k = 0;
  p = boot({ perm: "granted", cfg: FAST, ls: Object.assign({}, ME), api: (a) => { if (a !== "att_attend") return undefined; k++; return k === 1 ? { ok: false, code: "NETWORK" } : { ok: false, code: "SAME_DEVICE_TWO_IDS" }; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click(); await until(() => /already checked in another student/.test(p.els.msg.textContent), "definite refusal after a retry", 10000);
  ok(p.els.busy.hidden && p.ls.att_pending === "", "a definite refusal stops the retries and clears the pending check-in");

  console.log("no answer at all -> a new try by itself");
  k = 0;
  p = boot({ perm: "granted", cfg: Object.assign({ SUBMIT_WATCHDOG_MS: 60 }, FAST), ls: Object.assign({}, ME), api: (a) => { if (a !== "att_attend") return undefined; k++; return k === 1 ? new Promise(() => {}) : undefined; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => p.shown().join() === "done", "recorded by the automatic retry after the watchdog", 10000);
  ok(nAtt(p) === 2, "watchdog -> one automatic re-send, no tap");

  console.log("sign-up is never re-sent once it succeeded");
  let su2 = 0, at2 = 0;
  p = boot({ perm: "granted", cfg: FAST, api: (a) => { if (a === "att_signup") { su2++; return su2 === 1 ? { ok: false, code: "BUSY" } : { ok: true, status: "registered" }; } if (a === "att_attend") { at2++; return at2 === 1 ? { ok: false, code: "BUSY" } : undefined; } return undefined; } });
  await until(() => p.shown().join() === "form", "form"); p.els.sid.value = "20245555"; p.els.name.value = "Nour"; p.els.save.click();
  await until(() => p.shown().join() === "done", "signed up and recorded", 10000);
  ok(su2 === 2 && at2 === 2, "busy sign-up retried once, busy check-in retried once, sign-up not repeated after it worked (" + su2 + "/" + at2 + ")");
  ok(p.last("att_signup").payload.name === "Nour", "the retried sign-up still carries the name");

  console.log("the session closes while it is still retrying");
  const closeSoon = Date.now() + 300;
  k = 0;
  p = boot({ perm: "granted", cfg: { RETRY_DELAYS_MS: [150] }, ls: Object.assign({}, ME), api: (a) => {
    if (a === "att_ticket") return { ok: true, ticket: "T", expires_at: closeSoon, close_utc: new Date(closeSoon).toISOString(), server_utc: new Date().toISOString() };
    if (a !== "att_attend") return undefined; k++; return Date.now() < closeSoon + 400 ? { ok: false, code: "BUSY" } : undefined; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => p.shown().join() === "done", "recorded inside the late grace", 10000);
  ok(k >= 3 && !/closed/i.test(p.els.msg.textContent), "the page kept retrying past the close (late grace) and was recorded, never 'closed'");

  console.log("gives up only when the late grace is over");
  p = boot({ perm: "granted", cfg: { RETRY_DELAYS_MS: [30], LATE_GRACE_SEC: 0.001 }, ls: Object.assign({}, ME), api: (a) => {
    if (a === "att_ticket") return { ok: true, ticket: "T", expires_at: Date.now() + 4600, close_utc: new Date(Date.now() + 300000).toISOString(), server_utc: new Date().toISOString() };
    return a === "att_attend" ? { ok: false, code: "BUSY" } : undefined; } });
  await until(() => p.shown().join() === "form", "form"); p.els.save.click();
  await until(() => /could NOT be saved/.test(p.els.msg.textContent), "give-up message", 10000);
  ok(/20240001/.test(p.els.msg.textContent) && /instructor/.test(p.els.msg.textContent) && p.els.busy.hidden, "give up: overlay closes, says NOT saved, shows the student's ID, sends them to the instructor");
  ok(AR_RE.test(p.els.msgAr.textContent) && /20240001/.test(p.els.msgAr.textContent), "give up: the same message in Arabic, with the ID");
  ok(p.ls.att_pending === "" && p.shown().join() !== "done", "...nothing pending is left and no success is shown");
  const triesAtGiveUp = nAtt(p); await wait(120); ok(nAtt(p) === triesAtGiveUp, "...and the retries stop");

  console.log("page closed while retrying -> reopening the link carries on");
  const pend = { v: 1, s: "S-1", ticket: "TK-OLD", ticketExp: Date.now() + 100000, closeMs: Date.now() + 100000, offset: 0, kind: "attend", id: "20240001", name: "",
    c: { geo: { lat: 31.25, lng: 29.95, acc: 9 }, fp: "fpX" }, n: 2 };
  p = boot({ perm: "granted", ls: Object.assign({ att_pending: JSON.stringify(pend) }, ME) });
  await until(() => p.shown().join() === "done", "resumed and recorded");
  ok(!p.acts().includes("att_ticket") && p.last("att_attend").payload.ticket === "TK-OLD", "resume re-sends with the saved ticket (the QR token in the link has long expired)");
  ok(p.last("att_attend").payload.geo.lat === 31.25 && p.geoCalls.length === 0, "...with the saved location, without asking for location again");
  ok(p.ls.att_pending === "", "...and clears it once recorded");
  p = boot({ perm: "granted", ls: Object.assign({ att_pending: JSON.stringify(Object.assign({}, pend, { s: "S-OTHER" })) }, ME) });
  await until(() => p.shown().join() === "form", "form");
  ok(p.acts()[0] === "att_ticket" && p.ls.att_pending === "", "a pending check-in for ANOTHER session is dropped; the page starts normally");
  p = boot({ perm: "granted", ls: Object.assign({ att_pending: JSON.stringify(Object.assign({}, pend, { ticketExp: Date.now() - 200000, closeMs: Date.now() - 200000 })) }, ME) });
  await until(() => p.shown().join() === "form", "form");
  ok(p.acts()[0] === "att_ticket" && p.ls.att_pending === "", "a pending check-in past the late grace is dropped; the page starts normally");

  console.log(`\n${pass} passed`);
  process.exit(0);
})().catch(e => { console.error("FAIL:", e && e.message || e); process.exit(1); });
