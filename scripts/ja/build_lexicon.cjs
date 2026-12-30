#!/usr/bin/env node
// Sinh content/ja/vocab/n{5,4}.json, content/ja/kanji/{kanji,courses}.json
// từ scripts/ja/data/*.tsv (trích từ nguồn mở) và scripts/ja/authoring/* (tự soạn).
// Cấp N3 trở lên: scripts/ja/data/import/n<cấp>{,_kanji}.tsv (import_level.cjs) + authoring/fill_n<cấp>_NNN.txt
// (AI/người lấp chỗ nguồn thiếu, mỗi dòng id|field|value|src) -> content/ja/vocab/n<cấp>.json,
// content/ja/kanji/{kanji,courses}_n<cấp>.json, có src từng trường.
//   --check  sinh lại và so byte với file trong repo
const { fs, path, root, dataDir, authDir, readTsv, isHan, allKana, allHira, allKata, toHira, splitFields, parseFuri, loadHanviet, loadRadicals, loadUnihan, readLines } = require('./lib.cjs');
const check = process.argv.includes('--check');
const errors = [], warns = [];
const fail = m => errors.push(m), warn = m => warns.push(m);

const POS = new Set(['n', 'pron', 'v1', 'v5', 'vs', 'vk', 'v-irr', 'adj-i', 'adj-na', 'adv', 'conj', 'interj', 'prt', 'aux', 'ctr', 'num', 'pref', 'suf', 'exp', 'adj-pn']);
const VERB = new Set(['v1', 'v5', 'vs', 'vk', 'v-irr']);
const uni = loadUnihan();
const radicals = loadRadicals();
if (radicals.length !== 214) fail(`radicals.txt phải đủ 214 tên, có ${radicals.length}`);
const hvTables = loadHanviet();

// --- dữ liệu trích (Waller) + sửa dòng lỗi ---
const wallerRows = readTsv(path.join(dataDir, 'waller_vocab.tsv')).map(r => ({ lv: +r[0], term: r[1], kana: r[2] }));
const wallerKanji = readTsv(path.join(dataDir, 'waller_kanji.tsv')).map(r => ({ lv: +r[0], ch: r[1] }));
const adds = []; const fixes = new Map(); const usedFix = new Set();
for (const l of readLines(path.join(authDir, 'fixes.txt'))) {
  const p = l.split('|');
  if (p[0] === 'drop' && p.length >= 3) fixes.set(p[1] + '|' + p[2], { drop: true });
  else if (p[0] === 'fix' && p.length >= 6) fixes.set(p[1] + '|' + p[2], { term: p[3], kana: p[4] });
  else if (p[0] === 'add' && p.length >= 5) adds.push({ lv: +p[1], term: p[2], kana: p[3] });
  else fail(`fixes.txt: dòng sai: ${l}`);
}
const canon = []; const seenKey = new Set();
for (const r of wallerRows) {
  const k = r.term + '|' + r.kana; const f = fixes.get(k);
  if (f) usedFix.add(k);
  if (f && f.drop) continue;
  const row = f ? { lv: r.lv, term: f.term, kana: f.kana } : r;
  const key = row.term + '|' + row.kana;
  if (seenKey.has(key)) continue; seenKey.add(key); canon.push(row);
}
for (const r of adds) { const key = r.term + '|' + r.kana; if (!seenKey.has(key)) { seenKey.add(key); canon.push(r); } }
for (const k of fixes.keys()) if (!usedFix.has(k)) fail(`fixes.txt: dòng không khớp bản chép Waller: ${k}`);

// --- tự soạn: Hán Việt chữ ---
const kanjiAuth = new Map();
for (const l of readLines(path.join(authDir, 'kanji.txt'))) {
  const p = l.split('|');
  if (p.length < 6) { fail(`kanji.txt: thiếu trường: ${l.slice(0, 20)}`); continue; }
  const extra = {}; if (p[6]) for (const kv of p[6].split(';')) { const i = kv.indexOf('='); if (i > 0) extra[kv.slice(0, i)] = kv.slice(i + 1); }
  if (kanjiAuth.has(p[0])) fail(`kanji.txt: trùng ${p[0]}`);
  kanjiAuth.set(p[0], { ch: p[0], on: p[1].split(' ').filter(Boolean), kun: p[2].split(' ').filter(Boolean), hv: p[3], meaning: p[4], status: p[5], extra });
}
function hvOf(ch) {
  const k = kanjiAuth.get(ch); if (k) return k.hv;
  return hvTables.ja.get(ch) ?? hvTables.zh.get(ch) ?? null;
}

// --- tự soạn: từ vựng ---
const jukuji = new Map();
for (const l of readLines(path.join(authDir, 'jukujikun.txt'))) { const p = l.split('|'); jukuji.set(p[0], p[1]); }
const topics = new Map();
for (const l of readLines(path.join(authDir, 'topics.txt'))) { const p = l.split('|'); topics.set(p[0], { code: p[0], title: p[1], emoji: p[2], subtitle: p[3], order: topics.size }); }
const authored = new Map();
for (const f of fs.readdirSync(authDir).filter(f => /^vocab_n\d_\d+\.txt$/.test(f)).sort()) {
  for (const l of readLines(path.join(authDir, f))) {
    const p = splitFields(l);
    if (p.length < 9) { fail(`${f}: thiếu trường: ${l.slice(0, 30)}`); continue; }
    const extra = {};
    if (p[9]) for (const kv of p[9].split(';')) { const i = kv.indexOf('='); if (i > 0) extra[kv.slice(0, i).trim()] = kv.slice(i + 1); }
    const key = p[1] + '|' + p[2];
    if (authored.has(key)) fail(`${f}: trùng ${key}`);
    authored.set(key, { lv: +p[0], term: p[1], kana: p[2], topic: p[3], pos: p[4].split(','), meaning: p[5], furi: p[6], vi: p[7], status: p[8], extra, file: f });
  }
}
const canonKeys = new Set(canon.map(r => r.term + '|' + r.kana));
for (const k of authored.keys()) if (!canonKeys.has(k)) fail(`soạn thừa (không có trong danh sách Waller sau khi sửa): ${k}`);

// Phần gốc để tìm từ trong ví dụ: thân động từ / tính từ い.
function stems(term, kana, pos) {
  if (pos.includes('vk')) return { t: term.slice(0, -1), k: null };
  if (pos.some(p => p === 'v1' || p === 'v5' || p === 'v-irr')) return { t: term.slice(0, -1), k: kana.slice(0, -1) };
  if (pos.includes('adj-i') && term.length > 1) return { t: term.slice(0, -1), k: kana.slice(0, -1) };
  return { t: term, k: kana };
}
const unvoice = s => [...s].map(c => { const d = c.normalize('NFD'); return d.length > 1 && /[\u3099\u309A]/.test(d[1]) ? d[0] : c; }).join('');
function readOk(r, cands) {
  const rr = [r]; if (r.endsWith('っ') && r.length > 1) rr.push(r.slice(0, -1));
  return cands.some(c => rr.some(x => unvoice(c).startsWith(unvoice(x))));
}

const words = []; const seenId = new Set(); const baseCount = new Map(); const byTerm = new Map();
const kanjiInVocab = new Map(), kanjiVocabLv = new Map();
for (const row of canon) {
  const a = authored.get(row.term + '|' + row.kana);
  const tag = `${row.term}/${row.kana}`;
  if (!a) { fail(`thiếu soạn ${tag}`); continue; }
  if (a.lv !== row.lv) fail(`${tag}: cấp ${a.lv} khác Waller ${row.lv}`);
  if (!topics.has(a.topic)) fail(`${tag}: chủ đề lạ ${a.topic}`);
  for (const p of a.pos) if (!POS.has(p)) fail(`${tag}: từ loại lạ ${p}`);
  if (a.pos.includes('v5') + a.pos.includes('v1') + a.pos.includes('vk') > 1) fail(`${tag}: nhiều nhóm động từ`);
  if (a.pos.some(p => /^v/.test(p) && !VERB.has(p))) fail(`${tag}: nhóm động từ lạ`);
  if (a.pos.some(p => p === 'adj-i') && !a.kana.endsWith('い')) fail(`${tag}: adj-i không kết thúc bằng い`);
  if (a.pos.some(p => VERB.has(p) && p !== 'vs') && !/[うくぐすつぬぶむる]$/.test(a.kana)) fail(`${tag}: động từ không kết thúc bằng âm u`);
  if (!['r', 'd'].includes(a.status)) fail(`${tag}: status phải r/d`);
  if (!a.meaning.trim()) fail(`${tag}: thiếu nghĩa`);
  if (!allKana(a.kana)) fail(`${tag}: kana có ký tự lạ`);
  const kanjiChars = [...a.term].filter(isHan);
  // Hán Việt từng chữ
  let hv = null;
  if (kanjiChars.length) {
    const out = []; let prev = null;
    for (const c of a.term) {
      if (!isHan(c)) continue;
      if (c === '々') { out.push(prev); continue; }
      const h = hvOf(c); if (!h) fail(`${tag}: thiếu Hán Việt ${c}`);
      out.push(h); prev = h;
      kanjiInVocab.set(c, (kanjiInVocab.get(c) || 0) + 1);
      kanjiVocabLv.set(c, Math.max(kanjiVocabLv.get(c) || 0, row.lv));
    }
    hv = a.extra.hv || out.join(' ');
  }
  // ví dụ
  const f = parseFuri(a.furi);
  for (const e of f.errors) fail(`${tag}: furigana ví dụ: ${e}`);
  if (!f.errors.length) {
    const st = stems(a.term, a.kana, a.pos);
    if (a.pos.includes('vk')) { if (!f.plain.includes('来')) fail(`${tag}: ví dụ không chứa 来`); }
    else if (!f.reading.includes(toHira(st.k))) fail(`${tag}: ví dụ không chứa cách đọc ${st.k}: ${f.plain} (${f.reading})`);
    else if (isHan(st.t[0] ?? '') && !f.plain.includes(st.t) && !a.extra.alt && !a.extra.usually_kana) warn(`${tag}: ví dụ viết kana thay cho ${a.term}`);
    if (!/[。？！」]$/.test(f.plain)) fail(`${tag}: ví dụ thiếu dấu kết câu`);
    for (const g of f.groups) {
      const n = [...g.base].length;
      if (g.reads.length === 1 && n > 1 && [...g.reads[0]].length < n) fail(`${tag}: {${g.base}|${g.reads[0]}} đọc quá ngắn`);
      if (jukuji.get(g.base) === g.reads.join('')) continue;
      if (g.reads.length === n) [...g.base].forEach((c, i) => { const u = uni.get(c); if (u && !readOk(toHira(g.reads[i]), u.kj) && jukuji.get(c) !== g.reads[i]) warn(`${tag}: đọc lạ {${c}|${g.reads[i]}} (Unihan: ${u.kj.join(' ')})`); });
    }
  }
  if (!a.vi.trim()) fail(`${tag}: thiếu dịch ví dụ`);
  const key = a.term + ':' + a.kana;
  const n = (baseCount.get(key) || 0) + 1; baseCount.set(key, n);
  const id = `ja:${key}` + (n > 1 ? `#${n}` : '');
  if (seenId.has(id)) fail(`trùng id ${id}`); seenId.add(id);
  const ja = { kana: a.kana };
  if (hv) ja.hanviet = hv;
  ja.jlpt = a.lv; ja.pos = a.pos;
  if (a.extra.alt) ja.alt = a.extra.alt.split(',');
  if (a.extra.usually_kana) ja.usually_kana = true;
  if (a.extra.trans) { if (!['t', 'i'].includes(a.extra.trans)) fail(`${tag}: trans phải t/i`); ja.trans = a.extra.trans === 't' ? 'transitive' : 'intransitive'; }
  ja.examples = [{ ja: f.plain, furigana: a.furi, vi: a.vi }];
  if (a.extra.trap) { ja.hv_trap = hv; ja.note_vi = a.extra.trap; }
  if (a.extra.origin) ja.origin = a.extra.origin;
  ja.status = a.status === 'r' ? 'reviewed' : 'draft';
  const w = { lv: a.lv, topic: a.topic, term: a.term, rec: { id, term: a.term, meaning_vi: a.meaning, image_url: null, ja }, pairTerm: a.extra.pair };
  words.push(w);
  (byTerm.get(a.term) || byTerm.set(a.term, []).get(a.term)).push(w);
}
for (const w of words) {
  if (!w.pairTerm) continue;
  const c = byTerm.get(w.pairTerm);
  if (!c) { fail(`${w.term}: pair ${w.pairTerm} không tồn tại`); continue; }
  const o = c[0].rec;
  const tmp = w.rec.ja; const { pair: _p, ...rest } = tmp; // đặt pair sau trans cho thứ tự ổn định
  const ja = {}; for (const [k, v] of Object.entries(rest)) { ja[k] = v; if (k === 'trans' || (k === 'usually_kana' && !('trans' in rest)) || (k === 'alt' && !('trans' in rest) && !('usually_kana' in rest)) || (k === 'pos' && !('trans' in rest) && !('usually_kana' in rest) && !('alt' in rest))) ja.pair = o.id; }
  w.rec.ja = ja;
}

// --- phân bài từ vựng: theo chủ đề; bài <10 từ chuyển sang "misc"; >20 chia đều ---
function buildLessons(lv) {
  const inLv = words.filter(w => w.lv === lv);
  const by = new Map();
  for (const w of inLv) (by.get(w.topic) || by.set(w.topic, []).get(w.topic)).push(w);
  const small = [];
  for (const [t, ws] of [...by]) if (ws.length < 10 && t !== 'misc') { small.push(...ws); by.delete(t); }
  if (small.length) { const m = by.get('misc') || []; m.push(...small); by.set('misc', m); }
  const out = [];
  for (const t of [...by.keys()].sort((a, b) => topics.get(a).order - topics.get(b).order)) {
    const ws = by.get(t), tp = topics.get(t);
    if (ws.length < 10) { fail(`N${lv}: chủ đề ${t} chỉ có ${ws.length} từ`); continue; }
    const parts = Math.ceil(ws.length / 20), size = Math.ceil(ws.length / parts);
    for (let i = 0; i < parts; i++) out.push({ title: parts > 1 ? `${tp.title} ${i + 1}` : tp.title, emoji: tp.emoji, subtitle: tp.subtitle, words: ws.slice(i * size, (i + 1) * size) });
  }
  return out;
}
const SRC_VOCAB = { source: 'Danh sách từ và cấp N5-N4: Jonathan Waller, tanos.co.uk/jlpt (CC BY), qua bản chép Bluskyo/JLPT_Vocabulary commit 4358f93 (mã MIT). Nghĩa Việt, Hán Việt, từ loại, ví dụ, cách chia bài: tự soạn cho dự án. Không dùng JMdict, KANJIDIC2, KanjiVG hay dữ liệu CC BY-SA. Chỉ dùng nội bộ.' };
const outputs = {};
const stats = { words: words.length, reviewed: words.filter(w => w.rec.ja.status === 'reviewed').length, byLevel: {} };
const lvOrder = { 5: 10, 4: 20 };
for (const lv of [5, 4]) {
  const cid = `jlpt-n${lv}`; const lessons = buildLessons(lv);
  const course_lessons = [], course_words = [];
  lessons.forEach((l, i) => {
    const lid = `${cid}-l${String(i + 1).padStart(2, '0')}`;
    course_lessons.push({ id: lid, course_id: cid, title: l.title, subtitle: l.subtitle, emoji: l.emoji, image_url: null, order: i + 1 });
    for (const w of l.words) course_words.push({ id: w.rec.id, lesson_id: lid, term: w.rec.term, meaning_vi: w.rec.meaning_vi, image_url: null, ja: w.rec.ja });
  });
  stats.byLevel[lv] = { words: course_words.length, lessons: lessons.length, reviewed: course_words.filter(w => w.ja.status === 'reviewed').length };
  outputs[`content/ja/vocab/n${lv}.json`] = JSON.stringify({
    ...SRC_VOCAB,
    courses: [{ id: cid, slug: cid, title: `JLPT N${lv}`, goal: `Từ vựng JLPT N${lv}`, description: `${course_words.length} từ JLPT N${lv} có cách đọc hiragana, Hán Việt, nghĩa Việt và câu ví dụ có furigana.`, order: lvOrder[lv], lang: 'ja' }],
    course_lessons, course_words,
  }, null, 2) + '\n';
}

// --- kanji ---
const jaKanji = [];
const wk = new Set(wallerKanji.map(k => k.ch));
// Chữ ngoài danh sách Waller chỉ được soạn khi có trong từ N5-N4; cấp N = cấp thấp nhất của từ dùng chữ.
const extraKanji = [];
for (const k of kanjiAuth.keys()) if (!wk.has(k)) {
  if (kanjiVocabLv.has(k)) extraKanji.push({ lv: kanjiVocabLv.get(k), ch: k });
  else fail(`kanji.txt: ${k} không có trong danh sách Waller và không dùng trong từ N5-N4`);
}
let strokeDiff = 0;
for (const { lv, ch } of [...wallerKanji, ...extraKanji]) {
  const a = kanjiAuth.get(ch); const u = uni.get(ch);
  if (!a) { fail(`thiếu soạn kanji ${ch}`); continue; }
  if (!u) { fail(`kanji ${ch}: thiếu dòng Unihan`); continue; }
  const adobeTotal = u.adobe ? +u.adobe.split('.')[1] : null;
  let strokes = adobeTotal || u.strokes;
  if (adobeTotal && u.strokes && adobeTotal !== u.strokes) strokeDiff++;
  const radical = parseInt(u.rs, 10);
  if (!strokes || strokes < 1 || strokes > 30) fail(`kanji ${ch}: số nét ${strokes}`);
  if (!radical || radical < 1 || radical > 214) fail(`kanji ${ch}: bộ ${radical}`);
  if (!a.on.every(allKata)) fail(`kanji ${ch}: on phải là katakana`);
  if (!a.kun.every(s => allHira(s.replace('.', '')) && (s.match(/\./g) || []).length <= 1)) fail(`kanji ${ch}: kun phải là hiragana, tối đa một dấu chấm`);
  for (const r of a.on) if (!u.kj.includes(toHira(r))) warn(`kanji ${ch}: on ${r} không có trong Unihan (${u.kj.join(' ')})`);
  for (const r of a.kun) if (!u.kj.includes(r.replace('.', ''))) warn(`kanji ${ch}: kun ${r} không có trong Unihan (${u.kj.join(' ')})`);
  if (!a.hv || !a.meaning) fail(`kanji ${ch}: thiếu Hán Việt/nghĩa`);
  if (hvTables.zh.has(ch) && hvTables.zh.get(ch) !== a.hv) warn(`kanji ${ch}: Hán Việt ${a.hv} khác bảng zh ${hvTables.zh.get(ch)}`);
  if (hvTables.ja.has(ch) && hvTables.ja.get(ch) !== a.hv) warn(`kanji ${ch}: Hán Việt ${a.hv} khác hanviet_ja.txt ${hvTables.ja.get(ch)}`);
  if (!['r', 'd'].includes(a.status)) fail(`kanji ${ch}: status phải r/d`);
  const o = { char: ch, jlpt: lv };
  if (u.joyo) o.joyo = true;
  o.strokes = strokes; o.radical = radical; o.radical_vi = radicals[radical - 1];
  o.on = a.on; o.kun = a.kun; o.hanviet = a.hv;
  if (a.extra.on_hv) { o.on_hv = {}; for (const kv of a.extra.on_hv.split(',')) { const [k, v] = kv.split(':'); if (!a.on.includes(k)) fail(`kanji ${ch}: on_hv ${k} không thuộc on`); o.on_hv[k] = v; } }
  o.meaning_vi = a.meaning; o.status = a.status === 'r' ? 'reviewed' : 'draft';
  jaKanji.push(o);
}
const missingK = [...kanjiInVocab.keys()].filter(c => !kanjiAuth.has(c));
if (missingK.length) warn(`${missingK.length} kanji dùng trong từ N5-N4 nhưng chưa có trong bảng kanji: ${missingK.join('')}`);
outputs['content/ja/kanji/kanji.json'] = JSON.stringify({
  source: 'Cấp N: Jonathan Waller, tanos.co.uk/jlpt (CC BY), qua Bluskyo/JLPT_Vocabulary commit 4358f93. Số nét, bộ thủ, Jōyō, đối chiếu cách đọc: Unihan (Unicode License v3, (c) 1991-2026 Unicode, Inc.). Âm on/kun đã lọc và rà tay, Hán Việt, tên bộ thủ, nghĩa Việt: tự soạn cho dự án. Chữ status draft là chữ ngoài danh sách kanji cấp N của Waller nhưng có trong từ vựng N5-N4: cấp N của chúng là cấp thấp nhất của từ dùng chữ, không thuộc khóa kanji cấp N. Không dùng KANJIDIC2/KanjiVG. Chỉ dùng nội bộ.',
  ja_kanji: jaKanji,
}, null, 2) + '\n';

// khóa kanji N5/N4: mỗi bài ~10 chữ
const kCourses = [], kLessons = [], kWords = [];
for (const lv of [5, 4]) {
  const list = jaKanji.filter(k => k.jlpt === lv && wk.has(k.char)); const cid = `jlpt-kanji-n${lv}`;
  kCourses.push({ id: cid, slug: cid, title: `Kanji JLPT N${lv}`, goal: `Kanji JLPT N${lv}`, description: `${list.length} chữ kanji JLPT N${lv} với âm on/kun, Hán Việt và nghĩa Việt.`, order: lv === 5 ? 30 : 40, lang: 'ja' });
  const parts = Math.ceil(list.length / 10), size = Math.ceil(list.length / parts);
  for (let i = 0; i < parts; i++) {
    const chunk = list.slice(i * size, (i + 1) * size); const lid = `${cid}-l${String(i + 1).padStart(2, '0')}`;
    kLessons.push({ id: lid, course_id: cid, title: `Kanji N${lv} - bài ${i + 1}`, subtitle: chunk.map(k => k.char).join(' '), emoji: '🈶', image_url: null, order: i + 1 });
    for (const k of chunk) kWords.push({ id: `jak:${k.char}`, lesson_id: lid, term: k.char, meaning_vi: `${k.hanviet} — ${k.meaning_vi}`, image_url: null, ja: { kind: 'kanji', jlpt: lv } });
  }
  stats[`kanjiN${lv}`] = list.length;
}
outputs['content/ja/kanji/courses.json'] = JSON.stringify({
  source: 'Khóa kanji sinh tự động từ content/ja/kanji/kanji.json (xem nguồn trong file đó).',
  courses: kCourses, course_lessons: kLessons, course_words: kWords,
}, null, 2) + '\n';
stats.kanji = jaKanji.length; stats.kanjiExtra = extraKanji.length; stats.kanjiReviewed = jaKanji.filter(k => k.status === 'reviewed').length;
stats.warnings = warns.length; stats.strokeDiffAdobe = strokeDiff;

// --- cấp nhập từ nguồn (N3 trở lên) ---
const importDir = path.join(dataDir, 'import');
const importLevels = fs.existsSync(importDir) ? fs.readdirSync(importDir).map(n => /^n(\d)\.tsv$/.exec(n)).filter(Boolean).map(m => +m[1]).sort().reverse() : [];
const isAi = src => src === 'ai' || src === 'ai-norm' || src.endsWith('~ai');
// File vá: id|field|value|src (furigana không chứa '|' ở các trường vá). id từ là id JSON; kanji là kanji:<chữ>.
const fills = new Map();
for (const fn of fs.readdirSync(authDir).filter(n => /^fill_n\d_\d{3}\.txt$/.test(n)).sort()) {
  for (const l of readLines(path.join(authDir, fn))) {
    const p = l.split('|');
    if (p.length !== 4 || !p[0] || !p[1] || !p[2].trim() || !p[3]) { fail(`${fn}: dòng phải là id|field|value|src: ${l.slice(0, 40)}`); continue; }
    const k = p[0] + '|' + p[1];
    if (fills.has(k)) fail(`${fn}: trùng ${k}`);
    fills.set(k, { value: p[2].trim(), src: p[3], file: fn, used: false });
  }
}
function patched(id, field, value, src) {
  const f = fills.get(id + '|' + field);
  if (!f) return [value, src];
  f.used = true;
  if (value && src && isAi(f.src) && !isAi(src)) { fail(`${f.file}: ${id} ${field}: dòng AI đè giá trị có nguồn ${src}`); return [value, src]; }
  return [f.value, f.src];
}
const SRC_IMPORT = 'Danh sách từ và cấp: Jonathan Waller, tanos.co.uk/jlpt (CC BY). Từ loại, tự/tha động từ, thường viết kana, thứ tự tần suất: JMdict (CC BY-SA 4.0, EDRDG). Hán Việt: ghép từ âm từng chữ (bảng kanji của dự án, KANJIDIC2 CC BY-SA 4.0). Nghĩa Việt: Wiktionary tiếng Việt qua kaikki.org (CC BY-SA 4.0) khi khớp cả chữ lẫn cách đọc, còn lại AI dịch từ nghĩa Anh JMdict (draft). Câu ví dụ, furigana và bản dịch: Tatoeba (CC BY 2.0 FR), bản dịch thiếu do AI dịch (draft). Nguồn từng trường ghi trong src. Tệp phát hành theo CC BY-SA 4.0.';
const kanjiOrder = { 3: 45, 2: 55, 1: 65 }, vocabOrder = { 3: 25, 2: 27, 1: 29 };
const tableKanji = new Map(jaKanji.map(k => [k.char, k]));
for (const lv of importLevels) {
  const kRows = new Map(readTsv(path.join(importDir, `n${lv}_kanji.tsv`)).map(r => [r[0], { listed: r[1] === '1', strokes: +r[2], radical: +r[3], grade: r[4] ? +r[4] : null, on: r[6].split(' ').filter(Boolean), kun: r[7].split(' ').filter(Boolean), hv: r[8] ? r[8].split(',') : [] }]));
  const kHv = ch => { const h = hvOf(ch); if (h) return [h, null]; const r = kRows.get(ch); return patched(`kanji:${ch}`, 'hanviet', r && r.hv[0] || null, r && r.hv[0] ? 'kanjidic2' : null); };
  const list = [];
  for (const r of readTsv(path.join(importDir, `n${lv}.tsv`))) {
    const [term, kana, seq, pos, trans, uk, rank, , meaning, meaningSrc, exId, exJa, exFuri, exVi, exViSrc, , exEn] = r;
    const key = term + ':' + kana;
    const n = (baseCount.get(key) || 0) + 1; baseCount.set(key, n);
    const id = `ja:${key}` + (n > 1 ? `#${n}` : '');
    if (seenId.has(id)) fail(`trùng id ${id}`); seenId.add(id);
    const src = { term: 'jlpt-tanos' };
    const [mv, ms] = patched(id, 'meaning_vi', meaning, meaningSrc);
    if (!mv) fail(`${id}: thiếu nghĩa (thêm dòng ${id}|meaning_vi|...|src vào fill_n${lv}_NNN.txt)`); else src.meaning_vi = ms;
    let hv = null, prev = null; const hvs = [];
    for (const c of term) {
      if (!isHan(c)) continue;
      if (c === '々') { hvs.push(prev); continue; }
      const [h] = kHv(c); hvs.push(h); prev = h;
    }
    if (hvs.length && hvs.every(Boolean)) hv = hvs.join(' ');
    const ja = { kana };
    src['ja.kana'] = 'jlpt-tanos';
    if (hv) { ja.hanviet = hv; src['ja.hanviet'] = 'auto'; }
    ja.jlpt = lv; src['ja.jlpt'] = 'jlpt-tanos';
    ja.pos = pos.split(',').filter(Boolean); src['ja.pos'] = `jmdict-e:${seq}`;
    for (const p of ja.pos) if (!POS.has(p)) fail(`${id}: từ loại lạ ${p}`);
    if (uk) { ja.usually_kana = true; src['ja.usually_kana'] = `jmdict-e:${seq}`; }
    if (trans) { ja.trans = trans === 't' ? 'transitive' : 'intransitive'; src['ja.trans'] = `jmdict-e:${seq}`; }
    // Câu ví dụ chỉ hiện khi có bản Việt (Tatoeba hoặc dòng vá); bản Anh chỉ là đầu vào để dịch.
    const [vi, viSrc] = patched(id, 'ja.examples.0.vi', exVi, exViSrc);
    if (exId && vi) {
      const fr = parseFuri(exFuri);
      if (fr.errors.length || fr.plain !== exJa) fail(`${id}: furigana ví dụ sai: ${exFuri}`);
      ja.examples = [{ ja: exJa, furigana: exFuri, vi, src: `tatoeba-jpn:${exId}`, vi_src: viSrc }];
    } else if (vi) fail(`${id}: có bản dịch nhưng không có câu ví dụ`);
    if (viSrc && viSrc.startsWith('tatoeba-eng:') && !exEn) fail(`${id}: vi_src ${viSrc} nhưng câu không có bản Anh`);
    ja.status = 'draft';
    list.push({ rank: +rank, order: list.length, rec: { id, term, meaning_vi: mv || '', image_url: null, ja, src: Object.fromEntries(Object.entries(src).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) } });
  }
  // Học theo tần suất JMdict (§4.4), mỗi bài 20 từ.
  const cid = `jlpt-n${lv}`, sorted = [...list].sort((a, b) => a.rank - b.rank || a.order - b.order);
  const course_lessons = [], course_words = [];
  for (let i = 0; i * 20 < sorted.length; i++) {
    const part = sorted.slice(i * 20, (i + 1) * 20), lid = `${cid}-l${String(i + 1).padStart(2, '0')}`;
    course_lessons.push({ id: lid, course_id: cid, title: `N${lv} · Bài ${i + 1}`, subtitle: part.slice(0, 5).map(w => w.rec.term).join(' · '), emoji: '📙', image_url: null, order: i + 1 });
    for (const w of part) course_words.push({ id: w.rec.id, lesson_id: lid, term: w.rec.term, meaning_vi: w.rec.meaning_vi, image_url: null, ja: w.rec.ja, src: w.rec.src });
  }
  stats.byLevel[lv] = { words: course_words.length, lessons: course_lessons.length, examples: course_words.filter(w => w.ja.examples).length };
  outputs[`content/ja/vocab/n${lv}.json`] = JSON.stringify({
    source: SRC_IMPORT,
    courses: [{ id: cid, slug: cid, title: `JLPT N${lv}`, goal: `Từ vựng JLPT N${lv}`, description: `${course_words.length} từ JLPT N${lv} chưa có ở N5–N4, xếp theo tần suất. Nghĩa Việt và bản dịch ví dụ phần lớn do AI dịch, đang chờ rà.`, order: vocabOrder[lv], lang: 'ja' }],
    course_lessons, course_words,
  }, null, 2) + '\n';
  // Kanji danh sách cấp này chưa có trong bảng: thêm bản ghi KANJIDIC2; khóa kanji gồm mọi chữ trong danh sách.
  const newKanji = [];
  for (const [ch, k] of kRows) {
    if (!k.listed || tableKanji.has(ch)) continue;
    const [h, hs] = kHv(ch);
    const [m, ms] = patched(`kanji:${ch}`, 'meaning_vi', null, null);
    if (!h || !m) { fail(`kanji ${ch}: thiếu Hán Việt/nghĩa (dòng kanji:${ch}|meaning_vi|...|src)`); continue; }
    if (!(k.strokes >= 1 && k.strokes <= 30) || !(k.radical >= 1 && k.radical <= 214)) fail(`kanji ${ch}: số nét/bộ`);
    if (!k.on.every(allKata)) fail(`kanji ${ch}: on phải là katakana`);
    const o = { char: ch, jlpt: lv };
    if (k.grade && k.grade <= 8) o.joyo = true;
    o.strokes = k.strokes; o.radical = k.radical; o.radical_vi = radicals[k.radical - 1];
    o.on = k.on; o.kun = k.kun.filter(r => !/\p{Script=Katakana}{2}/u.test(r)); /* KANJIDIC2 ghi cả đơn vị đo kiểu デシメートル */ o.hanviet = h; o.meaning_vi = m; o.status = 'draft';
    const src = { hanviet: hs || 'manual', jlpt: 'jlpt-tanos', kun: 'kanjidic2', meaning_vi: ms, on: 'kanjidic2', radical: 'kanjidic2', radical_vi: 'auto', strokes: 'kanjidic2' };
    if (o.joyo) src.joyo = 'kanjidic2';
    if (!o.kun.length) delete src.kun;
    if (!o.on.length) delete src.on;
    o.src = Object.fromEntries(Object.entries(src).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    newKanji.push(o); tableKanji.set(ch, o);
  }
  outputs[`content/ja/kanji/kanji_n${lv}.json`] = JSON.stringify({
    source: `Kanji JLPT N${lv} chưa có trong kanji.json. Danh sách và cấp: Jonathan Waller, tanos.co.uk/jlpt (CC BY). Số nét, bộ thủ, Jōyō, âm on/kun, Hán Việt: KANJIDIC2 (CC BY-SA 4.0, EDRDG). Nghĩa Việt: AI dịch từ nghĩa Anh KANJIDIC2 (draft). Nguồn từng trường ghi trong src. Tệp phát hành theo CC BY-SA 4.0.`,
    ja_kanji: newKanji,
  }, null, 2) + '\n';
  const cardList = [...kRows].filter(([, k]) => k.listed).map(([ch]) => tableKanji.get(ch)).filter(Boolean)
    .sort((a, b) => (kRows.get(a.char).grade || 99) - (kRows.get(b.char).grade || 99) || a.strokes - b.strokes || a.char.codePointAt(0) - b.char.codePointAt(0));
  const kcid = `jlpt-kanji-n${lv}`, kL = [], kW = [];
  const parts = Math.ceil(cardList.length / 10), size = Math.ceil(cardList.length / parts);
  for (let i = 0; i < parts; i++) {
    const chunk = cardList.slice(i * size, (i + 1) * size), lid = `${kcid}-l${String(i + 1).padStart(2, '0')}`;
    kL.push({ id: lid, course_id: kcid, title: `Kanji N${lv} - bài ${i + 1}`, subtitle: chunk.map(k => k.char).join(' '), emoji: '🈶', image_url: null, order: i + 1 });
    for (const k of chunk) kW.push({ id: `jak:${k.char}`, lesson_id: lid, term: k.char, meaning_vi: `${k.hanviet} — ${k.meaning_vi}`, image_url: null, ja: { kind: 'kanji', jlpt: lv } });
  }
  stats[`kanjiN${lv}`] = cardList.length; stats[`kanjiNewN${lv}`] = newKanji.length;
  outputs[`content/ja/kanji/courses_n${lv}.json`] = JSON.stringify({
    source: `Khóa kanji N${lv} sinh tự động từ content/ja/kanji/kanji.json và kanji_n${lv}.json (xem nguồn trong hai file đó).`,
    courses: [{ id: kcid, slug: kcid, title: `Kanji JLPT N${lv}`, goal: `Kanji JLPT N${lv}`, description: `${cardList.length} chữ kanji JLPT N${lv} với âm on/kun, Hán Việt và nghĩa Việt.`, order: kanjiOrder[lv], lang: 'ja' }],
    course_lessons: kL, course_words: kW,
  }, null, 2) + '\n';
}
for (const [k, f] of fills) if (!f.used) fail(`${f.file}: id/field không khớp mục nào: ${k}`);

if (process.argv.includes('--warn')) console.error(warns.join('\n'));
if (errors.length) { console.error(errors.slice(0, process.argv.includes('--all') ? 1e9 : 120).join('\n')); console.error(`${errors.length} lỗi`); process.exit(1); }
let stale = 0;
for (const [rel, content] of Object.entries(outputs)) {
  const f = path.join(root, rel);
  if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`${rel} đã cũ`); stale++; } }
  else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
}
if (stale) process.exit(1);
console.log(JSON.stringify(stats));
