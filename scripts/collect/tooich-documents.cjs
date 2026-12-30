#!/usr/bin/env node
// Archive public lesson documents and render their text with the app's existing Lesson model.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { readDrills } = require('./tooich-literals.cjs');
const ROOT = path.resolve(__dirname, '../..'), ORIGIN = 'https://tooich.com';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}
function documentUrl(value, base = ORIGIN) {
  const url = new URL(value, base);
  if (url.origin !== ORIGIN || !url.pathname.startsWith('/grammar-slides/')
      || !/\.(?:html|json)$/.test(url.pathname) || url.search || url.hash || url.username || url.password) throw new Error('URL tài liệu ngoài phạm vi');
  return url.href;
}
function entities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, key) => {
    if (key[0] !== '#') return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[key.toLowerCase()];
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : +key.slice(1);
    return code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : m;
  });
}
function attributes(text) {
  return Object.fromEntries([...text.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1], entities(m[2] ?? m[3])]));
}
function lessonMarkdown(source, deck) {
  source = source.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const root = source.match(/^\s*<toeic-deck\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i);
  if (!root || attributes(root[1])['lesson-id'] !== deck.id) throw new Error(`Không phải tài liệu của deck ${deck.id}`);
  const slideCount = [...source.matchAll(/<lesson-slide\b/gi)].length;
  if (!slideCount || slideCount !== deck.slideCount) throw new Error(`Số slide lệch: ${deck.id} (${slideCount}/${deck.slideCount})`);
  const answers = [];
  const text = source.replace(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi, (_, end, rawTag, rawAttrs) => {
    const tag = rawTag.toLowerCase(), a = attributes(rawAttrs);
    if (end) {
      if (tag === 'choice-question') {
        const answer = answers.pop();
        return `\n\n**Đáp án gốc:** ${answer.correct}\n\n${answer.hint ? `Gợi ý: ${answer.hint}\n\n` : ''}${answer.explanation || ''}\n\n`;
      }
      return ['span', 'b', 'strong', 'em', 'mark'].includes(tag) ? '' : '\n\n';
    }
    if (tag === 'lesson-slide') return `\n\n## ${a.title || a.eyebrow || a.id}\n\n`;
    if (tag === 'choice-question') { answers.push(a); return `\n\n**Câu hỏi:** ${a.prompt || ''}\n\n`; }
    if (tag === 'classification-question') return `\n\n**Phân loại:** ${a.prompt || ''}\n\n`;
    if (tag === 'classify-bin') return `\n- Nhóm ${a.id}: ${a.label}\n`;
    if (tag === 'classify-item') return `\n- ${a.target}: `;
    if (tag === 'choice-option') return `\n- ${a.id}) `;
    if (['concept-card', 'recap-item', 'reveal-card', 'example-pair'].includes(tag)) {
      return `\n\n${a.title ? `### ${a.title}\n\n` : ''}${[a.sub, a.eg].filter(Boolean).join(' · ')}\n\n`;
    }
    if (tag === 'example-item') return `\n- ${a.label || a.status || ''}: `;
    return ['span', 'b', 'strong', 'em', 'mark'].includes(tag) ? '' : '\n\n';
  });
  if (answers.length) throw new Error(`Câu hỏi chưa đóng: ${deck.id}`);
  return `Nguồn: ${documentUrl(deck.url)}. Bản nhập riêng từ Tooich; chưa rà soát nội dung.\n\n`
    + entities(text).split('\n').map(s => s.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function drillContent(drills, metadata) {
  const grammar_topics = [], grammar_exercises = [], rejected = [];
  for (const [index, deck] of metadata.entries()) {
    const drill = drills[deck.id];
    if (!drill || drill.id !== deck.id || !Array.isArray(drill.questions) || drill.questions.length !== drill.totalQuestions) throw new Error(`Thiếu/sai dữ liệu drill ${deck.id}`);
    const topic_id = `tooich-${deck.id}`, level = deck.difficulty === 'beginner' ? 1 : 2;
    grammar_topics.push({ id: topic_id, name_vi: `Tooich · ${drill.title}`, rule_vi: drill.subtitle,
      level, order: index + 200, lang: 'en', status: 'draft' });
    const seen = new Set();
    for (const q of drill.questions) {
      const choices = Object.values(q.options || {}), answer = q.options?.[q.answer];
      if (typeof q.id !== 'string' || !q.id || seen.has(q.id) || typeof q.question !== 'string' || !q.question.trim()
          || choices.length < 3 || choices.length > 4 || choices.some(c => typeof c !== 'string' || !c.trim())
          || new Set(choices).size !== choices.length || !answer || typeof q.explanation !== 'string' || !q.explanation.trim()) {
        rejected.push({ drill: deck.id, id: q.id, reason: 'Câu hỏi/đáp án/lựa chọn/giải thích thiếu hoặc trùng' }); continue;
      }
      seen.add(q.id);
      grammar_exercises.push({ id: `tooich:${deck.id}:${q.id}`, topic_id, kind: 'choose', prompt: q.question,
        level, choices, tokens: [], answers: [answer], explanation_vi: q.explanation,
        tip_vi: q.subtopic || q.vocabulary || 'Chọn đáp án phù hợp với cấu trúc và ngữ cảnh.', contrast_vi: '', status: 'draft' });
    }
  }
  return { grammar_topics, grammar_exercises, rejected };
}

async function collectDocuments({ dir = path.join(ROOT, 'local/tooich/documents'), importContent = false, fetchImpl = fetch } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const manifestFile = path.join(dir, 'manifest.json');
  const report = fs.existsSync(manifestFile) ? read(manifestFile) : { files: {} };
  report.started_at = new Date().toISOString(); report.completed = []; report.drills = []; report.failed = [];
  const get = async (value, kind = 'document') => {
    let url;
    if (kind === 'document') url = documentUrl(value);
    else {
      const parsed = new URL(value, ORIGIN);
      if (parsed.origin !== ORIGIN || parsed.username || parsed.password || parsed.search || parsed.hash
          || !(kind === 'page' ? parsed.pathname === '/vocabulary/library' : /^\/assets\/[\w.-]+\.js$/.test(parsed.pathname))) throw new Error('URL nguồn frontend ngoài phạm vi');
      url = parsed.href;
    }
    const file = hash(url) + (url.endsWith('.json') ? '.json' : url.endsWith('.js') ? '.js' : '.html');
    const cached = report.files[url];
    if (cached) {
      const source = fs.readFileSync(path.join(dir, cached.file), 'utf8');
      if (cached.file !== file || hash(source) !== cached.sha256) throw new Error(`Hash tài liệu lệch: ${url}`);
      return source;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      await delay(500);
      let response;
      try { response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(30000) }); }
      catch { if (attempt < 2) { await delay(1000); continue; } throw new Error(`Lỗi kết nối tài liệu: ${url}`); }
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        const after = Number(response.headers.get('retry-after')) || 2;
        if (after > 60) throw new Error(`Tài liệu HTTP ${response.status}; chạy lại sau ${after}s`);
        await response.arrayBuffer(); await delay(after * 1000); continue;
      }
      if (!response.ok) throw new Error(`Tài liệu HTTP ${response.status}: ${url}`);
      const source = await response.text();
      if (source.length > 4_000_000) throw new Error(`Tài liệu quá lớn: ${url}`);
      fs.writeFileSync(path.join(dir, file), source);
      report.files[url] = { file, sha256: hash(source), fetched_at: new Date().toISOString() };
      write(manifestFile, report);
      return source;
    }
  };
  const catalog = JSON.parse(await get('/grammar-slides/manifest.json'));
  if (!Array.isArray(catalog.decks) || !catalog.decks.length) throw new Error('Manifest không có deck');
  const lessons = [], ids = new Set();
  for (const deck of catalog.decks) {
    try {
      if (!/^[a-z0-9-]+$/.test(deck.id) || ids.has(deck.id)) throw new Error('Deck id sai/trùng');
      ids.add(deck.id);
      // These manifest entries are practice routes, not slide documents. Preserve their metadata.
      if (deck.isDrill) { report.drills.push(deck); continue; }
      const endpoint = documentUrl('./lesson.html', documentUrl(deck.url));
      const source = await get(endpoint), body_md = lessonMarkdown(source, deck);
      lessons.push({ id: `tooich-grammar-${deck.id}`, exam: 'toeic', skill: 'general', section: 'grammar',
        title: `Tooich · ${deck.title}`, level_min: 1, order: lessons.length + 1000, body_md });
      report.completed.push({ id: deck.id, title: deck.title, slides: deck.slideCount, url: endpoint });
    } catch (error) { report.failed.push({ id: deck.id, reason: error.message }); }
    write(manifestFile, report);
  }
  let embedded = { grammar_topics: [], grammar_exercises: [], rejected: [] };
  if (report.drills.length) {
    try {
      // The public module contains data literals for these practice routes.
      const parent = path.dirname(dir);
      const cached = fs.readdirSync(parent).find(f => /^GrammarDeckPage-[\w-]+\.js$/.test(f));
      let source, sourceUrl;
      if (cached) { source = fs.readFileSync(path.join(parent, cached), 'utf8'); sourceUrl = ORIGIN + '/assets/' + cached; }
      else {
        const html = await get('/vocabulary/library', 'page');
        const main = html.match(/src="(\/assets\/[\w.-]+\.js)"/);
        if (!main) throw new Error('Không thấy module frontend');
        const index = await get(main[1], 'asset'), moduleName = index.match(/(?:assets\/|\.\/)(GrammarDeckPage-[\w-]+\.js)/);
        if (!moduleName) throw new Error('Không thấy module grammar');
        sourceUrl = ORIGIN + '/assets/' + moduleName[1]; source = await get(sourceUrl, 'asset');
      }
      const drills = readDrills(source);
      embedded = drillContent(drills, report.drills);
      write(path.join(dir, 'drills.json'), { source: sourceUrl, sha256: hash(source), drills });
      report.drillQuestions = Object.values(drills).reduce((n, d) => n + d.questions.length, 0);
      report.drillSource = { url: sourceUrl, sha256: hash(source) }; report.rejected = embedded.rejected;
    } catch (error) { report.failed.push({ id: 'embedded-drills', reason: error.message }); }
  }
  report.finished_at = new Date().toISOString(); report.total = catalog.decks.length;
  report.complete = report.failed.length === 0 && report.completed.length + report.drills.length === report.total;
  report.imported = importContent && report.complete;
  if (report.imported) write(path.join(ROOT, 'content/tooich-private/grammar-documents.json'), {
    source: `Tooich (${ORIGIN}/grammar-slides/manifest.json). Bản nhập tài liệu riêng; chưa xác nhận giấy phép phân phối. HTML/dữ liệu gốc và checksum ở local/tooich/documents/.`,
    lessons, grammar_topics: embedded.grammar_topics, grammar_exercises: embedded.grammar_exercises,
  });
  write(manifestFile, report);
  return report;
}
module.exports = { documentUrl, entities, lessonMarkdown, drillContent, collectDocuments };
if (require.main === module) collectDocuments({ importContent: process.argv.includes('--import') }).then(report => {
  console.log(JSON.stringify({ documents: report.completed.length, slides: report.completed.reduce((n, d) => n + d.slides, 0), drills: report.drills.length,
    questions: report.drillQuestions, rejected: report.rejected, failed: report.failed, imported: report.imported }));
  if (!report.complete || report.rejected?.length) process.exitCode = 2;
}).catch(error => { console.error(error.message); process.exitCode = 1; });
