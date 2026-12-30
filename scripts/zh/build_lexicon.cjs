#!/usr/bin/env node
// Sinh content/zh/vocab/hsk{1,2,3}.json, content/zh/hanzi/chars.json và src/zh/t2s.tsv
// từ scripts/zh/data/*.tsv (trích từ nguồn mở) và scripts/zh/authoring/* (tự soạn).
// Cấp 4 trở lên: scripts/zh/data/import/hsk<cấp>.tsv (import_level.cjs) + authoring/fill_hsk<cấp>_NNN.txt
// (AI/người lấp chỗ nguồn thiếu, mỗi dòng id|field|value|src) -> content/zh/vocab/hsk<cấp>.json có src từng trường.
//   --check  sinh lại và so byte với file trong repo
const { fs, path, root, dataDir, parseSyl, makeSyl, isHan, readTsv } = require('./lib.cjs');
const authDir = path.join(__dirname, 'authoring');
const check = process.argv.includes('--check');
const errors = [], warns = [];
const fail = m => errors.push(m);

const POS = new Set(['n', 'v', 'adj', 'adv', 'pron', 'num', 'mw', 'prep', 'conj', 'part', 'interj', 'onom', 'aux', 'phrase', 'idiom']);
const syllSet = new Set(fs.readFileSync(path.join(dataDir, 'syllables.txt'), 'utf8').split('\n').filter(l => l && l[0] !== '#'));
const readingsTsv = new Map(readTsv(path.join(dataDir, 'readings.tsv')).map(r => [r[0], (r[1] || '').split(',').filter(Boolean)]));

// --- dữ liệu trích ---
const entries = readTsv(path.join(dataDir, 'entries.tsv')).map(r => ({ idx: +r[0], hsk: +r[1], hsk2021: r[2] ? +r[2] : null, term: r[3], syl: r[4].split(' '), trad: r[6] }));
const charRows = new Map(readTsv(path.join(dataDir, 'chars.tsv')).map(r => [r[0], { strokes: +r[1], radical: +r[2], trad: r[5] ? r[5].split(',') : [], read: r[6] ? +r[6] : null, write: r[7] ? +r[7] : null }]));
const t2s = readTsv(path.join(dataDir, 't2s_pairs.tsv'));

// --- tự soạn: Hán Việt ---
const hvDefault = new Map(), hvByReading = new Map(), hvUncertain = new Set();
for (const l of fs.readFileSync(path.join(authDir, 'hanviet.txt'), 'utf8').split('\n')) {
  if (!l || l[0] === '#') continue;
  const p = l.trim().split(/\s+/); const unsure = p[p.length - 1].endsWith('?');
  if (unsure) p[p.length - 1] = p[p.length - 1].slice(0, -1);
  if (p.length === 2) { hvDefault.set(p[0], p[1]); }
  else if (p.length === 3) { (hvByReading.get(p[0]) || hvByReading.set(p[0], new Map()).get(p[0])).set(p[1], p[2]); }
  else fail(`hanviet.txt: dòng sai: ${l}`);
  if (unsure) hvUncertain.add(p[0]);
}
const radicals = fs.readFileSync(path.join(authDir, 'radicals.txt'), 'utf8').split('\n').filter(l => l && l[0] !== '#').join('').split(',').map(s => s.trim()).filter(Boolean);
if (radicals.length !== 214) fail(`radicals.txt phải đủ 214 tên, có ${radicals.length}`);

function hvOf(ch, syl) {
  const by = hvByReading.get(ch);
  const p = parseSyl(syl);
  if (by) {
    if (by.has(syl)) return by.get(syl);
    if (p.tone === 5) { for (const [k, v] of by) if (parseSyl(k).base === p.base) return v; }
    if (p.base === 'r') return hvDefault.get(ch);
    return null;
  }
  return hvDefault.get(ch) ?? null;
}
const numbered = s => { const p = parseSyl(s); return p.base + p.tone; };
const joinSyl = sy => sy.map((s, i) => (i > 0 && /^[aeoāáǎàēéěèōóǒò]/.test(s) ? "'" : '') + s).join('');

// --- tự soạn: từ vựng ---
const authored = new Map();
for (const f of fs.readdirSync(authDir).filter(f => /^vocab_\d+\.txt$/.test(f)).sort()) {
  for (const l of fs.readFileSync(path.join(authDir, f), 'utf8').split('\n')) {
    if (!l || l[0] === '#') continue;
    const p = l.split('|');
    if (p.length < 8) { fail(`${f}: thiếu trường: ${l.slice(0, 30)}`); continue; }
    const idx = +p[0];
    if (authored.has(idx)) fail(`${f}: trùng idx ${idx}`);
    const extra = {};
    if (p[8]) for (const kv of p[8].split(';')) { const i = kv.indexOf('='); if (i > 0) extra[kv.slice(0, i)] = kv.slice(i + 1); }
    authored.set(idx, { term: p[1], pos: p[2].split(','), meaning: p[3], exZh: p[4], exPy: p[5], exVi: p[6], status: p[7], extra, file: f });
  }
}

// Gióng pinyin của câu với từng chữ Hán; trả về mảng âm tiết hoặc null.
function alignPinyin(sentence, pinyin) {
  const chars = [...sentence].filter(isHan);
  const p = pinyin.normalize('NFC').toLowerCase().replace(/[^a-züêāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/g, '');
  const memo = new Map();
  const ok = (ch, sy) => {
    const rd = readingsTsv.get(ch); const ps = parseSyl(sy);
    if (ch === '儿' && sy === 'r') return true;
    if (!rd || !rd.length) return true; // chữ ngoài bảng 3000: không đối chiếu được
    if (ch === '一' && ps.base === 'yi') return true;
    if (ch === '不' && ps.base === 'bu') return true;
    if (rd.some(x => x.normalize('NFC') === sy)) return true;
    return ps.tone === 5 && rd.some(x => parseSyl(x).base === ps.base);
  };
  function go(ci, pi) {
    if (ci === chars.length) return pi === p.length ? { cost: 0, s: [] } : null;
    const k = ci * 1000 + pi; if (memo.has(k)) return memo.get(k);
    let best = null;
    const lens = chars[ci] === '儿' && p[pi] === 'r' ? [1, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 1];
    for (const len of lens) {
      const sy = p.slice(pi, pi + len); if (sy.length < len) continue;
      const base = parseSyl(sy).base;
      if (!(syllSet.has(base) && base !== 'r') && !(len === 1 && sy === 'r' && chars[ci] === '儿')) continue;
      const t = go(ci + 1, pi + len); if (!t) continue;
      const cost = t.cost + (ok(chars[ci], sy) ? 0 : 1);
      if (!best || cost < best.cost) best = { cost, s: [sy, ...t.s] };
    }
    memo.set(k, best); return best;
  }
  const r = go(0, 0);
  return r ? { syl: r.s, bad: r.cost, chars } : null;
}

// --- dựng từ vựng ---
const lessonsByLevel = {};
for (const lv of [1, 2, 3]) {
  const file = path.join(authDir, `lessons_hsk${lv}.txt`);
  lessonsByLevel[lv] = fs.readFileSync(file, 'utf8').split('\n').filter(l => l && l[0] !== '#').map(l => { const p = l.split('|'); return { title: p[0], emoji: p[1], subtitle: p[2], ids: p[3].split(',').map(Number) }; });
}
const words = []; const seenId = new Set(); const baseCount = new Map();
const wordHv = new Map(), charReadings = new Map(), importedSyl = new Map(); // ký tự -> Map(âm tiết gốc có thanh -> hv)
for (const e of entries) {
  const a = authored.get(e.idx);
  if (!a) { fail(`thiếu soạn idx ${e.idx} ${e.term}`); continue; }
  if (a.term !== e.term) { fail(`idx ${e.idx}: term ${a.term} khác nguồn ${e.term}`); continue; }
  for (const p of a.pos) if (!POS.has(p)) fail(`idx ${e.idx}: pos lạ ${p}`);
  if (!['r', 'd'].includes(a.status)) fail(`idx ${e.idx}: status phải r/d`);
  if (!a.meaning.trim()) fail(`idx ${e.idx}: thiếu nghĩa`);
  const chars = [...e.term];
  if (chars.length !== e.syl.length) fail(`idx ${e.idx}: số âm tiết ${e.syl.length} khác số chữ ${chars.length}`);
  const hvs = chars.map((c, i) => { const h = hvOf(c, e.syl[i]); if (!h) fail(`idx ${e.idx} ${e.term}: thiếu Hán Việt ${c} ${e.syl[i]}`); return h; });
  const hv = a.extra.hv || hvs.join(' ');
  chars.forEach((c, i) => { if (hvs[i]) { const m = charReadings.get(c) || charReadings.set(c, new Map()).get(c); m.set(e.syl[i], hvs[i]); } });
  // ví dụ
  if (!a.exZh.includes(e.term)) fail(`idx ${e.idx}: ví dụ không chứa ${e.term}`);
  const al = alignPinyin(a.exZh, a.exPy);
  if (!al) fail(`idx ${e.idx} ${e.term}: pinyin ví dụ không khớp số chữ: ${a.exPy}`);
  else if (al.bad) fail(`idx ${e.idx} ${e.term}: pinyin ví dụ lệch cách đọc: ${a.exZh} / ${a.exPy} -> ${al.syl.join(' ')}`);
  const pinyin = joinSyl(e.syl);
  const key = e.term + ':' + e.syl.map(numbered).join('');
  const n = (baseCount.get(key) || 0) + 1; baseCount.set(key, n);
  const id = `zh:${key}` + (n > 1 ? `#${n}` : '');
  if (seenId.has(id)) fail(`trùng id ${id}`); seenId.add(id);
  const zh = { pinyin, hanviet: hv };
  if (e.trad && e.trad !== e.term) zh.trad = e.trad;
  zh.hsk = e.hsk; if (e.hsk2021) zh.hsk2021 = e.hsk2021;
  zh.pos = a.pos; zh.examples = [{ zh: a.exZh, pinyin: a.exPy, vi: a.exVi }];
  if (a.extra.measure) zh.measure = a.extra.measure;
  if (a.extra.trap) { zh.hv_trap = hv; zh.note_vi = a.extra.trap; }
  zh.status = a.status === 'r' ? 'reviewed' : 'draft';
  words.push({ idx: e.idx, hsk: e.hsk, term: e.term, rec: { id, term: e.term, meaning_vi: a.meaning, image_url: null, zh } });
}

// --- cấp nhập từ nguồn (4+) ---
const importDir = path.join(dataDir, 'import');
const importLevels = fs.existsSync(importDir) ? fs.readdirSync(importDir).map(n => /^hsk(\d)\.tsv$/.exec(n)).filter(Boolean).map(m => +m[1]).sort() : [];
const isAi = src => src === 'ai' || src === 'ai-norm' || src.endsWith('~ai');
// File vá: id|field|value|src. id từ là id JSON; chữ là hanzi:<chữ> hoặc hanzi:<chữ>:<pinyin>.
const fills = new Map();
for (const fn of fs.readdirSync(authDir).filter(n => /^fill_hsk\d_\d{3}\.txt$/.test(n)).sort()) {
  for (const l of fs.readFileSync(path.join(authDir, fn), 'utf8').split('\n')) {
    if (!l || l[0] === '#') continue;
    const p = l.split('|');
    if (p.length !== 4 || !p[0] || !p[1] || !p[2].trim() || !p[3]) { fail(`${fn}: dòng phải là id|field|value|src: ${l.slice(0, 40)}`); continue; }
    const k = p[0] + '|' + p[1];
    if (fills.has(k)) fail(`${fn}: trùng ${k}`);
    fills.set(k, { value: p[2].trim(), src: p[3], file: fn, used: false });
  }
}
// Giá trị nguồn + vá: vá AI không được đè giá trị đã có nguồn.
function patched(id, field, value, src) {
  const f = fills.get(id + '|' + field);
  if (!f) return [value, src];
  f.used = true;
  if (value && src && isAi(f.src) && !isAi(src)) { fail(`${f.file}: ${id} ${field}: dòng AI đè giá trị có nguồn ${src}`); return [value, src]; }
  return [f.value, f.src];
}
const importedChars = new Map(); // chữ -> { strokes, radical, trad, read, write, cands, candSrc }
const charHvSrc = new Map(); // chữ -> Map(âm tiết -> src) cho Hán Việt không lấy từ hanviet.txt
function hvFor(ch, syl) {
  const h = hvOf(ch, syl);
  if (h) return [h, null];
  const c = importedChars.get(ch);
  const [v, src] = patched(`hanzi:${ch}:${syl}`, 'hanviet', null, null);
  if (v) return [v, src];
  const [d, dsrc] = patched(`hanzi:${ch}`, 'hanviet', c && c.cands[0] || null, c && c.cands[0] ? c.candSrc : null);
  return [d, dsrc];
}
const importedWords = new Map(); // cấp -> [{ freq, rec }]
for (const lv of importLevels) {
  for (const r of readTsv(path.join(importDir, `hsk${lv}_chars.tsv`))) {
    if (!importedChars.has(r[0])) importedChars.set(r[0], { strokes: +r[1], radical: +r[2], trad: r[3] ? r[3].split(',') : [], read: r[4] ? +r[4] : null, write: r[5] ? +r[5] : null, cands: r[6] ? r[6].split(',') : [], candSrc: r[7] });
  }
  const list = [];
  for (const r of readTsv(path.join(importDir, `hsk${lv}.tsv`))) {
    const [idx, term, sylStr, pos, posSrc, trad, tradSrc, lv21, meaning, meaningSrc, freq, exId, exZh, exPy, exVi, exViSrc, , exEn] = r;
    const syl = sylStr.split(' ');
    const key = term + ':' + syl.map(numbered).join('');
    const n = (baseCount.get(key) || 0) + 1; baseCount.set(key, n);
    const id = `zh:${key}` + (n > 1 ? `#${n}` : '');
    if (seenId.has(id)) fail(`trùng id ${id}`); seenId.add(id);
    const src = { term: 'hsk30-haruki' };
    const [mv, ms] = patched(id, 'meaning_vi', meaning, meaningSrc);
    if (!mv) fail(`${id}: thiếu nghĩa (thêm dòng ${id}|meaning_vi|...|src vào fill_hsk${lv}_NNN.txt)`);
    else src.meaning_vi = ms;
    const [pv, ps] = patched(id, 'zh.pos', pos, posSrc);
    const posList = (pv || '').split(',').filter(Boolean);
    for (const p of posList) if (!POS.has(p)) fail(`${id}: pos lạ ${p}`);
    const chars = [...term];
    const hvs = chars.map((c, i) => { const [h, hs] = hvFor(c, syl[i]); if (h && hs) (charHvSrc.get(c) || charHvSrc.set(c, new Map()).get(c)).set(syl[i], hs); return h; });
    chars.forEach((c, i) => { if (hvs[i]) { const m = charReadings.get(c) || charReadings.set(c, new Map()).get(c); if (!m.has(syl[i])) { m.set(syl[i], hvs[i]); (importedSyl.get(c) || importedSyl.set(c, new Set()).get(c)).add(syl[i]); } } });
    const zh = { pinyin: joinSyl(syl) };
    src['zh.pinyin'] = 'hsk30-haruki';
    if (hvs.every(Boolean)) { zh.hanviet = hvs.join(' '); src['zh.hanviet'] = 'auto'; }
    if (trad) { zh.trad = trad; src['zh.trad'] = tradSrc; }
    zh.hsk = lv; src['zh.hsk'] = 'hsk30-haruki';
    if (lv21) { zh.hsk2021 = +lv21; src['zh.hsk2021'] = 'hsk30-ivankra'; }
    zh.pos = posList; if (posList.length) src['zh.pos'] = ps;
    // Câu ví dụ chỉ hiện khi có bản Việt (Tatoeba hoặc dòng vá); bản Anh chỉ là đầu vào để dịch.
    const [vi, viSrc] = patched(id, 'zh.examples.0.vi', exVi, exViSrc);
    if (exId && vi) {
      const al = alignPinyin(exZh, exPy);
      if (!al || al.bad) fail(`${id}: pinyin ví dụ lệch: ${exZh} / ${exPy}`);
      zh.examples = [{ zh: exZh, pinyin: exPy, vi, src: `tatoeba-cmn:${exId}`, vi_src: viSrc }];
    } else if (vi) fail(`${id}: có bản dịch nhưng không có câu ví dụ`);
    if (viSrc && viSrc.startsWith('tatoeba-eng:') && !exEn) fail(`${id}: vi_src ${viSrc} nhưng câu không có bản Anh`);
    zh.status = 'draft';
    const rec = { id, term, meaning_vi: mv || '', image_url: null, zh, src };
    list.push({ idx: +idx, freq: +freq, rec });
  }
  importedWords.set(lv, list);
}
for (const [k, f] of fills) if (!f.used) fail(`${f.file}: id/field không khớp mục nào: ${k}`);

// phân bài: bài soạn tay + bài tự gom phần còn lại theo từ loại
function buildLessons(lv) {
  const inLv = words.filter(w => w.hsk === lv);
  const byIdx = new Map(inLv.map(w => [w.idx, w])); const used = new Set(); const out = [];
  for (const l of lessonsByLevel[lv]) {
    if (l.ids.length < 10 || l.ids.length > 20) fail(`bài "${l.title}" có ${l.ids.length} từ (cần 10-20)`);
    for (const i of l.ids) { if (!byIdx.has(i)) fail(`bài "${l.title}": idx ${i} không thuộc HSK${lv}`); if (used.has(i)) fail(`idx ${i} nằm trong 2 bài`); used.add(i); }
    out.push({ ...l });
  }
  const left = inLv.filter(w => !used.has(w.idx));
  const groups = [['v', 'Động từ thường gặp', '🏃', 'Từ loại: động từ'], ['n', 'Danh từ thường gặp', '📚', 'Từ loại: danh từ'], ['adj', 'Tính từ thường gặp', '📏', 'Từ loại: tính từ'], ['*', 'Từ chức năng và lượng từ', '🔗', 'Phó từ, lượng từ, đại từ, liên từ']];
  const bucket = { v: [], n: [], adj: [], '*': [] };
  for (const w of left) { const p = w.rec.zh.pos[0]; (bucket[p === 'v' || p === 'n' || p === 'adj' ? p : '*']).push(w.idx); }
  for (const [k, title, emoji, sub] of groups) {
    const ids = bucket[k]; if (!ids.length) continue;
    const parts = Math.ceil(ids.length / 20), size = Math.ceil(ids.length / parts);
    for (let i = 0; i < parts; i++) out.push({ title: parts > 1 ? `${title} ${i + 1}` : title, emoji, subtitle: sub, ids: ids.slice(i * size, (i + 1) * size) });
  }
  return out;
}
const SOURCE = { source: 'Danh sách và cấp: harukicoder/hsk30 (MIT, (c) 2026 Alvaro Serrano; đại cương HSK 3.0 2025) và ivankra/hsk30 (MIT, (c) Ivan Krasilnikov, Shawky, Pleco Inc.; GF0025-2021). Pinyin, phồn thể, cấp 2021: ivankra/hsk30. Nghĩa Việt, Hán Việt, từ loại, ví dụ, cách chia bài: tự soạn cho dự án. Không dùng CC-CEDICT. Chỉ dùng nội bộ.' };
const outputs = {};
for (const lv of [1, 2, 3]) {
  const lessons = buildLessons(lv); const cid = `hsk${lv}`;
  const course_lessons = [], course_words = [];
  lessons.forEach((l, i) => {
    const lid = `${cid}-l${String(i + 1).padStart(2, '0')}`;
    course_lessons.push({ id: lid, course_id: cid, title: l.title, subtitle: l.subtitle, emoji: l.emoji, image_url: null, order: i + 1 });
    for (const idx of l.ids) { const w = words.find(x => x.idx === idx); course_words.push({ id: w.rec.id, lesson_id: lid, term: w.rec.term, meaning_vi: w.rec.meaning_vi, image_url: null, zh: w.rec.zh }); }
  });
  outputs[`content/zh/vocab/hsk${lv}.json`] = JSON.stringify({
    ...SOURCE,
    courses: [{ id: cid, slug: cid, title: `HSK ${lv}`, goal: `Từ vựng HSK ${lv} (đại cương 2025)`, description: `${course_words.length} từ HSK ${lv} theo đại cương 2025, có pinyin, Hán Việt, nghĩa Việt và câu ví dụ.`, order: lv * 10, lang: 'zh' }],
    course_lessons, course_words,
  }, null, 2) + '\n';
}

// Cấp nhập: học theo tần suất trong Tatoeba (LEVELS_PLAN §4.4), mỗi bài 20 từ.
const IMPORT_SOURCE = 'Danh sách, pinyin, từ loại, cấp: harukicoder/hsk30 (MIT, (c) 2026 Alvaro Serrano; đại cương HSK 3.0 2025). Phồn thể, cấp 2021: ivankra/hsk30 (MIT, (c) Ivan Krasilnikov, Shawky, Pleco Inc.). Nghĩa Việt: CVDICT (CC BY-SA 4.0, ph0ngp/CVDICT, dịch máy từ CC-CEDICT, chưa có người rà). Câu ví dụ và bản dịch: Tatoeba (CC BY 2.0 FR, tatoeba.org). Hán Việt: KANJIDIC2 (CC BY-SA 4.0, EDRDG). Phần còn thiếu do AI soạn, để draft. Nguồn từng trường ghi trong src. Tệp phát hành theo CC BY-SA 4.0.';
for (const [lv, list] of importedWords) {
  const cid = `hsk${lv}`, sorted = [...list].sort((a, b) => b.freq - a.freq || a.idx - b.idx);
  const course_lessons = [], course_words = [];
  for (let i = 0; i * 20 < sorted.length; i++) {
    const part = sorted.slice(i * 20, (i + 1) * 20), lid = `${cid}-l${String(i + 1).padStart(2, '0')}`;
    course_lessons.push({ id: lid, course_id: cid, title: `HSK ${lv} · Bài ${i + 1}`, subtitle: part.slice(0, 5).map(w => w.rec.term).join(' · '), emoji: '📗', image_url: null, order: i + 1 });
    for (const w of part) course_words.push({ id: w.rec.id, lesson_id: lid, term: w.rec.term, meaning_vi: w.rec.meaning_vi, image_url: null, zh: w.rec.zh, src: w.rec.src });
  }
  outputs[`content/zh/vocab/hsk${lv}.json`] = JSON.stringify({
    source: IMPORT_SOURCE,
    courses: [{ id: cid, slug: cid, title: `HSK ${lv}`, goal: `Từ vựng HSK ${lv} (đại cương 2025)`, description: `${course_words.length} từ HSK ${lv} theo đại cương 2025, xếp theo tần suất. Nghĩa Việt dịch máy (CVDICT) và câu ví dụ Tatoeba, đang chờ rà.`, order: lv * 10, lang: 'zh' }],
    course_lessons, course_words,
  }, null, 2) + '\n';
}

// --- bảng chữ ---
const PARTICLES = new Set([...'么们吗吧呢啊的']); // chỉ có thanh nhẹ
// Bản ghi một chữ; null khi chữ không có cách đọc nào từ từ vựng.
function charRecord(ch, r) {
  const rd = charReadings.get(ch);
  // Cách đọc thêm từ cấp nhập xếp sau, để bản ghi và cách đọc đầu của chữ HSK1–3 (khóa viết tay dùng) giữ nguyên.
  const late = new Set(r.imported ? [] : importedSyl.get(ch));
  // Từ vựng chỉ cho cách đọc thanh nhẹ (行李 xíng li, 漂亮 piào liang): bổ sung thanh gốc từ readings.tsv, trừ trợ từ.
  if (rd && !PARTICLES.has(ch) && ![...rd.keys()].some(k => { const t = parseSyl(k).tone; return !late.has(k) && t >= 1 && t <= 4; })) {
    for (const x of readingsTsv.get(ch) || []) {
      const t = parseSyl(x).tone; if (t < 1 || t > 4) continue;
      const [h, hs] = hvFor(ch, x); if (!h) { fail(`chữ ${ch}: thiếu Hán Việt cho thanh gốc ${x}`); continue; }
      if (hs) (charHvSrc.get(ch) || charHvSrc.set(ch, new Map()).get(ch)).set(x, hs);
      rd.set(x, h); late.delete(x);
    }
  }
  if (!rd) { fail(`chữ ${ch} không có cách đọc từ từ vựng`); return null; }
  // gộp thanh nhẹ vào cách đọc cùng âm gốc
  const keys = [...rd.keys()];
  const kept = keys.filter(k => parseSyl(k).tone !== 5 || !keys.some(o => o !== k && parseSyl(o).base === parseSyl(k).base && parseSyl(o).tone !== 5 && (late.has(k) || !late.has(o))));
  const readings = kept.sort((a, b) => late.has(a) - late.has(b) || (a < b ? -1 : a > b ? 1 : 0)).map(k => ({ pinyin: k, hanviet: rd.get(k) }));
  if (!r.strokes || r.strokes < 1 || r.strokes > 64) fail(`chữ ${ch}: số nét ${r.strokes}`);
  if (!r.radical || r.radical < 1 || r.radical > 214) fail(`chữ ${ch}: bộ ${r.radical}`);
  const o = { char: ch, strokes: r.strokes, radical: r.radical, radical_vi: radicals[r.radical - 1], readings };
  if (r.trad.length) o.trad = r.trad;
  if (r.read) o.hsk_read = r.read; if (r.write) o.hsk_write = r.write;
  o.status = hvUncertain.has(ch) ? 'draft' : 'reviewed';
  // Chữ nhập từ nguồn, hoặc chữ cũ có thêm cách đọc ngoài hanviet.txt: ghi src, để draft tới khi rà.
  const extra = charHvSrc.get(ch);
  if (r.imported || (extra && readings.some(x => extra.has(x.pinyin)))) {
    const src = {};
    if (r.imported) Object.assign(src, { strokes: 'unihan', radical: 'unihan', radical_vi: 'auto', readings: 'hsk30-haruki' });
    readings.forEach((x, i) => { if (extra && extra.has(x.pinyin)) src[`readings.${i}.hanviet`] = extra.get(x.pinyin); });
    if (r.imported && o.trad) src.trad = 'hsk30-ivankra';
    if (r.imported && o.hsk_read) src.hsk_read = 'hsk30-haruki';
    if (r.imported && o.hsk_write) src.hsk_write = 'hsk30-haruki';
    o.status = 'draft';
    o.src = Object.fromEntries(Object.entries(src).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  }
  return o;
}
const byCode = (a, b) => a[0].codePointAt(0) - b[0].codePointAt(0);
const zhChars = [...charRows].sort(byCode).map(([ch, r]) => charRecord(ch, r)).filter(Boolean);
outputs['content/zh/hanzi/chars.json'] = JSON.stringify({
  source: 'Số nét, bộ thủ: Unihan (Unicode License v3, (c) 1991-2026 Unicode, Inc.). Cấp chữ: harukicoder/hsk30 (MIT). Phồn thể: ivankra/hsk30 (MIT). Hán Việt, tên bộ thủ: tự soạn cho dự án. Chỉ dùng nội bộ.',
  zh_chars: zhChars,
}, null, 2) + '\n';
// Chữ mới của mỗi cấp nhập nằm ở file riêng: dữ liệu KANJIDIC2 (CC BY-SA) không trộn vào bảng HSK1–3.
for (const lv of importLevels) {
  const inLv = new Set(importedWords.get(lv).flatMap(w => [...w.rec.term]));
  const list = [...importedChars].filter(([ch]) => inLv.has(ch) && !charRows.has(ch)).sort(byCode).map(([ch, c]) => { charRows.set(ch, c); return charRecord(ch, { ...c, imported: true }); }).filter(Boolean);
  zhChars.push(...list);
  outputs[`content/zh/hanzi/chars_hsk${lv}.json`] = JSON.stringify({
    source: `Chữ mới của HSK ${lv}. Số nét, bộ thủ: Unihan (Unicode License v3). Cấp chữ: harukicoder/hsk30 (MIT). Phồn thể: ivankra/hsk30 (MIT). Cách đọc: pinyin của từ HSK ${lv}. Hán Việt: KANJIDIC2 (CC BY-SA 4.0, EDRDG; đọc qua chữ phồn/Nhật), chỗ nguồn không có do AI điền. Nguồn từng trường ghi trong src. Tệp phát hành theo CC BY-SA 4.0.`,
    zh_chars: list,
  }, null, 2) + '\n';
}

// --- t2s ---
outputs['src/zh/t2s.tsv'] = '# Bảng phồn -> giản (một chữ mỗi dòng: phồn<TAB>giản), 3000 chữ HSK.\n# Nguồn: ivankra/hsk30 hsk30-chars.csv (MIT, (c) Ivan Krasilnikov, Shawky, Pleco Inc.). Dòng bắt đầu bằng # là chú thích.\n' + t2s.map(r => r.join('\t')).join('\n') + '\n';

// --- cảnh báo dùng cho báo cáo ---
const stats = { words: words.length, chars: zhChars.length, reviewed: words.filter(w => w.rec.zh.status === 'reviewed').length, reviewedHsk12: words.filter(w => w.hsk <= 2 && w.rec.zh.status === 'reviewed').length, charsDraft: zhChars.filter(c => c.status === 'draft').length };
if (errors.length) { console.error(errors.slice(0, 80).join('\n')); console.error(`${errors.length} lỗi`); process.exit(1); }
let stale = 0;
for (const [rel, content] of Object.entries(outputs)) {
  const f = path.join(root, rel);
  if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`${rel} đã cũ`); stale++; } }
  else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
}
if (stale) process.exit(1);
console.log(JSON.stringify(stats));
