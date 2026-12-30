'use strict';
// Parse archived public HTML in a script-disabled, network-blocked DOM. Never execute site code.
async function openDom() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ javaScriptEnabled: false });
  await context.route('**/*', route => route.abort());
  async function parse(provider, html, url, skill) {
    if (!['iot', 'ielts-up'].includes(provider) || !['reading', 'listening'].includes(skill)) throw new Error('Unsupported paper adapter');
    const page = await context.newPage();
    try {
      await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''), { waitUntil: 'domcontentloaded' });
      return await page.evaluate(({ provider, url, skill }) => {
        const flat = s => (s || '').normalize('NFC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
        const absolute = s => { try { return new URL(s.trim(), url).href; } catch { return null; } };
        const numbers = s => {
          s = flat(s);
          if (!s || /[^\d\s,;\-–—&]|\d{3}/.test(s)) return [];
          const range = s.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
          const out = range ? Array.from({ length: Math.max(0, Number(range[2]) - Number(range[1]) + 1) }, (_, i) => Number(range[1]) + i) : (s.match(/\d+/g) || []).map(Number);
          return out.filter(n => n >= 1 && n <= 40);
        };
        const unique = xs => [...new Set(xs.filter(Boolean))];
        const textOf = element => {
          const clone = element.cloneNode(true);
          clone.querySelectorAll('script,style,button,ins,iframe,noscript,#answers').forEach(e => e.remove());
          clone.querySelectorAll('input,textarea').forEach(e => e.replaceWith(document.createTextNode(' [____] ')));
          clone.querySelectorAll('select').forEach(e => e.replaceWith(document.createTextNode(' [' + [...e.options].map(o => flat(o.textContent)).filter(Boolean).join(' / ') + '] ')));
          clone.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,br,tr').forEach(e => { e.append(document.createTextNode('\n')); });
          return clone.textContent.replace(/[^\S\n]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim();
        };
        const imageUrls = elements => unique(elements.flatMap(e => [...e.querySelectorAll('img[src]')].filter(img => !img.closest('#answers,button,ins')
          && !/\/(?:home-img|arrow[^/]*|cross|ok|show|hide)\.(?:png|gif|jpg)$/i.test(img.getAttribute('src'))).map(img => absolute(img.getAttribute('src')))));
        const explicitNumbers = elements => {
          const found = new Set();
          for (const root of elements) {
            for (const field of root.querySelectorAll('input,select,[data-num]')) {
              const values = [field.getAttribute('data-num'), field.getAttribute('data-qnum'), field.getAttribute('name')?.replace(/^q-/, '')];
              for (const v of values) if (v) numbers(v).forEach(n => found.add(n));
            }
            const text = flat(root.textContent);
            for (const match of text.matchAll(/Questions?\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})/gi)) numbers(match[1] + '-' + match[2]).forEach(n => found.add(n));
          }
          return [...found].sort((a, b) => a - b);
        };
        const answerGroups = [];
        let parts, questionNumbers, audioUrls;
        if (provider === 'iot') {
          const passages = [...document.querySelectorAll('.passage-content')];
          const questions = [...document.querySelectorAll('.tab-section-question-reading')];
          if (!passages.length || passages.length !== questions.length) throw new Error('IOT passage/question sections do not match');
          parts = passages.map((e, i) => ({ number: i + 1, passage: textOf(e), questionsText: textOf(questions[i]), imageUrls: imageUrls([e, questions[i]]) }));
          questionNumbers = explicitNumbers(questions);
          for (const row of document.querySelectorAll('.list-answer-item')) {
            const label = row.querySelector('.number');
            let labelText = label?.textContent;
            // The site's visual range separator is an empty <em>, not a text hyphen.
            if (row.classList.contains('compound-sentence') && label?.querySelector('em')) {
              const copy = label.cloneNode(true); copy.querySelectorAll('em').forEach(e => e.replaceWith(document.createTextNode('-'))); labelText = copy.textContent;
            }
            const ids = numbers(labelText);
            const answer = flat(row.querySelector('.sys-answer')?.textContent);
            if (!ids.length || !answer) continue;
            const existing = answerGroups.find(a => a.numbers.join(',') === ids.join(','));
            if (existing && existing.answer !== answer) throw new Error('Conflicting source answer groups');
            if (!existing) answerGroups.push({ numbers: ids, answer });
          }
          const declared = [...document.querySelectorAll('[data-src],audio[src],source[src],a[href]')].flatMap(e => [e.getAttribute('data-src'), e.getAttribute('src'), e.getAttribute('href')]).filter(Boolean);
          audioUrls = skill === 'listening' ? unique(declared.filter(s => /\.mp3(?:\?|$)/i.test(s)).map(absolute)) : [];
          return { title: flat(document.querySelector('h1')?.textContent || document.title), parts, questionNumbers, answerGroups, audioUrls, imageUrls: imageUrls([...passages, ...questions]) };
        }
        const content = document.querySelector('#content');
        const answers = document.querySelector('#answers');
        if (!content || !answers) throw new Error('IELTS-up content/answers missing');
        questionNumbers = explicitNumbers([content]);
        const start = questionNumbers[0];
        if (!start) throw new Error('IELTS-up question numbering not understood');
        let next = start;
        for (const list of answers.querySelectorAll('ol')) {
          if (list.hasAttribute('start')) next = Number(list.getAttribute('start'));
          for (const li of list.children) {
            if (li.tagName !== 'LI') continue;
            if (li.hasAttribute('value')) next = Number(li.getAttribute('value'));
            const answer = flat(li.textContent);
            if (answer) answerGroups.push({ numbers: [next], answer });
            next++;
          }
        }
        parts = [{ number: 0, passage: skill === 'reading' ? textOf(content) : '', questionsText: textOf(content), imageUrls: imageUrls([content]) }];
        audioUrls = skill === 'listening' ? unique([...content.querySelectorAll('audio[src],source[src]')].map(e => absolute(e.getAttribute('src'))).filter(s => /\.mp3(?:\?|$)/i.test(s))) : [];
        return { title: flat(document.querySelector('h1')?.textContent || document.title), parts, questionNumbers, answerGroups, audioUrls, imageUrls: imageUrls([content]) };
      }, { provider, url, skill });
    } finally { await page.close(); }
  }
  async function parseToeicSection(html, url, part) {
    const page = await context.newPage();
    try {
      await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''), { waitUntil: 'domcontentloaded' });
      return await page.evaluate(({url,part})=>{
        const flat=s=>(s||'').replace(/\s+/g,' ').trim(),absolute=s=>new URL(s,url).href;
        const main=document.querySelector('main');if(!main)throw Error('TOEIC Training main content missing');
        const questions=[...main.querySelectorAll('fieldset.qgroup')].map(group=>{
          const fields=[...group.querySelectorAll('input[type="radio"]')];const number=Number(fields[0]?.name.match(/^a\[(\d+)\]$/)?.[1]);
          if(!number||fields.some(f=>f.name!==fields[0].name))throw Error('TOEIC source question identity missing');
          return{number,prompt:flat(group.querySelector('legend')?.textContent),options:fields.map(f=>({label:f.value,text:flat(f.closest('label')?.textContent)}))};
        });
        const copy=main.cloneNode(true);copy.querySelectorAll('script,style,button,nav,ins,iframe').forEach(e=>e.remove());
        copy.querySelectorAll('input').forEach(e=>e.replaceWith(document.createTextNode(' [ ] ')));copy.querySelectorAll('p,div,li,legend,h1,h2,h3,br,tr').forEach(e=>e.append(document.createTextNode('\n')));
        return{part,title:flat(main.querySelector('h1')?.textContent||document.title),questions,text:copy.textContent.replace(/[^\S\n]+/g,' ').replace(/\n\s*\n/g,'\n\n').trim(),
          audioUrls:[...new Set([...main.querySelectorAll('source[src],audio[src]')].map(e=>absolute(e.getAttribute('src'))).filter(u=>/\.mp3(?:\?|$)/i.test(u)))],
          imageUrls:[...new Set([...main.querySelectorAll('img[src]')].map(e=>absolute(e.getAttribute('src'))).filter(u=>new URL(u).pathname.startsWith('/media/')))]};
      },{url,part});
    }finally{await page.close();}
  }
  return { parse, parseToeicSection, close: () => browser.close() };
}
function coverage(groups) { return [...new Set(groups.flatMap(g => g.numbers))].sort((a, b) => a - b); }
function validatePaper(paper) {
  const all = Array.from({ length: 40 }, (_, i) => i + 1);
  const same = values => JSON.stringify(values) === JSON.stringify(all);
  const errors = [];
  if (!same([...new Set(paper.questionNumbers)].sort((a, b) => a - b))) errors.push('questions-not-1-to-40');
  if (!same(coverage(paper.answerGroups))) errors.push('source-answers-not-1-to-40');
  if (paper.parts.length !== (paper.skill === 'reading' ? 3 : 4)) errors.push('missing-sections');
  if (paper.parts.some(p => p.questionsText.trim().length < 60)) errors.push('empty-question-section');
  if (paper.skill === 'reading' && paper.parts.some(p => p.passage.trim().length < 500)) errors.push('missing-reading-text');
  if (paper.skill === 'listening' && !paper.audioUrls.length) errors.push('missing-speech-recording');
  return errors;
}
module.exports = { openDom, coverage, validatePaper };
