'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const reviewed = require('./toeic-explanations-vi.json');

const corpus = path.resolve(__dirname, '../../data/exams/toeic');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const clean = value => (value || '').replace(/\s+/g, ' ').trim();
const normalize = value => clean(value).toLowerCase().replace(/[‘’]/g, "'");
const phrase = value => normalize(value).match(/[a-z0-9]+(?:'[a-z]+)?/g)?.join(' ') || '';
const hasPhrase = (text, value) => ` ${phrase(text)} `.includes(` ${phrase(value)} `);
const quote = text => `“${clean(text).replace(/[“”]/g, '"')}”`;
const sourceOption = option => clean(option?.text).replace(new RegExp('^' + option?.label + '[.\\)]\\s*'), '');
const stop = new Set('a an the and or of for to at by on in is are was were be been being it its that these this those she he they their them we you your her his has have had does did do will would could can should from about which where when what who how after before next last'.split(' '));
const clues = text => phrase(text).split(' ').filter(word => word.length >= 4 && !stop.has(word));

function keyText(q) {
  const option = q.options.find(option => option.label === q.answer);
  const text = sourceOption(option);
  return text && text !== q.answer ? text : '';
}

function fillInTheBlank(q, stem = q.prompt) {
  const slots = clean(stem).split(/_{3,}|-{5,}/);
  if (slots.length !== 2) return null;
  const [before, after] = slots;
  const left = normalize(before), right = normalize(after);
  const answer = normalize(keyText(q));
  const options = q.options.map(option => normalize(sourceOption(option)));
  const nearby = before.trim().split(' ').slice(-4).concat(keyText(q), after.trim().split(' ').slice(0, 4)).join(' ');
  const excerpt = quote(nearby);
  const noun = /^(?:[a-z]+(?:s|tion|ment|ity|ance|ence|ness|ship|ism|ure|age|er|or|ant|ee))\b/i;
  const pronouns = [['i','me','my','mine','myself'],['you','you','your','yours','yourself'],['he','him','his','his','himself'],['she','her','her','hers','herself'],['we','us','our','ours','ourselves'],['they','them','their','theirs','themselves'],['it','it','its','its','itself']];
  const family = pronouns.find(row => row.includes(answer) && options.every(option => row.includes(option)));
  if (family && answer === family[2] && noun.test(right) && !dates.test(right.split(' ')[0]) &&
      !/^(?:is|was|has|does)\b/.test(right)) {
    const word = after.trim().match(/^[\w'-]+/)?.[0];
    return `${excerpt}. ${quote(keyText(q))} là từ hạn định sở hữu, đứng trước danh từ ${quote(word)} để chỉ người sở hữu. Đại từ chủ ngữ, tân ngữ và phản thân có vị trí khác trong câu.`;
  }
  if (family && answer === family[4] && /^(?:[.!?;,]|$)/.test(right) && /\b(?:by|for)\s*$/.test(left)) {
    const prep = left.split(' ').at(-1);
    if (prep === 'by') return `${excerpt}. Cấu trúc by + đại từ phản thân diễn tả tự mình làm việc đó. ${quote(keyText(q))} là đại từ phản thân tương ứng với chủ thể.`;
  }
  const isBase = /^[a-z]{3,}$/.test(answer) && !/^(?:can|shall|will)$/.test(answer) &&
      options.every(o => o === answer || [answer+'s',answer+'es',answer+'ed',answer+'ing',answer+'d',answer.replace(/e$/,'')+'ing',answer.replace(/y$/,'ies'),answer.replace(/y$/,'ied')].includes(o));
  if (isBase) {
    const aux = left.match(/\b(will|would|shall|should|can|could|may|might|must)(?:\s+(?:not|only|also|soon))?$/)?.[1];
    if (aux) return `${excerpt}. Sau động từ khuyết thiếu ${quote(aux)} dùng động từ nguyên mẫu không to. ${quote(keyText(q))} là dạng nguyên mẫu trong nhóm lựa chọn.`;
    const infinitive = left.match(/\b((?:plans?|expects?|intends?|decides?|decided|agrees?|agreed|manages?|managed|needs?|wants?|aims?|tries|tried|hopes?|promises?|refuses?|fails?|chooses?|seeks?|offers?|able|unable|ready|likely) to)$/)?.[1];
    if (infinitive) return `${excerpt}. Cụm ${quote(infinitive)} đi với động từ nguyên mẫu để nêu hành động dự định hoặc có thể thực hiện. ${quote(keyText(q))} là dạng nguyên mẫu.`;
  }
  const gerund = left.match(/\b(avoid|avoids|consider|considers|considered|enjoy|enjoys|enjoyed|finish|finishes|finished|look forward to|looks forward to|looking forward to)$/)?.[1];
  if (gerund && /^[a-z]{3,}ing$/.test(answer) &&
      options.filter(option => option.endsWith('ing')).length === 1) {
    return `${excerpt}. Khi theo sau bằng một động từ, ${quote(gerund)} dùng dạng V-ing. ${quote(keyText(q))} là dạng phù hợp để nêu hoạt động trong câu.`;
  }
  const passive = left.match(/\b((?:(?:will|would|shall|should|can|could|may|might|must) be|(?:have|has|had) been))$/)?.[1];
  if (passive && /^(?:by|into|in accordance with)\b/.test(right) &&
      /^[a-z]+ed$/.test(answer) && options.filter(option => option.endsWith('ed')).length === 1) {
    return `${excerpt}. ${quote(passive)} đi với quá khứ phân từ ${quote(keyText(q))} để tạo thể bị động. Chủ ngữ là đối tượng chịu tác động của hành động.`;
  }
  const fixed = [
    [/\b(?:interested|involved|participate|participating)$/, 'in', 'đi với in để giới thiệu hoạt động hoặc lĩnh vực'],
    [/\b(?:responsible|eligible|qualified|apply|applied|applying)$/, 'for', 'đi với for để giới thiệu trách nhiệm, điều kiện hoặc đối tượng được xin'],
    [/\b(?:depend|depends|depending|rely|relies|relying)$/, 'on', 'đi với on để giới thiệu điều mà chủ thể dựa vào hoặc phụ thuộc vào'],
    [/\b(?:comply|complies|complied|complying)$/, 'with', 'đi với with để giới thiệu quy định phải tuân thủ'],
    [/\b(?:due|according|prior|subject)$/, 'to', 'đi với to trước cụm danh từ'],
    [/\b(?:consist|consists|consisted|consisting)$/, 'of', 'đi với of để giới thiệu các thành phần'],
    [/\b(?:regardless|instead|capable|aware)$/, 'of', 'đi với of trước đối tượng được nhắc tới'],
    [/\b(?:contribute|contributes|contributed|contributing)$/, 'to', 'đi với to để chỉ việc hoặc dự án nhận phần đóng góp'],
  ];
  const match = fixed.find(([ending, prep]) => answer === prep && ending.test(left));
  if (match) return `${excerpt}. Trong cấu trúc này, ${quote(left.split(' ').at(-1))} ${match[2]}. Vì thế chọn giới từ ${quote(keyText(q))}.`;
  const pair = [['either', 'or'], ['neither', 'nor'], ['both', 'and']].find(([first, second]) =>
    answer === second && new RegExp(`\\b${first}\\s+[^,;.!?]{1,70}$`).test(left) && /^[a-z]/.test(right));
  if (pair) return `${excerpt}. ${quote(pair[0])} mở đầu cấu trúc liên từ tương liên. Dùng ${quote(pair[1])} để nối thành phần thứ hai trong cấu trúc ${quote(pair.join(' … '))}.`;
  if (/\b(?:the|a|an|this|that|their|his|her|its|our|your)\s*$/.test(left) &&
      /^(?:of|for|from|with|in|to|by|at|and|or)\b/.test(right) &&
      /(?:tion|ment|ity|ance|ence|ness|ship|ism|ure|age|er|or|ant|ee)s?$/.test(answer) &&
      options.some(option => /(?:ive|ly|ed|ing|ize|ify|ous|able|al)$/.test(option))) {
    const determiner = left.split(' ').at(-1);
    return `${excerpt}. ${quote(keyText(q))} là danh từ chính sau ${quote(determiner)}. Cụm bắt đầu bằng ${quote(right.split(' ')[0])} bổ sung thông tin sau danh từ.`;
  }
  return null;
}

function partSix(group, q) {
  if (/_{3,}|-{5,}/.test(q.prompt)) return fillInTheBlank(q);
  const n = q.number;
  const marked = new RegExp(`(?:_{3,}|-{5,})\\s*[([\\[]${n}[)\\]]|\\(${n}\\)\\s*(?:_{3,}|-{5,})`);
  let [before, after] = (group.context || '').split(marked);
  if (after == null) {
    const index = group.questions.findIndex(question => question.number === n);
    const blanks = (group.context || '').split(/-{5,}/);
    if (index < 0 || blanks.length !== group.questions.length + 1) return null;
    before = blanks[index];
    after = blanks[index + 1];
  }
  before = before.split(/\r?\n|[.!?]\s+(?=[A-Z])|_{3,}|-{5,}/).at(-1);
  after = after.split(/\r?\n|[.!?]\s+(?=[A-Z])|_{3,}|-{5,}/)[0];
  if (!before.trim() || !after.trim()) return null;
  return fillInTheBlank(q, `${before} _____ ${after}`);
}

const dates = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|yesterday|noon|midnight|morning|afternoon|evening|weekend|\d{1,2}\s*(?:am|pm))\b|\b\d{1,2}[:.]\d{2}\b/i;
const timeReply = /^(?:(?:at|before|after|by|on|in|until)\s+)?(?:last|next|this|every)\s+(?:week|month|year|morning|afternoon|evening|weekend)\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|several)\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\s+(?:ago|later|from now)\b/i;
const money = /[$£€¥]\s*\d|\b(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\s+(?:dollars?|pounds?|euros?|cents?|yen)\b/i;

function partTwo(group, q) {
  const answer = keyText(q);
  const lines = (group.transcript || '').split(/\r?\n/).map(clean).filter(Boolean);
  const opening = lines[0]?.replace(/^[MW]-[A-Za-z]{2}(?:\s*:\s*|\s+)/, '');
  if (!opening || !answer || lines.length < 2 || !hasPhrase(group.transcript, answer)) return null;
  const prompt = clean(q.prompt);
  const question = /[a-z]{3,}/i.test(prompt) && hasPhrase(group.transcript,prompt) ? prompt : opening;
  const matches = test => q.options.filter(option => test(sourceOption(option)));
  const response = (test, kind) => {
    const fitting = matches(test);
    return fitting.length === 1 && fitting[0].label === q.answer
      ? `${quote(question)} hỏi ${kind}. Câu đáp ${quote(answer)} đưa ra chi tiết thuộc đúng loại thông tin cần xác định.`
      : null;
  };
  if (/^(?:when|what time|what day)\b/i.test(question)) {
    const result = response(option => dates.test(option) || timeReply.test(option), 'thời điểm');
    if (result) return result;
  }
  if (/^how much\b.*\b(?:cost|price|pay|charge|fee|buy|sell|spend)\b/i.test(question)) return response(option => money.test(option), 'số tiền');
  if (/^(?:what(?:'s| (?:is|was|will be)) the (?:cost|price|fee)|how expensive)\b/i.test(normalize(question))) {
    return response(option => money.test(option), 'số tiền');
  }
  if (/^why\b/i.test(question) && !/^why (?:don't|not)\b/.test(normalize(question))) {
    return response(option => /^because\s+\w/i.test(option), 'lý do hoặc nguyên nhân');
  }
  if (/^how often\b/i.test(question)) {
    return response(option => /\bevery\s+(?:day|week|month|year|other|\d|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\b(?:once|twice|\w+\s+times)\s+(?:a|per)\s+(?:day|week|month|year)|\b(?:daily|weekly|monthly|quarterly|annually)\b/i.test(option), 'tần suất');
  }
  if (/^how (?:do|does|did|can|could|should|will|would)\b/i.test(question)) {
    const method = matches(option => /^by\s+[a-z]{3,}ing\b/i.test(option));
    if (method.length === 1 && method[0].label === q.answer) {
      return `${quote(question)} hỏi cách thực hiện. ${quote(answer)} dùng cấu trúc by + V-ing để nêu phương pháp.`;
    }
  }
  if (/^where\b/i.test(question)) {
    return response(option => /^(?:in|at|on|near|outside|inside|across from|next to|beside|behind|under|on top of)\s+(?:(?:the|a|an|our|my|your|his|her|their)\s+)?(?:[\w'-]+\s+){0,3}(?:office|table|shelf|desk|counter|station|building|bank|store|room|entrance|hall|street|corner|lobby|floor|airport|cabinet|parking lot|warehouse|elevator|box|drawer|library)\b/i.test(option),
      'địa điểm hoặc vị trí');
  }
  if (/^how (?:long|many)\b/i.test(question)) {
    const quantity = /^how long\b/i.test(question)
      ? /^(?:about |around |almost |just )?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|several|half an?)\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\b/i
      : /^(?:only |about |around )?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|a few|several)(?:\b|$)/i;
    if (/\bhow long ago\b/i.test(question)) return null;
    return response(option => quantity.test(option), /^how long\b/i.test(question) ? 'khoảng thời gian' : 'số lượng');
  }
  return null;
}

function explicitEvidence(part, group, q) {
  const answer = keyText(q), prompt = clean(q.prompt);
  if (!answer || !/^(?:when|where|who|what time|what date|how much|how many)\b/i.test(prompt) ||
      /\b(?:not|except|suggest|infer|probably|likely|think|according to the speaker, why)\b/i.test(prompt)) return null;
  const isTime = /^(?:when|what time|what date)\b/i.test(prompt);
  const isMoney = /^how much\b/i.test(prompt);
  if ((isTime && !dates.test(answer) && !timeReply.test(answer)) || (isMoney && !money.test(answer))) return null;
  if (phrase(answer).length < 5 || (!isTime && !isMoney && !clues(answer).length && !/\d/.test(answer))) return null;
  const context = part <= 4 ? group.transcript : group.context;
  if (!context) return null;
  const prompts = new Set(clues(prompt));
  const optionTexts = q.options.filter(o => o.label !== q.answer).map(sourceOption);
  const sentences = context.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z“"0-9])/u).map(clean);
  const matches = sentences.filter(line => line.length >= 18 && line.length <= 180 &&
    hasPhrase(line, answer) && clues(line).some(word => prompts.has(word)) &&
    !/\b(?:not|never|instead of|rather than|used to|cancel(?:ed|led)|no longer|but)\b/i.test(line) &&
    optionTexts.every(option => !option || !hasPhrase(line, option)));
  if (new Set(matches).size !== 1) return null;
  const kind = isTime ? 'thời điểm' : isMoney ? 'số tiền' : /^where\b/i.test(prompt) ? 'địa điểm' : /^who\b/i.test(prompt) ? 'người hoặc đơn vị được hỏi' : 'số lượng';
  return `Tìm ${kind} trong ${part <= 4 ? 'transcript' : 'đoạn đọc'}: ${quote(matches[0])}. Cụm ${quote(answer)} xuất hiện trực tiếp trong chi tiết này và tương ứng với phương án ${q.answer}.`;
}

function sourceReason(part, group, q) {
  // A matching phrase alone cannot resolve an inference or a visual reference.
  if (part === 2) return partTwo(group, q);
  if (part === 5) return fillInTheBlank(q);
  if (part === 6) return partSix(group, q);
  return [3, 4, 7].includes(part) ? explicitEvidence(part, group, q) : null;
}

function sourceKey(part, group, q) {
  if (part < 5) return null;
  const prompt = phrase(q.prompt);
  const options = q.options.map(option => phrase(sourceOption(option)));
  const context = part === 5 ? '' : phrase(group.context);
  if ((part === 5 && prompt.length < 15) || (part !== 5 && context.length < 100) ||
      !options.every(Boolean) || new Set(options).size < 3) return null;
  return JSON.stringify([part, prompt, options, context, q.answer]);
}

function entries() {
  const catalog = read(path.join(corpus,'catalog.json'));
  const rows = [];
  for (const item of catalog.papers.filter(item => item.status === 'complete')) {
    assert.match(item.file, /^papers\/[a-z0-9-]+\.json$/);
    const bytes = fs.readFileSync(path.join(corpus,item.file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
    const paper = JSON.parse(bytes);
    assert.equal(paper.id,item.id);
    for (const part of paper.parts) for (const group of part.groups) for (const q of group.questions) {
      const manual = reviewed[paper.id]?.[q.number];
      if (manual) assert.equal(manual[0],q.answer, `${paper.id}/q${q.number}`);
      rows.push({key:`collected-${paper.id}/q${q.number}`,part:part.part,group,q,manual:manual?.[1]});
    }
  }
  return rows;
}

function fill(files) {
  const rows = entries();
  const verified = new Map();
  for (const row of rows) {
    const key = sourceKey(row.part, row.group, row.q);
    const explanation = row.q.sourceMetadata?.explanation_vi?.trim() || row.manual;
    if (key && explanation) verified.set(key, verified.has(key) && verified.get(key) !== explanation ? null : explanation);
  }
  const lookup = new Map(rows.map(row => [row.key,row]));
  assert.equal(lookup.size,rows.length);
  const plans = files.map(file => {
    const data = read(file);
    const counts = {manual:0,source:0,matched:0,rule:0,missing:0};
    let total = 0;
    for (const item of data.items) for (const q of item.questions) {
      if (item.exam !== 'toeic') continue;
      total++;
      const row = lookup.get(`${item.test_id}/${q.id}`);
      assert.ok(row, `${item.test_id}/${q.id}`);
      assert.equal(row.q.answer,q.answer);
      if (q.explanation_vi?.trim()) continue;
      const source = row.q.sourceMetadata?.explanation_vi?.trim();
      const matched = verified.get(sourceKey(row.part,row.group,row.q));
      const rule = source || row.manual || matched ? null : sourceReason(row.part,row.group,row.q);
      const reason = source || row.manual || matched || rule;
      if (!reason) { counts.missing++; continue; }
      q.explanation_vi = reason;
      counts[source ? 'source' : row.manual ? 'manual' : matched ? 'matched' : 'rule']++;
    }
    assert.equal(total,rows.length);
    return {file,data,counts};
  });
  for (const {file,data,counts} of plans) {
    if (!counts.manual && !counts.source && !counts.matched && !counts.rule) continue;
    fs.writeFileSync(file+'.tmp', JSON.stringify(data)+'\n', {flag:'wx'});
    fs.renameSync(file+'.tmp', file);
  }
  return plans.map(({file,counts}) => ({file,...counts}));
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) throw Error('Cần đường dẫn tới collected.json.');
  console.log(JSON.stringify(fill(files)));
}

module.exports = { sourceReason, fill };
