const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{spawnSync}=require('node:child_process');
// Stroke grading in static/cjk.js (DOM-free part) against the shipped data; Korean jamo has no page yet, so this is its component test.
const root=path.join(__dirname,'..');
const sandbox={console};sandbox.window=sandbox.globalThis=sandbox;vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root,'static','cjk.js'),'utf8'),sandbox,{filename:'cjk.js'});
const S=sandbox.EnglishPathCjk.strokes;
const load=f=>JSON.parse(fs.readFileSync(path.join(root,'content',f),'utf8')).char_strokes;
const ko=load('ko/strokes/jamo.json'),zh=load('zh/strokes/hanzi.json'),kana=load('ja/strokes/kana.json'),kanji=load('ja/strokes/kanji.json');
// Deterministic hand wobble: a few box units of noise plus a small offset, like a finger on a phone.
const wobble=(pts,seed=1,shift=[25,-20])=>{let s=seed;const r=()=>((s=(s*16807)%2147483647)/2147483647-.5)*30;return S.resample(pts,30).map(([x,y])=>[x+shift[0]+r(),y+shift[1]+r()]);};
const run=(data,order,opts)=>{const s=S.strokeSession(data,opts),out=[];for(const i of order)out.push(s.attempt(wobble(data.medians[i],i+1)));return {s,out};};

test('Hangul: 40 jamo, standard stroke counts, every jamo written in order passes with 0 mistakes',()=>{
  const count={'ㄱ':1,'ㄴ':1,'ㄷ':2,'ㄹ':3,'ㅁ':3,'ㅂ':4,'ㅅ':2,'ㅇ':1,'ㅈ':2,'ㅊ':3,'ㅋ':2,'ㅌ':3,'ㅍ':4,'ㅎ':3,'ㄲ':2,'ㄸ':4,'ㅃ':8,'ㅆ':4,'ㅉ':4,
    'ㅏ':2,'ㅑ':3,'ㅓ':2,'ㅕ':3,'ㅗ':2,'ㅛ':3,'ㅜ':2,'ㅠ':3,'ㅡ':1,'ㅣ':1,'ㅐ':3,'ㅒ':4,'ㅔ':3,'ㅖ':4,'ㅘ':4,'ㅙ':5,'ㅚ':3,'ㅝ':4,'ㅞ':5,'ㅟ':3,'ㅢ':2};
  assert.deepEqual(Object.keys(ko).sort(),Object.keys(count).sort());
  for(const [ch,d] of Object.entries(ko)){
    assert.equal(d.strokes.length,count[ch],ch);assert.equal(d.medians.length,count[ch],ch);
    for(const m of d.medians)for(const p of m)assert.ok(p.every(v=>Number.isInteger(v)&&v>=0&&v<=1024),ch);
    const {s,out}=run(d,d.medians.map((_,i)=>i));
    assert.ok(out.every(r=>r.ok),`${ch}: ${JSON.stringify(out.filter(r=>!r.ok))}`);assert.equal(s.done,true);assert.equal(s.mistakes,0);
  }
});

test('Hangul: ㅇ starts at the top and goes counter-clockwise; clockwise is "direction"',()=>{
  const m=ko['ㅇ'].medians[0];assert.ok(m[0][1]<300);assert.ok(m[6][0]<m[0][0],'moves left first');
  const r=S.strokeSession(ko['ㅇ']).attempt([...m].reverse());assert.equal(r.ok,false);assert.equal(r.reason,'direction');
});

test('wrong order is caught and costs a mistake; the expected stroke still counts after',()=>{
  for(const [ch,d] of [['ㄷ',ko['ㄷ']],['ㅏ',ko['ㅏ']],['十',zh['十']],['あ',kana['あ']]]){
    const s=S.strokeSession(d),wrong=s.attempt(wobble(d.medians[1],7));
    assert.equal(wrong.ok,false,ch);assert.equal(wrong.reason,'order',ch);assert.equal(s.index,0);assert.equal(s.mistakes,1);
    for(let i=0;i<d.medians.length;i++)assert.equal(s.attempt(wobble(d.medians[i],i+3)).ok,true,`${ch} stroke ${i+1}`);
    assert.equal(s.done,true);assert.equal(s.mistakes,1);
  }
});

test('reversed stroke is "direction", a far stroke is "shape", a stub is "short"',()=>{
  const d=ko['ㅡ'],m=d.medians[0];
  assert.equal(S.strokeSession(d).attempt([...m].reverse()).reason,'direction');
  assert.equal(S.strokeSession(d).attempt([[160,150],[864,150]]).reason,'shape');
  assert.equal(S.strokeSession(d).attempt([[160,512],[260,512]]).reason,'short');
});

test('hint after the configured number of misses (quiz 3, trace 2), reset by a correct stroke',()=>{
  const d=ko['ㅏ'],bad=[[100,900],[120,880]];
  const quiz=S.strokeSession(d,{hintAfter:3});assert.deepEqual([1,2,3].map(()=>quiz.attempt(bad).hint),[false,false,true]);
  assert.equal(quiz.attempt(d.medians[0]).ok,true);assert.equal(quiz.attempt(bad).hint,false);assert.equal(quiz.mistakes,4);
  const trace=S.strokeSession(d,{hintAfter:2});assert.deepEqual([1,2].map(()=>trace.attempt(bad).hint),[false,true]);
});

test('every shipped character can be written in order with a wobbly hand (zh, ja kana/kanji, ko)',()=>{
  const fails=[];
  for(const set of [zh,kana,kanji,ko])for(const [ch,d] of Object.entries(set)){
    const {out}=run(d,d.medians.map((_,i)=>i));const bad=out.findIndex(r=>!r.ok);if(bad>=0)fails.push(`${ch}#${bad+1}:${out[bad].reason}`);
  }
  assert.deepEqual(fails,[]);
});

test('stroke data: build scripts regenerate byte-identical files (offline-safe --check)',()=>{
  for(const s of ['zh/build_strokes','ja/build_strokes','ko/build_strokes']){
    const r=spawnSync(process.execPath,[`scripts/${s}.cjs`,'--check'],{cwd:root,encoding:'utf8'});assert.equal(r.status,0,s+': '+r.stderr+r.stdout);
  }
  const zhHead=JSON.parse(fs.readFileSync(path.join(root,'content/zh/strokes/hanzi.json'),'utf8')),jaHead=JSON.parse(fs.readFileSync(path.join(root,'content/ja/strokes/kanji.json'),'utf8'));
  assert.match(zhHead.license,/Arphic Public License/);assert.ok(fs.existsSync(path.join(root,'content/zh/strokes/ARPHICPL.TXT')));
  assert.match(jaHead.source,/KanjiVG/);assert.match(jaHead.license,/CC BY-SA 3\.0/);
  for(const lang of ['zh','ja']){const m=JSON.parse(fs.readFileSync(path.join(root,`scripts/${lang}/strokes_sources.json`),'utf8'));for(const f of m.files){assert.match(f.sha256,/^[0-9a-f]{64}$/,f.id);assert.match(f.url,/^https:\/\//);assert.ok(f.license)}}
});
