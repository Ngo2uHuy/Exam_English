#!/usr/bin/env node
// Trích tập con cần dùng từ bản thô trong local/ja-sources/ vào scripts/ja/data/*.tsv (commit).
//   --fetch   tải file còn thiếu (chỉ GET công khai, không gửi dữ liệu người dùng)
//   --pin     ghi sha256 của file thô vào sources.json
//   --check   sinh lại và so byte với data/*.tsv; thiếu bản thô thì chỉ kiểm data/*.tsv còn nguyên (chạy offline)
const zlib = require('zlib');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parseCsv } = require('../zh/lib.cjs');
const root = path.resolve(__dirname, '../..');
const srcDir = path.join(root, 'local/ja-sources');
const dataDir = path.join(__dirname, 'data');
const manifestFile = path.join(__dirname, 'sources.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const args = new Set(process.argv.slice(2));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const ensure = (c, m) => { if (!c) { console.error('LỖI: ' + m); process.exit(1); } };
const local = f => path.join(srcDir, f.path);
const isHan = c => /\p{Script=Han}/u.test(c);
const outNames = ['waller_vocab.tsv', 'waller_kanji.tsv', 'unihan_kanji.tsv'];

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
  if (!have) {
    ensure(args.has('--check'), 'thiếu bản thô trong local/ja-sources/ (chạy --fetch)');
    for (const n of outNames) ensure(fs.existsSync(path.join(dataDir, n)), `thiếu scripts/ja/data/${n}`);
    for (const f of manifest.files) ensure(f.sha256, `chưa ghim sha256 cho ${f.id}`);
    console.log('extract_sources: offline, data/*.tsv còn đủ (bỏ qua đối chiếu bản thô)');
    return;
  }
  for (const f of manifest.files) {
    ensure(f.sha256, `chưa ghim sha256 cho ${f.id} (chạy --pin)`);
    ensure(sha(fs.readFileSync(local(f))) === f.sha256, `sha256 lệch: ${f.path}`);
  }
  const text = id => fs.readFileSync(local(manifest.files.find(f => f.id === id)), 'utf8').replace(/^\uFEFF/, '');

  // --- Waller (CC BY): cấp N của từ và kanji ---
  const vocabRows = [], seen = new Set();
  for (const lv of [5, 4]) {
    for (const r of parseCsv(text(`waller-vocab-n${lv}`)).slice(1)) {
      if (r.length < 2 || !r[0].trim()) continue;
      const term = r[0].trim(), kana = r[1].trim(), k = term + '|' + kana;
      if (seen.has(k)) continue; // bản chép lặp dòng; từ ở N5 không lặp lại ở N4
      seen.add(k); vocabRows.push([lv, term, kana]);
    }
  }
  const kanjiRows = [], seenK = new Set();
  for (const lv of [5, 4]) {
    for (const r of parseCsv(text(`waller-kanji-n${lv}`)).slice(1)) {
      const c = (r[0] || '').trim(); if (!c || seenK.has(c)) continue;
      ensure([...c].length === 1 && isHan(c), `waller kanji lạ: ${c}`);
      seenK.add(c); kanjiRows.push([lv, c]);
    }
  }
  const need = new Set(kanjiRows.map(r => r[1]));
  for (const [, t] of vocabRows) for (const c of t) if (isHan(c)) need.add(c);

  // --- Unihan (đọc thẳng từ zip, không dùng thư viện) ---
  const zip = fs.readFileSync(local(manifest.files.find(f => f.id === 'unihan')));
  const uni = {};
  { let eocd = zip.length - 22; while (zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    const n = zip.readUInt16LE(eocd + 10); let p = zip.readUInt32LE(eocd + 16);
    for (let i = 0; i < n; i++) {
      const method = zip.readUInt16LE(p + 10), csize = zip.readUInt32LE(p + 20);
      const nl = zip.readUInt16LE(p + 28), el = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32), off = zip.readUInt32LE(p + 42);
      p += 46 + nl + el + cl;
      const ds = off + 30 + zip.readUInt16LE(off + 26) + zip.readUInt16LE(off + 28);
      const raw = zip.subarray(ds, ds + csize);
      const body = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
      for (const l of body.split('\n')) {
        if (!l || l[0] === '#') continue;
        const [cp, k, v] = l.split('\t');
        if (!['kJapanese', 'kTotalStrokes', 'kRSUnicode', 'kRSAdobe_Japan1_6', 'kJoyoKanji', 'kVietnamese'].includes(k)) continue;
        const ch = String.fromCodePoint(parseInt(cp.slice(2), 16));
        if (need.has(ch)) (uni[k] ||= new Map()).set(ch, v);
      }
    }
  }
  const get = (k, c) => (uni[k] && uni[k].get(c)) || '';
  // Adobe-Japan1: "C+1464+75.4.9" -> bộ 75, tổng nét 4+9 (dáng chữ Nhật); lấy mục C đầu tiên
  const adobe = c => { const m = get('kRSAdobe_Japan1_6', c).split(' ').map(x => /^[CV]\+\d+\+(\d+)\.(\d+)\.(\d+)$/.exec(x)).filter(Boolean); return m.length ? `${m[0][1]}.${+m[0][2] + +m[0][3]}` : ''; };
  const levelOf = new Map(kanjiRows.map(r => [r[1], r[0]]));
  const uniRows = [...need].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).map(c => [c, levelOf.get(c) || '', get('kJapanese', c), get('kTotalStrokes', c).split(' ')[0], get('kRSUnicode', c).split(' ')[0], adobe(c), get('kJoyoKanji', c), get('kVietnamese', c)]);

  const hdr = (name, extra) => `# ${name}\n# ${extra}\n`;
  const outputs = {
    'waller_vocab.tsv': hdr('cấp<TAB>từ<TAB>cách đọc (kana)', 'Nguồn: Jonathan Waller, tanos.co.uk/jlpt (CC BY), qua Bluskyo/JLPT_Vocabulary commit 4358f93. Đã bỏ dòng lặp.') + vocabRows.map(r => r.join('\t')).join('\n') + '\n',
    'waller_kanji.tsv': hdr('cấp<TAB>kanji', 'Nguồn: Jonathan Waller, tanos.co.uk/jlpt (CC BY), qua Bluskyo/JLPT_Vocabulary commit 4358f93.') + kanjiRows.map(r => r.join('\t')).join('\n') + '\n',
    'unihan_kanji.tsv': hdr('chữ<TAB>cấp N<TAB>kJapanese<TAB>kTotalStrokes<TAB>kRSUnicode (bộ.nét dư)<TAB>Adobe-Japan1 (bộ.tổng nét)<TAB>kJoyoKanji<TAB>kVietnamese', 'Nguồn: Unihan, Unicode 18.0.0. (c) 1991-2026 Unicode, Inc. Unicode License v3 (https://www.unicode.org/license.txt).') + uniRows.map(r => r.join('\t')).join('\n') + '\n',
  };
  let stale = 0;
  for (const [n, content] of Object.entries(outputs)) {
    const f = path.join(dataDir, n);
    if (args.has('--check')) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`data/${n} đã cũ`); stale++; } }
    else { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(f, content); }
  }
  if (stale) process.exit(1);
  console.log(`extract_sources: ${vocabRows.length} từ, ${kanjiRows.length} kanji, ${uniRows.length} dòng Unihan`);
}
main().catch(e => { console.error(e); process.exit(1); });
