// Hình học nét chữ dùng chung cho scripts/{zh,ja,ko}/build_strokes.cjs (chỉ stdlib).
// Dữ liệu ra: hộp 1024×1024, trục y hướng xuống; mỗi chữ {strokes:[path d viền], medians:[[[x,y],...]]}.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const BOX = 1024;

const TOKEN = /[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

// Đường SVG -> các đa tuyến (điểm tuyệt đối). Cung tròn (A) không có trong KanjiVG/MMAH nên báo lỗi.
function flatten(d, steps = 16) {
  const tok = d.match(TOKEN) || [];
  if (tok.join('').length !== d.replace(/[\s,]/g, '').length) throw new Error(`path lạ: ${d.slice(0, 60)}`);
  const lines = []; let line = null, i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, prev = '';
  const num = () => { const v = Number(tok[i++]); if (!Number.isFinite(v)) throw new Error(`path thiếu số: ${d.slice(0, 60)}`); return v; };
  const push = (px, py) => { line.push([px, py]); };
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      push(u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
    }
  };
  const quad = (x1, y1, ex, ey) => {
    for (let k = 1; k <= steps; k++) { const t = k / steps, u = 1 - t; push(u * u * x + 2 * u * t * x1 + t * t * ex, u * u * y + 2 * u * t * y1 + t * t * ey); }
  };
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    else if (!cmd) throw new Error(`path không bắt đầu bằng lệnh: ${d.slice(0, 60)}`);
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { if (line) push(sx, sy); x = sx; y = sy; prev = C; cmd = ''; continue; }
    if (C === 'M') {
      x = ox + num(); y = oy + num(); sx = x; sy = y; line = [[x, y]]; lines.push(line);
      cmd = rel ? 'l' : 'L'; prev = 'M'; continue;
    }
    if (!line) throw new Error(`path thiếu M: ${d.slice(0, 60)}`);
    if (C === 'L') { x = ox + num(); y = oy + num(); push(x, y); }
    else if (C === 'H') { x = ox + num(); push(x, y); }
    else if (C === 'V') { y = oy + num(); push(x, y); }
    else if (C === 'C' || C === 'S') {
      let x1, y1;
      if (C === 'S') { [x1, y1] = prev === 'C' || prev === 'S' ? [2 * x - cx, 2 * y - cy] : [x, y]; }
      else { x1 = ox + num(); y1 = oy + num(); }
      const x2 = ox + num(), y2 = oy + num(), ex = ox + num(), ey = oy + num();
      cubic(x1, y1, x2, y2, ex, ey); cx = x2; cy = y2; x = ex; y = ey;
    } else if (C === 'Q' || C === 'T') {
      let x1, y1;
      if (C === 'T') { [x1, y1] = prev === 'Q' || prev === 'T' ? [2 * x - cx, 2 * y - cy] : [x, y]; }
      else { x1 = ox + num(); y1 = oy + num(); }
      const ex = ox + num(), ey = oy + num();
      quad(x1, y1, ex, ey); cx = x1; cy = y1; x = ex; y = ey;
    } else throw new Error(`lệnh path chưa hỗ trợ: ${cmd}`);
    prev = C;
  }
  return lines;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const len = pts => pts.slice(1).reduce((s, p, k) => s + dist(pts[k], p), 0);

// Chia lại đa tuyến thành các điểm cách đều `step`.
function resample(pts, step) {
  const clean = pts.filter((p, k) => k === 0 || dist(p, pts[k - 1]) > 1e-6);
  if (clean.length < 2) return clean.length ? [clean[0], clean[0]] : [];
  const total = len(clean), n = Math.max(1, Math.round(total / step)), out = [clean[0]];
  let seg = 0, acc = 0;
  for (let k = 1; k < n; k++) {
    const target = total * k / n;
    while (acc + dist(clean[seg], clean[seg + 1]) < target) { acc += dist(clean[seg], clean[seg + 1]); seg++; }
    const t = (target - acc) / dist(clean[seg], clean[seg + 1]), a = clean[seg], b = clean[seg + 1];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  out.push(clean[clean.length - 1]);
  return out;
}

// Douglas–Peucker: bỏ điểm lệch đường thẳng dưới `tol`.
function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = -1, far = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay);
    for (let k = a + 1; k < b; k++) {
      const [px, py] = pts[k];
      const dd = L < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / L;
      if (dd > far) { far = dd; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, k) => keep[k]);
}

// Viền của một nét vẽ bằng bút tròn bán kính `half` dọc đường tâm: mép trái đi tới, đầu tròn, mép phải đi lui, đầu tròn.
// Chỗ gấp tạo vòng tự cắt ở mép trong; tô theo nonzero (mặc định của SVG) vẫn kín nên không cần phép hợp hình.
function outline(center, half, step = 6) {
  const p = resample(center, step);
  if (p.length < 2 || dist(p[0], p[p.length - 1]) < 1e-6 && len(p) < 1e-6) {
    const c = p[0] || center[0]; return arc(c, half, 0, -2 * Math.PI, 24);
  }
  const normals = [];
  for (let k = 0; k + 1 < p.length; k++) {
    const dx = p[k + 1][0] - p[k][0], dy = p[k + 1][1] - p[k][1], L = Math.hypot(dx, dy) || 1;
    normals.push(Math.atan2(dx / L, -dy / L)); // góc của pháp tuyến (-dy, dx)
  }
  const left = [], right = [];
  for (let k = 0; k < p.length; k++) {
    const a0 = normals[Math.max(0, k - 1)], a1 = normals[Math.min(normals.length - 1, k)];
    let turn = a1 - a0; while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
    const n = Math.ceil(Math.abs(turn) / (Math.PI / 12));
    for (let j = n ? 0 : 1; j <= Math.max(1, n); j++) {
      const a = n ? a0 + turn * j / n : a1;
      left.push([p[k][0] + half * Math.cos(a), p[k][1] + half * Math.sin(a)]);
      right.push([p[k][0] - half * Math.cos(a), p[k][1] - half * Math.sin(a)]);
    }
  }
  const aEnd = normals[normals.length - 1], aStart = normals[0];
  return [
    ...left,
    ...arc(p[p.length - 1], half, aEnd, aEnd - Math.PI, 8).slice(1, -1),
    ...right.reverse(),
    ...arc(p[0], half, aStart + Math.PI, aStart, 8).slice(1, -1),
  ];
}
function arc(c, r, from, to, n) {
  const out = [];
  for (let j = 0; j <= n; j++) { const a = from + (to - from) * j / n; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  return out;
}

const round = v => { const r = Math.round(v); return Object.is(r, -0) ? 0 : r; };
const roundPts = pts => pts.map(([x, y]) => [round(x), round(y)]).filter((p, k, a) => k === 0 || p[0] !== a[k - 1][0] || p[1] !== a[k - 1][1]);
// Đa giác -> path d gọn: "M x y L x y x y … Z".
function polygonPath(pts) {
  const q = roundPts(simplify(pts, 1.2));
  return `M${q[0][0]} ${q[0][1]}L${q.slice(1).map(p => `${p[0]} ${p[1]}`).join(' ')}Z`;
}

// Đường tâm (đã ở hộp 1024, y xuống) -> {stroke, median}.
function fromCenterline(center, half) {
  const median = roundPts(simplify(resample(center, 4), 6));
  return { stroke: polygonPath(outline(center, half)), median: median.length > 1 ? median : [median[0], median[0]] };
}

// Ghi file JSON: mỗi chữ một dòng để diff dễ đọc. `--check` so byte với file trong repo.
function writeOutput(rel, header, chars, check) {
  const keys = Object.keys(chars).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  const head = Object.entries(header).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n');
  const body = keys.map(k => `    ${JSON.stringify(k)}: ${JSON.stringify(chars[k])}`).join(',\n');
  const content = `{\n${head}\n  "char_strokes": {\n${body}\n  }\n}\n`;
  const f = path.join(root, rel);
  if (check) { // checkout với core.autocrlf=true đổi file sang CRLF; chỉ so nội dung
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') !== content) { console.error(`${rel} đã cũ`); return false; }
  } else {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
  }
  return content.length;
}

// Chữ Hán trong nội dung của một ngôn ngữ: bảng chữ (`tableKey`) và mọi chữ trong course_words, bỏ qua thư mục strokes/.
function contentChars(lang, tableKey) {
  const out = new Set();
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'strokes') walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      const j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
      for (const c of j[tableKey] || []) out.add(c.char);
      for (const w of j.course_words || []) for (const ch of w.term || '') if (/\p{Script=Han}/u.test(ch)) out.add(ch);
    }
  };
  walk(path.join(root, 'content', lang));
  return out;
}

module.exports = { root, BOX, flatten, resample, simplify, outline, polygonPath, fromCenterline, roundPts, writeOutput, contentChars };
