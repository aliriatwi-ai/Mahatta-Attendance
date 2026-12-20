'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
// 1) the non-blocking password check gives the same answers   2) a BioTime that never answers does not hang the server
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');
const lib = require('../lib');

(async () => {
  const rec = lib.hashPassword('Correct#Horse9');
  assert.strictEqual(await lib.checkPasswordAsync('Correct#Horse9', rec), true);
  assert.strictEqual(await lib.checkPasswordAsync('wrong', rec), false);
  assert.strictEqual(lib.checkPassword('Correct#Horse9', rec), true, 'old and new checks agree');
  console.log('async password check tests passed');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-rob-'));
  process.env.CREDENTIALS_FILE = path.join(tmp, 'c.json');
  require('../store').set('5001', 'Correct#Horse9');
  let hang = true;
  const bio = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (hang) return;                                           // BioTime accepts the connection and never answers
    res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/personnel/api/employees/') return res.end(JSON.stringify({ data: [{ id: 1, emp_code: '5001', first_name: 'A', last_name: 'B' }] }));
    res.writeHead(404); res.end('{}');
  });
  const call = (port, p, body) => new Promise((resolve) => {
    const s = Date.now();
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json' } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, ms: Date.now() - s, json: JSON.parse(d) })); });
    r.write(JSON.stringify(body)); r.end();
  });
  const get = (port, p) => new Promise((resolve) => {
    const s = Date.now();
    http.get({ host: '127.0.0.1', port, path: p }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, ms: Date.now() - s, json: JSON.parse(d) })); });
  });
  bio.listen(0, async () => {
    const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: 3955, BIOTIME_URL: `http://127.0.0.1:${bio.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 's', BIOTIME_TIMEOUT_SECONDS: '1', HEALTH_CACHE_SECONDS: '1' } });
    srv.stderr.on('data', () => {});
    await new Promise((r) => setTimeout(r, 900));
    try {
      let r = await call(3955, '/auth/login', { employeeCode: '5001', password: 'Correct#Horse9' });
      assert.strictEqual(r.status, 502); assert.ok(r.ms >= 900 && r.ms < 4000, `answered after ${r.ms} ms, not hanging`);
      // monitors: /health says the server is up, /health/full also says BioTime is not usable
      let h = await get(3955, '/health'); assert.strictEqual(h.status, 200);
      h = await get(3955, '/health/full'); assert.strictEqual(h.status, 503); assert.deepStrictEqual(h.json, { ok: false });
      hang = false;
      await new Promise((x) => setTimeout(x, 1200));            // let the 1-second cache expire
      h = await get(3955, '/health/full'); assert.strictEqual(h.status, 200, 'goes green again once BioTime answers');
      r = await call(3955, '/auth/login', { employeeCode: '5001', password: 'Correct#Horse9' });
      assert.strictEqual(r.status, 200, 'works again as soon as BioTime answers');
      console.log('BioTime timeout tests passed');
    } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
    srv.kill(); bio.close();
    fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
  });
})();
