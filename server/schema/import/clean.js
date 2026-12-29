// Turning one cell of an old tab into a clean value. Nothing here knows about tables.
// Every function returns the value, null for an empty cell, or throws Bad when the cell cannot be understood.
"use strict";

class Bad extends Error {}

const TZ = "Africa/Cairo";
const DIGITS = { "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9,
                 "۰": 0, "۱": 1, "۲": 2, "۳": 3, "۴": 4, "۵": 5, "۶": 6, "۷": 7, "۸": 8, "۹": 9 };

const text = v => (v === null || v === undefined ? "" : String(v)).replace(/\u0000/g, "");
const trimmed = v => text(v).trim();
const latin = s => s.replace(/[٠-٩۰-۹]/g, d => DIGITS[d]);

/** "+20 100...", "100..." (the lost 0), Arabic digits -> "0100...". Same rule as _canonicalPhone in the backend. */
function phone(v) {
  let s = latin(trimmed(v)).replace(/^'/, "");
  if (s === "") return null;
  if (/^\d(\.\d+)?e\+?\d+$/i.test(s)) throw new Bad(`"${s}" was damaged by a spreadsheet program: digits are lost`);
  s = s.replace(/\.0+$/, "").replace(/\D/g, "");
  s = s.replace(/^(00)?20(?=0?1\d{9}$)/, "");
  if (/^1[0125]\d{8}$/.test(s)) s = "0" + s;
  if (s.length < 10) throw new Bad(`"${trimmed(v)}" is not a phone number`);
  if (s.length > 20) throw new Bad(`"${trimmed(v)}" is too long for a phone number`);
  return s;
}

function number(v) {
  const s = latin(trimmed(v)).replace(/\s*(EGP|جنيه|ج)$/i, "");
  if (s === "") return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Bad(`"${trimmed(v)}" is not a number`);
  return Number(s);
}

function integer(v) {
  const n = number(v);
  if (n !== null && !Number.isInteger(n)) throw new Bad(`"${trimmed(v)}" is not a whole number`);
  return n;
}

/** TRUE / "TRUE" / 1 / yes / on, and the opposites. Anything else is an error, not a guess. */
function bool(v) {
  const s = trimmed(v).toLowerCase();
  if (s === "") return null;
  if (["true", "1", "yes", "on"].includes(s)) return true;
  if (["false", "0", "no", "off"].includes(s)) return false;
  throw new Bad(`"${trimmed(v)}" is neither TRUE nor FALSE`);
}

function json(v) {
  const s = trimmed(v);
  if (s === "") return null;
  try { JSON.parse(s); } catch (e) { throw new Bad("damaged JSON"); }
  return s;
}

// ---- dates ---------------------------------------------------------------------------------------------------------------

const p2 = n => String(n).padStart(2, "0");
const cairoParts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** A moment (ms) -> what a clock in Cairo shows, as if it were UTC (ms). */
function cairoClock(ms) {
  const p = {};
  for (const x of cairoParts.formatToParts(new Date(ms))) p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** A Cairo clock reading -> the moment. The hour that happens twice in autumn is taken as the first one. */
function fromCairo(y, mo, d, h = 0, mi = 0, s = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  for (const hours of [3, 2]) if (cairoClock(wall - hours * 3600e3) === wall) return wall - hours * 3600e3;
  return wall - 2 * 3600e3;                                // the hour skipped in spring
}

function realDate(y, mo, d) {
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || y < 2000 || y > 2100) throw new Bad(`${y}-${p2(mo)}-${p2(d)} is not a real date`);
}

/**
 * Any date form the tabs hold -> { ms, day, dayOnly }. day = the Cairo day "yyyy-mm-dd".
 * dayFirst: true for 31/12/2026, false for 12/31/2026, undefined when nobody said: then only an unmistakable date is accepted.
 */
function when(v, dayFirst) {
  const raw = trimmed(v), s = latin(raw).replace(/^'/, "").replace(/[\u200e\u200f]/g, "");
  if (s === "") return null;
  let m;
  const at = ms => ({ ms, day: new Date(cairoClock(ms)).toISOString().slice(0, 10), dayOnly: false });
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    realDate(+m[1], +m[2], +m[3]);
    return { ms: fromCairo(+m[1], +m[2], +m[3]), day: `${m[1]}-${p2(m[2])}-${p2(m[3])}`, dayOnly: true };
  }
  if ((m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s))) {
    realDate(+m[1], +m[2], +m[3]);
    if (+m[4] > 23 || +m[5] > 59 || +(m[6] || 0) > 59) throw new Bad(`"${raw}" is not a real time`);
    if (!m[7]) return at(fromCairo(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)));
    const zone = m[7].toUpperCase() === "Z" ? "Z" : m[7].slice(0, 3) + ":" + m[7].slice(-2);
    return at(Date.parse(`${m[1]}-${m[2]}-${m[3]}T${p2(m[4])}:${m[5]}:${m[6] || "00"}${zone}`));
  }
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(s))) {
    const a = +m[1], b = +m[2];
    const first = a > 12 ? true : b > 12 ? false : a === b ? true : dayFirst;
    if (first === undefined) throw new Bad(`"${raw}" can be read in two ways: say --day-first or --month-first`);
    const d = first ? a : b, mo = first ? b : a;
    realDate(+m[3], mo, d);
    if (!m[4]) return { ms: fromCairo(+m[3], mo, d), day: `${m[3]}-${p2(mo)}-${p2(d)}`, dayOnly: true };
    let h = +m[4];
    if (m[7]) h = (h % 12) + (m[7].toUpperCase() === "PM" ? 12 : 0);
    if (h > 23 || +m[5] > 59) throw new Bad(`"${raw}" is not a real time`);
    return at(fromCairo(+m[3], mo, d, h, +m[5], +(m[6] || 0)));
  }
  if (/^\d{12,13}$/.test(s)) return at(Number(s));         // milliseconds since 1970
  if (/^\d{5}(\.\d+)?$/.test(s) && +s > 36000 && +s < 74000) {      // a spreadsheet day number (a date cell exported as a number)
    const w = new Date(Math.round((Number(s) - 25569) * 86400) * 1000);
    const ms = fromCairo(w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds());
    return { ...at(ms), dayOnly: Number.isInteger(Number(s)) };
  }
  if (/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4}/.test(s)) return at(Date.parse(s.replace(/\(.*\)$/, "")));
  throw new Bad(`"${raw}" is not a date`);
}

/** "16:30", "4:30 PM", or a time cell exported with a date in front -> "16:30". */
function clock(v) {
  const s = latin(trimmed(v));
  if (s === "") return null;
  const m = /^(?:\d{4}-\d{2}-\d{2}[ T])?(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(s);
  let h = m ? +m[1] : 99;
  if (m && m[3]) h = (h % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  if (h > 23 || +m[2] > 59) throw new Bad(`"${trimmed(v)}" is not a time`);
  return p2(h) + ":" + m[2];
}

// ---- lessons and what a grant opens ----------------------------------------------------------------------------------------

function path(v) { return trimmed(v).toLowerCase().replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, ""); }
const isPath = s => /^[a-z0-9][a-z0-9._/-]{0,199}$/.test(s) && !s.includes("..");
const isScope = s => /^(\*|[a-z0-9][a-z0-9._/-]*\/\*|[a-z0-9][a-z0-9._/-]*#(ch|t|y|p)[1-9][0-9]*)$/.test(s);

const groupKey = v => trimmed(v).replace(/\s+/g, " ").toLowerCase();

/** A transfer number, compared the way the backend does (pi_key_). */
function txnKey(v) {
  const s = latin(trimmed(v)).toUpperCase();
  if (/^H-/.test(s)) return s;
  const k = s.replace(/[^A-Z0-9]/g, "");
  return /^\d+$/.test(k) ? k.replace(/^0+(?=\d)/, "") : k;
}

module.exports = { Bad, text, trimmed, latin, phone, number, integer, bool, json, when, clock, path, isPath, isScope, groupKey, txnKey };
