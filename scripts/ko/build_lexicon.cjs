#!/usr/bin/env node
// krdict 초급 -> content/ko/vocab/topik{1,2}.json, 중급 -> topik{3,4}.json. --check: sinh lại và so byte; --warn: in cảnh báo.
const { path, authDir, readTsv, isHan, syllables, isSyllable, compose, irregular, readingMatches, cleanOrigin, alignHanja, decompose, hanvietTables, hanvietWord, emit, jsonFile, cli } = require('./lib.cjs');
const { loadExtract } = require('./extract_sources.cjs');

// Chưa có danh sách NIKL 2017 và nikl-vocab: cấp 1 lấy đúng cỡ cấp 1 của std2017, xếp theo tần suất.
const LEVEL1_SIZE = 735;
// Cùng cách tạm tính cho 중급: cỡ cấp 3 và 4 của std2017.
const LEVEL3_SIZE = 1655;
const LEVEL4_SIZE = 2200;
const LESSON = 20;
const SOURCE = 'Từ, 품사, phát âm, chữ Hán, nghĩa Việt, câu ví dụ, phân loại nghĩa: 한국어기초사전 (krdict), 국립국어원, CC BY-SA 2.0 KR (https://creativecommons.org/licenses/by-sa/2.0/kr/); bản XML chép bởi spellcheck-ko/korean-dict-nikl commit 42c0d01. File này là bản phái sinh và giữ CC BY-SA 2.0 KR. Hán Việt: bảng của dự án, Unihan (Unicode License v3, (c) 1991-2026 Unicode, Inc.) và Wiktionary tiếng Việt qua kaikki.org (CC BY-SA 4.0 / GFDL), KANJIDIC2 (EDRDG, CC BY-SA 4.0). Một số câu ví dụ: Tatoeba, CC BY 2.0 FR. Cấp 1/2 là tạm tính: krdict chỉ ghi 초급, cấp 1 = 735 từ gặp nhiều nhất trong câu ví dụ krdict (chưa đối chiếu danh sách NIKL 2017).';
const SOURCE_MID = SOURCE.replace(/Cấp 1\/2 là tạm tính:.*$/, 'Cấp 3/4 là tạm tính: krdict chỉ ghi 중급, cấp 3 = 1.655 từ và cấp 4 = 2.200 từ kế tiếp theo tần suất trong câu ví dụ krdict (chưa đối chiếu danh sách NIKL 2017).');
const PARTICLES = ['', '이', '가', '은', '는', '을', '를', '에', '에서', '도', '의', '와', '과', '로', '으로', '만', '부터', '까지', '이다', '입니다', '이에요', '예요'];

const stemOf = w => (w.term.length > 1 && w.term.endsWith('다') ? w.term.slice(0, -1) : w.term);
const isPredicate = w => w.pos.includes('동사') || w.pos.includes('형용사');

// Số lần từ xuất hiện đầu 어절 trong kho câu; chỉ để xếp thứ tự, không cần tách hình vị.
function frequencies(words, corpus) {
  const tokens = new Map();
  for (const s of corpus) for (const t of s.split(/[^\uAC00-\uD7A3]+/)) if (t) tokens.set(t, (tokens.get(t) || 0) + 1);
  const prefix = new Map();
  for (const [t, n] of tokens) for (let i = 1; i <= t.length; i++) prefix.set(t.slice(0, i), (prefix.get(t.slice(0, i)) || 0) + n);
  return new Map(words.map(w => {
    if (isPredicate(w)) {
      const keys = [...new Set([stemOf(w), ...w.forms])];
      const kept = keys.filter(k => !keys.some(o => o !== k && k.startsWith(o)));
      return [w.id, kept.reduce((n, k) => n + (k.length > 1 ? prefix.get(k) || 0 : tokens.get(k) || 0), 0)];
    }
    if (w.term.length > 1) return [w.id, prefix.get(w.term) || 0];
    return [w.id, PARTICLES.reduce((n, p) => n + (tokens.get(w.term + p) || 0), 0)];
  }));
}

function examplesFor(w, tatoeba, corpus) {
  const stem = stemOf(w).replace(/-/g, '');
  const keys = isPredicate(w) ? [stem, ...w.forms] : [stem];
  const all = w.senses.flatMap((s, si) => s.ex.map((x, i) => ({ ...x, si, i })));
  const rank = x => {
    const n = syllables(x.text).length;
    return [x.type === '구' ? 1 : 0, x.text.includes(stem) ? 0 : keys.some(k => x.text.includes(k)) ? 1 : 2, n > 40 ? 1 : 0, x.si, n < 6 ? 1 : 0, x.i];
  };
  const cmp = (a, b) => { const p = rank(a), q = rank(b); for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; };
  // Validator đòi ví dụ chứa nguyên thân từ, nên dạng chia chỉ dùng khi không còn câu nào khác.
  const sorted = all.filter(x => x.text).sort(cmp);
  const literal = sorted.filter(x => x.text.includes(stem));
  const best = literal.length ? literal : sorted;
  const sentences = best.filter(x => x.type !== '구' && rank(x)[1] < 2);
  const picked = (sentences.length ? sentences.slice(0, 2) : best.slice(0, 1)).map(x => ({ ko: x.text, src: { ko: 'krdict' } }));
  // Mục không có ví dụ riêng: mượn câu krdict của mục khác có chứa đúng từ.
  if (!picked.length || !picked[0].ko.includes(stem)) {
    const other = corpus.find(s => s.includes(stem) && syllables(s).length <= 40);
    if (other) picked.splice(0, picked.length, { ko: other, src: { ko: 'krdict' } });
  }
  // Câu có bản dịch Việt: chỉ nhận khi từ đủ dài để không khớp nhầm.
  if (stem.length > 1) {
    const pair = tatoeba.find(([ko]) => ko.split(/\s+/).some(t => t.startsWith(stem)));
    if (pair) picked.unshift({ ko: pair[0], vi: pair[1], src: { ko: 'tatoeba-kor', vi: 'tatoeba-vie' } });
  }
  return picked.slice(0, 2);
}

// Chỉ 연음 của phụ âm cuối đơn; gặp chỗ có thể biến âm khác thì trả null để báo thiếu.
function simplePron(term) {
  const out = [...term];
  const LIAISON = { 1: 0, 4: 2, 8: 5, 16: 6, 17: 7, 19: 9 };
  for (let i = 0; i < out.length; i++) {
    if (out[i] === ' ') continue;
    if (!isSyllable(out[i])) return null;
    const [l, v, t] = decompose(out[i]);
    const next = out[i + 1] && isSyllable(out[i + 1]) ? decompose(out[i + 1]) : null;
    if (!t) continue;
    if (!next) { if (![1, 4, 7, 8, 16, 17, 21].includes(t)) return null; continue; }
    if (next[0] === 11 && t in LIAISON) { out[i] = compose(l, v, 0); out[i + 1] = compose(LIAISON[t], next[1], next[2]); }
    else if (!([4, 16, 21].includes(t) && [2, 6].includes(next[0]))) return null;
  }
  return out.join('');
}

function table(file) {
  return new Map(readTsv(path.join(authDir, file)).map(([k, ...v]) => [k, v]));
}

function build() {
  const { entries, unihan, hanja, tatoeba, kaikki, kanjidic, viwords } = loadExtract();
  const posVi = table('pos_vi.tsv'), semVi = table('semcat_vi.tsv');
  const reviewed = table('review.tsv');
  const pronFix = table('pron_fix.tsv');
  const fills = new Map(readTsv(path.join(authDir, 'ai_fill.tsv')).map(([id, field, value]) => [`${id}\t${field}`, value]));
  const tables = hanvietTables(kaikki, kanjidic, viwords);
  const warns = [];

  const words = entries.filter(e => e.level === '초급' && e.unit === '단어' && syllables(e.term).length);
  const count = new Map();
  for (const w of words) count.set(w.term, (count.get(w.term) || 0) + 1);
  for (const w of words) w.wid = count.get(w.term) > 1 ? `ko:${w.term}#${w.hom}` : `ko:${w.term}`;
  const corpus = words.flatMap(w => w.senses.flatMap(s => s.ex.filter(x => x.type !== '구').map(x => x.text)));
  const freq = frequencies(words, corpus);
  words.sort((a, b) => freq.get(b.id) - freq.get(a.id) || a.id - b.id);
  words.forEach((w, i) => { w.rank = i; w.topik = i < LEVEL1_SIZE ? 1 : 2; });

  // 중급 tách riêng để id và câu ví dụ của cấp 1–2 không đổi.
  const mid = entries.filter(e => e.level === '중급' && e.unit === '단어' && syllables(e.term).length && !['접사', '품사 없음'].includes(e.pos)
    && e.senses.some(s => s.vi) && e.senses.some(s => s.ex.length));
  for (const w of mid) count.set(w.term, (count.get(w.term) || 0) + 1);
  const used = new Set(words.map(w => w.wid));
  for (const w of mid) {
    w.wid = count.get(w.term) > 1 ? `ko:${w.term}#${w.hom}` : `ko:${w.term}`;
    if (used.has(w.wid)) w.wid = `ko:${w.term}#${w.id}`;
    used.add(w.wid);
  }
  const midCorpus = corpus.concat(mid.flatMap(w => w.senses.flatMap(s => s.ex.filter(x => x.type !== '구').map(x => x.text))));
  const midFreq = frequencies(mid, midCorpus);
  mid.sort((a, b) => midFreq.get(b.id) - midFreq.get(a.id) || a.id - b.id);
  const upper = mid.slice(0, LEVEL3_SIZE + LEVEL4_SIZE);
  upper.forEach((w, i) => { w.rank = i; w.topik = i < LEVEL3_SIZE ? 3 : 4; });

  const make = w => {
    const src = { term: 'krdict', topik: 'krdict', pos: 'krdict', part_of_speech: 'self', krdict_id: 'krdict' };
    const ko = { topik: w.topik, pos: w.pos };
    const vis = [...new Set(w.senses.map(s => s.vi).filter(Boolean))].slice(0, 3);
    let meaning = vis.join('; ');
    if (meaning) src.meaning_vi = 'krdict';
    else if ((meaning = fills.get(`${w.wid}\tmeaning_vi`))) src.meaning_vi = 'ai';
    else warns.push(`${w.wid}: không có nghĩa Việt, thêm vào ai_fill.tsv`);

    const origin = cleanOrigin(w.origin);
    const latin = /[A-Za-z]/.test(origin);
    const compact = s => s.replace(/\s/g, '');
    const sameShape = p => [...compact(p)].every(c => c >= '\uAC00' && c <= '\uD7A3') && syllables(p).length === syllables(w.term).length;
    if (pronFix.has(w.wid)) {
      ko.pron = pronFix.get(w.wid)[0];
      src.pron = 'self';
    } else if (w.pron && sameShape(w.pron)) {
      src.pron = 'krdict';
      if (compact(w.pron) !== compact(w.term)) ko.pron = w.pron;
      // Một phụ âm cuối (trừ ㅇ, ㅎ) đứng trước âm tiết bắt đầu bằng ㅇ mà không nối âm là dấu hiệu krdict ghi sai.
      const sy = [...compact(w.pron)].map(decompose);
      if (sy.some((s, i) => sy[i + 1] && s[2] && s[2] !== 21 && s[2] !== 27 && sy[i + 1][0] === 11)) warns.push(`${w.wid}: 발음 ${w.pron} không nối âm, rà rồi thêm vào pron_fix.tsv`);
    } else if (!w.pron) {
      // krdict không ghi 발음 cho từ mượn và vài phụ tố/từ ghép đọc theo quy tắc hiển nhiên.
      const said = simplePron(w.term.replace(/-/g, ''));
      if (latin) src.pron = 'rule';
      else if (said) { src.pron = 'rule'; if (said !== compact(w.term.replace(/-/g, ''))) ko.pron = said; }
    }

    const pairs = alignHanja(w.term, w.origin);
    if (pairs.length) {
      ko.hanja = pairs.map(p => p.ch).join('');
      src.hanja = 'krdict';
      const hv = hanvietWord(pairs, tables, unihan, viwords);
      // Cấp 3–4 không điền giá trị AI: chữ chỉ có âm do AI đề xuất thì để trống.
      if (hv.every(Boolean) && !(w.topik > 2 && hv.some(x => x.src === 'ai'))) {
        ko.hanviet = hv.map(x => x.hv).join(' ');
        src.hanviet = ['ai', 'kanjidic2', 'kaikki-viwiktionary', 'unihan', 'self'].find(s => hv.some(x => x.src === s));
      }
      for (const { ch, syl } of pairs) {
        const readings = [...(hanja.get(ch) || []).map(x => x.reading), ...(unihan.get(ch)?.hangul || [])];
        if (syl && !readings.some(r => readingMatches(r, syl))) warns.push(`${w.wid}: ${ch} không có âm ${syl} trong libhangul/Unihan`);
      }
    }
    if (latin) { ko.origin = origin; src.origin = 'krdict'; }
    const conj = isPredicate(w) ? irregular(w.term, w.forms) : null;
    if (conj) { ko.conj = conj; src.conj = 'rule'; }
    if (w.semcat) { ko.semcat = w.semcat; src.semcat = 'krdict'; }
    ko.examples = examplesFor(w, tatoeba, w.topik > 2 ? midCorpus : corpus);
    if (ko.examples.length) src.examples = ko.examples.some(x => x.src.ko === 'krdict') ? 'krdict' : 'tatoeba-kor';
    else warns.push(`${w.wid}: không có câu ví dụ`);
    ko.krdict_id = w.id;
    ko.src = src;
    const ai = Object.values(src).includes('ai');
    ko.status = reviewed.has(w.wid) && !ai ? 'reviewed' : 'draft';
    return { id: w.wid, lesson_id: '', term: w.term, part_of_speech: posVi.get(w.pos)?.[0] ?? w.pos, meaning_vi: meaning, image_url: null, ko };
  };

  const outputs = {};
  for (const level of [1, 2, 3, 4]) {
    const list = (level > 2 ? upper : words).filter(w => w.topik === level);
    const top = w => w.semcat.split(' > ')[0] || '-';
    const groups = new Map();
    for (const w of list) { const k = semVi.has(top(w)) ? top(w) : '-'; groups.set(k, [...(groups.get(k) || []), w]); }
    // Nhóm quá nhỏ dồn vào "Tổng hợp" để mỗi bài đủ dài.
    for (const [k, g] of groups) if (k !== '-' && g.length < LESSON / 2) { groups.set('-', [...(groups.get('-') || []), ...g]); groups.delete(k); }
    const mean = g => g.reduce((n, w) => n + w.rank, 0) / g.length;
    const lessons = [], rows = [];
    for (const [key, g] of [...groups].filter(([, g]) => g.length).sort((a, b) => mean(a[1]) - mean(b[1]))) {
      g.sort((a, b) => a.semcat.localeCompare(b.semcat, 'ko') || a.rank - b.rank);
      const parts = Math.ceil(g.length / LESSON);
      for (let i = 0; i < parts; i++) {
        const chunk = g.slice(Math.round(i * g.length / parts), Math.round((i + 1) * g.length / parts));
        const [title, emoji] = semVi.get(key);
        const id = `topik-${level}-l${String(lessons.length + 1).padStart(2, '0')}`;
        lessons.push({ id, course_id: `topik-${level}`, title: parts > 1 ? `${title} ${i + 1}` : title, subtitle: chunk.slice(0, 4).map(w => w.term).join(', '), emoji, image_url: null, order: lessons.length + 1 });
        for (const w of chunk) rows.push({ ...make(w), lesson_id: id });
      }
    }
    const course = { id: `topik-${level}`, slug: `topik-${level}`, title: `TOPIK ${level}`, goal: `Từ vựng TOPIK cấp ${level}`, description: `${rows.length} từ tiếng Hàn cấp ${level} (tạm tính theo krdict ${level > 2 ? '중급' : '초급'}) có nghĩa Việt, phát âm, Hán Việt và câu ví dụ.`, order: 30 + level, lang: 'ko' };
    outputs[`content/ko/vocab/topik${level}.json`] = jsonFile({ source: level > 2 ? SOURCE_MID : SOURCE }, { courses: [course], course_lessons: lessons, course_words: rows });
  }
  return { outputs, warns };
}

module.exports = { build, LEVEL1_SIZE, LEVEL3_SIZE, LEVEL4_SIZE };
if (require.main === module) cli(() => {
  const { outputs, warns } = build();
  if (process.argv.includes('--warn')) console.error(warns.join('\n'));
  emit(outputs, process.argv.includes('--check'));
  console.log(`build_lexicon: ${Object.values(outputs).map(o => JSON.parse(o).course_words.length).join(' + ')} từ, ${warns.length} cảnh báo`);
});
