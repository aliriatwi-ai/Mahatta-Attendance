'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const assert = require('assert');
const lib = require('../lib');

// --- unit tests ---
const salt = 'abc123', iter = 1000;
const hash = crypto.pbkdf2Sync('secret1', salt, iter, 32, 'sha256').toString('base64');
const django = `pbkdf2_sha256$${iter}$${salt}$${hash}`;
assert.strictEqual(lib.verifyPassword('secret1', django), true);
assert.strictEqual(lib.verifyPassword('wrong', django), false);
assert.strictEqual(lib.verifyPassword('plain', 'plain'), true);
assert.strictEqual(lib.verifyPassword('x', 'plain'), false);
assert.throws(() => lib.verifyPassword('x', '$2b$10$abcdef'), /UNSUPPORTED_HASH/);
const t = lib.signSession({ code: '1' }, 's', 1);
assert.strictEqual(lib.readSession(t, 's').code, '1');
assert.strictEqual(lib.readSession(t, 'other'), null);
assert.strictEqual(lib.readSession(lib.signSession({ code: '1' }, 's', -1), 's'), null);
console.log('unit tests passed');

// --- integration: fake BioTime + real server process ---
const punches = [];
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.headers.authorization !== 'Token TESTTOKEN') { res.writeHead(401); return res.end('{}'); }
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/personnel/api/employees/') {
      const code = u.searchParams.get('emp_code');
      const all = {
        '100': { id: 1, emp_code: '100', first_name: 'Sara', last_name: 'Ali', department: { dept_name: 'IT' }, position: { position_name: 'Engineer' }, self_password: django },
        '200': { id: 2, emp_code: '200', first_name: 'Omar', last_name: null, department: null, position: null, self_password: 'plainpw' },
        '300': { id: 3, emp_code: '300', first_name: 'NoPw', last_name: '', department: null, position: null },
      };
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ count: all[code] ? 1 : 0, data: all[code] ? [all[code]] : [] }));
    }
    if (u.pathname === '/jwt-api-token-auth/' && req.method === 'POST') {
      const b = JSON.parse(body || '{}');
      res.setHeader('Content-Type', 'application/json');
      if (b.username === '100' && b.password === 'Refined@1') return res.end(JSON.stringify({ token: 'T' }));
      res.writeHead(400); return res.end(JSON.stringify({ non_field_errors: ['bad'] }));
    }
    if (u.pathname === '/iclock/cdata') { punches.push(body); return res.end('OK:2'); }
    res.writeHead(404); res.end();
  });
});

const call = (port, method, path, body, token) => new Promise((resolve, reject) => {
  const r = http.request({ port, method, path, host: '127.0.0.1', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, json: d ? JSON.parse(d) : null }));
  });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});

fake.listen(0, async () => {
  const fport = fake.address().port;
  const PORT = 3999;
  const srv = spawn('node', ['index.js'], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, PORT, BIOTIME_URL: `http://127.0.0.1:${fport}`, BIOTIME_TOKEN: 'TESTTOKEN', BIOTIME_TERMINAL_SN: 'SN1', SESSION_SECRET: 'testsecret', AUTH_MODE: process.env.TEST_MODE || 'field' } });
  srv.stderr.on('data', () => {});
  await new Promise((r) => setTimeout(r, 800));
  try {
    let r = await call(PORT, 'GET', '/health');
    assert.strictEqual(r.status, 200);

    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '100', password: 'secret1' });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employee.name, 'Sara Ali'); assert.strictEqual(r.json.employee.department, 'IT');
    const tok = r.json.token;

    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '200', password: 'plainpw' });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employee.designation, 'Employee');

    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '100', password: 'bad' });
    assert.strictEqual(r.status, 401);
    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '999', password: 'x' });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.json.message, 'Invalid employee code or password.');
    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '300', password: 'x' });
    assert.strictEqual(r.status, 409);

    r = await call(PORT, 'POST', '/attendance/punch', { state: '0' });
    assert.strictEqual(r.status, 401);
    r = await call(PORT, 'POST', '/attendance/punch', { state: '0' }, tok);
    assert.strictEqual(r.status, 200);
    assert.ok(punches[0].startsWith('100\t'));

    r = await call(PORT, 'POST', '/auth/forgot-password', { employeeCode: '100' });
    assert.strictEqual(r.status, 422, 'employee 100 has no email in this fake BioTime');
    assert.strictEqual(r.json.code, 'NO_EMAIL');

    for (let i = 0; i < 5; i++) await call(PORT, 'POST', '/auth/login', { employeeCode: '200', password: 'no' });
    r = await call(PORT, 'POST', '/auth/login', { employeeCode: '200', password: 'plainpw' });
    assert.strictEqual(r.status, 429);

    console.log('integration tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); fake.close();
  require('fs').rmSync(require('path').join(__dirname, '..', 'reset-requests.log'), { force: true });
});
