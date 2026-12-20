'use strict';
// One phone per employee. { "<emp_code>": { hash, model, os, boundAt } }   (data/devices.json)
// Only a hash of the phone's identifier is kept.
const fs = require('fs');
const path = require('path');

const file = () => process.env.DEVICES_FILE || path.join(__dirname, 'data', 'devices.json');
const readAll = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; } };
const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null);
function writeAll(all) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(all, null, 2));
  fs.renameSync(file() + '.tmp', file());
}

module.exports = {
  all: readAll,
  get: (code) => own(readAll(), String(code)),
  bind(code, hash, model, os) {
    if (String(code) === '__proto__') throw new Error('Invalid code.');
    const all = readAll();
    all[String(code)] = { hash, model: String(model || '').slice(0, 80), os: String(os || '').slice(0, 40), boundAt: new Date().toISOString() };
    writeAll(all);
  },
  /** HR "reset device": returns true if a phone was linked. */
  reset(code) {
    const all = readAll();
    const had = own(all, String(code)) !== null;
    delete all[String(code)];
    writeAll(all);
    return had;
  },
};
