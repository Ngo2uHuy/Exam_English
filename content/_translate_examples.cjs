// One-off authoring aid for our original example sentences. Translation output
// is reviewed and saved locally; the running app does not call this service.
const fs = require('node:fs');
const path = require('node:path');
const words = JSON.parse(fs.readFileSync(path.join(__dirname, 'vocab/supplement_a.json'))).words;
const output = {};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function translate(batch) {
  const query = batch.map(word => word.example).join('\n');
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=' + encodeURIComponent(query);
  const response = await fetch(url);
  if (!response.ok) throw Error(`Translation service HTTP ${response.status}`);
  const data = await response.json();
  const lines = data[0].map(entry => entry[0]).join('').trim().split('\n');
  if (lines.length !== batch.length) throw Error(`Expected ${batch.length} lines, got ${lines.length}`);
  return lines;
}
(async () => {
  for (let index = 0; index < words.length; index += 15) {
    const batch = words.slice(index, index + 15);
    let lines;
    try { lines = await translate(batch); }
    catch (error) {
      console.error('Batch failed; retrying single lines', index, error.message);
      lines = [];
      for (const entry of batch) lines.push((await translate([entry]))[0]);
    }
    batch.forEach((entry, offset) => {output[entry.word] = lines[offset];});
    await pause(120);
  }
  fs.writeFileSync(path.join(__dirname, '_example_vi.cjs'), '// Vietnamese translations of original example sentences.\nmodule.exports = ' + JSON.stringify(output,null,2) + ';\n');
  console.log('translated', Object.keys(output).length);
})().catch(error => {console.error(error); process.exitCode = 1;});
