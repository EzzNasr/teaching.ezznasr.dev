// An empty database with the schema in it, in memory. Nothing outside this process is touched.
"use strict";
const fs = require("fs");
const path = require("path");
const { PGlite } = require("@electric-sql/pglite");

exports.schema = fs.readFileSync(path.join(__dirname, "..", "001_tables.sql"), "utf8");

exports.newDb = async function newDb() {
  const db = new PGlite();
  await db.exec(exports.schema);
  return {
    db,
    run: sql => db.exec(sql),
    all: async (sql, args) => (await db.query(sql, args)).rows,
    one: async (sql, args) => { const r = (await db.query(sql, args)).rows[0]; return r && Object.values(r)[0]; },
    close: () => db.close()
  };
};

/** Undoes everything a test did. */
exports.inside = async function inside(t, fn) {
  await t.run("begin");
  try { await fn(); } finally { await t.run("rollback"); }
};
