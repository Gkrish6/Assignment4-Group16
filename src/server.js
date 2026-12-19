/* F1 Racing Admin - server (Node 18+, MySQL).
   Serves ./public and exposes a JSON API over your MySQL database (f1_racing).
   First time:   npm install   then   node setup-db.js      (builds the database from ./sql)
   Start:        node server.js                                (http://localhost:3000)
   Connection settings live in db-config.js (or DB_HOST / DB_USER / DB_PASSWORD env vars). */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
let mysql;
try { mysql = require('mysql2/promise'); }
catch { console.error('\nThe MySQL driver is missing. In this folder run:   npm install\nThen start again with:   node server.js\n'); process.exit(1); }
const DB = require('./db-config');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';          // localhost only unless you change it
const PUBLIC = path.join(__dirname, 'public');

/* One pool for the whole app. dateStrings keeps DATE columns as 'YYYY-MM-DD'; decimalNumbers makes DECIMAL/SUM come back as numbers. */
let pool = mysql.createPool({ host: DB.host, port: DB.port, user: DB.user, password: DB.password, database: DB.database,
  waitForConnections: true, connectionLimit: 5, dateStrings: true, decimalNumbers: true, charset: 'utf8mb4' });

/* ---------- small helpers ---------- */
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const all = async (sql, ...a) => (await pool.query(sql, a))[0];            // every row
const get = async (sql, ...a) => (await all(sql, ...a))[0];               // first row or undefined
const run = async (sql, ...a) => (await pool.query(sql, a))[0];           // INSERT / UPDATE / DELETE -> { affectedRows, insertId }
const todayStr = () => {
  if (process.env.F1_TODAY) return process.env.F1_TODAY;           // handy for testing
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
const YEAR = "CAST(YEAR(ra.RaceDate) AS CHAR)";
const latestSeason = async () => (await get(`SELECT MAX(${YEAR}) y FROM Race ra WHERE EXISTS (SELECT 1 FROM Race_Result r WHERE r.RaceID = ra.RaceID)`)).y;
const seasonList = async () => (await all(`SELECT DISTINCT ${YEAR} y FROM Race ra WHERE EXISTS (SELECT 1 FROM Race_Result r WHERE r.RaceID = ra.RaceID) ORDER BY y DESC`)).map((r) => r.y);
const round = (n, d = 1) => (n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d);
const seasonParam = async (q) => { const s = q.get('season'); return s === 'all' ? 'all' : (s || await latestSeason()); };

/* ---------- authentication hook ----------
   There is no login built in: by default every request is treated as the user "guest".
   To add your own login later:
     1. Implement getUser(req) below - read your session cookie / token and return
        { username, displayName } for a signed-in user, or null for nobody.
     2. Start the server with  F1_REQUIRE_AUTH=1  (or set REQUIRE_AUTH = true).
        Every /api call then answers 401 until getUser() returns a user, and the browser
        sends people to LOGIN_URL (top of public/app.js).
     3. Register your own login/logout routes with route(method, path, handler, true);
        the 4th argument "true" leaves that route open to signed-out users.
   Pins are stored per username, so they follow each signed-in user automatically. */
const REQUIRE_AUTH = process.env.F1_REQUIRE_AUTH === '1';
function getUser(req) {            // eslint-disable-line no-unused-vars
  return { username: 'guest', displayName: 'Admin' };
}

/* ---------- generic table metadata (drives the Database page and every add/edit/delete form) ----------
   Read from information_schema, so new columns in your schema show up automatically.
   Table names use the spelling in sql/ex2.sql (MySQL on Windows/macOS may fold case). */
const HIDDEN_TABLES = new Set(['app_pin', 'app_maintenance']);
const CANON = [...fs.readFileSync(path.join(__dirname, 'sql', 'ex2.sql'), 'utf8').matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+`?(\w+)`?/gi)].map((m) => m[1]);
const canon = (n) => CANON.find((c) => c.toLowerCase() === String(n).toLowerCase());
const metaCache = new Map();
async function tableNames() {
  const have = new Set((await all("SELECT table_name AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'")).map((r) => String(r.n).toLowerCase()));
  return CANON.filter((c) => have.has(c.toLowerCase()) && !HIDDEN_TABLES.has(c.toLowerCase())).sort();
}
async function tableMeta(name) {
  const real = canon(name);
  if (!real || HIDDEN_TABLES.has(real.toLowerCase())) throw new HttpError(404, `Unknown table "${name}"`);
  if (metaCache.has(real)) return metaCache.get(real);
  const fks = await all(`SELECT column_name AS col, referenced_table_name AS rtable, referenced_column_name AS rcol FROM information_schema.key_column_usage
                         WHERE table_schema = DATABASE() AND table_name = ? AND referenced_table_name IS NOT NULL`, real);
  const cols = await all(`SELECT column_name AS name, column_type AS ctype, is_nullable AS nullable, column_key AS ckey, extra FROM information_schema.columns
                          WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position`, real);
  if (!cols.length) throw new HttpError(404, `Table "${real}" does not exist in the database`);
  const pkCount = cols.filter((c) => c.ckey === 'PRI').length;
  const columns = cols.map((c) => {
    const fk = fks.find((f) => f.col === c.name);
    const type = String(c.ctype).toUpperCase();
    const pk = c.ckey === 'PRI';
    // "auto": the id is generated for you (AUTO_INCREMENT, or MAX+1 when it is the only numeric key column)
    const auto = pk && pkCount === 1 && (/auto_increment/i.test(c.extra) || isNumericType(type));
    return { name: c.name, type, notnull: c.nullable === 'NO', pk, auto, fk: fk ? { table: canon(fk.rtable) || fk.rtable, column: fk.rcol } : null };
  });
  const meta = { name: real, columns, pk: columns.filter((c) => c.pk).map((c) => c.name) };
  metaCache.set(real, meta);
  return meta;
}
const isNumericType = (t) => /INT|DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE/.test(t);
function coerce(col, v) {
  if (v === '' || v === null || v === undefined) {
    if (col.notnull && !col.pk) throw new HttpError(400, `${col.name} is required`);
    return null;
  }
  if (isNumericType(col.type)) {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new HttpError(400, `${col.name} must be a number`);
    return n;
  }
  return String(v);
}
function pkWhere(meta, source) {
  if (!meta.pk.length) throw new HttpError(400, 'Table has no primary key');
  const vals = meta.pk.map((k) => {
    const v = source.get ? source.get(k) : source[k];
    if (v === null || v === undefined || v === '') throw new HttpError(400, `Missing key ${k}`);
    return isNumericType(meta.columns.find((c) => c.name === k).type) ? Number(v) : v;
  });
  return { sql: meta.pk.map((k) => `\`${k}\` = ?`).join(' AND '), vals };
}
async function dependents(table, row) {            // which other tables still point at this row?
  const out = [];
  const refs = await all(`SELECT table_name AS t, column_name AS c, referenced_column_name AS rc FROM information_schema.key_column_usage
                          WHERE table_schema = DATABASE() AND referenced_table_name = ?`, table);
  for (const r of refs) {
    const t = canon(r.t) || r.t;
    const n = (await get(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${r.c}\` = ?`, row[r.rc])).n;
    if (n) out.push(`${n} ${t.replace(/_/g, ' ')} record${n === 1 ? '' : 's'}`);
  }
  return out;
}
/* MySQL error numbers -> plain-English messages. The app keeps running after any of these. */
async function friendlyDbError(e, table, row) {
  switch (e.errno) {
    case 1451: {
      const deps = row ? await dependents(table, row) : [];
      return new HttpError(409, deps.length ? `Can't delete: ${deps.join(', ')} still depend on this record. Remove or reassign them first.`
        : 'This record is still in use by other records.');
    }
    case 1452: return new HttpError(409, 'That value points at a record that does not exist. Pick an existing one from the list.');
    case 1062: return new HttpError(409, 'A record with that value already exists (' + String(e.sqlMessage || '').replace(/^Duplicate entry /, '').replace(/ for key.*$/, '') + ').');
    case 1048: case 1364: return new HttpError(400, 'A required field is empty (' + (e.sqlMessage || '') + ').');
    case 3819: case 4025: return new HttpError(400, 'A value is outside the allowed range (check constraint).');
    case 1406: return new HttpError(400, 'A value is too long for its field.');
    case 1292: case 1366: case 1265: case 1264: return new HttpError(400, 'A value has the wrong format for its field (' + (e.sqlMessage || '') + ').');
    default: return e;
  }
}

/* ---------- pins ---------- */
const PIN_KINDS = { driver: 'Driver', team: 'Team', race: 'Race' };
const pinnedSet = async (user, kind) => new Set((await all('SELECT RefID FROM App_Pin WHERE Username = ? AND Kind = ?', user, kind)).map((r) => r.RefID));
async function pinDetails(user, season) {
  const out = [];
  const standing = (await all(`SELECT d.DriverID id, COALESCE(SUM(rr.PointsAwarded),0) pts FROM Driver d
        LEFT JOIN Race_Result rr ON rr.DriverID = d.DriverID AND rr.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?) GROUP BY d.DriverID`, season));
  const dpts = new Map(standing.map((r) => [r.id, r.pts]));
  for (const p of (await all('SELECT * FROM App_Pin WHERE Username = ? ORDER BY PinnedAt DESC', user))) {
    if (p.Kind === 'driver') {
      const d = (await get('SELECT d.DriverID, d.FirstName, d.LastName, t.TeamName FROM Driver d JOIN Team t USING(TeamID) WHERE d.DriverID = ?', p.RefID));
      if (d) out.push({ kind: 'driver', id: d.DriverID, title: `${d.FirstName} ${d.LastName}`, sub: d.TeamName, value: `${dpts.get(d.DriverID) ?? 0} pts` });
    } else if (p.Kind === 'team') {
      const t = (await get(`SELECT t.TeamID, t.TeamName, COALESCE(SUM(rr.PointsAwarded),0) pts FROM Team t LEFT JOIN Driver d ON d.TeamID = t.TeamID
          LEFT JOIN Race_Result rr ON rr.DriverID = d.DriverID AND rr.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?) WHERE t.TeamID = ? GROUP BY t.TeamID`, season, p.RefID));
      if (t) out.push({ kind: 'team', id: t.TeamID, title: t.TeamName, sub: 'Constructor', value: `${t.pts} pts` });
    } else if (p.Kind === 'race') {
      const r = (await get('SELECT RaceID, RaceName, RaceDate FROM Race WHERE RaceID = ?', p.RefID));
      if (r) out.push({ kind: 'race', id: r.RaceID, title: r.RaceName, sub: r.RaceDate, value: r.RaceDate >= todayStr() ? `in ${daysBetween(todayStr(), r.RaceDate)} d` : 'done' });
    }
  }
  return out;
}

/* ---------- standings (ex5.sql queries 1 and 2, with a season filter + wins/podiums) ---------- */
async function driverStandings(season) {
  const rows = (await all(`
    SELECT d.DriverID, d.FirstName, d.LastName, d.Nationality, t.TeamID, t.TeamName,
           COALESCE(SUM(rr.PointsAwarded), 0) AS points,
           COALESCE(SUM(CASE WHEN rr.FinishingPosition = 1 AND rr.Status = 'Finished' THEN 1 ELSE 0 END), 0) AS wins,
           COALESCE(SUM(CASE WHEN rr.FinishingPosition BETWEEN 1 AND 3 AND rr.Status = 'Finished' THEN 1 ELSE 0 END), 0) AS podiums,
           COUNT(rr.ResultID) AS races
    FROM Driver d JOIN Team t ON t.TeamID = d.TeamID
    LEFT JOIN Race_Result rr ON rr.DriverID = d.DriverID
         AND (? = 'all' OR rr.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?))
    GROUP BY d.DriverID, t.TeamID, t.TeamName ORDER BY points DESC, wins DESC, podiums DESC, d.LastName`, season, season));
  return rows.map((r, i) => ({ ...r, pos: i + 1 }));
}
async function teamStandings(season) {
  const rows = (await all(`
    SELECT t.TeamID, t.TeamName, t.CountryOfOrigin,
           COALESCE(SUM(rr.PointsAwarded), 0) AS points,
           COALESCE(SUM(CASE WHEN rr.FinishingPosition = 1 AND rr.Status = 'Finished' THEN 1 ELSE 0 END), 0) AS wins,
           COALESCE(SUM(CASE WHEN rr.FinishingPosition BETWEEN 1 AND 3 AND rr.Status = 'Finished' THEN 1 ELSE 0 END), 0) AS podiums
    FROM Team t LEFT JOIN Driver d ON d.TeamID = t.TeamID
    LEFT JOIN Race_Result rr ON rr.DriverID = d.DriverID
         AND (? = 'all' OR rr.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?))
    GROUP BY t.TeamID ORDER BY points DESC, wins DESC, t.TeamName`, season, season));
  return rows.map((r, i) => ({ ...r, pos: i + 1 }));
}

/* ---------- manufacturing ---------- */
const DEV_SQL = `
  SELECT p.PartID, p.ComponentName, p.ComponentType, p.Mass, p.MaterialCost, p.LabourCost,
         (p.MaterialCost + p.LabourCost) AS TotalCost,
         t.TechniqueName, t.ManufacturingTime AS Expected, p.ActualManufacturingTime AS Actual,
         ROUND(p.ActualManufacturingTime - t.ManufacturingTime, 2) AS Deviation,
         ROUND((p.ActualManufacturingTime - t.ManufacturingTime) * 100.0 / t.ManufacturingTime, 1) AS DeviationPct,
         c.CarID, c.ChassisNumber, c.SeasonID, te.TeamID, te.TeamName
  FROM Car_Part p
  JOIN Manufacturing_Technique t ON t.ManufacturingTechniqueID = p.ManufacturingTechniqueID
  JOIN Car c ON c.CarID = p.CarID
  JOIN Team te ON te.TeamID = c.TeamID`;
const devLevel = (pct) => (pct === null ? 'none' : pct > 25 ? 'high' : pct > 10 ? 'over' : pct < -10 ? 'under' : 'ok');

/* ---------- route table ---------- */
const routes = [];
const route = (method, pattern, handler, open = false) => routes.push({ method, open, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler });

route('GET', '/api/me', async (ctx) => ({ user: ctx.user, authEnabled: REQUIRE_AUTH }), true);

/* Overview: everything the one-screen dashboard needs in a single request. */
route('GET', '/api/overview', async (ctx) => {
  const season = (await latestSeason());
  const today = todayStr();
  const next = (await get(`SELECT r.RaceID, r.RaceName, r.Round, r.RaceDate, r.NumberOfLaps, c.CircuitName, c.Country, c.Location
                    FROM Race r JOIN Circuit c USING(CircuitID) WHERE r.RaceDate >= ? ORDER BY r.RaceDate LIMIT 1`, today));
  const lastDone = (await get(`SELECT r.RaceID, r.RaceName, r.RaceDate FROM Race r WHERE r.RaceDate < ? ORDER BY r.RaceDate DESC LIMIT 1`, today));
  const progress = (await get(`SELECT COUNT(*) total, SUM(CASE WHEN RaceDate < ? THEN 1 ELSE 0 END) done FROM Race ra WHERE ${YEAR} = ?`, today, season));
  const devs = (await all(DEV_SQL)).map((r) => devLevel(r.DeviationPct));
  const worst = (await get(`${DEV_SQL} ORDER BY DeviationPct DESC LIMIT 1`));
  const cost = (await get('SELECT SUM(MaterialCost) m, SUM(LabourCost) l FROM Car_Part'));
  const topTech = (await get(`SELECT t.TechniqueName name, SUM(p.MaterialCost + p.LabourCost) total FROM Car_Part p
                       JOIN Manufacturing_Technique t USING(ManufacturingTechniqueID) GROUP BY t.ManufacturingTechniqueID ORDER BY total DESC LIMIT 1`));
  const drivers = (await driverStandings(season));
  const teams = (await teamStandings(season));
  return {
    season, today,
    counts: { drivers: (await get('SELECT COUNT(*) n FROM Driver')).n, teams: (await get('SELECT COUNT(*) n FROM Team')).n, parts: (await get('SELECT COUNT(*) n FROM Car_Part')).n },
    nextRace: next ? { ...next, daysUntil: daysBetween(today, next.RaceDate), upcomingCount: (await get('SELECT COUNT(*) n FROM Race WHERE RaceDate >= ?', today)).n } : null,
    lastRace: lastDone,
    progress: { done: progress.done || 0, total: progress.total || 0 },
    topDrivers: drivers.slice(0, 5), topTeams: teams.slice(0, 5),
    maxDriverPts: drivers[0]?.points || 1, maxTeamPts: teams[0]?.points || 1,
    manufacturing: {
      high: devs.filter((d) => d === 'high').length, over: devs.filter((d) => d === 'over').length,
      ok: devs.filter((d) => d === 'ok').length, under: devs.filter((d) => d === 'under').length, total: devs.length,
      worst: worst ? { ...worst, level: devLevel(worst.DeviationPct) } : null,
    },
    cost: { material: cost.m, labour: cost.l, total: cost.m + cost.l, topTechnique: topTech },
    pins: (await pinDetails(ctx.user.username, season)),
  };
});

route('GET', '/api/standings', async (ctx) => {
  const season = (await seasonParam(ctx.query));
  return { season, seasons: (await seasonList()), drivers: (await driverStandings(season)), teams: (await teamStandings(season)) };
});

/* Drivers */
route('GET', '/api/drivers', async (ctx) => {
  const season = (await latestSeason());
  const pins = (await pinnedSet(ctx.user.username, 'driver'));
  return { season, drivers: (await driverStandings(season)).map((d) => ({ ...d, pinned: pins.has(d.DriverID) })) };
});
route('GET', '/api/drivers/:id', async (ctx) => {
  const id = Number(ctx.params.id);
  const d = (await get(`SELECT d.*, t.TeamName FROM Driver d JOIN Team t USING(TeamID) WHERE d.DriverID = ?`, id));
  if (!d) throw new HttpError(404, 'Driver not found');
  const career = (await get(`SELECT COUNT(*) races, COALESCE(SUM(PointsAwarded),0) points,
        COALESCE(SUM(CASE WHEN FinishingPosition = 1 AND Status='Finished' THEN 1 ELSE 0 END),0) wins,
        COALESCE(SUM(CASE WHEN FinishingPosition BETWEEN 1 AND 3 AND Status='Finished' THEN 1 ELSE 0 END),0) podiums
        FROM Race_Result WHERE DriverID = ?`, id));
  const bySeason = (await all(`SELECT ${YEAR} season, SUM(rr.PointsAwarded) points,
        SUM(CASE WHEN rr.FinishingPosition = 1 AND rr.Status='Finished' THEN 1 ELSE 0 END) wins
        FROM Race_Result rr JOIN Race ra USING(RaceID) WHERE rr.DriverID = ? GROUP BY season ORDER BY season`, id));
  const pit = (await get('SELECT AVG(PitStopDuration) avg, COUNT(*) n FROM Pit_Stop WHERE DriverID = ?', id));
  const pen = (await get('SELECT COUNT(*) n FROM Penalty WHERE DriverID = ?', id)).n;
  const inc = (await get('SELECT COUNT(*) n FROM Incident WHERE DriverID = ?', id)).n;
  const recent = (await all(`SELECT ra.RaceName, ra.RaceDate, rr.FinishingPosition, rr.StartingGrid, rr.PointsAwarded, rr.Status
        FROM Race_Result rr JOIN Race ra USING(RaceID) WHERE rr.DriverID = ? ORDER BY ra.RaceDate DESC LIMIT 5`, id));
  const maxPts = Math.max(1, ...bySeason.map((s) => s.points));
  return { driver: d, career, bySeason: bySeason.map((s) => ({ ...s, pct: Math.round((s.points / maxPts) * 100) })),
           pit: { avg: round(pit.avg, 2), n: pit.n }, penalties: pen, incidents: inc, recent,
           pinned: (await pinnedSet(ctx.user.username, 'driver')).has(id) };
});

/* Teams */
route('GET', '/api/teams', async (ctx) => {
  const season = (await latestSeason());
  const pins = (await pinnedSet(ctx.user.username, 'team'));
  const drivers = (await all('SELECT TeamID, FirstName, LastName FROM Driver ORDER BY LastName'));
  const engines = new Map((await all('SELECT TeamID, EngineSupplier FROM Team')).map((r) => [r.TeamID, r.EngineSupplier]));
  return { season, teams: (await teamStandings(season)).map((t) => ({
    ...t, pinned: pins.has(t.TeamID), EngineSupplier: engines.get(t.TeamID),
    drivers: drivers.filter((d) => d.TeamID === t.TeamID).map((d) => `${d.FirstName} ${d.LastName}`),
  })) };
});
route('GET', '/api/teams/:id', async (ctx) => {
  const id = Number(ctx.params.id);
  const t = (await get('SELECT * FROM Team WHERE TeamID = ?', id));
  if (!t) throw new HttpError(404, 'Team not found');
  const bySeason = (await all(`SELECT ${YEAR} season, SUM(rr.PointsAwarded) points FROM Race_Result rr JOIN Race ra USING(RaceID)
        JOIN Driver d USING(DriverID) WHERE d.TeamID = ? GROUP BY season ORDER BY season`, id));
  const maxPts = Math.max(1, ...bySeason.map((s) => s.points));
  const parts = (await get(`SELECT COUNT(*) n, COALESCE(SUM(p.MaterialCost + p.LabourCost),0) total FROM Car_Part p JOIN Car c USING(CarID) WHERE c.TeamID = ?`, id));
  return { team: t, drivers: (await all('SELECT DriverID, FirstName, LastName, Nationality FROM Driver WHERE TeamID = ? ORDER BY LastName', id)),
           bySeason: bySeason.map((s) => ({ ...s, pct: Math.round((s.points / maxPts) * 100) })), parts,
           cars: (await get('SELECT COUNT(*) n FROM Car WHERE TeamID = ?', id)).n, pinned: (await pinnedSet(ctx.user.username, 'team')).has(id) };
});

/* Races: upcoming (pinned on top in the UI) and past are separate lists. */
route('GET', '/api/races', async (ctx) => {
  const today = todayStr();
  const pins = (await pinnedSet(ctx.user.username, 'race'));
  const season = ctx.query.get('season') || (await latestSeason());
  const base = `SELECT r.RaceID, r.RaceName, r.Round, r.RaceDate, r.NumberOfLaps, r.RaceDistance, c.CircuitName, c.Country, c.Location
                FROM Race r JOIN Circuit c USING(CircuitID)`;
  const upcoming = (await all(`${base} WHERE r.RaceDate >= ? ORDER BY r.RaceDate`, today))
    .map((r) => ({ ...r, daysUntil: daysBetween(today, r.RaceDate), pinned: pins.has(r.RaceID) }));
  const pastRows = await all(`${base} WHERE r.RaceDate < ? AND (? = 'all' OR YEAR(r.RaceDate) = ?) ORDER BY r.RaceDate DESC`, today, season, season);
  const past = await Promise.all(pastRows.map(async (r) => {
      const w = (await get(`SELECT d.FirstName, d.LastName, t.TeamName FROM Race_Result rr JOIN Driver d USING(DriverID) JOIN Team t USING(TeamID)
                     WHERE rr.RaceID = ? AND rr.FinishingPosition = 1 AND rr.Status = 'Finished'`, r.RaceID));
      return { ...r, winner: w ? `${w.FirstName} ${w.LastName}` : null, winnerTeam: w?.TeamName || null, pinned: pins.has(r.RaceID) };
    }));
  const seasons = (await all("SELECT DISTINCT CAST(YEAR(RaceDate) AS CHAR) y FROM Race WHERE RaceDate < ? ORDER BY y DESC", today)).map((r) => r.y);
  return { today, season, seasons, upcoming, past };
});
route('GET', '/api/races/:id', async (ctx) => {
  const id = Number(ctx.params.id);
  const race = (await get(`SELECT r.*, c.CircuitName, c.Country, c.Location, c.CircuitLength, c.NumberOfCorners FROM Race r JOIN Circuit c USING(CircuitID) WHERE r.RaceID = ?`, id));
  if (!race) throw new HttpError(404, 'Race not found');
  const results = (await all(`SELECT rr.FinishingPosition, rr.StartingGrid, rr.PointsAwarded, rr.TotalRaceTime, rr.Status, d.DriverID, d.FirstName, d.LastName, t.TeamName
        FROM Race_Result rr JOIN Driver d USING(DriverID) JOIN Team t USING(TeamID) WHERE rr.RaceID = ?
        ORDER BY rr.FinishingPosition IS NULL, rr.FinishingPosition`, id));
  const today = todayStr();
  return { race, results, upcoming: race.RaceDate >= today, daysUntil: race.RaceDate >= today ? daysBetween(today, race.RaceDate) : null,
           incidents: (await get('SELECT COUNT(*) n FROM Incident WHERE RaceID = ?', id)).n, penalties: (await get('SELECT COUNT(*) n FROM Penalty WHERE RaceID = ?', id)).n,
           pit: round((await get('SELECT AVG(PitStopDuration) a FROM Pit_Stop WHERE RaceID = ?', id)).a, 2), pinned: (await pinnedSet(ctx.user.username, 'race')).has(id) };
});

/* Manufacturing */
route('GET', '/api/manufacturing/deviation', async (ctx) => {
  const team = ctx.query.get('team');
  const rows = (await all(`${DEV_SQL} ${team ? 'WHERE te.TeamID = ?' : ''} ORDER BY DeviationPct DESC`, ...(team ? [Number(team)] : [])))
    .map((r) => ({ ...r, level: devLevel(r.DeviationPct) }));
  const count = (l) => rows.filter((r) => r.level === l).length;
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.DeviationPct)));
  return {
    summary: { total: rows.length, high: count('high'), over: count('over'), ok: count('ok'), under: count('under'),
               extraHours: round(rows.reduce((a, r) => a + Math.max(0, r.Deviation), 0), 1) },
    maxAbs, rows,
  };
});
route('GET', '/api/manufacturing/cost', async (ctx) => {
  const season = ctx.query.get('season') || 'all';
  const f = `JOIN Car c ON c.CarID = p.CarID WHERE (? = 'all' OR c.SeasonID = CAST(? AS SIGNED))`;
  const group = async (label, join, key) => (await all(`SELECT ${key} AS name, COUNT(*) parts, SUM(p.MaterialCost) material, SUM(p.LabourCost) labour, SUM(p.MaterialCost + p.LabourCost) total
        FROM Car_Part p ${join} ${f} GROUP BY ${key} ORDER BY total DESC`, season, season));
  const byTechnique = await group('t', 'JOIN Manufacturing_Technique t ON t.ManufacturingTechniqueID = p.ManufacturingTechniqueID', 't.TechniqueName'); // = ex5 query 6 / ManufacturingCostAnalysis view
  const byType = await group('c', '', 'p.ComponentType');
  const byTeam = (await all(`SELECT te.TeamName name, COUNT(*) parts, SUM(p.MaterialCost) material, SUM(p.LabourCost) labour, SUM(p.MaterialCost + p.LabourCost) total
        FROM Car_Part p JOIN Car c ON c.CarID = p.CarID JOIN Team te ON te.TeamID = c.TeamID WHERE (? = 'all' OR c.SeasonID = CAST(? AS SIGNED)) GROUP BY te.TeamID ORDER BY total DESC`, season, season));
  const byName = await group('n', '', 'p.ComponentName');
  const topParts = (await all(`${DEV_SQL} WHERE (? = 'all' OR c.SeasonID = CAST(? AS SIGNED)) ORDER BY TotalCost DESC LIMIT 12`, season, season));
  const totals = (await get(`SELECT SUM(p.MaterialCost) material, SUM(p.LabourCost) labour, COUNT(*) parts FROM Car_Part p ${f}`, season, season));
  const withPct = (list, max) => list.map((r) => ({ ...r, pct: Math.round((r.total / max) * 100), matPct: Math.round((r.material / r.total) * 100) }));
  const mx = (l) => Math.max(1, ...l.map((r) => r.total));
  return {
    season, seasons: (await all('SELECT DISTINCT SeasonID s FROM Car ORDER BY s DESC')).map((r) => String(r.s)),
    totals: { ...totals, total: totals.material + totals.labour, avg: totals.parts ? (totals.material + totals.labour) / totals.parts : 0 },
    byTechnique: withPct(byTechnique, mx(byTechnique)), byType: withPct(byType, mx(byType)), byTeam: withPct(byTeam, mx(byTeam)), byName: withPct(byName, mx(byName)),
    topParts: topParts.map((r) => ({ ...r, matPct: Math.round((r.MaterialCost / r.TotalCost) * 100) })),
  };
});

/* Team comparison */
route('GET', '/api/compare', async (ctx) => {
  const ids = String(ctx.query.get('teams') || '').split(',').map(Number).filter(Boolean);
  const season = (await seasonParam(ctx.query));
  const rows = (await Promise.all(ids.map(async (id) => {
    const t = (await get('SELECT TeamID, TeamName FROM Team WHERE TeamID = ?', id));
    if (!t) return null;
    const r = (await get(`SELECT COALESCE(SUM(rr.PointsAwarded),0) points,
        COALESCE(SUM(CASE WHEN rr.FinishingPosition = 1 AND rr.Status='Finished' THEN 1 ELSE 0 END),0) wins,
        COALESCE(SUM(CASE WHEN rr.FinishingPosition BETWEEN 1 AND 3 AND rr.Status='Finished' THEN 1 ELSE 0 END),0) podiums,
        AVG(CASE WHEN rr.Status = 'Finished' THEN rr.FinishingPosition END) avgFinish, COUNT(rr.ResultID) starts
        FROM Driver d JOIN Race_Result rr ON rr.DriverID = d.DriverID
        WHERE d.TeamID = ? AND (? = 'all' OR rr.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?))`, id, season, season));
    const m = (await get(`SELECT COALESCE(SUM(p.MaterialCost + p.LabourCost),0) cost, AVG(p.ActualManufacturingTime) actual,
        AVG((p.ActualManufacturingTime - t.ManufacturingTime) * 100.0 / t.ManufacturingTime) dev
        FROM Car_Part p JOIN Car c ON c.CarID = p.CarID JOIN Manufacturing_Technique t ON t.ManufacturingTechniqueID = p.ManufacturingTechniqueID
        WHERE c.TeamID = ? AND (? = 'all' OR c.SeasonID = CAST(? AS SIGNED))`, id, season, season));
    const pit = (await get(`SELECT AVG(ps.PitStopDuration) a FROM Pit_Stop ps JOIN Driver d USING(DriverID) WHERE d.TeamID = ?
        AND (? = 'all' OR ps.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?))`, id, season, season)).a;
    const pen = (await get(`SELECT COUNT(*) n FROM Penalty pe JOIN Driver d USING(DriverID) WHERE d.TeamID = ?
        AND (? = 'all' OR pe.RaceID IN (SELECT RaceID FROM Race ra WHERE ${YEAR} = ?))`, id, season, season)).n;
    return { TeamID: id, name: t.TeamName, points: r.points, wins: r.wins, podiums: r.podiums, avgFinish: round(r.avgFinish, 2), starts: r.starts,
             partsCost: m.cost, avgActualHours: round(m.actual, 2), avgDeviationPct: round(m.dev, 1), avgPit: round(pit, 2), penalties: pen };
  }))).filter(Boolean);
  return { season, seasons: (await seasonList()), teams: rows };
});

/* Search (top bar) */
route('GET', '/api/search', async (ctx) => {
  const q = `%${String(ctx.query.get('q') || '').trim()}%`;
  if (q.length < 3) return { results: [] };
  const results = [
    ...(await all(`SELECT DriverID id, CONCAT(FirstName, ' ', LastName) title, 'Driver' sub FROM Driver WHERE CONCAT(FirstName, ' ', LastName) LIKE ? LIMIT 5`, q)).map((r) => ({ ...r, kind: 'driver' })),
    ...(await all(`SELECT TeamID id, TeamName title, 'Team' sub FROM Team WHERE TeamName LIKE ? LIMIT 4`, q)).map((r) => ({ ...r, kind: 'team' })),
    ...(await all(`SELECT RaceID id, RaceName title, RaceDate sub FROM Race WHERE RaceName LIKE ? ORDER BY RaceDate DESC LIMIT 4`, q)).map((r) => ({ ...r, kind: 'race' })),
  ];
  return { results };
});

/* Pins */
route('POST', '/api/pins', async (ctx) => {
  const { kind, id } = ctx.body || {};
  if (!PIN_KINDS[kind] || !Number.isInteger(Number(id))) throw new HttpError(400, 'Bad pin');
  await run('INSERT IGNORE INTO App_Pin (Username, Kind, RefID) VALUES (?,?,?)', ctx.user.username, kind, Number(id));
  return { ok: true };
});
route('DELETE', '/api/pins', async (ctx) => {
  const kind = ctx.query.get('kind'), id = Number(ctx.query.get('id'));
  await run('DELETE FROM App_Pin WHERE Username = ? AND Kind = ? AND RefID = ?', ctx.user.username, kind, id);
  return { ok: true };
});

/* Lookups for dropdowns in forms */
route('GET', '/api/lookups', async () => ({
  Team: (await all('SELECT TeamID id, TeamName label FROM Team ORDER BY TeamName')),
  Driver: (await all("SELECT DriverID id, CONCAT(FirstName, ' ', LastName) label FROM Driver ORDER BY LastName")),
  Race: (await all("SELECT RaceID id, CONCAT(YEAR(RaceDate), ' · ', RaceName) label FROM Race ORDER BY RaceDate DESC")),
  Circuit: (await all('SELECT CircuitID id, CircuitName label FROM Circuit ORDER BY CircuitName')),
  Car: (await all('SELECT CarID id, ChassisNumber label FROM Car ORDER BY ChassisNumber')),
  Manufacturing_Technique: (await all('SELECT ManufacturingTechniqueID id, TechniqueName label FROM Manufacturing_Technique ORDER BY TechniqueName')),
}));

/* Generic table access: the Database page and every add / edit / delete in the app. */
/* ---------- ex6.sql: the three data modifications, as one-click tools ----------
   These are the statements from sql/ex6.sql, unchanged (MySQL), each paired with a query that counts the rows it will touch. */
const MAINT = [
  { id: 1, title: 'Disqualify drivers with a Disqualification penalty', kind: 'UPDATE',
    about: 'Sets Status to Disqualified and removes the points for every result whose driver got a Disqualification penalty in that race.',
    affected: "SELECT COUNT(*) n FROM Race_Result rr WHERE rr.Status <> 'Disqualified' AND EXISTS (SELECT 1 FROM Penalty p WHERE p.RaceID = rr.RaceID AND p.DriverID = rr.DriverID AND p.PenaltyType = 'Disqualification')",
    sql: `UPDATE Race_Result rr
SET rr.Status = 'Disqualified',
    rr.PointsAwarded = 0
WHERE EXISTS (SELECT 1 FROM Penalty p
              WHERE p.RaceID = rr.RaceID
                AND p.DriverID = rr.DriverID
                AND p.PenaltyType = 'Disqualification')`,
    watch: 'Standings change: points are removed.' },
  { id: 2, title: '5-second penalty for collisions', kind: 'INSERT … SELECT',
    about: 'Adds a 5 s time penalty for every driver in a collision who has no penalty yet in that race.',
    affected: "SELECT COUNT(*) n FROM Incident i WHERE i.IncidentType = 'Collision' AND NOT EXISTS (SELECT 1 FROM Penalty p WHERE p.RaceID = i.RaceID AND p.DriverID = i.DriverID)",
    sql: `INSERT INTO Penalty
    (PenaltyID, RaceID, DriverID, PenaltyType, TimePenalty, PositionPenalty, LapsIssued, Reason)
SELECT (SELECT COALESCE(MAX(PenaltyID), 0) FROM Penalty)
           + ROW_NUMBER() OVER (ORDER BY i.IncidentID),
       i.RaceID, i.DriverID, 'Time Penalty', 5, 0, NULL,
       CONCAT('Involved in a ', LOWER(i.IncidentType))
FROM Incident i
WHERE i.IncidentType = 'Collision'
  AND NOT EXISTS (SELECT 1 FROM Penalty p
                  WHERE p.RaceID = i.RaceID AND p.DriverID = i.DriverID)`,
    watch: 'Penalty counts rise on the Drivers and Compare pages.' },
  { id: 3, title: 'Remove minor 2023 spins', kind: 'DELETE',
    about: 'Deletes spin incidents that lost no positions, from races held in 2023.',
    affected: "SELECT COUNT(*) n FROM Incident WHERE IncidentType = 'Spin' AND PositionLost = 0 AND RaceID IN (SELECT RaceID FROM Race WHERE RaceDate BETWEEN '2023-01-01' AND '2023-12-31')",
    sql: `DELETE FROM Incident
WHERE IncidentType = 'Spin'
  AND PositionLost = 0
  AND RaceID IN (SELECT RaceID FROM Race
                 WHERE RaceDate BETWEEN '2023-01-01' AND '2023-12-31')`,
    watch: 'Incident counts fall in driver details.' },
];
route('GET', '/api/maintenance', async () => ({
  tools: await Promise.all(MAINT.map(async (m) => {
    const ran = await get('SELECT RanAt, RowsChanged FROM App_Maintenance WHERE ID = ?', m.id);
    return { id: m.id, title: m.title, kind: m.kind, about: m.about, sql: m.sql, watch: m.watch, pending: (await get(m.affected)).n, ran: !!ran, ranAt: ran && ran.RanAt, rowsChanged: ran && ran.RowsChanged };
  })),
}));
route('POST', '/api/maintenance/reset', async () => {            // rebuild everything from the .sql files
  await require('./build').buildDatabase(() => {});
  metaCache.clear();
  return { ok: true };
});
route('POST', '/api/maintenance/:id/run', async (ctx) => {
  const m = MAINT.find((x) => x.id === Number(ctx.params.id));
  if (!m) throw new HttpError(404, 'Unknown tool');
  if (await get('SELECT 1 x FROM App_Maintenance WHERE ID = ?', m.id)) throw new HttpError(409, 'Already applied. Use "Restore original data" to start over.');
  const conn = await pool.getConnection();                      // one connection so BEGIN / COMMIT belong together
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(m.sql);
    await conn.query('INSERT INTO App_Maintenance (ID, RowsChanged) VALUES (?, ?)', [m.id, r.affectedRows]);
    await conn.commit();
    return { ok: true, changed: r.affectedRows };
  } catch (e) { await conn.rollback(); throw new HttpError(400, e.sqlMessage || e.message); }
  finally { conn.release(); }
});

/* Generic table access: the Database page and every add / edit / delete in the app. */
route('GET', '/api/db/tables', async () => {
  const out = [];
  for (const n of await tableNames()) out.push({ ...(await tableMeta(n)), rows: (await get(`SELECT COUNT(*) n FROM \`${n}\``)).n });
  return { tables: out };
});
route('GET', '/api/db/:table', async (ctx) => {
  const meta = await tableMeta(ctx.params.table);
  const limit = Math.min(Number(ctx.query.get('limit')) || 25, 200), offset = Number(ctx.query.get('offset')) || 0;
  const q = String(ctx.query.get('q') || '').trim();
  const where = q ? 'WHERE ' + meta.columns.map((c) => `CAST(\`${c.name}\` AS CHAR) LIKE ?`).join(' OR ') : '';
  const args = q ? meta.columns.map(() => `%${q}%`) : [];
  const order = meta.pk.length ? meta.pk.map((k) => `\`${k}\``).join(',') : '1';
  return { meta, total: (await get(`SELECT COUNT(*) n FROM \`${meta.name}\` ${where}`, ...args)).n,
           rows: await all(`SELECT * FROM \`${meta.name}\` ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, ...args) };
});
route('GET', '/api/db/:table/row', async (ctx) => {
  const meta = await tableMeta(ctx.params.table);
  const w = pkWhere(meta, ctx.query);
  const row = await get(`SELECT * FROM \`${meta.name}\` WHERE ${w.sql}`, ...w.vals);
  if (!row) throw new HttpError(404, 'Record not found');
  return { meta, row };
});
route('POST', '/api/db/:table', async (ctx) => {
  const meta = await tableMeta(ctx.params.table);
  const body = ctx.body?.values || {};
  // a blank, generated id (see "auto" in tableMeta) is filled with MAX(id)+1 unless the column is AUTO_INCREMENT
  const idCol = meta.columns.find((c) => c.auto && (body[c.name] === undefined || body[c.name] === ''));
  const cols = meta.columns.filter((c) => c !== idCol);
  const vals = cols.map((c) => coerce(c, body[c.name]));
  try {
    if (idCol) {
      const info = await run(`INSERT INTO \`${meta.name}\` (\`${idCol.name}\`, ${cols.map((c) => `\`${c.name}\``).join(',')})
        SELECT COALESCE(MAX(\`${idCol.name}\`), 0) + 1, ${cols.map(() => '?').join(',')} FROM \`${meta.name}\``, ...vals);
      return { ok: true, id: (await get(`SELECT MAX(\`${idCol.name}\`) m FROM \`${meta.name}\``)).m, rows: info.affectedRows };
    }
    const info = await run(`INSERT INTO \`${meta.name}\` (${cols.map((c) => `\`${c.name}\``).join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...vals);
    return { ok: true, id: info.insertId };
  } catch (e) { throw await friendlyDbError(e, meta.name); }
});
route('PUT', '/api/db/:table', async (ctx) => {
  const meta = await tableMeta(ctx.params.table);
  const w = pkWhere(meta, ctx.query);
  const body = ctx.body?.values || {};
  const cols = meta.columns.filter((c) => !c.pk && body[c.name] !== undefined);
  if (!cols.length) throw new HttpError(400, 'Nothing to update');
  const vals = cols.map((c) => coerce(c, body[c.name]));
  try {
    const info = await run(`UPDATE \`${meta.name}\` SET ${cols.map((c) => `\`${c.name}\` = ?`).join(', ')} WHERE ${w.sql}`, ...vals, ...w.vals);
    if (!info.affectedRows) throw new HttpError(404, 'Record not found');
    return { ok: true };
  } catch (e) { throw e instanceof HttpError ? e : await friendlyDbError(e, meta.name); }
});
route('DELETE', '/api/db/:table', async (ctx) => {
  const meta = await tableMeta(ctx.params.table);
  const w = pkWhere(meta, ctx.query);
  const row = await get(`SELECT * FROM \`${meta.name}\` WHERE ${w.sql}`, ...w.vals);
  if (!row) throw new HttpError(404, 'Record not found');
  try {
    await run(`DELETE FROM \`${meta.name}\` WHERE ${w.sql}`, ...w.vals);
    if (PIN_KINDS[meta.name.toLowerCase()]) await run('DELETE FROM App_Pin WHERE Kind = ? AND RefID = ?', meta.name.toLowerCase(), row[meta.pk[0]]);
    return { ok: true };
  } catch (e) { throw await friendlyDbError(e, meta.name, row); }
});

/* ---------- http plumbing ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new HttpError(413, 'Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
  });
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}
function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => (err ? send(res, 404, 'Not found') : send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' })));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, decodeURIComponent(url.pathname));
  try {
    // fixed paths (e.g. /api/db/tables) are registered before :table so they win
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'Unknown endpoint');
    const ctx = { req, params: r.re.exec(url.pathname).groups || {}, query: url.searchParams, user: getUser(req), body: null, setCookie: null };
    if (REQUIRE_AUTH && !r.open && !ctx.user) throw new HttpError(401, 'Please sign in');
    if (['POST', 'PUT', 'DELETE'].includes(req.method)) ctx.body = await readBody(req);
    const out = await r.handler(ctx);
    send(res, 200, JSON.stringify(out), { 'Content-Type': 'application/json', ...(ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {}) });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    const dbDown = ['ECONNREFUSED', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(e.code);
    send(res, dbDown ? 503 : status, JSON.stringify({ error: dbDown ? `Cannot use the MySQL database (${e.code}). Check db-config.js and that MySQL is running.` : status === 500 ? `Server error${e.sqlMessage ? ': ' + e.sqlMessage : ''}` : e.message }), { 'Content-Type': 'application/json' });
  }
}).listen(PORT, HOST, () => console.log(`F1 Racing Admin  ->  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
