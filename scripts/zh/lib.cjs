// Tiện ích dùng chung cho pipeline tiếng Trung (chỉ stdlib).
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const srcDir = path.join(root, 'local/zh-sources');
const dataDir = path.join(__dirname, 'data');

const TONE = {
  'ā': ['a', 1], 'á': ['a', 2], 'ǎ': ['a', 3], 'à': ['a', 4],
  'ē': ['e', 1], 'é': ['e', 2], 'ě': ['e', 3], 'è': ['e', 4],
  'ī': ['i', 1], 'í': ['i', 2], 'ǐ': ['i', 3], 'ì': ['i', 4],
  'ō': ['o', 1], 'ó': ['o', 2], 'ǒ': ['o', 3], 'ò': ['o', 4],
  'ū': ['u', 1], 'ú': ['u', 2], 'ǔ': ['u', 3], 'ù': ['u', 4],
  'ǖ': ['ü', 1], 'ǘ': ['ü', 2], 'ǚ': ['ü', 3], 'ǜ': ['ü', 4],
  'ế': ['ê', 2], 'ề': ['ê', 4], 'ḿ': ['m', 2], 'ń': ['n', 2], 'ň': ['n', 3], 'ǹ': ['n', 4],
};
const MARK = { a: ['ā', 'á', 'ǎ', 'à'], e: ['ē', 'é', 'ě', 'è'], i: ['ī', 'í', 'ǐ', 'ì'], o: ['ō', 'ó', 'ǒ', 'ò'], u: ['ū', 'ú', 'ǔ', 'ù'], 'ü': ['ǖ', 'ǘ', 'ǚ', 'ǜ'] };

// 'hǎo' -> {base:'hao', tone:3}; 'lǜ' -> {base:'lü', tone:4}; không dấu -> tone 5
function parseSyl(s) {
  let base = '', tone = 5;
  for (const ch of s.normalize('NFC')) {
    if (TONE[ch]) { base += TONE[ch][0]; tone = TONE[ch][1]; } else base += ch;
  }
  return { base, tone };
}
// Đặt dấu: a > e > o > nguyên âm cuối trong i,u,ü (iu, ui -> dấu ở chữ sau).
function makeSyl(base, tone) {
  if (tone < 1 || tone > 4) return base;
  const v = [...base];
  let i = v.indexOf('a');
  if (i < 0) i = v.indexOf('e');
  if (i < 0) i = v.indexOf('o');
  if (i < 0) for (let k = v.length - 1; k >= 0; k--) if ('iuü'.includes(v[k])) { i = k; break; }
  if (i < 0) return base;
  v[i] = MARK[v[i]][tone - 1];
  return v.join('');
}
const isHan = c => /\p{Script=Han}/u.test(c);

function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function readTsv(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
}
module.exports = { fs, path, root, srcDir, dataDir, parseSyl, makeSyl, isHan, parseCsv, readTsv, TONE, MARK };
