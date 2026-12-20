'use strict';
// One-time reset codes sent by email. Stored as HMAC (never the code itself), expire, and allow 5 tries.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const file = () => process.env.RESET_CODES_FILE || path.join(__dirname, 'data', 'reset-codes.json');
const readAll = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; } };
function writeAll(all) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(all));
  fs.renameSync(file() + '.tmp', file());
}
const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);
const mac = (secret, code, value) => crypto.createHmac('sha256', secret).update(`${code}:${value}`).digest('hex');

module.exports = {
  /** Returns the new 6-digit code, or null if one was issued less than `cooldownMs` ago. */
  issue(secret, empCode, minutes, cooldownMs = 60000, digits = 6) {
    const all = readAll();
    const old = own(all, empCode);
    if (old && Date.now() - old.issued < cooldownMs) return null;
    const value = String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0');
    all[empCode] = { hash: mac(secret, empCode, value), issued: Date.now(), expires: Date.now() + minutes * 60000, attempts: 0 };
    writeAll(all);
    return value;
  },
  /** Forget a code (used when the email could not be sent, so the person can ask again straight away). */
  clear(empCode) {
    const all = readAll();
    delete all[empCode];
    writeAll(all);
  },
  /** true = correct (code is consumed), false = wrong / expired / too many tries. */
  consume(secret, empCode, value) {
    const all = readAll();
    const rec = own(all, empCode);
    if (!rec || rec.expires < Date.now() || rec.attempts >= 5) return false;
    const ok = crypto.timingSafeEqual(Buffer.from(rec.hash), Buffer.from(mac(secret, empCode, String(value).trim())));
    if (ok) delete all[empCode]; else rec.attempts += 1;
    writeAll(all);
    return ok;
  },
};
