/**
 * ISLAND NUTRITION - END-TO-END QUALITY & REGRESSION SUITE
 * Verifies HTTP routes, SSR, the productsDetails catalog, original photo bytes,
 * visual card/gallery cleanliness, admin auth, and inquiry validation.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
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
  assert(home.headers['x-content-type-options'] === 'nosniff', 'X-Content-Type-Options: nosniff header set');
  assert(home.headers['x-frame-options'] === 'SAMEORIGIN', 'X-Frame-Options: SAMEORIGIN header set');
  assert(home.text.includes('href="/product.html?slug=whey-x3-chocolate-muffin"'), 'Hero Slide 1 links to Whey X3 Chocolate Muffin');
  assert(!home.text.includes('href="#"'), 'Zero dead href="#" links on Home page');

  const robots = await request('/robots.txt');
  assert(robots.status === 200 && robots.text.includes('Disallow: /admin/'), '/robots.txt serves crawl rules');

  const sitemap = await request('/sitemap.xml');
  assert(sitemap.status === 200 && sitemap.text.includes('product.html?id='), '/sitemap.xml lists product URLs');

  const choco = (await request('/api/products/whey-x3-chocolate-muffin')).json;
  const caramel = (await request('/api/products/whey-x3-salted-caramel')).json;
  const vanilla = (await request('/api/products/whey-x3-vanilla-swirl')).json;

  const ssrChoco = await request(`/product.html?id=${choco.id}`);
  assert(ssrChoco.status === 200, 'Chocolate Muffin product page returns 200');
  assert(ssrChoco.text.includes('Whey X3 Chocolate Muffin - Island Nutrition'), 'SSR title uses the Chocolate Muffin product name');
  assert(ssrChoco.text.includes('application/ld+json'), 'SSR injects Schema.org Product JSON-LD');

  const legacySlug = await request('/product.html?slug=whey-x3');
  assert(legacySlug.status === 301 && legacySlug.headers.location === `/product.html?id=${choco.id}`, 'Legacy slug ?slug=whey-x3 redirects to Chocolate Muffin');

  // 2. productsDetails catalog
  console.log('\n[2] Catalog from productsDetails');
  const prodsRes = await request('/api/products');
  const catsRes = await request('/api/categories');
  assert(prodsRes.status === 200 && Array.isArray(prodsRes.json), 'GET /api/products returns JSON array');
  assert(prodsRes.json.length === 27, `Catalog has the 27 productsDetails entries (got ${prodsRes.json.length})`);
  assert(catsRes.status === 200 && catsRes.json.length === 7, `Catalog has 7 categories (got ${catsRes.json?.length})`);

  assert(choco && choco.flavors.length === 1 && choco.flavors[0].flavor_name === 'Chocolate Muffin', 'Chocolate Muffin is its own product');
  assert(choco.ingredients.includes('Whey Complex') && choco.usage_instructions.includes('30 g'), 'Chocolate Muffin keeps ingredients and usage from its text file');
  assert(choco.specs.length >= 5, `Chocolate Muffin nutrition specs were imported (got ${choco.specs.length})`);
  assert(caramel && caramel.flavors[0].flavor_name === 'Salted Caramel' && caramel.id !== choco.id, 'Salted Caramel is a separate product');
  assert(vanilla && vanilla.flavors[0].flavor_name === 'Vanilla Swirl' && vanilla.id !== choco.id, 'Vanilla Swirl is a separate product');
  assert(!serverJsHasSharp(), 'Server no longer compresses or re-encodes uploaded photos');

  // 3. Original photo bytes
  console.log('\n[3] Original photo bytes');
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
  const chocoImage = (choco.images || []).find(img => img.is_primary) || choco.images[0];
  const chocoDisk = fs.readFileSync(path.join(__dirname, '.' + chocoImage.image_path));
  const chocoSource = fs.readFileSync(path.join(__dirname, 'productsDetails', 'Chocolate Muffin Protein.png'));
  assert(
    chocoImage.image_path.endsWith('.png') && chocoDisk.length === chocoSource.length
      && crypto.createHash('sha256').update(chocoDisk).digest('hex') === crypto.createHash('sha256').update(chocoSource).digest('hex'),
    'Chocolate Muffin photo is the original PNG, byte for byte'
  );

  // 4. Visual Cleanliness Regression Check
  console.log('\n[4] Card & Gallery Visual Cleanliness Check');
  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'js', 'app.js'), 'utf8');
  assert(!appJs.includes('product-card-desc'), 'Product cards have zero description text (.product-card-desc removed)');
  assert(!appJs.includes('product-card-flavors'), 'Product cards have zero bottom flavor row (+2 more removed)');
  assert(!appJs.includes('gallery-counter'), 'Product detail gallery has zero 1/3 image counter pill (.gallery-counter removed)');

  // 5. Site Settings, Customer Inquiries & Admin Protection
  console.log('\n[5] Inquiries, Site Settings & Admin CMS Round-Trip');
  const settings = (await request('/api/settings')).json;
  assert(settings.contact_email === 'info@island-nutrition.co' && settings.instagram === '', 'Site settings have clean email and zero placeholder "#" links');

  const unauthAdminHtml = await request('/admin/index.html');
  assert(unauthAdminHtml.status === 302 && unauthAdminHtml.headers.location === '/admin/login.html', 'Unauthenticated /admin/index.html redirects to /admin/login.html');

  const unauthStats = await request('/api/admin/stats');
  assert(unauthStats.status === 401, 'Unauthenticated /api/admin/stats returns 401');

  const badInquiry = await request('/api/inquiries', {
    method: 'POST',
    body: { name: 'Test', email: 'not-an-email', message: 'Hi' }
  });
  assert(badInquiry.status === 400, 'POST /api/inquiries rejects malformed email address');

  const goodInquiry = await request('/api/inquiries', {
    method: 'POST',
    body: { name: 'Automated Suite', email: 'qa@island-nutrition.co', phone: '+46700000000', company: 'QA Lab', message: '[Product Information] E2E verification test' }
  });
  assert(goodInquiry.status === 200 && goodInquiry.json?.id, 'POST /api/inquiries stores valid inquiry');

  // Login to clean up test inquiry and verify Admin stats
  const loginRes = await request('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: process.env.ADMIN_INITIAL_PASSWORD || 'admin123' }
  });
  assert(loginRes.status === 200 && loginRes.json?.success, 'POST /api/admin/login authenticates admin');
  const cookie = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');

  const adminStats = await request('/api/admin/stats', { headers: { Cookie: cookie } });
  assert(adminStats.status === 200 && adminStats.json?.products === 27, 'Authenticated /api/admin/stats reports 27 products');

  const delInq = await request(`/api/admin/inquiries/${goodInquiry.json.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookie }
  });
  assert(delInq.status === 200, 'Cleaned up E2E test inquiry via DELETE /api/admin/inquiries/:id');

  console.log('\n' + '━'.repeat(68));
  console.log(`Result: ${passed} passed, ${failed} failed`);
  console.log('━'.repeat(68) + '\n');
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
