const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Client } = require('../scripts/collect/tooich.cjs');
const { isMusic, inspectVideo, collectRights, summary, auditRights } = require('../scripts/collect/tooich-video-rights.cjs');
const { buildVideoContent, importVideos, auditVideoImport } = require('../scripts/collect/tooich-video-import.cjs');
const track = (id, allowed, text) => ({ id, language: 'en', cueCount: 1, downloadAllowed: allowed, displayAllowed: true,
  cues: [{ id: id + '-cue', startMs: 0, endMs: 1000, text }] });
const data = (id, tracks) => ({ id, title: 'English conversation', visibility: 'public', sourceVisibility: 'public', subtitleTracks: tracks });
test('Tooich video: bỏ nhạc và chỉ archive track cho phép tải/hiển thị', () => {
  assert.equal(isMusic({ title: 'Learning Songs for Kids' }), true);
  assert.equal(isMusic({ title: 'Artist - Title (Official Video)' }), true);
  assert.equal(isMusic({ folder: { slug: 'us-uk-songs' } }), true);
  assert.equal(isMusic({ title: 'Business conversation' }), false);
  const result = inspectVideo(data('v1', [track('yes', true, 'Allowed sentence'), track('no', false, 'Denied sentence')]), { id: 'v1' });
  assert.equal(result.record.status, 'export-allowed');
  assert.deepEqual(result.archive.tracks.map(t => t.id), ['yes']);
  assert.ok(!JSON.stringify(result).includes('Denied sentence'));
  assert.equal(inspectVideo(data('v1', [track('no', false, 'Private text')]), { id: 'v1' }).archive, undefined);
  const unlistedSource = data('v1', [track('yes', true, 'Allowed sentence')]); unlistedSource.sourceVisibility = 'unlisted';
  assert.equal(inspectVideo(unlistedSource, { id: 'v1' }).record.status, 'export-allowed');
});
test('Tooich video: chặn response sai ID/quyền và cue sai thứ tự/số lượng', () => {
  assert.throws(() => inspectVideo(data('other', []), { id: 'v1' }), /schema/);
  const privateData = data('v1', [track('x', true, 'Text')]); privateData.visibility = 'private';
  assert.equal(inspectVideo(privateData, { id: 'v1' }).record.status, 'access-blocked');
  const broken = track('x', true, 'Text'); broken.cueCount = 2;
  assert.throws(() => inspectVideo(data('v1', [broken]), { id: 'v1' }), /count/);
});
test('Tooich video: checkpoint/resume, không cache caption cấm, không gọi nhạc hoặc POST', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-video-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'video-catalog.json'), JSON.stringify({ items: [
    { id: 'music', title: 'A Song' }, { id: 'v1', title: 'One' }, { id: 'v2', title: 'Two' },
  ] }));
  const calls = [];
  const client = new Client({ dir, interval: 0, fetchImpl: async (url, options) => {
    calls.push(url); assert.equal(options.method, undefined);
    const id = url.split('/').pop(); return new Response(JSON.stringify(data(id, [track(id, id === 'v2', id === 'v1' ? 'Denied text' : 'Allowed text')])));
  } });
  const first = await collectRights({ dir, client, limit: 1, onProgress() {} });
  assert.equal(first.records.v1.status, 'download-denied'); assert.equal(first.records.v2, undefined);
  let final = await collectRights({ dir, client, onProgress() {} });
  assert.equal(summary(final).checked, 3); assert.equal(summary(final)['export-allowed'], 1);
  assert.equal(calls.length, 2); assert.ok(calls.every(url => !url.endsWith('/music')));
  assert.equal(fs.existsSync(path.join(dir, 'raw')), false);
  assert.ok(!fs.readFileSync(path.join(dir, 'video/rights.json'), 'utf8').includes('Denied text'));
  assert.match(fs.readFileSync(path.join(dir, 'video', final.records.v2.archive), 'utf8'), /Allowed text/);
  delete final.schemaVersion; final.records.v1.status = 'access-blocked';
  fs.writeFileSync(path.join(dir, 'video/rights.json'), JSON.stringify(final));
  final = await collectRights({ dir, client, onProgress() {} });
  assert.equal(final.schemaVersion, 2); assert.equal(final.records.v1.status, 'download-denied'); assert.equal(calls.length, 3);
  const audited = auditRights({ dir });
  assert.equal(audited.traversalComplete, true); assert.equal(audited.exportedTracks, 1);
  const appRoot = path.join(dir, 'app');
  assert.deepEqual(importVideos({ root: appRoot, dir }), { videoLessons: 1, subtitleCues: 1 });
  assert.equal(auditVideoImport({ root: appRoot, dir }).videoLessons, 1);
  const appFile = path.join(appRoot, 'content/tooich-private/video-documents.json');
  const appData = JSON.parse(fs.readFileSync(appFile)); appData.lessons[0].body_md += 'Changed'; fs.writeFileSync(appFile, JSON.stringify(appData));
  assert.throws(() => auditVideoImport({ root: appRoot, dir }), /lệch nguồn/);
  final.records.v1.tracks[0].cues = [{ text: 'Denied text' }];
  fs.writeFileSync(path.join(dir, 'video/rights.json'), JSON.stringify(final));
  assert.throws(() => auditRights({ dir }), /Caption text/);
});
test('Tooich video import: timestamp, text được escape và không thêm media/HTML', () => {
  const content = buildVideoContent([{ id: 'v1', title: 'Speech', sourceUrl: 'javascript:alert(1)',
    tracks: [{ language: 'en', cues: [{ startMs: 1234, endMs: 2345, text: '<audio> [unsafe](javascript:evil)' }] }] }]);
  assert.equal(content.lessons[0].exam, 'ielts');
  assert.match(content.lessons[0].body_md, /0:01\.234–0:02\.345/);
  assert.ok(!content.lessons[0].body_md.includes('<audio>'));
  assert.ok(!content.lessons[0].body_md.includes('Video gốc:'));
});
