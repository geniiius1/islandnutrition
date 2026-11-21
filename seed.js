const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sourceDir = path.join(__dirname, 'productsDetails');
const uploadsDir = path.join(__dirname, 'uploads');
const CATALOG_SOURCE = 'productsDetails-v1';

if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

function slugify(text) {
  return text.toString().toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

function fileHash(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/**
 * Copy a source photo byte-for-byte. No resize, re-encode, or quality change.
 */
function copyOriginalImage(sourceFilename, outputSlug) {
  const sourcePath = path.join(sourceDir, sourceFilename);
  if (!fs.existsSync(sourcePath)) {
    console.warn(`  ⚠ Source image not found: ${sourceFilename}`);
    return null;
  }
  const ext = path.extname(sourceFilename).toLowerCase() || '.png';
  const outputFilename = `product_${outputSlug}${ext}`;
  const outputPath = path.join(uploadsDir, outputFilename);
  fs.copyFileSync(sourcePath, outputPath);
  const sourceSize = fs.statSync(sourcePath).size;
  const outputSize = fs.statSync(outputPath).size;
  if (sourceSize !== outputSize) {
    throw new Error(`Image copy changed file size for ${sourceFilename}`);
  }
  console.log(`  ✓ ${sourceFilename} → ${outputFilename} (original ${sourceSize} bytes, unchanged)`);
  return `/uploads/${outputFilename}`;
}

const legacyDir = path.join(__dirname, 'legacyImages');

const LEGACY_IMAGES = {
  'GAINER_CHOCOLATE.txt': 'product_x-gainer-double-rich-chocolate.webp',
  'GAINER_STRAW.RASP.txt': 'product_x-gainer-strawberryraspberry.webp',
  'GAINER_VANILLA.PEAR.txt': 'product_x-gainer-vanilla-pear.webp',
  'PWOX7_TROPICAL_320x85.txt': 'product_pwox7-tropical.webp',
  'PWOX7_WATERMELON_320x85.txt': 'product_pwox7-watermelon.webp',
  'X-SHRED_320x85.txt': 'product_pwo_x-shred.webp'
};

function copyLegacyImage(filename) {
  const sourcePath = path.join(legacyDir, filename);
  if (!fs.existsSync(sourcePath)) {
    console.warn(`  ⚠ Previous product image not found: ${filename}`);
    return null;
  }
  const outputPath = path.join(uploadsDir, filename);
  fs.copyFileSync(sourcePath, outputPath);
  const sourceSize = fs.statSync(sourcePath).size;
  const outputSize = fs.statSync(outputPath).size;
  if (sourceSize !== outputSize) {
    throw new Error(`Image copy changed file size for ${filename}`);
  }
  console.log(`  ✓ restored ${filename} (${sourceSize} bytes, unchanged)`);
  return `/uploads/${filename}`;
}

const FLAVOR_COLORS = {
  'chocolate muffin': '#6b3a1f',
  'salted caramel': '#d97706',
  'vanilla swirl': '#f3e5c0',
  'vanilla pear': '#e7d3a1',
  chocolate: '#5c3317',
  'strawberry raspberry': '#e11d48',
  orange: '#f97316',
  watermelon: '#ef4444',
  unflavoured: '#94a3b8',
  mango: '#f4a261',
  pineapple: '#eab308',
  lemon: '#facc15',
  tropical: '#22c55e'
};

const IMAGE_MAP = {
  'AMINO_ELECTROLYTES_320x85.txt': ['Amino Electrolytes Pineapple.png'],
  'ARGININE_320x85.txt': ['Lemon Arginine.png'],
  'ASHWAGANDHA_150x71.txt': ['Ashwagandha.png'],
  'B_Complex_150x71.txt': ['B-Complex copy.png'],
  'CARNITINE_SYNEPHRINE_180x71.txt': ['L-CARNITINE copy.png'],
  'CLA_200x70.txt': ['CLA Softgel copy.png'],
  'COLLAGEN_320x85.txt': ['Collagen+ Mango.png'],
  'CREATINE_ORANGE_320x85.txt': ['Orange Creatine.png'],
  'CREATINE_PURE_320x110 (1).txt': ['Creatine pure.png'],
  'CREATINE_WATERMELON_320x85.txt': ['Watermelon Creatine.png'],
  'C_VITAMIN_180x71.txt': ['VITAMIN C copy.png'],
  'GABA_THEANINE_180x71.txt': ['GABA + L-Theanine.png'],
  'GAINER_CHOCOLATE.txt': [],
  'GAINER_STRAW.RASP.txt': [],
  'GAINER_VANILLA.PEAR.txt': [],
  'IN_D3_K2_145x54.txt': ['Premium Vitamin D3 + K2 Bottle.png'],
  'IN_WHEY_CHOCOLATE_MUFFIN.txt': ['Chocolate Muffin Protein.png'],
  'IN_WHEY_SALTED_CARAMEL.txt': ['Salted Caramel Whey Protein.png'],
  'IN_WHEY_VANILLA_SWIRL.txt': ['Vanilla Whey Protein.png'],
  'JOINT_SUPPORT_200x70.txt': ['joint+collagen copy.png'],
  'MAGNESIUMX4_150x71.txt': ['MAGNESIUOM X4 copy.png'],
  'MULTIWELL_180x71.txt': ['MULTIWELL copy.png'],
  'PWOX7_TROPICAL_320x85.txt': [],
  'PWOX7_WATERMELON_320x85.txt': [],
  'TESTOPRO_200x70.txt': ['TESTO POWER copy.png'],
  'X-SHRED_320x85.txt': [],
  'ZMA_200x70.txt': ['ZMA copy.png']
};

const FEATURED_FILES = new Set([
  'IN_WHEY_CHOCOLATE_MUFFIN.txt',
  'IN_WHEY_SALTED_CARAMEL.txt',
  'IN_WHEY_VANILLA_SWIRL.txt',
  'CREATINE_ORANGE_320x85.txt',
  'CREATINE_WATERMELON_320x85.txt',
  'CREATINE_PURE_320x110 (1).txt'
]);

const CATEGORIES = [
  {
    name: 'Whey Protein',
    description: 'Whey X3 protein complex with a digestive enzyme blend.',
    sort_order: 10,
    files: ['IN_WHEY_CHOCOLATE_MUFFIN.txt', 'IN_WHEY_SALTED_CARAMEL.txt', 'IN_WHEY_VANILLA_SWIRL.txt']
  },
  {
    name: 'Mass Gainer',
    description: 'Protein and carbohydrate gainer shakes.',
    sort_order: 20,
    files: ['GAINER_CHOCOLATE.txt', 'GAINER_STRAW.RASP.txt', 'GAINER_VANILLA.PEAR.txt']
  },
  {
    name: 'Creatine',
    description: 'Creatine monohydrate for short, high-intensity training.',
    sort_order: 30,
    files: ['CREATINE_ORANGE_320x85.txt', 'CREATINE_WATERMELON_320x85.txt', 'CREATINE_PURE_320x110 (1).txt']
  },
  {
    name: 'Pre-Workout',
    description: 'Pre-workout formulas for energy, focus, and training performance.',
    sort_order: 40,
    files: ['PWOX7_TROPICAL_320x85.txt', 'PWOX7_WATERMELON_320x85.txt', 'X-SHRED_320x85.txt']
  },
  {
    name: 'Amino Acids',
    description: 'Amino acid formulas for training, pumps, and recovery.',
    sort_order: 50,
    files: ['AMINO_ELECTROLYTES_320x85.txt', 'ARGININE_320x85.txt', 'GABA_THEANINE_180x71.txt', 'CARNITINE_SYNEPHRINE_180x71.txt']
  },
  {
    name: 'Collagen & Joint',
    description: 'Collagen and joint-support formulas.',
    sort_order: 60,
    files: ['COLLAGEN_320x85.txt', 'JOINT_SUPPORT_200x70.txt']
  },
  {
    name: 'Vitamins & Minerals',
    description: 'Daily vitamins, minerals, and wellness formulas.',
    sort_order: 70,
    files: [
      'IN_D3_K2_145x54.txt', 'C_VITAMIN_180x71.txt', 'B_Complex_150x71.txt',
      'MULTIWELL_180x71.txt', 'MAGNESIUMX4_150x71.txt', 'ZMA_200x70.txt',
      'ASHWAGANDHA_150x71.txt', 'CLA_200x70.txt', 'TESTOPRO_200x70.txt'
    ]
  }
];

function isSwedishLine(line) {
  return /^(SE\s*:|SVENSKA\b)/i.test(line)
    || /\b(Kosttillskott|Proteinpulver|Ingredienser|Användning|Rekommenderad|kapslar|tabletter|skopor|mjölk|träning|innehåller|sötningsmedel|dagliga|bör inte|Pulver för|bidrar|Näringsvärde|varav)\b/i.test(line);
}

function looksEnglish(line) {
  if (isSwedishLine(line)) return false;
  return /\b(the|and|with|for|from|daily|serving|water|milk|exercise|contains|should|recommended|mix|take|powder|supplement|directions|how to|contributes|function|beneficial|obtained|intake|flavour|flavor|sweeteners|capsules|tablets|softgels)\b/i.test(line);
}

function classifyLines(lines) {
  let mode = 'en';
  const en = [];
  const sv = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(EN\s*:|ENGLISH)\b/i.test(trimmed)) mode = 'en';
    else if (/^(SE\s*:|SVENSKA)\b/i.test(trimmed)) mode = 'sv';
    else if (isSwedishLine(trimmed)) mode = 'sv';
    else if (looksEnglish(trimmed)) mode = 'en';

    const cleaned = trimmed.replace(/^(EN\s*:|ENGLISH|SE\s*:|SVENSKA)\s*/i, '').trim();
    if (!cleaned) continue;
    (mode === 'sv' ? sv : en).push(cleaned);
  }
  return { en, sv };
}

function joinBilingual(enText, svText) {
  const en = (enText || '').trim();
  const sv = (svText || '').trim();
  if (en && sv) return `${en}\n\nSvenska\n${sv}`;
  return en || sv;
}

function splitSections(text) {
  const sections = { header: [] };
  let current = 'header';
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const header = line.trim().match(/^(USAGE|NUTRITION|ACTIVE INGREDIENTS|INGREDIENTS \(EN\)|INGREDIENTS \(SE\))$/i);
    if (header) {
      const key = header[1].toUpperCase()
        .replace('INGREDIENTS (EN)', 'INGREDIENTS_EN')
        .replace('INGREDIENTS (SE)', 'INGREDIENTS_SE')
        .replace('ACTIVE INGREDIENTS', 'ACTIVE');
      current = key;
      sections[current] = [];
    } else {
      if (!sections[current]) sections[current] = [];
      sections[current].push(line);
    }
  }
  return sections;
}

function parseSpecRows(lines) {
  const rows = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(Nutrient|Active)\b/i.test(line)) continue;
    if (/^(Per serving|Per portion|NRV\b|DRI\b)/i.test(line)) continue;
    if (/^(—|=|-)\s*=/.test(line) || /no established|not established|Nutrient Reference|dagligt referens/i.test(line)) continue;
    if (isSwedishLine(line) && !/\s{2,}/.test(line)) continue;

    const parts = line.split(/\s{2,}/).map(part => part.trim()).filter(Boolean);
    if (parts.length < 2) {
      if (rows.length && parts[0] && parts[0].length < 40) {
        rows[rows.length - 1].value += ` (${parts[0]})`;
      }
      continue;
    }

    let name = parts[0].replace(/\s+/g, ' ').trim();
    const valueParts = parts.slice(1);
    const doseInName = name.match(/^(.*\D)\s+(\d[\d\s.,]*\s*(?:mg|µg|mcg|g|IU))$/i);
    if (doseInName && valueParts.length) {
      name = doseInName[1].trim();
      valueParts.unshift(doseInName[2].replace(/\s+/g, ' ').trim());
    }
    const value = valueParts.join(' · ');
    if (!name || !value) continue;
    rows.push({ name, value });
  }
  return rows;
}

function parseProductFile(filename) {
  const fullPath = path.join(sourceDir, filename);
  const sections = splitSections(fs.readFileSync(fullPath, 'utf8'));
  const header = sections.header.map(line => line.trim()).filter(Boolean);

  let flavor = '';
  const taglines = [];
  let baseName = header[0] || filename.replace(/\.txt$/i, '');
  header.forEach((line, index) => {
    const flavorMatch = line.match(/^Flavour:\s*(.+)$/i);
    if (flavorMatch) {
      flavor = flavorMatch[1].trim();
      return;
    }
    if (index === 0) return;
    taglines.push(line);
  });

  const usage = classifyLines(sections.USAGE || []);
  const enDirection = /^(Recommended|Directions|How to take|Mix |Take |One serving|Contains caffeine|Not recommended|\*)/i;
  const svDirection = /^(Användning|Rekommenderad|Hur |Blanda |Intag|\*)/i;
  const enStory = usage.en.filter(line => !enDirection.test(line));
  const enDirections = usage.en.filter(line => enDirection.test(line));
  const svStory = usage.sv.filter(line => !svDirection.test(line));
  const svDirections = usage.sv.filter(line => svDirection.test(line));
  const description = joinBilingual(
    [...taglines, ...(enStory.length ? enStory : usage.en)].join('\n\n'),
    (svStory.length ? svStory : usage.sv).join('\n\n')
  );
  const shortSource = taglines.join(' • ') || enStory[0] || usage.en[0] || baseName;
  const shortDescription = shortSource.length > 180 ? `${shortSource.slice(0, 177)}...` : shortSource;

  const name = flavor && !baseName.toLowerCase().includes(flavor.toLowerCase())
    ? `${baseName} ${flavor}`
    : baseName;

  const ingredients = joinBilingual(
    (sections.INGREDIENTS_EN || []).map(line => line.trim()).filter(Boolean).join('\n'),
    (sections.INGREDIENTS_SE || []).map(line => line.trim()).filter(Boolean).join('\n')
  );
  const specs = [
    ...parseSpecRows(sections.NUTRITION || []),
    ...parseSpecRows(sections.ACTIVE || [])
  ];

  const packMatch = taglines.join(' ').match(/(\d+)\s*(capsules|softgels|tablets)/i);
  const weight = packMatch ? `${packMatch[1]} ${packMatch[2].toLowerCase()}` : '';
  let servings = '';
  if (packMatch) {
    const doseMatch = usage.en.join(' ').match(/(?:Recommended daily dose:\s*)?(\d+)\s*(?:capsules?|tablets?|softgels?)/i);
    const dose = doseMatch ? parseInt(doseMatch[1], 10) : 0;
    const pack = parseInt(packMatch[1], 10);
    if (dose > 0 && pack % dose === 0) servings = String(pack / dose);
  }

  return {
    name,
    flavor,
    short_description: shortDescription,
    description,
    usage_instructions: joinBilingual(
      (enDirections.length ? enDirections : usage.en).join('\n\n'),
      (svDirections.length ? svDirections : usage.sv).join('\n\n')
    ),
    ingredients,
    specs,
    weight,
    servings
  };
}

function resolveSourceName(file) {
  const match = fs.readdirSync(sourceDir).find(entry => entry.toLowerCase() === file.toLowerCase());
  return match || file;
}

function imageFilesFor(txtFilename) {
  const unique = [];
  const seen = new Set();
  for (const file of (IMAGE_MAP[txtFilename] || []).map(resolveSourceName)) {
    const sourcePath = path.join(sourceDir, file);
    if (!fs.existsSync(sourcePath)) continue;
    const hash = fileHash(sourcePath);
    if (seen.has(hash)) continue;
    seen.add(hash);
    unique.push(file);
  }
  return unique;
}

function clearCatalog(db) {
  const oldImages = db.prepare('SELECT image_path FROM product_images').all();
  const oldCatImages = db.prepare('SELECT image FROM categories WHERE image IS NOT NULL').all();
  [...oldImages, ...oldCatImages].forEach(row => {
    const imagePath = row.image_path || row.image;
    if (!imagePath || !imagePath.startsWith('/uploads/')) return;
    const filePath = path.join(__dirname, imagePath);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (e) {}
    }
  });

  db.exec('DELETE FROM product_images;');
  db.exec('DELETE FROM product_specs;');
  db.exec('DELETE FROM product_flavors;');
  db.exec('DELETE FROM products;');
  db.exec('DELETE FROM categories;');
  try {
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('products','categories','product_images','product_specs','product_flavors');");
  } catch (e) {}
}

async function seedInitialData(db) {
  const forceReseed = process.argv.includes('--reseed');
  const existingCount = db.prepare('SELECT COUNT(*) as count FROM categories').get().count;
  const catalogRow = db.prepare('SELECT value FROM site_settings WHERE key = ?').get('catalog_source');
  const catalogCurrent = catalogRow && catalogRow.value === CATALOG_SOURCE;

  if (existingCount > 0 && catalogCurrent && !forceReseed) {
    console.log(`  ✓ Database already initialized (${existingCount} categories present).`);
    return;
  }

  if (existingCount > 0) {
    console.log('ℹ Replacing the current product catalog with productsDetails...');
    clearCatalog(db);
    console.log('  ✓ Old products removed');
  }

  const assigned = new Set(CATEGORIES.flatMap(category => category.files));
  const txtFiles = fs.readdirSync(sourceDir).filter(file => file.toLowerCase().endsWith('.txt'));
  const unassigned = txtFiles.filter(file => !assigned.has(file));
  if (unassigned.length) {
    throw new Error(`Product text files are not assigned to a category: ${unassigned.join(', ')}`);
  }

  console.log('');
  console.log('🏝️  Seeding Island Nutrition catalog from productsDetails...');
  console.log('━'.repeat(55));

  let totalProducts = 0;
  let totalImages = 0;
  const usedImages = new Set();

  for (const category of CATEGORIES) {
    console.log(`\n📦 Category: ${category.name}`);
    const catResult = db.prepare(`
      INSERT INTO categories (name, slug, image, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `).run(category.name, slugify(category.name), null, category.description, category.sort_order);
    const categoryId = catResult.lastInsertRowid;
    let categoryImage = null;

    category.files.forEach((filename, index) => {
      const product = parseProductFile(filename);
      const prodSlug = slugify(product.name);
      const prodResult = db.prepare(`
        INSERT INTO products (
          name, slug, category_id, description, short_description,
          weight, servings, ingredients, usage_instructions, sort_order, is_featured, is_hero, is_new, badge_text, badge_color
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        product.name, prodSlug, categoryId, product.description, product.short_description,
        product.weight, product.servings, product.ingredients, product.usage_instructions,
        category.sort_order + index, FEATURED_FILES.has(filename) ? 1 : 0, FEATURED_FILES.has(filename) ? 1 : 0, 0, null, null
      );
      const productId = prodResult.lastInsertRowid;
      totalProducts++;

      const insertImage = db.prepare(`
        INSERT INTO product_images (product_id, image_path, is_primary, sort_order)
        VALUES (?, ?, ?, ?)
      `);
      imageFilesFor(filename).forEach((imageFile, imageIndex) => {
        usedImages.add(imageFile);
        const imageSlug = imageIndex === 0 ? prodSlug : `${prodSlug}-${imageIndex + 1}`;
        const imagePath = copyOriginalImage(imageFile, imageSlug);
        if (!imagePath) return;
        insertImage.run(productId, imagePath, imageIndex === 0 ? 1 : 0, imageIndex);
        totalImages++;
        if (!categoryImage) categoryImage = imagePath;
      });

      if (LEGACY_IMAGES[filename]) {
        const imagePath = copyLegacyImage(LEGACY_IMAGES[filename]);
        if (imagePath) {
          insertImage.run(productId, imagePath, 1, 0);
          totalImages++;
          if (!categoryImage) categoryImage = imagePath;
        }
      }

      if (product.specs.length) {
        const insertSpec = db.prepare(`
          INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order)
          VALUES (?, ?, ?, ?)
        `);
        product.specs.forEach((spec, specIndex) => {
          insertSpec.run(productId, spec.name, spec.value, specIndex);
        });
      }

      if (product.flavor) {
        const color = FLAVOR_COLORS[product.flavor.toLowerCase()] || '#10b981';
        db.prepare(`
          INSERT INTO product_flavors (product_id, flavor_name, color_code)
          VALUES (?, ?, ?)
        `).run(productId, product.flavor, color);
      }

      console.log(`  • ${product.name}${product.flavor ? '' : ''} — ${product.specs.length} specs`);
    });

    if (categoryImage) {
      db.prepare('UPDATE categories SET image = ? WHERE id = ?').run(categoryImage, categoryId);
    }
  }

  const unusedPhotos = fs.readdirSync(sourceDir)
    .filter(file => file.toLowerCase().endsWith('.png') && !usedImages.has(file));
  if (unusedPhotos.length) {
    console.log(`\n⚠ Photos not attached (duplicate or unmapped): ${unusedPhotos.join(', ')}`);
  }

  db.prepare(`
    INSERT INTO site_settings (key, value) VALUES ('catalog_source', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(CATALOG_SOURCE);

  console.log('');
  console.log('━'.repeat(55));
  console.log(`✅ Seeded ${CATEGORIES.length} categories, ${totalProducts} products, ${totalImages} original photos.`);
  console.log('');
}

function refreshProductCopy(db) {
  const files = CATEGORIES.flatMap(category => category.files);
  const update = db.prepare(`
    UPDATE products
    SET description = ?, short_description = ?, ingredients = ?, usage_instructions = ?
    WHERE slug = ?
  `);
  const deleteSpecs = db.prepare('DELETE FROM product_specs WHERE product_id = ?');
  const insertSpec = db.prepare(`
    INSERT INTO product_specs (product_id, spec_name, spec_value, sort_order)
    VALUES (?, ?, ?, ?)
  `);

  let updated = 0;
  for (const filename of files) {
    const product = parseProductFile(filename);
    const slug = slugify(product.name);
    const row = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug);
    if (!row) {
      console.log('missing', slug);
      continue;
    }
    update.run(product.description, product.short_description, product.ingredients, product.usage_instructions, slug);
    deleteSpecs.run(row.id);
    product.specs.forEach((spec, index) => insertSpec.run(row.id, spec.name, spec.value, index));
    updated++;
  }
  console.log(`Refreshed Swedish and English copy for ${updated} products`);
}

module.exports = { seedInitialData, parseProductFile, refreshProductCopy };
