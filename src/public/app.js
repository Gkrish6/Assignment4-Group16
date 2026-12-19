/* F1 Racing Admin - front-end logic.
   The page layout lives in index.html. This file only (1) fetches data from the API,
   (2) pours it into the HTML templates with bind(), and (3) reacts to clicks.
   Sections: 1 config/state · 2 helpers · 3 binding engine · 4 views · 5 drawers · 6 forms · 7 events/boot */
(() => {
'use strict';

/* ============================================================
   1. CONFIG + STATE
   ============================================================ */
// When you add your own login: the browser goes to LOGIN_URL whenever the API answers 401
// (or /api/me says auth is required and nobody is signed in). LOGOUT_URL is used by the sign-out button.
const CONFIG = { loginUrl: '/login.html', logoutUrl: '/logout', pageSize: 25, deviationPage: 30 };

const S = {
  view: 'overview',
  lookups: {},
  data: {},                    // last response per view
  drawer: null,                // {kind, id}
  dbMeta: null, dbRows: null,
  f: {                         // current filter values, bound to [data-filter="group.key"]
    drivers: { q: '', team: '', sort: 'standing' },
    teams: { q: '' },
    races: { season: '', q: '' },
    standings: { season: '', tab: 'drivers' },
    compare: { season: '', teams: null },
    mfg: { tab: 'time', level: '', team: '', q: '', shown: CONFIG.deviationPage, season: 'all' },
    db: { table: 'Driver', q: '', offset: 0 },
  },
};

/* ============================================================
   2. HELPERS
   ============================================================ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const get = (o, p) => String(p).split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const initials = (s, two = false) => { const w = String(s).trim().split(/\s+/); return (two || w.length < 2 ? String(s).replace(/[^A-Za-z]/g, '').slice(0, 2) : w[0][0] + w[w.length - 1][0]).toUpperCase(); };
const pad = (d) => ({ day: Number(String(d).slice(8, 10)), month: MONTHS[Number(String(d).slice(5, 7)) - 1] });
const ageOf = (dob) => (dob ? Math.floor((Date.now() - Date.parse(dob)) / 31557600000) : null);
const pk = (key, id) => `${key}=${encodeURIComponent(id)}`;

const FMT = {
  int: (v) => Number(v).toLocaleString('en-US'),
  money: (v) => { v = Number(v); return v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`; },
  date: (v) => new Date(v + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
  dec1: (v) => Number(v).toFixed(1),
  dec2: (v) => Number(v).toFixed(2),
  signed1: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}`,
  pct: (v) => `${v}%`,
};
const fmt = (v, kind) => (kind && FMT[kind] ? FMT[kind](v) : String(v));

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (isError ? ' error' : ''); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 5000 : 2400);
}

async function api(method, url, body) {
  let res;
  try { res = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); }
  catch { showOffline(); throw new Error('Cannot reach the server'); }
  if (res.status === 401) { redirectToLogin(); throw new Error('Please sign in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
function showOffline() {
  $('#offline-msg').textContent = location.protocol === 'file:'
    ? 'You opened index.html straight from the folder. The data comes from the database server, so:\n1) In the project folder run:  node setup-db.js   (first time only)\n2) Then run:  node server.js\n3) Open  http://localhost:3000  in your browser.'
    : 'The page loaded but the server is not answering. Check that the terminal running  node server.js  is still open and has no error (and that MySQL is running), then reload this page.';
  $('#offline').hidden = false;
}
function redirectToLogin() { location.href = `${CONFIG.loginUrl}?next=${encodeURIComponent(location.pathname + location.hash)}`; }

/* ============================================================
   3. BINDING ENGINE  (see the legend at the top of index.html)
   ============================================================ */
// an element belongs to `root` unless it sits inside a nested [data-list] container
const owns = (root, el) => { const l = el.parentElement && el.parentElement.closest('[data-list]'); return !l || !root.contains(l) || l === root; };

function bind(root, data) {
  const all = [root, ...root.querySelectorAll('*')].filter((el) => owns(root, el));
  for (const el of all) {
    const a = el.dataset;
    if (a.f !== undefined) { const v = get(data, a.f); el.textContent = v == null || v === '' ? '—' : fmt(v, a.fmt); }
    if (a.bar !== undefined) el.style.setProperty('--v', Math.max(0, Math.min(100, Number(get(data, a.bar)) || 0)) + '%');
    if (a.showIf !== undefined) el.hidden = !get(data, a.showIf);
    if (a.hideIf !== undefined) el.hidden = !!get(data, a.hideIf);
    for (const attr of [...el.attributes]) {
      if (attr.name.startsWith('data-attr-')) {                     // data-attr-X="path"  ->  X=value
        const v = get(data, attr.value), target = attr.name.slice(10);
        if (v == null) el.removeAttribute(target); else el.setAttribute(target, String(v));
      } else if (/^data-[a-z]+-if$/.test(attr.name) && !['data-show-if', 'data-hide-if'].includes(attr.name)) {   // data-X-if="path" -> data-X when truthy
        const v = get(data, attr.value), target = attr.name.slice(0, -3);
        if (v) el.setAttribute(target, String(v)); else el.removeAttribute(target);
      }
    }
    if (a.list !== undefined) fillList(el, get(data, a.list) || []);
  }
}
function fillList(container, items) {
  const tpl = container.querySelector(':scope > template');
  [...container.children].forEach((c) => { if (c !== tpl) c.remove(); });
  const frag = document.createDocumentFragment();
  for (const item of items) { const node = tpl.content.firstElementChild.cloneNode(true); bind(node, item); frag.append(node); }
  container.append(frag);
}
function setOptions(sel, pairs, value) {
  sel.innerHTML = '';
  for (const [v, l] of pairs) { const o = document.createElement('option'); o.value = v; o.textContent = l; sel.append(o); }
  sel.value = value ?? '';
}
function syncFilters(view) {                                         // push S.f values into the filter controls
  $$('[data-filter]', view).forEach((el) => { const [g, k] = el.dataset.filter.split('.'); if (document.activeElement !== el) el.value = S.f[g][k] ?? ''; });
}
const teamOptions = (all = 'All teams') => [['', all], ...(S.lookups.Team || []).map((t) => [String(t.id), t.label])];
const seasonOptions = (seasons, allLabel) => [...(allLabel ? [['all', allLabel]] : []), ...seasons.map((s) => [s, s])];
const setTitle = (sub) => { $('#page-sub').textContent = sub || ''; };

/* ============================================================
   4. VIEWS
   ============================================================ */
/* ---------- Overview ---------- */
const WIDGET_KEY = 'f1.widgets';
function widgetPrefs() { try { return { pinned: [], hidden: [], ...JSON.parse(localStorage.getItem(WIDGET_KEY) || '{}') }; } catch { return { pinned: [], hidden: [] }; } }
function saveWidgetPrefs(p) { try { localStorage.setItem(WIDGET_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }

async function loadOverview() { S.data.overview = await api('GET', '/api/overview'); renderOverview(); }
function renderOverview() {
  const d = structuredClone(S.data.overview);
  const rank = (rows, max, nameFn) => rows.map((r, i) => ({ ...r, name: nameFn(r), pct: Math.round((r.points / max) * 100), first: i === 0 }));
  d.topDrivers = rank(d.topDrivers, d.maxDriverPts, (r) => `${r.FirstName} ${r.LastName}`);
  d.topTeams = rank(d.topTeams, d.maxTeamPts, (r) => r.TeamName);
  const m = d.manufacturing, t = m.total || 1;
  Object.assign(m, { late: m.high + m.over, pUnder: (m.under / t) * 100, pOk: (m.ok / t) * 100, pOver: (m.over / t) * 100, pHigh: (m.high / t) * 100 });
  if (m.worst) m.worst.DeviationPct = m.worst.DeviationPct.toFixed(1);
  d.cost.matPct = (d.cost.material / d.cost.total) * 100; d.cost.labPct = (d.cost.labour / d.cost.total) * 100;
  d.pins = d.pins.map((p) => ({ ...p, kindLabel: p.kind }));
  d.hasPins = d.pins.length > 0;
  bind($('#view-overview'), d);
  applyWidgets();
  setTitle(`${d.season} season · ${d.progress.done} of ${d.progress.total} races run`);
}
function applyWidgets() {
  const prefs = widgetPrefs(), grid = $('#widgets'), restore = $('#widget-restore');
  const widgets = $$('.widget[data-widget]', grid);
  widgets.forEach((w, i) => { if (w.dataset.order === undefined) w.dataset.order = i; });
  const rank = (w) => { const i = prefs.pinned.indexOf(w.dataset.widget); return i < 0 ? 999 : i; };
  widgets.sort((a, b) => rank(a) - rank(b) || a.dataset.order - b.dataset.order).forEach((w) => grid.insertBefore(w, restore));   // pinned widgets go first
  widgets.forEach((w) => { w.hidden = prefs.hidden.includes(w.dataset.widget); w.classList.toggle('pinned', prefs.pinned.includes(w.dataset.widget)); });
  restore.hidden = !prefs.hidden.length;
  const list = $('#restore-list'); list.innerHTML = '';
  prefs.hidden.forEach((id) => {
    const b = document.createElement('button'); b.dataset.act = 'widget-restore'; b.dataset.widget = id;
    b.textContent = '+ ' + ($(`.widget[data-widget="${id}"]`)?.dataset.title || id); list.append(b);
  });
}

/* ---------- Drivers ---------- */
async function loadDrivers() {
  S.data.drivers = await api('GET', '/api/drivers');
  setOptions($('[data-filter="drivers.team"]'), teamOptions(), S.f.drivers.team);
  renderDrivers();
}
function renderDrivers() {
  const f = S.f.drivers, q = f.q.trim().toLowerCase();
  let rows = S.data.drivers.drivers.map((d) => ({ ...d, name: `${d.FirstName} ${d.LastName}`, initials: initials(`${d.FirstName} ${d.LastName}`) }))
    .filter((d) => (!f.team || String(d.TeamID) === f.team) && (!q || `${d.name} ${d.TeamName} ${d.Nationality}`.toLowerCase().includes(q)));
  const by = { standing: (a, b) => a.pos - b.pos, name: (a, b) => a.LastName.localeCompare(b.LastName), team: (a, b) => a.TeamName.localeCompare(b.TeamName) || a.pos - b.pos }[f.sort];
  rows.sort((a, b) => (b.pinned - a.pinned) || by(a, b));                    // pinned drivers first
  bind($('#view-drivers'), { drivers: rows });
  $('#drivers-count').textContent = `${rows.length} driver${rows.length === 1 ? '' : 's'} · ${S.data.drivers.season} season`;
  $('#drivers-empty').hidden = rows.length > 0;
  syncFilters($('#view-drivers')); setTitle('');
}

/* ---------- Teams ---------- */
async function loadTeams() { S.data.teams = await api('GET', '/api/teams'); renderTeams(); }
function renderTeams() {
  const q = S.f.teams.q.trim().toLowerCase();
  const rows = S.data.teams.teams.map((t) => ({ ...t, initials: initials(t.TeamName, true), roster: t.drivers.join(' · ') || 'No drivers assigned' }))
    .filter((t) => !q || `${t.TeamName} ${t.CountryOfOrigin} ${t.EngineSupplier} ${t.roster}`.toLowerCase().includes(q))
    .sort((a, b) => (b.pinned - a.pinned) || a.pos - b.pos);
  bind($('#view-teams'), { teams: rows });
  $('#teams-count').textContent = `${rows.length} team${rows.length === 1 ? '' : 's'} · ${S.data.teams.season} season`;
  $('#teams-empty').hidden = rows.length > 0;
  syncFilters($('#view-teams')); setTitle('');
}

/* ---------- Races ---------- */
async function loadRaces() {
  const d = await api('GET', `/api/races?season=${encodeURIComponent(S.f.races.season || '')}`);
  if (!S.f.races.season) S.f.races.season = d.season;
  S.data.races = d;
  setOptions($('[data-filter="races.season"]'), seasonOptions(d.seasons, 'All seasons'), S.f.races.season);
  renderRaces();
}
let upExpanded = false;
function renderRaces() {
  const d = S.data.races, q = S.f.races.q.trim().toLowerCase();
  const decorate = (r) => ({ ...r, ...pad(r.RaceDate) });
  const nextId = d.upcoming[0]?.RaceID;
  const up = d.upcoming.map((r) => ({ ...decorate(r), isNext: r.RaceID === nextId }));
  const ordered = [...up].sort((a, b) => (b.pinned - a.pinned) || (a.RaceDate < b.RaceDate ? -1 : 1));   // pinned races rise to the top cards
  const past = d.past.filter((r) => !q || `${r.RaceName} ${r.CircuitName} ${r.winner || ''}`.toLowerCase().includes(q)).map(decorate);
  bind($('#view-races'), { today: d.today, upcomingCount: up.length, upcomingTop: ordered.slice(0, 4), upcomingMore: ordered.slice(4), past });
  $('#up-toggle').hidden = ordered.length <= 4;
  $('#up-more').hidden = !upExpanded || ordered.length <= 4;
  $('#up-toggle').textContent = upExpanded ? 'Show fewer' : `Show all ${ordered.length} upcoming`;
  $('#past-count').textContent = `${past.length} race${past.length === 1 ? '' : 's'}`;
  syncFilters($('#view-races')); setTitle(`${up.length} upcoming · ${d.past.length} in ${S.f.races.season === 'all' ? 'all seasons' : S.f.races.season}`);
}

/* ---------- Standings ---------- */
async function loadStandings() {
  const d = await api('GET', `/api/standings?season=${encodeURIComponent(S.f.standings.season || '')}`);
  if (!S.f.standings.season) S.f.standings.season = d.season;
  S.data.standings = d;
  setOptions($('[data-filter="standings.season"]'), seasonOptions(d.seasons, 'All seasons combined'), S.f.standings.season);
  renderStandings();
}
function renderStandings() {
  const d = S.data.standings, maxD = Math.max(1, d.drivers[0]?.points || 1), maxT = Math.max(1, d.teams[0]?.points || 1);
  bind($('#view-standings'), {
    drivers: d.drivers.map((r) => ({ ...r, name: `${r.FirstName} ${r.LastName}`, pct: (r.points / maxD) * 100, podium: r.pos <= 3 && r.points > 0 ? r.pos : 0 })),
    teams: d.teams.map((r) => ({ ...r, pct: (r.points / maxT) * 100, podium: r.pos <= 3 && r.points > 0 ? r.pos : 0 })),
  });
  const tab = S.f.standings.tab;
  $$('[data-act=standings-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $('#st-drivers').hidden = tab !== 'drivers'; $('#st-teams').hidden = tab !== 'teams';
  syncFilters($('#view-standings')); setTitle(S.f.standings.season === 'all' ? 'All seasons combined' : `${S.f.standings.season} season`);
}

/* ---------- Compare ---------- */
const METRICS = [
  { key: 'points', label: 'Championship points', better: 'high', text: FMT.int },
  { key: 'wins', label: 'Race wins', better: 'high', text: FMT.int },
  { key: 'podiums', label: 'Podiums', better: 'high', text: FMT.int },
  { key: 'avgFinish', label: 'Average finish', better: 'low', text: FMT.dec2 },
  { key: 'starts', label: 'Race starts', better: 'high', text: FMT.int },
  { key: 'partsCost', label: 'Parts spend', better: 'low', text: FMT.money },
  { key: 'avgDeviationPct', label: 'Build time vs standard', better: 'low', text: (v) => `${FMT.signed1(v)}%` },
  { key: 'avgPit', label: 'Average pit stop', better: 'low', text: (v) => `${FMT.dec2(v)} s` },
  { key: 'penalties', label: 'Penalties', better: 'low', text: FMT.int },
];
async function loadCompare() {
  if (!S.f.compare.teams) {                                                   // first visit: pre-select the top 3 constructors
    const st = await api('GET', '/api/standings');
    S.f.compare.teams = st.teams.slice(0, 3).map((t) => t.TeamID);
    S.f.compare.season = st.season;
  }
  const d = await api('GET', `/api/compare?teams=${S.f.compare.teams.join(',')}&season=${S.f.compare.season}`);
  S.data.compare = d;
  setOptions($('[data-filter="compare.season"]'), seasonOptions(d.seasons, 'All seasons combined'), S.f.compare.season);
  renderCompare();
}
function renderCompare() {
  const sel = S.f.compare.teams, teams = S.data.compare.teams;
  const metrics = METRICS.map((m) => {
    const vals = teams.map((t) => t[m.key]).filter((v) => v != null);
    const best = vals.length && new Set(vals).size > 1 ? (m.better === 'high' ? Math.max(...vals) : Math.min(...vals)) : null;
    const max = Math.max(1e-9, ...vals.map(Math.abs));
    return { label: m.label, hint: m.better === 'high' ? 'higher is better' : 'lower is better',
      rows: teams.map((t) => ({ name: t.name, text: t[m.key] == null ? '—' : m.text(t[m.key]), pct: t[m.key] == null ? 0 : (Math.abs(t[m.key]) / max) * 100, best: best !== null && t[m.key] === best })) };
  });
  bind($('#view-compare'), { teamChips: (S.lookups.Team || []).map((t) => ({ TeamID: t.id, TeamName: t.label, on: sel.includes(t.id) })), metrics: teams.length >= 2 ? metrics : [] });
  $('#compare-empty').hidden = teams.length >= 2;
  syncFilters($('#view-compare')); setTitle(S.f.compare.season === 'all' ? 'All seasons combined' : `${S.f.compare.season} season`);
}

/* ---------- Manufacturing ---------- */
async function loadMfg() {
  setOptions($('[data-filter="mfg.team"]'), teamOptions(), S.f.mfg.team);
  if (S.f.mfg.tab === 'time') { S.data.mfgTime = await api('GET', '/api/manufacturing/deviation'); renderMfg(); }
  else await loadMfgCost();
}
async function loadMfgCost() {
  const d = await api('GET', `/api/manufacturing/cost?season=${S.f.mfg.season}`);
  S.data.mfgCost = d;
  setOptions($('[data-filter="mfg.season"]'), seasonOptions(d.seasons, 'All seasons'), S.f.mfg.season);
  renderMfg();
}
function renderMfg() {
  const f = S.f.mfg, view = $('#view-manufacturing');
  $$('[data-act=mfg-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === f.tab)));
  $('#mfg-time').hidden = f.tab !== 'time'; $('#mfg-cost').hidden = f.tab !== 'cost';
  if (f.tab === 'time' && S.data.mfgTime) {
    const q = f.q.trim().toLowerCase(), src = S.data.mfgTime;
    const scoped = src.rows.filter((r) => (!f.team || String(r.TeamID) === f.team) && (!q || `${r.ComponentName} ${r.ComponentType} ${r.TeamName} ${r.TechniqueName} ${r.ChassisNumber}`.toLowerCase().includes(q)));
    const count = (l) => scoped.filter((r) => r.level === l).length;
    const summary = { high: count('high'), over: count('over'), ok: count('ok'), under: count('under'), extraHours: Math.round(scoped.reduce((a, r) => a + Math.max(0, r.Deviation), 0)) };
    const rows = scoped.filter((r) => !f.level || r.level === f.level);
    const shown = rows.slice(0, f.shown).map((r) => {
      const sign = r.Deviation > 0 ? '+' : '';
      return { ...r, pk: pk('PartID', r.PartID), dir: r.Deviation >= 0 ? 'over' : 'under', barPct: (Math.abs(r.DeviationPct) / src.maxAbs) * 100,
               devText: `${sign}${r.Deviation.toFixed(1)}h (${sign}${r.DeviationPct.toFixed(0)}%)` };
    });
    bind($('#mfg-time'), { summary, rows: shown });
    $$('[data-act=mfg-level]', $('#mfg-time')).forEach((b) => b.classList.toggle('active', b.classList.contains('tile') && b.dataset.level === f.level && !!f.level));
    $('#mfg-clear').hidden = !f.level;
    $('#mfg-more').hidden = rows.length <= f.shown;
    $('#mfg-more').textContent = `Show more (${rows.length - f.shown} left)`;
    $('#mfg-count').textContent = `${rows.length} of ${src.rows.length} parts`;
    setTitle('Highlights parts that took longer than their technique’s standard time');
  } else if (f.tab === 'cost' && S.data.mfgCost) {
    const d = structuredClone(S.data.mfgCost), maxTop = Math.max(1, ...d.topParts.map((p) => p.TotalCost));
    d.totals.matShare = `${Math.round((d.totals.material / d.totals.total) * 100)}% of spend`;
    d.totals.labShare = `${Math.round((d.totals.labour / d.totals.total) * 100)}% of spend`;
    d.byType.concat(d.byTechnique, d.byTeam).forEach((r) => { r.parts = `${r.parts}×`; });
    d.topParts = d.topParts.map((p) => ({ ...p, pct: (p.TotalCost / maxTop) * 100 }));
    bind($('#mfg-cost'), d);
    setTitle('Where the parts money goes: materials + labour');
  }
  syncFilters(view);
}

/* ---------- Database ---------- */
const labelOf = (t) => t.replace(/_/g, ' ');
const isNum = (c) => /INT|DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE/.test(c.type);
async function loadDb() {
  if (!S.dbMeta) S.dbMeta = (await api('GET', '/api/db/tables')).tables;
  bind($('#view-database'), { tables: S.dbMeta.map((t) => ({ name: t.name, label: labelOf(t.name), rows: t.rows })) });
  $$('[data-act=db-table]').forEach((b) => b.classList.toggle('active', b.dataset.name === S.f.db.table));
  await loadDbRows();
  setTitle('Every table from your schema: add, edit and remove records');
}
async function loadDbRows() {
  const f = S.f.db;
  S.dbRows = await api('GET', `/api/db/${f.table}?limit=${CONFIG.pageSize}&offset=${f.offset}&q=${encodeURIComponent(f.q)}`);
  const { meta, rows, total } = S.dbRows;
  $('#db-title').textContent = labelOf(meta.name);
  const head = $('#db-head'), body = $('#db-body'); head.innerHTML = ''; body.innerHTML = '';
  const cell = (tag) => $(`#tpl-${tag}`).content.firstElementChild.cloneNode(true);
  meta.columns.forEach((c) => { const th = cell('th'); th.textContent = c.name; th.title = `${c.type}${c.pk ? ' · primary key' : ''}${c.fk ? ` · → ${c.fk.table}` : ''}`; if (c.pk) th.className = 'pk'; head.append(th); });
  head.append(cell('th'));
  rows.forEach((row) => {
    const tr = document.createElement('tr');
    meta.columns.forEach((c) => { const td = cell('td'), v = row[c.name]; td.textContent = v == null ? '—' : v; td.title = v == null ? '' : String(v); if (v == null) td.classList.add('muted'); if (isNum(c)) td.classList.add('num'); tr.append(td); });
    const key = meta.pk.map((k) => pk(k, row[k])).join('&');
    const act = $('#tpl-row-actions').content.firstElementChild.cloneNode(true);
    $$('button', act).forEach((b) => { b.dataset.pk = key; b.dataset.name = `${labelOf(meta.name)} #${meta.pk.map((k) => row[k]).join('/')}`; });
    tr.append(act); body.append(tr);
  });
  if (!rows.length) body.innerHTML = `<tr><td colspan="${meta.columns.length + 1}" class="muted" style="text-align:center;padding:28px">No records found.</td></tr>`;
  $('#db-range').textContent = total ? `${f.offset + 1}–${Math.min(f.offset + CONFIG.pageSize, total)} of ${total.toLocaleString('en-US')}` : '0 records';
  $('[data-act=db-prev]').disabled = f.offset === 0; $('[data-act=db-next]').disabled = f.offset + CONFIG.pageSize >= total;
  syncFilters($('#view-database'));
}

/* ---------- Data tools (ex6.sql) ---------- */
async function loadMaint() { S.data.maint = await api('GET', '/api/maintenance'); bind($('#view-maintenance'), S.data.maint); setTitle('Modifications from ex6.sql'); }

const VIEWS = {
  overview: { title: 'Overview', load: loadOverview, render: renderOverview },
  drivers: { title: 'Drivers', load: loadDrivers, render: renderDrivers },
  teams: { title: 'Teams', load: loadTeams, render: renderTeams },
  races: { title: 'Races', load: loadRaces, render: renderRaces },
  standings: { title: 'Standings', load: loadStandings, render: renderStandings },
  compare: { title: 'Compare teams', load: loadCompare, render: renderCompare },
  manufacturing: { title: 'Manufacturing', load: loadMfg, render: renderMfg },
  database: { title: 'Database', load: loadDb, render: loadDbRows },
  maintenance: { title: 'Data tools', load: loadMaint, render: loadMaint },
};
function route() {
  const name = location.hash.replace(/^#\/?/, '') || 'overview';
  S.view = VIEWS[name] ? name : 'overview';
  document.body.classList.remove('nav-open'); closeDrawer(); window.scrollTo(0, 0);
  $$('.view').forEach((s) => { s.hidden = s.id !== `view-${S.view}`; });
  $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === S.view));
  $('#page-title').textContent = VIEWS[S.view].title; setTitle('');
  VIEWS[S.view].load().catch((e) => toast(e.message, true));
}
const refresh = () => VIEWS[S.view].load();

/* ============================================================
   5. DRAWERS (details on demand)
   ============================================================ */
function showDrawer(kind, id) {
  S.drawer = { kind, id };
  $$('.drawer').forEach((d) => { d.hidden = d.id !== `drawer-${kind}`; });
  $('#scrim').hidden = false;
}
function closeDrawer() { S.drawer = null; $$('.drawer').forEach((d) => { d.hidden = true; }); $('#scrim').hidden = true; }

const DRAWERS = {
  async driver(id) {
    const d = await api('GET', `/api/drivers/${id}`), dr = d.driver;
    Object.assign(dr, { name: `${dr.FirstName} ${dr.LastName}`, initials: initials(`${dr.FirstName} ${dr.LastName}`), age: ageOf(dr.DateOfBirth), pk: pk('DriverID', id) });
    bind($('#drawer-driver'), d);
  },
  async team(id) {
    const d = await api('GET', `/api/teams/${id}`), t = d.team;
    Object.assign(t, { initials: initials(t.TeamName, true), pk: pk('TeamID', id) });
    d.drivers = d.drivers.map((x) => ({ ...x, name: `${x.FirstName} ${x.LastName}` }));
    bind($('#drawer-team'), d);
  },
  async race(id) {
    const d = await api('GET', `/api/races/${id}`);
    Object.assign(d.race, pad(d.race.RaceDate), { pk: pk('RaceID', id) });
    d.results = d.results.map((r) => ({ ...r, pos: r.FinishingPosition ?? '—', name: `${r.FirstName} ${r.LastName}`, time: r.Status === 'Finished' ? r.TotalRaceTime : r.Status }));
    bind($('#drawer-race'), d);
  },
};
async function openDrawer(kind, id) {
  try { await DRAWERS[kind](id); showDrawer(kind, id); $(`#drawer-${kind} .drawer-body`).scrollTop = 0; }
  catch (e) { toast(e.message, true); closeDrawer(); }
}
const refreshDrawer = () => (S.drawer ? openDrawer(S.drawer.kind, S.drawer.id) : null);

/* ============================================================
   6. FORMS: add / edit / delete (every table, via the generic API)
   ============================================================ */
async function refreshLookups() { S.lookups = await api('GET', '/api/lookups'); }
async function afterWrite() {
  S.dbMeta = null;
  await refreshLookups();
  await refresh();
  if (S.drawer) await refreshDrawer();
}

async function openForm(table, pkQuery) {
  if (!S.dbMeta) S.dbMeta = (await api('GET', '/api/db/tables')).tables;
  const meta = S.dbMeta.find((t) => t.name === table);
  const row = pkQuery ? (await api('GET', `/api/db/${table}/row?${pkQuery}`)).row : null;
  S.form = { table, pk: pkQuery };
  $('#form-eyebrow').textContent = pkQuery ? 'Edit record' : 'New record';
  $('#form-title').textContent = `${pkQuery ? 'Edit' : 'Add'} ${labelOf(table).toLowerCase()}`;
  const host = $('#form-fields'); host.innerHTML = '';
  const layout = $(`#form-${table}`);
  if (layout) host.append(layout.content.cloneNode(true)); else buildFields(host, meta, !!pkQuery);
  $$('select[data-lookup]', host).forEach((sel) => {
    const list = S.lookups[sel.dataset.lookup] || [];
    setOptions(sel, [['', 'Select…'], ...list.map((o) => [String(o.id), o.label])], '');
  });
  $$('[name]', host).forEach((el) => { if (row) el.value = row[el.name] ?? ''; });
  $('#form-error').hidden = true;
  $('#dlg-form').showModal();
  (host.querySelector('input:not(:disabled),select') || $('#form-save')).focus();
}
function buildFields(host, meta, editing) {                  // used for tables that have no hand-written layout in index.html
  for (const c of meta.columns) {
    if (c.auto && !editing) continue;       // id is generated by the database
    let node, input;
    if (c.fk) { node = $('#tpl-field-select').content.firstElementChild.cloneNode(true); input = $('select', node); input.dataset.lookup = c.fk.table; }
    else if (/\(\s*[2-9]\d\d\s*\)/.test(c.type) || /Description|Reason/.test(c.name)) { node = $('#tpl-field-text').content.firstElementChild.cloneNode(true); input = $('textarea', node); }
    else {
      node = $('#tpl-field-input').content.firstElementChild.cloneNode(true); input = $('input', node);
      input.type = isNum(c) ? 'number' : /DATE/.test(c.type) || /Date$/.test(c.name) ? 'date' : 'text'; if (isNum(c)) input.step = 'any';
    }
    input.name = c.name; input.required = c.notnull && !c.pk ? true : c.pk; if (c.pk && editing) { input.disabled = true; input.required = false; }
    $('[data-f=label]', node).textContent = c.name.replace(/([a-z])([A-Z])/g, '$1 $2');
    host.append(node);
  }
}

/* ============================================================
   7. EVENTS + BOOT
   ============================================================ */
const ACTIONS = {
  'toggle-nav': () => document.body.classList.toggle('nav-open'),
  logout: () => { location.href = CONFIG.logoutUrl; },

  /* overview widgets */
  'widget-pin': (el) => { const id = el.closest('.widget').dataset.widget, p = widgetPrefs(); p.pinned = p.pinned.includes(id) ? p.pinned.filter((x) => x !== id) : [...p.pinned, id]; saveWidgetPrefs(p); applyWidgets(); },
  'widget-remove': (el) => { const id = el.closest('.widget').dataset.widget, p = widgetPrefs(); p.hidden = [...new Set([...p.hidden, id])]; p.pinned = p.pinned.filter((x) => x !== id); saveWidgetPrefs(p); applyWidgets(); },
  'widget-restore': (el) => { const p = widgetPrefs(); p.hidden = p.hidden.filter((x) => x !== el.dataset.widget); saveWidgetPrefs(p); applyWidgets(); },

  /* pinning data (drivers, teams, races), stored in the database */
  async pin(el) {
    const { kind, id } = el.dataset, pressed = el.getAttribute('aria-pressed'), isPinned = pressed === null ? true : pressed === 'true';
    try {
      if (isPinned) await api('DELETE', `/api/pins?kind=${kind}&id=${id}`); else await api('POST', '/api/pins', { kind, id: Number(id) });
      await refresh(); if (S.drawer) await refreshDrawer();
      toast(isPinned ? 'Unpinned' : 'Pinned');
    } catch (e) { toast(e.message, true); }
  },

  /* drawers + search results */
  'open-driver': (el) => openDrawer('driver', el.dataset.id),
  'open-team': (el) => openDrawer('team', el.dataset.id),
  'open-race': (el) => openDrawer('race', el.dataset.id),
  'open-result': (el) => { closeSearch(); openDrawer(el.dataset.kind, el.dataset.id); },
  'close-drawer': closeDrawer,

  /* tabs, filters, paging */
  'toggle-upcoming': () => { upExpanded = !upExpanded; renderRaces(); },
  'standings-tab': (el) => { S.f.standings.tab = el.dataset.tab; renderStandings(); },
  'compare-toggle': (el) => {
    const id = Number(el.dataset.id), t = S.f.compare.teams;
    S.f.compare.teams = t.includes(id) ? t.filter((x) => x !== id) : [...t, id];
    loadCompare().catch((e) => toast(e.message, true));
  },
  'mfg-tab': (el) => { S.f.mfg.tab = el.dataset.tab; loadMfg().catch((e) => toast(e.message, true)); },
  'mfg-level': (el) => { S.f.mfg.level = S.f.mfg.level === el.dataset.level ? '' : el.dataset.level; S.f.mfg.shown = CONFIG.deviationPage; renderMfg(); },
  'mfg-more': () => { S.f.mfg.shown += CONFIG.deviationPage; renderMfg(); },
  'db-table': (el) => { Object.assign(S.f.db, { table: el.dataset.name, q: '', offset: 0 }); loadDb().catch((e) => toast(e.message, true)); },
  'db-prev': () => { S.f.db.offset = Math.max(0, S.f.db.offset - CONFIG.pageSize); loadDbRows(); },
  'db-next': () => { S.f.db.offset += CONFIG.pageSize; loadDbRows(); },

  /* add / edit / delete */
  add: (el) => openForm(el.dataset.table),
  edit: (el) => openForm(el.dataset.table, el.dataset.pk),
  'db-add': () => openForm(S.f.db.table),
  'db-edit': (el) => openForm(S.f.db.table, el.dataset.pk),
  delete: (el) => askDelete(el.dataset.table, el.dataset.pk, el.dataset.name),
  'db-delete': (el) => askDelete(S.f.db.table, el.dataset.pk, el.dataset.name),
  async 'maint-run'(el) {
    if (!confirm(`Run "${el.dataset.title}"? This changes data (you can restore the original afterwards).`)) return;
    try { const r = await api('POST', `/api/maintenance/${el.dataset.id}/run`); toast(`Done: ${r.changed} row${r.changed === 1 ? '' : 's'} changed`); S.dbMeta = null; await loadMaint(); }
    catch (e) { toast(e.message, true); }
  },
  async 'maint-reset'() {
    if (!confirm('Restore the database to its original state? All edits, pins and tool runs are lost.')) return;
    try { await api('POST', '/api/maintenance/reset'); S.dbMeta = null; await refreshLookups(); toast('Original data restored'); await loadMaint(); }
    catch (e) { toast(e.message, true); }
  },
  'close-form': () => $('#dlg-form').close(),
  'close-confirm': () => $('#dlg-confirm').close(),
  async 'confirm-yes'() {
    const { table, pk: key, name } = S.pendingDelete;
    try {
      await api('DELETE', `/api/db/${table}?${key}`);
      $('#dlg-confirm').close(); closeDrawer(); toast(`${name} removed`); await afterWrite();
    } catch (e) { const box = $('#confirm-error'); box.textContent = e.message; box.hidden = false; }   // e.g. "still used by 2 drivers"
  },
};
function askDelete(table, key, name) {
  S.pendingDelete = { table, pk: key, name };
  $('#confirm-name').textContent = name; $('#confirm-error').hidden = true; $('#dlg-confirm').showModal();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && ACTIONS[el.dataset.act]) { ACTIONS[el.dataset.act](el, e); }
  if (!e.target.closest('.search')) closeSearch();
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-act][tabindex]') && !e.target.matches('button,input,select,textarea')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape') { if (!$('#search-results').hidden) closeSearch(); else if (S.drawer && !document.querySelector('dialog[open]')) closeDrawer(); }
});

/* filters: any element with data-filter="group.key" */
const REFETCH = { 'races.season': loadRaces, 'standings.season': loadStandings, 'compare.season': loadCompare, 'mfg.season': loadMfgCost };
const RERENDER = { drivers: renderDrivers, teams: renderTeams, races: renderRaces, mfg: renderMfg };
const reloadDb = debounce(() => loadDbRows().catch((e) => toast(e.message, true)));
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-filter]');
  if (!el) return;
  const path = el.dataset.filter, [g, k] = path.split('.');
  S.f[g][k] = el.value;
  if (g === 'mfg') S.f.mfg.shown = CONFIG.deviationPage;
  if (path === 'db.q') { S.f.db.offset = 0; reloadDb(); }
  else if (REFETCH[path]) REFETCH[path]().catch((err) => toast(err.message, true));
  else RERENDER[g]?.();
});

/* form submit (add or edit) */
$('#record-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const values = {};
  $$('#form-fields [name]:not(:disabled)').forEach((el) => { values[el.name] = el.value; });
  const { table, pk: key } = S.form, err = $('#form-error');
  try {
    if (key) await api('PUT', `/api/db/${table}?${key}`, { values }); else await api('POST', `/api/db/${table}`, { values });
    $('#dlg-form').close(); toast(key ? 'Changes saved' : 'Record added'); await afterWrite();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
});

/* top-bar search */
const results = $('#search-results');
const closeSearch = () => { results.hidden = true; };
$('#global-search').addEventListener('input', debounce(async (e) => {
  const q = e.target.value.trim();
  if (q.length < 3) return closeSearch();
  try {
    const { results: items } = await api('GET', `/api/search?q=${encodeURIComponent(q)}`);
    fillList(results, items.map((r) => ({ ...r, sub: r.kind === 'race' ? `Race · ${r.sub}` : r.sub })));
    results.hidden = false;
    if (!items.length) results.innerHTML += '<li class="muted" style="padding:10px">No matches</li>';
  } catch { closeSearch(); }
}, 200));

/* boot */
(async function init() {
  try {
    const me = await api('GET', '/api/me');
    if (me.authEnabled && !me.user) return redirectToLogin();                // a login system exists but nobody is signed in
    if (me.user) { $('#user-name').textContent = me.user.displayName || me.user.username; $('#user-initials').textContent = initials(me.user.displayName || me.user.username, true); }
    $('#logout-btn').hidden = !me.authEnabled;
    await refreshLookups();
  } catch (e) { if (!$('#offline').hidden) return; toast(e.message, true); }
  window.addEventListener('hashchange', route);
  route();
})();
})();
