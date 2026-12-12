import crypto from 'node:crypto';

export const ADMIN_FILE = 'state/admin.json';
export const BOOKINGS_PREFIX = 'bookings/';
export const VENDORS_PREFIX = 'vendors/';
export const OUTBOX_PREFIX = 'outbox/';
export const FILES_PREFIX = 'files/';

export const STATUSES = ['new', 'confirmed', 'completed', 'cancelled'];
export const VENDOR_STATUSES = ['pending', 'approved', 'rejected'];
export const DOC_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf'
};
export const DOC_KINDS = { aadhaarDoc: 'aadhaar', licenceDoc: 'licence', photo: 'photo' };
export const VENDOR_DOC_KINDS = { selfieDoc: 'selfie', photoDoc: 'photo', rcDoc: 'rc' };
export const MAX_DOC_BYTES = 1.5 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000;

export function getEnvConfig() {
  const env = process.env;
  const providers = (env.PROVIDER || 'console')
    .toLowerCase()
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  const adminPhone = (env.ADMIN_WHATSAPP || '916302274952').replace(/\D/g, '');
  const siteUrl = env.SITE_URL
    ? env.SITE_URL.replace(/\/+$/, '')
    : (env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL : '');
  const allowOrigin = env.ALLOW_ORIGIN || siteUrl || '*';
  return {
    providers,
    provider: providers.join(','),
    adminPhone,
    setupCode: env.ADMIN_SETUP_CODE || '',
    siteUrl,
    allowOrigin
  };
}

export const clean = (v, max = 120) =>
  String(v == null ? '' : v)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);

export function istNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());
  const map = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
  return { date: map.year + '-' + map.month + '-' + map.day, time: map.hour + ':' + map.minute };
}

export function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTime(s) {
  if (!/^\d{2}:\d{2}$/.test(s)) return false;
  const [h, m] = s.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function matchesMagic(mime, buf) {
  if (mime === 'image/jpeg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') {
    return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mime === 'image/webp') {
    return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mime === 'application/pdf') return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
  return false;
}

export function parseDataUrl(s) {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ''));
  if (!m || !DOC_TYPES[m[1]]) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_DOC_BYTES || !matchesMagic(m[1], buf)) return null;
  return { mime: m[1], buf };
}

export function newBookingId(existingIds = new Set()) {
  let id;
  do {
    id = 'TGO-' + Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');
  } while (existingIds.has(id));
  return id;
}

export function buildBooking(d, existingIds) {
  const mode = d.mode;
  const trip = d.trip === 'round' ? 'round' : 'one';
  if (mode !== 'rent' && mode !== 'self') return { error: 'Please choose Rent or Self Drive.' };
  const seats = String(d.seats);
  if (seats !== '5' && seats !== '7') return { error: 'Please choose 5 or 7 seater.' };
  const name = clean(d.name, 80);
  const phone = clean(d.phone, 10);
  if (name.length < 2) return { error: 'Please enter your name.' };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: 'Please enter a valid 10 digit mobile number.' };
  const pickup = clean(d.pickup);
  const drop = clean(d.drop);
  if (pickup.length < 3 || drop.length < 3) return { error: 'Please choose pickup and drop locations.' };
  if (pickup.toLowerCase() === drop.toLowerCase()) return { error: 'Pickup and drop cannot be the same.' };
  const date = clean(d.date, 10);
  const time = clean(d.time, 5);
  if (!isValidDate(date) || !isValidTime(time)) return { error: 'Please select a valid pickup date and time.' };
  const nowIst = istNowParts();
  if (date < nowIst.date) return { error: 'Pickup date cannot be in the past.' };
  if (date === nowIst.date && time <= nowIst.time) {
    return { error: 'This pickup time has already passed today. Choose a later time.' };
  }

  let retDate = null;
  let retTime = null;
  if (trip === 'round') {
    retDate = clean(d.retDate, 10);
    retTime = clean(d.retTime, 5);
    if (!isValidDate(retDate) || !isValidTime(retTime)) return { error: 'Please select a valid return date and time.' };
    if (retDate + ' ' + retTime <= date + ' ' + time) return { error: 'Return must be after the pickup.' };
  }

  const files = {};
  if (mode === 'self') {
    if (d.consent !== true) return { error: 'Please accept the verification consent checkbox.' };
    for (const k of Object.keys(DOC_KINDS)) {
      const f = parseDataUrl(d[k]);
      if (!f) return { error: 'Please upload a valid ' + DOC_KINDS[k] + ' file (image or PDF, under 1.5 MB).' };
      files[DOC_KINDS[k]] = f;
    }
  }

  const id = newBookingId(existingIds);
  const booking = {
    id,
    mode,
    trip,
    seats,
    name,
    phone,
    pickup,
    drop,
    date,
    time,
    retDate,
    retTime,
    docs: {},
    consent: mode === 'self' ? true : undefined,
    status: 'new',
    notified: false,
    createdAt: new Date().toISOString()
  };
  for (const kind of Object.keys(files)) {
    const file = id + '-' + kind + '.' + DOC_TYPES[files[kind].mime];
    booking.docs[kind] = { file, mime: files[kind].mime };
  }
  return { booking, files };
}

const fmtDate = d => (d ? d.split('-').reverse().join('-') : '');
function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
}

export function buildVendor(d) {
  const name = clean(d.name, 80);
  const phone = clean(d.phone, 10);
  const aadhaar = String(d.aadhaar || '').replace(/\D/g, '');
  const company = clean(d.company, 40);
  const model = clean(d.model, 40);
  const vehicle = clean(d.vehicle, 20).toUpperCase();
  const password = String(d.password || '');

  if (name.length < 2) return { error: 'Please enter your full name (at least 2 characters).' };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: 'Please enter a valid 10 digit mobile number.' };
  if (!/^[2-9]\d{11}$/.test(aadhaar)) return { error: 'Aadhaar number must be 12 digits (cannot start with 0 or 1).' };
  if (company.length < 2) return { error: 'Please enter the car company.' };
  if (model.length < 1) return { error: 'Please enter the car model.' };
  if (vehicle.length < 4) return { error: 'Please enter a valid vehicle number.' };
  if (password.length < 8) return { error: 'Password must be at least 8 characters.' };
  if (d.consent !== true) return { error: 'Please accept the verification consent checkbox.' };

  const files = {};
  for (const k of Object.keys(VENDOR_DOC_KINDS)) {
    const kind = VENDOR_DOC_KINDS[k];
    const f = parseDataUrl(d[k]);
    if (!f) return { error: 'Please upload a valid ' + kind + ' file (under 1.5 MB).' };
    if ((kind === 'selfie' || kind === 'photo') && f.mime === 'application/pdf') {
      return { error: 'Vendor and vehicle photos must be images (JPG, PNG, or WebP).' };
    }
    files[kind] = f;
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const vendor = {
    phone,
    name,
    aadhaar,
    company,
    model,
    vehicle,
    docs: {},
    consent: true,
    status: 'pending',
    notified: false,
    salt,
    hash: hashPw(password, salt),
    sessionEpoch: 1,
    createdAt: new Date().toISOString()
  };
  for (const kind of Object.keys(files)) {
    const file = 'vendor-' + phone + '-' + kind + '.' + DOC_TYPES[files[kind].mime];
    vendor.docs[kind] = { file, mime: files[kind].mime };
  }
  return { vendor, files };
}

export const maskAadhaar = a => 'XXXX XXXX ' + String(a || '').slice(-4);

export function vendorMessage(v) {
  return [
    '*New T-GO Vendor Registration*',
    'Name: ' + v.name,
    'Mobile: ' + v.phone,
    'Car: ' + v.company + ' ' + v.model,
    'Vehicle: ' + v.vehicle,
    'Aadhaar: ' + maskAadhaar(v.aadhaar),
    'Documents: Selfie, vehicle photo and RC uploaded (see admin panel)'
  ];
}

export function bookingMessage(b) {
  const lines = [
    '*New T-GO Booking*',
    'Booking ID: ' + b.id,
    'Service: ' + (b.mode === 'rent' ? 'Rent' : 'Self Drive'),
    'Name: ' + b.name,
    'Mobile: ' + b.phone,
    'Pickup: ' + b.pickup,
    'Drop: ' + b.drop,
    'Date: ' + fmtDate(b.date),
    'Time: ' + fmtTime(b.time),
    'Trip: ' + (b.trip === 'round' ? 'Round trip' : 'One way'),
    'Return: ' + (b.trip === 'round' ? fmtDate(b.retDate) + ' ' + fmtTime(b.retTime) : '-'),
    'Car: ' + b.seats + ' Seater'
  ];
  if (b.mode === 'self') lines.push('Documents: Aadhaar, driving licence and photo uploaded (see admin panel)');
  return lines;
}

async function deliver(provider, lines) {
  const env = process.env;
  const { adminPhone } = getEnvConfig();
  const signal = AbortSignal.timeout(5000);

  if (provider === 'console') {
    console.log('\n--- WhatsApp (dry run) to +' + adminPhone + ' ---\n' + lines.join('\n') + '\n');
    return;
  }

  if (provider === 'callmebot') {
    if (!env.CALLMEBOT_APIKEY) throw new Error('CALLMEBOT_APIKEY missing');
    const url =
      'https://api.callmebot.com/whatsapp.php?phone=+' +
      adminPhone +
      '&text=' +
      encodeURIComponent(lines.join('\n')) +
      '&apikey=' +
      encodeURIComponent(env.CALLMEBOT_APIKEY);
    const r = await fetch(url, { signal });
    const reply = (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!r.ok || /error|invalid|not\s+(activated|authori)/i.test(reply)) {
      throw new Error('CallMeBot did not accept the message: ' + reply.slice(0, 200));
    }
    return;
  }

  if (provider === 'meta') {
    if (!env.META_TOKEN || !env.META_PHONE_ID) throw new Error('META_TOKEN / META_PHONE_ID missing');
    const version = env.META_API_VERSION || 'v21.0';
    const body = { messaging_product: 'whatsapp', to: adminPhone };
    if (env.META_TEMPLATE) {
      body.type = 'template';
      body.template = {
        name: env.META_TEMPLATE,
        language: { code: env.META_TEMPLATE_LANG || 'en' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: lines.join(' | ') }] }]
      };
    } else {
      body.type = 'text';
      body.text = { body: lines.join('\n') };
    }
    const r = await fetch('https://graph.facebook.com/' + version + '/' + env.META_PHONE_ID + '/messages', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.META_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal
    });
    if (!r.ok) throw new Error('Meta API error ' + r.status + ' ' + (await r.text()).slice(0, 300));
    return;
  }

  if (provider === 'telegram') {
    if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error('TELEGRAM_TOKEN / TELEGRAM_CHAT_ID missing');
    const r = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_TOKEN + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: lines.join('\n').replace(/\*/g, '') }),
      signal
    });
    if (!r.ok) throw new Error('Telegram error ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return;
  }

  throw new Error('Unknown PROVIDER: ' + provider);
}

export async function sendWhatsApp(lines) {
  const { providers } = getEnvConfig();
  let ok = 0;
  let lastError = null;
  for (const p of providers) {
    try {
      await deliver(p, lines);
      ok++;
    } catch (e) {
      lastError = e;
      console.error('[' + p + '] failed: ' + e.message);
    }
  }
  if (!ok) throw lastError || new Error('No provider configured');
}

const cleanMetaParam = s => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

export function customerConfirmLines(b) {
  const tripInfo = b.trip === 'round'
    ? 'Round trip (Return: ' + fmtDate(b.retDate) + ' ' + fmtTime(b.retTime) + ')'
    : 'One way';
  return [
    'Hello ' + b.name + ',',
    'Your T-GO Travels booking is CONFIRMED.',
    'Booking ID: ' + b.id,
    'Service: ' + (b.mode === 'rent' ? 'Rent' : 'Self Drive') + ' (' + b.seats + ' Seater)',
    'Pickup: ' + b.pickup,
    'Drop: ' + b.drop,
    'Date & time: ' + fmtDate(b.date) + ' ' + fmtTime(b.time),
    'Trip: ' + tripInfo
  ];
}

export async function sendCustomerConfirmation(b) {
  const env = process.env;
  const { providers } = getEnvConfig();
  const to = '91' + clean(b.phone, 10);
  const lines = customerConfirmLines(b);

  if (!env.META_TOKEN || !env.META_PHONE_ID) {
    if (!env.VERCEL && providers.includes('console')) {
      console.log('\n--- Customer WhatsApp (dry run as T-GO Travels) to +' + to + ' ---\n' + lines.join('\n') + '\n');
      return { sent: true, dryRun: true };
    }
    return {
      sent: false,
      error: 'Meta WhatsApp Business API (META_TOKEN and META_PHONE_ID) is not configured yet.'
    };
  }

  const version = env.META_API_VERSION || 'v21.0';
  const tpl = env.META_CUSTOMER_TEMPLATE || env.META_TEMPLATE || '';
  const body = { messaging_product: 'whatsapp', to };

  if (tpl) {
    const tripStr = b.trip === 'round'
      ? 'Round trip, return ' + fmtDate(b.retDate) + ' ' + fmtTime(b.retTime)
      : 'One way';
    const mode = (env.META_CUSTOMER_TEMPLATE_PARAMS || 'single').toLowerCase();
    const params = mode === 'fields'
      ? [
          b.name,
          b.id,
          (b.mode === 'rent' ? 'Rent' : 'Self Drive') + ' (' + b.seats + ' Seater)',
          b.pickup + ' to ' + b.drop,
          fmtDate(b.date) + ' ' + fmtTime(b.time),
          tripStr
        ]
      : [
          'Hello ' + b.name + ', your T-GO Travels booking ' + b.id + ' is CONFIRMED. ' +
          'Service: ' + (b.mode === 'rent' ? 'Rent' : 'Self Drive') + ' (' + b.seats + ' Seater) | ' +
          'Pickup: ' + b.pickup + ' | Drop: ' + b.drop + ' | ' +
          'When: ' + fmtDate(b.date) + ' ' + fmtTime(b.time) + ' | Trip: ' + tripStr
        ];
    body.type = 'template';
    body.template = {
      name: tpl,
      language: { code: env.META_CUSTOMER_TEMPLATE_LANG || env.META_TEMPLATE_LANG || 'en' },
      components: [{
        type: 'body',
        parameters: params.map(v => ({ type: 'text', text: cleanMetaParam(v) }))
      }]
    };
  } else {
    body.type = 'text';
    body.text = { body: lines.join('\n') };
  }

  try {
    const r = await fetch('https://graph.facebook.com/' + version + '/' + env.META_PHONE_ID + '/messages', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.META_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok) {
      const raw = await r.text();
      let detail = raw;
      try { detail = JSON.parse(raw)?.error?.message || raw; } catch (e) {}
      return { sent: false, error: 'Meta API error ' + r.status + ': ' + String(detail).slice(0, 250) };
    }
    return { sent: true };
  } catch (e) {
    return { sent: false, error: e.message || 'Meta request failed.' };
  }
}

export const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');

export function checkPw(pw, admin) {
  if (!admin) return false;
  const a = Buffer.from(hashPw(pw, admin.salt), 'hex');
  const b = Buffer.from(admin.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sessionSecret(record) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  return crypto.createHmac('sha256', 'tgo-session-key').update(record.hash).digest('hex');
}

function signToken(record, role) {
  const payload = {
    role,
    sub: record.phone,
    epoch: record.sessionEpoch || 1,
    exp: Date.now() + SESSION_MS
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret(record)).update(body).digest('base64url');
  return body + '.' + sig;
}

function verifyToken(token, record, expectedRole) {
  if (!token || !record) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', sessionSecret(record)).update(body).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (expectedRole === 'admin' && payload.role && payload.role !== 'admin') return false;
    if (expectedRole === 'vendor' && payload.role !== 'vendor') return false;
    if (payload.sub !== record.phone) return false;
    if (payload.epoch !== (record.sessionEpoch || 1)) return false;
    return typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch (e) {
    return false;
  }
}

export const signSession = admin => signToken(admin, 'admin');
export const verifySession = (token, admin) => verifyToken(token, admin, 'admin');
export const signVendorSession = vendor => signToken(vendor, 'vendor');
export const verifyVendorSession = (token, vendor) => verifyToken(token, vendor, 'vendor');

export function decodeTokenSub(token) {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  try {
    const payload = JSON.parse(Buffer.from(token.slice(0, dot), 'base64url').toString('utf8'));
    return { role: payload.role, sub: payload.sub };
  } catch (e) {
    return null;
  }
}

export function publicView(b) {
  return Object.assign({}, b, {
    docs: Object.keys(b.docs || {}),
    notified: !!b.notified,
    customerNotified: !!b.customerNotified,
    customerNotifyError: b.customerNotifyError || ''
  });
}

export function vendorPublicView(v, includeFullAadhaar = false) {
  const out = {
    phone: v.phone,
    name: v.name,
    aadhaarMasked: maskAadhaar(v.aadhaar),
    company: v.company,
    model: v.model,
    vehicle: v.vehicle,
    status: v.status || 'pending',
    docs: Object.keys(v.docs || {}),
    notified: !!v.notified,
    createdAt: v.createdAt
  };
  if (includeFullAadhaar) out.aadhaar = v.aadhaar;
  return out;
}

export function vendorRideView(b) {
  return {
    id: b.id,
    mode: b.mode,
    trip: b.trip,
    seats: b.seats,
    name: b.name,
    phone: b.phone,
    pickup: b.pickup,
    drop: b.drop,
    date: b.date,
    time: b.time,
    retDate: b.retDate,
    retTime: b.retTime,
    status: b.status,
    createdAt: b.createdAt
  };
}
