/**
 * Seeds Cloudflare D1 (either --local or --remote) with schema.sql, seed_data.sql,
 * and every chunked upload file in cloudflare/seed_uploads/.
 *
 * Usage:
 *   node scripts/seed-d1.js --local
 *   node scripts/seed-d1.js --remote
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DB_NAME = 'island-nutrition-db';
const CF_DIR = path.join(ROOT, 'cloudflare');
const SCHEMA_SQL = path.join(CF_DIR, 'schema.sql');
const DATA_SQL = path.join(CF_DIR, 'seed_data.sql');
const UPLOADS_SQL_DIR = path.join(CF_DIR, 'seed_uploads');

const isRemote = process.argv.includes('--remote');
const isLocal = process.argv.includes('--local') || !isRemote;
const modeFlag = isRemote ? '--remote' : '--local';

if (!fs.existsSync(SCHEMA_SQL)) {
  console.error('Missing cloudflare/schema.sql');
  process.exit(1);
}
if (!fs.existsSync(DATA_SQL)) {
  console.error('Missing cloudflare/seed_data.sql — run scripts/export-to-d1.js first.');
  process.exit(1);
}

const files = [SCHEMA_SQL, DATA_SQL];
if (fs.existsSync(UPLOADS_SQL_DIR)) {
  const parts = fs.readdirSync(UPLOADS_SQL_DIR)
    .filter(f => /^part_\d+\.sql$/i.test(f))
    .sort()
    .map(f => path.join(UPLOADS_SQL_DIR, f));
  files.push(...parts);
}

const wranglerJs = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

console.log(`Seeding Cloudflare D1 (${DB_NAME}, ${modeFlag}) with ${files.length} SQL files...`);

for (let i = 0; i < files.length; i++) {
  const rel = path.relative(ROOT, files[i]);
  process.stdout.write(`  [${i + 1}/${files.length}] ${rel} ... `);
  const res = spawnSync(
    process.execPath,
    [wranglerJs, 'd1', 'execute', DB_NAME, modeFlag, '--yes', `--file=${rel}`],
    {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  if (res.status !== 0) {
    console.log('FAILED');
    console.error(res.stdout || '');
    console.error(res.stderr || '');
    process.exit(res.status || 1);
  }
  console.log('OK');
}

console.log(`Done! Seeded ${DB_NAME} (${modeFlag}) cleanly.`);

