const crypto = require('crypto');
const QRCode = require('qrcode');

// ============================================================
// RFC 4648 BASE32 + RFC 6238 TOTP (Google Authenticator / Authy)
// Zero external auth dependencies — built on Node native crypto
// ============================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const cleaned = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function formatSecretForDisplay(secret) {
  return String(secret || '').replace(/(.{4})/g, '$1 ').trim();
}

function generateTotpCode(secret, timeMs = Date.now(), stepSeconds = 30, digits = 6) {
  const key = base32Decode(secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  ) % (10 ** digits);

  return String(code).padStart(digits, '0');
}

function verifyTotpCode(secret, inputCode, window = 1, timeMs = Date.now()) {
  const clean = String(inputCode || '').replace(/\s|-/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const cleanBuf = Buffer.from(clean, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const expected = generateTotpCode(secret, timeMs + delta * 30000);
    const expBuf = Buffer.from(expected, 'utf8');
    if (expBuf.length === cleanBuf.length && crypto.timingSafeEqual(expBuf, cleanBuf)) {
      return true;
    }
  }
  return false;
}

function buildOtpAuthUri({ issuer = 'Island Nutrition', accountName = 'admin', secret }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

async function generateTotpQrDataUrl(otpauthUri) {
  return QRCode.toDataURL(otpauthUri, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: { dark: '#09090b', light: '#ffffff' }
  });
}

function generateRecoveryCodes(count = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j++) {
      raw += chars[bytes[j] % chars.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

// ============================================================
// IMAGE MAGIC-BYTE VALIDATOR (blocks disguised / spoofed files)
// ============================================================
function detectImageTypeFromBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return '.png';
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  // GIF: GIF87a / GIF89a
  if (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a') return '.gif';
  // WebP: RIFF....WEBP
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}

// ============================================================
// CUSTOM ADMIN PORTAL PATH SANITIZER
// ============================================================
const RESERVED_PATHS = new Set([
  'admin', 'api', 'uploads', 'assets', 'css', 'js',
  'products', 'product', 'category', 'categories',
  'about', 'contact', 'robots.txt', 'sitemap.xml',
  'wp-admin', 'wp-login.php', 'administrator', 'login'
]);

const DEFAULT_ADMIN_PATH = '/in-portal';

function normalizeAdminPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.length < 4 || cleaned.length > 48) return null;
  if (!/^[a-z0-9][a-z0-9_-]*[a-z0-9]$/.test(cleaned)) return null;
  if (RESERVED_PATHS.has(cleaned)) return null;
  return `/${cleaned}`;
}

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  DEFAULT_ADMIN_PATH,
  generateTotpSecret,
  formatSecretForDisplay,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  generateTotpQrDataUrl,
  generateRecoveryCodes,
  detectImageTypeFromBuffer,
  normalizeAdminPath,
  safeTimingEqual
};

