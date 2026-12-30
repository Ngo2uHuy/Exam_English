const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client } = require('./real-server.cjs');
const contentDir = path.resolve(__dirname, '../content/tooich-private');
const grammarFile = path.join(contentDir, 'grammar-documents.json');
const blogFile = path.join(contentDir, 'blog-documents.json');
const examFile = path.join(contentDir, 'exam-study.json');

test('Tooich: dữ liệu riêng hoạt động qua API khóa học, tài liệu và game; tiến độ lưu vào DB riêng', {
  skip: !fs.existsSync(grammarFile) && 'Không có bản thu thập riêng; không gọi mạng ngoài trong test', timeout: 60000,
}, async t => {
  const data = JSON.parse(fs.readFileSync(grammarFile, 'utf8'));
  const expectedLessons = [...data.lessons, ...[blogFile, examFile].filter(f => fs.existsSync(f)).flatMap(f => JSON.parse(fs.readFileSync(f, 'utf8')).lessons)];
  const server = await startServer({ env: { CONTENT_DIR: contentDir } });
  t.after(() => server.stop());
  const a = client(server.base);
  await a.request('/auth/register', 'POST', { username: 'tooich_smoke', password: 'test-password-123' }, 201);
  const courses = await a.request('/courses?lang=en');
  assert.ok(courses.courses.length > 0);
  assert.ok(courses.courses.every(c => c.course.id.startsWith('tooich-') && c.words > 0));
  const lessons = await a.request('/lessons?exam=toeic');
  assert.equal(lessons.length, expectedLessons.length);
  for (const expected of expectedLessons) {
    const actual = lessons.find(l => l.id === expected.id);
    assert.ok(actual); assert.equal(actual.title, expected.title); assert.equal(actual.body_md, expected.body_md);
  }
  assert.ok(lessons.every(l => l.body_md && l.body_html && !/<script\b/i.test(l.body_html)));
  const hub = await a.request('/grammar');
  assert.equal(hub.total, data.grammar_exercises.length);
  assert.equal(hub.topics.length, data.grammar_topics.length);
  const session = await a.request('/grammar/sessions', 'POST', { mode: 'choose', topic_id: data.grammar_topics[0].id });
  const exercise = data.grammar_exercises.find(e => e.id === session.question.id);
  assert.ok(exercise); assert.equal(session.question.answers, undefined);
  const result = await a.request(`/grammar/sessions/${session.id}/answer`, 'POST', { turn: 0, answer: exercise.answers[0] });
  assert.equal(result.correct, true); assert.equal(result.explanation_vi, exercise.explanation_vi);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM grammar_progress').get().n, 1);
});
