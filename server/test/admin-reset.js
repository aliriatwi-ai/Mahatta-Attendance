'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
process.env.GEOFENCE_ENABLED = 'false';
// HR "forgot username or password": code is e-mailed to the fixed HR address, then HR sets a new password.
const http = require('http'), net = require('net'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-hr-'));
const files = { ADMINS_FILE: path.join(tmp, 'admins.json'), RESET_CODES_FILE: path.join(tmp, 'resets.json'), CREDENTIALS_FILE: path.join(tmp, 'c.json') };
Object.assign(process.env, files);
const store = require('../store');
store.admins.set('hr.manager', 'OldLongPass#1');

// ---- fake SMTP (AUTH LOGIN)
const mails = []; let smtpPassword = 'app-secret';
const smtp = net.createServer((sock) => {
  let inData = false, user = null, authStep = 0, ok = false, buf = '', rcpt = '';
  sock.on('error', () => {});
  sock.write('220 fake\r\n');
  sock.on('data', (d) => {
    buf += d.toString();
    if (inData) { if (buf.endsWith('\r\n.\r\n')) { mails.push({ raw: buf, rcpt }); buf = ''; inData = false; sock.write('250 queued\r\n'); } return; }
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (authStep === 1) { user = Buffer.from(line, 'base64').toString(); authStep = 2; sock.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (authStep === 2) { ok = Buffer.from(line, 'base64').toString() === smtpPassword && user === 'it@test'; authStep = 0; sock.write(ok ? '235 ok\r\n' : '535 bad\r\n'); continue; }
      if (/^EHLO/.test(line)) sock.write('250-fake\r\n250 AUTH LOGIN\r\n');
      else if (/^AUTH LOGIN/.test(line)) { authStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
      else if (/^MAIL FROM/.test(line)) sock.write(ok ? '250 ok\r\n' : '530 auth\r\n');
      else if (/^RCPT TO/.test(line)) { rcpt = line; sock.write('250 ok\r\n'); }
      else if (/^DATA/.test(line)) { inData = true; sock.write('354 go\r\n'); }
      else if (/^QUIT/.test(line)) sock.end('221 bye\r\n');
      else sock.write('250 ok\r\n');
    }
  });
});
const bodyOf = (m) => Buffer.from(m.raw.split('\r\n\r\n')[1].replace(/\r\n/g, '').replace(/\.$/, ''), 'base64').toString();

function call(port, method, p, { body, cookie, csrf = true } = {}) {
  return new Promise((resolve) => {
    const h = { 'Content-Type': 'application/json', ...(csrf ? { 'X-Requested-By': 'hr-page' } : {}), ...(cookie ? { Cookie: cookie } : {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    if (body) r.write(JSON.stringify(body)); r.end();
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

smtp.listen(0, async () => {
  const base = { ...process.env, BIOTIME_URL: 'http://127.0.0.1:9', BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 'sec',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_SECURE: 'false', SMTP_USER: 'it@test', SMTP_APP_PASSWORD: 'app-secret', HR_RESET_EMAIL: 'hr@mahatta.net' };
  const P = 3990, P2 = 3989;
  const srv = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: P } });
  const empty = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, PORT: P2, ADMINS_FILE: path.join(tmp, 'none.json') } });
  srv.stderr.on('data', () => {}); empty.stderr.on('data', () => {});
  await wait(900);
  try {
    // the login page shows where the code will go (masked)
    let r = await call(P, 'GET', '/admin/api/me'); assert.strictEqual(r.status, 401); assert.strictEqual(r.json.resetHint, 'h***@mahatta.net');

    // an HR session exists before the reset
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr.manager', password: 'OldLongPass#1' } });
    assert.strictEqual(r.status, 200); const oldCookie = r.headers['set-cookie'][0].split(';')[0];
    assert.strictEqual((await call(P, 'GET', '/admin/api/me', { cookie: oldCookie })).status, 200);

    // needs the anti-CSRF header
    r = await call(P, 'POST', '/admin/api/forgot', { body: {}, csrf: false }); assert.strictEqual(r.status, 403);

    // code is e-mailed to the FIXED HR address and lists the usernames
    r = await call(P, 'POST', '/admin/api/forgot', { body: {} });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.sentTo, 'h***@mahatta.net');
    assert.strictEqual(mails.length, 1); assert.ok(/RCPT TO:<hr@mahatta.net>/.test(mails[0].rcpt));
    const text = bodyOf(mails[0]); const code = text.match(/Reset code: (\d{8})/)[1];
    assert.ok(text.includes('hr.manager'), 'username listed for someone who forgot it');
    assert.ok(!fs.readFileSync(files.RESET_CODES_FILE, 'utf8').includes(code), 'code not stored in clear');

    // asking again at once is refused (no second e-mail)
    r = await call(P, 'POST', '/admin/api/forgot', { body: {} }); assert.strictEqual(r.status, 429); assert.strictEqual(mails.length, 1);

    // wrong code / wrong username / weak password are refused and change nothing
    r = await call(P, 'POST', '/admin/api/reset', { body: { username: 'hr.manager', code: code === '00000000' ? '11111111' : '00000000', newPassword: 'BrandNewPass#2' } }); assert.strictEqual(r.status, 400);
    r = await call(P, 'POST', '/admin/api/reset', { body: { username: 'someone.else', code, newPassword: 'BrandNewPass#2' } }); assert.strictEqual(r.status, 400);
    r = await call(P, 'POST', '/admin/api/reset', { body: { username: 'hr.manager', code, newPassword: 'short' } }); assert.strictEqual(r.status, 400);
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr.manager', password: 'OldLongPass#1' } }); assert.strictEqual(r.status, 200, 'old password still works');

    // right code -> new password
    r = await call(P, 'POST', '/admin/api/reset', { body: { username: 'HR.Manager', code, newPassword: 'BrandNewPass#2' } }); assert.strictEqual(r.status, 200);
    assert.strictEqual((await call(P, 'POST', '/admin/api/login', { body: { username: 'hr.manager', password: 'OldLongPass#1' } })).status, 401);
    r = await call(P, 'POST', '/admin/api/login', { body: { username: 'hr.manager', password: 'BrandNewPass#2' } }); assert.strictEqual(r.status, 200);
    const newCookie = r.headers['set-cookie'][0].split(';')[0];
    assert.strictEqual((await call(P, 'GET', '/admin/api/me', { cookie: newCookie })).status, 200, 'new session works');
    assert.strictEqual((await call(P, 'GET', '/admin/api/me', { cookie: oldCookie })).status, 401, 'sessions from before the reset are signed out');
    r = await call(P, 'POST', '/admin/api/reset', { body: { username: 'hr.manager', code, newPassword: 'Another#LongPass3' } }); assert.strictEqual(r.status, 400, 'code works only once');

    // e-mail failure -> honest error, and HR may retry straight away
    smtpPassword = 'changed';
    r = await call(P, 'POST', '/admin/api/forgot', { body: {} }); assert.ok([502, 429].includes(r.status));
    if (r.status === 429) { fs.rmSync(files.RESET_CODES_FILE, { force: true }); r = await call(P, 'POST', '/admin/api/forgot', { body: {} }); }
    assert.strictEqual(r.status, 502);
    smtpPassword = 'app-secret';
    r = await call(P, 'POST', '/admin/api/forgot', { body: {} }); assert.strictEqual(r.status, 200, 'retry allowed after a failed send');

    // no HR account yet -> tells you how to create one
    r = await call(P2, 'POST', '/admin/api/forgot', { body: {} }); assert.strictEqual(r.status, 409);

    console.log('HR credentials reset tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  srv.kill(); empty.kill(); smtp.close();
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
});
