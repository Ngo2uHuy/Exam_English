'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {acquireLock} = require('./exam-corpus.cjs');
const {Downloads} = require('./github-toeic.cjs');
const {validateStudyPaper} = require('./study4-corpus-dom.cjs');
const {paperSignature, samePaper} = require('./exam-corpus-duplicates.cjs');

const provider = 'aduvjpwa-2k6/TOEIC-ExamHub';
const revision = '14741fe12c89df2f8b19f2b4f4d2b6a124f1aa99';
const base = `https://raw.githubusercontent.com/${provider}/${revision}/`;
const id = 'examhub-test-01';
const sourceURL = base + 'docs/toeic-test-01-du-lieu.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => {
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
};

function mediaURL(file) {
  if (!file) return [];
  if (!/^templates\/uploads\/mau\/test-01-lr\/p[1-7]-\d{3}(?:-\d{3})?\.(?:jpg|png|mp3)$/.test(file)) {
    throw Error('Unexpected ExamHub media path');
  }
  return [base + file];
}

function convert(source) {
  return Array.from({length: 7}, (_, i) => {
    const part = i + 1;
    const groups = Object.entries(source.groups).filter(([, group]) => group.part === part).map(([key, group]) => ({
      sourceId: key, context: group.passage || '', transcript: '', tables: [],
      sourcePages: group.source_pages, audioUrls: mediaURL(group.audio), imageUrls: mediaURL(group.image),
      questions: group.questions.map(q => ({
        sourceId: `${key}-${q.number}`, number: q.number, prompt: q.text || '', answer: q.answer,
        options: Object.entries(q.options).map(([label, text]) => ({label, text: text || ''})),
      })),
    }));
    return {part, groups, questions: groups.flatMap(g => g.questions),
      audioUrls: [...new Set(groups.flatMap(g => g.audioUrls))], imageUrls: [...new Set(groups.flatMap(g => g.imageUrls))]};
  });
}

async function collect(dir = path.resolve(__dirname, '../../data/exams/toeic')) {
  const release = acquireLock(dir);
  try {
    const catalogFile = path.join(dir, 'catalog.json');
    const catalog = read(catalogFile);
    const previous = catalog.papers.find(p => p.id === id);
    if (['complete', 'duplicate'].includes(previous?.status)) return previous;
    const downloads = new Downloads(dir, {base, registry: 'examhub-downloads.json'});
    const raw = await downloads.get(sourceURL);
    const source = read(path.join(dir, raw.file));
    const parts = convert(source);
    const distribution = parts.map(p => p.questions.length);
    const format = 'current-200-question-format';
    if (distribution.join(',') !== '6,25,39,30,30,16,54') throw Error('Unexpected ExamHub part distribution');
    const paper = {id, provider, title: source.title, exam: 'toeic', schema: 'toeic-grouped-v1', format,
      parts, sourceQuestionDistribution: distribution, sourceAnswerSlots: 200,
      sourceRevision: revision, raw: [raw], urls: [{url: sourceURL}], assets: [], sourceAnswerKey: source.answer_key,
      aiGeneratedByUs: false, autoScoring: false, rights: 'Source retains rights; private archive, no open licence asserted'};
    const errors = validateStudyPaper(paper);
    if (errors.length) throw Error(errors.join(', '));
    const signature = paperSignature(paper);
    const duplicate = catalog.papers.find(row => row.status === 'complete' &&
      samePaper(signature, paperSignature(read(path.join(dir, row.file)))));
    const row = {id, provider, exam: 'toeic', title: paper.title, url: sourceURL, sourceRevision: revision};
    if (duplicate) {
      Object.assign(row, {status: 'duplicate', duplicateOf: duplicate.id});
    } else {
      const jobs = [...new Map(parts.flatMap(p => [
        ...p.audioUrls.map(url => [url, 'speech']), ...p.imageUrls.map(url => [url, 'image']),
      ]))];
      for (const [url, kind] of jobs) paper.assets.push(await downloads.get(url, kind));
      paper.fingerprint = hash(JSON.stringify(parts.map(p => p.groups)));
      const file = `papers/${id}.json`;
      write(path.join(dir, file), paper);
      Object.assign(row, {status: 'complete', file, sha256: hash(fs.readFileSync(path.join(dir, file))),
        fingerprint: paper.fingerprint, questions: 200, sourceAnswerSlots: 200, mediaFiles: paper.assets.length, format});
    }
    catalog.papers = [...catalog.papers.filter(p => p.id !== id), row];
    catalog.complete = catalog.papers.filter(p => p.status === 'complete').length;
    catalog.updated_at = new Date().toISOString();
    write(catalogFile, catalog);
    return row;
  } finally {
    release();
  }
}

module.exports = {collect, convert};
if (require.main === module) collect().then(console.log).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
