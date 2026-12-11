/* India location picker (pickup / drop).
   - Built-in list of major places (works offline)
   - When online, Photon (OpenStreetMap) suggests any place in India
   The user must pick a place from the list; typed text alone is not accepted. */
(function () {
  const BY_STATE = {
    'Andhra Pradesh': ['Visakhapatnam (Vizag)','Vijayawada','Guntur','Tirupati','Nellore','Kurnool','Rajahmundry','Kakinada','Anantapur','Kadapa','Amaravati','Eluru','Ongole','Srikakulam','Vizianagaram','Machilipatnam','Chittoor','Tuni','Anakapalli','Bhimavaram','Tadepalligudem','Proddatur','Puttaparthi'],
    'Telangana': ['Hyderabad','Secunderabad','Warangal','Nizamabad','Karimnagar','Khammam','Mahbubnagar','Nalgonda','Adilabad','Siddipet','Ramagundam'],
    'Karnataka': ['Bengaluru (Bangalore)','Mysuru (Mysore)','Mangaluru (Mangalore)','Hubballi','Belagavi','Kalaburagi','Ballari','Davanagere','Shivamogga','Udupi','Hassan','Tumakuru','Hosapete','Madikeri','Chikkamagaluru'],
    'Tamil Nadu': ['Chennai','Coimbatore','Madurai','Tiruchirappalli (Trichy)','Salem','Tirunelveli','Erode','Vellore','Thoothukudi','Thanjavur','Kanyakumari','Udhagamandalam (Ooty)','Hosur','Tiruppur','Kodaikanal','Rameswaram'],
    'Kerala': ['Thiruvananthapuram (Trivandrum)','Kochi (Cochin)','Kozhikode','Thrissur','Kollam','Kannur','Alappuzha','Palakkad','Kottayam','Munnar','Wayanad'],
    'Maharashtra': ['Mumbai','Pune','Nagpur','Nashik','Chhatrapati Sambhajinagar (Aurangabad)','Solapur','Kolhapur','Thane','Navi Mumbai','Amravati','Nanded','Shirdi','Lonavala','Mahabaleshwar','Latur'],
    'Gujarat': ['Ahmedabad','Surat','Vadodara','Rajkot','Gandhinagar','Bhavnagar','Jamnagar','Junagadh','Dwarka','Somnath','Bhuj'],
    'Rajasthan': ['Jaipur','Jodhpur','Udaipur','Kota','Ajmer','Bikaner','Jaisalmer','Pushkar','Mount Abu','Alwar','Chittorgarh'],
    'Delhi': ['New Delhi','Delhi'],
    'Uttar Pradesh': ['Lucknow','Kanpur','Varanasi','Agra','Prayagraj','Meerut','Noida','Ghaziabad','Gorakhpur','Mathura','Ayodhya','Bareilly','Aligarh','Jhansi','Moradabad'],
    'Madhya Pradesh': ['Bhopal','Indore','Gwalior','Jabalpur','Ujjain','Sagar','Khajuraho'],
    'Chhattisgarh': ['Raipur','Bilaspur','Bhilai','Jagdalpur'],
    'Bihar': ['Patna','Gaya','Bhagalpur','Muzaffarpur','Darbhanga','Bodh Gaya'],
    'Jharkhand': ['Ranchi','Jamshedpur','Dhanbad','Bokaro'],
    'West Bengal': ['Kolkata','Howrah','Siliguri','Durgapur','Asansol','Darjeeling'],
    'Odisha': ['Bhubaneswar','Cuttack','Puri','Rourkela','Berhampur','Sambalpur'],
    'Assam': ['Guwahati','Dibrugarh','Silchar','Jorhat','Tezpur'],
    'Punjab': ['Ludhiana','Amritsar','Jalandhar','Patiala','Mohali','Bathinda'],
    'Haryana': ['Gurugram','Faridabad','Panipat','Ambala','Karnal','Hisar','Sonipat'],
    'Chandigarh': ['Chandigarh'],
    'Himachal Pradesh': ['Shimla','Manali','Dharamshala','Kullu','Solan'],
    'Uttarakhand': ['Dehradun','Haridwar','Rishikesh','Nainital','Mussoorie','Haldwani'],
    'Jammu and Kashmir': ['Srinagar','Jammu','Katra','Gulmarg'],
    'Ladakh': ['Leh'],
    'Goa': ['Panaji','Margao','Vasco da Gama','Mapusa'],
    'Sikkim': ['Gangtok'],
    'Meghalaya': ['Shillong'],
    'Manipur': ['Imphal'],
    'Mizoram': ['Aizawl'],
    'Nagaland': ['Kohima','Dimapur'],
    'Tripura': ['Agartala'],
    'Arunachal Pradesh': ['Itanagar'],
    'Puducherry': ['Puducherry'],
    'Andaman and Nicobar Islands': ['Port Blair']
  };

  const LOCAL = [];
  Object.keys(BY_STATE).forEach(st => BY_STATE[st].forEach(c => LOCAL.push(c + ', ' + st)));

  const INDIA_BBOX = '68.1,6.5,97.5,35.7';   // minLon,minLat,maxLon,maxLat

  function localSearch(q) {
    const s = q.toLowerCase();
    const starts = [], has = [];
    LOCAL.forEach(l => {
      const low = l.toLowerCase();
      if (low.startsWith(s)) starts.push(l);
      else if (low.includes(s)) has.push(l);
    });
    return starts.concat(has).slice(0, 6);
  }

  function labelOf(p) {
    const out = [];
    [p.name || p.street, p.district || p.county || p.city, p.state].forEach(x => {
      if (x && !out.includes(x)) out.push(x);
    });
    return out.join(', ');
  }

  async function onlineSearch(q, signal) {
    const url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) +
                '&limit=8&lang=en&bbox=' + INDIA_BBOX;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error('search failed');
    const data = await res.json();
    return (data.features || [])
      .map(f => f.properties || {})
      .filter(p => p.countrycode === 'IN')
      .map(labelOf)
      .filter(Boolean);
  }

  function attach(input, list) {
    let items = [], active = -1, timer = null, ctrl = null, seq = 0;

    function close() {
      list.innerHTML = ''; list.classList.remove('open');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function choose(label) {
      input.value = label;
      input.dataset.place = label;          // valid selection marker
      close();
      input.dispatchEvent(new Event('placechosen', { bubbles: true }));
    }
    function render(note) {
      list.innerHTML = '';
      if (!items.length) {
        if (note) { const li = document.createElement('li'); li.className = 'note'; li.textContent = note; list.appendChild(li); }
        list.classList.toggle('open', !!note);
        input.setAttribute('aria-expanded', note ? 'true' : 'false');
        input.removeAttribute('aria-activedescendant');
        return;
      }
      items.forEach((label, i) => {
        const li = document.createElement('li');
        li.id = list.id + '-opt-' + i;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', i === active ? 'true' : 'false');
        li.textContent = label;
        if (i === active) li.classList.add('active');
        li.addEventListener('mousedown', e => { e.preventDefault(); });
        li.addEventListener('click', () => choose(label));
        list.appendChild(li);
      });
      if (active >= 0) input.setAttribute('aria-activedescendant', list.id + '-opt-' + active);
      else input.removeAttribute('aria-activedescendant');
      list.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
    }
    function merge(a, b) {
      const seen = new Set(a.map(x => x.toLowerCase()));
      const out = a.slice();
      b.forEach(x => { if (!seen.has(x.toLowerCase())) { seen.add(x.toLowerCase()); out.push(x); } });
      return out.slice(0, 8);
    }

    input.addEventListener('input', () => {
      delete input.dataset.place;           // type chesthe selection reset
      const q = input.value.trim();
      clearTimeout(timer); if (ctrl) ctrl.abort();
      if (q.length < 2) { items = []; close(); return; }

      items = localSearch(q); active = -1;
      render(items.length ? '' : 'Searching...');

      const mine = ++seq;
      timer = setTimeout(async () => {
        ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 4000);
        try {
          const online = await onlineSearch(q, ctrl.signal);
          if (mine !== seq) return;
          items = merge(items, online);
        } catch (e) { /* offline / blocked: local list only */ }
        finally { clearTimeout(to); }
        if (mine !== seq) return;
        if (document.activeElement !== input) { close(); return; }     // user already moved on: do not pop the list open
        render(items.length ? '' : 'No location found. Try a different name.');
      }, 320);
    });

    input.addEventListener('keydown', e => {
      if (e.isComposing || !list.classList.contains('open') || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; render(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(items[active]); }
      else if (e.key === 'Escape') { close(); }
    });
    input.addEventListener('blur', () => setTimeout(close, 180));
  }

  window.TGOPlaces = {
    attach,
    isChosen: input => !!input.dataset.place && input.dataset.place === input.value
  };
})();
