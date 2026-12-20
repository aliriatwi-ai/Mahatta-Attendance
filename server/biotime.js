'use strict';
// Everything the server says to BioTime goes through this file.
//   GET  /personnel/api/employees/        -> who exists (name, department)
//   GET  /iclock/api/transactions/        -> punches already recorded
//   POST /iclock/cdata?SN=...&table=ATTLOG -> record a new punch (what the ZKTeco machine used to send)
const lib = require('./lib');

const SAFE_CODE = /^[A-Za-z0-9_-]{1,32}$/;
function assertCode(code) {
  if (!SAFE_CODE.test(String(code))) { const e = new Error('Refusing to send an unsafe employee code to BioTime'); e.code = 'BAD_CODE'; throw e; }
}

module.exports = function createBiotime(cfg) {
  async function request(p, options = {}) {
    const r = await fetch(cfg.biotimeUrl + p, {
      ...options,
      signal: AbortSignal.timeout(cfg.biotimeTimeoutMs || 15000), // a hung BioTime must not hang every phone
      headers: {
        Accept: 'application/json',
        Authorization: `${cfg.scheme} ${cfg.biotimeToken}`,
        ...(options.headers || {}),
      },
    });
    return { ok: r.ok, status: r.status, text: await r.text() };
  }

  const asList = (j) => (Array.isArray(j) ? j : (j && (j.data || j.results)) || []);

  async function getJson(p) {
    const name = p.split('?')[0];
    const r = await request(p);
    if (!r.ok) { const e = new Error(`BioTime returned ${r.status} for ${name}`); e.code = 'BIOTIME_ERROR'; throw e; }
    try { return JSON.parse(r.text); }
    catch { const e = new Error(`BioTime returned a non-JSON answer for ${name}`); e.code = 'BIOTIME_ERROR'; throw e; }
  }

  /** Cheapest possible "is BioTime reachable and is our token accepted?" check. */
  async function ping() {
    await getJson('/personnel/api/employees/?page=1&page_size=1');
    return true;
  }

  async function findEmployee(code) {
    assertCode(code);
    const j = await getJson(`/personnel/api/employees/?emp_code=${encodeURIComponent(code)}&page_size=5`);
    return asList(j).find((e) => String(e.emp_code) === String(code)) || null;
  }

  let cache = { at: 0, list: null };
  async function listEmployees(force = false) {
    if (!force && cache.list && Date.now() - cache.at < 60000) return cache.list;
    const all = [];
    for (let page = 1; page <= 20; page++) {
      const j = await getJson(`/personnel/api/employees/?page=${page}&page_size=500`);
      const list = asList(j);
      all.push(...list);
      if (!j.next || list.length < 500) break;
    }
    cache = { at: Date.now(), list: all };
    return all;
  }

  async function getPunches(code, startStr, endStr) {
    assertCode(code);
    const q = new URLSearchParams({ emp_code: String(code), start_time: startStr, end_time: endStr, page_size: '1000' });
    const j = await getJson(`/iclock/api/transactions/?${q}`);
    return asList(j).filter((t) => String(t.emp_code) === String(code));
  }

  async function sendPunch(code, state, punchTime) {
    assertCode(code);
    if (state !== '0' && state !== '1') throw new Error('Bad punch state');
    const r = await request(`/iclock/cdata?SN=${encodeURIComponent(cfg.sn)}&table=ATTLOG&Stamp=9999`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'User-Agent': 'iClock Proxy/1.09' },
      body: lib.buildPunchBody(code, punchTime, state),
    });
    if (!r.ok || !r.text.includes('OK:2')) {
      const e = new Error(`BioTime rejected the punch (${r.status}): ${r.text.slice(0, 120)}`);
      e.code = 'PUNCH_REJECTED';
      throw e;
    }
  }

  return { ping, findEmployee, listEmployees, getPunches, sendPunch };
};
