'use strict';
// Tiny file stores: { "<name>": { salt, hash, updated } }. Passwords are scrypt-hashed.
//   store.get/set/all/count  -> employee app passwords  (data/credentials.json)
//   store.admins.*           -> HR admin accounts       (data/admins.json)
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

function make(getFile) {
  const readAll = () => { try { return JSON.parse(fs.readFileSync(getFile(), 'utf8')); } catch { return {}; } };
  const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null);
  return {
    all: readAll,
    count: () => Object.keys(readAll()).length,
    get: (key) => own(readAll(), String(key)),
    set(key, password) {
      if (String(key) === '__proto__') throw new Error('Invalid name.');
      const all = readAll();
      all[String(key)] = { ...lib.hashPassword(password), updated: new Date().toISOString() };
      const file = getFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2));
      fs.renameSync(file + '.tmp', file);
    },
  };
}

const employees = make(() => process.env.CREDENTIALS_FILE || path.join(__dirname, 'data', 'credentials.json'));
const admins = make(() => process.env.ADMINS_FILE || path.join(__dirname, 'data', 'admins.json'));
module.exports = { ...employees, admins };
