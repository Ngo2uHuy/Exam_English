// Offline derivative only: never edits the collected archive or a running snapshot.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const clean = value => String(value ?? '').normalize('NFC')
  .replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').trim();
const flat = value => clean(value).replace(/\s+/g, ' ');
const key = w => JSON.stringify([flat(w.term).toLowerCase(), ...['meaning_vi', 'part_of_speech', 'ipa', 'example_en', 'example_vi'].map(k => flat(w[k]))]);
function usable(w) {
  return w.term.length <= 120 && /\p{Script=Latin}/u.test(w.term)
    && !/[<>]|https?:\/\//i.test(w.term + w.meaning_vi)
    && w.meaning_vi.length > 0 && !/^(?:n\/a|null|undefined|unknown|chưa có nghĩa)$/i.test(w.meaning_vi);
}
function curateDocument(document, filename = '', protectedIds = new Set()) {
  const d = structuredClone(document), removed = [], rejected = [], normalized = [];
  if (!Array.isArray(d.course_words)) return { content: d, removed, rejected, normalized };
  const lessons = new Map(d.course_lessons.map(l => [l.id, l])), seen = new Map();
  // Prefer a reviewed/scheduled ID so dedup never discards a learner's SRS state.
  for (const w of d.course_words) if (protectedIds.has(w.id) && lessons.has(w.lesson_id)) {
    seen.set(lessons.get(w.lesson_id).course_id + ':' + key(w), w.id);
  }
  d.course_words = d.course_words.filter(w => {
    if (!lessons.has(w.lesson_id)) throw new Error(`Orphan course word in ${filename}`);
    const before = JSON.stringify(w);
    for (const field of ['term', 'ipa', 'part_of_speech', 'meaning_vi', 'example_en', 'example_vi']) {
      if (typeof w[field] === 'string') w[field] = flat(w[field]);
    }
    if (before !== JSON.stringify(w)) normalized.push(w.id);
    if (!usable(w)) {
      if (protectedIds.has(w.id)) throw new Error('Invalid word has learning history; manual review required');
      rejected.push({ id: w.id, reason: 'invalid-term-or-meaning' }); return false;
    }
    const fingerprint = lessons.get(w.lesson_id).course_id + ':' + key(w);
    if (seen.has(fingerprint) && seen.get(fingerprint) !== w.id && !protectedIds.has(w.id)) {
      removed.push({ id: w.id, retained: seen.get(fingerprint) }); return false;
    }
    seen.set(fingerprint, w.id); return true;
  });
  const occupied = new Set(d.course_words.map(w => w.lesson_id));
  d.course_lessons = d.course_lessons.filter(l => occupied.has(l.id));
  const grouped = new Map();
  for (const w of d.course_words) {
    if (!grouped.has(w.lesson_id)) grouped.set(w.lesson_id, []);
    grouped.get(w.lesson_id).push(w);
  }
  for (const l of d.course_lessons) {
    const words = grouped.get(l.id);
    l.subtitle = words.slice(0, 5).map(w => w.term).join(' · ');
  }
  for (const c of d.courses) {
    const ids = new Set(d.course_lessons.filter(l => l.course_id === c.id).map(l => l.id));
    const count = d.course_words.filter(w => ids.has(w.lesson_id)).length;
    c.description = (c.description || '').replace(/^\d+ mục từ/, `${count} mục từ`);
  }
  return { content: d, removed, rejected, normalized };
}
function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw new Error('Symlinks are not allowed in content snapshots');
    return e.isDirectory() ? filesUnder(p) : [p];
  });
}
function learningIds(database) {
  if (!database) return new Set();
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(database, { readOnly: true });
  const ids = new Set();
  const visit = value => {
    if (typeof value === 'string' && value.startsWith('tooich:')) ids.add(value);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { visit(k); visit(v); }
  };
  try {
    for (const row of db.prepare('SELECT word_id FROM course_cards UNION SELECT word_id FROM course_reviews').all()) visit(row.word_id);
    for (const row of db.prepare('SELECT state_json FROM course_sessions WHERE finished_at IS NULL').all()) visit(JSON.parse(row.state_json));
  } finally { db.close(); }
  return ids;
}
function build({ source, output, reportDir, database }) {
  source = path.resolve(source); output = path.resolve(output); reportDir = path.resolve(reportDir);
  if (output === source || output.startsWith(source + path.sep) || source.startsWith(output + path.sep)) throw new Error('Source/output must be separate trees');
  if (reportDir === output || reportDir.startsWith(output + path.sep)) throw new Error('Reports must be outside loader content');
  if (reportDir === source || reportDir.startsWith(source + path.sep)) throw new Error('Reports must be outside the source archive');
  if (fs.existsSync(output) || fs.existsSync(reportDir)) throw new Error('Output/report already exists; use a new snapshot name');
  const protectedIds = learningIds(database);
  const originals = filesUnder(source); // fail before copying if a symlink is present
  const inputs = originals.map(f => ({ file: path.relative(source, f), sha256: hash(fs.readFileSync(f)) }));
  fs.cpSync(source, output, { recursive: true, errorOnExist: true, force: false });
  fs.mkdirSync(reportDir, { recursive: true });
  const report = { version: 1, created_at: new Date().toISOString(), source, output,
    criteria: ['complete term + meaning', 'same-course exact pedagogical duplicate', 'NFC/zero-width cleanup', 'referenced media only'],
    sourceFiles: inputs, protectedWords: protectedIds.size, beforeWords: 0, afterWords: 0, removed: [], rejected: [], normalized: 0, prunedMedia: [], files: [] };
  const corpus = new Map();
  const privateDir = path.join(output, 'tooich-private');
  for (const name of fs.readdirSync(privateDir).filter(n => n.endsWith('.json')).sort()) {
    const file = path.join(privateDir, name), original = read(file);
    const result = curateDocument(original, name, protectedIds), d = result.content;
    report.beforeWords += original.course_words?.length || 0; report.afterWords += d.course_words?.length || 0;
    report.removed.push(...result.removed.map(r => ({ file: name, ...r })));
    report.rejected.push(...result.rejected.map(r => ({ file: name, ...r })));
    report.normalized += result.normalized.length;
    fs.writeFileSync(file, JSON.stringify(d) + '\n');
    report.files.push({ file: 'tooich-private/' + name, sha256: hash(fs.readFileSync(file)) });
    const lessonCourses = new Map((d.course_lessons || []).map(l => [l.id, l.course_id]));
    for (const w of d.course_words || []) {
      const k = JSON.stringify([w.term.toLowerCase(), w.meaning_vi, w.part_of_speech || '']);
      const course = lessonCourses.get(w.lesson_id);
      if (!corpus.has(k)) corpus.set(k, { term: w.term, meaning_vi: w.meaning_vi, pos: w.part_of_speech || '', courses: [], source_ids: [], occurrences: 0 });
      const entry = corpus.get(k); entry.occurrences++;
      if (entry.source_ids.length < 3) entry.source_ids.push(w.id);
      if (!entry.courses.includes(course)) entry.courses.push(course);
    }
  }
  // References across ALL content, including non-Tooich lessons. Never prune other providers.
  const refs = new Set();
  for (const file of filesUnder(output).filter(f => f.endsWith('.json') || f.endsWith('.md'))) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/tooich-(?:image|speech)-[a-f0-9]{24}\.(?:png|jpg|webp|gif|mp3)/g)) refs.add(m[0]);
  }
  for (const file of filesUnder(output)) {
    if (/^tooich-(?:image|speech)-[a-f0-9]{24}\.(?:png|jpg|webp|gif|mp3)$/.test(path.basename(file)) && !refs.has(path.basename(file))) {
      report.prunedMedia.push({ file: path.relative(output, file), bytes: fs.statSync(file).size, sha256: hash(fs.readFileSync(file)) });
      fs.unlinkSync(file); // only the newly created derivative, original is untouched
    }
  }
  // Pin inputs; a changed collector/binder cannot silently produce a mixed snapshot.
  for (const input of inputs) if (hash(fs.readFileSync(path.join(source, input.file))) !== input.sha256) throw new Error('Source changed during curation');
  const knowledge = { version: 1, source: 'Tooich private derivative; metadata only, not source exam answers',
    entries: [...corpus.values()].sort((a, b) => a.term.localeCompare(b.term) || a.meaning_vi.localeCompare(b.meaning_vi)) };
  report.indexedSenses = knowledge.entries.length;
  fs.writeFileSync(path.join(reportDir, 'knowledge.json'), JSON.stringify(knowledge) + '\n');
  report.knowledgeSha256 = hash(fs.readFileSync(path.join(reportDir, 'knowledge.json')));
  fs.writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return { beforeWords: report.beforeWords, afterWords: report.afterWords, duplicates: report.removed.length,
    rejected: report.rejected.length, normalized: report.normalized, prunedMedia: report.prunedMedia.length,
    indexedSenses: report.indexedSenses, output, reportDir };
}
module.exports = { clean, flat, key, usable, curateDocument, learningIds, build };
if (require.main === module) {
  try {
    const args = process.argv.slice(2), options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--source', '--output', '--report-dir', '--database'].includes(args[i]) || !args[i + 1]) throw new Error('Usage: --source CONTENT --output NEW_CONTENT --report-dir NEW_REPORT_DIR [--database DB]');
      options[args[i].slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = args[i + 1];
    }
    if (!options.source || !options.output || !options.reportDir) throw new Error('Required: --source --output --report-dir');
    console.log(JSON.stringify(build(options)));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
