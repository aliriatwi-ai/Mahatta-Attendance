'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cred-')), 'credentials.json');
process.env.CREDENTIALS_FILE = tmp;
const store = require('../store');
store.set('5432', 'Refined@54321');
assert.ok(!fs.readFileSync(tmp, 'utf8').includes('Refined@54321'), 'password must not be stored in clear');

const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
  if (u.pathname === '/personnel/api/employees/') {
    const c = u.searchParams.get('emp_code');
    const all = { '5432': 'Test', '7777': 'NoPw' };
    return res.end(JSON.stringify({ data: all[c] ? [{ id: 1, emp_code: c, first_name: all[c], last_name: 'User' }] : [] }));
  }
  res.writeHead(404); res.end('{}');
});
const call = (port, body) => new Promise((resolve) => { const r = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d) })); }); r.write(JSON.stringify(body)); r.end(); });
fake.listen(0, async () => {
  const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: 3997, BIOTIME_URL: `http://127.0.0.1:${fake.address().port}`, BIOTIME_TOKEN: 'x', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 's' } });
  srv.stderr.on('data', () => {});
  await new Promise((r) => setTimeout(r, 800));
  try {
    let r = await call(3997, { employeeCode: '5432', password: 'Refined@54321' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employee.name, 'Test User');
    r = await call(3997, { employeeCode: '5432', password: 'refined@54321' }); assert.strictEqual(r.status, 401);
    r = await call(3997, { employeeCode: '9999', password: 'Refined@54321' }); assert.strictEqual(r.status, 401);
    r = await call(3997, { employeeCode: '7777', password: 'whatever1' }); assert.strictEqual(r.status, 409);
    store.set('5432', 'NewPass#2026');
    r = await call(3997, { employeeCode: '5432', password: 'NewPass#2026' }); assert.strictEqual(r.status, 200);
    r = await call(3997, { employeeCode: '5432', password: 'Refined@54321' }); assert.strictEqual(r.status, 401);
    console.log('local mode tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); fake.close();
});
