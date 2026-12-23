#!/usr/bin/env node
// Sinh content/ja/strokes/{kana,kanji}.json (thứ tự nét để tập viết) từ KanjiVG (CC BY-SA 3.0).
// KanjiVG chỉ có đường tâm trong hộp 109×109: đổi sang hộp 1024 rồi tô dày đường tâm thành viền nét,
// đường tâm lấy mẫu lại làm medians. Bộ kanji lấy từ nội dung (bảng ja_kanji và mọi chữ Hán trong
// course_words dưới content/ja/), nên thêm cấp JLPT mới chỉ cần chạy lại script (bản XML đã đủ mọi chữ).
// Kana: toàn bộ hiragana/katakana chuẩn và dấu trường âm ー.
//   --fetch   tải file thô còn thiếu vào local/ja-sources/ (chỉ GET công khai)
//   --pin     ghi sha256 của file thô vào strokes_sources.json
//   --check   sinh lại và so byte với file trong repo; thiếu bản thô thì chỉ kiểm file còn nguyên (offline)
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const { root, BOX, flatten, fromCenterline, writeOutput, contentChars } = require('../cjk/strokes_lib.cjs');
const srcDir = path.join(root, 'local/ja-sources');
const manifestFile = path.join(__dirname, 'strokes_sources.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const args = new Set(process.argv.slice(2));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const ensure = (c, m) => { if (!c) { console.error('LỖI: ' + m); process.exit(1); } };
const local = f => path.join(srcDir, f.path);
const OUTS = { kana: 'content/ja/strokes/kana.json', kanji: 'content/ja/strokes/kanji.json' };
const SCALE = BOX / 109;
// Nửa bề rộng nét (đơn vị hộp 1024): nét đậm như bút lông để dễ tô theo trên màn hình nhỏ.
const HALF = 34;

const isKana = cp => (cp >= 0x3041 && cp <= 0x3096) || (cp >= 0x30a1 && cp <= 0x30fa) || cp === 0x30fc;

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
  if (!manifest.files.every(f => fs.existsSync(local(f)))) {
    ensure(args.has('--check'), 'thiếu bản thô trong local/ja-sources/ (chạy --fetch)');
    for (const f of manifest.files) ensure(f.sha256, `chưa ghim sha256 cho ${f.id}`);
    for (const o of Object.values(OUTS)) ensure(fs.existsSync(path.join(root, o)), `thiếu ${o}`);
    console.log('build_strokes: offline, bỏ qua đối chiếu bản thô');
    return;
  }
  for (const f of manifest.files) {
    ensure(f.sha256, `chưa ghim sha256 cho ${f.id} (chạy --pin)`);
    ensure(sha(fs.readFileSync(local(f))) === f.sha256, `sha256 lệch: ${f.path}`);
  }
  const xml = zlib.gunzipSync(fs.readFileSync(local(manifest.files.find(f => f.id === 'kanjivg-xml')))).toString('utf8');
  const wantKanji = contentChars('ja', 'ja_kanji');
  const out = { kana: {}, kanji: {} }, seenKana = new Set();
  // Chỉ lấy bản chính "kvg:kanji_XXXXX" (bỏ biến thể có hậu tố); nét theo số thứ tự -sN.
  for (const m of xml.matchAll(/<kanji id="kvg:kanji_([0-9a-f]+)">([\s\S]*?)<\/kanji>/g)) {
    const cp = parseInt(m[1], 16), ch = String.fromCodePoint(cp);
    const kind = isKana(cp) ? 'kana' : wantKanji.has(ch) ? 'kanji' : null;
    if (!kind) continue;
    const paths = [...m[2].matchAll(/<path id="kvg:[0-9a-f]+-s(\d+)"[^>]*?\sd="([^"]+)"/g)].map(p => [Number(p[1]), p[2]]).sort((a, b) => a[0] - b[0]);
    ensure(paths.length && paths.every(([n], k) => n === k + 1), `${ch}: số thứ tự nét không liền mạch`);
    const strokes = [], medians = [];
    for (const [, d] of paths) {
      const lines = flatten(d);
      ensure(lines.length === 1, `${ch}: một nét có nhiều đoạn`);
      const r = fromCenterline(lines[0].map(([x, y]) => [x * SCALE, y * SCALE]), HALF);
      strokes.push(r.stroke); medians.push(r.median);
    }
    out[kind][ch] = { strokes, medians };
    if (kind === 'kana') seenKana.add(cp);
  }
  const missingKanji = [...wantKanji].filter(c => !out.kanji[c]).sort();
  const missingKana = [];
  for (const [a, b] of [[0x3041, 0x3096], [0x30a1, 0x30fa], [0x30fc, 0x30fc]]) for (let cp = a; cp <= b; cp++) if (!seenKana.has(cp)) missingKana.push(String.fromCodePoint(cp));
  const header = {
    source: 'KanjiVG (kanjivg.tagaini.net, github.com/KanjiVG/kanjivg, bản r20260714), Copyright (C) 2009-2013 Ulrich Apel. Đã đổi: đường tâm 109×109 -> hộp 1024×1024 trục y hướng xuống, tô dày thành viền nét, lấy mẫu lại đường tâm. Sinh bằng scripts/ja/build_strokes.cjs.',
    license: 'CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). File này là bản phái sinh của KanjiVG nên cũng phân phối theo CC BY-SA 3.0.',
  };
  const check = args.has('--check'), sizes = {};
  let ok = true;
  for (const kind of ['kana', 'kanji']) { sizes[kind] = writeOutput(OUTS[kind], header, out[kind], check); if (sizes[kind] === false) ok = false; }
  if (!ok) process.exit(1);
  console.log(JSON.stringify({ kana: Object.keys(out.kana).length, kanji: Object.keys(out.kanji).length, missingKana: missingKana.join(''), missingKanji, bytes: sizes }));
}
main().catch(e => { console.error(e); process.exit(1); });
