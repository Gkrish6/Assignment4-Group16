/* MySQL connection settings. Edit these to match MySQL Workbench, or set the environment variables.
   The database name must match the one created by sql/ex2.sql (f1_racing). */
module.exports = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'password',        // <- put your MySQL password here
  database: process.env.DB_NAME || 'f1_racing',
};
