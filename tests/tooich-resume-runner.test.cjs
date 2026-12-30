const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { accountKey, resume, waitForPause, acquireLock } = require('../scripts/collect/resume-tooich-exams.cjs');
const cookie = 'tooich_access=header.eyJzdWIiOiJ1c2VyLXRlc3QifQ.signature; tooich_refresh=fixture-secret';
const env = { TOOICH_COOKIE: cookie, TOOICH_DEVICE_ID: 'device-account-refresh-header' };
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-resume-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir;
}
test('resume runner: chỉ hash sub, không trả cookie', () => {
  const cookie = 'tooich_access=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLXRlc3QifQ.signature; tooich_refresh=secret';
  const key = accountKey(cookie);
  assert.match(key, /^[a-f0-9]{64}$/); assert.ok(!key.includes('user-test')); assert.ok(!key.includes('secret'));
});
test('resume runner: từ chối thiếu access token', () => {
  assert.throws(() => accountKey('tooich_refresh=only'), /thiếu tooich_access/);
});
test('resume runner: đọc lại pause được gia hạn và không gọi mạng trong dry-run', async t => {
  const dir = fixture(t), file = path.join(dir, 'pause.json'); let clock = 0, sleeps = [];
  fs.writeFileSync(file, JSON.stringify({ until: new Date(70000).toISOString() }));
  const dry = await resume({ dir, dryRun: true, env: {}, services: { Client: class { constructor() { assert.fail('Network client during dry-run'); } } } });
  assert.equal(dry.pauseUntil, new Date(70000).toISOString());
  await waitForPause({ dir, now: () => clock, sleep: async ms => {
    sleeps.push(ms); clock += ms;
    if (sleeps.length === 1) fs.writeFileSync(file, JSON.stringify({ until: new Date(90000).toISOString() }));
  } });
  assert.deepEqual(sleeps, [60000, 30000]);
  fs.writeFileSync(file, '{"until":"invalid"}');
  await assert.rejects(waitForPause({ dir }), /không hợp lệ/);
});
test('resume runner: watcher kết thúc khi reader xong và giữ identity riêng của checkpoint', async t => {
  const dir = fixture(t); fs.mkdirSync(path.join(dir, 'exams'));
  const savedIdentity = 'device-persisted-reader-identity';
  fs.writeFileSync(path.join(dir, 'exams/device.json'), JSON.stringify({ deviceId: savedIdentity }));
  let liveClient;
  const services = {
    Client: class { constructor(options) { Object.assign(this, options); liveClient = this; } },
    collectExams: async (client, options) => {
      assert.equal(options.deviceId, undefined);
      const { ExamReader } = require('../scripts/collect/tooich-exams.cjs');
      assert.equal(new ExamReader(client, { dir }).deviceId, savedIdentity);
      await delay(0); return { finished: true };
    },
    collectExamMedia: async (client, options) => {
      while (options.readerStatus() === 'running') await delay(1, undefined, { signal: options.signal });
      assert.equal(options.readerStatus(), 'finished'); return { complete: true };
    }
  };
  const result = await resume({ dir, env, services });
  assert.equal(result.media.complete, true); assert.equal(liveClient.deviceId, env.TOOICH_DEVICE_ID);
  assert.equal(liveClient.cookie, ''); assert.ok(!fs.existsSync(path.join(dir, 'resume.lock.json')));
  const text = fs.readFileSync(path.join(dir, 'resume-status.json'), 'utf8');
  assert.equal(JSON.parse(text).status, 'finished'); assert.ok(!text.includes(cookie)); assert.ok(!text.includes('fixture-secret'));
});
for (const failing of ['reader', 'media']) test(`resume runner: lỗi ${failing} hủy worker kia và giữ lỗi gốc`, async t => {
  const dir = fixture(t), fatal = Object.assign(new Error('Authorized session unavailable'), { status: 401 });
  let cancelled = false;
  const services = {
    Client: class { constructor(options) { Object.assign(this, options); } },
    collectExams: async client => {
      if (failing === 'reader') throw fatal;
      try { await client.sleepImpl(60000); } finally { cancelled = true; }
    },
    collectExamMedia: async (client, options) => {
      if (failing === 'media') throw fatal;
      try { await delay(60000, undefined, { signal: options.signal }); } finally { cancelled = true; }
    }
  };
  await assert.rejects(resume({ dir, env, services }), error => error === fatal);
  assert.equal(cancelled, true); assert.ok(!fs.existsSync(path.join(dir, 'resume.lock.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'resume-status.json'))).error.status, 401);
});
test('resume runner: khóa chặn job trùng', t => {
  const dir = fixture(t), release = acquireLock(dir);
  assert.throws(() => acquireLock(dir), /khác còn hoạt động/); release();
  const again = acquireLock(dir); again();
});
