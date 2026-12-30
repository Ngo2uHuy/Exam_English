'use strict';
// Statistics & reports page. Charts are hand-drawn SVG (no library); every chart has a text/table alternative.
// Colours come from CSS classes/design tokens (the CSP forbids inline style attributes), never from data.
const RP_NS = 'http://www.w3.org/2000/svg';
const RP_RANGES = [['7d','7 ngày'],['30d','30 ngày'],['90d','90 ngày'],['all','Tất cả']];
const RP_SKILLS = {listening:'Nghe',reading:'Đọc',writing:'Viết',speaking:'Nói',vocabulary:'Từ vựng',grammar:'Ngữ pháp',youtube:'YouTube'};
const RP_MARKERS = ['circle','square','triangle','diamond','cross','circle'];
let rpRange = '30d';

function rpSvg(tag, attrs = {}, text) {
  const node = document.createElementNS(RP_NS,tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}
const rpDay = iso => { const [y,m,d] = String(iso).split('-'); return `${d}/${m}/${y}`; };
const rpShort = iso => { const [,m,d] = String(iso).split('-'); return `${d}/${m}`; };
const rpNum = value => value == null ? '—' : String(Math.round(value * 10) / 10);

function rpMonday(date) { const d = new Date(date.getFullYear(),date.getMonth(),date.getDate()); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
function rpIsoWeek(date) {
  const t = new Date(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())), day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear(), week = Math.ceil(((t - Date.UTC(year,0,1)) / 864e5 + 1) / 7);
  return `${year}-W${String(week).padStart(2,'0')}`;
}
const rpIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

function rpDelta(value, unit, good = 'up') {
  const node = el('span',undefined,'delta');
  if (value == null) { node.textContent = 'Chưa có kỳ trước để so sánh'; node.classList.add('flat','neutral'); return node; }
  const v = Math.round(value * 10) / 10, dir = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  node.classList.add(dir,dir === 'flat' ? 'neutral' : dir === good ? 'good' : 'bad');
  node.textContent = dir === 'flat' ? `■ Không đổi so với kỳ trước` : `${dir === 'up' ? '▲' : '▼'} ${v > 0 ? '+' : ''}${v} ${unit} so với kỳ trước`;
  return node;
}

// Plain-HTML table that doubles as the screen-reader alternative of a chart.
function rpTable(caption, head, rows) {
  const box = el('details',undefined,'chart-table'), wrap = el('div',undefined,'scroll-x'), table = el('table');
  box.append(el('summary','Xem dạng bảng'));
  table.append(el('caption',caption));
  const thead = el('thead'), headRow = el('tr');
  for (const label of head) { const th = el('th',label); th.scope = 'col'; headRow.append(th); }
  thead.append(headRow); const tbody = el('tbody');
  for (const row of rows) { const tr = el('tr'); row.forEach((cell,index) => tr.append(index === 0 ? Object.assign(el('th',String(cell)),{scope:'row'}) : el('td',String(cell)))); tbody.append(tr); }
  table.append(thead,tbody); wrap.append(table); box.append(wrap); return box;
}

function rpCard(title, ...children) { const card = el('section',undefined,'card report-card'); card.append(el('h2',title),...children); return card; }

function rpMarker(shape, x, y, cls) {
  const r = 4.5;
  if (shape === 'square') return rpSvg('rect',{x:x - r,y:y - r,width:r * 2,height:r * 2,class:cls});
  if (shape === 'triangle') return rpSvg('polygon',{points:`${x},${y - r - 1} ${x + r + 1},${y + r} ${x - r - 1},${y + r}`,class:cls});
  if (shape === 'diamond') return rpSvg('polygon',{points:`${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}`,class:cls});
  if (shape === 'cross') return rpSvg('path',{d:`M${x - r},${y - r}L${x + r},${y + r}M${x + r},${y - r}L${x - r},${y + r}`,class:`${cls} cross`});
  return rpSvg('circle',{cx:x,cy:y,r,class:cls});
}

// ---------------------------------------------------------------- charts
function rpHeatmap(heat) {
  const cell = 14, gap = 3, left = 26, top = 18, days = heat.days, cols = Math.ceil(days.length / 7);
  const width = left + cols * (cell + gap), height = top + 7 * (cell + gap);
  const chart = rpSvg('svg',{viewBox:`0 0 ${width} ${height}`,class:'rp-svg heatmap',role:'group','aria-label':`Lịch học ${cols} tuần gần nhất, mỗi ô là một ngày`});
  ['T2','','T4','','T6','','CN'].forEach((label,row) => { if (label) chart.append(rpSvg('text',{x:0,y:top + row * (cell + gap) + cell - 3,class:'rp-label'},label)); });
  let lastMonth = -1;
  days.forEach((day,index) => {
    const col = Math.floor(index / 7), row = index % 7, x = left + col * (cell + gap), y = top + row * (cell + gap);
    if (row === 0) { const month = Number(day.date.slice(5,7)); if (month !== lastMonth) { chart.append(rpSvg('text',{x,y:11,class:'rp-label'},`Th${month}`)); lastMonth = month; } }
    const rect = rpSvg('rect',{x,y,width:cell,height:cell,rx:3,class:`hm hm-l${day.level}`,role:'img','aria-label':`${rpDay(day.date)}: ${day.minutes} phút`});
    rect.append(rpSvg('title',{},`${rpDay(day.date)}: ${day.minutes} phút`)); chart.append(rect);
  });
  const legend = el('div',undefined,'hm-legend'); legend.append(el('small','Ít','muted'));
  for (let level = 0; level <= 4; level++) { const sw = rpSvg('svg',{viewBox:'0 0 14 14',class:'hm-swatch','aria-hidden':'true'}); sw.append(rpSvg('rect',{width:14,height:14,rx:3,class:`hm hm-l${level}`})); legend.append(sw); }
  legend.append(el('small','Nhiều','muted'));
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) { const chunk = days.slice(i,i + 7); weeks.push([`${rpDay(chunk[0].date)}`,chunk.reduce((sum,d) => sum + d.minutes,0),chunk.filter(d => d.minutes > 0).length]); }
  const scroller = el('div',undefined,'scroll-x'); scroller.append(chart);
  return rpCard(`Lịch học ${cols} tuần`,scroller,legend,rpTable('Tổng phút học theo tuần',['Tuần bắt đầu','Phút','Ngày có học'],weeks));
}

function rpMinutes(time) {
  let rows = time.daily.map(d => ({label:d.date,value:d.minutes,title:`${rpDay(d.date)}: ${d.minutes} phút`})), goal = time.goal_minutes, unit = 'ngày';
  if (rows.length > 62) {
    const grouped = [];
    for (let i = 0; i < rows.length; i += 7) { const chunk = rows.slice(i,i + 7), sum = chunk.reduce((s,r) => s + r.value,0); grouped.push({label:chunk[0].label,value:sum,title:`Tuần từ ${rpDay(chunk[0].label)}: ${sum} phút`}); }
    rows = grouped; goal *= 7; unit = 'tuần';
  }
  const barW = rows.length <= 31 ? 14 : 8, step = barW + 4, left = 36, top = 14, plot = 120, width = Math.max(420,left + rows.length * step + 6), height = top + plot + 22;
  const max = Math.max(goal,...rows.map(r => r.value),10);
  const chart = rpSvg('svg',{viewBox:`0 0 ${width} ${height}`,class:'rp-svg bars',role:'img','aria-label':`Biểu đồ phút học theo ${unit}: tổng ${time.total_minutes} phút, trung bình ${time.avg_minutes_per_day} phút mỗi ngày, mục tiêu ${time.goal_minutes} phút mỗi ngày.`});
  for (const frac of [0,.5,1]) {
    const y = top + plot - plot * frac;
    chart.append(rpSvg('line',{x1:left,x2:width,y1:y,y2:y,class:'rp-grid'}),rpSvg('text',{x:left - 5,y:y + 4,class:'rp-label end'},Math.round(max * frac)));
  }
  rows.forEach((row,index) => {
    const h = Math.max(row.value > 0 ? 2 : 0,row.value / max * plot);
    const bar = rpSvg('rect',{x:left + 4 + index * step,y:top + plot - h,width:barW,height:h,rx:2,class:`rp-bar${row.value >= goal ? ' met' : ''}`}); bar.append(rpSvg('title',{},row.title)); chart.append(bar);
  });
  const goalY = top + plot - goal / max * plot;
  chart.append(rpSvg('line',{x1:left,x2:width,y1:goalY,y2:goalY,class:'rp-goal'}),rpSvg('text',{x:width - 2,y:goalY - 4,class:'rp-label end'},`Mục tiêu ${goal}'`));
  [0,Math.floor((rows.length - 1) / 2),rows.length - 1].filter((v,i,a) => a.indexOf(v) === i && rows[v]).forEach((index,i,list) => {
    chart.append(rpSvg('text',{x:left + 4 + index * step + barW / 2,y:height - 5,class:`rp-label ${i === 0 ? 'start' : i === list.length - 1 ? 'end' : 'mid'}`},rpShort(rows[index].label)));
  });
  if (width > 480) chart.style.minWidth = `${width}px`;
  const scroller = el('div',undefined,'scroll-x'); scroller.append(chart);
  return rpCard('Phút học theo ngày',el('p',`Tổng ${time.total_minutes} phút · ${time.active_days}/${time.days} ngày có học · trung bình ${time.avg_minutes_per_active_day} phút mỗi ngày học. Cột đậm là ngày đạt mục tiêu.`,'muted'),scroller,rpTable('Phút học',[unit === 'tuần' ? 'Tuần bắt đầu' : 'Ngày','Phút'],rows.map(r => [rpDay(r.label),r.value])));
}

function rpTrend(skills) {
  const series = skills.filter(s => s.trend?.some(t => t.accuracy != null));
  if (!series.length) return rpCard('Độ chính xác theo tuần',el('p','Chưa đủ bài làm để vẽ xu hướng theo tuần. Làm vài bài luyện tập để thấy biểu đồ này.','empty'));
  const weeks = [...new Set(series.flatMap(s => s.trend.map(t => t.week)))].sort();
  const left = 34, top = 12, plot = 140, count = Math.max(weeks.length,2), width = Math.max(420,left + count * 48), step = (width - left) / count, height = top + plot + 24;
  const chart = rpSvg('svg',{viewBox:`0 0 ${width} ${height}`,class:'rp-svg lines',role:'img','aria-label':`Xu hướng độ chính xác theo tuần của ${series.map(s => RP_SKILLS[s.skill] || s.skill).join(', ')}`});
  for (const value of [0,50,100]) { const y = top + plot - plot * value / 100; chart.append(rpSvg('line',{x1:left,x2:width,y1:y,y2:y,class:'rp-grid'}),rpSvg('text',{x:left - 5,y:y + 4,class:'rp-label end'},`${value}%`)); }
  const xOf = week => left + step / 2 + weeks.indexOf(week) * step, yOf = value => top + plot - plot * value / 100;
  weeks.forEach(week => chart.append(rpSvg('text',{x:xOf(week),y:height - 6,class:'rp-label mid'},week.slice(5))));
  series.forEach((s,index) => {
    const pts = s.trend.filter(t => t.accuracy != null);
    if (pts.length > 1) chart.append(rpSvg('polyline',{points:pts.map(t => `${xOf(t.week)},${yOf(t.accuracy)}`).join(' '),class:`rp-line series-${index}`}));
    for (const t of pts) { const mark = rpMarker(RP_MARKERS[index],xOf(t.week),yOf(t.accuracy),`rp-mark series-${index}`); mark.append(rpSvg('title',{},`${RP_SKILLS[s.skill] || s.skill} ${t.week}: ${t.accuracy}% (${t.questions} câu)`)); chart.append(mark); }
  });
  if (width > 480) chart.style.minWidth = `${width}px`;
  const legend = el('ul',undefined,'rp-legend');
  series.forEach((s,index) => { const item = el('li'), swatch = rpSvg('svg',{viewBox:'0 0 14 14',class:'lg-swatch','aria-hidden':'true'}); swatch.append(rpMarker(RP_MARKERS[index],7,7,`rp-mark series-${index}`)); item.append(swatch,el('span',RP_SKILLS[s.skill] || s.skill)); legend.append(item); });
  const scroller = el('div',undefined,'scroll-x'); scroller.append(chart);
  const rows = weeks.map(week => [week,...series.map(s => { const t = s.trend.find(x => x.week === week); return t?.accuracy == null ? '—' : `${t.accuracy}% (${t.questions} câu)`; })]);
  return rpCard('Độ chính xác theo tuần',scroller,legend,rpTable('Độ chính xác theo tuần',['Tuần',...series.map(s => RP_SKILLS[s.skill] || s.skill)],rows));
}

const RP_KIND = {diagnostic:'Chẩn đoán',mock_full:'Đề đầy đủ',mock_mini:'Thi thử ngắn'};
function rpMocks(data) {
  const list = data.mock_timeline || [];
  if (!list.length) return rpCard('Điểm thi thử & chẩn đoán',el('p','Chưa có bài thi thử hoặc chẩn đoán nào. Làm một bài chẩn đoán để biết điểm xuất phát.','empty'),button('Làm chẩn đoán đầu vào',() => navigate('tests'),true));
  const useScore = list.every(m => m.score != null);
  // HSK partial scores are on a 0-100 scale like accuracy.
  const [lo,hi] = useScore ? ({toeic:[0,990],ielts:[0,9],hsk:[0,100],jlpt:[0,180],topik:[0,Number(profile.target) >= 3 ? 300 : 200]}[profile.exam] || [0,100]) : [0,100], value = m => useScore ? (profile.exam === 'hsk' && m.max > 100 ? Math.round(100 * m.score / m.max) : profile.exam === 'topik' && m.max ? Math.round(200 * m.score / m.max) : m.score) : m.accuracy, target = useScore && !['hsk','jlpt'].includes(profile.exam) ? data.prediction?.target ?? profile.target : null;
  const left = 40, top = 14, plot = 140, count = Math.max(list.length,2), width = Math.max(420,left + count * 56), step = (width - left) / count, height = top + plot + 24;
  const yOf = v => top + plot - plot * (v - lo) / (hi - lo), xOf = i => left + step / 2 + i * step;
  const chart = rpSvg('svg',{viewBox:`0 0 ${width} ${height}`,class:'rp-svg lines',role:'img','aria-label':`Điểm ${list.length} bài thi thử/chẩn đoán theo thời gian${target != null ? `, mục tiêu ${target}` : ''}`});
  for (const frac of [0,.5,1]) { const v = lo + (hi - lo) * frac; chart.append(rpSvg('line',{x1:left,x2:width,y1:yOf(v),y2:yOf(v),class:'rp-grid'}),rpSvg('text',{x:left - 5,y:yOf(v) + 4,class:'rp-label end'},useScore ? rpNum(v) : `${v}%`)); }
  if (target != null) chart.append(rpSvg('line',{x1:left,x2:width,y1:yOf(target),y2:yOf(target),class:'rp-goal'}),rpSvg('text',{x:width - 2,y:yOf(target) - 4,class:'rp-label end'},`Mục tiêu ${target}`));
  if (list.length > 1) chart.append(rpSvg('polyline',{points:list.map((m,i) => `${xOf(i)},${yOf(value(m))}`).join(' '),class:'rp-line series-0'}));
  list.forEach((m,i) => {
    const mark = rpMarker(m.kind === 'diagnostic' ? 'diamond' : 'circle',xOf(i),yOf(value(m)),'rp-mark series-0'); mark.append(rpSvg('title',{},`${rpDay(m.date)} · ${RP_KIND[m.kind] || m.kind}: ${useScore ? m.score : `${m.accuracy}%`}`)); chart.append(mark);
    chart.append(rpSvg('text',{x:xOf(i),y:height - 6,class:'rp-label mid'},rpShort(m.date)));
  });
  if (width > 480) chart.style.minWidth = `${width}px`;
  const scroller = el('div',undefined,'scroll-x'); scroller.append(chart);
  const hasPass = list.some(m => m.passed != null);
  const rows = list.map(m => [rpDay(m.date),RP_KIND[m.kind] || m.kind,skillNames[m.skill] || 'Nghe + Đọc',`${m.correct}/${m.total}`,`${rpNum(m.accuracy)}%`,m.max ? `${rpNum(m.score)}/${m.max}` : rpNum(m.score),...(hasPass ? [m.passed == null ? '—' : m.passed ? (m.topik_level ? `Đạt cấp ${m.topik_level}` : 'Đạt') : 'Chưa đạt'] : [])]);
  return rpCard('Điểm thi thử & chẩn đoán',el('p',useScore ? 'Đường nét đứt là điểm mục tiêu. Hình thoi là bài chẩn đoán.' : 'Chưa có điểm quy đổi cho các bài này nên biểu đồ hiện tỉ lệ đúng.','muted'),scroller,rpTable('Bài thi thử và chẩn đoán',['Ngày','Loại','Kỹ năng','Đúng/Tổng','Chính xác','Điểm quy đổi',...(hasPass ? ['Kết quả'] : [])],rows));
}

function rpSkillTable(skills) {
  const wrap = el('div',undefined,'scroll-x'), table = el('table'), head = el('tr');
  for (const label of ['Kỹ năng','Bài','Câu','Chính xác','Ước lượng','Mục tiêu','Khoảng cách','Tiến độ tới mục tiêu']) { const th = el('th',label); th.scope = 'col'; head.append(th); }
  const thead = el('thead'); thead.append(head); table.append(el('caption','Bảng kỹ năng'),thead);
  const body = el('tbody');
  for (const s of skills) {
    const tr = el('tr'), name = el('th',RP_SKILLS[s.skill] || s.skill); name.scope = 'row';
    const est = s.estimate, accuracy = el('td',s.accuracy == null ? (s.avg_band != null ? `band ${s.avg_band}` : '—') : `${s.accuracy}%`);
    if (s.delta?.accuracy != null && s.delta.accuracy !== 0) accuracy.append(el('small',` ${s.delta.accuracy > 0 ? '▲' : '▼'}${Math.abs(s.delta.accuracy)}`,s.delta.accuracy > 0 ? 'delta good' : 'delta bad'));
    const progress = el('td');
    if (est?.value != null && est.target) { const bar = el('progress',undefined,'goal-bar'); bar.max = est.target; bar.value = Math.min(est.value,est.target); bar.setAttribute('aria-label',`${RP_SKILLS[s.skill]}: ${est.value}/${est.target}`); progress.append(bar); } else progress.textContent = '—';
    tr.append(name,el('td',String(s.exercises)),el('td',String(s.questions)),accuracy,el('td',est ? rpNum(est.value) : '—'),el('td',est ? rpNum(est.target) : '—'),el('td',est?.gap == null ? '—' : est.gap > 0 ? `Còn thiếu ${rpNum(est.gap)}` : 'Đã đạt'),progress);
    body.append(tr);
  }
  table.append(body); wrap.append(table);
  return rpCard('Theo từng kỹ năng',wrap,el('small','Ước lượng Nghe/Đọc lấy từ 60 câu gần nhất; Viết/Nói là band tham khảo từ dấu hiệu văn bản, chưa đo phát âm.','muted'));
}

function rpWeakness(weak) {
  const box = rpCard('Điểm yếu cần luyện');
  const none = !weak.leeches?.length && !weak.question_types?.length && !weak.grammar?.length && !weak.words?.length && !weak.errors_due && !weak.actions?.length;
  if (none) { box.append(el('p','Chưa phát hiện điểm yếu rõ ràng. Hãy làm thêm bài luyện để hệ thống nhận ra dạng câu bạn hay sai.','empty')); return box; }
  const group = (title, rows) => {
    if (!rows.length) return;
    const section = el('div'); section.append(el('h3',title));
    for (const [text,action,label] of rows) { const row = el('div',undefined,'row'), actions = el('div',undefined,'actions'); const run = button(label,() => runAction(action),true); run.setAttribute('aria-label',`${label}: ${text}`); actions.append(run); row.append(el('span',text),actions); section.append(row); }
    box.append(section);
  };
  group('Gợi ý hành động',(weak.actions || []).map(a => [`${a.title_vi} — ${a.reason_vi}`,{page:a.page,params:a.params},'Bắt đầu']));
  group('Dạng câu hay sai',(weak.question_types || []).map(t => [`${t.section_vi} · ${tagLabel(t.skill_tag)}: đúng ${t.accuracy == null ? '—' : `${Math.round(t.accuracy)}%`} (sai ${t.wrong}/${t.questions} câu)`,t.action,'Luyện dạng này']));
  group('Lỗi ngữ pháp thường gặp',(weak.grammar || []).map(g => [`${g.label_vi}: ${g.count} lần`,g.action,'Ôn ngữ pháp']));
  group('Thẻ hay quên cần học lại',(weak.leeches || []).map(l => [`${l.term} — ${l.meaning_vi || ''} (quên ${l.lapses} lần)`,{page:'srs',params:{}},'Mở thẻ ôn']));
  group('Từ hay quên',(weak.words || []).map(w => [`${w.word} — ${w.meaning_vi} (quên ${w.lapses} lần)`,w.action,'Ôn từ']));
  if (weak.errors_due) group('Sổ lỗi sai',[[`${weak.errors_due} câu sai đã đến hạn ôn lại`,{page:'errors',params:{}},'Mở sổ lỗi']]);
  return box;
}

// Pooled study time split by language (study clock); streak and daily goal stay shared.
function rpLangTime(byLang) {
  const rows = (byLang || []).filter(l => l.minutes > 0);
  if (rows.length < 2) return null;
  const box = rpCard('Thời gian theo ngôn ngữ');
  for (const l of rows) { const row = el('div',undefined,'rm-goal'), bar = el('progress',undefined,'goal-bar'); bar.max = 100; bar.value = l.pct || 0; bar.setAttribute('aria-label',`${l.label_vi}: ${l.minutes} phút`); row.append(el('span',l.label_vi),el('small',`${l.minutes} phút · ${rpNum(l.pct)}%`,'muted'),bar); box.append(row); }
  box.append(el('small','Chuỗi ngày học và mục tiêu phút/ngày tính chung cho mọi ngôn ngữ.','muted'));
  return box;
}

function rpCoverage(cov) {
  const box = rpCard(`Độ phủ từ vựng tới ${profile.exam === 'jlpt' ? `N${cov.target_level}` : profile.exam === 'topik' ? `TOPIK cấp ${cov.target_level}` : `HSK ${cov.target_level}`}`), t = cov.to_target;
  box.append(el('p',`Đã học ${t.learned}/${t.total} từ (${rpNum(t.learned_pct)}%) · đã thuộc ${t.mastered} (${rpNum(t.mastered_pct)}%) · còn ${t.missing} từ chưa học.`));
  for (const l of cov.levels) {
    const row = el('div',undefined,'rm-goal'), bar = el('progress',undefined,'goal-bar'); bar.max = Math.max(1,l.total); bar.value = l.learned; bar.setAttribute('aria-label',`${l.label_vi}: đã học ${l.learned}/${l.total}`);
    row.append(el('span',`${l.label_vi}${l.in_target ? '' : ' (ngoài mục tiêu)'}`),el('small',`học ${l.learned}/${l.total} · thuộc ${l.mastered}`,'muted'),bar); box.append(row);
  }
  // JLPT publishes no word list (syllabus_words null): drop that column instead of showing empty cells.
  const syllabus = cov.levels.some(l => l.syllabus_words != null);
  box.append(rpTable('Độ phủ từ theo cấp',['Cấp','Tổng (kho)','Đã học','Đã thuộc',...(syllabus ? [profile.exam === 'topik' ? 'Chuẩn 2017' : 'Đại cương 2025'] : [])],cov.levels.map(l => [l.label_vi,l.total,`${l.learned} (${rpNum(l.learned_pct)}%)`,`${l.mastered} (${rpNum(l.mastered_pct)}%)`,...(syllabus ? [l.syllabus_words] : [])])),el('small',cov.note_vi,'muted'));
  const k = cov.kanji;
  if (k?.levels?.length) {
    const kt = k.to_target; box.append(el('h3','Độ phủ kanji'));
    box.append(el('p',`Đã học ${kt.learned}/${kt.total} kanji (${rpNum(kt.learned_pct)}%) · đã thuộc ${kt.mastered} (${rpNum(kt.mastered_pct)}%) · còn ${kt.missing} chữ chưa học.`));
    for (const l of k.levels) {
      const row = el('div',undefined,'rm-goal'), bar = el('progress',undefined,'goal-bar'); row.dataset.kanji = l.label_vi; bar.max = Math.max(1,l.total); bar.value = l.learned; bar.setAttribute('aria-label',`Kanji ${l.label_vi}: đã học ${l.learned}/${l.total}`);
      row.append(el('span',`Kanji ${l.label_vi}${l.in_target ? '' : ' (ngoài mục tiêu)'}`),el('small',`học ${l.learned}/${l.total} · thuộc ${l.mastered}`,'muted'),bar); box.append(row);
    }
  }
  return box;
}

// TOPIK: Hangul drill mistakes by sound group (tense/aspirated, 받침, compound vowels, 연음).
function rpKoSounds(s) {
  const box = rpCard('Lỗi âm theo nhóm (Hangul)');
  box.dataset.koSounds = '';
  if (!s.answers) { box.append(el('p','Chưa có lượt luyện Hangul nào trong kỳ này.','empty'),button('Luyện Hangul',() => navigate('hangul'),true)); return box; }
  box.append(rpTable(`${s.answers} lượt luyện Hangul`,['Nhóm âm','Số lượt','Sai','Tỉ lệ sai'],s.rows.map(r => [r.label_vi,r.attempts,r.errors,r.error_pct == null ? '—' : `${rpNum(r.error_pct)}%`])),el('small',s.note_vi,'muted'));
  return box;
}

function rpEmpty() {
  const box = el('section',undefined,'card report-empty');
  box.append(el('h2','Chưa có dữ liệu để thống kê'),el('p','Báo cáo sẽ xuất hiện sau khi bạn học vài phiên. Bắt đầu bằng bài chẩn đoán để biết điểm xuất phát, hoặc làm bài luyện đầu tiên.'));
  const actions = el('div',undefined,'actions'); actions.append(button('Làm chẩn đoán đầu vào',() => navigate('tests')),button('Làm bài luyện đầu tiên',() => navigate('practice'),true),button('Lập lộ trình học',() => navigate('roadmap'),true));
  box.append(actions); return box;
}

// Sections moved here from the dashboard; same /api/dashboard fields, shown as report cards.
const RP_REASONS = {listening:['Chưa nghe ra âm','Nghe lại câu sai, chép chính tả rồi shadowing.','practice'],vocabulary:['Chưa hiểu từ','Ôn từ đến hạn rồi đặt câu mới.','srs'],time:['Thiếu thời gian','Luyện skimming/scanning có đồng hồ.','study'],trap:['Mắc bẫy','Tìm bằng chứng và đối chiếu paraphrase trong lời giải.','errors'],grammar:['Ngữ pháp','Ôn quy tắc rồi sửa lại câu đã viết.','grammar'],other:['Nguyên nhân khác','Đọc lại lời giải và thử một bài mới.','practice']};
const RP_DICTATION = {ending_spelling:'Khác âm cuối -s/-ed',possible_homophone:'Có thể nhầm đồng âm',homophone:'Nhầm kanji đồng âm',missing_function_word:'Thiếu từ chức năng',substitution:'Thay từ',missing:'Thiếu từ',extra:'Thừa từ'};
function rpRecent(items) {
  // /api/progress already keeps the active language (its exam and foundation practice).
  const card = rpCard('Bài luyện gần đây'), list = (items || []).slice(0,10);
  if (!list.length) { card.append(el('p','Bài luyện đầu tiên đang chờ bạn.','empty')); return card; }
  for (const item of list) {
    const row = el('div',undefined,'row'), link = el('a',`${item.correct}/${item.total} đúng · Xem lại`,'rp-review-link');
    link.href = `#/${item.section === 'mixed' ? 'tests' : 'practice'}/${item.id}`;
    // finished_at is SQLite UTC text; the learner's day starts at local midnight.
    const at = new Date(`${String(item.finished_at || '').replace(' ','T')}Z`), day = Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString('vi-VN');
    row.append(el('span',`${day} · ${item.exam.startsWith('foundation') ? 'Nền tảng' : item.exam.toUpperCase()} · ${item.section_vi || (item.section === 'mixed' ? 'Bài thi' : item.section)}`),link); card.append(row);
  }
  return card;
}
function rpExtras(dash, progress) {
  if (!dash) return [];
  const out = [rpRecent(progress?.history)], lang = langOf();
  if (dash.error_profile?.length) { const card = rpCard('Hồ sơ lỗi viết/nói'); for (const e of dash.error_profile) card.append(el('p',`${e.category}: ${e.count} lần nhận diện`)); out.push(card); }
  if (dash.reflections?.length) {
    const card = rpCard('Nguyên nhân sai tự đánh giá');
    for (const r of dash.reflections) {
      const [label,advice,pick] = RP_REASONS[r.reason] || RP_REASONS.other;
      // Only English has SM-2 cards; zh/ja review through courses.
      const target = pick === 'srs' && lang !== 'en' ? 'courses' : pick;
      const row = el('div',undefined,'row'); row.append(el('p',`${label}: ${r.count} lần · ${advice}`),button('Luyện cách khắc phục',() => navigate(target),true)); card.append(row);
    }
    out.push(card);
  }
  if (dash.dictation_errors?.length) out.push(progressChart('Lỗi đối chiếu nghe chép/shadowing · tín hiệu văn bản',dash.dictation_errors.map(e => ({label:RP_DICTATION[e.category] || e.category,value:e.count})),'lần'));
  if (dash.study?.length) out.push(progressChart('Tốc độ đọc/nghe tự luyện · 20 phiên gần nhất',dash.study.slice().reverse().map(s => ({label:s.item_id,value:Math.round(s.words * 60 / s.seconds)})),'từ/phút'));
  return out;
}

// ---------------------------------------------------------------- page
async function renderReports(tab = 'overview', week = null) {
  page = 'reports';
  const chosenWeek = /^\d{4}-W\d{2}$/.test(week || '') ? week : rpIsoWeek(new Date());
  go(tab === 'week' ? `#/reports/week/${chosenWeek}` : '#/reports');
  const view = shell('Thống kê & báo cáo','Theo dõi thời gian học, độ chính xác và điểm dự đoán; xem báo cáo từng tuần và in ra để lưu.');
  const tabs = el('div',undefined,'tabs no-print'), body = el('div');
  tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','Loại báo cáo');
  const nodes = [['overview','Tổng quan'],['week','Báo cáo tuần']].map(([key,label]) => {
    const node = el('button',label,'tab'); node.type = 'button'; node.setAttribute('role','tab'); node.addEventListener('click',() => { void renderReports(key,key === 'week' ? chosenWeek : null).catch(showError); }); tabs.append(node); return [key,node];
  });
  for (const [key,node] of nodes) { node.setAttribute('aria-selected',String(key === tab)); node.tabIndex = key === tab ? 0 : -1; }
  view.append(tabs,body);
  try { await (tab === 'week' ? rpWeek(body,chosenWeek) : rpOverview(body)); }
  catch (error) { if (body.isConnected) body.replaceChildren(rdNote(error.message || 'Không tải được báo cáo.'),button('Thử lại',() => renderReports(tab,week),true)); }
}

function rpForecast(f) {
  if (!f) return '';
  if (f.reached) return 'Đã đạt mục tiêu theo dự đoán v2';
  if (f.no_progress) return 'Chưa tính được ngày đạt mục tiêu: điểm chưa tăng theo giờ học';
  if (f.hours_needed == null) return '';
  const pace = f.extra_minutes_per_day > 0 ? ` · cần thêm ${f.extra_minutes_per_day} phút/ngày để kịp ngày thi` : f.days_left ? ' · kịp ngày thi với nhịp hiện tại' : '';
  return `Còn ~${rpNum(f.hours_needed)} giờ học${f.eta ? ` (dự kiến ${f.eta})` : ''}${pace}${f.slope_source === 'prior' ? ' · tốc độ ước lượng thô (prior)' : ''}`;
}

function rpCalibration(c) {
  const box = rpCard('Độ tự tin "Chắc/Đoán"'); box.classList.add('calibration');
  const line = (label, s) => `${label}: ${s.n ? `đúng ${s.accuracy}% (${s.n} câu)` : 'chưa có câu'}`;
  box.append(el('p',`Điểm Brier ${c.brier} trên ${c.n} câu đã tự đánh giá`,'lead'),el('p',line('Khi bạn chọn Chắc',c.sure)),el('p',line('Khi bạn chọn Đoán',c.guess)),el('small',c.note_vi,'muted'));
  return box;
}

async function rpOverview(body) {
  body.replaceChildren(el('p','Đang tính báo cáo…','muted'));
  const [data,dash,progress,pace,rating] = await Promise.all([api(`/reports/summary?range=${rpRange}`),api('/dashboard').catch(() => null),api('/progress').catch(() => null),api(`/metrics/pacing?exam=${profile.exam}`).catch(() => null),api('/reports/calibration').catch(() => null)]);
  if (!body.isConnected) return;
  const out = [], chips = el('div',undefined,'chips no-print'); chips.setAttribute('role','group'); chips.setAttribute('aria-label','Khoảng thời gian');
  for (const [key,label] of RP_RANGES) { const chip = el('button',label,'chip'); chip.type = 'button'; chip.setAttribute('aria-pressed',String(key === rpRange)); chip.addEventListener('click',() => { rpRange = key; void rpOverview(body).catch(showError); }); chips.append(chip); }
  out.push(chips);
  const t = data.time, cmp = data.comparison, prev = cmp.previous, cur = cmp.current, pred = data.prediction;
  const hasData = t.total_minutes > 0 || data.skills.some(s => s.questions > 0 || s.exercises > 0) || data.mock_timeline.length > 0;
  if (!hasData) { out.push(rpEmpty()); body.replaceChildren(...out); return; }
  const kpis = el('div',undefined,'grid kpis');
  const kpi = (label, value, sub, delta) => { const card = el('div',undefined,'card kpi'); card.append(el('small',label,'muted'),el('strong',value)); if (sub) card.append(el('small',sub,'muted')); if (delta) card.append(delta); kpis.append(card); return card; };
  kpi('Tổng thời gian học',`${t.total_minutes} phút`,`${t.active_days}/${t.days} ngày có học`,rpDelta(cmp.delta?.minutes,'phút'));
  const prevPct = prev && prev.days ? prev.goal_met_days * 100 / prev.days : null;
  kpi('Ngày đạt mục tiêu',`${rpNum(t.goal_met_pct)}%`,`${t.goal_met_days}/${t.days} ngày · mục tiêu ${t.goal_minutes} phút/ngày`,rpDelta(prevPct == null ? null : t.goal_met_pct - prevPct,'điểm %'));
  if (dash?.habits) kpi('Chuỗi tuần',`${dash.habits.weeks} tuần`,`Tuần này ${dash.habits.days_this_week}/${dash.habits.days_per_week} ngày · lỡ 1 ngày vẫn tính`);
  kpi('Độ chính xác Nghe/Đọc',cur.accuracy == null ? '—' : `${rpNum(cur.accuracy)}%`,`${cur.questions} câu trong ${cur.exercises} bài`,rpDelta(cmp.delta?.accuracy,'điểm %'));
  const jl = profile.exam === 'jlpt' && pred.scale != null, scaleOf = jl ? `/${pred.scale}` : '';
  const v2 = data.prediction_v2, v2First = data.predictor_primary === 'v2';
  const card = kpi(v2First ? 'Điểm dự đoán v1' : 'Điểm dự đoán',pred.value == null ? 'Chưa đủ dữ liệu' : `${rpNum(pred.value)}${scaleOf}`,pred.value == null ? pred.note_vi : profile.exam === 'topik' ? `Mục tiêu cấp ${pred.topik_level} (từ ${rpNum(pred.target)} điểm)${pred.level ? ` · đang ở cấp ${pred.level}` : ''}` : jl ? `Mục tiêu N${pred.jlpt_level || pred.target}${pred.passed == null ? '' : pred.passed ? ' · đủ điểm đạt (ước tính)' : pred.gap > 0 ? ` · còn thiếu ${rpNum(pred.gap)} điểm` : ' · chưa đạt điểm sàn'}` : `Mục tiêu ${rpNum(pred.target)}${pred.gap > 0 ? ` · còn thiếu ${rpNum(pred.gap)}` : ' · đã đạt'}`);
  card.append(el('span',`Độ tin cậy ${pred.confidence_vi?.toLowerCase() || ''} · ${typeof pred.samples === 'object' ? Object.values(pred.samples).reduce((sum,n) => sum + n,0) : pred.samples} mẫu`,`badge confidence ${pred.confidence || ''}`));
  if (pred.missing?.length) card.append(el('small',`Thiếu dữ liệu: ${pred.missing.map(s => RP_SKILLS[s] || s).join(', ')}`,'muted'));
  if (pred.parts?.length) card.append(el('small',pred.parts.map(p => `${p.label_vi} ${rpNum(p.value)}/${p.max || 100}${p.below_min ? ' (dưới điểm sàn)' : ''}${p.target != null ? ` (cần ${rpNum(p.target)})` : ''}`).join(' · '),'muted'));
  if (v2) {
    const c2 = kpi(v2First ? 'Điểm dự đoán' : 'Điểm dự đoán v2',v2.value == null ? 'Chưa đủ dữ liệu' : `${rpNum(v2.value)}${scaleOf}`,v2.value == null ? '' : `Khoảng 80%: ${rpNum(v2.lo)}–${rpNum(v2.hi)}${v2.target == null ? '' : ` · mục tiêu ${rpNum(v2.target)}`}`);
    c2.classList.add('prediction-v2'); c2.title = v2.note_vi || '';
    c2.append(el('span','Beta','badge'));
    const fc = rpForecast(v2.forecast); if (fc) c2.append(el('small',fc,'muted'));
    if (v2First) kpis.insertBefore(c2,card);
  }
  out.push(kpis,el('p',pred.note_vi || '','muted'));
  if (data.vocab_coverage) out.push(rpCoverage(data.vocab_coverage));
  if (data.ko_sounds) out.push(rpKoSounds(data.ko_sounds));
  const langTime = rpLangTime(t.by_lang); if (langTime) out.push(langTime);
  out.push(rpHeatmap(data.heatmap),rpMinutes(t),rpTrend(data.skills),rpMocks(data),...(pace?.sections?.length ? [pacingCard(pace.sections,'Nhịp làm bài (10 bài thi gần nhất)')] : []),rpSkillTable(data.skills),...(rating?.n ? [rpCalibration(rating)] : []),rpWeakness(data.weaknesses),...rpExtras(dash,progress));
  body.replaceChildren(...out);
}

async function rpWeek(body, week) {
  body.replaceChildren(el('p','Đang tính báo cáo tuần…','muted'));
  const options = [], today = new Date(), thisMonday = rpMonday(today);
  for (let i = 0; i < 26; i++) { const monday = new Date(thisMonday); monday.setDate(monday.getDate() - i * 7); const sunday = new Date(monday); sunday.setDate(sunday.getDate() + 6); options.push([rpIsoWeek(monday),`${rpIsoWeek(monday)} · ${rpShort(rpIso(monday))}–${rpShort(rpIso(sunday))}`]); }
  if (!options.some(([key]) => key === week)) options.push([week,week]);
  const picker = select(options); picker.value = week; picker.setAttribute('aria-label','Chọn tuần');
  picker.addEventListener('change',() => { void renderReports('week',picker.value).catch(showError); });
  let data;
  try { data = await api(`/reports/weekly?week=${encodeURIComponent(week)}`); }
  catch (error) { if (!body.isConnected) return; if (error.status === 400 && week !== rpIsoWeek(today)) { showError(error); await renderReports('week',rpIsoWeek(today)); return; } throw error; }
  if (!body.isConnected) return;
  const bar = el('div',undefined,'actions no-print'), index = options.findIndex(([key]) => key === week);
  const newer = button('Tuần sau →',() => renderReports('week',options[index - 1][0]),true), older = button('← Tuần trước',() => renderReports('week',options[index + 1][0]),true);
  newer.disabled = index <= 0; older.disabled = index < 0 || index >= options.length - 1; newer.dataset.keepDisabled = String(newer.disabled); older.dataset.keepDisabled = String(older.disabled);
  bar.append(older,field('Tuần',picker),newer,button('In / lưu PDF',() => { window.print(); },true));
  const out = [bar];
  const head = el('section',undefined,'card report-week-head');
  head.append(el('h2',`Báo cáo ${data.week}`),el('p',`${rpDay(data.from)} – ${rpDay(data.to)}${data.complete ? '' : ' · tuần đang diễn ra'}`,'muted'),el('p',data.summary_vi,'lead'));
  const kpis = el('div',undefined,'grid kpis'), totals = data.totals, delta = data.delta || {};
  const kpi = (label, value, sub, d) => { const card = el('div',undefined,'card kpi'); card.append(el('small',label,'muted'),el('strong',value)); if (sub) card.append(el('small',sub,'muted')); if (d) card.append(d); kpis.append(card); };
  kpi('Thời gian học',`${totals.minutes} phút`,`${totals.active_days}/7 ngày có học`,rpDelta(delta.minutes,'phút'));
  kpi('Câu Nghe/Đọc',String(totals.questions),totals.accuracy == null ? 'Chưa có độ chính xác' : `Đúng ${rpNum(totals.accuracy)}%`,rpDelta(delta.questions,'câu'));
  kpi('Bài Viết/Nói',String(totals.submissions),totals.avg_band != null ? `Band tham khảo ${rpNum(totals.avg_band)}` : '',rpDelta(delta.submissions,'bài'));
  kpi('Chuỗi tuần',`${data.habit.weeks} tuần`,`${data.habit.days_this_week}/${data.habit.days_per_week} ngày trong tuần này`);
  out.push(head,kpis);
  const weekLang = rpLangTime(data.time_by_lang); if (weekLang) out.push(weekLang);
  const ach = rpCard('Thành tích trong tuần');
  if (data.achievements.length) { const list = el('ul'); for (const text of data.achievements) list.append(el('li',text)); ach.append(list); }
  else ach.append(el('p','Tuần này chưa có thành tích nổi bật. Học đều đặn vài ngày là có ngay!','empty'));
  out.push(ach);
  const skills = rpCard('Kỹ năng trong tuần'), wrap = el('div',undefined,'scroll-x'), table = el('table'), headRow = el('tr');
  for (const label of ['Kỹ năng','Bài','Câu','Chính xác','Thay đổi']) { const th = el('th',label); th.scope = 'col'; headRow.append(th); }
  const thead = el('thead'); thead.append(headRow); const tbody = el('tbody');
  for (const s of data.skills) { const tr = el('tr'), name = el('th',s.label_vi || RP_SKILLS[s.skill] || s.skill); name.scope = 'row'; tr.append(name,el('td',String(s.exercises)),el('td',String(s.questions)),el('td',s.accuracy != null ? `${rpNum(s.accuracy)}%` : s.avg_band != null ? `band ${rpNum(s.avg_band)}` : '—'),el('td',s.accuracy_delta == null ? '—' : `${s.accuracy_delta > 0 ? '▲ +' : s.accuracy_delta < 0 ? '▼ ' : '■ '}${rpNum(s.accuracy_delta)} điểm %`)); tbody.append(tr); }
  table.append(el('caption','Kỹ năng trong tuần'),thead,tbody); wrap.append(table); skills.append(wrap); out.push(skills);
  if (data.mocks.length) { const mocks = rpCard('Thi thử & chẩn đoán trong tuần'); for (const m of data.mocks) mocks.append(el('p',`${rpDay(m.date)} · ${RP_KIND[m.kind] || m.kind} · ${m.correct}/${m.total} câu (${rpNum(m.accuracy)}%)${m.score != null ? ` · điểm ${rpNum(m.score)}` : ''}`)); out.push(mocks); }
  if (data.roadmap) {
    const rm = rpCard('Lộ trình trong tuần'), bar2 = el('progress',undefined,'goal-bar'); bar2.max = Math.max(1,data.roadmap.sessions_total); bar2.value = data.roadmap.sessions_done; bar2.setAttribute('aria-label','Buổi học đã hoàn thành trong tuần');
    rm.append(el('p',`${data.roadmap.sessions_done}/${data.roadmap.sessions_total} buổi học đã hoàn thành (${rpNum(data.roadmap.completion_pct)}%)`),bar2);
    for (const w of data.roadmap.weeks || []) { rm.append(el('h3',`Tuần ${w.index} · ${w.phase_vi || ''}`)); for (const g of w.goals || []) rm.append(el('p',`${g.done ? '✓' : '○'} ${g.label_vi}${g.progress != null ? ` — ${g.progress}/${g.count}` : ''}`)); }
    out.push(rm);
  }
  if (data.tasks?.length) out.push(rpCard('Việc đáng làm nhất tuần tới',el('p','Xếp theo mức điểm kỳ vọng tăng thêm trên mỗi giờ học.','muted'),EnglishPathSession.tasks(data.tasks)));
  const next = rpCard('Chỉ tiêu tuần sau'), goals = data.next_week?.goals || [];
  if (!goals.length) next.append(el('p','Chưa có chỉ tiêu cho tuần sau. Lập lộ trình để hệ thống đặt chỉ tiêu theo từng tuần.','empty'),button('Lập lộ trình',() => navigate('roadmap'),true));
  else {
    next.append(el('p',data.next_week.source === 'roadmap' ? `Theo lộ trình${data.next_week.phase_vi ? ` · ${data.next_week.phase_vi}` : ''}` : 'Gợi ý từ điểm yếu của tuần này','muted'));
    for (const g of goals) { const row = el('div',undefined,'row'), actions = el('div',undefined,'actions'); row.append(el('span',g.label_vi)); if (g.action) { const run = button('Bắt đầu',() => runAction(g.action),true); run.setAttribute('aria-label',`Bắt đầu: ${g.label_vi}`); actions.classList.add('no-print'); actions.append(run); row.append(actions); } next.append(row); }
  }
  out.push(next);
  if (data.weaknesses) out.push(rpWeakness(data.weaknesses));
  out.push(el('small',data.time_note_vi || '','muted'));
  body.replaceChildren(...out);
}
