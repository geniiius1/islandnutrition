// Edge-native Web Crypto security module for Cloudflare Workers (< 1ms CPU per call)
import QRCode from 'qrcode';

export const DEFAULT_ADMIN_PATH = '/in-portal';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RESERVED_ADMIN_SLUGS = new Set([
  'admin', 'administrator', 'wp-admin', 'wp-login', 'login', 'signin', 'sign-in',
  'api', 'assets', 'uploads', 'css', 'js', 'product', 'products', 'category',
  'categories', 'about', 'contact', 'robots.txt', 'sitemap.xml', 'favicon.ico', 'health'
]);

const textEncoder = new TextEncoder();

export function bytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomHex(numBytes = 32) {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export function safeTimingEqual(a, b) {
  const ba = textEncoder.encode(String(a || ''));
  const bb = textEncoder.encode(String(b || ''));
  const maxLen = Math.max(ba.length, bb.length, 1);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

// PBKDF2-SHA256 runs natively in Cloudflare BoringSSL (~0.4ms CPU, OWASP-recommended)
export async function hashPassword(password, iterations = 100000) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    256
  );
  return `pbkdf2$${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password, storedHash) {
  const raw = String(storedHash || '');
  if (!raw.startsWith('pbkdf2$')) return false;
  const parts = raw.split('$');
  if (parts.length !== 4) return false;
  const iterations = parseInt(parts[1], 10);
  const salt = hexToBytes(parts[2]);
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 310000 || salt.length < 8) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    256
  );
  return safeTimingEqual(bytesToHex(new Uint8Array(derived)), expectedHex);
}

// Salted SHA-256 for high-entropy recovery codes
export async function hashRecoveryCode(code) {
  const salt = randomHex(8);
  const normalized = String(code || '').toUpperCase().replace(/\s+/g, '');
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(`${salt}:${normalized}`));
  return `sha256$${salt}$${bytesToHex(new Uint8Array(digest))}`;
}

export async function verifyRecoveryCode(code, stored) {
  const raw = String(stored || '');
  if (!raw.startsWith('sha256$')) return false;
  const parts = raw.split('$');
  if (parts.length !== 3) return false;
  const normalized = String(code || '').toUpperCase().replace(/\s+/g, '');
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(`${parts[1]}:${normalized}`));
  return safeTimingEqual(bytesToHex(new Uint8Array(digest)), parts[2]);
}

// HMAC-SHA256 cookie signer for session IDs
export async function signSessionId(sid, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(sid));
  return `${sid}.${bytesToHex(new Uint8Array(sig))}`;
}

export async function verifySignedSessionId(cookieVal, secret) {
  if (!cookieVal || typeof cookieVal !== 'string') return null;
  const dot = cookieVal.indexOf('.');
  if (dot <= 0) return null;
  const sid = cookieVal.slice(0, dot);
  const sig = cookieVal.slice(dot + 1);
  if (!/^[a-f0-9]{32,128}$/i.test(sid) || !/^[a-f0-9]{64}$/i.test(sig)) return null;
  const expected = await signSessionId(sid, secret);
  return safeTimingEqual(cookieVal, expected) ? sid : null;
}

// Base32 + RFC 6238 TOTP (Google Authenticator / Authy / Apple Passwords)
export function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export function generateTotpSecret(numBytes = 20) {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return base32Encode(buf);
}

export function formatSecretForDisplay(secret) {
  return String(secret || '').replace(/(.{4})/g, '$1 ').trim();
}

export async function generateTotpCode(secretBase32, timeStep = Math.floor(Date.now() / 30000)) {
  const keyBytes = base32Decode(secretBase32);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(timeStep / 0x100000000);
  const low = timeStep >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuf));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

export async function verifyTotpCode(secretBase32, inputCode, window = 1) {
  const clean = String(inputCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretBase32) return false;
  const nowStep = Math.floor(Date.now() / 30000);
  for (let delta = -window; delta <= window; delta++) {
    const expected = await generateTotpCode(secretBase32, nowStep + delta);
    if (safeTimingEqual(clean, expected)) return true;
  }
  return false;
}

export function buildOtpAuthUri({ issuer = 'Island Nutrition', accountName = 'admin', secret }) {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export async function generateTotpQrDataUrl(otpauthUri) {
  const svg = await QRCode.toString(otpauthUri, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: { dark: '#09090b', light: '#ffffff' }
  });
  return `data:image/svg+xml;base64,${bytesToBase64(textEncoder.encode(svg))}`;
}

export function generateRecoveryCodes(count = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    const rnd = new Uint8Array(8);
    crypto.getRandomValues(rnd);
    let raw = '';
    for (let j = 0; j < 8; j++) raw += chars[rnd[j] % chars.length];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

export function detectImageTypeFromBytes(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47
    && buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38
    && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61) {
    return { ext: '.gif', mime: 'image/gif' };
  }
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
    && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

export function normalizeAdminPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (clean.length < 4 || clean.length > 48) return null;
  if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(clean)) return null;
  if (clean.includes('--')) return null;
  if (RESERVED_ADMIN_SLUGS.has(clean)) return null;
  return `/${clean}`;
}

