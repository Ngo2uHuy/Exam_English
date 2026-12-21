// One-off authoring aid: CMU Pronouncing Dictionary (public domain) is installed
// under %TEMP%/exam-phonetics, never as an application dependency.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const source = path.join(os.tmpdir(), 'exam-phonetics/node_modules/cmu-pronouncing-dictionary/index.js');
const map = {
  AA:'ɑ',AE:'æ',AH:'ʌ',AO:'ɔ',AW:'aʊ',AY:'aɪ',B:'b',CH:'tʃ',D:'d',DH:'ð',
  EH:'ɛ',ER:'ɝ',EY:'eɪ',F:'f',G:'ɡ',HH:'h',IH:'ɪ',IY:'i',JH:'dʒ',K:'k',L:'l',
  M:'m',N:'n',NG:'ŋ',OW:'oʊ',OY:'ɔɪ',P:'p',R:'ɹ',S:'s',SH:'ʃ',T:'t',TH:'θ',
  UH:'ʊ',UW:'u',V:'v',W:'w',Y:'j',Z:'z',ZH:'ʒ',
};
function convert(arpa) {
  const parts = arpa.split(' ').map(token => {
    const stress = token.match(/[012]$/)?.[0];
    const phone = token.replace(/[012]$/, '');
    let symbol = map[phone] || phone;
    if (phone === 'AH' && stress === '0') symbol = 'ə';
    if (phone === 'ER' && stress === '0') symbol = 'ɚ';
    return {phone,symbol,stress};
  });
  for (let i = parts.length - 1; i >= 0; i--) {
    const stress = parts[i].stress;
    if (stress !== '1' && stress !== '2') continue;
    let onset = i;
    while (onset > 0 && !/\d$/.test(arpa.split(' ')[onset-1])) onset--;
    parts[onset].symbol = (stress === '1' ? 'ˈ' : 'ˌ') + parts[onset].symbol;
  }
  return '/' + parts.map(p => p.symbol).join('') + '/';
}
(async () => {
  const {dictionary} = await import(pathToFileURL(source));
  const words = JSON.parse(fs.readFileSync(path.join(__dirname, 'vocab/supplement_a.json'))).words;
  const output = {};
  const missing = [];
  for (const {word} of words) {
    const parts = word.toLowerCase().split(/([ -])/);
    const phones = parts.map(part => part === ' ' || part === '-' ? part : dictionary[part]);
    if (phones.some((part,i) => parts[i] !== ' ' && parts[i] !== '-' && !part)) { missing.push(word); continue; }
    output[word] = '/' + phones.map((part,i) => parts[i] === ' ' || parts[i] === '-' ? ' ' : convert(part).slice(1,-1)).join('').replace(/  +/g,' ') + '/';
  }
  Object.assign(output, {
    mindfulness:'/ˈmaɪndfəlnəs/', pollinator:'/ˈpɑlɪneɪtɚ/', analyse:'/ˈænəlaɪz/',
    generalise:'/ˈdʒɛnɚəlaɪz/', metadata:'/ˈmɛtədeɪtə/', 'QR code':'/ˌkjuːˈɑɹ koʊd/',
    cybersecurity:'/ˌsaɪbɚsɪˈkjʊɹɪti/', coursework:'/ˈkɔɹswɝk/', bursary:'/ˈbɝsɚi/',
    enrolment:'/ɛnˈɹoʊlmənt/', postgraduate:'/ˌpoʊstˈɡɹædʒuət/', numeracy:'/ˈnumɚəsi/',
    summarise:'/ˈsʌməɹaɪz/', urbanisation:'/ˌɝbənəˈzeɪʃən/', revitalise:'/ɹiˈvaɪtəlaɪz/',
    fertiliser:'/ˈfɝtəlaɪzɚ/', pasteurisation:'/ˌpæstʃəɹəˈzeɪʃən/', flavour:'/ˈfleɪvɚ/',
    artefact:'/ˈɑɹtəfækt/',
  });
  fs.writeFileSync(path.join(__dirname, '_phonetics.cjs'), '// Broad North American IPA generated from public-domain CMU Pronouncing Dictionary; uncommon spellings checked manually.\nmodule.exports = ' + JSON.stringify(output,null,2) + ';\n');
  console.log('mapped', Object.keys(output).length, 'missing', missing.length, missing.join(', '));
})();
