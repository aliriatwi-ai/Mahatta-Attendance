'use strict';
// Usage (from the server folder):  node tools/probe-login.js 5432
// It asks for the password, tries BioTime login endpoints, and prints ONLY status codes
// and whether a token came back. It never prints the password or any token.
const fs = require('fs'), path = require('path'), readline = require('readline');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const base = (process.env.BIOTIME_URL || '').replace(/\/+$/, '');
const code = process.argv[2];
if (!base || !code) { console.error('Usage: node tools/probe-login.js <employee code>   (needs BIOTIME_URL in .env)'); process.exit(1); }

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(`Self-service password for ${code} (it will be visible as you type): `, async (pw) => {
  rl.close();
  const paths = ['/jwt-api-token-auth/', '/api-token-auth/', '/ess/api-token-auth/', '/personnel/api/ess/login/', '/app/api/login/'];
  const fields = [['username', 'password'], ['emp_code', 'password']];
  for (const p of paths) for (const [u, w] of fields) {
    try {
      const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [u]: code, [w]: pw }) });
      const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
      const gotToken = !!(j && (j.token || j.access || j.key));
      console.log(`${p.padEnd(30)} ${u}/${w}`.padEnd(52), `HTTP ${r.status}`, gotToken ? '  TOKEN RECEIVED  <-- works' : '', j && !gotToken ? `keys: ${Object.keys(j).join(',')}` : '');
    } catch (e) { console.log(`${p.padEnd(30)} ${u}/${w}`.padEnd(52), 'error:', e.message); }
  }
});
