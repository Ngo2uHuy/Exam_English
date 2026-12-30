#!/usr/bin/env node
// Sinh sổ nguồn content/sources.json từ scripts/collect/catalog.json và local/sources/manifest.json.
//   --check   kiểm sha256 và so byte; máy không có local/sources thì chỉ đối chiếu với catalog
const { fs, path, root, registryFile, json, licenceAllowed, shareAlike, openSources } = require('./lib.cjs');

const catalogFile = path.join(root, 'scripts/collect/catalog.json');
// CVDICT là dịch máy: báo cáo độ phủ và hàng đợi rà cần tách riêng.
const QUALITY = { cvdict: 'mt' };
const META = ['lang', 'licence', 'licence_url', 'homepage', 'attribution'];
const NOTE = 'Sổ nguồn dữ liệu mở, sinh bằng node scripts/import/registry.cjs; không sửa tay.';

const describe = s => ({
  id: s.id, name: s.title, ...Object.fromEntries(META.map(k => [k, s[k]])), share_alike: shareAlike(s.licence),
  ...(QUALITY[s.id] && { quality: QUALITY[s.id] }),
});

function build(catalog, sources) {
  const out = [];
  for (const s of catalog.sources) {
    if (!sources.has(s.id) || !licenceAllowed(s.licence)) continue;
    const files = sources.manifest.sources[s.id].files;
    for (const f of files) sources.file(s.id, f.file);
    out.push({ ...describe(s), files: files.map(f => ({ file: f.file, sha256: f.sha256, fetched_at: f.fetched_at })) });
  }
  // "resources": [] vì trình nạp nội dung đòi mỗi JSON trong content/ có một khoá nó biết.
  return JSON.stringify({ note: NOTE, resources: [], sources: out }, null, 2) + '\n';
}

function checkOffline(catalog, registry) {
  const byId = new Map(catalog.sources.map(s => [s.id, s]));
  for (const r of registry.sources) {
    const s = byId.get(r.id);
    if (!s || !licenceAllowed(r.licence)) throw new Error(`sổ nguồn: ${r.id} không có trong catalog hoặc giấy phép bị cấm`);
    for (const [k, v] of Object.entries(describe(s))) if (r[k] !== v) throw new Error(`sổ nguồn đã cũ: ${r.id}.${k}`);
  }
}

function main(args) {
  const catalog = json(catalogFile), sources = openSources();
  if (!sources.manifest) {
    if (!args.includes('--check')) throw new Error('thiếu local/sources/manifest.json: chạy node scripts/collect/collect.cjs');
    checkOffline(catalog, json(registryFile));
    return console.log('registry: offline, khớp catalog (bỏ qua đối chiếu bản thô)');
  }
  const text = build(catalog, sources);
  if (args.includes('--check')) {
    if (!fs.existsSync(registryFile) || fs.readFileSync(registryFile, 'utf8') !== text) throw new Error('content/sources.json đã cũ (chạy registry.cjs)');
  } else fs.writeFileSync(registryFile, text);
  console.log(`registry: ${JSON.parse(text).sources.length} nguồn`);
}

module.exports = { build, checkOffline };
if (require.main === module) try { main(process.argv.slice(2)); } catch (e) { console.error('LỖI: ' + e.message); process.exit(1); }
