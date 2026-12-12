import crypto from 'node:crypto';
import { ipAddress, metric } from '@vercel/functions';
import {
  ADMIN_FILE,
  BOOKINGS_PREFIX,
  FILES_PREFIX,
  OUTBOX_PREFIX,
  STATUSES,
  VENDORS_PREFIX,
  VENDOR_STATUSES,
  bookingMessage,
  buildBooking,
  buildVendor,
  checkPw,
  clean,
  decodeTokenSub,
  getEnvConfig,
  hashPw,
  publicView,
  sendCustomerConfirmation,
  sendWhatsApp,
  signSession,
  signVendorSession,
  vendorMessage,
  vendorPublicView,
  vendorRideView,
  verifySession,
  verifyVendorSession
} from './_lib/booking.mjs';
import {
  deletePaths,
  getBinary,
  listPrefix,
  mapConcurrent,
  putBinary,
  readJson,
  writeJson
} from './_lib/store.mjs';
import { searchIndiaPlaces } from './_lib/places.mjs';

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 500) {
    for (const [k, list] of hits) {
      if (!list.length || now - list[list.length - 1] >= 600000) hits.delete(k);
    }
  }
  return arr.length > max;
}

function corsHeaders() {
  const { allowOrigin } = getEnvConfig();
  return Object.assign(
    {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    },
    SEC_HEADERS
  );
}

function json(code, obj) {
  return new Response(JSON.stringify(obj), {
    status: code,
    headers: Object.assign({ 'Content-Type': 'application/json' }, corsHeaders())
  });
}

async function readBodyJson(request, maxBytes = 20000) {
  const cl = Number(request.headers.get('content-length') || '0');
  if (cl > maxBytes) throw Object.assign(new Error('Request too large'), { status: 413 });
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw Object.assign(new Error('Request too large'), { status: 413 });
  try {
    return JSON.parse(text || '{}');
  } catch (e) {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

function tokenOf(request) {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') || '');
  return m ? m[1] : null;
}

function isLocalReq(request, ip) {
  if (process.env.VERCEL) return false;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
}

async function tryNotifyBooking(booking) {
  try {
    await sendWhatsApp(bookingMessage(booking));
    booking.notified = true;
    await writeJson(BOOKINGS_PREFIX + booking.id + '.json', booking);
    await deletePaths(OUTBOX_PREFIX + booking.id + '.json');
    metric('alerts.sent', 1, { outcome: 'success' });
    return true;
  } catch (e) {
    console.error('Alert delivery deferred to outbox for ' + booking.id + ':', e.message);
    await writeJson(OUTBOX_PREFIX + booking.id + '.json', { id: booking.id, queuedAt: new Date().toISOString() });
    metric('alerts.sent', 1, { outcome: 'deferred' });
    return false;
  }
}

async function handle(request) {
  const url = new URL(request.url);
  const p = url.searchParams.get('__path') || url.pathname;
  const method = request.method.toUpperCase();
  const ip = ipAddress(request) || request.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown';
  const { provider, setupCode } = getEnvConfig();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if ((method === 'GET' || method === 'HEAD') && p === '/health') {
    if (method === 'HEAD') return new Response(null, { status: 200, headers: SEC_HEADERS });
    return json(200, { ok: true, provider });
  }

  /* ---- public: place autocomplete (AP/Telangana villages + all India) ---- */
  if (method === 'GET' && p === '/api/places') {
    if (limited('places:' + ip, 60, 60000)) {
      return json(429, { ok: false, error: 'Too many searches. Please wait a moment.' });
    }
    const q = (url.searchParams.get('q') || '').trim();
    const places = await searchIndiaPlaces(q);
    return new Response(JSON.stringify({ ok: true, places }), {
      status: 200,
      headers: Object.assign(
        { 'Content-Type': 'application/json', 'Cache-Control': places.length ? 'public, max-age=3600' : 'no-store' },
        corsHeaders()
      )
    });
  }

  /* ---- public: create a booking ---- */
  if (method === 'POST' && p === '/api/bookings') {
    const startedAt = performance.now();
    let outcome = 'success';
    try {
      if (limited('book:' + ip, 15, 60000)) {
        outcome = 'rate_limited';
        return json(429, { ok: false, error: 'Too many requests. Please try again in a minute.' });
      }
      const payload = await readBodyJson(request, 4.4 * 1024 * 1024);
      const existingBlobs = await listPrefix(BOOKINGS_PREFIX);
      const existingIds = new Set(
        existingBlobs.map(b => b.pathname.slice(BOOKINGS_PREFIX.length).replace(/\.json$/, ''))
      );
      const r = buildBooking(payload, existingIds);
      if (r.error) {
        outcome = 'validation_error';
        return json(400, { ok: false, error: r.error });
      }

      await Promise.all(
        Object.keys(r.files).map(kind =>
          putBinary(FILES_PREFIX + r.booking.docs[kind].file, r.files[kind].buf, r.files[kind].mime)
        )
      );
      await writeJson(BOOKINGS_PREFIX + r.booking.id + '.json', r.booking);
      await tryNotifyBooking(r.booking);
      return json(200, { ok: true, id: r.booking.id });
    } catch (e) {
      outcome = 'error';
      throw e;
    } finally {
      metric('bookings.created', 1, { outcome });
      metric('bookings.duration_ms', performance.now() - startedAt, { outcome });
    }
  }

  /* ---- public: vendor register & login ---- */
  if (method === 'POST' && p === '/api/vendor/register') {
    if (limited('vreg:' + ip, 10, 600000)) {
      return json(429, { ok: false, error: 'Too many registration attempts. Please try again later.' });
    }
    const payload = await readBodyJson(request, 4.4 * 1024 * 1024);
    const r = buildVendor(payload);
    if (r.error) return json(400, { ok: false, error: r.error });

    const existing = await readJson(VENDORS_PREFIX + r.vendor.phone + '.json', null);
    if (existing) {
      return json(409, { ok: false, error: 'An account with this mobile number already exists. Please log in.' });
    }

    await Promise.all(
      Object.keys(r.files).map(kind =>
        putBinary(FILES_PREFIX + r.vendor.docs[kind].file, r.files[kind].buf, r.files[kind].mime)
      )
    );
    try {
      await sendWhatsApp(vendorMessage(r.vendor));
      r.vendor.notified = true;
    } catch (e) {
      console.error('Vendor registration alert failed:', e.message);
    }
    await writeJson(VENDORS_PREFIX + r.vendor.phone + '.json', r.vendor);
    return json(200, { ok: true, token: signVendorSession(r.vendor), vendor: vendorPublicView(r.vendor) });
  }

  if (method === 'POST' && p === '/api/vendor/login') {
    if (limited('vlogin:' + ip, 8, 300000)) {
      return json(429, { ok: false, error: 'Too many attempts. Please wait a few minutes.' });
    }
    const d = await readBodyJson(request);
    const phone = clean(d.phone, 10);
    const vendor = /^\d{10}$/.test(phone) ? await readJson(VENDORS_PREFIX + phone + '.json', null) : null;
    if (!vendor || !checkPw(String(d.password || ''), vendor)) {
      return json(401, { ok: false, error: 'Wrong mobile number or password.' });
    }
    return json(200, { ok: true, token: signVendorSession(vendor), vendor: vendorPublicView(vendor) });
  }

  /* ---- vendor authenticated routes ---- */
  if (p.startsWith('/api/vendor/')) {
    const tok = tokenOf(request);
    const sub = decodeTokenSub(tok);
    const vendor = sub && sub.role === 'vendor' && /^\d{10}$/.test(String(sub.sub || ''))
      ? await readJson(VENDORS_PREFIX + sub.sub + '.json', null)
      : null;
    if (!verifyVendorSession(tok, vendor)) {
      return json(401, { ok: false, error: 'Please log in as a vendor.' });
    }

    if (method === 'POST' && p === '/api/vendor/logout') {
      vendor.sessionEpoch = (vendor.sessionEpoch || 1) + 1;
      await writeJson(VENDORS_PREFIX + vendor.phone + '.json', vendor);
      return json(200, { ok: true });
    }

    if (method === 'GET' && p === '/api/vendor/me') {
      let rides = [];
      if (vendor.status === 'approved') {
        const blobs = await listPrefix(BOOKINGS_PREFIX);
        const loaded = await mapConcurrent(blobs, 10, b => readJson(b.pathname, null));
        rides = loaded
          .filter(b => b && b.vendorPhone === vendor.phone)
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .map(vendorRideView);
      }
      return json(200, { ok: true, vendor: vendorPublicView(vendor), bookings: rides });
    }

    let vm = /^\/api\/vendor\/files\/(selfie|photo|rc)$/.exec(p);
    if (vm && method === 'GET') {
      const doc = vendor.docs && vendor.docs[vm[1]];
      if (!doc) return json(404, { ok: false, error: 'File not found.' });
      const file = await getBinary(FILES_PREFIX + doc.file);
      if (!file) return json(404, { ok: false, error: 'File not found.' });
      return new Response(file.stream, {
        status: 200,
        headers: Object.assign(
          { 'Content-Type': doc.mime || file.contentType, 'Cache-Control': 'no-store' },
          corsHeaders()
        )
      });
    }

    vm = /^\/api\/vendor\/bookings\/(TGO-[A-Z0-9]{6})$/.exec(p);
    if (vm && method === 'PATCH') {
      if (vendor.status !== 'approved') {
        return json(403, { ok: false, error: 'Your vendor account must be approved first.' });
      }
      const b = await readJson(BOOKINGS_PREFIX + vm[1] + '.json', null);
      if (!b || b.vendorPhone !== vendor.phone) {
        return json(404, { ok: false, error: 'Assigned booking not found.' });
      }
      if (b.status !== 'confirmed') return json(400, { ok: false, error: 'Only confirmed rides can be marked as completed.' });
      const d = await readBodyJson(request);
      if (d.status !== 'completed') return json(400, { ok: false, error: 'Vendors can only mark confirmed rides as completed.' });
      b.status = 'completed';
      await writeJson(BOOKINGS_PREFIX + b.id + '.json', b);
      return json(200, { ok: true });
    }

    return json(404, { ok: false });
  }

  /* ---- admin: status / setup / login ---- */
  if (method === 'GET' && p === '/api/admin/status') {
    const admin = await readJson(ADMIN_FILE, null);
    return json(200, { setup: !!admin, needsCode: !!setupCode, local: isLocalReq(request, ip) });
  }

  if (method === 'POST' && p === '/api/admin/setup') {
    if (limited('setup:' + ip, 10, 600000)) return json(429, { ok: false, error: 'Too many attempts.' });
    const existing = await readJson(ADMIN_FILE, null);
    if (existing) return json(403, { ok: false, error: 'An admin account already exists.' });
    const d = await readBodyJson(request);
    if (setupCode ? d.code !== setupCode : !isLocalReq(request, ip)) {
      return json(403, {
        ok: false,
        error: setupCode ? 'Wrong setup code.' : 'The admin account can only be created on the server computer.'
      });
    }
    const phone = clean(d.phone, 10);
    const password = String(d.password || '');
    if (!/^\d{10}$/.test(phone)) return json(400, { ok: false, error: 'Please enter a 10 digit mobile number.' });
    if (password.length < 8) return json(400, { ok: false, error: 'Password must be at least 8 characters.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const admin = { phone, salt, hash: hashPw(password, salt), sessionEpoch: 1 };
    await writeJson(ADMIN_FILE, admin);
    return json(200, { ok: true, token: signSession(admin) });
  }

  if (method === 'POST' && p === '/api/admin/login') {
    if (limited('login:' + ip, 8, 300000)) {
      return json(429, { ok: false, error: 'Too many attempts. Please wait a few minutes.' });
    }
    const d = await readBodyJson(request);
    const admin = await readJson(ADMIN_FILE, null);
    if (!admin || clean(d.phone, 10) !== admin.phone || !checkPw(String(d.password || ''), admin)) {
      return json(401, { ok: false, error: 'Wrong mobile number or password.' });
    }
    return json(200, { ok: true, token: signSession(admin) });
  }

  /* ---- everything below needs the admin token ---- */
  if (p.startsWith('/api/admin/')) {
    const admin = await readJson(ADMIN_FILE, null);
    if (!verifySession(tokenOf(request), admin)) {
      return json(401, { ok: false, error: 'Please log in.' });
    }

    if (method === 'POST' && p === '/api/admin/logout') {
      admin.sessionEpoch = (admin.sessionEpoch || 1) + 1;
      await writeJson(ADMIN_FILE, admin);
      return json(200, { ok: true });
    }

    if (method === 'GET' && p === '/api/admin/bookings') {
      const blobs = await listPrefix(BOOKINGS_PREFIX);
      const loaded = await mapConcurrent(blobs, 10, b => readJson(b.pathname, null));
      const list = loaded
        .filter(Boolean)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(publicView);
      return json(200, { ok: true, bookings: list });
    }

    let m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})$/.exec(p);
    if (m && method === 'PATCH') {
      const b = await readJson(BOOKINGS_PREFIX + m[1] + '.json', null);
      const d = await readBodyJson(request);
      if (!b) return json(404, { ok: false, error: 'Booking not found.' });
      const prevStatus = b.status;
      if (d.status !== undefined) {
        if (!STATUSES.includes(d.status)) return json(400, { ok: false, error: 'Invalid status.' });
        b.status = d.status;
      }
      if (Object.prototype.hasOwnProperty.call(d, 'vendorPhone')) {
        const vp = d.vendorPhone == null ? '' : clean(d.vendorPhone, 10);
        if (!vp) {
          delete b.vendorPhone;
          delete b.vendorName;
          delete b.vendorVehicle;
        } else {
          const v = /^\d{10}$/.test(vp) ? await readJson(VENDORS_PREFIX + vp + '.json', null) : null;
          if (!v || v.status !== 'approved') {
            return json(400, { ok: false, error: 'Select an approved vendor to assign.' });
          }
          b.vendorPhone = v.phone;
          b.vendorName = v.name;
          b.vendorVehicle = v.vehicle;
        }
      }
      let notifyResult = null;
      if (d.status === 'confirmed' && prevStatus !== 'confirmed') {
        notifyResult = await sendCustomerConfirmation(b);
        b.customerNotified = !!notifyResult.sent;
        if (notifyResult.sent) delete b.customerNotifyError;
        else b.customerNotifyError = notifyResult.error || 'Not sent';
      }
      await writeJson(BOOKINGS_PREFIX + b.id + '.json', b);
      return json(200, {
        ok: true,
        customerNotified: !!b.customerNotified,
        customerNotifyError: notifyResult && !notifyResult.sent ? b.customerNotifyError : ''
      });
    }

    if (m && method === 'DELETE') {
      const b = await readJson(BOOKINGS_PREFIX + m[1] + '.json', null);
      if (!b) return json(404, { ok: false, error: 'Booking not found.' });
      const toDelete = [BOOKINGS_PREFIX + b.id + '.json', OUTBOX_PREFIX + b.id + '.json'];
      Object.keys(b.docs || {}).forEach(k => {
        if (b.docs[k] && b.docs[k].file) toDelete.push(FILES_PREFIX + b.docs[k].file);
      });
      await deletePaths(toDelete);
      return json(200, { ok: true });
    }

    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/resend$/.exec(p);
    if (m && method === 'POST') {
      const b = await readJson(BOOKINGS_PREFIX + m[1] + '.json', null);
      if (!b) return json(404, { ok: false, error: 'Booking not found.' });
      const sent = await tryNotifyBooking(b);
      return json(200, { ok: true, notified: sent });
    }

    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/notify-customer$/.exec(p);
    if (m && method === 'POST') {
      const b = await readJson(BOOKINGS_PREFIX + m[1] + '.json', null);
      if (!b) return json(404, { ok: false, error: 'Booking not found.' });
      const notifyResult = await sendCustomerConfirmation(b);
      b.customerNotified = !!notifyResult.sent;
      if (notifyResult.sent) delete b.customerNotifyError;
      else b.customerNotifyError = notifyResult.error || 'Not sent';
      await writeJson(BOOKINGS_PREFIX + b.id + '.json', b);
      return json(200, {
        ok: true,
        customerNotified: !!b.customerNotified,
        customerNotifyError: b.customerNotifyError || ''
      });
    }

    m = /^\/api\/admin\/bookings\/(TGO-[A-Z0-9]{6})\/files\/(aadhaar|licence|photo)$/.exec(p);
    if (m && method === 'GET') {
      const b = await readJson(BOOKINGS_PREFIX + m[1] + '.json', null);
      const doc = b && b.docs && b.docs[m[2]];
      if (!doc) return json(404, { ok: false, error: 'File not found.' });
      const file = await getBinary(FILES_PREFIX + doc.file);
      if (!file) return json(404, { ok: false, error: 'File not found.' });
      return new Response(file.stream, {
        status: 200,
        headers: Object.assign(
          { 'Content-Type': doc.mime || file.contentType, 'Cache-Control': 'no-store' },
          corsHeaders()
        )
      });
    }

    /* ---- admin: vendors management ---- */
    if (method === 'GET' && p === '/api/admin/vendors') {
      const blobs = await listPrefix(VENDORS_PREFIX);
      const loaded = await mapConcurrent(blobs, 10, b => readJson(b.pathname, null));
      const list = loaded
        .filter(Boolean)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(v => vendorPublicView(v, true));
      return json(200, { ok: true, vendors: list });
    }

    m = /^\/api\/admin\/vendors\/(\d{10})$/.exec(p);
    if (m && method === 'PATCH') {
      const v = await readJson(VENDORS_PREFIX + m[1] + '.json', null);
      const d = await readBodyJson(request);
      if (!v) return json(404, { ok: false, error: 'Vendor not found.' });
      if (!VENDOR_STATUSES.includes(d.status)) return json(400, { ok: false, error: 'Invalid vendor status.' });
      v.status = d.status;
      await writeJson(VENDORS_PREFIX + v.phone + '.json', v);
      return json(200, { ok: true });
    }

    if (m && method === 'DELETE') {
      const v = await readJson(VENDORS_PREFIX + m[1] + '.json', null);
      if (!v) return json(404, { ok: false, error: 'Vendor not found.' });
      const toDelete = [VENDORS_PREFIX + v.phone + '.json'];
      Object.keys(v.docs || {}).forEach(k => {
        if (v.docs[k] && v.docs[k].file) toDelete.push(FILES_PREFIX + v.docs[k].file);
      });
      await deletePaths(toDelete);
      return json(200, { ok: true });
    }

    m = /^\/api\/admin\/vendors\/(\d{10})\/files\/(selfie|photo|rc)$/.exec(p);
    if (m && method === 'GET') {
      const v = await readJson(VENDORS_PREFIX + m[1] + '.json', null);
      const doc = v && v.docs && v.docs[m[2]];
      if (!doc) return json(404, { ok: false, error: 'File not found.' });
      const file = await getBinary(FILES_PREFIX + doc.file);
      if (!file) return json(404, { ok: false, error: 'File not found.' });
      return new Response(file.stream, {
        status: 200,
        headers: Object.assign(
          { 'Content-Type': doc.mime || file.contentType, 'Cache-Control': 'no-store' },
          corsHeaders()
        )
      });
    }

    return json(404, { ok: false });
  }

  return json(404, { ok: false });
}

async function safeHandle(request) {
  try {
    return await handle(request);
  } catch (e) {
    if (!e.status) console.error('API error:', e);
    return json(e.status || 500, { ok: false, error: e.status ? e.message : 'Server error' });
  }
}

export const GET = safeHandle;
export const HEAD = safeHandle;
export const POST = safeHandle;
export const PATCH = safeHandle;
export const DELETE = safeHandle;
export const OPTIONS = safeHandle;
