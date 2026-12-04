/**
 * ISLAND NUTRITION - END-TO-END QUALITY & REGRESSION SUITE
 * Verifies HTTP routes, SSR, the productsDetails catalog, original photo bytes,
 * visual card/gallery cleanliness, admin auth, and inquiry validation.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generateTotpCode } = require('./security');

const BASE_URL = process.env.TEST_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
let passed = 0;
let failed = 0;

function serverJsHasSharp() {
  const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const seedJs = fs.readFileSync(path.join(__dirname, 'seed.js'), 'utf8');
  return /require\(['"]sharp['"]\)/.test(serverJs + seedJs)
    || fs.existsSync(path.join(__dirname, 'normalize_all_images.js'));
}

function assert(cond, label, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

function request(urlPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, BASE_URL);
    const opts = {
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers: { ...headers }
    };
    let payload = null;
    if (body !== null) {
      if (Buffer.isBuffer(body) || typeof body === 'string') {
        payload = body;
      } else {
        payload = JSON.stringify(body);
        opts.headers['Content-Type'] = opts.headers['Content-Type'] || 'application/json';
      }
      opts.headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json, raw });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function run() {
  console.log('\n🏝️  Island Nutrition - End-to-End Verification Suite');
  console.log('━'.repeat(68));

  // 1. Security Headers, SEO & Static Pages
  console.log('\n[1] Security Headers, SEO & SSR Product Pages');
  const home = await request('/');
  assert(home.status === 200, 'Home page (/) returns 200 OK');
  assert(home.text.includes('data-theme="dark"') && home.text.includes('in_theme_v2'), 'Default theme mode is Dark across fresh and returning browsers');
  assert(
    home.text.includes('rel="canonical" href="https://island-nutrition.co/"')
      && home.text.includes('https://island-nutrition.co/uploads/product_whey-x3-chocolate-muffin.png')
      && home.text.includes('"@type": "Organization"'),
    'Home page includes canonical URL, absolute og:image, and Organization/WebSite JSON-LD'
  );
  assert(home.headers['x-content-type-options'] === 'nosniff', 'X-Content-Type-Options: nosniff header set');
  assert(home.headers['x-frame-options'] === 'SAMEORIGIN', 'X-Frame-Options: SAMEORIGIN header set');
  const health = await request('/health');
  assert(health.status === 200 && health.json?.status === 'ok' && health.json?.db === 'ready', 'GET /health reports server & SQLite ready');
  const aboutPage = await request('/about.html');
  assert(aboutPage.status === 200 && aboutPage.text.includes('data-dynamic-stat="categories">8<'), 'About page shows accurate 8 Categories with live stat sync');
  assert(home.text.includes('href="/product.html?slug=whey-x3-chocolate-muffin"'), 'Hero Slide 1 links to Whey X3 Chocolate Muffin');
  assert(home.text.includes('hero-bg-video') && home.text.includes('/assets/video/hero-gym-desktop.mp4'), 'Home hero embeds optimized adaptive background video');
  assert(!home.text.includes('hero-video-toggle'), 'Hero video has zero play/pause toggle button');
  assert(
    home.text.includes('footer-social-circles')
      && home.text.includes('fa-facebook-f')
      && home.text.includes('fa-instagram')
      && home.text.includes('https://www.instagram.com/island_nutrition/'),
    'Footer renders outlined circular Facebook and Instagram buttons above email'
  );
  assert(!home.text.includes('href="#"'), 'Zero dead href="#" links on Home page');

  const deskVid = await request('/assets/video/hero-gym-desktop.mp4', { headers: { Range: 'bytes=0-1023' } });
  const mobVid = await request('/assets/video/hero-gym-mobile.mp4', { headers: { Range: 'bytes=0-1023' } });
  const posterImg = await request('/assets/video/hero-gym-poster.webp');
  assert(
    (deskVid.status === 206 || deskVid.status === 200) && (mobVid.status === 206 || mobVid.status === 200) && posterImg.status === 200,
    'Optimized hero desktop MP4, mobile MP4, and WebP poster stream with HTTP Range support'
  );

  const robots = await request('/robots.txt');
  assert(robots.status === 200 && robots.text.includes('Disallow: /api/') && !robots.text.includes('/admin/'), '/robots.txt serves crawl rules without advertising admin URL');

  const sitemap = await request('/sitemap.xml');
  assert(sitemap.status === 200 && sitemap.text.includes('product.html?id='), '/sitemap.xml lists product URLs');

  const choco = (await request('/api/products/whey-x3-chocolate-muffin')).json;
  const caramel = (await request('/api/products/whey-x3-salted-caramel')).json;
  const vanilla = (await request('/api/products/whey-x3-vanilla-swirl')).json;

  const ssrChoco = await request(`/product.html?id=${choco.id}`);
  assert(ssrChoco.status === 200, 'Chocolate Muffin product page returns 200');
  assert(ssrChoco.text.includes('WHEY X3 PROTEIN COMPLEX (Chocolate Muffin) - Island Nutrition'), 'SSR title uses WHEY X3 PROTEIN COMPLEX with flavor disambiguation');
  assert(ssrChoco.text.includes('application/ld+json'), 'SSR injects Schema.org Product JSON-LD');

  const legacySlug = await request('/product.html?slug=whey-x3');
  assert(legacySlug.status === 301 && legacySlug.headers.location === `/product.html?id=${choco.id}`, 'Legacy slug ?slug=whey-x3 redirects to Chocolate Muffin');

  const missingProd = await request('/product.html?slug=definitely-missing-product-xyz');
  const missingCat = await request('/category.html?slug=definitely-missing-category-xyz');
  assert(missingProd.status === 404 && missingCat.status === 404, 'Nonexistent product & category URLs return true HTTP 404 (no soft-404)');

  // 2. productsDetails catalog
  console.log('\n[2] Catalog from productsDetails');
  const prodsRes = await request('/api/products');
  const catsRes = await request('/api/categories');
  assert(prodsRes.status === 200 && Array.isArray(prodsRes.json), 'GET /api/products returns JSON array');
  assert(prodsRes.json.length === 27, `Catalog has the 27 productsDetails entries (got ${prodsRes.json.length})`);
  assert(catsRes.status === 200 && catsRes.json.length === 8, `Catalog has 8 categories (got ${catsRes.json?.length})`);

  // Verify category updates: Fat Burner, Performance Enhancer / PWO, Gainer, Vitamins & Minerals
  const fatBurnerCat = (await request('/api/categories/fat-burner')).json;
  const pwoCat = (await request('/api/categories/performance-enhancer-pwo')).json;
  const gainerCat = (await request('/api/categories/gainer')).json;
  const vitaminsCat = (await request('/api/categories/vitamins-minerals')).json;
  const fatBurnerSlugs = (fatBurnerCat?.products || []).map(p => p.slug).sort();
  const pwoSlugs = (pwoCat?.products || []).map(p => p.slug).sort();
  const vitSlugs = (vitaminsCat?.products || []).map(p => p.slug);
  assert(
    fatBurnerCat && fatBurnerCat.name === 'Fat Burner'
      && JSON.stringify(fatBurnerSlugs) === JSON.stringify(['cla', 'l-carnitine-synephrine', 'x-shred']),
    `Fat Burner category has X-SHRED, L-CARNITINE + SYNEPHRINE, and CLA (got ${fatBurnerSlugs.join(', ')})`
  );
  assert(
    pwoCat && pwoCat.name === 'Performance Enhancer / PWO'
      && JSON.stringify(pwoSlugs) === JSON.stringify(['pwo-x7-tropical', 'pwo-x7-watermelon', 'testo-power', 'x-shred']),
    `Performance Enhancer / PWO category has PWO X7 (x2), X-SHRED, and TESTO POWER (got ${pwoSlugs.join(', ')})`
  );
  const pwoQueryRes = await request(`/api/products?category_id=${pwoCat.id}`);
  assert(
    pwoQueryRes.status === 200 && pwoQueryRes.json.length === 4 && pwoQueryRes.json.some(p => p.slug === 'x-shred'),
    `GET /api/products?category_id=${pwoCat.id} returns all 4 Performance Enhancer / PWO products including X-SHRED`
  );
  assert(
    gainerCat && gainerCat.name === 'Gainer' && (gainerCat.products || []).length === 3,
    `Gainer category renamed cleanly with 3 X-GAINER products (got ${gainerCat?.name}, ${gainerCat?.products?.length})`
  );
  assert(
    vitaminsCat && vitaminsCat.name === 'Vitamins & Minerals'
      && !vitSlugs.includes('l-carnitine-synephrine') && !vitSlugs.includes('cla') && !vitSlugs.includes('testo-power')
      && vitSlugs.length === 7,
    `Vitamins & Minerals excludes L-CARNITINE, CLA, and TESTO POWER (${vitSlugs.length} products remaining)`
  );
  const legacyPwoCat = await request('/api/categories/pre-workout');
  const legacyGainerCat = await request('/api/categories/mass-gainer');
  assert(
    legacyPwoCat.status === 200 && legacyPwoCat.json?.slug === 'performance-enhancer-pwo'
      && legacyGainerCat.status === 200 && legacyGainerCat.json?.slug === 'gainer',
    'Legacy category slugs (pre-workout, mass-gainer) resolve cleanly'
  );

  assert(choco && choco.flavors.length === 1 && choco.flavors[0].flavor_name === 'Chocolate Muffin', 'Chocolate Muffin is its own product');
  assert(choco.ingredients.includes('Whey Complex') && choco.usage_instructions.includes('30 g'), 'Chocolate Muffin keeps ingredients and usage from its text file');
  assert(choco.specs.length >= 5, `Chocolate Muffin nutrition specs were imported (got ${choco.specs.length})`);
  assert(choco.nutrition_facts && Array.isArray(choco.nutrition_facts.tables) && choco.nutrition_facts.tables.length === 1, 'Chocolate Muffin returns structured Nutrition Facts label data');
  assert(choco.nutrition_facts.tableStyle === 'horizontal' && choco.nutrition_facts.tables[0].style === 'horizontal', 'Whey X3 preserves horizontal-rule label table design');
  assert(choco.name === 'WHEY X3 PROTEIN COMPLEX' && choco.nutrition_facts.quickGuide.length === 3, 'Whey X3 is named WHEY X3 PROTEIN COMPLEX and includes 3-step quick-guide icons');
  const amino = (await request('/api/products/amino-electrolytes-pineapple')).json;
  assert(amino && amino.name === 'AMINO ELECTROLYTES EAA & BCAA', 'Amino Electrolytes is named AMINO ELECTROLYTES EAA & BCAA');
  const gainer = (await request('/api/products/gainer-chocolate')).json;
  const gainerStraw = (await request('/api/products/gainer-strawberry-raspberry')).json;
  const gainerVan = (await request('/api/products/gainer-vanilla-pear')).json;
  assert(gainer && gainer.nutrition_facts && gainer.nutrition_facts.tables.length === 2, 'Gainer Chocolate returns both Nutritional Values and Active Ingredients tables');
  assert(gainer.nutrition_facts.tableStyle === 'grid', 'Gainer Chocolate preserves bordered grid label table design');
  assert(
    [gainer, gainerStraw, gainerVan].every(g => g?.nutrition_facts?.allergens === 'Contains MILK.' && !/gluten/i.test(g?.nutrition_facts?.allergens || '')),
    'All 3 Gainer products list ONLY "Contains MILK." in Nutrition Facts allergens (no Gluten)'
  );
  const pwoTrop = (await request('/api/products/pwo-x7-tropical')).json;
  const pwoWater = (await request('/api/products/pwo-x7-watermelon')).json;
  const getPwoB6Dri = (p) => {
    const row = p?.nutrition_facts?.tables?.[0]?.rows?.find(r => /vitamin\s*b6/i.test(r.name || ''));
    return row && Array.isArray(row.values) ? row.values[row.values.length - 1] : null;
  };
  assert(
    getPwoB6Dri(pwoTrop) === '108%' && getPwoB6Dri(pwoWater) === '108%'
      && !JSON.stringify(pwoTrop.specs).includes('54%') && !JSON.stringify(pwoWater.specs).includes('54%'),
    'Both PWO X7 products report Vitamin B6 % DRI/NRV as 108% (updated from 54%)'
  );
  const xshred = (await request('/api/products/x-shred')).json;
  assert(xshred && xshred.specs.length === 10, `X-Shred imports all 10 active ingredients including vitamins/minerals (got ${xshred?.specs?.length})`);
  assert(xshred && xshred.flavors[0] && xshred.flavors[0].flavor_name === 'Ice Tea Lime', 'X-Shred flavor matches printed label (Ice Tea Lime)');
  assert(
    Array.isArray(xshred?.category_slugs) && xshred.category_slugs.includes('fat-burner') && xshred.category_slugs.includes('performance-enhancer-pwo'),
    'X-SHRED belongs to both Fat Burner and Performance Enhancer / PWO without duplicating catalog count'
  );
  assert(caramel && caramel.flavors[0].flavor_name === 'Salted Caramel' && caramel.id !== choco.id, 'Salted Caramel is a separate product');
  assert(vanilla && vanilla.flavors[0].flavor_name === 'Vanilla Swirl' && vanilla.id !== choco.id, 'Vanilla Swirl is a separate product');
  assert(!serverJsHasSharp(), 'Server no longer compresses or re-encodes uploaded photos');

  // Verify ALL 27 products have ALL-CAPS packaging names with zero flavor words inside product.name
  let badNames = [];
  for (const p of prodsRes.json) {
    const flv = String(p.flavor_names || '').trim();
    if (p.name !== p.name.toUpperCase()) badNames.push(`${p.slug} not uppercase (${p.name})`);
    if (flv && p.name.toLowerCase().includes(flv.toLowerCase())) badNames.push(`${p.slug} includes flavor (${p.name})`);
  }
  assert(badNames.length === 0, `All 27 product names are ALL CAPS without flavor (${badNames.length ? badNames.join(', ') : '27/27 clean'})`);

  // Verify ALL 27 products carry structured tables & quickGuide, with NO manufacturer/EAN/storage blocks
  let missingMeta = [];
  let unwantedOrigin = [];
  for (const p of prodsRes.json) {
    const full = (await request(`/api/products/${p.id}`)).json;
    const nf = full && full.nutrition_facts;
    if (!nf || !Array.isArray(nf.tables) || !nf.tables.length || !Array.isArray(nf.quickGuide) || !nf.quickGuide.length) {
      missingMeta.push(p.slug);
    }
    if (nf && (nf.ean || nf.manufacturer || nf.storageEn || nf.storageSv)) {
      unwantedOrigin.push(p.slug);
    }
    if (/13:E PROTEIN IMPORT|Storage:|Förvaring:|Keep out of reach of young children|Förvaras utom räckhåll/i.test(full.usage_instructions || '')) {
      unwantedOrigin.push(`${p.slug}(usage)`);
    }
  }
  assert(missingMeta.length === 0, `All 27 products have structured tables and quick-guide icons (${missingMeta.length ? 'missing: ' + missingMeta.join(', ') : '27/27 complete'})`);
  assert(unwantedOrigin.length === 0, `Zero products contain manufacturer, EAN, or Storage & Best Before blocks (${unwantedOrigin.length ? unwantedOrigin.join(', ') : '27/27 clean'})`);

  // 3. Original photo bytes from productImages
  console.log('\n[3] Original photo bytes (productImages)');
  const uniqueProductImgPaths = new Set();
  prodsRes.json.forEach(p => {
    if (p.primary_image) uniqueProductImgPaths.add(p.primary_image);
    (p.images || []).forEach(img => uniqueProductImgPaths.add(img.image_path));
  });

  let brokenCount = 0;
  for (const imgUrl of uniqueProductImgPaths) {
    const imgRes = await request(imgUrl);
    if (imgRes.status !== 200) brokenCount++;
  }
  assert(brokenCount === 0, `All ${uniqueProductImgPaths.size} referenced product images return HTTP 200 OK`);

  // Verify ALL 27 product images exist cleanly on disk (and byte-for-byte against productImages/ if present)
  const productImagesDir = path.join(__dirname, 'productImages');
  if (fs.existsSync(productImagesDir)) {
    const sourceHashes = new Map();
    for (const f of fs.readdirSync(productImagesDir)) {
      const buf = fs.readFileSync(path.join(productImagesDir, f));
      sourceHashes.set(crypto.createHash('sha256').update(buf).digest('hex'), f);
    }
    let unmatchedImages = [];
    for (const p of prodsRes.json) {
      const imgPath = p.primary_image;
      const diskBuf = fs.readFileSync(path.join(__dirname, '.' + imgPath));
      const hash = crypto.createHash('sha256').update(diskBuf).digest('hex');
      if (!sourceHashes.has(hash)) unmatchedImages.push(`${p.slug} (${imgPath})`);
    }
    assert(unmatchedImages.length === 0, `All 27 product photos match productImages/ byte-for-byte (${unmatchedImages.length ? 'mismatch: ' + unmatchedImages.join(', ') : '27/27 exact'})`);

    const chocoImage = (choco.images || []).find(img => img.is_primary) || choco.images[0];
    const chocoDisk = fs.readFileSync(path.join(__dirname, '.' + chocoImage.image_path));
    const chocoSource = fs.readFileSync(path.join(__dirname, 'productImages', 'Chocolate Muffin Protein.png'));
    assert(
      chocoImage.image_path.endsWith('.png') && chocoDisk.length === chocoSource.length
        && crypto.createHash('sha256').update(chocoDisk).digest('hex') === crypto.createHash('sha256').update(chocoSource).digest('hex'),
      'Chocolate Muffin photo matches productImages/Chocolate Muffin Protein.png byte-for-byte'
    );
  } else {
    let invalidDiskImgs = [];
    for (const p of prodsRes.json) {
      const fullPath = path.join(__dirname, '.' + p.primary_image);
      if (!fs.existsSync(fullPath)) {
        invalidDiskImgs.push(`${p.slug} (missing)`);
        continue;
      }
      const buf = fs.readFileSync(fullPath);
      const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      const isWebp = buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
      if ((!isPng && !isWebp) || buf.length < 50000) {
        invalidDiskImgs.push(`${p.slug} (invalid/small: ${buf.length}B)`);
      }
    }
    assert(invalidDiskImgs.length === 0, `All 27 uploaded product photos are valid full-resolution PNG/WebP files (${invalidDiskImgs.length ? invalidDiskImgs.join(', ') : '27/27 intact'})`);
  }

  // 4. Visual Cleanliness Regression Check
  console.log('\n[4] Card & Gallery Visual Cleanliness Check');
  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'js', 'app.js'), 'utf8');
  assert(!appJs.includes('product-card-desc'), 'Product cards have zero description text (.product-card-desc removed)');
  assert(!appJs.includes('product-card-flavors'), 'Product cards have zero bottom flavor row (+2 more removed)');
  assert(!appJs.includes('gallery-counter'), 'Product detail gallery has zero 1/3 image counter pill (.gallery-counter removed)');
  assert(!appJs.includes('nf-origin-bar') && !appJs.includes('usage-storage-card') && !appJs.includes('usage-origin-footer'), 'Storefront has zero quality-badge/manufacturer/EAN/storage footer blocks');

  // 5. Site Settings, Customer Inquiries & Hardened Admin Security
  console.log('\n[5] Inquiries, Site Settings & Hardened Admin Security');
  const settings = (await request('/api/settings')).json;
  assert(
    settings.contact_email === 'info@island-nutrition.co'
      && settings.instagram === '@island_nutrition'
      && Boolean(settings.facebook && settings.facebook.includes('facebook.com'))
      && settings.admin_path === undefined,
    'Public /api/settings exposes contact/social info without leaking admin_path'
  );

  // Stealth 404 on guessable admin probes
  const probeAdmin = await request('/admin/index.html');
  const probeLogin = await request('/admin/login.html');
  const probeAdminJs = await request('/admin/js/admin.js');
  const probeWp = await request('/wp-admin');
  assert(
    probeAdmin.status === 404 && probeLogin.status === 404 && probeAdminJs.status === 404 && probeWp.status === 404,
    'Legacy & guessable admin URLs (/admin/*, /wp-admin) return stealth 404'
  );

  const privatePortalRedirect = await request('/in-portal');
  assert(
    privatePortalRedirect.status === 302 && privatePortalRedirect.headers.location === '/in-portal/login',
    'Unauthenticated private portal (/in-portal) redirects to /in-portal/login'
  );

  const privateLoginHtml = await request('/in-portal/login');
  assert(
    privateLoginHtml.status === 200
      && String(privateLoginHtml.headers['x-robots-tag'] || '').includes('noindex')
      && !privateLoginHtml.text.includes('placeholder="admin"'),
    'Private login page serves with X-Robots-Tag: noindex and zero default username hint'
  );

  const unauthStats = await request('/api/admin/stats');
  assert(unauthStats.status === 401, 'Unauthenticated /api/admin/stats returns 401');

  const badInquiry = await request('/api/inquiries', {
    method: 'POST',
    body: { name: 'Test', email: 'not-an-email', message: 'Hi' }
  });
  assert(badInquiry.status === 400, 'POST /api/inquiries rejects malformed email address');

  const spamInquiry = await request('/api/inquiries', {
    method: 'POST',
    body: { name: 'Bot', email: 'bot@spam.test', message: 'Buy links', website: 'https://spam.example' }
  });
  assert(spamInquiry.status === 200 && spamInquiry.json?.success === true && !spamInquiry.json?.id, 'POST /api/inquiries silently drops honeypot bot submissions');

  const goodInquiry = await request('/api/inquiries', {
    method: 'POST',
    body: { name: 'Automated Suite', email: 'qa@island-nutrition.co', phone: '+46700000000', company: 'QA Lab', message: '[Product Information] E2E verification test' }
  });
  assert(goodInquiry.status === 200 && goodInquiry.json?.id, 'POST /api/inquiries stores valid inquiry');

  // Login to clean up test inquiry and verify Admin stats + CSRF + optional 2FA + custom portal path
  const adminUsername = process.env.TEST_ADMIN_USER || process.env.ADMIN_INITIAL_USERNAME || 'admin';
  const adminPassword = process.env.TEST_ADMIN_PASS || process.env.ADMIN_INITIAL_PASSWORD || 'admin123';
  const loginRes = await request('/api/admin/login', {
    method: 'POST',
    body: { username: adminUsername, password: adminPassword }
  });
  assert(loginRes.status === 200 && loginRes.json?.success && Boolean(loginRes.json?.csrfToken), 'POST /api/admin/login authenticates admin and issues per-session CSRF token');
  let cookie = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
  let csrfToken = loginRes.json?.csrfToken || '';
  const authHeaders = () => ({ Cookie: cookie, 'X-CSRF-Token': csrfToken });

  // Verify CSRF protection blocks mutating request without X-CSRF-Token
  const noCsrfRes = await request('/api/admin/inquiries/mark-all-read', {
    method: 'PUT',
    headers: { Cookie: cookie }
  });
  assert(noCsrfRes.status === 403, 'Mutating /api/admin/* without X-CSRF-Token is blocked with 403');

  const adminStats = await request('/api/admin/stats', { headers: { Cookie: cookie } });
  assert(
    adminStats.status === 200 && adminStats.json?.products === 27 && adminStats.json?.nutritionReadyCount === 27,
    'Authenticated /api/admin/stats reports 27 products and 27/27 nutrition labels ready'
  );

  const markAllReadRes = await request('/api/admin/inquiries/mark-all-read', {
    method: 'PUT',
    headers: authHeaders()
  });
  assert(markAllReadRes.status === 200 && markAllReadRes.json?.success, 'PUT /api/admin/inquiries/mark-all-read succeeds with CSRF token');

  // Verify Admin can update contact_email, instagram, and facebook and restore cleanly
  const updateSettingsRes = await request('/api/admin/settings', {
    method: 'PUT',
    headers: authHeaders(),
    body: { contact_email: 'qa-test@island-nutrition.co', instagram: 'island_nutrition_qa', facebook: 'https://www.facebook.com/island_nutrition_qa/' }
  });
  const updatedSettings = (await request('/api/settings')).json;
  assert(
    updateSettingsRes.status === 200
      && updatedSettings.contact_email === 'qa-test@island-nutrition.co'
      && updatedSettings.instagram === '@island_nutrition_qa'
      && updatedSettings.facebook === 'https://www.facebook.com/island_nutrition_qa/',
    'Admin PUT /api/admin/settings updates contact email, Instagram username, and Facebook link'
  );
  await request('/api/admin/settings', {
    method: 'PUT',
    headers: authHeaders(),
    body: { contact_email: 'info@island-nutrition.co', instagram: '@island_nutrition', facebook: 'https://www.facebook.com/island_nutrition/' }
  });

  // Optional 2FA full round-trip: setup -> enable -> challenge login -> verify TOTP -> disable
  const setup2fa = await request('/api/admin/2fa/setup', { method: 'POST', headers: authHeaders() });
  assert(
    setup2fa.status === 200 && Boolean(setup2fa.json?.secret) && /^data:image\/(png|svg\+xml);base64,/.test(String(setup2fa.json?.qrDataUrl || '')),
    'POST /api/admin/2fa/setup generates TOTP secret and local QR code'
  );
  const liveTotp = generateTotpCode(setup2fa.json.secret);
  const enable2fa = await request('/api/admin/2fa/enable', {
    method: 'POST',
    headers: authHeaders(),
    body: { code: liveTotp }
  });
  assert(
    enable2fa.status === 200 && enable2fa.json?.success && Array.isArray(enable2fa.json?.backupCodes) && enable2fa.json.backupCodes.length === 6,
    'POST /api/admin/2fa/enable activates optional 2FA and generates 6 recovery backup codes'
  );

  // Test fresh 2FA login challenge
  const login2faStep1 = await request('/api/admin/login', {
    method: 'POST',
    body: { username: adminUsername, password: adminPassword }
  });
  const pendingCookie = (login2faStep1.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
  assert(login2faStep1.status === 200 && login2faStep1.json?.requires2fa === true, 'Login with 2FA enabled returns requires2fa challenge');

  const blockedDuring2fa = await request('/api/admin/stats', { headers: { Cookie: pendingCookie } });
  assert(blockedDuring2fa.status === 401, 'Pending 2FA session cannot access protected /api/admin/* endpoints');

  const verify2faRes = await request('/api/admin/login/verify-2fa', {
    method: 'POST',
    headers: { Cookie: pendingCookie },
    body: { code: generateTotpCode(setup2fa.json.secret) }
  });
  assert(verify2faRes.status === 200 && verify2faRes.json?.success && Boolean(verify2faRes.json?.csrfToken), 'POST /api/admin/login/verify-2fa completes 2FA login cleanly');
  cookie = (verify2faRes.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
  csrfToken = verify2faRes.json?.csrfToken || '';

  const disable2fa = await request('/api/admin/2fa/disable', {
    method: 'POST',
    headers: authHeaders(),
    body: { currentPassword: adminPassword }
  });
  assert(disable2fa.status === 200 && disable2fa.json?.success, 'POST /api/admin/2fa/disable disables optional 2FA cleanly');

  // Custom private portal path round-trip
  const movePortal = await request('/api/admin/security/portal-path', {
    method: 'PUT',
    headers: authHeaders(),
    body: { adminPath: 'in-qa-vault', currentPassword: adminPassword }
  });
  const newPortalCheck = await request('/in-qa-vault/login');
  const oldPortalCheck = await request('/in-portal/login');
  assert(
    movePortal.status === 200 && movePortal.json?.adminBase === '/in-qa-vault'
      && newPortalCheck.status === 200 && oldPortalCheck.status === 200 /* catch-all serves index, not login */ && !oldPortalCheck.text.includes('login-credentials-form'),
    'Admin can live-change private portal URL path cleanly'
  );
  await request('/api/admin/security/portal-path', {
    method: 'PUT',
    headers: authHeaders(),
    body: { adminPath: 'in-portal', currentPassword: adminPassword }
  });

  // Security & Audit Log API check
  const secRes = await request('/api/admin/security', { headers: { Cookie: cookie } });
  assert(
    secRes.status === 200 && Array.isArray(secRes.json?.auditLogs) && secRes.json.auditLogs.length >= 3,
    `GET /api/admin/security returns live audit trail (${secRes.json?.auditLogs?.length || 0} events)`
  );

  const delInq = await request(`/api/admin/inquiries/${goodInquiry.json.id}`, {
    method: 'DELETE',
    headers: authHeaders()
  });
  assert(delInq.status === 200, 'Cleaned up E2E test inquiry via DELETE /api/admin/inquiries/:id');

  // 6. Admin Custom Nutrition Facts Table Creation & Update Round-Trip
  console.log('\n[6] Admin Nutrition Facts Table Builder API Round-Trip');
  const customNfCreate = {
    title: 'Nutrition Facts',
    subtitle: 'AKTIVA INGREDIENSER',
    tableStyle: 'grid',
    servingSize: '2 scoops (15 g)',
    ean: '9504000999999',
    allergens: 'Contains MILK',
    storageEn: 'Store cool and dry.',
    quickGuide: [
      { icon: 'scoop', label: '2 SCOOPS 15 g', detail: '2 SKOPOR' },
      { icon: 'workout', label: 'PRE-WORKOUT', detail: '30 MIN BEFORE' }
    ],
    tables: [{
      kind: 'active',
      style: 'grid',
      firstColumnLabel: 'Active Compound',
      heading: 'Custom Formula Matrix',
      headingSv: 'Anpassad Formel',
      columns: ['1 Scoop (7.5 g)', '2 Scoops (15 g)', '% DRI/NRV'],
      rows: [
        { name: 'L-Citrulline', nameSv: 'L-Citrullin', note: 'Pure', indent: 0, bold: true, isEnergy: false, highlight: true, values: ['3,000 mg', '6,000 mg', '—'] },
        { name: 'Vitamin B6', nameSv: 'Vitamin B6', note: '', indent: 0, bold: false, isEnergy: false, highlight: false, values: ['1.4 mg', '2.8 mg', '200%'] }
      ]
    }],
    footnotes: ['DRI/NRV = Nutrient Reference Value.']
  };

  const createCustomRes = await request('/api/admin/products', {
    method: 'POST',
    headers: authHeaders(),
    body: {
      name: 'QA Custom Table Product',
      category_id: catsRes.json[0].id,
      weight: '450 g',
      servings: '30',
      nutrition_facts: JSON.stringify(customNfCreate)
    }
  });
  assert(createCustomRes.status === 200 && createCustomRes.json?.id, 'POST /api/admin/products saves custom Nutrition Facts table');

  const createdId = createCustomRes.json?.id;
  if (createdId) {
    const fetchedCreated = (await request(`/api/products/${createdId}`)).json;
    assert(
      fetchedCreated?.nutrition_facts?.tables?.length === 1
        && fetchedCreated.nutrition_facts.tables[0].columns.length === 3
        && fetchedCreated.nutrition_facts.tables[0].rows[0].values[1] === '6,000 mg'
        && fetchedCreated.nutrition_facts.quickGuide.length === 2
        && fetchedCreated.specs.length === 2,
      'GET /api/products/:id returns saved 3-column table, quickGuide, and synced specs'
    );

    const updatedNf = {
      ...customNfCreate,
      tableStyle: 'horizontal',
      tables: [
        { ...customNfCreate.tables[0], style: 'horizontal' },
        {
          kind: 'nutrition',
          style: 'grid',
          firstColumnLabel: 'Nutrient',
          heading: 'Macros',
          headingSv: 'Näringsvärde',
          columns: ['Per Serving', 'Per 100 g'],
          rows: [{ name: 'Energy', nameSv: 'Energi', note: '', indent: 0, bold: true, isEnergy: true, highlight: false, values: ['120 kJ / 29 kcal', '800 kJ / 190 kcal'] }]
        }
      ]
    };

    const updateCustomRes = await request(`/api/admin/products/${createdId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: {
        name: 'QA Custom Table Product',
        category_id: catsRes.json[0].id,
        weight: '450 g',
        servings: '30',
        nutrition_facts: JSON.stringify(updatedNf)
      }
    });
    assert(updateCustomRes.status === 200 && updateCustomRes.json?.success, 'PUT /api/admin/products/:id updates multi-table Nutrition Facts cleanly');

    const fetchedUpdated = (await request(`/api/products/${createdId}`)).json;
    assert(
      fetchedUpdated?.nutrition_facts?.tables?.length === 2
        && fetchedUpdated.nutrition_facts.tables[0].style === 'horizontal'
        && fetchedUpdated.nutrition_facts.tables[1].style === 'grid'
        && fetchedUpdated.specs.length === 3,
      'Updated product returns both custom tables with independent styles and 3 synced specs'
    );

    const quickRes = await request(`/api/admin/products/${createdId}/quick`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: { is_hero: 1, is_featured: 1 }
    });
    assert(quickRes.status === 200 && quickRes.json?.is_hero === 1 && quickRes.json?.is_featured === 1, 'PATCH /api/admin/products/:id/quick toggles Hero & Featured flags');

    const dupRes = await request(`/api/admin/products/${createdId}/duplicate`, {
      method: 'POST',
      headers: authHeaders()
    });
    assert(dupRes.status === 200 && dupRes.json?.id && dupRes.json.id !== createdId, 'POST /api/admin/products/:id/duplicate clones product & tables');
    if (dupRes.json?.id) {
      const cloned = (await request(`/api/products/${dupRes.json.id}`)).json;
      assert(cloned?.nutrition_facts?.tables?.length === 2, 'Duplicated product preserves all custom Nutrition Facts tables');
      await request(`/api/admin/products/${dupRes.json.id}`, { method: 'DELETE', headers: authHeaders() });
    }

    const delCustomRes = await request(`/api/admin/products/${createdId}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    assert(delCustomRes.status === 200, 'Cleaned up QA Custom Table Product cleanly');
  }

  console.log('\n' + '━'.repeat(68));
  console.log(`Result: ${passed} passed, ${failed} failed`);
  console.log('━'.repeat(68) + '\n');
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
