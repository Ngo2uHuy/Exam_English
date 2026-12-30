#!/usr/bin/env node
// Sinh content/grammar/irregular_verbs.json từ authoring/irregular_verbs.txt (danh sách, dạng từ, nhóm)
// + authoring/irregular_fill.txt (base|field|value, AI soạn chỗ nguồn thiếu hoặc kém)
// + data/import/irregular.tsv (trích từ local/sources: hạng NGSL, nghĩa và xác nhận dạng từ của NGSL/Wiktionary, câu Tatoeba).
//   --check  sinh lại và so byte; máy thiếu nguồn thì dựng từ tsv đã commit (chạy offline)
const { fs, path, root, openSources, tsv, jsonl, csv } = require('../import/lib.cjs');

const check = process.argv.includes('--check');
const rel = p => path.relative(root, p).replaceAll('\\', '/');
const listFile = path.join(__dirname, 'authoring/irregular_verbs.txt');
const fillFile = path.join(__dirname, 'authoring/irregular_fill.txt');
const tsvFile = path.join(__dirname, 'data/import/irregular.tsv');
const outFile = path.join(root, 'content/grammar/irregular_verbs.json');
const NEED = ['ngsl', 'kaikki-viwiktionary', 'tatoeba-eng', 'tatoeba-vie'];
const GROUPS = [
  ['aaa', 'AAA · cut – cut – cut', 'Ba dạng giống hệt nhau. Nhìn trợ động từ và trạng từ thời gian để biết câu đang ở thì nào; read viết giống nhau nhưng V2/V3 đọc là /red/.'],
  ['abb-ought', 'ABB · -ought / -aught', 'V2 và V3 giống nhau, kết thúc bằng -ought hoặc -aught: buy – bought – bought, teach – taught – taught.'],
  ['abb-td', 'ABB · đuôi -t / -d', 'V2 và V3 giống nhau, thêm hoặc đổi sang -t/-d: send – sent – sent, make – made – made. Một số từ có thêm dạng -ed đều đặn (learnt/learned).'],
  ['abb-vowel', 'ABB · đổi nguyên âm', 'V2 và V3 giống nhau, chủ yếu đổi nguyên âm giữa từ: find – found – found, sit – sat – sat.'],
  ['aba', 'ABA · come – came – come', 'V3 quay về đúng dạng nguyên mẫu; chỉ V2 khác: run – ran – run.'],
  ['abc-iau', 'ABC · i – a – u', 'Nguyên âm đổi theo chuỗi i → a → u: sing – sang – sung. V2 có a, V3 có u.'],
  ['abc-en', 'ABC · V3 đuôi -n/-en', 'Ba dạng khác nhau (hoặc V2 đều), V3 kết thúc bằng -n/-en: take – took – taken, know – knew – known.'],
  ['other', 'Khác · học thuộc riêng', 'Các động từ không theo mẫu trên, lại rất hay gặp: be, do, go, lie, bear.'],
];
const errors = [];
const fail = m => errors.push(m);
const lines = f => fs.readFileSync(f, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => l.split('|'));

const verbs = lines(listFile).map(([base, past, pp, group]) => ({ base, past: past.split('/'), participle: pp.split('/'), group }));
const byBase = new Map(verbs.map(v => [v.base, v]));
if (byBase.size !== verbs.length) fail('authoring/irregular_verbs.txt: trùng base');

const FILLABLE = ['meaning_vi', 'example_en', 'example_vi'];
const fills = new Map();
for (const [base, field, value] of lines(fillFile)) {
  if (!byBase.has(base) || !FILLABLE.includes(field) || !value?.trim()) fail(`irregular_fill.txt: dòng sai ${base}|${field}`);
  else if (fills.has(`${base}|${field}`)) fail(`irregular_fill.txt: trùng ${base}|${field}`);
  else fills.set(`${base}|${field}`, value.trim());
}

// Người học phổ thông: bỏ câu tục, tình dục, bạo lực, ma tuý.
const ADULT = /\b(sex|sexual|sexy|orgasm|penis|vagina|porn|naked|nude|rape|raped|suicide|drugs?|cocaine|heroin|fuck|shit|damn|bitch|whore|slut|bastard|kill|killed|murder|die|died|dead|blood|drunk|beer|wine|gun|masturbat\w*|kiss\w*|homosexual\w*)\b/i;
// Câu phải cho thấy rõ đang dùng V2/V3: chủ ngữ đại từ đứng ngay trước (V2) hoặc trợ động từ (V3).
const SUBJECT = new Set(['i', 'he', 'she', 'we', 'they', 'you', 'it', 'tom', 'mary']);
const AUX = new Set(['have', 'has', 'had', 'was', 'were', 'been', 'is', 'are', "i've", "we've", "they've", "you've", "i'd", "haven't", "hasn't", "hadn't", "wasn't", "weren't"]);
const HAVE = new Set(['have', 'has', 'had', "i've", "we've", "they've", "you've", "haven't", "hasn't", "hadn't"]);
const ADVERB = new Set(['already', 'just', 'never', 'ever', 'not', 'finally', 'almost', 'also', 'recently']);
const PAST_TIME = /\b(yesterday|ago|last (night|week|month|year))\b/i;

function useOf(toks, i, v, text) {
  const form = toks[i].toLowerCase(), isPast = v.past.includes(form), isPp = v.participle.includes(form);
  if (!isPast && !isPp) return null;
  let k = i - 1;
  while (k >= 0 && ADVERB.has(toks[k].toLowerCase())) k--;
  const prev = (toks[k] || '').toLowerCase();
  // Dạng trùng nguyên mẫu (cut, come) chỉ nhận khi ngữ cảnh chắc chắn là quá khứ/hoàn thành.
  if (form === v.base) {
    if (isPp && HAVE.has(prev)) return 'participle';
    return isPast && PAST_TIME.test(text) && SUBJECT.has(prev) ? 'past' : null;
  }
  if (isPp && AUX.has(prev)) return 'participle';
  return isPast && SUBJECT.has(prev) && !(v.base === 'be' && i === toks.length - 1) ? 'past' : null;
}

async function extract(S) {
  const rank = new Map(csv(S.file('ngsl', 'NGSL_12_stats.csv')).map(r => [r.Lemma.toLowerCase(), +r['SFI Rank']]));
  // Bảng biến tố của NGSL xác nhận một dạng thuộc đúng từ đó (dạng trùng nguyên mẫu thì không xác nhận được gì).
  const inflected = new Map(fs.readFileSync(S.file('ngsl', 'NGSL_12_lemmatized_for_teaching.csv'), 'utf8').split(/\r?\n/).map(l => l.toLowerCase().split(',').map(x => x.trim()).filter(Boolean)).map(r => [r[0], new Set(r.slice(1))]));
  const glosses = new Map(), formOf = new Map();
  const forms = new Set(verbs.flatMap(v => [...v.past, ...v.participle]));
  for await (const e of jsonl(S.file('kaikki-viwiktionary', 'raw-wiktextract-data.jsonl.gz'))) {
    if (e.lang_code !== 'en' || e.pos !== 'verb') continue;
    for (const s of e.senses || []) {
      const g = (s.glosses || [])[0] || '';
      if (/quá khứ|phân từ/i.test(g)) {
        const bases = [...(s.form_of || []).map(f => f.word), ...(g.toLowerCase().match(/[a-z]+/g) || [])];
        if (forms.has(e.word)) (formOf.get(e.word) || formOf.set(e.word, new Set()).get(e.word)).add(`${/quá khứ/i.test(g) ? 'past' : ''}${/phân từ/i.test(g) ? '+participle' : ''}|${bases.join(',')}`);
      } else if (byBase.has(e.word) && g) (glosses.get(e.word) || glosses.set(e.word, []).get(e.word)).push(g);
    }
  }
  const verified = (v, slot) => v[slot].every(f => [...formOf.get(f) || []].some(x => { const [kinds, bases] = x.split('|'); return kinds.includes(slot) && bases.split(',').includes(v.base); }));

  const source = (v, slot) => verified(v, slot) ? `kaikki-viwiktionary:${v[slot][0]}` : v[slot].every(f => f !== v.base && inflected.get(v.base)?.has(f)) ? 'ngsl' : '';

  const toVie = new Map();
  for await (const [a, b] of tsv(S.extracted('tatoeba-eng', 'eng-vie_links.tsv.bz2'))) if (!toVie.has(a) || +b < +toVie.get(a)) toVie.set(a, b);
  const byForm = new Map();
  for (const v of verbs) for (const f of new Set([...v.past, ...v.participle])) (byForm.get(f) || byForm.set(f, []).get(f)).push(v);
  const best = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-eng', 'eng_sentences.tsv.bz2'))) {
    if (!toVie.has(id) || !/^[A-Z][^"]*[.?!]$/.test(text) || /\d/.test(text) || ADULT.test(text)) continue;
    const toks = text.split(/[^\p{L}'-]+/u).filter(Boolean);
    if (toks.length < 4 || toks.length > 12) continue;
    toks.forEach((t, i) => {
      for (const v of byForm.get(t.toLowerCase()) || []) {
        const use = useOf(toks, i, v, text);
        // Một dạng lặp hai lần làm câu điền chỗ trống mơ hồ.
        if (!use || toks.filter(x => x.toLowerCase() === t.toLowerCase()).length > 1) continue;
        const score = [Math.abs(toks.length - 7), +id];
        const old = best.get(v.base);
        if (!old || score[0] < old.score[0] || (score[0] === old.score[0] && score[1] < old.score[1])) best.set(v.base, { id, text, form: t.toLowerCase(), score });
      }
    });
  }
  const need = new Set([...best.values()].map(x => toVie.get(x.id))), vie = new Map();
  for await (const [id, , text] of tsv(S.extracted('tatoeba-vie', 'vie_sentences.tsv.bz2'))) if (need.has(id)) vie.set(id, text);
  const clean = s => String(s || '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const meaning = list => {
    const out = [];
    for (let g of list || []) {
      g = clean(g).replace(/\s*\(\s*\.\.\.\s*\)|\s*\.\.\./g, '').replace(/[.;:,\s]+$/, '');
      g = g.charAt(0).toLowerCase() + g.slice(1);
      if (out.length && out.join('; ').length + g.length > 60) break;
      out.push(g);
      if (out.length === 2) break;
    }
    return out.join('; ');
  };
  return '# Sinh bằng scripts/en/build_irregular.cjs từ ngsl, kaikki-viwiktionary (CC BY-SA 4.0), tatoeba-eng, tatoeba-vie (CC BY 2.0 FR).\n'
    + '# base\tngsl_rank\tmeaning\tpast_src\tparticiple_src\tex_id\tex_form\tex_en\tex_vi_id\tex_vi\n'
    + verbs.map(v => {
      const x = best.get(v.base), vid = x && toVie.get(x.id), vi = vid && vie.get(vid);
      return [v.base, rank.get(v.base) || '', meaning(glosses.get(v.base)), source(v, 'past'), source(v, 'participle'),
        vi ? x.id : '', vi ? x.form : '', vi ? clean(x.text) : '', vi ? vid : '', vi ? clean(vi) : ''].join('\t');
    }).join('\n') + '\n';
}

function build(table) {
  const rows = new Map(table.split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t')).map(r => [r[0], r]));
  let next = Math.max(0, ...[...rows.values()].map(r => +r[1] || 0));
  const out = verbs.map(v => {
    const r = rows.get(v.base);
    if (!r) { fail(`data/import/irregular.tsv thiếu ${v.base}: chạy lại khi có local/sources`); return null; }
    const [, ngsl, gloss, pastSrc, ppSrc, exId, exForm, exText, viId, exVi] = r;
    const src = { base: ngsl ? 'ngsl' : 'ai', group: 'ai', past: pastSrc || 'ai', participle: ppSrc || 'ai', rank: ngsl ? 'ngsl' : 'auto' };
    const meaningFill = fills.get(`${v.base}|meaning_vi`);
    const meaning_vi = meaningFill || gloss;
    src.meaning_vi = meaningFill || !gloss ? 'ai' : `kaikki-viwiktionary:${v.base}`;
    const ownEn = fills.get(`${v.base}|example_en`), ownVi = fills.get(`${v.base}|example_vi`);
    const example_en = ownEn || exText, example_vi = ownEn ? ownVi : exVi;
    src.example_en = ownEn ? 'ai' : `tatoeba-eng:${exId}`;
    src.example_vi = ownEn ? 'ai' : `tatoeba-vie:${viId}`;
    // Ô trống của câu AI đánh dấu bằng [dạng]; câu Tatoeba đã biết dạng khi trích.
    const marked = /\[([^\]]+)\]/.exec(example_en || '');
    const example_form = marked ? marked[1] : ownEn ? '' : exForm;
    if (!meaning_vi || !example_en || !example_vi || !example_form) fail(`${v.base}: thiếu nghĩa/câu ví dụ, thêm vào authoring/irregular_fill.txt`);
    if (example_form && ![...v.past, ...v.participle].includes(example_form)) fail(`${v.base}: ô trống '${example_form}' không phải V2/V3`);
    return {
      id: `irr:${v.base}`, base: v.base, past: v.past, participle: v.participle, group: v.group,
      rank: +ngsl || ++next, meaning_vi, example_en: (example_en || '').replace(/[[\]]/g, ''), example_form, example_vi,
      src: Object.fromEntries(Object.entries(src).sort(([a], [b]) => (a < b ? -1 : 1))), status: 'draft',
    };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank);
  const irregular_groups = GROUPS.map(([id, name_vi, rule_vi], i) => ({ id, name_vi, rule_vi, order: i + 1, src: { name_vi: 'ai', rule_vi: 'ai' }, status: 'draft' }));
  for (const v of out) if (!GROUPS.some(g => g[0] === v.group)) fail(`${v.base}: nhóm lạ ${v.group}`);
  return { out, json: JSON.stringify({
    _provenance: { note_vi: 'Sinh bằng scripts/en/build_irregular.cjs. Hạng và đối chiếu biến tố: NGSL (CC BY-SA 4.0). Nghĩa và xác nhận dạng từ: Wiktionary tiếng Việt qua kaikki.org (CC BY-SA 4.0). Câu ví dụ: Tatoeba (CC BY 2.0 FR). Trường src = ai do AI soạn, chờ rà. Tệp phát hành theo CC BY-SA 4.0.' },
    irregular_groups, irregular_verbs: out,
  }, null, 1) + '\n' };
}

function emit(file, content) {
  if (!check) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }
  else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) fail(`${rel(file)} đã cũ`);
}

async function main() {
  const S = openSources(), missing = NEED.filter(id => !S.has(id));
  if (missing.length && !check) throw new Error(`thiếu nguồn ${missing.join(', ')}: chạy node scripts/collect/collect.cjs --only ${missing[0]}`);
  const table = missing.length ? fs.readFileSync(tsvFile, 'utf8') : await extract(S);
  if (!missing.length) emit(tsvFile, table);
  const { out, json } = build(table);
  if (!errors.length) emit(outFile, json);
  if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
  const ai = {};
  for (const v of out) for (const [k, s] of Object.entries(v.src)) ai[k] = (ai[k] || 0) + (s === 'ai');
  console.log(JSON.stringify({ verbs: out.length, ai }));
}
main().catch(e => { console.error(e.message); process.exit(1); });
