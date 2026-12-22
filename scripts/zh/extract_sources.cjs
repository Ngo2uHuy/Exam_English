#!/usr/bin/env node
// Trích tập con cần dùng từ bản thô trong local/zh-sources/ vào scripts/zh/data/*.tsv (commit).
//   --fetch   tải file còn thiếu (chỉ GET công khai, không gửi dữ liệu người dùng)
//   --pin     ghi sha256 của file thô vào sources.json
//   --check   sinh lại và so byte với data/*.tsv; thiếu bản thô thì chỉ kiểm data/*.tsv còn nguyên (chạy offline)
const zlib = require('zlib');
const crypto = require('crypto');
const { fs, path, srcDir, dataDir, parseSyl, makeSyl, isHan, parseCsv, readTsv } = require('./lib.cjs');
const manifestFile = path.join(__dirname, 'sources.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const args = new Set(process.argv.slice(2));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const ensure = (c, m) => { if (!c) { console.error('LỖI: ' + m); process.exit(1); } };
const local = f => path.join(srcDir, f.path);

async function main() {
  if (args.has('--fetch')) {
    for (const f of manifest.files) {
      if (fs.existsSync(local(f))) continue;
      const r = await fetch(f.url); ensure(r.ok, `tải ${f.url} -> ${r.status}`);
      fs.mkdirSync(path.dirname(local(f)), { recursive: true });
      fs.writeFileSync(local(f), Buffer.from(await r.arrayBuffer()));
    }
  }
  if (args.has('--pin')) {
    for (const f of manifest.files) f.sha256 = sha(fs.readFileSync(local(f)));
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  }
  const have = manifest.files.every(f => fs.existsSync(local(f)));
  const outNames = ['entries.tsv', 'chars.tsv', 'syllables.txt', 't2s_pairs.tsv', 'readings.tsv'];
  if (!have) {
    ensure(args.has('--check'), 'thiếu bản thô trong local/zh-sources/ (chạy --fetch)');
    for (const n of outNames) ensure(fs.existsSync(path.join(dataDir, n)), `thiếu scripts/zh/data/${n}`);
    console.log('extract_sources: offline, data/*.tsv còn đủ (bỏ qua đối chiếu bản thô)');
    return;
  }
  for (const f of manifest.files) {
    ensure(f.sha256, `chưa ghim sha256 cho ${f.id} (chạy --pin)`);
    ensure(sha(fs.readFileSync(local(f))) === f.sha256, `sha256 lệch: ${f.path}`);
  }
  const text = id => fs.readFileSync(local(manifest.files.find(f => f.id === id)), 'utf8');

  // --- Unihan (đọc thẳng từ zip, không dùng thư viện) ---
  const zip = fs.readFileSync(local(manifest.files.find(f => f.id === 'unihan')));
  const uni = {};
  { let eocd = zip.length - 22; while (zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    const n = zip.readUInt16LE(eocd + 10); let p = zip.readUInt32LE(eocd + 16);
    for (let i = 0; i < n; i++) {
      const method = zip.readUInt16LE(p + 10), csize = zip.readUInt32LE(p + 20);
      const nl = zip.readUInt16LE(p + 28), el = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32), off = zip.readUInt32LE(p + 42);
      const name = zip.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
      const ds = off + 30 + zip.readUInt16LE(off + 26) + zip.readUInt16LE(off + 28);
      const raw = zip.subarray(ds, ds + csize);
      const body = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
      for (const l of body.split('\n')) {
        if (!l || l[0] === '#') continue;
        const [cp, k, v] = l.split('\t');
        if (!['kMandarin', 'kHanyuPinyin', 'kXHC1983', 'kVietnamese', 'kTotalStrokes', 'kRSUnicode'].includes(k)) continue;
        (uni[k] ||= new Map()).set(String.fromCodePoint(parseInt(cp.slice(2), 16)), v);
      }
    }
  }
  const syllSet = new Set();
  for (const v of uni.kMandarin.values()) for (const s of v.split(' ')) syllSet.add(parseSyl(s).base);
  for (const s of ['r', 'lo', 'yo', 'm', 'ng', 'hm', 'hng', 'ê', 'dei', 'shei', 'nei', 'kei', 'lia', 'den']) syllSet.add(s);

  // --- Bảng cấp 2025 + ghép 2021 ---
  const e25 = readTsvText(text('haruki-entries')).slice(1).map(r => ({ idx: +r[0], hsk: r[1] === '7-9' ? 7 : +r[1], word: r[4], pinyin: r[5], pos: r[6] }))
    .filter(e => e.hsk <= 3);
  ensure(e25.length === 1000, `HSK1-3 2025 phải đủ 1000 mục, có ${e25.length}`);
  const ik = parseCsv(text('ivankra-words-expanded')); const ih = ik[0];
  const col = n => ih.indexOf(n);
  const i21 = ik.slice(1).filter(r => r.length > 5).map(r => ({ term: r[col('Simplified')], trad: r[col('Traditional')], py: r[col('Pinyin')], pos: r[col('POS')], lv: r[col('Level')] }));
  const flat = s => s.normalize('NFC').toLowerCase().replace(/[\s'’\-·]/g, '');
  const stripTone = s => [...flat(s)].map(c => (parseSyl(c).base)).join('');
  const POSMAP = { 名: 'N', 动: 'V', 形: 'Adj', 副: 'Adv', 代: 'Pron', 数: 'Num', 量: 'M', 介: 'Prep', 连: 'Conj', 助: 'Aux', 叹: 'Int', 前缀: 'Prefix', 后缀: 'Suffix', 拟声: 'Phonetic', 数量: 'Num' };
  const byTerm = new Map();
  for (const r of i21) (byTerm.get(r.term) || byTerm.set(r.term, []).get(r.term)).push(r);

  // --- Bảng chữ ---
  const chars25 = new Map(readTsvText(text('haruki-chars')).slice(1).map(r => [r[0], r[1] === '7-9' ? 7 : +r[1]]));
  const write25 = new Map(readTsvText(text('haruki-writing')).slice(1).map(r => [r[0], r[1] === '7-9' ? 7 : +r[1]]));
  const ic = parseCsv(text('ivankra-chars')); const icH = ic[0];
  const tradOf = new Map();
  for (const r of ic.slice(1)) if (r[0]) tradOf.set(r[0], r[icH.indexOf('Traditional')].split('/').filter(Boolean));

  const readings = new Map();
  for (const [c, v] of uni.kMandarin) { const set = new Set(); for (const x of v.split(' ')) { set.add(x); set.add(parseSyl(x).base); } readings.set(c, set); }
  const unmatched = []; const rows = [];
  for (const e of e25) {
    const cands = (byTerm.get(e.word) || []);
    const key = stripTone(e.pinyin);
    let m = cands.filter(c => flat(c.py) === flat(e.pinyin));
    if (!m.length) m = cands.filter(c => stripTone(c.py) === key);
    if (m.length > 1) {
      const want = new Set((e.pos.match(/名|动|形|副|代|数量|数|量|介|连|助|叹|前缀|后缀|拟声/g) || []).map(p => POSMAP[p]));
      const f = m.filter(c => c.pos.split('/').some(p => want.has(p)));
      if (f.length) m = f;
    }
    let trad = '', lv21 = '';
    if (m.length) {
      trad = m[0].trad.split('|')[0];
      const lvs = m.map(c => c.lv === '7-9' ? 7 : +c.lv); lv21 = String(Math.min(...lvs));
    } else {
      unmatched.push(e.word);
      trad = [...e.word].map(c => { const t = tradOf.get(c); return t && t.length === 1 ? t[0] : c; }).join('');
    }
    // pinyin: bỏ khoảng trắng, đưa 不/一 về thanh trích dẫn
    const syl = segment(e.word, e.pinyin, syllSet, readings);
    ensure(syl, `không tách được âm tiết: ${e.word} ${e.pinyin}`);
    const chars = [...e.word];
    const fixed = syl.map((s, i) => {
      const p = parseSyl(s);
      if (chars[i] === '不' && p.base === 'bu') return makeSyl('bu', 4);
      if (chars[i] === '一' && p.base === 'yi') return makeSyl('yi', 1);
      return s;
    });
    rows.push([e.idx, e.hsk, lv21, e.word, fixed.join(' '), e.pos, trad, m.length ? '' : 'trad-từ-chữ']);
  }
  const head = '# Nguồn: harukicoder/hsk30 (MIT, (c) 2026 Alvaro Serrano) cho cấp 2025 và pinyin; ivankra/hsk30 (MIT, (c) Ivan Krasilnikov, Shawky, Pleco Inc.) cho cấp 2021 và phồn thể. Chỉ dùng nội bộ.\n';
  const out = {};
  out['entries.tsv'] = head + '# idx\thsk2025\thsk2021\tterm\tpinyin\tpos_cn\ttrad\tghi_chú\n' + rows.map(r => r.join('\t')).join('\n') + '\n';

  const allChars = [...new Set(rows.flatMap(r => [...r[3]]).filter(isHan))].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  const crow = allChars.map(c => [c, (uni.kTotalStrokes.get(c) || '').split(' ')[0], (uni.kRSUnicode.get(c) || '').split(' ')[0].replace(/'/g, '').split('.')[0],
    (uni.kMandarin.get(c) || '').split(' ').join(','), (uni.kVietnamese.get(c) || '').split(' ').join(','), (tradOf.get(c) || []).filter(t => t !== c).join(','), chars25.get(c) || '', write25.get(c) || '']);
  out['chars.tsv'] = '# Nguồn: Unihan (Unicode License v3, (c) 1991-2026 Unicode, Inc.; kTotalStrokes, kRSUnicode, kMandarin, kVietnamese); cấp chữ 2025 từ harukicoder/hsk30 (MIT); phồn thể từ ivankra/hsk30 (MIT).\n# char\tstrokes\tradical\tkMandarin\tkVietnamese\ttrad\thsk_read\thsk_write\n' + crow.map(r => r.join('\t')).join('\n') + '\n';
  out['syllables.txt'] = '# Âm tiết gốc (không thanh) suy từ Unihan kMandarin (Unicode License v3)\n' + [...syllSet].sort().join('\n') + '\n';

  const allReadings = c => { const set = new Set();
    for (const k of ['kMandarin', 'kHanyuPinyin', 'kXHC1983']) for (const g of (uni[k].get(c) || '').split(' ')) { if (!g) continue; for (const x of (g.includes(':') ? g.split(':')[1] : g).split(',')) if (x) set.add(x.normalize('NFC')); }
    return [...set].sort().join(','); };
  const rdChars = [...new Set([...chars25.keys(), ...allChars])].filter(isHan).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  out['readings.tsv'] = '# Mọi cách đọc (Unihan kMandarin, kHanyuPinyin, kXHC1983; Unicode License v3) của chữ trong danh sách 3000 chữ HSK 2025; dùng để đối chiếu pinyin câu ví dụ\n# char\treadings\n' + rdChars.map(c => c + '\t' + allReadings(c)).join('\n') + '\n';
  const pairs = new Set();
  for (const [s, ts] of tradOf) for (const t of ts) if ([...t].length === 1 && t !== s) pairs.add(t + '\t' + s);
  const byTrad = new Map();
  for (const p of pairs) { const [t, s] = p.split('\t'); (byTrad.get(t) || byTrad.set(t, []).get(t)).push(s); }
  const t2s = [...byTrad].map(([t, ss]) => { ensure(ss.length === 1, `phồn ${t} ứng với nhiều giản: ${ss}`); return [t, ss[0]]; })
    .sort((a, b) => a[0].codePointAt(0) - b[0].codePointAt(0));
  out['t2s_pairs.tsv'] = '# Bảng phồn -> giản cho 3000 chữ HSK; nguồn ivankra/hsk30 hsk30-chars.csv (MIT, (c) Ivan Krasilnikov, Shawky, Pleco Inc.)\n# trad\tsimp\n' + t2s.map(r => r.join('\t')).join('\n') + '\n';

  for (const [n, c] of Object.entries(out)) {
    const f = path.join(dataDir, n);
    if (args.has('--check')) ensure(fs.existsSync(f) && fs.readFileSync(f, 'utf8') === c, `data/${n} đã cũ`);
    else fs.writeFileSync(f, c);
  }
  console.log(JSON.stringify({ entries: rows.length, chars: crow.length, syllables: syllSet.size, t2s: t2s.length, noMatch2021: unmatched.length }));
}
function readTsvText(t) { return t.split('\n').filter(l => l).map(l => l.split('\t')); }
// Tách pinyin liền thành đúng n âm tiết, n = số chữ Hán (儿 ứng với 'r' hoặc 'er').
// Chọn cách tách ít âm tiết lạ nhất so với kMandarin của từng chữ (tránh dàng+āo thay vì dàn+gāo).
function segment(word, pinyin, syllSet, readings) {
  const chars = [...word];
  const p = pinyin.split('/')[0].normalize('NFC').toLowerCase().replace(/[\s'’\-·]/g, '');
  const memo = new Map();
  function go(ci, pi) {
    if (ci === chars.length) return pi === p.length ? { cost: 0, s: [] } : null;
    const k = ci * 1000 + pi; if (memo.has(k)) return memo.get(k);
    let best = null;
    const rd = readings.get(chars[ci]);
    const consider = (len, forced) => {
      const sy = p.slice(pi, pi + len); if (sy.length < len) return;
      const t = go(ci + 1, pi + len); if (!t) return;
      const ps = parseSyl(sy);
      const known = forced || !rd || rd.has(sy) || rd.has(ps.base);
      const cost = t.cost + (known ? 0 : 1);
      if (!best || cost < best.cost) best = { cost, s: [sy, ...t.s] };
    };
    if (chars[ci] === '儿' && p[pi] === 'r') consider(1, true);
    for (let len = 6; len >= 1; len--) { const sy = p.slice(pi, pi + len); if (sy.length === len && syllSet.has(parseSyl(sy).base) && parseSyl(sy).base !== 'r') consider(len, false); }
    memo.set(k, best); return best;
  }
  const r = go(0, 0);
  return r && r.s;
}
main().catch(e => { console.error(e); process.exit(1); });
