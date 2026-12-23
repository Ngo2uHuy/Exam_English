const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('requested website catalog has verified links, access notes and correct provider domains',()=>{
  const all=JSON.parse(fs.readFileSync(path.join(__dirname,'../content/resources/websites.json'),'utf8')).resources;
  const hosts={'ETS':'www.ets.org','STUDY4':'study4.com','TOEIC Test Pro':'estudyme.com','Exam English':'www.examenglish.com','TOEIC Training':'www.toeic-training.com','British Council':'takeielts.britishcouncil.org','IELTS.org':'ielts.org','IDP IELTS':'ielts.idp.com','IELTS Liz':'ieltsliz.com','IELTS Advantage':'www.ieltsadvantage.com'};
  // Original curated set is pinned; later additions only get the generic checks below.
  const resources=all.slice(0,40);
  assert.ok(all.length>=40);
  assert.equal(new Set(all.map(r=>r.id)).size,all.length);
  assert.equal(new Set(all.map(r=>r.url)).size,all.length);
  for(const r of all.slice(40)){assert.equal(new URL(r.url).protocol,'https:');assert.match(r.verified_at,/^\d{4}-\d{2}-\d{2}$/);assert.ok(r.license_note_vi.length>10&&r.description_vi.length>10);}
  assert.equal(resources.length,40);
  assert.equal(new Set(resources.map(r=>r.id)).size,40);
  assert.equal(new Set(resources.map(r=>r.url)).size,40);
  assert.equal(new Set(resources.map(r=>r.provider)).size,10);
  for(const r of resources){
    const url=new URL(r.url);assert.equal(url.protocol,'https:');assert.equal(url.hostname,hosts[r.provider]);
    assert.match(r.verified_at,/^\d{4}-\d{2}-\d{2}$/);
    for(const key of ['title','description_vi','license_note_vi','check_note_vi'])assert.ok(r[key].length>10,`${r.id}: ${key}`);
  }
  assert.ok(resources.some(r=>r.access==='free_limited'));
});
