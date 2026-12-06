// Island Nutrition — Cloudflare Workers Full-Stack Edge Application
// 100% feature parity with server.js using D1 (SQLite), Static Assets, and optional R2 storage.

import { ADMIN_ASSETS } from './admin_assets.js';
import {
  DEFAULT_ADMIN_PATH,
  bytesToBase64,
  base64ToBytes,
  randomHex,
  safeTimingEqual,
  hashPassword,
  verifyPassword,
  hashRecoveryCode,
  verifyRecoveryCode,
  signSessionId,
  verifySignedSessionId,
  generateTotpSecret,
  formatSecretForDisplay,
  verifyTotpCode,
  buildOtpAuthUri,
  generateTotpQrDataUrl,
  generateRecoveryCodes,
  detectImageTypeFromBytes,
  normalizeAdminPath
} from './crypto.js';

const WORKER_START_MS = Date.now();
const SESSION_COOKIE_NAME = 'in.sid';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours rolling
const MAX_D1_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB chunked in D1 (zero credit card required)
const D1_CHUNK_RAW_BYTES = 245760; // 240 KiB raw (divisible by 3 -> 320 KiB base64 per chunk, well below D1 1 MB param limit)
const MAX_R2_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB when R2 bucket is bound

// Timing shield: valid PBKDF2 hash used when username does not exist to prevent enumeration
const DUMMY_PBKDF2_HASH =
  'pbkdf2$100000$00112233445566778899aabbccddeeff$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const STEALTH_ADMIN_PROBE_RE = /^\/(?:admin|wp-admin|wp-login\.php|administrator)(?:\/|$)/i;
const ORIGINAL_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

const LEGACY_PRODUCT_ALIASES = {
  'whey-x3': 'whey-x3-chocolate-muffin',
  'whey-x3-protein-complex': 'whey-x3-chocolate-muffin'
};

const LEGACY_CATEGORY_ALIASES = {
  'pre-workout': 'performance-enhancer-pwo',
  'mass-gainer': 'gainer'
};

const PUBLIC_SETTING_KEYS = new Set([
  'site_name', 'site_tagline', 'site_description',
  'contact_email', 'contact_phone', 'instagram', 'facebook', 'twitter'
]);

// ============================================================
// D1 SAFE HELPERS
// ============================================================
function sanitizeParams(params) {
  return params.map(p => (p === undefined ? null : p));
}

async function dbGet(db, sql, ...params) {
  return (await db.prepare(sql).bind(...sanitizeParams(params)).first()) ?? null;
}

async function dbAll(db, sql, ...params) {
  const res = await db.prepare(sql).bind(...sanitizeParams(params)).all();
  return res.results || [];
}

async function dbRun(db, sql, ...params) {
  const res = await db.prepare(sql).bind(...sanitizeParams(params)).run();
  return {
    lastInsertRowid: res.meta?.last_row_id ?? null,
    changes: res.meta?.changes ?? 0
  };
}

function dbStmt(db, sql, ...params) {
  return db.prepare(sql).bind(...sanitizeParams(params));
}

// ============================================================
// RESPONSE & HEADER HELPERS
// ============================================================
function applySecurityHeaders(headers, isHttps) {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('X-DNS-Prefetch-Control', 'on');
  if (isHttps) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function makeResponse(body, { status = 200, contentType = 'text/plain; charset=utf-8', headers = {}, isHttps = false } = {}) {
  const h = new Headers(headers);
  if (contentType && !h.has('Content-Type')) {
    h.set('Content-Type', contentType);
  }
  applySecurityHeaders(h, isHttps);
  return new Response(body, { status, headers: h });
}

function jsonResponse(data, { status = 200, headers = {}, isHttps = false } = {}) {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json; charset=utf-8');
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  applySecurityHeaders(h, isHttps);
  return new Response(JSON.stringify(data), { status, headers: h });
}

function redirectResponse(location, status = 302, { headers = {}, isHttps = false } = {}) {
  const h = new Headers(headers);
  h.set('Location', location);
  applySecurityHeaders(h, isHttps);
  return new Response(null, { status, headers: h });
}

function getClientIp(request) {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().replace(/^::ffff:/, '').slice(0, 64);
  return '127.0.0.1';
}

function getBaseUrl(request, env) {
  const envSiteUrl = String(env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (envSiteUrl) return envSiteUrl;
  const u = new URL(request.url);
  return `${u.protocol}//${u.host}`;
}

function escapeHtmlAttr(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function slugify(text) {
  return String(text || '').toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

function sanitizeHexColor(val, fallback = null) {
  if (!val || typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

function parseImageScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  const unit = n > 3 ? n / 100 : n;
  return Math.min(1.6, Math.max(0.6, Math.round(unit * 100) / 100));
}

function normalizeInstagramSetting(raw) {
  if (raw === null || raw === undefined) return '';
  let val = String(raw).trim();
  if (!val || val === '#') return '';
  const urlMatch = val.match(/^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (urlMatch && urlMatch[1]) val = urlMatch[1];
  val = val.replace(/^@+/, '').replace(/\/+$/, '').trim();
  return val ? `@${val}` : '';
}

function sanitizeNutritionFacts(rawInput) {
  if (rawInput === undefined) return { provided: false, data: null };
  if (rawInput === null || rawInput === '' || rawInput === 'null') return { provided: true, data: null };

  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput);
    } catch (_) {
      return { provided: false, data: null };
    }
  }
  if (!parsed || typeof parsed !== 'object') return { provided: true, data: null };

  const cleanStr = (v, max = 300) => String(v === null || v === undefined ? '' : v).trim().slice(0, max);

  const rawTables = Array.isArray(parsed.tables) ? parsed.tables : [];
  const tables = rawTables.map(t => {
    if (!t || typeof t !== 'object') return null;
    const rawCols = Array.isArray(t.columns) ? t.columns.map(c => cleanStr(c, 80)).filter(Boolean) : [];
    const columns = rawCols.length ? rawCols.slice(0, 6) : ['Per Serving'];
    const rawRows = Array.isArray(t.rows) ? t.rows : [];
    const rows = rawRows.map(r => {
      if (!r || typeof r !== 'object') return null;
      const name = cleanStr(r.name, 140);
      if (!name) return null;
      const values = columns.map((_, idx) => cleanStr(Array.isArray(r.values) ? r.values[idx] : '', 80) || '—');
      return {
        name,
        nameSv: cleanStr(r.nameSv, 140),
        note: cleanStr(r.note, 60),
        indent: r.indent ? 1 : 0,
        bold: Boolean(r.bold),
        isEnergy: Boolean(r.isEnergy),
        highlight: Boolean(r.highlight),
        values
      };
    }).filter(Boolean);

    if (!rows.length) return null;
    const kind = t.kind === 'nutrition' ? 'nutrition' : 'active';
    const style = t.style === 'horizontal' ? 'horizontal' : 'grid';
    return {
      kind,
      style,
      firstColumnLabel: cleanStr(t.firstColumnLabel, 80) || (kind === 'nutrition' ? 'Nutrient / Näringsämne' : 'Active / Aktiv'),
      heading: cleanStr(t.heading, 100) || (kind === 'nutrition' ? 'Nutrition Facts' : 'Active Ingredients'),
      headingSv: cleanStr(t.headingSv, 100),
      columns,
      rows
    };
  }).filter(Boolean);

  if (!tables.length) return { provided: true, data: null };

  const quickGuide = Array.isArray(parsed.quickGuide)
    ? parsed.quickGuide.map(g => {
        if (!g || typeof g !== 'object') return null;
        const label = cleanStr(g.label, 60);
        const detail = cleanStr(g.detail, 80);
        if (!label && !detail) return null;
        const allowedIcons = new Set(['scoop', 'shaker', 'sunmoon', 'workout', 'capsule', 'tablet', 'clock']);
        const icon = allowedIcons.has(g.icon) ? g.icon : 'clock';
        return { icon, label, detail };
      }).filter(Boolean).slice(0, 4)
    : [];

  const footnotes = Array.isArray(parsed.footnotes)
    ? parsed.footnotes.map(f => cleanStr(f, 350)).filter(Boolean).slice(0, 10)
    : [];

  return {
    provided: true,
    data: {
      title: cleanStr(parsed.title, 80) || 'Nutrition Facts',
      subtitle: cleanStr(parsed.subtitle, 80) || 'NÄRINGSVÄRDE',
      tableStyle: parsed.tableStyle === 'horizontal' ? 'horizontal' : 'grid',
      servingSize: cleanStr(parsed.servingSize, 80),
      servingsPerContainer: cleanStr(parsed.servingsPerContainer, 40),
      netWeight: cleanStr(parsed.netWeight, 40),
      ean: cleanStr(parsed.ean, 32),
      manufacturer: cleanStr(parsed.manufacturer, 200),
      storageEn: cleanStr(parsed.storageEn, 300),
      storageSv: cleanStr(parsed.storageSv, 300),
      quickGuide,
      tables,
      footnotes,
      caffeineNote: cleanStr(parsed.caffeineNote, 300),
      allergens: cleanStr(parsed.allergens, 200)
    }
  };
}

function flattenNutritionToSpecs(nutritionData) {
  if (!nutritionData || !Array.isArray(nutritionData.tables)) return [];
  const specs = [];
  nutritionData.tables.forEach(t => {
    (t.rows || []).forEach(r => {
      const label = r.nameSv ? `${r.name} / ${r.nameSv}` : r.name;
      const fullLabel = r.note ? `${label} (${r.note})` : (r.indent ? `– ${label}` : label);
      specs.push({ name: fullLabel, value: (r.values || []).join(' · ') });
    });
  });
  return specs;
}

function parseCategoryIdsList(rawVal, primaryCategoryId) {
  const set = new Set();
  const primaryNum = Number(primaryCategoryId);
  if (Number.isInteger(primaryNum) && primaryNum > 0) set.add(primaryNum);
  if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
    let arr = [];
    if (Array.isArray(rawVal)) {
      arr = rawVal;
    } else {
      try {
        const parsed = JSON.parse(rawVal);
        arr = Array.isArray(parsed) ? parsed : [parsed];
      } catch (_) {
        arr = String(rawVal).split(',');
      }
    }
    for (const item of arr) {
      const num = Number(item);
      if (Number.isInteger(num) && num > 0) set.add(num);
    }
  }
  return [...set];
}

// ============================================================
// SESSION, AUTH, LOCKOUT & AUDIT HELPERS
// ============================================================
let cachedSessionSecret = null;

async function getSessionSecret(env) {
  if (env.SESSION_SECRET && String(env.SESSION_SECRET).trim().length >= 16) {
    return String(env.SESSION_SECRET).trim();
  }
  if (cachedSessionSecret) return cachedSessionSecret;

  const existing = await dbGet(env.DB, 'SELECT value FROM site_settings WHERE key = ?', '_cf_session_secret');
  if (existing && existing.value && existing.value.length >= 32) {
    cachedSessionSecret = existing.value;
    return cachedSessionSecret;
  }
  const generated = randomHex(48);
  await dbRun(env.DB, 'INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)', '_cf_session_secret', generated);
  const reread = await dbGet(env.DB, 'SELECT value FROM site_settings WHERE key = ?', '_cf_session_secret');
  cachedSessionSecret = (reread && reread.value) || generated;
  return cachedSessionSecret;
}

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      map[k] = decodeURIComponent(v);
    } catch (_) {
      map[k] = v;
    }
  }
  return map;
}

function formatSessionCookie(signedValue, isHttps, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(signedValue)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function formatClearSessionCookie(isHttps) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0'
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

async function loadSession(request, env) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const rawCookie = cookies[SESSION_COOKIE_NAME];
  if (!rawCookie) {
    return { sid: null, data: {}, dirty: false, destroyed: false };
  }
  const secret = await getSessionSecret(env);
  const sid = await verifySignedSessionId(rawCookie, secret);
  if (!sid) {
    return { sid: null, data: {}, dirty: false, destroyed: false };
  }
  const row = await dbGet(env.DB, 'SELECT sess, expires_at FROM admin_sessions WHERE sid = ?', sid);
  if (!row) {
    return { sid: null, data: {}, dirty: false, destroyed: false };
  }
  if (Number(row.expires_at) <= Date.now()) {
    await dbRun(env.DB, 'DELETE FROM admin_sessions WHERE sid = ?', sid);
    return { sid: null, data: {}, dirty: false, destroyed: false };
  }
  try {
    return { sid, data: JSON.parse(row.sess) || {}, dirty: false, destroyed: false };
  } catch (_) {
    return { sid: null, data: {}, dirty: false, destroyed: false };
  }
}

async function commitSession(session, response, env, isHttps, { forceNewSid = false, touch = false } = {}) {
  if (session.destroyed) {
    if (session.sid) {
      await dbRun(env.DB, 'DELETE FROM admin_sessions WHERE sid = ?', session.sid);
    }
    response.headers.append('Set-Cookie', formatClearSessionCookie(isHttps));
    return response;
  }

  if (!session.dirty && !forceNewSid && !(touch && session.sid)) {
    return response;
  }

  const secret = await getSessionSecret(env);
  let sid = session.sid;
  if (forceNewSid || !sid) {
    if (sid) {
      await dbRun(env.DB, 'DELETE FROM admin_sessions WHERE sid = ?', sid);
    }
    sid = randomHex(24);
    session.sid = sid;
  }

  const expiresAt = Date.now() + SESSION_TTL_MS;
  await dbRun(
    env.DB,
    'INSERT OR REPLACE INTO admin_sessions (sid, sess, expires_at) VALUES (?, ?, ?)',
    sid,
    JSON.stringify(session.data),
    expiresAt
  );

  // Opportunistic lightweight pruning of expired sessions
  if (Math.random() < 0.05) {
    await dbRun(env.DB, 'DELETE FROM admin_sessions WHERE expires_at <= ?', Date.now()).catch(() => {});
  }

  const signed = await signSessionId(sid, secret);
  response.headers.append('Set-Cookie', formatSessionCookie(signed, isHttps));
  return response;
}

function getEnvAdminPath(env) {
  return normalizeAdminPath(env.ADMIN_PATH || '');
}

let cachedAdminPath = null;
let cachedAdminPathAt = 0;

function invalidateAdminPathCache() {
  cachedAdminPath = null;
  cachedAdminPathAt = 0;
}

async function getAdminBasePath(env) {
  const envPath = getEnvAdminPath(env);
  if (envPath) return envPath;
  if (cachedAdminPath && Date.now() - cachedAdminPathAt < 60000) {
    return cachedAdminPath;
  }
  try {
    const row = await dbGet(env.DB, 'SELECT value FROM site_settings WHERE key = ?', 'admin_path');
    const custom = row && normalizeAdminPath(row.value);
    if (custom) {
      cachedAdminPath = custom;
      cachedAdminPathAt = Date.now();
      return custom;
    }
  } catch (_) {}
  cachedAdminPath = DEFAULT_ADMIN_PATH;
  cachedAdminPathAt = Date.now();
  return DEFAULT_ADMIN_PATH;
}

// ============================================================
// CLOUDFLARE EDGE CACHE HELPERS (caches.default)
// ============================================================
function getEdgeCache() {
  return (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
}

function makeCacheKey(origin, pathAndSearch) {
  return new Request(new URL(pathAndSearch, origin).toString(), { method: 'GET' });
}

function hasAdminSessionCookie(request) {
  const cookie = request.headers.get('cookie') || '';
  return cookie.includes(`${SESSION_COOKIE_NAME}=`);
}

async function withEdgeCache(request, ctx, { cacheControl, cachePathOverride = null, bypass = false }, producer) {
  const cache = !bypass && request.method === 'GET' ? getEdgeCache() : null;
  const url = new URL(request.url);
  const cacheKey = cache ? makeCacheKey(url.origin, cachePathOverride || (url.pathname + url.search)) : null;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set('X-Edge-Cache', 'HIT');
      return hit;
    }
  }

  const res = await producer();
  if (cache && cacheKey && res.status === 200 && !res.headers.has('Set-Cookie') && !res.headers.has('X-No-Edge-Cache')) {
    const toStore = new Response(res.body, res);
    toStore.headers.set('Cache-Control', cacheControl);
    toStore.headers.set('X-Edge-Cache', 'MISS');
    const cloned = toStore.clone();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(cacheKey, cloned).catch(() => {}));
    } else {
      await cache.put(cacheKey, cloned).catch(() => {});
    }
    return toStore;
  }
  return res;
}

async function purgePublicEdgeCache(origin, extraPaths = []) {
  const cache = getEdgeCache();
  if (!cache || !origin) return;
  const targets = [
    '/api/settings',
    '/api/categories',
    '/api/products',
    '/api/products?hero=true',
    '/api/products?featured=true',
    '/sitemap.xml',
    ...extraPaths
  ];
  await Promise.all(targets.map(p => cache.delete(makeCacheKey(origin, p)).catch(() => {})));
}

async function logAdminEvent(env, request, session, eventType, { username = '', detail = '', status = 'ok' } = {}) {
  try {
    const ip = getClientIp(request);
    const actor = String(username || session?.data?.adminUsername || 'anonymous').slice(0, 80);
    await dbRun(
      env.DB,
      'INSERT INTO admin_audit_logs (event_type, username, ip, detail, status) VALUES (?, ?, ?, ?, ?)',
      String(eventType).slice(0, 60),
      actor,
      ip,
      String(detail || '').slice(0, 300),
      String(status).slice(0, 20)
    );
    await dbRun(
      env.DB,
      'DELETE FROM admin_audit_logs WHERE id NOT IN (SELECT id FROM admin_audit_logs ORDER BY id DESC LIMIT 500)'
    );
  } catch (_) {}
}

// D1-backed Sliding Window Rate Limiter
async function checkRateLimit(env, bucketKey, maxRequests, windowMs) {
  const now = Date.now();
  const row = await dbGet(env.DB, 'SELECT count, locked_until, updated_at FROM admin_lockouts WHERE key = ?', bucketKey);
  if (!row || now > Number(row.locked_until)) {
    const resetAt = now + windowMs;
    await dbRun(
      env.DB,
      'INSERT OR REPLACE INTO admin_lockouts (key, count, locked_until, updated_at) VALUES (?, ?, ?, ?)',
      bucketKey, 1, resetAt, now
    );
    return { allowed: true, retryAfter: 0 };
  }
  const nextCount = Number(row.count) + 1;
  await dbRun(
    env.DB,
    'UPDATE admin_lockouts SET count = ?, updated_at = ? WHERE key = ?',
    nextCount, now, bucketKey
  );
  if (nextCount > maxRequests) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((Number(row.locked_until) - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

async function resetRateLimit(env, bucketKey) {
  await dbRun(env.DB, 'DELETE FROM admin_lockouts WHERE key = ?', bucketKey).catch(() => {});
}

// Per-account progressive lockout (5 failed attempts -> 15 min cooldown)
async function checkAccountLockout(env, usernameKey) {
  const key = `acct:${String(usernameKey || '').toLowerCase()}`;
  const row = await dbGet(env.DB, 'SELECT locked_until FROM admin_lockouts WHERE key = ?', key);
  if (!row) return 0;
  const lockedUntil = Number(row.locked_until || 0);
  if (lockedUntil <= 0 || Date.now() >= lockedUntil) {
    if (lockedUntil > 0) await dbRun(env.DB, 'DELETE FROM admin_lockouts WHERE key = ?', key).catch(() => {});
    return 0;
  }
  return Math.max(1, Math.ceil((lockedUntil - Date.now()) / 60000));
}

async function recordFailedLogin(env, usernameKey) {
  const key = `acct:${String(usernameKey || '').toLowerCase()}`;
  const now = Date.now();
  const row = await dbGet(env.DB, 'SELECT count, locked_until, updated_at FROM admin_lockouts WHERE key = ?', key);
  let count = 0;
  let lockedUntil = 0;
  if (row && now - Number(row.updated_at || 0) <= 15 * 60 * 1000) {
    count = Number(row.count || 0);
    lockedUntil = Number(row.locked_until || 0);
  }
  count++;
  if (count >= 5) {
    lockedUntil = now + 15 * 60 * 1000;
  }
  await dbRun(
    env.DB,
    'INSERT OR REPLACE INTO admin_lockouts (key, count, locked_until, updated_at) VALUES (?, ?, ?, ?)',
    key, count, lockedUntil, now
  );
  return { count, lockedUntil };
}

async function clearFailedLogin(env, usernameKey) {
  const key = `acct:${String(usernameKey || '').toLowerCase()}`;
  await dbRun(env.DB, 'DELETE FROM admin_lockouts WHERE key = ?', key).catch(() => {});
}

function ensureSessionCsrf(session) {
  if (!session.data.csrfToken) {
    session.data.csrfToken = randomHex(32);
    session.dirty = true;
  }
  return session.data.csrfToken;
}

// ============================================================
// BODY & FILE PARSING (JSON + MULTIPART + URL-ENCODED)
// ============================================================
async function parseRequestBody(request, { fileField = null, multipleFiles = false } = {}) {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  const body = {};
  const files = [];

  if (contentType.includes('multipart/form-data')) {
    const fd = await request.formData();
    for (const [key, val] of fd.entries()) {
      if (val && typeof val === 'object' && typeof val.arrayBuffer === 'function') {
        if (fileField && key === fileField && val.size > 0) {
          files.push(val);
        }
      } else {
        if (Object.prototype.hasOwnProperty.call(body, key)) {
          if (Array.isArray(body[key])) body[key].push(String(val));
          else body[key] = [body[key], String(val)];
        } else {
          body[key] = String(val);
        }
      }
    }
    return { body, files: multipleFiles ? files.slice(0, 15) : files.slice(0, 1) };
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const text = await request.text();
    const params = new URLSearchParams(text);
    for (const [k, v] of params.entries()) body[k] = v;
    return { body, files };
  }

  // JSON or empty body
  const text = await request.text();
  if (!text || !text.trim()) return { body, files };
  try {
    const parsed = JSON.parse(text);
    return { body: (parsed && typeof parsed === 'object') ? parsed : {}, files };
  } catch (_) {
    return { body, files };
  }
}

// ============================================================
// IMAGE STORAGE: DUAL MODE (R2 PREFERRED -> D1 FALLBACK)
// Zero compression or re-encoding — stores exact uploaded bytes.
// ============================================================
function getFileExtension(filename) {
  const clean = String(filename || '');
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot).toLowerCase() : '';
}

async function processAndSaveImage(env, file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('Invalid or empty image file');
  }
  const origName = String(file.name || '');
  const mime = String(file.type || '');
  const allowedExt = /\.(jpe?g|png|gif|webp)$/i;
  const allowedMime = /^image\/(jpeg|png|gif|webp)$/i;
  if ((origName && !allowedExt.test(origName)) || (mime && !allowedMime.test(mime))) {
    throw new Error('Only JPG, PNG, GIF, and WebP image files are allowed');
  }

  const rawBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(rawBuf);
  if (!bytes.length) {
    throw new Error('Invalid or empty image file');
  }

  const detected = detectImageTypeFromBytes(bytes);
  if (!detected) {
    throw new Error('Invalid or corrupt image file (failed binary header verification)');
  }

  const ext = getFileExtension(origName);
  const safeExt = ORIGINAL_IMAGE_EXTS.has(ext) ? ext : detected.ext;
  const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`;

  if (env.UPLOADS) {
    if (bytes.byteLength > MAX_R2_UPLOAD_BYTES) {
      throw new Error('Image exceeds maximum 50 MB upload size');
    }
    await env.UPLOADS.put(filename, bytes, {
      httpMetadata: { contentType: detected.mime }
    });
    return '/uploads/' + filename;
  }

  // Zero-credit-card chunked D1 storage (supports up to 10 MB full-res images with zero compression)
  if (bytes.byteLength > MAX_D1_UPLOAD_BYTES) {
    throw new Error('Image exceeds 10 MB D1 storage limit. Resize slightly or enable Cloudflare R2 (10 GB free) in wrangler.jsonc.');
  }
  const chunkCount = Math.max(1, Math.ceil(bytes.byteLength / D1_CHUNK_RAW_BYTES));
  const stmts = [
    dbStmt(
      env.DB,
      'INSERT INTO uploaded_files (filename, content_type, size, chunk_count) VALUES (?, ?, ?, ?)',
      filename, detected.mime, bytes.byteLength, chunkCount
    )
  ];
  for (let idx = 0; idx < chunkCount; idx++) {
    const start = idx * D1_CHUNK_RAW_BYTES;
    const end = Math.min(start + D1_CHUNK_RAW_BYTES, bytes.byteLength);
    const chunkB64 = bytesToBase64(bytes.subarray(start, end));
    stmts.push(dbStmt(
      env.DB,
      'INSERT INTO uploaded_file_chunks (filename, chunk_index, data_b64) VALUES (?, ?, ?)',
      filename, idx, chunkB64
    ));
  }
  await env.DB.batch(stmts);
  return '/uploads/' + filename;
}

async function cloneUploadedImage(env, imagePath) {
  if (!imagePath || typeof imagePath !== 'string' || !imagePath.startsWith('/uploads/')) {
    return imagePath;
  }
  const srcName = imagePath.slice('/uploads/'.length);
  if (!/^[a-zA-Z0-9._-]+$/.test(srcName) || srcName.includes('..')) return imagePath;

  const ext = getFileExtension(srcName) || '.png';
  const freshName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;

  if (env.UPLOADS) {
    const obj = await env.UPLOADS.get(srcName);
    if (obj) {
      const bytes = new Uint8Array(await obj.arrayBuffer());
      await env.UPLOADS.put(freshName, bytes, {
        httpMetadata: obj.httpMetadata || { contentType: 'application/octet-stream' }
      });
      return '/uploads/' + freshName;
    }
  }

  const meta = await dbGet(env.DB, 'SELECT content_type, size, chunk_count FROM uploaded_files WHERE filename = ?', srcName);
  if (meta) {
    await env.DB.batch([
      dbStmt(
        env.DB,
        'INSERT INTO uploaded_files (filename, content_type, size, chunk_count) VALUES (?, ?, ?, ?)',
        freshName, meta.content_type, meta.size, meta.chunk_count
      ),
      dbStmt(
        env.DB,
        'INSERT INTO uploaded_file_chunks (filename, chunk_index, data_b64) SELECT ?, chunk_index, data_b64 FROM uploaded_file_chunks WHERE filename = ?',
        freshName, srcName
      )
    ]);
    return '/uploads/' + freshName;
  }

  return imagePath;
}

async function safeDeleteUpload(env, imagePath, origin = null) {
  if (!imagePath || typeof imagePath !== 'string' || !imagePath.startsWith('/uploads/')) return;
  const filename = imagePath.slice('/uploads/'.length);
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) return;

  const prodRef = (await dbGet(env.DB, 'SELECT COUNT(*) as cnt FROM product_images WHERE image_path = ?', imagePath))?.cnt || 0;
  const catRef = (await dbGet(env.DB, 'SELECT COUNT(*) as cnt FROM categories WHERE image = ?', imagePath))?.cnt || 0;
  if (prodRef === 0 && catRef === 0) {
    if (env.UPLOADS) {
      await env.UPLOADS.delete(filename).catch(() => {});
    }
    await env.DB.batch([
      dbStmt(env.DB, 'DELETE FROM uploaded_file_chunks WHERE filename = ?', filename),
      dbStmt(env.DB, 'DELETE FROM uploaded_files WHERE filename = ?', filename)
    ]).catch(() => {});
    const cache = getEdgeCache();
    if (cache && origin) {
      await cache.delete(makeCacheKey(origin, imagePath)).catch(() => {});
    }
  }
}

async function handleServeUpload(request, env, filename, isHttps, ctx) {
  if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
    return makeResponse('Not Found', { status: 404, isHttps });
  }
  const url = new URL(request.url);
  const ifNoneMatch = request.headers.get('if-none-match');
  const cacheControl = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400';

  // Serve directly from Cloudflare local Edge Cache POP (0 D1 round-trips!)
  const cache = getEdgeCache();
  const canonicalKey = cache ? makeCacheKey(url.origin, `/uploads/${encodeURIComponent(filename)}`) : null;
  if (cache && canonicalKey) {
    const cached = await cache.match(canonicalKey);
    if (cached) {
      const cachedEtag = cached.headers.get('ETag');
      if (ifNoneMatch && cachedEtag && ifNoneMatch === cachedEtag) {
        return makeResponse(null, { status: 304, headers: { ETag: cachedEtag, 'Cache-Control': cacheControl, 'X-Edge-Cache': 'HIT' }, isHttps });
      }
      const hitHeaders = new Headers(cached.headers);
      hitHeaders.set('X-Edge-Cache', 'HIT');
      return new Response(request.method === 'HEAD' ? null : cached.body, { status: 200, headers: hitHeaders });
    }
  }

  const storeInEdgeCache = (response) => {
    if (!cache || !canonicalKey || request.method !== 'GET' || response.status !== 200) return;
    const cloned = response.clone();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(canonicalKey, cloned).catch(() => {}));
    } else {
      cache.put(canonicalKey, cloned).catch(() => {});
    }
  };

  if (env.UPLOADS) {
    const obj = await env.UPLOADS.get(filename);
    if (obj) {
      const etag = obj.httpEtag || `"r2-${filename}"`;
      if (ifNoneMatch && ifNoneMatch === etag) {
        return makeResponse(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cacheControl }, isHttps });
      }
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('ETag', etag);
      headers.set('Cache-Control', cacheControl);
      headers.set('X-Edge-Cache', 'MISS');
      applySecurityHeaders(headers, isHttps);
      const res = new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
      storeInEdgeCache(res);
      return res;
    }
  }

  const meta = await dbGet(env.DB, 'SELECT content_type, size FROM uploaded_files WHERE filename = ?', filename);
  if (!meta) {
    return makeResponse('Not Found', { status: 404, isHttps });
  }
  const etag = `"d1-${filename}-${meta.size}"`;
  if (ifNoneMatch && ifNoneMatch === etag) {
    return makeResponse(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cacheControl }, isHttps });
  }
  if (request.method === 'HEAD') {
    return makeResponse(null, {
      status: 200,
      contentType: meta.content_type || 'application/octet-stream',
      headers: {
        ETag: etag,
        'Content-Length': String(meta.size),
        'Cache-Control': cacheControl,
        'X-Edge-Cache': 'MISS'
      },
      isHttps
    });
  }

  const chunks = await dbAll(
    env.DB,
    'SELECT data_b64 FROM uploaded_file_chunks WHERE filename = ? ORDER BY chunk_index ASC',
    filename
  );
  const out = new Uint8Array(Number(meta.size));
  let offset = 0;
  for (const ch of chunks) {
    const part = base64ToBytes(ch.data_b64);
    out.set(part, offset);
    offset += part.byteLength;
  }
  const finalBytes = offset === out.byteLength ? out : out.subarray(0, offset);
  const res = makeResponse(finalBytes, {
    status: 200,
    contentType: meta.content_type || 'application/octet-stream',
    headers: {
      ETag: etag,
      'Content-Length': String(finalBytes.byteLength),
      'Cache-Control': cacheControl,
      'X-Edge-Cache': 'MISS'
    },
    isHttps
  });
  storeInEdgeCache(res);
  return res;
}

// ============================================================
// AUTH + CSRF GUARD FOR ADMIN API ROUTES
// ============================================================
async function verifyAdminAuth(request, env, session, isHttps, parsedBody = null) {
  if (!session.data || !session.data.adminId) {
    return jsonResponse({ error: 'Unauthorized' }, { status: 401, isHttps });
  }
  ensureSessionCsrf(session);

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (origin && host) {
      try {
        if (new URL(origin).host !== host) {
          await logAdminEvent(env, request, session, 'csrf_origin_blocked', { detail: `Blocked origin ${origin}`, status: 'warn' });
          return jsonResponse({ error: 'Cross-origin request blocked' }, { status: 403, isHttps });
        }
      } catch (_) {
        return jsonResponse({ error: 'Invalid request origin' }, { status: 403, isHttps });
      }
    }
    const headerToken = request.headers.get('x-csrf-token') || (parsedBody && parsedBody._csrf) || '';
    if (!safeTimingEqual(String(headerToken), String(session.data.csrfToken || ''))) {
      const pathname = new URL(request.url).pathname;
      await logAdminEvent(env, request, session, 'csrf_token_invalid', { detail: `${request.method} ${pathname}`, status: 'warn' });
      return jsonResponse({ error: 'Security token expired. Please refresh and try again.' }, { status: 403, isHttps });
    }
  }
  return null;
}

// ============================================================
// STATIC ASSETS HELPER (NEVER LOOPS BACK INTO WORKER)
// ============================================================
async function fetchStaticHtml(request, env, assetPath, { status = 200, isHttps = false } = {}) {
  const assetUrl = new URL(assetPath, request.url);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
  const html = await res.text();
  return makeResponse(html, {
    status,
    contentType: 'text/html; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache' },
    isHttps
  });
}

// ============================================================
// SSR META INJECTION: /product(.html) & /category(.html)
// ============================================================
async function renderProductPageHtml(request, env, url, isHttps) {
  const rawParam = url.searchParams.get('id') || url.searchParams.get('slug');
  const aliasSlug = rawParam ? LEGACY_PRODUCT_ALIASES[String(rawParam).toLowerCase()] : null;
  if (aliasSlug) {
    const aliasedProd = await dbGet(env.DB, 'SELECT id FROM products WHERE slug = ?', aliasSlug);
    if (aliasedProd) {
      return redirectResponse(`/product.html?id=${aliasedProd.id}`, 301, { isHttps });
    }
  }

  if (!rawParam) {
    return fetchStaticHtml(request, env, '/product.html', { status: 200, isHttps });
  }

  try {
    const product = await dbGet(env.DB, `
      SELECT p.*, c.name as category_name,
        (SELECT pi.image_path FROM product_images pi
         WHERE pi.product_id = p.id
         ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image,
        (SELECT COUNT(*) FROM product_flavors pf WHERE pf.product_id = p.id) as flavor_count,
        (SELECT pf.flavor_name FROM product_flavors pf WHERE pf.product_id = p.id ORDER BY pf.rowid LIMIT 1) as first_flavor
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id = ? OR p.slug = ?
    `, rawParam, rawParam);

    if (!product) {
      return fetchStaticHtml(request, env, '/product.html', { status: 404, isHttps });
    }

    const baseUrl = getBaseUrl(request, env);
    const hasDistinctSingleFlavor = Number(product.flavor_count) === 1
      && product.first_flavor
      && !String(product.name).toLowerCase().includes(String(product.first_flavor).toLowerCase());
    const displayTitleName = hasDistinctSingleFlavor
      ? `${product.name} (${product.first_flavor})`
      : product.name;
    const title = `${displayTitleName} - Island Nutrition`;
    const desc = (product.short_description || product.description || 'Explore nutrition facts, ingredients, and available flavors at Island Nutrition.').slice(0, 200);
    const imageUrl = product.primary_image
      ? `${baseUrl}${product.primary_image}`
      : `${baseUrl}/assets/images/og-cover.jpg?v=2`;
    const canonicalUrl = `${baseUrl}/product.html?id=${product.id}`;

    const extraProps = [
      { '@type': 'PropertyValue', name: 'Origin', value: 'Made in Sweden (European Union)' },
      { '@type': 'PropertyValue', name: 'Quality Standard', value: 'EU GMP & HACCP Certified · Halal Suitable' }
    ];
    if (product.weight) extraProps.push({ '@type': 'PropertyValue', name: 'Net Weight', value: String(product.weight) });
    if (product.servings) extraProps.push({ '@type': 'PropertyValue', name: 'Servings', value: String(product.servings) });

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Product',
          name: displayTitleName,
          description: product.description || desc,
          image: imageUrl,
          category: product.category_name || 'Sports Nutrition',
          countryOfOrigin: { '@type': 'Country', name: 'Sweden' },
          manufacturer: {
            '@type': 'Organization',
            name: 'Island Nutrition',
            address: { '@type': 'PostalAddress', addressCountry: 'SE' }
          },
          brand: {
            '@type': 'Brand',
            name: 'Island Nutrition'
          },
          additionalProperty: extraProps,
          url: canonicalUrl
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
            { '@type': 'ListItem', position: 2, name: product.category_name || 'Products', item: product.category_id ? `${baseUrl}/category.html?id=${product.category_id}` : `${baseUrl}/products.html` },
            { '@type': 'ListItem', position: 3, name: displayTitleName, item: canonicalUrl }
          ]
        }
      ]
    };

    const metaBlock = [
      `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<link rel="alternate" hreflang="en" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<link rel="alternate" hreflang="x-default" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="keywords" content="${escapeHtmlAttr(`${displayTitleName}, ${product.category_name || 'Sports Nutrition'}, Island Nutrition, Swedish supplements, European sports nutrition, GMP certified, Halal suitable`)}">`,
      `<meta property="og:type" content="product">`,
      `<meta property="og:locale" content="en_US">`,
      `<meta property="og:site_name" content="Island Nutrition — Swedish Sports Nutrition">`,
      `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
      `<meta property="og:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta property="og:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<meta property="og:image:alt" content="${escapeHtmlAttr(`${displayTitleName} — Island Nutrition Sweden`)}">`,
      `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtmlAttr(title)}">`,
      `<meta name="twitter:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta name="twitter:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<meta name="twitter:image:alt" content="${escapeHtmlAttr(`${displayTitleName} — Island Nutrition Sweden`)}">`,
      `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    ].join('\n  ');

    const tplRes = await env.ASSETS.fetch(new Request(new URL('/product.html', request.url).toString()));
    let html = await tplRes.text();
    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(title)}</title>`)
      .replace(/<meta\s+name="description"\s+content="[^"]*">/i, `<meta name="description" content="${escapeHtmlAttr(desc)}">`)
      .replace('</head>', `  ${metaBlock}\n</head>`);

    return makeResponse(html, {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: { 'Cache-Control': 'no-cache' },
      isHttps
    });
  } catch (_) {
    const fallback = await fetchStaticHtml(request, env, '/product.html', { status: 200, isHttps });
    fallback.headers.set('X-No-Edge-Cache', '1');
    return fallback;
  }
}

async function renderCategoryPageHtml(request, env, url, isHttps) {
  const rawParam = url.searchParams.get('id') || url.searchParams.get('slug');
  const aliasSlug = rawParam ? LEGACY_CATEGORY_ALIASES[String(rawParam).toLowerCase()] : null;
  if (aliasSlug) {
    const aliasedCat = await dbGet(env.DB, 'SELECT id FROM categories WHERE slug = ?', aliasSlug);
    if (aliasedCat) {
      return redirectResponse(`/category.html?id=${aliasedCat.id}`, 301, { isHttps });
    }
  }

  if (!rawParam) {
    return fetchStaticHtml(request, env, '/category.html', { status: 200, isHttps });
  }

  try {
    const category = await dbGet(env.DB, `
      SELECT c.*,
        (SELECT pi.image_path FROM products p2
         LEFT JOIN product_images pi ON p2.id = pi.product_id
         WHERE p2.category_id = c.id
         ORDER BY p2.sort_order ASC, pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as preview_image
      FROM categories c
      WHERE c.id = ? OR c.slug = ?
    `, rawParam, rawParam);

    if (!category) {
      return fetchStaticHtml(request, env, '/category.html', { status: 404, isHttps });
    }

    const baseUrl = getBaseUrl(request, env);
    const title = `${category.name} Supplements - Island Nutrition`;
    const desc = (category.description || `Browse Island Nutrition ${category.name} supplements crafted in Sweden for peak performance.`).slice(0, 200);
    const imgPath = category.image || category.preview_image || '/assets/images/og-cover.jpg?v=2';
    const imageUrl = `${baseUrl}${imgPath}`;
    const canonicalUrl = `${baseUrl}/category.html?id=${category.id}`;

    const catJsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          name: title,
          description: desc,
          url: canonicalUrl,
          isPartOf: { '@type': 'WebSite', name: 'Island Nutrition', url: `${baseUrl}/` }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
            { '@type': 'ListItem', position: 2, name: 'Products', item: `${baseUrl}/products.html` },
            { '@type': 'ListItem', position: 3, name: category.name, item: canonicalUrl }
          ]
        }
      ]
    };

    const metaBlock = [
      `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<link rel="alternate" hreflang="en" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<link rel="alternate" hreflang="x-default" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="keywords" content="${escapeHtmlAttr(`${category.name} supplements, Swedish ${category.name}, Island Nutrition, European sports nutrition, GMP HACCP certified, Halal supplements`)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:locale" content="en_US">`,
      `<meta property="og:site_name" content="Island Nutrition — Swedish Sports Nutrition">`,
      `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
      `<meta property="og:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta property="og:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<meta property="og:image:alt" content="${escapeHtmlAttr(`${category.name} — Island Nutrition Swedish Supplements`)}">`,
      `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtmlAttr(title)}">`,
      `<meta name="twitter:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta name="twitter:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<script type="application/ld+json">${JSON.stringify(catJsonLd).replace(/</g, '\\u003c')}</script>`
    ].join('\n  ');

    const tplRes = await env.ASSETS.fetch(new Request(new URL('/category.html', request.url).toString()));
    let html = await tplRes.text();
    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(title)}</title>`)
      .replace(/<meta\s+name="description"\s+content="[^"]*">/i, `<meta name="description" content="${escapeHtmlAttr(desc)}">`)
      .replace('</head>', `  ${metaBlock}\n</head>`);

    return makeResponse(html, {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: { 'Cache-Control': 'no-cache' },
      isHttps
    });
  } catch (_) {
    const fallback = await fetchStaticHtml(request, env, '/category.html', { status: 200, isHttps });
    fallback.headers.set('X-No-Edge-Cache', '1');
    return fallback;
  }
}

// ============================================================
// PRODUCT CATEGORY HELPERS
// ============================================================
async function syncProductCategories(db, productId, primaryCategoryId, extraCategoryIds) {
  const catIds = parseCategoryIdsList(extraCategoryIds, primaryCategoryId);
  const stmts = [dbStmt(db, 'DELETE FROM product_categories WHERE product_id = ?', productId)];
  for (const cid of catIds) {
    stmts.push(dbStmt(db, 'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)', productId, cid));
  }
  await db.batch(stmts);
}

async function attachProductCategoriesSingle(db, product) {
  const rows = await dbAll(db, `
    SELECT c.id, c.name, c.slug
    FROM categories c
    WHERE c.id = ?
       OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = ? AND pc.category_id = c.id)
    ORDER BY (CASE WHEN c.id = ? THEN 0 ELSE 1 END), c.sort_order, c.id
  `, product.category_id, product.id, product.category_id);
  product.category_ids = rows.map(r => r.id);
  product.category_slugs = rows.map(r => r.slug);
  product.category_names = rows.map(r => r.name);
}

// ============================================================
// PUBLIC API HANDLERS (BATCHED FOR LOW D1 LATENCY)
// ============================================================
async function handleGetCategories(env, isHttps) {
  const [categories, allLinks, flavorCounts] = await Promise.all([
    dbAll(env.DB, `
      SELECT c.*,
        (SELECT pi.image_path FROM products p2
         LEFT JOIN product_images pi ON p2.id = pi.product_id
         WHERE p2.category_id = c.id
            OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p2.id AND pc.category_id = c.id)
         ORDER BY p2.sort_order ASC, pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as preview_image
      FROM categories c
      ORDER BY c.sort_order, c.name
    `),
    dbAll(env.DB, `
      SELECT id as product_id, category_id FROM products
      UNION
      SELECT product_id, category_id FROM product_categories
    `),
    dbAll(env.DB, 'SELECT product_id, COUNT(*) as cnt FROM product_flavors GROUP BY product_id')
  ]);

  const flvMap = new Map(flavorCounts.map(r => [Number(r.product_id), Number(r.cnt)]));
  const catProds = new Map();
  for (const row of allLinks) {
    const cid = Number(row.category_id);
    if (!catProds.has(cid)) catProds.set(cid, new Set());
    catProds.get(cid).add(Number(row.product_id));
  }

  for (const cat of categories) {
    const prodSet = catProds.get(Number(cat.id)) || new Set();
    let count = 0;
    for (const pid of prodSet) {
      const flvCount = flvMap.get(pid) || 0;
      count += flvCount > 1 ? flvCount : 1;
    }
    cat.base_product_count = prodSet.size;
    cat.product_count = prodSet.size > 0 ? count : 0;
  }

  return jsonResponse(categories, { isHttps });
}

async function handleGetCategoryByIdOrSlug(env, rawParam, isHttps) {
  const param = LEGACY_CATEGORY_ALIASES[String(rawParam).toLowerCase()] || rawParam;
  const category = await dbGet(env.DB, 'SELECT * FROM categories WHERE id = ? OR slug = ?', param, param);
  if (!category) return jsonResponse({ error: 'Category not found' }, { status: 404, isHttps });

  const products = await dbAll(env.DB, `
    SELECT p.*,
      (SELECT pi.image_path FROM product_images pi
       WHERE pi.product_id = p.id
       ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image,
      (SELECT GROUP_CONCAT(pf.flavor_name, ', ') FROM product_flavors pf
       WHERE pf.product_id = p.id) as flavor_list
    FROM products p
    WHERE p.category_id = ?
       OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id = ?)
    ORDER BY p.sort_order, p.name
  `, category.id, category.id);

  const [allImages, allFlavors] = await Promise.all([
    dbAll(env.DB, 'SELECT id, product_id, image_path, is_primary, sort_order, display_scale FROM product_images ORDER BY sort_order, id'),
    dbAll(env.DB, 'SELECT id, product_id, flavor_name, color_code FROM product_flavors ORDER BY rowid')
  ]);

  const imgMap = new Map();
  for (const img of allImages) {
    const pid = Number(img.product_id);
    if (!imgMap.has(pid)) imgMap.set(pid, []);
    imgMap.get(pid).push({ id: img.id, image_path: img.image_path, is_primary: img.is_primary, sort_order: img.sort_order, display_scale: img.display_scale });
  }
  const flvMap = new Map();
  for (const flv of allFlavors) {
    const pid = Number(flv.product_id);
    if (!flvMap.has(pid)) flvMap.set(pid, []);
    flvMap.get(pid).push({ id: flv.id, flavor_name: flv.flavor_name, color_code: flv.color_code });
  }

  const consolidatedProducts = products.map(product => {
    const images = imgMap.get(Number(product.id)) || [];
    const flavors = (flvMap.get(Number(product.id)) || []).map(f => ({ ...f }));
    flavors.forEach((f, idx) => {
      if (flavors.length === 1) {
        f.image_path = product.primary_image || (images[0] ? images[0].image_path : null);
      } else {
        f.image_path = images[idx] ? images[idx].image_path : product.primary_image;
      }
    });
    return {
      ...product,
      images,
      display_name: product.name,
      flavor_name: flavors[0] ? flavors[0].flavor_name : null,
      flavor_color: flavors[0] ? flavors[0].color_code : null,
      flavor_count: flavors.length,
      flavors
    };
  });

  return jsonResponse({ ...category, product_count: consolidatedProducts.length, products: consolidatedProducts }, { isHttps });
}

async function handleGetProducts(env, url, isHttps) {
  const category_id = url.searchParams.get('category_id');
  const featured = url.searchParams.get('featured');
  const hero = url.searchParams.get('hero');
  const search = url.searchParams.get('search');
  const limit = url.searchParams.get('limit');

  let query = `
    SELECT p.*, c.name as category_name, c.slug as category_slug,
      (SELECT pi.image_path FROM product_images pi
       WHERE pi.product_id = p.id
       ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image,
      (SELECT GROUP_CONCAT(pf.flavor_name, ', ') FROM product_flavors pf
       WHERE pf.product_id = p.id) as flavor_names,
      (SELECT COUNT(*) FROM product_flavors pf
       WHERE pf.product_id = p.id) as flavor_count
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE 1=1
  `;
  const params = [];

  if (category_id) {
    query += ' AND (p.category_id = ? OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id = ?))';
    params.push(category_id, category_id);
  }
  if (featured === 'true') {
    query += " AND (p.is_featured = 1 OR p.is_new = 1 OR UPPER(COALESCE(p.badge_text, '')) = 'NEW')";
  }
  if (hero === 'true') {
    query += ' AND p.is_hero = 1';
  }
  if (search) {
    const likeTerm = `%${search}%`;
    query += ` AND (p.name LIKE ? OR p.description LIKE ? OR p.short_description LIKE ? OR c.name LIKE ?
      OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c2 ON c2.id = pc.category_id WHERE pc.product_id = p.id AND c2.name LIKE ?)
      OR EXISTS (SELECT 1 FROM product_flavors pf WHERE pf.product_id = p.id AND pf.flavor_name LIKE ?))`;
    params.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
  }

  if (hero === 'true') {
    query += ' ORDER BY p.sort_order, p.name';
  } else if (featured === 'true') {
    query += " ORDER BY (CASE WHEN (p.is_new = 1 OR UPPER(COALESCE(p.badge_text, '')) = 'NEW') THEN 0 ELSE 1 END), p.sort_order, p.name";
  } else {
    query += ' ORDER BY p.sort_order, p.name';
  }
  if (limit) {
    query += ' LIMIT ?';
    params.push(Math.max(1, parseInt(limit, 10) || 20));
  }

  const [products, allImages, allFlavors, allCategories, allProdCats] = await Promise.all([
    dbAll(env.DB, query, ...params),
    dbAll(env.DB, 'SELECT id, product_id, image_path, is_primary, sort_order, display_scale FROM product_images ORDER BY sort_order, id'),
    dbAll(env.DB, 'SELECT id, product_id, flavor_name, color_code FROM product_flavors ORDER BY rowid'),
    dbAll(env.DB, 'SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order, id'),
    dbAll(env.DB, 'SELECT product_id, category_id FROM product_categories')
  ]);

  const imgMap = new Map();
  for (const img of allImages) {
    const pid = Number(img.product_id);
    if (!imgMap.has(pid)) imgMap.set(pid, []);
    imgMap.get(pid).push({ id: img.id, image_path: img.image_path, is_primary: img.is_primary, sort_order: img.sort_order, display_scale: img.display_scale });
  }
  const flvMap = new Map();
  for (const flv of allFlavors) {
    const pid = Number(flv.product_id);
    if (!flvMap.has(pid)) flvMap.set(pid, []);
    flvMap.get(pid).push({ id: flv.id, flavor_name: flv.flavor_name, color_code: flv.color_code });
  }
  const catById = new Map(allCategories.map(c => [Number(c.id), c]));
  const extraCatsByProd = new Map();
  for (const pc of allProdCats) {
    const pid = Number(pc.product_id);
    if (!extraCatsByProd.has(pid)) extraCatsByProd.set(pid, new Set());
    extraCatsByProd.get(pid).add(Number(pc.category_id));
  }

  for (const p of products) {
    const pid = Number(p.id);
    const primaryCid = Number(p.category_id);
    const cidSet = new Set(extraCatsByProd.get(pid) || []);
    if (primaryCid) cidSet.add(primaryCid);
    const catObjs = [...cidSet]
      .map(cid => catById.get(cid))
      .filter(Boolean)
      .sort((a, b) => {
        const aPrim = Number(a.id) === primaryCid ? 0 : 1;
        const bPrim = Number(b.id) === primaryCid ? 0 : 1;
        if (aPrim !== bPrim) return aPrim - bPrim;
        return (Number(a.sort_order) - Number(b.sort_order)) || (Number(a.id) - Number(b.id));
      });
    p.category_ids = catObjs.map(c => c.id);
    p.category_slugs = catObjs.map(c => c.slug);
    p.category_names = catObjs.map(c => c.name);

    p.images = imgMap.get(pid) || [];
    p.flavors = (flvMap.get(pid) || []).map(f => ({ ...f }));
    p.flavors.forEach((f, idx) => {
      if (p.flavors.length === 1) {
        f.image_path = p.primary_image || (p.images[0] ? p.images[0].image_path : null);
      } else {
        f.image_path = p.images[idx] ? p.images[idx].image_path : p.primary_image;
      }
    });

    let tableCount = 0;
    let rowCount = 0;
    let tableStyle = '';
    if (p.nutrition_facts && typeof p.nutrition_facts === 'string') {
      try {
        const parsed = JSON.parse(p.nutrition_facts);
        if (parsed && Array.isArray(parsed.tables)) {
          tableCount = parsed.tables.length;
          rowCount = parsed.tables.reduce((acc, t) => acc + (Array.isArray(t.rows) ? t.rows.length : 0), 0);
          tableStyle = parsed.tableStyle || (parsed.tables[0] && parsed.tables[0].style) || 'grid';
        }
      } catch (_) {}
    }
    p.nutrition_summary = { tables: tableCount, rows: rowCount, style: tableStyle };
  }

  return jsonResponse(products, { isHttps });
}

async function handleGetProductByIdOrSlug(env, rawParam, isHttps) {
  const param = LEGACY_PRODUCT_ALIASES[String(rawParam).toLowerCase()] || rawParam;
  const product = await dbGet(env.DB, `
    SELECT p.*, c.name as category_name, c.slug as category_slug
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.id = ? OR p.slug = ?
  `, param, param);

  if (!product) return jsonResponse({ error: 'Product not found' }, { status: 404, isHttps });

  await attachProductCategoriesSingle(env.DB, product);

  const [images, specs, flavors, related] = await Promise.all([
    dbAll(env.DB, 'SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, id', product.id),
    dbAll(env.DB, 'SELECT * FROM product_specs WHERE product_id = ? ORDER BY sort_order', product.id),
    dbAll(env.DB, 'SELECT * FROM product_flavors WHERE product_id = ? ORDER BY rowid', product.id),
    dbAll(env.DB, `
      SELECT p.*, c.name as category_name, c.slug as category_slug,
        (SELECT pi.image_path FROM product_images pi
         WHERE pi.product_id = p.id
         ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.category_id = ? AND p.id != ?
      ORDER BY p.sort_order, p.id LIMIT 4
    `, product.category_id, product.id)
  ]);

  product.images = images;
  product.specs = specs;
  product.flavors = flavors;

  if (product.nutrition_facts && typeof product.nutrition_facts === 'string') {
    try {
      product.nutrition_facts = JSON.parse(product.nutrition_facts);
    } catch (_) {
      product.nutrition_facts = null;
    }
  } else {
    product.nutrition_facts = null;
  }

  for (const rel of related) {
    const [relImgs, relFlvs] = await Promise.all([
      dbAll(env.DB, 'SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id', rel.id),
      dbAll(env.DB, 'SELECT id, flavor_name, color_code FROM product_flavors WHERE product_id = ? ORDER BY rowid', rel.id)
    ]);
    rel.images = relImgs;
    rel.flavors = relFlvs;
    rel.flavors.forEach((f, idx) => {
      if (rel.flavors.length === 1) {
        f.image_path = rel.primary_image || (rel.images[0] ? rel.images[0].image_path : null);
      } else {
        f.image_path = rel.images[idx] ? rel.images[idx].image_path : rel.primary_image;
      }
    });
  }
  product.related = related;

  return jsonResponse(product, { isHttps });
}

function cleanEmailHeaderValue(value, maxLen = 180) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Send an email alert for a newly submitted website/wholesale inquiry.
 * Never throws so database capture in D1 always succeeds cleanly.
 */
async function notifyInquiryRecipient(request, env, inquiry) {
  try {
    if ((!env.SEND_EMAIL || typeof env.SEND_EMAIL.send !== 'function') && !env.RESEND_API_KEY) {
      return;
    }

    const [settingRow, adminBase] = await Promise.all([
      dbGet(env.DB, "SELECT value FROM site_settings WHERE key = 'contact_email'").catch(() => null),
      getAdminBasePath(env).catch(() => DEFAULT_ADMIN_PATH)
    ]);

    const configuredTo = cleanEmailHeaderValue(settingRow?.value || '', 200);
    const toEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredTo) ? configuredTo : 'info@island-nutrition.co';
    const baseUrl = getBaseUrl(request, env);
    const senderDomain = new URL(baseUrl).hostname.replace(/^www\./i, '') || 'island-nutrition.co';
    const fromEmail = `noreply@${senderDomain}`;

    const safeName = cleanEmailHeaderValue(inquiry.name, 120) || 'Website Visitor';
    const safeEmail = cleanEmailHeaderValue(inquiry.email, 200);
    const safePhone = cleanEmailHeaderValue(inquiry.phone || '', 60);
    const safeCompany = cleanEmailHeaderValue(inquiry.company || '', 120);
    const idTag = inquiry.id ? ` [#${inquiry.id}]` : '';
    const subject = cleanEmailHeaderValue(
      `New Island Nutrition Inquiry from ${safeName}${safeCompany ? ` (${safeCompany})` : ''}${idTag}`,
      200
    );

    const adminUrl = `${baseUrl}${adminBase}/login`;
    const receivedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    const textLines = [
      'New contact / wholesale inquiry submitted on Island Nutrition:',
      '',
      `Name: ${safeName}`,
      `Email: ${safeEmail}`,
      safePhone ? `Phone: ${safePhone}` : null,
      safeCompany ? `Company: ${safeCompany}` : null,
      `Received: ${receivedAt}`,
      '',
      'Message:',
      String(inquiry.message || '').trim(),
      '',
      `View in Admin Portal: ${adminUrl}`
    ].filter(line => line !== null);

    const htmlMessage = escapeHtmlAttr(String(inquiry.message || '').trim()).replace(/\r?\n/g, '<br>');
    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;color:#0f172a;font-family:Inter,Segoe UI,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0284c7;">Island Nutrition &middot; Website Inquiry</p>
      <h2 style="margin:0 0 18px;font-size:20px;color:#0f172a;">New message from ${escapeHtmlAttr(safeName)}</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:18px;">
        <tr><td style="padding:6px 10px 6px 0;color:#64748b;width:95px;"><strong>Name</strong></td><td style="padding:6px 0;color:#0f172a;">${escapeHtmlAttr(safeName)}</td></tr>
        <tr><td style="padding:6px 10px 6px 0;color:#64748b;"><strong>Email</strong></td><td style="padding:6px 0;"><a href="mailto:${escapeHtmlAttr(safeEmail)}" style="color:#0284c7;">${escapeHtmlAttr(safeEmail)}</a></td></tr>
        ${safePhone ? `<tr><td style="padding:6px 10px 6px 0;color:#64748b;"><strong>Phone</strong></td><td style="padding:6px 0;color:#0f172a;">${escapeHtmlAttr(safePhone)}</td></tr>` : ''}
        ${safeCompany ? `<tr><td style="padding:6px 10px 6px 0;color:#64748b;"><strong>Company</strong></td><td style="padding:6px 0;color:#0f172a;">${escapeHtmlAttr(safeCompany)}</td></tr>` : ''}
        <tr><td style="padding:6px 10px 6px 0;color:#64748b;"><strong>Received</strong></td><td style="padding:6px 0;color:#475569;">${escapeHtmlAttr(receivedAt)}</td></tr>
      </table>
      <div style="background:#f8fafc;border-left:3px solid #0284c7;padding:14px 16px;border-radius:6px;font-size:14px;line-height:1.55;color:#1e293b;">
        ${htmlMessage}
      </div>
      <p style="margin:20px 0 0;font-size:13px;color:#64748b;">
        Reply directly to this email to answer ${escapeHtmlAttr(safeName)}, or manage inquiries in your
        <a href="${escapeHtmlAttr(adminUrl)}" style="color:#0284c7;font-weight:600;">Admin Portal</a>.
      </p>
    </div>
  </div>
</body>
</html>`;

    if (env.SEND_EMAIL && typeof env.SEND_EMAIL.send === 'function') {
      try {
        await env.SEND_EMAIL.send({
          from: { email: fromEmail, name: 'Island Nutrition Website' },
          to: { email: toEmail, name: 'Island Nutrition' },
          replyTo: safeEmail ? { email: safeEmail, name: safeName } : undefined,
          subject,
          text: textLines.join('\n'),
          html
        });
        return;
      } catch (cfErr) {
        console.error('Cloudflare SEND_EMAIL failed:', cfErr?.message || cfErr);
      }
    }

    if (env.RESEND_API_KEY) {
      const resendFrom = cleanEmailHeaderValue(env.RESEND_FROM_EMAIL || '') || `Island Nutrition Website <${fromEmail}>`;
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${env.RESEND_API_KEY}`
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [toEmail],
          reply_to: safeEmail || undefined,
          subject,
          text: textLines.join('\n'),
          html
        })
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.error('Resend notification failed:', res.status, errBody.slice(0, 300));
      }
    }
  } catch (err) {
    console.error('Inquiry email notification error:', err?.message || err);
  }
}

// ============================================================
// MAIN WORKER FETCH HANDLER
// ============================================================
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();
    const isHttps = url.protocol === 'https:';
    const isAdminViewer = hasAdminSessionCookie(request);

    try {
      // 1. Stealth 404 on legacy/guessable admin probes
      if (STEALTH_ADMIN_PROBE_RE.test(pathname)) {
        return makeResponse('Not Found', { status: 404, isHttps });
      }

      // 2. Uploaded product/category photos (Edge-cached -> R2 or D1 fallback)
      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/uploads/')) {
        const filename = decodeURIComponent(pathname.slice('/uploads/'.length));
        return await handleServeUpload(request, env, filename, isHttps, ctx);
      }

      // 3. SEO & Health routes
      if (method === 'GET' && pathname === '/robots.txt') {
        const baseUrl = getBaseUrl(request, env);
        return makeResponse(
          `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${baseUrl}/sitemap.xml\n`,
          { status: 200, contentType: 'text/plain; charset=utf-8', headers: { 'Cache-Control': 'public, max-age=3600' }, isHttps }
        );
      }

      if (method === 'GET' && pathname === '/sitemap.xml') {
        return await withEdgeCache(request, ctx, { cacheControl: 'public, max-age=300, s-maxage=600', bypass: isAdminViewer }, async () => {
          const baseUrl = getBaseUrl(request, env);
          const staticPages = [
            { loc: `${baseUrl}/`, priority: '1.0', changefreq: 'weekly' },
            { loc: `${baseUrl}/products.html`, priority: '0.9', changefreq: 'weekly' },
            { loc: `${baseUrl}/about.html`, priority: '0.7', changefreq: 'monthly' },
            { loc: `${baseUrl}/contact.html`, priority: '0.7', changefreq: 'monthly' }
          ];
          const [categories, products] = await Promise.all([
            dbAll(env.DB, 'SELECT id FROM categories ORDER BY sort_order, id'),
            dbAll(env.DB, 'SELECT id, created_at FROM products ORDER BY sort_order, id')
          ]);
          const urls = [
            ...staticPages.map(u => `  <url>\n    <loc>${escapeHtmlAttr(u.loc)}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`),
            ...categories.map(c => `  <url>\n    <loc>${escapeHtmlAttr(`${baseUrl}/category.html?id=${c.id}`)}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`),
            ...products.map(p => {
              const lastmod = p.created_at ? String(p.created_at).slice(0, 10) : '';
              return `  <url>\n    <loc>${escapeHtmlAttr(`${baseUrl}/product.html?id=${p.id}`)}</loc>${lastmod ? `\n    <lastmod>${escapeHtmlAttr(lastmod)}</lastmod>` : ''}\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
            })
          ];
          const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
          return makeResponse(xml, {
            status: 200,
            contentType: 'application/xml; charset=utf-8',
            headers: { 'Cache-Control': 'public, max-age=300' },
            isHttps
          });
        });
      }

      if (method === 'GET' && pathname === '/health') {
        let dbState = 'error';
        try {
          await dbGet(env.DB, 'SELECT 1 as ok');
          dbState = 'ready';
        } catch (_) {}
        return jsonResponse({
          status: dbState === 'ready' ? 'ok' : 'degraded',
          uptime: Math.max(0, Math.round((Date.now() - WORKER_START_MS) / 1000)),
          db: dbState,
          runtime: 'cloudflare-workers'
        }, { status: dbState === 'ready' ? 200 : 503, isHttps });
      }

      // 4. SSR Dynamic Product & Category Pages (Edge-cached for public visitors)
      if (method === 'GET' && (pathname === '/product' || pathname === '/product.html')) {
        return await withEdgeCache(request, ctx, { cacheControl: 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400', bypass: isAdminViewer }, () =>
          renderProductPageHtml(request, env, url, isHttps)
        );
      }
      if (method === 'GET' && (pathname === '/category' || pathname === '/category.html')) {
        return await withEdgeCache(request, ctx, { cacheControl: 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400', bypass: isAdminViewer }, () =>
          renderCategoryPageHtml(request, env, url, isHttps)
        );
      }

      // 4b. Fast path for core static HTML pages (NEVER triggers admin_path D1 query!)
      if (method === 'GET' || method === 'HEAD') {
        if (pathname === '/') {
          return await withEdgeCache(request, ctx, { cacheControl: 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400', cachePathOverride: '/__html_v3/', bypass: method === 'HEAD' }, async () => {
            const res = await fetchStaticHtml(request, env, '/index.html', { status: 200, isHttps });
            res.headers.set('Link', '</css/style.css?v=24.0>; rel=preload; as=style, </js/app.js?v=24.0>; rel=preload; as=script');
            return res;
          });
        }
        if (pathname === '/products' || pathname === '/about' || pathname === '/contact') {
          return await withEdgeCache(request, ctx, { cacheControl: 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400', cachePathOverride: `/__html_v3${pathname}`, bypass: method === 'HEAD' }, () =>
            fetchStaticHtml(request, env, `${pathname}.html`, { status: 200, isHttps })
          );
        }
      }

      // 5. API ROUTES (checked BEFORE admin portal path so API traffic never queries admin_path!)
      if (pathname.startsWith('/api/')) {
        const publicApiCache = { cacheControl: 'public, max-age=60, s-maxage=1800, stale-while-revalidate=86400', bypass: isAdminViewer };

        // ---- PUBLIC API ----
        if (method === 'GET' && pathname === '/api/categories') {
          return await withEdgeCache(request, ctx, publicApiCache, () => handleGetCategories(env, isHttps));
        }
        const catSlugMatch = method === 'GET' && pathname.match(/^\/api\/categories\/([^/]+)$/);
        if (catSlugMatch) {
          return await withEdgeCache(request, ctx, publicApiCache, () => handleGetCategoryByIdOrSlug(env, decodeURIComponent(catSlugMatch[1]), isHttps));
        }

        if (method === 'GET' && pathname === '/api/products') {
          return await withEdgeCache(request, ctx, publicApiCache, () => handleGetProducts(env, url, isHttps));
        }
        const prodSlugMatch = method === 'GET' && pathname.match(/^\/api\/products\/([^/]+)$/);
        if (prodSlugMatch) {
          return await withEdgeCache(request, ctx, publicApiCache, () => handleGetProductByIdOrSlug(env, decodeURIComponent(prodSlugMatch[1]), isHttps));
        }

        if (method === 'GET' && pathname === '/api/settings') {
          return await withEdgeCache(request, ctx, publicApiCache, async () => {
            const rows = await dbAll(env.DB, 'SELECT key, value FROM site_settings');
            const settings = {};
            for (const row of rows) {
              if (PUBLIC_SETTING_KEYS.has(row.key)) {
                settings[row.key] = row.value;
              }
            }
            return jsonResponse(settings, { isHttps });
          });
        }

        if (method === 'POST' && pathname === '/api/inquiries') {
          const ip = getClientIp(request);
          const rl = await checkRateLimit(env, `ip_inquiry:${ip}`, 12, 15 * 60 * 1000);
          if (!rl.allowed) {
            return jsonResponse(
              { error: 'Too many inquiries submitted recently. Please wait a few minutes and try again.' },
              { status: 429, headers: { 'Retry-After': String(rl.retryAfter) }, isHttps }
            );
          }
          const { body } = await parseRequestBody(request);
          const { name, phone, email, company, message, website } = body || {};
          if (website && String(website).trim().length > 0) {
            return jsonResponse({ success: true }, { isHttps });
          }
          if (!name || !email || !message) {
            return jsonResponse({ error: 'Name, email, and message are required' }, { status: 400, isHttps });
          }
          const cleanName = String(name).trim().slice(0, 150);
          const cleanEmail = String(email).trim().slice(0, 200);
          const cleanPhone = phone ? String(phone).trim().slice(0, 60) : null;
          const cleanCompany = company ? String(company).trim().slice(0, 150) : null;
          const cleanMessage = String(message).trim().slice(0, 5000);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return jsonResponse({ error: 'Please provide a valid email address' }, { status: 400, isHttps });
          }
          const res = await dbRun(
            env.DB,
            'INSERT INTO inquiries (name, phone, email, company, message) VALUES (?, ?, ?, ?, ?)',
            cleanName, cleanPhone, cleanEmail, cleanCompany, cleanMessage
          );
          const inquiryRecord = {
            id: res.lastInsertRowid,
            name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            company: cleanCompany,
            message: cleanMessage
          };
          if (ctx && typeof ctx.waitUntil === 'function') {
            ctx.waitUntil(notifyInquiryRecipient(request, env, inquiryRecord));
          } else {
            await notifyInquiryRecipient(request, env, inquiryRecord);
          }
          return jsonResponse({ success: true, id: res.lastInsertRowid }, { isHttps });
        }

        // ---- ADMIN AUTH & SESSION ROUTES ----
        if (pathname.startsWith('/api/admin/')) {
          const session = await loadSession(request, env);
          const ip = getClientIp(request);

          // POST /api/admin/login
          if (method === 'POST' && pathname === '/api/admin/login') {
            const rl = await checkRateLimit(env, `ip_login:${ip}`, 10, 15 * 60 * 1000);
            if (!rl.allowed) {
              return jsonResponse(
                { error: 'Too many login attempts from this network. Please wait 15 minutes before trying again.' },
                { status: 429, headers: { 'Retry-After': String(rl.retryAfter) }, isHttps }
              );
            }
            const { body } = await parseRequestBody(request);
            const cleanUser = String(body.username || '').trim();
            const cleanPass = String(body.password || '');
            if (!cleanUser || !cleanPass) {
              return jsonResponse({ error: 'Username and password are required' }, { status: 400, isHttps });
            }

            const lockedMins = await checkAccountLockout(env, cleanUser);
            if (lockedMins > 0) {
              await logAdminEvent(env, request, session, 'login_locked', { username: cleanUser, detail: `Account locked (${lockedMins}m left)`, status: 'warn' });
              return jsonResponse(
                { error: `Too many failed attempts. Please wait ${lockedMins} minute${lockedMins === 1 ? '' : 's'} and try again.` },
                { status: 429, isHttps }
              );
            }

            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE username = ?', cleanUser);
            const hashToCheck = user ? user.password : DUMMY_PBKDF2_HASH;
            const passValid = await verifyPassword(cleanPass, hashToCheck);

            if (!user || !passValid) {
              const attempt = await recordFailedLogin(env, cleanUser);
              await logAdminEvent(env, request, session, 'login_failed', {
                username: cleanUser,
                detail: `Failed attempt #${attempt.count}`,
                status: attempt.count >= 5 ? 'danger' : 'warn'
              });
              return jsonResponse({ error: 'Invalid username or password' }, { status: 401, isHttps });
            }

            // Optional 2FA challenge
            if (user.totp_enabled && user.totp_secret) {
              session.data = {
                pending2fa: {
                  userId: user.id,
                  username: user.username,
                  expiresAt: Date.now() + 5 * 60 * 1000
                }
              };
              session.dirty = true;
              const res = jsonResponse({ requires2fa: true, username: user.username }, { isHttps });
              return await commitSession(session, res, env, isHttps, { forceNewSid: true });
            }

            await clearFailedLogin(env, cleanUser);
            await resetRateLimit(env, `ip_login:${ip}`);
            const adminBase = await getAdminBasePath(env);
            const csrfToken = randomHex(32);
            session.data = {
              adminId: user.id,
              adminUsername: user.username,
              csrfToken
            };
            session.dirty = true;
            await logAdminEvent(env, request, session, 'login_success', { username: user.username, detail: 'Signed into admin portal', status: 'ok' });
            const res = jsonResponse({ success: true, username: user.username, csrfToken, adminBase }, { isHttps });
            return await commitSession(session, res, env, isHttps, { forceNewSid: true });
          }

          // POST /api/admin/login/verify-2fa
          if (method === 'POST' && pathname === '/api/admin/login/verify-2fa') {
            const rl = await checkRateLimit(env, `ip_login:${ip}`, 10, 15 * 60 * 1000);
            if (!rl.allowed) {
              return jsonResponse(
                { error: 'Too many login attempts from this network. Please wait 15 minutes before trying again.' },
                { status: 429, headers: { 'Retry-After': String(rl.retryAfter) }, isHttps }
              );
            }
            const pending = session.data && session.data.pending2fa;
            if (!pending || !pending.userId || Date.now() > Number(pending.expiresAt)) {
              if (session.data) delete session.data.pending2fa;
              session.dirty = true;
              const res = jsonResponse({ error: '2FA verification expired. Please sign in again.' }, { status: 401, isHttps });
              return await commitSession(session, res, env, isHttps);
            }

            const { body } = await parseRequestBody(request);
            const code = String(body.code || '').trim();
            if (!code) {
              return jsonResponse({ error: 'Enter your 6-digit authenticator code or backup code' }, { status: 400, isHttps });
            }

            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE id = ?', pending.userId);
            if (!user || !user.totp_enabled || !user.totp_secret) {
              delete session.data.pending2fa;
              session.dirty = true;
              const res = jsonResponse({ error: '2FA challenge is no longer valid' }, { status: 401, isHttps });
              return await commitSession(session, res, env, isHttps);
            }

            let verified = await verifyTotpCode(user.totp_secret, code, 1);
            let usedBackup = false;

            if (!verified && user.totp_backup_codes) {
              try {
                const hashes = JSON.parse(user.totp_backup_codes);
                if (Array.isArray(hashes)) {
                  let matchIdx = -1;
                  for (let i = 0; i < hashes.length; i++) {
                    if (await verifyRecoveryCode(code, hashes[i])) {
                      matchIdx = i;
                      break;
                    }
                  }
                  if (matchIdx !== -1) {
                    hashes.splice(matchIdx, 1);
                    await dbRun(env.DB, 'UPDATE admin_users SET totp_backup_codes = ? WHERE id = ?', JSON.stringify(hashes), user.id);
                    verified = true;
                    usedBackup = true;
                  }
                }
              } catch (_) {}
            }

            if (!verified) {
              await recordFailedLogin(env, user.username);
              await logAdminEvent(env, request, session, 'login_2fa_failed', { username: user.username, detail: 'Invalid 2FA code', status: 'warn' });
              return jsonResponse({ error: 'Invalid 2FA code. Check your authenticator app and try again.' }, { status: 401, isHttps });
            }

            await clearFailedLogin(env, user.username);
            await resetRateLimit(env, `ip_login:${ip}`);
            const adminBase = await getAdminBasePath(env);
            const csrfToken = randomHex(32);
            session.data = {
              adminId: user.id,
              adminUsername: user.username,
              csrfToken
            };
            session.dirty = true;
            await logAdminEvent(env, request, session, usedBackup ? 'login_2fa_backup' : 'login_2fa_success', {
              username: user.username,
              detail: 'Signed into admin portal',
              status: 'ok'
            });
            const res = jsonResponse({ success: true, username: user.username, csrfToken, adminBase }, { isHttps });
            return await commitSession(session, res, env, isHttps, { forceNewSid: true });
          }

          // POST /api/admin/logout
          if (method === 'POST' && pathname === '/api/admin/logout') {
            const { body } = await parseRequestBody(request);
            if (session.data && session.data.adminId) {
              const headerToken = request.headers.get('x-csrf-token') || (body && body._csrf) || '';
              if (session.data.csrfToken && !safeTimingEqual(String(headerToken), String(session.data.csrfToken))) {
                return jsonResponse({ error: 'Invalid security token' }, { status: 403, isHttps });
              }
              await logAdminEvent(env, request, session, 'logout', { detail: 'Signed out', status: 'ok' });
            }
            session.destroyed = true;
            const adminBase = await getAdminBasePath(env);
            const res = jsonResponse({ success: true, adminBase }, { isHttps });
            return await commitSession(session, res, env, isHttps);
          }

          // GET /api/admin/check
          if (method === 'GET' && pathname === '/api/admin/check') {
            if (!session.data || !session.data.adminId) {
              return jsonResponse({ authenticated: false, username: null }, { isHttps });
            }
            const user = await dbGet(env.DB, 'SELECT username, totp_enabled FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user) {
              return jsonResponse({ authenticated: false, username: null }, { isHttps });
            }
            const csrfToken = ensureSessionCsrf(session);
            const adminBase = await getAdminBasePath(env);
            const res = jsonResponse({
              authenticated: true,
              username: user.username,
              totpEnabled: Boolean(user.totp_enabled),
              csrfToken,
              adminBase,
              adminPathLocked: Boolean(getEnvAdminPath(env))
            }, { isHttps });
            return await commitSession(session, res, env, isHttps, { touch: true });
          }

          // ---- PROTECTED ADMIN ROUTES BELOW ----
          // Parse body (supports multipart for category & product creates/updates)
          const isCatUpload = (method === 'POST' && pathname === '/api/admin/categories')
            || (method === 'PUT' && /^\/api\/admin\/categories\/[^/]+$/.test(pathname));
          const isProdUpload = (method === 'POST' && pathname === '/api/admin/products')
            || (method === 'PUT' && /^\/api\/admin\/products\/[^/]+$/.test(pathname));

          let parsedBody = {};
          let uploadedFiles = [];
          if (['POST', 'PUT', 'PATCH'].includes(method)) {
            const parsed = await parseRequestBody(request, {
              fileField: isCatUpload ? 'image' : (isProdUpload ? 'images' : null),
              multipleFiles: isProdUpload
            });
            parsedBody = parsed.body;
            uploadedFiles = parsed.files;
          }

          const authFail = await verifyAdminAuth(request, env, session, isHttps, parsedBody);
          if (authFail) return authFail;

          // Helper to finish any authenticated admin response while refreshing rolling session
          // Automatically purges public Cloudflare Edge Cache on any successful admin mutation
          const ok = async (payload, status = 200, extraPurgePaths = []) => {
            if (method !== 'GET' && status < 400) {
              await purgePublicEdgeCache(url.origin, extraPurgePaths);
            }
            const res = jsonResponse(payload, { status, isHttps });
            return await commitSession(session, res, env, isHttps, { touch: true });
          };

          // GET /api/admin/security
          if (method === 'GET' && pathname === '/api/admin/security') {
            const user = await dbGet(env.DB, 'SELECT id, username, totp_enabled, totp_backup_codes FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user) return ok({ error: 'Admin account not found' }, 404);
            let backupCodesRemaining = 0;
            if (user.totp_backup_codes) {
              try {
                const arr = JSON.parse(user.totp_backup_codes);
                if (Array.isArray(arr)) backupCodesRemaining = arr.length;
              } catch (_) {}
            }
            const auditLogs = await dbAll(env.DB, `
              SELECT id, event_type, username, ip, detail, status, created_at
              FROM admin_audit_logs
              ORDER BY id DESC LIMIT 25
            `);
            return ok({
              username: user.username,
              totpEnabled: Boolean(user.totp_enabled),
              backupCodesRemaining,
              adminBase: await getAdminBasePath(env),
              adminPathLocked: Boolean(getEnvAdminPath(env)),
              isDefaultUsername: user.username.toLowerCase() === 'admin',
              auditLogs
            });
          }

          // PUT /api/admin/account
          if (method === 'PUT' && pathname === '/api/admin/account') {
            const { newUsername, currentPassword } = parsedBody;
            const cleanNew = String(newUsername || '').trim();
            if (!cleanNew || !currentPassword) {
              return ok({ error: 'New username and current password are required' }, 400);
            }
            if (!/^[A-Za-z0-9._-]{3,40}$/.test(cleanNew)) {
              return ok({ error: 'Username must be 3–40 characters (letters, numbers, dot, hyphen, underscore)' }, 400);
            }
            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user || !(await verifyPassword(String(currentPassword), user.password))) {
              return ok({ error: 'Current password is incorrect' }, 400);
            }
            const conflict = await dbGet(env.DB, 'SELECT id FROM admin_users WHERE LOWER(username) = LOWER(?) AND id != ?', cleanNew, user.id);
            if (conflict) {
              return ok({ error: 'That username is already taken' }, 400);
            }
            const prevUsername = user.username;
            await dbRun(env.DB, 'UPDATE admin_users SET username = ? WHERE id = ?', cleanNew, user.id);
            session.data.adminUsername = cleanNew;
            session.dirty = true;
            await logAdminEvent(env, request, session, 'username_changed', { username: cleanNew, detail: `Changed from "${prevUsername}" to "${cleanNew}"`, status: 'ok' });
            return ok({ success: true, username: cleanNew });
          }

          // PUT /api/admin/security/portal-path
          if (method === 'PUT' && pathname === '/api/admin/security/portal-path') {
            if (getEnvAdminPath(env)) {
              return ok({ error: 'Portal URL is locked by server environment variable (ADMIN_PATH).' }, 400);
            }
            const { adminPath, currentPassword } = parsedBody;
            if (!adminPath || !currentPassword) {
              return ok({ error: 'New portal path and current password are required' }, 400);
            }
            const normalized = normalizeAdminPath(adminPath);
            if (!normalized) {
              return ok({ error: 'Path must be 4–48 characters (letters, numbers, hyphens) and cannot use reserved words like "admin" or "login".' }, 400);
            }
            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user || !(await verifyPassword(String(currentPassword), user.password))) {
              return ok({ error: 'Current password is incorrect' }, 400);
            }
            const prevPath = await getAdminBasePath(env);
            await dbRun(env.DB, 'INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)', 'admin_path', normalized);
            invalidateAdminPathCache();
            await logAdminEvent(env, request, session, 'portal_path_changed', { detail: `${prevPath} -> ${normalized}`, status: 'ok' });
            return ok({ success: true, adminBase: normalized });
          }

          // POST /api/admin/2fa/setup
          if (method === 'POST' && pathname === '/api/admin/2fa/setup') {
            const user = await dbGet(env.DB, 'SELECT username FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user) return ok({ error: 'Admin account not found' }, 404);
            const secret = generateTotpSecret();
            session.data.pendingTotpSecret = secret;
            session.dirty = true;
            const otpauthUri = buildOtpAuthUri({
              issuer: 'Island Nutrition',
              accountName: user.username,
              secret
            });
            const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);
            return ok({
              secret,
              formattedSecret: formatSecretForDisplay(secret),
              qrDataUrl
            });
          }

          // POST /api/admin/2fa/enable
          if (method === 'POST' && pathname === '/api/admin/2fa/enable') {
            const { code } = parsedBody;
            const secret = session.data.pendingTotpSecret;
            if (!secret) {
              return ok({ error: 'Please click "Set Up 2FA" first to generate a QR code' }, 400);
            }
            if (!(await verifyTotpCode(secret, code, 1))) {
              return ok({ error: 'Invalid 6-digit code. Make sure your authenticator app time is synced and try again.' }, 400);
            }
            const backupCodes = generateRecoveryCodes(6);
            const hashedCodes = await Promise.all(backupCodes.map(c => hashRecoveryCode(c)));
            await dbRun(
              env.DB,
              'UPDATE admin_users SET totp_enabled = 1, totp_secret = ?, totp_backup_codes = ? WHERE id = ?',
              secret, JSON.stringify(hashedCodes), session.data.adminId
            );
            delete session.data.pendingTotpSecret;
            session.dirty = true;
            await logAdminEvent(env, request, session, '2fa_enabled', { detail: 'Enabled optional TOTP 2FA with 6 backup codes', status: 'ok' });
            return ok({ success: true, backupCodes });
          }

          // POST /api/admin/2fa/disable
          if (method === 'POST' && pathname === '/api/admin/2fa/disable') {
            const { currentPassword } = parsedBody;
            if (!currentPassword) {
              return ok({ error: 'Current password is required to disable 2FA' }, 400);
            }
            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user || !(await verifyPassword(String(currentPassword), user.password))) {
              return ok({ error: 'Current password is incorrect' }, 400);
            }
            await dbRun(env.DB, 'UPDATE admin_users SET totp_enabled = 0, totp_secret = NULL, totp_backup_codes = NULL WHERE id = ?', user.id);
            await logAdminEvent(env, request, session, '2fa_disabled', { detail: 'Disabled optional TOTP 2FA', status: 'warn' });
            return ok({ success: true });
          }

          // PUT /api/admin/change-password
          if (method === 'PUT' && pathname === '/api/admin/change-password') {
            const { currentPassword, newPassword } = parsedBody;
            if (!currentPassword || !newPassword) {
              return ok({ error: 'Current and new passwords are required' }, 400);
            }
            if (String(newPassword).length < 8) {
              return ok({ error: 'New password must be at least 8 characters long' }, 400);
            }
            const user = await dbGet(env.DB, 'SELECT * FROM admin_users WHERE id = ?', session.data.adminId);
            if (!user || !(await verifyPassword(String(currentPassword), user.password))) {
              return ok({ error: 'Current password is incorrect' }, 400);
            }
            const hash = await hashPassword(String(newPassword));
            await dbRun(env.DB, 'UPDATE admin_users SET password = ? WHERE id = ?', hash, session.data.adminId);
            await logAdminEvent(env, request, session, 'password_changed', { detail: 'Admin password updated', status: 'ok' });
            return ok({ success: true });
          }

          // ---- ADMIN CATEGORIES ----
          if (method === 'POST' && pathname === '/api/admin/categories') {
            try {
              const { name, description, sort_order } = parsedBody;
              if (!name || !String(name).trim()) {
                return ok({ error: 'Category name is required' }, 400);
              }
              const cleanName = String(name).trim();
              const slug = slugify(cleanName);
              let image = null;
              if (uploadedFiles[0]) {
                image = await processAndSaveImage(env, uploadedFiles[0]);
              }
              const result = await dbRun(
                env.DB,
                'INSERT INTO categories (name, slug, image, description, sort_order) VALUES (?, ?, ?, ?, ?)',
                cleanName, slug, image, description || '', parseInt(sort_order, 10) || 0
              );
              return ok({ id: result.lastInsertRowid, slug, success: true });
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          const adminCatMatch = pathname.match(/^\/api\/admin\/categories\/([^/]+)$/);
          if (adminCatMatch && method === 'PUT') {
            try {
              const catId = decodeURIComponent(adminCatMatch[1]);
              const { name, description, sort_order, remove_image } = parsedBody;
              if (!name || !String(name).trim()) {
                return ok({ error: 'Category name is required' }, 400);
              }
              const cleanName = String(name).trim();
              const slug = slugify(cleanName);
              const existing = await dbGet(env.DB, 'SELECT image FROM categories WHERE id = ?', catId);
              if (!existing) return ok({ error: 'Category not found' }, 404);

              if (uploadedFiles[0]) {
                const image = await processAndSaveImage(env, uploadedFiles[0]);
                await dbRun(
                  env.DB,
                  'UPDATE categories SET name=?, slug=?, image=?, description=?, sort_order=? WHERE id=?',
                  cleanName, slug, image, description || '', parseInt(sort_order, 10) || 0, catId
                );
                if (existing.image && existing.image !== image) await safeDeleteUpload(env, existing.image, url.origin);
              } else if (remove_image === '1' || remove_image === 'true') {
                await dbRun(
                  env.DB,
                  'UPDATE categories SET name=?, slug=?, image=NULL, description=?, sort_order=? WHERE id=?',
                  cleanName, slug, description || '', parseInt(sort_order, 10) || 0, catId
                );
                if (existing.image) await safeDeleteUpload(env, existing.image, url.origin);
              } else {
                await dbRun(
                  env.DB,
                  'UPDATE categories SET name=?, slug=?, description=?, sort_order=? WHERE id=?',
                  cleanName, slug, description || '', parseInt(sort_order, 10) || 0, catId
                );
              }
              return ok({ success: true }, 200, [
                `/api/categories/${encodeURIComponent(catId)}`,
                `/api/categories/${encodeURIComponent(slug)}`,
                `/category.html?id=${encodeURIComponent(catId)}`,
                `/category.html?slug=${encodeURIComponent(slug)}`
              ]);
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          if (adminCatMatch && method === 'DELETE') {
            try {
              const catId = decodeURIComponent(adminCatMatch[1]);
              const images = await dbAll(env.DB, `
                SELECT pi.image_path FROM product_images pi
                INNER JOIN products p ON pi.product_id = p.id
                WHERE p.category_id = ?
              `, catId);
              const cat = await dbGet(env.DB, 'SELECT slug, image FROM categories WHERE id = ?', catId);
              await dbRun(env.DB, 'DELETE FROM categories WHERE id = ?', catId);
              for (const img of images) await safeDeleteUpload(env, img.image_path, url.origin);
              if (cat && cat.image) await safeDeleteUpload(env, cat.image, url.origin);
              const purge = [`/api/categories/${encodeURIComponent(catId)}`, `/category.html?id=${encodeURIComponent(catId)}`];
              if (cat && cat.slug) purge.push(`/api/categories/${encodeURIComponent(cat.slug)}`, `/category.html?slug=${encodeURIComponent(cat.slug)}`);
              return ok({ success: true }, 200, purge);
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          // ---- ADMIN PRODUCTS ----
          if (method === 'POST' && pathname === '/api/admin/products') {
            try {
              const {
                name, category_id, extra_category_ids, category_ids, description, short_description,
                weight, servings, ingredients, usage_instructions,
                sort_order, is_featured, is_hero, is_new, badge_text, badge_color,
                specs, nutrition_facts, flavors, primary_index, image_scales
              } = parsedBody;

              if (!name || !String(name).trim() || !category_id) {
                return ok({ error: 'Product name and category are required' }, 400);
              }

              const cleanName = String(name).trim().toUpperCase();
              const flavorsArr = flavors ? (typeof flavors === 'string' ? JSON.parse(flavors) : flavors) : [];
              const firstFlavorSlug = (Array.isArray(flavorsArr) && flavorsArr[0] && flavorsArr[0].name)
                ? slugify(flavorsArr[0].name)
                : '';
              const baseSlug = slugify(cleanName) || `product-${Date.now()}`;
              let slug = baseSlug;
              if (await dbGet(env.DB, 'SELECT id FROM products WHERE slug = ?', slug)) {
                slug = firstFlavorSlug ? `${baseSlug}-${firstFlavorSlug}` : baseSlug;
                let suffix = 2;
                while (await dbGet(env.DB, 'SELECT id FROM products WHERE slug = ?', slug)) {
                  slug = `${firstFlavorSlug ? `${baseSlug}-${firstFlavorSlug}` : baseSlug}-${suffix++}`;
                }
              }
              const cleanBadgeColor = sanitizeHexColor(badge_color, null);

              const savedNewPaths = [];
              for (const file of uploadedFiles) {
                savedNewPaths.push(await processAndSaveImage(env, file));
              }

              const parsedNf = sanitizeNutritionFacts(nutrition_facts);
              const specsArr = parsedNf.provided && parsedNf.data
                ? flattenNutritionToSpecs(parsedNf.data)
                : (specs ? (typeof specs === 'string' ? JSON.parse(specs) : specs) : []);
              const nutritionJson = parsedNf.provided && parsedNf.data ? JSON.stringify(parsedNf.data) : null;
              const primaryIdx = Math.max(0, parseInt(primary_index, 10) || 0);

              const insertRes = await dbRun(env.DB, `
                INSERT INTO products (name, slug, category_id, description, short_description,
                  weight, servings, ingredients, usage_instructions, nutrition_facts, sort_order, is_featured, is_hero, is_new, badge_text, badge_color)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `,
                cleanName, slug, category_id, description || '', short_description || '',
                weight || '', servings || '', ingredients || '', usage_instructions || '', nutritionJson,
                parseInt(sort_order, 10) || 0,
                (is_featured === '1' || is_featured === 1 || is_featured === true || is_featured === 'true') ? 1 : 0,
                (is_hero === '1' || is_hero === 1 || is_hero === true || is_hero === 'true') ? 1 : 0,
                (is_new === '1' || is_new === 1 || is_new === true || is_new === 'true') ? 1 : 0,
                badge_text ? String(badge_text).trim() : null,
                cleanBadgeColor
              );

              const productId = insertRes.lastInsertRowid;
              const batchStmts = [];

              const catIds = parseCategoryIdsList(extra_category_ids !== undefined ? extra_category_ids : category_ids, category_id);
              for (const cid of catIds) {
                batchStmts.push(dbStmt(env.DB, 'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)', productId, cid));
              }

              if (savedNewPaths.length > 0) {
                const effectivePrimary = primaryIdx < savedNewPaths.length ? primaryIdx : 0;
                let createScales = [];
                try { createScales = typeof image_scales === 'string' ? JSON.parse(image_scales || '[]') : (Array.isArray(image_scales) ? image_scales : []); } catch (_) { createScales = []; }
                savedNewPaths.forEach((imgPath, i) => {
                  batchStmts.push(dbStmt(
                    env.DB,
                    'INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)',
                    productId, imgPath, i === effectivePrimary ? 1 : 0, i, parseImageScale(createScales[i])
                  ));
                });
              }

              if (Array.isArray(specsArr) && specsArr.length > 0) {
                specsArr.forEach((spec, i) => {
                  if (spec && spec.name && spec.value) {
                    batchStmts.push(dbStmt(
                      env.DB,
                      'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)',
                      productId, String(spec.name).trim(), String(spec.value).trim(), i
                    ));
                  }
                });
              }

              if (Array.isArray(flavorsArr) && flavorsArr.length > 0) {
                flavorsArr.forEach(flavor => {
                  if (flavor && flavor.name) {
                    batchStmts.push(dbStmt(
                      env.DB,
                      'INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)',
                      productId, String(flavor.name).trim(), sanitizeHexColor(flavor.color, '#10b981')
                    ));
                  }
                });
              }

              if (batchStmts.length > 0) await env.DB.batch(batchStmts);
              return ok({ id: productId, slug, success: true });
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          // PUT /api/admin/products/:id/primary-image/:imageId
          const primaryImgMatch = method === 'PUT' && pathname.match(/^\/api\/admin\/products\/([^/]+)\/primary-image\/([^/]+)$/);
          if (primaryImgMatch) {
            const prodId = decodeURIComponent(primaryImgMatch[1]);
            const imgId = decodeURIComponent(primaryImgMatch[2]);
            await dbRun(env.DB, 'UPDATE product_images SET is_primary = 0 WHERE product_id = ?', prodId);
            const updated = await dbRun(env.DB, 'UPDATE product_images SET is_primary = 1 WHERE id = ? AND product_id = ?', imgId, prodId);
            if (updated.changes === 0) {
              const first = await dbGet(env.DB, 'SELECT id FROM product_images WHERE product_id = ? ORDER BY sort_order, id LIMIT 1', prodId);
              if (first) await dbRun(env.DB, 'UPDATE product_images SET is_primary = 1 WHERE id = ?', first.id);
            }
            const prodRow = await dbGet(env.DB, 'SELECT slug FROM products WHERE id = ?', prodId);
            const purge = [`/api/products/${encodeURIComponent(prodId)}`, `/product.html?id=${encodeURIComponent(prodId)}`];
            if (prodRow && prodRow.slug) purge.push(`/api/products/${encodeURIComponent(prodRow.slug)}`, `/product.html?slug=${encodeURIComponent(prodRow.slug)}`);
            return ok({ success: true }, 200, purge);
          }

          // PATCH /api/admin/products/:id/quick
          const quickMatch = method === 'PATCH' && pathname.match(/^\/api\/admin\/products\/([^/]+)\/quick$/);
          if (quickMatch) {
            try {
              const productId = decodeURIComponent(quickMatch[1]);
              const existing = await dbGet(env.DB, 'SELECT id, slug, is_featured, is_hero, is_new, sort_order FROM products WHERE id = ?', productId);
              if (!existing) return ok({ error: 'Product not found' }, 404);

              const toFlag = (val, fallback) => {
                if (val === undefined) return fallback;
                return (val === 1 || val === true || val === '1' || val === 'true') ? 1 : 0;
              };
              const nextFeatured = toFlag(parsedBody.is_featured, existing.is_featured);
              const nextHero = toFlag(parsedBody.is_hero, existing.is_hero);
              const nextNew = toFlag(parsedBody.is_new, existing.is_new);
              const nextOrder = parsedBody.sort_order !== undefined
                ? Math.max(0, parseInt(parsedBody.sort_order, 10) || 0)
                : existing.sort_order;

              await dbRun(
                env.DB,
                'UPDATE products SET is_featured = ?, is_hero = ?, is_new = ?, sort_order = ? WHERE id = ?',
                nextFeatured, nextHero, nextNew, nextOrder, productId
              );
              const purge = [`/api/products/${encodeURIComponent(productId)}`, `/product.html?id=${encodeURIComponent(productId)}`];
              if (existing.slug) purge.push(`/api/products/${encodeURIComponent(existing.slug)}`, `/product.html?slug=${encodeURIComponent(existing.slug)}`);
              return ok({
                success: true,
                is_featured: nextFeatured,
                is_hero: nextHero,
                is_new: nextNew,
                sort_order: nextOrder
              }, 200, purge);
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          // POST /api/admin/products/:id/duplicate
          const dupMatch = method === 'POST' && pathname.match(/^\/api\/admin\/products\/([^/]+)\/duplicate$/);
          if (dupMatch) {
            try {
              const sourceId = decodeURIComponent(dupMatch[1]);
              const source = await dbGet(env.DB, 'SELECT * FROM products WHERE id = ?', sourceId);
              if (!source) return ok({ error: 'Product not found' }, 404);

              const [sourceImages, sourceSpecs, sourceFlavors, sourceCatRows] = await Promise.all([
                dbAll(env.DB, 'SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, id', source.id),
                dbAll(env.DB, 'SELECT * FROM product_specs WHERE product_id = ? ORDER BY sort_order', source.id),
                dbAll(env.DB, 'SELECT * FROM product_flavors WHERE product_id = ? ORDER BY rowid', source.id),
                dbAll(env.DB, 'SELECT category_id FROM product_categories WHERE product_id = ?', source.id)
              ]);

              const newName = `${String(source.name || '').toUpperCase()} (COPY)`;
              const baseSlug = slugify(newName) || `product-${Date.now()}`;
              let newSlug = baseSlug;
              let suffix = 2;
              while (await dbGet(env.DB, 'SELECT id FROM products WHERE slug = ?', newSlug)) {
                newSlug = `${baseSlug}-${suffix++}`;
              }

              const clonedImages = [];
              for (const img of sourceImages) {
                const clonedPath = await cloneUploadedImage(env, img.image_path);
                clonedImages.push({ ...img, image_path: clonedPath });
              }

              const insertRes = await dbRun(env.DB, `
                INSERT INTO products (name, slug, category_id, description, short_description,
                  weight, servings, ingredients, usage_instructions, nutrition_facts, sort_order,
                  is_featured, is_hero, is_new, badge_text, badge_color)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `,
                newName, newSlug, source.category_id, source.description || '', source.short_description || '',
                source.weight || '', source.servings || '', source.ingredients || '', source.usage_instructions || '',
                source.nutrition_facts || null, (Number(source.sort_order) || 0) + 1,
                0, 0, source.is_new || 0, source.badge_text || null, source.badge_color || null
              );
              const newId = insertRes.lastInsertRowid;

              const stmts = [];
              const catIds = parseCategoryIdsList(sourceCatRows.map(r => r.category_id), source.category_id);
              for (const cid of catIds) {
                stmts.push(dbStmt(env.DB, 'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)', newId, cid));
              }
              clonedImages.forEach((img, idx) => {
                stmts.push(dbStmt(
                  env.DB,
                  'INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)',
                  newId, img.image_path, img.is_primary ? 1 : 0, idx, parseImageScale(img.display_scale)
                ));
              });
              sourceSpecs.forEach((s, idx) => {
                stmts.push(dbStmt(
                  env.DB,
                  'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)',
                  newId, s.spec_name, s.spec_value, idx
                ));
              });
              sourceFlavors.forEach(f => {
                stmts.push(dbStmt(
                  env.DB,
                  'INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)',
                  newId, f.flavor_name, f.color_code || '#10b981'
                ));
              });
              if (stmts.length > 0) await env.DB.batch(stmts);
              return ok({ id: newId, slug: newSlug, name: newName, success: true });
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          // PUT /api/admin/products/:id & DELETE /api/admin/products/:id
          const adminProdMatch = pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
          if (adminProdMatch && method === 'PUT') {
            try {
              const productId = decodeURIComponent(adminProdMatch[1]);
              const existingProd = await dbGet(env.DB, 'SELECT id, slug, category_id FROM products WHERE id = ?', productId);
              if (!existingProd) return ok({ error: 'Product not found' }, 404);

              const {
                name, category_id, extra_category_ids, category_ids, description, short_description,
                weight, servings, ingredients, usage_instructions,
                sort_order, is_featured, is_hero, is_new, badge_text, badge_color,
                specs, nutrition_facts, flavors, keep_images, image_order, primary_index
              } = parsedBody;

              if (!name || !String(name).trim() || !category_id) {
                return ok({ error: 'Product name and category are required' }, 400);
              }

              const cleanName = String(name).trim().toUpperCase();
              const slug = existingProd.slug || slugify(cleanName);
              const cleanBadgeColor = sanitizeHexColor(badge_color, null);

              const savedNewPaths = [];
              for (const file of uploadedFiles) {
                savedNewPaths.push(await processAndSaveImage(env, file));
              }

              const stmts = [
                dbStmt(env.DB, `
                  UPDATE products SET name=?, slug=?, category_id=?, description=?, short_description=?,
                    weight=?, servings=?, ingredients=?, usage_instructions=?, sort_order=?, is_featured=?,
                    is_hero=?, is_new=?, badge_text=?, badge_color=?
                  WHERE id=?
                `,
                  cleanName, slug, category_id, description || '', short_description || '',
                  weight || '', servings || '', ingredients || '', usage_instructions || '',
                  parseInt(sort_order, 10) || 0,
                  (is_featured === '1' || is_featured === 1 || is_featured === true || is_featured === 'true') ? 1 : 0,
                  (is_hero === '1' || is_hero === 1 || is_hero === true || is_hero === 'true') ? 1 : 0,
                  (is_new === '1' || is_new === 1 || is_new === true || is_new === 'true') ? 1 : 0,
                  badge_text ? String(badge_text).trim() : null,
                  cleanBadgeColor,
                  productId
                )
              ];

              if (extra_category_ids !== undefined || category_ids !== undefined) {
                const catIds = parseCategoryIdsList(extra_category_ids !== undefined ? extra_category_ids : category_ids, category_id);
                stmts.push(dbStmt(env.DB, 'DELETE FROM product_categories WHERE product_id = ?', productId));
                for (const cid of catIds) {
                  stmts.push(dbStmt(env.DB, 'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)', productId, cid));
                }
              } else {
                if (Number(existingProd.category_id) !== Number(category_id)) {
                  stmts.push(dbStmt(env.DB, 'DELETE FROM product_categories WHERE product_id = ? AND category_id = ?', productId, existingProd.category_id));
                }
                stmts.push(dbStmt(env.DB, 'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)', productId, category_id));
              }

              const removedPaths = [];
              if (image_order !== undefined || keep_images !== undefined || savedNewPaths.length > 0) {
                const currentImages = await dbAll(
                  env.DB,
                  'SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id',
                  productId
                );
                const currentById = new Map(currentImages.map(img => [Number(img.id), img]));
                const finalImageList = [];

                if (image_order !== undefined) {
                  const orderSpec = typeof image_order === 'string' ? JSON.parse(image_order || '[]') : (Array.isArray(image_order) ? image_order : []);
                  const usedExistingIds = new Set();
                  const usedNewIdx = new Set();

                  orderSpec.forEach(item => {
                    if (item && item.type === 'existing') {
                      const idNum = Number(item.id);
                      const found = currentById.get(idNum);
                      if (found && !usedExistingIds.has(idNum)) {
                        usedExistingIds.add(idNum);
                        finalImageList.push({
                          existingId: idNum,
                          image_path: found.image_path,
                          wasPrimary: !!found.is_primary,
                          scale: parseImageScale(item.scale != null ? item.scale : found.display_scale)
                        });
                      }
                    } else if (item && item.type === 'new') {
                      const idx = Number(item.index);
                      if (idx >= 0 && idx < savedNewPaths.length && !usedNewIdx.has(idx)) {
                        usedNewIdx.add(idx);
                        finalImageList.push({
                          existingId: null,
                          image_path: savedNewPaths[idx],
                          wasPrimary: false,
                          scale: parseImageScale(item.scale)
                        });
                      }
                    }
                  });

                  savedNewPaths.forEach((p, idx) => {
                    if (!usedNewIdx.has(idx)) {
                      finalImageList.push({ existingId: null, image_path: p, wasPrimary: false, scale: 1 });
                    }
                  });
                } else {
                  const keepArr = keep_images !== undefined
                    ? (typeof keep_images === 'string' ? JSON.parse(keep_images || '[]') : (Array.isArray(keep_images) ? keep_images : []))
                    : currentImages.map(img => img.id);
                  const keepIds = new Set(keepArr.map(Number));

                  currentImages.forEach(img => {
                    if (keepIds.has(Number(img.id))) {
                      finalImageList.push({
                        existingId: Number(img.id),
                        image_path: img.image_path,
                        wasPrimary: !!img.is_primary,
                        scale: parseImageScale(img.display_scale)
                      });
                    }
                  });
                  savedNewPaths.forEach(p => {
                    finalImageList.push({ existingId: null, image_path: p, wasPrimary: false, scale: 1 });
                  });
                }

                const retainedPaths = new Set(finalImageList.map(i => i.image_path));
                currentImages.forEach(img => {
                  if (!retainedPaths.has(img.image_path)) removedPaths.push(img.image_path);
                });

                let targetPrimaryIdx = -1;
                if (primary_index !== undefined && primary_index !== '') {
                  const parsedPrimary = parseInt(primary_index, 10);
                  if (!isNaN(parsedPrimary) && parsedPrimary >= 0 && parsedPrimary < finalImageList.length) {
                    targetPrimaryIdx = parsedPrimary;
                  }
                }
                if (targetPrimaryIdx === -1) targetPrimaryIdx = finalImageList.findIndex(item => item.wasPrimary);
                if (targetPrimaryIdx === -1 && finalImageList.length > 0) targetPrimaryIdx = 0;

                stmts.push(dbStmt(env.DB, 'DELETE FROM product_images WHERE product_id = ?', productId));
                finalImageList.forEach((item, idx) => {
                  stmts.push(dbStmt(
                    env.DB,
                    'INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)',
                    productId, item.image_path, idx === targetPrimaryIdx ? 1 : 0, idx, parseImageScale(item.scale)
                  ));
                });
              }

              const parsedNf = sanitizeNutritionFacts(nutrition_facts);
              if (parsedNf.provided) {
                const nfJson = parsedNf.data ? JSON.stringify(parsedNf.data) : null;
                stmts.push(dbStmt(env.DB, 'UPDATE products SET nutrition_facts = ? WHERE id = ?', nfJson, productId));
                const derivedSpecs = parsedNf.data ? flattenNutritionToSpecs(parsedNf.data) : [];
                stmts.push(dbStmt(env.DB, 'DELETE FROM product_specs WHERE product_id = ?', productId));
                derivedSpecs.forEach((spec, i) => {
                  stmts.push(dbStmt(
                    env.DB,
                    'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)',
                    productId, spec.name, spec.value, i
                  ));
                });
              } else if (specs !== undefined) {
                const prevSpecs = await dbAll(env.DB, 'SELECT spec_name, spec_value FROM product_specs WHERE product_id = ? ORDER BY sort_order', productId);
                const nextSpecs = specs ? (typeof specs === 'string' ? JSON.parse(specs) : specs) : [];
                const cleanNextSpecs = Array.isArray(nextSpecs)
                  ? nextSpecs
                      .filter(spec => spec && spec.name && spec.value)
                      .map(spec => ({ name: String(spec.name).trim(), value: String(spec.value).trim() }))
                  : [];
                const specsChanged = prevSpecs.length !== cleanNextSpecs.length || prevSpecs.some((row, idx) =>
                  row.spec_name !== cleanNextSpecs[idx].name || row.spec_value !== cleanNextSpecs[idx].value
                );

                stmts.push(dbStmt(env.DB, 'DELETE FROM product_specs WHERE product_id = ?', productId));
                cleanNextSpecs.forEach((spec, i) => {
                  stmts.push(dbStmt(
                    env.DB,
                    'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)',
                    productId, spec.name, spec.value, i
                  ));
                });
                if (specsChanged) {
                  stmts.push(dbStmt(env.DB, 'UPDATE products SET nutrition_facts = NULL WHERE id = ?', productId));
                }
              }

              if (flavors !== undefined) {
                stmts.push(dbStmt(env.DB, 'DELETE FROM product_flavors WHERE product_id = ?', productId));
                if (flavors) {
                  const flavorsArr = typeof flavors === 'string' ? JSON.parse(flavors) : flavors;
                  if (Array.isArray(flavorsArr)) {
                    flavorsArr.forEach(flavor => {
                      if (flavor && flavor.name) {
                        stmts.push(dbStmt(
                          env.DB,
                          'INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)',
                          productId, String(flavor.name).trim(), sanitizeHexColor(flavor.color, '#10b981')
                        ));
                      }
                    });
                  }
                }
              }

              await env.DB.batch(stmts);
              for (const p of removedPaths) await safeDeleteUpload(env, p, url.origin);
              const purge = [
                `/api/products/${encodeURIComponent(productId)}`,
                `/product.html?id=${encodeURIComponent(productId)}`,
                `/api/products/${encodeURIComponent(slug)}`,
                `/product.html?slug=${encodeURIComponent(slug)}`
              ];
              return ok({ success: true }, 200, purge);
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          if (adminProdMatch && method === 'DELETE') {
            try {
              const productId = decodeURIComponent(adminProdMatch[1]);
              const prodRow = await dbGet(env.DB, 'SELECT slug FROM products WHERE id = ?', productId);
              const images = await dbAll(env.DB, 'SELECT image_path FROM product_images WHERE product_id = ?', productId);
              await dbRun(env.DB, 'DELETE FROM products WHERE id = ?', productId);
              for (const img of images) await safeDeleteUpload(env, img.image_path, url.origin);
              const purge = [`/api/products/${encodeURIComponent(productId)}`, `/product.html?id=${encodeURIComponent(productId)}`];
              if (prodRow && prodRow.slug) purge.push(`/api/products/${encodeURIComponent(prodRow.slug)}`, `/product.html?slug=${encodeURIComponent(prodRow.slug)}`);
              return ok({ success: true }, 200, purge);
            } catch (e) {
              return ok({ error: e.message }, 400);
            }
          }

          // ---- ADMIN STATS ----
          if (method === 'GET' && pathname === '/api/admin/stats') {
            const [
              catRow, prodRow, flvRow, imgRow, heroRow, featRow, nfRow, inqRow, unreadRow,
              recentProducts, recentInquiries
            ] = await Promise.all([
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM categories'),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM products'),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM product_flavors'),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM product_images'),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM products WHERE is_hero = 1'),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM products WHERE is_featured = 1'),
              dbGet(env.DB, "SELECT COUNT(*) as count FROM products WHERE nutrition_facts IS NOT NULL AND TRIM(nutrition_facts) != ''"),
              dbGet(env.DB, 'SELECT COUNT(*) as count FROM inquiries'),
              dbGet(env.DB, "SELECT COUNT(*) as count FROM inquiries WHERE status = 'unread'"),
              dbAll(env.DB, `
                SELECT p.id, p.name, p.created_at, p.weight, p.servings, c.name as category_name,
                  (SELECT pi.image_path FROM product_images pi
                   WHERE pi.product_id = p.id
                   ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image
                FROM products p LEFT JOIN categories c ON p.category_id = c.id
                ORDER BY p.id DESC LIMIT 6
              `),
              dbAll(env.DB, `
                SELECT id, name, email, phone, company, message, created_at, status
                FROM inquiries
                ORDER BY created_at DESC LIMIT 5
              `)
            ]);
            return ok({
              categories: catRow?.count || 0,
              products: prodRow?.count || 0,
              flavors: flvRow?.count || 0,
              images: imgRow?.count || 0,
              heroCount: heroRow?.count || 0,
              featuredCount: featRow?.count || 0,
              nutritionReadyCount: nfRow?.count || 0,
              inquiries: inqRow?.count || 0,
              unreadInquiries: unreadRow?.count || 0,
              recentProducts,
              recentInquiries
            });
          }

          // ---- ADMIN INQUIRIES ----
          if (method === 'GET' && pathname === '/api/admin/inquiries') {
            const inquiries = await dbAll(env.DB, 'SELECT * FROM inquiries ORDER BY created_at DESC');
            return ok(inquiries);
          }

          if (method === 'PUT' && pathname === '/api/admin/inquiries/mark-all-read') {
            await dbRun(env.DB, "UPDATE inquiries SET status = 'read' WHERE status = 'unread'");
            return ok({ success: true });
          }

          const inqStatusMatch = method === 'PUT' && pathname.match(/^\/api\/admin\/inquiries\/([^/]+)\/status$/);
          if (inqStatusMatch) {
            const { status } = parsedBody;
            if (!['unread', 'read', 'replied'].includes(status)) {
              return ok({ error: 'Invalid status' }, 400);
            }
            await dbRun(env.DB, 'UPDATE inquiries SET status = ? WHERE id = ?', status, decodeURIComponent(inqStatusMatch[1]));
            return ok({ success: true });
          }

          const inqDelMatch = method === 'DELETE' && pathname.match(/^\/api\/admin\/inquiries\/([^/]+)$/);
          if (inqDelMatch) {
            await dbRun(env.DB, 'DELETE FROM inquiries WHERE id = ?', decodeURIComponent(inqDelMatch[1]));
            return ok({ success: true });
          }

          // ---- ADMIN SETTINGS ----
          if (method === 'PUT' && pathname === '/api/admin/settings') {
            const stmts = [];
            for (const [key, value] of Object.entries(parsedBody || {})) {
              if (PUBLIC_SETTING_KEYS.has(key)) {
                const cleanVal = key === 'instagram'
                  ? normalizeInstagramSetting(value)
                  : (value === null || value === undefined ? '' : String(value).trim());
                stmts.push(dbStmt(env.DB, 'INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)', key, cleanVal));
              }
            }
            if (stmts.length > 0) await env.DB.batch(stmts);
            return ok({ success: true });
          }
        }

        // Unmatched /api/* -> JSON 404
        return jsonResponse({ error: 'API endpoint not found' }, { status: 404, isHttps });
      }

      // 6. Private Admin Portal UI (checked only for non-API, non-core routes so storefront traffic pays 0 admin_path lookups!)
      if (method === 'GET' || method === 'HEAD') {
        const adminBase = await getAdminBasePath(env);
        if (pathname === adminBase || pathname.startsWith(adminBase + '/')) {
          const subPath = pathname.slice(adminBase.length) || '/';
          const commonHeaders = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

          if (subPath === '/css/admin.css') {
            return makeResponse(method === 'HEAD' ? null : ADMIN_ASSETS.adminCss, {
              status: 200,
              contentType: 'text/css; charset=utf-8',
              headers: { ...commonHeaders, 'Cache-Control': 'public, max-age=86400, must-revalidate' },
              isHttps
            });
          }
          if (subPath === '/js/admin.js') {
            return makeResponse(method === 'HEAD' ? null : ADMIN_ASSETS.adminJs, {
              status: 200,
              contentType: 'application/javascript; charset=utf-8',
              headers: { ...commonHeaders, 'Cache-Control': 'public, max-age=86400, must-revalidate' },
              isHttps
            });
          }
          if (subPath === '/login' || subPath === '/login.html') {
            const html = ADMIN_ASSETS.loginHtml.replace(/\{\{ADMIN_BASE\}\}/g, adminBase);
            return makeResponse(method === 'HEAD' ? null : html, {
              status: 200,
              contentType: 'text/html; charset=utf-8',
              headers: { ...commonHeaders, 'Cache-Control': 'no-store' },
              isHttps
            });
          }
          if (subPath === '/' || subPath === '/index.html') {
            const session = await loadSession(request, env);
            if (!session.data || !session.data.adminId) {
              return redirectResponse(`${adminBase}/login`, 302, {
                headers: { ...commonHeaders, 'Cache-Control': 'no-store' },
                isHttps
              });
            }
            const html = ADMIN_ASSETS.indexHtml.replace(/\{\{ADMIN_BASE\}\}/g, adminBase);
            const res = makeResponse(method === 'HEAD' ? null : html, {
              status: 200,
              contentType: 'text/html; charset=utf-8',
              headers: { ...commonHeaders, 'Cache-Control': 'no-store' },
              isHttps
            });
            return await commitSession(session, res, env, isHttps, { touch: true });
          }
          return makeResponse('Not Found', { status: 404, headers: commonHeaders, isHttps });
        }

        // Try static asset directly if present in public/
        const assetRes = await env.ASSETS.fetch(request);
        if (assetRes.status !== 404) {
          const cloned = new Response(assetRes.body, assetRes);
          applySecurityHeaders(cloned.headers, isHttps);
          return cloned;
        }

        // Catch-all: serve index.html for frontend routes (matches Express behavior)
        return await fetchStaticHtml(request, env, '/index.html', { status: 200, isHttps });
      }

      return makeResponse('Method Not Allowed', { status: 405, isHttps });
    } catch (err) {
      console.error('Worker error:', err?.stack || err?.message || err);
      return jsonResponse({ error: 'Internal server error' }, { status: 500, isHttps });
    }
  }
};
