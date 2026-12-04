// Personal Letterboxd ratings: imported from a data export into data/letterboxd.csv, topped up with
// the recent entries of the public RSS feed, and matched to the TMDB titles of the purchase list.
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, formatCsv } from './csv.mjs';
import { readZip } from './zip.mjs';

export const HEADER = ['Name', 'Year', 'Rating', 'Film', 'Review', 'TMDB ID'];

const key = (name, year) => `${name}\u0000${year}`;

// Reads watched, ratings and reviews from an export (zip file or unpacked folder) into one row per film.
export function readExport(source) {
  const isDir = fs.statSync(source).isDirectory();
  const zip = isDir ? null : readZip(source);
  const read = name => {
    if (isDir) {
      const file = path.join(source, name);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    }
    return zip.get(name)?.toString('utf8') ?? '';
  };
  const table = (name, optional = false) => {
    const { header, rows } = parseCsv(read(name), ',');
    if (!header.length && !optional) throw new Error(`${name} is missing in ${source}`);
    return rows.map(r => Object.fromEntries(header.map((h, i) => [h, r.fields[i] ?? ''])));
  };

  const films = new Map();
  const film = r => {
    const k = key(r.Name, r.Year);
    if (!films.has(k)) films.set(k, { name: r.Name, year: r.Year, rating: '', film: '', review: '', reviewDate: '' });
    return films.get(k);
  };
  for (const r of table('watched.csv', true)) film(r).film = r['Letterboxd URI'];
  for (const r of table('ratings.csv')) Object.assign(film(r), { rating: r.Rating, film: r['Letterboxd URI'] });
  for (const r of table('reviews.csv')) {
    if (!r.Review) continue;
    const f = film(r);
    const date = r['Watched Date'] || r.Date;
    if (date >= f.reviewDate) Object.assign(f, { review: r['Letterboxd URI'], reviewDate: date });
    f.rating ||= r.Rating;
  }
  return [...films.values()];
}

// Writes the export rows to the CSV, keeping TMDB IDs that were pinned by hand.
export function writeCsv(file, films) {
  const pinned = new Map();
  if (fs.existsSync(file)) {
    for (const r of readCsv(file)) if (r.tmdb) pinned.set(key(r.name, r.year), r.tmdb);
  }
  const rows = films
    .sort((a, b) => a.name.localeCompare(b.name) || a.year.localeCompare(b.year))
    .map(f => [f.name, f.year, f.rating, f.film, f.review, pinned.get(key(f.name, f.year)) ?? '']);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatCsv(HEADER, rows));
  return { count: rows.length, pinned: pinned.size };
}

function readCsv(file) {
  const { rows } = parseCsv(fs.readFileSync(file, 'utf8'));
  return rows.map(({ fields: [name = '', year = '', rating = '', film = '', review = '', tmdb = ''] }) => ({
    name, year, rating: rating ? Number(rating) : null, film, review, tmdb: tmdb.replace(/^movie:/, ''),
  }));
}

// Recent diary entries and reviews. Each item carries the TMDB ID, so these match exactly.
export async function fetchFeed(user) {
  const res = await fetch(`https://letterboxd.com/${user}/rss/`, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; movietron3000 site build)', accept: 'application/rss+xml' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const tag = (s, name) => s.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';

  const films = new Map();
  // newest first: the first rating and the first review of a film are its current ones
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const id = tag(item, 'tmdb:movieId');
    if (!id) continue;
    const link = tag(item, 'link');
    const text = tag(item, 'description').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').trim();
    const isReview = text && !/^Watched on /.test(text);
    const rating = Number(tag(item, 'letterboxd:memberRating')) || null;
    const f = films.get(id) ?? { rating: null, review: '', film: link.replace(/\/\d+\/$/, '/') };
    f.rating ??= rating;
    if (isReview) f.review ||= link;
    films.set(id, f);
  }
  return films;
}

export async function loadLetterboxd(config, root) {
  const lb = config.letterboxd;
  if (!lb?.user) return null;
  const file = path.join(root, lb.csv ?? 'data/letterboxd.csv');
  const rows = fs.existsSync(file) ? readCsv(file) : [];
  let feed = new Map();
  let feedError = null;
  try {
    feed = await fetchFeed(lb.user);
  } catch (err) {
    feedError = `Letterboxd RSS feed: ${err.message}`;
  }
  return new LetterboxdIndex(rows, feed, feedError);
}

const normalize = s => (s ?? '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

class LetterboxdIndex {
  constructor(rows, feed, feedError) {
    this.feed = feed;
    this.feedError = feedError;
    this.byTmdb = new Map(rows.filter(r => r.tmdb).map(r => [r.tmdb, r]));
    this.byTitle = new Map();
    for (const r of rows.filter(r => !r.tmdb)) {
      const k = key(normalize(r.name), r.year);
      if (!this.byTitle.has(k)) this.byTitle.set(k, r);
    }
    this.stats = { rows: rows.length, feed: feed.size };
  }

  // titles: every known title of the movie; the release year must match, or be one off.
  match(tmdbId, year, titles) {
    const id = String(tmdbId);
    let row = this.byTmdb.get(id);
    const names = [...new Set(titles.map(normalize).filter(Boolean))];
    for (const y of year ? [year, year - 1, year + 1] : []) {
      for (const name of names) row ??= this.byTitle.get(key(name, String(y)));
    }
    const recent = this.feed.get(id);
    if (!row && !recent) return null;
    const rating = recent?.rating ?? row?.rating ?? null;
    const review = recent?.review || row?.review || '';
    const url = review || recent?.film || row?.film || '';
    return rating == null && !url ? null : { rating, url: url || null, review: Boolean(review) };
  }
}
