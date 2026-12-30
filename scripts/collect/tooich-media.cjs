#!/usr/bin/env node
// Download existing learning illustrations and speech clips. Never generates audio or downloads music.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { entities } = require('./tooich-documents.cjs');
const ROOT = path.resolve(__dirname, '../..'), ORIGIN = 'https://tooich.com';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}
function imageUrl(value) {
  if (typeof value !== 'string') throw new Error('Thiếu URL ảnh');
  if (value.startsWith('/media/vocab/')) value = '/api' + value;
  const url = new URL(value, ORIGIN);
  const local = url.origin === ORIGIN && /^\/api\/media\/vocab\/[\w.-]+$/.test(url.pathname);
  const commons = ['https://thumb.wikimedia.org', 'https://upload.wikimedia.org'].includes(url.origin);
  if ((!local && !commons) || url.username || url.password || url.hash) throw new Error('Host/path ảnh ngoài phạm vi');
  return url.href;
}
function speechUrl(manifestUrl, filename) {
  const base = new URL(manifestUrl);
  if (base.origin !== ORIGIN || !/^\/grammar-slides\/(?:[\w-]+\/audio|runtime\/audio-shared)\/manifest\.json$/.test(base.pathname)
      || !/^[\w-]+\.mp3$/.test(filename)) throw new Error('URL speech ngoài manifest');
  return new URL(filename, base).href;
}
function mediaExtension(bytes, kind) {
  if (kind === 'speech') {
    if (bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3';
    throw new Error('Không phải MP3');
  }
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'gif';
  throw new Error('Định dạng ảnh chưa hỗ trợ');
}
function speechLines(source) {
  return [...source.matchAll(/<teacher-say\b[^>]*>([\s\S]*?)<\/teacher-say>/gi)]
    .map(m => entities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function imageJobs(dir) {
  const jobs = new Map(), skipped = new Map();
  for (const f of fs.readdirSync(path.join(dir, 'raw')).filter(f => f.endsWith('.json'))) {
    const raw = read(path.join(dir, 'raw', f));
    if (!raw.endpoint.includes('/wordsets/')) continue;
    for (const item of raw.data.items || []) {
      const value = item.imageUrl || item.imageAsset?.imageUrl;
      if (!value) continue;
      try { const url = imageUrl(value); jobs.set(url, { url, kind: 'image' }); }
      catch (error) { skipped.set(value, error.message); }
    }
  }
  return { jobs: [...jobs.values()], skipped: [...skipped].map(([url, reason]) => ({ url, reason })) };
}
class MediaStore {
  constructor({ dir, interval = 250, fetchImpl = fetch, root = ROOT, repairJournal = false, validateJob = null }) {
    this.dir = dir; this.interval = interval; this.fetch = fetchImpl; this.last = 0; this.pauseUntil = 0;
    this.root = root;
    this.validateJob = validateJob;
    this.records = new Map(); this.requests = 0; this.cacheHits = 0;
    fs.mkdirSync(dir, { recursive: true }); this.journal = path.join(dir, 'downloads.jsonl');
    if (fs.existsSync(this.journal)) {
      const source = fs.readFileSync(this.journal, 'utf8'), lines = source.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i]) continue;
        try { const r = JSON.parse(lines[i]); this.records.set(r.url, r); }
        catch {
          if (i !== lines.length - 1) throw new Error('Journal media hỏng');
          if (repairJournal) fs.writeFileSync(this.journal, source.slice(0, source.lastIndexOf('\n') + 1));
        }
      }
    }
    const pauseFile = path.join(dir, 'pause.json');
    if (fs.existsSync(pauseFile)) this.pauseUntil = Date.parse(read(pauseFile).until) || 0;
  }
  record(value) { this.records.set(value.url, value); fs.appendFileSync(this.journal, JSON.stringify(value) + '\n'); }
  async response(url) {
    for (let attempt = 0; attempt < 3; attempt++) {
      do {
        const slot = Math.max(Date.now(), this.last + this.interval, this.pauseUntil); this.last = slot;
        await delay(Math.max(0, slot - Date.now()));
      } while (Date.now() < this.pauseUntil);
      this.requests++;
      let response;
      try { response = await this.fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) }); }
      catch { if (attempt < 2) { await delay(1000); continue; } throw new Error('Lỗi kết nối media'); }
      if (response.status === 429) {
        const after = response.headers.get('retry-after');
        const seconds = after && /^\d+$/.test(after) ? +after : Math.max(1, (Date.parse(after) - Date.now()) / 1000 || 10);
        await response.arrayBuffer(); this.pauseUntil = Math.max(this.pauseUntil, Date.now() + seconds * 1000);
        this.interval = Math.max(this.interval, 1000);
        write(path.join(this.dir, 'pause.json'), { until: new Date(this.pauseUntil).toISOString() });
        if (attempt < 2 && seconds <= 86400) continue;
      }
      if (response.status >= 500 && attempt < 2) { await response.arrayBuffer(); await delay(2000); continue; }
      if (!response.ok) { const e = new Error(`HTTP ${response.status}`); e.status = response.status; throw e; }
      return response;
    }
  }
  async manifest(url) {
    const parsed = new URL(url);
    speechUrl(url, 'probe.mp3'); // Validate the manifest's origin and directory without requesting an audio file.
    const file = path.join(this.dir, 'manifests', hash(url) + '.json');
    if (fs.existsSync(file)) {
      const cached = read(file);
      if (cached.url !== url || cached.sha256 !== hash(JSON.stringify(cached.data))) throw new Error('Checksum manifest speech lệch');
      return cached.data;
    }
    const response = await this.response(parsed.href), data = await response.json();
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Manifest speech sai schema');
    for (const [text, filename] of Object.entries(data)) { if (!text.trim()) throw new Error('Manifest thiếu câu nói'); speechUrl(url, filename); }
    write(file, { url, fetched_at: new Date().toISOString(), sha256: hash(JSON.stringify(data)), data });
    return data;
  }
  async download(job) {
    const prior = this.records.get(job.url);
    if (prior?.file && fs.existsSync(path.join(this.root, prior.file))) {
      if (hash(fs.readFileSync(path.join(this.root, prior.file))) !== prior.sha256) throw new Error('Checksum media lệch');
      this.cacheHits++; return;
    }
    if (prior?.error && [401, 403, 404].includes(prior.status)) return;
    try {
      if (this.validateJob) this.validateJob(job);
      else if (job.kind === 'image') imageUrl(job.url); else speechUrl(job.manifestUrl, path.posix.basename(new URL(job.url).pathname));
      const response = await this.response(job.url);
      if (Number(response.headers.get('content-length')) > 32 * 1024 * 1024) throw new Error('Media quá 32 MB');
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length; if (size > 32 * 1024 * 1024) throw new Error('Media quá 32 MB'); chunks.push(chunk);
      }
      if (!size) throw new Error('Media trống');
      const bytes = Buffer.concat(chunks), ext = mediaExtension(bytes, job.kind), digest = hash(bytes);
      const name = `tooich-${job.kind}-${digest.slice(0, 24)}.${ext}`;
      const file = job.kind === 'image' ? `content/assets/${name}` : `content/tooich-private/audio/${name}`;
      fs.mkdirSync(path.dirname(path.join(this.root, file)), { recursive: true });
      fs.writeFileSync(path.join(this.root, file) + '.tmp', bytes); fs.renameSync(path.join(this.root, file) + '.tmp', path.join(this.root, file));
      this.record({ url: job.url, kind: job.kind, file, name, sha256: digest, bytes: size, fetched_at: new Date().toISOString() });
    } catch (error) { this.record({ url: job.url, kind: job.kind, error: error.message, status: error.status, checked_at: new Date().toISOString() }); }
  }
  save(extra = {}) {
    const records = [...this.records.values()];
    const result = { updated_at: new Date().toISOString(), ...extra, requests: this.requests, cacheHits: this.cacheHits,
      downloadedImages: records.filter(r => r.kind === 'image' && r.file).length,
      downloadedSpeech: records.filter(r => r.kind === 'speech' && r.file).length,
      failed: records.filter(r => r.error).length, bytes: records.reduce((n, r) => n + (r.bytes || 0), 0) };
    write(path.join(this.dir, 'status.json'), result); return result;
  }
}

async function speechJobs(sourceDir, store) {
  const documents = path.join(sourceDir, 'documents'), docs = read(path.join(documents, 'manifest.json'));
  const sharedUrl = ORIGIN + '/grammar-slides/runtime/audio-shared/manifest.json';
  const shared = await store.manifest(sharedUrl), jobs = new Map(), bindings = {}, missing = [];
  for (const [text, file] of Object.entries(shared)) { const url = speechUrl(sharedUrl, file); jobs.set(url, { url, kind: 'speech', manifestUrl: sharedUrl, text }); }
  for (const deck of docs.completed) {
    const url = new URL('./audio/manifest.json', deck.url).href;
    let own;
    try { own = await store.manifest(url); }
    catch (error) { missing.push({ lesson: deck.id, url, error: error.message }); own = {}; }
    const byText = new Map();
    for (const [manifest, data] of [[sharedUrl, shared], [url, own]]) for (const [text, file] of Object.entries(data)) {
      const source = speechUrl(manifest, file), key = text.replace(/\s+/g, ' ').trim();
      byText.set(key, source); jobs.set(source, { url: source, kind: 'speech', manifestUrl: manifest, text });
    }
    const entry = docs.files[deck.url], source = fs.readFileSync(path.join(documents, entry.file), 'utf8');
    bindings[`tooich-grammar-${deck.id}`] = speechLines(source).map(text => ({ text, source: byText.get(text) || null }));
  }
  write(path.join(store.dir, 'speech-bindings.json'), { bindings, missingManifests: missing });
  return [...jobs.values()];
}

function bindMedia(sourceDir, store) {
  const contentDir = path.join(store.root, 'content/tooich-private');
  let imageRefs = 0, audioRefs = 0;
  const byId = new Map();
  for (const f of fs.readdirSync(path.join(sourceDir, 'raw')).filter(f => f.endsWith('.json'))) {
    const raw = read(path.join(sourceDir, 'raw', f));
    if (!raw.endpoint.includes('/wordsets/') || !raw.data.wordSet?.id) continue;
    for (const item of raw.data.items || []) {
      const value = item.imageUrl || item.imageAsset?.imageUrl;
      if (!value) continue;
      try {
        const record = store.records.get(imageUrl(value));
        if (record?.kind === 'image' && record.file) byId.set(`tooich:${raw.data.wordSet.id}:${item.id}`, '/api/assets/' + record.name);
      } catch { /* Unsupported origin was recorded in image-skipped.json. */ }
    }
  }
  for (const f of fs.readdirSync(contentDir).filter(f => f.endsWith('.json') && f !== 'grammar-documents.json')) {
    const file = path.join(contentDir, f), doc = read(file); let changed = false;
    for (const word of doc.course_words || []) {
      const url = byId.get(word.id);
      if (url) { imageRefs++; if (word.image_url !== url) { word.image_url = url; changed = true; } }
    }
    if (changed) write(file, doc);
  }
  const bindingsFile = path.join(store.dir, 'speech-bindings.json'), grammarFile = path.join(contentDir, 'grammar-documents.json');
  if (fs.existsSync(bindingsFile) && fs.existsSync(grammarFile)) {
    const bindings = read(bindingsFile).bindings, doc = read(grammarFile); let changed = false;
    for (const lesson of doc.lessons) {
      const clips = (bindings[lesson.id] || []).flatMap(line => {
        const record = line.source && store.records.get(line.source);
        return record?.file ? [{ text: line.text, url: '/api/assets/' + record.name }] : [];
      });
      audioRefs += clips.length;
      if (JSON.stringify(lesson.audio_clips || []) !== JSON.stringify(clips)) { lesson.audio_clips = clips; changed = true; }
    }
    if (changed) write(grammarFile, doc);
  }
  const report = { bound_at: new Date().toISOString(), imageRefs, audioRefs };
  write(path.join(store.dir, 'bindings.json'), report); return report;
}

async function main(args) {
  const sourceDir = path.join(ROOT, 'local/tooich'), mediaDir = path.join(sourceDir, 'media');
  const store = new MediaStore({ dir: mediaDir, repairJournal: !args.includes('--bind') });
  if (args.includes('--bind')) { console.log(JSON.stringify(bindMedia(sourceDir, store))); return; }
  const speech = args.includes('--images-only') ? [] : await speechJobs(sourceDir, store);
  const processed = new Set(); let rounds = 0;
  do {
    const images = args.includes('--speech-only') ? { jobs: [], skipped: [] } : imageJobs(sourceDir);
    const jobs = [...speech, ...images.jobs].filter(j => !processed.has(j.url)); let cursor = 0, done = 0;
    write(path.join(mediaDir, 'image-skipped.json'), images.skipped);
    store.save({ imageJobs: images.jobs.length, speechJobs: speech.length, running: true });
    async function worker() {
      while (cursor < jobs.length) {
        const job = jobs[cursor++]; await store.download(job); processed.add(job.url); done++;
        if (done % 100 === 0) console.log(JSON.stringify(store.save({ imageJobs: images.jobs.length, speechJobs: speech.length, running: true })));
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker)); rounds++;
    const run = read(path.join(sourceDir, 'run.json'));
    const finished = !!run.finished_at;
    // The vocabulary collector may have added images while this batch was downloading.
    const pending = args.includes('--speech-only') ? false : imageJobs(sourceDir).jobs.some(j => !processed.has(j.url));
    const running = args.includes('--watch') && (!finished || pending);
    console.log(JSON.stringify(store.save({ imageJobs: images.jobs.length, speechJobs: speech.length, running, rounds })));
    if (!running) break;
    if (!pending) await delay(30000);
  } while (true);
  console.log(JSON.stringify(bindMedia(sourceDir, store)));
}
module.exports = { imageUrl, speechUrl, mediaExtension, speechLines, imageJobs, MediaStore, speechJobs, bindMedia };
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
