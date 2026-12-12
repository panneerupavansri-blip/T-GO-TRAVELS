/* Admin area (one admin only).
   Opened with  #admin  - there is no link to it for visitors.
   Everything shown here comes from the T-GO server after the admin logs in. */
(function () {
  const $ = id => document.getElementById(id);
  const TOKEN_KEY = 'tgo_admin_token';
  const DOC_LABEL = { aadhaar: 'Aadhaar', licence: 'Licence', photo: 'Photo', selfie: 'Selfie', rc: 'RC' };
  const STATUS_LABEL = { new: 'New', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
  const VENDOR_STATUS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };

  let token = null;
  try { token = sessionStorage.getItem(TOKEN_KEY); } catch (e) {}
  let authMode = 'login';           // login | setup | closed
  let needsCode = false;
  let timer = null, armed = null, armedVendor = null;
  let bookings = [], vendors = [];
  let filterQ = '', filterStatus = 'all';
  let vendorFilterQ = '', vendorFilterStatus = 'all';
  let adminTab = 'bookings';
  const revealedAadhaar = new Set();

  /* ---------- small helpers ---------- */
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  const fmtDate = d => d ? d.split('-').reverse().join('-') : '';
  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  /* ---------- server calls ---------- */
  function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(window.TGO_CONFIG.url(path), Object.assign({}, opts, { headers }));
  }
  async function apiJson(path, opts) {
    let res;
    try { res = await api(path, opts); }
    catch (e) { throw new Error('Cannot reach the server. Please make sure it is running.'); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) {
      setToken(null);
      const err = new Error('Your session has ended. Please log in again.'); err.auth = true; throw err;
    }
    if (!res.ok || data.ok === false) throw new Error(data.error || 'Request failed.');
    return data;
  }

  function setToken(t) {
    token = t;
    try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    chrome();
  }
  function chrome() {                                 // Admin link + Logout are visible to the admin only
    $('navAdmin').style.display = token ? '' : 'none';
    $('logoutBtn').style.display = (token && location.hash !== '#vendor') ? '' : 'none';
    window.dispatchEvent(new Event('tgo-chrome'));
  }

  /* ---------- admin register / login (tabs) ---------- */
  let status = null;                  // answer of /api/admin/status

  function setTab(tab) {
    const reg = (tab === 'register');
    authMode = reg ? 'setup' : 'login';
    needsCode = !!(status && status.needsCode);
    $('adminTabLogin').classList.toggle('active', !reg);
    $('adminTabRegister').classList.toggle('active', reg);
    $('aMsg').textContent = '';

    let note = '';
    let blocked = false;
    if (reg) {
      if (status && status.setup) {
        note = 'An admin is already registered. Only one admin is allowed, so registration is closed. Please log in.'; blocked = true;
      } else if (status && !status.needsCode && !status.local) {
        note = 'Admin registration can only be done on the server computer.'; blocked = true;
      } else {
        note = 'Register the admin account. Only one admin is allowed. Use a password of at least 8 characters.';
      }
    } else if (status && !status.setup) {
      note = 'No admin account yet. Please register first.'; blocked = true;
    }

    $('adminAuthNote').textContent = note;
    $('adminAuthNote').hidden = !note;
    $('adminForm').hidden = blocked;
    $('aPass2Wrap').hidden = !reg;
    $('aCodeWrap').hidden = !(reg && needsCode);
    $('aPass').autocomplete = reg ? 'new-password' : 'current-password';
    $('aSubmit').textContent = reg ? 'Register admin' : 'Login';
  }
  $('adminTabLogin').onclick = () => setTab('login');
  $('adminTabRegister').onclick = () => setTab('register');

  async function showAuth(noticeMsg) {
    $('adminPanel').hidden = true;
    $('adminAuth').hidden = false;
    try {
      status = await apiJson('/api/admin/status');
      setTab(status.setup ? 'login' : 'register');
      if (noticeMsg) $('aMsg').textContent = noticeMsg;
    } catch (e) {
      status = null;
      setTab('login');
      $('aMsg').textContent = noticeMsg || e.message;
    }
  }

  /* field errors: shown under the exact field that has the mistake */
  function clearFieldErr(input) {
    const h = input.closest('label');
    if (!h) return;
    h.classList.remove('invalid');
    h.querySelectorAll(':scope > .ferr').forEach(n => n.remove());
    input.removeAttribute('aria-invalid');
  }
  function showFieldErr(input, message) {
    clearFieldErr(input);
    const h = input.closest('label');
    h.classList.add('invalid');
    h.appendChild(el('div', message, 'ferr'));
    input.setAttribute('aria-invalid', 'true');
  }
  ['aPhone', 'aPass', 'aPass2', 'aCode'].forEach(id => $(id).addEventListener('input', () => clearFieldErr($(id))));

  $('adminForm').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('aMsg'); msg.textContent = '';
    ['aPhone', 'aPass', 'aPass2', 'aCode'].forEach(id => clearFieldErr($(id)));
    const phone = $('aPhone').value.trim(), pass = $('aPass').value;

    const errs = [];
    if (!phone) errs.push(['aPhone', 'Enter your mobile number.']);
    else if (!/^\d{10}$/.test(phone)) errs.push(['aPhone', 'The mobile number must be exactly 10 digits.']);
    if (!pass) errs.push(['aPass', 'Enter the password.']);
    else if (authMode === 'setup' && pass.length < 8) errs.push(['aPass', 'The password must be at least 8 characters.']);
    if (authMode === 'setup') {
      if (!$('aPass2').value) errs.push(['aPass2', 'Type the password again to confirm.']);
      else if (pass !== $('aPass2').value) errs.push(['aPass2', 'The passwords do not match.']);
      if (needsCode && !$('aCode').value) errs.push(['aCode', 'Enter the setup code.']);
    }
    if (errs.length) {
      errs.forEach(x => showFieldErr($(x[0]), x[1]));
      $(errs[0][0]).focus();
      return;
    }

    const btn = $('aSubmit'); btn.disabled = true;
    try {
      const data = await apiJson(authMode === 'setup' ? '/api/admin/setup' : '/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password: pass, code: needsCode ? $('aCode').value : undefined })
      });
      setToken(data.token);
      $('adminForm').reset();
      openPanel();
    } catch (err) {
      if (/setup code/i.test(err.message)) showFieldErr($('aCode'), err.message);
      else msg.textContent = err.message;
    } finally { btn.disabled = false; }
  });

  /* ---------- admin panel (bookings + vendors) ---------- */
  function setAdminTab(tab) {
    adminTab = tab === 'vendors' ? 'vendors' : 'bookings';
    $('adminTabBookings').classList.toggle('active', adminTab === 'bookings');
    $('adminTabVendors').classList.toggle('active', adminTab === 'vendors');
    $('adminBookingsPane').hidden = adminTab !== 'bookings';
    $('adminVendorsPane').hidden = adminTab !== 'vendors';
  }
  $('adminTabBookings').onclick = () => setAdminTab('bookings');
  $('adminTabVendors').onclick = () => setAdminTab('vendors');

  function openPanel() {
    $('adminAuth').hidden = true;
    $('adminPanel').hidden = false;
    setAdminTab(adminTab);
    loadBookings();
    startTimer();
  }
  async function loadBookings() {
    try {
      const [bd, vd] = await Promise.all([
        apiJson('/api/admin/bookings'),
        apiJson('/api/admin/vendors')
      ]);
      bookings = bd.bookings || [];
      vendors = vd.vendors || [];
      $('adminMsg').textContent = '';
      const now = new Date();
      $('adminUpdated').textContent = 'Updated ' + fmtTime(now.getHours() + ':' + now.getMinutes());
      render();
      renderVendors();
    } catch (e) {
      if (e.auth) return showAuth(e.message);
      $('adminMsg').textContent = e.message;
    }
  }
  function render() {
    const count = s => bookings.filter(b => b.status === s).length;
    $('adminCounts').textContent = 'Total: ' + bookings.length + '   |   New: ' + count('new') + '   |   Confirmed: ' +
      count('confirmed') + '   |   Completed: ' + count('completed') + '   |   Cancelled: ' + count('cancelled');

    const tools = $('adminTools');
    if (tools) tools.hidden = !bookings.length;

    const box = $('adminTable');
    const prevWrap = box.querySelector('.tablewrap');
    const prevScroll = prevWrap ? prevWrap.scrollLeft : 0;
    box.innerHTML = '';
    if (!bookings.length) { box.appendChild(el('p', 'No bookings yet.')); return; }

    const term = filterQ.trim().toLowerCase();
    const list = bookings.filter(b => {
      if (filterStatus !== 'all' && b.status !== filterStatus) return false;
      if (!term) return true;
      return [b.id, b.name, b.phone, b.pickup, b.drop, b.vendorName, b.vendorVehicle].join(' ').toLowerCase().includes(term);
    });
    if (!list.length) { box.appendChild(el('p', 'No matching bookings.')); return; }

    const approvedVendors = vendors.filter(v => v.status === 'approved');
    const wrap = el('div', null, 'tablewrap');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Bookings');
    const tb = el('table');
    const cols = ['ID', 'Service', 'Customer', 'Mobile', 'Pickup', 'Drop', 'When', 'Trip', 'Return', 'Seats', 'Documents', 'Vendor', 'Status', 'Alert', 'Action'];
    const thead = el('thead');
    const head = el('tr');
    cols.forEach(h => { const th = el('th', h); th.scope = 'col'; head.appendChild(th); });
    thead.appendChild(head);
    tb.appendChild(thead);

    const tbody = el('tbody');
    list.forEach(b => {
      const r = el('tr');
      const cells = [
        b.id, b.mode === 'rent' ? 'Rent' : 'Self Drive', b.name, b.phone, b.pickup, b.drop,
        fmtDate(b.date) + ' ' + fmtTime(b.time),
        b.trip === 'round' ? 'Round trip' : 'One way',
        b.trip === 'round' ? fmtDate(b.retDate) + ' ' + fmtTime(b.retTime) : '-',
        b.seats + ' Seater'
      ];
      cells.forEach((v, idx) => {
        const td = el('td', v);
        td.dataset.label = cols[idx];
        r.appendChild(td);
      });

      const docs = el('td');
      docs.dataset.label = 'Documents';
      if (b.docs && b.docs.length) {
        const dbox = el('div', null, 'cellvals');
        b.docs.forEach(kind => {
          const x = el('button', DOC_LABEL[kind] || kind, 'sm'); x.type = 'button';
          x.onclick = () => viewDoc('/api/admin/bookings/' + b.id + '/files/' + kind, b.id + '-' + kind, DOC_LABEL[kind]);
          dbox.appendChild(x);
        });
        docs.appendChild(dbox);
      } else docs.textContent = '-';
      r.appendChild(docs);

      const vTd = el('td');
      vTd.dataset.label = 'Vendor';
      if (approvedVendors.length || b.vendorPhone) {
        const sel = el('select', null, 'assignsel');
        sel.setAttribute('aria-label', 'Assign vendor for ' + b.id);
        const noneOpt = el('option', 'Unassigned'); noneOpt.value = ''; sel.appendChild(noneOpt);
        approvedVendors.forEach(v => {
          const opt = el('option', v.name + ' (' + v.vehicle + ')');
          opt.value = v.phone;
          sel.appendChild(opt);
        });
        if (b.vendorPhone && !approvedVendors.some(v => v.phone === b.vendorPhone)) {
          const curOpt = el('option', (b.vendorName || b.vendorPhone) + (b.vendorVehicle ? ' (' + b.vendorVehicle + ')' : ''));
          curOpt.value = b.vendorPhone;
          sel.appendChild(curOpt);
        }
        sel.value = b.vendorPhone || '';
        sel.onchange = () => assignVendor(b.id, sel.value);
        vTd.appendChild(sel);
      } else {
        vTd.textContent = '-';
      }
      r.appendChild(vTd);

      const st = el('td');
      st.dataset.label = 'Status';
      st.appendChild(el('span', STATUS_LABEL[b.status] || b.status, 'pill b-' + b.status));
      r.appendChild(st);

      const alertTd = el('td');
      alertTd.dataset.label = 'Alert';
      const alertBox = el('div', null, 'cellvals');
      alertBox.appendChild(el('span', b.notified ? 'Admin: Sent' : 'Admin: Pending', 'pill ' + (b.notified ? 'b-confirmed' : 'pending')));
      if (!b.notified) {
        const rs = el('button', 'Resend Admin', 'sm'); rs.type = 'button';
        rs.onclick = () => resend(b.id, rs);
        alertBox.appendChild(rs);
      }
      if (b.status === 'confirmed') {
        alertBox.appendChild(el('span', b.customerNotified ? 'Customer: Sent' : 'Customer: Pending', 'pill ' + (b.customerNotified ? 'b-confirmed' : 'pending')));
      }
      alertTd.appendChild(alertBox);
      r.appendChild(alertTd);

      const act = el('td', null, 'acts');
      act.dataset.label = 'Action';
      const actBox = el('div', null, 'cellvals');
      const mk = (label, cls, fn) => { const x = el('button', label, 'sm ' + cls); x.type = 'button'; x.onclick = () => fn(x); actBox.appendChild(x); };
      if (b.status === 'confirmed') {
        mk(b.customerNotified ? 'Resend to Customer' : 'Send Confirmation', 'wa', btn => notifyCustomer(b.id, btn));
      }
      if (b.status !== 'confirmed') mk('Confirm',  'ok', btn => setStatus(b.id, 'confirmed', btn));
      if (b.status !== 'completed') mk('Complete', '',   btn => setStatus(b.id, 'completed', btn));
      if (b.status !== 'cancelled') mk('Cancel',   'no', btn => setStatus(b.id, 'cancelled', btn));
      mk(armed === b.id ? 'Sure? Delete' : 'Delete', 'danger', btn => {
        if (armed === b.id) return removeBooking(b.id, btn);
        armed = b.id; render();
      });
      act.appendChild(actBox);
      r.appendChild(act);
      tbody.appendChild(r);
    });
    tb.appendChild(tbody);
    wrap.appendChild(tb);
    box.appendChild(wrap);
    if (prevScroll) wrap.scrollLeft = prevScroll;
  }

  function renderVendors() {
    const count = s => vendors.filter(v => (v.status || 'pending') === s).length;
    const pendingCount = count('pending');
    $('adminTabVendors').textContent = pendingCount ? 'Vendors (' + pendingCount + ')' : 'Vendors';
    $('adminVendorCounts').textContent = 'Total: ' + vendors.length + '   |   Pending: ' + pendingCount +
      '   |   Approved: ' + count('approved') + '   |   Rejected: ' + count('rejected');

    const tools = $('vendorTools');
    if (tools) tools.hidden = !vendors.length;

    const box = $('adminVendorTable');
    const prevWrap = box.querySelector('.tablewrap');
    const prevScroll = prevWrap ? prevWrap.scrollLeft : 0;
    box.innerHTML = '';
    if (!vendors.length) { box.appendChild(el('p', 'No vendors registered yet.')); return; }

    const term = vendorFilterQ.trim().toLowerCase();
    const list = vendors.filter(v => {
      if (vendorFilterStatus !== 'all' && (v.status || 'pending') !== vendorFilterStatus) return false;
      if (!term) return true;
      return [v.name, v.phone, v.vehicle, v.company, v.model].join(' ').toLowerCase().includes(term);
    });
    if (!list.length) { box.appendChild(el('p', 'No matching vendors.')); return; }

    const wrap = el('div', null, 'tablewrap');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Vendors');
    const tb = el('table');
    const cols = ['Name', 'Mobile', 'Aadhaar', 'Car', 'Vehicle', 'Documents', 'Status', 'Action'];
    const thead = el('thead');
    const head = el('tr');
    cols.forEach(h => { const th = el('th', h); th.scope = 'col'; head.appendChild(th); });
    thead.appendChild(head);
    tb.appendChild(thead);

    const tbody = el('tbody');
    const fmtAadhaar = a => String(a || '').replace(/(\d{4})(?=\d)/g, '$1 ');
    list.forEach(v => {
      const st = v.status || 'pending';
      const r = el('tr');
      [v.name, v.phone].forEach((val, idx) => {
        const td = el('td', val); td.dataset.label = cols[idx]; r.appendChild(td);
      });

      const aTd = el('td');
      aTd.dataset.label = 'Aadhaar';
      const aBox = el('div', null, 'cellvals');
      const showFull = revealedAadhaar.has(v.phone) && v.aadhaar;
      aBox.appendChild(el('span', showFull ? fmtAadhaar(v.aadhaar) : (v.aadhaarMasked || 'XXXX XXXX')));
      if (v.aadhaar) {
        const eye = el('button', showFull ? 'Hide' : 'Show', 'sm'); eye.type = 'button';
        eye.onclick = () => {
          if (revealedAadhaar.has(v.phone)) revealedAadhaar.delete(v.phone);
          else revealedAadhaar.add(v.phone);
          renderVendors();
        };
        aBox.appendChild(eye);
      }
      aTd.appendChild(aBox);
      r.appendChild(aTd);

      const carTd = el('td', ((v.company || '') + ' ' + (v.model || '')).trim() || '-');
      carTd.dataset.label = 'Car'; r.appendChild(carTd);
      const vehTd = el('td', v.vehicle); vehTd.dataset.label = 'Vehicle'; r.appendChild(vehTd);

      const docs = el('td');
      docs.dataset.label = 'Documents';
      if (v.docs && v.docs.length) {
        const dbox = el('div', null, 'cellvals');
        v.docs.forEach(kind => {
          const x = el('button', DOC_LABEL[kind] || kind, 'sm'); x.type = 'button';
          x.onclick = () => viewDoc('/api/admin/vendors/' + v.phone + '/files/' + kind, 'vendor-' + v.phone + '-' + kind, DOC_LABEL[kind]);
          dbox.appendChild(x);
        });
        docs.appendChild(dbox);
      } else docs.textContent = '-';
      r.appendChild(docs);

      const stTd = el('td');
      stTd.dataset.label = 'Status';
      stTd.appendChild(el('span', VENDOR_STATUS[st] || st, 'pill ' + st));
      r.appendChild(stTd);

      const act = el('td', null, 'acts');
      act.dataset.label = 'Action';
      const actBox = el('div', null, 'cellvals');
      const mk = (label, cls, fn) => { const x = el('button', label, 'sm ' + cls); x.type = 'button'; x.onclick = () => fn(x); actBox.appendChild(x); };
      if (st !== 'approved') mk('Approve', 'ok', btn => setVendorStatus(v.phone, 'approved', btn));
      if (st !== 'rejected') mk('Reject',  'no', btn => setVendorStatus(v.phone, 'rejected', btn));
      if (st !== 'pending')  mk('Pending', '',   btn => setVendorStatus(v.phone, 'pending', btn));
      mk(armedVendor === v.phone ? 'Sure? Delete' : 'Delete', 'danger', btn => {
        if (armedVendor === v.phone) return removeVendor(v.phone, btn);
        armedVendor = v.phone; renderVendors();
      });
      act.appendChild(actBox);
      r.appendChild(act);
      tbody.appendChild(r);
    });
    tb.appendChild(tbody);
    wrap.appendChild(tb);
    box.appendChild(wrap);
    if (prevScroll) wrap.scrollLeft = prevScroll;
  }

  async function withBtn(btn, fn) {
    if (btn) {
      if (btn.disabled) return;
      btn.disabled = true;
    }
    try { await fn(); }
    finally { if (btn && btn.isConnected) btn.disabled = false; }
  }
  async function assignVendor(id, vendorPhone) {
    try {
      await apiJson('/api/admin/bookings/' + id, {
        method: 'PATCH',
        body: JSON.stringify({ vendorPhone: vendorPhone || null })
      });
      loadBookings();
    } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
  }
  async function setVendorStatus(phone, status, btn) {
    await withBtn(btn, async () => {
      try {
        await apiJson('/api/admin/vendors/' + phone, { method: 'PATCH', body: JSON.stringify({ status }) });
        armedVendor = null;
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }
  async function removeVendor(phone, btn) {
    await withBtn(btn, async () => {
      try {
        await apiJson('/api/admin/vendors/' + phone, { method: 'DELETE' });
        armedVendor = null;
        revealedAadhaar.delete(phone);
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }

  async function setStatus(id, status, btn) {
    await withBtn(btn, async () => {
      try {
        const d = await apiJson('/api/admin/bookings/' + id, { method: 'PATCH', body: JSON.stringify({ status }) });
        armed = null;
        if (status === 'confirmed') showConfirmNotice(bookings.find(x => x.id === id), d);
        else $('adminNotice').hidden = true;
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }
  async function notifyCustomer(id, btn) {
    await withBtn(btn, async () => {
      try {
        const d = await apiJson('/api/admin/bookings/' + id + '/notify-customer', { method: 'POST' });
        showConfirmNotice(bookings.find(x => x.id === id), d);
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }
  function showConfirmNotice(b, d) {
    const box = $('adminNotice');
    box.textContent = '';
    if (!b) { box.hidden = true; return; }
    if (d && d.customerNotified) {
      box.appendChild(el('span', 'Booking ' + b.id + ' confirmed. WhatsApp confirmation sent to ' + b.name + ' (' + b.phone + ') as T-GO Travels.'));
    } else {
      const err = (d && d.customerNotifyError) || 'Meta WhatsApp Business API is not configured yet.';
      box.appendChild(el('span', 'Booking ' + b.id + ' confirmed. Customer WhatsApp not sent: ' + err));
      const retry = el('button', 'Retry Send', 'sm wa'); retry.type = 'button';
      retry.onclick = () => notifyCustomer(b.id, retry);
      box.appendChild(retry);
    }
    const x = el('button', 'Dismiss', 'sm'); x.type = 'button'; x.onclick = () => { box.hidden = true; };
    box.appendChild(x);
    box.hidden = false;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  async function resend(id, btn) {
    await withBtn(btn, async () => {
      try {
        const d = await apiJson('/api/admin/bookings/' + id + '/resend', { method: 'POST' });
        if (d && d.notified === false) {
          $('adminMsg').textContent = 'Admin alert could not be delivered yet' + (d.error ? ': ' + d.error : ' (saved for retry).');
        } else {
          $('adminMsg').textContent = '';
        }
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }
  function exportCsv() {
    const q = v => {
      const s = String(v == null ? '' : v);
      return '"' + (/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"';
    };
    let rows, filename;
    if (adminTab === 'vendors') {
      rows = [['Name', 'Mobile', 'Aadhaar (masked)', 'Car', 'Vehicle', 'Status', 'Created']];
      vendors.forEach(v => rows.push([
        v.name, v.phone, v.aadhaarMasked, ((v.company || '') + ' ' + (v.model || '')).trim(),
        v.vehicle, v.status || 'pending', v.createdAt
      ]));
      filename = 'tgo-vendors-' + new Date().toISOString().slice(0, 10) + '.csv';
    } else {
      rows = [['ID', 'Created', 'Service', 'Customer', 'Mobile', 'Pickup', 'Drop', 'Pickup date', 'Pickup time',
               'Trip', 'Return date', 'Return time', 'Seats', 'Assigned vendor', 'Status', 'Documents']];
      bookings.forEach(b => rows.push([b.id, b.createdAt, b.mode === 'rent' ? 'Rent' : 'Self Drive', b.name, b.phone, b.pickup, b.drop,
        fmtDate(b.date), fmtTime(b.time), b.trip === 'round' ? 'Round trip' : 'One way',
        b.trip === 'round' ? fmtDate(b.retDate) : '', b.trip === 'round' ? fmtTime(b.retTime) : '',
        b.seats, b.vendorName ? (b.vendorName + ' (' + b.vendorVehicle + ')') : '', b.status, (b.docs || []).join(' / ')]));
      filename = 'tgo-bookings-' + new Date().toISOString().slice(0, 10) + '.csv';
    }
    const blob = new Blob(['\uFEFF' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function removeBooking(id, btn) {
    await withBtn(btn, async () => {
      try {
        await apiJson('/api/admin/bookings/' + id, { method: 'DELETE' });
        armed = null;
        $('adminNotice').hidden = true;
        loadBookings();
      } catch (e) { $('adminMsg').textContent = e.message; if (e.auth) showAuth(e.message); }
    });
  }

  /* ---------- document viewer ---------- */
  async function viewDoc(urlPath, filename, altText) {
    try {
      const res = await api(urlPath);
      if (res.status === 401) { setToken(null); return showAuth('Your session has ended. Please log in again.'); }
      if (!res.ok) throw new Error('Could not load the document.');
      const blob = await res.blob();
      window.TGOViewer.open(blob, filename, altText);
    } catch (e) { $('adminMsg').textContent = e.message; }
  }

  /* ---------- auto refresh, logout, routing ---------- */
  function startTimer() {
    stopTimer();
    timer = setInterval(() => {
      const viewer = $('viewer');
      if (token && location.hash === '#admin' && !document.hidden && !armed && !armedVendor && (!viewer || !viewer.open)) {
        loadBookings();
      }
    }, 20000);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  if ($('adminSearch')) $('adminSearch').addEventListener('input', e => { filterQ = e.target.value; render(); });
  if ($('adminFilter')) $('adminFilter').addEventListener('change', e => { filterStatus = e.target.value; render(); });
  if ($('vendorSearch')) $('vendorSearch').addEventListener('input', e => { vendorFilterQ = e.target.value; renderVendors(); });
  if ($('vendorFilter')) $('vendorFilter').addEventListener('change', e => { vendorFilterStatus = e.target.value; renderVendors(); });
  $('adminRefresh').onclick = loadBookings;
  $('adminExport').onclick = exportCsv;
  $('logoutBtn').onclick = async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch (e) {}
    setToken(null); stopTimer(); armed = null; armedVendor = null; bookings = []; vendors = [];
    filterQ = ''; filterStatus = 'all'; vendorFilterQ = ''; vendorFilterStatus = 'all';
    if ($('adminSearch')) $('adminSearch').value = '';
    if ($('adminFilter')) $('adminFilter').value = 'all';
    if ($('vendorSearch')) $('vendorSearch').value = '';
    if ($('vendorFilter')) $('vendorFilter').value = 'all';
    if ($('adminTools')) $('adminTools').hidden = true;
    if ($('vendorTools')) $('vendorTools').hidden = true;
    $('adminNotice').hidden = true;
    $('adminTable').innerHTML = '';
    $('adminVendorTable').innerHTML = '';
    window.TGOViewer.close();
    location.hash = '#home';
  };

  function route() {
    chrome();
    if (location.hash !== '#admin') { stopTimer(); armed = null; armedVendor = null; return; }
    if (token) openPanel(); else showAuth();
  }
  window.addEventListener('hashchange', route);
  // Quiet shortcut for the admin: click the logo 3 times to open the admin page
  let logoClicks = [];
  $('logoSlot').addEventListener('click', () => {
    const now = Date.now();
    logoClicks = logoClicks.filter(t => now - t < 2500);
    logoClicks.push(now);
    if (logoClicks.length >= 3) { logoClicks = []; location.hash = '#admin'; }
  });

  chrome();
  route();
})();
