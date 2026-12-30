#!/usr/bin/env node
// Sinh content/zh/strokes/hanzi.json (thứ tự nét để tập viết) từ Make Me a Hanzi graphics.txt.
// Bộ chữ lấy từ nội dung: bảng chữ zh_chars và mọi chữ Hán trong course_words dưới content/zh/,
// nên thêm cấp HSK mới chỉ cần chạy lại script (graphics.txt đã đủ ~9.500 chữ, không phải tải thêm).
//   --fetch   tải file thô còn thiếu vào local/zh-sources/ (chỉ GET công khai)
//   --pin     ghi sha256 của file thô vào strokes_sources.json
//   --check   sinh lại và so byte với file trong repo; thiếu bản thô thì chỉ kiểm file còn nguyên (offline)
const crypto = require('crypto');
const { fs, path, root, srcDir } = require('./lib.cjs');
const { writeOutput, contentChars } = require('../cjk/strokes_lib.cjs');
const OUT = 'content/zh/strokes/hanzi.json';
const LICENSE_OUT = 'content/zh/strokes/ARPHICPL.TXT';
const manifestFile = path.join(__dirname, 'strokes_sources.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const args = new Set(process.argv.slice(2));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const ensure = (c, m) => { if (!c) { console.error('LỖI: ' + m); process.exit(1); } };
const local = f => path.join(srcDir, f.path);
const raw = id => local(manifest.files.find(f => f.id === id));

// MMAH: y hướng lên, gốc ở đường cơ sở 900 (transform "scale(1,-1) translate(0,-900)") -> y xuống: y' = 900 - y.
const flipY = y => 900 - y;
function convertPath(d) {
  const tok = d.trim().split(/\s+/);
  let out = '', pair = 0;
  for (const t of tok) {
    if (/^[MLQCZ]$/.test(t)) { out += t; pair = 0; continue; }
    ensure(/^-?\d+(\.\d+)?$/.test(t), `MMAH path lạ: ${d.slice(0, 60)}`);
    const v = Number(t);
    out += (/[A-Z]$/.test(out) ? '' : ' ') + (pair % 2 ? flipY(v) : v);
    pair++;
  }
  return out;
}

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
    ensure(args.has('--check'), 'thiếu bản thô trong local/zh-sources/ (chạy --fetch)');
    for (const f of manifest.files) ensure(f.sha256, `chưa ghim sha256 cho ${f.id}`);
    ensure(fs.existsSync(path.join(root, OUT)) && fs.existsSync(path.join(root, LICENSE_OUT)), `thiếu ${OUT}`);
    console.log('build_strokes: offline, bỏ qua đối chiếu bản thô');
    return;
  }
  for (const f of manifest.files) {
    ensure(f.sha256, `chưa ghim sha256 cho ${f.id} (chạy --pin)`);
    ensure(sha(fs.readFileSync(local(f))) === f.sha256, `sha256 lệch: ${f.path}`);
  }
  const want = contentChars('zh', 'zh_chars'), chars = {};
  for (const line of fs.readFileSync(raw('mmah-graphics'), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const g = JSON.parse(line);
    if (!want.has(g.character)) continue;
    ensure(g.strokes.length === g.medians.length && g.strokes.length > 0, `${g.character}: số nét và đường tâm lệch nhau`);
    chars[g.character] = { strokes: g.strokes.map(convertPath), medians: g.medians.map(m => m.map(([x, y]) => [Math.round(x), Math.round(flipY(y))])) };
  }
  const missing = [...want].filter(c => !chars[c]).sort();
  const header = {
    source: 'Make Me a Hanzi (github.com/skishore/makemeahanzi, commit bddc96d), graphics.txt, đổi sang hộp 1024×1024 trục y hướng xuống. Chỉ giữ chữ có trong content/zh/. Sinh bằng scripts/zh/build_strokes.cjs.',
    license: 'graphics.txt bắt nguồn từ phông Arphic PL KaitiM GB và Arphic PL UKai; phân phối theo Arphic Public License (bản đầy đủ: content/zh/strokes/ARPHICPL.TXT).',
  };
  const check = args.has('--check');
  const size = writeOutput(OUT, header, chars, check);
  const license = fs.readFileSync(raw('mmah-apl'));
  const lf = path.join(root, LICENSE_OUT);
  let ok = size !== false;
  if (check) { if (!fs.existsSync(lf) || fs.readFileSync(lf, 'latin1').replace(/\r\n/g, '\n') !== license.toString('latin1').replace(/\r\n/g, '\n')) { console.error(`${LICENSE_OUT} đã cũ`); ok = false; } }
  else fs.writeFileSync(lf, license);
  if (!ok) process.exit(1);
  console.log(JSON.stringify({ chars: Object.keys(chars).length, missing, bytes: size }));
}
main().catch(e => { console.error(e); process.exit(1); });
