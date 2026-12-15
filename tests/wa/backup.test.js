// node tests/wa/backup.test.js : phone backups, the clean stop, and the app's phone-manager actions
// (docs/whatsapp/phone-manager-plan.md).
//  phone: lib/backup.js packs config.json + sessions/ (real tar), the nightly window, a clean stop in lib/loop.js
//  server (the REAL FollowupWhatsApp.gs on the harness): upload with the phone token only, list / download with the admin
//  token only, keep 14 / 3 / 5, setup_device (+ rotate), set_teacher_session, the "no backup for 2 days" alert
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const { cycle } = require("../../tools/wa-sender/lib/loop");
const { Journal } = require("../../tools/wa-sender/lib/journal");
const B = require("../../tools/wa-sender/lib/backup");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ok  " + m); };
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "wab-"));

(async () => {
  console.log("phone: packing a backup");
  {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, "config.json"), '{"wa_token":"x"}');
    fs.mkdirSync(path.join(root, "sessions", "ezz-main", "auth"), { recursive: true });
    fs.writeFileSync(path.join(root, "sessions", "ezz-main", "auth", "creds.json"), '{"me":1}');
    fs.writeFileSync(path.join(root, "sessions", "ezz-main", "journal.json"), '{"items":{}}');
    fs.mkdirSync(path.join(root, "node_modules")); fs.writeFileSync(path.join(root, "node_modules", "big.js"), "x");
    const p = B.pack(root);
    ok(p.size > 0 && p.sha256 === crypto.createHash("sha256").update(p.bytes).digest("hex"), "a .tgz with its sha256");
    const out = tmpDir(), f = path.join(out, "b.tgz"); fs.writeFileSync(f, p.bytes);
    execFileSync("tar", ["-xzf", "b.tgz"], { cwd: out });
    ok(fs.readFileSync(path.join(out, "sessions", "ezz-main", "auth", "creds.json"), "utf8") === '{"me":1}' && fs.existsSync(path.join(out, "config.json")), "it unpacks to config.json + sessions/ (login and journal)");
    ok(!fs.existsSync(path.join(out, "node_modules")), "the code and node_modules are not in it");
    const sent = [];
    const r = await B.backupNow({ backup: async b => { sent.push(b); return { ok: true, id: "F1" }; } }, root, "prepared", { device: "tab-a7" });
    ok(r.id === "F1" && sent[0].kind === "prepared" && sent[0].device === "tab-a7" && Buffer.from(sent[0].data_b64, "base64").length === sent[0].size, "upload: kind, device, size and the bytes");
    let e = ""; try { await B.backupNow({ backup: async () => ({ ok: false, error: "Unauthorized" }) }, root, "manual"); } catch (x) { e = x.message; }
    ok(/Unauthorized/.test(e), "a refused upload is an error (the app shows it)");
    e = ""; try { await B.backupNow({ backup: async () => ({ ok: true }) }, root, "weekly"); } catch (x) { e = x.message; }
    ok(/kind/.test(e), "only nightly / prepared / manual");
  }

  console.log("phone: the nightly window");
  {
    const st = path.join(tmpDir(), "s.json");
    ok(!B.nightlyDue(st, new Date(2026, 11, 14, 3, 5)) && B.nightlyDue(st, new Date(2026, 11, 14, 3, 10)) && B.nightlyDue(st, new Date(2026, 11, 14, 4, 59)), "due from 03:10 until 05:00");
    ok(!B.nightlyDue(st, new Date(2026, 11, 14, 12, 0)), "not in the day");
    B.markNightly(st, new Date(2026, 11, 14, 3, 11), "ok");
    ok(!B.nightlyDue(st, new Date(2026, 11, 14, 3, 40)) && B.nightlyDue(st, new Date(2026, 11, 15, 3, 15)), "once a day (after a restart too)");
  }

  console.log("phone: a clean stop");
  {
    const d = tmpDir(), sent = [], reports = [], ctx = {};
    const wa = { state: () => "connected", async exists() { return true; }, async typing() {}, async send(to) { sent.push(to); ctx.stopping = true; return "M" + sent.length; } };
    const api = { async claim() { return { ok: true, mode: "live", items: [{ id: "S1", to: "201100000001", text: "a" }, { id: "S2", to: "201100000002", text: "b" }, { id: "S3", to: "201100000003", text: "c" }], gap: { min: 1, max: 2 } }; },
      async report(r) { reports.push(...r); return { ok: true }; }, async heartbeat() { return { ok: true }; } };
    await cycle({ api, wa, journal: new Journal(path.join(d, "j.json")), sleep: () => Promise.resolve(), ctx });
    ok(sent.length === 1 && reports.find(r => r.id === "S1").ok === true, "stop asked mid-claim: the message being sent is finished and reported");
    ok(reports.filter(r => r.id !== "S1").every(r => r.ok === false && r.retryable === true && /stopping/.test(r.error)) && reports.length === 3, "the rest goes back to the queue untouched");
  }

  console.log("server: backups and the phone manager (FollowupWhatsApp.gs on the harness)");
  {
    const { load } = require("../../tools/quiz-maker-v2/tests/harness");
    const AS = path.join(__dirname, "../../tools/quiz-maker-v2/apps_script");
    const env = load([path.join(AS, "Code.gs"), path.join(AS, "FollowupRouter.gs"), path.join(AS, "FollowupWhatsApp.gs")], { clock: true, props: { WA_MODE: "live" } });
    const alerts = [];
    env.ctx.UrlFetchApp = { fetch(u, o) { alerts.push(String(o && o.payload || "")); return { getResponseCode: () => 200 }; } };
    env.props.TELEGRAM_BOT_TOKEN = "t"; env.props.TELEGRAM_ADMIN_CHAT_ID = "1";
    const sp = env.ctx.PropertiesService.getScriptProperties;
    env.ctx.PropertiesService.getScriptProperties = () => Object.assign(sp(), { deleteProperty: k => { delete env.props[k]; } });
    env.ctx.DriveApp.createFolder = n => ({ getId: () => "folder-wa", getName: () => n, createFile: b => env.ctx.DriveApp.getFolderById("folder-wa").createFile(b) });
    const nb = env.ctx.Utilities.newBlob;
    env.ctx.Utilities.newBlob = (b, m, n) => Object.assign(nb(b, m, n), { getBytes: () => b });
    env.setNow("2026-12-14T03:12:00+02:00");

    const s1 = env.post({ action: "admin_fu2_wa_setup_device", token: "tok", sessions: ["ezz-main", "sherif-01", "adam-01"] });
    ok(s1.ok && /^[0-9a-f]{64}$/.test(s1.token) && s1.sessions.join() === "ezz-main,sherif-01,adam-01" && env.props.WA_DEVICE_SESSIONS === "ezz-main,sherif-01,adam-01", "setup_device: the phone token and its numbers, from the app");
    ok(env.post({ action: "admin_fu2_wa_setup_device", sessions: "ezz-main" }).ok === false, "setup_device needs the admin token");
    const s2 = env.post({ action: "admin_fu2_wa_setup_device", token: "tok", sessions: "ezz-main,sherif-01,adam-01" });
    ok(s2.token === s1.token, "running it again keeps the same token");
    env.ctx._students().appendRow(["01000000055", "", "Sherif", "", "", "", "", ""]);
    const t1 = env.post({ action: "admin_fu2_wa_set_teacher_session", token: "tok", phone: "01000000055", session: "sherif-01" });
    ok(t1.ok && t1.session === "sherif-01", "set_teacher_session points a teacher at a number, from the app");
    ok(env.post({ action: "admin_fu2_wa_set_teacher_session", token: "tok", phone: "01099999999", session: "x" }).ok === false, "an unknown teacher phone is refused");
    env.props.WA_SENDER_TOKEN = "old-y7-key";
    ok(env.post({ action: "admin_fu2_wa_revoke_old_sender", token: "x" }).ok === false && env.props.WA_SENDER_TOKEN === "old-y7-key", "revoke_old_sender needs the admin token");
    const rv = env.post({ action: "admin_fu2_wa_revoke_old_sender", token: "tok" });
    ok(rv.ok && rv.removed === true && !env.props.WA_SENDER_TOKEN && env.props.WA_DEVICE_TOKEN, "revoke_old_sender removes the first phone's key and keeps the device key");
    const KEY = "sk-ant-oat01-" + "A".repeat(40) + "wxyz";
    ok(env.post({ action: "admin_fu2_wa_claude_key_set", token: "x", key: KEY }).ok === false && !env.props.CLAUDE_ROUTINE_FIRE_TOKEN, "claude_key_set needs the admin token");
    ok(env.post({ action: "admin_fu2_wa_claude_key_status", token: "x" }).ok === false, "claude_key_status needs the admin token");
    ok(env.post({ action: "admin_fu2_wa_claude_key_set", token: "tok", key: "hello" }).ok === false && !env.props.CLAUDE_ROUTINE_FIRE_TOKEN, "a value that is not an sk-ant- key is refused");
    const ck = env.post({ action: "admin_fu2_wa_claude_key_set", token: "tok", key: "  " + KEY + " " });
    ok(ck.ok && ck.set === true && ck.ends_with === "wxyz" && ck.saved_at && env.props.CLAUDE_ROUTINE_FIRE_TOKEN === KEY, "claude_key_set saves the key (trimmed) and answers set + last 4");
    const cs = env.post({ action: "admin_fu2_wa_claude_key_status", token: "tok" });
    ok(cs.ok && cs.set && cs.ends_with === "wxyz" && JSON.stringify(cs).indexOf(KEY) < 0 && JSON.stringify(ck).indexOf(KEY) < 0, "claude_key_status never returns the key itself");
    const cc = env.post({ action: "admin_fu2_wa_claude_key_set", token: "tok", clear: true });
    ok(cc.ok && cc.set === false && !env.props.CLAUDE_ROUTINE_FIRE_TOKEN, "clear: true removes the key");

    const tok = s1.token, data = Buffer.from("fake tgz bytes");
    const up = (kind, extra) => env.post(Object.assign({ action: "admin_fu2_wa_backup", wa_token: tok, kind, size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex"), data_b64: data.toString("base64"), device: "tab-a7" }, extra || {}));
    ok(up("nightly", { wa_token: "bad" }).ok === false, "upload needs the phone token");
    ok(up("weekly").ok === false && up("nightly", { size: 3 }).ok === false && up("nightly", { sha256: "" }).ok === false, "bad kind / cut-off upload / no checksum: refused");
    const u1 = up("nightly");
    ok(u1.ok && /^wa-backup_tab-a7_nightly_20261214-0312\.tgz$/.test(u1.name) && env.props.WA_BACKUP_FOLDER_ID, "a nightly backup lands in a private Drive folder made on first use");
    ok(env.post({ action: "admin_fu2_wa_backup_list", wa_token: tok }).ok === false && env.post({ action: "admin_fu2_wa_backup_get", wa_token: tok, id: u1.id }).ok === false, "the phone token can NOT list or download backups");
    const l1 = env.post({ action: "admin_fu2_wa_backup_list", token: "tok" });
    ok(l1.ok && l1.backups.length === 1 && l1.backups[0].kind === "nightly" && l1.backups[0].sessions.length === 3, "the admin lists them");
    const g1 = env.post({ action: "admin_fu2_wa_backup_get", token: "tok", id: u1.id });
    ok(g1.ok && Buffer.from(g1.data_b64, "base64").equals(data) && g1.sha256 === l1.backups[0].sha256, "the admin downloads the exact bytes, with the checksum");
    ok(env.post({ action: "admin_fu2_wa_backup_get", token: "tok", id: "some-other-file" }).ok === false, "only a file in the backup index can be read");
    for (let i = 0; i < 16; i++) { env.setNow(new Date(Date.parse("2026-12-15T03:12:00+02:00") + i * 86400000).toISOString()); up("nightly"); }
    up("prepared"); up("prepared"); up("prepared"); up("prepared");
    const l2 = env.post({ action: "admin_fu2_wa_backup_list", token: "tok" }).backups;
    ok(l2.filter(b => b.kind === "nightly").length === 14 && l2.filter(b => b.kind === "prepared").length === 3 && l2[0].kind === "prepared", "keeps 14 nightly and 3 prepared, newest first");
    ok(env.drive.files.filter(f => f.trashed).length === 4, "older ones go to the Drive trash");
    ok(env.post({ action: "admin_fu2_wa_status", token: "tok" }).last_backup.kind === "prepared", "the status shows the last backup");

    const s3 = env.post({ action: "admin_fu2_wa_setup_device", token: "tok", sessions: "ezz-main,sherif-01,adam-01", rotate: true });
    ok(s3.ok && s3.token !== tok && up("manual").ok === false, "rotate: a new token, the old one stops at once");

    // the alert: phone alive, last backup 3 days old
    env.post({ action: "admin_fu2_wa_heartbeat", wa_token: s3.token, state: "connected" });
    env.setNow(new Date(Date.parse(env.props.WA_BACKUPS ? JSON.parse(env.props.WA_BACKUPS).slice(-1)[0].at.replace(" ", "T") + "+02:00" : 0) + 72 * 3600000).toISOString());
    env.post({ action: "admin_fu2_wa_heartbeat", wa_token: s3.token, state: "connected" });
    alerts.length = 0; env.ctx.fu2_wa_watchdog();
    ok(alerts.some(a => /no backup for 72 hours/.test(a)), "phone alive, no backup for 2+ days: Telegram");
    alerts.length = 0; env.ctx.fu2_wa_watchdog();
    ok(!alerts.some(a => /no backup/.test(a)), "and only once that day");
  }

  console.log("\n" + pass + " backup checks passed");
})().catch(e => { console.error(e); process.exit(1); });
