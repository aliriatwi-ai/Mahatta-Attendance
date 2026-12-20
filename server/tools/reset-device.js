'use strict';
// Unlink an employee's phone from the command line (the HR page has the same button).
//   node tools/reset-device.js 5432
const devices = require('../devices');
const code = process.argv[2];
if (!/^[A-Za-z0-9_-]{1,32}$/.test(code || '')) { console.error('Usage: node tools/reset-device.js <employee code>'); process.exit(1); }
console.log(devices.reset(code) ? `Phone link removed for ${code}. They can log in on a new phone now.` : `Employee ${code} had no linked phone.`);
