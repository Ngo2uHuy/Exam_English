const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const { startServer, client } = require('./real-server.cjs');
const { mediaFixture } = require('./tooich-media-fixture.cjs');

test('imported speech: API cần đăng nhập, trả MIME đúng, chỉ đọc thư mục audio riêng', async () => {
  const fixture = mediaFixture(); let server;
  try {
    server = await startServer({ env: { CONTENT_DIR: fixture.dir } });
    const a = client(server.base), anonymous = client(server.base);
    await anonymous.request(fixture.clips[0].url.slice(4), 'GET', undefined, 401);
    await a.request('/auth/register', 'POST', { username: 'recording_api', password: 'test-password-123' }, 201);
    const lessons = await a.request('/lessons?exam=toeic');
    assert.deepEqual(lessons[0].audio_clips, fixture.clips);
    const response = await fetch(server.base + fixture.clips[0].url, { headers: { cookie: a.cookie } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'audio/mpeg');
    assert.match(response.headers.get('cache-control'), /private/); assert.equal(await response.text(), 'ID3 fixture only');
    for (const name of ['not-imported.mp3', 'tooich-speech-missing.mp3', 'tooich-speech-secret.txt']) await a.request('/assets/' + name, 'GET', undefined, 404);
  } finally { await server?.stop(); fixture.remove(); }
});

test('imported speech: loader từ chối URL ngoài, traversal và text trống', () => {
  const fixture = mediaFixture();
  try {
    const binary = process.env.EXAM_ENGLISH_BINARY || path.resolve(__dirname, '../target/debug/exam_english.exe');
    for (const clip of [{ text: 'Test', url: 'https://other.test/file.mp3' }, { text: '', url: fixture.clips[0].url },
      { text: 'Test', url: '/api/assets/tooich-speech-../../secret.mp3' }]) {
      fixture.document.lessons[0].audio_clips = [clip];
      fs.writeFileSync(path.join(fixture.dir, 'lesson.json'), JSON.stringify(fixture.document));
      const r = spawnSync(binary, ['validate'], { env: { ...process.env, CONTENT_DIR: fixture.dir }, encoding: 'utf8' });
      assert.notEqual(r.status, 0); assert.match(r.stdout + r.stderr, /audio clip/);
    }
  } finally { fixture.remove(); }
});
