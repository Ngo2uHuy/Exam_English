const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { auditRaw, auditMedia, auditWords } = require('../scripts/collect/tooich-audit.cjs');
const { buildContent } = require('../scripts/collect/tooich.cjs');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-audit-')), dir = path.join(root, 'local/tooich');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const p of ['raw', 'paths', 'media']) fs.mkdirSync(path.join(dir, p), { recursive: true });
  fs.mkdirSync(path.join(root, 'content/tooich-private'), { recursive: true });
  const put = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
  const cache = (endpoint, data) => { const file = path.join(dir, 'raw', hash(endpoint) + '.json'); put(file, { endpoint, data, sha256: hash(JSON.stringify(data)) }); return file; };
  const set = { id: 's1', name: 'Lesson 1', wordCount: 1 };
  const info = { path: { slug: 'demo', name: 'Demo', category: 'TOEIC' }, wordSets: [set] };
  const item = { id: 'word1', term: 'help', meaningVi: 'giúp', imageUrl: '/media/vocab/help.gif' };
  cache('/api/vocab/catalog', { categories: [{ paths: [info.path] }] }); cache('/api/vocab/paths/demo', info);
  cache('/api/vocab/wordsets/s1/items?page=1&pageSize=50', { wordSet: { id: 's1' }, page: 1, pageSize: 50, totalItems: 1, totalPages: 1, items: [item] });
  const sets = [{ set, items: [item] }], built = buildContent(info, sets), archiveFile = path.join(dir, 'paths/demo.json');
  const archive = { source: 'https://tooich.com', info, sets, references: built.references, complete: true };
  put(archiveFile, archive); const target = path.join(root, 'content/tooich-private/demo.json'); put(target, built.content);
  return { root, dir, put, cache, target, content: built.content, archive, archiveFile };
}

test('Tooich audit: phát hiện raw đổi nội dung dù tên endpoint không đổi', t => {
  const f = fixture(t), file = f.cache('/api/demo', { value: 1 }); auditRaw(f.dir);
  const data = JSON.parse(fs.readFileSync(file)); data.data.value = 2; f.put(file, data);
  assert.throws(() => auditRaw(f.dir), /Raw cache không hợp lệ/);
});

test('Tooich audit: đối chiếu bản nhập với raw, không chỉ đối chiếu hai bản sao cùng sai', t => {
  const f = fixture(t), raw = auditRaw(f.dir), media = { records: new Map() };
  assert.equal(auditWords(f.root, f.dir, raw, media).importedWords, 1);
  f.archive.sets[0].items[0].meaningVi = 'Changed in archive'; f.content.course_words[0].meaning_vi = 'Changed in archive';
  f.put(f.archiveFile, f.archive); f.put(f.target, f.content);
  assert.throws(() => auditWords(f.root, f.dir, raw, media), /lệch raw/);
});

test('Tooich audit: ảnh chưa gắn là pending; gắn ảnh sai nguồn là lỗi', t => {
  const f = fixture(t), records = new Map([['https://tooich.com/api/media/vocab/help.gif', { file: 'downloaded', name: 'correct.gif' }]]);
  const result = auditWords(f.root, f.dir, auditRaw(f.dir), { records }); assert.equal(result.pendingImageBindings, 1);
  f.content.course_words[0].image_url = '/api/assets/wrong.gif'; f.put(f.target, f.content);
  assert.throws(() => auditWords(f.root, f.dir, auditRaw(f.dir), { records }), /Ảnh gắn sai nguồn/);
});

test('Tooich audit: xác minh byte/hash media và chặn file trỏ ngoài root', t => {
  const f = fixture(t), bytes = Buffer.from('GIF89a fixture'), sha256 = hash(bytes), name = `tooich-image-${sha256.slice(0, 24)}.gif`;
  const record = { url: 'https://tooich.com/api/media/vocab/help.gif', kind: 'image', name, file: `content/assets/${name}`, bytes: bytes.length, sha256 };
  fs.mkdirSync(path.join(f.root, 'content/assets')); fs.writeFileSync(path.join(f.root, record.file), bytes);
  const journal = path.join(f.dir, 'media/downloads.jsonl'); fs.writeFileSync(journal, JSON.stringify(record) + '\n');
  assert.equal(auditMedia(f.root, f.dir).images, 1);
  fs.writeFileSync(path.join(f.root, record.file), 'corrupt'); assert.throws(() => auditMedia(f.root, f.dir), /Media hỏng/);
  record.file = '../secret'; fs.writeFileSync(journal, JSON.stringify(record) + '\n');
  assert.throws(() => auditMedia(f.root, f.dir), /lệch root/);
});
