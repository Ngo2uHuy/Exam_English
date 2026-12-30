#!/usr/bin/env node
// authoring/grammar_topik{1..4}.txt -> content/ko/grammar/topik{1..4}.json. --check: sinh lại và so byte.
// Giải thích và câu ví dụ do AI soạn (draft); bài tập dựng theo khuôn từ ví dụ.
const fs = require('fs');
const path = require('path');
const { authDir, sha, emit, jsonFile, cli } = require('./lib.cjs');

// Định dạng: "@mã|tên|cấu trúc|ý nghĩa|cách dùng|lỗi hay gặp" rồi đúng 3 dòng
// "câu có [đáp án]|nghĩa Việt|nhiễu1/nhiễu2/nhiễu3". Câu 3 ghép nhiễu1 phải sai để làm bài sửa lỗi.
function parse(text) {
  const out = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const bad = why => { throw new Error(`dòng ${i + 1}: ${why}: ${line}`); };
    const f = line.split('|').map(s => s.trim());
    if (line.startsWith('@')) {
      if (f.length !== 6) bad('chủ điểm cần 6 trường');
      const [slug, name, form, meaning, usage, mistake] = f;
      out.push({ slug: slug.slice(1), name, form, meaning, usage, mistake, examples: [] });
    } else {
      const m = f.length === 3 && /^([^[]*)\[([^\]]+)\](.*)$/.exec(f[0]);
      if (!m || !out.length) bad('ví dụ cần "câu [đáp án]|nghĩa|a/b/c"');
      const [, before, answer, after] = m;
      const wrong = f[2].split('/').map(s => s.trim());
      if (wrong.length !== 3 || new Set([answer, ...wrong]).size !== 4) bad('cần 3 nhiễu khác đáp án');
      out.at(-1).examples.push({ before, answer, after, wrong, vi: f[1], text: before + answer + after });
    }
  }
  return out;
}

const shuffle = (list, key) => [...list].sort((a, b) => sha(key + a).localeCompare(sha(key + b)));

function build(n, patterns) {
  const topics = [], exercises = [];
  patterns.forEach((p, i) => {
    const id = `ko-g${n}-${p.slug}`;
    if (p.examples.length !== 3) throw new Error(`${id}: cần đúng 3 ví dụ`);
    topics.push({
      id, name_vi: p.name,
      rule_vi: `Cấu trúc: ${p.form}\nÝ nghĩa: ${p.meaning}\nCách dùng: ${p.usage}\nLỗi hay gặp của người Việt: ${p.mistake}\nVí dụ:\n${p.examples.map((x, k) => `${k + 1}. ${x.text} — ${x.vi}`).join('\n')}`,
      level: n, order: i + 1, lang: 'ko', topik: n, src: { name_vi: 'ai', rule_vi: 'ai' }, status: 'draft',
    });
    const add = (kind, body) => exercises.push({
      id: `${id}-${exercises.filter(e => e.topic_id === id).length + 1}`, topic_id: id, kind, level: n, ...body,
      tip_vi: `Cấu trúc: ${p.form}`, contrast_vi: p.mistake,
      src: { prompt: 'template', answers: 'ai' }, status: 'draft',
    });
    const why = x => `"${x.answer}" — ${p.meaning} ${x.text} = ${x.vi}`;
    p.examples.forEach((x, k) => add('choose', {
      prompt: `Chọn đáp án đúng: ${x.before}___${x.after} (${x.vi})`,
      choices: shuffle([x.answer, ...x.wrong], `${id}/${k}`), tokens: [], answers: [x.answer], explanation_vi: why(x),
    }));
    for (const x of p.examples.slice(0, 2)) {
      const tokens = x.text.split(' ');
      if (tokens.length < 3) throw new Error(`${id}: câu sắp xếp cần ≥ 3 từ: ${x.text}`);
      add('build', { prompt: `Sắp xếp thành câu: ${x.vi}`, choices: [], tokens, answers: [x.text], explanation_vi: why(x) });
    }
    const x = p.examples[2];
    add('fix', { prompt: `Sửa câu sai (viết lại cả câu): ${x.before}${x.wrong[0]}${x.after} (${x.vi})`, choices: [], tokens: [], answers: [x.text], explanation_vi: why(x) });
  });
  return jsonFile({}, { grammar_topics: topics, grammar_exercises: exercises });
}

// Cấp 3–4 chưa có file soạn: trả danh sách rỗng và không sinh JSON.
const load = n => {
  const f = path.join(authDir, `grammar_topik${n}.txt`);
  return fs.existsSync(f) ? parse(fs.readFileSync(f, 'utf8').replace(/\r/g, '')) : [];
};
module.exports = { parse, build, load };
if (require.main === module) cli(() => {
  const all = [1, 2, 3, 4].map(load);
  emit(Object.fromEntries(all.flatMap((p, i) => (p.length ? [[`content/ko/grammar/topik${i + 1}.json`, build(i + 1, p)]] : []))), process.argv.includes('--check'));
  console.log(`ngữ pháp ko: ${all.filter(p => p.length).map(p => p.length).join(' + ')} mẫu, ${all.flat().length * 6} bài`);
});
