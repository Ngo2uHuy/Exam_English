#!/usr/bin/env node
// Sinh content/zh/writing/handwriting.json (khóa "Chữ viết tay HSK 1–3", CHINESE_PLAN.md §10.3)
// từ content/zh/hanzi/chars.json (hsk_write) và content/zh/vocab/hsk{1,2,3}.json.
// Mỗi thẻ zhw:<chữ>: pinyin + nghĩa + một từ chứa chữ; người học viết ra giấy rồi tự chấm.
// Để ở thư mục riêng (không phải content/zh/vocab) vì các test coi vocab/*.json là kho từ HSK;
// tên writing/ xếp sau vocab/ nên khóa này đứng sau HSK 1–3 trong danh sách khóa.
//   --check  sinh lại và so byte với file trong repo
const { fs, path, root } = require('./lib.cjs');
const check = process.argv.includes('--check');
const OUT = 'content/zh/writing/handwriting.json';
const PER_LESSON = 10;

const read = rel => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const chars = read('content/zh/hanzi/chars.json').zh_chars.filter(c => c.hsk_write);
const words = [1, 2, 3].flatMap(lv => read(`content/zh/vocab/hsk${lv}.json`).course_words);
const byLevel = (a, b) => a.zh.hsk - b.zh.hsk || [...a.term].length - [...b.term].length || a.id.localeCompare(b.id);

// Danh sách viết HSK1–2 trước, rồi HSK3; trong mỗi danh sách chữ ít nét trước.
chars.sort((a, b) => a.hsk_write - b.hsk_write || a.strokes - b.strokes || a.char.codePointAt(0) - b.char.codePointAt(0));
const errors = [];
const cards = [];
for (const c of chars) {
  const single = words.filter(w => w.term === c.char).sort(byLevel)[0];
  const holder = words.filter(w => w.term !== c.char && w.term.includes(c.char)).sort(byLevel)[0] || single;
  if (!holder) { errors.push(`${c.char}: không có từ HSK1–3 nào chứa chữ`); continue; }
  const reading = c.readings[0] || {};
  const hv = reading.hanviet || null;
  const meaning = single ? single.meaning_vi : `${hv ? `«${hv}» ` : ''}trong ${holder.term}: ${holder.meaning_vi}`;
  cards.push({
    char: c.char,
    level: c.hsk_write,
    status: c.status === 'reviewed' && holder.zh.status === 'reviewed' ? 'reviewed' : 'draft',
    pinyin: single ? single.zh.pinyin : reading.pinyin,
    hanviet: hv,
    meaning,
    example: { zh: holder.term, pinyin: holder.zh.pinyin, vi: holder.meaning_vi },
  });
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }

const course_lessons = [], course_words = [];
for (let i = 0; i * PER_LESSON < cards.length; i++) {
  const part = cards.slice(i * PER_LESSON, (i + 1) * PER_LESSON);
  const id = `zhw-l${String(i + 1).padStart(2, '0')}`;
  const lists = [...new Set(part.map(c => (c.level <= 2 ? 'HSK 1–2' : 'HSK 3')))].join(', ');
  course_lessons.push({ id, course_id: 'zh-handwriting', title: `Viết tay ${i + 1} · ${lists}`, subtitle: part.map(c => c.char).join(' '), emoji: '✍️', image_url: null, order: i + 1 });
  for (const c of part) {
    course_words.push({
      id: `zhw:${c.char}`, lesson_id: id, term: c.char, meaning_vi: c.meaning, image_url: null,
      zh: { pinyin: c.pinyin, hanviet: c.hanviet, hsk: c.level, examples: [c.example], status: c.status },
    });
  }
}
const content = JSON.stringify({
  source: 'Danh sách chữ viết tay (hsk_write) trích từ content/zh/hanzi/chars.json; pinyin, nghĩa và từ ví dụ lấy từ content/zh/vocab/hsk{1,2,3}.json. Sinh bằng scripts/zh/build_handwriting.cjs. Chỉ dùng nội bộ.',
  courses: [{ id: 'zh-handwriting', slug: 'zh-handwriting', title: 'Chữ viết tay HSK 1–3', goal: 'Viết tay các chữ trong danh sách viết HSK 1–3', description: `${course_words.length} chữ: 100 chữ HSK 1–2 và 150 chữ HSK 3. Nhìn pinyin, nghĩa và từ chứa chữ, viết ra giấy rồi lật thẻ tự chấm Nhớ/Quên.`, order: 40, lang: 'zh' }],
  course_lessons, course_words,
}, null, 2) + '\n';

const f = path.join(root, OUT);
if (check) {
  if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== content) { console.error(`${OUT} đã cũ`); process.exit(1); }
} else {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
console.log(JSON.stringify({ chars: course_words.length, lessons: course_lessons.length, draft: course_words.filter(w => w.zh.status === 'draft').length }));
