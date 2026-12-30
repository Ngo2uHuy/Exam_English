const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client, pathData, pageData, buildContent, importAvailable, splitExample, extractRoutes, inventory, options, pagedList, collect } = require('../scripts/collect/tooich.cjs');
const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const info = { path: { slug: 'ets-2018', name: 'ETS 2018', category: 'TOEIC' }, wordSets: [{ id: 'set1', name: 'Test 1 Part 1', wordCount: 2 }] };
const item = id => ({ id, term: 'write on', pronunciation: '/raɪt ɒn/', meaningVi: 'viết lên', partOfSpeech: 'phrasal verb', example: 'Write on paper. (Viết lên giấy.)', notes: 'Original note', imageUrl: '/media/vocab/a.webp' });
const page = (p, items) => ({ wordSet: { id: 'set1' }, page: p, pageSize: 1, totalPages: 2, totalItems: 2, items });

test('Tooich: ánh xạ theo bộ từ, giữ ID ổn định và nguồn; không tự đánh dấu reviewed', () => {
  const a = buildContent(info, [{ set: info.wordSets[0], items: [item('a'), item('b')] }]);
  assert.deepEqual(a, buildContent(info, [{ set: info.wordSets[0], items: [item('a'), item('b')] }]));
  assert.equal(a.content.course_words.length, 2);
  assert.equal(new Set(a.content.course_words.map(w => w.id)).size, 2);
  assert.equal(a.content.course_words[0].example_vi, 'Viết lên giấy.');
  assert.equal(a.content.course_words[0].status, 'draft');
  assert.equal(a.references[0].itemId, 'a');
  assert.match(a.content.source, /chưa xác nhận giấy phép phân phối/);
  assert.throws(() => buildContent(info, [{ set: info.wordSets[0], items: [item('a'), item('a')] }]), /Trùng item/);
  assert.deepEqual(splitExample('Use it (optional).'), ['Use it (optional).', '']);
});

test('Tooich: nhập phần đọc được có nhãn rõ, không ghi đè bản đầy đủ hoặc chỉnh sửa tay', t => {
  const dir = temp(t), contentDir = path.join(dir, 'content'), crypto = require('node:crypto');
  fs.mkdirSync(path.join(dir, 'raw')); fs.mkdirSync(path.join(dir, 'paths'));
  const catalog = { categories: [{ paths: [info.path] }] };
  const key = crypto.createHash('sha256').update('/api/vocab/catalog').digest('hex');
  fs.writeFileSync(path.join(dir, 'raw', key + '.json'), JSON.stringify({ data: catalog }));
  const partialInfo = { ...info, wordSets: [...info.wordSets, { id: 'blocked', name: 'App only', wordCount: 1 }] };
  fs.writeFileSync(path.join(dir, 'paths/ets-2018.json'), JSON.stringify({ source: 'https://tooich.com', complete: false,
    info: partialInfo, sets: [{ set: info.wordSets[0], items: [item('a'), item('b')] }] }));
  const result = importAvailable({ dir, contentDir });
  assert.equal(result[0].partial, true); assert.equal(result[0].words, 2);
  const file = path.join(contentDir, 'ets-2018.json'), doc = JSON.parse(fs.readFileSync(file));
  assert.match(doc.courses[0].title, /1\/2 bộ/); assert.match(doc.source, /chưa thu thập/);
  doc.course_words[0].image_url = '/api/assets/tooich-image-local.webp'; fs.writeFileSync(file, JSON.stringify(doc));
  importAvailable({ dir, contentDir });
  assert.equal(JSON.parse(fs.readFileSync(file)).course_words[0].image_url, doc.course_words[0].image_url);
  doc.course_words[0].meaning_vi = 'Manually edited'; fs.writeFileSync(file, JSON.stringify(doc));
  assert.throws(() => importAvailable({ dir, contentDir }), /Giữ nguyên/);
});

test('Tooich: cache có hash, resume offline, cookie chỉ có trong request cùng origin', async t => {
  const dir = temp(t); let calls = 0;
  const c = new Client({ dir, cookie: 'secret=test', interval: 0, fetchImpl: async (url, init) => {
    calls++; assert.equal(url, 'https://tooich.com/api/vocab/catalog');
    assert.equal(init.headers.cookie, 'secret=test'); assert.equal(init.redirect, 'error');
    return new Response(JSON.stringify({ categories: [] }));
  } });
  await c.get('/api/vocab/catalog'); await c.get('/api/vocab/catalog'); assert.equal(calls, 1);
  const f = path.join(dir, 'raw', fs.readdirSync(path.join(dir, 'raw'))[0]);
  assert.ok(!fs.readFileSync(f, 'utf8').includes('secret'));
  const j = JSON.parse(fs.readFileSync(f)); j.data.categories.push('tampered'); fs.writeFileSync(f, JSON.stringify(j));
  await assert.rejects(c.get('/api/vocab/catalog'), /Cache hỏng/);
  await assert.rejects(c.get('https://elsewhere.test/api/x'), /Endpoint/);
});

test('Tooich: không cache lỗi auth; không lặp/bỏ qua trang lỗi schema', async t => {
  const dir = temp(t), c = new Client({ dir, interval: 0, fetchImpl: async () => new Response('{}', { status: 401 }) });
  await assert.rejects(c.get('/api/vocab/catalog'), /HTTP 401/);
  assert.ok(!fs.existsSync(path.join(dir, 'raw')));
  assert.throws(() => pageData(page(2, [item('x')]), 1, 'set1'), /schema/);
  assert.throws(() => pageData(page(1, [item('x')]), 1, 'other'), /schema/);
  assert.throws(() => pathData({ path: {}, wordSets: [] }), /schema/);
});

test('Tooich: gia hạn cookie trong memory khi hết hạn; không lưu token mới', async t => {
  const dir = temp(t); let refreshes = 0;
  const c = new Client({ dir, cookie: 'tooich_access=old; tooich_refresh=refresh-secret', deviceId: 'device-original-12345', interval: 0,
    fetchImpl: async (url, init) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes++; assert.equal(init.method, 'POST');
        assert.equal(init.headers['X-Tooich-Device-Id'], 'device-original-12345');
        return new Response('{}', { headers: { 'set-cookie': 'tooich_access=new-secret; HttpOnly; Path=/' } });
      }
      if (init.headers.cookie.includes('tooich_access=old')) return new Response('{}', { status: 401 });
      return new Response('{"categories":[]}');
    } });
  await c.get('/api/vocab/catalog'); assert.equal(refreshes, 1);
  assert.match(c.cookie, /tooich_access=new-secret/);
  const f = path.join(dir, 'raw', fs.readdirSync(path.join(dir, 'raw'))[0]);
  assert.ok(!fs.readFileSync(f, 'utf8').includes('secret'));
});

test('Tooich: tải đủ phân trang và checkpoint; phát hiện thiếu hoặc lặp item', async t => {
  for (const mode of ['ok', 'duplicate', 'missing']) {
    const dir = temp(t), requested = [];
    const c = { requests: 0, cacheHits: 0, get: async (endpoint, validate) => {
      requested.push(endpoint); c.requests++;
      if (endpoint === '/api/vocab/catalog') return validate({ categories: [{ category: 'TOEIC', paths: [info.path] }] });
      if (endpoint.includes('/paths/')) return validate(info);
      const p = endpoint.includes('page=1&') ? 1 : 2;
      return validate(page(p, mode === 'missing' && p === 2 ? [] : [item(mode === 'duplicate' ? 'a' : String(p))]));
    } };
    const opts = { dir, paths: ['ets-2018'], categories: [], workers: 1 };
    if (mode === 'ok') {
      const result = await collect(opts, c);
      assert.equal(result.completed[0].words, 2); assert.equal(result.completed[0].complete, true);
      const archive = JSON.parse(fs.readFileSync(path.join(dir, 'paths/ets-2018.json')));
      assert.equal(archive.sets[0].items[0].notes, 'Original note');
      assert.equal(requested.length, 4);
    } else await assert.rejects(collect(opts, c), mode === 'duplicate' ? /trùng qua trang/ : /Thiếu từ/);
    assert.ok(fs.existsSync(path.join(dir, 'run.json')));
  }
});

test('Tooich: inventory phân biệt literal, template và route; CLI chặn slug/rate sai', () => {
  assert.deepEqual(extractRoutes("Y('/vocab/catalog');Y(`/vocab/paths/${slug}`);import('/assets/x.js');"), ['/vocab/catalog', '/vocab/paths/${slug}']);
  assert.throws(() => options(['--interval', '0']), /tối thiểu/);
  assert.throws(() => options(['--paths', '../x']), /Slug/);
  assert.throws(() => options(['--workers', '20']), /workers/);
  assert.deepEqual(options(['--category', 'TOEIC,IELTS']).categories, ['TOEIC', 'IELTS']);
});

test('Tooich: metadata đọc hết cursor, không nhận trang lặp hoặc cursor lặp', async () => {
  const get = async endpoint => endpoint.includes('?') ? { items: [{ id: 'b' }], nextCursor: null } : { items: [{ id: 'a' }], nextCursor: 'next' };
  const data = await pagedList({ get }, '/api/video-lessons/catalog', 'items');
  assert.equal(data.pages, 2); assert.deepEqual(data.items.map(x => x.id), ['a', 'b']);
  await assert.rejects(pagedList({ get: async () => ({ items: [{ id: 'a' }], nextCursor: 'same' }) }, '/api/x', 'items'), /lặp item/);
  await assert.rejects(pagedList({ get: async () => ({ items: [], nextCursor: 'same' }) }, '/api/x', 'items'), /Cursor sai\/lặp/);
});

test('Tooich: inventory đọc capture url mới và pathname cũ, không ghi query token',t=>{
  const dir=temp(t),capture=path.join(dir,'capture.json');
  fs.writeFileSync(capture,JSON.stringify({apiCount:2,endpoints:[{method:'GET',url:'https://tooich.com/api/tests?token=query-secret',count:3,statuses:{200:3}},{method:'GET',pathname:'/api/:segment',count:1,statuses:{200:1}}]}));
  const report=inventory(dir,capture);assert.equal(report.observed.requestCount,4);assert.equal(report.observed.endpoints[0].pathname,'/api/tests');assert.equal(report.observed.endpoints[1].pathname,'/api/:segment');
  assert.ok(!fs.readFileSync(path.join(dir,'api-inventory.json'),'utf8').includes('query-secret'));
});

test('Tooich: HTTP 403 learningPaused chờ hết hạn rồi mới đọc lại, không coi là thiếu quyền', async t => {
  const dir = temp(t); let now = 0, calls = 0;
  const c = new Client({ dir, interval: 0, now: () => now, sleepImpl: async ms => { now += ms; }, fetchImpl: async () => {
    calls++;
    if (calls === 1) return new Response('{"learningPaused":true,"retryAfterSeconds":70}', { status: 403 });
    assert.ok(now >= 70000);
    return new Response('{"items":[]}');
  } });
  assert.deepEqual(await c.get('/api/demo'), { items: [] }); assert.equal(calls, 2);
  assert.ok(fs.existsSync(path.join(dir, 'pause.json'))); assert.ok(c.interval >= 1000);
});

test('Tooich: phiên gia hạn không hợp lệ chỉ thử một lần dù có nhiều request', async t => {
  let refreshes = 0;
  const c = new Client({ dir: temp(t), cookie: 'tooich_access=expired', interval: 0, fetchImpl: async url => {
    if (url.endsWith('/auth/refresh')) refreshes++;
    return new Response('{}', { status: 401 });
  } });
  await assert.rejects(c.get('/api/first'), /không gia hạn được/);
  await assert.rejects(c.get('/api/second'), /không gia hạn được/);
  assert.equal(refreshes, 1);
});
