#!/usr/bin/env node
// content/ko/vocab -> content/ko/hanja/{hanja,correspondence}.json. --check: so byte.
const { fs, path, root, decompose, alignHanja, hanvietTables, hanvietOf, emit, jsonFile, cli } = require('./lib.cjs');
const { loadExtract } = require('./extract_sources.cjs');
const SOURCE = 'Chữ Hán của từ: 한국어기초사전 (krdict), 국립국어원, CC BY-SA 2.0 KR; file phái sinh, giữ CC BY-SA 2.0 KR. Âm Hàn và 훈: libhangul hanja.txt, Copyright (c) 2005,2006 Choe Hwanjin, BSD-3-Clause; Unihan (c) 1991-2026 Unicode, Inc., Unicode License v3. Hán Việt: bảng của dự án, Unihan và Wiktionary tiếng Việt qua kaikki.org (CC BY-SA 4.0 / GFDL), KANJIDIC2 (EDRDG, CC BY-SA 4.0).';
const FINALS = [...' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
// Phụ âm cuối chữ Quốc ngữ; "o/u/i/y" là bán nguyên âm, tính như không có.
const viFinal = hv => hv.normalize('NFD').replace(/\p{M}/gu, '').match(/(ng|nh|ch|c|m|n|p|t)$/)?.[1] ?? '';

function build() {
  const { entries, hanja, unihan, kaikki, kanjidic, viwords } = loadExtract();
  const tables = hanvietTables(kaikki, kanjidic, viwords);
  const byId = new Map(entries.map(e => [e.id, e]));
  const chars = new Map();
  for (const level of [1, 2, 3, 4]) {
    for (const w of JSON.parse(fs.readFileSync(path.join(root, `content/ko/vocab/topik${level}.json`), 'utf8')).course_words) {
      if (!w.ko.hanja) continue;
      for (const { ch, syl } of alignHanja(w.term, byId.get(w.ko.krdict_id).origin)) {
        const c = chars.get(ch) || { level, words: new Set(), syls: new Set() };
        chars.set(ch, c);
        c.words.add(w.id); if (syl) c.syls.add(syl);
      }
    }
  }
  const pairs = new Map();
  const rows = [...chars].sort((a, b) => a[0].codePointAt(0) - b[0].codePointAt(0)).map(([ch, c]) => {
    const lib = hanja.get(ch) || [];
    const readings = [...new Set([...lib.map(x => x.reading), ...(unihan.get(ch)?.hangul || [])])];
    const hv = [...(c.syls.size ? c.syls : readings)].map(s => [s, hanvietOf(ch, s, tables, unihan)]).filter(x => x[1] && !(c.level > 2 && x[1].src === 'ai'));
    for (const [syl, v] of hv) {
      const key = `${FINALS[decompose(syl)[2]].trim()}\t${viFinal(v.hv)}`;
      const p = pairs.get(key) || new Set(); pairs.set(key, p); p.add(ch);
    }
    const hun = lib.find(x => x.hun && c.syls.has(x.reading))?.hun || lib.find(x => x.hun)?.hun;
    const src = { ch: 'krdict', readings: lib.length ? 'libhangul-hanja' : 'unihan' };
    if (hun) src.hun = 'libhangul-hanja';
    const hanviet = [...new Set(hv.map(x => x[1].hv))];
    if (hanviet.length) src.hanviet = ['ai', 'kanjidic2', 'kaikki-viwiktionary', 'unihan', 'self'].find(s => hv.some(x => x[1].src === s));
    return { ch, readings: readings.length ? readings : [...c.syls], ...(hun && { hun }), hanviet, level: c.level, words: [...c.words].sort(), src };
  });
  const correspondence = [...pairs].map(([key, set]) => {
    const [ko_final, vi_final] = key.split('\t');
    return { ko_final, vi_final, n: set.size, examples: [...set].slice(0, 5) };
  }).sort((a, b) => a.ko_final.localeCompare(b.ko_final, 'ko') || b.n - a.n || a.vi_final.localeCompare(b.vi_final));
  return {
    'content/ko/hanja/hanja.json': jsonFile({ source: SOURCE }, { ko_hanja: rows }),
    'content/ko/hanja/correspondence.json': jsonFile({ source: SOURCE }, { ko_correspondence: correspondence }),
  };
}

module.exports = { build };
if (require.main === module) cli(() => {
  const outputs = build();
  emit(outputs, process.argv.includes('--check'));
  console.log(`build_hanja: ${JSON.parse(outputs['content/ko/hanja/hanja.json']).ko_hanja.length} chữ`);
});
