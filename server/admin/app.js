'use strict';
// The HR page talks ONLY to this server (same address, /admin/api/...).
// This server talks to BioTime. The browser never sees the BioTime token.
(function () {
  const $ = (id) => document.getElementById(id);
  let employees = [];
  let target = null; // employee being edited

  async function api(method, path, body) {
    const res = await fetch('/admin/api' + path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-By': 'hr-page' },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error((data && data.message) || 'Request failed (' + res.status + ').'); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  const show = (el, on) => { el.hidden = !on; };
  const setText = (el, t) => { el.textContent = t; show(el, !!t); };

  function showLogin(setupNeeded, hint) {
    show($('loginView'), true); show($('resetView'), false); show($('appView'), false); show($('who'), false);
    show($('setupNote'), !!setupNeeded); setText($('loginOk'), '');
    if (hint) $('resetHint').textContent = hint;
  }

  function showReset(step) {
    show($('loginView'), false); show($('appView'), false); show($('who'), false); show($('resetView'), true);
    show($('resetStep1'), step === 1); show($('resetStep2'), step === 2);
    setText($('sendErr'), ''); setText($('resetErr'), '');
  }

  async function enter(user) {
    show($('loginView'), false); show($('resetView'), false); show($('appView'), true); show($('who'), true);
    $('whoName').textContent = user;
    await Promise.all([loadEmployees(false), loadRequests()]);
  }

  // ---- login / logout
  async function doLogin() {
    setText($('loginErr'), ''); setText($('loginOk'), '');
    $('loginBtn').disabled = true;
    try {
      const r = await api('POST', '/login', { username: $('lu').value, password: $('lp').value });
      $('lp').value = '';
      await enter(r.user);
    } catch (e) { setText($('loginErr'), e.message); }
    $('loginBtn').disabled = false;
  }
  $('loginBtn').addEventListener('click', doLogin);
  $('lp').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  $('logout').addEventListener('click', async () => { try { await api('POST', '/logout'); } catch {} showLogin(false); });

  // ---- forgot username / password (code goes to the fixed HR mailbox)
  $('forgotLink').addEventListener('click', (e) => { e.preventDefault(); showReset(1); });
  $('backToLogin').addEventListener('click', (e) => { e.preventDefault(); showLogin(false); });
  $('haveCode').addEventListener('click', (e) => { e.preventDefault(); $('sentNote').textContent = 'Enter the code from the e-mail you received.'; showReset(2); });

  $('sendCode').addEventListener('click', async () => {
    setText($('sendErr'), '');
    $('sendCode').disabled = true;
    try {
      const r = await api('POST', '/forgot', {});
      $('sentNote').textContent = 'A code was sent to ' + r.sentTo + '. It is valid for a few minutes.';
      showReset(2);
    } catch (e) { setText($('sendErr'), e.message); }
    $('sendCode').disabled = false;
  });

  $('resetBtn').addEventListener('click', async () => {
    setText($('resetErr'), '');
    if ($('rp').value !== $('rp2').value) return setText($('resetErr'), 'The two passwords do not match.');
    $('resetBtn').disabled = true;
    try {
      await api('POST', '/reset', { username: $('ru').value, code: $('rc').value, newPassword: $('rp').value });
      ['rc', 'rp', 'rp2'].forEach((id) => { $(id).value = ''; });
      $('lu').value = $('ru').value;
      showLogin(false);
      setText($('loginOk'), 'Password changed. Log in with your new password.');
    } catch (e) { setText($('resetErr'), e.message); }
    $('resetBtn').disabled = false;
  });

  // ---- employees table
  async function loadEmployees(refresh) {
    setText($('listErr'), '');
    $('refresh').disabled = true;
    try {
      employees = (await api('GET', '/employees' + (refresh ? '?refresh=1' : ''))).employees;
      render();
    } catch (e) {
      if (e.status === 401) return showLogin(false);
      setText($('listErr'), e.message);
    }
    $('refresh').disabled = false;
  }

  function render() {
    const q = $('search').value.trim().toLowerCase();
    const f = $('filter').value;
    const rows = employees.filter((e) =>
      (f === 'all' || (f === 'missing' ? !e.hasPassword : e.hasPassword)) &&
      (!q || (e.code + ' ' + e.name + ' ' + e.department).toLowerCase().includes(q)));

    const body = $('rows');
    body.replaceChildren();
    for (const e of rows) {
      const tr = document.createElement('tr');
      for (const v of [e.code, e.name, e.department]) { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); }

      const st = document.createElement('td');
      const b = document.createElement('span');
      b.className = 'badge ' + (e.hasPassword ? 'ok' : 'no');
      b.textContent = e.hasPassword ? 'Set ' + new Date(e.passwordUpdated).toLocaleDateString() : 'Not set';
      st.appendChild(b); tr.appendChild(st);

      const ph = document.createElement('td');
      ph.textContent = e.device ? e.device.model + ' (since ' + new Date(e.device.boundAt).toLocaleDateString() + ')' : 'Not linked yet';
      tr.appendChild(ph);

      const act = document.createElement('td');
      const btn = document.createElement('button');
      btn.textContent = e.hasPassword ? 'Reset password' : 'Create password';
      btn.className = e.hasPassword ? 'ghost' : 'primary';
      btn.addEventListener('click', () => openDialog(e));
      act.appendChild(btn);
      if (e.device) {
        const rd = document.createElement('button');
        rd.textContent = 'Reset phone';
        rd.className = 'ghost';
        rd.style.marginLeft = '8px';
        rd.addEventListener('click', () => resetPhone(e));
        act.appendChild(rd);
      }
      tr.appendChild(act);
      body.appendChild(tr);
    }
    const missing = employees.filter((e) => !e.hasPassword).length;
    $('count').textContent = `${rows.length} shown · ${employees.length} employees in BioTime · ${missing} without an app password`;
  }
  $('search').addEventListener('input', render);
  $('filter').addEventListener('change', render);
  $('refresh').addEventListener('click', () => loadEmployees(true));

  async function resetPhone(e) {
    if (!window.confirm('Unlink the phone of ' + e.code + ' ' + e.name + '?\nThey will be logged out and the next phone they log in on becomes their linked phone.')) return;
    try { await api('POST', '/employees/' + encodeURIComponent(e.code) + '/device-reset', {}); await loadEmployees(false); }
    catch (err) { if (err.status === 401) return showLogin(false); setText($('listErr'), err.message); }
  }

  // ---- forgot-password requests
  async function loadRequests() {
    try {
      const { requests } = await api('GET', '/requests');
      const ul = $('reqList');
      ul.replaceChildren();
      for (const r of requests) {
        const li = document.createElement('li');
        li.textContent = r.code + ' · ' + new Date(r.requestedAt).toLocaleString();
        li.addEventListener('click', () => {
          const e = employees.find((x) => x.code === r.code);
          if (e) openDialog(e); else { $('search').value = r.code; render(); }
        });
        ul.appendChild(li);
      }
      show($('reqCard'), requests.length > 0);
    } catch {}
  }

  // ---- set-password dialog
  function openDialog(e) {
    target = e;
    $('dlgTitle').textContent = (e.hasPassword ? 'Reset password – ' : 'Create password – ') + e.code + ' ' + e.name;
    document.querySelector('input[name=mode][value=gen]').checked = true;
    $('dlgPw').value = ''; show($('dlgPw'), false); setText($('dlgErr'), '');
    show($('dlgForm'), true); show($('dlgDone'), false);
    $('dlg').showModal();
  }
  document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => {
    const typed = document.querySelector('input[name=mode]:checked').value === 'typed';
    show($('dlgPw'), typed); if (typed) $('dlgPw').focus();
  }));
  $('dlgCancel').addEventListener('click', () => $('dlg').close());
  $('dlgClose').addEventListener('click', () => { $('dlg').close(); $('donePw').textContent = ''; });
  $('dlg').addEventListener('close', () => { $('donePw').textContent = ''; });

  $('dlgOk').addEventListener('click', async () => {
    setText($('dlgErr'), '');
    const typed = document.querySelector('input[name=mode]:checked').value === 'typed';
    $('dlgOk').disabled = true;
    try {
      const r = await api('POST', '/employees/' + encodeURIComponent(target.code) + '/password', typed ? { password: $('dlgPw').value } : {});
      $('doneWho').textContent = r.code + ' · ' + r.name + ' – give them this password:';
      $('donePw').textContent = r.password;
      show($('dlgForm'), false); show($('dlgDone'), true);
      await Promise.all([loadEmployees(false), loadRequests()]);
    } catch (e) {
      if (e.status === 401) { $('dlg').close(); return showLogin(false); }
      setText($('dlgErr'), e.message);
    }
    $('dlgOk').disabled = false;
  });

  $('copyBtn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('donePw').textContent); $('copyBtn').textContent = 'Copied'; }
    catch { $('copyBtn').textContent = 'Select & copy'; }
    setTimeout(() => { $('copyBtn').textContent = 'Copy'; }, 1500);
  });

  // ---- start
  (async function init() {
    try { const me = await api('GET', '/me'); await enter(me.user); }
    catch (e) { showLogin(e.data && e.data.setupNeeded, e.data && e.data.resetHint); }
  })();
})();
