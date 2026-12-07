// Per-subject payment bots (programming / math / science). node tests/test_subject_payment_bots.js
// Guards the 2026-12-06 incident: Approve taps "kept loading" because the subject bots' webhook was not the live /exec URL.
// Covers: routing by payment subject, fallback to the main bot, the callback answered by the SAME bot that sent it,
// the webhook URL (always /exec, carries tg secret + bot=<subject>), and that the main bot's behaviour is unchanged.
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const pick = n => { const i = src.indexOf('function ' + n + '('); if (i < 0) throw new Error('missing ' + n); let d = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };
const line = n => { const m = new RegExp('^var ' + n + ' = .*$', 'm').exec(src); if (!m) throw new Error('missing var ' + n); return m[0]; };

const MAIN = 'MAINTOKEN', MATH = 'MATHTOKEN', PROG = 'PROGTOKEN', SCI = 'SCITOKEN';
function build(props, pay, deployUrl) {
  const calls = [], decisions = [], cache = {};
  const ctx = vm.createContext({
    console, calls, decisions, props: Object.assign({ TELEGRAM_BOT_TOKEN: MAIN, TELEGRAM_ADMIN_CHAT_ID: '111', TELEGRAM_WEBHOOK_SECRET: 'sec', ADMIN_TOKEN: 'adm' }, props),
    PAYS: pay || {}, DEPLOY_URL: deployUrl || 'https://script.google.com/macros/s/ABC/exec',
    JSON, encodeURIComponent, String, Object, Array,
  });
  vm.runInContext([
    line('TG_SUBJECT_BOTS'),
    'function _props(){ return { getProperty: function(k){ return props[k] === undefined ? null : props[k]; } }; }',
    'function _json(o){ return o; }',
    'function p4tg_payment_(id){ return PAYS[id] || null; }',
    'function p4_subjectOf(s){ var x = String(s||"").split("/")[0]; return ["programming","english","math","science"].indexOf(x) !== -1 ? x : ""; }',
    'function handleAdminDecidePayment(p){ decisions.push(p); }',
    'var UrlFetchApp = { fetch: function(url, o){ calls.push({ url: String(url), method: String(url).split("/").pop(), body: JSON.parse(o.payload) }); return { getContentText: function(){ return \'{"ok":true,"result":{}}\'; } }; } };',
    'var ScriptApp = { getService: function(){ return { getUrl: function(){ return DEPLOY_URL; } }; } };',
    'var Logger = { log: function(){} };',
    `var CacheService = { getScriptCache: function(){ var c = {}; return { get: function(k){ return k in c ? c[k] : null; }, put: function(k, v){ c[k] = v; } }; } };`,
    'var _cacheShared = CacheService.getScriptCache(); CacheService.getScriptCache = function(){ return _cacheShared; };',
    ['_tgBotKeyFor_', '_tgUpdatesKeyFor_', '_tgAdminIds', '_tgCall', '_tgExecUrl_', 'tg_setSubjectWebhooks', '_notifyAdmin', 'handleTelegramUpdate'].map(pick).join('\n'),
  ].join('\n'), ctx);
  return { ctx, calls, decisions };
}
const tokenOf = c => (/\/bot([^/]+)\//.exec(c.url) || [])[1];
let pass = 0, fail = 0; const t = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); };
const allTokens = { TELEGRAM_BOT_TOKEN_MATH: MATH, TELEGRAM_BOT_TOKEN_PROGRAMMING: PROG, TELEGRAM_BOT_TOKEN_SCIENCE: SCI };
const pays = { pm: { scope: 'math/sat/lesson-1' }, pp: { scope: 'programming/baccalaureate/grade-1-secondary/loops#ch2' }, ps: { scope: 'science/grade-2/chapter-1' }, pe: { scope: 'english/a1/x' } };

// --- routing
let b = build(allTokens, pays);
t('math payment -> math bot', b.ctx._tgBotKeyFor_('pm') === 'math');
t('programming payment (chapter scope) -> programming bot', b.ctx._tgBotKeyFor_('pp') === 'programming');
t('science payment -> science bot', b.ctx._tgBotKeyFor_('ps') === 'science');
t('english payment -> main bot', b.ctx._tgBotKeyFor_('pe') === '');
t('unknown payment id -> main bot', b.ctx._tgBotKeyFor_('nope') === '');
t('no payment id (homework, quiz) -> main bot', b.ctx._tgBotKeyFor_(undefined) === '');
t('subject with no token -> main bot (nothing is lost)', build({ TELEGRAM_BOT_TOKEN_MATH: MATH }, pays).ctx._tgBotKeyFor_('pp') === '');

// --- sending
b = build(allTokens, pays); b.ctx._notifyAdmin('pay', 'pm');
t('math payment message sent with the math token', b.calls.length === 1 && tokenOf(b.calls[0]) === MATH && b.calls[0].method === 'sendMessage', b.calls);
t('payment message carries the three buttons', b.calls[0].body.reply_markup.inline_keyboard[0].map(x => x.callback_data.split(':')[0]).join() === 'ap,rj,fr');
b = build(allTokens, pays); b._ = b.ctx._notifyAdmin('homework submitted');
t('homework message stays on the main bot', b.calls.length === 1 && tokenOf(b.calls[0]) === MAIN, b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MATH: MATH, TELEGRAM_ADMIN_CHAT_ID_MATH: '777' }, pays); b.ctx._notifyAdmin('pay', 'pm');
t('a per-subject chat id wins over the default', b.calls.length === 1 && b.calls[0].body.chat_id === '777', b.calls);
b = build({ TELEGRAM_BOT_TOKEN_MATH: MATH }, pays); b.ctx._notifyAdmin('pay', 'pm');
t('no per-subject chat id -> owner chat', b.calls.length === 1 && b.calls[0].body.chat_id === '111', b.calls);

// --- taps (the callback must be answered by the bot that sent the message, or the button spins forever)
const tap = (id, data, from) => ({ update_id: id, callback_query: { id: 'cb' + id, from: { id: from || 111 }, data, message: { message_id: 5, chat: { id: 111 }, text: 'x' } } });
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec', bot: 'math' } }, tap(1, 'ap:pm'));
t('math tap: spinner cleared with the math token', b.calls[0] && b.calls[0].method === 'answerCallbackQuery' && tokenOf(b.calls[0]) === MATH, b.calls);
t('math tap: message edited with the math token', b.calls.some(c => c.method === 'editMessageText' && tokenOf(c) === MATH));
t('math tap: payment approved', b.decisions.length === 1 && b.decisions[0].payment_id === 'pm' && b.decisions[0].decision === 'approve', b.decisions);
t('math tap: the main bot is never used', b.calls.every(c => tokenOf(c) === MATH));
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec' } }, tap(2, 'ap:pm'));
t('main webhook (no bot=) still uses the main bot', b.calls[0] && tokenOf(b.calls[0]) === MAIN && b.decisions.length === 1, b.calls);
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'wrong', bot: 'math' } }, tap(3, 'ap:pm'));
t('wrong secret: nothing happens', b.calls.length === 0 && b.decisions.length === 0);
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec', bot: 'math' } }, tap(4, 'ap:pm', 999));
t('a stranger tapping a subject bot is ignored', b.calls.length === 0 && b.decisions.length === 0);
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec', bot: 'math' } }, tap(5, 'ad:xyz'));
t('subject bots do not handle attendance/follow-up buttons', b.calls.length === 0 && b.decisions.length === 0);
b = build(allTokens, pays); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec', bot: 'math' } }, tap(6, 'ap:pm')); b.ctx.handleTelegramUpdate({ parameter: { tg: 'sec', bot: 'programming' } }, tap(6, 'ap:pp'));
t('same update_id on two different bots is not mistaken for a retry', b.decisions.length === 2, b.decisions);

// --- the webhook URL (the 2026-12-06 bug)
b = build(allTokens, pays, 'https://script.google.com/macros/s/ABC/dev'); b.ctx.tg_setSubjectWebhooks();   // run from the editor: getUrl() says /dev
const hooks = b.calls.filter(c => c.method === 'setWebhook');
t('one setWebhook per subject bot, each with its own token', hooks.length === 3 && [MATH, PROG, SCI].every(tk => hooks.some(h => tokenOf(h) === tk)), hooks);
t('webhook URLs are /exec and carry the secret and bot=<subject>', hooks.every(h => /\/exec\?tg=sec&bot=(programming|math|science)$/.test(h.body.url)), hooks.map(h => h.body.url));
t('each bot points at its own bot= value', hooks.every(h => (h.body.url.split('bot=')[1] === 'math') === (tokenOf(h) === MATH)));
b = build(allTokens, pays, 'https://script.google.com/macros/s/ABC/dev');
t('editor-only /dev URL is never used', b.ctx._tgExecUrl_().endsWith('/exec') && !/dev/.test(b.ctx._tgExecUrl_().split('/').pop()), b.ctx._tgExecUrl_());
b = build(Object.assign({ ATT_WEBAPP_URL: 'https://script.google.com/macros/s/LIVE/exec' }, allTokens), pays, 'https://x/dev');
t('ATT_WEBAPP_URL (the live deployment) is preferred', b.ctx._tgExecUrl_() === 'https://script.google.com/macros/s/LIVE/exec');
b = build({ TELEGRAM_BOT_TOKEN_MATH: MATH }, pays); b.ctx.tg_setSubjectWebhooks();
t('missing tokens are skipped, not called with "undefined"', b.calls.length === 1 && tokenOf(b.calls[0]) === MATH, b.calls);

console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
