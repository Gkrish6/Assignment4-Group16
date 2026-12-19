# F1 Racing Admin (Group 16) - MySQL version

## Run it (first time)
1. Install Node.js (LTS) and have MySQL running (the same server MySQL Workbench connects to).
2. Open `db-config.js` and set `password` (and `user` / `host` if yours differ).
3. In this folder run:
   ```
   npm install
   node setup-db.js     (builds the f1_racing database from ./sql)
   node server.js
   ```
4. Open http://localhost:3000

`setup-db.js` is optional: instead, run these files yourself in MySQL Workbench, in this order:
`ex2.sql`, `data_generation.sql`, `ex3.sql`, `ex7.sql`, `app_extensions.sql` (then skip step 3's setup line).

Next time only `node server.js` is needed (or double-click start.bat / start.command).

## Where each SQL file is used
- ex2: tables - Database page and every form
- data_generation: all the data
- ex3: next season's calendar (Upcoming races)
- ex5: the standings / comparison / cost queries inside server.js
- ex6: the three buttons on the Data tools page
- ex7: views used for the cost analysis
- app_extensions.sql (ours): `Car_Part.ActualManufacturingTime` (synthetic), `App_Pin`, `App_Maintenance`

## Adding your login later
- server.js: make `getUser(req)` return `{username, displayName}` or `null`; set `F1_REQUIRE_AUTH=1`.
- public/app.js: set `CONFIG.loginUrl` / `CONFIG.logoutUrl`.

## Logo
Put your logo at `public/logo.svg` (it replaces the red F1 box).
