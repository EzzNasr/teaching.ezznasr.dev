// Only the data layer may touch Google Sheets. Everything else goes through db_() in Tables.gs, so the storage can be replaced
// in one place. This is a rule about the code, so (unlike the behaviour tests) it reads the code.
'use strict';
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'apps_script');

// Tables: the layer. SheetTools, Students: what it is built on. Maintenance, Recovery: repair tools for the spreadsheet itself.
// AttendanceAll: the attendance system has its own spreadsheet and its own small layer (att_rows_, att_append_, att_update_).
const ALLOWED = ['Tables', 'SheetTools', 'Students', 'Maintenance', 'Recovery', 'AttendanceAll'];

// Files not converted yet: how many lines still touch Sheets. A number may only go down; remove the file at 0.
const NOT_YET = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'data_layer_todo.json'), 'utf8'));

const SHEETS = /\b(getRange|getRangeList|getValues?|setValues?|getDataRange|appendRow|insertRowsAfter|deleteRows?|getLastRow|getLastColumn|getMaxRows|setNumberFormat|getSheetByName|getSheets|insertSheet)\(|\bSpreadsheetApp\b|\b(_sheetByName|_ensureColumns|_headerIndex|_appendByHeader|_followupSheet|_needCols|_readColumns|_sheetValuesAsObjects|_quizResultsSheet|_submissionsSheet)\(/;

let bad = 0, left = 0;
const check = (ok, what) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what); };
fs.readdirSync(DIR).filter(f => f.endsWith('.gs')).map(f => f.slice(0, -3)).forEach(name => {
  if (ALLOWED.includes(name)) return;
  const n = fs.readFileSync(path.join(DIR, name + '.gs'), 'utf8').split('\n').filter(l => SHEETS.test(l.replace(/^\s*(\/\/|\*).*/, ''))).length;
  const max = NOT_YET[name] || 0;
  left += n;
  if (process.argv.includes('--count')) { if (n) console.log(`${name}: ${n}`); return; }
  check(n <= max, max ? `${name}: ${n} direct Sheets lines left (at most ${max})` : `${name} uses only the data layer` + (n ? `, but has ${n} direct Sheets line(s)` : ''));
});
console.log(`\n${left} direct Sheets lines left outside the data layer`);
process.exit(bad ? 1 : 0);
