#!/usr/bin/env node
// Thu thập dữ liệu học ngôn ngữ có giấy phép mở theo scripts/collect/catalog.json vào local/sources/<lang>/<id>/ (gitignore).
//   node scripts/collect/collect.cjs [--lang zh] [--only id1,id2] [--check] [--update-hashes] [--list]
//   --lang X          chỉ nguồn có lang = X (en|zh|ja|ko|multi)
//   --only a,b        chỉ các id này; nguồn "optional" chỉ tải khi được nêu ở đây
//   --check           kiểm file đã tải với sha256 đã ghim, không dùng mạng
//   --update-hashes   chấp nhận sha256 mới của nguồn "rolling" và ghi lại vào catalog
//   --list            in danh mục, không tải
// File đã có và khớp sha256 thì bỏ qua; muốn lấy bản mới của nguồn "rolling" thì xoá file đó rồi chạy với --update-hashes.
// url có "accept" thì gửi kèm header Accept (release asset qua api.github.com cần application/octet-stream).
// Chỉ GET công khai, tuần tự, nghỉ giữa các lần tải và theo robots.txt; User-Agent chung, không gửi thông tin cá nhân.
// Nguồn "manual" (cần đăng nhập, API key, captcha hoặc chưa có bản tải hợp lệ) chỉ in hướng dẫn, không tự động vượt qua.
// Giải nén vào extracted/: zip/tar.* bằng tar của Windows (bsdtar); .gz đơn bằng zlib; .bz2 đơn bằng bzip2 (Git for Windows) vì bsdtar không đọc bz2 trần.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const root = path.resolve(__dirname, '../..');
// Biến môi trường chỉ để test chạy trên thư mục tạm.
const catalogFile = process.env.COLLECT_CATALOG || path.join(__dirname, 'catalog.json');
const outRoot = process.env.COLLECT_OUT || path.join(root, 'local/sources');
const UA = 'exam-english-collector/1.0';
const DELAY_MS = 1000, RETRIES = 4;

const argv = process.argv.slice(2);
const flag = n => argv.includes(n);
const opt = n => { const i = argv.findIndex(a => a === n || a.startsWith(n + '=')); if (i < 0) return null; return argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1]; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' KB' : n + ' B';
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

function loadCatalog(file = catalogFile) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// Trả về danh sách lỗi schema (rỗng = hợp lệ); test dùng chung.
function validate(cat) {
  const errs = [], ids = new Set();
  const http = u => /^https?:\/\/\S+$/.test(u);
  if (!Array.isArray(cat.sources)) return ['thiếu mảng sources'];
  for (const s of cat.sources) {
    const at = `nguồn ${s.id || '?'}`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(s.id || '')) errs.push(`${at}: id không hợp lệ`);
    if (ids.has(s.id)) errs.push(`${at}: id trùng`); ids.add(s.id);
    if (!['en', 'zh', 'ja', 'ko', 'multi'].includes(s.lang)) errs.push(`${at}: lang không hợp lệ`);
    for (const k of ['title', 'licence', 'attribution', 'format', 'approx_size']) if (!s[k] || typeof s[k] !== 'string') errs.push(`${at}: thiếu ${k}`);
    for (const k of ['homepage', 'licence_url']) if (!http(s[k] || '')) errs.push(`${at}: ${k} phải là http(s)`);
    for (const k of ['fields', 'levels']) if (!Array.isArray(s[k])) errs.push(`${at}: ${k} phải là mảng`);
    if (typeof s.manual !== 'boolean') errs.push(`${at}: manual phải là boolean`);
    if (s.manual && !s.instructions) errs.push(`${at}: manual cần instructions`);
    if (!Array.isArray(s.urls)) { errs.push(`${at}: urls phải là mảng`); continue; }
    if (!s.manual && !s.urls.length) errs.push(`${at}: không manual thì cần urls`);
    const names = new Set();
    for (const u of s.urls) {
      if (u.from) { if (!/^scripts\/[a-z]+\/[\w-]*sources\.json#[\w-]+$/.test(u.from)) errs.push(`${at}: from không hợp lệ ${u.from}`); continue; }
      if (!http(u.url || '')) errs.push(`${at}: url phải là http(s): ${u.url}`);
      if (!u.file || /[\\/]|^\.\.?$/.test(u.file)) errs.push(`${at}: file không hợp lệ ${u.file}`);
      if (names.has(u.file)) errs.push(`${at}: file trùng ${u.file}`); names.add(u.file);
      if (u.sha256 && !/^[0-9a-f]{64}$/.test(u.sha256)) errs.push(`${at}: sha256 sai dạng ${u.file}`);
    }
  }
  return errs;
}

// "from" trỏ sang manifest của pipeline zh/ja để một file không bị ghim ở hai nơi.
const refCache = new Map();
function resolve(s, u) {
  if (!u.from) return { url: u.url, file: u.file, sha256: u.sha256 || '', accept: u.accept, own: u };
  const [mf, id] = u.from.split('#');
  if (!refCache.has(mf)) refCache.set(mf, JSON.parse(fs.readFileSync(path.join(root, mf), 'utf8')));
  const f = refCache.get(mf).files.find(x => x.id === id);
  if (!f) throw new Error(`${s.id}: không thấy ${u.from}`);
  const lang = path.basename(path.dirname(mf));
  return { url: f.url, file: path.basename(f.path), sha256: f.sha256 || '', copyFrom: path.join(root, `local/${lang}-sources`, f.path), ref: u.from };
}

// robots.txt: nhóm khớp tên UA, không có thì nhóm "*"; luật dài nhất thắng, Allow thắng khi dài bằng nhau.
const robotsCache = new Map();
async function robots(url) {
  const { origin } = new URL(url);
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let v = { rules: [], delay: 0 };
  try {
    const r = await fetch(origin + '/robots.txt', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (r.ok && /text\/plain/.test(r.headers.get('content-type') || '')) v = parseRobots(await r.text());
  } catch { /* không đọc được robots.txt thì coi như không cấm */ }
  robotsCache.set(origin, v); return v;
}
function parseRobots(text) {
  const groups = []; let cur = null, lastUa = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').trim().match(/^([\w-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!lastUa) groups.push(cur = { agents: [], rules: [], delay: 0 }); cur.agents.push(v.toLowerCase()); lastUa = true; continue; }
    lastUa = false; if (!cur) continue;
    if (k === 'allow' || k === 'disallow') { if (v) cur.rules.push({ allow: k === 'allow', path: v }); }
    else if (k === 'crawl-delay') cur.delay = +v || 0;
  }
  const mine = groups.filter(g => g.agents.some(a => a !== '*' && UA.toLowerCase().startsWith(a)));
  const g = mine.length ? mine : groups.filter(x => x.agents.includes('*'));
  return { rules: g.flatMap(x => x.rules), delay: Math.max(0, ...g.map(x => x.delay)) };
}
function allowed(rules, pathname) {
  let best = null;
  for (const r of rules) {
    const end = r.path.endsWith('$'), p = end ? r.path.slice(0, -1) : r.path;
    const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, c => '\\' + c).replace(/\*/g, '.*') + (end ? '$' : ''));
    if (re.test(pathname) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

// Tải vào .part (resume bằng Range nếu máy chủ hỗ trợ), thử lại với backoff, xong mới đổi tên.
async function download(url, dest, accept) {
  const part = dest + '.part';
  for (let i = 0; ; i++) {
    try {
      const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
      const headers = { 'User-Agent': UA }; if (accept) headers.Accept = accept; if (have) headers.Range = `bytes=${have}-`;
      const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(10 * 60000) });
      if (r.status === 416) { fs.renameSync(part, dest); return; }
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.fatal = r.status >= 400 && r.status < 500 && r.status !== 429; throw e; }
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(part, { flags: have && r.status === 206 ? 'a' : 'w' }));
      fs.renameSync(part, dest); return;
    } catch (e) {
      if (e.fatal || i + 1 >= RETRIES) throw e;
      const wait = 2000 * 2 ** i; console.error(`  thử lại sau ${wait / 1000}s: ${e.message}`); await sleep(wait);
    }
  }
}

const tarBin = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:/Windows', 'System32/tar.exe') : 'tar';
let bzip2Bin;
function findBzip2() {
  const cands = ['bzip2', 'C:/Program Files/Git/usr/bin/bzip2.exe', 'C:/Program Files/Git/mingw64/bin/bzip2.exe'];
  return cands.find(c => spawnSync(c, ['--help'], { stdio: 'ignore' }).status === 0) || null;
}

// Đánh dấu bằng sha256 của file nguồn để không giải nén lại khi file không đổi.
async function extract(dir, file, hash) {
  const src = path.join(dir, file), out = path.join(dir, 'extracted');
  const isArchive = /\.(zip|tgz|tar|tar\.(gz|bz2|xz|zst))$/i.test(file), m = file.match(/^(.*)\.(gz|bz2)$/i);
  if (!isArchive && !m) return null;
  const mark = path.join(out, `.${file}.sha256`);
  if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === hash) return 'đã có';
  fs.mkdirSync(out, { recursive: true });
  if (isArchive) {
    const to = path.join(out, file.replace(/\.(zip|tgz|tar(\.\w+)?)$/i, ''));
    fs.mkdirSync(to, { recursive: true });
    const r = spawnSync(tarBin, ['-xf', src, '-C', to], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`tar ${file}: ${(r.stderr || r.error || '').toString().trim()}`);
  } else if (m[2].toLowerCase() === 'gz') {
    await pipeline(fs.createReadStream(src), zlib.createGunzip(), fs.createWriteStream(path.join(out, m[1])));
  } else {
    if (bzip2Bin === undefined) bzip2Bin = findBzip2();
    if (!bzip2Bin) return 'chưa giải nén (không có bzip2)';
    const fd = fs.openSync(path.join(out, m[1]), 'w');
    const r = spawnSync(bzip2Bin, ['-dc', src], { stdio: ['ignore', fd, 'pipe'] }); fs.closeSync(fd);
    if (r.status !== 0) throw new Error(`bzip2 ${file}: ${r.stderr}`);
  }
  fs.writeFileSync(mark, hash);
  return 'xong';
}

function printTable(rows, cols) {
  const w = cols.map(c => Math.max(c.length, ...rows.map(r => String(r[c] ?? '').length)));
  const line = r => cols.map((c, i) => String(r[c] ?? '').padEnd(w[i])).join('  ').trimEnd();
  console.log(line(Object.fromEntries(cols.map(c => [c, c])))); console.log(w.map(n => '-'.repeat(n)).join('  '));
  for (const r of rows) console.log(line(r));
}

function selectSources(cat) {
  const lang = opt('--lang'), only = opt('--only') ? new Set(opt('--only').split(',').map(x => x.trim()).filter(Boolean)) : null;
  if (only) for (const id of only) if (!cat.sources.some(s => s.id === id)) throw new Error(`không có nguồn id=${id}`);
  return cat.sources.filter(s => (!lang || s.lang === lang) && (!only || only.has(s.id)) && (!s.optional || (only && only.has(s.id))));
}

function dirSize(p) {
  if (!fs.existsSync(p)) return 0;
  const st = fs.statSync(p); if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((a, n) => a + dirSize(path.join(p, n)), 0);
}

function check(sel) {
  const rows = []; let bad = 0;
  for (const s of sel) {
    if (s.manual) { rows.push({ id: s.id, lang: s.lang, licence: s.licence, size: '', status: 'manual' }); continue; }
    let size = 0; const issues = [];
    for (const u of s.urls) {
      const f = resolve(s, u), p = path.join(outRoot, s.lang, s.id, f.file);
      if (!fs.existsSync(p)) { issues.push(`thiếu ${f.file}`); continue; }
      size += fs.statSync(p).size;
      if (!f.sha256) issues.push(`chưa ghim ${f.file}`);
      else if (sha(p) !== f.sha256) issues.push(`sha256 lệch ${f.file}`);
    }
    if (issues.length) bad++;
    rows.push({ id: s.id, lang: s.lang, licence: s.licence, size: fmt(size), status: issues.length ? issues.join('; ') : 'ok' });
  }
  printTable(rows, ['id', 'lang', 'licence', 'size', 'status']);
  return bad;
}

async function collect(cat, sel) {
  const update = flag('--update-hashes');
  const manifestFile = path.join(outRoot, 'manifest.json');
  fs.mkdirSync(outRoot, { recursive: true });
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { sources: {} };
  const rows = []; let failed = 0, catalogDirty = false, lastFetch = 0;
  for (const s of sel) {
    if (s.manual) { rows.push({ id: s.id, lang: s.lang, licence: s.licence, size: '', status: 'manual' }); console.log(`[${s.id}] manual: ${s.instructions}`); continue; }
    const dir = path.join(outRoot, s.lang, s.id); fs.mkdirSync(dir, { recursive: true });
    const files = [], notes = []; let err = null, changed = false;
    for (const u of s.urls) {
      try {
        const f = resolve(s, u), dest = path.join(dir, f.file);
        let h = fs.existsSync(dest) ? sha(dest) : null, how = 'có sẵn';
        if (!h || (f.sha256 && h !== f.sha256)) {
          if (f.copyFrom && f.sha256 && fs.existsSync(f.copyFrom) && sha(f.copyFrom) === f.sha256) { fs.copyFileSync(f.copyFrom, dest); how = 'chép local'; }
          else {
            const rb = await robots(f.url), { pathname, search } = new URL(f.url);
            if (!allowed(rb.rules, pathname + search)) throw new Error(`robots.txt cấm ${f.url}`);
            const wait = lastFetch + Math.max(DELAY_MS, Math.min(rb.delay, 10) * 1000) - Date.now(); if (wait > 0) await sleep(wait);
            console.log(`[${s.id}] tải ${f.url}`);
            await download(f.url, dest, f.accept); lastFetch = Date.now(); how = 'tải';
          }
          h = sha(dest);
        }
        if (f.sha256 && h !== f.sha256) {
          if (!update || f.ref) {
            fs.renameSync(dest, dest + '.mismatch');
            throw new Error(`sha256 lệch ${f.file} (ghim ${f.sha256.slice(0, 12)}, nhận ${h.slice(0, 12)}); ${f.ref ? `ghim lại ở ${f.ref.split('#')[0]}` : 'chạy --update-hashes nếu nguồn đã cập nhật'}`);
          }
          notes.push(`cập nhật hash ${f.file}`);
        }
        if (f.own && f.own.sha256 !== h) { f.own.sha256 = h; catalogDirty = changed = true; }
        const ex = s.extract === false || u.extract === false ? null : await extract(dir, f.file, h);
        if (ex && ex !== 'xong' && ex !== 'đã có') notes.push(`${f.file}: ${ex}`);
        const prev = (manifest.sources[s.id]?.files || []).find(x => x.file === f.file && x.sha256 === h);
        const keep = how === 'có sẵn' && prev;
        files.push({ file: f.file, url: f.url, bytes: fs.statSync(dest).size, sha256: h, fetched_at: keep ? prev.fetched_at : now(), via: keep ? prev.via : how });
      } catch (e) { err = e.message; console.error(`[${s.id}] LỖI: ${err}`); break; }
    }
    if (!err && (changed || (!s.fetched_at && files.length))) { s.fetched_at = now(); catalogDirty = true; }
    if (err) failed++;
    else manifest.sources[s.id] = { lang: s.lang, title: s.title, licence: s.licence, licence_url: s.licence_url, attribution: s.attribution, rolling: !!s.rolling, files, disk_bytes: dirSize(dir), checked_at: now() };
    rows.push({ id: s.id, lang: s.lang, licence: s.licence, size: fmt(dirSize(dir)), status: err ? 'LỖI: ' + err.slice(0, 80) : ['ok', ...notes].join('; ') });
  }
  if (catalogDirty) fs.writeFileSync(catalogFile, JSON.stringify(cat, null, 2) + '\n');
  manifest.generated_at = now();
  manifest.total_disk_bytes = Object.entries(manifest.sources).reduce((a, [id, s]) => a + dirSize(path.join(outRoot, s.lang, id)), 0);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  printTable(rows, ['id', 'lang', 'licence', 'size', 'status']);
  console.log(`Tổng trên đĩa (${path.relative(root, outRoot) || outRoot}): ${fmt(manifest.total_disk_bytes)}`);
  return failed;
}

async function main() {
  const cat = loadCatalog(), errs = validate(cat);
  if (errs.length) { console.error('catalog.json không hợp lệ:\n  ' + errs.join('\n  ')); process.exit(1); }
  const sel = selectSources(cat);
  if (flag('--list')) {
    printTable(sel.map(s => ({ id: s.id, lang: s.lang, licence: s.licence, size: s.approx_size, flags: [s.manual && 'manual', s.optional && 'optional', s.rolling && 'rolling'].filter(Boolean).join(',') })), ['id', 'lang', 'licence', 'size', 'flags']);
    return;
  }
  const bad = flag('--check') ? check(sel) : await collect(cat, sel);
  if (bad) { console.error(`${bad} nguồn có lỗi`); process.exit(1); }
}

if (require.main === module) main().catch(e => { console.error('LỖI: ' + e.message); process.exit(1); });
module.exports = { validate, parseRobots, allowed, loadCatalog };
