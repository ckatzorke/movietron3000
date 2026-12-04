// Minimal CSV reader/writer (semicolon separated by default, optional quotes).
// Quoted fields may span lines, as in the review texts of a Letterboxd export.

export function parseCsv(text, sep = ';') {
  text = text.replace(/^﻿/, '');
  const records = [];
  let fields = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRecord = () => {
    fields.push(cur.trim());
    if (fields.length > 1 || fields[0]) records.push({ line: start, fields });
    fields = [];
    cur = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else {
        if (c === '\n') line++;
        cur += c;
      }
    } else if (c === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (c === sep) {
      fields.push(cur.trim());
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      start = ++line;
    } else {
      cur += c;
    }
  }
  endRecord();
  const [head, ...rows] = records;
  return { header: head?.fields ?? [], rows };
}

export function formatCsv(header, rows, sep = ';') {
  const esc = v => {
    const s = String(v ?? '');
    return s.includes(sep) || s.includes('"') ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [header, ...rows].map(r => r.map(esc).join(sep)).join('\n') + '\n';
}
