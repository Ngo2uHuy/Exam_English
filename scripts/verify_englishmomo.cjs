'use strict';
// Read-only deletion-readiness audit. Requires the local private backup folder.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const root=path.resolve(__dirname,'..'),archive=path.join(root,'legacy/englishmomo');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const report=JSON.parse(fs.readFileSync(path.join(archive,'manifest.json'),'utf8'));
const assets=JSON.parse(fs.readFileSync(path.join(archive,'assets-manifest.json'),'utf8'));
const canonical=JSON.parse(fs.readFileSync(path.join(archive,'catalog.json'),'utf8'));
const assert=(ok,message)=>{if(!ok)throw Error(message);};
assert(sha(Buffer.from(JSON.stringify(canonical)))===report.content_sha256,'Canonical content checksum mismatch');
for(const f of report.files)assert(sha(fs.readFileSync(path.join(archive,'source',f.path)))===f.sha256,'Source archive mismatch: '+f.path);
const captures=JSON.parse(fs.readFileSync(path.join(archive,'private/captures-manifest.json'),'utf8'));
for(const f of captures)assert(sha(fs.readFileSync(path.join(archive,'private/captures',f.path)))===f.sha256,'Captured payload mismatch: '+f.path);
const snapshots=['prisma/dev.db','prisma/dev-before-fsrs.db','englishmomo-before-crawl-20261022.db','englishmomo-before-mochi-20261022.db'];
for(const file of snapshots){const db=new DatabaseSync(path.join(archive,'private',file),{readOnly:true});try{assert(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','Corrupt SQLite snapshot: '+file);assert(db.prepare('PRAGMA foreign_key_check').all().length===0,'Foreign key error: '+file);}finally{db.close();}}
// Editorial corrections (IPA, examples, Vietnamese meaning) are allowed after migration;
// ids, terms, images and lesson links must still match the archive exactly.
const editable=new Set(['ipa','example_en','example_vi','meaning_vi','part_of_speech']);
let corrected=0;
for(const [name,key]of [['courses','courses'],['course_lessons','lessons'],['course_words','words']]){
  const rows=JSON.parse(fs.readFileSync(path.join(root,'content/englishmomo',name+'.json'),'utf8'))[name];
  assert(rows.length===canonical[key].length,'Record count mismatch: '+name);
  for(let i=0;i<rows.length;i++){
    const old={...canonical[key][i]};if(assets[old.image_url]?.file)old.image_url='/api/assets/'+assets[old.image_url].file;
    assert(JSON.stringify(Object.keys(rows[i]))===JSON.stringify(Object.keys(old)),'Record shape mismatch: '+rows[i].id);
    let edited=false;
    for(const k of Object.keys(old)){
      if(JSON.stringify(rows[i][k])===JSON.stringify(old[k]))continue;
      assert(name==='course_words'&&editable.has(k)&&typeof rows[i][k]==='string','Record field mismatch: '+rows[i].id+'.'+k);
      edited=true;
    }
    corrected+=edited;
  }
}
console.log(`Editorial corrections since migration: ${corrected} word(s)`);
for(const r of Object.values(assets).filter(r=>r.file))assert(sha(fs.readFileSync(path.join(root,'content/assets',r.file)))===r.sha256,'Image checksum mismatch: '+r.file);
const source=process.argv[2];
if(source){
  for(const f of report.files)assert(sha(fs.readFileSync(path.join(source,f.path)))===f.sha256,'Source changed after migration: '+f.path);
  for(const f of captures)assert(sha(fs.readFileSync(path.join(source,f.path)))===f.sha256,'Source capture changed: '+f.path);
  const db=new DatabaseSync(path.join(source,'prisma/dev.db'),{readOnly:true});
  try{
    const courses=db.prepare('SELECT id,slug,title,goal,description,"order" FROM Course ORDER BY "order",id').all();
    const lessons=db.prepare('SELECT id,courseId course_id,title,subtitle,emoji,imageUrl image_url,"order" FROM Lesson ORDER BY "order",id').all();
    const words=db.prepare('SELECT id,lessonId lesson_id,term,ipa,partOfSpeech part_of_speech,meaningVi meaning_vi,exampleEn example_en,exampleVi example_vi,imageUrl image_url FROM Word ORDER BY lessonId,id').all();
    assert(sha(Buffer.from(JSON.stringify({courses,lessons,words})))===report.content_sha256,'Source database content changed after migration');
    assert(db.prepare('SELECT COUNT(*) n FROM UserWord').get().n===0,'New source progress needs migration');
    assert(db.prepare('SELECT COUNT(*) n FROM User').get().n===report.counts.users,'Source accounts changed');
  }finally{db.close();}
}
const missing=Object.entries(assets).filter(([url,r])=>r.error);
assert(missing.length===1&&missing[0][1].error==='HTTP 404','Unexpected missing illustrations');
console.log(JSON.stringify({verified:true,source_compared:!!source,counts:report.counts,archived_files:report.files.length,captures:captures.length,sqlite_snapshots:snapshots.length,cached_images:Object.values(assets).filter(r=>r.file).length,upstream_missing_images:missing.length,source_modified:false}));
