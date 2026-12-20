'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
// Forgot password by email: fake BioTime + fake SMTP server (AUTH LOGIN) + real server.
const http = require('http'), net = require('net'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-reset-'));
const files = { CREDENTIALS_FILE: path.join(tmp, 'cred.json'), RESET_CODES_FILE: path.join(tmp, 'resets.json') };
Object.assign(process.env, files);
const store = require('../store');
store.set('7001', 'OldPassw0rd!'); store.set('7002', 'OldPassw0rd!');

// ---- fake SMTP ----
const mails = []; let smtpPassword = 'app-secret';
const smtp = net.createServer((sock) => {
  let inData = false, raw = '', user = null, authStep = 0, ok = false;
  sock.on('error', () => {});
  sock.write('220 fake ESMTP\r\n');
  let buf = '';
  sock.on('data', (d) => {
    buf += d.toString();
    if (inData) {
      if (buf.endsWith('\r\n.\r\n')) { mails.push({ raw: buf }); buf = ''; inData = false; sock.write('250 queued\r\n'); }
      return;
    }
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (authStep === 1) { user = Buffer.from(line, 'base64').toString(); authStep = 2; sock.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (authStep === 2) { ok = Buffer.from(line, 'base64').toString() === smtpPassword && user === 'it@test'; authStep = 0; sock.write(ok ? '235 ok\r\n' : '535 bad credentials\r\n'); continue; }
      if (/^EHLO/.test(line)) sock.write('250-fake\r\n250 AUTH LOGIN\r\n');
      else if (/^AUTH LOGIN/.test(line)) { authStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
      else if (/^MAIL FROM/.test(line)) sock.write(ok ? '250 ok\r\n' : '530 auth needed\r\n');
      else if (/^RCPT TO/.test(line)) { mails.rcpt = line; sock.write('250 ok\r\n'); }
      else if (/^DATA/.test(line)) { inData = true; sock.write('354 go\r\n'); if (buf.length) { sock.emit('data', ''); } }
      else if (/^QUIT/.test(line)) sock.end('221 bye\r\n');
      else sock.write('250 ok\r\n');
    }
  });
});

// ---- fake BioTime ----
const people = {
  '7001': { id: 1, emp_code: '7001', first_name: 'Sara', last_name: 'Ali', email: 'sara@example.com' },
  '7002': { id: 2, emp_code: '7002', first_name: 'NoMail', last_name: 'User', email: '' },
};
const bio = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
  if (u.pathname === '/personnel/api/employees/') { const c = u.searchParams.get('emp_code'); return res.end(JSON.stringify({ data: people[c] ? [people[c]] : [] })); }
  res.writeHead(404); res.end('{}');
});

const call = (port, p, body) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json' } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d) })); });
  r.write(JSON.stringify(body)); r.end();
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const bodyOf = (m) => Buffer.from(m.raw.split('\r\n\r\n')[1].replace(/\r\n/g, '').replace(/\.$/, ''), 'base64').toString();
const codeOf = (m) => bodyOf(m).match(/code is: (\d{6})/)[1];

smtp.listen(0, () => bio.listen(0, async () => {
  const P = 3994;
  const env = { ...process.env, PORT: P, BIOTIME_URL: `http://127.0.0.1:${bio.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 'sec',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.address().port, SMTP_SECURE: 'false', SMTP_USER: 'it@test', SMTP_APP_PASSWORD: 'app-secret' };
  const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env });
  srv.stderr.on('data', () => {});
  await wait(900);
  try {
    // 1. forgot -> email with a 6-digit code goes to the BioTime email
    let r = await call(P, '/auth/forgot-password', { employeeCode: '7001' });
    assert.strictEqual(r.status, 200); assert.strictEqual(mails.length, 1);
    assert.ok(/RCPT TO:<sara@example.com>/.test(mails.rcpt));
    assert.ok(/Subject: =\?UTF-8\?B\?/.test(mails[0].raw));
    const code = codeOf(mails[0]);
    assert.ok(!fs.readFileSync(files.RESET_CODES_FILE, 'utf8').includes(code), 'code must not be stored in clear');

    // 2. asking again straight away does not send a second email
    await call(P, '/auth/forgot-password', { employeeCode: '7001' }); assert.strictEqual(mails.length, 1);

    // 3. wrong code / weak password / wrong employee are refused
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code: code === '000000' ? '111111' : '000000', newPassword: 'NewPassw0rd!' }); assert.strictEqual(r.status, 400);
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code, newPassword: 'short' }); assert.strictEqual(r.status, 400);
    r = await call(P, '/auth/reset-password', { employeeCode: '7002', code, newPassword: 'NewPassw0rd!' }); assert.strictEqual(r.status, 400);

    // 4. right code resets the password; old password stops working; code cannot be reused
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code, newPassword: 'NewPassw0rd!' }); assert.strictEqual(r.status, 200);
    r = await call(P, '/auth/login', { employeeCode: '7001', password: 'NewPassw0rd!' }); assert.strictEqual(r.status, 200);
    r = await call(P, '/auth/login', { employeeCode: '7001', password: 'OldPassw0rd!' }); assert.strictEqual(r.status, 401);
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code, newPassword: 'Another#Pass9' }); assert.strictEqual(r.status, 400);

    // 5. 5 wrong tries burn the code, even if the right one is typed afterwards
    await wait(1100);
    const resets = require('../resets');
    const real = resets.issue('sec', '7001', 15, 0); // fresh code (cooldown bypassed for the test)
    for (let i = 0; i < 4; i++) await call(P, '/auth/reset-password', { employeeCode: '7001', code: '999999', newPassword: 'NewPassw0rd!' });
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code: '999999', newPassword: 'NewPassw0rd!' });
    assert.ok([400, 429].includes(r.status));
    r = await call(P, '/auth/reset-password', { employeeCode: '7001', code: real, newPassword: 'Another#Pass9' }); assert.ok([400, 429].includes(r.status));
    r = await call(P, '/auth/login', { employeeCode: '7001', password: 'NewPassw0rd!' }); assert.strictEqual(r.status, 200, 'password unchanged');

    // 6. employee with no email -> no mail, the person is TOLD, and it shows on the HR list
    const before = mails.length;
    r = await call(P, '/auth/forgot-password', { employeeCode: '7002' });
    assert.strictEqual(r.status, 422); assert.strictEqual(r.json.code, 'NO_EMAIL');
    assert.match(r.json.message, /No valid email on the BioTime employee profile/);
    assert.strictEqual(mails.length, before);
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'reset-requests.log'), 'utf8').includes('\t7002'));

    // 7. SMTP login failure -> the person is told, and it falls back to the HR list
    smtpPassword = 'changed-by-google';
    fs.rmSync(files.RESET_CODES_FILE, { force: true });
    r = await call(P, '/auth/forgot-password', { employeeCode: '7001' });
    assert.strictEqual(r.status, 502); assert.strictEqual(r.json.code, 'EMAIL_FAILED'); assert.match(r.json.message, /HR has been notified/);
    assert.strictEqual(mails.length, before);
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'reset-requests.log'), 'utf8').includes('\t7001'));

    // 8. unknown code gets the same "no valid email" answer, and nothing is recorded for HR
    r = await call(P, '/auth/forgot-password', { employeeCode: '555555' }); assert.strictEqual(r.status, 422); assert.strictEqual(r.json.code, 'NO_EMAIL');
    assert.ok(!fs.readFileSync(path.join(__dirname, '..', 'reset-requests.log'), 'utf8').includes('555555'));

    console.log('forgot-password email tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); smtp.close(); bio.close();
  fs.rmSync(path.join(__dirname, '..', 'reset-requests.log'), { force: true });
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
}));
