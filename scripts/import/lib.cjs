// Thư viện dùng chung cho importer theo cấp (chỉ stdlib, không dùng mạng).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const readline = require('readline');
const { parseCsv } = require('../zh/lib.cjs');

const root = path.resolve(__dirname, '../..');
const defaultSources = path.join(root, 'local/sources');
const registryFile = path.join(root, 'content/sources.json');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function sha256(file) {
  const hash = crypto.createHash('sha256'), buf = Buffer.alloc(1 << 20), fd = fs.openSync(file, 'r');
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// Giấy phép được vào kho (LEVELS_PLAN §3.1). LGPL/Arphic chỉ là ngoại lệ cho dữ liệu nét chữ.
const ALLOWED = /^(CC0-1\.0|CC-BY(-SA)?(-\d\.\d(-[A-Z]{2})?)?|MIT|BSD-\d-Clause|Unicode-3\.0|GFDL-1\.3-or-later|LGPL-3\.0-or-later|Arphic-1999)$/;
const licenceAllowed = licence => String(licence).split(' AND ').every(l => ALLOWED.test(l));
const shareAlike = licence => String(licence).includes('BY-SA');

const missing = id => new Error(`thiếu nguồn ${id}: chạy node scripts/collect/collect.cjs --only ${id}`);

function openSources(dir = defaultSources) {
  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = fs.existsSync(manifestPath) ? json(manifestPath) : null;
  const verified = new Set();
  const entry = id => manifest?.sources[id] || (() => { throw missing(id); })();
  // Đường dẫn file thô, đã đối chiếu sha256 với manifest.
  function file(id, name) {
    const source = entry(id), pinned = source.files.find(f => f.file === name);
    const p = path.join(dir, source.lang, id, name);
    if (!pinned || !fs.existsSync(p)) throw missing(id);
    if (!verified.has(p)) {
      if (sha256(p) !== pinned.sha256) throw new Error(`sha256 lệch: ${id}/${name}`);
      verified.add(p);
    }
    return p;
  }
  // File trong extracted/: collect.cjs ghi dấu sha256 của file nén, khớp thì bản giải nén còn đúng.
  function extracted(id, archive, inner = archive.replace(/\.(gz|bz2)$/i, '')) {
    const raw = file(id, archive), out = path.join(path.dirname(raw), 'extracted');
    const mark = path.join(out, `.${archive}.sha256`), p = path.join(out, inner);
    const pinned = entry(id).files.find(f => f.file === archive).sha256;
    if (!fs.existsSync(p) || !fs.existsSync(mark) || fs.readFileSync(mark, 'utf8') !== pinned) throw missing(id);
    return p;
  }
  return { dir, manifest, has: id => !!manifest?.sources[id], file, extracted };
}

async function* lines(file) {
  let input = fs.createReadStream(file);
  if (file.endsWith('.gz')) input = input.pipe(zlib.createGunzip());
  for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) yield line.replace(/^\uFEFF/, '');
}
async function* tsv(file) { for await (const l of lines(file)) if (l && !l.startsWith('#')) yield l.split('\t'); }
async function* jsonl(file) { for await (const l of lines(file)) if (l) yield JSON.parse(l); }
// JMdict/KANJIDIC2 có định dạng đều (thẻ mở/đóng nằm riêng dòng) nên cắt khối theo dòng là đủ.
async function* xmlBlocks(file, tag) {
  let block = null;
  for await (const l of lines(file)) {
    if (l.trim() === `<${tag}>`) block = [];
    if (block) {
      block.push(l);
      if (l.trim() === `</${tag}>`) { yield block.join('\n'); block = null; }
    }
  }
}
// CSV nguồn nhỏ (vài nghìn dòng): đọc cả file, khóa theo dòng tiêu đề.
function csv(file) {
  const [head, ...rows] = parseCsv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// Mã nguồn: <catalog_id>[:<ref>][~ai] | ai | ai-norm | manual | auto | legacy | self | rule | template
// self/rule/template are the Korean pipeline's locally derived values (KOREAN_PLAN §5.4).
function parseSrc(code) {
  if (['ai', 'ai-norm', 'manual', 'auto', 'legacy', 'self', 'rule', 'template'].includes(code)) return { id: null, ref: '', ai: code === 'ai' || code === 'ai-norm' };
  const m = /^([a-z0-9][a-z0-9-]*)(?::([^~/\s]+))?(~ai)?$/.exec(code);
  return m ? { id: m[1], ref: m[2] || '', ai: !!m[3] } : null;
}

module.exports = { fs, path, root, defaultSources, registryFile, json, sha256, licenceAllowed, shareAlike, openSources, lines, tsv, jsonl, xmlBlocks, csv, parseSrc };
