'use strict';
// Checks that the server can read what it needs from BioTime. Prints status codes and field NAMES only.
//   node tools/check-biotime.js            (checks the employee list)
//   node tools/check-biotime.js 5432       (also checks that employee's punch records)
const fs = require('fs'), path = require('path');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const lib = require('../lib');
const cfg = { biotimeUrl: (process.env.BIOTIME_URL || '').replace(/\/+$/, ''), biotimeToken: process.env.BIOTIME_TOKEN || '', scheme: process.env.BIOTIME_AUTH_SCHEME || 'Token', sn: process.env.BIOTIME_TERMINAL_SN || '' };
if (!cfg.biotimeUrl || !cfg.biotimeToken) { console.error('Fill BIOTIME_URL and BIOTIME_TOKEN in .env first.'); process.exit(1); }
const get = async (p) => { const r = await fetch(cfg.biotimeUrl + p, { headers: { Authorization: `${cfg.scheme} ${cfg.biotimeToken}`, Accept: 'application/json' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, json: j }; };

(async () => {
  let r = await get('/personnel/api/employees/?page=1&page_size=500');
  const list = r.json && (Array.isArray(r.json) ? r.json : r.json.data || r.json.results) || [];
  console.log(`Employees list      HTTP ${r.status}  ->  ${list.length} employee(s) on page 1` + (r.json && r.json.count !== undefined ? `, total ${r.json.count}` : ''));
  const code = process.argv[2];
  if (!code) return console.log('Tip: add an employee code to also test punch records:  node tools/check-biotime.js 5432');
  const day = lib.dateStr(), from = lib.dateStr(lib.addDays(new Date(), -30));
  r = await get(`/iclock/api/transactions/?emp_code=${encodeURIComponent(code)}&start_time=${encodeURIComponent(from + ' 00:00:00')}&end_time=${encodeURIComponent(day + ' 23:59:59')}&page_size=500`);
  const rows = r.json && (Array.isArray(r.json) ? r.json : r.json.data || r.json.results) || [];
  console.log(`Punch records       HTTP ${r.status}  ->  ${rows.length} record(s) for ${code} in the last 30 days`);
  if (rows[0]) {
    console.log('  fields:', Object.keys(rows[0]).join(', '));
    console.log('  punch_state values seen:', [...new Set(rows.map((x) => String(x.punch_state)))].join(', '));
  }
  if (r.status !== 200) console.log('  -> The server cannot read punches. Send this output to the developer.');
})().catch((e) => console.error('Failed:', e.message));
