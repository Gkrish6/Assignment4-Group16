/* Builds / rebuilds the f1_racing database by running your SQL files in order.
   Used by  node setup-db.js  and by "Restore original data" in the app.
   Order: ex2 (tables) -> data_generation (rows) -> ex3 (next season) -> ex7 (views) -> app_extensions (pins + actual build time).
   ex5 (queries) and ex6 (modifications) are used by the app itself, not at build time. */
'use strict';
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const DB = require('./db-config');

const FILES = [
  ['ex2.sql', 'tables and constraints'],
  ['data_generation.sql', 'sample data'],
  ['ex3.sql', "next season's calendar"],
  ['ex7.sql', 'views'],
  ['app_extensions.sql', 'app extras (pins, actual build time)'],
];

async function buildDatabase(log = console.log) {
  // multipleStatements lets one call run a whole .sql file; no database yet, because ex2.sql creates it
  const conn = await mysql.createConnection({ host: DB.host, port: DB.port, user: DB.user, password: DB.password, multipleStatements: true, charset: 'utf8mb4' });
  try {
    await conn.query('SET SESSION max_allowed_packet = 67108864').catch(() => {});
    // ex7 uses CREATE VIEW (no OR REPLACE), so clear old views first to make rebuilding safe
    const [views] = await conn.query('SELECT table_name AS v FROM information_schema.views WHERE table_schema = ?', [DB.database]);
    for (const { v } of views) await conn.query(`DROP VIEW IF EXISTS \`${DB.database}\`.\`${v}\``);
    let i = 0;
    for (const [file, what] of FILES) {
      log(`${++i}/${FILES.length}  ${file.padEnd(20)} ${what}`);
      await conn.query(fs.readFileSync(path.join(__dirname, 'sql', file), 'utf8'));
    }
    await conn.query(`USE \`${DB.database}\``);
    const [[c]] = await conn.query('SELECT (SELECT COUNT(*) FROM Race) races, (SELECT COUNT(*) FROM Race WHERE RaceDate >= CURDATE()) upcoming, (SELECT COUNT(*) FROM Driver) drivers');
    log(`Done: ${c.drivers} drivers, ${c.races} races (${c.upcoming} upcoming)`);
  } finally { await conn.end(); }
}
module.exports = { buildDatabase };
