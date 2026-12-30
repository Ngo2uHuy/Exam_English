const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { discover, network, pdfOK, collect } = require('../scripts/collect/official-materials.cjs');
test('pair only official tasks and their own PDF companions, dedup responsive markup', () => {
  const html = '<ul><li><a href="https://ielts.inspera.com/player/?assessmentRunId=1&amp;context=exam">Reading Sample task</a></li><li><a href="https://ielts.org/cdn/answer.pdf">Key</a></li><li><a href="https://evil.example/other.pdf">Other</a></li></ul>';
  const result = discover(html + html);
  assert.equal(result.length, 1); assert.equal(result[0].companions.length, 1);
  assert.ok(result[0].url.includes('&context=exam')); assert.equal(result[0].skill, 'reading');
  assert.throws(() => discover('<a href="/">No tasks</a>'), /schema changed/);
});
test('reject HTML errors disguised as PDF and reject incomplete responses', () => {
  assert.ok(pdfOK({ status: 200, type: 'application/pdf', bytes: Buffer.from('%PDF-1.7 fixture') }));
  assert.ok(!pdfOK({ status: 200, type: 'application/pdf', bytes: Buffer.from('<html>login</html>') }));
  assert.ok(!pdfOK({ status: 403, type: 'application/pdf', bytes: Buffer.from('%PDF-') }));
});
test('network honors robots, rejects redirect origins and streaming size overflow', async () => {
  const options = fetchImpl => ({ origins: ['https://fixture.example'], interval: 0, fetchImpl });
  let called = [];
  let request = network(options(async url => {
    called.push(url.pathname);
    return new Response('User-agent: *\nDisallow: /private', { headers: { 'content-type': 'text/plain' } });
  }));
  await assert.rejects(request('https://fixture.example/private/file.pdf'), /robots/); assert.equal(called.length, 1);
  request = network(options(async url => url.pathname === '/robots.txt' ? new Response('', { status: 404 }) : new Response('', { status: 302, headers: { location: 'https://evil.example/file.pdf' } })));
  await assert.rejects(request('https://fixture.example/file.pdf'), /Unapproved/);
  request = network(options(async url => url.pathname === '/robots.txt' ? new Response('', { status: 404 }) : new Response('123456789')));
  await assert.rejects(request('https://fixture.example/file.pdf', 3), /too large/);
});
test('collect real files, reuse hashes and integrate links without inventing offline questions', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'official-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const content = path.join(root, 'curated'), output = path.join(root, 'downloads');
  fs.mkdirSync(path.join(root, 'content/resources'), { recursive: true }); fs.mkdirSync(content);
  fs.writeFileSync(path.join(root, 'content/resources/websites.json'), JSON.stringify({ resources: [{ url: 'https://ielts.org/cdn/speaking.pdf', provider: 'IELTS.org', title: 'Speaking tasks', skill: 'speaking', exam: 'ielts' }] }));
  const html = '<ul><li><a href="https://ielts.inspera.com/player/?assessmentRunId=1">Reading Sample task</a></li><li><a href="https://ielts.org/cdn/key.pdf">Answer key</a></li></ul>';
  const calls = [], request = async url => {
    calls.push(url); assert.ok(!url.includes('inspera.com'), 'do not pretend an interactive HTML shell is an offline exam');
    return url.endsWith('.pdf') ? { status: 200, url, type: 'application/pdf', bytes: Buffer.from('%PDF-1.7 same fixture') }
      : { status: 200, url, type: 'text/html', bytes: Buffer.from(html) };
  };
  const result = await collect({ root, output, content, request });
  assert.deepEqual(result, { documents: 2, skippedDocuments: 0, onlineTasks: 1, lessons: 2, complete: true });
  assert.equal(fs.readdirSync(path.join(output, 'files')).length, 1);
  const integrated = JSON.parse(fs.readFileSync(path.join(content, 'private-materials/official-ielts.json')));
  assert.ok(integrated.lessons.some(l => l.skill === 'speaking')); assert.ok(!integrated.items);
  calls.length = 0; await collect({ root, output, content, request }); assert.equal(calls.length, 1);
  fs.writeFileSync(path.join(output, 'files', fs.readdirSync(path.join(output, 'files'))[0]), 'tampered');
  const corrupted = await collect({ root, output, content, request });
  assert.equal(corrupted.complete, false); assert.equal(corrupted.skippedDocuments, 2);
});
test('refuse writes into a live snapshot before fetching any source', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'official-live-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const content = path.join(root, 'data/content'); fs.mkdirSync(content, { recursive: true });
  fs.writeFileSync(path.join(root, 'data/catalog.json'), JSON.stringify({ content: { path: 'data/content', runtimeActive: true } }));
  let requests = 0;
  await assert.rejects(collect({ root, content, request: async () => { requests++; throw new Error('must not fetch'); } }), /active content snapshot/);
  assert.equal(requests, 0); assert.deepEqual(fs.readdirSync(content), []);
});
