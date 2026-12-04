const express = require('express');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { createDatabase } = require('./db');
const { seedInitialData } = require('./seed');
const fs = require('fs');
const compression = require('compression');

// ============================================================
// SERVER SETUP
// ============================================================
const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

if (IS_PROD) {
  app.set('trust proxy', 1);
}
app.disable('x-powered-by');

// Enable gzip/deflate compression for all text, json, html, css, js responses
app.use(compression());

// Security headers across all responses
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Database handle (initialized in startServer)
let db;

// Persistent session secret so server restarts do not invalidate active admin sessions
function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const dataDir = path.join(__dirname, 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch (e) {
    return crypto.randomBytes(48).toString('hex');
  }
}

// ============================================================
// MIDDLEWARE
// ============================================================
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(session({
  name: 'in.sid',
  secret: getSessionSecret(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD,
    maxAge: 24 * 60 * 60 * 1000
  }
}));

// Lightweight Sliding-Window Rate Limiter (Zero external dependencies)
function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (now > entry.resetAt) hits.delete(key);
    }
  }, Math.min(windowMs, 60000));
  if (cleanupTimer.unref) cleanupTimer.unref();

  const middleware = (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count++;
    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message || 'Too many requests. Please try again later.' });
    }
    next();
  };
  middleware.resetKey = (req) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    hits.delete(ip);
  };
  return middleware;
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many login attempts. Please wait 15 minutes before trying again.'
});

const inquiryLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 12,
  message: 'Too many inquiries submitted recently. Please wait a few minutes and try again.'
});

// In-Memory Fast API Cache (reduces repeated SQLite queries to 0ms)
const apiCache = new Map();
function getApiCache(key, ttlMs = 120000) {
  const item = apiCache.get(key);
  if (item && Date.now() - item.ts < ttlMs) {
    return item.data;
  }
  return null;
}
function setApiCache(key, data) {
  apiCache.set(key, { ts: Date.now(), data });
}
function invalidateApiCache() {
  apiCache.clear();
}

// Invalidate API cache before and after any admin mutations
app.use('/api/admin', (req, res, next) => {
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    invalidateApiCache();
    res.on('finish', invalidateApiCache);
  }
  next();
});

// Protect Admin Dashboard HTML before static middleware
app.use((req, res, next) => {
  if (req.method === 'GET' && (req.path === '/admin' || req.path === '/admin/' || req.path === '/admin/index.html')) {
    if (!req.session || !req.session.adminId) {
      return res.redirect('/admin/login.html');
    }
  }
  next();
});

// HTTP Cache headers: Fast, light, aggressive static caching with conditional revalidation
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  } else if (req.path.endsWith('.html') || req.path === '/' || req.path === '/product' || req.path === '/category') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (req.query.v || req.path.startsWith('/uploads/') || req.path.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
  } else if (req.path.endsWith('.css') || req.path.endsWith('.js')) {
    res.setHeader('Cache-Control', 'public, max-age=86400, must-revalidate');
  }
  next();
});

// ============================================================
// HELPERS: HTML Escaping & Dynamic SSR Meta Injection
// ============================================================
function escapeHtmlAttr(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getBaseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

// Legacy slug aliases (each flavor page keeps its own standalone product ID)
const LEGACY_PRODUCT_ALIASES = {
  'whey-x3': 'whey-x3-chocolate-muffin',
  'whey-x3-protein-complex': 'whey-x3-chocolate-muffin'
};

const LEGACY_CATEGORY_ALIASES = {
  'pre-workout': 'performance-enhancer-pwo',
  'mass-gainer': 'gainer'
};

function renderProductPageHtml(req, res) {
  const rawParam = req.query.id || req.query.slug;
  const aliasSlug = rawParam ? LEGACY_PRODUCT_ALIASES[String(rawParam).toLowerCase()] : null;
  if (aliasSlug && db) {
    const aliasedProd = db.prepare('SELECT id FROM products WHERE slug = ?').get(aliasSlug);
    if (aliasedProd) {
      return res.redirect(301, `/product.html?id=${aliasedProd.id}`);
    }
  }

  const filePath = path.join(__dirname, 'public', 'product.html');
  if (!rawParam || !db) {
    return res.sendFile(filePath);
  }

  try {
    const product = db.prepare(`
      SELECT p.*, c.name as category_name,
        (SELECT pi.image_path FROM product_images pi
         WHERE pi.product_id = p.id
         ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image,
        (SELECT COUNT(*) FROM product_flavors pf WHERE pf.product_id = p.id) as flavor_count,
        (SELECT pf.flavor_name FROM product_flavors pf WHERE pf.product_id = p.id ORDER BY pf.rowid LIMIT 1) as first_flavor
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id = ? OR p.slug = ?
    `).get(rawParam, rawParam);

    if (!product) {
      return res.sendFile(filePath);
    }

    const baseUrl = getBaseUrl(req);
    const hasDistinctSingleFlavor = product.flavor_count === 1
      && product.first_flavor
      && !String(product.name).toLowerCase().includes(String(product.first_flavor).toLowerCase());
    const displayTitleName = hasDistinctSingleFlavor
      ? `${product.name} (${product.first_flavor})`
      : product.name;
    const title = `${displayTitleName} - Island Nutrition`;
    const desc = (product.short_description || product.description || 'Explore nutrition facts, ingredients, and available flavors at Island Nutrition.').slice(0, 200);
    const imageUrl = product.primary_image
      ? `${baseUrl}${product.primary_image}`
      : `${baseUrl}/assets/images/island-logo-white.png`;
    const canonicalUrl = `${baseUrl}/product.html?id=${product.id}`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: displayTitleName,
      description: product.description || desc,
      image: imageUrl,
      category: product.category_name || 'Sports Nutrition',
      brand: {
        '@type': 'Brand',
        name: 'Island Nutrition'
      },
      url: canonicalUrl
    };

    const metaBlock = [
      `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta property="og:type" content="product">`,
      `<meta property="og:site_name" content="Island Nutrition">`,
      `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
      `<meta property="og:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta property="og:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtmlAttr(title)}">`,
      `<meta name="twitter:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta name="twitter:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    ].join('\n  ');

    let html = fs.readFileSync(filePath, 'utf8');
    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(title)}</title>`)
      .replace(/<meta\s+name="description"\s+content="[^"]*">/i, `<meta name="description" content="${escapeHtmlAttr(desc)}">`)
      .replace('</head>', `  ${metaBlock}\n</head>`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (e) {
    return res.sendFile(filePath);
  }
}

function renderCategoryPageHtml(req, res) {
  const rawParam = req.query.id || req.query.slug;
  const aliasSlug = rawParam ? LEGACY_CATEGORY_ALIASES[String(rawParam).toLowerCase()] : null;
  if (aliasSlug && db) {
    const aliasedCat = db.prepare('SELECT id FROM categories WHERE slug = ?').get(aliasSlug);
    if (aliasedCat) {
      return res.redirect(301, `/category.html?id=${aliasedCat.id}`);
    }
  }
  const filePath = path.join(__dirname, 'public', 'category.html');
  if (!rawParam || !db) {
    return res.sendFile(filePath);
  }

  try {
    const category = db.prepare(`
      SELECT c.*,
        (SELECT pi.image_path FROM products p2
         LEFT JOIN product_images pi ON p2.id = pi.product_id
         WHERE p2.category_id = c.id
         ORDER BY p2.sort_order ASC, pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as preview_image
      FROM categories c
      WHERE c.id = ? OR c.slug = ?
    `).get(rawParam, rawParam);

    if (!category) {
      return res.sendFile(filePath);
    }

    const baseUrl = getBaseUrl(req);
    const title = `${category.name} Supplements - Island Nutrition`;
    const desc = (category.description || `Browse Island Nutrition ${category.name} supplements crafted in Sweden for peak performance.`).slice(0, 200);
    const imgPath = category.image || category.preview_image || '/assets/images/island-logo-white.png';
    const imageUrl = `${baseUrl}${imgPath}`;
    const canonicalUrl = `${baseUrl}/category.html?id=${category.id}`;

    const metaBlock = [
      `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:site_name" content="Island Nutrition">`,
      `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
      `<meta property="og:description" content="${escapeHtmlAttr(desc)}">`,
      `<meta property="og:image" content="${escapeHtmlAttr(imageUrl)}">`,
      `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
      `<meta name="twitter:card" content="summary_large_image">`
    ].join('\n  ');

    let html = fs.readFileSync(filePath, 'utf8');
    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(title)}</title>`)
      .replace(/<meta\s+name="description"\s+content="[^"]*">/i, `<meta name="description" content="${escapeHtmlAttr(desc)}">`)
      .replace('</head>', `  ${metaBlock}\n</head>`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (e) {
    return res.sendFile(filePath);
  }
}

// Intercept dynamic SSR meta pages before express.static
app.get(['/product', '/product.html'], renderProductPageHtml);
app.get(['/category', '/category.html'], renderCategoryPageHtml);

// ============================================================
// SEO ROUTES: robots.txt & Dynamic sitemap.xml
// ============================================================
app.get('/robots.txt', (req, res) => {
  const baseUrl = getBaseUrl(req);
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${baseUrl}/sitemap.xml\n`
  );
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const staticPages = [
    { loc: `${baseUrl}/`, priority: '1.0', changefreq: 'weekly' },
    { loc: `${baseUrl}/products.html`, priority: '0.9', changefreq: 'weekly' },
    { loc: `${baseUrl}/about.html`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${baseUrl}/contact.html`, priority: '0.7', changefreq: 'monthly' }
  ];

  const categories = db ? db.prepare('SELECT id FROM categories ORDER BY sort_order, id').all() : [];
  const products = db ? db.prepare('SELECT id, created_at FROM products ORDER BY sort_order, id').all() : [];

  const urls = [
    ...staticPages.map(u => `  <url>\n    <loc>${escapeHtmlAttr(u.loc)}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`),
    ...categories.map(c => `  <url>\n    <loc>${escapeHtmlAttr(`${baseUrl}/category.html?id=${c.id}`)}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`),
    ...products.map(p => `  <url>\n    <loc>${escapeHtmlAttr(`${baseUrl}/product.html?id=${p.id}`)}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`)
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(xml);
});

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1d',
  etag: true,
  lastModified: true
}));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  maxAge: '7d',
  etag: true,
  lastModified: true
}));

// ============================================================
// FILE UPLOAD — original photos are stored unchanged
// ============================================================
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedExt = /\.(jpe?g|png|gif|webp)$/i;
    const allowedMime = /^image\/(jpeg|png|gif|webp)$/i;
    if (allowedExt.test(file.originalname) && allowedMime.test(file.mimetype)) {
      return cb(null, true);
    }
    cb(new Error('Only JPG, PNG, GIF, and WebP image files are allowed'));
  }
});

const ORIGINAL_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

// Store the uploaded photo exactly as received. No resize, crop, or re-encode.
async function processAndSaveImage(file) {
  const buffer = file && file.buffer ? file.buffer : file;
  if (!buffer || !buffer.length) {
    throw new Error('Invalid or empty image file');
  }
  const originalName = file && file.originalname ? file.originalname : '';
  const ext = path.extname(originalName).toLowerCase();
  const safeExt = ORIGINAL_IMAGE_EXTS.has(ext) ? ext : '.png';
  const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`;
  fs.writeFileSync(path.join(uploadsDir, filename), buffer);
  return '/uploads/' + filename;
}

// Reference-counted upload cleanup: only delete if no product or category still references it
function safeDeleteUpload(imagePath) {
  if (!imagePath || typeof imagePath !== 'string' || !imagePath.startsWith('/uploads/')) return;
  const resolved = path.resolve(__dirname, '.' + imagePath);
  if (!resolved.startsWith(path.resolve(uploadsDir) + path.sep)) return;

  const prodRef = db.prepare('SELECT COUNT(*) as cnt FROM product_images WHERE image_path = ?').get(imagePath)?.cnt || 0;
  const catRef = db.prepare('SELECT COUNT(*) as cnt FROM categories WHERE image = ?').get(imagePath)?.cnt || 0;
  if (prodRef === 0 && catRef === 0) {
    try {
      if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
    } catch (e) {
      console.warn('Could not delete unused upload:', imagePath, e.message);
    }
  }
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

function sanitizeNutritionFacts(rawInput) {
  if (rawInput === undefined) return { provided: false, data: null };
  if (rawInput === null || rawInput === '' || rawInput === 'null') return { provided: true, data: null };

  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput);
    } catch (e) {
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

// ============================================================
// AUTH MIDDLEWARE
// ============================================================
function requireAuth(req, res, next) {
  if (req.session && req.session.adminId) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ============================================================
// HELPER: Slugify
// ============================================================
function slugify(text) {
  return String(text || '').toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

// ============================================================
// AUTH ROUTES
// ============================================================
app.post('/api/admin/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }
  const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(String(username).trim());
  if (!user || !bcrypt.compareSync(String(password), user.password)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  loginLimiter.resetKey(req);
  req.session.adminId = user.id;
  req.session.adminUsername = user.username;
  res.json({ success: true, username: user.username });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('in.sid');
    res.json({ success: true });
  });
});

app.get('/api/admin/check', (req, res) => {
  res.json({
    authenticated: !!(req.session && req.session.adminId),
    username: req.session?.adminUsername || null
  });
});

app.put('/api/admin/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new passwords are required' });
  }
  if (String(newPassword).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters long' });
  }
  const user = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(req.session.adminId);
  if (!user || !bcrypt.compareSync(String(currentPassword), user.password)) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  const hash = bcrypt.hashSync(String(newPassword), 10);
  db.prepare('UPDATE admin_users SET password = ? WHERE id = ?').run(hash, req.session.adminId);
  res.json({ success: true });
});

// ============================================================
// CATEGORY ROUTES - PUBLIC
// ============================================================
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

function syncProductCategories(productId, primaryCategoryId, extraCategoryIds) {
  const catIds = parseCategoryIdsList(extraCategoryIds, primaryCategoryId);
  db.prepare('DELETE FROM product_categories WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)');
  catIds.forEach(cid => ins.run(productId, cid));
}

function attachProductCategories(product) {
  const rows = db.prepare(`
    SELECT c.id, c.name, c.slug
    FROM categories c
    WHERE c.id = ?
       OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = ? AND pc.category_id = c.id)
    ORDER BY (CASE WHEN c.id = ? THEN 0 ELSE 1 END), c.sort_order, c.id
  `).all(product.category_id, product.id, product.category_id);
  product.category_ids = rows.map(r => r.id);
  product.category_slugs = rows.map(r => r.slug);
  product.category_names = rows.map(r => r.name);
}

app.get('/api/categories', (req, res) => {
  const cacheKey = 'categories_all';
  const cached = getApiCache(cacheKey);
  if (cached) return res.json(cached);

  const categories = db.prepare(`
    SELECT c.*,
      (SELECT pi.image_path FROM products p2
       LEFT JOIN product_images pi ON p2.id = pi.product_id
       WHERE p2.category_id = c.id
          OR EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p2.id AND pc.category_id = c.id)
       ORDER BY p2.sort_order ASC, pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as preview_image
    FROM categories c
    ORDER BY c.sort_order, c.name
  `).all();

  // Dynamically calculate accurate item count (all flavors + standalone products, including multi-category links)
  for (const cat of categories) {
    const prods = db.prepare(`
      SELECT DISTINCT p.id FROM products p
      LEFT JOIN product_categories pc ON pc.product_id = p.id
      WHERE p.category_id = ? OR pc.category_id = ?
    `).all(cat.id, cat.id);
    let count = 0;
    for (const p of prods) {
      const flvCount = db.prepare('SELECT COUNT(*) as cnt FROM product_flavors WHERE product_id = ?').get(p.id).cnt;
      count += flvCount > 1 ? flvCount : 1;
    }
    cat.base_product_count = prods.length;
    cat.product_count = prods.length > 0 ? count : 0;
  }

  setApiCache(cacheKey, categories);
  res.json(categories);
});

app.get('/api/categories/:idOrSlug', (req, res) => {
  const rawParam = req.params.idOrSlug;
  const param = LEGACY_CATEGORY_ALIASES[String(rawParam).toLowerCase()] || rawParam;
  const cacheKey = `category_${param}`;
  const cached = getApiCache(cacheKey);
  if (cached) return res.json(cached);

  const category = db.prepare(
    'SELECT * FROM categories WHERE id = ? OR slug = ?'
  ).get(param, param);

  if (!category) return res.status(404).json({ error: 'Category not found' });

  const products = db.prepare(`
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
  `).all(category.id, category.id);

  const consolidatedProducts = [];
  for (const product of products) {
    const images = db.prepare(
      'SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id'
    ).all(product.id);
    const flavors = db.prepare(
      'SELECT id, flavor_name, color_code FROM product_flavors WHERE product_id = ? ORDER BY rowid'
    ).all(product.id);

    flavors.forEach((f, idx) => {
      if (flavors.length === 1) {
        f.image_path = product.primary_image || (images[0] ? images[0].image_path : null);
      } else {
        f.image_path = images[idx] ? images[idx].image_path : product.primary_image;
      }
    });

    consolidatedProducts.push({
      ...product,
      images,
      display_name: product.name,
      flavor_name: flavors[0] ? flavors[0].flavor_name : null,
      flavor_color: flavors[0] ? flavors[0].color_code : null,
      flavor_count: flavors.length,
      flavors
    });
  }

  const result = { ...category, product_count: consolidatedProducts.length, products: consolidatedProducts };
  setApiCache(cacheKey, result);
  res.json(result);
});

// ============================================================
// CATEGORY ROUTES - ADMIN
// ============================================================
app.post('/api/admin/categories', requireAuth, upload.single('image'), async (req, res) => {
  try {
    const { name, description, sort_order } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Category name is required' });
    }
    const cleanName = String(name).trim();
    const slug = slugify(cleanName);
    let image = null;

    if (req.file) {
      image = await processAndSaveImage(req.file);
    }

    const result = db.prepare(
      'INSERT INTO categories (name, slug, image, description, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(cleanName, slug, image, description || '', parseInt(sort_order, 10) || 0);

    res.json({ id: result.lastInsertRowid, slug, success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/admin/categories/:id', requireAuth, upload.single('image'), async (req, res) => {
  try {
    const { name, description, sort_order, remove_image } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Category name is required' });
    }
    const cleanName = String(name).trim();
    const slug = slugify(cleanName);
    const existing = db.prepare('SELECT image FROM categories WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });

    if (req.file) {
      const image = await processAndSaveImage(req.file);
      db.prepare(
        'UPDATE categories SET name=?, slug=?, image=?, description=?, sort_order=? WHERE id=?'
      ).run(cleanName, slug, image, description || '', parseInt(sort_order, 10) || 0, req.params.id);
      if (existing.image && existing.image !== image) safeDeleteUpload(existing.image);
    } else if (remove_image === '1' || remove_image === 'true') {
      db.prepare(
        'UPDATE categories SET name=?, slug=?, image=NULL, description=?, sort_order=? WHERE id=?'
      ).run(cleanName, slug, description || '', parseInt(sort_order, 10) || 0, req.params.id);
      if (existing.image) safeDeleteUpload(existing.image);
    } else {
      db.prepare(
        'UPDATE categories SET name=?, slug=?, description=?, sort_order=? WHERE id=?'
      ).run(cleanName, slug, description || '', parseInt(sort_order, 10) || 0, req.params.id);
    }

    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/admin/categories/:id', requireAuth, (req, res) => {
  try {
    const images = db.prepare(`
      SELECT pi.image_path FROM product_images pi
      INNER JOIN products p ON pi.product_id = p.id
      WHERE p.category_id = ?
    `).all(req.params.id);

    const cat = db.prepare('SELECT image FROM categories WHERE id = ?').get(req.params.id);

    db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);

    images.forEach(img => safeDeleteUpload(img.image_path));
    if (cat && cat.image) safeDeleteUpload(cat.image);

    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ============================================================
// PRODUCT ROUTES - PUBLIC
// ============================================================
app.get('/api/products', (req, res) => {
  const cacheKey = `products_${JSON.stringify(req.query)}`;
  const cached = getApiCache(cacheKey);
  if (cached) return res.json(cached);

  const { category_id, featured, hero, search, limit } = req.query;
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
  if (featured === 'true') { query += ' AND (p.is_featured = 1 OR p.is_new = 1 OR UPPER(COALESCE(p.badge_text, "")) = "NEW")'; }
  if (hero === 'true') { query += ' AND p.is_hero = 1'; }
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
    query += ' ORDER BY (CASE WHEN (p.is_new = 1 OR UPPER(COALESCE(p.badge_text, "")) = "NEW") THEN 0 ELSE 1 END), p.sort_order, p.name';
  } else {
    query += ' ORDER BY p.sort_order, p.name';
  }
  if (limit) { query += ' LIMIT ?'; params.push(Math.max(1, parseInt(limit, 10) || 20)); }

  const products = db.prepare(query).all(...params);
  for (const p of products) {
    attachProductCategories(p);
    p.images = db.prepare('SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id').all(p.id);
    p.flavors = db.prepare('SELECT id, flavor_name, color_code FROM product_flavors WHERE product_id = ? ORDER BY rowid').all(p.id);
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

  setApiCache(cacheKey, products);
  res.json(products);
});

app.get('/api/products/:idOrSlug', (req, res) => {
  const rawParam = req.params.idOrSlug;
  const param = LEGACY_PRODUCT_ALIASES[String(rawParam).toLowerCase()] || rawParam;
  const cacheKey = `product_${param}`;
  const cached = getApiCache(cacheKey);
  if (cached) return res.json(cached);

  const product = db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.id = ? OR p.slug = ?
  `).get(param, param);

  if (!product) return res.status(404).json({ error: 'Product not found' });

  attachProductCategories(product);

  product.images = db.prepare(
    'SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, id'
  ).all(product.id);

  product.specs = db.prepare(
    'SELECT * FROM product_specs WHERE product_id = ? ORDER BY sort_order'
  ).all(product.id);

  if (product.nutrition_facts && typeof product.nutrition_facts === 'string') {
    try {
      product.nutrition_facts = JSON.parse(product.nutrition_facts);
    } catch (e) {
      product.nutrition_facts = null;
    }
  } else {
    product.nutrition_facts = null;
  }

  product.flavors = db.prepare(
    'SELECT * FROM product_flavors WHERE product_id = ? ORDER BY rowid'
  ).all(product.id);

  // Related products (same category, excluding current)
  product.related = db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug,
      (SELECT pi.image_path FROM product_images pi
       WHERE pi.product_id = p.id
       ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.category_id = ? AND p.id != ?
    ORDER BY p.sort_order, p.id LIMIT 4
  `).all(product.category_id, product.id);

  for (const rel of product.related) {
    rel.images = db.prepare('SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id').all(rel.id);
    rel.flavors = db.prepare('SELECT id, flavor_name, color_code FROM product_flavors WHERE product_id = ? ORDER BY rowid').all(rel.id);
    rel.flavors.forEach((f, idx) => {
      if (rel.flavors.length === 1) {
        f.image_path = rel.primary_image || (rel.images[0] ? rel.images[0].image_path : null);
      } else {
        f.image_path = rel.images[idx] ? rel.images[idx].image_path : rel.primary_image;
      }
    });
  }

  setApiCache(cacheKey, product);
  res.json(product);
});

// ============================================================
// PRODUCT ROUTES - ADMIN
// ============================================================
app.post('/api/admin/products', requireAuth, upload.array('images', 15), async (req, res) => {
  try {
    const {
      name, category_id, extra_category_ids, category_ids, description, short_description,
      weight, servings, ingredients, usage_instructions,
      sort_order, is_featured, is_hero, is_new, badge_text, badge_color,
      specs, nutrition_facts, flavors, primary_index, image_scales
    } = req.body;

    if (!name || !String(name).trim() || !category_id) {
      return res.status(400).json({ error: 'Product name and category are required' });
    }

    const cleanName = String(name).trim().toUpperCase();
    const flavorsArr = flavors ? JSON.parse(flavors) : [];
    const firstFlavorSlug = (Array.isArray(flavorsArr) && flavorsArr[0] && flavorsArr[0].name)
      ? slugify(flavorsArr[0].name)
      : '';
    const baseSlug = slugify(cleanName) || `product-${Date.now()}`;
    let slug = baseSlug;
    if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
      slug = firstFlavorSlug ? `${baseSlug}-${firstFlavorSlug}` : baseSlug;
      let suffix = 2;
      while (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
        slug = `${firstFlavorSlug ? `${baseSlug}-${firstFlavorSlug}` : baseSlug}-${suffix++}`;
      }
    }
    const cleanBadgeColor = sanitizeHexColor(badge_color, null);

    // Save uploaded photos before the synchronous database write
    const savedNewPaths = [];
    if (req.files && req.files.length > 0) {
      for (const file of req.files) {
        savedNewPaths.push(await processAndSaveImage(file));
      }
    }

    const parsedNf = sanitizeNutritionFacts(nutrition_facts);
    const specsArr = parsedNf.provided && parsedNf.data
      ? flattenNutritionToSpecs(parsedNf.data)
      : (specs ? JSON.parse(specs) : []);
    const nutritionJson = parsedNf.provided && parsedNf.data ? JSON.stringify(parsedNf.data) : null;
    const primaryIdx = Math.max(0, parseInt(primary_index, 10) || 0);

    const createTx = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO products (name, slug, category_id, description, short_description,
          weight, servings, ingredients, usage_instructions, nutrition_facts, sort_order, is_featured, is_hero, is_new, badge_text, badge_color)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        cleanName, slug, category_id, description || '', short_description || '',
        weight || '', servings || '', ingredients || '', usage_instructions || '', nutritionJson,
        parseInt(sort_order, 10) || 0,
        (is_featured === '1' || is_featured === 1 || is_featured === true || is_featured === 'true') ? 1 : 0,
        (is_hero === '1' || is_hero === 1 || is_hero === true || is_hero === 'true') ? 1 : 0,
        (is_new === '1' || is_new === 1 || is_new === true || is_new === 'true') ? 1 : 0,
        badge_text ? String(badge_text).trim() : null,
        cleanBadgeColor
      );

      const productId = result.lastInsertRowid;
      syncProductCategories(productId, category_id, extra_category_ids !== undefined ? extra_category_ids : category_ids);

      if (savedNewPaths.length > 0) {
        const effectivePrimary = primaryIdx < savedNewPaths.length ? primaryIdx : 0;
        let createScales = [];
        try { createScales = JSON.parse(image_scales || '[]'); } catch (e) { createScales = []; }
        const insertImage = db.prepare(
          'INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)'
        );
        savedNewPaths.forEach((imgPath, i) => {
          insertImage.run(productId, imgPath, i === effectivePrimary ? 1 : 0, i, parseImageScale(createScales[i]));
        });
      }

      if (Array.isArray(specsArr) && specsArr.length > 0) {
        const insertSpec = db.prepare(
          'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)'
        );
        specsArr.forEach((spec, i) => {
          if (spec && spec.name && spec.value) {
            insertSpec.run(productId, String(spec.name).trim(), String(spec.value).trim(), i);
          }
        });
      }

      if (Array.isArray(flavorsArr) && flavorsArr.length > 0) {
        const insertFlavor = db.prepare(
          'INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)'
        );
        flavorsArr.forEach(flavor => {
          if (flavor && flavor.name) {
            insertFlavor.run(
              productId,
              String(flavor.name).trim(),
              sanitizeHexColor(flavor.color, '#10b981')
            );
          }
        });
      }

      return productId;
    });

    const productId = createTx();
    res.json({ id: productId, slug, success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/admin/products/:id', requireAuth, upload.array('images', 15), async (req, res) => {
  try {
    const productId = req.params.id;
    const existingProd = db.prepare('SELECT id, slug, category_id FROM products WHERE id = ?').get(productId);
    if (!existingProd) return res.status(404).json({ error: 'Product not found' });

    const {
      name, category_id, extra_category_ids, category_ids, description, short_description,
      weight, servings, ingredients, usage_instructions,
      sort_order, is_featured, is_hero, is_new, badge_text, badge_color,
      specs, nutrition_facts, flavors, keep_images, image_order, primary_index
    } = req.body;

    if (!name || !String(name).trim() || !category_id) {
      return res.status(400).json({ error: 'Product name and category are required' });
    }

    const cleanName = String(name).trim().toUpperCase();
    const slug = existingProd.slug || slugify(cleanName);
    const cleanBadgeColor = sanitizeHexColor(badge_color, null);

    // Save uploaded photos before the synchronous database write
    const savedNewPaths = [];
    if (req.files && req.files.length > 0) {
      for (const file of req.files) {
        savedNewPaths.push(await processAndSaveImage(file));
      }
    }

    const removedPaths = [];

    const updateTx = db.transaction(() => {
      db.prepare(`
        UPDATE products SET name=?, slug=?, category_id=?, description=?, short_description=?,
          weight=?, servings=?, ingredients=?, usage_instructions=?, sort_order=?, is_featured=?,
          is_hero=?, is_new=?, badge_text=?, badge_color=?
        WHERE id=?
      `).run(
        cleanName, slug, category_id, description || '', short_description || '',
        weight || '', servings || '', ingredients || '', usage_instructions || '',
        parseInt(sort_order, 10) || 0,
        (is_featured === '1' || is_featured === 1 || is_featured === true || is_featured === 'true') ? 1 : 0,
        (is_hero === '1' || is_hero === 1 || is_hero === true || is_hero === 'true') ? 1 : 0,
        (is_new === '1' || is_new === 1 || is_new === true || is_new === 'true') ? 1 : 0,
        badge_text ? String(badge_text).trim() : null,
        cleanBadgeColor,
        productId
      );

      if (extra_category_ids !== undefined || category_ids !== undefined) {
        syncProductCategories(productId, category_id, extra_category_ids !== undefined ? extra_category_ids : category_ids);
      } else {
        if (Number(existingProd.category_id) !== Number(category_id)) {
          db.prepare('DELETE FROM product_categories WHERE product_id = ? AND category_id = ?').run(productId, existingProd.category_id);
        }
        db.prepare('INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)').run(productId, category_id);
      }

      // Handle image updates + unified reordering
      if (image_order !== undefined || keep_images !== undefined || savedNewPaths.length > 0) {
        const currentImages = db.prepare(
          'SELECT id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id = ? ORDER BY sort_order, id'
        ).all(productId);
        const currentById = new Map(currentImages.map(img => [Number(img.id), img]));

        let finalImageList = [];

        if (image_order !== undefined) {
          const orderSpec = JSON.parse(image_order || '[]');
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

          // Append any uploaded files not explicitly listed in image_order
          savedNewPaths.forEach((p, idx) => {
            if (!usedNewIdx.has(idx)) {
              finalImageList.push({ existingId: null, image_path: p, wasPrimary: false, scale: 1 });
            }
          });
        } else {
          // Legacy fallback: keep_images + append new uploads
          const keepIds = keep_images !== undefined
            ? new Set(JSON.parse(keep_images || '[]').map(Number))
            : new Set(currentImages.map(img => Number(img.id)));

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

        // Determine deleted image paths for post-transaction cleanup
        const retainedPaths = new Set(finalImageList.map(i => i.image_path));
        currentImages.forEach(img => {
          if (!retainedPaths.has(img.image_path)) {
            removedPaths.push(img.image_path);
          }
        });

        // Determine primary image index (guaranteed valid if finalImageList.length > 0)
        let targetPrimaryIdx = -1;
        if (primary_index !== undefined && primary_index !== '') {
          const parsedPrimary = parseInt(primary_index, 10);
          if (!isNaN(parsedPrimary) && parsedPrimary >= 0 && parsedPrimary < finalImageList.length) {
            targetPrimaryIdx = parsedPrimary;
          }
        }
        if (targetPrimaryIdx === -1) {
          targetPrimaryIdx = finalImageList.findIndex(item => item.wasPrimary);
        }
        if (targetPrimaryIdx === -1 && finalImageList.length > 0) {
          targetPrimaryIdx = 0;
        }

        // Replace product_images cleanly in exact sort_order 0..N-1
        db.prepare('DELETE FROM product_images WHERE product_id = ?').run(productId);
        const insertImg = db.prepare(
          'INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)'
        );
        finalImageList.forEach((item, idx) => {
          insertImg.run(productId, item.image_path, idx === targetPrimaryIdx ? 1 : 0, idx, parseImageScale(item.scale));
        });
      }

      // Update Nutrition Facts tables & sync flat product_specs
      const parsedNf = sanitizeNutritionFacts(nutrition_facts);
      if (parsedNf.provided) {
        const nfJson = parsedNf.data ? JSON.stringify(parsedNf.data) : null;
        db.prepare('UPDATE products SET nutrition_facts = ? WHERE id = ?').run(nfJson, productId);
        const derivedSpecs = parsedNf.data ? flattenNutritionToSpecs(parsedNf.data) : [];
        db.prepare('DELETE FROM product_specs WHERE product_id = ?').run(productId);
        if (derivedSpecs.length > 0) {
          const insertSpec = db.prepare(
            'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)'
          );
          derivedSpecs.forEach((spec, i) => {
            insertSpec.run(productId, spec.name, spec.value, i);
          });
        }
      } else if (specs !== undefined) {
        const prevSpecs = db.prepare(
          'SELECT spec_name, spec_value FROM product_specs WHERE product_id = ? ORDER BY sort_order'
        ).all(productId);
        const nextSpecs = specs ? JSON.parse(specs) : [];
        const cleanNextSpecs = Array.isArray(nextSpecs)
          ? nextSpecs
              .filter(spec => spec && spec.name && spec.value)
              .map(spec => ({ name: String(spec.name).trim(), value: String(spec.value).trim() }))
          : [];
        const specsChanged = prevSpecs.length !== cleanNextSpecs.length || prevSpecs.some((row, idx) =>
          row.spec_name !== cleanNextSpecs[idx].name || row.spec_value !== cleanNextSpecs[idx].value
        );

        db.prepare('DELETE FROM product_specs WHERE product_id = ?').run(productId);
        if (cleanNextSpecs.length > 0) {
          const insertSpec = db.prepare(
            'INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)'
          );
          cleanNextSpecs.forEach((spec, i) => {
            insertSpec.run(productId, spec.name, spec.value, i);
          });
        }
        if (specsChanged) {
          db.prepare('UPDATE products SET nutrition_facts = NULL WHERE id = ?').run(productId);
        }
      }

      // Update flavors
      if (flavors !== undefined) {
        db.prepare('DELETE FROM product_flavors WHERE product_id = ?').run(productId);
        if (flavors) {
          const flavorsArr = JSON.parse(flavors);
          const insertFlavor = db.prepare(
            'INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)'
          );
          flavorsArr.forEach(flavor => {
            if (flavor && flavor.name) {
              insertFlavor.run(
                productId,
                String(flavor.name).trim(),
                sanitizeHexColor(flavor.color, '#10b981')
              );
            }
          });
        }
      }
    });

    updateTx();
    removedPaths.forEach(p => safeDeleteUpload(p));

    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/admin/products/:id/primary-image/:imageId', requireAuth, (req, res) => {
  const tx = db.transaction(() => {
    db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(req.params.id);
    const updated = db.prepare('UPDATE product_images SET is_primary = 1 WHERE id = ? AND product_id = ?')
      .run(req.params.imageId, req.params.id);
    if (updated.changes === 0) {
      const first = db.prepare('SELECT id FROM product_images WHERE product_id = ? ORDER BY sort_order, id LIMIT 1').get(req.params.id);
      if (first) db.prepare('UPDATE product_images SET is_primary = 1 WHERE id = ?').run(first.id);
    }
  });
  tx();
  res.json({ success: true });
});

app.patch('/api/admin/products/:id/quick', requireAuth, (req, res) => {
  try {
    const productId = req.params.id;
    const existing = db.prepare('SELECT id, is_featured, is_hero, is_new, sort_order FROM products WHERE id = ?').get(productId);
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const toFlag = (val, fallback) => {
      if (val === undefined) return fallback;
      return (val === 1 || val === true || val === '1' || val === 'true') ? 1 : 0;
    };

    const nextFeatured = toFlag(req.body?.is_featured, existing.is_featured);
    const nextHero = toFlag(req.body?.is_hero, existing.is_hero);
    const nextNew = toFlag(req.body?.is_new, existing.is_new);
    const nextOrder = req.body?.sort_order !== undefined
      ? Math.max(0, parseInt(req.body.sort_order, 10) || 0)
      : existing.sort_order;

    db.prepare('UPDATE products SET is_featured = ?, is_hero = ?, is_new = ?, sort_order = ? WHERE id = ?')
      .run(nextFeatured, nextHero, nextNew, nextOrder, productId);

    res.json({
      success: true,
      is_featured: nextFeatured,
      is_hero: nextHero,
      is_new: nextNew,
      sort_order: nextOrder
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/admin/products/:id/duplicate', requireAuth, (req, res) => {
  try {
    const source = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!source) return res.status(404).json({ error: 'Product not found' });

    const sourceImages = db.prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, id').all(source.id);
    const sourceSpecs = db.prepare('SELECT * FROM product_specs WHERE product_id = ? ORDER BY sort_order').all(source.id);
    const sourceFlavors = db.prepare('SELECT * FROM product_flavors WHERE product_id = ? ORDER BY rowid').all(source.id);

    const newName = `${String(source.name || '').toUpperCase()} (COPY)`;
    let baseSlug = slugify(newName) || `product-${Date.now()}`;
    let newSlug = baseSlug;
    let suffix = 2;
    while (db.prepare('SELECT id FROM products WHERE slug = ?').get(newSlug)) {
      newSlug = `${baseSlug}-${suffix++}`;
    }

    // Clone image files on disk so future deletes never break either product
    const clonedImages = sourceImages.map(img => {
      let clonedPath = img.image_path;
      if (img.image_path && img.image_path.startsWith('/uploads/')) {
        const srcFull = path.resolve(__dirname, '.' + img.image_path);
        if (srcFull.startsWith(path.resolve(uploadsDir) + path.sep) && fs.existsSync(srcFull)) {
          const ext = path.extname(srcFull) || '.png';
          const freshName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
          fs.copyFileSync(srcFull, path.join(uploadsDir, freshName));
          clonedPath = '/uploads/' + freshName;
        }
      }
      return { ...img, image_path: clonedPath };
    });

    const cloneTx = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO products (name, slug, category_id, description, short_description,
          weight, servings, ingredients, usage_instructions, nutrition_facts, sort_order,
          is_featured, is_hero, is_new, badge_text, badge_color)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        newName, newSlug, source.category_id, source.description || '', source.short_description || '',
        source.weight || '', source.servings || '', source.ingredients || '', source.usage_instructions || '',
        source.nutrition_facts || null, (Number(source.sort_order) || 0) + 1,
        0, 0, source.is_new || 0, source.badge_text || null, source.badge_color || null
      );
      const newId = result.lastInsertRowid;

      const sourceCatIds = db.prepare('SELECT category_id FROM product_categories WHERE product_id = ?').all(source.id).map(r => r.category_id);
      syncProductCategories(newId, source.category_id, sourceCatIds);

      const insImg = db.prepare('INSERT INTO product_images (product_id, image_path, is_primary, sort_order, display_scale) VALUES (?, ?, ?, ?, ?)');
      clonedImages.forEach((img, idx) => {
        insImg.run(newId, img.image_path, img.is_primary ? 1 : 0, idx, parseImageScale(img.display_scale));
      });

      const insSpec = db.prepare('INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order) VALUES (?, ?, ?, ?)');
      sourceSpecs.forEach((s, idx) => insSpec.run(newId, s.spec_name, s.spec_value, idx));

      const insFlavor = db.prepare('INSERT INTO product_flavors (product_id, flavor_name, color_code) VALUES (?, ?, ?)');
      sourceFlavors.forEach(f => insFlavor.run(newId, f.flavor_name, f.color_code || '#10b981'));

      return newId;
    });

    const newId = cloneTx();
    res.json({ id: newId, slug: newSlug, name: newName, success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/admin/products/:id', requireAuth, (req, res) => {
  try {
    const images = db.prepare('SELECT image_path FROM product_images WHERE product_id = ?').all(req.params.id);
    db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
    images.forEach(img => safeDeleteUpload(img.image_path));
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ============================================================
// ADMIN STATS
// ============================================================
app.get('/api/admin/stats', requireAuth, (req, res) => {
  const categories = db.prepare('SELECT COUNT(*) as count FROM categories').get()?.count || 0;
  const products = db.prepare('SELECT COUNT(*) as count FROM products').get()?.count || 0;
  const flavors = db.prepare('SELECT COUNT(*) as count FROM product_flavors').get()?.count || 0;
  const images = db.prepare('SELECT COUNT(*) as count FROM product_images').get()?.count || 0;
  const heroCount = db.prepare('SELECT COUNT(*) as count FROM products WHERE is_hero = 1').get()?.count || 0;
  const featuredCount = db.prepare('SELECT COUNT(*) as count FROM products WHERE is_featured = 1').get()?.count || 0;
  const nutritionReadyCount = db.prepare("SELECT COUNT(*) as count FROM products WHERE nutrition_facts IS NOT NULL AND TRIM(nutrition_facts) != ''").get()?.count || 0;
  const inquiries = db.prepare('SELECT COUNT(*) as count FROM inquiries').get()?.count || 0;
  const unreadInquiries = db.prepare("SELECT COUNT(*) as count FROM inquiries WHERE status = 'unread'").get()?.count || 0;

  const recentProducts = db.prepare(`
    SELECT p.id, p.name, p.created_at, p.weight, p.servings, c.name as category_name,
      (SELECT pi.image_path FROM product_images pi
       WHERE pi.product_id = p.id
       ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) as primary_image
    FROM products p LEFT JOIN categories c ON p.category_id = c.id
    ORDER BY p.id DESC LIMIT 6
  `).all();

  const recentInquiries = db.prepare(`
    SELECT id, name, email, phone, company, message, created_at, status
    FROM inquiries
    ORDER BY created_at DESC LIMIT 5
  `).all();

  res.json({
    categories, products, flavors, images, heroCount, featuredCount,
    nutritionReadyCount, inquiries, unreadInquiries, recentProducts, recentInquiries
  });
});

// ============================================================
// INQUIRIES & MESSAGES
// ============================================================
app.post('/api/inquiries', inquiryLimiter, (req, res) => {
  try {
    const { name, phone, email, company, message } = req.body || {};
    if (!name || !email || !message) {
      return res.status(400).json({ error: 'Name, email, and message are required' });
    }
    const cleanName = String(name).trim().slice(0, 150);
    const cleanEmail = String(email).trim().slice(0, 200);
    const cleanPhone = phone ? String(phone).trim().slice(0, 60) : null;
    const cleanCompany = company ? String(company).trim().slice(0, 150) : null;
    const cleanMessage = String(message).trim().slice(0, 5000);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }

    const stmt = db.prepare(`
      INSERT INTO inquiries (name, phone, email, company, message)
      VALUES (?, ?, ?, ?, ?)
    `);
    const result = stmt.run(cleanName, cleanPhone, cleanEmail, cleanCompany, cleanMessage);
    res.json({ success: true, id: result.lastInsertRowid });
  } catch (err) {
    console.error('Error saving inquiry:', err);
    res.status(500).json({ error: 'Failed to save inquiry' });
  }
});

app.get('/api/admin/inquiries', requireAuth, (req, res) => {
  const inquiries = db.prepare('SELECT * FROM inquiries ORDER BY created_at DESC').all();
  res.json(inquiries);
});

app.put('/api/admin/inquiries/mark-all-read', requireAuth, (req, res) => {
  db.prepare("UPDATE inquiries SET status = 'read' WHERE status = 'unread'").run();
  res.json({ success: true });
});

app.put('/api/admin/inquiries/:id/status', requireAuth, (req, res) => {
  const { status } = req.body || {};
  if (!['unread', 'read', 'replied'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  db.prepare('UPDATE inquiries SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/inquiries/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM inquiries WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ============================================================
// SITE SETTINGS
// ============================================================
app.get('/api/settings', (req, res) => {
  const cacheKey = 'site_settings';
  const cached = getApiCache(cacheKey);
  if (cached) return res.json(cached);

  const settings = {};
  db.prepare('SELECT * FROM site_settings').all().forEach(row => {
    settings[row.key] = row.value;
  });
  setApiCache(cacheKey, settings);
  res.json(settings);
});

function normalizeInstagramSetting(raw) {
  if (raw === null || raw === undefined) return '';
  let val = String(raw).trim();
  if (!val || val === '#') return '';
  const urlMatch = val.match(/^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (urlMatch && urlMatch[1]) val = urlMatch[1];
  val = val.replace(/^@+/, '').replace(/\/+$/, '').trim();
  return val ? `@${val}` : '';
}

app.put('/api/admin/settings', requireAuth, (req, res) => {
  const allowedKeys = new Set([
    'site_name', 'site_tagline', 'site_description',
    'contact_email', 'contact_phone', 'instagram', 'facebook', 'twitter'
  ]);
  const upsert = db.prepare('INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)');
  const transaction = db.transaction((settings) => {
    Object.entries(settings || {}).forEach(([key, value]) => {
      if (allowedKeys.has(key)) {
        const cleanVal = key === 'instagram'
          ? normalizeInstagramSetting(value)
          : (value === null || value === undefined ? '' : String(value).trim());
        upsert.run(key, cleanVal);
      }
    });
  });
  transaction(req.body);
  res.json({ success: true });
});

// ============================================================
// PAGE ROUTES (Serve HTML pages)
// ============================================================
const staticPages = ['products', 'about', 'contact'];
staticPages.forEach(page => {
  app.get(`/${page}`, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', `${page}.html`));
  });
});

// Admin routes
app.get('/admin/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin', 'login.html'));
});

// Return JSON 404 for any unmatched /api/* route instead of hanging
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Catch all - serve index.html for frontend routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============================================================
// ERROR HANDLER
// ============================================================
app.use((err, req, res, next) => {
  console.error('Server error:', err.message || err);
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err && /Only JPG|Invalid or corrupt image/i.test(err.message || '')) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: 'Internal server error' });
});

// ============================================================
// START SERVER
// ============================================================
async function startServer() {
  db = await createDatabase();
  db.pragma('foreign_keys = ON');

  // Create tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      image TEXT,
      description TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      category_id INTEGER NOT NULL,
      description TEXT,
      short_description TEXT,
      weight TEXT,
      servings TEXT,
      ingredients TEXT,
      usage_instructions TEXT,
      nutrition_facts TEXT,
      sort_order INTEGER DEFAULT 0,
      is_featured BOOLEAN DEFAULT 0,
      is_hero INTEGER DEFAULT 0,
      is_new BOOLEAN DEFAULT 0,
      badge_text TEXT,
      badge_color TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_specs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      spec_name TEXT NOT NULL,
      spec_value TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_flavors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      flavor_name TEXT NOT NULL,
      color_code TEXT DEFAULT '#10b981',
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      image_path TEXT NOT NULL,
      is_primary BOOLEAN DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      display_scale REAL DEFAULT 1,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_categories (
      product_id INTEGER NOT NULL,
      category_id INTEGER NOT NULL,
      PRIMARY KEY (product_id, category_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT NOT NULL,
      company TEXT,
      message TEXT NOT NULL,
      status TEXT DEFAULT 'unread',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Ensure new columns exist on existing databases
  try { db.exec('ALTER TABLE products ADD COLUMN is_new BOOLEAN DEFAULT 0;'); } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN badge_text TEXT;'); } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN badge_color TEXT;'); } catch (e) {}
  try {
    db.exec('ALTER TABLE products ADD COLUMN is_hero INTEGER DEFAULT 0');
    db.exec('UPDATE products SET is_hero = 1 WHERE is_featured = 1');
  } catch (e) {}
  try { db.exec('ALTER TABLE product_images ADD COLUMN display_scale REAL DEFAULT 1'); } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN nutrition_facts TEXT;'); } catch (e) {}

  // High performance SQLite indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
    CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured);
    CREATE INDEX IF NOT EXISTS idx_products_sort ON products(sort_order);
    CREATE INDEX IF NOT EXISTS idx_product_flavors_product ON product_flavors(product_id);
    CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id);
    CREATE INDEX IF NOT EXISTS idx_product_specs_product ON product_specs(product_id);
    CREATE INDEX IF NOT EXISTS idx_product_categories_cat ON product_categories(category_id);
    CREATE INDEX IF NOT EXISTS idx_inquiries_status ON inquiries(status);
    CREATE INDEX IF NOT EXISTS idx_inquiries_created ON inquiries(created_at);
  `);

  try {
    db.exec('INSERT OR IGNORE INTO product_categories (product_id, category_id) SELECT id, category_id FROM products WHERE category_id IS NOT NULL;');
  } catch (e) {}

  try { db.exec('CREATE INDEX IF NOT EXISTS idx_products_hero ON products(is_hero)'); } catch (e) {}

  // Create default admin user only on initial setup
  const adminExists = db.prepare('SELECT id FROM admin_users WHERE username = ?').get('admin');
  if (!adminExists) {
    const initialPass = process.env.ADMIN_INITIAL_PASSWORD || 'admin123';
    const hash = bcrypt.hashSync(initialPass, 10);
    db.prepare('INSERT INTO admin_users (username, password) VALUES (?, ?)').run('admin', hash);
    console.log('Initialized admin account (username: admin). Please change the default password in Settings.');
  }

  // Default site settings
  const defaultSettings = {
    site_name: 'Island Nutrition',
    site_tagline: 'Fuel Your Paradise',
    site_description: 'Quality supplements crafted in Sweden for peak performance. Fuel your paradise with lab-tested, Halal-suitable sports nutrition.',
    contact_email: 'info@island-nutrition.co',
    contact_phone: '',
    instagram: '@island_nutrition',
    facebook: 'https://www.facebook.com/island_nutrition/',
    twitter: ''
  };

  const insertSetting = db.prepare('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)');
  const seedSettingsTx = db.transaction(() => {
    Object.entries(defaultSettings).forEach(([key, value]) => {
      insertSetting.run(key, value);
    });
  });
  seedSettingsTx();

  // Seed sample products & categories if empty
  await seedInitialData(db);

  app.listen(PORT, () => {
    console.log('');
    console.log('  ================================================');
    console.log('   Island Nutrition Server');
    console.log(`   Running on http://localhost:${PORT}`);
    console.log('  ================================================');
    console.log(`  Website:     http://localhost:${PORT}`);
    console.log(`  Admin Panel: http://localhost:${PORT}/admin/login.html`);
    console.log('');
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
});
