// Local-only, repeatable migration. Never modifies the source project.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {DatabaseSync,backup} = require('node:sqlite');
const root = path.resolve(__dirname,'..');
const source = path.resolve(process.argv[2] || 'D:/Project/EnglishMoMo');
const dest = path.join(root,'legacy/englishmomo');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const write = (file,data) => { fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,data); };
async function main() {
  if (source === root || !fs.existsSync(path.join(source,'prisma/dev.db'))) throw Error('Invalid EnglishMoMo source');
  const db = new DatabaseSync(path.join(source,'prisma/dev.db'),{readOnly:true});
  let courses,lessons,words,counts;
  try {
    courses = db.prepare('SELECT id,slug,title,goal,description,"order" FROM Course ORDER BY "order",id').all();
    lessons = db.prepare('SELECT id,courseId course_id,title,subtitle,emoji,imageUrl image_url,"order" FROM Lesson ORDER BY "order",id').all();
    words = db.prepare('SELECT id,lessonId lesson_id,term,ipa,partOfSpeech part_of_speech,meaningVi meaning_vi,exampleEn example_en,exampleVi example_vi,imageUrl image_url FROM Word ORDER BY lessonId,id').all();
    counts = {courses:courses.length,lessons:lessons.length,words:words.length,users:db.prepare('SELECT COUNT(*) n FROM User').get().n,progress:db.prepare('SELECT COUNT(*) n FROM UserWord').get().n};
    const snapshot = path.join(dest,'private/prisma/dev.db');
    fs.mkdirSync(path.dirname(snapshot),{recursive:true});
    // SQLite backup API includes committed WAL data. Never overwrite an earlier snapshot.
    if (!fs.existsSync(snapshot)) await backup(db,snapshot);
    else {
      const old = new DatabaseSync(snapshot,{readOnly:true});
      try { if (old.prepare('SELECT COUNT(*) n FROM UserWord').get().n !== counts.progress) throw Error('Source progress changed; preserve a new private snapshot before rerunning'); }
      finally { old.close(); }
    }
  } finally { db.close(); }
  const manifest = [];
  const privateFiles = [];
  function preserve(dir,relative='') {
    for (const ent of fs.readdirSync(dir,{withFileTypes:true})) {
      const rel = path.posix.join(relative,ent.name);
      if (ent.isSymbolicLink()) throw Error('Refuse symlink: '+rel);
      if (ent.isDirectory()) {
        if (!['node_modules','.next','.git'].includes(ent.name)) preserve(path.join(dir,ent.name),rel);
        continue;
      }
      if (!ent.isFile() || ent.name === '.env' || ent.name.endsWith('.tsbuildinfo') || /\.db(?:-wal|-shm)?$/.test(ent.name)) continue;
      // Captured API payloads remain private even if they currently contain only content.
      const privateFile = rel.startsWith('.mochi-crawl/');
      const bytes = fs.readFileSync(path.join(source,rel));
      const output = path.join(dest,privateFile?'private/captures':'source',rel);
      write(output,bytes);
      const record = {path:rel,bytes:bytes.length,sha256:hash(bytes)};
      (privateFile ? privateFiles : manifest).push(record);
    }
  }
  preserve(source);
  const snapshots = ['englishmomo-before-crawl-20261022.db','englishmomo-before-mochi-20261022.db','prisma/dev-before-fsrs.db'];
  for (const rel of snapshots) {
    const input = path.join(source,rel);
    if (!fs.existsSync(input)) continue;
    const output = path.join(dest,'private',rel);fs.mkdirSync(path.dirname(output),{recursive:true});
    if (!fs.existsSync(output)) { const old = new DatabaseSync(input,{readOnly:true}); try { await backup(old,output); } finally {old.close();} }
  }
  for (const [table,rows] of [['courses',courses],['course_lessons',lessons],['course_words',words]]) {
    write(path.join(root,'content/englishmomo',table+'.json'),JSON.stringify({[table]:rows},null,2)+'\n');
  }
  write(path.join(dest,'catalog.json'),JSON.stringify({courses,lessons,words},null,2)+'\n');
  // Raw captures are not needed to run the migrated app; keep their checksums private.
  write(path.join(dest,'private/captures-manifest.json'),JSON.stringify(privateFiles,null,2)+'\n');
  const report = {format:1,source_project:'EnglishMoMo',counts,files:manifest,captured_files:privateFiles.length,excluded:['node_modules','.next','.git','.env','*.tsbuildinfo'],account_policy:'Accounts/password hashes stay in private SQLite snapshots; use existing Exam_English account. No learning progress existed at migration time.',content_sha256:hash(Buffer.from(JSON.stringify({courses,lessons,words})))};
  write(path.join(dest,'manifest.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({counts,preserved_files:manifest.length,private_captures:privateFiles.length,content_sha256:report.content_sha256}));
}
main().catch(error=>{ console.error(error.message);process.exitCode=1; });
