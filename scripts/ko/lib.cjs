// Tiện ích dùng chung cho pipeline tiếng Hàn (chỉ stdlib, không mở mạng).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(__dirname, '../..');
const authDir = path.join(__dirname, 'authoring');
const buildDir = path.join(root, 'local/build/ko');
const sourcesDir = process.env.KO_SOURCES_DIR || path.join(root, 'local/sources');
const { readTsv } = require('../zh/lib.cjs');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const isHan = c => /\p{Script=Han}/u.test(c);
const isSyllable = c => c >= '\uAC00' && c <= '\uD7A3';
const syllables = s => [...s].filter(isSyllable);

// Âm tiết = 0xAC00 + (L*21 + V)*28 + T.
const decompose = c => { const n = c.charCodeAt(0) - 0xAC00; return [Math.floor(n / 588), Math.floor(n / 28) % 21, n % 28]; };
const compose = (l, v, t) => String.fromCharCode(0xAC00 + (l * 21 + v) * 28 + t);

// Ném lỗi có `code` 2 để CLI thoát mã 2 kèm lệnh cần chạy; test gọi trực tiếp thì bắt được.
function missing(id, why) {
  const e = new Error(`thiếu nguồn ${id}: ${why}\n  chạy: node scripts/collect/collect.cjs --only ${id}`);
  e.code = 2;
  return e;
}
// Trả {dir, files} sau khi đã đối chiếu sha256 từng file với manifest.
function requireSource(id, dir = sourcesDir) {
  const mf = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mf)) throw missing(id, `không có ${mf}`);
  const s = JSON.parse(fs.readFileSync(mf, 'utf8')).sources?.[id];
  if (!s || !s.files?.length) throw missing(id, 'manifest không có mục này');
  const base = path.join(dir, s.lang, id);
  for (const f of s.files) {
    const p = path.join(base, f.file);
    if (!fs.existsSync(p)) throw missing(id, `không có ${f.file}`);
    if (sha(fs.readFileSync(p)) !== f.sha256) throw missing(id, `sha256 lệch: ${f.file}`);
  }
  return { dir: base, files: s.files };
}
// File giải nén sẵn chỉ tin được khi marker ghi đúng sha256 của file nén đã kiểm.
function extracted(src, id, archive) {
  const f = src.files.find(x => x.file === archive);
  const marker = path.join(src.dir, 'extracted', `.${archive}.sha256`);
  const out = path.join(src.dir, 'extracted', archive.replace(/\.bz2$/, ''));
  if (!f || !fs.existsSync(marker) || !fs.existsSync(out) || fs.readFileSync(marker, 'utf8').trim() !== f.sha256) throw missing(id, `bản giải nén của ${archive} cũ hoặc thiếu`);
  return fs.readFileSync(out, 'utf8');
}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
const feats = (block, att) => [...block.matchAll(new RegExp(`<feat att="${att}" val="([^"]*)"`, 'g'))].map(m => decode(m[1]).normalize('NFC'));
const blocks = (text, tag) => [...text.matchAll(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`, 'g'))].map(m => m[0]);

// XML LMF của krdict -> mục gọn. Regex đủ dùng vì dump chỉ có thẻ lồng cố định.
function parseLmf(xml) {
  return blocks(xml, 'LexicalEntry').map(e => {
    const lemma = blocks(e, 'Lemma').join('');
    const head = e.replace(/<(Lemma|WordForm|Sense|RelatedForm)[ >][\s\S]*?<\/\1>/g, '');
    const one = att => feats(head, att)[0] || '';
    const forms = blocks(e, 'WordForm');
    const of = type => forms.filter(f => feats(f, 'type')[0] === type);
    return {
      id: +e.match(/^<LexicalEntry att="id" val="(\d+)"/)[1],
      hom: +one('homonym_number') || 0,
      unit: one('lexicalUnit'),
      pos: one('partOfSpeech'),
      term: (feats(lemma, 'writtenForm')[0] || '').trim(),
      level: one('vocabularyLevel'),
      semcat: one('semanticCategory'),
      origin: one('origin').trim(),
      pron: (of('발음').map(f => feats(f, 'pronunciation')[0]).find(Boolean) || '').replace(/[ː:]/g, '').trim(),
      forms: of('활용').map(f => feats(f, 'writtenForm')[0]).filter(Boolean),
      senses: blocks(e, 'Sense').map(s => {
        const vi = blocks(s, 'Equivalent').find(q => feats(q, 'language')[0] === '베트남어');
        return {
          vi: vi ? (feats(vi, 'lemma')[0] || '').trim().replace(/\s+/g, ' ') : '',
          ex: blocks(s, 'SenseExample').map(x => ({ type: feats(x, 'type')[0], text: feats(x, 'example').map(t => t.trim()).join(' ') })),
        };
      }),
    };
  });
}

// Lớp bất quy tắc suy từ dạng 활용 của krdict (không đoán theo chính tả).
function irregular(term, forms) {
  if (!term.endsWith('다') || !forms.length) return null;
  const stem = [...term.slice(0, -1)];
  const last = stem.at(-1);
  if (!last || !isSyllable(last)) return null;
  const [l, v, t] = decompose(last);
  const i = stem.length - 1;
  const at = (f, k) => { const c = [...f][k]; return c && isSyllable(c) ? decompose(c) : null; };
  if (term === '푸다') return '우';
  for (const f of forms) {
    if (last === '르' && i > 0) {
      const prev = at(f, i - 1), here = at(f, i);
      if (prev && here && prev[2] === 8 && decompose(stem[i - 1])[2] === 0 && here[0] === 5) return '르';
      if (here && [...f][i] === '르' && ['러', '렀'].includes([...f][i + 1])) return '러';
      continue;
    }
    const c = at(f, i), next = at(f, i + 1);
    if (!c || c[0] !== l) continue;
    if (t === 7 && c[1] === v && c[2] === 8) return 'ㄷ';
    if (t === 17 && c[1] === v && c[2] === 0 && next && next[0] === 11 && [9, 10, 13, 14, 16].includes(next[1])) return 'ㅂ';
    if (t === 19 && c[1] === v && c[2] === 0 && next && next[0] === 11) return 'ㅅ';
    if (t === 27 && (c[1] !== v || (c[2] !== 27 && c[2] !== 0) || (c[2] === 0 && next && next[0] === 11))) return 'ㅎ';
  }
  return null;
}

// 두음법칙: 리->이, 녀->여, 로->노 ở đầu từ.
function readingMatches(reading, syl) {
  if (reading === syl) return true;
  const [l, v, t] = decompose(reading), [l2, v2, t2] = decompose(syl);
  if (v !== v2 || t !== t2) return false;
  return (l === 5 && (l2 === 11 || l2 === 2)) || (l === 2 && l2 === 11);
}

// "個/箇/介" -> phương án đầu; bỏ ký hiệu ▽▼← và thẻ <hanja> (chữ chỉ có ảnh).
function cleanOrigin(origin) {
  return origin.replace(/<hanja>[^<]*<\/hanja>/g, '').replace(/[▽▼←]/g, '').split('/')[0].trim();
}
// Ghép từng chữ Hán với âm tiết tương ứng của từ; phần Latin dài không rõ nên căn thêm từ cuối.
function alignHanja(term, origin) {
  const t = syllables(term);
  const o = [...cleanOrigin(origin)].filter(c => c !== ' ' && c !== '-');
  const latin = o.findIndex(c => !isHan(c) && !isSyllable(c));
  return o.flatMap((ch, i) => {
    if (!isHan(ch)) return [];
    const k = latin >= 0 && i > latin ? t.length - (o.length - i) : i;
    return [{ ch, syl: t[k] || null }];
  });
}

// Bảng âm Hán Việt: hanviet_ko (theo chữ + âm Hàn) > bảng zh/ja của dự án (kể cả biến thể) > Unihan > Wiktionary tiếng Việt.
function hanvietTables(kaikki = new Map()) {
  const ko = new Map(), project = new Map();
  for (const l of fs.readFileSync(path.join(authDir, 'hanviet_ko.txt'), 'utf8').split('\n')) {
    if (!l || l[0] === '#') continue;
    const [ch, reading, hv] = l.trim().split(/\s+/);
    if (!hv) throw new Error(`hanviet_ko.txt: dòng sai: ${l}`);
    ko.set(ch + reading, hv.endsWith('?') ? { hv: hv.slice(0, -1), src: 'ai' } : { hv, src: 'self' });
  }
  for (const f of ['scripts/zh/authoring/hanviet.txt', 'scripts/ja/authoring/hanviet_ja.txt']) {
    for (const l of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) {
      if (!l || l[0] === '#') continue;
      const p = l.trim().split(/\s+/);
      if (!project.has(p[0])) project.set(p[0], p.at(-1).replace(/\?$/, ''));
    }
  }
  for (const [ch, same] of readTsv(path.join(authDir, 'variants_ko.txt')).map(r => r[0].split(' '))) if (project.has(same)) project.set(ch, project.get(same));
  return { ko, project, kaikki };
}
function hanvietOf(ch, syl, tables, unihan) {
  const u = unihan.get(ch);
  const override = tables.ko.get(ch + syl);
  if (override) return override;
  for (const c of [ch, ...(u?.variants || [])]) if (tables.project.has(c)) return { hv: tables.project.get(c), src: 'self' };
  if (u?.vn) return { hv: u.vn, src: 'unihan' };
  const k = tables.kaikki.get(ch);
  return k ? { hv: k[0], src: 'kaikki-viwiktionary' } : null;
}

// Ghi (hoặc với --check: so từng byte) các file sinh ra, đường dẫn tính từ gốc repo.
function emit(outputs, check) {
  let stale = 0;
  for (const [rel, content] of Object.entries(outputs)) {
    const f = path.join(root, rel);
    if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`${rel} đã cũ`); stale++; } }
    else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
  }
  if (stale) process.exit(1);
}
// Một phần tử mỗi dòng: diff đọc được mà file không phình.
function jsonFile(head, arrays) {
  const parts = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  for (const [k, list] of Object.entries(arrays)) parts.push(`  ${JSON.stringify(k)}: [\n${list.map(x => '    ' + JSON.stringify(x)).join(',\n')}\n  ]`);
  return `{\n${parts.join(',\n')}\n}\n`;
}
const cli = main => {
  try { main(); } catch (e) { if (e.code !== 2) throw e; console.error('LỖI: ' + e.message); process.exit(2); }
};

module.exports = { fs, path, root, authDir, buildDir, sourcesDir, readTsv, sha, isHan, isSyllable, syllables, decompose, compose, requireSource, extracted, parseLmf, irregular, readingMatches, cleanOrigin, alignHanja, hanvietTables, hanvietOf, emit, jsonFile, cli };
