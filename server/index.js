'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const store = require('./store');
const resets = require('./resets');
const devices = require('./devices');
const { sendMail } = require('./mailer');

// ---- minimal .env loader (no dependencies) ----
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const cfg = {
  port: Number(process.env.PORT || 3000),
  biotimeUrl: (process.env.BIOTIME_URL || '').replace(/\/+$/, ''),
  biotimeToken: process.env.BIOTIME_TOKEN || '',
  scheme: process.env.BIOTIME_AUTH_SCHEME || 'Token',
  sn: process.env.BIOTIME_TERMINAL_SN || '',
  secret: process.env.SESSION_SECRET || '',
  // Employee session: a token that lasts `idleMs` after the LAST request (sliding), and never longer than `maxMs` in total.
  idleMs: Number(process.env.SESSION_IDLE_MINUTES || 15) * 60 * 1000,
  maxMs: Number(process.env.SESSION_MAX_HOURS || process.env.SESSION_HOURS || 12) * 3600 * 1000,
  deviceBinding: (process.env.DEVICE_BINDING || 'true') !== 'false',
  // 'lock'    = the FIRST phone owns the account; any other phone is refused until HR resets it (default)
  // 'replace' = the NEWEST phone takes over; the previous phone is logged out on its next action
  devicePolicy: process.env.DEVICE_POLICY === 'replace' ? 'replace' : 'lock',
  clockSkewMs: Number(process.env.CLOCK_SKEW_SECONDS === undefined ? 120 : process.env.CLOCK_SKEW_SECONDS) * 1000,
  adminHours: Number(process.env.ADMIN_SESSION_HOURS || 8),
  adminLocalOnly: (process.env.ADMIN_LOCAL_ONLY || 'true') !== 'false',
  adminIps: (process.env.ADMIN_ALLOWED_IPS || '').split(',').map((s) => s.trim()).filter(Boolean),
  resetMinutes: Number(process.env.RESET_CODE_MINUTES || 15),
  healthCacheMs: Number(process.env.HEALTH_CACHE_SECONDS === undefined ? 30 : process.env.HEALTH_CACHE_SECONDS) * 1000,
  biotimeTimeoutMs: Number(process.env.BIOTIME_TIMEOUT_SECONDS || 15) * 1000,
  hrResetEmail: (process.env.HR_RESET_EMAIL || 'hr@mahatta.net').trim(),
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 465),
    secure: (process.env.SMTP_SECURE || 'true') !== 'false',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_APP_PASSWORD || process.env.SMTP_PASSWORD || '',
    from: process.env.SMTP_FROM || (process.env.SMTP_USER ? `Mahatta Attendance <${process.env.SMTP_USER}>` : ''),
  },
  geo: {
    enabled: process.env.GEOFENCE_ENABLED !== 'false',
    sites: [],   // filled in below from GEOFENCE_SITES (several places) or GEOFENCE_LATITUDE/LONGITUDE (one place)
    maxAccuracy: Number(process.env.MAX_LOCATION_ACCURACY_METERS || 50),
    maxAgeMs: Number(process.env.LOCATION_MAX_AGE_SECONDS || 180) * 1000,
  },
  pwField: process.env.SELF_PASSWORD_FIELD || 'self_password',
  // 'local'         = passwords kept by this server (set by HR on the /admin page)  [default]
  // 'biotime-login' = BioTime itself checks the password through a login endpoint
  // 'field'         = read the password from an employee field (only if your BioTime returns one)
  authMode: process.env.AUTH_MODE || 'local',
  loginPath: process.env.BIOTIME_LOGIN_PATH || '/jwt-api-token-auth/',
  loginUserField: process.env.BIOTIME_LOGIN_USER_FIELD || 'username',
  loginPassField: process.env.BIOTIME_LOGIN_PASS_FIELD || 'password',
};

for (const k of ['biotimeUrl', 'biotimeToken', 'sn', 'secret']) {
  if (!cfg[k] || cfg[k] === 'change-me') {
    console.error(`Missing/placeholder setting for ${k}. Fill in server/.env first.`);
    process.exit(1);
  }
}

// Allowed punch places: GEOFENCE_SITES="Name,lat,lon,radius; Name2,lat,lon,radius"  or the single GEOFENCE_LATITUDE/LONGITUDE.
if (cfg.geo.enabled) {
  const defaultRadius = Number(process.env.GEOFENCE_RADIUS_METERS || 100);
  try {
    if (process.env.GEOFENCE_SITES && process.env.GEOFENCE_SITES.trim()) {
      cfg.geo.sites = lib.parseSites(process.env.GEOFENCE_SITES, defaultRadius);
    } else if (process.env.GEOFENCE_LATITUDE && process.env.GEOFENCE_LONGITUDE) {
      cfg.geo.sites = lib.parseSites(`Workplace,${process.env.GEOFENCE_LATITUDE},${process.env.GEOFENCE_LONGITUDE},${defaultRadius}`, defaultRadius);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  if (!cfg.geo.sites.length) {
    console.error('Location check is ON but no workplace is set in server/.env.');
    console.error('Add GEOFENCE_LATITUDE / GEOFENCE_LONGITUDE (one place) or GEOFENCE_SITES (several places), or set GEOFENCE_ENABLED=false to allow punching from anywhere.');
    process.exit(1);
  }
}

const bt = require('./biotime')(cfg);
const limiter = lib.createLimiter(5, 10 * 60 * 1000);          // 5 bad logins / 10 min
const forgotLimiter = lib.createLimiter(10, 60 * 60 * 1000);   // 10 forgot-password taps / hour / ip
const codeLimiter = lib.createLimiter(20, 15 * 60 * 1000);       // 20 bad logins / 15 min for one code, from ANY address
const hrForgotLimiter = lib.createLimiter(5, 60 * 60 * 1000);  // 5 HR reset e-mails / hour / ip
const DUMMY_HASH = lib.hashPassword('dummy'); // used so an unknown HR username takes as long as a known one
const dataDir = path.join(__dirname, 'data');
const resetLog = path.join(__dirname, 'reset-requests.log');

// ------------------------------------------------------------------ helpers
function send(res, status, obj, extra = {}) {
  // No CORS headers on purpose: only the mobile app (not a web page in a browser) talks to this API.
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Server-Time': String(Date.now()), // the app compares this with the phone's clock
    ...extra,
  };
  if (res.renewedToken) headers['X-Renewed-Token'] = res.renewedToken; // sliding inactivity window
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '', done = false;
    const fail = (status, message) => { if (!done) { done = true; reject(Object.assign(new Error(message), { status })); } };
    req.on('data', (c) => {
      if (done) return;                         // after a refusal the rest of the upload is simply ignored
      data += c;
      if (data.length > 20000) { data = ''; fail(413, 'The request is too large.'); }
    });
    req.on('end', () => {
      if (done) return;
      try {
        const v = data ? JSON.parse(data) : {};
        done = true;
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); // only a JSON object is accepted
      } catch { fail(400, 'The request is not valid JSON.'); }
    });
    req.on('error', () => fail(400, 'Bad request.'));
  });
}

// Behind a Cloudflare Tunnel every request arrives from this same PC (127.0.0.1). The real visitor address is in the
// Cf-Connecting-Ip header, which we believe ONLY when the request really came from this PC (i.e. from cloudflared).
const isLoopback = (a) => a === '127.0.0.1' || a === '::1';
const clientIp = (req) => {
  const raw = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const cf = req.headers['cf-connecting-ip'];
  return isLoopback(raw) && typeof cf === 'string' && cf.trim() ? cf.trim().slice(0, 64) : raw;
};
// Did this request come in from the internet through Cloudflare / a proxy? (Cloudflare always adds these headers.)
const fromInternet = (req) => !!(req.headers['cf-connecting-ip'] || req.headers['cf-ray'] || req.headers['x-forwarded-for']);
const nameOf = (e) => e.full_name || [e.first_name, e.last_name].filter(Boolean).join(' ') || String(e.emp_code);
const textOf = (v, ...keys) => {
  if (v && typeof v === 'object') for (const k of keys) if (v[k]) return String(v[k]);
  return null;
};
const deptOf = (e) => textOf(e.department, 'dept_name', 'name') || 'Department';
const positionOf = (e) => textOf(e.position, 'position_name', 'name') || 'Employee';

function audit(who, action, target) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.appendFileSync(path.join(dataDir, 'audit.log'), `${new Date().toISOString()}\t${lib.cleanLog(who)}\t${lib.cleanLog(action)}\t${lib.cleanLog(target)}\n`);
  } catch (e) { console.error('audit write failed:', e.message); }
}

// ------------------------------------------------------------------ employee: login
const GENERIC_LOGIN_ERROR = 'Invalid employee code or password.';

/** The phone identifies itself with a fingerprint string; only its hash is ever stored or compared. */
function parseDevice(d) {
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || d.id.length < 8 || d.id.length > 300) return null;
  return { hash: lib.sha256(d.id), model: typeof d.model === 'string' ? d.model : '', os: typeof d.os === 'string' ? d.os : '' };
}
function deviceHashFromHeader(req) {
  const raw = req.headers['x-device-id'];
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 900) return null;
  try { const id = decodeURIComponent(raw); return id.length >= 8 && id.length <= 300 ? lib.sha256(id) : null; } catch { return null; }
}

async function login(req, res) {
  const { employeeCode, password, device } = await readJson(req);
  if (typeof employeeCode !== 'string' || typeof password !== 'string' || !employeeCode.trim() || !password) {
    return send(res, 400, { message: 'Enter your employee code and password.' });
  }
  const code = employeeCode.trim();
  const ip = clientIp(req);

  // Anything that is not a plain employee code is refused here and never reaches BioTime or a file lookup.
  // It counts as a failed attempt, so a scanner trying payloads is slowed down.
  const wellFormed = lib.isEmployeeCode(code) && password.length <= 200;
  const key = `${wellFormed ? code : 'malformed'}|${ip}`;
  if (limiter.blocked(key)) return send(res, 429, { message: 'Too many attempts. Try again in a few minutes.' });
  if (!wellFormed) { limiter.fail(key); return send(res, 401, { message: GENERIC_LOGIN_ERROR }); }
  if (codeLimiter.blocked(code)) return send(res, 429, { message: 'Too many attempts for this account. Try again in a few minutes.' });

  const dev = parseDevice(device);
  if (cfg.deviceBinding && !dev) {
    return send(res, 400, { code: 'DEVICE_REQUIRED', message: 'This version of the app is out of date. Please update the app and try again.' });
  }

  let emp;
  try { emp = await bt.findEmployee(code); }
  catch (e) {
    console.error('login lookup failed:', e.message);
    return send(res, 502, { message: 'Cannot reach BioTime. Contact IT.' });
  }

  let ok = false;
  if (!emp) {
    await lib.checkPasswordAsync(password, DUMMY_HASH); // an unknown code takes as long as a known one
  } else if (cfg.authMode === 'local') {
    const rec = store.get(String(emp.emp_code));
    if (!rec) {
      await lib.checkPasswordAsync(password, DUMMY_HASH);
      console.error(`Employee ${code} exists in BioTime but has no app password. HR must set one on the /admin page.`);
      return send(res, 409, { message: 'No app password has been set for this account. Contact HR.' });
    }
    ok = await lib.checkPasswordAsync(password, rec);
  } else if (cfg.authMode === 'field') {
    const stored = emp[cfg.pwField];
    if (stored === undefined || stored === null || stored === '') {
      console.error(`Employee ${code} has no "${cfg.pwField}". Available fields: ${Object.keys(emp).join(', ')}`);
      return send(res, 409, { message: 'No self-service password is set for this employee. Contact HR/IT.' });
    }
    try { ok = lib.verifyPassword(password, stored); }
    catch { return send(res, 501, { message: 'Password format not supported by the server. Contact IT.' }); }
  } else {
    try {
      const r = await fetch(cfg.biotimeUrl + cfg.loginPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: AbortSignal.timeout(cfg.biotimeTimeoutMs),
        body: JSON.stringify({ [cfg.loginUserField]: String(emp.emp_code), [cfg.loginPassField]: password }),
      });
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch {}
      ok = r.ok && !!(j && (j.token || j.access || j.key));
      if (!ok && r.status !== 400 && r.status !== 401 && r.status !== 403) {
        console.error(`BioTime login endpoint ${cfg.loginPath} answered ${r.status}.`);
        return send(res, 502, { message: 'Cannot verify password with BioTime. Contact IT.' });
      }
    } catch (e) {
      console.error('login request failed:', e.message);
      return send(res, 502, { message: 'Cannot reach BioTime. Contact IT.' });
    }
  }

  if (!ok) {
    limiter.fail(key);
    codeLimiter.fail(code);
    return send(res, 401, { message: GENERIC_LOGIN_ERROR });
  }
  limiter.reset(key);

  // One account = one phone. The first phone that logs in is linked; any other phone is refused until HR resets the link.
  const empCode = String(emp.emp_code);
  if (cfg.deviceBinding) {
    const bound = devices.get(empCode);
    if (!bound) {
      devices.bind(empCode, dev.hash, dev.model, dev.os);
      audit(`employee:${empCode}`, 'device-linked', dev.model || '-');
    } else if (bound.hash !== dev.hash && cfg.devicePolicy === 'replace') {
      devices.bind(empCode, dev.hash, dev.model, dev.os);   // the old phone's session stops working at once
      audit(`employee:${empCode}`, 'device-replaced', dev.model || '-');
    } else if (bound.hash !== dev.hash) {
      audit(`employee:${empCode}`, 'login-blocked-other-device', dev.model || '-');
      return send(res, 403, { code: 'DEVICE_MISMATCH', message: 'This account is linked to another phone. Ask HR to reset your device link, then log in again.' });
    }
  }

  const claims = { role: 'employee', code: empCode, did: dev ? dev.hash : null, maxExp: Date.now() + cfg.maxMs };
  const token = lib.signToken(claims, cfg.secret, Math.min(cfg.idleMs, cfg.maxMs));
  send(res, 200, {
    token,
    sessionIdleMinutes: cfg.idleMs / 60000,
    employee: {
      id: String(emp.id),
      employeeCode: empCode,
      name: nameOf(emp),
      department: deptOf(emp),
      designation: positionOf(emp),
    },
  });
}

const smtpReady = () => !!(cfg.smtp.host && cfg.smtp.from && (process.env.MAIL_DRY_RUN_FILE || cfg.smtp.pass));
const looksLikeEmail = (v) => typeof v === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v.trim());

const NO_EMAIL_MESSAGE = 'No valid email on the BioTime employee profile. Please contact HR to add your email or to reset your password.';

/**
 * "Forgot password":
 *  - employee exists in BioTime AND has a valid email there  -> a 6-digit code is emailed to that address
 *  - no valid email on the BioTime profile                   -> the person is told so, and HR is notified
 *  - the email cannot be sent (service down)                 -> the person is told so, and HR is notified
 * (An unknown employee code gets the same "no valid email" message, so the message alone does not prove a code exists.)
 */
async function forgot(req, res) {
  const { employeeCode } = await readJson(req);
  const code = typeof employeeCode === 'string' ? employeeCode.trim() : '';
  if (!code) return send(res, 400, { message: 'Please enter your employee code.' });
  if (!lib.isEmployeeCode(code)) return send(res, 400, { code: 'INVALID_CODE', message: 'The employee code can only contain letters, numbers, - and _.' });

  const ip = clientIp(req);
  if (forgotLimiter.blocked(ip)) return send(res, 429, { message: 'Too many requests. Please try again later.' });
  forgotLimiter.fail(ip);

  const tellHr = () => { try { fs.appendFileSync(resetLog, `${new Date().toISOString()}\t${code}\n`); } catch {} };

  let emp = null;
  try { emp = await bt.findEmployee(code); }
  catch (e) {
    console.error('forgot lookup failed:', e.message);
    return send(res, 502, { message: 'Cannot reach BioTime. Contact IT.' });
  }

  if (!emp || !looksLikeEmail(emp.email)) {
    if (emp) {
      console.error(`Employee ${code}: no valid email on the BioTime employee profile. Added to the HR list.`);
      tellHr();
    }
    return send(res, 422, { code: 'NO_EMAIL', message: NO_EMAIL_MESSAGE });
  }

  if (!smtpReady()) {
    console.error(`Employee ${code}: SMTP is not configured in server/.env. Added to the HR list.`);
    tellHr();
    return send(res, 502, { code: 'EMAIL_NOT_CONFIGURED', message: 'The email service is not set up on the server. HR has been notified and will reset your password.' });
  }

  const value = resets.issue(cfg.secret, String(emp.emp_code), cfg.resetMinutes);
  if (value === null) return send(res, 200, { ok: true }); // a code was sent a moment ago; do not send another

  try {
    await sendMail(cfg.smtp, {
      to: emp.email.trim(),
      subject: 'Mahatta Attendance - password reset code',
      text: `Hello ${nameOf(emp)},\n\nYour password reset code is: ${value}\n\nIt expires in ${cfg.resetMinutes} minutes. Enter it in the app together with your new password.\n\nIf you did not ask for this, ignore this email; your password has not changed.\n\nMahatta Attendance`,
    });
  } catch (e) {
    console.error(`Reset email to employee ${code} failed:`, e.message);
    resets.clear(String(emp.emp_code));
    tellHr();
    return send(res, 502, { code: 'EMAIL_FAILED', message: 'We could not send the email right now. HR has been notified and will reset your password.' });
  }
  audit('employee-self', 'reset-code-emailed', String(emp.emp_code));
  send(res, 200, { ok: true });
}

/** Employee types the emailed code + a new password. */
async function resetPassword(req, res) {
  const { employeeCode, code, newPassword } = await readJson(req);
  const emp = typeof employeeCode === 'string' ? employeeCode.trim() : '';
  if (!lib.isEmployeeCode(emp) || !/^\d{6}$/.test(String(typeof code === 'string' ? code.trim() : ''))) {
    return send(res, 400, { message: 'Enter your employee code and the 6-digit code from the email.' });
  }
  const problem = lib.passwordProblem(newPassword, emp);
  if (problem) return send(res, 400, { message: problem });
  if (cfg.authMode !== 'local') return send(res, 501, { message: 'Password reset is not available. Contact HR.' });

  const key = `reset|${emp}|${clientIp(req)}`;
  if (limiter.blocked(key)) return send(res, 429, { message: 'Too many attempts. Try again in a few minutes.' });

  if (!resets.consume(cfg.secret, emp, code)) {
    limiter.fail(key);
    return send(res, 400, { message: 'Invalid or expired code. Request a new one.' });
  }
  limiter.reset(key);
  store.set(emp, newPassword);
  audit('employee-self', 'password-reset', emp);
  send(res, 200, { ok: true });
}

// ------------------------------------------------------------------ employee: attendance
/**
 * Checks the employee's token and phone. Returns the session, or sends the error itself and returns null.
 * On success the response carries a fresh token (X-Renewed-Token), so the session ends after
 * SESSION_IDLE_MINUTES without any request, or SESSION_MAX_HOURS in total.
 */
function requireEmployee(req, res) {
  const fail = (status, code, message) => { send(res, status, { code, message }); return null; };
  const idleMin = Math.round(cfg.idleMs / 60000 * 10) / 10;

  const r = lib.inspectSession((req.headers.authorization || '').replace(/^Bearer\s+/i, ''), cfg.secret);
  if (!r.ok) {
    if (r.reason !== 'expired') return fail(401, 'SESSION_INVALID', 'Your session is not valid. Please log in again.');
    const endedByLimit = r.data && r.data.maxExp && Date.now() >= r.data.maxExp;   // the total time limit, not inactivity
    return endedByLimit
      ? fail(401, 'SESSION_EXPIRED', 'Your session has ended. Please log in again.')
      : fail(401, 'SESSION_EXPIRED', `You were logged out after ${idleMin} minutes of inactivity. Please log in again.`);
  }
  const s = r.data;
  if (s.role !== 'employee' || !lib.isEmployeeCode(s.code)) return fail(401, 'SESSION_INVALID', 'Your session is not valid. Please log in again.');
  if (s.maxExp && Date.now() > s.maxExp) return fail(401, 'SESSION_EXPIRED', 'Your session has ended. Please log in again.');

  if (cfg.deviceBinding) {
    const did = deviceHashFromHeader(req);
    if (!did || did !== s.did) return fail(403, 'DEVICE_MISMATCH', 'This session does not belong to this phone. Please log in again.');
    const bound = devices.get(s.code);
    if (!bound) return fail(401, 'DEVICE_RESET', 'Your device link was reset. Please log in again.');
    if (bound.hash !== did) return fail(403, 'DEVICE_MISMATCH', 'This account is linked to another phone. Ask HR to reset your device link.');
  }

  const left = s.maxExp ? s.maxExp - Date.now() : cfg.idleMs;
  res.renewedToken = lib.signToken({ role: 'employee', code: s.code, did: s.did, maxExp: s.maxExp }, cfg.secret, Math.max(1000, Math.min(cfg.idleMs, left)));
  return s;
}

const emptyDay = (day) => ({ id: day, date: day, punchIn: null, punchOut: null, status: 'NOT_STARTED' });

async function todayRecord(code) {
  const day = lib.dateStr();
  const punches = await bt.getPunches(code, `${day} 00:00:00`, `${day} 23:59:59`);
  return lib.buildDays(punches, 'latest').find((r) => r.date === day) || emptyDay(day);
}

async function attendanceToday(req, res) {
  const s = requireEmployee(req, res);
  if (!s) return;
  try { send(res, 200, await todayRecord(s.code)); }
  catch (e) {
    console.error('today failed:', e.message);
    send(res, 502, { message: 'Cannot read attendance from BioTime.' });
  }
}

async function attendanceHistory(req, res) {
  const s = requireEmployee(req, res);
  if (!s) return;
  try {
    // ?days=7 | 14 | 30 | 90 ... (today counts as day 1). Default 30, at most 92.
    const asked = parseInt(new URL(req.url, 'http://x').searchParams.get('days'), 10);
    const days = Math.min(92, Math.max(1, Number.isFinite(asked) ? asked : 30));
    const from = lib.dateStr(lib.addDays(new Date(), -(days - 1)));
    const punches = await bt.getPunches(s.code, `${from} 00:00:00`, `${lib.dateStr()} 23:59:59`);
    send(res, 200, lib.buildDays(punches));
  } catch (e) {
    console.error('history failed:', e.message);
    send(res, 502, { message: 'Cannot read attendance from BioTime.' });
  }
}

async function punch(req, res) {
  const s = requireEmployee(req, res);
  if (!s) return;

  const { state, location, clientTime } = await readJson(req);

  // The recorded time is ALWAYS the server's clock, never the phone's. This check also refuses a phone whose date/time
  // has been changed, so a wrong clock is noticed instead of silently ignored.
  if (cfg.clockSkewMs > 0) {
    if (typeof clientTime !== 'number' || !Number.isFinite(clientTime)) {
      return send(res, 400, { code: 'CLIENT_TIME_REQUIRED', message: 'This version of the app is out of date. Please update the app and try again.' });
    }
    const skew = clientTime - Date.now();
    if (Math.abs(skew) > cfg.clockSkewMs) {
      audit(`employee:${s.code}`, 'punch-blocked-clock', `${Math.round(skew / 1000)}s`);
      return send(res, 422, { code: 'CLOCK_WRONG', message: 'The date and time on your phone are wrong. Turn on "Set automatically" for date and time in your phone settings, then try again.' });
    }
  }

  if (state !== undefined && state !== '0' && state !== '1') return send(res, 400, { message: 'Invalid punch type.' });

  // Workplace check. The server decides; the app only reports what the phone's GPS says.
  let atSite = null;
  if (cfg.geo.enabled) {
    const chk = lib.checkLocation(location, cfg.geo);
    if (!chk.ok) {
      if (chk.code === 'OUTSIDE_RANGE' || chk.code === 'MOCK_LOCATION') {
        audit(`employee:${s.code}`, `punch-blocked-${chk.code.toLowerCase()}`, chk.distance !== undefined ? `${Math.round(chk.distance)}m` : '-');
      }
      return send(res, chk.status, { message: chk.message, code: chk.code });
    }
    atSite = chk.site;
  }

  // Every press is recorded, nothing is refused. The person chooses IN ('0') or OUT ('1') in the app.
  // (Old apps that send no choice get the automatic rule: after an IN the next press is OUT, otherwise IN.)
  // If BioTime cannot be read, the punch is still taken and the problem is logged.
  let before = emptyDay(lib.dateStr());
  let known = true;
  try { before = await todayRecord(s.code); }
  catch (e) { known = false; console.error('Could not read today from BioTime, using the requested punch type:', e.message); }
  const next = state || (known && before.status === 'PUNCHED_IN' ? '1' : '0');

  const stamp = lib.biotimeTimestamp();
  try { await bt.sendPunch(s.code, next, stamp); }
  catch (e) {
    console.error('Punch failed:', e.message);
    // After a timeout BioTime may still have recorded it, so do not tell the person to just press again.
    const slow = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return send(res, 502, { message: slow ? 'BioTime did not answer in time. Check today\'s card before trying again.' : 'BioTime rejected the punch.' });
  }

  const iso = lib.toIso(stamp);
  if (atSite) audit(`employee:${s.code}`, next === '0' ? 'punch-in-at' : 'punch-out-at', atSite);
  // Only the field that was pressed changes; the other one keeps its time.
  const record = next === '0'
    ? { ...before, punchIn: iso, status: 'PUNCHED_IN' }
    : { ...before, punchOut: iso, status: 'PUNCHED_OUT' };
  send(res, 200, { punchTime: iso, type: next === '0' ? 'IN' : 'OUT', record });
}

// ------------------------------------------------------------------ HR admin
const COOKIE = 'hr_session';

function adminIpAllowed(req) {
  if (cfg.adminLocalOnly && fromInternet(req)) return false; // the HR page is never served to the internet
  if (!cfg.adminIps.length) return true;
  const ip = clientIp(req);
  return cfg.adminIps.some((p) => ip === p || ip.startsWith(p));
}

function adminSession(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  const s = m ? lib.readSession(decodeURIComponent(m[1]), cfg.secret) : null;
  if (!(s && s.role === 'admin' && s.user)) return null;
  const rec = store.admins.get(s.user);
  if (!rec || (rec.updated && Date.parse(rec.updated) > s.iat)) return null; // account removed, or password changed after this login
  return s;
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=${maxAge}`;

async function adminLogin(req, res) {
  const { username, password } = await readJson(req);
  const u = String(username || '').trim().toLowerCase().slice(0, 64);
  const key = `admin|${u}|${clientIp(req)}`;
  if (limiter.blocked(key)) return send(res, 429, { message: 'Too many attempts. Try again in a few minutes.' });

  const rec = store.admins.get(u);
  const ok = rec ? await lib.checkPasswordAsync(String(password || ''), rec) : (await lib.checkPasswordAsync('x', DUMMY_HASH), false);
  if (!ok) {
    limiter.fail(key);
    audit(u || '?', 'admin-login-failed', clientIp(req));
    return send(res, 401, { message: 'Invalid username or password.' });
  }
  limiter.reset(key);
  audit(u, 'admin-login', clientIp(req));
  const token = lib.signSession({ role: 'admin', user: u }, cfg.secret, cfg.adminHours);
  send(res, 200, { user: u }, { 'Set-Cookie': cookie(encodeURIComponent(token), cfg.adminHours * 3600) });
}

const maskEmail = (e) => e.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
const ADMIN_RESET_KEY = '__hr_admin__';

/** HR forgot username/password: e-mail a one-time code to the fixed HR mailbox (HR_RESET_EMAIL). */
async function adminForgot(req, res) {
  const ip = clientIp(req);
  if (hrForgotLimiter.blocked(ip)) return send(res, 429, { message: 'Too many requests. Try again later.' });
  hrForgotLimiter.fail(ip);

  if (store.admins.count() === 0) {
    return send(res, 409, { message: 'No HR account exists yet. On the server PC run: node tools\\create-admin.js <username>' });
  }
  if (!smtpReady()) {
    console.error('HR reset requested but SMTP is not configured in server/.env.');
    return send(res, 502, { message: 'E-mail is not set up on the server. Ask IT to fill the SMTP settings.' });
  }

  const value = resets.issue(cfg.secret, ADMIN_RESET_KEY, cfg.resetMinutes, 60000, 8);
  if (value === null) return send(res, 429, { message: 'A code was just sent. Please wait a minute before asking again.' });

  const users = Object.keys(store.admins.all()).join(', ');
  try {
    await sendMail(cfg.smtp, {
      to: cfg.hrResetEmail,
      subject: 'Mahatta HR page - credentials reset code',
      text: `Someone asked to reset the HR page credentials.\n\nReset code: ${value}\n\nIt expires in ${cfg.resetMinutes} minutes.\nHR usernames on this server: ${users}\n\nOpen the HR page, choose "Forgot username or password?", enter your username, this code and a new password.\n\nIf this was not you, ignore this email; nothing has changed.`,
    });
  } catch (e) {
    console.error('HR reset email failed:', e.message);
    resets.clear(ADMIN_RESET_KEY); // let HR try again straight away
    return send(res, 502, { message: 'The e-mail could not be sent. Ask IT to check the server SMTP settings.' });
  }
  audit('hr-page', 'admin-reset-code-emailed', ip);
  send(res, 200, { ok: true, sentTo: maskEmail(cfg.hrResetEmail) });
}

/** HR types: username + the emailed code + a new password. */
async function adminReset(req, res) {
  const { username, code, newPassword } = await readJson(req);
  const u = String(username || '').trim().toLowerCase().slice(0, 64);
  const pw = typeof newPassword === 'string' ? newPassword : '';
  if (!u || !/^\d{8}$/.test(String(code || '').trim())) return send(res, 400, { message: 'Enter your username and the 8-digit code from the email.' });
  if (pw.length < 10 || pw.length > 100) return send(res, 400, { message: 'The new password must be 10 to 100 characters.' });

  const key = `adminreset|${clientIp(req)}`;
  if (limiter.blocked(key)) return send(res, 429, { message: 'Too many attempts. Try again in a few minutes.' });

  if (!store.admins.get(u) || !resets.consume(cfg.secret, ADMIN_RESET_KEY, code)) {
    limiter.fail(key);
    return send(res, 400, { message: 'Invalid username or code, or the code has expired.' });
  }
  limiter.reset(key);
  store.admins.set(u, pw);
  audit(u, 'admin-password-reset-by-email', clientIp(req));
  send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
}

const adminHandlers = {
  'POST /admin/api/forgot': adminForgot,
  'POST /admin/api/reset': adminReset,
  'POST /admin/api/login': adminLogin,

  'POST /admin/api/logout': async (req, res) => send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) }),

  'GET /admin/api/me': async (req, res) => {
    const s = adminSession(req);
    if (!s) return send(res, 401, { message: 'Not logged in.', setupNeeded: store.admins.count() === 0, resetHint: maskEmail(cfg.hrResetEmail) });
    send(res, 200, { user: s.user });
  },

  // The list HR sees: every employee in BioTime + whether they already have an app password.
  'GET /admin/api/employees': async (req, res, s, url) => {
    try {
      const list = await bt.listEmployees(url.searchParams.get('refresh') === '1');
      const creds = store.all();
      const phones = devices.all();
      const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
      const rows = list.map((e) => {
        const c = has(creds, String(e.emp_code)) ? creds[String(e.emp_code)] : null;
        const d = has(phones, String(e.emp_code)) ? phones[String(e.emp_code)] : null;
        return {
          code: String(e.emp_code),
          name: nameOf(e),
          department: deptOf(e),
          position: positionOf(e),
          hasPassword: !!c,
          passwordUpdated: c ? c.updated : null,
          device: d ? { model: d.model || 'Unknown phone', boundAt: d.boundAt } : null,
        };
      }).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      send(res, 200, { employees: rows });
    } catch (e) {
      console.error('admin employees failed:', e.message);
      send(res, 502, { message: 'Cannot read employees from BioTime.' });
    }
  },

  // "Forgot password" taps from the app that HR has not handled yet.
  'GET /admin/api/requests': async (req, res) => {
    let lines = [];
    try { lines = fs.readFileSync(resetLog, 'utf8').split(/\r?\n/).filter(Boolean); } catch {}
    const latest = {};
    for (const l of lines) { const [at, code] = l.split('\t'); if (code) latest[code] = at; }
    const creds = store.all();
    const pending = Object.entries(latest)
      .filter(([code, at]) => !(creds[code] && creds[code].updated > at))
      .map(([code, at]) => ({ code, requestedAt: at }))
      .sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1))
      .slice(0, 50);
    send(res, 200, { requests: pending });
  },
};

async function adminSetPassword(req, res, s, code) {
  if (!lib.isEmployeeCode(code)) return send(res, 400, { message: 'Invalid employee code.' });
  let emp;
  try { emp = await bt.findEmployee(code); }
  catch (e) { console.error('admin lookup failed:', e.message); return send(res, 502, { message: 'Cannot reach BioTime.' }); }
  if (!emp) return send(res, 404, { message: `Employee ${code} was not found in BioTime. Create it there first.` });

  const body = await readJson(req);
  let pw = typeof body.password === 'string' ? body.password : '';
  const generated = !pw;
  if (generated) pw = lib.randomPassword();
  else { const problem = lib.passwordProblem(pw, code); if (problem) return send(res, 400, { message: problem }); }

  store.set(String(emp.emp_code), pw);
  audit(s.user, generated ? 'set-password-generated' : 'set-password-typed', String(emp.emp_code));
  send(res, 200, { code: String(emp.emp_code), name: nameOf(emp), password: pw, generated });
}

/** HR "Reset device": the employee can then log in from a new phone (which becomes the linked one). */
async function adminResetDevice(req, res, s, code) {
  if (!lib.isEmployeeCode(code)) return send(res, 400, { message: 'Invalid employee code.' });
  const had = devices.reset(code);
  audit(s.user, 'device-reset', code);
  send(res, 200, { ok: true, hadDevice: had });
}

async function handleAdmin(req, res, url, method) {
  if (!adminIpAllowed(req)) return send(res, 403, { message: 'Not allowed from this address.' });

  const key = `${method} ${url.pathname}`;
  const pwMatch = method === 'POST' && url.pathname.match(/^\/admin\/api\/employees\/([^/]+)\/password$/);
  const devMatch = method === 'POST' && url.pathname.match(/^\/admin\/api\/employees\/([^/]+)\/device-reset$/);
  const handler = adminHandlers[key];
  if (!handler && !pwMatch && !devMatch) return send(res, 404, { message: 'Not found' });

  // Anti-CSRF: browsers cannot add this header from another website without our permission.
  if (method === 'POST' && req.headers['x-requested-by'] !== 'hr-page') return send(res, 403, { message: 'Blocked.' });

  const open = ['POST /admin/api/login', 'POST /admin/api/logout', 'GET /admin/api/me', 'POST /admin/api/forgot', 'POST /admin/api/reset'].includes(key);
  let s = null;
  if (!open) {
    s = adminSession(req);
    if (!s) return send(res, 401, { message: 'Please log in again.' });
  }
  if (pwMatch) return adminSetPassword(req, res, s, decodeURIComponent(pwMatch[1]));
  if (devMatch) return adminResetDevice(req, res, s, decodeURIComponent(devMatch[1]));
  return handler(req, res, s, url);
}

// The HR page itself: three static files, served with a strict Content-Security-Policy.
const STATIC = {
  '/admin': ['index.html', 'text/html; charset=utf-8'],
  '/admin/': ['index.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin/style.css': ['style.css', 'text/css; charset=utf-8'],
};

function serveStatic(req, res, pathname) {
  if (!adminIpAllowed(req)) { res.writeHead(403); return res.end('Not allowed from this address.'); }
  const [file, type] = STATIC[pathname];
  fs.readFile(path.join(__dirname, 'admin', file), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(data);
  });
}

// ------------------------------------------------------------------ routing
let deepHealth = { at: 0, ok: false };
const routes = {
  'POST /auth/login': login,
  'POST /auth/forgot-password': forgot,
  'POST /auth/reset-password': resetPassword,
  // The app calls this quietly while the person is using the screen, so the inactivity window is renewed.
  'GET /session/ping': async (req, res) => { if (requireEmployee(req, res)) send(res, 200, { ok: true }); },
  'GET /attendance/today': attendanceToday,
  'GET /attendance/history': attendanceHistory,
  'POST /attendance/punch': punch,
  // Is the server itself up?
  'GET /health': async (_q, res) => send(res, 200, { ok: true }),
  // Is the server up AND can it use BioTime? (for uptime monitors). Answer is cached for a few seconds so
  // frequent checks, or someone hammering the address, cannot load BioTime. Only ok / not ok is revealed.
  'GET /health/full': async (_q, res) => {
    if (Date.now() - deepHealth.at >= cfg.healthCacheMs) {
      try { await bt.ping(); deepHealth = { at: Date.now(), ok: true }; }
      catch (e) { console.error('Health check: BioTime is not usable:', e.message); deepHealth = { at: Date.now(), ok: false }; }
    }
    send(res, deepHealth.ok ? 200 : 503, { ok: deepHealth.ok });
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/admin')) {
      if (req.method === 'GET' && STATIC[url.pathname]) return serveStatic(req, res, url.pathname);
      return await handleAdmin(req, res, url, req.method);
    }
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { message: 'Not found' });
    await handler(req, res);
  } catch (e) {
    if (e && e.status) return send(res, e.status, { message: e.message }, { Connection: 'close' }); // 400 / 413 for bad input
    console.error(e);
    send(res, 500, { message: 'Server error' });
  }
});
server.headersTimeout = 15000;   // a client must send its headers within 15 s
server.requestTimeout = 30000;   // and the whole request within 30 s
server.keepAliveTimeout = 5000;
server.listen(cfg.port, '0.0.0.0', () => {
  console.log(`Mahatta server listening on :${cfg.port}`);
  if (cfg.geo.enabled) {
    console.log(`Location check: ON, ${cfg.geo.sites.length} place(s), GPS accuracy up to ${cfg.geo.maxAccuracy} m`);
    for (const x of cfg.geo.sites) console.log(`   - ${x.name}: within ${x.radius} m`);
  } else {
    console.log('Location check: OFF (anyone can punch from anywhere)');
  }
  console.log(`Session: ${cfg.idleMs / 60000} min inactivity limit, ${cfg.maxMs / 3600000} h maximum. Phone linking: ${cfg.deviceBinding ? 'ON (' + cfg.devicePolicy + ')' : 'OFF'}. Clock check: ${cfg.clockSkewMs > 0 ? 'ON (' + cfg.clockSkewMs / 1000 + ' s)' : 'OFF'}`);
  console.log(`HR page:  http://<this-pc-ip>:${cfg.port}/admin` + (store.admins.count() === 0 ? '   (no HR account yet: run  node tools/create-admin.js <username>)' : ''));
});
