/* T-GO server
   - Public:  customers send bookings (stored here, admin gets a WhatsApp / Telegram message)
   - Admin :  ONE admin account only; sees every booking + uploaded documents after logging in
   - Also serves the website files, so you can open  http://localhost:3000
   Needs Node.js 18+ (no npm packages).   Run:  node server.js
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* ---------- load .env (simple KEY=VALUE lines) ---------- */
const ENV_FILE = path.join(__dirname, '.env');
let ENV_STATUS = 'NOT FOUND (' + ENV_FILE + ')';
try {
  const buf = fs.readFileSync(ENV_FILE);
  // Works with normal UTF-8, UTF-8 with BOM, and UTF-16 (Windows PowerShell / Notepad sometimes saves this way)
  let text = (buf[0] === 0xFF && buf[1] === 0xFE) ? buf.toString('utf16le') : buf.toString('utf8');
  text = text.replace(/^\uFEFF/, '');
  const loaded = [];
  text.split(/\r?\n/).forEach(line => {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) { process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); loaded.push(m[1]); }
  });
  ENV_STATUS = 'found, loaded: ' + (loaded.join(', ') || '(nothing - check the lines are KEY=VALUE)');
} catch (e) { /* no .env file */ }

const env = process.env;
const PORT = Number(env.PORT || 3000);
// One or more, comma separated:  console | callmebot | meta | telegram     e.g. PROVIDER=callmebot,telegram
const PROVIDERS = (env.PROVIDER || 'console').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
const PROVIDER = PROVIDERS.join(',');
const ADMIN = (env.ADMIN_WHATSAPP || '916302274952').replace(/\D/g, '');
const SITE_URL = env.SITE_URL ? env.SITE_URL.replace(/\/+$/, '') : '';
const ALLOW_ORIGIN = env.ALLOW_ORIGIN || SITE_URL || '*';          // set ALLOW_ORIGIN or SITE_URL in production
const TRUST_PROXY = /^(1|true|yes)$/i.test(env.TRUST_PROXY || '') || !!env.RENDER;

/* ---------- data folder (bookings, admin account, uploaded documents) ---------- */
const DATA_DIR = env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(__dirname, 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
fs.mkdirSync(FILES_DIR, { recursive: true });
const BOOKINGS_FILE = path.join(DATA_DIR, 'bookings.json');
const VENDORS_FILE = path.join(DATA_DIR, 'vendors.json');
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const SETUP_CODE = env.ADMIN_SETUP_CODE || '';
const SITE_ROOT = path.join(__dirname, '..');

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } }
function writeJson(file, obj) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 2)); fs.renameSync(tmp, file); }

let bookings = readJson(BOOKINGS_FILE, []);
let vendors = readJson(VENDORS_FILE, []);
let admin = readJson(ADMIN_FILE, null);          // { phone, salt, hash }
const saveVendors = () => writeJson(VENDORS_FILE, vendors);
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const OUTBOX_FILE = path.join(DATA_DIR, 'outbox.json');
let outbox = readJson(OUTBOX_FILE, []);           // booking ids whose admin alert is still waiting to be delivered
const saveOutbox = () => writeJson(OUTBOX_FILE, outbox);

function istNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const map = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
  return { date: map.year + '-' + map.month + '-' + map.day, time: map.hour + ':' + map.minute };
}

// Every save also writes a dated backup copy (one file per day, the newest 30 are kept).
function saveBookings() {
  writeJson(BOOKINGS_FILE, bookings);
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    writeJson(path.join(BACKUP_DIR, 'bookings-' + istNowParts().date + '.json'), bookings);
    fs.readdirSync(BACKUP_DIR).filter(f => /^bookings-.*\.json$/.test(f)).sort().slice(0, -30)
      .forEach(f => fs.unlinkSync(path.join(BACKUP_DIR, f)));
  } catch (e) { console.error('Backup failed:', e.message); }
}

/* ---------- admin password + sessions ---------- */
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
function checkPwRec(pw, rec) {
  if (!rec) return false;
  const a = Buffer.from(hashPw(pw, rec.salt), 'hex'), b = Buffer.from(rec.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const checkPw = pw => checkPwRec(pw, admin);
const sessions = new Map();                       // admin token -> expiry time
const vendorSessions = new Map();                 // vendor token -> { phone, exp }
const SESSION_MS = 12 * 60 * 60 * 1000;
function newSession() {
  const now = Date.now();
  for (const [k, exp] of sessions) if (exp < now) sessions.delete(k);
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, now + SESSION_MS);
  return t;
}
function newVendorSession(phone) {
  const now = Date.now();
  for (const [k, v] of vendorSessions) if (v.exp < now) vendorSessions.delete(k);
  const t = crypto.randomBytes(32).toString('hex');
  vendorSessions.set(t, { phone, exp: now + SESSION_MS });
  return t;
}
function tokenOf(req) { const m = /^Bearer\s+([a-f0-9]{64})$/.exec(req.headers.authorization || ''); return m ? m[1] : null; }
function isAdmin(req) {
  const t = tokenOf(req), exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}
function authVendor(req) {
  const t = tokenOf(req), s = t && vendorSessions.get(t);
  if (!s) return null;
  if (s.exp < Date.now()) { vendorSessions.delete(t); return null; }
  return vendors.find(v => v.phone === s.phone) || null;
}
function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientIp(req));

/* ---------- rate limits ---------- */
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 500) {
    for (const [k, list] of hits) if (!list.length || now - list[list.length - 1] >= 600000) hits.delete(k);
  }
  return arr.length > max;
}

/* ---------- WhatsApp providers ---------- */
async function deliver(provider, lines) {
  if (provider === 'console') {                                     // dry run: just print
    console.log('\n--- WhatsApp (dry run) to +' + ADMIN + ' ---\n' + lines.join('\n') + '\n');
    return;
  }

  if (provider === 'callmebot') {                                   // free, personal use (see callmebot.com)
    if (!env.CALLMEBOT_APIKEY) throw new Error('CALLMEBOT_APIKEY missing');
    const url = 'https://api.callmebot.com/whatsapp.php?phone=+' + ADMIN +
      '&text=' + encodeURIComponent(lines.join('\n')) + '&apikey=' + encodeURIComponent(env.CALLMEBOT_APIKEY);
    const r = await fetch(url);
    const reply = (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    console.log('CallMeBot replied:', r.status, reply.slice(0, 200));
    if (!r.ok || /error|invalid|not\s+(activated|authori)/i.test(reply)) {
      throw new Error('CallMeBot did not accept the message: ' + reply.slice(0, 200));
    }
    return;
  }

  if (provider === 'meta') {                                        // WhatsApp Business Cloud API (official)
    if (!env.META_TOKEN || !env.META_PHONE_ID) throw new Error('META_TOKEN / META_PHONE_ID missing');
    const version = env.META_API_VERSION || 'v21.0';
    const body = { messaging_product: 'whatsapp', to: ADMIN };
    if (env.META_TEMPLATE) {
      // Approved template with ONE body variable {{1}}. Template variables cannot contain new lines.
      body.type = 'template';
      body.template = {
        name: env.META_TEMPLATE,
        language: { code: env.META_TEMPLATE_LANG || 'en' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: lines.join(' | ') }] }]
      };
    } else {
      body.type = 'text';                                           // only delivered inside the 24-hour window
      body.text = { body: lines.join('\n') };
    }
    const r = await fetch('https://graph.facebook.com/' + version + '/' + env.META_PHONE_ID + '/messages', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.META_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error('Meta API error ' + r.status + ' ' + (await r.text()).slice(0, 300));
    return;
  }

  if (provider === 'telegram') {                                    // Telegram bot: free, instant, no approval
    if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error('TELEGRAM_TOKEN / TELEGRAM_CHAT_ID missing');
    const r = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_TOKEN + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: lines.join('\n').replace(/\*/g, '') })
    });
    if (!r.ok) throw new Error('Telegram error ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return;
  }

  throw new Error('Unknown PROVIDER: ' + provider);
}

// Sends through every configured provider; succeeds if at least one of them worked.
async function sendWhatsApp(lines) {
  let ok = 0, lastError = null;
  for (const p of PROVIDERS) {
    try { await deliver(p, lines); ok++; }
    catch (e) { lastError = e; console.error('[' + p + '] failed: ' + e.message); }
  }
  if (!ok) throw lastError || new Error('No provider configured');
}


/* ---------- booking validation, storage, notification ---------- */
const clean = (v, max = 120) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const DOC_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const DOC_KINDS = { aadhaarDoc: 'aadhaar', licenceDoc: 'licence', photo: 'photo' };
const VENDOR_DOC_KINDS = { selfieDoc: 'selfie', photoDoc: 'photo', rcDoc: 'rc' };
const MAX_DOC_BYTES = 1.5 * 1024 * 1024;
const STATUSES = ['new', 'confirmed', 'completed', 'cancelled'];
const VENDOR_STATUSES = ['pending', 'approved', 'rejected'];

function matchesMagic(mime, buf) {
  if (mime === 'image/jpeg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png')  return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/webp') return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'application/pdf') return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
  return false;
}
function parseDataUrl(s) {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ''));
  if (!m || !DOC_TYPES[m[1]]) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_DOC_BYTES || !matchesMagic(m[1], buf)) return null;
  return { mime: m[1], buf };
}
function newBookingId() {
  let id;
  do { id = 'TGO-' + Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); }
  while (bookings.some(b => b.id === id));
  return id;
}
function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function isValidTime(s) {
  if (!/^\d{2}:\d{2}$/.test(s)) return false;
  const [h, m] = s.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

// returns { error } or { booking, files }
function buildBooking(d) {
  const mode = d.mode, trip = d.trip === 'round' ? 'round' : 'one';
  if (mode !== 'rent' && mode !== 'self') return { error: 'Please choose Rent or Self Drive.' };
  const seats = String(d.seats);
  if (seats !== '5' && seats !== '7') return { error: 'Please choose 5 or 7 seater.' };
  const name = clean(d.name, 80), phone = clean(d.phone, 10);
  if (name.length < 2) return { error: 'Please enter your name.' };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: 'Please enter a valid 10 digit mobile number.' };
  const pickup = clean(d.pickup), drop = clean(d.drop);
  if (pickup.length < 3 || drop.length < 3) return { error: 'Please choose pickup and drop locations.' };
  if (pickup.toLowerCase() === drop.toLowerCase()) return { error: 'Pickup and drop cannot be the same.' };
  const date = clean(d.date, 10), time = clean(d.time, 5);
  if (!isValidDate(date) || !isValidTime(time)) return { error: 'Please select a valid pickup date and time.' };
  const nowIst = istNowParts();
  if (date < nowIst.date) return { error: 'Pickup date cannot be in the past.' };
  if (date === nowIst.date && time <= nowIst.time) return { error: 'This pickup time has already passed today. Choose a later time.' };

  let retDate = null, retTime = null;
  if (trip === 'round') {
    retDate = clean(d.retDate, 10); retTime = clean(d.retTime, 5);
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
  const id = newBookingId();
  const booking = { id, mode, trip, seats, name, phone, pickup, drop, date, time, retDate, retTime,
                    docs: {}, consent: mode === 'self' ? true : undefined,
                    status: 'new', notified: false, createdAt: new Date().toISOString() };
  for (const kind of Object.keys(files)) {
    const file = id + '-' + kind + '.' + DOC_TYPES[files[kind].mime];
    booking.docs[kind] = { file, mime: files[kind].mime };
  }
  return { booking, files };
}

const fmtDate = d => d ? d.split('-').reverse().join('-') : '';
function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
}
function bookingMessage(b) {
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

/* Admin alerts are queued on disk and retried until they are delivered
   (internet down, WhatsApp/Telegram error, server restarted...). */
let flushing = false, flushPending = false;
async function flushOutbox() {
  if (flushing) { flushPending = true; return; }
  flushing = true;
  try {
    do {
      flushPending = false;
      for (const id of outbox.slice()) {
        const b = bookings.find(x => x.id === id);
        if (!b) { outbox = outbox.filter(x => x !== id); saveOutbox(); continue; }      // deleted meanwhile
        try {
          await sendWhatsApp(bookingMessage(b));
          b.notified = true; saveBookings();
          outbox = outbox.filter(x => x !== id); saveOutbox();
        } catch (e) {
          console.error('Alert for ' + id + ' not delivered yet (will retry): ' + e.message);
          flushPending = false;
          break;                                                                        // try again on the next round
        }
      }
    } while (flushPending && outbox.length);
  } finally { flushing = false; }
}
function queueAlert(id) {
  if (!outbox.includes(id)) { outbox.push(id); saveOutbox(); }
  flushOutbox();
}

function publicView(b) {                           // what the admin list shows (no file contents)
  return Object.assign({}, b, {
    docs: Object.keys(b.docs || {}),
    notified: !!b.notified,
    customerNotified: !!b.customerNotified,
    customerNotifyError: b.customerNotifyError || ''
  });
}
const maskAadhaar = a => 'XXXX XXXX ' + String(a || '').slice(-4);
function vendorPublicView(v, includeFull) {
  const out = {
    phone: v.phone, name: v.name, aadhaarMasked: maskAadhaar(v.aadhaar),
    company: v.company, model: v.model, vehicle: v.vehicle,
    status: v.status || 'pending', docs: Object.keys(v.docs || {}),
    notified: !!v.notified, createdAt: v.createdAt
  };
  if (includeFull) out.aadhaar = v.aadhaar;
  return out;
}
function vendorRideView(b) {
  return {
    id: b.id, mode: b.mode, trip: b.trip, seats: b.seats, name: b.name, phone: b.phone,
    pickup: b.pickup, drop: b.drop, date: b.date, time: b.time,
    retDate: b.retDate, retTime: b.retTime, status: b.status, createdAt: b.createdAt
  };
}
function buildVendor(d) {
  const name = clean(d.name, 80), phone = clean(d.phone, 10);
  const aadhaar = String(d.aadhaar || '').replace(/\D/g, '');
  const company = clean(d.company, 40), model = clean(d.model, 40), vehicle = clean(d.vehicle, 20).toUpperCase();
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
    const kind = VENDOR_DOC_KINDS[k], f = parseDataUrl(d[k]);
    if (!f) return { error: 'Please upload a valid ' + kind + ' file (under 1.5 MB).' };
    if ((kind === 'selfie' || kind === 'photo') && f.mime === 'application/pdf') {
      return { error: 'Vendor and vehicle photos must be images (JPG, PNG, or WebP).' };
    }
    files[kind] = f;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const vendor = {
    phone, name, aadhaar, company, model, vehicle, docs: {}, consent: true,
    status: 'pending', notified: false, salt, hash: hashPw(password, salt), createdAt: new Date().toISOString()
  };
  for (const kind of Object.keys(files)) {
    const file = 'vendor-' + phone + '-' + kind + '.' + DOC_TYPES[files[kind].mime];
    vendor.docs[kind] = { file, mime: files[kind].mime };
  }
  return { vendor, files };
}

/* ---------- helper:  node server.js --telegram-id  (prints your Telegram chat id) ---------- */
if (process.argv.includes('--telegram-id')) {
  (async () => {
    if (!env.TELEGRAM_TOKEN) { console.error('Put TELEGRAM_TOKEN=... in the .env file first.'); process.exit(1); }
    const r = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_TOKEN + '/getUpdates');
    const j = await r.json();
    if (!j.ok) { console.error('Telegram said:', JSON.stringify(j)); process.exit(1); }
    const chats = {};
    (j.result || []).forEach(u => { const c = (u.message || u.channel_post || {}).chat; if (c) chats[c.id] = c.first_name || c.title || c.username || ''; });
    const ids = Object.keys(chats);
    if (!ids.length) { console.log('No chats found. Open your bot in Telegram, press START, send "hi", then run this again.'); process.exit(0); }
    ids.forEach(id => console.log('TELEGRAM_CHAT_ID=' + id + '    (' + chats[id] + ')'));
    process.exit(0);
  })().catch(e => { console.error('Failed:', e.message); process.exit(1); });
}

/* ---------- quick check:  node server.js --test ---------- */
if (process.argv.includes('--test')) {
  sendWhatsApp(['*T-GO test message*', 'If you can read this on WhatsApp, the setup works.'])
    .then(() => { console.log('Test finished. Check the WhatsApp of +' + ADMIN + '.'); process.exit(0); })
    .catch(e => { console.error('TEST FAILED:', e.message); process.exit(1); });
}


/* ---------- HTTP helpers ---------- */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};
function send(res, code, obj) {
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOW_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  }, SEC_HEADERS));
  res.end(JSON.stringify(obj));
}
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, big = false;
    req.on('data', c => { if (big) return; size += c.length; if (size > max) { big = true; chunks.length = 0; return; } chunks.push(c); });
    req.on('end', () => big ? reject(Object.assign(new Error('Request too large'), { status: 413 })) : resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJsonBody(req, max = 20000) {
  try { return JSON.parse(await readBody(req, max) || '{}'); }
  catch (e) { throw e.status ? e : Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
               '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// Public address of the website (used in the page's canonical link and in sitemap.xml).
// Set SITE_URL in the environment (e.g. https://www.tgotravels.in) or it is taken from the request.
function siteUrl(req) {
  if (SITE_URL) return SITE_URL;
  const host = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(req.headers.host || '') ? req.headers.host : 'localhost';
  const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const local = /^(localhost|127\.|192\.168\.|10\.)/.test(host);
  return (fwd || (local ? 'http' : 'https')) + '://' + host;
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { rel = ''; }
  if (rel === '/' || rel === '') rel = '/index.html';
  const parts = rel.split('/').filter(Boolean);
  // never expose internal folders, data, api, scripts, or hidden files
  if (!parts.length || parts.some(p => p.startsWith('.') || p === 'server' || p === 'data' || p === 'node_modules' || p === 'api' || p === 'scripts')) return send(res, 404, { ok: false });
  const file = path.resolve(SITE_ROOT, ...parts);
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type || !file.startsWith(SITE_ROOT + path.sep)) return send(res, 404, { ok: false });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { ok: false });
    if (path.basename(file) === 'index.html') buf = Buffer.from(buf.toString('utf8').split('{{SITE_URL}}').join(siteUrl(req)));
    const cache = /\.(png|jpg|svg|ico)$/i.test(file) ? 'public, max-age=86400' : 'no-cache';
    res.writeHead(200, Object.assign({ 'Content-Type': type, 'Cache-Control': cache }, SEC_HEADERS));
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

/* ---------- routes ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const ip = clientIp(req);

  if (req.method === 'OPTIONS') return send(res, 204, {});
  if ((req.method === 'GET' || req.method === 'HEAD') && p === '/health') {
    if (req.method === 'HEAD') { res.writeHead(200, SEC_HEADERS); return res.end(); }
    return send(res, 200, { ok: true, provider: PROVIDER });
  }

  /* ---- public: place autocomplete (AP/Telangana villages + all India) ---- */
  if (req.method === 'GET' && p === '/api/places') {
    if (limited('places:' + ip, 60, 60000)) return send(res, 429, { ok: false, error: 'Too many searches.' });
    const { searchIndiaPlaces } = await import('../api/_lib/places.mjs');
    const places = await searchIndiaPlaces(url.searchParams.get('q') || '');
    res.writeHead(200, Object.assign({
      'Content-Type': 'application/json',
      'Cache-Control': places.length ? 'public, max-age=3600' : 'no-store',
      'Access-Control-Allow-Origin': ALLOW_ORIGIN
    }, SEC_HEADERS));
    return res.end(JSON.stringify({ ok: true, places }));
  }

  /* ---- public: create a booking ---- */
  if (req.method === 'POST' && p === '/api/bookings') {
    if (limited('book:' + ip, 15, 60000)) return send(res, 429, { ok: false, error: 'Too many requests. Please try again in a minute.' });
    const r = buildBooking(await readJsonBody(req, 8 * 1024 * 1024));
    if (r.error) return send(res, 400, { ok: false, error: r.error });
    for (const kind of Object.keys(r.files)) fs.writeFileSync(path.join(FILES_DIR, r.booking.docs[kind].file), r.files[kind].buf);
    bookings.push(r.booking);
    saveBookings();
    queueAlert(r.booking.id);
    return send(res, 200, { ok: true, id: r.booking.id });
  }

  /* ---- public: vendor register & login ---- */
  if (req.method === 'POST' && p === '/api/vendor/register') {
    if (limited('vreg:' + ip, 10, 600000)) return send(res, 429, { ok: false, error: 'Too many attempts.' });
    const r = buildVendor(await readJsonBody(req, 8 * 1024 * 1024));
    if (r.error) return send(res, 400, { ok: false, error: r.error });
    if (vendors.some(v => v.phone === r.vendor.phone)) {
      return send(res, 409, { ok: false, error: 'An account with this mobile number already exists. Please log in.' });
    }
    for (const kind of Object.keys(r.files)) fs.writeFileSync(path.join(FILES_DIR, r.vendor.docs[kind].file), r.files[kind].buf);
    try {
      await sendWhatsApp([
        '*New T-GO Vendor Registration*',
        'Name: ' + r.vendor.name, 'Mobile: ' + r.vendor.phone,
        'Car: ' + r.vendor.company + ' ' + r.vendor.model, 'Vehicle: ' + r.vendor.vehicle,
        'Aadhaar: ' + maskAadhaar(r.vendor.aadhaar),
        'Documents: Selfie, vehicle photo and RC uploaded (see admin panel)'
      ]);
      r.vendor.notified = true;
    } catch (e) { console.error('Vendor alert failed:', e.message); }
    vendors.push(r.vendor); saveVendors();
    return send(res, 200, { ok: true, token: newVendorSession(r.vendor.phone), vendor: vendorPublicView(r.vendor) });
  }
  if (req.method === 'POST' && p === '/api/vendor/login') {
    if (limited('vlogin:' + ip, 8, 300000)) return send(res, 429, { ok: false, error: 'Too many attempts. Please wait a few minutes.' });
    const d = await readJsonBody(req), phone = clean(d.phone, 10);
    const v = vendors.find(x => x.phone === phone);
    if (!v || !checkPwRec(String(d.password || ''), v)) return send(res, 401, { ok: false, error: 'Wrong mobile number or password.' });
    return send(res, 200, { ok: true, token: newVendorSession(v.phone), vendor: vendorPublicView(v) });
  }
  if (p.startsWith('/api/vendor/')) {
    const v = authVendor(req);
    if (!v) return send(res, 401, { ok: false, error: 'Please log in as a vendor.' });
    if (req.method === 'POST' && p === '/api/vendor/logout') {
      vendorSessions.delete(tokenOf(req)); return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/api/vendor/me') {
      const rides = v.status === 'approved' ? bookings.slice().reverse().filter(b => b.vendorPhone === v.phone).map(vendorRideView) : [];
      return send(res, 200, { ok: true, vendor: vendorPublicView(v), bookings: rides });
    }
    let vm = /^\/api\/vendor\/files\/(selfie|photo|rc)$/.exec(p);
    if (vm && req.method === 'GET') {
      const doc = v.docs && v.docs[vm[1]];
      if (!doc) return send(res, 404, { ok: false, error: 'File not found.' });
      return fs.readFile(path.join(FILES_DIR, doc.file), (err, buf) => {
        if (err) return send(res, 404, { ok: false, error: 'File not found.' });
        res.writeHead(200, Object.assign({ 'Content-Type': doc.mime, 'Access-Control-Allow-Origin': ALLOW_ORIGIN, 'Cache-Control': 'no-store' }, SEC_HEADERS));
        res.end(buf);
      });
    }
    vm = /^\/api\/vendor\/bookings\/(TGO-[A-Z0-9]{6})$/.exec(p);
    if (vm && req.method === 'PATCH') {
      if (v.status !== 'approved') return send(res, 403, { ok: false, error: 'Your vendor account must be approved first.' });
      const b = bookings.find(x => x.id === vm[1] && x.vendorPhone === v.phone);
      if (!b) return send(res, 404, { ok: false, error: 'Assigned booking not found.' });
      if (b.status !== 'confirmed') return send(res, 400, { ok: false, error: 'Only confirmed rides can be marked as completed.' });
      const d = await readJsonBody(req);
      if (d.status !== 'completed') return send(res, 400, { ok: false, error: 'Vendors can only mark confirmed rides as completed.' });
      b.status = 'completed'; saveBookings();
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { ok: false });
  }

  /* ---- admin: status / setup / login ---- */
  if (req.method === 'GET' && p === '/api/admin/status') {
    return send(res, 200, { setup: !!admin, needsCode: !!SETUP_CODE, local: isLocal(req) });
  }
  if (req.method === 'POST' && p === '/api/admin/setup') {
    if (limited('setup:' + ip, 10, 600000)) return send(res, 429, { ok: false, error: 'Too many attempts.' });
    if (admin) return send(res, 403, { ok: false, error: 'An admin account already exists.' });
    const d = await readJsonBody(req);
    if (SETUP_CODE ? d.code !== SETUP_CODE : !isLocal(req)) {
      return send(res, 403, { ok: false, error: SETUP_CODE ? 'Wrong setup code.' : 'The admin account can only be created on the server computer.' });
    }
    const phone = clean(d.phone, 10), password = String(d.password || '');
    if (!/^\d{10}$/.test(phone)) return send(res, 400, { ok: false, error: 'Please enter a 10 digit mobile number.' });
    if (password.length < 8) return send(res, 400, { ok: false, error: 'Password must be at least 8 characters.' });
    const salt = crypto.randomBytes(16).toString('hex');
    admin = { phone, salt, hash: hashPw(password, salt) };
    writeJson(ADMIN_FILE, admin);
    return send(res, 200, { ok: true, token: newSession() });
  }
  if (req.method === 'POST' && p === '/api/admin/login') {
    if (limited('login:' + ip, 8, 300000)) return send(res, 429, { ok: false, error: 'Too many attempts. Please wait a few minutes.' });
    const d = await readJsonBody(req);
    if (!admin || clean(d.phone, 10) !== admin.phone || !checkPw(String(d.password || ''))) {
      return send(res, 401, { ok: false, error: 'Wrong mobile number or password.' });
    }
    return send(res, 200, { ok: true, token: newSession() });
  }

  /* ---- everything below needs the admin token ---- */
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { ok: false, error: 'Please log in.' });

    if (req.method === 'POST' && p === '/api/admin/logout') { sessions.delete(tokenOf(req)); return send(res, 200, { ok: true }); }

    if (req.method === 'GET' && p === '/api/admin/bookings') {
      return send(res, 200, { ok: true, bookings: bookings.slice().reverse().map(publicView) });
    }

    let m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})$/.exec(p);
    if (m && req.method === 'PATCH') {
      const b = bookings.find(x => x.id === m[1]);
      const d = await readJsonBody(req);
      if (!b) return send(res, 404, { ok: false, error: 'Booking not found.' });
      const prevStatus = b.status;
      if (d.status !== undefined) {
        if (!STATUSES.includes(d.status)) return send(res, 400, { ok: false, error: 'Invalid status.' });
        b.status = d.status;
      }
      if (Object.prototype.hasOwnProperty.call(d, 'vendorPhone')) {
        const vp = d.vendorPhone == null ? '' : clean(d.vendorPhone, 10);
        if (!vp) { delete b.vendorPhone; delete b.vendorName; delete b.vendorVehicle; }
        else {
          const v = vendors.find(x => x.phone === vp && x.status === 'approved');
          if (!v) return send(res, 400, { ok: false, error: 'Select an approved vendor to assign.' });
          b.vendorPhone = v.phone; b.vendorName = v.name; b.vendorVehicle = v.vehicle;
        }
      }
      let notifyResult = null;
      if (d.status === 'confirmed' && prevStatus !== 'confirmed') {
        const { sendCustomerConfirmation } = await import('../api/_lib/booking.mjs');
        notifyResult = await sendCustomerConfirmation(b);
        b.customerNotified = !!notifyResult.sent;
        if (notifyResult.sent) delete b.customerNotifyError;
        else b.customerNotifyError = notifyResult.error || 'Not sent';
      }
      saveBookings();
      return send(res, 200, {
        ok: true,
        customerNotified: !!b.customerNotified,
        customerNotifyError: notifyResult && !notifyResult.sent ? b.customerNotifyError : ''
      });
    }
    if (m && req.method === 'DELETE') {
      const b = bookings.find(x => x.id === m[1]);
      if (!b) return send(res, 404, { ok: false, error: 'Booking not found.' });
      Object.keys(b.docs || {}).forEach(k => { try { fs.unlinkSync(path.join(FILES_DIR, b.docs[k].file)); } catch (e) {} });
      bookings = bookings.filter(x => x.id !== b.id); saveBookings();
      if (outbox.includes(b.id)) { outbox = outbox.filter(x => x !== b.id); saveOutbox(); }
      return send(res, 200, { ok: true });
    }

    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/resend$/.exec(p);
    if (m && req.method === 'POST') {
      const b = bookings.find(x => x.id === m[1]);
      if (!b) return send(res, 404, { ok: false, error: 'Booking not found.' });
      try {
        await sendWhatsApp(bookingMessage(b));
        b.notified = true; saveBookings();
        if (outbox.includes(b.id)) { outbox = outbox.filter(x => x !== b.id); saveOutbox(); }
        return send(res, 200, { ok: true, notified: true });
      } catch (e) {
        if (!outbox.includes(b.id)) { outbox.push(b.id); saveOutbox(); }
        return send(res, 200, { ok: true, notified: false, error: e.message || 'Alert delivery failed.' });
      }
    }
    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/notify-customer$/.exec(p);
    if (m && req.method === 'POST') {
      const b = bookings.find(x => x.id === m[1]);
      if (!b) return send(res, 404, { ok: false, error: 'Booking not found.' });
      const { sendCustomerConfirmation } = await import('../api/_lib/booking.mjs');
      const notifyResult = await sendCustomerConfirmation(b);
      b.customerNotified = !!notifyResult.sent;
      if (notifyResult.sent) delete b.customerNotifyError;
      else b.customerNotifyError = notifyResult.error || 'Not sent';
      saveBookings();
      return send(res, 200, {
        ok: true,
        customerNotified: !!b.customerNotified,
        customerNotifyError: b.customerNotifyError || ''
      });
    }

    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/files\/(aadhaar|licence|photo)$/.exec(p);
    if (m && req.method === 'GET') {
      const b = bookings.find(x => x.id === m[1]), doc = b && b.docs && b.docs[m[2]];
      if (!doc) return send(res, 404, { ok: false, error: 'File not found.' });
      return fs.readFile(path.join(FILES_DIR, doc.file), (err, buf) => {
        if (err) return send(res, 404, { ok: false, error: 'File not found.' });
        res.writeHead(200, Object.assign({ 'Content-Type': doc.mime, 'Access-Control-Allow-Origin': ALLOW_ORIGIN, 'Cache-Control': 'no-store' }, SEC_HEADERS));
        res.end(buf);
      });
    }
    /* ---- admin: vendors ---- */
    if (req.method === 'GET' && p === '/api/admin/vendors') {
      return send(res, 200, { ok: true, vendors: vendors.slice().reverse().map(v => vendorPublicView(v, true)) });
    }
    m = /^\/api\/admin\/vendors\/(\d{10})$/.exec(p);
    if (m && req.method === 'PATCH') {
      const v = vendors.find(x => x.phone === m[1]), d = await readJsonBody(req);
      if (!v) return send(res, 404, { ok: false, error: 'Vendor not found.' });
      if (!VENDOR_STATUSES.includes(d.status)) return send(res, 400, { ok: false, error: 'Invalid vendor status.' });
      v.status = d.status; saveVendors();
      return send(res, 200, { ok: true });
    }
    if (m && req.method === 'DELETE') {
      const v = vendors.find(x => x.phone === m[1]);
      if (!v) return send(res, 404, { ok: false, error: 'Vendor not found.' });
      Object.keys(v.docs || {}).forEach(k => { try { fs.unlinkSync(path.join(FILES_DIR, v.docs[k].file)); } catch (e) {} });
      vendors = vendors.filter(x => x.phone !== v.phone); saveVendors();
      return send(res, 200, { ok: true });
    }
    m = /^\/api\/admin\/vendors\/(\d{10})\/files\/(selfie|photo|rc)$/.exec(p);
    if (m && req.method === 'GET') {
      const v = vendors.find(x => x.phone === m[1]), doc = v && v.docs && v.docs[m[2]];
      if (!doc) return send(res, 404, { ok: false, error: 'File not found.' });
      return fs.readFile(path.join(FILES_DIR, doc.file), (err, buf) => {
        if (err) return send(res, 404, { ok: false, error: 'File not found.' });
        res.writeHead(200, Object.assign({ 'Content-Type': doc.mime, 'Access-Control-Allow-Origin': ALLOW_ORIGIN, 'Cache-Control': 'no-store' }, SEC_HEADERS));
        res.end(buf);
      });
    }
    return send(res, 404, { ok: false });
  }

  /* ---- search engines ---- */
  if ((req.method === 'GET' || req.method === 'HEAD') && p === '/robots.txt') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SEC_HEADERS));
    return res.end(req.method === 'HEAD' ? undefined : 'User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ' + siteUrl(req) + '/sitemap.xml\n');
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && p === '/sitemap.xml') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/xml; charset=utf-8' }, SEC_HEADERS));
    return res.end(req.method === 'HEAD' ? undefined : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>' + siteUrl(req) + '/</loc></url>\n</urlset>\n');
  }

  /* ---- the website itself ---- */
  if ((req.method === 'GET' || req.method === 'HEAD') && !p.startsWith('/api/')) return serveStatic(req, res, p);
  return send(res, 404, { ok: false });
}

http.createServer((req, res) => {
  handle(req, res).catch(e => {
    if (!e.status) console.error('Server error:', e);
    if (!res.headersSent) send(res, e.status || 500, { ok: false, error: e.status ? e.message : 'Server error' });
  });
}).listen(PORT, () => {
  console.log('T-GO server on http://localhost:' + PORT + '  (notifications: ' + PROVIDER + ', admin number: +' + ADMIN + ')');
  console.log('.env file: ' + ENV_STATUS);
  setInterval(flushOutbox, 60000); flushOutbox();
  console.log('Data folder: ' + DATA_DIR + '  |  bookings: ' + bookings.length + '  |  admin account: ' + (admin ? 'created' : 'NOT created yet') + '  |  alerts waiting: ' + outbox.length);
  if (PROVIDERS.length === 1 && PROVIDERS[0] === 'console') {
    console.warn('\n!! PROVIDER=console: booking messages are only printed here and are NOT sent to WhatsApp / Telegram.');
    console.warn('!! Set PROVIDER=telegram (or callmebot / meta) in the .env file, then restart.\n');
  }
});
