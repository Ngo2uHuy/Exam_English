const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { readBlogTexts, parsePost, blogContent, collectBlog, auditBlog } = require('../scripts/collect/tooich-blog.cjs');
function fixtureSource() {
  const markdown = title => `---\ntitle: ${title}\ndescription: Study guide\ndate: 2026-12-23\ntags: [strategy]\n---\n\nRead, recall, then check. [Next](/blog/demo-two)`;
  const table = Array(216).fill('0');
  table[0xfa - 0xa3] = String(0x6d8c5); table[0x113 - 0xa3] = '2'; table[0xac - 0xa3] = markdown('Two');
  for (let i = 0; i < 7; i++) table.unshift(table.pop());
  // A reduced public-frontend layout: one direct literal, one rotated-table lookup.
  // The side effect must never execute while parsing this fixture.
  return `globalThis.__tooichBlogExecuted=true;
const _0x381f87=_0x5def;(function(_0x5f2f10,_0x203bba){const _0x7a3688=_0x5def,_0x186b8a=_0x5f2f10();while(!![]){try{const _0x292a3f=parseInt(_0x7a3688(0xfa))/0x1*(parseInt(_0x7a3688(0x113))/0x2)+-parseInt(_0x7a3688(0xe2))/0x3*(parseInt(_0x7a3688(0x176))/0x4)+-parseInt(_0x7a3688(0x11b))/0x5*(parseInt(_0x7a3688(0x131))/0x6)+-parseInt(_0x7a3688(0x170))/0x7+parseInt(_0x7a3688(0xd8))/0x8*(-parseInt(_0x7a3688(0x111))/0x9)+-parseInt(_0x7a3688(0x168))/0xa*(-parseInt(_0x7a3688(0x135))/0xb)+parseInt(_0x7a3688(0x11a))/0xc*(parseInt(_0x7a3688(0xa7))/0xd);if(_0x292a3f===_0x203bba)break;else _0x186b8a['push'](_0x186b8a['shift']());}catch(_0x4030a4){_0x186b8a['push'](_0x186b8a['shift']());}}}(_0xa2a2,0x6d8c5));
const fn=${JSON.stringify(markdown('One'))},yn=_0x381f87(0xac);
function _0x5def(_0x31a43a){_0x31a43a=_0x31a43a-0xa3;return _0xa2a2()[_0x31a43a];}
function _0xa2a2(){const _0x1482b2=${JSON.stringify(table)};return _0x1482b2;}
const bt=Object['assign']({'./posts/demo-one.md':fn,'./posts/demo-two.md':yn}),kt=[];`;
}
test('Tooich blog: đọc đúng Markdown/bảng xoay, giữ nguồn và không execute frontend', () => {
  delete globalThis.__tooichBlogExecuted;
  const posts = readBlogTexts(fixtureSource());
  assert.deepEqual(posts.map(p => p.slug), ['demo-one', 'demo-two']);
  assert.deepEqual(posts.map(p => parsePost(p).title), ['One', 'Two']);
  assert.equal(globalThis.__tooichBlogExecuted, undefined);
  const content = blogContent(posts.map(parsePost));
  assert.match(content.lessons[0].body_md, /https:\/\/tooich.com\/blog\/demo-two/);
  assert.match(posts[0].markdown, /\]\(\/blog\/demo-two\)/);
  assert.equal(content.lessons[0].id, 'tooich-blog-demo-one');
});
test('Tooich blog: từ chối expression, binding/slug trùng và bố cục thay đổi', () => {
  const source = fixtureSource();
  for (const bad of [source.replace('const fn=', 'const fn=process.exit()+'), source + ';fn="duplicate";',
    source.replace("'./posts/demo-two.md'", "'./posts/demo-one.md'"), source.replace('0x7a3688(0xfa)', '0x7a3688(0xfb)')]) {
    assert.throws(() => readBlogTexts(bad));
  }
  assert.throws(() => parsePost({ slug: '../escape', markdown: '' }));
});
test('Tooich blog: audit bắt archive/import cùng sai và path/hash bị sửa', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tooich-blog-')), dir = path.join(root, 'local/tooich');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'blog-fixture.js'), fixtureSource());
  collectBlog({ root, dir, importContent: true });
  assert.equal(auditBlog({ root, dir }).blogLessons, 2);
  const imported = path.join(root, 'content/tooich-private/blog-documents.json');
  const doc = JSON.parse(fs.readFileSync(imported)); doc.lessons[0].body_md = 'Changed'; fs.writeFileSync(imported, JSON.stringify(doc));
  const archived = path.join(dir, 'blog/posts/demo-one.md'); fs.appendFileSync(archived, '\nChanged');
  const manifestFile = path.join(dir, 'blog/manifest.json'), manifest = JSON.parse(fs.readFileSync(manifestFile));
  manifest.posts[0].sha256 = crypto.createHash('sha256').update(fs.readFileSync(archived)).digest('hex');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.throws(() => auditBlog({ root, dir }), /lệch nguồn/);
  manifest.posts[0].file = '../../secret'; fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.throws(() => auditBlog({ root, dir }), /lệch nguồn/);
});
