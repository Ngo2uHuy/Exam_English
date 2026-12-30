const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sourceReason} = require('../scripts/collect/fill-toeic-explanations.cjs');

const question = (prompt, options, answer) => ({
  number: 131, prompt, answer, options: options.map((text, i) => ({text, label: 'ABCD'[i]})),
});

test('TOEIC explanations identify a specific grammar construction or quoted source detail', () => {
  const modal = question('Applicants must _____ the form to proceed.', ['completed','completing','complete','completes'],'C');
  assert.match(sourceReason(5, {}, modal), /khuyết thiếu “must”/);
  const reading = question('When will the final decision be announced?', ['May 3','May 4','May 5','May 6'],'B');
  const context = {context:'The final decision will be announced on May 4.'};
  assert.match(sourceReason(7, context, reading), /final decision will be announced on May 4/);
  const cloze = question('', ['completed','completing','complete','completes'],'C');
  assert.match(sourceReason(6, {context:'Applicants must _____[131] the form to proceed.'}, cloze), /khuyết thiếu “must”/);
});

test('TOEIC explanations leave unsupported contexts blank', () => {
  const listening = question('When will the train arrive?', ['After noon','In ten minutes','At the central station'],'A');
  assert.equal(sourceReason(2, {transcript:''}, listening), null);
  const reading = question('When will the final decision be announced?', ['May 3','May 4','May 5','May 6'],'B');
  assert.equal(sourceReason(7, {context:'The final decision will not be announced on May 4.'}, reading), null);
  const possessive = question('Check _____ October 1 paycheck.', ['you','your','yours','yourself'],'B');
  assert.equal(sourceReason(5, {}, possessive), null);
});

test('an answer phrase alone does not justify an inference or photo description', () => {
  const inference = question('What is implied about the training?', ['It is mandatory','It is optional','It is online','It is free'],'C');
  const context = {transcript:'Some people assume it is online. Please disregard that rumor and read the invitation.'};
  assert.equal(sourceReason(3, context, inference), null);
  const photo = question('', ['A woman is seated','A man is typing','The room is empty','A window is open'],'B');
  assert.equal(sourceReason(1, {transcript:'A man is typing on a laptop.'}, photo), null);
});

test('TOEIC explanations connect paired conjunctions and direct reasons', () => {
  const paired = question('You can use either the old entrance _____ the new one.', ['and','nor','or','so'],'C');
  assert.match(sourceReason(5, {}, paired), /either … or/);
  const reason = question('', ['On Monday','Because the bridge is closed.','Two tickets'],'B');
  assert.match(sourceReason(2, {transcript:'Why is the bus late?\nBecause the bridge is closed.'}, reason), /Because the bridge is closed/);
  assert.equal(sourceReason(2, {transcript:'Why don’t you take the bus?\nBecause the bridge is closed.'}, reason), null);
});

test('TOEIC explanations identify verb complements and concrete listening replies', () => {
  const complement = question('Visitors should avoid _____ the entrance.', ['block','blocking','blocked','blockage'],'B');
  assert.match(sourceReason(5, {}, complement), /avoid.*V-ing/);
  const passive = question('The proposals must be _____ by the committee.', ['reviewing','review','reviews','reviewed'],'D');
  assert.match(sourceReason(5, {}, passive), /must be.*reviewed.*bị động/);
  const method = question('', ['At the last meeting','By advertising more','About five machines'],'B');
  assert.match(sourceReason(2, {transcript:'W-Br: How can we improve sales?\nBy advertising more.'}, method), /by \+ V-ing/);
  const price = question('', ['By noon','About 90 dollars','Two weeks'],'B');
  assert.match(sourceReason(2, {transcript:'What was the cost of the repair?\nAbout 90 dollars.'}, price), /số tiền/);
});
