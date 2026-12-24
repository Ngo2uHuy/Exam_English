#!/usr/bin/env node
// Chống trùng đề chính thức (LEVELS_PLAN §5.4): so n-gram của item mới với văn bản đề mẫu trong local/.
//   node scripts/import/overlap.cjs <file|thư mục JSON>... [--ref <thư mục .txt>]
const { fs, path, root } = require('./lib.cjs');

// Siêu dữ liệu và câu lệnh đề theo khung chung, không phải nội dung cần so.
const SKIP = new Set(['id', 'src', 'vi_src', 'source', 'reviewed_by', 'instructions']);
// zh/ja: 8 ký tự; en: 6 từ.
const isCjk = file => /[\\/](zh|ja)[\\/]/.test(file);

function grams(text, cjk) {
  const norm = text.normalize('NFKC').toLowerCase();
  const units = cjk ? [...norm.replace(/[^\p{L}\p{N}]/gu, '')] : norm.match(/[\p{L}\p{N}']+/gu) || [];
  const n = cjk ? 8 : 6, out = [];
  for (let i = 0; i + n <= units.length; i++) out.push(units.slice(i, i + n).join(cjk ? '' : ' '));
  return out;
}

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (!SKIP.has(k)) strings(v, out);
  return out;
}

const list = (p, ext) => !fs.existsSync(p) ? []
  : fs.statSync(p).isDirectory() ? fs.readdirSync(p).flatMap(n => list(path.join(p, n), ext))
    : p.endsWith(ext) ? [p] : [];

// refs: [{name, text}]
function overlaps(files, refs) {
  const index = new Map();
  const hits = [];
  for (const file of files) {
    const cjk = isCjk(path.resolve(file));
    if (!index.has(cjk)) index.set(cjk, new Map(refs.flatMap(r => grams(r.text, cjk).map(g => [g, r.name]))));
    const ref = index.get(cjk);
    for (const text of strings(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))) {
      const gram = grams(text, cjk).find(g => ref.has(g));
      if (gram) hits.push({ file, gram, ref: ref.get(gram) });
    }
  }
  return hits;
}

function main(args) {
  const at = args.indexOf('--ref');
  const refDir = at >= 0 ? args.splice(at, 2)[1] : path.join(root, 'local/hsk-sample/pdf');
  const files = args.flatMap(p => list(p, '.json'));
  if (!files.length) throw new Error('cần ít nhất một file hoặc thư mục JSON');
  const refs = list(refDir, '.txt').map(f => ({ name: path.basename(f), text: fs.readFileSync(f, 'utf8') }));
  if (!refs.length) return console.log('overlap: không có file đề mẫu, bỏ qua');
  const hits = overlaps(files, refs);
  for (const h of hits) console.error(`TRÙNG ${h.file}: "${h.gram}" (${h.ref})`);
  console.log(`overlap: ${files.length} file, ${refs.length} đề mẫu, ${hits.length} chỗ trùng`);
  if (hits.length) process.exitCode = 1;
}

module.exports = { grams, overlaps };
if (require.main === module) try { main(process.argv.slice(2)); } catch (e) { console.error('LỖI: ' + e.message); process.exit(1); }
