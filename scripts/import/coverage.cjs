#!/usr/bin/env node
// Độ phủ của nguồn theo cấp, đo trước khi AI lấp chỗ trống (LEVELS_PLAN §3.7). Chỉ in, không ghi file.
//   node scripts/import/coverage.cjs [--lang zh|ja|en] [--json]
const { openSources, tsv, jsonl, csv } = require('./lib.cjs');

// Đề xuất ở §3.8 chưa có trong catalog: bỏ qua nhưng phải nói ra.
const PROPOSED = ['opencidian', 'openjlpt', 'hanabira', 'octanove-c1c2', 'cefrj-wordlist', 'cmudict'];

async function levelsZh(src) {
  const levels = new Map(), seen = new Set();
  let head;
  for await (const r of tsv(src.file('hsk30-haruki', 'syllabus2025_entries.tsv'))) {
    if (!head) { head = r; continue; }
    const word = r[head.indexOf('word')], level = 'HSK' + r[head.indexOf('level')];
    if (seen.has(word)) continue;
    seen.add(word);
    (levels.get(level) || levels.set(level, []).get(level)).push([word]);
  }
  return levels;
}
function levelsJa(src) {
  return new Map([5, 4, 3, 2, 1].map(n => {
    const words = new Map(csv(src.file('jlpt-tanos', `n${n}_vocab_cleaned.csv`)).map(r => [`${r.Kanji}|${r.Reading}`, [r.Kanji || r.Reading]]));
    return ['N' + n, [...words.values()]];
  }));
}
function levelsEn(src) {
  return new Map([['ngsl', 'NGSL_12_stats.csv', 'Lemma'], ['nawl', 'NAWL_12_stats.csv', 'Word'], ['tsl', 'TSL_12_stats.csv', 'Word'], ['bsl', 'BSL_120_stats.csv', 'Word']]
    .map(([id, file, col]) => [id.toUpperCase(), [...new Set(csv(src.file(id, file)).map(r => r[col].trim().toLowerCase()).filter(Boolean))].map(w => [w])]));
}

async function cvdictWords(src) {
  const words = new Set();
  for await (const [line] of tsv(src.file('cvdict', 'CVDICT.u8'))) words.add(line.split(' ')[1]);
  return words;
}
async function wiktionary(src, wanted) {
  const found = new Map(Object.keys(wanted).map(l => [l, new Set()]));
  const langOf = { zh: 'zh', cmn: 'zh', ja: 'ja', en: 'en' };
  for await (const e of jsonl(src.file('kaikki-viwiktionary', 'raw-wiktextract-data.jsonl.gz'))) {
    const lang = langOf[e.lang_code];
    if (found.has(lang) && e.senses?.some(s => s.glosses?.length)) found.get(lang).add(lang === 'en' ? e.word.toLowerCase() : e.word);
  }
  return found;
}

const TATOEBA = {
  zh: { code: 'cmn', fits: t => [...t].length <= 40 },
  ja: { code: 'jpn', fits: () => true },
  en: { code: 'eng', fits: t => t.split(/\s+/).length <= 15 },
};
// Từ nào có câu ví dụ, và câu có bản Việt. zh/ja khớp chuỗi con, en khớp nguyên từ (chưa lemma).
async function examples(src, lang, words) {
  const { code, fits } = TATOEBA[lang], id = `tatoeba-${code}`;
  const vi = new Set();
  for await (const [from] of tsv(src.extracted(id, `${code}-vie_links.tsv.bz2`))) vi.add(from);
  const max = Math.max(...[...words].map(w => [...w].length));
  const any = new Set(), translated = new Set();
  for await (const [sid, , text] of tsv(src.extracted(id, `${code}_sentences.tsv.bz2`))) {
    if (!text || !fits(text)) continue;
    let hits;
    if (lang === 'en') hits = (text.toLowerCase().match(/[a-z']+/g) || []).filter(w => words.has(w));
    else {
      const chars = [...text];
      hits = [];
      for (let i = 0; i < chars.length; i++) for (let j = i + 1, s = ''; j <= chars.length && j - i <= max; j++) if (words.has(s += chars[j - 1])) hits.push(s);
    }
    for (const w of hits) { any.add(w); if (vi.has(sid)) translated.add(w); }
  }
  return { any, translated };
}

async function main(args) {
  const only = args.includes('--lang') ? args[args.indexOf('--lang') + 1] : null;
  if (only && !TATOEBA[only]) throw new Error('--lang là zh, ja hoặc en');
  const src = openSources(), loaders = { zh: levelsZh, ja: levelsJa, en: levelsEn };
  const levels = {};
  for (const lang of Object.keys(loaders)) if (!only || lang === only) levels[lang] = await loaders[lang](src);
  const wikt = await wiktionary(src, levels);
  const rows = [];
  for (const [lang, byLevel] of Object.entries(levels)) {
    const words = new Set([...byLevel.values()].flat(2));
    const ex = await examples(src, lang, words);
    const cvdict = lang === 'zh' ? await cvdictWords(src) : null;
    for (const [level, list] of byLevel) {
      const pct = set => Math.round(100 * list.filter(([w]) => set.has(w)).length / (list.length || 1));
      rows.push({ lang, level, words: list.length, ...(cvdict && { cvdict: pct(cvdict) }), viwiktionary: pct(wikt.get(lang)), example: pct(ex.any), example_vi: pct(ex.translated) });
    }
  }
  const skipped = PROPOSED.filter(id => !src.has(id));
  if (args.includes('--json')) return console.log(JSON.stringify({ rows, skipped }, null, 2));
  console.table(rows);
  console.log(`bỏ qua (chưa tải): ${skipped.join(', ')}`);
}

module.exports = { levelsZh, levelsJa, levelsEn, examples };
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error('LỖI: ' + e.message); process.exit(1); });
