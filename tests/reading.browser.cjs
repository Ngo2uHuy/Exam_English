// Chromium + real Rust API + local stand-in for VOA/Gutenberg: news import, reader, lookup, marks, resume position, books and shortcuts.
// Set EXAM_ENGLISH_SCREENSHOT_DIR to also write screenshots. No request leaves the machine.
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {startServer,client} = require('./real-server.cjs');
const {startStub} = require('./reading-stub.cjs');
let server, stub, browser, api;
before(async () => {
  stub = await startStub();
  server = await startServer({env:{VOA_BASE_URL:stub.base,GUTENDEX_BASE_URL:stub.base,GUTENBERG_BASE_URL:stub.base}}); api = client(server.base);
  await api.request('/auth/register','POST',{username:'rd_ui',password:'test-password-123',display_name:'Reader'},201);
  await api.request('/profile','PUT',{exam:'toeic',target:750,daily_minutes:45});
  browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
});
after(async () => { await browser?.close(); await server?.stop(); await stub?.stop(); });

async function open(viewport = {width:1280,height:900}, touch = false) {
  const context = await browser.newContext({viewport,isMobile:touch,hasTouch:touch,colorScheme:'light'});
  await context.addCookies([{name:'ee_session',value:api.cookie.split('=')[1],url:server.base}]);
  const external = [];
  await context.route(url => !['127.0.0.1','localhost'].includes(url.hostname),route => { external.push(route.request().url()); return route.abort(); });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.external = external;
  return {context,page};
}
async function shot(page, name) {
  const dir = process.env.EXAM_ENGLISH_SCREENSHOT_DIR; if (!dir) return;
  fs.mkdirSync(dir,{recursive:true}); await page.screenshot({path:path.join(dir,`${name}.png`),fullPage:true});
}
const wordPoint = (page, word) => page.evaluate(target => {
  for (const p of document.querySelectorAll('.reader-p')) {
    const walker = document.createTreeWalker(p,NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(target); if (at < 0) continue;
      const range = document.createRange(); range.setStart(node,at); range.setEnd(node,at + target.length);
      const box = range.getBoundingClientRect(); return {x:box.left + box.width / 2,y:box.top + box.height / 2};
    }
  }
  return null;
},word);
const select = (page, text) => page.evaluate(target => {
  const p = document.querySelector('.reader-p'), node = p.firstChild, at = node.data.indexOf(target);
  const range = document.createRange(); range.setStart(node,at); range.setEnd(node,at + target.length);
  const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
},text);

test('news: friendly errors, import, audio host, lookup, save card, highlight, bookmark and resume', async () => {
  const {context,page} = await open(); const csp = (await fetch(server.base + '/')).headers.get('content-security-policy');
  assert.match(csp,/media-src 'self' blob: https:\/\/voa-audio\.voanews\.eu;/); assert.doesNotMatch(csp,/media-src[^;]*\*/);
  try {
    await page.goto(server.base + '/#/reading');
    await page.getByRole('heading',{name:'Tin tức & sách',level:1}).waitFor();
    await page.getByRole('heading',{name:'Brothers & Planes'}).waitFor();
    await page.waitForFunction(() => document.querySelector('.news-card img.news-thumb')?.naturalWidth > 0);
    await shot(page,'reading-news-1280');
    await page.getByRole('tab',{name:/Sách/}).click();
    await page.waitForFunction(() => document.querySelector('.book-cover img')?.naturalWidth > 0);
    await page.getByRole('tab',{name:/Tin/}).click();
    await page.getByRole('button',{name:'Đọc bài: Wire story'}).click();
    await page.getByText(/AP\/Reuters nên không thuộc phạm vi công cộng/).waitFor();
    await page.getByRole('button',{name:'Đọc bài: Evil redirect'}).click();
    await page.getByText(/Nguồn bên ngoài đang gặp lỗi/).waitFor();
    await page.getByRole('button',{name:'Đọc bài: Brothers & Planes'}).click();
    await page.getByRole('heading',{name:'Brothers & Planes',level:1}).waitFor();
    const audio = page.locator('.reader-audio audio'); assert.equal(await audio.getAttribute('src'),'https://voa-audio.voanews.eu/vle/2025/a.mp3');
    assert.match(page.url(),/#\/reading\/doc\/\d+/);
    // Looking a word up: popover with meaning, then the review card is saved.
    const point = await wordPoint(page,'machine'); await page.mouse.click(point.x,point.y);
    const pop = page.getByRole('dialog',{name:'Tra từ'}); await pop.getByText('Máy móc').waitFor();
    await pop.getByRole('button',{name:'Lưu thẻ ôn'}).click(); await pop.getByRole('button',{name:'Đã lưu thẻ ôn'}).waitFor();
    assert.equal((await api.request('/reading/lookup?word=machine')).saved,true);
    await page.keyboard.press('Escape'); await pop.waitFor({state:'hidden'});
    // Selection menu: highlight, then it survives a reload.
    await select(page,'small flying machine'); const menu = page.getByRole('toolbar',{name:'Hành động với đoạn đã chọn'});
    await menu.getByRole('button',{name:'Highlight'}).click();
    await page.locator('mark.reader-hl',{hasText:'small flying machine'}).waitFor();
    const doc = (await api.request('/reading/docs')).docs[0];
    assert.equal((await api.request(`/reading/marks?doc_id=${doc.id}`)).marks.filter(m => m.kind === 'highlight').length,1);
    await select(page,'two brothers'); await menu.getByRole('button',{name:'Ghi chú'}).click();
    await menu.getByLabel('Nội dung ghi chú').fill('Nhớ cụm này'); await menu.getByRole('button',{name:'Lưu ghi chú'}).click();
    await page.getByText('Ghi chú: Nhớ cụm này').first().waitFor();
    // B toggles a bookmark on the paragraph in view.
    await page.locator('h1').click(); await page.keyboard.press('b');
    await page.getByRole('button',{name:/Xoá Đánh dấu chương 1/}).waitFor();
    await shot(page,'reader-light-1280');
    await page.getByLabel('Nền trang đọc').selectOption('dark');
    assert.equal(await page.locator('.reader').getAttribute('data-theme'),'dark'); await shot(page,'reader-dark-1280');
    const before = await page.locator('.reader-p').first().evaluate(n => parseFloat(getComputedStyle(n).fontSize));
    await page.getByRole('button',{name:'Tăng cỡ chữ'}).click(); await page.keyboard.press('+');
    assert.equal(await page.locator('.reader-p').first().evaluate(n => parseFloat(getComputedStyle(n).fontSize)),before + 4);
    await page.keyboard.press('-'); await page.keyboard.press('-');
    assert.equal(await page.locator('.reader-p').first().evaluate(n => parseFloat(getComputedStyle(n).fontSize)),before);
    // Reload: highlight, note, bookmark and preferences are all still there.
    await page.reload(); await page.locator('mark.reader-hl',{hasText:'small flying machine'}).waitFor();
    assert.equal(await page.locator('.reader').getAttribute('data-theme'),'dark');
    await page.getByText('Ghi chú: Nhớ cụm này').first().waitFor();
    // Deleting a mark removes it from the text too.
    await page.getByRole('button',{name:/Xoá Highlight chương 1/}).click();
    await page.locator('mark.reader-hl',{hasText:'small flying machine'}).waitFor({state:'detached'});
    assert.deepEqual(page.external.filter(url => !url.startsWith('https://voa-audio.voanews.eu')),[]);
  } finally { await context.close(); }
});

test('reading position is saved while scrolling and restored after a reload; sessions record time', async () => {
  const {context,page} = await open({width:375,height:560},true);
  try {
    await page.goto(server.base + '/#/reading');
    await page.getByRole('button',{name:'Mở bài đã lưu: Brothers & Planes'}).click();
    await page.getByRole('heading',{name:'Brothers & Planes',level:1}).waitFor();
    const id = Number(page.url().match(/doc\/(\d+)/)[1]);
    await page.evaluate(() => document.querySelector('.reader-p[data-p="6"]').scrollIntoView({block:'start'}));
    let saved;
    for (let i = 0; i < 30 && !(saved = (await api.request(`/reading/progress?doc_id=${id}`)).progress)?.paragraph; i++) await page.waitForTimeout(250);
    assert.ok(saved.paragraph >= 4,`saved paragraph ${saved?.paragraph}`);
    await shot(page,'reader-light-375');
    await page.reload(); await page.getByRole('heading',{name:'Brothers & Planes',level:1}).waitFor(); await page.waitForTimeout(400);
    const top = await page.locator(`.reader-p[data-p="${saved.paragraph}"]`).evaluate(n => n.getBoundingClientRect().top);
    assert.ok(top >= 0 && top < 320,`paragraph ${saved.paragraph} should be near the top after reload, was ${top}`);
    assert.ok(await page.evaluate(() => scrollY) > 100);
    await page.waitForTimeout(5200);
    await page.getByRole('button',{name:'← Tin tức & sách'}).click();
    await page.getByRole('heading',{name:'Tin tức & sách',level:1}).waitFor();
    let sessions; for (let i = 0; i < 30 && !(sessions = await api.request('/reading/sessions')).sessions; i++) await page.waitForTimeout(250);
    assert.ok(sessions.sessions >= 1 && sessions.total_seconds >= 5);
    await page.getByRole('tab',{name:'Sách'}).click();
    await page.getByText(/tốc độ trung bình \d+ từ\/phút/).waitFor();
    await page.getByRole('button',{name:'Tiếp tục đọc: Brothers & Planes'}).waitFor();
    await page.getByRole('button',{name:'Tiếp tục đọc: Brothers & Planes'}).click();
    await page.getByRole('button',{name:'Đánh dấu đã đọc xong'}).click();
    await page.getByRole('button',{name:'Bỏ đánh dấu đã đọc xong'}).waitFor();
    assert.equal((await api.request(`/reading/progress?doc_id=${id}`)).progress.finished,true);
  } finally { await context.close(); }
});

test('books: shelf by level, import, chapter keys, search and failure messages', async () => {
  const {context,page} = await open();
  try {
    await page.goto(server.base + '/#/reading'); await page.getByRole('tab',{name:'Sách'}).click();
    for (const level of ['A2','B1','B2','C1']) await page.getByRole('heading',{name:`Cấp ${level}`}).waitFor();
    await page.locator('.book-cover').first().waitFor(); await shot(page,'reading-books-1280');
    await page.getByRole('button',{name:/^Alice/}).click();
    await page.getByRole('heading',{name:/CHAPTER I/,level:2}).waitFor();
    await page.getByRole('heading',{name:/Alice/,level:1}).waitFor();
    await page.getByText(/Bản phạm vi công cộng · gutenberg\.org\/ebooks\/11/).waitFor();
    assert.match(await page.getByRole('link',{name:'Xem bản gốc'}).getAttribute('href'),/^https:\/\/(www\.)?gutenberg\.org\//);
    await page.locator('h1').click();
    await page.keyboard.press('ArrowRight'); await page.getByRole('heading',{name:/CHAPTER II/,level:2}).waitFor();
    assert.match(page.url(),/#\/reading\/doc\/\d+\/1$/);
    await page.keyboard.press('ArrowRight'); await page.getByRole('heading',{name:/CHAPTER III/,level:2}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Chương sau →'}).isDisabled(),true);
    await page.keyboard.press('ArrowLeft'); await page.getByRole('heading',{name:/CHAPTER II/,level:2}).waitFor();
    await page.getByRole('button',{name:'Mục lục'}).click(); await page.getByRole('button',{name:/^1\. CHAPTER I/}).click();
    await page.getByRole('heading',{name:/CHAPTER I\./,level:2}).waitFor();
    await page.keyboard.press('?'); await page.getByRole('dialog',{name:'Phím tắt'}).getByText('Chương trước / sau').waitFor();
    for (const text of ['Tăng / giảm cỡ chữ','Đánh dấu / bỏ đánh dấu đoạn đang xem','Phát / dừng audio VOA']) await page.getByRole('dialog',{name:'Phím tắt'}).getByText(text).waitFor();
    await page.keyboard.press('Escape');
    // Search results and the Vietnamese failure message.
    await page.getByRole('button',{name:'← Tin tức & sách'}).click(); await page.getByRole('tab',{name:'Sách'}).click();
    await page.getByLabel(/Tìm sách tiếng Anh/).fill('holmes'); await page.getByRole('button',{name:'Tìm sách',exact:true}).click();
    await page.getByRole('button',{name:'Đọc sách: Stub Holmes'}).waitFor();
    await page.getByLabel(/Tìm sách tiếng Anh/).fill('nothing'); await page.getByRole('button',{name:'Tìm sách',exact:true}).click();
    await page.getByText(/Không thấy sách phù hợp/).waitFor();
    stub.state.fail = true;
    await page.getByLabel(/Tìm sách tiếng Anh/).fill('holmes again'); await page.getByRole('button',{name:'Tìm sách',exact:true}).click();
    await page.getByText(/nguồn tìm sách đang lỗi/).waitFor();
    // The news list falls back to the last cached copy and says so.
    await page.getByRole('tab',{name:'Tin tức'}).click(); await page.getByRole('button',{name:'Làm mới'}).click();
    await page.getByText(/Nguồn tin đang chậm hoặc lỗi|Đang hiện các bài bạn đã lưu/).waitFor();
    stub.state.fail = false;
    assert.deepEqual(page.external,[]);
  } finally { await context.close(); }
});

test('keyboard lookup: L opens a word box and Alt+Left/Right walks the words of a focused paragraph', async () => {
  const {context,page} = await open();
  try {
    await page.goto(server.base + '/#/reading'); await page.getByRole('tab',{name:'Sách'}).click();
    await page.getByRole('button',{name:/^Alice/}).click();
    await page.getByRole('heading',{name:/CHAPTER I/,level:2}).waitFor();
    const pop = page.getByRole('dialog',{name:'Tra từ'});
    // L with no selection: empty box; wrong input is rejected, a library word opens the popover on the Save button.
    await page.locator('h1').click(); await page.keyboard.press('l');
    const box = pop.getByLabel('Từ tiếng Anh cần tra'); await box.waitFor(); assert.equal(await box.inputValue(),''); assert.equal(await box.evaluate(n => n === document.activeElement),true);
    await box.fill('a1b'); await box.press('Enter'); await pop.getByText('Nhập một từ tiếng Anh').waitFor();
    await box.fill('machine'); await box.press('Enter'); await pop.getByText('Máy móc').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.tagName === 'BUTTON' && !!document.activeElement.closest('.reader-lookup')),true);
    await page.keyboard.press('Escape'); await pop.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('reader-p')),true);
    // A selected word prefills the box; Escape from the box closes it.
    await select(page,'sentence'); await page.keyboard.press('l');
    assert.equal(await pop.getByLabel('Từ tiếng Anh cần tra').inputValue(),'sentence');
    await page.keyboard.press('Escape'); await pop.waitFor({state:'hidden'});
    // Tab reaches a paragraph; Alt+arrows select words without the highlight menu; Enter looks the word up.
    await page.locator('h1').click(); let reached = false;
    for (let i = 0; i < 40 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement.classList.contains('reader-p')); }
    assert.ok(reached,'Tab should reach a paragraph');
    const word = () => page.evaluate(() => getSelection().toString());
    await page.keyboard.press('Alt+ArrowRight'); assert.equal(await word(),'Alice');
    await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+ArrowRight'); assert.equal(await word(),'is');
    await page.keyboard.press('Alt+ArrowLeft'); assert.equal(await word(),'sentence');
    await page.waitForTimeout(450);
    assert.equal(await page.getByRole('toolbar',{name:'Hành động với đoạn đã chọn'}).isVisible(),false);
    await page.keyboard.press('Enter'); await pop.getByText('sentence').first().waitFor();
    await page.keyboard.press('Escape'); await pop.waitFor({state:'hidden'});
    await page.keyboard.press('Alt+ArrowRight'); assert.equal(await word(),'is');
    // Walking backwards from a paragraph not browsed yet starts at its last word and crosses into the next paragraph.
    await page.locator('.reader-p[data-p="1"]').focus(); await page.keyboard.press('Alt+ArrowLeft'); assert.equal(await word(),'home');
    await page.locator('.reader-p[data-p="0"]').focus(); await page.keyboard.press('Alt+ArrowLeft'); assert.equal(await word(),'home');
    await page.keyboard.press('Alt+ArrowRight'); assert.equal(await word(),'Bob');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p),'1');
    await page.keyboard.press('?'); const help = page.getByRole('dialog',{name:'Phím tắt'});
    await help.getByText('Mở ô Tra từ').waitFor(); await help.getByText('Chọn từ trước / sau trong đoạn').waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(page.external,[]);
  } finally { await context.close(); }
});
