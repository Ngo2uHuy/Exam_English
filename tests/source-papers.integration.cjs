'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {startServer,client} = require('./real-server.cjs');

const archivePath = path.resolve(__dirname,'../data/content/collected/ielts/collected.json');
test('source papers use the archive, grade grouped answers in any order and keep results per account', {
  skip: !fs.existsSync(archivePath) && 'Cần snapshot IELTS đã tích hợp',
}, async () => {
  const server = await startServer({env:{CONTENT_DIR:path.resolve(__dirname,'../data/content')}});
  try {
    const a = client(server.base), b = client(server.base);
    const archive = require(archivePath);
    const ieltsIntegration = archive.items;
    await a.request('/tests/ielts-papers','GET',undefined,401);
    await a.request('/auth/register','POST',{username:'source_a',password:'test-password-123'},201);
    await b.request('/auth/register','POST',{username:'source_b',password:'test-password-123'},201);
    await a.request('/profile','PUT',{exam:'ielts',target:7,daily_minutes:30});
    const {papers} = await a.request('/tests/ielts-papers');
    const expectedIelts = ieltsIntegration.length ? 40 : 0;
    assert.equal(papers.filter(paper => paper.skill === 'reading').length,expectedIelts);
    assert.equal(papers.filter(paper => paper.skill === 'listening').length,expectedIelts);
    assert.equal((await a.request('/tests/toeic-papers')).papers.length,16);

    if (!ieltsIntegration.length) return;

    const groupItem = ieltsIntegration.find(item => item.skill === 'reading' && item.unordered_answers.length);
    const testId = groupItem.test_id;
    await a.request('/tests','POST',{exam:'ielts',skill:'listening',mode:'full',test_id:testId},400);
    const makeReading = () => a.request('/tests','POST',{exam:'ielts',skill:'reading',mode:'full',test_id:testId});
    const reading = await makeReading();
    assert.equal(reading.paper.kind,'ielts_source');
    assert.equal(reading.duration_sec,3600);
    assert.equal(reading.items.length,3);
    assert.equal(reading.items.flatMap(item => item.questions).length,40);
    assert.ok(reading.items.every(item => item.questions.every(question => !Object.hasOwn(question,'answer'))));

    const answers = Object.fromEntries(ieltsIntegration.filter(item => item.test_id === testId).map(item => {
      const slots = Object.fromEntries(item.questions.map(question => [question.id,question.answer[0]]));
      for (const group of item.unordered_answers) {
        const keys = item.questions.find(question => question.id === group[0]).answer.slice().reverse();
        group.forEach((id,i) => { slots[id] = keys[i]; });
      }
      return [item.id,slots];
    }));
    const grade = await a.request(`/tests/${reading.attempt_id}/submit`,'POST',{answers});
    assert.equal(grade.total,40);
    assert.equal(grade.correct,40);
    const repeat = await makeReading();
    const [first,second] = groupItem.unordered_answers[0];
    answers[groupItem.id][second] = answers[groupItem.id][first];
    const gradedRepeat = await a.request(`/tests/${repeat.attempt_id}/submit`,'POST',{answers});
    assert.equal(gradedRepeat.correct,39);
    assert.equal((await a.request('/tests/ielts-papers')).papers.find(paper => paper.id === testId).last_score.correct,39);
    assert.equal((await b.request('/tests/ielts-papers')).papers.find(paper => paper.id === testId).last_score,null);

    const fullAudio = ieltsIntegration.find(item => item.skill === 'listening' && item.source_full_listening_sec);
    const listening = await a.request('/tests','POST',{exam:'ielts',skill:'listening',mode:'full',test_id:fullAudio.test_id});
    assert.ok(listening.items[0].source_recording);
    assert.equal(listening.items[0].audio_file,null);
    const claim = await a.request(`/tests/${listening.attempt_id}/audio`,'POST',{item_id:listening.items[0].id});
    await a.request(`/tests/${listening.attempt_id}/audio`,'POST',{item_id:listening.items[1].id},409);
    const url = `${server.base}/api/ielts-source/media/${claim.audio_file}`;
    assert.equal((await fetch(url)).status,401);
    const response = await fetch(url,{headers:{Cookie:a.cookie}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type'),'audio/mpeg');
    assert.ok((await response.arrayBuffer()).byteLength > 1000);
  } finally {
    await server.stop();
  }
});
