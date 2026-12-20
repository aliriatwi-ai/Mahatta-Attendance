'use strict';
const crypto = require('crypto');

// ---------- password verification ----------
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab); // keep timing roughly constant
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Checks a typed password against what BioTime stores.
 * Supports Django-style hashes (pbkdf2_sha256$iter$salt$hash), and plain text.
 * Returns true / false, or throws if the stored value is in an unknown hashed format.
 */
function verifyPassword(typed, stored) {
  if (typeof stored !== 'string' || stored === '') return false;

  if (stored.startsWith('pbkdf2_')) {
    const [algo, iter, salt, hash] = stored.split('$');
    const digest = algo.replace('pbkdf2_', ''); // sha256 / sha1
    const key = crypto
      .pbkdf2Sync(typed, salt, parseInt(iter, 10), Buffer.from(hash, 'base64').length, digest)
      .toString('base64');
    return safeEqual(key, hash);
  }

  if (/^(md5|sha1|sha256|bcrypt|argon2)\$|^\$2[aby]\$|^\$argon2/.test(stored)) {
    const err = new Error('UNSUPPORTED_HASH');
    err.code = 'UNSUPPORTED_HASH';
    throw err;
  }

  return safeEqual(typed, stored);
}

// ---------- signed session tokens (HMAC, no dependencies) ----------
const b64 = (s) => Buffer.from(s).toString('base64url');

function signSession(payload, secret, hours) {
  const body = b64(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + hours * 3600 * 1000 }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/** Like readSession, but says WHY it failed: 'invalid' (bad/forged) or 'expired'. */
function inspectSession(token, secret) {
  if (typeof token !== 'string' || token.length > 2000 || !token.includes('.')) return { ok: false, reason: 'invalid' };
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return { ok: false, reason: 'invalid' };
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp > Date.now() ? { ok: true, data } : { ok: false, reason: 'expired', data };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

function readSession(token, secret) {
  const r = inspectSession(token, secret);
  return r.ok ? r.data : null;
}

/** A signed token that lives `ttlMs` milliseconds (used for the sliding 15-minute employee session). */
function signToken(payload, secret, ttlMs) {
  const body = b64(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + ttlMs }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

// ---------- input validation (everything typed by a person is checked before it goes anywhere) ----------
/** Employee codes: letters, digits, _ and - only, 1 to 32 characters. Anything else never reaches BioTime. */
const isEmployeeCode = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(v);

/** Returns an error message, or null if the password is acceptable. */
function passwordProblem(pw, code) {
  const msg = 'The password must be 8 to 100 characters with at least one letter and one number.';
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 100) return msg;
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return msg;
  if (code && pw.toLowerCase() === String(code).toLowerCase()) return 'The password cannot be the same as the employee code.';
  return null;
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Makes a value safe to write on one line of a log file (no new lines or control characters). */
const cleanLog = (v) => String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 200);

// ---------- tiny rate limiter for login attempts ----------
function createLimiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key) {
      const now = Date.now();
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
      hits.set(key, list);
      return list.length >= max;
    },
    fail(key) {
      const list = hits.get(key) || [];
      list.push(Date.now());
      hits.set(key, list);
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

// ---------- BioTime punch line ----------
const pad = (n) => String(n).padStart(2, '0');
function biotimeTimestamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function buildPunchBody(empCode, punchTime, state) {
  const seq = String(Date.now()).slice(-8);
  return [empCode, punchTime, state, '1', '0', '0', '0', '0', '0', '0', seq].join('\t') + '\n';
}

// ---------- local password storage (scrypt) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return { salt: salt.toString('base64'), hash: hash.toString('base64') };
}
const scryptAsync = require('util').promisify(crypto.scrypt);
/** Same check as checkPassword, but the hashing runs on background threads, so one login never freezes everyone else. */
async function checkPasswordAsync(pw, rec) {
  const expected = Buffer.from(rec.hash, 'base64');
  const hash = await scryptAsync(String(pw), Buffer.from(rec.salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(hash, expected);
}
function checkPassword(pw, rec) {
  const expected = Buffer.from(rec.hash, 'base64');
  const hash = crypto.scryptSync(String(pw), Buffer.from(rec.salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(hash, expected);
}

// ---------- dates & attendance records ----------
function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
const toIso = (s) => String(s).replace(' ', 'T');

/**
 * Turns BioTime punch rows into one record per day.
 *   status  = decided by the LAST punch of the day (in -> PUNCHED_IN, out -> PUNCHED_OUT)
 *
 * mode 'latest' (today's card): punchIn = the latest IN, punchOut = the latest OUT, each independent.
 *      Pressing IN changes only the In time; pressing OUT changes only the Out time.
 * mode 'span' (history): punchIn = the first IN of the day, punchOut = the last OUT after it
 *      (the working span). Days without an IN are skipped.
 * Returns newest day first.
 */
function buildDays(punches, mode = 'span') {
  const byDay = {};
  for (const t of punches) {
    const time = String(t.punch_time || '');
    const state = String(t.punch_state);
    if (time.length < 19 || (state !== '0' && state !== '1')) continue;
    (byDay[time.slice(0, 10)] = byDay[time.slice(0, 10)] || []).push({ time: time.slice(0, 19), state });
  }
  const out = [];
  for (const day of Object.keys(byDay).sort().reverse()) {
    const list = byDay[day].sort((a, b) => (a.time < b.time ? -1 : 1));
    const ins = list.filter((p) => p.state === '0');
    const outs = list.filter((p) => p.state === '1');
    const last = list[list.length - 1];

    if (mode === 'latest') {
      out.push({
        id: day,
        date: day,
        punchIn: ins.length ? toIso(ins[ins.length - 1].time) : null,
        punchOut: outs.length ? toIso(outs[outs.length - 1].time) : null,
        status: last.state === '0' ? 'PUNCHED_IN' : 'PUNCHED_OUT',
      });
      continue;
    }

    const first = ins[0];
    if (!first) continue;
    const finished = last.state === '1' && last.time >= first.time;
    out.push({
      id: day,
      date: day,
      punchIn: toIso(first.time),
      punchOut: finished ? toIso(last.time) : null,
      status: finished ? 'PUNCHED_OUT' : 'PUNCHED_IN',
    });
  }
  return out;
}

// ---------- random password (always has upper, lower, digit, symbol) ----------
function randomPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '@#$%&*'];
  const all = sets.join('');
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  while (chars.length < 12) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// ---------- geofence ----------
function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Decides whether a location reading sent by the phone may punch.
 * g = { lat, lon, radius, maxAccuracy, maxAgeMs }   (all in meters / milliseconds)
 * Returns { ok: true, distance } or { ok: false, status, code, message, distance? }.
 */
function checkLocation(loc, g, now = Date.now()) {
  const no = (status, code, message, extra = {}) => ({ ok: false, status, code, message, ...extra });
  if (!loc || typeof loc !== 'object') {
    return no(400, 'LOCATION_REQUIRED', 'Turn on location and allow the app to use it, then try again.');
  }
  const { latitude: lat, longitude: lon, accuracy, mocked, timestamp } = loc;
  if (![lat, lon].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return no(400, 'LOCATION_INVALID', 'Your location could not be read. Try again.');
  }
  if (mocked === true) {
    return no(403, 'MOCK_LOCATION', 'A fake location was detected. Turn off any fake-GPS app and try again.');
  }
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > g.maxAccuracy) {
    const shown = Number.isFinite(accuracy) ? ` (${Math.round(accuracy)} m)` : '';
    return no(422, 'GPS_WEAK', `Your GPS signal is too weak${shown}. Move near a window or outside, wait a few seconds and try again.`);
  }
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > g.maxAgeMs) {
    return no(422, 'LOCATION_STALE', 'Your location reading is out of date. Try again.');
  }
  // Any one of the allowed places is enough. (g.lat/g.lon/g.radius is still accepted for a single place.)
  const sites = g.sites && g.sites.length ? g.sites : [{ name: 'Workplace', lat: g.lat, lon: g.lon, radius: g.radius }];
  const measured = sites.map((s) => ({ site: s, distance: distanceMeters(lat, lon, s.lat, s.lon) }));
  const inside = measured.filter((m) => m.distance <= m.site.radius).sort((a, b) => a.distance - b.distance);
  if (inside.length) return { ok: true, distance: inside[0].distance, site: inside[0].site.name };

  const nearest = measured.sort((a, b) => a.distance - b.distance)[0];
  const where = sites.length === 1 ? 'the workplace' : `the nearest workplace (${nearest.site.name})`;
  return no(403, 'OUTSIDE_RANGE', `You are about ${Math.round(nearest.distance)} m from ${where}. You can only punch within ${nearest.site.radius} m.`, { distance: nearest.distance });
}

/**
 * "Head Office,28.998,48.090,100; Warehouse,29.101,48.002,150" -> [{ name, lat, lon, radius }]
 * The radius is optional (defaults to defaultRadius). Throws a readable error if a part is wrong.
 */
function parseSites(text, defaultRadius = 100) {
  const sites = [];
  for (const chunk of String(text || '').split(';')) {
    if (!chunk.trim()) continue;
    const [name, lat, lon, radius] = chunk.split(',').map((x) => x.trim());
    const s = { name, lat: Number(lat), lon: Number(lon), radius: radius ? Number(radius) : defaultRadius };
    if (!name || !Number.isFinite(s.lat) || !Number.isFinite(s.lon) || Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180 || !(s.radius > 0)) {
      throw new Error(`GEOFENCE_SITES: "${chunk.trim()}" must look like  Name,latitude,longitude,radius`);
    }
    sites.push(s);
  }
  return sites;
}

module.exports = {
  inspectSession, signToken, isEmployeeCode, passwordProblem, sha256, cleanLog,
  parseSites,
  distanceMeters, checkLocation,
  dateStr, addDays, toIso, buildDays, randomPassword,
  hashPassword, checkPassword, checkPasswordAsync,
  verifyPassword, signSession, readSession, createLimiter, biotimeTimestamp, buildPunchBody,
};
