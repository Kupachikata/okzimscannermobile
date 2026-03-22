/**
 * Reads Sheet1 from the project Excel file and writes ../products.json.
 *
 * Usage (from guard-scanner folder):
 *   npm install
 *   npm run build:catalog
 *
 * Update the Excel at repo root (products and barcodes final.xlsx), then re-run
 * and commit the regenerated products.json.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import XLSX from 'xlsx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scannerRoot = path.join(__dirname, '..');
const excelPath = path.join(scannerRoot, '..', '..', 'products and barcodes final.xlsx');
const outPath = path.join(scannerRoot, 'products.json');

function digitsOnly(s) {
  return String(s ?? '').replace(/\D/g, '');
}

function stripLeadingZeros(d) {
  const t = d.replace(/^0+/, '');
  return t.length ? t : '0';
}

if (!fs.existsSync(excelPath)) {
  console.error('Excel not found:', excelPath);
  process.exit(1);
}

const workbook = XLSX.readFile(excelPath, { cellDates: false });
const sheetName = workbook.SheetNames[0];
const sheet = workbook.Sheets[sheetName];
const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

const products = {};
const normToBarcodes = new Map();

for (const row of rows) {
  const rawBc = row.barcode_number ?? row['barcode_number'];
  const name = row.product_description ?? row['product_description'];
  if (rawBc === undefined || rawBc === null || String(rawBc).trim() === '') continue;
  const barcode = String(rawBc).trim();
  const desc = String(name ?? '').trim();
  products[barcode] = desc;

  const norm = stripLeadingZeros(digitsOnly(barcode));
  if (!normToBarcodes.has(norm)) normToBarcodes.set(norm, new Set());
  normToBarcodes.get(norm).add(barcode);
}

const aliases = {};
for (const [norm, set] of normToBarcodes) {
  if (set.size !== 1) continue;
  const canonical = [...set][0];
  if (norm !== canonical) aliases[norm] = canonical;
}

const payload = {
  generatedAt: new Date().toISOString(),
  sheet: sheetName,
  products,
  aliases
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 0), 'utf8');
console.log('Wrote', outPath, 'products:', Object.keys(products).length, 'aliases:', Object.keys(aliases).length);
