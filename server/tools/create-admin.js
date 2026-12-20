'use strict';
// Create (or reset) an HR login for the /admin page.
//   node tools/create-admin.js hr.manager
const readline = require('readline');
const store = require('../store');
const username = (process.argv[2] || '').trim().toLowerCase();
if (!username) { console.error('Usage: node tools/create-admin.js <username>'); process.exit(1); }
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(`Password for HR user "${username}" (min 10 characters, visible as you type): `, (pw) => {
  rl.close();
  if (!pw || pw.length < 10) { console.error('Password must be at least 10 characters.'); process.exit(1); }
  store.admins.set(username, pw);
  console.log(`HR account "${username}" saved. Open http://<this-pc-ip>:3000/admin to log in.`);
});
