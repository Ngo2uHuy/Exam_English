#!/usr/bin/env node
// Trích từ và kanji của một cấp JLPT mới (N3 trở lên) từ local/sources/ vào scripts/ja/data/import/n<cấp>.tsv
// và n<cấp>_kanji.tsv (commit). N5–N4 vẫn đi qua extract_sources.cjs; build_lexicon.cjs dựng JSON từ hai file này.
//   --level N  cấp N (mặc định 3)
//   --check    sinh lại và so byte; máy thiếu nguồn thì chỉ kiểm file còn nguyên (chạy offline)
const { openSources, tsv, lines, xmlBlocks, csv, jsonl } = require('../import/lib.cjs');
const { fs, path, root, dataDir, isHan, isKana, allKana, toHira } = require('./lib.cjs');

const args = process.argv.slice(2);
const check = args.includes('--check');
const level = +(args[args.indexOf('--level') + 1] || 3);
if (!(level >= 1 && level <= 3) || (args.includes('--level') && !args[args.indexOf('--level') + 1])) { console.error('--level phải 1..3'); process.exit(1); }
const outDir = path.join(dataDir, 'import');
const OUT = { words: `n${level}.tsv`, kanji: `n${level}_kanji.tsv` };
const NEED = ['jlpt-tanos', 'jmdict-e', 'kanjidic2', 'kaikki-viwiktionary', 'tatoeba-jpn', 'tatoeba-vie', 'tatoeba-eng'];
const MAX_EX = 40;

// Thẻ từ loại JMdict -> bộ từ loại của app (src/ja/validate.rs POS). Thẻ không có tương ứng thì bỏ.
const POSMAP = { n: 'n', 'n-adv': 'n', 'n-t': 'n', 'n-suf': 'suf', 'n-pref': 'pref', pn: 'pron', v1: 'v1', 'v1-s': 'v1', vk: 'vk', vs: 'vs', 'vs-i': 'vs', 'vs-s': 'vs', 'vs-c': 'vs', vz: 'v1', vn: 'v-irr', vr: 'v-irr', 'adj-i': 'adj-i', 'adj-ix': 'adj-i', 'adj-na': 'adj-na', 'adj-pn': 'adj-pn', adv: 'adv', 'adv-to': 'adv', conj: 'conj', int: 'interj', prt: 'prt', aux: 'aux', 'aux-v': 'aux', 'aux-adj': 'aux', cop: 'aux', ctr: 'ctr', num: 'num', pref: 'pref', suf: 'suf', exp: 'exp' };
const posOf = e => POSMAP[e] || (/^v5/.test(e) ? 'v5' : null);
// KANJIDIC2 ghi dấu kiểu mới (hóa, thủy); kho dùng kiểu cũ (hoá, thuỷ). Đổi chỗ dấu là chuẩn hóa cơ học.
function hvStyle(s) {
  const d = s.toLowerCase().normalize('NFD');
  const m = /^(.*?)(o|u)([\u0300\u0301\u0303\u0309\u0323])(a|e|y)$/.exec(d);
  if (m && !(m[2] === 'u' && /q$/.test(m[1]))) return (m[1] + m[2] + m[4] + m[3]).normalize('NFC');
  return d.normalize('NFC');
}
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

async function main() {
  const S = openSources();
  const missing = NEED.filter(id => !S.has(id));
  if (missing.length) {
    if (!check) throw new Error(`thiếu nguồn ${missing.join(', ')}: chạy node scripts/collect/collect.cjs --only ${missing[0]}`);
    for (const f of Object.values(OUT)) if (!fs.existsSync(path.join(outDir, f))) throw new Error(`thiếu scripts/ja/data/import/${f}`);
    console.log(`import_level: offline (thiếu ${missing.join(', ')}), bỏ qua đối chiếu nguồn`);
    return;
  }

  // --- JMdict: mục theo chữ viết và theo kana ---
  const byKeb = new Map(), byReb = new Map();
  for await (const b of xmlBlocks(S.extracted('jmdict-e', 'JMdict_e.gz'), 'entry')) {
    const seq = /<ent_seq>(\d+)<\/ent_seq>/.exec(b)[1];
    const keb = [...b.matchAll(/<k_ele>([\s\S]*?)<\/k_ele>/g)].map(m => ({ t: /<keb>(.*?)<\/keb>/.exec(m[1])[1], pri: /<ke_pri>/.test(m[1]) }));
    const reb = [...b.matchAll(/<r_ele>([\s\S]*?)<\/r_ele>/g)].map(m => ({ t: /<reb>(.*?)<\/reb>/.exec(m[1])[1], pri: [...m[1].matchAll(/<re_pri>(.*?)<\/re_pri>/g)].map(x => x[1]), restr: [...m[1].matchAll(/<re_restr>(.*?)<\/re_restr>/g)].map(x => x[1]) }));
    let pos = [];
    const senses = [...b.matchAll(/<sense>([\s\S]*?)<\/sense>/g)].map(m => {
      const p = [...m[1].matchAll(/<pos>&(.*?);<\/pos>/g)].map(x => x[1]); if (p.length) pos = p;
      return { pos, misc: [...m[1].matchAll(/<misc>&(.*?);<\/misc>/g)].map(x => x[1]), gloss: [...m[1].matchAll(/<gloss[^>]*>(.*?)<\/gloss>/g)].map(x => decode(x[1])) };
    });
    const e = { seq, keb, reb, senses };
    for (const k of keb) (byKeb.get(k.t) || byKeb.set(k.t, []).get(k.t)).push(e);
    for (const r of reb) (byReb.get(r.t) || byReb.set(r.t, []).get(r.t)).push(e);
  }
  // Ưu tiên mục có thẻ tần suất (news1/ichi1/nfXX), rồi seq nhỏ.
  const priRank = e => { const p = e.reb.flatMap(r => r.pri); const nf = p.map(x => /^nf(\d+)$/.exec(x)).find(Boolean); return nf ? +nf[1] : p.some(x => /1$/.test(x)) ? 25 : p.length ? 49 : 60; };
  const pick = list => [...list].sort((a, b) => priRank(a) - priRank(b) || +a.seq - +b.seq)[0];

  // --- danh sách tanos cấp này, bỏ từ đã có ở cấp dưới (content/ja/vocab) ---
  const have = new Set();
  for (const f of fs.readdirSync(path.join(root, 'content/ja/vocab')).filter(n => +(/^n(\d)\.json$/.exec(n)?.[1] || 0) > level)) for (const w of JSON.parse(fs.readFileSync(path.join(root, 'content/ja/vocab', f), 'utf8')).course_words) have.add(w.term + '|' + w.ja.kana);
  const seen = new Set(), dropped = [], words = [];
  for (const r of csv(S.file('jlpt-tanos', `n${level}_vocab_cleaned.csv`))) {
    let term = r.Kanji.trim(), kana = r.Reading.trim();
    if (!term || /[^\p{Script=Han}\u3041-\u3096\u30A1-\u30FA\u30FC々〆ヶ]/u.test(term)) { dropped.push(`${term},${kana}`); continue; }
    if (allKana(term)) kana = term;
    let e;
    if (!allKana(kana)) { const c = byKeb.get(term) || []; if (c.length) { e = pick(c); kana = e.reb.find(x => !x.restr.length || x.restr.includes(term)).t; } }
    else if (allKana(term)) { const c = (byReb.get(kana) || []).filter(x => !x.keb.length || x.senses.some(s => s.misc.includes('uk'))); e = c.length ? pick(c) : (byReb.get(kana) || []).length ? pick(byReb.get(kana)) : null; }
    else { const c = (byKeb.get(term) || []).filter(x => x.reb.some(y => y.t === kana)); e = c.length ? pick(c) : null; }
    // Bản chép tanos cắt cụt chữ viết (お目に掛 + おめにかかる): lấy chữ viết JMdict bắt đầu bằng phần còn lại, cùng cách đọc.
    if (!e && allKana(kana) && !allKana(term)) {
      const c = (byReb.get(kana) || []).filter(x => x.keb.some(k => k.t.startsWith(term) && k.t !== term));
      if (c.length) { e = pick(c); term = e.keb.find(k => k.t.startsWith(term)).t; }
    }
    if (!e || !allKana(kana)) { dropped.push(`${term},${kana}`); continue; }
    const key = term + '|' + kana;
    if (seen.has(key) || have.has(key)) continue;
    seen.add(key);
    const first = e.senses[0];
    const pos = [...new Set(e.senses.slice(0, 3).flatMap(s => s.pos).map(posOf).filter(Boolean))];
    if (!pos.length) pos.push('n'); // thẻ chỉ có adj-no v.v. (không có loại tương ứng) thực chất là danh từ
    const trans = first.pos.includes('vt') ? 't' : first.pos.includes('vi') ? 'i' : '';
    const uk = isHan([...term].find(isHan) || '') && first.misc.includes('uk');
    const en = e.senses.slice(0, 2).map(s => s.gloss.slice(0, 3).join(', ')).join('; ');
    words.push({ term, kana, seq: e.seq, pos: pos.join(','), trans, uk, rank: priRank(e), en });
  }

  // --- nghĩa Việt từ viwiktionary: chỉ khi khớp cả chữ lẫn cách đọc ---
  const want = new Map(words.map(w => [w.term, []]));
  for await (const e of jsonl(S.file('kaikki-viwiktionary', 'raw-wiktextract-data.jsonl.gz'))) {
    if (e.lang_code !== 'ja' || !want.has(e.word)) continue;
    const kanas = new Set();
    for (const f of e.forms || []) { if (f.ruby) kanas.add(toHira(f.ruby.map(x => x[1]).join(''))); if (allKana(f.form || '')) kanas.add(toHira(f.form)); }
    for (const s of e.sounds || []) if (s.other && allKana(s.other)) kanas.add(toHira(s.other));
    if (allKana(e.word)) kanas.add(toHira(e.word));
    const glosses = (e.senses || []).filter(s => !(s.tags || []).includes('form-of')).flatMap(s => s.glosses || []).filter(g => !/^(Viết tắt|Dạng |Cách viết|Xem )/.test(g));
    if (glosses.length) want.get(e.word).push({ kanas, glosses });
  }
  const viOf = w => {
    const hit = want.get(w.term).find(x => x.kanas.has(toHira(w.kana)));
    if (!hit) return '';
    return hit.glosses.slice(0, 2).map(g => g.replace(/[.。]\s*$/, '').replace(/^\p{Lu}/u, c => c.toLowerCase()).trim()).filter(Boolean).join('; ');
  };

  // --- câu ví dụ Tatoeba: chỉ mục B (jpn_indices) cho biết câu dùng đúng từ nào ---
  const texts = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-jpn', 'jpn_sentences.tsv.bz2'))) {
    if (text && [...text].length <= MAX_EX && !/[A-Za-z0-9０-９Ａ-Ｚａ-ｚ\[\]{}|]/.test(text) && /[。？！」]$/.test(text)) texts.set(id, text);
  }
  const furi = new Map();
  for await (const [id, , script, , t] of tsv(S.extracted('tatoeba-jpn', 'jpn_transcriptions.tsv.bz2'))) if (script === 'Hrkt' && texts.has(id)) furi.set(id, t);
  const firstLink = async (file, keep) => { const out = new Map(); for await (const [a, b] of tsv(file)) if (keep(a) && (!out.has(a) || +b < +out.get(a))) out.set(a, b); return out; };
  const toVie = await firstLink(S.extracted('tatoeba-jpn', 'jpn-vie_links.tsv.bz2'), a => furi.has(a));
  const toEng = await firstLink(S.extracted('tatoeba-jpn', 'jpn-eng_links.tsv.bz2'), a => furi.has(a));
  const wantKey = new Map(words.map(w => [w.term, w]));
  const cands = new Map(words.map(w => [w.term + '|' + w.kana, []]));
  for await (const [id, , idx] of tsv(S.extracted('tatoeba-jpn', 'jpn_indices.tar.bz2', 'jpn_indices/jpn_indices.csv'))) {
    if (!furi.has(id) || !idx) continue;
    for (const tok of idx.split(' ')) {
      const m = /^([^([{~]+)(?:\(([^)]+)\))?(?:\[\d+\])?(?:\{([^}]+)\})?~?$/.exec(tok); if (!m) continue;
      const w = wantKey.get(m[1]);
      if (!w || (m[2] && toHira(m[2]) !== toHira(w.kana))) continue;
      cands.get(w.term + '|' + w.kana).push(id);
    }
  }
  // Furigana Tatoeba [漢字|かん|じ] -> cú pháp app {漢字|かん|じ}; trả về {furigana, chữ -> cách đọc} hoặc null.
  function ruby(text, t) {
    const groups = []; let plain = '';
    const re = /\[([^|\]]+)((?:\|[^|\]]*)+)\]|([^[]+)/g; let m;
    while ((m = re.exec(t))) {
      if (m[3]) { for (const c of m[3]) groups.push({ base: c, read: null }); plain += m[3]; continue; }
      const base = m[1], reads = m[2].slice(1).split('|');
      if (!reads.every(r => r && allKana(r))) return null;
      plain += base;
      if (reads.length === [...base].length) [...base].forEach((c, i) => groups.push({ base: c, read: reads[i] }));
      else groups.push({ base, read: reads.join('') });
    }
    if (plain !== text) return null;
    return { furigana: t.replace(/\[/g, '{').replace(/\]/g, '}'), groups };
  }
  // Cách đọc của đoạn [b, b+len) theo ruby; null khi đoạn cắt ngang một nhóm đọc gộp.
  function spanReading(groups, b, len) {
    let pos = 0, out = '';
    for (const g of groups) {
      const n = [...g.base].length, end = pos + n;
      if (end > b && pos < b + len) {
        if (pos < b || end > b + len) return null;
        out += g.read ?? g.base;
      }
      pos = end;
    }
    return out;
  }
  const fitsWord = (w, text, groups) => {
    // Qua cả hai luật: provenance.rs example_has_word (chữ, kana, phần trước okurigana) và
    // ja/validate.rs (chữ hoặc kana, có thể bỏ một kana cuối).
    const okuri = w.term.replace(/[\u3041-\u3096]+$/, '');
    const stem = s => (/[\u3041-\u3096]$/.test(s) && [...s].length > 1 ? [...s].slice(0, -1).join('') : s);
    if (![w.term, w.kana, okuri !== w.term && okuri].some(f => f && text.includes(f))) return false;
    if (![w.term, w.kana, stem(w.term), stem(w.kana)].some(f => text.includes(f))) return false;
    const b = text.indexOf(w.term);
    if (b < 0) return true;
    const r = spanReading(groups, [...text.slice(0, b)].length, [...w.term].length);
    if (r === null) return true;
    const rr = toHira(r), wk = toHira(w.kana), after = toHira(text.slice(b + w.term.length));
    return wk.startsWith(rr) && after.startsWith(wk.slice(rr.length));
  };
  const needVie = new Set(), needEng = new Set();
  for (const w of words) {
    const scored = [...new Set(cands.get(w.term + '|' + w.kana))].map(id => ({ id, len: [...texts.get(id)].length, vi: toVie.has(id) ? 0 : 1, en: toEng.has(id) ? 0 : 1 }))
      .sort((a, b) => a.vi - b.vi || a.en - b.en || Math.abs(a.len - 15) - Math.abs(b.len - 15) || +a.id - +b.id);
    for (const s of scored) {
      const r = ruby(texts.get(s.id), furi.get(s.id));
      if (!r || !fitsWord(w, texts.get(s.id), r.groups)) continue;
      w.ex = { id: s.id, ja: texts.get(s.id), furigana: r.furigana, vie: toVie.get(s.id) || '', eng: toEng.get(s.id) || '' };
      if (w.ex.vie) needVie.add(w.ex.vie); if (w.ex.eng) needEng.add(w.ex.eng);
      break;
    }
  }
  const vieText = new Map(), engText = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-vie', 'vie_sentences.tsv.bz2'))) if (needVie.has(id)) vieText.set(id, text);
  for await (const [id, , text] of tsv(S.extracted('tatoeba-eng', 'eng_sentences.tsv.bz2'))) if (needEng.has(id)) engText.set(id, text);

  // --- kanji: danh sách cấp này + mọi kanji trong từ cấp này (ứng viên Hán Việt) ---
  const kd = new Map();
  for await (const b of xmlBlocks(S.extracted('kanjidic2', 'kanjidic2.xml.gz'), 'character')) {
    const c = /<literal>(.*?)<\/literal>/.exec(b)[1];
    const all = t => [...b.matchAll(new RegExp(`<reading r_type="${t}">(.*?)</reading>`, 'g'))].map(m => m[1]);
    kd.set(c, {
      strokes: (/<stroke_count>(\d+)<\/stroke_count>/.exec(b) || [])[1] || '', radical: (/<rad_value rad_type="classical">(\d+)<\/rad_value>/.exec(b) || [])[1] || '',
      grade: (/<grade>(\d+)<\/grade>/.exec(b) || [])[1] || '', freq: (/<freq>(\d+)<\/freq>/.exec(b) || [])[1] || '',
      // Âm on có gạch nối là biến âm khi ghép (王 -ノウ), không phải âm đọc riêng.
      on: all('ja_on').filter(r => !r.includes('-')), kun: all('ja_kun'), hv: [...new Set(all('vietnam').map(hvStyle))], meaning: [...b.matchAll(/<meaning>(.*?)<\/meaning>/g)].map(m => decode(m[1])).slice(0, 3).join(', '),
    });
  }
  const listed = new Set(csv(S.file('jlpt-tanos', `n${level}_kanji.csv`)).map(r => r.Kanji.trim()).filter(Boolean));
  const kchars = [...new Set([...listed, ...words.flatMap(w => [...w.term].filter(c => isHan(c) && c !== '々'))])].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));

  const clean = s => (s || '').replace(/[\t\n\r]/g, ' ').trim();
  const out = {};
  out.words = `# JLPT N${level} (danh sách Jonathan Waller, tanos.co.uk), một dòng mỗi từ chưa có ở ${level === 3 ? 'N5–N4' : `N5–N${level + 1}`}. Sinh bằng scripts/ja/import_level.cjs --level ${level}; không sửa tay.\n`
    + '# Nguồn cố định: term, kana = jlpt-tanos (CC BY; cách đọc sửa theo JMdict khi bản chép lỗi); pos, trans, usually_kana, rank (thẻ tần suất), en = jmdict-e:<seq> (CC BY-SA 4.0; en chỉ để AI dịch, không xuất ra JSON);\n'
    + '# ex_ja, ex_furigana = tatoeba-jpn:<ex_id> (CC BY 2.0 FR, chọn qua chỉ mục B jpn_indices); ex_en = tatoeba-eng:<ex_en_id>, chỉ để AI dịch. Cột *_src ghi nguồn của cột đứng trước.\n'
    + '# term\tkana\tseq\tpos\ttrans\tusually_kana\trank\ten\tmeaning\tmeaning_src\tex_id\tex_ja\tex_furigana\tex_vi\tex_vi_src\tex_en_id\tex_en\n'
    + words.map(w => [w.term, w.kana, w.seq, w.pos, w.trans, w.uk ? '1' : '', w.rank, clean(w.en), clean(viOf(w)), viOf(w) ? 'kaikki-viwiktionary' : '',
      w.ex?.id || '', w.ex?.ja || '', w.ex?.furigana || '', clean(vieText.get(w.ex?.vie)), w.ex?.vie && vieText.has(w.ex.vie) ? `tatoeba-vie:${w.ex.vie}` : '',
      w.ex?.eng && engText.has(w.ex.eng) ? w.ex.eng : '', clean(engText.get(w.ex?.eng))].join('\t')).join('\n') + '\n';
  out.kanji = `# Kanji danh sách N${level} (listed=1) và kanji khác dùng trong từ N${level}. Sinh bằng scripts/ja/import_level.cjs --level ${level}; không sửa tay.\n`
    + '# Nguồn: listed = jlpt-tanos; strokes, radical (classical), grade, freq, on, kun, hv_cands (r_type=vietnam, đã đổi dấu về kiểu cũ), meaning_en = kanjidic2 (CC BY-SA 4.0; meaning_en chỉ để AI dịch).\n'
    + '# char\tlisted\tstrokes\tradical\tgrade\tfreq\ton\tkun\thv_cands\tmeaning_en\n'
    + kchars.map(c => { const k = kd.get(c) || { on: [], kun: [], hv: [] }; return [c, listed.has(c) ? '1' : '', k.strokes || '', k.radical || '', k.grade || '', k.freq || '', k.on.join(' '), k.kun.join(' '), k.hv.join(','), clean(k.meaning)].join('\t'); }).join('\n') + '\n';

  let stale = 0;
  for (const [k, content] of Object.entries(out)) {
    const f = path.join(outDir, OUT[k]);
    if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`scripts/ja/data/import/${OUT[k]} đã cũ`); stale++; } }
    else { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(f, content); }
  }
  if (stale) process.exit(1);
  const ex = words.filter(w => w.ex);
  console.log(JSON.stringify({ level, words: words.length, dropped, meaningVi: words.filter(viOf).length, pos: words.filter(w => w.pos).length, examples: ex.length, exampleVi: ex.filter(w => w.ex.vie && vieText.has(w.ex.vie)).length, exampleEn: ex.filter(w => w.ex.eng).length, kanji: kchars.length, listed: listed.size, kanjiNoHv: kchars.filter(c => !(kd.get(c) || { hv: [] }).hv.length).join('') }));
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
