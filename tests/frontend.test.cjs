const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function app() {
  const context = vm.createContext({
    document:{querySelector:() => null,addEventListener(){},body:{dataset:{}}}, window:{addEventListener(){}}, performance:{now:() => 0},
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

test('model speech chunks preserve text and bound long strings without spaces',()=>{
  const {speechChunks:chunks}=app(),sentence='Please review this sentence before the meeting. '.repeat(30).trim();
  const pieces=Array.from(chunks(sentence));assert.ok(pieces.every(s=>s.length<=400));assert.equal(pieces.join(' '),sentence);
  const unbroken='x'.repeat(1201),parts=Array.from(chunks(unbroken));assert.equal(parts.length,4);assert.equal(parts.join(''),unbroken);
});

test('paraphrase suggestions match curated phrases in both directions with word boundaries',() => {
  const {paraphraseCandidates:candidates}=app();
  assert.equal(candidates('Can employees buy tickets?','Staff members can purchase tickets here.').length,2);
  assert.equal(candidates('Is admission at no cost?','Entry is free of charge.')[0].equivalent,'free of charge');
  assert.equal(candidates('When can visitors reserve a room?','They can book a room online.')[0].meaning_vi,'đặt phòng');
  assert.equal(candidates('When can visitors reserve a room?','The book is in a room upstairs.').length,0);
  assert.equal(candidates('Which employees are available?','The understaff members met here.').length,0);
});

test('paraphrase suggestions reject missing counterpart, negated and conditional contexts',() => {
  const {paraphraseCandidates:candidates}=app();
  assert.equal(candidates('Can employees buy tickets?','The event begins at nine.').length,0);
  for (const evidence of ['Entry is not free of charge.','Entry is no longer free of charge.','Entry is free of charge if a sponsor pays.']) assert.equal(candidates('Is entry at no cost?',evidence).length,0);
  assert.equal(candidates("Why can't staff members attend?",'Employees attend every year.').length,0);
});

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

test('transcript identifies evidence and spoken distractors on word boundaries',() => {
  const {transcriptAnnotations:annotate}=app();
  const item={questions:[{id:'q',labels:['A','B'],options:['nine','ten']}]};
  const result={feedback:[{id:'q',answer:'A',evidence:'The office opens at nine.'}]};
  const lines=['The office opens at NINE.','At ten, the maintenance crew arrives.','Often, maintenance starts early.'].map(text=>({text}));
  assert.deepEqual(JSON.parse(JSON.stringify(annotate(item,result,lines))),[
    {evidence:[1],distractors:[]},{evidence:[],distractors:[1]},{evidence:[],distractors:[]},
  ]);
});

test('transcript retains both self-correction cues and evidence spanning multiple sentences',() => {
  const {transcriptAnnotations:annotate}=app();
  const item={questions:[{id:'price',labels:['A','B'],options:['fifty pounds','fifteen pounds']},{id:'booking',labels:[],options:[]}]};
  const result={feedback:[{id:'price',answer:'A',evidence:'The new price is fifty pounds.'},{id:'booking',answer:'Friday',evidence:'It costs fifty pounds. Please book before Friday.'}]};
  const lines=[{text:'Fifteen pounds. Sorry, the new price is fifty pounds.'},{text:'Please book before Friday.'}];
  assert.deepEqual(JSON.parse(JSON.stringify(annotate(item,result,lines))),[
    {evidence:[1],distractors:[1]},{evidence:[2],distractors:[]},
  ]);
});

test('transcript reveals nothing before grading and accepts alternative correct labels',() => {
  const {transcriptAnnotations:annotate}=app();
  const item={questions:[{id:'q',labels:['A','B'],options:['At nine.','At ten.']}]},lines=[{text:'At nine.'},{text:'At ten.'}];
  assert.ok(annotate(item,null,lines).every(a=>!a.evidence.length&&!a.distractors.length));
  assert.ok(annotate(item,{feedback:[{id:'q',answer:'A / B'}]},lines).every(a=>a.evidence.length===1&&!a.distractors.length));
  assert.ok(annotate(item,{feedback:[{id:'q',answer:'unknown'}]},lines).every(a=>!a.evidence.length&&!a.distractors.length));
});

test('a queued flashcard review the server already applied is dropped without an error',async () => {
  const ctx = app(), errors = [];
  ctx.showError = error => errors.push(error.message);
  const reply = body => async () => ({ok:false,status:409,headers:{get:() => 'application/json'},json:async () => body});
  const item = {kind:'srs_review',path:'/srs/review',body:{word:'w',direction:'en_vi',version:1,quality:4},label:'Thẻ ôn tập'};
  ctx.fetch = reply({error:'Thẻ đã được ôn; tải lại danh sách',applied:true});
  assert.equal(await ctx.runQueued(item),'sent');
  assert.deepEqual(errors,[]);
  // Any other conflict still reaches the learner.
  ctx.fetch = reply({error:'Thẻ đã được ôn hoặc chưa đến hạn; tải lại danh sách'});
  assert.equal(await ctx.runQueued(item),'skip');
  assert.equal(errors.length,1);
});
