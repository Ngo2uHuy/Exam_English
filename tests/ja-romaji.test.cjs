const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
// Shared vectors with src/ja/kana.rs: both sides must accept the same spellings.
const root=path.join(__dirname,'..'),vectors=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/ja-romaji.json'),'utf8'));
const sandbox={console};sandbox.window=sandbox.globalThis=sandbox;vm.createContext(sandbox);
for(const f of ['cjk.js','ja.js'])vm.runInContext(fs.readFileSync(path.join(root,'static',f),'utf8'),sandbox,{filename:f});
const ja=sandbox.EnglishPathJa;
test('toKana nhận mọi vector romaji chung với Rust',()=>{
  for(const [input,accepted] of vectors.to_kana)assert.ok(accepted.includes(ja.toKana(input)),`${input} -> ${ja.toKana(input)}, cần một trong ${accepted}`);
});
test('toKana: kana/kanji đi qua nguyên vẹn, katakana khi yêu cầu',()=>{
  assert.equal(ja.toKana('ひらがな漢字'),'ひらがな漢字');assert.equal(ja.toKana('ohayou',{kata:true}),'オハヨウ');
});
test('TTS kana: audio_script furigana becomes the reading; readings the server refuses are left out',async()=>{
  const bodies=[],box={console,AbortController};box.window=box.globalThis=box;
  box.fetch=async(url,init)=>{if(url.endsWith('/status'))return {ok:true,json:async()=>({langs:{ja:true}})};if(url.endsWith('/speech'))bodies.push(JSON.parse(init.body));return {ok:true,json:async()=>({}),arrayBuffer:async()=>new ArrayBuffer(0)};};
  vm.createContext(box);for(const f of ['cjk.js','ja.js'])vm.runInContext(fs.readFileSync(path.join(root,'static',f),'utf8'),box,{filename:f});
  await box.EnglishPathJa.prefetch([{text:'何人ですか。',furigana:'{何人|なんにん}ですか。'},{text:'「はい」と言いました。',furigana:'「はい」と{言|い}いました。'},{text:'{今日|きょう}は'}],new AbortController().signal);
  assert.deepEqual(bodies.map(b=>[b.text,b.reading]),[['何人ですか。','なんにんですか。'],['「はい」と言いました。',undefined],['今日は','きょうは']]);
});
test('jaRomaji (display): yōon keep their y, ん before a vowel/y is n\'',()=>{
  const app=fs.readFileSync(path.join(root,'static','app.js'),'utf8'),src=app.slice(app.indexOf('const JA_ROMA ='),app.indexOf('const jaTermLine'));
  const box={ja};vm.createContext(box);vm.runInContext(src+';this.jaRomaji=jaRomaji;',box);
  for(const [k,r] of [['きょう','kyou'],['びょういん','byouin'],['りょこう','ryokou'],['しゃしん','shashin'],['ちょっと','chotto'],['じゅぎょう','jugyou'],['きんえん',"kin'en"],['ほんや',"hon'ya"],['しんぶん','shinbun'],['コーヒー','koohii'],['まっちゃ','matcha']])assert.equal(box.jaRomaji(k),r,k);
});
