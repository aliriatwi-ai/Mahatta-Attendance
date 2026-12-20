'use strict';
// Minimal SMTP sender (implicit TLS on 465, or STARTTLS on 587). No npm packages needed.
// Set MAIL_DRY_RUN_FILE=<path> to write emails to a file instead of sending (used by tests).
const net = require('net');
const tls = require('tls');
const fs = require('fs');

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const addrOf = (s) => (String(s).match(/<([^>]+)>/) || [null, String(s).trim()])[1];

function makeReader(sock) {
  let buf = '';
  let current = [];
  const queue = [];
  let waiting = null;
  const push = (item) => {
    if (waiting) { const w = waiting; waiting = null; item.error ? w.reject(item.error) : w.resolve(item); }
    else queue.push(item);
  };
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      current.push(line);
      if (/^\d{3}( |$)/.test(line)) { push({ code: Number(line.slice(0, 3)), lines: current }); current = []; }
    }
  });
  const fail = (e) => push({ error: e });
  sock.on('error', fail);
  sock.on('close', () => fail(new Error('SMTP connection closed')));
  return {
    next() {
      if (queue.length) { const r = queue.shift(); return r.error ? Promise.reject(r.error) : Promise.resolve(r); }
      return new Promise((resolve, reject) => { waiting = { resolve, reject }; });
    },
  };
}

function open(cfg) {
  return new Promise((resolve, reject) => {
    const sock = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.connect({ host: cfg.host, port: cfg.port });
    sock.setTimeout(20000, () => sock.destroy(new Error('SMTP timeout')));
    sock.once(cfg.secure ? 'secureConnect' : 'connect', () => resolve(sock));
    sock.once('error', reject);
  });
}

function buildMessage(cfg, { to, subject, text }) {
  const body = b64(text).replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${cfg.from}`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@mahatta>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

async function sendMail(cfg, msg) {
  if (process.env.MAIL_DRY_RUN_FILE) {
    fs.appendFileSync(process.env.MAIL_DRY_RUN_FILE, JSON.stringify({ to: msg.to, subject: msg.subject, text: msg.text }) + '\n');
    return;
  }
  let sock = await open(cfg);
  let rd = makeReader(sock);
  let secured = !!cfg.secure;
  const cmd = async (line, ok, label) => {
    sock.write(line + '\r\n');
    const r = await rd.next();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${label || line.split(' ')[0]} failed: ${r.lines.join(' ').slice(0, 160)}`);
    return r;
  };
  try {
    const greet = await rd.next();
    if (greet.code !== 220) throw new Error('SMTP greeting failed: ' + greet.lines.join(' ').slice(0, 120));
    let ehlo = await cmd('EHLO mahatta-server', [250]);

    if (!cfg.secure && ehlo.lines.some((l) => /STARTTLS/i.test(l))) {
      await cmd('STARTTLS', [220]);
      sock = tls.connect({ socket: sock, servername: cfg.host });
      await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      rd = makeReader(sock);
      secured = true;
      ehlo = await cmd('EHLO mahatta-server', [250]);
    }

    if (cfg.user) {
      if (!secured && !/^(127\.|localhost$)/.test(cfg.host)) throw new Error('Refusing to send the SMTP password without TLS.');
      await cmd('AUTH LOGIN', [334], 'AUTH');
      await cmd(b64(cfg.user), [334], 'AUTH user');
      await cmd(b64(cfg.pass), [235], 'AUTH password (check SMTP_USER / SMTP_APP_PASSWORD)');
    }
    await cmd(`MAIL FROM:<${addrOf(cfg.from)}>`, [250]);
    await cmd(`RCPT TO:<${addrOf(msg.to)}>`, [250, 251]);
    await cmd('DATA', [354]);
    sock.write(buildMessage(cfg, msg).replace(/^\./gm, '..') + '\r\n.\r\n');
    const done = await rd.next();
    if (done.code !== 250) throw new Error('SMTP message rejected: ' + done.lines.join(' ').slice(0, 160));
    sock.end('QUIT\r\n');           // polite close
    setTimeout(() => sock.destroy(), 1000).unref();
    return;
  } catch (e) {
    sock.destroy();
    throw e;
  }
}

module.exports = { sendMail };
