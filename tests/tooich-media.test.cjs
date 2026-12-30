const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { imageUrl, speechUrl, mediaExtension, speechLines, MediaStore } = require('../scripts/collect/tooich-media.cjs');
const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-media-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('Tooich media: URL chỉ thuộc nguồn ảnh đã xác minh hoặc manifest giọng đọc; không nhận nhạc/SSRF', () => {
  assert.equal(imageUrl('/media/vocab/a.webp'), 'https://tooich.com/api/media/vocab/a.webp');
  assert.equal(imageUrl('https://upload.wikimedia.org/a.png'), 'https://upload.wikimedia.org/a.png');
  for (const url of ['http://127.0.0.1/a.png', 'https://other.test/a.png', 'https://user:pass@tooich.com/api/media/vocab/a.png', '/api/auth/refresh']) assert.throws(() => imageUrl(url));
  const manifest = 'https://tooich.com/grammar-slides/test/audio/manifest.json';
  assert.equal(speechUrl(manifest, '001.mp3'), 'https://tooich.com/grammar-slides/test/audio/001.mp3');
  for (const file of ['../music.mp3', 'https://other.test/song.mp3', 'file.wav', 'x.mp3?token=secret']) assert.throws(() => speechUrl(manifest, file));
  assert.throws(() => speechUrl('https://other.test/audio/manifest.json', '001.mp3'));
});

test('Tooich media: kiểm chữ ký file, không nhận HTML giả ảnh/audio; giữ lời giảng', () => {
  assert.equal(mediaExtension(Buffer.from('GIF89a fixture'), 'image'), 'gif');
  assert.equal(mediaExtension(Buffer.from('ID3 fixture only, never played'), 'speech'), 'mp3');
  assert.throws(() => mediaExtension(Buffer.from('<html>login</html>'), 'image'));
  assert.throws(() => mediaExtension(Buffer.from('<html>login</html>'), 'speech'));
  assert.deepEqual(speechLines('<teacher-say> Hello &amp; <b>welcome</b>. </teacher-say>'), ['Hello & welcome.']);
});

test('Tooich media: tải một lần, checksum phát hiện file hỏng và không gửi cookie', async t => {
  const root = tmp(t), dir = path.join(root, 'media'); let calls = 0;
  const store = new MediaStore({ dir, root, interval: 0, fetchImpl: async (url, init) => {
    calls++; assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.headers, undefined);
    return new Response(Buffer.from('GIF89a fixture'));
  } });
  const job = { url: 'https://tooich.com/api/media/vocab/a.gif', kind: 'image' };
  await store.download(job); await store.download(job); assert.equal(calls, 1);
  const r = store.records.get(job.url); assert.ok(r.file.startsWith('content/assets/tooich-image-'));
  fs.writeFileSync(path.join(root, r.file), 'corrupt');
  await assert.rejects(store.download(job), /Checksum/);
});
