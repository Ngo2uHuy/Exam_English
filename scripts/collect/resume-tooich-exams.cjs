// Resume the authorized web reader after the server pause. Secrets are read only from env.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Client } = require('./tooich.cjs');
const { collectExams } = require('./tooich-exams.cjs');
const { collectExamMedia } = require('./tooich-exams-media.cjs');
const ROOT = path.resolve(__dirname, '../..'), DIR = path.join(ROOT, 'local/tooich');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const { setTimeout: delay } = require('node:timers/promises');
function accountKey(cookie) {
  const token = cookie.match(/(?:^|;)\s*tooich_access=([^;]+)/)?.[1];
  if (!token) throw Error('TOOICH_COOKIE thiếu tooich_access');
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (typeof payload.sub !== 'string' || !payload.sub) throw Error('access token thiếu sub');
    return crypto.createHash('sha256').update(payload.sub).digest('hex');
  } catch { throw Error('TOOICH_COOKIE access token không hợp lệ'); }
}
async function waitForPause({ dir = DIR, now = Date.now, sleep = ms => delay(ms), signal, onWait = () => {} } = {}) {
  for (;;) {
    signal?.throwIfAborted();
    const file = path.join(dir, 'pause.json');
    if (!fs.existsSync(file)) return;
    const until = Date.parse(read(file).until);
    if (!Number.isFinite(until)) throw Error('pause.json có thời hạn không hợp lệ');
    const remaining = until - now();
    if (remaining <= 0) return;
    onWait({ until: new Date(until).toISOString(), seconds: Math.ceil(remaining / 1000) });
    await sleep(Math.min(60000, remaining));
  }
}
function acquireLock(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'resume.lock.json'), id = crypto.randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, id })); } finally { fs.closeSync(fd); }
      return () => { if (fs.existsSync(file) && read(file).id === id) fs.unlinkSync(file); };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const previous = read(file);
      if (!Number.isInteger(previous.pid) || previous.pid <= 0) throw Error('Runner lock không hợp lệ; cần kiểm tra');
      try { process.kill(previous.pid, 0); }
      catch (probe) { if (probe.code === 'ESRCH') { fs.unlinkSync(file); continue; } throw probe; }
      throw Error('Runner Tooich khác còn hoạt động; không tạo job trùng');
    }
  }
  throw Error('Không lấy được runner lock');
}
async function resume({ dryRun = false, dir = DIR, root = ROOT, env = process.env, services = {}, signal } = {}) {
  const cookie = env.TOOICH_COOKIE || '', deviceId = env.TOOICH_DEVICE_ID || '';
  const pause = fs.existsSync(path.join(dir, 'pause.json')) ? read(path.join(dir, 'pause.json')) : null;
  if (dryRun) return { dryRun: true, accountKeySha256: cookie ? accountKey(cookie) : null, pauseUntil: pause?.until || null };
  if (!cookie || !deviceId) throw Error('Cần TOOICH_COOKIE và TOOICH_DEVICE_ID trong môi trường; không dán secret vào source/log');
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(deviceId)) throw Error('TOOICH_DEVICE_ID không hợp lệ');
  const key = accountKey(cookie);
  const release = acquireLock(dir), controller = new AbortController();
  const cancelled = () => controller.abort(signal.reason);
  if (signal?.aborted) cancelled(); else signal?.addEventListener('abort', cancelled, { once: true });
  const sleep = ms => delay(ms, undefined, { signal: controller.signal });
  const progress = { status: 'waiting-server-pause', pid: process.pid, started_at: new Date().toISOString(), readerStatus: 'waiting', mediaStatus: 'waiting', last: null };
  const save = () => {
    progress.updated_at = new Date().toISOString();
    const file = path.join(dir, 'resume-status.json');
    fs.writeFileSync(file + '.tmp', JSON.stringify(progress, null, 2) + '\n'); fs.renameSync(file + '.tmp', file);
  };
  let reader, media, client, failure;
  const failed = error => { failure ||= error; controller.abort(); throw error; };
  try {
    save();
    await waitForPause({ dir, signal: controller.signal, sleep, onWait: event => { progress.pauseUntil = event.until; save(); } });
    client = new (services.Client || Client)({ dir, cookie, deviceId, interval: 5000, refresh: true, sleepImpl: sleep,
      fetchImpl: (url, options = {}) => fetch(url, { ...options, signal: options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal }) });
    progress.status = 'running'; progress.readerStatus = 'running'; progress.mediaStatus = 'running'; save();
    // Account refresh headers and the persisted practice-reader identity are separate.
    reader = Promise.resolve().then(() => (services.collectExams || collectExams)(client, { dir, accountKey: key,
      onProgress: event => { progress.last = event; save(); }
    })).then(result => { progress.readerStatus = 'finished'; save(); return result; }, error => { progress.readerStatus = 'stopped'; return failed(error); });
    media = Promise.resolve().then(() => (services.collectExamMedia || collectExamMedia)(client, { root, dir, watch: true, signal: controller.signal,
      readerStatus: () => progress.readerStatus, onProgress: event => { progress.media = event; save(); }
    })).then(result => { progress.mediaStatus = 'finished'; save(); return result; }, error => { progress.mediaStatus = 'stopped'; return failed(error); });
    const [readerResult, mediaResult] = await Promise.all([reader, media]);
    progress.status = 'finished';
    return { reader: readerResult, media: mediaResult };
  } catch (error) {
    controller.abort();
    await Promise.allSettled([reader, media].filter(Boolean));
    progress.status = 'stopped';
    const cause = failure || error;
    progress.error = { status: cause.status || null, code: cause.code || null, message: cause.message };
    throw cause;
  } finally {
    if (client) client.cookie = '';
    signal?.removeEventListener('abort', cancelled);
    try { save(); } finally { release(); }
  }
}
module.exports = { accountKey, resume, waitForPause, acquireLock };
if (require.main === module) resume({ dryRun: process.argv.includes('--dry-run') })
  .then(result => console.log(JSON.stringify(result && result.dryRun ? result : { finished: true })))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
