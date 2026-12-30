#!/usr/bin/env node
// Trích tập con cần dùng từ local/sources/ vào local/build/ko/ (gitignore). Không tải gì.
// Các bước build tự gọi ensureExtract(); chạy tay để trích lại.
const zlib = require('zlib');
const { fs, path, buildDir, sha, isHan, requireSource, extracted, parseLmf, blocks, cli } = require('./lib.cjs');
const IDS = ['krdict', 'libhangul-hanja', 'unihan', 'tatoeba-kor', 'tatoeba-vie', 'kaikki-viwiktionary', 'kanjidic2'];
const OUT = ['krdict.jsonl', 'hanja_map.tsv', 'unihan.tsv', 'tatoeba_ko.tsv', 'kaikki_hanviet.tsv', 'kanjidic_hanviet.tsv', 'viwords.txt'];
const VARIANTS = ['kSimplifiedVariant', 'kTraditionalVariant', 'kZVariant', 'kSemanticVariant', 'kSpoofingVariant'];

function zipTexts(zip) {
  const out = [];
  let eocd = zip.length - 22; while (zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const n = zip.readUInt16LE(eocd + 10); let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < n; i++) {
    const method = zip.readUInt16LE(p + 10), csize = zip.readUInt32LE(p + 20);
    const nl = zip.readUInt16LE(p + 28), el = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32), off = zip.readUInt32LE(p + 42);
    p += 46 + nl + el + cl;
    const ds = off + 30 + zip.readUInt16LE(off + 26) + zip.readUInt16LE(off + 28);
    const raw = zip.subarray(ds, ds + csize);
    out.push((method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8'));
  }
  return out;
}

function ensureExtract(force = false) {
  const src = Object.fromEntries(IDS.map(id => [id, requireSource(id)]));
  const stamp = sha(JSON.stringify([IDS.map(id => src[id].files.map(f => f.sha256)), ['extract_sources.cjs', 'lib.cjs'].map(f => sha(fs.readFileSync(path.join(__dirname, f))))]));
  const stampFile = path.join(buildDir, 'stamp');
  if (!force && OUT.every(f => fs.existsSync(path.join(buildDir, f))) && fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === stamp) return;
  fs.mkdirSync(buildDir, { recursive: true });
  const write = (name, lines) => fs.writeFileSync(path.join(buildDir, name), lines.join('\n') + '\n');

  const entries = [];
  for (const f of src.krdict.files.map(f => f.file).sort()) {
    for (const e of parseLmf(fs.readFileSync(path.join(src.krdict.dir, f), 'utf8'))) {
      // Chỉ 초급/중급 cần câu ví dụ; bỏ phần còn lại cho file gọn.
      if (!['초급', '중급'].includes(e.level)) for (const s of e.senses) s.ex = [];
      entries.push(JSON.stringify(e));
    }
  }
  write('krdict.jsonl', entries);

  const chars = [];
  for (const l of fs.readFileSync(path.join(src['libhangul-hanja'].dir, 'hanja.txt'), 'utf8').split(/\r?\n/)) {
    if (!l || l[0] === '#') continue;
    const [reading, ch, hun = ''] = l.split(':');
    if ([...ch].length === 1 && [...reading].length === 1 && isHan(ch)) chars.push([ch, reading, hun].join('\t'));
  }
  write('hanja_map.tsv', chars);

  const uni = new Map();
  for (const text of zipTexts(fs.readFileSync(path.join(src.unihan.dir, 'Unihan.zip')))) {
    for (const l of text.split('\n')) {
      if (!l || l[0] === '#') continue;
      const [cp, key, value] = l.trimEnd().split('\t');
      if (key !== 'kHangul' && key !== 'kVietnamese' && !VARIANTS.includes(key)) continue;
      const ch = String.fromCodePoint(parseInt(cp.slice(2), 16));
      const u = uni.get(ch) || { hangul: [], vn: '', variants: new Set() };
      uni.set(ch, u);
      if (key === 'kHangul') u.hangul = value.split(' ').map(x => x.split(':')[0]);
      else if (key === 'kVietnamese') u.vn = value.split(' ')[0].normalize('NFC');
      else for (const m of value.matchAll(/U\+([0-9A-F]+)/g)) u.variants.add(String.fromCodePoint(parseInt(m[1], 16)));
    }
  }
  write('unihan.tsv', [...uni].sort((a, b) => a[0].codePointAt(0) - b[0].codePointAt(0)).map(([ch, u]) => { u.variants.delete(ch); return [ch, u.hangul.join(' '), u.vn, [...u.variants].sort().join('')].join('\t'); }));

  const sentences = text => new Map(text.split('\n').filter(Boolean).map(l => { const p = l.trimEnd().split('\t'); return [p[0], p[2].normalize('NFC')]; }));
  const ko = sentences(extracted(src['tatoeba-kor'], 'tatoeba-kor', 'kor_sentences.tsv.bz2'));
  const vi = sentences(extracted(src['tatoeba-vie'], 'tatoeba-vie', 'vie_sentences.tsv.bz2'));
  const pairs = extracted(src['tatoeba-kor'], 'tatoeba-kor', 'kor-vie_links.tsv.bz2').split('\n').filter(Boolean)
    .map(l => l.trim().split('\t')).filter(([a, b]) => ko.has(a) && vi.has(b)).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([a, b]) => [ko.get(a), vi.get(b)].join('\t'));
  write('tatoeba_ko.tsv', pairs);

  // Wiktionary tiếng Việt: mục chữ Hán ghi "Dạng chữ Hán của <âm>". Tách theo dòng trên Buffer vì cả file vượt giới hạn chuỗi.
  const dump = zlib.gunzipSync(fs.readFileSync(path.join(src['kaikki-viwiktionary'].dir, 'raw-wiktextract-data.jsonl.gz')));
  const hv = new Map(), viwords = new Set();
  for (let p = 0, q; p < dump.length; p = q + 1) {
    q = dump.indexOf(10, p); if (q < 0) q = dump.length;
    const line = dump.toString('utf8', p, q);
    // Từ ghép tiếng Việt (mục có dấu cách) để chọn đúng âm Hán Việt khi nguồn chỉ cho âm Nôm.
    const compound = line.match(/"word": ?"([\p{L}]+(?: [\p{L}]+)+)"/u);
    if (compound && line.includes('"lang_code": "vi"')) viwords.add(compound[1].normalize('NFC').toLowerCase());
    if (!line.includes('Dạng chữ Hán của')) continue;
    const e = JSON.parse(line);
    if (e.lang_code !== 'vi' || [...e.word].length !== 1 || !isHan(e.word)) continue;
    for (const s of e.senses) {
      const m = s.glosses?.[0]?.normalize('NFC').match(/^Dạng chữ Hán của ([\p{L}]+)\.?$/u);
      if (m) { const set = hv.get(e.word) || new Set(); hv.set(e.word, set); set.add(m[1].toLowerCase()); }
    }
  }
  write('kaikki_hanviet.tsv', [...hv].sort((a, b) => a[0].codePointAt(0) - b[0].codePointAt(0)).map(([ch, set]) => [ch, ...set].join('\t')));

  // KANJIDIC2 liệt kê nhiều âm Việt mỗi chữ (cả âm Nôm): xếp theo tần suất âm tiết trong câu Tatoeba tiếng Việt.
  write('viwords.txt', [...viwords].sort());
  const freq = new Map();
  for (const s of vi.values()) for (const t of s.toLowerCase().split(/[^\p{L}]+/u)) freq.set(t, (freq.get(t) || 0) + 1);
  const xml = zlib.gunzipSync(fs.readFileSync(path.join(src.kanjidic2.dir, 'kanjidic2.xml.gz'))).toString('utf8');
  write('kanjidic_hanviet.tsv', blocks(xml, 'character').flatMap(b => {
    const set = [...new Set([...b.matchAll(/r_type="vietnam">([^<]+)</g)].map(m => m[1].normalize('NFC').toLowerCase()))];
    return set.length ? [[b.match(/<literal>(.+?)<\/literal>/)[1], ...set.sort((a, c) => (freq.get(c) || 0) - (freq.get(a) || 0))].join('\t')] : [];
  }));
  fs.writeFileSync(stampFile, stamp);
}

function loadExtract() {
  ensureExtract();
  const lines = f => fs.readFileSync(path.join(buildDir, f), 'utf8').split('\n').filter(Boolean);
  const hanja = new Map();
  for (const [ch, reading, hun] of lines('hanja_map.tsv').map(l => l.split('\t'))) {
    const h = hanja.get(ch) || []; hanja.set(ch, h); h.push({ reading, hun });
  }
  const unihan = new Map(lines('unihan.tsv').map(l => { const [ch, h, vn, v] = l.split('\t'); return [ch, { hangul: h ? h.split(' ') : [], vn, variants: [...(v || '')] }]; }));
  // Unihan thường chỉ khai biến thể ở một phía (冊/册), nên thêm chiều ngược.
  for (const [ch, u] of [...unihan]) for (const v of [...u.variants]) {
    const o = unihan.get(v) || { hangul: [], vn: '', variants: [] };
    unihan.set(v, o);
    if (!o.variants.includes(ch)) o.variants.push(ch);
  }
  return {
    entries: lines('krdict.jsonl').map(l => JSON.parse(l)),
    hanja,
    unihan,
    kaikki: new Map(lines('kaikki_hanviet.tsv').map(l => { const [ch, ...hv] = l.split('\t'); return [ch, hv]; })),
    kanjidic: new Map(lines('kanjidic_hanviet.tsv').map(l => { const [ch, ...hv] = l.split('\t'); return [ch, hv]; })),
    viwords: new Set(lines('viwords.txt')),
    tatoeba: lines('tatoeba_ko.tsv').map(l => l.split('\t')),
  };
}

module.exports = { ensureExtract, loadExtract };
if (require.main === module) cli(() => { ensureExtract(true); console.log('extract_sources: xong, xem local/build/ko/'); });
