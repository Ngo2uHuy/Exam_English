const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function app() {
  const context = vm.createContext({
    document:{querySelector:() => null}, performance:{now:() => 0},
    structuredClone, setTimeout, clearTimeout, setInterval, clearInterval,
    // Leave startup pending: unit tests exercise the same browser functions.
    fetch:() => new Promise(() => {}),
  });
  vm.runInContext(readFileSync(require.resolve('../static/app.js'),'utf8'),context);
  return context;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes,no) => { resolve = yes; reject = no; });
  return {promise,resolve,reject};
}

test('draft writes are serialized and coalesce into the latest immutable answers',async () => {
  const context = app(), calls = [], first = deferred();
  const saver = context.draftSaver(async data => { calls.push(data); if (calls.length === 1) await first.promise; });
  const answers = {item:{q1:'A'}};
  const one = saver.update(answers);
  answers.item.q1 = 'B'; const two = saver.update(answers);
  answers.item.q1 = 'C'; const three = saver.update(answers);
  assert.equal(calls.length,1);
  assert.equal(calls[0].item.q1,'A');
  first.resolve(); await Promise.all([one,two,three]);
  assert.deepEqual(calls.map(data => data.item.q1),['A','C']);
  assert.equal(saver.dirty,false);
});

test('failed saves stay dirty and retry the latest draft before navigation',async () => {
  const context = app(), calls = [];
  let failing = true;
  const saver = context.draftSaver(async data => { calls.push(data); if (failing) throw new Error('offline'); });
  await assert.rejects(saver.update({item:{q1:'A'}}),/offline/);
  assert.equal(saver.dirty,true);
  failing = false;
  await saver.update({item:{q1:'B'}}); await saver.flush();
  assert.deepEqual(calls.map(data => data.item.q1),['A','B']);
  assert.equal(saver.dirty,false);
});

test('submit waits for the current draft and its queued successor',async () => {
  const context = app(), first = deferred(), second = deferred();
  let count = 0, ready = false;
  const saver = context.draftSaver(async () => { await (++count === 1 ? first.promise : second.promise); });
  const saving = saver.update({item:{q1:'A'}});
  const later = saver.update({item:{q1:'B'}});
  const submit = saver.flush().then(() => { ready = true; });
  first.resolve(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(ready,false); assert.equal(count,2);
  second.resolve(); await Promise.all([saving,later,submit]);
  assert.equal(ready,true); assert.equal(saver.dirty,false);
});

test('exam clock uses server time plus elapsed monotonic time and stops at zero',() => {
  const context = app();
  assert.equal(context.remainingTime(1060,1000,500,10500),50);
  assert.equal(context.remainingTime(1060,1000,500,90500),0);
  assert.equal(context.clock(60.1),'01:01');
  assert.equal(context.clock(-5),'00:00');
});

test('navigation invalidates a queued TTS continuation',() => {
  const context = app(), utterances = [];
  const speech = {getVoices:() => [],cancel:() => {},speak:utterance => utterances.push(utterance)};
  context.window = {speechSynthesis:speech,SpeechSynthesisUtterance:function(text) { this.text = text; }};
  context.speechSynthesis = speech; context.SpeechSynthesisUtterance = context.window.SpeechSynthesisUtterance;
  context.speak([{text:'First'},{text:'Second'}]);
  assert.equal(utterances[0].text,'First');
  context.stopAudio(); utterances[0].onend();
  assert.equal(utterances.length,1);
});
