'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
// End-to-end: fake BioTime that REMEMBERS punches -> real server -> HR page API + employee API.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-'));
const env = { ...process.env, CREDENTIALS_FILE: path.join(tmp, 'cred.json'), ADMINS_FILE: path.join(tmp, 'admins.json') };
Object.assign(process.env, { CREDENTIALS_FILE: env.CREDENTIALS_FILE, ADMINS_FILE: env.ADMINS_FILE });
const store = require('../store');
store.admins.set('hr', 'LongPassw0rd!');

// ---- fake BioTime ----
const people = [];
for (let i = 1; i <= 7; i++) people.push({ id: i, emp_code: String(6000 + i), first_name: 'Emp' + i, last_name: 'Test', full_name: `Emp${i} Test`, department: { dept_name: 'Sales' }, position: { position_name: 'Rep' } });
const transactions = [];
let transactionsBroken = false;
const fake = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.headers.authorization !== 'Token T') { res.writeHead(401); return res.end('{}'); }
    const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/personnel/api/employees/') {
      const code = u.searchParams.get('emp_code');
      if (code) return res.end(JSON.stringify({ count: 1, next: null, data: people.filter((p) => p.emp_code === code) }));
      const size = Number(u.searchParams.get('page_size') || 10), page = Number(u.searchParams.get('page') || 1);
      const slice = people.slice((page - 1) * size, page * size);
      return res.end(JSON.stringify({ count: people.length, next: page * size < people.length ? 'more' : null, data: slice }));
    }
    if (u.pathname === '/iclock/api/transactions/') {
      if (transactionsBroken) { res.writeHead(500); return res.end('{}'); }
      const code = u.searchParams.get('emp_code'), a = u.searchParams.get('start_time'), b = u.searchParams.get('end_time');
      return res.end(JSON.stringify({ data: transactions.filter((t) => t.emp_code === code && t.punch_time >= a && t.punch_time <= b) }));
    }
    if (u.pathname === '/iclock/cdata' && req.method === 'POST') {
      const [code, time, state] = body.trim().split('\t');
      transactions.push({ emp_code: code, punch_time: time, punch_state: state });
      return res.end('OK:2');
    }
    res.writeHead(404); res.end('{}');
  });
});

function call(port, method, p, { body, token, cookie, headers } = {}) {
  return new Promise((resolve, reject) => {
    const h = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(headers || {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, json: j, text: d, headers: res.headers }); });
    });
    r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
}

fake.listen(0, async () => {
  const base = { ...env, BIOTIME_URL: `http://127.0.0.1:${fake.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'SN1', SESSION_SECRET: 'secret' };
  const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: 3996 } });
  const srv2 = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: 3995, ADMIN_ALLOWED_IPS: '10.9.' } });
  srv.stderr.on('data', () => {}); srv2.stderr.on('data', () => {});
  await new Promise((r) => setTimeout(r, 900));
  const P = 3996;
  const H = { 'X-Requested-By': 'hr-page' };
  try {
    // ---- the HR page is served, with a strict CSP
    let r = await call(P, 'GET', '/admin');
    assert.strictEqual(r.status, 200); assert.ok(r.text.includes('Mahatta HR'));
    assert.ok(r.headers['content-security-policy'].includes("script-src 'self'"));
    r = await call(P, 'GET', '/admin/app.js'); assert.strictEqual(r.status, 200);
    r = await call(P, 'GET', '/admin/../index.js'); assert.notStrictEqual(r.status, 200);

    // ---- HR access control
    r = await call(P, 'GET', '/admin/api/employees'); assert.strictEqual(r.status, 401);
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr', password: 'wrong' }, headers: H }); assert.strictEqual(r.status, 401);
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr', password: 'LongPassw0rd!' } }); assert.strictEqual(r.status, 403, 'CSRF header required');
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr', password: 'LongPassw0rd!' }, headers: H });
    assert.strictEqual(r.status, 200);
    const setCookie = r.headers['set-cookie'][0];
    assert.ok(/HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie));
    const cookie = setCookie.split(';')[0];
    r = await call(P, 'GET', '/admin/api/me', { cookie }); assert.strictEqual(r.json.user, 'hr');

    // ---- employee list pulled from BioTime (paged) with password flags
    r = await call(P, 'GET', '/admin/api/employees', { cookie });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employees.length, 7);
    assert.strictEqual(r.json.employees[0].name, 'Emp1 Test'); assert.strictEqual(r.json.employees[0].hasPassword, false);
    assert.ok(!r.text.includes('salt') && !r.text.includes('hash'));

    // ---- HR creates passwords
    r = await call(P, 'POST', '/admin/api/employees/6001/password', { cookie, body: {}, headers: H });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.generated, true);
    const pw1 = r.json.password; assert.ok(pw1.length >= 12);
    r = await call(P, 'POST', '/admin/api/employees/6002/password', { cookie, body: { password: 'short' }, headers: H }); assert.strictEqual(r.status, 400);
    r = await call(P, 'POST', '/admin/api/employees/9999/password', { cookie, body: {}, headers: H }); assert.strictEqual(r.status, 404);
    r = await call(P, 'POST', '/admin/api/employees/6001/password', { cookie, body: {} }); assert.strictEqual(r.status, 403);
    r = await call(P, 'GET', '/admin/api/employees', { cookie }); assert.strictEqual(r.json.employees[0].hasPassword, true);
    assert.ok(!fs.readFileSync(env.CREDENTIALS_FILE, 'utf8').includes(pw1), 'clear password must not be stored');
    assert.ok(!fs.readFileSync(path.join(__dirname, '..', 'data', 'audit.log'), 'utf8').includes(pw1), 'audit must not hold passwords');

    // ---- employee logs in with it
    r = await call(P, 'POST', '/auth/login', { body: { employeeCode: '6001', password: pw1 } });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.employee.department, 'Sales');
    const tok = r.json.token;
    assert.strictEqual((await call(P, 'GET', '/admin/api/employees', { token: tok })).status, 401, 'employee token is not an admin');
    assert.strictEqual((await call(P, 'POST', '/attendance/punch', { cookie, body: { state: '0' } })).status, 401, 'admin cookie is not an employee');

    // ---- attendance read from BioTime
    r = await call(P, 'GET', '/attendance/today', { token: tok }); assert.strictEqual(r.json.status, 'NOT_STARTED');

    // the person chooses IN or OUT; every press is taken and only that field changes
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: { state: '1' } });          // OUT first: nothing is refused
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.type, 'OUT'); assert.strictEqual(r.json.record.status, 'PUNCHED_OUT');
    assert.ok(r.json.record.punchOut); assert.strictEqual(r.json.record.punchIn, null);
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: { state: '0' } });          // IN: Out is kept
    assert.strictEqual(r.json.type, 'IN'); assert.strictEqual(r.json.record.status, 'PUNCHED_IN');
    assert.ok(r.json.record.punchIn && r.json.record.punchOut, 'pressing IN does not clear OUT');
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: { state: '0' } });          // IN again is allowed
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.type, 'IN');
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: { state: '1' } });          // OUT: In is kept
    assert.strictEqual(r.json.type, 'OUT'); assert.ok(r.json.record.punchIn && r.json.record.punchOut);
    r = await call(P, 'GET', '/attendance/today', { token: tok });
    assert.strictEqual(r.json.status, 'PUNCHED_OUT'); assert.ok(r.json.punchIn && r.json.punchOut);
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: {} });                      // no choice sent: automatic
    assert.strictEqual(r.json.type, 'IN');
    assert.strictEqual(transactions.filter((x) => x.emp_code === '6001').length, 5, 'every press reached BioTime');
    r = await call(P, 'POST', '/attendance/punch', { token: tok, body: { state: '7' } }); assert.strictEqual(r.status, 400);
    // yesterday's data shows in history
    const y = new Date(); y.setDate(y.getDate() - 1); const yd = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
    transactions.push({ emp_code: '6001', punch_time: `${yd} 08:01:00`, punch_state: '0' }, { emp_code: '6001', punch_time: `${yd} 17:00:00`, punch_state: '1' });
    r = await call(P, 'GET', '/attendance/history', { token: tok });
    assert.strictEqual(r.json.length, 2); assert.strictEqual(r.json[1].date, yd);
    r = await call(P, 'GET', '/attendance/history?days=1', { token: tok }); assert.strictEqual(r.json.length, 1, '1 day = today only');
    r = await call(P, 'GET', '/attendance/history?days=7', { token: tok }); assert.strictEqual(r.json.length, 2);
    r = await call(P, 'GET', '/attendance/history?days=abc', { token: tok }); assert.strictEqual(r.json.length, 2, 'bad value -> default');
    r = await call(P, 'GET', '/attendance/history?days=100000', { token: tok }); assert.strictEqual(r.status, 200, 'capped, not an error');
    // another employee does not see 6001's punches
    await call(P, 'POST', '/admin/api/employees/6002/password', { cookie, body: { password: 'Another#Pass1' }, headers: H });
    const t2 = (await call(P, 'POST', '/auth/login', { body: { employeeCode: '6002', password: 'Another#Pass1' } })).json.token;
    assert.strictEqual((await call(P, 'GET', '/attendance/today', { token: t2 })).json.status, 'NOT_STARTED');

    // ---- if BioTime punch records cannot be read: punching still works, reading reports an error
    transactionsBroken = true;
    r = await call(P, 'GET', '/attendance/today', { token: t2 }); assert.strictEqual(r.status, 502);
    r = await call(P, 'POST', '/attendance/punch', { token: t2, body: { state: '0' } }); assert.strictEqual(r.status, 200);
    transactionsBroken = false;

    // ---- forgot-password requests show up for HR, and disappear once HR sets a password
    await call(P, 'POST', '/auth/forgot-password', { body: { employeeCode: '6003' } });
    await call(P, 'POST', '/auth/forgot-password', { body: { employeeCode: '424242' } }); // unknown code: not listed
    r = await call(P, 'GET', '/admin/api/requests', { cookie });
    assert.deepStrictEqual(r.json.requests.map((x) => x.code), ['6003']);
    await new Promise((x) => setTimeout(x, 20));
    await call(P, 'POST', '/admin/api/employees/6003/password', { cookie, body: {}, headers: H });
    r = await call(P, 'GET', '/admin/api/requests', { cookie }); assert.strictEqual(r.json.requests.length, 0);

    // ---- logout and IP allow-list
    r = await call(P, 'POST', '/admin/api/logout', { cookie, headers: H }); assert.ok(/Max-Age=0/.test(r.headers['set-cookie'][0]));
    assert.strictEqual((await call(3995, 'GET', '/admin')).status, 403);
    assert.strictEqual((await call(3995, 'GET', '/admin/api/me')).status, 403);
    assert.strictEqual((await call(3995, 'GET', '/health')).status, 200, 'mobile API is not affected by the admin IP list');

    console.log('attendance + HR admin tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); srv2.kill(); fake.close();
  fs.rmSync(path.join(__dirname, '..', 'reset-requests.log'), { force: true });
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
});
