const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sourceDir = path.join(__dirname, 'productsDetails');
const productImagesDir = path.join(__dirname, 'productImages');
const legacyDir = path.join(__dirname, 'legacyImages');
const uploadsDir = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, 'uploads');
const CATALOG_SOURCE = 'productsDetails-v4';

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

function resolveFileInDir(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir);
  const match = entries.find(entry => entry.toLowerCase() === filename.toLowerCase());
  return match ? path.join(dir, match) : null;
}

/**
 * Copy a source product photo byte-for-byte from productImages/ (with fallback).
 * Zero resize, re-encode, or quality change.
 */
function copyOriginalProductImage(sourceFilename, outputSlug) {
  const sourcePath = resolveFileInDir(productImagesDir, sourceFilename)
    || resolveFileInDir(legacyDir, sourceFilename)
    || resolveFileInDir(sourceDir, sourceFilename);

  if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new Error(`Required product image not found in productImages/: ${sourceFilename}`);
  }

  const ext = path.extname(sourcePath).toLowerCase() || '.png';
  const outputFilename = `product_${outputSlug}${ext}`;
  const outputPath = path.join(uploadsDir, outputFilename);
  fs.copyFileSync(sourcePath, outputPath);

  const sourceSize = fs.statSync(sourcePath).size;
  const outputSize = fs.statSync(outputPath).size;
  if (sourceSize !== outputSize) {
    throw new Error(`Image copy changed file size for ${sourceFilename}`);
  }
  const srcFolder = path.basename(path.dirname(sourcePath));
  console.log(`  ✓ ${srcFolder}/${path.basename(sourcePath)} → ${outputFilename} (${sourceSize} bytes, unchanged)`);
  return `/uploads/${outputFilename}`;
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
  tropical: '#22c55e',
  'ice tea lime': '#84cc16'
};

// Authoritative 1-to-1 mapping of all 27 products to their exact photo in productImages/
const PRODUCT_IMAGE_MAP = {
  'AMINO_ELECTROLYTES_320x85.txt': 'Amino Electrolytes Pineapple.png',
  'ARGININE_320x85.txt': 'Lemon Arginine.png',
  'ASHWAGANDHA_150x71.txt': 'Ashwagandha.png',
  'B_Complex_150x71.txt': 'B-Complex copy.png',
  'CARNITINE_SYNEPHRINE_180x71.txt': 'L-CARNITINE copy.png',
  'CLA_200x70.txt': 'CLA Softgel copy.png',
  'COLLAGEN_320x85.txt': 'Collagen+ Mango.png',
  'CREATINE_ORANGE_320x85.txt': 'Orange Creatine.png',
  'CREATINE_PURE_320x110 (1).txt': 'Creatine pure.png',
  'CREATINE_WATERMELON_320x85.txt': 'Watermelon Creatine.png',
  'C_VITAMIN_180x71.txt': 'VITAMIN C copy.png',
  'GABA_THEANINE_180x71.txt': 'GABA + L-Theanine.png',
  'GAINER_CHOCOLATE.txt': 'product_x-gainer-double-rich-chocolate.webp',
  'GAINER_STRAW.RASP.txt': 'product_x-gainer-strawberryraspberry.webp',
  'GAINER_VANILLA.PEAR.txt': 'product_x-gainer-vanilla-pear.webp',
  'IN_D3_K2_145x54.txt': 'Premium Vitamin D3 + K2 Bottle.png',
  'IN_WHEY_CHOCOLATE_MUFFIN.txt': 'Chocolate Muffin Protein.png',
  'IN_WHEY_SALTED_CARAMEL.txt': 'Salted Caramel Whey Protein.png',
  'IN_WHEY_VANILLA_SWIRL.txt': 'Vanilla Whey Protein.png',
  'JOINT_SUPPORT_200x70.txt': 'joint+collagen copy.png',
  'MAGNESIUMX4_150x71.txt': 'MAGNESIUOM X4 copy.png',
  'MULTIWELL_180x71.txt': 'MULTIWELL copy.png',
  'PWOX7_TROPICAL_320x85.txt': 'product_pwox7-tropical.webp',
  'PWOX7_WATERMELON_320x85.txt': 'product_pwox7-watermelon.webp',
  'TESTOPRO_200x70.txt': 'TESTO POWER copy.png',
  'X-SHRED_320x85.txt': 'product_pwo_x-shred.webp',
  'ZMA_200x70.txt': 'ZMA copy.png'
};

const STORAGE_WHEY = {
  en: 'Storage: Store dry and cool, out of reach of children. Best before: See stamp on jar.',
  sv: 'Förvaring: Förvaras torrt och svalt, utom räckhåll för barn. Bäst före: Se stämpel på burk.'
};

const STORAGE_GAINER = {
  en: 'Storage: Store in a cool, dry place, tightly closed. Best before: see packaging.',
  sv: 'Förvaring: Förvaras torrt och svalt, väl försluten. Bäst före: se förpackning.'
};

const STORAGE_PWO = {
  en: 'Storage: Store in a cool, dry place, tightly closed and out of reach of young children. Best before: see date on packaging.',
  sv: 'Förvaring: Förvaras svalt och torrt, väl tillsluten och utom räckhåll för små barn. Bäst före: se märkning på förpackningen.'
};

const STORAGE_STANDARD = {
  en: 'Keep out of reach of young children. Best before: see packaging.',
  sv: 'Förvaras utom räckhåll för små barn. Bäst före: se förpackning.'
};

// Exact wraparound label instructions, quick-guide icons, EANs, table style, and pack sizes
// verified 1-by-1 against all 27 print-ready label PNGs in productsDetails/
const LABEL_METADATA = {
  'IN_WHEY_CHOCOLATE_MUFFIN.txt': {
    weight: '2000 g',
    servings: '67',
    ean: '9504000533038',
    tableStyle: 'horizontal',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    storage: STORAGE_WHEY,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '30 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: '1–2 times daily' }
    ]
  },
  'IN_WHEY_SALTED_CARAMEL.txt': {
    weight: '2000 g',
    servings: '67',
    ean: '9504000533021',
    tableStyle: 'horizontal',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    storage: STORAGE_WHEY,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '30 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: '1–2 times daily' }
    ]
  },
  'IN_WHEY_VANILLA_SWIRL.txt': {
    weight: '2000 g',
    servings: '67',
    ean: '9504000533045',
    tableStyle: 'horizontal',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    storage: STORAGE_WHEY,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '30 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: '1–2 times daily' }
    ]
  },
  'GAINER_CHOCOLATE.txt': {
    weight: '4000 g',
    servings: '20',
    ean: '9504000533052',
    tableStyle: 'grid',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    allergensOverride: 'Contains MILK.',
    storage: STORAGE_GAINER,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '4 SCOOPS (200 g)' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'workout', label: 'AFTER WORKOUT', detail: 'Post-training' }
    ]
  },
  'GAINER_STRAW.RASP.txt': {
    weight: '4000 g',
    servings: '20',
    ean: '9504000533076',
    tableStyle: 'grid',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    allergensOverride: 'Contains MILK.',
    storage: STORAGE_GAINER,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '4 SCOOPS (200 g)' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'workout', label: 'AFTER WORKOUT', detail: 'Post-training' }
    ]
  },
  'GAINER_VANILLA.PEAR.txt': {
    weight: '4000 g',
    servings: '20',
    ean: '9504000533069',
    tableStyle: 'grid',
    tableHeadingSv: 'NÄRINGSVÄRDE',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    allergensOverride: 'Contains MILK.',
    storage: STORAGE_GAINER,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '4 SCOOPS (200 g)' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER / MILK' },
      { icon: 'workout', label: 'AFTER WORKOUT', detail: 'Post-training' }
    ]
  },
  'CREATINE_ORANGE_320x85.txt': {
    weight: '360 g',
    servings: '60',
    ean: '9504000533106',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '6 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: 'Daily intake' }
    ]
  },
  'CREATINE_WATERMELON_320x85.txt': {
    weight: '360 g',
    servings: '60',
    ean: '9504000533090',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '6 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: 'Daily intake' }
    ]
  },
  'CREATINE_PURE_320x110 (1).txt': {
    weight: '500 g',
    servings: '96',
    ean: '9504000533083',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '5.2 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: 'Daily intake' }
    ]
  },
  'PWOX7_TROPICAL_320x85.txt': {
    weight: '320 g',
    servings: '40',
    ean: '9504000533144',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_PWO,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '8 g (1–2 scoops)' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'workout', label: '30 MIN', detail: 'BEFORE WORKOUT' }
    ]
  },
  'PWOX7_WATERMELON_320x85.txt': {
    weight: '320 g',
    servings: '40',
    ean: '9504000533137',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_PWO,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '8 g (1–2 scoops)' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'workout', label: '30 MIN', detail: 'BEFORE WORKOUT' }
    ]
  },
  'X-SHRED_320x85.txt': {
    weight: '320 g',
    servings: '35',
    flavorFallback: 'Ice Tea Lime',
    ean: '9504000533151',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_PWO,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '9 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'workout', label: '30 MIN', detail: 'BEFORE WORKOUT' }
    ]
  },
  'AMINO_ELECTROLYTES_320x85.txt': {
    weight: '400 g',
    servings: '23',
    ean: '9504000533168',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '17 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'workout', label: 'WORKOUT', detail: 'BEFORE, DURING OR AFTER' }
    ]
  },
  'ARGININE_320x85.txt': {
    weight: '300 g',
    servings: '37',
    ean: '9504000533120',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '8 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'workout', label: '30 MIN', detail: 'BEFORE WORKOUT' }
    ]
  },
  'COLLAGEN_320x85.txt': {
    weight: '300 g',
    servings: '27',
    ean: '9504000533113',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA ÄMNEN',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'scoop', label: '1 PORTION', detail: '11 g' },
      { icon: 'shaker', label: '3–4 dl', detail: 'WATER' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: 'Daily intake' }
    ]
  },
  'GABA_THEANINE_180x71.txt': {
    ean: '9504000533236',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'EVENING', detail: 'KVÄLL' }
    ]
  },
  'CARNITINE_SYNEPHRINE_180x71.txt': {
    ean: '9504000533199',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'MORNING OR BEFORE EXERCISE', detail: 'MORGON ELLER FÖRE TRÄNING' }
    ]
  },
  'JOINT_SUPPORT_200x70.txt': {
    ean: '9504000533281',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'DAILY', detail: 'DAGLIGEN' }
    ]
  },
  'IN_D3_K2_145x54.txt': {
    ean: '9504000533250',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'tablet', label: '1× TABLET', detail: '1× TABLETT' },
      { icon: 'clock', label: 'DAILY', detail: 'DAGLIGEN' }
    ]
  },
  'C_VITAMIN_180x71.txt': {
    ean: '9504000533229',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'DAILY', detail: 'DAGLIGEN' }
    ]
  },
  'B_Complex_150x71.txt': {
    ean: '9504000533267',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'MORNING', detail: 'MORGON' }
    ]
  },
  'MULTIWELL_180x71.txt': {
    ean: '9504000533175',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'tablet', label: '1× TABLET', detail: '1× TABLETT' },
      { icon: 'clock', label: 'MORNING', detail: 'MORGON' }
    ]
  },
  'MAGNESIUMX4_150x71.txt': {
    ean: '9504000533274',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'EVENING', detail: 'KVÄLL' }
    ]
  },
  'ZMA_200x70.txt': {
    ean: '9504000533212',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'EVENING', detail: 'KVÄLL' }
    ]
  },
  'ASHWAGANDHA_150x71.txt': {
    ean: '9504000533243',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'EVENING', detail: 'KVÄLL' }
    ]
  },
  'CLA_200x70.txt': {
    ean: '9504000533182',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× SOFTGELS', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'DAILY', detail: 'DAGLIGEN' }
    ]
  },
  'TESTOPRO_200x70.txt': {
    ean: '9504000533205',
    tableStyle: 'grid',
    activeHeadingSv: 'AKTIVA INGREDIENSER',
    storage: STORAGE_STANDARD,
    quickGuide: [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'MORNING', detail: 'MORGON' }
    ]
  }
};

const MANUFACTURER_INFO = 'Manufactured in Sweden by 13:E PROTEIN IMPORT · Speditionsvägen 45, 142 50 Skogås, Stockholm';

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
    name: 'Gainer',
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
    name: 'Performance Enhancer / PWO',
    description: 'Performance enhancers and pre-workout formulas for energy, focus, and strength.',
    sort_order: 40,
    files: ['PWOX7_TROPICAL_320x85.txt', 'PWOX7_WATERMELON_320x85.txt', 'TESTOPRO_200x70.txt']
  },
  {
    name: 'Fat Burner',
    description: 'Thermogenic and fat-metabolism support formulas.',
    sort_order: 45,
    files: ['X-SHRED_320x85.txt', 'CARNITINE_SYNEPHRINE_180x71.txt', 'CLA_200x70.txt']
  },
  {
    name: 'Amino Acids',
    description: 'Amino acid formulas for training, pumps, and recovery.',
    sort_order: 50,
    files: ['AMINO_ELECTROLYTES_320x85.txt', 'ARGININE_320x85.txt', 'GABA_THEANINE_180x71.txt']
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
      'ASHWAGANDHA_150x71.txt'
    ]
  }
];

// Secondary category memberships for products that belong to multiple categories
const EXTRA_PRODUCT_CATEGORIES = {
  'X-SHRED_320x85.txt': ['Performance Enhancer / PWO']
};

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

function splitBilingualName(rawName) {
  let cleaned = String(rawName || '').replace(/^[-–—•]\s*/, '').trim();
  const isSubRow = /^(of which|varav)\b/i.test(cleaned);
  let name = cleaned;
  let nameSv = '';

  const slashIdx = cleaned.indexOf(' / ');
  if (slashIdx > 0) {
    name = cleaned.slice(0, slashIdx).trim();
    nameSv = cleaned.slice(slashIdx + 3).trim();
  }

  if (name === 'Mangan' && !nameSv) {
    name = 'Manganese';
    nameSv = 'Mangan';
  } else if (name === 'Fiber' && nameSv === 'Fibre') {
    nameSv = 'Fiber';
  } else if (nameSv && nameSv.toLowerCase() === name.toLowerCase()) {
    nameSv = '';
  }

  return { name, nameSv, indent: isSubRow ? 1 : 0 };
}

function normalizeLabelValue(val) {
  if (!val) return '—';
  let s = String(val).trim();
  if (s === '-' || s === '–' || s === '—') return '—';
  s = s.replace(/\s*DRI\s*\/\s*NRV$/i, '').replace(/\s*NRV$/i, '').trim();
  s = s.replace(/(\d),(\d)/g, '$1.$2');
  s = s.replace(/(\d)\s+(\d{3})\b/g, '$1,$2');
  s = s.replace(/\s+%/g, '%');
  return s;
}

function cleanServingText(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  const paren = s.match(/\(([^)]+)\)/);
  if (paren) {
    s = paren[1].trim();
  } else {
    s = s.replace(/^Per\s+(?:portion|serving)\s*(?:\/\s*(?:per\s+)?(?:serving|dose|portion))?\s*/i, '').trim();
  }
  s = s.replace(/\s*\/\s*kapslar/gi, '')
    .replace(/\s*\/\s*tablett(?:er)?/gi, '')
    .replace(/4\s*skopor\s*\/\s*scoops/gi, '4 scoops')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s;
}

function formatColumnHeader(col, servingFallback = '', hasTwoScoopCol = false) {
  const c = String(col || '').trim();
  if (/^%\s*(?:DRI|NRV)/i.test(c)) {
    return '% DRI/NRV';
  }
  if (/^per\s+100\s*g$/i.test(c)) return 'Per 100 g';
  if (/^2\s*servings/i.test(c)) {
    const paren = c.match(/\(([^)]+)\)/);
    const amt = paren ? paren[1].replace(/^approx\.\s*/i, '').trim() : '16 g';
    return `2 Scoops (${amt})`;
  }
  if (/^per\s+(?:portion|serving)/i.test(c)) {
    const paren = c.match(/\(([^)]+)\)/);
    if (paren) {
      let inner = paren[1].replace(/^approx\.\s*/i, '').replace(/\/4\s*skopor\/scoops/i, '').trim();
      inner = inner.replace(/(\d),(\d)/g, '$1.$2');
      return hasTwoScoopCol ? `1 Scoop (${inner})` : `Per Serving (${inner})`;
    }
    const inlineG = c.match(/(\d+(?:[.,]\d+)?\s*g)\b/i);
    if (inlineG) return `Per Serving (${inlineG[1].replace(',', '.')})`;
    if (servingFallback) {
      const shortSrv = servingFallback.replace(/^approx\.\s*/i, '').replace(/\/4\s*scoops/i, '').trim();
      return `Per Serving (${shortSrv})`;
    }
    return 'Per Serving';
  }
  return c;
}

function parseNutritionSection(lines, kind, meta = {}) {
  const isNutrition = kind === 'nutrition';
  const table = {
    kind,
    style: meta.tableStyle || 'grid',
    firstColumnLabel: isNutrition ? 'Nutrient / Näringsämne' : 'Active / Aktiv',
    heading: isNutrition ? 'Nutrition Facts' : 'Active Ingredients',
    headingSv: isNutrition ? (meta.tableHeadingSv || 'Näringsvärde') : (meta.activeHeadingSv || 'Aktiva ingredienser'),
    servingSize: '',
    columns: [],
    rows: [],
    footnotes: []
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^Nutrition facts\s*\/\s*Näringsvärde$/i.test(line)) continue;

    if (/^(—|=|-)\s*=/.test(line) || /^(?:DRI\/NRV|NRV)\s*=/.test(line) || /no established|not established|Nutrient Reference|dagligt referens/i.test(line)) {
      table.footnotes.push(line);
      continue;
    }

    if (/^Per\s+(?:serving|portion)\b/i.test(line) && !/\s{2,}/.test(line)) {
      table.servingSize = cleanServingText(line);
      continue;
    }

    // Inline vitamin/mineral summary row (e.g., X-Shred)
    if (line.includes('·') && /\(\s*\d+\s*%\s*(?:DRI|NRV)/i.test(line)) {
      const chunks = line.split('·').map(c => c.trim()).filter(Boolean);
      const inlineRows = [];
      for (const chunk of chunks) {
        const m = chunk.match(/^(.+?)\s+(\d[\d\s.,]*\s*(?:mg|µg|mcg|g|IU))\s*\(\s*(\d+\s*%)\s*(?:DRI\/NRV|NRV|DRI)?\s*\)$/i);
        if (m) {
          const parsedName = splitBilingualName(m[1]);
          inlineRows.push({
            ...parsedName,
            values: [normalizeLabelValue(m[2]), normalizeLabelValue(m[3])],
            bold: false
          });
        }
      }
      if (inlineRows.length) {
        if (table.columns.length < 2) {
          if (table.columns.length === 0) table.columns.push(table.servingSize ? `Per Serving (${table.servingSize.replace(/^approx\.\s*/i, '')})` : 'Per Serving');
          table.columns.push('% DRI/NRV');
        }
        table.rows.forEach(r => {
          while (r.values.length < table.columns.length) r.values.push('—');
        });
        table.rows.push(...inlineRows);
        continue;
      }
    }

    if (/^(Nutrient|Active)\b/i.test(line)) {
      const headerParts = line.split(/\s{2,}/).map(p => p.trim()).filter(Boolean);
      if (headerParts.length >= 2) {
        if (!table.servingSize) {
          const firstCol = headerParts[1];
          const extracted = cleanServingText(firstCol);
          if (extracted && !/^per\s+100\s*g$/i.test(extracted)) {
            table.servingSize = extracted;
          }
        }
        const hasTwoScoopCol = headerParts.some(col => /^2\s*servings/i.test(col));
        table.columns = headerParts.slice(1).map(col => formatColumnHeader(col, table.servingSize, hasTwoScoopCol));
      }
      continue;
    }

    const parts = line.split(/\s{2,}/).map(part => part.trim()).filter(Boolean);

    if (parts.length < 2) {
      if (table.rows.length && parts[0] && parts[0].length < 40 && !isSwedishLine(parts[0])) {
        table.rows[table.rows.length - 1].note = parts[0];
      }
      continue;
    }

    let rawName = parts[0].replace(/\s+/g, ' ').trim();
    const valueParts = parts.slice(1);

    const midDose = rawName.match(/^(.+?)\s+(\d[\d\s.,]*\s*(?:mg|µg|mcg|g|IU))\s*\/\s*(.+)$/i);
    if (midDose) {
      rawName = `${midDose[1].trim()} / ${midDose[3].trim()}`;
      valueParts.unshift(midDose[2].replace(/\s+/g, ' ').trim());
    } else {
      const trailingDose = rawName.match(/^(.*\D)\s+(\d[\d\s.,]*\s*(?:mg|µg|mcg|g|IU))$/i);
      if (trailingDose && valueParts.length) {
        rawName = trailingDose[1].trim();
        valueParts.unshift(trailingDose[2].replace(/\s+/g, ' ').trim());
      }
    }

    const { name, nameSv, indent } = splitBilingualName(rawName);
    const values = valueParts.map(normalizeLabelValue);

    const lower = name.toLowerCase();
    const isEnergy = lower === 'energy';
    const isMacroMain = isNutrition && indent === 0 && ['energy', 'fat', 'carbohydrate', 'protein', 'salt'].includes(lower);
    const isHighlight = lower === 'protein' || (!isNutrition && table.rows.length === 0 && indent === 0);

    table.rows.push({
      name,
      nameSv,
      indent,
      values,
      bold: isMacroMain || (!isNutrition && indent === 0 && !/^(vitamin|biotin|folic|chromium|copper|iron|iodine|manganese|molybdenum|selenium|zinc|phosphorus|sodium|magnesium|choline|inositol|para-)/i.test(lower)),
      isEnergy,
      highlight: isHighlight
    });
  }

  const colCount = Math.max(
    table.columns.length,
    ...table.rows.map(r => r.values.length),
    1
  );
  if (table.columns.length === 0) {
    table.columns.push(table.servingSize ? `Per Serving (${table.servingSize.replace(/^approx\.\s*/i, '')})` : 'Per Serving');
    if (colCount >= 2) table.columns.push('% DRI/NRV');
  }
  table.rows.forEach(r => {
    while (r.values.length < colCount) r.values.push('—');
  });

  return table.rows.length ? table : null;
}

function buildFlatSpecsFromTables(tables) {
  const flat = [];
  for (const table of tables) {
    for (const row of table.rows) {
      const label = row.nameSv ? `${row.name} / ${row.nameSv}` : row.name;
      const fullLabel = row.note ? `${label} (${row.note})` : (row.indent ? `– ${label}` : label);
      const val = (row.values || []).join(' · ');
      flat.push({ name: fullLabel, value: val });
    }
  }
  return flat;
}

function extractAllergens(ingredientsEn) {
  const text = String(ingredientsEn || '');
  const explicit = text.match(/Allergy information:\s*([^\n.]+(?:\.)?)/i);
  if (explicit) return explicit[1].trim();

  const found = [];
  if (/\bMILK\b/.test(text)) found.push('MILK');
  if (/\bGLUTEN\b/.test(text)) found.push('GLUTEN');
  if (/\bSOY\b/.test(text)) found.push('SOY');
  if (/\bEGG\b/.test(text)) found.push('EGG');
  if (/\bFISH\b/.test(text)) found.push('FISH');
  if (found.length) return `Contains ${found.join(', ')}.`;
  return '';
}

function parseProductFile(filename) {
  const fullPath = path.join(sourceDir, filename);
  const sections = splitSections(fs.readFileSync(fullPath, 'utf8'));
  const header = sections.header.map(line => line.trim()).filter(Boolean);
  const labelMeta = LABEL_METADATA[filename] || {};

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

  // Include flavor printed on the wraparound label when omitted from txt header (e.g. X-Shred Ice Tea Lime)
  const displayFlavor = flavor || labelMeta.flavorFallback || '';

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

  // Keep unique slug per flavor variant, while product name matches the exact ALL-CAPS packaging label (no flavor)
  const slugName = flavor && !baseName.toLowerCase().includes(flavor.toLowerCase())
    ? `${baseName} ${flavor}`
    : baseName;
  const normalizedBase = baseName.trim().toUpperCase();
  const NAME_OVERRIDES = {
    'WHEY X3': 'WHEY X3 PROTEIN COMPLEX',
    'GAINER': 'X-GAINER',
    'AMINO ELECTROLYTES': 'AMINO ELECTROLYTES EAA & BCAA'
  };
  const name = NAME_OVERRIDES[normalizedBase] || normalizedBase;

  const enUsageParts = [...(enDirections.length ? enDirections : usage.en)];
  const svUsageParts = [...(svDirections.length ? svDirections : usage.sv)];

  const ingredientsEn = (sections.INGREDIENTS_EN || []).map(line => line.trim()).filter(Boolean).join('\n');
  const ingredientsSe = (sections.INGREDIENTS_SE || []).map(line => line.trim()).filter(Boolean).join('\n');
  const ingredients = joinBilingual(ingredientsEn, ingredientsSe);

  const packMatch = taglines.join(' ').match(/(\d+)\s*(capsules|softgels|tablets)/i);
  const weight = packMatch
    ? `${packMatch[1]} ${packMatch[2].toLowerCase()}`
    : (labelMeta.weight || '');

  let servings = '';
  if (packMatch) {
    const doseMatch = usage.en.join(' ').match(/(?:Recommended daily dose:\s*)?(\d+)\s*(?:capsules?|tablets?|softgels?)/i);
    const dose = doseMatch ? parseInt(doseMatch[1], 10) : 0;
    const pack = parseInt(packMatch[1], 10);
    if (dose > 0 && pack % dose === 0) servings = String(pack / dose);
  } else if (labelMeta.servings) {
    servings = labelMeta.servings;
  }

  // Parse structured Nutrition Facts & Active Ingredients tables matching the printed labels
  const tables = [];
  const nutritionTable = parseNutritionSection(sections.NUTRITION || [], 'nutrition', labelMeta);
  if (nutritionTable) tables.push(nutritionTable);
  const activeTable = parseNutritionSection(sections.ACTIVE || [], 'active', labelMeta);
  if (activeTable) tables.push(activeTable);

  const specs = buildFlatSpecsFromTables(tables);

  const servingSize = (tables.find(t => t.servingSize) || {}).servingSize || '';
  const hasNrvColumn = tables.some(t => t.columns.some(c => /NRV|DRI/i.test(c)));
  const footnotes = [];
  if (hasNrvColumn) {
    footnotes.push('DRI/NRV = dagligt referensintag / nutrient reference value. — = ej fastställt / not established.');
  }

  // Include both English and Swedish EFSA health claims printed on the labels
  const enClaims = usage.en.filter(l => /^\*/.test(l) || /contributes to normal|increases physical performance/i.test(l));
  const svClaims = usage.sv.filter(l => /^\*/.test(l) || /bidrar till normal|ökar den fysiska prestationen/i.test(l));
  [...enClaims, ...svClaims].forEach(c => {
    const clean = c.replace(/\s+/g, ' ').trim();
    if (clean && !footnotes.includes(clean)) footnotes.push(clean);
  });

  const caffeineWarning = usage.en.find(l => /Contains caffeine/i.test(l));
  let caffeineNote = '';
  if (caffeineWarning) {
    const cafMatch = caffeineWarning.match(/Contains caffeine\.[^.]*\.(?:\s*\([^)]+\))?/i);
    if (cafMatch) caffeineNote = cafMatch[0].trim();
  }

  const allergens = labelMeta.allergensOverride !== undefined
    ? labelMeta.allergensOverride
    : extractAllergens(ingredientsEn);

  if (/^PWOX7_/i.test(filename)) {
    tables.forEach(t => {
      (t.rows || []).forEach(r => {
        if (/vitamin\s*b6/i.test(r.name || '') && Array.isArray(r.values)) {
          r.values = r.values.map(v => v === '54%' ? '108%' : v);
        }
      });
    });
    specs.forEach(s => {
      if (/vitamin\s*b6/i.test(s.name || '')) {
        s.value = String(s.value || '').replace(/\b54%/g, '108%');
      }
    });
  }

  const nutrition_facts = tables.length ? {
    title: 'Nutrition Facts',
    subtitle: tables[0].kind === 'nutrition' ? 'NÄRINGSVÄRDE' : (labelMeta.activeHeadingSv || 'AKTIVA INGREDIENSER'),
    tableStyle: labelMeta.tableStyle || 'grid',
    servingSize,
    servingsPerContainer: servings,
    netWeight: weight,
    ean: '',
    manufacturer: '',
    storageEn: '',
    storageSv: '',
    quickGuide: Array.isArray(labelMeta.quickGuide) ? labelMeta.quickGuide : [],
    tables: tables.map(({ kind, style, firstColumnLabel, heading, headingSv, columns, rows }) => ({
      kind,
      style: style || labelMeta.tableStyle || 'grid',
      firstColumnLabel,
      heading,
      headingSv,
      columns,
      rows
    })),
    footnotes,
    caffeineNote,
    allergens
  } : null;

  return {
    name,
    slug: slugify(slugName),
    flavor: displayFlavor,
    short_description: shortDescription,
    description,
    usage_instructions: joinBilingual(enUsageParts.join('\n\n'), svUsageParts.join('\n\n')),
    ingredients,
    specs,
    nutrition_facts,
    weight,
    servings
  };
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
  try { db.exec('DELETE FROM product_categories;'); } catch (e) {}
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

  if (!fs.existsSync(sourceDir)) {
    console.log(`  ℹ Seed source directory not present; preserving existing catalog (${existingCount} categories).`);
    return;
  }

  if (existingCount > 0) {
    console.log('ℹ Refreshing product catalog from productsDetails + productImages...');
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
  console.log('🏝️  Seeding Island Nutrition catalog from productsDetails + productImages...');
  console.log('━'.repeat(64));

  let totalProducts = 0;
  let totalImages = 0;
  const categoryIdByName = new Map();
  const productIdByFile = new Map();

  for (const category of CATEGORIES) {
    console.log(`\n📦 Category: ${category.name}`);
    const catResult = db.prepare(`
      INSERT INTO categories (name, slug, image, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `).run(category.name, slugify(category.name), null, category.description, category.sort_order);
    const categoryId = catResult.lastInsertRowid;
    categoryIdByName.set(category.name, categoryId);
    let categoryImage = null;

    category.files.forEach((filename, index) => {
      const product = parseProductFile(filename);
      const prodSlug = product.slug || slugify(product.name);
      const nutritionJson = product.nutrition_facts ? JSON.stringify(product.nutrition_facts) : null;
      const prodResult = db.prepare(`
        INSERT INTO products (
          name, slug, category_id, description, short_description,
          weight, servings, ingredients, usage_instructions, nutrition_facts,
          sort_order, is_featured, is_hero, is_new, badge_text, badge_color
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        product.name, prodSlug, categoryId, product.description, product.short_description,
        product.weight, product.servings, product.ingredients, product.usage_instructions, nutritionJson,
        category.sort_order + index, FEATURED_FILES.has(filename) ? 1 : 0, FEATURED_FILES.has(filename) ? 1 : 0, 0, null, null
      );
      const productId = prodResult.lastInsertRowid;
      productIdByFile.set(filename, productId);
      try {
        db.prepare('INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)').run(productId, categoryId);
      } catch (e) {}
      totalProducts++;

      const sourceImageFilename = PRODUCT_IMAGE_MAP[filename];
      if (!sourceImageFilename) {
        throw new Error(`Missing productImages mapping for ${filename}`);
      }
      const imagePath = copyOriginalProductImage(sourceImageFilename, prodSlug);
      db.prepare(`
        INSERT INTO product_images (product_id, image_path, is_primary, sort_order)
        VALUES (?, ?, ?, ?)
      `).run(productId, imagePath, 1, 0);
      totalImages++;
      if (!categoryImage) categoryImage = imagePath;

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

      console.log(`  • ${product.name} (${product.weight || '—'} / ${product.servings || '—'} srv) — ${product.specs.length} rows`);
    });

    if (categoryImage) {
      db.prepare('UPDATE categories SET image = ? WHERE id = ?').run(categoryImage, categoryId);
    }
  }

  for (const [filename, extraNames] of Object.entries(EXTRA_PRODUCT_CATEGORIES)) {
    const pid = productIdByFile.get(filename);
    if (!pid) continue;
    for (const cname of extraNames) {
      const cid = categoryIdByName.get(cname);
      if (cid) {
        try {
          db.prepare('INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)').run(pid, cid);
        } catch (e) {}
      }
    }
  }

  db.prepare(`
    INSERT INTO site_settings (key, value) VALUES ('catalog_source', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(CATALOG_SOURCE);

  console.log('');
  console.log('━'.repeat(64));
  console.log(`✅ Seeded ${CATEGORIES.length} categories, ${totalProducts} products, ${totalImages} productImages photos.`);
  console.log('');
}

function refreshProductCopy(db) {
  const files = CATEGORIES.flatMap(category => category.files);
  const update = db.prepare(`
    UPDATE products
    SET description = ?, short_description = ?, ingredients = ?, usage_instructions = ?, weight = ?, servings = ?, nutrition_facts = ?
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
    const nutritionJson = product.nutrition_facts ? JSON.stringify(product.nutrition_facts) : null;
    update.run(product.description, product.short_description, product.ingredients, product.usage_instructions, product.weight, product.servings, nutritionJson, slug);
    deleteSpecs.run(row.id);
    product.specs.forEach((spec, index) => insertSpec.run(row.id, spec.name, spec.value, index));
    updated++;
  }
  console.log(`Refreshed label data & Nutrition Facts for ${updated} products`);
}

module.exports = { seedInitialData, parseProductFile, refreshProductCopy, PRODUCT_IMAGE_MAP };
