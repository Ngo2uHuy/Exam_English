#!/usr/bin/env node
// Trích từ NGSL/TSL/BSL chưa có trong kho tiếng Anh của app từ local/sources/ vào scripts/en/data/import/<danh sách>.tsv
// (commit). build_lexicon.cjs dựng content/wordlists/<danh sách>.json từ các file này.
//   --check  sinh lại và so byte; máy thiếu nguồn thì chỉ kiểm file còn nguyên (chạy offline)
const { fs, path, root, openSources, tsv, jsonl } = require('../import/lib.cjs');
const { parseCsv } = require('../zh/lib.cjs');
const { isUtf8 } = require('buffer');

const check = process.argv.includes('--check');
const outDir = path.join(__dirname, 'data/import');
// Thứ tự chống trùng: từ đã có ở danh sách trước không vào danh sách sau.
const LISTS = [['ngsl', 'NGSL_12_stats.csv', 'Lemma', 'SFI Rank'], ['tsl', 'TSL_12_stats.csv', 'Word', 'TSL Rank'], ['bsl', 'BSL_120_stats.csv', 'Word', 'BSL Rank']];
const NEED = ['ngsl', 'tsl', 'bsl', 'kaikki-viwiktionary', 'tatoeba-eng', 'tatoeba-vie'];
const POS = { noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', det: 'determiner', article: 'article', num: 'number', intj: 'interjection', particle: 'particle', phrase: 'phrase' };
const MAX_WORDS = 15, MAX_MEANING = 70;
// Câu ví dụ cho người học mọi lứa tuổi: bỏ câu tục, tình dục, bạo lực, ma tuý.
const ADULT = /\b(sex|sexual|sexy|orgasm|penis|vagina|porn|naked|nude|rape|raped|suicide|drugs?|cocaine|heroin|fuck|shit|damn|bitch|whore|slut|spazz|retard|bastard|kill|killed|murder)/i;

// Từ đang có trong kho tiếng Anh (mọi khóa trừ zh/ja/ko và chính content/wordlists do script này sinh).
function appTerms() {
  const terms = new Set();
  const walk = dir => {
    for (const n of fs.readdirSync(dir)) {
      const p = path.join(dir, n);
      if (fs.statSync(p).isDirectory()) { if (!['zh', 'ja', 'ko', 'wordlists', 'assets', 'tooich-private'].includes(n)) walk(p); continue; }
      if (!n.endsWith('.json')) continue;
      let j; try { j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
      for (const w of j.course_words || []) if (!w.zh && !w.ja && !w.ko) terms.add(w.term.trim().toLowerCase());
      for (const w of j.words || []) if (typeof w.word === 'string') terms.add(w.word.trim().toLowerCase());
    }
  };
  walk(path.join(root, 'content'));
  return terms;
}

// Dạng biến tố mà validator chấp nhận (src/content/provenance.rs en_has_lemma), để câu chọn ra luôn qua kiểm.
function formsOf(term) {
  const SUF = ['s', 'es', 'ed', 'd', 'ing', 'er', 'est', 'ly', "'s"];
  const out = new Set([term]);
  for (const s of SUF) { out.add(term + s); out.add(term + term.slice(-1) + s); }
  if (term.endsWith('e')) out.add(term.slice(0, -1) + 'ing');
  if (term.endsWith('y')) for (const s of ['ies', 'ied', 'ier', 'iest', 'ily']) out.add(term.slice(0, -1) + s);
  return out;
}
// TSL_12_stats.csv là Latin-1 (résumé, café); hai danh sách kia là UTF-8.
function csvAny(file) {
  const buf = fs.readFileSync(file);
  const [head, ...rows] = parseCsv(buf.toString(isUtf8(buf) ? 'utf8' : 'latin1').replace(/^\uFEFF/, ''));
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const tokens = text => text.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);
const clean = s => String(s || '').replace(/[\t\r\n]+/g, ' ').trim();

function gloss(g) {
  let s = g.replace(/\s+/g, ' ').replace(/[.;:,]\s*$/, '').trim();
  if (/^\p{Lu}\p{Ll}/u.test(s)) s = s[0].toLowerCase() + s.slice(1);
  return s;
}

async function main() {
  const S = openSources();
  const missing = NEED.filter(id => !S.has(id));
  if (missing.length) {
    if (!check) throw new Error(`thiếu nguồn ${missing.join(', ')}: chạy node scripts/collect/collect.cjs --only ${missing[0]}`);
    for (const [id] of LISTS) if (!fs.existsSync(path.join(outDir, `${id}.tsv`))) throw new Error(`thiếu scripts/en/data/import/${id}.tsv`);
    console.log(`import_level: offline (thiếu ${missing.join(', ')}), bỏ qua đối chiếu nguồn`);
    return;
  }
  const have = appTerms(), listed = new Set(), words = [];
  const stats = { app: have.size };
  for (const [id, file, col, rankCol] of LISTS) {
    const rows = csvAny(S.file(id, file)).map(r => ({ lemma: clean(r[col]).toLowerCase(), rank: +r[rankCol] })).filter(r => r.lemma && r.rank);
    let inApp = 0, earlier = 0;
    for (const r of rows.sort((a, b) => a.rank - b.rank)) {
      if (listed.has(r.lemma)) { earlier++; continue; }
      listed.add(r.lemma);
      if (have.has(r.lemma)) { inApp++; continue; }
      words.push({ list: id, ...r });
    }
    stats[id] = { list: rows.length, inApp, earlier, new: words.filter(w => w.list === id).length };
  }
  const byLemma = new Map(words.map(w => [w.lemma, w]));

  // --- nghĩa, từ loại, IPA: viwiktionary, mục đầu tiên (thứ tự trang) có từ loại thường và có nghĩa;
  // từ chỉ có mục "dạng viết khác" (gray → grey, harbor → harbour) lấy mục của cách viết kia ---
  const entries = new Map(), alt = new Map();
  for await (const e of jsonl(S.file('kaikki-viwiktionary', 'raw-wiktextract-data.jsonl.gz'))) {
    if (e.lang_code !== 'en') continue;
    if (byLemma.has(e.word)) for (const sn of e.senses || []) for (const a of sn.alt_of || []) if (a.word && !alt.has(e.word)) alt.set(e.word, a.word);
    const glosses = (e.senses || []).filter(s => !(s.tags || []).some(t => t === 'form-of' || t === 'alt-of'))
      .flatMap(s => s.glosses || []).map(gloss)
      .filter(g => g && !/^(số nhiều|dạng|quá khứ|phân từ|ngôi thứ|viết tắt|cách viết|xem )/i.test(g))
      // Nghĩa chuyên ngành ((tennis) ...) xếp sau nghĩa chung.
      .sort((a, b) => a.startsWith('(') - b.startsWith('('));
    const ipa = (e.sounds || []).map(s => s.ipa).find(x => x && /^\/[^/]+\/$/.test(x));
    (entries.get(e.word) || entries.set(e.word, []).get(e.word)).push({ pos: POS[e.pos], glosses, ipa: ipa ? ipa.replace(/\./g, '') : '' });
  }
  for (const w of words) {
    let list = entries.get(w.lemma) || [];
    let hit = list.find(x => x.pos && x.glosses.length);
    w.via = '';
    if (!hit && alt.has(w.lemma)) { list = entries.get(alt.get(w.lemma)) || []; hit = list.find(x => x.pos && x.glosses.length); if (hit) w.via = alt.get(w.lemma); }
    w.ipa = (hit && hit.ipa) || (list.find(x => x.ipa) || {}).ipa || '';
    if (!hit) { w.pos = ''; w.meaning = ''; continue; }
    w.pos = hit.pos;
    let m = hit.glosses[0];
    for (const g of hit.glosses.slice(1, 3)) if (m.length + g.length + 2 <= MAX_MEANING && !m.split('; ').includes(g)) m += '; ' + g;
    w.meaning = m;
  }

  // --- câu ví dụ Tatoeba: ≤ 15 từ, có dạng của từ (không phải tên riêng giữa câu); ưu tiên câu có bản Việt ---
  const toVie = new Map();
  for await (const [a, b] of tsv(S.extracted('tatoeba-eng', 'eng-vie_links.tsv.bz2'))) if (!toVie.has(a) || +b < +toVie.get(a)) toVie.set(a, b);
  const formTo = new Map();
  // Dạng trùng với một từ khác (ad → add, new → news) là từ khác, không phải biến tố.
  for (const w of words) for (const f of formsOf(w.lemma)) if (f === w.lemma || !(have.has(f) || listed.has(f))) (formTo.get(f) || formTo.set(f, []).get(f)).push(w);
  const score = (id, n) => [toVie.has(id) ? 0 : 1, Math.abs(n - 9), +id];
  const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
  for await (const [id, , text] of tsv(S.extracted('tatoeba-eng', 'eng_sentences.tsv.bz2'))) {
    if (!text || !/[.?!]$/.test(text) || /\d/.test(text) || ADULT.test(text)) continue;
    const toks = tokens(text);
    if (toks.length < 4 || toks.length > MAX_WORDS) continue;
    toks.forEach((t, i) => {
      const ws = formTo.get(t.toLowerCase());
      if (!ws || (i > 0 && /^\p{Lu}/u.test(t))) return;
      const sc = score(id, toks.length);
      for (const w of ws) if (!w.ex || better(sc, w.ex.sc)) w.ex = { id, text, sc };
    });
  }
  const vieText = new Map(), need = new Set(words.filter(w => w.ex && toVie.has(w.ex.id)).map(w => toVie.get(w.ex.id)));
  for await (const [id, , text] of tsv(S.extracted('tatoeba-vie', 'vie_sentences.tsv.bz2'))) if (need.has(id)) vieText.set(id, text);

  const outputs = {};
  for (const [id] of LISTS) {
    const list = words.filter(w => w.list === id);
    outputs[`${id}.tsv`] = `# ${id.toUpperCase()}: từ chưa có trong kho app (đã trừ từ của danh sách trước), theo hạng. Sinh bằng scripts/en/import_level.cjs.\n`
      + '# Nguồn: lemma, rank = ' + id + '; pos, meaning, ipa = kaikki-viwiktionary (CC BY-SA 4.0; via = lấy từ mục của cách viết khác); ex = tatoeba-eng, ex_vi = tatoeba-vie (CC BY 2.0 FR).\n'
      + '# rank\tlemma\tpos\tmeaning\tipa\tvia\tex_id\tex_en\tex_vi_id\tex_vi\n'
      + list.map(w => {
        const vid = w.ex && toVie.get(w.ex.id), vi = vid && vieText.get(vid);
        return [w.rank, w.lemma, w.pos, clean(w.meaning), w.ipa, w.via, w.ex ? w.ex.id : '', w.ex ? clean(w.ex.text) : '', vi ? vid : '', vi ? clean(vi) : ''].join('\t');
      }).join('\n') + '\n';
    const st = stats[id];
    st.meaning = list.filter(w => w.meaning).length; st.ipa = list.filter(w => w.ipa).length;
    st.example = list.filter(w => w.ex).length; st.exampleVi = list.filter(w => w.ex && vieText.has(toVie.get(w.ex.id))).length;
  }
  let stale = false;
  for (const [name, content] of Object.entries(outputs)) {
    const p = path.join(outDir, name);
    if (check) { if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== content) { console.error(`scripts/en/data/import/${name} đã cũ`); stale = true; } }
    else { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(p, content); }
  }
  console.log(JSON.stringify(stats));
  if (stale) process.exit(1);
}
main().catch(e => { console.error(e.message); process.exit(1); });
