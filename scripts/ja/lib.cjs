// Tiện ích dùng chung cho pipeline tiếng Nhật (chỉ stdlib).
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const dataDir = path.join(__dirname, 'data');
const authDir = path.join(__dirname, 'authoring');
const { readTsv } = require('../zh/lib.cjs');

const isHan = c => /\p{Script=Han}/u.test(c);
const isKana = c => /[\u3041-\u3096\u30A1-\u30FA\u30FC]/.test(c);
const allKana = s => s.length > 0 && [...s].every(isKana);
const allHira = s => s.length > 0 && [...s].every(c => /[\u3041-\u3096\u30FC]/.test(c));
const allKata = s => s.length > 0 && [...s].every(c => /[\u30A1-\u30FA\u30FC]/.test(c));
const toHira = s => [...s].map(c => (c >= '\u30A1' && c <= '\u30F6' ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c)).join('');

// Tách dòng theo '|' nhưng bỏ qua '|' nằm trong {...} (cú pháp furigana).
function splitFields(line) {
  const out = []; let cur = '', d = 0;
  for (const c of line) {
    if (c === '{') d++; else if (c === '}') d = Math.max(0, d - 1);
    if (c === '|' && d === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}

// '{私|わたし}は{学生|がく|せい}です' -> {plain, reading, groups, errors}
function parseFuri(s) {
  const errors = [], groups = []; let plain = '', reading = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '{') {
      const j = s.indexOf('}', i);
      if (j < 0) { errors.push('thiếu }'); break; }
      const inner = s.slice(i + 1, j);
      if (inner.includes('{')) { errors.push('ngoặc lồng nhau'); break; }
      const parts = inner.split('|'); const base = parts[0], reads = parts.slice(1);
      const n = [...base].length;
      if (!base || ![...base].every(isHan)) errors.push(`phần chữ không phải toàn kanji: {${inner}}`);
      if (!reads.length || !reads.every(allKana)) errors.push(`phần đọc không phải kana: {${inner}}`);
      else if (reads.length !== 1 && reads.length !== n) errors.push(`số âm đọc ${reads.length} khác 1 và khác số kanji ${n}: {${inner}}`);
      groups.push({ base, reads });
      plain += base; reading += reads.join('');
      i = j + 1;
    } else if (c === '}') { errors.push('thừa }'); i++; }
    else {
      if (isHan(c)) errors.push(`kanji ngoài ngoặc furigana: ${c}`);
      plain += c; reading += c; i++;
    }
  }
  return { plain, reading: toHira(reading), groups, errors };
}

function loadHanviet() {
  const zh = new Map();
  for (const l of fs.readFileSync(path.join(root, 'scripts/zh/authoring/hanviet.txt'), 'utf8').split('\n')) {
    if (!l || l[0] === '#') continue;
    const p = l.trim().split(/\s+/); if (p.length === 2) zh.set(p[0], p[1].replace(/\?$/, ''));
  }
  const ja = new Map(), unsure = new Set();
  for (const l of fs.readFileSync(path.join(authDir, 'hanviet_ja.txt'), 'utf8').split('\n')) {
    if (!l || l[0] === '#') continue;
    const p = l.trim().split(/\s+/); if (p.length !== 2) throw new Error('hanviet_ja.txt: dòng sai: ' + l);
    if (p[1].endsWith('?')) { p[1] = p[1].slice(0, -1); unsure.add(p[0]); }
    ja.set(p[0], p[1]);
  }
  return { zh, ja, unsure };
}
function loadRadicals() {
  const r = fs.readFileSync(path.join(root, 'scripts/zh/authoring/radicals.txt'), 'utf8').split('\n').filter(l => l && l[0] !== '#').join('').split(',').map(s => s.trim()).filter(Boolean);
  return r;
}
// Unihan: Map chữ -> {level, kj:[...hira], strokes, rad, adobe:'bộ.tổng nét', joyo, vn}
function loadUnihan() {
  const m = new Map();
  for (const r of readTsv(path.join(dataDir, 'unihan_kanji.tsv'))) {
    m.set(r[0], { level: r[1] ? +r[1] : null, kj: (r[2] || '').split(' ').filter(Boolean).map(toHira), strokes: r[3] ? +r[3] : null, rs: r[4], adobe: r[5], joyo: !!r[6], vn: r[7] });
  }
  return m;
}
function readLines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(l => l && l[0] !== '#');
}
module.exports = { fs, path, root, dataDir, authDir, readTsv, isHan, isKana, allKana, allHira, allKata, toHira, splitFields, parseFuri, loadHanviet, loadRadicals, loadUnihan, readLines };
