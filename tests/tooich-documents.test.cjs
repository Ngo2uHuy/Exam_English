const { test } = require('node:test');
const assert = require('node:assert/strict');
const { documentUrl, entities, lessonMarkdown, drillContent } = require('../scripts/collect/tooich-documents.cjs');
const { LiteralReader } = require('../scripts/collect/tooich-literals.cjs');

test('Tooich documents: chỉ nhận tài liệu HTML/JSON cùng origin, không tải audio hoặc URL ngoài', () => {
  assert.equal(documentUrl('./lesson.html', 'https://tooich.com/grammar-slides/test/index.html'), 'https://tooich.com/grammar-slides/test/lesson.html');
  for (const url of ['https://elsewhere.test/grammar-slides/a.html', '/api/test.json', '/grammar-slides/audio.mp3', '/grammar-slides/../a.html', 'https://user:pass@tooich.com/grammar-slides/a.html']) assert.throws(() => documentUrl(url), /ngoài phạm vi/);
});

test('Tooich documents: literal reader chỉ đọc dữ liệu, không thực thi biểu thức/function', () => {
  const source = "{'id':'a','items':[0x14,'\\x41',true,null,JSON['parse']('{\"x\":1}'),_0x4be0f5(0x140)]}";
  const data = new LiteralReader(source, () => 'lookup').value();
  assert.equal(data.id, 'a'); assert.deepEqual(data.items, [20, 'A', true, null, { x: 1 }, 'lookup']);
  for (const bad of ["process.exit()", "(()=>{throw Error()})()", "JSON['stringify']('{}')", "{'a':1,'a':2}"]) assert.throws(() => new LiteralReader(bad).value());
});

test('Tooich documents: nhập câu hỏi theo ID nguồn, giữ đáp án; cách ly dữ liệu lỗi', () => {
  const q = { id: 'q1', question: 'She ____ ready.', options: { A: 'is', B: 'are', C: 'am' }, answer: 'A', explanation: 'She đi với is.' };
  const drills = { demo: { id: 'demo', title: 'Nouns', subtitle: 'Practice', totalQuestions: 2, questions: [q, { ...q, id: 'bad', answer: 'D' }] } };
  const result = drillContent(drills, [{ id: 'demo', difficulty: 'beginner' }]);
  assert.equal(result.grammar_exercises.length, 1); assert.equal(result.rejected.length, 1);
  assert.deepEqual(result.grammar_exercises[0].answers, ['is']); assert.equal(result.grammar_exercises[0].status, 'draft');
  assert.equal(result.grammar_topics[0].lang, 'en');
});

test('Tooich documents: giữ lời giảng, câu hỏi, lựa chọn, gợi ý/giải thích; bỏ script', () => {
  const deck = { id: 'test', title: 'Lesson', url: '/grammar-slides/test/index.html', slideCount: 1 };
  const source = '<toeic-deck lesson-id="test"><lesson-slide id="a" title="Từ loại"><teacher-say>Hello &amp; welcome.</teacher-say><concept-card title="Noun" eg="a client">Danh từ</concept-card><choice-question prompt="A &gt; B?" correct="b" hint="Look" explanation="Because"><choice-option id="a">one</choice-option><choice-option id="b">two</choice-option></choice-question><script>unsafe()</script></lesson-slide></toeic-deck>';
  const md = lessonMarkdown(source, deck);
  for (const text of ['## Từ loại', 'Hello & welcome.', 'Noun', 'a client', 'A > B?', '- a) one', '- b) two', 'Đáp án gốc:** b', 'Look', 'Because']) assert.ok(md.includes(text), text);
  assert.ok(!md.includes('unsafe'));
  assert.equal(entities('&#x1F600; &#128512; &nbsp;'), '😀 😀  ');
  assert.throws(() => lessonMarkdown('<html>SPA fallback</html>', deck), /Không phải tài liệu/);
  assert.throws(() => lessonMarkdown(source, { ...deck, slideCount: 2 }), /Số slide lệch/);
});
