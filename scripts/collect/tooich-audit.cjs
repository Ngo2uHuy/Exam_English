#!/usr/bin/env node
// Offline source-to-import and media integrity audit. Coverage is separate from integrity.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { buildContent, pageData } = require('./tooich.cjs');
const { imageUrl, speechUrl, mediaExtension, speechLines, imageJobs } = require('./tooich-media.cjs');
const { lessonMarkdown, drillContent } = require('./tooich-documents.cjs');
const { readDrills } = require('./tooich-literals.cjs');
const { auditBlog } = require('./tooich-blog.cjs');
const { auditVideoImport } = require('./tooich-video-import.cjs');
const { auditCommunity } = require('./tooich-community.cjs');
const { auditExams } = require('./tooich-exams-audit.cjs');
const ROOT = path.resolve(__dirname, '../..'), ORIGIN = 'https://tooich.com';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const equal = (a, b, message) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(message); };

function auditRaw(dir) {
  const files = new Map(); let entries = 0;
  for (const name of fs.readdirSync(path.join(dir, 'raw')).filter(f => f.endsWith('.json'))) {
    const file = path.join(dir, 'raw', name), r = read(file);
    if (typeof r.endpoint !== 'string' || !r.endpoint.startsWith('/api/') || r.endpoint.startsWith('/api/auth/')
        || name !== hash(r.endpoint) + '.json' || r.sha256 !== hash(JSON.stringify(r.data))) throw new Error(`Raw cache không hợp lệ: ${name}`);
    const m = r.endpoint.match(/^\/api\/vocab\/wordsets\/([\w-]+)\/items\?page=(\d+)&pageSize=50$/);
    if (m) { pageData(r.data, +m[2], m[1]); entries += r.data.items.length; }
    files.set(r.endpoint, file);
  }
  return { files, entries, data(endpoint) { const file = files.get(endpoint); if (!file) throw new Error(`Thiếu raw ${endpoint}`); return read(file).data; } };
}

function auditMedia(root, dir) {
  const records = new Map(), journal = path.join(dir, 'media/downloads.jsonl');
  if (fs.existsSync(journal)) {
    const lines = fs.readFileSync(journal, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      try { const r = JSON.parse(lines[i]); records.set(r.url, r); }
      catch { if (i !== lines.length - 1) throw new Error('Journal media hỏng'); }
    }
  }
  let bytes = 0, images = 0, speech = 0; const verified = new Set();
  for (const r of records.values()) {
    if (!['image', 'speech'].includes(r.kind)) throw new Error('Loại media không hợp lệ');
    if (r.kind === 'image') { if (imageUrl(r.url) !== r.url) throw new Error('URL ảnh lệch'); }
    else if (speechUrl(new URL('manifest.json', r.url).href, path.posix.basename(new URL(r.url).pathname)) !== r.url) throw new Error('URL speech lệch');
    if (r.error) continue;
    const suffix = r.kind === 'image' ? '(png|jpg|webp|gif)' : '(mp3)';
    if (!new RegExp(`^tooich-${r.kind}-[a-f0-9]{24}\\.${suffix}$`).test(r.name || '')
        || !/^[a-f0-9]{64}$/.test(r.sha256 || '') || !r.name.includes(r.sha256.slice(0, 24))) throw new Error('Tên/hash media không hợp lệ');
    const expected = r.kind === 'image' ? `content/assets/${r.name}` : `content/tooich-private/audio/${r.name}`;
    if (r.file !== expected) throw new Error('Đường dẫn media lệch root');
    if (!verified.has(r.file)) {
      const data = fs.readFileSync(path.join(root, r.file));
      if (hash(data) !== r.sha256 || data.length !== r.bytes || path.extname(r.name) !== '.' + mediaExtension(data, r.kind)) throw new Error(`Media hỏng: ${r.name}`);
      verified.add(r.file); bytes += data.length;
    }
    if (r.kind === 'image') images++; else speech++;
  }
  return { records, bytes, images, speech, uniqueFiles: verified.size };
}

function auditWords(root, dir, raw, media) {
  const catalog = raw.data('/api/vocab/catalog').categories.flatMap(c => c.paths), imported = [], missingImports = [], missingArchives = [];
  let archivedEntries = 0, importedWords = 0, imageRefs = 0, pendingImageBindings = 0;
  const blocked = [];
  for (const [index, p] of catalog.entries()) {
    const file = path.join(dir, 'paths', p.slug + '.json');
    if (!fs.existsSync(file)) { missingArchives.push(p.slug); continue; }
    const a = read(file), info = raw.data(`/api/vocab/paths/${p.slug}`);
    equal(a.info, info, `Path archive lệch raw: ${p.slug}`);
    if (a.source !== ORIGIN || a.info.path.slug !== p.slug || a.complete !== (a.sets.length === info.wordSets.length)) throw new Error(`Trạng thái archive sai: ${p.slug}`);
    const byId = new Map();
    for (const { set, items } of a.sets) {
      equal(set, info.wordSets.find(s => s.id === set.id), `Metadata bộ từ lệch: ${set.id}`);
      const fromRaw = []; let total = 1;
      for (let page = 1; page <= total; page++) {
        const data = raw.data(`/api/vocab/wordsets/${set.id}/items?page=${page}&pageSize=50`);
        pageData(data, page, set.id); total = data.totalPages; fromRaw.push(...data.items);
      }
      equal(items, fromRaw, `Nội dung bộ từ lệch raw: ${set.id}`); archivedEntries += items.length;
      for (const item of items) byId.set(`tooich:${set.id}:${item.id}`, item);
    }
    for (const set of info.wordSets) if (!a.sets.some(s => s.set.id === set.id)) blocked.push({ path: p.slug, set: set.id });
    const expected = buildContent(info, a.sets, 1000 + index);
    equal(a.references, expected.references, `ID nguồn lệch: ${p.slug}`);
    const target = path.join(root, 'content/tooich-private', p.slug + '.json');
    if (!fs.existsSync(target)) { if (a.sets.length) missingImports.push(p.slug); continue; }
    const actual = read(target);
    for (const word of actual.course_words) {
      const source = byId.get(word.id), value = source?.imageUrl || source?.imageAsset?.imageUrl;
      let record;
      if (value) { try { record = media.records.get(imageUrl(value)); } catch { /* Counted as unsupported by imageJobs. */ } }
      const local = record?.file ? '/api/assets/' + record.name : null;
      if (word.image_url && word.image_url !== local) throw new Error(`Ảnh gắn sai nguồn: ${word.id}`);
      if (word.image_url) imageRefs++; else if (local) pendingImageBindings++;
      word.image_url = null;
    }
    equal(actual, expected.content, `Bản nhập lệch archive: ${p.slug}`);
    imported.push({ slug: p.slug, sets: a.sets.length, totalSets: info.wordSets.length, partial: !a.complete });
    importedWords += actual.course_words.length;
  }
  return { catalogPaths: catalog.length, imported, missingImports, missingArchives, blocked, archivedEntries,
    unarchivedRawEntries: raw.entries - archivedEntries, importedWords, imageRefs, pendingImageBindings };
}

function manifestData(dir, url) {
  const r = read(path.join(dir, 'media/manifests', hash(url) + '.json'));
  if (r.url !== url || r.sha256 !== hash(JSON.stringify(r.data))) throw new Error('Manifest speech lệch hash');
  for (const filename of Object.values(r.data)) speechUrl(url, filename);
  return r.data;
}
function auditDocuments(root, dir, media) {
  const folder = path.join(dir, 'documents'), m = read(path.join(folder, 'manifest.json'));
  for (const entry of Object.values(m.files)) {
    if (path.basename(entry.file) !== entry.file || hash(fs.readFileSync(path.join(folder, entry.file))) !== entry.sha256) throw new Error('Tài liệu gốc lệch hash');
  }
  const catalogEntry = m.files[ORIGIN + '/grammar-slides/manifest.json'];
  const catalog = read(path.join(folder, catalogEntry.file)), sourceUrl = new URL(m.drillSource.url);
  if (sourceUrl.origin !== ORIGIN || !/^\/assets\/[\w.-]+\.js$/.test(sourceUrl.pathname)) throw new Error('Module grammar ngoài nguồn');
  const moduleFile = m.files[sourceUrl.href]?.file;
  const source = fs.readFileSync(moduleFile ? path.join(folder, moduleFile) : path.join(dir, path.basename(sourceUrl.pathname)), 'utf8');
  const original = read(path.join(folder, 'drills.json'));
  if (hash(source) !== m.drillSource.sha256 || original.sha256 !== hash(source) || original.source !== sourceUrl.href) throw new Error('Nguồn drill lệch hash');
  equal(original.drills, readDrills(source), 'Drill JSON lệch literal công khai');
  const decks = catalog.decks.filter(d => !d.isDrill), drills = catalog.decks.filter(d => d.isDrill);
  equal(m.drills, drills, 'Metadata drill lệch manifest');
  equal(m.completed.map(d => d.id), decks.map(d => d.id), 'Danh sách tài liệu chưa đủ');
  const embedded = drillContent(original.drills, drills), actual = read(path.join(root, 'content/tooich-private/grammar-documents.json'));
  equal(Object.keys(actual).sort(), ['source', 'lessons', 'grammar_topics', 'grammar_exercises'].sort(), 'Tệp grammar có collection ngoài nguồn');
  equal(actual.grammar_topics, embedded.grammar_topics, 'Chủ điểm grammar lệch nguồn');
  equal(actual.grammar_exercises, embedded.grammar_exercises, 'Câu hỏi grammar lệch nguồn');
  const sharedUrl = ORIGIN + '/grammar-slides/runtime/audio-shared/manifest.json', shared = manifestData(dir, sharedUrl);
  const speechSources = new Set(); let audioRefs = 0, pendingAudioBindings = 0, linesWithoutRecording = 0, slides = 0;
  const lessons = decks.map((deck, index) => {
    const url = new URL('./lesson.html', ORIGIN + deck.url).href, entry = m.files[url];
    const html = fs.readFileSync(path.join(folder, entry.file), 'utf8'), ownUrl = new URL('./audio/manifest.json', url).href;
    const ownFile = path.join(dir, 'media/manifests', hash(ownUrl) + '.json');
    const own = fs.existsSync(ownFile) ? manifestData(dir, ownUrl) : {};
    const byText = new Map();
    for (const [manifest, values] of [[sharedUrl, shared], [ownUrl, own]]) for (const [text, name] of Object.entries(values)) {
      const source = speechUrl(manifest, name); speechSources.add(source); byText.set(text.replace(/\s+/g, ' ').trim(), source);
    }
    const expectedClips = speechLines(html).flatMap(text => {
      const source = byText.get(text), record = source && media.records.get(source);
      if (!source) linesWithoutRecording++;
      return record?.file ? [{ text, url: '/api/assets/' + record.name }] : [];
    });
    const lesson = actual.lessons.find(l => l.id === 'tooich-grammar-' + deck.id);
    if (!lesson) throw new Error(`Thiếu bài học ${deck.id}`);
    let cursor = 0;
    for (const clip of lesson.audio_clips || []) {
      while (cursor < expectedClips.length && JSON.stringify(clip) !== JSON.stringify(expectedClips[cursor])) cursor++;
      if (cursor >= expectedClips.length) throw new Error(`Giọng đọc gắn sai nguồn/thứ tự: ${deck.id}`);
      cursor++; audioRefs++;
    }
    pendingAudioBindings += expectedClips.length - (lesson.audio_clips || []).length; slides += deck.slideCount;
    return { id: `tooich-grammar-${deck.id}`, exam: 'toeic', skill: 'general', section: 'grammar', title: `Tooich · ${deck.title}`,
      level_min: 1, order: index + 1000, body_md: lessonMarkdown(html, deck) };
  });
  const normalized = actual.lessons.map(({ audio_clips, ...lesson }) => lesson);
  equal(normalized, lessons, 'Bài giảng lệch tài liệu gốc');
  return { lessons: lessons.length, slides, grammarTopics: embedded.grammar_topics.length, grammarQuestions: embedded.grammar_exercises.length,
    rejectedQuestions: embedded.rejected, audioRefs, pendingAudioBindings, linesWithoutRecording, speechSources };
}

function audit({ root = ROOT, dir = path.join(root, 'local/tooich') } = {}) {
  const raw = auditRaw(dir), media = auditMedia(root, dir), words = auditWords(root, dir, raw, media), docs = auditDocuments(root, dir, media), blog = auditBlog({ root, dir }), videos = auditVideoImport({ root, dir }), community = auditCommunity({ root, dir });
  const exams = fs.existsSync(path.join(dir,'exams/run.json')) ? auditExams({dir}) : null;
  const images = imageJobs(dir), run = read(path.join(dir, 'run.json'));
  const pendingImages = images.jobs.filter(j => !media.records.get(j.url)?.file), pendingSpeech = [...docs.speechSources].filter(url => !media.records.get(url)?.file);
  const complete = !!run.finished_at && !run.error && !words.blocked.length && !words.missingArchives.length && !words.missingImports.length
    && words.unarchivedRawEntries === 0 && !pendingImages.length && !pendingSpeech.length && !images.skipped.length
    && !words.pendingImageBindings && !docs.pendingAudioBindings && !docs.rejectedQuestions.length;
  const report = { checked_at: new Date().toISOString(), scope: 'Imported native/community vocabulary, grammar, blog, permitted captions and associated media; exam reader staging is audited separately and catalogs do not prove full content was collected.', integrity: 'passed', complete,
    cachedRequests: raw.files.size, cachedWordEntries: raw.entries, ...words, ...docs, ...blog, ...videos, ...community, examArchive:exams, speechSources: docs.speechSources.size,
    media: { images: media.images, speech: media.speech, uniqueFiles: media.uniqueFiles, bytes: media.bytes,
      expectedImages: images.jobs.length, pendingImages: pendingImages.length, pendingSpeech: pendingSpeech.length, unsupportedImages: images.skipped } };
  fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify(report, null, 2) + '\n'); return report;
}
module.exports = { auditRaw, auditMedia, auditWords, auditDocuments, audit };
if (require.main === module) {
  try { const r = audit(); console.log(JSON.stringify({ integrity: r.integrity, complete: r.complete, importedWords: r.importedWords,
    importedPaths: r.imported.length, blockedSets: r.blocked.length, pendingImages: r.media.pendingImages,
    pendingSpeech: r.media.pendingSpeech, pendingBindings: r.pendingImageBindings + r.pendingAudioBindings })); if (!r.complete) process.exitCode = 2; }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
