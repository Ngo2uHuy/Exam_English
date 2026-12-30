const { test } = require('node:test'), assert = require('node:assert/strict');
const { buildExamContent } = require('../scripts/collect/tooich-exams-import.cjs');
test('Exam study: giữ nguồn/partial, không giả đáp án, chỉ bind media đã tải', () => {
  const state = { tests: { 'test-1': { positions: { 1: {}, 2: {} }, totalPositions: 3, skippedPositions: [3] } } };
  const url = '/api/media/toeic/test-1/part3/audio/1.mp3';
  const archives = [{ testId: 'test-1', content: { partKey: 'part3', item: { id: 1, questionNumbers: [1, 2], audio: url, image: '/api/media/toeic/test-1/part3/images/1.png', conversation: [{ speaker: 'W', text: '<script>hello</script>', vi: 'Xin chào' }], questions: [{ id: 1, question: 'Who?', options: { A: 'A person', B: 'Another' } }] } } }];
  const records = [{ url: 'https://tooich.com' + url, kind: 'speech', file: 'content/tooich-private/audio/tooich-speech-' + 'a'.repeat(24) + '.mp3', name: 'tooich-speech-' + 'a'.repeat(24) + '.mp3' }];
  const result = buildExamContent({ state, archives, records }), lesson = result.content.lessons[0];
  assert.equal(result.positions, 1); assert.equal(result.missingMedia, 1);
  assert.match(lesson.title, /bản một phần/); assert.match(lesson.body_md, /2\/3 vị trí/);
  assert.match(lesson.body_md, /không có đáp án nguồn/); assert.match(lesson.body_md, /Xin chào/);
  assert.ok(!lesson.body_md.includes('<script>')); assert.ok(!lesson.body_md.includes('/api/media/'));
  assert.equal(lesson.audio_clips[0].url, '/api/assets/' + records[0].name);
  const absent = buildExamContent({ state, archives, records: [{ ...records[0], error: 'HTTP 403' }] });
  assert.equal(absent.content.lessons[0].audio_clips.length, 0); assert.equal(absent.missingMedia, 2);
});
test('Exam study: không đánh dấu APP_REQUIRED là đề đủ', () => {
  const state = { tests: { 'test-1': { positions: { 1: {} }, totalPositions: 2, skippedPositions: [2], finished_at: 'now' } } };
  const result = buildExamContent({ state, archives: [{ testId: 'test-1', content: { partKey: 'part2', item: { id: 1, prompt: 'Where?', options: { A: 'Here' } } } }], records: [] });
  assert.match(result.content.lessons[0].title, /bản một phần/);
  assert.match(result.content.lessons[0].body_md, /1 vị trí APP_REQUIRED/);
  assert.deepEqual(result.content.lessons[0].audio_clips, []);
});
test('Exam study: giữ nguyên đoạn đọc/điền từ và từ chối schema passage chưa hiểu', () => {
  const state = { tests: { 'test-1': { positions: { 1: {} }, totalPositions: 1, skippedPositions: [], finished_at: 'now' } } };
  const item = { id: 1, passage: 'NOTICE\n\nThe workshop -------(131) tomorrow.', questionNumbers: [131], questions: [{ id: 131, question: 'Choose one', options: { A: 'begins', B: 'began' } }] };
  const archives = [{ testId: 'test-1', content: { partKey: 'part6', item } }];
  const lesson = buildExamContent({ state, archives, records: [] }).content.lessons[0];
  assert.equal(lesson.skill, 'reading'); assert.ok(lesson.body_md.includes(item.passage));
  assert.match(lesson.body_md, /begins/); assert.match(lesson.body_md, /began/);
  assert.ok(!lesson.title.includes('bản một phần'));
  item.passage = [{ text: 'new format' }];
  assert.throws(() => buildExamContent({ state, archives, records: [] }), /schema mới/);
});
