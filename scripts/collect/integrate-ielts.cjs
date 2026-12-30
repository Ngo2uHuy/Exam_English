'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkedFile } = require('./exam-corpus-audit.cjs');

const corpus = path.resolve(__dirname, '../../data/exams');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const range = (start, end) => Array.from({length: end - start + 1}, (_, index) => start + index);

function cleanSection({provider, skill, number, firstQuestion}) {
  const iot = provider === 'iot';
  const since = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const section = iot
    ? since('.tab-section-question-reading')[number - 1]
    : document.querySelector(skill === 'reading' ? '#content .exam' : '#content');
  const passage = skill === 'reading'
    ? (iot ? since('.passage-content')[number - 1] : document.querySelector('#content .exam-text'))
    : null;
  if (!section || (skill === 'reading' && !passage)) throw Error('Missing question section or passage');

  const removed = 'script,style,button,ins,iframe,noscript,audio,#answers,#result,.result,#mobile-subscribe,#left-menu-under,.sl-caption-bottom,.explanation,.answer,.hint,.explanation-click,.locate-explain,.list-answer-item';
  const radios = new Map();
  function text(element, questions) {
    const copy = element.cloneNode(true);
    since(removed, copy).forEach(node => node.remove());
    if (questions && !iot && skill === 'reading') since('.exam-text', copy).forEach(node => node.remove());
    if (!iot && skill === 'listening') [...copy.children].filter(node => /^(H1|HR)$/.test(node.tagName)).forEach(node => node.remove());
    for (const field of since('input,select,textarea', copy)) {
      if (!questions || /^(hidden|button|reset|submit)$/i.test(field.type)) { field.remove(); continue; }
      const raw = field.getAttribute('data-num') || field.getAttribute('data-qnum') ||
        field.name?.match(/^(?:q-?)?([0-9]+(?:-[0-9]+)?)$/i)?.[1] ||
        field.id?.match(/^(?:select|ex|q-|ch)([0-9]+)[a-z]?$/i)?.[1];
      const offset = !iot && skill === 'listening' && raw && Number(raw) <= 10 ? firstQuestion - 1 : 0;
      const labelNumber = raw && /^\d{1,2}$/.test(raw) ? Number(raw) + offset : '';
      let marker = '';
      if (field.type === 'radio' || field.type === 'checkbox') {
        const group = field.type === 'checkbox' && !iot && !field.name ? field.closest('p,li')?.parentElement : raw;
        const count = radios.get(group) || 0;
        radios.set(group, count + 1);
        const label = field.closest('label') || (field.id && field.labels?.[0]);
        const nearby = (label?.textContent || field.nextSibling?.textContent || '').trim();
        const key = /^[A-Z]$/i.test(field.value) ? field.value.toUpperCase() : String.fromCharCode(65 + count);
        marker = /^[A-H][.\s)]/.test(nearby) ? '' : ` ${key}. `;
      } else if (field.tagName === 'SELECT') {
        const choices = [...field.options].map(o => o.textContent.trim()).filter((name, i) => i > 0 || !/^(?:[-\s]*|select|choose|--.*)$/i.test(name));
        marker = ` [${labelNumber || '___'}] ${choices.join(' / ')} `;
      } else marker = ` [${labelNumber || '___'}] ____ `;
      field.replaceWith(document.createTextNode(marker));
    }
    for (const node of since('br, p, div, li, h1, h2, h3, h4, tr, dt, dd', copy)) node.append('\n');
    for (const node of since('td, th', copy)) if (node.nextElementSibling) node.append(' | ');
    return copy.textContent.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const questions = text(section, true);
  const passageText = passage ? text(passage, false) : '';
  const numbers = [];
  if (iot) {
    const match = section.querySelector('.sl-caption')?.textContent.match(/questions?\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})/i);
    if (!match) throw Error('Missing question numbers from section caption');
    for (let n = +match[1]; n <= +match[2]; n++) numbers.push(n);
  } else {
    let next = firstQuestion;
    for (const list of since('#answers ol')) {
      if (list.hasAttribute('start')) next = Number(list.getAttribute('start'));
      for (const li of list.children) {
        if (li.tagName !== 'LI') continue;
        if (li.hasAttribute('value')) next = Number(li.getAttribute('value'));
        if (li.textContent.trim()) numbers.push(next);
        next++;
      }
    }
  }
  return { questions, passage: passageText, numbers };
}

function answerOptions(answer) {
  const shorthand = {
    '3/three times': ['3 times','three times'],
    '6/ six days': ['6 days','six days'],
    '20/twenty minutes': ['20 minutes','twenty minutes'],
    'two/2 years/yrs': ['two years','2 years','two yrs','2 yrs'],
    '40 litres (or liters)': ['40 litres','40 liters'],
    '6 (o\'clock)': ['6','6 o\'clock'],
  };
  if (Object.hasOwn(shorthand, answer)) return shorthand[answer];
  const alternatives = answer.split(/(?<!\band)\/(?!or\b)/i).flatMap(source => {
    const option = source.trim();
    if (!option || !option.includes('(')) return [option];
    const included = option.replace(/[()]/g, '');
    const omitted = option.replace(/\([^()]*\)/g, '').trim();
    return [option, included, omitted];
  }).map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return [...new Set(alternatives)];
}

function questionKey(groups) {
  const keys = new Map();
  const unordered = [];
  for (const {numbers, answer} of groups) {
    if (numbers.length > 1) {
      const labels = answer.split(',').map(label => label.trim().toUpperCase());
      assert.equal(labels.length, numbers.length, 'Grouped key must have one label per slot');
      assert.ok(labels.every(label => /^[A-Z]$/.test(label)) && new Set(labels).size === labels.length);
      unordered.push(numbers);
      for (const n of numbers) {
        assert.ok(!keys.has(n), 'Overlapping answer groups');
        keys.set(n, labels);
      }
    } else {
      assert.equal(numbers.length, 1);
      const [n] = numbers;
      assert.ok(!keys.has(n), 'Duplicate answer slot');
      const options = answerOptions(answer);
      assert.ok(options.length, 'Empty answer');
      keys.set(n, options);
    }
  }
  assert.deepEqual([...keys.keys()].sort((a,b) => a-b), range(1,40));
  return {keys, unordered};
}

async function integrate(content) {
  const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({javaScriptEnabled:false});
  await context.route('**/*', route => route.abort());
  const page = await context.newPage();
  const items = [];
  const skipped = [];
  let papers = 0;
  try {
    for (const row of read(path.join(corpus,'catalog.json')).papers.filter(paper => paper.status === 'complete')) {
      try {
        const paper = read(checkedFile(corpus,row));
        const {keys, unordered} = questionKey(paper.answerGroups);
        const source = new Map(paper.assets.map(asset => [asset.url, asset]));
        const media = (url, kind) => {
          const asset = source.get(url);
          assert.equal(asset?.kind, kind);
          return path.basename(checkedFile(corpus, asset));
        };
        const full = paper.skill === 'listening' && paper.audioUrls.length === 1;
        const normalized = [];
        let firstQuestion = 1;
        for (const part of paper.parts) {
          if (paper.provider !== 'iot' || part.number === 1) {
            const raw = paper.raw[paper.provider === 'iot' ? 0 : part.number - 1];
            const html = fs.readFileSync(checkedFile(corpus,raw),'utf8');
            await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''), {waitUntil:'domcontentloaded'});
          }
          const extracted = await page.evaluate(cleanSection, {provider:paper.provider,skill:paper.skill,number:part.number,firstQuestion});
          const numbers = extracted.numbers;
          assert.ok(extracted.questions.length >= 60 && numbers.length > 0, `Phần ${part.number} thiếu nội dung`);
          if (paper.skill === 'reading') assert.ok(extracted.passage.length >= 500, 'Thiếu đoạn đọc');
          firstQuestion += numbers.length;
          const questionGroups = unordered.filter(group => group.some(n => numbers.includes(n)));
          assert.ok(questionGroups.every(group => group.every(n => numbers.includes(n))), 'Nhóm đáp án bị chia sang hai phần');
          if (paper.provider === 'ielts-up') {
            for (const match of extracted.questions.matchAll(/Questions\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})\s+Choose\s+(?:TWO|THREE|FOUR|FIVE)\s+letters\b/gi)) {
              const group = range(Number(match[1]),Number(match[2]));
              const labels = group.map(n => keys.get(n)?.[0]);
              assert.ok(group.every(n => numbers.includes(n)) && labels.every(label => /^[A-H]$/.test(label)) && new Set(labels).size === group.length);
              questionGroups.push(group);
              for (const n of group) keys.set(n, labels);
            }
          }
          const images = part.imageUrls.map(url => media(url, 'image'));
          const audioUrls = full ? paper.audioUrls : (part.audioUrls || []);
          if (paper.skill === 'listening') assert.equal(audioUrls.length, 1);
          normalized.push({
            id: `collected-${paper.id}-part${part.number}`, test_id: `collected-${paper.id}`,
            exam: 'ielts', skill: paper.skill, section: `${paper.skill === 'reading' ? 'passage' : 'section'}${part.number}`,
            title: paper.title, topic: paper.publisher, level: 3,
            passages: [...(extracted.passage ? [{text: extracted.passage}] : []), {label:'Nội dung câu hỏi',text:extracted.questions}],
            source_images: images, audio_file: audioUrls[0] ? media(audioUrls[0], 'speech') : undefined,
            source_full_listening_sec: full ? 2400 : undefined,
            unordered_answers: questionGroups.map(group => group.map(n => `q${n}`)),
            questions: numbers.map(n => ({id:`q${n}`,type:'gap',answer:keys.get(n)})),
          });
        }
        assert.deepEqual(normalized.flatMap(item => item.questions.map(question => Number(question.id.slice(1)))), range(1,40));
        papers++;
        items.push(...normalized);
      } catch (error) {
        skipped.push({id:row.id,reason:error.message.split('\n')[0]});
      }
    }
  } finally { await browser.close(); }
  const summary = {papers,questions:items.reduce((n,item) => n+item.questions.length,0),skipped};
  if (skipped.length || papers !== 80) throw Error(JSON.stringify(summary));
  const output = path.resolve(content,'collected/ielts/collected.json');
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output + '.tmp', JSON.stringify({items}) + '\n');
  fs.renameSync(output + '.tmp',output);
  return summary;
}

if (require.main === module) {
  if (!process.argv[2]) throw Error('Truyền thư mục content đích.');
  integrate(process.argv[2]).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { answerOptions, questionKey };
