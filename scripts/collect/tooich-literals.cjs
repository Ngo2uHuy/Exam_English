// Read exposed JS data literals without executing downloaded JavaScript.
class LiteralReader {
  constructor(source, lookup = null, position = 0) { this.source = source; this.lookup = lookup; this.position = position; }
  space() { while (/\s/.test(this.source[this.position] || '') && this.position < this.source.length) this.position++; }
  take(token) { this.space(); if (!this.source.startsWith(token, this.position)) throw new Error(`Literal cần ${token} tại ${this.position}`); this.position += token.length; }
  string() {
    this.space(); const quote = this.source[this.position++];
    if (quote !== '"' && quote !== "'") throw new Error('Literal cần chuỗi');
    let out = '';
    while (this.position < this.source.length) {
      let c = this.source[this.position++];
      if (c === quote) return out;
      if (c !== '\\') { out += c; continue; }
      c = this.source[this.position++];
      if (c === 'x' || c === 'u') {
        const n = c === 'x' ? 2 : 4, hex = this.source.slice(this.position, this.position + n);
        if (!new RegExp(`^[0-9a-f]{${n}}$`, 'i').test(hex)) throw new Error('Escape literal sai');
        out += String.fromCharCode(parseInt(hex, 16)); this.position += n;
      } else out += ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' })[c] ?? c;
    }
    throw new Error('Chuỗi literal chưa đóng');
  }
  value() {
    this.space(); const c = this.source[this.position];
    if (c === '"' || c === "'") return this.string();
    if (c === '{') {
      this.position++; const result = Object.create(null);
      while (true) {
        this.space(); if (this.source[this.position] === '}') { this.position++; return result; }
        const key = this.string();
        if (Object.hasOwn(result, key)) throw new Error('Trùng khóa literal');
        this.take(':'); result[key] = this.value(); this.space();
        if (this.source[this.position] === '}') { this.position++; return result; }
        this.take(',');
      }
    }
    if (c === '[') {
      this.position++; const result = [];
      while (true) {
        this.space(); if (this.source[this.position] === ']') { this.position++; return result; }
        result.push(this.value()); this.space();
        if (this.source[this.position] === ']') { this.position++; return result; }
        this.take(',');
      }
    }
    const tail = this.source.slice(this.position);
    if (tail.startsWith('JSON[')) {
      this.position += 5; const method = this.value();
      if (method !== 'parse') throw new Error('Chỉ đọc JSON.parse literal');
      this.take(']('); const text = this.value();
      if (typeof text !== 'string') throw new Error('JSON.parse cần string literal');
      const data = JSON.parse(text); this.take(')'); return data;
    }
    const call = tail.match(/^_0x4be0f5\((0x[0-9a-f]+)\)/i);
    if (call && this.lookup) {
      this.position += call[0].length; const value = this.lookup(Number(call[1]));
      if (typeof value !== 'string') throw new Error('String lookup ngoài bảng');
      return value;
    }
    const number = tail.match(/^(?:0x[0-9a-f]+|\d+(?:\.\d+)?)/i);
    if (number) { this.position += number[0].length; return Number(number[0]); }
    for (const [token, value] of [['true', true], ['false', false], ['null', null], ['!0x0', true], ['!0x1', false]]) {
      if (tail.startsWith(token)) { this.position += token.length; return value; }
    }
    throw new Error(`Biểu thức không phải literal tại ${this.position}`);
  }
}

function readDrills(source) {
  // This frontend version uses a plain rotated array of string literals.
  // Fail on a changed layout instead of evaluating code from the site.
  const arrayStart = source.indexOf('function _0x8f35(){');
  const target = source.match(/\(_0x8f35,(0x[0-9a-f]+)\)\);/i);
  const dataStart = source.match(/const \w+=\{['"]drill-nouns['"]:/);
  if (arrayStart < 0 || !target || !dataStart) throw new Error('Bố cục dữ liệu grammar frontend đã đổi');
  const array = new LiteralReader(source, null, source.indexOf('[', arrayStart)).value();
  if (!array.length || array.some(s => typeof s !== 'string')) throw new Error('Bảng string không hợp lệ');
  const at = i => parseInt(array[i - 0x140]); let aligned = false;
  for (let n = 0; n < array.length; n++) {
    const value = at(0x34f) * (at(0x3d4) / 2) + at(0x342) / 3 * (-at(0x2c7) / 4)
      + at(0x2c2) / 5 - at(0x402) / 6 * (at(0x57b) / 7) + at(0x583) / 8 * (at(0x3e1) / 9)
      + at(0x4ac) / 10 * (-at(0x1e9) / 11) + at(0x1d6) / 12;
    if (value === Number(target[1])) { aligned = true; break; }
    array.push(array.shift());
  }
  if (!aligned) throw new Error('Bố cục bảng string grammar đã đổi');
  return new LiteralReader(source, i => array[i - 0x140], source.indexOf('{', dataStart.index)).value();
}
module.exports = { LiteralReader, readDrills };
