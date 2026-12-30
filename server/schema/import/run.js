// node import/run.js <folder with the exported tabs> <folder for the result> [--lessons list.json] [--day-first | --month-first]
//
// Writes load.sql (run it with: psql -v ON_ERROR_STOP=1 -f 001_tables.sql -f load.sql), report.csv (every row
// that was not simply placed) and summary.json. The results hold students' data: keep both folders OUTSIDE the repository.
"use strict";
const fs = require("fs");
const path = require("path");
const { readFolder } = require("./read");
const { convert, toSql } = require("./convert");

function main(argv) {
  const at = argv.indexOf("--lessons"), lessons = at < 0 ? null : argv.splice(at, 2)[1];
  const dayFirst = argv.includes("--day-first") ? true : argv.includes("--month-first") ? false : undefined;
  const [from, to] = argv.filter(a => !a.startsWith("--"));
  if (!from || !to) { console.error("Usage: node import/run.js <exported tabs> <result folder> [--lessons list.json] [--day-first | --month-first]"); return 2; }
  const repo = path.resolve(__dirname, "..", "..", "..");
  const inRepo = d => { const rel = path.relative(repo, path.resolve(d)); return !rel.startsWith("..") && !path.isAbsolute(rel); };
  if (inRepo(from) || inRepo(to)) { console.error("Both folders must be outside the repository: it is public and these files hold students' data."); return 2; }

  const { tables, report } = convert(readFolder(from), {
    aliases: JSON.parse(fs.readFileSync(path.join(repo, "assets", "lesson-aliases.json"), "utf8")),
    lessons: lessons && JSON.parse(fs.readFileSync(lessons, "utf8")), dayFirst
  });
  fs.mkdirSync(to, { recursive: true });
  const cell = v => /[",\n\r]/.test(v = String(v)) ? '"' + v.replace(/"/g, '""') + '"' : v;
  fs.writeFileSync(path.join(to, "load.sql"), toSql(tables));
  fs.writeFileSync(path.join(to, "report.csv"), "\uFEFF" + ["tab,row,how,reason", ...report.rows.map(r => [r.tab, r.row, r.how, r.reason].map(cell).join(","))].join("\r\n") + "\r\n");
  const { rows, ...summary } = report;
  summary.new_tables = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  fs.writeFileSync(path.join(to, "summary.json"), JSON.stringify(summary, null, 2));

  console.table(report.tabs);
  console.log(report.totals);
  if (report.missing_tabs.length) console.log("Tabs that were not in the folder:", report.missing_tabs.join(", "));
  if (report.unknown_tabs.length) console.log("Tabs nobody knows, NOT imported:", report.unknown_tabs.join(", "));
  if (report.unused_columns.length) console.log("Columns nobody knows, NOT imported:", report.unused_columns.map(x => x.tab + "." + x.column).join(", "));
  const rejected = rows.filter(r => r.how === "rejected").length;
  console.log(rejected ? `${rejected} rows need a decision: see report.csv` : "Every row was placed, merged or left out on purpose.");
  return rejected ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
