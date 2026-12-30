const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
function mediaFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-recording-'));
  const names = ['a', 'b'].map(c => `tooich-speech-${c.repeat(24)}.mp3`);
  fs.mkdirSync(path.join(dir, 'tooich-private/audio'), { recursive: true });
  // Deliberately non-playable fixture bytes. Browser tests stub Audio; no sound is generated.
  for (const name of names) fs.writeFileSync(path.join(dir, 'tooich-private/audio', name), 'ID3 fixture only');
  const clips = names.map((name, i) => ({ text: `Lời giảng ${i + 1}`, url: '/api/assets/' + name }));
  const document = { lessons: [{ id: 'recorded-lesson', exam: 'toeic', skill: 'general', title: 'Bài có bản thu',
    body_md: 'Tài liệu kiểm tra phát lại file có sẵn.', audio_clips: clips }] };
  fs.writeFileSync(path.join(dir, 'lesson.json'), JSON.stringify(document));
  return { dir, names, clips, document, remove() { fs.rmSync(dir, { recursive: true, force: true }); } };
}
module.exports = { mediaFixture };
