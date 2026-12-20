'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
const http = require('http'), { spawn } = require('child_process'), assert = require('assert'), path = require('path');
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/personnel/api/employees/') {
      const c = u.searchParams.get('emp_code');
      return res.end(JSON.stringify({ data: c === '5432' ? [{ id: 9, emp_code: '5432', first_name: 'Test', last_name: 'User', department: null, position: null }] : [] }));
    }
    if (u.pathname === '/jwt-api-token-auth/') {
      const j = JSON.parse(b || '{}');
      if (j.username === '5432' && j.password === 'Refined@54321') return res.end(JSON.stringify({ token: 'T' }));
      res.writeHead(400); return res.end('{}');
    }
    res.writeHead(404); res.end('{}');
  });
});
const call = (port, body) => new Promise((resolve) => { const r = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d) })); }); r.write(JSON.stringify(body)); r.end(); });
fake.listen(0, async () => {
  const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: 3998, BIOTIME_URL: `http://127.0.0.1:${fake.address().port}`, BIOTIME_TOKEN: 'x', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 's', AUTH_MODE: 'biotime-login' } });
  await new Promise((r) => setTimeout(r, 800));
  try {
    let r = await call(3998, { employeeCode: '5432', password: 'Refined@54321' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employee.name, 'Test User');
    r = await call(3998, { employeeCode: '5432', password: 'wrong' }); assert.strictEqual(r.status, 401);
    r = await call(3998, { employeeCode: '1111', password: 'Refined@54321' }); assert.strictEqual(r.status, 401);
    console.log('biotime-login mode tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); fake.close();
});
