const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { curateDocument, build } = require('../scripts/collect/curate-tooich.cjs');
const word = (id, extra = {}) => ({ id, lesson_id: 'l1', term: 'book', meaning_vi: 'sách', ipa: '/bʊk/', example_en: 'A book.', ...extra });
function fixture(words) {
  return { courses: [{ id: 'c1', description: '6 mục từ · nguồn riêng' }, { id: 'c2' }],
    course_lessons: [{ id: 'l1', course_id: 'c1' }, { id: 'l2', course_id: 'c1' }, { id: 'l3', course_id: 'c2' }], course_words: words };
}
test('dedup across lessons in same course; preserve other senses, IPA, context and courses', () => {
  const original = fixture([word('a'), word('b', { lesson_id: 'l2' }), word('c', { meaning_vi: 'đặt chỗ' }),
    word('d', { ipa: '/bʊks/' }), word('e', { example_en: 'Read the book.' }), word('f', { lesson_id: 'l3' })]);
  const result = curateDocument(original);
  assert.deepEqual(result.removed, [{ id: 'b', retained: 'a' }]);
  assert.equal(result.content.course_words.length, 5); assert.equal(original.course_words.length, 6);
  assert.ok(!result.content.course_lessons.some(l => l.id === 'l2'));
});
test('normalize text, quarantine invalid rows and reject orphan references', () => {
  const result = curateDocument(fixture([word('a', { term: '\u200b book  ', meaning_vi: ' sách ' }), word('b', { meaning_vi: '' }), word('c', { term: 'https://x' })]));
  assert.equal(result.content.course_words[0].term, 'book'); assert.equal(result.content.course_words[0].meaning_vi, 'sách');
  assert.equal(result.rejected.length, 2);
  assert.throws(() => curateDocument(fixture([word('x', { lesson_id: '../missing' })])), /Orphan/);
});
test('keep every ID with learning history, including a duplicate found later', () => {
  const result = curateDocument(fixture([word('a'), word('b'), word('c')]), '', new Set(['b', 'c']));
  assert.deepEqual(result.content.course_words.map(w => w.id), ['b', 'c']);
  assert.equal(result.removed[0].retained, 'c');
  assert.throws(() => curateDocument(fixture([word('a', { meaning_vi: '' })]), '', new Set(['a'])), /learning history/);
});
test('keep useful numeric phrases, quoted terms and accented loanwords', () => {
  const result = curateDocument(fixture([word('a', { term: '3D printing' }), word('b', { term: 'à la carte' }), word('c', { term: '‘family’ ownership' }), word('d', { term: '$25 per day' })]));
  assert.equal(result.content.course_words.length, 4); assert.equal(result.rejected.length, 0);
});
test('snapshot prunes only owned unreferenced media, pins provenance and never mutates source', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'curate-')); t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const source = path.join(tmp, 'source'), output = path.join(tmp, 'out'), reportDir = path.join(tmp, 'report');
  fs.mkdirSync(path.join(source, 'tooich-private'), { recursive: true }); fs.mkdirSync(path.join(source, 'assets'));
  const used = 'tooich-image-' + 'a'.repeat(24) + '.png', unused = 'tooich-image-' + 'b'.repeat(24) + '.png';
  const original = JSON.stringify(fixture([word('a', { image_url: '/api/assets/' + used }), word('b')]));
  fs.writeFileSync(path.join(source, 'tooich-private/course.json'), original);
  for (const name of [used, unused, 'another-provider.png']) fs.writeFileSync(path.join(source, 'assets', name), 'fixture');
  const result = build({ source, output, reportDir });
  assert.equal(result.duplicates, 1); assert.equal(result.prunedMedia, 1);
  assert.ok(fs.existsSync(path.join(output, 'assets', used))); assert.ok(fs.existsSync(path.join(output, 'assets/another-provider.png')));
  assert.ok(fs.existsSync(path.join(source, 'assets', unused)));
  assert.equal(fs.readFileSync(path.join(source, 'tooich-private/course.json'), 'utf8'), original);
  assert.equal(JSON.parse(fs.readFileSync(path.join(reportDir, 'knowledge.json'))).entries.length, 1);
  assert.throws(() => build({ source, output, reportDir }), /already exists/);
  assert.throws(() => build({ source, output: path.join(source, 'nested'), reportDir }), /separate/);
  assert.throws(() => build({ source, output: path.join(tmp, 'other'), reportDir: path.join(source, 'reports') }), /source archive/);
});
