// Reading exported tabs: <Tab>.csv, or <Tab>.json (a list of rows, or a list of objects). Gives { header, rows: [{ n, cells }] },
// where n is the row's number in the sheet, so the report can point at it.
"use strict";
const fs = require("fs");
const path = require("path");

function parseCsv(input) {
  const s = input.replace(/^\uFEFF/, ""), rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("the file ends inside a quoted cell: it is cut off or damaged");
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** A list of rows whose first one is the header -> the shape above. Also accepts a list of objects. */
function toTab(data) {
  if (!Array.isArray(data)) throw new Error("expected a list of rows");
  if (data.length && !Array.isArray(data[0])) {
    const header = [...new Set(data.flatMap(o => Object.keys(o)))].filter(h => h !== "_row");
    return { header, rows: data.map((o, i) => ({ n: o._row || i + 2, cells: header.map(h => o[h]) })) };
  }
  return { header: (data[0] || []).map(h => String(h ?? "").trim()), rows: data.slice(1).map((cells, i) => ({ n: i + 2, cells })) };
}

function readFolder(dir) {
  const tabs = {};
  for (const file of fs.readdirSync(dir).sort()) {
    const m = /^(.+)\.(csv|json)$/i.exec(file);
    if (!m) continue;
    if (tabs[m[1]]) throw new Error(`${m[1]} is there twice (csv and json): keep one`);
    const raw = fs.readFileSync(path.join(dir, file), "utf8");
    try { tabs[m[1]] = toTab(m[2].toLowerCase() === "csv" ? parseCsv(raw) : JSON.parse(raw)); }
    catch (e) { throw new Error(`${file}: ${e.message}`); }
  }
  return tabs;
}

module.exports = { parseCsv, toTab, readFolder };
