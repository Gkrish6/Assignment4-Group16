/* Builds the f1_racing database in MySQL from the files in ./sql.   Run:  node setup-db.js
   (You can instead run those files yourself in MySQL Workbench, in the order listed in build.js.) */
'use strict';
const { buildDatabase } = require('./build');
buildDatabase().catch((e) => {
  console.error('\nSetup failed:', e.sqlMessage || e.message);
  if (e.code === 'ECONNREFUSED') console.error('MySQL is not running or the host/port in db-config.js is wrong.');
  if (e.code === 'ER_ACCESS_DENIED_ERROR') console.error('Wrong MySQL user or password: edit db-config.js.');
  if (e.errno === 1146 || e.errno === 1050 || e.errno === 1060) console.error('The database already has some of this content. Setup drops and recreates the tables, so check the SQL error above.');
  process.exit(1);
});
