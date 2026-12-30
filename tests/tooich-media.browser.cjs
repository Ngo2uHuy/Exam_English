const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { startServer, client } = require('./real-server.cjs');
const { openPage } = require('./nav-helper.cjs');
const { mediaFixture } = require('./tooich-media-fixture.cjs');

test('imported speech: playlist đúng thứ tự, Dừng/rời trang hủy phát; không gọi TTS', { timeout: 60000 }, async () => {
  const fixture = mediaFixture(); let server, browser;
  try {
    server = await startServer({ env: { CONTENT_DIR: fixture.dir } });
    const a = client(server.base);
    await a.request('/auth/register', 'POST', { username: 'recording_browser', password: 'test-password-123' }, 201);
    await a.request('/profile', 'PUT', { exam: 'toeic', target: 750, daily_minutes: 45 });
    browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
    const context = await browser.newContext();
    await context.addCookies([{ name: 'ee_session', value: a.cookie.split('=')[1], url: server.base }]);
    await context.addInitScript(() => {
      window.recordingAudios = []; window.recordingPlays = [];
      window.Audio = class {
        constructor(src) { this.src = new URL(src, location.href).href; this.paused = true; window.recordingAudios.push(this); }
        play() { this.paused = false; window.recordingPlays.push(this.src); return Promise.resolve(); }
        pause() { this.paused = true; }
        removeAttribute(name) { if (name === 'src') this.src = ''; }
        load() {}
      };
    });
    const p = await context.newPage(), errors = []; let ttsCalls = 0;
    p.on('pageerror', e => errors.push(e.message));
    p.on('request', r => { if (r.url().endsWith('/api/speech') && r.method() === 'POST') ttsCalls++; });
    await p.goto(server.base); await p.locator('main h1').waitFor();
    await openPage(p, 'lessons'); await p.locator('summary').filter({ hasText: 'Bài có bản thu' }).click();
    const play = p.getByRole('button', { name: 'Nghe bản thu (2 đoạn)', exact: true });
    await play.click({ noWaitAfter: true }); await p.waitForFunction(() => window.recordingPlays.length === 1);
    await p.evaluate(() => window.recordingAudios[0].onended());
    await p.waitForFunction(() => window.recordingPlays.length === 2);
    assert.ok((await p.evaluate(() => window.recordingPlays[0])).endsWith(fixture.clips[0].url));
    assert.ok((await p.evaluate(() => window.recordingPlays[1])).endsWith(fixture.clips[1].url));
    await p.getByRole('button', { name: 'Dừng bản thu', exact: true }).click();
    await p.waitForFunction(() => window.recordingAudios[1].paused);
    await play.click({ noWaitAfter: true }); await p.waitForFunction(() => window.recordingPlays.length === 3);
    await openPage(p, 'dashboard'); await p.waitForFunction(() => window.recordingAudios[2].paused);
    await p.evaluate(() => window.recordingAudios[2].onended?.());
    assert.equal(await p.evaluate(() => window.recordingPlays.length), 3);
    assert.equal(ttsCalls, 0); assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server?.stop(); fixture.remove(); }
});
