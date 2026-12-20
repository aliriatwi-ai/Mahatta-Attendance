'use strict';
// These older tests are about other features: phone linking and the clock check are tested in security.js.
process.env.DEVICE_BINDING = 'false';
process.env.CLOCK_SKEW_SECONDS = '0';
// Workplace location check: unit tests for the maths + the real server refusing/accepting punches.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), assert = require('assert');
const lib = require('../lib');

const OFFICE = { lat: 28.998111341033947, lon: 48.09070236100058 };
const G = { lat: OFFICE.lat, lon: OFFICE.lon, radius: 100, maxAccuracy: 50, maxAgeMs: 180000 };
const now = Date.now();
const at = (metersNorth, extra = {}) => ({ latitude: OFFICE.lat + metersNorth / 111320, longitude: OFFICE.lon, accuracy: 10, mocked: false, timestamp: now, ...extra });

// ---- unit: distance + rules
assert.ok(Math.abs(lib.distanceMeters(OFFICE.lat, OFFICE.lon, OFFICE.lat + 0.001, OFFICE.lon) - 111.2) < 1);
assert.strictEqual(lib.checkLocation(at(0), G, now).ok, true);
assert.strictEqual(lib.checkLocation(at(95), G, now).ok, true, 'inside the radius');
assert.strictEqual(lib.checkLocation(at(105), G, now).code, 'OUTSIDE_RANGE', 'just outside the radius');
assert.strictEqual(lib.checkLocation(at(5000), G, now).status, 403);
assert.match(lib.checkLocation(at(500), G, now).message, /about (499|500) m/);
assert.strictEqual(lib.checkLocation(undefined, G, now).code, 'LOCATION_REQUIRED');
assert.strictEqual(lib.checkLocation(null, G, now).status, 400);
assert.strictEqual(lib.checkLocation({ ...at(0), latitude: 'x' }, G, now).code, 'LOCATION_INVALID');
assert.strictEqual(lib.checkLocation({ ...at(0), latitude: 123 }, G, now).code, 'LOCATION_INVALID');
assert.strictEqual(lib.checkLocation(at(0, { mocked: true }), G, now).code, 'MOCK_LOCATION');
assert.strictEqual(lib.checkLocation(at(0, { accuracy: 80 }), G, now).code, 'GPS_WEAK');
assert.strictEqual(lib.checkLocation(at(0, { accuracy: null }), G, now).code, 'GPS_WEAK');
assert.strictEqual(lib.checkLocation(at(0, { timestamp: now - 600000 }), G, now).code, 'LOCATION_STALE');
assert.strictEqual(lib.checkLocation(at(0, { timestamp: undefined }), G, now).code, 'LOCATION_STALE');

// ---- several places: any one is enough
const B = { lat: OFFICE.lat + 0.05, lon: OFFICE.lon + 0.05 };         // a second site roughly 7 km away
const sites = [{ name: 'Head Office', lat: OFFICE.lat, lon: OFFICE.lon, radius: 100 }, { name: 'Warehouse', lat: B.lat, lon: B.lon, radius: 150 }];
const G2 = { sites, maxAccuracy: 50, maxAgeMs: 180000 };
const near = (lat, lon, extra = {}) => ({ latitude: lat, longitude: lon, accuracy: 10, mocked: false, timestamp: now, ...extra });
assert.strictEqual(lib.checkLocation(near(OFFICE.lat, OFFICE.lon), G2, now).site, 'Head Office');
assert.strictEqual(lib.checkLocation(near(B.lat, B.lon), G2, now).site, 'Warehouse');
assert.strictEqual(lib.checkLocation(near(B.lat + 120 / 111320, B.lon), G2, now).ok, true, 'warehouse radius is 150 m');
let far = lib.checkLocation(near(OFFICE.lat + 0.02, OFFICE.lon), G2, now);   // ~2.2 km north of the head office
assert.strictEqual(far.code, 'OUTSIDE_RANGE'); assert.match(far.message, /nearest workplace \(Head Office\)/);
assert.match(far.message, /within 100 m/);
// parsing
assert.deepStrictEqual(lib.parseSites('Head Office,28.99,48.09,100; Warehouse,29.1,48.0', 80).map((s) => [s.name, s.radius]), [['Head Office', 100], ['Warehouse', 80]]);
assert.deepStrictEqual(lib.parseSites('', 100), []);
assert.throws(() => lib.parseSites('Broken,abc,48,100'), /GEOFENCE_SITES/);
assert.throws(() => lib.parseSites('NoCoords'), /GEOFENCE_SITES/);
assert.throws(() => lib.parseSites('Far,95,48,100'), /GEOFENCE_SITES/);
console.log('geofence unit tests passed');

// ---- integration
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahatta-geo-'));
const transactions = [];
const fake = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'); res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/personnel/api/employees/') return res.end(JSON.stringify({ data: [{ id: 1, emp_code: '8001', first_name: 'Geo', last_name: 'Test' }] }));
    if (u.pathname === '/iclock/api/transactions/') return res.end(JSON.stringify({ data: transactions }));
    if (u.pathname === '/iclock/cdata') { const [c, t, s] = body.trim().split('\t'); transactions.push({ emp_code: c, punch_time: t, punch_state: s }); return res.end('OK:2'); }
    res.writeHead(404); res.end('{}');
  });
});
const call = (port, method, p, body, token) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d) })); });
  if (body) r.write(JSON.stringify(body)); r.end();
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

fake.listen(0, async () => {
  const store = (() => { process.env.CREDENTIALS_FILE = path.join(tmp, 'c.json'); return require('../store'); })();
  store.set('8001', 'GeoPassw0rd!');
  const base = { ...process.env, CREDENTIALS_FILE: path.join(tmp, 'c.json'), BIOTIME_URL: `http://127.0.0.1:${fake.address().port}`, BIOTIME_TOKEN: 'T', BIOTIME_TERMINAL_SN: 'S', SESSION_SECRET: 's' };
  const geoEnv = { GEOFENCE_ENABLED: 'true', GEOFENCE_LATITUDE: String(OFFICE.lat), GEOFENCE_LONGITUDE: String(OFFICE.lon), GEOFENCE_RADIUS_METERS: '100', MAX_LOCATION_ACCURACY_METERS: '50' };
  const on = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, ...geoEnv, PORT: 3993 } });
  const off = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, GEOFENCE_ENABLED: 'false', PORT: 3992 } });
  const broken = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, GEOFENCE_ENABLED: 'true', GEOFENCE_LATITUDE: '', GEOFENCE_LONGITUDE: '', PORT: 3991 } });
  const sitesEnv = `Head Office,${OFFICE.lat},${OFFICE.lon},100; Warehouse,${B.lat},${B.lon},150`;
  const multi = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, GEOFENCE_ENABLED: 'true', GEOFENCE_SITES: sitesEnv, PORT: 3986 } });
  const badSites = spawn('node', ['index.js'], { cwd: path.join(__dirname, '..'), env: { ...base, GEOFENCE_ENABLED: 'true', GEOFENCE_SITES: 'Oops,not-a-number,48,100', PORT: 3985 } });
  let badExit = null; badSites.on('exit', (c) => (badExit = c));
  [multi, badSites].forEach((p) => p.stderr.on('data', () => {}));
  let brokenExit = null; broken.on('exit', (c) => (brokenExit = c));
  [on, off, broken].forEach((p) => p.stderr.on('data', () => {}));
  await wait(1000);
  try {
    assert.strictEqual(brokenExit, 1, 'server refuses to start with the check ON and no coordinates');
    assert.strictEqual(badExit, 1, 'server refuses a malformed GEOFENCE_SITES');

    // several places on the real server: a punch at the second place is accepted, in between is refused
    const tokM = (await call(3986, 'POST', '/auth/login', { employeeCode: '8001', password: 'GeoPassw0rd!' })).json.token;
    const punchM = (state, loc) => call(3986, 'POST', '/attendance/punch', { state, location: loc }, tokM);
    const here = (lat, lon) => ({ latitude: lat, longitude: lon, accuracy: 10, mocked: false, timestamp: Date.now() });
    let m = await punchM('0', here(B.lat, B.lon)); assert.strictEqual(m.status, 200, JSON.stringify(m.json));
    m = await punchM('1', here(OFFICE.lat, OFFICE.lon)); assert.strictEqual(m.status, 200, 'the other place works too');
    m = await punchM('0', here((OFFICE.lat + B.lat) / 2, (OFFICE.lon + B.lon) / 2)); assert.strictEqual(m.status, 403); assert.match(m.json.message, /nearest workplace/);
    const auditM = fs.readFileSync(path.join(__dirname, '..', 'data', 'audit.log'), 'utf8');
    assert.ok(/punch-in-at\tWarehouse/.test(auditM) && /punch-out-at\tHead Office/.test(auditM), 'the audit log says where each punch was made');
    transactions.length = 0; // start the next checks with an empty fake BioTime

    const tok = (await call(3993, 'POST', '/auth/login', { employeeCode: '8001', password: 'GeoPassw0rd!' })).json.token;
    const punch = (state, location) => call(3993, 'POST', '/attendance/punch', { state, location }, tok);
    const fresh = (m, e) => at(m, { timestamp: Date.now(), ...(e || {}) });

    let r = await punch('0'); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.code, 'LOCATION_REQUIRED');
    r = await punch('0', fresh(500)); assert.strictEqual(r.status, 403); assert.strictEqual(r.json.code, 'OUTSIDE_RANGE');
    r = await punch('0', fresh(0, { mocked: true })); assert.strictEqual(r.status, 403); assert.strictEqual(r.json.code, 'MOCK_LOCATION');
    r = await punch('0', fresh(0, { accuracy: 300 })); assert.strictEqual(r.status, 422);
    assert.strictEqual(transactions.length, 0, 'nothing reached BioTime from the blocked attempts');

    r = await punch('0', fresh(40)); assert.strictEqual(r.status, 200, JSON.stringify(r.json)); assert.strictEqual(r.json.record.status, 'PUNCHED_IN');
    assert.strictEqual(transactions.length, 1);
    r = await punch('1', fresh(300)); assert.strictEqual(r.status, 403, 'punch-out is checked too');
    r = await punch('1', fresh(10)); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.type, 'OUT');

    const audit = fs.readFileSync(path.join(__dirname, '..', 'data', 'audit.log'), 'utf8');
    assert.ok(/punch-blocked-outside_range/.test(audit) && /punch-blocked-mock_location/.test(audit));

    // check OFF: no location needed
    const tok2 = (await call(3992, 'POST', '/auth/login', { employeeCode: '8001', password: 'GeoPassw0rd!' })).json.token;
    r = await call(3992, 'POST', '/attendance/punch', { state: '1' }, tok2); assert.strictEqual(r.status, 200);

    console.log('geofence integration tests passed');
  } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
  on.kill(); off.kill(); broken.kill(); multi.kill(); badSites.kill(); fake.close();
  fs.rmSync(path.join(__dirname, '..', 'data'), { recursive: true, force: true });
});
