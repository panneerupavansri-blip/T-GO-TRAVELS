const CACHE = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000;
const AP_TS_BBOX_NOMINATIM = '76.7,19.9,84.8,12.6';
const INDIA_BBOX_PHOTON = '68.1,6.5,97.5,35.7';
const UA = 'T-GO-Travels/1.0 (https://t-go-travels.vercel.app)';

function joinParts(parts) {
  const out = [];
  for (const raw of parts) {
    const x = String(raw || '').trim();
    if (!x) continue;
    const low = x.toLowerCase();
    if (!out.some(prev => prev.toLowerCase() === low)) out.push(x);
  }
  return out.join(', ');
}

function formatNominatim(item) {
  const a = item && item.address ? item.address : {};
  const primary =
    a.village ||
    a.hamlet ||
    a.town ||
    a.city ||
    a.suburb ||
    a.neighbourhood ||
    a.locality ||
    item.name;
  const mandal = a.county || a.municipality;
  const district = a.state_district || a.district;
  return joinParts([primary, mandal, district, a.state]);
}

function formatPhoton(p) {
  const primary = p.name || p.street;
  const local = p.locality || p.suburb || p.district || p.county || p.city;
  const district = p.district || p.county || p.city;
  return joinParts([primary, local, district, p.state]);
}

function formatIndiaPost(po) {
  const name = String(po.Name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const block = po.Block && po.Block !== 'NA' ? po.Block : '';
  return joinParts([name, block, po.District, po.State]);
}

async function fetchNominatim(q) {
  const isPin = /^\d{6}$/.test(q);
  const url = isPin
    ? 'https://nominatim.openstreetmap.org/search?postalcode=' + encodeURIComponent(q) +
      '&countrycodes=in&format=jsonv2&addressdetails=1&limit=12&accept-language=en'
    : 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(q) +
      '&countrycodes=in&viewbox=' + AP_TS_BBOX_NOMINATIM +
      '&format=jsonv2&addressdetails=1&limit=12&accept-language=en';
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(3500)
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data.map(formatNominatim).filter(Boolean) : [];
}

async function fetchPhoton(q) {
  const url =
    'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) +
    '&limit=10&lang=en&lat=16.8&lon=79.5&bbox=' + INDIA_BBOX_PHOTON;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(3500)
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.features || [])
    .map(f => f.properties || {})
    .filter(p => !p.countrycode || p.countrycode === 'IN')
    .map(formatPhoton)
    .filter(Boolean);
}

async function fetchIndiaPost(q) {
  const isPin = /^\d{6}$/.test(q);
  const url = isPin
    ? 'https://api.postalpincode.in/pincode/' + encodeURIComponent(q)
    : 'https://api.postalpincode.in/postoffice/' + encodeURIComponent(q);
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(3500)
  });
  if (!res.ok) return [];
  const data = await res.json();
  const list = Array.isArray(data) && data[0] && Array.isArray(data[0].PostOffice) ? data[0].PostOffice : [];
  const apTs = list.filter(o => o.State === 'Andhra Pradesh' || o.State === 'Telangana');
  const chosen = apTs.length ? apTs : list;
  return chosen.slice(0, 12).map(formatIndiaPost).filter(Boolean);
}

export async function searchIndiaPlaces(rawQ) {
  const q = String(rawQ || '').trim().slice(0, 80);
  if (q.length < 2) return [];
  const key = q.toLowerCase();
  const cached = CACHE.get(key);
  if (cached && cached.exp > Date.now()) return cached.places;

  const [nom, pho, post] = await Promise.allSettled([
    fetchNominatim(q),
    fetchPhoton(q),
    fetchIndiaPost(q)
  ]);

  const anyOk = [nom, pho, post].some(r => r.status === 'fulfilled');
  const combined = [];
  const seen = new Set();
  for (const r of [nom, post, pho]) {
    if (r.status !== 'fulfilled') continue;
    for (const label of r.value) {
      const k = label.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(label);
      }
    }
  }

  // Prioritize Andhra Pradesh & Telangana results first while preserving relevance order within groups
  const apTs = [];
  const others = [];
  for (const label of combined) {
    if (/,\s*(Andhra Pradesh|Telangana)$/i.test(label)) apTs.push(label);
    else others.push(label);
  }
  const places = apTs.concat(others).slice(0, 12);

  if (anyOk || places.length) {
    if (CACHE.size > 300) {
      const firstKey = CACHE.keys().next().value;
      if (firstKey) CACHE.delete(firstKey);
    }
    const ttl = places.length ? CACHE_TTL_MS : 5 * 60 * 1000;
    CACHE.set(key, { places, exp: Date.now() + ttl });
  }
  return places;
}
