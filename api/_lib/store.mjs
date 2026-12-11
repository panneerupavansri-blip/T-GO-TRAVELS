import { put, get, del, list } from '@vercel/blob';

function testStore() {
  return globalThis.__TGO_TEST_STORE || null;
}

export async function readJson(pathname, fallback = null) {
  const mock = testStore();
  if (mock) {
    const entry = mock.get(pathname);
    return entry ? JSON.parse(entry.buf.toString('utf8')) : fallback;
  }
  try {
    const res = await get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return fallback;
    return await new Response(res.stream).json();
  } catch (e) {
    if (e && (e.name === 'BlobNotFoundError' || e.status === 404)) return fallback;
    throw e;
  }
}

export async function writeJson(pathname, obj) {
  const body = JSON.stringify(obj, null, 2);
  const mock = testStore();
  if (mock) {
    mock.set(pathname, { buf: Buffer.from(body, 'utf8'), contentType: 'application/json' });
    return;
  }
  await put(pathname, body, {
    access: 'private',
    allowOverwrite: true,
    contentType: 'application/json'
  });
}

export async function putBinary(pathname, buf, contentType) {
  const mock = testStore();
  if (mock) {
    mock.set(pathname, { buf: Buffer.from(buf), contentType });
    return;
  }
  await put(pathname, buf, {
    access: 'private',
    allowOverwrite: true,
    contentType
  });
}

export async function getBinary(pathname) {
  const mock = testStore();
  if (mock) {
    const entry = mock.get(pathname);
    if (!entry) return null;
    return { stream: entry.buf, contentType: entry.contentType };
  }
  try {
    const res = await get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return { stream: res.stream, contentType: res.blob.contentType || 'application/octet-stream' };
  } catch (e) {
    if (e && (e.name === 'BlobNotFoundError' || e.status === 404)) return null;
    throw e;
  }
}

export async function deletePaths(paths) {
  const listPaths = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!listPaths.length) return;
  const mock = testStore();
  if (mock) {
    listPaths.forEach(p => mock.delete(p));
    return;
  }
  await del(listPaths);
}

export async function listPrefix(prefix) {
  const mock = testStore();
  if (mock) {
    return Array.from(mock.keys())
      .filter(p => p.startsWith(prefix))
      .map(pathname => ({ pathname }));
  }
  const all = [];
  let cursor;
  do {
    const page = await list({ prefix, limit: 1000, cursor });
    all.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return all;
}

export async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}
