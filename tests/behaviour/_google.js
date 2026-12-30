// A stand-in for the Google services the backend uses: Sheets, Drive, Cache, Properties, Lock, Triggers, UrlFetch, Mail.
//
// It copies the parts of Google's behaviour that have caused real bugs, so a test fails here instead of in class:
//   - a cell that is not Plain Text ("@") turns "0100" into 100, "TRUE" into true and "2026-10-01" into a date;
//   - writing outside the grid, or a block of the wrong shape, throws; a cell holds at most 50,000 characters;
//   - cache entries expire (by the test clock); property values are always text;
//   - releasing a lock you do not hold is harmless, waiting for a busy one throws.
//
// Nothing here knows about the backend's own functions, tabs or columns. State lives in one `world` object that survives
// between requests, exactly as Google's storage does; the backend's global variables do not (see _backend.js).
'use strict';
const crypto = require('crypto');

const TZ = 'Africa/Cairo';
const MAX_CELL = 50000;

function makeWorld(startIso) {
  return {
    now: new Date(startIso).getTime(),
    books: {},                    // spreadsheet id -> Book
    props: {}, cache: {},
    files: [], folders: {}, n: 1000000, // Drive (real ids are long, and some actions refuse a short one)
    lock: { held: 0, busy: false, taken: 0 },
    triggers: [], mails: [], http: [], httpHandlers: [], logs: [],
    writes: 0,                    // cells written, to prove "nothing was saved"
  };
}

// ---------------------------------------------------------------- dates
function parts(d, tz) {
  const o = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).forEach(p => { o[p.type] = p.value; });
  return o;
}
function formatDate(d, tz, pattern) {
  if (!(d instanceof Date) || isNaN(d.getTime())) throw new Error('Utilities.formatDate: invalid date');
  const p = parts(d, tz);
  return pattern.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|[A-Za-z]+/g, (m, quoted) => {
    if (quoted !== undefined) return quoted;
    const v = { yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second }[m];
    if (v === undefined) throw new Error('formatDate: pattern "' + m + '" is not supported by the stand-in; add it');
    return v;
  });
}
/** A wall-clock time in Cairo as a real Date (what Sheets stores for a cell typed as a date). */
function cairoDate(y, mo, d, h, mi, s) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s), p = parts(new Date(guess), TZ);
  return new Date(guess - (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - guess));
}

// ---------------------------------------------------------------- Sheets
function coerce(v) {               // what Sheets does to a value written into a cell that is not Plain Text
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (/^-?\d+(\.\d+)?$/.test(s) && s.replace(/\D/g, '').length <= 15) return Number(s);
  if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m && +m[2] <= 12 && +m[3] <= 31) return cairoDate(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const t = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (t && +t[1] < 24) return cairoDate(1899, 12, 30, +t[1], +t[2], 0);
  return v;
}

class Sheet {
  constructor(world, book, name, id) { Object.assign(this, { world, book, name, id, cells: [], fmt: [], maxRows: 1000, maxCols: 26, frozen: 0, hidden: [] }); }
  _cell(r, c) { const v = (this.cells[r - 1] || [])[c - 1]; return v === undefined || v === null ? '' : v; }
  _put(r, c, v) { this.world.unsaved = true;
    if (v === undefined || v === null) v = '';
    if (typeof v === 'string' && v.length > MAX_CELL) throw new Error('Your input contains more than the maximum of 50000 characters in a single cell.');
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) v = String(v);
    const row = this.cells[r - 1] || (this.cells[r - 1] = []);
    row[c - 1] = (this.fmt[r - 1] || [])[c - 1] === '@' ? (typeof v === 'string' ? v : v instanceof Date ? v : String(v)) : coerce(v);
    this.world.writes++;
  }
  _fmt(r, c, f) { (this.fmt[r - 1] || (this.fmt[r - 1] = []))[c - 1] = f; }
  getName() { return this.name; }
  getSheetId() { return this.id; }
  getParent() { return this.book; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  getLastRow() { for (let r = this.cells.length; r > 0; r--) if ((this.cells[r - 1] || []).some(v => v !== '' && v !== undefined && v !== null)) return r; return 0; }
  getLastColumn() { let m = 0; this.cells.forEach(row => { if (row) for (let c = row.length; c > m; c--) if (row[c - 1] !== '' && row[c - 1] !== undefined && row[c - 1] !== null) { m = c; break; } }); return m; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRangeList(a1s) {
    const cells = a1s.map(a => { const m = /^([A-Z]+)(\d+)$/.exec(a); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return this.getRange(+m[2], c); });
    return { setNumberFormat: f => { cells.forEach(x => x.setNumberFormat(f)); } };
  }
  appendRow(vals) {
    const r = this.getLastRow() + 1;
    if (r > this.maxRows) this.maxRows = r;
    if (vals.length > this.maxCols) this.maxCols = vals.length;
    vals.forEach((v, i) => this._put(r, i + 1, v));
    return this;
  }
  insertRowsAfter(after, n) { if (after > this.maxRows) throw new Error('Those rows are out of bounds.'); if (after < this.maxRows) { this.cells.splice(after, 0, ...Array(n).fill(undefined)); this.fmt.splice(after, 0, ...Array(n).fill(undefined)); } this.maxRows += n; return this; }
  insertColumnAfter(after) { [this.cells, this.fmt].forEach(g => g.forEach(row => { if (row && row.length > after) row.splice(after, 0, ''); })); this.maxCols++; return this; }
  deleteRows(start, n) { this.world.unsaved = true;
    if (start < 1 || start + n - 1 > this.maxRows) throw new Error('Those rows are out of bounds.');
    [this.cells, this.fmt].forEach(g => { while (g.length < start) g.push(undefined); g.splice(start - 1, n); });
    this.maxRows -= n; this.world.writes++;
  }
  deleteRow(r) { this.deleteRows(r, 1); }
  deleteColumn(c) { [this.cells, this.fmt].forEach(g => g.forEach(row => { if (row) row.splice(c - 1, 1); })); this.maxCols--; this.world.writes++; }
  setFrozenRows(n) { this.frozen = n; } hideColumns(c) { this.hidden.push(c); } setColumnWidth() {} autoResizeColumn() {}
}

class Range {
  constructor(sh, r, c, nr, nc) {
    if (!(r >= 1 && c >= 1 && nr >= 1 && nc >= 1) || r + nr - 1 > sh.maxRows || c + nc - 1 > sh.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    Object.assign(this, { sh, r, c, nr, nc });
  }
  _each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(i, j); return this; }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh._cell(this.r + i, this.c + j)); o.push(row); } return o; }
  getValue() { return this.sh._cell(this.r, this.c); }
  getFormulas() { return this.getValues().map(r => r.map(v => (typeof v === 'string' && v[0] === '=' ? v : ''))); }
  setValues(v) {
    if (v.length !== this.nr || v.some(r => r.length !== this.nc)) throw new Error('The number of rows or columns in the data does not match the range.');
    return this._each((i, j) => this.sh._put(this.r + i, this.c + j, v[i][j]));
  }
  setValue(v) { return this._each((i, j) => this.sh._put(this.r + i, this.c + j, v)); }
  setNumberFormat(f) { return this._each((i, j) => this.sh._fmt(this.r + i, this.c + j, f)); }
  clearContent() { return this._each((i, j) => this.sh._put(this.r + i, this.c + j, '')); }
  setFontWeight() { return this; } setBackground() { return this; } setWrapStrategy() { return this; }
}

class Book {
  constructor(world, id) { this.world = world; this.id = id; this.sheets = [new Sheet(world, this, 'Sheet1', 0)]; }
  getId() { return this.id; }
  getName() { return 'Book ' + this.id; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  getSpreadsheetTimeZone() { return TZ; }
  insertSheet(n) { if (this.getSheetByName(n)) throw new Error('A sheet with the name "' + n + '" already exists. Please enter another name.'); const s = new Sheet(this.world, this, n, 100 + this.sheets.length); this.sheets.push(s); return s; }
}

// ---------------------------------------------------------------- Drive
const signed = buf => Array.from(buf).map(b => (b > 127 ? b - 256 : b));
const toBuf = x => (Buffer.isBuffer(x) ? x : typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(Array.from(x).map(b => (b + 256) % 256)));
class Blob {
  constructor(data, type, name) { this.buf = toBuf(data); this.type = type || null; this.name = name || null; }
  getBytes() { return signed(this.buf); } getDataAsString() { return this.buf.toString('utf8'); }
  getContentType() { return this.type; } getName() { return this.name; } setName(n) { this.name = n; return this; }
}
const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => { if (i >= list.length) throw new Error('Cannot retrieve the next object: iterator has reached the end.'); return list[i++]; } }; };
class File {
  constructor(world, blob, folder, name) { Object.assign(this, { world, id: 'file-' + (++world.n), name: name || blob.name || 'Untitled', blob, folder, trashed: false, sharing: null, created: world.now }); }
  getId() { return this.id; } getName() { return this.name; } setName(n) { this.name = n; return this; }
  getUrl() { return 'https://drive.google.com/file/d/' + this.id + '/view'; }
  getBlob() { return this.blob; } getMimeType() { return this.blob.type; } getSize() { return this.blob.buf.length; }
  isTrashed() { return this.trashed; } setTrashed(v) { this.trashed = v; return this; }
  setSharing(access, permission) { this.sharing = access + ':' + permission; return this; }
  getDateCreated() { return new Date(this.created); }
  getParents() { return iter(this.folder ? [this.folder] : []); }
  makeCopy(name, folder) { const f = new File(this.world, this.blob, folder || this.folder, name); this.world.files.push(f); return f; }
}
class Folder {
  constructor(world, id, name, parent) { Object.assign(this, { world, id, name, parent: parent || null }); world.folders[id] = this; }
  getId() { return this.id; } getName() { return this.name; }
  createFile(blob) { if (this.world.driveFails) throw new Error(this.world.driveFails); const f = new File(this.world, blob, this); this.world.files.push(f); this.world.filesMadeUnderLock = (this.world.filesMadeUnderLock || 0) + (this.world.lock.held ? 1 : 0); return f; }
  createFolder(name) { return new Folder(this.world, 'folder-' + (++this.world.n), name, this); }
  getFiles() { return iter(this.world.files.filter(f => f.folder === this && !f.trashed)); }
  getFilesByName(n) { return iter(this.world.files.filter(f => f.folder === this && !f.trashed && f.name === n)); }
  searchFiles(q) { const m = /modifiedDate > "([^"]+)"/.exec(q); const t = m ? Date.parse(m[1] + 'Z') : 0; return iter(this.world.files.filter(f => f.folder === this && !f.trashed && f.created > t)); }
  getParents() { return iter(this.parent ? [this.parent] : []); }
}

// ---------------------------------------------------------------- the globals Apps Script gives a script
function services(world) {
  class ClockDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(world.now); }
    static now() { return world.now; }
    static [Symbol.hasInstance](x) { return Object.prototype.toString.call(x) === '[object Date]'; }
  }
  const book = id => {
    if (!world.books[id]) throw new Error('Requested entity was not found (spreadsheet "' + id + '").');
    return world.books[id];
  };
  const digest = { MD5: 'md5', SHA_1: 'sha1', SHA_256: 'sha256' };
  const cacheGet = k => { const e = world.cache[k]; if (!e) return null; if (e.until <= world.now) { delete world.cache[k]; return null; } return e.v; };
  const cache = {
    get: k => cacheGet(k),
    getAll: ks => { const o = {}; ks.forEach(k => { const v = cacheGet(k); if (v !== null) o[k] = v; }); return o; },
    put: (k, v, sec) => { if (String(k).length > 250) throw new Error('Argument too large: key'); if (String(v).length > 100 * 1024) throw new Error('Argument too large: value'); world.cache[k] = { v: String(v), until: world.now + (sec || 600) * 1000 }; },
    putAll: (o, sec) => Object.keys(o).forEach(k => cache.put(k, o[k], sec)),
    remove: k => { delete world.cache[k]; }, removeAll: ks => ks.forEach(k => { delete world.cache[k]; }),
  };
  const props = {
    getProperty: k => (k in world.props ? world.props[k] : null), getProperties: () => Object.assign({}, world.props), getKeys: () => Object.keys(world.props),
    setProperty: (k, v) => { world.props[k] = String(v); return props; }, setProperties: o => { Object.keys(o).forEach(k => { world.props[k] = String(o[k]); }); return props; },
    deleteProperty: k => { delete world.props[k]; return props; },
  };
  const makeLock = () => {
    let mine = false;
    const take = () => { if (world.lock.busy) return false; if (!mine) { mine = true; world.lock.held++; world.lock.taken++; } return true; };
    return {
      waitLock: ms => { if (!take()) throw new Error('Lock timeout: another process was holding the lock for too long.'); }, tryLock: () => take(),
      hasLock: () => mine, releaseLock: () => {
        if (!mine) return;
        mine = false; world.lock.held--;
        // Google may write a change to the sheet later: whoever gets the lock next would still read the old rows.
        if (world.unsaved) throw new Error('The lock was released before the changes were saved (SpreadsheetApp.flush).');
      },
    };
  };
  const scriptLock = makeLock(), userLock = makeLock();
  const reply = r => ({ getResponseCode: () => (r.code === undefined ? 200 : r.code), getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body === undefined ? {} : r.body)), getHeaders: () => r.headers || {} });
  const fetch = (url, opt) => {
    const o = opt || {}; let body = o.payload;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { /* not JSON */ } }
    const call = { url: String(url), method: String(o.method || 'get').toLowerCase(), headers: o.headers || {}, body, at: world.now, underLock: world.lock.held > 0 };
    world.http.push(call);
    for (const h of world.httpHandlers) { const r = h(call); if (r) { if (r.throws) throw new Error(r.throws); return reply(r); } }
    throw new Error('Unexpected network call in a test: ' + call.method + ' ' + call.url.replace(/bot[^/]+/, 'bot***'));
  };
  const newTrigger = fn => { const t = { fn, id: ++world.n, getHandlerFunction: () => fn, getUniqueId: () => String(t.id) }; const b = {}; ['timeBased', 'atHour', 'everyDays', 'everyHours', 'everyMinutes', 'everyWeeks', 'onWeekDay', 'inTimezone', 'nearMinute', 'after', 'at'].forEach(k => { b[k] = (...a) => { if (a.length) t[k] = a[0]; return b; }; }); b.create = () => { world.triggers.push(t); return t; }; return b; };
  const log = (...a) => { world.logs.push(a.map(x => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  const text = s => ({ body: s, mime: null, setMimeType(m) { this.mime = m; return this; }, getContent() { return this.body; } });
  return {
    Date: ClockDate, console: { log, error: log, warn: log, info: log }, Logger: { log },
    SpreadsheetApp: { openById: book, getActiveSpreadsheet: () => null, flush() { world.unsaved = false; }, WrapStrategy: { CLIP: 'CLIP', WRAP: 'WRAP' } },
    PropertiesService: { getScriptProperties: () => props }, CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => scriptLock, getUserLock: () => userLock },
    ContentService: { createTextOutput: text, MimeType: { JSON: 'application/json', TEXT: 'text/plain' } },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' }, Permission: { VIEW: 'VIEW', EDIT: 'EDIT', NONE: 'NONE' },
      getFolderById: id => { if (!world.folders[id]) throw new Error('No item with the given ID could be found.'); return world.folders[id]; },
      getFoldersByName: n => iter(Object.values(world.folders).filter(f => f.name === n)),
      createFolder: n => new Folder(world, 'folder-' + (++world.n), n),
      getFileById: id => { const f = world.files.find(x => x.id === id); if (f) return f; if (world.books[id]) return new File(world, new Blob('', 'application/vnd.google-apps.spreadsheet', id), null, id); throw new Error('No item with the given ID could be found.'); },
    },
    UrlFetchApp: { fetch, fetchAll: list => list.map(r => fetch(r.url, r)) },
    MailApp: { getRemainingDailyQuota: () => (world.mailQuota === undefined ? 100 : world.mailQuota), sendEmail: m => { world.mails.push(m); } },
    ScriptApp: { WeekDay: { SUNDAY: 'SUNDAY' }, newTrigger, getProjectTriggers: () => world.triggers.slice(), deleteTrigger: t => { world.triggers = world.triggers.filter(x => x !== t); }, getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.test' }) },
    Utilities: {
      DigestAlgorithm: digest, Charset: { UTF_8: 'utf8' }, formatDate: (d, tz, p) => { world.formatDateCalls = (world.formatDateCalls || 0) + 1; return formatDate(d, tz, p); }, sleep: ms => { world.now += ms; }, getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => signed(crypto.createHash(alg).update(toBuf(s)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', toBuf(k)).update(toBuf(v)).digest()),
      base64Encode: b => toBuf(b).toString('base64'), base64Decode: s => signed(Buffer.from(String(s), 'base64')),
      base64EncodeWebSafe: b => toBuf(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), base64DecodeWebSafe: s => signed(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: (d, t, n) => new Blob(d, t, n),
    },
  };
}
module.exports = { makeWorld, services, Book, Folder, formatDate, TZ };
