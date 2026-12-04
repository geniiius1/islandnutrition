const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const adminDir = path.join(root, 'admin_ui');
const outFile = path.join(root, 'worker', 'admin_assets.js');

fs.mkdirSync(path.dirname(outFile), { recursive: true });

const assets = {
  loginHtml: fs.readFileSync(path.join(adminDir, 'login.html'), 'utf8'),
  indexHtml: fs.readFileSync(path.join(adminDir, 'index.html'), 'utf8'),
  adminCss: fs.readFileSync(path.join(adminDir, 'css', 'admin.css'), 'utf8'),
  adminJs: fs.readFileSync(path.join(adminDir, 'js', 'admin.js'), 'utf8')
};

const content = `// Auto-generated from admin_ui/* by scripts/build-cf-assets.js — do not edit directly.
export const ADMIN_ASSETS = ${JSON.stringify(assets)};
`;

fs.writeFileSync(outFile, content, 'utf8');
console.log(`Bundled admin_ui/ assets -> worker/admin_assets.js (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`);

