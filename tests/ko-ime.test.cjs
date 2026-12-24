// ko.js Hangul helpers without a browser: romaja preview and the 두벌식 composition automaton.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const window = {EnglishPathCjk:{watcher:() => () => {}}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','static','ko.js'),'utf8'),{window});
const ko = window.EnglishPathKo;
const typed = keys => [...keys].reduce(ko.typeJamo,'');

test('toHangul previews romanised Korean and rejects the rest',() => {
  for (const [latin,hangul] of [['hakgyo','학교'],['haggyo','학교'],['annyeong','안녕'],['hangugeo','한구거'],['eum-ag','음악'],['ga na','가 나'],['Saram','사람'],['kka','까'],['oe','외']]) assert.equal(ko.toHangul(latin),hangul,latin);
  for (const bad of ['','q','hello!','학교','x1','bcd']) assert.equal(ko.toHangul(bad),'',bad);
});

test('typeJamo composes syllables, moving a final to the next syllable before a vowel',() => {
  for (const [keys,text] of [['ㅎㅏㄴㄱㅡㄹ','한글'],['ㅎㅏㄱㄱㅛ','학교'],['ㄷㅏㄹㄱ','닭'],['ㄷㅏㄹㄱㅣ','달기'],['ㄱㅏㅂㅅㅇㅣ','값이'],['ㅇㅗㅏ','와'],['ㅇㅣㅆㅓ','이써'],['ㄱㅏㄸㅏ','가따'],['ㅗㅏ','ㅘ'],['ㄱㄴ','ㄱㄴ']]) assert.equal(typed(keys),text,keys);
  assert.equal(ko.typeJamo('abc ','ㄱ'),'abc ㄱ');
});

test('backspace removes one jamo at a time',() => {
  const steps = [];
  for (let text = '닭'; text; text = ko.backspace(text)) steps.push(text);
  assert.deepEqual(steps,['닭','달','다','ㄷ']);
  assert.equal(ko.backspace('과'),'고');
  assert.equal(ko.backspace('ab'),'a');
});

test('compose inverts decompose for every syllable',() => {
  for (let code = 0xAC00; code <= 0xD7A3; code++) { const ch = String.fromCharCode(code), p = ko.decompose(ch); assert.equal(ko.compose(p.lead,p.vowel,p.tail),ch); }
});
