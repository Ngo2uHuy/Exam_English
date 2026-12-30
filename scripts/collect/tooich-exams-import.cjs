const fs = require('node:fs'), path = require('node:path');
const { auditExams } = require('./tooich-exams-audit.cjs');
const { auditExamMedia } = require('./tooich-exams-media.cjs');
const ROOT = path.resolve(__dirname, '../..');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const md = value => String(value ?? '').replace(/([\\`*_{}\[\]<>#!|])/g, '\\$1');
function buildExamContent({ state, archives, records }) {
  const media = new Map(records.filter(r => r.file && !r.error).map(r => [r.url, r]));
  const groups = new Map(); let positions = 0, missingMedia = 0;
  for (const archive of archives) {
    const part = archive.content.partKey, unit = archive.content.item;
    if (!/^part[1-7]$/.test(part)) throw Error('Exam import: part không hỗ trợ');
    const key = archive.testId + '-' + part;
    if (!groups.has(key)) groups.set(key, { testId: archive.testId, part, units: [], clips: new Map() });
    const group = groups.get(key), numbers = unit.questionNumbers || [unit.id];
    let body = `### Câu ${numbers.map(md).join(', ')}\n\n`;
    const bind = (url, kind) => {
      if (!url) return null;
      const record = media.get(new URL(url, 'https://tooich.com').href);
      if (!record || record.kind !== kind) { missingMedia++; return null; }
      return '/api/assets/' + record.name;
    };
    const image = bind(unit.image, 'image');
    if (image) body += `![Hình câu ${numbers.map(md).join(', ')}](${image})\n\n`;
    const audio = bind(unit.audio, 'speech');
    if (audio) group.clips.set(audio, { text: `Câu ${numbers.join(', ')}`, url: audio });
    else if (unit.audio) body += 'Bản ghi âm chưa có trong bản nhập này.\n\n';
    if (unit.passage) {
      if (typeof unit.passage !== 'string') throw Error('Exam import: passage cần kiểm tra schema mới');
      if (unit.passageTitle) body += `**${md(unit.passageTitle)}**\n\n`;
      body += md(unit.passage) + '\n\n';
    }
    if (Array.isArray(unit.conversation)) {
      body += unit.conversation.map(line => `**${md(line.speaker || 'Người nói')}:** ${md(line.text)}${line.vi ? '\n\n' + md(line.vi) : ''}`).join('\n\n') + '\n\n';
    }
    for (const q of Array.isArray(unit.questions) ? unit.questions : [unit]) {
      if (q.question || q.prompt) body += `**${md(q.id)}. ${md(q.question || q.prompt)}**\n\n`;
      if (q.options && typeof q.options === 'object' && !Array.isArray(q.options)) {
        body += Object.entries(q.options).filter(([, text]) => typeof text === 'string').map(([letter, text]) => `- ${md(letter)}. ${md(text)}`).join('\n') + '\n\n';
      }
    }
    group.units.push(body); positions++;
  }
  const lessons = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, group], index) => {
    const test = state.tests[group.testId], partial = !test.finished_at || test.skippedPositions.length > 0;
    return { id: 'tooich-exam-study-' + key, exam: 'toeic', skill: Number(group.part.slice(4)) <= 4 ? 'listening' : 'reading', section: group.part,
      title: `Tooich · ${group.testId} · ${group.part}${partial ? ' · bản một phần' : ''}`, level_min: 1, order: 4000 + index,
      body_md: `Nguồn: https://tooich.com/toeic. Tài liệu từ phiên practice được phép đọc; checkpoint và checksum tại local/tooich/exams. Đã lưu ${Object.keys(test.positions).length}/${test.totalPositions} vị trí của đề; bỏ qua ${test.skippedPositions.length} vị trí APP_REQUIRED.\n\nTự nghe/đọc và ghi câu trả lời, sau đó đối chiếu transcript được nguồn cung cấp. Bản nhập không có đáp án nguồn và không chấm tự động. Transcript và bản dịch chưa được rà soát.\n\n` + group.units.join('\n'), audio_clips: [...group.clips.values()] };
  });
  return { content: { source: 'Tooich; tài liệu học riêng, giữ nguồn, không gán giấy phép mở.', lessons }, positions, missingMedia };
}
function expected({ root = ROOT, dir = path.join(root, 'local/tooich') } = {}) {
  const source = auditExams({ dir }), mediaAudit = auditExamMedia({ root, dir });
  const state = read(path.join(dir, 'exams/run.json'));
  const archives = Object.values(state.tests).flatMap(test => Object.entries(test.positions).sort(([a], [b]) => Number(a) - Number(b)).map(([, record]) => read(path.join(dir, 'exams', record.file))));
  const journal = path.join(dir, 'exams/media/downloads.jsonl'), records = new Map();
  if (fs.existsSync(journal)) for (const line of fs.readFileSync(journal, 'utf8').split(/\r?\n/).filter(Boolean)) { const r = JSON.parse(line); records.set(r.url, r); }
  return { ...buildExamContent({ state, archives, records: [...records.values()] }), source, mediaAudit };
}
function importExamStudy(options = {}) {
  const root = options.root || ROOT, result = expected(options), file = path.join(root, 'content/tooich-private/exam-study.json');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(result.content, null, 2) + '\n');
  return { lessons: result.content.lessons.length, positions: result.positions, missingMedia: result.missingMedia, sourceComplete: result.source.accessibleScopeComplete };
}
function auditExamImport(options = {}) {
  const root = options.root || ROOT, result = expected(options);
  if (JSON.stringify(read(path.join(root, 'content/tooich-private/exam-study.json'))) !== JSON.stringify(result.content)) throw Error('Exam study import lệch nguồn/media');
  return { integrity: 'passed', lessons: result.content.lessons.length, positions: result.positions, missingMedia: result.missingMedia, sourceComplete: result.source.accessibleScopeComplete };
}
module.exports = { buildExamContent, importExamStudy, auditExamImport };
if (require.main === module) { try { console.log(JSON.stringify(process.argv.includes('--audit') ? auditExamImport() : importExamStudy())); } catch (e) { console.error(e.message); process.exitCode = 1; } }
