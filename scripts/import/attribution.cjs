#!/usr/bin/env node
// Sinh phần ghi công trong README (giữa hai marker) từ sổ nguồn và trường src/vi_src trong content/.
//   --check   so với README hiện có
const { fs, path, root, registryFile, json, parseSrc } = require('./lib.cjs');

const START = '<!-- attribution:start -->', END = '<!-- attribution:end -->';
// Dữ liệu nét chữ có từ trước trường src, ghi công theo thư mục.
const LEGACY_DIRS = { 'content/ja/strokes/': 'kanjivg', 'content/zh/strokes/': 'makemeahanzi' };

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.json') ? [p] : [];
  });
}

// Trả về Map(file -> Set(id nguồn)).
function scan(base, registry) {
  const known = new Set(registry.sources.map(s => s.id)), used = new Map();
  for (const file of walk(path.join(base, 'content')).sort()) {
    const name = path.relative(base, file).replace(/\\/g, '/');
    if (name === 'content/sources.json') continue;
    const ids = new Set();
    for (const [dir, id] of Object.entries(LEGACY_DIRS)) if (name.startsWith(dir)) ids.add(id);
    const text = fs.readFileSync(file, 'utf8');
    const add = (code, inMap) => {
      const src = typeof code === 'string' && parseSrc(code);
      if (!src || !src.id) return;
      if (known.has(src.id)) ids.add(src.id);
      // "src" dạng chuỗi trơn có thể là thứ khác (tên ảnh...); trong map hoặc có ref/~ai thì chắc là mã nguồn.
      else if (inMap || src.ref || src.ai) throw new Error(`${name}: nguồn không có trong sổ: ${code}`);
    };
    if (/"(vi_)?src"\s*:/.test(text)) JSON.parse(text.replace(/^\uFEFF/, ''), (key, value) => {
      if (key === 'src' || key === 'vi_src') {
        if (value && typeof value === 'object') Object.values(value).forEach(v => add(v, true));
        else add(value, false);
      }
      return value;
    });
    if (ids.size) used.set(name, ids);
  }
  return used;
}

function render(registry, used) {
  const byId = new Map(registry.sources.map(s => [s.id, s]));
  const cell = s => String(s).replace(/\|/g, '\\|');
  const rows = registry.sources.map(s => {
    const n = [...used.values()].filter(ids => ids.has(s.id)).length;
    return `| \`${s.id}\` | [${s.licence}](${s.licence_url}) | ${cell(s.attribution)} | ${n || '–'} |`;
  });
  const sa = [...used].flatMap(([file, ids]) => {
    const from = [...ids].filter(id => byId.get(id).share_alike).sort();
    if (!from.length) return [];
    // KanjiVG một mình thì giữ 3.0 như bản gốc; trộn với nguồn khác thì nâng lên 4.0.
    const licence = from.every(id => byId.get(id).licence === 'CC-BY-SA-3.0') ? 'CC BY-SA 3.0' : 'CC BY-SA 4.0';
    return [`- \`${file}\`: ${licence} (${from.join(', ')})`];
  });
  return [START, '## Ghi công nguồn dữ liệu', '',
    'Sinh bằng `node scripts/import/attribution.cjs` từ `content/sources.json`; không sửa tay. Cột cuối là số file trong `content/` đang dùng nguồn (`–`: chưa khai báo qua trường `src`).', '',
    '| Nguồn | Giấy phép | Ghi công | File |', '| --- | --- | --- | --- |', ...rows, '',
    'Các file sau chứa dữ liệu chia sẻ tương tự, được phát hành theo giấy phép ghi bên cạnh (đã chỉnh sửa so với bản gốc):', '',
    ...(sa.length ? sa : ['- (chưa có)']), END].join('\n');
}

function apply(readme, block) {
  const a = readme.indexOf(START), b = readme.indexOf(END);
  if (a < 0 || b < a) throw new Error('README thiếu marker attribution');
  return readme.slice(0, a) + block + readme.slice(b + END.length);
}

function main(args) {
  const registry = json(registryFile), file = path.join(root, 'README.md');
  const old = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const next = apply(old, render(registry, scan(root, registry)));
  if (args.includes('--check')) {
    if (old !== next) throw new Error('README: phần ghi công đã cũ (chạy attribution.cjs)');
  } else fs.writeFileSync(file, next);
  console.log('attribution: ok');
}

module.exports = { scan, render, apply, START, END };
if (require.main === module) try { main(process.argv.slice(2)); } catch (e) { console.error('LỖI: ' + e.message); process.exit(1); }
