/* Vendor login, registration (with KYC), and assigned rides dashboard */
(function () {
  const $ = id => document.getElementById(id);
  const TOKEN_KEY = 'tgo_vendor_token';
  const DOC_LABEL = { selfie: 'My Photo', photo: 'Vehicle Photo', rc: 'RC Document' };
  const STATUS_LABEL = { pending: 'Pending verification', approved: 'Approved', rejected: 'Rejected' };
  const RIDE_STATUS = { new: 'New', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };

  let token = null;
  try { token = sessionStorage.getItem(TOKEN_KEY); } catch (e) {}
  let vendor = null;
  let rides = [];
  let timer = null;

  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  const fmtDate = d => (d ? d.split('-').reverse().join('-') : '');
  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  function isPdfFile(file) {
    return file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name || ''));
  }
  function isImageFile(file) {
    return file.type.startsWith('image/') || (!file.type && /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name || ''));
  }
  function fileToData(file, maxDim) {
    return new Promise((resolve, reject) => {
      if (!file.size) return reject(new Error('Selected file is empty.'));
      if (file.size > 10 * 1024 * 1024) return reject(new Error('File must be smaller than 10 MB.'));
      if (isPdfFile(file)) {
        if (file.size > 1024 * 1024) return reject(new Error('PDF must be smaller than 1 MB.'));
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('Could not read the file.'));
        r.readAsDataURL(file);
        return;
      }
      if (!isImageFile(file)) return reject(new Error('Please upload an image or PDF file only.'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (!img.width || !img.height) { URL.revokeObjectURL(url); return reject(new Error('Could not open the image.')); }
        const sc = Math.min(1, (maxDim || 800) / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * sc));
        c.height = Math.max(1, Math.round(img.height * sc));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not open the image.')); };
      img.src = url;
    });
  }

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
    catch (e) { throw new Error('Cannot reach the server. Please try again.'); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) {
      setToken(null);
      const err = new Error('Your session has ended. Please log in again.');
      err.auth = true;
      throw err;
    }
    if (!res.ok || data.ok === false) throw new Error(data.error || 'Request failed.');
    return data;
  }

  function setToken(t) {
    token = t;
    try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
  }

  /* ---------- Auth tabs & validation ---------- */
  function switchTab(tab) {
    const isLogin = tab === 'login';
    $('vTabLogin').classList.toggle('active', isLogin);
    $('vTabRegister').classList.toggle('active', !isLogin);
    $('vLoginForm').classList.toggle('active', isLogin);
    $('vRegForm').classList.toggle('active', !isLogin);
    $('vlMsg').textContent = '';
    $('vrMsg').textContent = '';
    clearFormErrors($('vLoginForm'));
    clearFormErrors($('vRegForm'));
  }
  $('vTabLogin').onclick = () => switchTab('login');
  $('vTabRegister').onclick = () => switchTab('register');

  function holderOf(node) { return node.closest('label.check') || node.closest('label') || node.parentElement; }
  function clearErr(node) {
    const h = holderOf(node);
    if (!h) return;
    h.classList.remove('invalid');
    const n = h.classList.contains('check') ? h.nextElementSibling : h.querySelector(':scope > .ferr');
    if (n && n.classList.contains('ferr')) {
      const errId = n.id;
      n.remove();
      if (errId && node.getAttribute('aria-describedby')) {
        const kept = node.getAttribute('aria-describedby').split(/\s+/).filter(x => x && x !== errId).join(' ');
        if (kept) node.setAttribute('aria-describedby', kept);
        else node.removeAttribute('aria-describedby');
      }
    }
    node.removeAttribute('aria-invalid');
  }
  function showErr(node, message) {
    clearErr(node);
    const h = holderOf(node);
    h.classList.add('invalid');
    const d = el('div', message, 'ferr');
    const errId = 'vferr-' + (node.id || Math.random().toString(36).slice(2, 8));
    d.id = errId;
    d.setAttribute('role', 'alert');
    if (h.classList.contains('check')) h.insertAdjacentElement('afterend', d); else h.appendChild(d);
    const prev = (node.getAttribute('aria-describedby') || '').trim();
    node.setAttribute('aria-describedby', prev ? prev + ' ' + errId : errId);
    node.setAttribute('aria-invalid', 'true');
  }
  function clearFormErrors(form) {
    if (!form) return;
    form.querySelectorAll('.ferr').forEach(n => n.remove());
    form.querySelectorAll('.invalid').forEach(n => n.classList.remove('invalid'));
    form.querySelectorAll('[aria-invalid]').forEach(n => n.removeAttribute('aria-invalid'));
    form.querySelectorAll('[aria-describedby]').forEach(n => {
      const kept = n.getAttribute('aria-describedby').split(/\s+/).filter(x => x && !x.startsWith('vferr-')).join(' ');
      if (kept) n.setAttribute('aria-describedby', kept);
      else n.removeAttribute('aria-describedby');
    });
  }
  ['input', 'change'].forEach(ev => {
    $('vLoginForm').addEventListener(ev, e => clearErr(e.target));
    $('vRegForm').addEventListener(ev, e => clearErr(e.target));
  });

  // Aadhaar formatting: 1234 5678 9012
  $('vrAadhaar').addEventListener('input', e => {
    const d = e.target.value.replace(/\D/g, '').slice(0, 12);
    e.target.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
  });

  // Thumb previews with blob URL cleanup
  const thumbUrls = {};
  function clearThumb(inputId, thumbId) {
    if (thumbUrls[inputId]) { URL.revokeObjectURL(thumbUrls[inputId]); delete thumbUrls[inputId]; }
    const th = $(thumbId);
    th.removeAttribute('src');
    th.style.display = 'none';
  }
  function bindThumb(inputId, thumbId) {
    $(inputId).addEventListener('change', e => {
      const f = e.target.files[0];
      if (!f || !isImageFile(f)) { clearThumb(inputId, thumbId); return; }
      if (thumbUrls[inputId]) URL.revokeObjectURL(thumbUrls[inputId]);
      thumbUrls[inputId] = URL.createObjectURL(f);
      const th = $(thumbId);
      th.onerror = () => clearThumb(inputId, thumbId);
      th.src = thumbUrls[inputId];
      th.style.display = 'block';
    });
  }
  bindThumb('vrSelfie', 'vrSelfieThumb');
  bindThumb('vrPhoto', 'vrPhotoThumb');

  /* ---------- Login submit ---------- */
  $('vLoginForm').addEventListener('submit', async e => {
    e.preventDefault();
    clearFormErrors($('vLoginForm'));
    const msg = $('vlMsg');
    msg.textContent = '';
    const phone = $('vlPhone').value.trim();
    const pass = $('vlPass').value;

    const errs = [];
    if (!phone) errs.push([$('vlPhone'), 'Enter your mobile number.']);
    else if (!/^[6-9]\d{9}$/.test(phone)) errs.push([$('vlPhone'), 'Enter a valid 10-digit mobile number.']);
    if (!pass) errs.push([$('vlPass'), 'Enter your password.']);
    if (errs.length) {
      errs.forEach(([n, m]) => showErr(n, m));
      errs[0][0].focus();
      return;
    }

    const btn = $('vlSubmit');
    btn.disabled = true;
    btn.textContent = 'Please wait...';
    try {
      const data = await apiJson('/api/vendor/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password: pass })
      });
      setToken(data.token);
      vendor = data.vendor;
      $('vLoginForm').reset();
      openPanel();
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Login';
    }
  });

  /* ---------- Register submit ---------- */
  $('vRegForm').addEventListener('submit', async e => {
    e.preventDefault();
    clearFormErrors($('vRegForm'));
    const msg = $('vrMsg');
    msg.textContent = '';

    const name = $('vrName').value.trim();
    const phone = $('vrPhone').value.trim();
    const aadhaar = $('vrAadhaar').value.replace(/\D/g, '');
    const company = $('vrCompany').value.trim();
    const model = $('vrModel').value.trim();
    const vehicle = $('vrVehicle').value.trim().toUpperCase();
    const pass = $('vrPass').value;
    const pass2 = $('vrPass2').value;
    const consent = $('vrConsent').checked;
    const fS = $('vrSelfie').files[0];
    const fP = $('vrPhoto').files[0];
    const fR = $('vrRc').files[0];

    const errs = [];
    const add = (node, m) => errs.push([node, m]);
    if (name.length < 2) add($('vrName'), 'Enter your full name (at least 2 letters).');
    if (!phone) add($('vrPhone'), 'Enter your mobile number.');
    else if (!/^[6-9]\d{9}$/.test(phone)) add($('vrPhone'), 'Enter a valid 10-digit mobile number.');
    if (!/^[2-9]\d{11}$/.test(aadhaar)) add($('vrAadhaar'), 'Aadhaar must be 12 digits (cannot start with 0 or 1).');
    if (company.length < 2) add($('vrCompany'), 'Enter car company.');
    if (model.length < 1) add($('vrModel'), 'Enter car model.');
    if (vehicle.length < 4) add($('vrVehicle'), 'Enter valid vehicle number.');

    const checkDoc = (input, emptyMsg, allowPdf) => {
      const f = input.files[0];
      if (!f) return add(input, emptyMsg);
      if (f.size > 10 * 1024 * 1024) return add(input, 'File must be smaller than 10 MB.');
      if (allowPdf && isPdfFile(f)) {
        if (f.size > 1024 * 1024) return add(input, 'PDF must be smaller than 1 MB.');
        return;
      }
      if (!isImageFile(f)) return add(input, allowPdf ? 'Please upload an image or PDF file.' : 'Please upload an image file.');
    };
    checkDoc($('vrSelfie'), 'Upload your photo.', false);
    checkDoc($('vrPhoto'), 'Upload vehicle photo.', false);
    checkDoc($('vrRc'), 'Upload vehicle RC (image or PDF).', true);

    if (pass.length < 8) add($('vrPass'), 'Password must be at least 8 characters.');
    if (!pass2) add($('vrPass2'), 'Confirm your password.');
    else if (pass !== pass2) add($('vrPass2'), 'Passwords do not match.');
    if (!consent) add($('vrConsent'), 'Please accept the verification consent box.');

    if (errs.length) {
      errs.forEach(([n, m]) => showErr(n, m));
      msg.textContent = 'Please correct the ' + (errs.length > 1 ? errs.length + ' highlighted fields.' : 'highlighted field.');
      errs[0][0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => errs[0][0].focus({ preventScroll: true }), 250);
      return;
    }

    const btn = $('vrSubmit');
    btn.disabled = true;
    btn.textContent = 'Submitting...';
    try {
      const conv = async (input, file, dim) => {
        try { return await fileToData(file, dim); }
        catch (err) {
          showErr(input, err.message);
          input.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const h = new Error(err.message); h.handled = true; throw h;
        }
      };
      const selfieDoc = await conv($('vrSelfie'), fS, 600);
      const photoDoc = await conv($('vrPhoto'), fP, 800);
      const rcDoc = await conv($('vrRc'), fR, 800);

      const payload = JSON.stringify({
        name, phone, aadhaar, company, model, vehicle,
        password: pass, consent,
        selfieDoc, photoDoc, rcDoc
      });
      if (payload.length > 4.2 * 1024 * 1024) {
        msg.textContent = 'Uploaded files are too large together. Please use smaller images or PDF.';
        return;
      }

      const data = await apiJson('/api/vendor/register', { method: 'POST', body: payload });
      setToken(data.token);
      vendor = data.vendor;
      $('vRegForm').reset();
      clearThumb('vrSelfie', 'vrSelfieThumb');
      clearThumb('vrPhoto', 'vrPhotoThumb');
      openPanel();
    } catch (err) {
      if (err.handled) msg.textContent = 'Please correct the highlighted field.';
      else msg.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Register as Vendor';
    }
  });

  /* ---------- Dashboard ---------- */
  function showAuth(noticeMsg) {
    stopTimer();
    $('vendorPanel').hidden = true;
    $('vendorAuth').hidden = false;
    if (noticeMsg) $('vlMsg').textContent = noticeMsg;
  }
  function openPanel() {
    $('vendorAuth').hidden = true;
    $('vendorPanel').hidden = false;
    loadMe();
    startTimer();
  }
  async function loadMe() {
    try {
      const d = await apiJson('/api/vendor/me');
      vendor = d.vendor;
      rides = d.bookings || [];
      $('vMsg').textContent = '';
      renderDashboard();
    } catch (e) {
      if (e.auth) return showAuth(e.message);
      $('vMsg').textContent = e.message;
    }
  }

  async function viewOwnDoc(kind) {
    try {
      const res = await api('/api/vendor/files/' + kind);
      if (res.status === 401) { setToken(null); return showAuth('Your session has ended. Please log in again.'); }
      if (!res.ok) throw new Error('Could not load the document.');
      const blob = await res.blob();
      window.TGOViewer.open(blob, (vendor ? vendor.phone : 'vendor') + '-' + kind, DOC_LABEL[kind]);
    } catch (e) { $('vMsg').textContent = e.message; }
  }

  async function completeRide(id, btn) {
    if (btn) btn.disabled = true;
    try {
      await apiJson('/api/vendor/bookings/' + id, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' })
      });
      loadMe();
    } catch (e) {
      if (e.auth) return showAuth(e.message);
      $('vMsg').textContent = e.message;
      if (btn) btn.disabled = false;
    }
  }

  function renderDashboard() {
    if (!vendor) return;
    const st = vendor.status || 'pending';
    const badge = $('vStatusBadge');
    badge.textContent = STATUS_LABEL[st] || st;
    badge.className = 'pill ' + st;

    const notice = $('vNotice');
    if (st === 'pending') {
      notice.textContent = 'Your documents are under admin review. Assigned rides will appear here once your account is approved.';
      notice.hidden = false;
    } else if (st === 'rejected') {
      notice.textContent = 'Your vendor verification was rejected. Please contact the T-GO Travels administrator.';
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }

    const prof = $('vProfile');
    prof.innerHTML = '';
    const item = (label, valueNode) => {
      const d = el('div', null, 'vcard-item');
      d.appendChild(el('span', label, 'vcard-label'));
      if (typeof valueNode === 'string') d.appendChild(el('span', valueNode, 'vcard-val'));
      else d.appendChild(valueNode);
      prof.appendChild(d);
    };
    item('Name', vendor.name);
    item('Mobile', vendor.phone);
    item('Aadhaar', vendor.aadhaarMasked || ('XXXX XXXX ' + String(vendor.aadhaar || '').slice(-4)));
    item('Car', (vendor.company + ' ' + vendor.model).trim());
    item('Vehicle number', vendor.vehicle);

    const docBox = el('div', null, 'cellvals');
    (vendor.docs || []).forEach(kind => {
      const b = el('button', DOC_LABEL[kind] || kind, 'sm');
      b.type = 'button';
      b.onclick = () => viewOwnDoc(kind);
      docBox.appendChild(b);
    });
    item('Uploaded Documents', docBox.childNodes.length ? docBox : '-');

    const box = $('vRides');
    const prevWrap = box.querySelector('.tablewrap');
    const prevScroll = prevWrap ? prevWrap.scrollLeft : 0;
    box.innerHTML = '';
    if (st !== 'approved') {
      box.appendChild(el('p', 'Rides are visible once your account is approved.'));
      return;
    }
    if (!rides.length) {
      box.appendChild(el('p', 'No rides assigned yet.'));
      return;
    }

    const wrap = el('div', null, 'tablewrap');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Assigned rides');
    const tb = el('table');
    const cols = ['ID', 'Service', 'Customer', 'Mobile', 'Pickup', 'Drop', 'When', 'Trip', 'Return', 'Seats', 'Status', 'Action'];
    const thead = el('thead');
    const head = el('tr');
    cols.forEach(h => { const th = el('th', h); th.scope = 'col'; head.appendChild(th); });
    thead.appendChild(head);
    tb.appendChild(thead);

    const tbody = el('tbody');
    rides.forEach(b => {
      const r = el('tr');
      const vals = [
        b.id,
        b.mode === 'rent' ? 'Rent' : 'Self Drive',
        b.name,
        b.phone,
        b.pickup,
        b.drop,
        fmtDate(b.date) + ' ' + fmtTime(b.time),
        b.trip === 'round' ? 'Round trip' : 'One way',
        b.trip === 'round' ? fmtDate(b.retDate) + ' ' + fmtTime(b.retTime) : '-',
        b.seats + ' Seater'
      ];
      vals.forEach((v, idx) => {
        const td = el('td', v);
        td.dataset.label = cols[idx];
        r.appendChild(td);
      });

      const stTd = el('td');
      stTd.dataset.label = 'Status';
      stTd.appendChild(el('span', RIDE_STATUS[b.status] || b.status, 'pill b-' + b.status));
      r.appendChild(stTd);

      const act = el('td', null, 'acts');
      act.dataset.label = 'Action';
      const actBox = el('div', null, 'cellvals');
      const call = el('a', 'Call customer', 'sm wa');
      call.href = 'tel:+91' + b.phone;
      actBox.appendChild(call);
      if (b.status === 'confirmed') {
        const doneBtn = el('button', 'Mark Completed', 'sm ok');
        doneBtn.type = 'button';
        doneBtn.onclick = () => completeRide(b.id, doneBtn);
        actBox.appendChild(doneBtn);
      }
      act.appendChild(actBox);
      r.appendChild(act);
      tbody.appendChild(r);
    });
    tb.appendChild(tbody);
    wrap.appendChild(tb);
    box.appendChild(wrap);
    if (prevScroll) wrap.scrollLeft = prevScroll;
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(() => {
      const viewer = $('viewer');
      if (token && location.hash === '#vendor' && !document.hidden && (!viewer || !viewer.open)) loadMe();
    }, 20000);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  $('vRefresh').onclick = loadMe;
  $('vLogoutBtn').onclick = async () => {
    try { await api('/api/vendor/logout', { method: 'POST' }); } catch (e) {}
    setToken(null);
    stopTimer();
    vendor = null;
    rides = [];
    $('vProfile').innerHTML = '';
    $('vRides').innerHTML = '';
    $('vNotice').hidden = true;
    switchTab('login');
    showAuth();
  };

  function route() {
    if (location.hash !== '#vendor') { stopTimer(); return; }
    if (token) openPanel();
    else showAuth();
  }
  window.addEventListener('hashchange', route);
  route();
})();
