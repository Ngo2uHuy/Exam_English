#!/usr/bin/env node
// Import public Markdown literals from an already downloaded frontend module; never execute it.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { LiteralReader } = require('./tooich-literals.cjs');
const ROOT = path.resolve(__dirname, '../..'), ORIGIN = 'https://tooich.com';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); };

function readBlogTexts(source) {
  const tableMarker = 'function _0xa2a2(){const _0x1482b2=';
  const tableAt = source.indexOf(tableMarker), target = source.match(/\(_0xa2a2,(0x[\da-f]+)\)\);/i);
  const mapping = source.match(/const bt=Object\['assign'\]\(\{([^{}]+)\}\),kt=/);
  const equation = 'parseInt(_0x7a3688(0xfa))/0x1*(parseInt(_0x7a3688(0x113))/0x2)+-parseInt(_0x7a3688(0xe2))/0x3*(parseInt(_0x7a3688(0x176))/0x4)+-parseInt(_0x7a3688(0x11b))/0x5*(parseInt(_0x7a3688(0x131))/0x6)+-parseInt(_0x7a3688(0x170))/0x7+parseInt(_0x7a3688(0xd8))/0x8*(-parseInt(_0x7a3688(0x111))/0x9)+-parseInt(_0x7a3688(0x168))/0xa*(-parseInt(_0x7a3688(0x135))/0xb)+parseInt(_0x7a3688(0x11a))/0xc*(parseInt(_0x7a3688(0xa7))/0xd)';
  if (tableAt < 0 || !target || !mapping || !source.includes(equation) || !source.includes('_0x31a43a=_0x31a43a-0xa3;')) throw Error('Bố cục blog frontend đã đổi');
  const table = new LiteralReader(source, null, tableAt + tableMarker.length).value();
  if (!table.length || table.length > 8192 || table.some(s => typeof s !== 'string')) throw Error('Bảng string blog không hợp lệ');
  const at = index => parseInt(table[index - 0xa3]);
  let aligned = false;
  for (let rotation = 0; rotation < table.length; rotation++) {
    const value = at(0xfa) * (at(0x113) / 2) - at(0xe2) / 3 * (at(0x176) / 4)
      - at(0x11b) / 5 * (at(0x131) / 6) - at(0x170) / 7 + at(0xd8) / 8 * (-at(0x111) / 9)
      - at(0x168) / 10 * (-at(0x135) / 11) + at(0x11a) / 12 * (at(0xa7) / 13);
    if (value === Number(target[1])) { aligned = true; break; }
    table.push(table.shift());
  }
  if (!aligned) throw Error('Bảng string blog không khớp');
  const entries = [...mapping[1].matchAll(/'\.\/posts\/([a-z0-9-]+)\.md':([A-Za-z_]\w*)/g)];
  if (!entries.length || mapping[1].replace(/'\.\/posts\/[a-z0-9-]+\.md':[A-Za-z_]\w*/g, '').replace(/,/g, '').trim()) throw Error('Mapping blog không phải literal');
  const posts = [], ids = new Set();
  for (const [, slug, variable] of entries) {
    if (ids.has(slug)) throw Error('Trùng slug blog');
    ids.add(slug);
    const bindings = [...source.matchAll(new RegExp('(?:const |,|;)' + variable + '=', 'g'))];
    if (bindings.length !== 1) throw Error('Binding blog không duy nhất: ' + variable);
    const start = bindings[0].index + bindings[0][0].length;
    const lookup = source.slice(start).match(/^_0x381f87\((0x[\da-f]+)\)/i);
    let markdown, end;
    if (lookup) { markdown = table[Number(lookup[1]) - 0xa3]; end = start + lookup[0].length; }
    else { const reader = new LiteralReader(source, null, start); markdown = reader.value(); end = reader.position; }
    if (!/^[,;]/.test(source.slice(end)) || typeof markdown !== 'string' || !markdown.startsWith('---\n')) throw Error('Nội dung blog không phải Markdown literal: ' + slug);
    posts.push({ slug, markdown });
  }
  return posts;
}

function parsePost({ slug, markdown }) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw Error('Slug blog không hợp lệ');
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]+)$/);
  if (!match) throw Error('Frontmatter blog không hợp lệ: ' + slug);
  const fields = {};
  for (const line of match[1].split('\n')) {
    const field = line.match(/^([A-Za-z]+):\s*(.+)$/);
    if (!field || Object.hasOwn(fields, field[1])) throw Error('Frontmatter blog sai/trùng trường: ' + slug);
    fields[field[1]] = field[2];
  }
  if (!fields.title || !fields.description || !/^\d{4}-\d{2}-\d{2}$/.test(fields.date || '') || !match[2].trim()) throw Error('Blog thiếu metadata/nội dung: ' + slug);
  return { slug, ...fields, body: match[2].trim() };
}

function blogContent(posts) {
  return { source: `Tooich (${ORIGIN}/blog). Bản nhập tài liệu riêng; chưa xác nhận giấy phép phân phối. Markdown gốc/checksum: local/tooich/blog/.`,
    lessons: posts.map((post, i) => ({ id: 'tooich-blog-' + post.slug, exam: 'toeic', skill: 'general', section: 'strategy',
      title: 'Tooich · ' + post.title, level_min: 1, order: 2000 + i,
      body_md: `Nguồn: ${ORIGIN}/blog/${post.slug}. Bản nhập riêng từ Tooich; chưa rà soát nội dung. Ngày nguồn: ${post.date}.\n\n${post.body.replace(/(\]\()\/(?!\/)/g, '$1' + ORIGIN + '/')}` })) };
}

function collectBlog({ root = ROOT, dir = path.join(root, 'local/tooich'), importContent = false } = {}) {
  const modules = fs.readdirSync(dir).filter(f => /^blog-[\w-]+\.js$/.test(f));
  if (modules.length !== 1) throw Error('Cần đúng một module blog công khai đã lưu');
  const file = modules[0], source = fs.readFileSync(path.join(dir, file), 'utf8');
  const texts = readBlogTexts(source), posts = texts.map(parsePost), folder = path.join(dir, 'blog');
  const manifestFile = path.join(folder, 'manifest.json');
  if (fs.existsSync(manifestFile)) {
    const existing = read(manifestFile);
    if (existing.module.sha256 !== sha(source)) throw Error('Module blog đổi; giữ archive cũ để đối chiếu');
  }
  const manifest = { archived_at: new Date().toISOString(), module: { file, url: ORIGIN + '/assets/' + file, sha256: sha(source) }, posts: [] };
  for (const post of texts) {
    const relative = 'posts/' + post.slug + '.md', target = path.join(folder, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') !== post.markdown) throw Error('Archive blog đã đổi: ' + post.slug);
    fs.writeFileSync(target, post.markdown);
    manifest.posts.push({ slug: post.slug, url: ORIGIN + '/blog/' + post.slug, file: relative, sha256: sha(post.markdown) });
  }
  write(manifestFile, manifest);
  if (importContent) write(path.join(root, 'content/tooich-private/blog-documents.json'), blogContent(posts));
  return { posts: posts.length, imported: importContent, sourceSha256: manifest.module.sha256 };
}

function auditBlog({ root = ROOT, dir = path.join(root, 'local/tooich') } = {}) {
  const manifestFile = path.join(dir, 'blog/manifest.json'), importedFile = path.join(root, 'content/tooich-private/blog-documents.json');
  if (!fs.existsSync(manifestFile)) {
    if (fs.existsSync(importedFile)) throw Error('Thiếu manifest blog');
    return { blogLessons: 0 };
  }
  const manifest = read(manifestFile), module = manifest.module;
  if (!/^blog-[\w-]+\.js$/.test(module.file) || module.url !== ORIGIN + '/assets/' + module.file) throw Error('Nguồn module blog không hợp lệ');
  const source = fs.readFileSync(path.join(dir, module.file), 'utf8');
  if (sha(source) !== module.sha256) throw Error('Module blog lệch hash');
  const texts = readBlogTexts(source);
  if (texts.length !== manifest.posts.length) throw Error('Blog chưa đủ bài');
  for (let i = 0; i < texts.length; i++) {
    const text = texts[i], entry = manifest.posts[i];
    if (entry.slug !== text.slug || entry.file !== 'posts/' + text.slug + '.md' || entry.url !== ORIGIN + '/blog/' + text.slug || entry.sha256 !== sha(text.markdown)
      || fs.readFileSync(path.join(dir, 'blog', entry.file), 'utf8') !== text.markdown) throw Error('Archive blog lệch nguồn: ' + text.slug);
  }
  if (JSON.stringify(read(importedFile)) !== JSON.stringify(blogContent(texts.map(parsePost)))) throw Error('Bài học blog lệch nguồn');
  return { blogLessons: texts.length };
}
module.exports = { readBlogTexts, parsePost, blogContent, collectBlog, auditBlog };
if (require.main === module) {
  try { console.log(JSON.stringify(process.argv.includes('--audit') ? auditBlog() : collectBlog({ importContent: process.argv.includes('--import') }))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
