'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {paperSignature, samePaper} = require('./exam-corpus-duplicates.cjs');
const explanations = require('./toeic-explanations-vi.json');
const { sourceReason } = require('./fill-toeic-explanations.cjs');

const root = path.resolve(__dirname, '../..');
const corpus = path.join(root, 'data/exams/toeic');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function write(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file + '.tmp', JSON.stringify(value) + '\n');
  fs.renameSync(file + '.tmp', file);
}

function normalizeQuestion(q, part, group, explanation) {
  const labels = q.options.map(o => o.label);
  assert.deepEqual(labels, part === 2 ? ['A','B','C'] : ['A','B','C','D']);
  assert.ok(labels.includes(q.answer), 'Missing or invalid source answer');
  if (explanation) assert.equal(q.answer, explanation[0], 'Lời giải TOEIC cần đối chiếu lại với đáp án nguồn');
  const options = q.options.map(o => o.text.trim().replace(new RegExp('^' + o.label + '[.\\)]\\s*'), ''));
  return {
    id: 'q' + q.number,
    type: 'mcq',
    prompt: part <= 2 ? '' : q.prompt || '',
    options: part <= 2 ? labels : options,
    answer: q.answer,
    explanation_vi: q.sourceMetadata?.explanation_vi?.trim() || explanation?.[1] || sourceReason(part, group, q) || '',
  };
}

function normalizePaper(paper, media, crop) {
  assert.deepEqual(paper.parts.map(p => p.part).sort((a,b) => a-b), [1,2,3,4,5,6,7]);
  const items = [], numbers = [];
  for (const part of [...paper.parts].sort((a,b) => a.part-b.part)) {
    const n = part.part;
    for (const group of part.groups) {
      const questions = [...group.questions].sort((a,b) => a.number-b.number);
      assert.ok(questions.length > 0);
      numbers.push(...questions.map(q => q.number));
      const regions = group.imageRegions || [];
      const images = regions.map(region => crop(media(region.url, 'image'), region));
      images.push(...(group.imageUrls || [])
        .filter(url => !regions.some(region => region.url === url))
        .map(url => media(url, 'image')));
      const audio = (group.audioUrls || []).map(url => media(url, 'speech'));
      assert.equal(audio.length, n <= 4 ? 1 : 0, 'Expected one source clip per listening group');
      if (n <= 4 && paper.listeningRecording) {
        assert.deepEqual(group.audioUrls, [paper.listeningRecording.url], 'Inconsistent full listening recording');
        assert.ok(Number.isInteger(paper.listeningRecording.seconds) && paper.listeningRecording.seconds >= 1800 && paper.listeningRecording.seconds <= 3600, 'Invalid full listening duration');
      }
      if (n === 1) assert.ok(images.length, 'Missing photograph');
      let passage = n >= 6 ? (group.context || '').trim() : '';
      if (n === 6 && paper.provider === 'mangomint1805/toeic') {
        const blanks = /-{5,}|_{3,}/g;
        assert.equal([...passage.matchAll(blanks)].length, questions.length, 'Cannot match reading blanks to source questions');
        let index = 0;
        passage = passage.replace(blanks, blank => `${blank} (${questions[index++].number})`);
      }
      const tables = (group.tables || []).map(table => table.map(row => row.map(cell => cell.text).join(' | ')).join('\n')).join('\n\n');
      if (n >= 6) assert.ok(passage || images.length || tables, 'Missing reading material');
      items.push({
        id: 'collected-' + paper.id + '-q' + String(questions[0].number).padStart(3, '0'),
        exam: 'toeic',
        skill: n <= 4 ? 'listening' : 'reading',
        section: n === 7 ? 'part7_single' : 'part' + n,
        test_id: 'collected-' + paper.id,
        level: 3,
        title: paper.title,
        topic: paper.provider,
        source_images: [...new Set(images)],
        audio_file: audio[0],
        source_full_listening_sec: n <= 4 ? paper.listeningRecording?.seconds : undefined,
        audio_script: n <= 4 && group.transcript ? [{text: group.transcript}] : [],
        passages: passage ? [{text: passage}] : [],
        graphic: tables && n >= 3 ? tables : undefined,
        questions: questions.map(q => normalizeQuestion(q, n, group, explanations[paper.id]?.[q.number])),
      });
    }
  }
  assert.deepEqual(numbers.sort((a,b) => a-b), Array.from({length:200}, (_,i) => i+1));
  assert.equal(items.filter(i => i.skill === 'listening').reduce((n, i) => n + i.questions.length, 0), 100);
  return items;
}

function cropSourceImage(filename, region) {
  const {width, height, box: [left, top, right, bottom]} = region;
  assert.ok(0 <= left && left < right && right <= width);
  assert.ok(0 <= top && top < bottom && bottom <= height);
  const filter = `crop=(iw*${(right-left)/width}):(ih*${(bottom-top)/height}):(iw*${left/width}):(ih*${top/height}):exact=1`;
  const mediaDir = path.join(corpus, 'media');
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(mediaDir, filename),
    '-vf', filter, '-frames:v', '1', '-c:v', 'png', '-threads', '1', '-f', 'image2pipe', 'pipe:1'],
  {maxBuffer: 16 * 1024 * 1024, windowsHide: true});
  assert.ok(bytes.length, filename);
  const cropped = hash(bytes) + '.png';
  const dest = path.join(mediaDir, cropped);
  if (!fs.existsSync(dest)) fs.writeFileSync(dest, bytes, {flag: 'wx'});
  else assert.equal(hash(fs.readFileSync(dest)) + '.png', cropped);
  return cropped;
}

function integrate(content = path.join(root, 'local/live/content')) {
  const items = [], papers = [], excluded = [];
  const signatures = [];
  const verified = new Set();
  const cropped = new Map();
  const crop = (filename, region) => {
    const key = JSON.stringify([filename, region.width, region.height, region.box]);
    if (!cropped.has(key)) cropped.set(key, cropSourceImage(filename, region));
    return cropped.get(key);
  };
  for (const row of read(path.join(corpus, 'catalog.json')).papers.filter(p => p.status === 'complete')) {
    assert.match(row.file, /^papers\/[a-z0-9-]+\.json$/);
    const bytes = fs.readFileSync(path.join(corpus, row.file));
    assert.equal(hash(bytes), row.sha256, row.id);
    const paper = JSON.parse(bytes);
    assert.equal(paper.id, row.id);
    if (paper.sourceAnswerSlots !== 200) {
      excluded.push({id: row.id, reason: 'missing-source-answer-key'});
      continue;
    }
    const signature = paperSignature(paper);
    const duplicate = signatures.find(candidate => samePaper(candidate.signature, signature));
    assert.ok(!duplicate, `${row.id}: duplicate of ${duplicate?.id}`);
    signatures.push({id: row.id, signature});
    const assets = new Map(paper.assets.map(a => [a.url, a]));
    const media = (url, kind) => {
      const a = assets.get(url);
      assert.equal(a?.kind, kind, url);
      const ext = kind === 'speech' ? 'mp3' : '(?:png|jpe?g|webp|gif)';
      assert.match(a.file, new RegExp('^media/[a-f0-9]{64}\\.' + ext + '$'));
      const name = path.basename(a.file);
      assert.equal(name.split('.')[0], a.sha256, a.file);
      if (!verified.has(a.file)) {
        assert.equal(hash(fs.readFileSync(path.join(corpus, a.file))), a.sha256, a.file);
        verified.add(a.file);
      }
      return name;
    };
    try {
      items.push(...normalizePaper(paper, media, crop));
    } catch (error) {
      throw new Error('Source paper ' + row.id + ': ' + error.message, {cause: error});
    }
    papers.push({id: row.id, provider: paper.provider, source: paper.urls[0]?.url, sha256: row.sha256});
  }
  const summary = {tests: papers.length, items: items.length, questions: items.reduce((n,i) => n + i.questions.length, 0), media: verified.size, croppedImages: new Set(cropped.values()).size, excluded};
  write(path.join(content, 'collected/toeic/collected.json'), {items});
  write(path.join(corpus, 'app-integration.json'), {...summary, papers});
  return summary;
}

if (require.main === module) console.log(JSON.stringify(integrate(process.argv[2])));
module.exports = {integrate, normalizePaper};
