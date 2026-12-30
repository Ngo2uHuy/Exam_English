const{test}=require('node:test'),assert=require('node:assert/strict');
const{candidates}=require('../scripts/collect/curate-word-relations.cjs');
test('relation candidates keep useful lexical content and remove function words',()=>{const rows=candidates();assert.ok(rows.length>100);assert.equal(rows.some(r=>r.term==='the'),false);assert.equal(rows.some(r=>r.term==='problem'),true);assert.ok(rows.every(r=>/^[a-z][a-z'-]{2,40}$/.test(r.term)));assert.ok(rows.every(r=>['noun','verb','adjective','adverb'].includes(r.part_of_speech)));});
