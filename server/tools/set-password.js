'use strict';
// Usage (from the server folder):
//   node tools/set-password.js 5432              -> asks you to type a password
//   node tools/set-password.js 5432 --generate   -> makes a random password and prints it once
// Run it again for the same code to reset a forgotten password.
const fs = require('fs'), path = require('path'), readline = require('readline'), crypto = require('crypto');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const store = require('../store');

const code = process.argv[2];
const generate = process.argv.includes('--generate');
if (!code) { console.error('Usage: node tools/set-password.js <employee code> [--generate]'); process.exit(1); }

async function employeeExists() {
  const base = (process.env.BIOTIME_URL || '').replace(/\/+$/, '');
  if (!base || !process.env.BIOTIME_TOKEN) return null; // cannot check
  const r = await fetch(`${base}/personnel/api/employees/?emp_code=${encodeURIComponent(code)}&page_size=5`, {
    headers: { Authorization: `${process.env.BIOTIME_AUTH_SCHEME || 'Token'} ${process.env.BIOTIME_TOKEN}` },
  });
  if (!r.ok) return null;
  const j = await r.json(); const list = Array.isArray(j) ? j : j.data || j.results || [];
  return list.some((e) => String(e.emp_code) === String(code));
}

const randomPassword = require('../lib').randomPassword;

(async () => {
  const exists = await employeeExists().catch(() => null);
  if (exists === false) { console.error(`Employee ${code} was not found in BioTime. Create it there first.`); process.exit(1); }
  if (exists === null) console.warn('Could not check BioTime; continuing anyway.');

  let pw;
  if (generate) pw = randomPassword();
  else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    pw = await new Promise((r) => rl.question(`New app password for ${code} (min 8 characters, visible as you type): `, (a) => { rl.close(); r(a); }));
  }
  const problem = require('../lib').passwordProblem(pw, code);
  if (problem) { console.error(problem); process.exit(1); }
  store.set(code, pw);
  console.log(`Password saved for employee ${code}.` + (generate ? `\nGive the employee this password: ${pw}` : ''));
})();
