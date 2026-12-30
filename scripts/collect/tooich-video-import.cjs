const fs = require('node:fs'), path = require('node:path');
const { auditRights } = require('./tooich-video-rights.cjs');
const ROOT = path.resolve(__dirname, '../..');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const escape = text => text.replace(/\s+/g, ' ').trim().replace(/([\\`*_{}\[\]<>#])/g, '\\$1');
const clock = milliseconds => `${Math.floor(milliseconds / 60000)}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
function buildVideoContent(archives) {
  return { source: 'Tooich (https://tooich.com/video-learning). Bản nhập riêng các phụ đề được phép hiển thị/tải; nguồn, quyền và checksum ở local/tooich/video/. Không tải video/audio.',
    lessons: archives.map((a, i) => {
      let video = '';
      try {
        const url = new URL(a.sourceUrl), id = url.searchParams.get('v');
        if (url.protocol === 'https:' && ['www.youtube.com', 'youtube.com'].includes(url.hostname) && /^[A-Za-z0-9_-]{11}$/.test(id)) video = `\n\nVideo gốc: https://www.youtube.com/watch?v=${id}`;
      } catch { /* The Tooich source link remains available when the external URL is absent. */ }
      return { id: 'tooich-video-' + a.id, exam: 'ielts', skill: 'reading', section: 'general', title: 'Tooich · Phụ đề · ' + a.title,
        level_min: 1, order: 3000 + i, body_md: `Nguồn: https://tooich.com/video-learning/${a.id}. Phụ đề cho phép hiển thị và tải tại thời điểm thu thập; chưa rà soát nội dung. Đây là văn bản phụ đề, không kèm bản ghi âm.${video}\n\n` +
          a.tracks.map(t => `## Phụ đề ${escape(t.language)}\n\n` + t.cues.map(c => `- **${clock(c.startMs)}–${clock(c.endMs)}** ${escape(c.text)}`).join('\n')).join('\n\n') };
    }) };
}
function expectedContent(dir) {
  const rights = auditRights({ dir });
  if (!rights.traversalComplete) throw Error('Chưa kiểm xong quyền catalog v2');
  const state = read(path.join(dir, 'video/rights.json')), catalog = read(path.join(dir, 'video-catalog.json')).items;
  const archives = catalog.filter(item => state.records[item.id].status === 'export-allowed')
    .map(item => read(path.join(dir, 'video', state.records[item.id].archive)));
  return { content: buildVideoContent(archives), cues: archives.reduce((n, a) => n + a.tracks.reduce((m, t) => m + t.cues.length, 0), 0) };
}
function importVideos({ root = ROOT, dir = path.join(root, 'local/tooich') } = {}) {
  const { content, cues } = expectedContent(dir);
  if (content.lessons.length) {
    const file = path.join(root, 'content/tooich-private/video-documents.json');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(content, null, 2) + '\n');
  }
  return { videoLessons: content.lessons.length, subtitleCues: cues };
}
function auditVideoImport({ root = ROOT, dir = path.join(root, 'local/tooich') } = {}) {
  const file = path.join(root, 'content/tooich-private/video-documents.json');
  if (!fs.existsSync(file)) return { videoLessons: 0, subtitleCues: 0 };
  const { content, cues } = expectedContent(dir);
  if (JSON.stringify(read(file)) !== JSON.stringify(content)) throw Error('Phụ đề nhập lệch nguồn/quyền');
  return { videoLessons: content.lessons.length, subtitleCues: cues };
}
module.exports = { buildVideoContent, importVideos, auditVideoImport };
if (require.main === module) {
  try { console.log(JSON.stringify(process.argv.includes('--audit') ? auditVideoImport() : importVideos())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
