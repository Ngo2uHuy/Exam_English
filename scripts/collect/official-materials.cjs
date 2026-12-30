'use strict';
// Public official downloads and their linked exercises; no generated exam content.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { parseRobots, allowed } = require('./collect.cjs');
const ROOT = path.resolve(__dirname, '../..'), UA = 'exam-english-collector/1.0';
const INDEX = 'https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test';
const ORIGINS = ['https://ielts.org', 'https://www.ets.org', 'https://www.eu.ets.org', 'https://ielts.inspera.com', 'https://demo-ielts.inspera.com'];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const decode = s => s.replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ');
function anchors(html, base) {
  return [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].flatMap(m => {
    try { return [{ url: new URL(decode(m[1]), base).href, title: decode(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim() }]; }
    catch { return []; }
  });
}
function discover(html, base = INDEX) {
  const bundles = new Map();
  for (const m of html.matchAll(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi)) {
    const links = anchors(m[1], base);
    for (const task of links.filter(l => /^https:\/\/(?:demo-)?ielts\.inspera\.com\/player\//.test(l.url))) {
      if (!/sample|task/i.test(task.title) || /song|music|lyrics|karaoke/i.test(task.title)) continue;
      const skill = /listening/i.test(task.title) ? 'listening' : /reading/i.test(task.title) ? 'reading' : /writing/i.test(task.title) ? 'writing' : null;
      if (!skill) continue;
      const companions = links.filter(l => l.url.startsWith('https://ielts.org/cdn/') && new URL(l.url).pathname.endsWith('.pdf'));
      bundles.set(task.url, { ...task, skill, companions });
    }
  }
  if (!bundles.size) throw new Error('Official sample page schema changed: no linked task bundles');
  return [...bundles.values()];
}
function network({ origins = ORIGINS, interval = 1000, fetchImpl = fetch } = {}) {
  const policies = new Map(); let last = 0;
  function trusted(url) {
    const u = new URL(url);
    if (u.username || u.password || !origins.includes(u.origin)) throw new Error('Unapproved download origin');
    return u;
  }
  async function request(url, maxBytes = 20 * 1024 * 1024, policy = true) {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const u = trusted(url);
      if (policy) {
        if (!policies.has(u.origin)) {
          const r = await request(u.origin + '/robots.txt', 512 * 1024, false);
          if (r.status === 404) policies.set(u.origin, { rules: [], delay: 0 });
          else if (r.status === 200 && /text\/plain/i.test(r.type)) policies.set(u.origin, parseRobots(r.bytes.toString('utf8')));
          else throw new Error('Robots policy unavailable');
        }
        if (!allowed(policies.get(u.origin).rules, u.pathname + u.search)) throw new Error('Blocked by robots.txt');
      }
      const delay = Math.max(interval, (policies.get(u.origin)?.delay || 0) * 1000);
      await new Promise(resolve => setTimeout(resolve, Math.max(0, last + delay - Date.now()))); last = Date.now();
      const response = await fetchImpl(u, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(25000), credentials: 'omit' });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location'); await response.body?.cancel();
        if (!location) throw new Error('Redirect without location');
        url = trusted(new URL(location, u).href).href; continue;
      }
      if (response.status !== 200) { await response.body?.cancel(); return { status: response.status, url: u.href, type: '', bytes: Buffer.alloc(0) }; }
      if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw new Error('Download too large'); }
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length; if (size > maxBytes) throw new Error('Download too large'); chunks.push(chunk);
      }
      return { status: response.status, url: u.href, type: response.headers.get('content-type') || '', bytes: Buffer.concat(chunks) };
    }
    throw new Error('Too many redirects');
  }
  return request;
}
function pdfOK(r) { return r.status === 200 && /application\/pdf/i.test(r.type) && r.bytes.subarray(0, 5).toString() === '%PDF-'; }
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n'); fs.renameSync(file + '.tmp', file);
}
async function collect({ root = ROOT, output = path.join(root, 'data/online'), content = path.join(output, 'staged-content'), request = network() } = {}) {
  // Collect into a staging directory. A verified live snapshot stays immutable until reload.
  const dataCatalog = path.join(root, 'data/catalog.json');
  if (fs.existsSync(dataCatalog)) {
    const active = read(dataCatalog).content;
    const canonical = file => {
      const resolved = fs.existsSync(file) ? fs.realpathSync(file) : path.resolve(file);
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    if (active?.runtimeActive && canonical(content) === canonical(path.resolve(root, active.path))) {
      throw new Error('Cannot write into the active content snapshot; collect to a new staging directory');
    }
  }
  const baseCatalog = read(path.join(root, 'content/resources/websites.json')).resources;
  const manifestFile = path.join(output, 'manifest.json');
  const old = fs.existsSync(manifestFile) ? read(manifestFile) : { documents: [] };
  fs.mkdirSync(path.join(output, 'files'), { recursive: true });
  fs.mkdirSync(content, { recursive: true });
  const page = await request(INDEX, 3 * 1024 * 1024);
  if (page.status !== 200 || !/text\/html/i.test(page.type)) throw new Error('Official sample index unavailable');
  const bundles = discover(page.bytes.toString('utf8'));
  const documents = new Map();
  for (const r of baseCatalog.filter(r => ['ETS', 'IELTS.org'].includes(r.provider) && new URL(r.url).pathname.endsWith('.pdf'))) documents.set(r.url, { url: r.url, title: r.title, provider: r.provider, skill: r.skill, exam: r.exam });
  for (const b of bundles) for (const r of b.companions) documents.set(r.url, { ...r, provider: 'IELTS.org', skill: b.skill, exam: 'ielts' });
  const manifest = { version: 1, fetched_at: new Date().toISOString(), source: INDEX, sourceSha256: sha(page.bytes),
    scope: 'Linked official sample tasks + PDF companions; interactive questions remain on source site; no AI-generated questions', documents: [], bundles: [] };
  fs.writeFileSync(path.join(output, 'official-sample-index.html'), page.bytes);
  for (const doc of documents.values()) {
    try {
      const cached = old.documents.find(r => r.url === doc.url && r.status === 'downloaded');
      if (cached) {
        if (!/^files\/[a-f0-9]{64}\.pdf$/.test(cached.file) || sha(fs.readFileSync(path.join(output, cached.file))) !== cached.sha256) throw new Error('Cached PDF integrity mismatch');
        manifest.documents.push(cached);
      } else {
        const response = await request(doc.url);
        if (!pdfOK(response)) throw new Error(`PDF unavailable (HTTP ${response.status})`);
        const digest = sha(response.bytes), file = 'files/' + digest + '.pdf';
        fs.writeFileSync(path.join(output, file), response.bytes);
        manifest.documents.push({ ...doc, final_url: response.url, status: 'downloaded', file, sha256: digest, bytes: response.bytes.length, fetched_at: new Date().toISOString() });
      }
    } catch (e) { manifest.documents.push({ ...doc, status: 'skipped', reason: e.message }); }
    atomic(manifestFile, manifest);
  }
  const existing = new Set(baseCatalog.map(r => r.url)), resources = [];
  for (const bundle of bundles) {
      // An official outbound link is evidence of provenance, not an offline question download.
      manifest.bundles.push({ ...bundle, status: 'linked-online', verification: 'linked-from-official-index', checked_at: new Date().toISOString(), offlineQuestions: false });
      if (!existing.has(bundle.url)) resources.push({ id: 'official-ielts-' + sha(bundle.url).slice(0, 16), title: bundle.title,
        provider: 'IELTS.org', url: bundle.url, exam: 'ielts', skill: bundle.skill, kind: 'practice', access: 'free',
        license_note_vi: 'Bài mẫu chính thức IELTS; mở bài gốc tại nguồn, không gán giấy phép mở.',
        description_vi: `Bài tập ${bundle.skill} chính thức. ${bundle.companions.length} tài liệu đáp án/transcript đi kèm được lập chỉ mục trong kho data.`,
        verified_at: new Date().toISOString().slice(0, 10), check_note_vi: 'Được liên kết từ trang IELTS.org đã tải HTTP 200; chưa kiểm nội dung câu hỏi tương tác hoặc nhập thành đề chấm offline.' });
    atomic(manifestFile, manifest);
  }
  if (!fs.existsSync(content)) throw new Error('Curated content snapshot is required before integration');
  atomic(path.join(content, 'resources/official-collected.json'), { resources });
  const labels = { listening: 'Nghe', reading: 'Đọc', writing: 'Viết', speaking: 'Nói' };
  const lessons = ['listening', 'reading', 'writing', 'speaking'].flatMap((skill, i) => {
    const groups = manifest.bundles.filter(b => b.skill === skill && b.status === 'linked-online');
    const pdfs = manifest.documents.filter(d => d.skill === skill && d.status === 'downloaded'
      && !groups.some(b => b.companions.some(c => c.url === d.url)));
    if (!groups.length && !pdfs.length) return [];
    const body = groups.map(b => `### ${b.title}\n\n[Bài tập gốc](${b.url})\n\n` + b.companions.map(c => {
      const stored = manifest.documents.find(d => d.url === c.url && d.status === 'downloaded');
      return `- [${c.title}](${c.url})${stored ? ' · có bản PDF trong kho data/online' : ' · chưa tải được'}`;
    }).join('\n')).join('\n\n') + '\n\n' + pdfs.map(d => `- [${d.title}](${d.url}) · có bản PDF trong kho data/online`).join('\n');
    return [{ id: 'official-ielts-collected-' + skill, exam: 'ielts', skill, section: '', title: 'IELTS chính thức · ' + labels[skill],
      level_min: 1, order: 5000 + i, body_md: `Nguồn: [IELTS.org](${INDEX}). Bài mẫu theo dạng câu hỏi, không phải đề thi đầy đủ. Làm bài tại nguồn rồi đối chiếu đáp án/transcript được liên kết bên dưới. Không tự sinh đề hoặc đáp án bằng AI.\n\n` + body }];
  });
  atomic(path.join(content, 'private-materials/official-ielts.json'), { lessons });
  manifest.integratedResources = resources.length; manifest.integratedLessons = lessons.length;
  manifest.contentTarget = path.resolve(content); manifest.runtimeActivated = false;
  manifest.complete = manifest.documents.every(d => d.status === 'downloaded') && manifest.bundles.every(b => b.status === 'linked-online');
  atomic(manifestFile, manifest);
  return { documents: manifest.documents.filter(d => d.status === 'downloaded').length,
    skippedDocuments: manifest.documents.filter(d => d.status === 'skipped').length, onlineTasks: resources.length, lessons: lessons.length, complete: manifest.complete };
}
module.exports = { anchors, discover, network, pdfOK, collect };
if (require.main === module) collect().then(r => { console.log(JSON.stringify(r)); if (!r.complete) process.exitCode = 2; }).catch(e => { console.error(e.message); process.exitCode = 1; });
