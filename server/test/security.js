'use strict';
// Security tests: injection payloads, one-phone-per-account, 15-minute inactivity window, wrong phone clock, lockouts.
// Phone linking, the clock check and the other protections are ON here (the default).
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-sec-'));
const F = { CREDENTIALS_FILE: path.join(tmp, 'c.json'), ADMINS_FILE: path.join(tmp, 'a.json'), DEVICES_FILE: path.join(tmp, 'd.json') };
Object.assign(process.env, F);
const store = require('../store'); const devicesStore = require('../devices');
for (const c of ['6001', '6002', '6003', '6004']) store.set(c, 'GoodPassw0rd!');
store.admins.set('hr', 'LongPassw0rd!!');

// --- fake BioTime: counts every request, remembers punches
const seen = []; const transactions = [];
const people = ['6001', '6002', '6003', '6004'].map((c, i) => ({ id: i + 1, emp_code: c, first_name: 'Emp' + c, last_name: 'Test' }));
const bio = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'); seen.push(req.url); res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/personnel/api/employees/') {
      const c = u.searchParams.get('emp_code');
      if (c) return res.end(JSON.stringify({ data: people.filter((p) => p.emp_code === c) }));
      return res.end(JSON.stringify({ count: people.length, next: null, data: people }));
    }
    if (u.pathname === '/iclock/api/transactions/') { const c = u.searchParams.get('emp_code'); return res.end(JSON.stringify({ data: transactions.filter((t) => t.emp_code === c) })); }
    if (u.pathname === '/iclock/cdata') { const [c, t, s] = body.trim().split('\t'); transactions.push({ emp_code: c, punch_time: t, punch_state: s }); return res.end('OK:2'); }
    res.writeHead(404); res.end('{}');
  });
});

const enc = encodeURIComponent;
function call(port, method, p, { body, token, device, headers, raw } = {}) {
  return new Promise((resolve) => {
    const h = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(device ? { 'X-Device-Id': enc(device) } : {}), ...(headers || {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    r.on('error', () => resolve({ status: 0, json: null, headers: {} }));
    if (raw !== undefined) r.write(raw); else if (body !== undefined) r.write(JSON.stringify(body));
    r.end();
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DEV_A = { id: 'a:android-id-AAAA|samsung|SM-A546B', model: 'samsung SM-A546B', os: 'android 14' };
const DEV_B = { id: 'i:vendor-id-BBBB|Apple|iPhone 15', model: 'Apple iPhone 15', os: 'ios 18' };
const login = (port, code, device, password = 'GoodPassw0rd!', headers) => call(port, 'POST', '/auth/login', { body: { employeeCode: code, password, ...(device ? { device } : {}) }, headers });

bio.listen(0, async () => {
  const base = { ...process.env, ...F, BIOTIME_URL: `http://127.0.0.1:${bio.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 'sec', GEOFENCE_ENABLED: 'false' };
  delete base.DEVICE_BINDING; delete base.CLOCK_SKEW_SECONDS;
  const spawnSrv = (port, extra = {}) => { const p = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: port, ...extra } }); p.stderr.on('data', () => {}); return p; };
  const S1 = spawnSrv(3950);
  const S2 = spawnSrv(3949, { SESSION_IDLE_MINUTES: '0.03' });                       // 1.8 s of inactivity
  const S4 = spawnSrv(3947, { DEVICE_POLICY: 'replace' });
  const S3 = spawnSrv(3948, { SESSION_IDLE_MINUTES: '1', SESSION_MAX_HOURS: '0.0008' }); // 2.9 s in total
  await wait(1100);
  const P = 3950;
  try {
    // ===== 1. SQL / URL / NoSQL injection payloads never reach BioTime =====
    const payloads = ["5432' OR '1'='1", "5432; DROP TABLE users;--", "' UNION SELECT * FROM auth_user--", "5432%27%20OR%201=1", "5432&is_superuser=true",
      "5432/../../admin", "5432\r\nX-Evil: 1", "<script>alert(1)</script>", "admin'--", "5432 AND SLEEP(5)", "6001\u0000", 'a'.repeat(300), '../../etc/passwd'];
    const nonStrings = [{ $ne: null }, ['6001'], null, 6001, true, { a: 1 }];
    const before = seen.length;
    let n = 0;
    for (const p of payloads) {
      const from = { 'Cf-Connecting-Ip': `10.1.${++n}.1` };       // each payload comes from its own address, so the per-address limiter does not hide the result
      let r = await login(P, p, DEV_A, 'GoodPassw0rd!', from); assert.ok([400, 401].includes(r.status), `login payload ${JSON.stringify(p)} -> ${r.status}`);
      r = await call(P, 'POST', '/auth/forgot-password', { body: { employeeCode: p }, headers: from }); assert.strictEqual(r.status, 400, `forgot payload -> ${r.status}`);
      r = await call(P, 'POST', '/auth/reset-password', { body: { employeeCode: p, code: '123456', newPassword: 'Abcdefg1' }, headers: from }); assert.strictEqual(r.status, 400);
    }
    // ...and a scanner that keeps trying from ONE address is slowed down
    let slowed = 0;
    for (let i = 0; i < 8; i++) { const r = await login(P, `x'${i}`, DEV_A, 'GoodPassw0rd!', { 'Cf-Connecting-Ip': '10.2.2.2' }); if (r.status === 429) slowed++; }
    assert.ok(slowed >= 2, 'repeated malformed logins from one address get "too many attempts"');
    for (const p of nonStrings) {
      let r = await call(P, 'POST', '/auth/login', { body: { employeeCode: p, password: 'x', device: DEV_A } }); assert.strictEqual(r.status, 400, `non-string code ${JSON.stringify(p)}`);
      r = await call(P, 'POST', '/auth/login', { body: { employeeCode: '6001', password: p, device: DEV_A } }); assert.strictEqual(r.status, 400, `non-string password ${JSON.stringify(p)}`);
      r = await call(P, 'POST', '/auth/forgot-password', { body: { employeeCode: p } }); assert.ok([400].includes(r.status));
    }
    for (const raw of ['[1,2,3]', '"just a string"', 'null', '{bad json', '']) {
      const r = await call(P, 'POST', '/auth/login', { raw }); assert.strictEqual(r.status, 400, `raw body ${JSON.stringify(raw)} -> ${r.status}`);
    }
    assert.strictEqual(seen.length, before, 'none of those payloads were sent to BioTime');
    // a hugely long password is refused before any hashing
    const t0 = Date.now(); let r = await login(P, '6001', DEV_A, 'x'.repeat(50000)); assert.strictEqual(r.status, 413); assert.ok(Date.now() - t0 < 500);
    r = await login(P, '6001', DEV_A, 'x'.repeat(5000)); assert.ok([400, 401].includes(r.status), 'a long but legal-size password is refused before any hashing');
    // names that are valid codes but dangerous as object keys are handled safely (no crash, no "login")
    for (const c of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) { r = await login(P, c, DEV_A); assert.strictEqual(r.status, 401, `${c} -> ${r.status}`); }
    assert.strictEqual(store.get('__proto__'), null); assert.strictEqual(store.get('constructor'), null); assert.strictEqual(devicesStore.get('__proto__'), null);
    // HR URLs with payloads in the employee code
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr', password: 'LongPassw0rd!!' }, headers: { 'X-Requested-By': 'hr-page' } });
    assert.strictEqual(r.status, 200); const cookie = r.headers['set-cookie'][0].split(';')[0];
    const HR = { 'X-Requested-By': 'hr-page', Cookie: cookie };
    for (const bad of ["6001'%20OR%201=1", '..%2F..%2Fx', '%27%3B%20DROP%20TABLE']) {
      r = await call(P, 'POST', `/admin/api/employees/${bad}/password`, { body: {}, headers: HR }); assert.strictEqual(r.status, 400, `HR password route ${bad} -> ${r.status}`);
      r = await call(P, 'POST', `/admin/api/employees/${bad}/device-reset`, { body: {}, headers: HR }); assert.strictEqual(r.status, 400);
    }

    // ===== 2. headers: no CORS, server time is published =====
    r = await call(P, 'GET', '/health', { headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(r.headers['access-control-allow-origin'], undefined, 'no CORS header');
    assert.ok(Math.abs(Number(r.headers['x-server-time']) - Date.now()) < 5000, 'X-Server-Time present');
    r = await call(P, 'OPTIONS', '/auth/login', { headers: { Origin: 'https://evil.example' } }); assert.strictEqual(r.headers['access-control-allow-origin'], undefined);
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');

    // ===== 3. one phone per account =====
    r = await login(P, '6001', null); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.code, 'DEVICE_REQUIRED');
    r = await login(P, '6001', DEV_A); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.sessionIdleMinutes, 15);
    const tokA = r.json.token;
    r = await login(P, '6001', DEV_B); assert.strictEqual(r.status, 403); assert.strictEqual(r.json.code, 'DEVICE_MISMATCH'); assert.match(r.json.message, /another phone/);
    r = await login(P, '6001', DEV_B, 'WrongPass1'); assert.strictEqual(r.status, 401, 'a wrong password is still just a wrong password');
    r = await call(P, 'GET', '/attendance/today', { token: tokA, device: DEV_A.id }); assert.strictEqual(r.status, 200); assert.ok(r.headers['x-renewed-token'], 'session window slides');
    r = await call(P, 'GET', '/session/ping', { token: tokA, device: DEV_A.id }); assert.strictEqual(r.status, 200); assert.ok(r.headers['x-renewed-token'], 'ping renews the session');
    r = await call(P, 'GET', '/session/ping', { device: DEV_A.id }); assert.strictEqual(r.status, 401, 'ping needs a session');
    r = await call(P, 'GET', '/attendance/today', { token: tokA, device: DEV_B.id }); assert.strictEqual(r.status, 403, 'stolen token on another phone');
    r = await call(P, 'GET', '/attendance/today', { token: tokA }); assert.strictEqual(r.status, 403, 'no phone id at all');
    r = await call(P, 'POST', '/attendance/punch', { token: tokA, device: DEV_B.id, body: { state: '0', clientTime: Date.now() } }); assert.strictEqual(r.status, 403);
    assert.strictEqual(transactions.length, 0, 'nothing was punched from the wrong phone');
    r = await call(P, 'GET', '/admin/api/employees', { headers: HR });
    const row = r.json.employees.find((e) => e.code === '6001'); assert.strictEqual(row.device.model, 'samsung SM-A546B');
    assert.strictEqual(r.json.employees.find((e) => e.code === '6002').device, null);
    assert.ok(!JSON.stringify(r.json).includes('android-id-AAAA'), 'the raw phone id is never shown or stored');
    assert.ok(!fs.readFileSync(F.DEVICES_FILE, 'utf8').includes('android-id-AAAA'), 'only a hash is stored');
    // HR resets the phone: old session is cut off, the new phone can log in and becomes the linked one
    r = await call(P, 'POST', '/admin/api/employees/6001/device-reset', { body: {}, headers: HR }); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.hadDevice, true);
    r = await call(P, 'GET', '/attendance/today', { token: tokA, device: DEV_A.id }); assert.strictEqual(r.status, 401); assert.strictEqual(r.json.code, 'DEVICE_RESET');
    r = await login(P, '6001', DEV_B); assert.strictEqual(r.status, 200);
    r = await login(P, '6001', DEV_A); assert.strictEqual(r.status, 403, 'the old phone is now the "other" phone');
    r = await login(P, '6002', DEV_A); assert.strictEqual(r.status, 200, 'other employees are not affected');

    // ===== 4. the phone's clock cannot change the recorded time =====
    const tok2 = r.json.token;
    const punch = (extra) => call(P, 'POST', '/attendance/punch', { token: tok2, device: DEV_A.id, body: { state: '0', ...extra } });
    r = await punch({}); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.code, 'CLIENT_TIME_REQUIRED');
    r = await punch({ clientTime: 'yesterday' }); assert.strictEqual(r.status, 400);
    r = await punch({ clientTime: Date.now() - 10 * 60 * 1000 }); assert.strictEqual(r.status, 422); assert.strictEqual(r.json.code, 'CLOCK_WRONG'); assert.match(r.json.message, /Set automatically/);
    r = await punch({ clientTime: Date.now() + 24 * 3600 * 1000 }); assert.strictEqual(r.status, 422);
    assert.strictEqual(transactions.length, 0, 'wrong-clock punches are not recorded');
    r = await punch({ clientTime: Date.now(), punchTime: '2000-01-01 00:00:00', punch_time: '2000-01-01 00:00:00' });   // extra "time" fields are ignored
    assert.strictEqual(r.status, 200); assert.strictEqual(transactions.length, 1);
    const yr = String(new Date().getFullYear()); assert.ok(transactions[0].punch_time.startsWith(yr), `recorded time is the server's (${transactions[0].punch_time})`);

    // ===== 5. 15-minute inactivity window (shortened to 1.8 s here) =====
    r = await login(3949, '6003', DEV_A); assert.strictEqual(r.status, 200); const t1 = r.json.token;
    await wait(1000);
    r = await call(3949, 'GET', '/attendance/today', { token: t1, device: DEV_A.id }); assert.strictEqual(r.status, 200); const t2 = r.headers['x-renewed-token']; assert.ok(t2);
    await wait(1200);                                                                                                  // t1 is now older than the window, t2 is not
    r = await call(3949, 'GET', '/attendance/today', { token: t1, device: DEV_A.id }); assert.strictEqual(r.status, 401); assert.strictEqual(r.json.code, 'SESSION_EXPIRED');
    r = await call(3949, 'GET', '/attendance/today', { token: t2, device: DEV_A.id }); assert.strictEqual(r.status, 200, 'activity keeps the session alive'); const t3 = r.headers['x-renewed-token'];
    await wait(2300);                                                                                                  // idle
    r = await call(3949, 'GET', '/attendance/today', { token: t3, device: DEV_A.id }); assert.strictEqual(r.status, 401); assert.match(r.json.message, /inactivity/);

    // ===== 6. total session limit, even for someone who never stops =====
    r = await login(3948, '6004', DEV_A); let tk = r.json.token;
    for (let i = 0; i < 2; i++) { await wait(900); r = await call(3948, 'GET', '/attendance/today', { token: tk, device: DEV_A.id }); assert.strictEqual(r.status, 200); tk = r.headers['x-renewed-token']; }
    await wait(1200);
    r = await call(3948, 'GET', '/attendance/today', { token: tk, device: DEV_A.id }); assert.strictEqual(r.status, 401); assert.match(r.json.message, /session has ended/);

    // ===== 6b. "replace" policy: the newest phone takes over and the old one is logged out =====
    r = await login(3947, '6002', DEV_A); assert.strictEqual(r.status, 200); const oldPhone = r.json.token;
    r = await login(3947, '6002', DEV_B); assert.strictEqual(r.status, 200, 'the new phone is accepted'); const newPhone = r.json.token;
    r = await call(3947, 'GET', '/attendance/today', { token: oldPhone, device: DEV_A.id }); assert.strictEqual(r.status, 403, 'the old phone is forced out'); assert.strictEqual(r.json.code, 'DEVICE_MISMATCH');
    r = await call(3947, 'GET', '/attendance/today', { token: newPhone, device: DEV_B.id }); assert.strictEqual(r.status, 200);

    // ===== 7. password rules (HR typed passwords) =====
    for (const weak of ['password', 'abcdefgh', '12345678', 'short1']) { r = await call(P, 'POST', '/admin/api/employees/6002/password', { body: { password: weak }, headers: HR }); assert.strictEqual(r.status, 400, weak); }
    r = await call(P, 'POST', '/admin/api/employees/6002/password', { body: { password: 'Abcdefg1' }, headers: HR }); assert.strictEqual(r.status, 200);

    // ===== 8. guessing one account from many addresses is stopped =====
    let blocked = 0;
    for (let ip = 1; ip <= 6; ip++) for (let k = 0; k < 4; k++) { r = await login(P, '6003', DEV_A, 'WrongPass1', { 'Cf-Connecting-Ip': `9.9.9.${ip}` }); if (r.status === 429) blocked++; }
    r = await login(P, '6003', DEV_A, 'GoodPassw0rd!', { 'Cf-Connecting-Ip': '9.9.9.77' });
    assert.strictEqual(r.status, 429, 'even a fresh address (and the right password) is held back during an attack'); assert.ok(blocked >= 3);

    // ===== 9. a log line can never be forged =====
    await call(P, 'POST', '/admin/api/login', { body: { username: 'evil\nINJECTED\tfake\tline', password: 'x' }, headers: { 'X-Requested-By': 'hr-page' } });
    const lines = fs.readFileSync(path.join(__dirname, '..', 'data', 'audit.log'), 'utf8').split('\n').filter(Boolean);
    assert.ok(lines.length > 3 && lines.every((l) => l.split('\t').length === 4), 'every audit line has exactly 4 fields');
    assert.ok(!lines.some((l) => l.startsWith('INJECTED')));

    console.log('security tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  S1.kill(); S2.kill(); S3.kill(); S4.kill(); bio.close();
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
});
