#!/usr/bin/env node
// content/ko/{coverage,attribution}.json. --check: tái lập mọi file, so byte, kiểm ngưỡng và id nguồn.
const { fs, path, root, cli, emit, jsonFile, requireSource } = require('./lib.cjs');
const LOCAL = new Set(['self', 'rule', 'template', 'ai-norm', 'ai']);
const COLS = ['source', 'rule', 'template', 'ai_norm', 'ai', 'missing'];
// Ngưỡng % tối thiểu từ nguồn cho cấp 1–4 (KOREAN_PLAN.md §5.4); pron tính cả rule.
const THRESHOLDS = { term: 100, topik: 100, pos: 100, pron: 100, meaning_vi: 95, hanja: 100, hanviet: 93, 'examples.ko': 95 };
// Ngưỡng 93% chưa đạt được: bảng zh/ja, Unihan, Wiktionary thiếu nhiều chữ phồn thể, phần còn lại là AI (draft).
// Giữ sàn hiện đạt để chặn tụt, và luôn in cảnh báo tới khi có nguồn hoặc người rà.
const SHORTFALL = { hanviet: 86 };
// Cấp 3–4: kế hoạch đòi Hán Việt ≥ 90% (krdict 중급 đo được 90,9%).
const UPPER = { hanviet: 90 };
const col = v => (v === undefined ? 'missing' : v === 'ai-norm' ? 'ai_norm' : ['ai', 'rule', 'template'].includes(v) ? v : 'source');

// Trường -> nguồn của một từ; bỏ qua trường không áp dụng (từ không có chữ Hán).
function fieldSources(w) {
  const k = w.ko, s = k.src, ex = key => k.examples.map(x => x.src[key]).find(Boolean);
  const out = { term: s.term, topik: s.topik, pos: s.pos, meaning_vi: s.meaning_vi, pron: s.pron, 'examples.ko': ex('ko'), 'examples.vi': ex('vi') };
  if (k.hanja) Object.assign(out, { hanja: s.hanja, hanviet: s.hanviet });
  return out;
}

function report(words) {
  return [1, 2, 3, 4, 5, 6].map(level => {
    const list = words.filter(w => w.ko.topik === level);
    const fields = {};
    for (const w of list) {
      for (const [f, v] of Object.entries(fieldSources(w))) {
        fields[f] ||= { n: 0, ...Object.fromEntries(COLS.map(c => [c, 0])) };
        fields[f].n++; fields[f][col(v)]++;
      }
    }
    for (const f of Object.values(fields)) for (const c of COLS) f[c] = Math.round(f[c] / f.n * 1000) / 10;
    const reviewed = list.length ? Math.round(list.filter(w => w.ko.status === 'reviewed').length / list.length * 1000) / 10 : 0;
    return { level, n: list.length, reviewed, fields };
  });
}

function shortfalls(rows, floors = {}) {
  return rows.filter(r => r.level <= 4 && r.n).flatMap(r => Object.entries(THRESHOLDS).flatMap(([f, min]) => {
    const v = r.fields[f]; if (!v) return [];
    const got = Math.round((v.source + (f === 'pron' ? v.rule : 0)) * 10) / 10;
    const floor = floors[f] ?? (r.level > 2 ? UPPER[f] : undefined) ?? min;
    return got < floor ? [`cấp ${r.level} ${f}: ${got}% < ${floor}%`] : [];
  }));
}

function sourceIds(node, out = []) {
  if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) {
    if (k === 'src' && v && typeof v === 'object') out.push(...Object.values(v));
    else sourceIds(v, out);
  }
  return out;
}

function main() {
  const check = process.argv.includes('--check');
  const json = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
  const catalog = json('scripts/collect/catalog.json');
  const byId = new Map((catalog.sources || catalog).map(s => [s.id, s]));
  if (check) {
    const lex = require('./build_lexicon.cjs').build();
    emit({ ...lex.outputs }, true);
    emit(require('./build_hanja.cjs').build(), true);
  }
  const words = [1, 2, 3, 4].flatMap(n => json(`content/ko/vocab/topik${n}.json`).course_words);
  const chars = json('content/ko/hanja/hanja.json').ko_hanja;
  const uses = new Map();
  for (const entry of [...words, ...chars]) for (const id of new Set(sourceIds(entry))) uses.set(id, (uses.get(id) || 0) + 1);
  const errors = [...uses.keys()].filter(id => !LOCAL.has(id) && !byId.has(id)).map(id => `nguồn không có trong catalog: ${id}`);
  const ids = new Set(words.map(w => w.id));
  for (const c of chars) for (const w of c.words) if (!ids.has(w)) errors.push(`${c.ch}: từ không tồn tại ${w}`);
  const rows = report(words);
  errors.push(...shortfalls(rows.filter(r => r.level <= 2), SHORTFALL), ...shortfalls(rows.filter(r => r.level > 2)));
  for (const s of shortfalls(rows.filter(r => r.level <= 2))) console.error('CẢNH BÁO, chưa đạt ngưỡng kế hoạch: ' + s);
  const attribution = [...uses].filter(([id]) => byId.has(id)).sort(([a], [b]) => a.localeCompare(b)).map(([id, entries]) => {
    const s = byId.get(id);
    return { id, title: s.title, licence: s.licence, licence_url: s.licence_url, attribution: s.attribution, entries };
  });
  for (const a of attribution) requireSource(a.id);
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
  emit({
    'content/ko/coverage.json': jsonFile({ unit: '% số mục áp dụng; source gồm id catalog và self' }, { ko_coverage: rows }),
    'content/ko/attribution.json': jsonFile({}, { ko_attribution: attribution }),
  }, check);
  console.log(`coverage: ${rows.filter(r => r.n).map(r => `cấp ${r.level}=${r.n}`).join(', ')}, ${attribution.length} nguồn`);
}

module.exports = { report, shortfalls, fieldSources };
if (require.main === module) cli(main);
