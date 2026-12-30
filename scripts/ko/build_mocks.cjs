#!/usr/bin/env node
// authoring/topik1_mock{n}.txt (AI soạn) -> content/ko/mocks/topik1/*.json. --check: sinh lại và so byte.
const { fs, path, authDir, emit, jsonFile, cli } = require('./lib.cjs');
const { parse, build } = require('./build_items.cjs');

const SETS = [1, 2, 3];
function mock(n) {
  const testId = `topik1-mock${n}`;
  const entries = parse(fs.readFileSync(path.join(authDir, `topik1_mock${n}.txt`), 'utf8').replace(/\r/g, ''));
  const items = Object.values(build(entries, testId)).flatMap(text => JSON.parse(text).items);
  return Object.fromEntries(['listening', 'reading'].map(skill => [`content/ko/mocks/topik1/mock${n}-${skill}.json`,
    jsonFile({}, { items: items.filter(i => i.skill === skill).map(i => ({ ...i, test_id: testId })) })]));
}
module.exports = { SETS, mock };
if (require.main === module) cli(() => {
  emit(Object.assign({}, ...SETS.map(mock)), process.argv.includes('--check'));
  console.log(`${SETS.length} bộ đề TOPIK I`);
});
