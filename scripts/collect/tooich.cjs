#!/usr/bin/env node
// Private, resumable Tooich vocabulary import. Credentials are read from env only.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const ROOT = path.resolve(__dirname, '../..');
const ORIGIN = 'https://tooich.com';
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}
const required = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Thiếu ${name}`);
  return value.trim();
};
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
function pathData(data) {
  if (!data?.path || !Array.isArray(data.wordSets) || !safeId(data.path.slug)) throw new Error('Sai schema path');
  for (const set of data.wordSets) {
    if (!safeId(set.id) || !Number.isInteger(set.wordCount) || set.wordCount < 0) throw new Error('Sai schema wordSet');
  }
  return data;
}
function pageData(data, page, setId) {
  if (!Array.isArray(data?.items) || data.page !== page || data.wordSet?.id !== setId
      || !Number.isInteger(data.totalPages) || data.totalPages < 0 || data.totalPages > 10000
      || !Number.isInteger(data.totalItems) || data.totalItems < 0) throw new Error('Sai schema items/page');
  for (const item of data.items) {
    required(item.id, 'item.id'); required(item.term, 'item.term');
    required(item.meaningVi || item.meaning, 'item.meaningVi');
  }
  return data;
}
function splitExample(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = text.match(/^(.*?)\s+\(([^()]*)\)\s*$/s);
  // Split only an explicitly Vietnamese trailing translation; keep other parentheses.
  return match && /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(match[2])
    ? [match[1].trim(), match[2].trim()] : [text, ''];
}
function buildContent(info, sets, order = 1000) {
  pathData(info);
  const slug = info.path.slug, cid = `tooich-${slug}`, lessons = [], words = [], references = [];
  const seen = new Set(), seenSets = new Set();
  for (const { set, items } of sets) {
    const declared = info.wordSets.find(s => s.id === set.id);
    if (!declared || seenSets.has(set.id) || !Array.isArray(items) || items.length !== declared.wordCount) throw new Error(`Bộ từ thiếu/sai/trùng: ${set.id}`);
    seenSets.add(set.id);
    for (let start = 0; start < items.length; start += 25) {
      const part = items.slice(start, start + 25), lid = `${cid}-${set.id}-${start / 25 + 1}`;
      lessons.push({ id: lid, course_id: cid, title: `${set.name}${items.length > 25 ? ` · ${start / 25 + 1}` : ''}`,
        subtitle: part.slice(0, 5).map(w => w.term).join(' · '), emoji: '📘', image_url: null, order: lessons.length + 1 });
      for (const item of part) {
        const id = `tooich:${set.id}:${required(item.id, 'item.id')}`;
        if (seen.has(id)) throw new Error(`Trùng item ${id}`);
        seen.add(id);
        const [example_en, example_vi] = splitExample(item.example);
        words.push({ id, lesson_id: lid, term: required(item.term, 'term'), ipa: item.pronunciation || '',
          part_of_speech: item.partOfSpeech || '', meaning_vi: required(item.meaningVi || item.meaning, 'meaning'),
          example_en, example_vi, image_url: null, status: 'draft' });
        references.push({ id, path: slug, wordSetId: set.id, itemId: item.id });
      }
    }
  }
  const partial = sets.length !== info.wordSets.length;
  const scope = partial ? ` Chỉ có ${sets.length}/${info.wordSets.length} bộ đọc được qua web; phần còn lại chưa thu thập.` : '';
  return { content: {
    source: `Tooich (${ORIGIN}/vocabulary/roadmap/${slug}). Bản nhập riêng theo quyền truy cập người dùng; chưa xác nhận giấy phép phân phối. Toàn bộ trường gốc và nguồn từng item ở local/tooich/. Không thuộc sổ dữ liệu mở.${scope}`,
    courses: [{ id: cid, slug: cid, title: `Tooich · ${info.path.name}${partial ? ` (${sets.length}/${info.wordSets.length} bộ)` : ''}`, lang: 'en', order,
      goal: `Từ vựng ${info.path.name}`, description: `${words.length} mục từ · ${info.path.category}. Nguồn: ${ORIGIN}/vocabulary/roadmap/${slug}. Bản nhập riêng, chưa rà soát.${scope}` }],
    course_lessons: lessons, course_words: words,
  }, references };
}

function importAvailable({ dir, contentDir = path.join(ROOT, 'content/tooich-private') }) {
  const catalog = read(path.join(dir, 'raw', hash('/api/vocab/catalog') + '.json')).data;
  const all = catalog.categories.flatMap(c => c.paths), imported = [];
  for (const file of fs.readdirSync(path.join(dir, 'paths')).filter(f => f.endsWith('.json'))) {
    const archive = read(path.join(dir, 'paths', file));
    if (archive.complete || !archive.sets?.length) continue;
    pathData(archive.info);
    const slug = archive.info.path.slug, index = all.findIndex(p => p.slug === slug);
    if (archive.source !== ORIGIN || file !== slug + '.json' || index < 0 || archive.sets.length >= archive.info.wordSets.length) throw new Error(`Archive phần có sẵn không hợp lệ: ${file}`);
    const built = buildContent(archive.info, archive.sets, 1000 + index), target = path.join(contentDir, file);
    if (fs.existsSync(target)) {
      const previous = read(target);
      // Re-running is safe after media binding; never overwrite a richer or manually edited import.
      const normalized = { ...previous, course_words: previous.course_words?.map(w => ({ ...w, image_url: null })) };
      if (JSON.stringify(normalized) !== JSON.stringify(built.content)) throw new Error(`Giữ nguyên bản nhập hiện có: ${file}`);
    } else write(target, built.content);
    imported.push({ slug, sets: archive.sets.length, expectedSets: archive.info.wordSets.length, words: built.content.course_words.length, partial: true });
  }
  write(path.join(dir, 'available-imports.json'), { updated_at: new Date().toISOString(), imported });
  return imported;
}

class Client {
  constructor({ dir, cookie = '', deviceId = '', interval = 500, fetchImpl = fetch, refresh = false, sleepImpl = delay, now = Date.now }) {
    if (deviceId && !/^[A-Za-z0-9._:-]{16,128}$/.test(deviceId)) throw new Error('TOOICH_DEVICE_ID sai định dạng');
    this.dir = dir; this.cookie = cookie; this.interval = interval; this.fetch = fetchImpl;
    this.deviceId = deviceId;
    this.refresh = refresh; this.last = 0; this.requests = 0; this.cacheHits = 0;
    this.refreshing = null;
    this.refreshFailure = null;
    this.sleep = sleepImpl; this.now = now; this.pauseUntil = 0;
    const pauseFile = path.join(dir, 'pause.json');
    if (fs.existsSync(pauseFile)) this.pauseUntil = Date.parse(read(pauseFile).until) || 0;
  }
  async renewSession(usedCookie) {
    if (usedCookie !== this.cookie) return;
    if (this.refreshFailure) throw this.refreshFailure;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        this.requests++;
        const response = await this.fetch(ORIGIN + '/api/auth/refresh', { method: 'POST', headers: {
          cookie: this.cookie, 'x-tooich-client': 'web', origin: ORIGIN, referer: ORIGIN + '/vocabulary/games',
          ...(this.deviceId ? { 'X-Tooich-Device-Id': this.deviceId } : {}),
        }, redirect: 'error', signal: AbortSignal.timeout(30000) });
        if (!response.ok) {
          const error = new Error(`Phiên đăng nhập không gia hạn được (HTTP ${response.status}); cần cookie mới. Cache đã được giữ.`);
          error.status = response.status; throw error;
        }
        const cookies = new Map(this.cookie.split(';').map(s => s.trim().split(/=(.*)/s).slice(0, 2)));
        for (const raw of response.headers.getSetCookie()) {
          const [name, value] = raw.split(';')[0].split(/=(.*)/s);
          if (name === 'tooich_access' || name === 'tooich_refresh') cookies.set(name, value);
        }
        // Authentication responses are never cached or logged.
        const data = await response.json();
        if (typeof data.accessToken === 'string') cookies.set('tooich_access', data.accessToken);
        this.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
        if (this.cookie === usedCookie) throw new Error('Gia hạn không trả cookie mới; cache đã được giữ.');
      })().catch(error => {
        if ([400, 401, 403, 410].includes(error.status)) this.refreshFailure = error;
        throw error;
      }).finally(() => { this.refreshing = null; });
    }
    await this.refreshing;
  }
  async get(endpoint, validate = x => x) {
    if (!endpoint.startsWith('/api/') || endpoint.includes('://')) throw new Error('Endpoint phải thuộc /api/ Tooich');
    const file = path.join(this.dir, 'raw', hash(endpoint) + '.json');
    if (!this.refresh && fs.existsSync(file)) {
      const cached = read(file);
      if (cached.endpoint !== endpoint || cached.sha256 !== hash(JSON.stringify(cached.data))) throw new Error(`Cache hỏng: ${endpoint}`);
      this.cacheHits++; return validate(cached.data);
    }
    let renewed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      do {
        const slot = Math.max(this.now(), this.last + this.interval, this.pauseUntil);
        this.last = slot;
        await this.sleep(Math.max(0, slot - this.now()));
      } while (this.now() < this.pauseUntil);
      this.requests++;
      let response;
      const usedCookie = this.cookie;
      try {
        response = await this.fetch(ORIGIN + endpoint, { headers: {
          accept: 'application/json', 'x-tooich-client': 'web', referer: ORIGIN + '/vocabulary/games',
          ...(usedCookie ? { cookie: usedCookie } : {}),
        }, redirect: 'error', signal: AbortSignal.timeout(30000) });
      } catch {
        if (attempt < 2) { await this.sleep(1000 * (attempt + 1)); continue; }
        throw new Error(`Lỗi kết nối: ${endpoint}`);
      }
      if (response.status === 401 && usedCookie && !renewed) {
        await response.arrayBuffer();
        renewed = true; await this.renewSession(usedCookie); attempt--; continue;
      }
      let failure;
      if (!response.ok) { try { failure = await response.json(); } catch { failure = null; } }
      if (response.status === 429 || failure?.learningPaused === true) {
        const after = response.headers.get('retry-after');
        const fromHeader = after && /^\d+$/.test(after) ? +after : after ? (Date.parse(after) - this.now()) / 1000 : NaN;
        const seconds = Math.max(1, Number.isFinite(fromHeader) ? fromHeader : Number(failure?.retryAfterSeconds) || 2 * (attempt + 1));
        this.pauseUntil = Math.max(this.pauseUntil, this.now() + seconds * 1000);
        this.interval = Math.max(this.interval, 1000);
        const until = new Date(this.pauseUntil).toISOString();
        write(path.join(this.dir, 'pause.json'), { until, status: response.status, endpoint });
        console.log(`Tooich yêu cầu tạm nghỉ đến ${until}; đã lưu checkpoint và giảm nhịp.`);
        if (attempt < 2 && seconds <= 86400) continue;
        const error = new Error(`HTTP ${response.status}: tạm dừng đến ${until}`); error.status = response.status; throw error;
      }
      if (response.status >= 500 && attempt < 2) {
        await this.sleep(2000 * (attempt + 1)); continue;
      }
      if (!response.ok) {
        const code = typeof failure?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(failure.code) ? failure.code : '';
        const error = new Error(`HTTP ${response.status}${code ? ` (${code})` : ''}: ${endpoint}`);
        error.status = response.status; error.code = code; throw error;
      }
      let data;
      try { data = await response.json(); } catch { throw new Error(`Không phải JSON: ${endpoint}`); }
      validate(data);
      write(file, { endpoint, fetched_at: new Date().toISOString(), sha256: hash(JSON.stringify(data)), data });
      return data;
    }
  }
}

function extractRoutes(source) {
  const strings = [...source.matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g)]
    .map(m => (m[1] ?? m[2] ?? m[3]).replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
  return [...new Set(strings.filter(s => /^\/[a-z][\w/?&=.:${}%-]*$/.test(s)
    && !s.startsWith('/assets/') && !s.endsWith('.js')))].sort();
}
function inventory(dir, apiFile) {
  const observed = apiFile ? read(apiFile) : null;
  const observedEndpoints = observed ? observed.endpoints.map(e => {
    let pathname = e.pathname, origin = e.origin || observed.targetOrigin || ORIGIN;
    if (!pathname && typeof e.url === 'string') { try { const url = new URL(e.url, ORIGIN); pathname = url.pathname; origin = url.origin; } catch { throw new Error('Capture có URL không hợp lệ'); } }
    if (typeof pathname !== 'string' || !pathname.startsWith('/')) throw new Error('Capture thiếu pathname/url');
    return { method: e.method, origin, pathname, statuses: e.statuses };
  }) : null;
  const assets = {};
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    assets[name] = extractRoutes(fs.readFileSync(path.join(dir, name), 'utf8'));
  }
  const report = {
    origin: ORIGIN, generated_at: new Date().toISOString(),
    observed: observed ? { apiCount: observed.apiCount, requestCount: observed.requestCount ?? observed.endpoints.reduce((n,e) => n + (Number(e.count) || 0),0),
      note: observed.observation || 'Capture chứa URL hoặc pathname; query bị loại khỏi báo cáo để không lộ token. Các mục :segment chưa phải endpoint cụ thể.', endpoints: observedEndpoints } : null,
    confirmed: [
      { method: 'GET', template: '/api/vocab/catalog', purpose: 'Danh mục category/path' },
      { method: 'GET', template: '/api/vocab/paths/{slug}', purpose: 'Các bộ từ trong path' },
      { method: 'GET', template: '/api/vocab/wordsets/{id}/items?page={page}&pageSize=50', purpose: 'Từ vựng có phân trang; cần cookie' },
      { method: 'GET', template: '/api/vocab/offline/packs/set/{id}', purpose: 'Gói JSON offline của một bộ từ; đã xác minh với bộ được phép đọc' },
      { method: 'GET', template: '/api/vocab/community-sets?cursor={cursor}', purpose: 'Bộ từ cộng đồng theo quyền hiện có; đã nhập dữ liệu đọc được' },
      { method: 'GET', template: '/api/learning/toeic/sessions/{id}', purpose: 'Đọc phiên của chính tài khoản được cấp; không đoán ID tài khoản khác' },
      { method: 'POST', template: '/api/learning/toeic/sessions/{id}/resume', purpose: 'Lấy item hiện tại sau khi xác minh GET summary của chính phiên; theo wrapper toeic-session-api của web' },
      { method: 'POST', template: '/api/learning/toeic/sessions', purpose: 'Mở nội dung theo luồng practice của web; không nộp đáp án/chấm bài' },
      { method: 'POST', template: '/api/learning/toeic/sessions/{id}/navigate', purpose: 'Chuyển vị trí để đọc, tôn trọng learningPaused và APP_REQUIRED' },
    ],
    frontend_route_candidates: assets,
    downloaded: fs.existsSync(path.join(dir, 'raw')) ? fs.readdirSync(path.join(dir, 'raw')).filter(f => f.endsWith('.json')).map(f => {
      const r = read(path.join(dir, 'raw', f));
      return { method: 'GET', endpoint: r.endpoint, fetched_at: r.fetched_at, sha256: r.sha256 };
    }) : [],
    public_metadata: fs.existsSync(path.join(dir, 'metadata.json')) ? read(path.join(dir, 'metadata.json')) : null,
    note: 'Candidates chứa cả page route và API fragment; chưa phải endpoint đã xác minh. Các mẫu :segment không thể khôi phục tên chỉ từ apis.json. Chỉ GET tài liệu và luồng practice mở/chuyển trang; không trả lời/complete, analytics, chat, thanh toán hoặc quản trị. Chỉ thu thập giọng đọc được phép, không nhạc.',
  };
  write(path.join(dir, 'api-inventory.json'), report);
  return report;
}

async function collectMetadata(opts, client) {
  const report = { fetched_at: new Date().toISOString(), endpoints: [], paths: [] };
  const endpoints = ['/api/vocab/catalog', '/api/tests', '/api/grammar-practice/catalog', '/api/video-lessons/availability', '/api/video-lessons/catalog', '/api/video-lessons/catalog/folders', '/api/vocab/community-sets'];
  for (const endpoint of endpoints) {
    try {
      const data = await client.get(endpoint);
      report.endpoints.push({ method: 'GET', endpoint, status: 200, keys: Object.keys(data) });
    } catch (error) {
      if (error.status !== 401 && error.status !== 403 && error.status !== 404) throw error;
      report.endpoints.push({ method: 'GET', endpoint, status: error.status });
    }
  }
  const catalog = await client.get('/api/vocab/catalog');
  for (const p of catalog.categories.flatMap(c => c.paths)) {
    const data = await client.get(`/api/vocab/paths/${p.slug}`, pathData);
    report.paths.push({ slug: p.slug, sets: data.wordSets.length, words: data.path.wordCount });
  }
  for (const [name, endpoint, key] of [['video-catalog', '/api/video-lessons/catalog', 'items'], ['community-sets', '/api/vocab/community-sets', 'sets']]) {
    if (!report.endpoints.some(e => e.endpoint === endpoint && e.status === 200)) continue;
    const data = await pagedList(client, endpoint, key);
    write(path.join(opts.dir, name + '.json'), data);
    report[name] = { count: data.items.length, pages: data.pages, complete: true };
  }
  write(path.join(opts.dir, 'metadata.json'), report);
  return report;
}

async function pagedList(client, endpoint, key) {
  const items = [], seen = new Set(), cursors = new Set();
  let cursor, pages = 0;
  do {
    const data = await client.get(endpoint + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
    if (!Array.isArray(data?.[key])) throw new Error(`Sai schema danh mục: ${endpoint}`);
    for (const item of data[key]) {
      const id = required(item.id, 'catalog item.id');
      if (seen.has(id)) throw new Error(`Danh mục lặp item: ${endpoint}`);
      seen.add(id); items.push(item);
    }
    cursor = data.nextCursor;
    if (cursor && (typeof cursor !== 'string' || cursor.length > 2000 || cursors.has(cursor))) throw new Error(`Cursor sai/lặp: ${endpoint}`);
    cursors.add(cursor); pages++;
    if (pages >= 10000 && cursor) throw new Error(`Quá giới hạn trang: ${endpoint}`);
  } while (cursor);
  return { endpoint, fetched_at: new Date().toISOString(), items, pages };
}

async function discoverAssets(dir, fetchImpl = fetch) {
  const sources = [], pending = [], seen = new Set();
  const get = async endpoint => {
    const response = await fetchImpl(ORIGIN + endpoint, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${endpoint}`);
    const text = await response.text();
    if (text.length > 4_000_000) throw new Error(`Asset quá lớn: ${endpoint}`);
    const file = path.basename(endpoint);
    fs.writeFileSync(path.join(dir, file), text);
    sources.push({ endpoint, file, sha256: hash(text), fetched_at: new Date().toISOString() });
    return text;
  };
  const html = await get('/vocabulary/library');
  for (const m of html.matchAll(/src="(\/assets\/[\w.-]+\.js)"/g)) pending.push(m[1]);
  while (pending.length && seen.size < 250) {
    const endpoint = pending.shift();
    if (seen.has(endpoint)) continue;
    seen.add(endpoint);
    // Existing files are enough for offline inspection; --refresh refreshes JSON data separately.
    const file = path.join(dir, path.basename(endpoint));
    const js = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : await get(endpoint);
    for (const m of js.matchAll(/(?:assets\/|\.\/)([\w.-]+\.js)/g)) {
      if (!/^vendor-|^CartesianChart-|^ComposedChart-/.test(m[1])) pending.push('/assets/' + m[1]);
    }
    await delay(500);
  }
  write(path.join(dir, 'asset-sources.json'), { origin: ORIGIN, files: sources, inspected: [...seen] });
  return seen.size;
}

function options(args) {
  const out = { paths: ['ets-2018'], categories: [], dir: path.join(ROOT, 'local/tooich'), interval: 500, workers: 2 };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (['--all', '--import', '--import-available', '--metadata', '--discover', '--offline', '--refresh', '--help'].includes(arg)) out[arg.slice(2)] = true;
    else if (['--paths', '--category', '--dir', '--api-file', '--interval', '--workers'].includes(arg)) {
      const value = args[++i]; if (!value || value.startsWith('--')) throw new Error(`Thiếu giá trị ${arg}`);
      if (arg === '--paths') out.paths = value.split(',');
      else if (arg === '--category') { out.categories.push(...value.split(',')); out.paths = []; }
      else if (arg === '--interval') out.interval = Number(value);
      else if (arg === '--workers') out.workers = Number(value);
      else out[arg.slice(2)] = path.resolve(value);
    } else throw new Error(`Không nhận tùy chọn ${arg}`);
  }
  if (!Number.isFinite(out.interval) || out.interval < 250) throw new Error('--interval tối thiểu 250 ms');
  if (!Number.isInteger(out.workers) || out.workers < 1 || out.workers > 3) throw new Error('--workers phải từ 1 đến 3');
  if (out.paths.some(p => !safeId(p))) throw new Error('Slug không hợp lệ');
  return out;
}

async function collect(opts, client) {
  const catalog = await client.get('/api/vocab/catalog', data => {
    if (!Array.isArray(data?.categories) || data.categories.some(c => !Array.isArray(c.paths))) throw new Error('Sai schema catalog');
    return data;
  });
  const all = catalog.categories.flatMap(c => c.paths.map(p => ({ ...p, category: c.category })));
  const chosen = all.filter(p => opts.all || opts.paths.includes(p.slug) || opts.categories.includes(p.category));
  for (const slug of opts.paths) if (!all.some(p => p.slug === slug)) throw new Error(`Không có path ${slug}`);
  for (const category of opts.categories) if (!catalog.categories.some(c => c.category === category)) throw new Error(`Không có category ${category}`);
  const summary = { started_at: new Date().toISOString(), selected: chosen.map(p => p.slug), completed: [], blocked: [], requests: 0, cacheHits: 0 };
  const save = () => { summary.requests = client.requests; summary.cacheHits = client.cacheHits; write(path.join(opts.dir, 'run.json'), summary); };
  try {
    let cursor = 0, stopped = false;
    async function worker() {
      while (!stopped && cursor < chosen.length) {
        const p = chosen[cursor++];
        try {
          const info = await client.get(`/api/vocab/paths/${p.slug}`, pathData), sets = [];
          let incomplete = false;
          for (const set of info.wordSets) {
            try {
              const items = [], seen = new Set(); let totalPages = 1, totalItems;
              for (let page = 1; page <= totalPages; page++) {
                const endpoint = `/api/vocab/wordsets/${set.id}/items?page=${page}&pageSize=50`;
                const data = await client.get(endpoint, data => pageData(data, page, set.id));
                if (page > 1 && (data.totalItems !== totalItems || data.totalPages !== totalPages)) throw new Error(`Pagination thay đổi: ${set.id}`);
                totalPages = data.totalPages; totalItems = data.totalItems;
                for (const item of data.items) { if (seen.has(item.id)) throw new Error(`Item trùng qua trang: ${set.id}/${item.id}`); seen.add(item.id); items.push(item); }
              }
              if (items.length !== totalItems || items.length !== set.wordCount) throw new Error(`Thiếu từ ${set.id}: ${items.length}/${totalItems}, catalog ${set.wordCount}`);
              sets.push({ set, items });
            } catch (error) {
              if (error.status === 403 || error.status === 404) {
                incomplete = true; summary.blocked.push({ path: p.slug, set: set.id, reason: error.message }); save(); continue;
              }
              throw error;
            }
          }
          const built = buildContent(info, sets, 1000 + all.findIndex(x => x.slug === p.slug));
          const archive = path.join(opts.dir, 'paths', p.slug + '.json');
          write(archive, { source: ORIGIN, info, sets, references: built.references, complete: !incomplete });
          const imported = !!(opts.import && !incomplete && built.content.course_words.length);
          if (imported) write(path.join(ROOT, 'content/tooich-private', p.slug + '.json'), built.content);
          const result = { slug: p.slug, sets: sets.length, expectedSets: info.wordSets.length, words: built.content.course_words.length, complete: !incomplete, imported };
          summary.completed.push(result); save(); console.log(JSON.stringify(result));
        } catch (error) { stopped = true; throw error; }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: opts.workers || 1 }, worker));
    const failure = results.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
  } catch (error) { summary.error = error.message; throw error; }
  finally { summary.finished_at = new Date().toISOString(); save(); }
  return summary;
}

async function main(args) {
  const opts = options(args);
  if (opts.help) return console.log('node scripts/collect/tooich.cjs [--paths ets-2018,ets-2019 | --category TOEIC,IELTS | --all] [--import] [--metadata] [--discover --api-file <apis.json> [--offline]] [--refresh] [--interval 500] [--workers 2]\nCookie: env TOOICH_COOKIE; gia hạn dùng TOOICH_DEVICE_ID của phiên gốc; không lưu/log. Cache và báo cáo: local/tooich/. --import ghi content/tooich-private/ (gitignored).');
  fs.mkdirSync(opts.dir, { recursive: true });
  if (opts['import-available']) { console.log(JSON.stringify(importAvailable(opts))); return; }
  if (opts.discover) {
    if (!opts.offline) await discoverAssets(opts.dir);
    const report = inventory(opts.dir, opts['api-file']);
    console.log(`Inventory: ${report.confirmed.length} API lõi; ${Object.keys(report.frontend_route_candidates).length} JS files`); return;
  }
  const client = new Client({ dir: opts.dir, cookie: opts.metadata ? '' : process.env.TOOICH_COOKIE || '',
    deviceId: process.env.TOOICH_DEVICE_ID || '', interval: opts.interval, refresh: opts.refresh });
  if (opts.metadata) {
    const report = await collectMetadata(opts, client);
    console.log(`Metadata: ${report.paths.length} path; ${report.endpoints.length} API đã kiểm tra`); return;
  }
  const report = await collect(opts, client);
  console.log(`Hoàn tất ${report.completed.length} path; ${report.blocked.length} bộ bị chặn; requests=${report.requests}, cache=${report.cacheHits}`);
  if (report.blocked.length) process.exitCode = 2;
}
module.exports = { Client, pathData, pageData, splitExample, buildContent, importAvailable, extractRoutes, inventory, discoverAssets, collectMetadata, pagedList, options, collect };
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
