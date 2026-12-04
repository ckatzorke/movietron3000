#!/usr/bin/env node
// Imports ratings and review links from a Letterboxd data export into data/letterboxd.csv.
//   npm run letterboxd -- ~/Downloads/letterboxd-ckatzorke-2026-11-06-23-41-utc.zip
// An unpacked export folder works too. TMDB IDs pinned in the CSV are kept.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/pipeline.mjs';
import { readExport, writeCsv } from './lib/letterboxd.mjs';

const source = process.argv[2];
if (!source || !fs.existsSync(source)) {
  console.error('Usage: npm run letterboxd -- <letterboxd export .zip or folder>');
  process.exit(1);
}
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/config.json'), 'utf8'));
const file = path.join(ROOT, config.letterboxd?.csv ?? 'data/letterboxd.csv');
const films = readExport(source);
const { count, pinned } = writeCsv(file, films);
console.log(`Wrote ${count} films to ${path.relative(ROOT, file)} (${films.filter(f => f.review).length} with a review, ${pinned} pinned TMDB IDs kept)`);
