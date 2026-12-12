/* Car booking form. Customers do not need to log in.
   The booking is sent to the T-GO server, which stores it and messages the admin. */
(function () {
  const $ = id => document.getElementById(id);
  const MODE_LABEL = { rent: 'Rent', self: 'Self Drive' };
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
        const sc = Math.min(1, (maxDim || 900) / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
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
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function today() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  /* ---------- 12-hour time picker (hour / minutes / AM-PM) ---------- */
  function fillTimePicker(id) {
    const add = (sel, value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; sel.appendChild(o); };
    const H = $(id + 'H'), M = $(id + 'M'), P = $(id + 'P');
    add(H, '', 'Hour');   for (let i = 1; i <= 12; i++) add(H, String(i), String(i));
    add(M, '', 'Min');    for (let i = 0; i < 60; i++) add(M, String(i), String(i).padStart(2, '0'));
    add(P, '', 'AM/PM');  add(P, 'AM', 'AM'); add(P, 'PM', 'PM');
  }
  // returns "HH:MM" (24-hour, what the server expects) or '' if the time is not completely chosen
  function getTime(id) {
    const h = $(id + 'H').value, m = $(id + 'M').value, p = $(id + 'P').value;
    if (!h || !m || !p) return '';
    let hh = Number(h) % 12;
    if (p === 'PM') hh += 12;
    return String(hh).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  fillTimePicker('bTime');
  fillTimePicker('bRetTime');

  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  function fmtDate(d) {
    if (!d) return '';
    const [y, m, day] = d.split('-');
    return day + '-' + m + '-' + y;
  }

  /* ================= Public booking form ================= */
  const form = $('bookForm');
  if (form) {
    let mode = null, seats = '5', trip = 'one';

    function segment(id, onPick) {
      const box = $(id);
      box.querySelectorAll('.segbtn').forEach(b => b.addEventListener('click', () => {
        box.querySelectorAll('.segbtn').forEach(x => x.classList.toggle('active', x === b));
        onPick(b.dataset.value);
      }));
    }
    function setSeg(id, value) {
      $(id).querySelectorAll('.segbtn').forEach(b => b.classList.toggle('active', b.dataset.value === value));
    }
    function syncDocs() { $('docsBox').hidden = (mode !== 'self'); }
    segment('seatSeg', v => { seats = v; });
    function syncReturn() { $('retBox').hidden = (trip !== 'round'); }
    segment('tripSeg', v => { trip = v; syncReturn(); });
    $('bDate').addEventListener('change', () => { $('bRetDate').min = $('bDate').value || today(); });

    // Services page: choose Rent / Self Drive, then the trip form opens below
    const panel = $('bookPanel');
    function setStep(n) {
      [1, 2, 3].forEach(i => {
        const li = $('st' + i);
        li.classList.toggle('on', i <= n);
        if (i === n) li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
      });
    }
    setStep(1);
    function markCards(m) {
      document.querySelectorAll('.svccard').forEach(c => {
        const on = c.dataset.mode === m;
        c.classList.toggle('selected', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function chooseMode(m) {
      mode = m;
      markCards(m);
      clearAllErrors();
      $('modeBadge').textContent = MODE_LABEL[m];
      $('bMsg').textContent = '';
      $('bookDone').classList.remove('show');
      panel.hidden = false;
      syncDocs();
      setStep(2);
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    document.querySelectorAll('.svccard').forEach(c => c.addEventListener('click', () => chooseMode(c.dataset.mode)));
    $('changeService').addEventListener('click', () => {
      mode = null; markCards(null); clearAllErrors(); $('bMsg').textContent = ''; panel.hidden = true; setStep(1); syncDocs();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // India location pickers
    window.TGOPlaces.attach($('bPickup'), $('bPickupList'));
    window.TGOPlaces.attach($('bDrop'), $('bDropList'));

    $('bDate').min = today();
    $('bRetDate').min = today();
    syncDocs();

    // photo preview (revoke old object URL to avoid memory leaks)
    let thumbUrl = null;
    function clearThumb() {
      if (thumbUrl) { URL.revokeObjectURL(thumbUrl); thumbUrl = null; }
      const th = $('bPhotoThumb');
      th.removeAttribute('src');
      th.style.display = 'none';
    }
    $('bPhoto').addEventListener('change', e => {
      const f = e.target.files[0], th = $('bPhotoThumb');
      if (!f || !isImageFile(f)) { clearThumb(); return; }
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
      thumbUrl = URL.createObjectURL(f);
      th.onerror = clearThumb;
      th.src = thumbUrl; th.style.display = 'block';
    });

    /* ---------- field errors: the message appears under the field that has the mistake ---------- */
    function holderOf(node) { return node.closest('.field') || node.closest('label.check') || node.parentElement; }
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
      const errId = 'ferr-' + (node.id || Math.random().toString(36).slice(2, 8));
      d.id = errId;
      d.setAttribute('role', 'alert');
      if (h.classList.contains('check')) h.insertAdjacentElement('afterend', d); else h.appendChild(d);
      const prevDesc = (node.getAttribute('aria-describedby') || '').trim();
      node.setAttribute('aria-describedby', prevDesc ? prevDesc + ' ' + errId : errId);
      node.setAttribute('aria-invalid', 'true');
    }
    function clearAllErrors() {
      form.querySelectorAll('.ferr').forEach(n => n.remove());
      form.querySelectorAll('.invalid').forEach(n => n.classList.remove('invalid'));
      form.querySelectorAll('[aria-invalid]').forEach(n => n.removeAttribute('aria-invalid'));
      form.querySelectorAll('[aria-describedby]').forEach(n => {
        const kept = n.getAttribute('aria-describedby').split(/\s+/).filter(x => x && !x.startsWith('ferr-')).join(' ');
        if (kept) n.setAttribute('aria-describedby', kept);
        else n.removeAttribute('aria-describedby');
      });
    }
    ['input', 'change', 'placechosen'].forEach(ev => form.addEventListener(ev, e => clearErr(e.target)));

    function missingTimeParts(id) {
      const parts = [];
      if (!$(id + 'H').value) parts.push('the hour');
      if (!$(id + 'M').value) parts.push('the minutes');
      if (!$(id + 'P').value) parts.push('AM or PM');
      return parts;
    }
    function firstEmptyTimeSelect(id) { return ['H', 'M', 'P'].map(x => $(id + x)).find(s => !s.value) || $(id + 'H'); }

    // returns a list of { node, message } in the order the fields appear on the page
    function validate() {
      const errs = [];
      const add = (node, message) => errs.push({ node, message });
      const pickup = $('bPickup'), drop = $('bDrop');
      const date = $('bDate').value, time = getTime('bTime');
      const retDate = $('bRetDate').value, retTime = getTime('bRetTime');
      const phone = $('bPhone').value.trim();

      if (!window.TGOPlaces.isChosen(pickup)) add(pickup, pickup.value.trim() ? 'Please choose this place from the suggestions list.' : 'Enter the pickup location.');
      if (!window.TGOPlaces.isChosen(drop))   add(drop, drop.value.trim() ? 'Please choose this place from the suggestions list.' : 'Enter the drop location.');
      else if (window.TGOPlaces.isChosen(pickup) && pickup.value.trim().toLowerCase() === drop.value.trim().toLowerCase()) add(drop, 'Drop location must be different from the pickup location.');

      if (!date) add($('bDate'), 'Select the pickup date.');
      else if (date < today()) add($('bDate'), 'The pickup date cannot be in the past.');

      const tp = missingTimeParts('bTime');
      if (tp.length) add(firstEmptyTimeSelect('bTime'), 'Please select ' + tp.join(', ') + '.');
      else if (date === today()) {
        const now = new Date(), p2 = n => String(n).padStart(2, '0');
        if (time <= p2(now.getHours()) + ':' + p2(now.getMinutes())) add($('bTimeH'), 'This time has already passed today. Choose a later time.');
      }

      if (trip === 'round') {
        if (!retDate) add($('bRetDate'), 'Select the return date.');
        else if (date && retDate < date) add($('bRetDate'), 'The return date cannot be before the pickup date.');
        const rp = missingTimeParts('bRetTime');
        if (rp.length) add(firstEmptyTimeSelect('bRetTime'), 'Please select ' + rp.join(', ') + '.');
        else if (date && time && retDate === date && retTime <= time) add($('bRetTimeH'), 'The return time must be after the pickup time.');
      }

      if ($('bName').value.trim().length < 2) add($('bName'), 'Enter your name (at least 2 letters).');
      if (!phone) add($('bPhone'), 'Enter your mobile number.');
      else if (!/^\d{10}$/.test(phone)) add($('bPhone'), 'The mobile number must be exactly 10 digits.');
      else if (!/^[6-9]/.test(phone)) add($('bPhone'), 'The mobile number must start with 6, 7, 8 or 9.');

      if (mode === 'self') {                         // documents are needed for Self Drive only
        const checkDoc = (input, emptyMsg, allowPdf) => {
          const f = input.files[0];
          if (!f) return add(input, emptyMsg);
          if (f.size > 10 * 1024 * 1024) return add(input, 'File must be smaller than 10 MB.');
          if (allowPdf && isPdfFile(f)) {
            if (f.size > 1024 * 1024) return add(input, 'PDF must be smaller than 1 MB.');
            return;
          }
          if (!isImageFile(f)) return add(input, allowPdf ? 'Please upload an image or PDF file only.' : 'Please upload an image file only.');
        };
        checkDoc($('bAadhaar'), 'Upload your Aadhaar card (image or PDF).', true);
        checkDoc($('bLicence'), 'Upload your driving licence (image or PDF).', true);
        checkDoc($('bPhoto'),   'Upload your photo.', false);
        if (!$('bConsent').checked)  add($('bConsent'), 'Please tick this box to continue.');
      }
      return errs;
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const msg = $('bMsg');
      msg.textContent = '';
      $('bookDone').classList.remove('show');
      if (!mode) return msg.textContent = 'Please choose Rent or Self Drive first.';

      clearAllErrors();
      const errs = validate();
      if (errs.length) {
        errs.forEach(x => showErr(x.node, x.message));
        msg.textContent = 'Please correct the ' + (errs.length > 1 ? errs.length + ' highlighted fields.' : 'highlighted field.');
        const first = errs[0].node;
        first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => first.focus({ preventScroll: true }), 300);
        return;
      }

      const name = $('bName').value.trim();
      const phone = $('bPhone').value.trim();
      const date = $('bDate').value, time = getTime('bTime');
      const retDate = $('bRetDate').value, retTime = getTime('bRetTime');
      const needDocs = (mode === 'self');
      const fA = $('bAadhaar').files[0], fL = $('bLicence').files[0], fP = $('bPhoto').files[0];

      const btn = form.querySelector('.submit');
      btn.disabled = true; btn.textContent = 'Please wait...';
      try {
        let aadhaarDoc = null, licenceDoc = null, photo = null;
        if (needDocs) {
          const conv = async (input, file, dim) => {
            try { return await fileToData(file, dim); }
            catch (fileErr) {
              showErr(input, fileErr.message);
              input.scrollIntoView({ behavior: 'smooth', block: 'center' });
              const handled = new Error(fileErr.message); handled.handled = true; throw handled;
            }
          };
          aadhaarDoc = await conv($('bAadhaar'), fA, 800);
          licenceDoc = await conv($('bLicence'), fL, 800);
          photo      = await conv($('bPhoto'), fP, 600);
        }

        let res, data = {};
        try {
          const payload = JSON.stringify({
            mode, seats, trip, name, phone, date, time,
            retDate: trip === 'round' ? retDate : null,
            retTime: trip === 'round' ? retTime : null,
            pickup: $('bPickup').value, drop: $('bDrop').value,
            consent: mode === 'self' ? $('bConsent').checked : true,
            aadhaarDoc, licenceDoc, photo
          });
          if (payload.length > 4.2 * 1024 * 1024) {
            msg.textContent = 'Uploaded files are too large together. Please use smaller images or PDFs.';
            return;
          }
          res = await fetch(window.TGO_CONFIG.url('/api/bookings'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload
          });
          data = await res.json().catch(() => ({}));
        } catch (netErr) {
          msg.textContent = 'Could not reach the booking server. Please try again in a moment.';
          return;
        }
        if (res.status === 413) { msg.textContent = 'Uploaded files are too large together. Please use smaller images or PDFs.'; return; }
        if (!res.ok || !data.ok) { msg.textContent = data.error || 'Booking failed. Please try again.'; return; }
        const bookingId = data.id;

        clearAllErrors(); msg.textContent = '';
        form.reset();
        delete $('bPickup').dataset.place; delete $('bDrop').dataset.place;
        clearThumb();
        $('bDate').min = today();
        seats = '5'; setSeg('seatSeg', seats);
        trip = 'one'; setSeg('tripSeg', trip); syncReturn(); $('bRetDate').min = today();
        syncDocs(); setStep(3);

        const done = $('bookDone');
        done.textContent = '';
        done.appendChild(el('strong', 'Booking confirmed! '));
        done.appendChild(document.createTextNode('Your booking ID: ' + bookingId + '. Our team will contact you shortly.'));
        done.classList.add('show');
      } catch (err) {
        if (err.handled) { msg.textContent = 'Please correct the highlighted field.'; return; }
        msg.textContent = err.message || 'Something went wrong. Please try again.';
      } finally {
        btn.disabled = false; btn.textContent = 'Book now';
      }
    });
  }
})();
