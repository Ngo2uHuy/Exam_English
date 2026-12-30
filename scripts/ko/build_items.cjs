#!/usr/bin/env node
// authoring/topik{1,2}_items.txt (AI soạn) + khuôn dưới đây -> content/ko/topik1/*.json, topik2/{listening,reading}/*.json. --check: sinh lại và so byte.
// Mọi câu là draft: chỉ người rà mới được nâng lên reviewed.
const fs = require('fs');
const path = require('path');
const { authDir, sha, emit, jsonFile, cli } = require('./lib.cjs');
const { load: loadGrammar } = require('./build_grammar.cjs');

const SECTIONS = {
  l1_answer: ['Đáp lời', '다음을 듣고 물음에 맞는 대답을 고르십시오.', 'indirect_response'],
  l1_next: ['Câu nói tiếp', '다음을 듣고 이어지는 말을 고르십시오.', 'indirect_response'],
  l1_place: ['Địa điểm', '여기는 어디입니까?', 'inference'],
  l1_topic: ['Chủ đề nghe', '두 사람은 무엇에 대해 말하고 있습니까?', 'main_idea'],
  l1_picture: ['Chọn tranh', '다음 대화를 듣고 알맞은 그림을 고르십시오.', 'detail'],
  l1_detail: ['Nội dung hội thoại', '다음을 듣고 대화 내용과 같은 것을 고르십시오.', 'detail'],
  l1_main: ['Ý chính người nói', '다음을 듣고 여자의 중심 생각을 고르십시오.', 'main_idea'],
  l1_pair: ['Nghe ghép cặp', '', 'detail'],
  r1_topic: ['Chủ đề đọc', '무엇에 대한 내용입니까?', 'main_idea'],
  r1_blank: ['Điền trống', '(   )에 들어갈 가장 알맞은 것을 고르십시오.', 'vocabulary_in_context'],
  r1_not_true: ['Câu không đúng', '다음을 읽고 맞지 않는 것을 고르십시오.', 'not_true'],
  r1_true: ['Nội dung đúng', '다음의 내용과 같은 것을 고르십시오.', 'detail'],
  r1_main: ['Ý chính', '다음을 읽고 중심 생각을 고르십시오.', 'main_idea'],
  r1_pair: ['Đọc ghép cặp', '', 'detail'],
  r1_order: ['Sắp xếp câu', '다음을 순서대로 맞게 나열한 것을 고르십시오.', 'sentence_insertion'],
  r1_pair_long: ['Đọc dài ghép cặp', '', 'inference'],
  l2_picture: ['Chọn tranh, biểu đồ', '다음을 듣고 알맞은 그림을 고르십시오.', 'detail'],
  l2_next: ['Câu nói tiếp', '다음 대화를 잘 듣고 이어질 수 있는 말을 고르십시오.', 'indirect_response'],
  l2_action: ['Hành động tiếp theo', '다음 대화를 잘 듣고 여자가 이어서 할 행동으로 알맞은 것을 고르십시오.', 'inference'],
  l2_detail: ['Nội dung nghe', '다음을 듣고 들은 내용과 같은 것을 고르십시오.', 'detail'],
  l2_main: ['Ý chính người nói', '다음을 듣고 남자의 중심 생각으로 가장 알맞은 것을 고르십시오.', 'main_idea'],
  l2_pair: ['Nghe ghép cặp', '', 'detail'],
  l2_lecture: ['Bài giảng, phỏng vấn', '', 'detail'],
  r2_grammar: ['Ngữ pháp', '(   )에 들어갈 가장 알맞은 것을 고르십시오.', 'grammar_preposition'],
  r2_similar: ['Biểu hiện tương đương', '[ ] 부분과 의미가 가장 비슷한 것을 고르십시오.', 'vocabulary_in_context'],
  r2_topic: ['Quảng cáo, thông báo', '다음은 무엇에 대한 글인지 고르십시오.', 'main_idea'],
  r2_true: ['Nội dung đúng', '다음 글 또는 도표의 내용과 같은 것을 고르십시오.', 'detail'],
  r2_order: ['Sắp xếp câu', '다음을 순서대로 맞게 배열한 것을 고르십시오.', 'sentence_insertion'],
  r2_blank: ['Điền trống', '(   )에 들어갈 말로 가장 알맞은 것을 고르십시오.', 'inference'],
  r2_pair: ['Đọc ghép cặp', '', 'detail'],
  r2_headline: ['Tít báo', '다음 신문 기사의 제목을 가장 잘 설명한 것을 고르십시오.', 'inference'],
  r2_blank_long: ['Điền trống văn bản dài', '(   )에 들어갈 말로 가장 알맞은 것을 고르십시오.', 'inference'],
  r2_true_long: ['Nội dung văn bản dài', '다음을 읽고 글의 내용과 같은 것을 고르십시오.', 'detail'],
  r2_main: ['Chủ đề bài viết', '다음을 읽고 글의 주제로 가장 알맞은 것을 고르십시오.', 'main_idea'],
  r2_insert: ['Vị trí câu', '주어진 문장이 들어갈 곳으로 가장 알맞은 것을 고르십시오.', 'sentence_insertion'],
  r2_novel: ['Đọc truyện', '', 'inference'],
  r2_long: ['Đọc văn bản dài', '', 'inference'],
};
const PAIRS = ['l1_pair', 'r1_pair', 'r1_pair_long', 'l2_pair', 'l2_lecture', 'r2_pair', 'r2_novel', 'r2_long'];
// Supertonic đọc tiếng Hàn theo khúc text_chunk_size = 120 ký tự (KOREAN_PLAN.md mục TTS): lời dài tách theo câu.
const CHUNK = 120;
const chunks = text => text.match(/[^.?!]+[.?!]*/g).reduce((out, s) => {
  if (out.length && out.at(-1).length + s.length <= CHUNK) out[out.length - 1] += s;
  else out.push(s.trim());
  return out;
}, []);
const LABELS = ['①', '②', '③', '④'];
const SPEAKER = { m: ['남자', 'male'], f: ['여자', 'female'] };
const hash = s => parseInt(sha(s).slice(0, 8), 16);

// Đoạn văn bản soạn tay: "=section cấp chủ đề", "m|f lời thoại", "p đoạn văn", "? đề",
// "* đúng | nhiễu | nhiễu | nhiễu" (hoặc "^㉡" cho câu chèn ㉠–㉣), "! giải thích".
function parse(text) {
  const out = [];
  let it, q;
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const tag = line[0], rest = line.slice(1).trim();
    if (tag === '=') {
      const [section, level, ...topic] = rest.split(' ');
      it = { section, level: +level, topic: topic.join(' '), audio: [], passage: [], questions: [], src: 'ai' };
      out.push(it);
      q = null;
    } else if ((tag === 'm' || tag === 'f') && line[1] === ' ') it.audio.push([tag, rest]);
    else if (tag === 'p') it.passage.push(rest);
    else if (tag === 'o') (it.order ||= []).push(rest);
    else if (tag === '?') { q = { prompt: rest }; it.questions.push(q); }
    else if (tag === '*' || tag === '^') {
      if (!q || q.options) { q = {}; it.questions.push(q); }
      if (tag === '*') q.options = rest.split('|').map(s => s.trim());
      else { q.options = ['㉠', '㉡', '㉢', '㉣']; q.fixed = q.options.indexOf(rest); }
    } else if (tag === '!') (q || it.questions[it.questions.push(q = {}) - 1]).why = rest;
    else throw new Error(`dòng ${i + 1}: không hiểu "${line}"`);
  }
  return out;
}

// "o câu" theo đúng thứ tự: build xáo thành (가)–(라) và sinh 4 phương án hoán vị.
function ordered(e, id) {
  if (e.order.length !== 4) throw new Error(`${id}: cần đúng 4 câu "o"`);
  const MARKS = ['(가)', '(나)', '(다)', '(라)'];
  const key = k => hash(`${id}/${k}`);
  const shown = [0, 1, 2, 3].sort((a, b) => key(a) - key(b));
  const name = seq => seq.map(i => MARKS[shown.indexOf(i)]).join('-');
  const wrong = [[1, 0, 2, 3], [0, 2, 1, 3], [0, 1, 3, 2], [2, 3, 0, 1], [1, 2, 0, 3]].sort((a, b) => key(a.join('')) - key(b.join(''))).slice(0, 3);
  e.passage = shown.map((i, m) => `${MARKS[m]} ${e.order[i]}`);
  e.questions = [{ options: [name([0, 1, 2, 3]), ...wrong.map(name)], why: e.questions[0]?.why }];
}

const batchim = w => (w.charCodeAt(w.length - 1) - 0xAC00) % 28 > 0;
const j = (w, withFinal, without) => w + (batchim(w) ? withFinal : without);
const iga = w => j(w, '이', '가');
const reul = w => j(w, '을', '를');
const ye = w => j(w, '이에요', '예요');

function templates() {
  const out = [];
  const add = (section, level, topic, body) => out.push({ section, level, topic, audio: [], passage: [], src: 'template', ...body });
  const ask = (section, topic, audio, options, why) => add(section, 1, topic, { audio, questions: [{ options, why }] });

  // l1_answer: phương án sai luôn tự mâu thuẫn hoặc trả lời nhầm kiểu câu hỏi.
  for (const [n, yes] of [['우산', true], ['시계', false], ['지갑', true], ['모자', false]])
    ask('l1_answer', 'Đồ vật', [['f', `${iga(n)} 있어요?`]],
      yes ? [`네, 있어요.`, `네, 없어요.`, `아니요, 있어요.`, `네, ${iga(n)} 아니에요.`] : [`아니요, 없어요.`, `네, 없어요.`, `아니요, 있어요.`, `네, ${ye(n)}.`],
      `Hỏi "có … không?" (있어요) nên đáp ${yes ? '네, 있어요' : '아니요, 없어요'}.`);
  for (const [n, yes] of [['학생', true], ['의사', false], ['가수', true]])
    ask('l1_answer', 'Giới thiệu', [['m', `${ye(n)}?`]],
      yes ? [`네, ${ye(n)}.`, `네, ${iga(n)} 아니에요.`, `아니요, ${ye(n)}.`, `네, 없어요.`] : [`아니요, ${iga(n)} 아니에요.`, `네, ${iga(n)} 아니에요.`, `아니요, ${ye(n)}.`, `아니요, 없어요.`],
      `Hỏi "là … phải không?" nên đáp ${yes ? '네, …이에요/예요' : '아니요, …이/가 아니에요'}.`);
  for (const [n, v, yes] of [['책', '읽어요', true], ['커피', '마셔요', false], ['영화', '봐요', true]])
    ask('l1_answer', 'Sinh hoạt', [['f', `${reul(n)} ${v}?`]],
      yes ? [`네, ${v}.`, `네, 안 ${v}.`, `아니요, ${v}.`, `네, ${iga(n)} 아니에요.`] : [`아니요, 안 ${v}.`, `네, 안 ${v}.`, `아니요, ${v}.`, `아니요, ${iga(n)} 아니에요.`],
      `Hỏi có làm việc đó không, nên đáp ${yes ? `네, ${v}` : `아니요, 안 ${v}`}.`);

  // l1_topic / r1_topic: hai từ cùng nhóm; nhóm chồng nhau (과일·음식·음료) không bao giờ đứng chung phương án.
  const groups = ['과일', '운동', '색깔', '계절', '동물', '가족', '직업', '날씨', '교통', '옷', '나라', '요일'];
  const others = (g, key) => [...groups].filter(x => x !== g).sort((a, b) => hash(key + a) - hash(key + b)).slice(0, 3);
  const spoken = [
    ['과일', '사과', '바나나'], ['과일', '딸기', '포도'], ['운동', '축구', '야구'], ['운동', '수영', '테니스'],
    ['색깔', '파란색', '흰색'], ['계절', '여름', '겨울'], ['동물', '강아지', '고양이'], ['나라', '베트남', '한국'],
    ['옷', '치마', '바지'], ['교통', '버스', '지하철'],
  ];
  for (const [g, a, b] of spoken)
    ask('l1_topic', 'Sở thích', [['m', `${reul(a)} 좋아해요?`], ['f', `네. 그리고 ${b}도 좋아해요.`]], [g, ...others(g, a)], `${a}, ${b} đều thuộc nhóm ${g}.`);
  const written = [
    ['과일', '저는 수박을 좋아합니다. 귤도 좋아합니다.'], ['운동', '저는 농구를 합니다. 배구도 합니다.'],
    ['색깔', '우산은 노란색입니다. 가방은 검은색입니다.'], ['계절', '지금은 봄입니다. 곧 여름이 옵니다.'],
    ['동물', '우리 집에 개가 있습니다. 새도 있습니다.'], ['가족', '저는 오빠가 있습니다. 여동생도 있습니다.'],
    ['직업', '아버지는 경찰입니다. 어머니는 간호사입니다.'], ['날씨', '비가 옵니다. 바람도 붑니다.'],
    ['교통', '저는 버스를 탑니다. 동생은 지하철을 탑니다.'], ['옷', '저는 청바지를 입습니다. 티셔츠도 입습니다.'],
    ['나라', '저는 베트남 사람입니다. 친구는 일본 사람입니다.'], ['요일', '오늘은 월요일입니다. 내일은 화요일입니다.'],
    ['날씨', '오늘은 맑습니다. 그리고 따뜻합니다.'], ['가족', '할머니가 계십니다. 할아버지도 계십니다.'],
  ];
  for (const [g, text] of written)
    add('r1_topic', 1, 'Chủ đề quen thuộc', { passage: [text], questions: [{ options: [g, ...others(g, text)], why: `Cả hai câu nói về ${g}.`, evidence: text.split('. ')[0] + '.' }] });

  // r1_blank: trợ từ, nhiễu chọn loại chắc chắn sai trong khung câu.
  const particles = {
    obj: [['에', '에서', '의'], 'trợ từ tân ngữ 을/를'],
    to: [['에서', '의', '와'], 'trợ từ 에 chỉ đích đến'],
    at: [['에', '을', '의'], 'trợ từ 에서 chỉ nơi diễn ra hành động'],
    time: [['에서', '를', '의'], 'trợ từ 에 chỉ thời điểm'],
    with: [['를', '에', '에서'], 'trợ từ 하고 = cùng với'],
    subj: [['를', '에서', '에게'], 'trợ từ chủ ngữ 이/가'],
  };
  for (const [kind, before, answer, after, vi] of [
    ['obj', '아침에 빵', '을', '먹습니다.', 'Buổi sáng tôi ăn bánh mì.'],
    ['obj', '저녁에 음악', '을', '듣습니다.', 'Buổi tối tôi nghe nhạc.'],
    ['to', '주말에 공원', '에', '갑니다.', 'Cuối tuần tôi đi công viên.'],
    ['to', '내일 우리 집', '에', '오세요.', 'Ngày mai mời đến nhà tôi.'],
    ['at', '도서관', '에서', '공부를 합니다.', 'Tôi học ở thư viện.'],
    ['at', '식당', '에서', '밥을 먹습니다.', 'Tôi ăn cơm ở quán.'],
    ['time', '우리는 세 시', '에', '만납니다.', 'Chúng tôi gặp lúc ba giờ.'],
    ['time', '저는 일곱 시', '에', '일어납니다.', 'Tôi thức dậy lúc bảy giờ.'],
    ['with', '저는 친구', '하고', '영화를 봅니다.', 'Tôi xem phim cùng bạn.'],
    ['with', '어머니는 동생', '하고', '시장에 갑니다.', 'Mẹ đi chợ cùng em.'],
    ['subj', '오늘은 날씨', '가', '좋습니다.', 'Hôm nay thời tiết đẹp.'],
    ['subj', '이 식당은 음식', '이', '맛있습니다.', 'Quán này đồ ăn ngon.'],
  ]) {
    const [wrong, rule] = particles[kind];
    add('r1_blank', 1, 'Trợ từ', { passage: [`${before}(   ) ${after}`], questions: [{ options: [answer, ...wrong], why: `${vi} Cần ${rule}.`, skill: 'grammar_preposition' }] });
  }

  // r1_not_true: bảng thông báo; đúng 1 phát biểu bị đổi giá trị.
  const events = [
    ['한마음 음악회', 5, 3, '토', 7, '시민 회관', 10000, 0], ['봄 꽃 축제', 4, 12, '일', 10, '중앙 공원', 3000, 1],
    ['어린이 영화제', 8, 9, '금', 2, '문화 센터', 5000, 2], ['한국 요리 교실', 6, 21, '수', 6, '학생 식당', 15000, 3],
    ['가을 벼룩시장', 10, 5, '토', 11, '학교 운동장', 1000, 0], ['겨울 사진전', 12, 1, '월', 9, '시립 미술관', 4000, 1],
    ['태권도 대회', 9, 17, '일', 1, '체육관', 2000, 2], ['외국인 말하기 대회', 10, 9, '목', 3, '대학 강당', 6000, 3],
    ['가족 등산 모임', 5, 25, '일', 8, '북한산 입구', 7000, 0], ['책 나눔 행사', 3, 14, '금', 4, '구립 도서관', 2000, 1],
    ['여름 수영 교실', 7, 2, '화', 5, '시민 수영장', 20000, 2], ['전통 춤 공연', 11, 8, '토', 6, '국악원', 12000, 3],
  ];
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  for (const [name, m, d, day, hour, place, fee, wrong] of events) {
    const won = fee.toLocaleString('en-US');
    const otherPlace = events[(events.findIndex(e => e[0] === name) + 5) % events.length][5];
    const facts = [
      v => `${v || day}요일에 합니다.`,
      v => `${v || hour}시에 시작합니다.`,
      v => `${v || place}에서 합니다.`,
      v => `표는 ${v || won}원입니다.`,
    ];
    const bad = [DAYS[(DAYS.indexOf(day) + 2) % 7], hour + 1, otherPlace, (fee + 1000).toLocaleString('en-US')][wrong];
    const lie = facts[wrong](bad);
    add('r1_not_true', fee > 5000 ? 2 : 1, 'Thông báo', {
      passage: [`[${name}]`, `날짜: ${m}월 ${d}일 (${day}요일)`, `시간: ${hour}시`, `장소: ${place}`, `요금: ${won}원`],
      questions: [{ options: [lie, ...facts.filter((_, i) => i !== wrong).map(f => f())], why: `Trong thông báo, thông tin đúng là "${facts[wrong]()}" nên câu "${lie}" sai.` }],
    });
  }
  return out;
}

function build(entries, prefix = 'topik1') {
  const seq = new Map(), files = new Map();
  for (const e of entries) {
    const meta = SECTIONS[e.section];
    if (!meta) throw new Error(`section lạ: ${e.section}`);
    const listening = e.section.startsWith('l');
    const key = `${e.section}-${e.src}`;
    const n = (seq.get(key) || 0) + 1;
    seq.set(key, n);
    const id = `${prefix}-${e.section.replace(/_/g, '-')}-${e.src === 'ai' ? 'a' : 't'}${String(n).padStart(2, '0')}`;
    const bad = why => { throw new Error(`${id}: ${why}`); };
    if (e.order) ordered(e, id);
    if (listening !== e.audio.length > 0 || listening === e.passage.length > 0) bad('nghe cần lời thoại, đọc cần đoạn văn');
    if (e.questions.length !== (PAIRS.includes(e.section) ? 2 : 1)) bad(`sai số câu hỏi: ${e.questions.length}`);
    const questions = e.questions.map((q, i) => {
      if (q.options?.length !== 4 || new Set(q.options).size !== 4 || !q.why) bad('cần 4 phương án khác nhau và giải thích');
      const prompt = q.prompt || meta[1] || bad('thiếu đề');
      let options = q.options, at = q.fixed;
      if (at === undefined) {
        // Vị trí đáp án suy từ id để build tái lập mà vẫn rải đều.
        at = hash(`${id}/${i}`) % 4;
        options = q.options.slice(1);
        options.splice(at, 0, q.options[0]);
      }
      if (at < 0) bad('đáp án chèn câu phải là ㉠–㉣');
      return { id: `q${i + 1}`, type: 'mcq', prompt, options, option_labels: LABELS, answer: LABELS[at], explanation_vi: q.why, ...(q.evidence ? { evidence: q.evidence } : {}), skill_tag: q.skill || meta[2] };
    });
    const body = listening ? 'audio_script' : 'passages';
    const item = {
      id, exam: 'topik', skill: listening ? 'listening' : 'reading', section: e.section, topik_level: e.level, level: e.level, status: 'draft',
      src: { [body]: e.src, questions: e.src },
      title: `${meta[0]} – ${e.topic}`, topic: e.topic,
      ...(listening
        ? { audio_script: e.audio.flatMap(([s, line]) => chunks(line).map(text => ({ speaker: SPEAKER[s][0], gender: SPEAKER[s][1], voice: 'ko-KR', text }))) }
        : { passages: [{ text: e.passage.join('\n') }] }),
      questions,
    };
    (files.get(e.section) || files.set(e.section, []).get(e.section)).push(item);
  }
  const dir = s => (s[1] === '1' ? 'topik1' : `topik2/${s[0] === 'l' ? 'listening' : 'reading'}`);
  return Object.fromEntries(Object.keys(SECTIONS).filter(s => files.has(s))
    .map(s => [`content/ko/${dir(s)}/${s}.json`, jsonFile({}, { items: files.get(s) })]));
}

// TOPIK II chưa có file soạn thì không sinh gì.
const authored = n => {
  const f = path.join(authDir, `topik${n}_items.txt`);
  return fs.existsSync(f) ? parse(fs.readFileSync(f, 'utf8').replace(/\r/g, '')) : [];
};
const all = () => [...authored(1), ...templates()];
// r2_grammar dựng theo khuôn từ câu ví dụ thứ ba của mẫu ngữ pháp cấp 3–4.
const grammarItems = () => [3, 4].flatMap(level => loadGrammar(level).filter((_, i) => i % 4 === 1).slice(0, 15).map(p => {
  const x = p.examples[2];
  return { section: 'r2_grammar', level, topic: p.name, audio: [], passage: [`${x.before}(   )${x.after}`], src: 'template', questions: [{ options: [x.answer, ...x.wrong], why: `${x.vi} Mẫu ${p.name}: ${p.meaning}` }] };
}));
const all2 = () => [...authored(2), ...grammarItems()];
module.exports = { SECTIONS, parse, build, all, all2 };
if (require.main === module) cli(() => {
  const entries = all(), upper = all2();
  emit({ ...build(entries), ...build(upper, 'topik2') }, process.argv.includes('--check'));
  const src = entries.filter(e => e.src === 'template').length;
  console.log(`${entries.length} câu luyện (${src} template, ${entries.length - src} ai), ${entries.reduce((n, e) => n + e.questions.length, 0)} câu hỏi; TOPIK II ${upper.length} câu`);
});
