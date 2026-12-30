#!/usr/bin/env node
// Sinh content/wordlists/{ngsl,tsl,bsl}.json từ scripts/en/data/import/<danh sách>.tsv (import_level.cjs)
// + authoring/fill_<danh sách>_NNN.txt (dòng vá id|field|value|src cho chỗ nguồn thiếu).
//   --check  so byte với file đang có, không ghi
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const check = process.argv.includes('--check');
const importDir = path.join(__dirname, 'data/import'), authDir = path.join(__dirname, 'authoring');
const LISTS = [
  ['ngsl', 30, 'NGSL · từ thông dụng', 'New General Service List 1.2', 'Browne, C., Culligan, B., & Phillips, J. The New General Service List (newgeneralservicelist.com), CC BY-SA 4.0'],
  ['tsl', 31, 'TSL · từ TOEIC', 'TOEIC Service List 1.2', 'Browne, C., & Culligan, B. The TOEIC Service List (newgeneralservicelist.com), CC BY-SA 4.0'],
  ['bsl', 32, 'BSL · từ thương mại', 'Business Service List 1.20', 'Browne, C., & Culligan, B. The Business Service List (newgeneralservicelist.com), CC BY-SA 4.0'],
];
const errors = [];
const fail = m => errors.push(m);
const readTsv = f => fs.readFileSync(f, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'));
const isAi = src => src === 'ai' || src === 'ai-norm' || src.endsWith('~ai');

const fills = new Map();
for (const fn of fs.existsSync(authDir) ? fs.readdirSync(authDir).filter(n => /^fill_[a-z]+_\d{3}\.txt$/.test(n)).sort() : []) {
  for (const l of fs.readFileSync(path.join(authDir, fn), 'utf8').split('\n')) {
    if (!l.trim() || l.startsWith('#')) continue;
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

const outputs = {}, stats = {}, seen = new Set();
for (const [id, order, title, name, attribution] of LISTS) {
  const file = path.join(importDir, `${id}.tsv`);
  if (!fs.existsSync(file)) { fail(`thiếu scripts/en/data/import/${id}.tsv (chạy import_level.cjs)`); continue; }
  const course_lessons = [], course_words = [];
  const rows = readTsv(file).map(r => ({ rank: +r[0], lemma: r[1], pos: r[2], meaning: r[3], ipa: r[4], via: r[5], exId: r[6], exEn: r[7], viId: r[8], exVi: r[9] }));
  // Học theo hạng của danh sách (LEVELS_PLAN §4.4), mỗi bài 20 từ.
  rows.sort((a, b) => a.rank - b.rank);
  for (let i = 0; i * 20 < rows.length; i++) {
    const part = rows.slice(i * 20, (i + 1) * 20), lid = `${id}-l${String(i + 1).padStart(2, '0')}`;
    course_lessons.push({ id: lid, course_id: id, title: `${id.toUpperCase()} · Bài ${i + 1}`, subtitle: part.slice(0, 5).map(r => r.lemma).join(' · '), emoji: '📘', image_url: null, order: i + 1 });
    for (const r of part) {
      const wid = `en:${r.lemma}`;
      if (seen.has(wid)) fail(`trùng id ${wid}`); seen.add(wid);
      const kk = r.via ? `kaikki-viwiktionary:${r.via}` : 'kaikki-viwiktionary';
      const [meaning, ms] = patched(wid, 'meaning_vi', r.meaning, r.meaning ? kk : null);
      const [pos, ps] = patched(wid, 'part_of_speech', r.pos, r.pos ? kk : null);
      if (!meaning) fail(`${wid}: thiếu nghĩa (thêm dòng ${wid}|meaning_vi|...|src vào fill_${id}_NNN.txt)`);
      const src = { term: id };
      if (r.ipa) src.ipa = kk;
      if (pos) src.part_of_speech = ps;
      if (meaning) src.meaning_vi = ms;
      if (r.exEn) src.example_en = `tatoeba-eng:${r.exId}`;
      if (r.exVi) src.example_vi = `tatoeba-vie:${r.viId}`;
      course_words.push({
        id: wid, lesson_id: lid, term: r.lemma, ipa: r.ipa, part_of_speech: pos || '', meaning_vi: meaning || '',
        example_en: r.exEn, example_vi: r.exVi, image_url: null,
        src: Object.fromEntries(Object.entries(src).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), status: 'draft',
      });
    }
  }
  const ai = course_words.filter(w => w.src.meaning_vi && isAi(w.src.meaning_vi)).length;
  stats[id] = { words: course_words.length, lessons: course_lessons.length, meaningAi: ai, ipa: course_words.filter(w => w.ipa).length, example: course_words.filter(w => w.example_en).length, exampleVi: course_words.filter(w => w.example_vi).length };
  outputs[`content/wordlists/${id}.json`] = JSON.stringify({
    source: `Danh sách và hạng: ${attribution}. Nghĩa Việt, từ loại, IPA: Wiktionary tiếng Việt qua kaikki.org (CC BY-SA 4.0), từ không có mục do AI dịch (draft). Câu ví dụ và bản dịch: Tatoeba (CC BY 2.0 FR). Nguồn từng trường ghi trong src. Tệp phát hành theo CC BY-SA 4.0.`,
    courses: [{ id, slug: id, title, goal: `Từ vựng ${name}`, description: `${course_words.length} từ ${name} chưa có ở các khóa khác, xếp theo hạng tần suất. Nghĩa Việt từ Wiktionary, đang chờ rà.`, order, lang: 'en' }],
    course_lessons, course_words,
  }, null, 2) + '\n';
}
for (const [k, f] of fills) if (!f.used) fail(`${f.file}: dòng không dùng ${k}`);

if (errors.length) { for (const e of errors.slice(0, 50)) console.error(e); console.error(`${errors.length} lỗi`); process.exit(1); }
let stale = false;
for (const [rel, content] of Object.entries(outputs)) {
  const p = path.join(root, rel);
  if (check) { if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== content) { console.error(`${rel} đã cũ`); stale = true; } }
  else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
}
console.log(JSON.stringify(stats));
if (stale) process.exit(1);
