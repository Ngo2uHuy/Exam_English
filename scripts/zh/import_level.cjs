#!/usr/bin/env node
// Trích từ và chữ của một cấp HSK mới (4 trở lên) từ local/sources/ vào scripts/zh/data/import/hsk<cấp>.tsv
// và hsk<cấp>_chars.tsv (commit). HSK1–3 vẫn đi qua extract_sources.cjs; build_lexicon.cjs dựng JSON từ hai file này.
//   --level N  cấp HSK (mặc định 4)
//   --check    sinh lại và so byte; máy thiếu nguồn thì chỉ kiểm file còn nguyên (chạy offline)
const { openSources, tsv, lines, xmlBlocks, csv } = require('../import/lib.cjs');
const { fs, path, dataDir, parseSyl, makeSyl, isHan, readTsv, segment } = require('./lib.cjs');

const args = process.argv.slice(2);
const check = args.includes('--check');
const level = +(args[args.indexOf('--level') + 1] || 4);
if (!(level >= 4 && level <= 7) || (args.includes('--level') && !args[args.indexOf('--level') + 1])) { console.error('--level phải 4..7'); process.exit(1); }
const outDir = path.join(dataDir, 'import');
const OUT = { words: `hsk${level}.tsv`, chars: `hsk${level}_chars.tsv` };
const NEED = ['hsk30-haruki', 'hsk30-ivankra', 'cvdict', 'unihan', 'kanjidic2', 'tatoeba-cmn', 'tatoeba-vie', 'tatoeba-eng'];
const MAX_EX = 40; // ký tự; câu dài hơn khó làm thẻ (LEVELS_PLAN §3.7 đo cùng ngưỡng)

const POSMAP = { 名: 'n', 动: 'v', 形: 'adj', 副: 'adv', 代: 'pron', 数: 'num', 数量: 'num', 量: 'mw', 介: 'prep', 连: 'conj', 助: 'part', 叹: 'interj', 拟声: 'onom', 前缀: 'part', 后缀: 'part' };
const TONE_MARKS = /[\u0300\u0301\u0303\u0309\u0323]/;
// KANJIDIC2 ghi dấu kiểu mới (hóa, thủy); kho dùng kiểu cũ (hoá, thuỷ) như hanviet.txt. Đổi chỗ dấu là chuẩn hóa cơ học.
function hvStyle(s) {
  const d = s.toLowerCase().normalize('NFD');
  const m = /^(.*?)(o|u)([\u0300\u0301\u0303\u0309\u0323])(a|e|y)$/.exec(d);
  if (m && !(m[2] === 'u' && /q$/.test(m[1]))) return (m[1] + m[2] + m[4] + m[3]).normalize('NFC');
  return d.normalize('NFC');
}

async function main() {
  const S = openSources();
  const missing = NEED.filter(id => !S.has(id));
  if (missing.length) {
    if (!check) throw new Error(`thiếu nguồn ${missing.join(', ')}: chạy node scripts/collect/collect.cjs --only ${missing[0]}`);
    for (const f of Object.values(OUT)) if (!fs.existsSync(path.join(outDir, f))) throw new Error(`thiếu scripts/zh/data/import/${f}`);
    console.log(`import_level: offline (thiếu ${missing.join(', ')}), bỏ qua đối chiếu nguồn`);
    return;
  }
  const syllSet = new Set(fs.readFileSync(path.join(dataDir, 'syllables.txt'), 'utf8').split('\n').filter(l => l && l[0] !== '#'));
  const readings = new Map(readTsv(path.join(dataDir, 'readings.tsv')).map(r => {
    const set = new Set(); for (const x of (r[1] || '').split(',').filter(Boolean)) { set.add(x); set.add(parseSyl(x).base); }
    return [r[0], set];
  }));

  // --- danh sách cấp 2025 ---
  const head = [], all = [];
  for await (const r of tsv(S.file('hsk30-haruki', 'syllabus2025_entries.tsv'))) { if (!head.length) { head.push(...r); continue; } all.push(r); }
  const col = n => head.indexOf(n);
  const lvOf = s => (s === '7-9' ? 7 : +s);
  const entries = all.filter(r => lvOf(r[col('level')]) === level).map(r => ({ idx: +r[col('index')], word: r[col('word')], pinyin: r[col('pinyin')], pos: r[col('pos')] }));
  const listed = new Set(all.map(r => r[col('word')]));
  const maxLen = Math.max(...[...listed].map(w => [...w].length));

  // --- ivankra: phồn thể và cấp 2021 (khớp như extract_sources.cjs) ---
  const byTerm = new Map();
  for (const r of csv(S.file('hsk30-ivankra', 'hsk30-expanded.csv'))) (byTerm.get(r.Simplified) || byTerm.set(r.Simplified, []).get(r.Simplified)).push({ trad: r.Traditional, py: r.Pinyin, pos: r.POS, lv: r.Level });
  const tradOf = new Map();
  for (const r of csv(S.file('hsk30-ivankra', 'hsk30-chars.csv'))) tradOf.set(r.Hanzi, r.Traditional.split('/').filter(Boolean));
  const flat = s => s.normalize('NFC').toLowerCase().replace(/[\s'’\-·]/g, '');
  const stripTone = s => [...flat(s)].map(c => parseSyl(c).base).join('');
  const IKPOS = { 名: 'N', 动: 'V', 形: 'Adj', 副: 'Adv', 代: 'Pron', 数: 'Num', 量: 'M', 介: 'Prep', 连: 'Conj', 助: 'Aux', 叹: 'Int', 前缀: 'Prefix', 后缀: 'Suffix', 拟声: 'Phonetic', 数量: 'Num' };

  // --- CVDICT: nghĩa Việt theo chữ giản + pinyin số ---
  const cv = new Map();
  for await (const l of lines(S.file('cvdict', 'CVDICT.u8'))) {
    const m = /^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/$/.exec(l); if (!m) continue;
    (cv.get(m[2]) || cv.set(m[2], []).get(m[2])).push({ trad: m[1], py: m[3], defs: m[4].split('/') });
  }
  const numbered = syl => syl.map(s => { const p = parseSyl(s); return (p.base === 'r' ? 'r' : p.base.replace('ü', 'u:')) + p.tone; }).join(' ');

  // --- Unihan: số nét, bộ, cách đọc, chữ phồn (để loại câu phồn thể) ---
  const uni = { kTotalStrokes: new Map(), kRSUnicode: new Map(), kSimplifiedVariant: new Map(), kVietnamese: new Map(), kZVariant: new Map(), kSemanticVariant: new Map() };
  for (const f of ['Unihan_IRGSources.txt', 'Unihan_Variants.txt', 'Unihan_Readings.txt']) {
    for await (const l of lines(S.extracted('unihan', 'Unihan.zip', `Unihan/${f}`))) {
      if (!l.startsWith('U+')) continue;
      const [cp, k, v] = l.split('\t');
      if (uni[k]) uni[k].set(String.fromCodePoint(parseInt(cp.slice(2), 16)), v);
    }
  }
  const cps = v => (v || '').split(' ').filter(Boolean).map(x => String.fromCodePoint(parseInt(x.replace(/<.*$/, '').slice(2), 16)));
  // Chữ phồn và biến thể (説 cho 說): KANJIDIC2 theo tự dạng Nhật.
  const variants = c => [c, ...cps(uni.kZVariant.get(c)), ...cps(uni.kSemanticVariant.get(c))];
  const tradOnly = c => { const v = uni.kSimplifiedVariant.get(c); return !!v && !v.split(' ').some(x => String.fromCodePoint(parseInt(x.slice(2), 16)) === c); };

  // --- KANJIDIC2: âm Hán Việt (r_type=vietnam) theo chữ phồn/Nhật ---
  const kd = new Map();
  for await (const b of xmlBlocks(S.extracted('kanjidic2', 'kanjidic2.xml.gz'), 'character')) {
    const c = /<literal>(.*?)<\/literal>/.exec(b)[1];
    const v = [...b.matchAll(/<reading r_type="vietnam">(.*?)<\/reading>/g)].map(m => hvStyle(m[1]));
    if (v.length) kd.set(c, [...new Set(v)]);
  }

  // --- từng mục ---
  const rows = [], termSyl = new Map();
  for (const e of entries) {
    const syl = segment(e.word, e.pinyin, syllSet, readings);
    if (!syl) throw new Error(`không tách được âm tiết: ${e.word} ${e.pinyin}`);
    const chars = [...e.word];
    const fixed = syl.map((s, i) => {
      const p = parseSyl(s);
      if (chars[i] === '不' && p.base === 'bu') return makeSyl('bu', 4);
      if (chars[i] === '一' && p.base === 'yi') return makeSyl('yi', 1);
      return s;
    });
    const tags = [...new Set((e.pos.match(/数量|前缀|后缀|拟声|[名动形副代数量介连助叹]/g) || []).map(t => POSMAP[t]))];
    const cands = byTerm.get(e.word) || [];
    let m = cands.filter(c => flat(c.py) === flat(e.pinyin));
    if (!m.length) m = cands.filter(c => stripTone(c.py) === stripTone(e.pinyin));
    if (m.length > 1) {
      const want = new Set((e.pos.match(/名|动|形|副|代|数量|数|量|介|连|助|叹|前缀|后缀|拟声/g) || []).map(p => IKPOS[p]));
      const f = m.filter(c => c.pos.split('/').some(p => want.has(p)));
      if (f.length) m = f;
    }
    let trad, tradSrc, lv21 = '';
    if (m.length) { trad = m[0].trad.split('|')[0]; tradSrc = 'hsk30-ivankra'; lv21 = String(Math.min(...m.map(c => lvOf(c.lv)))); }
    else { trad = chars.map(c => { const t = tradOf.get(c); return t && t.length === 1 ? t[0] : c; }).join(''); tradSrc = 'auto'; }
    // Nghĩa: mục CVDICT cùng pinyin (chữ thường trước: chữ hoa là tên riêng), ưu tiên mục có cùng chữ phồn.
    const want = numbered(fixed).toLowerCase();
    const bare = p => p.toLowerCase().replace(/[1-5]/g, '').replace(/\ber\b/g, 'r');
    const agree = p => { const a = p.toLowerCase().split(' '), b = want.split(' '); return a.filter((x, i) => x === b[i]).length; };
    let pool = (cv.get(e.word) || []).filter(x => x.py.toLowerCase() === want);
    if (!pool.length) pool = (cv.get(e.word) || []).filter(x => bare(x.py) === bare(want)).sort((a, b) => agree(b.py) - agree(a.py));
    const ranked = [...pool.filter(x => x.py === x.py.toLowerCase()), ...pool.filter(x => x.py !== x.py.toLowerCase())];
    const best = ranked.find(x => x.trad === trad) || ranked[0];
    // Bỏ mục lượng từ (LT:/CL:), biến thể, họ; bỏ chú thích tham chiếu chữ Hán kèm pinyin: chỉ cắt, không viết lại.
    const defs = best ? best.defs.map(d => d.replace(/\s*\([^()]*\[[^\]]*\][^()]*\)/g, '').replace(/\S*\|(\S+?)\[[^\]]*\]/g, '$1').replace(/(\S+?)\[[a-zA-Z0-9: ]+\]/g, '$1').trim())
      .filter(d => d && !/^(CL:|LT:|biến thể|họ |xem |viết tắt của)/i.test(d) && !/[\[\]|]/.test(d)) : [];
    rows.push({ idx: e.idx, term: e.word, syl: fixed, pos: tags.join(','), posSrc: tags.length ? 'hsk30-haruki' : '', trad: trad !== e.word ? trad : '', tradSrc: trad !== e.word ? tradSrc : '', lv21, meaning: defs.slice(0, 3).join('; '), meaningSrc: defs.length ? 'cvdict' : '' });
    termSyl.set(e.word, fixed);
  }

  // --- câu ví dụ Tatoeba ---
  // Tatoeba chỉ sinh bản chuyển Hant cho câu gốc giản thể; thêm lớp lọc Unihan cho câu lẫn chữ phồn.
  const trans = new Map(), simplified = new Set();
  for await (const [id, , script, , t] of tsv(S.extracted('tatoeba-cmn', 'cmn_transcriptions.tsv.bz2'))) {
    if (script === 'Latn') trans.set(id, t); else if (script === 'Hant') simplified.add(id);
  }
  const sentences = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-cmn', 'cmn_sentences.tsv.bz2'))) {
    if (!simplified.has(id) || !trans.has(id) || [...text].length > MAX_EX || /[A-Za-z0-9０-９]/.test(text) || [...text].some(tradOnly)) continue;
    sentences.set(id, text);
  }
  const firstLink = async (file, keep) => {
    const out = new Map();
    for await (const [a, b] of tsv(file)) if (keep(a) && (!out.has(a) || +b < +out.get(a))) out.set(a, b);
    return out;
  };
  const toVie = await firstLink(S.extracted('tatoeba-cmn', 'cmn-vie_links.tsv.bz2'), a => trans.has(a));
  const toEng = await firstLink(S.extracted('tatoeba-cmn', 'cmn-eng_links.tsv.bz2'), a => trans.has(a));

  // Pinyin số của Tatoeba -> có dấu; trả về [âm tiết] khớp từng chữ Hán và câu pinyin hiển thị.
  function pinyinOf(text, t) {
    const han = [...text].filter(isHan);
    const words = [], syls = [], wid = [];
    for (const raw of t.trim().split(/\s+/)) {
      const [, lead, tok, tail] = /^([^A-Za-z]*)(.*?)([^A-Za-z0-9]*)$/.exec(raw);
      if (lead && words.length) words[words.length - 1] += lead.replace(/['"]/g, '');
      if (!tok) { if (tail && words.length) words[words.length - 1] += tail.replace(/['"]/g, ''); continue; }
      const parts = [...tok.matchAll(/([A-Za-zü:]+?)([1-5])/g)];
      if (!parts.length || parts.map(p => p[0]).join('') !== tok) return null;
      let w = '';
      for (const [, raw, tone] of parts) {
        const cap = /^[A-Z]/.test(raw), base = raw.toLowerCase().replace('u:', 'ü').replace('v', 'ü');
        if (base !== 'r' && !syllSet.has(base)) return null;
        let s = makeSyl(base, +tone);
        if (w && base !== 'r' && /^[aeo]/.test(base)) s = "'" + s;
        if (cap) s = s[0].toUpperCase() + s.slice(1);
        w += s; syls.push(base === 'r' ? 'r' : makeSyl(base, +tone)); wid.push(words.length);
      }
      words.push(w + tail.replace(/['"]/g, ''));
    }
    if (syls.length !== han.length) return null;
    // Cách đọc của chữ phải có trong bảng readings (như alignPinyin của build_lexicon).
    for (let i = 0; i < han.length; i++) {
      const rd = readings.get(han[i]), p = parseSyl(syls[i]);
      if (han[i] === '儿' && syls[i] === 'r') continue;
      if (!rd || (han[i] === '一' && p.base === 'yi') || (han[i] === '不' && p.base === 'bu')) continue;
      if (!rd.has(syls[i]) && !(p.tone === 5 && rd.has(p.base))) return null;
    }
    const s = words.join(' ');
    return { syls, wid, han, text: s[0].toUpperCase() + s.slice(1) };
  }
  // Có lần xuất hiện của từ không nằm trong một từ dài hơn của danh sách HSK, đọc đúng như mục từ (luật 4 §4.7).
  function fits(term, text, py) {
    const cs = [...text], t = [...term], syl = termSyl.get(term);
    const hanIdx = []; let k = 0; for (const c of cs) hanIdx.push(isHan(c) ? k++ : -1);
    for (let i = 0; i + t.length <= cs.length; i++) {
      if (cs.slice(i, i + t.length).join('') !== term) continue;
      const end = i + t.length;
      let masked = false;
      for (let s = Math.max(0, i - maxLen); s <= i && !masked; s++) for (let e = end; e <= Math.min(cs.length, s + maxLen); e++) if (e - s > t.length && listed.has(cs.slice(s, e).join(''))) { masked = true; break; }
      if (masked) continue;
      // Pinyin Tatoeba gộp âm tiết theo từ: chữ dính vào từ dài hơn (汤 trong 汤姆 Tāngmǔ) là từ khác.
      const a = hanIdx[i], b = hanIdx[end - 1], wid = py.wid;
      if ((a > 0 && wid[a - 1] === wid[a]) || (b + 1 < wid.length && wid[b + 1] === wid[b])) continue;
      const ok = t.every((c, j) => {
        if (!isHan(c)) return true;
        const a = parseSyl(syl[j]), b = parseSyl(py.syls[hanIdx[i + j]]);
        if (a.base !== b.base && !(c === '儿' && py.syls[hanIdx[i + j]] === 'r')) return false;
        return a.tone === b.tone || a.tone === 5 || b.tone === 5 || c === '一' || c === '不';
      });
      if (ok) return true;
    }
    return false;
  }
  const freq = new Map(rows.map(r => [r.term, 0]));
  const cand = new Map(rows.map(r => [r.term, []]));
  for (const [id, text] of sentences) {
    for (const r of rows) {
      if (!text.includes(r.term)) continue;
      freq.set(r.term, freq.get(r.term) + 1);
      cand.get(r.term).push(id);
    }
  }
  // Ưu tiên câu có bản Việt, rồi câu có bản Anh (để AI dịch), rồi độ dài gần 12 chữ, rồi id nhỏ.
  const chosen = new Map(), needEng = new Set(), needVie = new Set();
  for (const r of rows) {
    if (chosen.has(r.term)) { r.ex = chosen.get(r.term); continue; }
    const scored = cand.get(r.term).map(id => ({ id, len: [...sentences.get(id)].length, vi: toVie.has(id) ? 0 : 1, en: toEng.has(id) ? 0 : 1 }))
      .sort((a, b) => a.vi - b.vi || a.en - b.en || Math.abs(a.len - 12) - Math.abs(b.len - 12) || +a.id - +b.id);
    for (const s of scored) {
      const py = pinyinOf(sentences.get(s.id), trans.get(s.id));
      if (!py || !fits(r.term, sentences.get(s.id), py)) continue;
      r.ex = { id: s.id, zh: sentences.get(s.id), pinyin: py.text, vie: toVie.get(s.id) || '', eng: toEng.get(s.id) || '' };
      if (r.ex.vie) needVie.add(r.ex.vie); if (r.ex.eng) needEng.add(r.ex.eng);
      break;
    }
    chosen.set(r.term, r.ex);
  }
  const vieText = new Map(), engText = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-vie', 'vie_sentences.tsv.bz2'))) if (needVie.has(id)) vieText.set(id, text);
  for await (const [id, , text] of tsv(S.extracted('tatoeba-eng', 'eng_sentences.tsv.bz2'))) if (needEng.has(id)) engText.set(id, text);

  const clean = s => (s || '').replace(/[\t\n\r]/g, ' ').trim();
  const out = {};
  out.words = `# HSK${level} (đại cương 2025), một dòng mỗi mục. Sinh bằng scripts/zh/import_level.cjs --level ${level}; không sửa tay.\n`
    + '# Nguồn cố định: term, pinyin, idx = hsk30-haruki (MIT); hsk2021 = hsk30-ivankra (MIT); ex_zh = tatoeba-cmn:<ex_id> (CC BY 2.0 FR), ex_pinyin từ bản phiên âm Tatoeba của câu đó; ex_en = tatoeba-eng:<ex_en_id>, chỉ để AI dịch, không xuất ra JSON.\n'
    + '# Cột *_src ghi nguồn của cột đứng trước; trống nghĩa là chưa có giá trị.\n'
    + '# idx\tterm\tpinyin\tpos\tpos_src\ttrad\ttrad_src\thsk2021\tmeaning\tmeaning_src\tfreq\tex_id\tex_zh\tex_pinyin\tex_vi\tex_vi_src\tex_en_id\tex_en\n'
    + rows.map(r => [r.idx, r.term, r.syl.join(' '), r.pos, r.posSrc, r.trad, r.tradSrc, r.lv21, clean(r.meaning), r.meaningSrc, freq.get(r.term),
      r.ex?.id || '', r.ex?.zh || '', r.ex?.pinyin || '', clean(vieText.get(r.ex?.vie)), r.ex?.vie && vieText.has(r.ex.vie) ? `tatoeba-vie:${r.ex.vie}` : '',
      r.ex?.eng && engText.has(r.ex.eng) ? r.ex.eng : '', clean(engText.get(r.ex?.eng))].join('\t')).join('\n') + '\n';

  // --- chữ của các từ cấp này: số nét, bộ (Unihan), phồn (ivankra), cấp chữ (haruki), Hán Việt ứng viên ---
  const charLv = new Map(), writeLv = new Map();
  for await (const r of tsv(S.file('hsk30-haruki', 'syllabus2025_chars.tsv'))) if (r[1] !== 'level') charLv.set(r[0], lvOf(r[1]));
  for await (const r of tsv(S.file('hsk30-haruki', 'syllabus2025_writing_chars.tsv'))) if (r[1] !== 'level') writeLv.set(r[0], lvOf(r[1]));
  const chars = [...new Set(rows.flatMap(r => [...r.term]).filter(isHan))].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  const crow = chars.map(c => {
    const trad = (tradOf.get(c) || []).filter(t => t !== c);
    const k = [c, ...trad, ...(tradOf.get(c) || [])].flatMap(variants).map(t => kd.get(t)).find(Boolean);
    const viet = (uni.kVietnamese.get(c) || '').split(' ').filter(Boolean).map(hvStyle);
    const [hv, hvSrc] = k ? [k.join(','), 'kanjidic2'] : viet.length ? [viet.join(','), 'unihan'] : ['', ''];
    return [c, (uni.kTotalStrokes.get(c) || '').split(' ')[0], (uni.kRSUnicode.get(c) || '').split(' ')[0].replace(/'/g, '').split('.')[0], trad.join(','), charLv.get(c) || '', writeLv.get(c) || '', hv, hvSrc];
  });
  out.chars = `# Chữ dùng trong từ HSK${level}. Sinh bằng scripts/zh/import_level.cjs --level ${level}; không sửa tay.\n`
    + '# Nguồn: strokes, radical = unihan (kTotalStrokes, kRSUnicode); trad = hsk30-ivankra; hsk_read, hsk_write = hsk30-haruki; hv_cands = các âm Hán Việt theo hv_src (kanjidic2 r_type=vietnam qua chữ phồn, nếu không có thì unihan kVietnamese), đã đổi dấu về kiểu cũ (hoá, thuỷ).\n'
    + '# char\tstrokes\tradical\ttrad\thsk_read\thsk_write\thv_cands\thv_src\n' + crow.map(r => r.join('\t')).join('\n') + '\n';

  let stale = 0;
  for (const [k, content] of Object.entries(out)) {
    const f = path.join(outDir, OUT[k]);
    if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`scripts/zh/data/import/${OUT[k]} đã cũ`); stale++; } }
    else { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(f, content); }
  }
  if (stale) process.exit(1);
  const withEx = rows.filter(r => r.ex);
  console.log(JSON.stringify({ level, words: rows.length, meaning: rows.filter(r => r.meaningSrc).length, pos: rows.filter(r => r.posSrc).length, examples: withEx.length, exampleVi: withEx.filter(r => r.ex.vie && vieText.has(r.ex.vie)).length, exampleEn: withEx.filter(r => r.ex.eng).length, chars: crow.length, hvKanjidic: crow.filter(r => r[7] === 'kanjidic2').length, hvNone: crow.filter(r => !r[7]).length }));
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
