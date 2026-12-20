'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
// Behind a Cloudflare Tunnel: real visitor IP is used for limits, and the HR page is never served to the internet.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-tun-'));
process.env.CREDENTIALS_FILE = path.join(tmp, 'c.json'); process.env.ADMINS_FILE = path.join(tmp, 'a.json');
const store = require('../store'); store.set('9001', 'RealPassw0rd!'); store.admins.set('hr', 'LongPassw0rd!!');

const bio = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
  if (u.pathname === '/personnel/api/employees/') return res.end(JSON.stringify({ data: u.searchParams.get('emp_code') === '9001' ? [{ id: 1, emp_code: '9001', first_name: 'T', last_name: 'T' }] : [] }));
  res.writeHead(404); res.end('{}');
});
const call = (port, method, p, body, headers = {}) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json', 'X-Requested-By': 'hr-page', ...headers } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode })); });
  if (body) r.write(JSON.stringify(body)); r.end();
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

bio.listen(0, async () => {
  const base = { ...process.env, BIOTIME_URL: `http://127.0.0.1:${bio.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 's' };
  const a = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: 3988 } });
  const b = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: 3987, ADMIN_LOCAL_ONLY: 'false' } });
  a.stderr.on('data', () => {}); b.stderr.on('data', () => {});
  await wait(900);
  try {
    const cf = (ip) => ({ 'Cf-Connecting-Ip': ip, 'Cf-Ray': 'abc' });
    // HR page + HR API: fine from the office network, refused when the request came through Cloudflare
    assert.strictEqual((await call(3988, 'GET', '/admin')).status, 200);
    assert.strictEqual((await call(3988, 'GET', '/admin/app.js')).status, 200);
    assert.strictEqual((await call(3988, 'GET', '/admin', null, cf('8.8.8.8'))).status, 403);
    assert.strictEqual((await call(3988, 'GET', '/admin/api/me', null, cf('8.8.8.8'))).status, 403);
    assert.strictEqual((await call(3988, 'POST', '/admin/api/login', { username: 'hr', password: 'LongPassw0rd!!' }, cf('8.8.8.8'))).status, 403);
    assert.strictEqual((await call(3988, 'GET', '/admin', null, { 'X-Forwarded-For': '8.8.8.8' })).status, 403);
    assert.strictEqual((await call(3987, 'GET', '/admin', null, cf('8.8.8.8'))).status, 200, 'switch can be turned off');
    // the phone API works through the tunnel
    assert.strictEqual((await call(3988, 'GET', '/health', null, cf('8.8.8.8'))).status, 200);

    // limits are per real visitor, not one shared bucket for the whole company
    for (let i = 0; i < 5; i++) assert.strictEqual((await call(3988, 'POST', '/auth/login', { employeeCode: '9001', password: 'wrong' }, cf('1.1.1.1'))).status, 401);
    assert.strictEqual((await call(3988, 'POST', '/auth/login', { employeeCode: '9001', password: 'RealPassw0rd!' }, cf('1.1.1.1'))).status, 429, 'visitor 1 locked out');
    assert.strictEqual((await call(3988, 'POST', '/auth/login', { employeeCode: '9001', password: 'RealPassw0rd!' }, cf('2.2.2.2'))).status, 200, 'visitor 2 unaffected');
    console.log('tunnel / internet-exposure tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  a.kill(); b.kill(); bio.close();
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
});
