/**
 * Export local SQLite catalog (data/island_nutrition.sqlite) + full-res original photos (uploads/)
 * into Cloudflare D1-compatible SQL files:
 *   - cloudflare/seed_data.sql
 *   - cloudflare/seed_uploads/part_01.sql .. part_NN.sql (chunked <= 65 KB/statement for D1 remote limits)
 *
 * Security: Admin password is NEVER hardcoded. Provide via ADMIN_INITIAL_PASSWORD env var.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const initSqlJs = require('sql.js');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'island_nutrition.sqlite');
const UPLOADS_DIR = path.join(ROOT, 'uploads');
const OUT_DIR = path.join(ROOT, 'cloudflare');
const OUT_DATA_SQL = path.join(OUT_DIR, 'seed_data.sql');
const OUT_UPLOADS_DIR = path.join(OUT_DIR, 'seed_uploads');

// 48 KiB raw (divisible by 3) -> 64 KiB base64 -> well under D1's 100 KB SQL statement limit
const CHUNK_RAW_BYTES = 49152;
const MAX_PART_FILE_BYTES = 900 * 1024;

function sqlLit(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function hashPasswordPbkdf2(password, iterations = 100000) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(String(password), salt, iterations, 32, 'sha256');
  return `pbkdf2$${iterations}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function detectMime(buf, filename) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'application/octet-stream';
}

function queryAll(db, sql) {
  const stmt = db.prepare(sql);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function makeInsert(table, columns, row) {
  const colsSql = columns.join(', ');
  const valsSql = columns.map(c => sqlLit(row[c])).join(', ');
  return `INSERT INTO ${table} (${colsSql}) VALUES (${valsSql});`;
}

async function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error(`Error: Local database not found at ${DB_PATH}. Start server.js once first.`);
    process.exit(1);
  }

  const adminPass = process.env.ADMIN_INITIAL_PASSWORD || '';
  if (!adminPass) {
    console.error('Error: Set ADMIN_INITIAL_PASSWORD in your environment before exporting to D1.');
    console.error('Example (PowerShell): $env:ADMIN_INITIAL_PASSWORD="your-password"; node scripts/export-to-d1.js');
    process.exit(1);
  }
  const skipVerify = process.argv.includes('--skip-verify');

  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));

  const categories = queryAll(db, 'SELECT id, name, slug, image, description, sort_order, created_at FROM categories ORDER BY id');
  const products = queryAll(db, 'SELECT id, name, slug, category_id, description, short_description, weight, servings, ingredients, usage_instructions, nutrition_facts, sort_order, is_featured, is_hero, is_new, badge_text, badge_color, created_at FROM products WHERE category_id IN (SELECT id FROM categories) ORDER BY id');
  const specs = queryAll(db, 'SELECT id, product_id, spec_name, spec_value, sort_order FROM product_specs WHERE product_id IN (SELECT id FROM products) ORDER BY id');
  const flavors = queryAll(db, 'SELECT id, product_id, flavor_name, color_code FROM product_flavors WHERE product_id IN (SELECT id FROM products) ORDER BY id');
  const images = queryAll(db, 'SELECT id, product_id, image_path, is_primary, sort_order, display_scale FROM product_images WHERE product_id IN (SELECT id FROM products) ORDER BY id');
  const prodCats = queryAll(db, 'SELECT product_id, category_id FROM product_categories WHERE product_id IN (SELECT id FROM products) AND category_id IN (SELECT id FROM categories) ORDER BY product_id, category_id');
  const settings = queryAll(db, 'SELECT key, value FROM site_settings ORDER BY key');
  const inquiries = queryAll(db, 'SELECT id, name, phone, email, company, message, status, created_at FROM inquiries ORDER BY id');
  const admins = queryAll(db, 'SELECT id, username, password, totp_enabled, totp_secret, totp_backup_codes, created_at FROM admin_users ORDER BY id');

  if (admins.length === 0) {
    console.error('Error: No admin user found in local SQLite database.');
    process.exit(1);
  }

  // Convert bcrypt admin password hash to edge-native PBKDF2-SHA256 (< 0.5ms CPU on Cloudflare Workers)
  const exportedAdmins = admins.map(u => {
    if (!skipVerify && u.password && String(u.password).startsWith('$2')) {
      const ok = bcrypt.compareSync(adminPass, u.password);
      if (!ok) {
        console.error(`Error: ADMIN_INITIAL_PASSWORD does not match local SQLite password for "${u.username}".`);
        console.error('Pass the current admin password (or --skip-verify to set a fresh password).');
        process.exit(1);
      }
    }
    return {
      id: u.id,
      username: u.username,
      password: hashPasswordPbkdf2(adminPass),
      totp_enabled: u.totp_enabled || 0,
      totp_secret: u.totp_secret || null,
      totp_backup_codes: null,
      created_at: u.created_at
    };
  });

  // Build seed_data.sql (no PRAGMA, no BEGIN/COMMIT — 100% compatible with remote D1 execute)
  const lines = [
    '-- Auto-generated Island Nutrition D1 seed data (DO NOT COMMIT — contains admin password hash)',
    'DELETE FROM product_categories;',
    'DELETE FROM product_specs;',
    'DELETE FROM product_flavors;',
    'DELETE FROM product_images;',
    'DELETE FROM products;',
    'DELETE FROM categories;',
    'DELETE FROM inquiries;',
    'DELETE FROM admin_users;',
    'DELETE FROM admin_sessions;',
    'DELETE FROM admin_lockouts;',
    'DELETE FROM admin_audit_logs;',
    "DELETE FROM site_settings WHERE key != '_cf_session_secret';",
    ''
  ];

  const catCols = ['id', 'name', 'slug', 'image', 'description', 'sort_order', 'created_at'];
  categories.forEach(r => lines.push(makeInsert('categories', catCols, r)));

  const prodCols = [
    'id', 'name', 'slug', 'category_id', 'description', 'short_description',
    'weight', 'servings', 'ingredients', 'usage_instructions', 'nutrition_facts',
    'sort_order', 'is_featured', 'is_hero', 'is_new', 'badge_text', 'badge_color', 'created_at'
  ];
  products.forEach(r => lines.push(makeInsert('products', prodCols, r)));

  const specCols = ['id', 'product_id', 'spec_name', 'spec_value', 'sort_order'];
  specs.forEach(r => lines.push(makeInsert('product_specs', specCols, r)));

  const flvCols = ['id', 'product_id', 'flavor_name', 'color_code'];
  flavors.forEach(r => lines.push(makeInsert('product_flavors', flvCols, r)));

  const imgCols = ['id', 'product_id', 'image_path', 'is_primary', 'sort_order', 'display_scale'];
  images.forEach(r => lines.push(makeInsert('product_images', imgCols, r)));

  const pcCols = ['product_id', 'category_id'];
  prodCats.forEach(r => lines.push(makeInsert('product_categories', pcCols, r)));

  settings.forEach(r => {
    if (r.key === '_cf_session_secret') return;
    lines.push(`INSERT OR REPLACE INTO site_settings (key, value) VALUES (${sqlLit(r.key)}, ${sqlLit(r.value)});`);
  });

  const inqCols = ['id', 'name', 'phone', 'email', 'company', 'message', 'status', 'created_at'];
  inquiries.forEach(r => lines.push(makeInsert('inquiries', inqCols, r)));

  const adminCols = ['id', 'username', 'password', 'totp_enabled', 'totp_secret', 'totp_backup_codes', 'created_at'];
  exportedAdmins.forEach(r => lines.push(makeInsert('admin_users', adminCols, r)));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_DATA_SQL, lines.join('\n') + '\n', 'utf8');

  // Export referenced /uploads/* photos chunked into D1-safe SQL files (<= 65 KB per statement)
  const referencedFiles = new Set();
  for (const img of images) {
    if (img.image_path && img.image_path.startsWith('/uploads/')) {
      referencedFiles.add(img.image_path.slice('/uploads/'.length));
    }
  }
  for (const cat of categories) {
    if (cat.image && cat.image.startsWith('/uploads/')) {
      referencedFiles.add(cat.image.slice('/uploads/'.length));
    }
  }

  fs.rmSync(OUT_UPLOADS_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_UPLOADS_DIR, { recursive: true });

  let partNum = 1;
  let partLines = [
    '-- Auto-generated chunked full-resolution upload seed for Cloudflare D1',
    'DELETE FROM uploaded_file_chunks;',
    'DELETE FROM uploaded_files;'
  ];
  let partBytes = Buffer.byteLength(partLines.join('\n'));
  let totalRawBytes = 0;
  let totalFilesExported = 0;

  const flushPart = () => {
    if (partLines.length === 0) return;
    const fname = `part_${String(partNum).padStart(2, '0')}.sql`;
    fs.writeFileSync(path.join(OUT_UPLOADS_DIR, fname), partLines.join('\n') + '\n', 'utf8');
    partNum++;
    partLines = [];
    partBytes = 0;
  };

  for (const filename of [...referencedFiles].sort()) {
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      console.warn(`Warning: Missing referenced upload ${filename}`);
      continue;
    }
    const buf = fs.readFileSync(fullPath);
    const mime = detectMime(buf, filename);
    const chunkCount = Math.max(1, Math.ceil(buf.length / CHUNK_RAW_BYTES));
    totalRawBytes += buf.length;
    totalFilesExported++;

    const fileStmts = [
      `INSERT INTO uploaded_files (filename, content_type, size, chunk_count) VALUES (${sqlLit(filename)}, ${sqlLit(mime)}, ${buf.length}, ${chunkCount});`
    ];
    for (let idx = 0; idx < chunkCount; idx++) {
      const slice = buf.subarray(idx * CHUNK_RAW_BYTES, Math.min((idx + 1) * CHUNK_RAW_BYTES, buf.length));
      const b64 = slice.toString('base64');
      fileStmts.push(
        `INSERT INTO uploaded_file_chunks (filename, chunk_index, data_b64) VALUES (${sqlLit(filename)}, ${idx}, '${b64}');`
      );
    }

    for (const stmt of fileStmts) {
      const stmtBytes = Buffer.byteLength(stmt) + 1;
      if (partLines.length > 0 && partBytes + stmtBytes > MAX_PART_FILE_BYTES) {
        flushPart();
      }
      partLines.push(stmt);
      partBytes += stmtBytes;
    }
  }
  flushPart();

  const totalParts = partNum - 1;
  db.close();

  console.log('Exported local SQLite catalog & full-res photos for Cloudflare D1:');
  console.log(`  - Categories: ${categories.length}, Products: ${products.length}, Specs: ${specs.length}, Flavors: ${flavors.length}, Images: ${images.length}`);
  console.log(`  - Admin accounts converted to PBKDF2-SHA256: ${exportedAdmins.map(a => a.username).join(', ')}`);
  console.log(`  - Catalog SQL: cloudflare/seed_data.sql (${(fs.statSync(OUT_DATA_SQL).size / 1024).toFixed(1)} KB)`);
  console.log(`  - Upload SQL:  ${totalFilesExported} original photos (${(totalRawBytes / (1024 * 1024)).toFixed(2)} MB raw) -> ${totalParts} D1-safe SQL files in cloudflare/seed_uploads/`);
}

main().catch(err => {
  console.error('Export failed:', err);
  process.exit(1);
});
