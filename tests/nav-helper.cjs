// Test helper: opens an app page through the real UI (primary item, then tab; ≡ menu for library/settings pages).
const NAV_OF = {dashboard:'today',roadmap:'today',courses:'words',vocab:'words',kanji:'words',kana:'words',tones:'words',practice:'practice',writing:'practice',speaking:'practice',grammar:'practice',errors:'practice',study:'practice',reading:'practice',youtube:'practice',tests:'exam',reports:'progress'};
const HOME = {today:'dashboard',words:'courses',practice:'practice',exam:'tests',progress:'reports'};
const MENU = {lessons:'Bài học & tài liệu',topics:'Chủ đề',resources:'Bài học & tài liệu',profile:'Mục tiêu & cài đặt'};
// Old menu label -> route, so legacy call sites can say openPage(page,'Luyện Viết').
const LABELS = {'Tổng quan':'dashboard','Lộ trình':'roadmap','Luyện tập':'practice','Luyện Viết':'writing','Luyện Nói':'speaking','Thi thử & chẩn đoán':'tests','Sổ lỗi sai':'errors','Đọc/nghe mở rộng':'study','Tin tức & sách':'reading','Chủ đề & lĩnh vực':'topics','Thống kê & báo cáo':'reports','Ôn flashcard':'srs','Khóa từ vựng':'courses','Từ vựng':'vocab','Kanji':'kanji','Kana':'kana','Luyện thanh điệu':'tones','Game ngữ pháp':'grammar','YouTube':'youtube','Bài học':'lessons','Tài liệu web':'resources','Mục tiêu của tôi':'profile'};
async function openPage(page,target) {
  const route = LABELS[target] || target;
  // Tin tức & sách and YouTube are sub-sections of the Mở rộng tab, not primary tabs.
  if (route === 'reading' || route === 'youtube') {
    await openPage(page,'study');
    const ext = page.locator(`nav.ext-tabs a[data-ext="${route}"]`); await ext.waitFor(); return ext.click();
  }
  const tab = page.locator(`nav.nav-tabs a[data-route="${route}"]`);
  if (await tab.count() && await tab.isVisible()) return tab.click();
  if (MENU[route]) {
    const toggle = page.locator('.menu-toggle');
    if (await toggle.isVisible()) await toggle.click();
    return page.locator('#more-menu').getByRole('button',{name:MENU[route],exact:true}).click();
  }
  const group = NAV_OF[route];
  if (!group) { await page.evaluate(h => { location.hash = h; },`#/${route}`); return; }
  await page.locator(`.primary-nav [data-nav="${group}"]`).click();
  if (HOME[group] === route) return;
  const next = page.locator(`nav.nav-tabs a[data-route="${route}"]`); await next.waitFor(); return next.click();
}
async function logout(page) {
  const toggle = page.locator('.menu-toggle');
  if (await toggle.isVisible()) await toggle.click();
  return page.locator('#more-menu').getByRole('button',{name:'Đăng xuất',exact:true}).click();
}
// Routes of the tabs shown for a primary item, and the labels in the ≡ menu (opened first when it is a popover).
async function tabRoutes(page,group) {
  await page.locator(`.primary-nav [data-nav="${group}"]`).click(); await page.locator('main h1').waitFor();
  await page.waitForFunction(g => document.querySelector(`.primary-nav [data-nav="${g}"]`)?.getAttribute('aria-current') === 'page',group);
  return page.locator('nav.nav-tabs a').evaluateAll(list => list.map(a => a.dataset.route));
}
const menuLabels = page => page.locator('#more-menu button').evaluateAll(list => list.map(b => b.textContent.trim()));
// English dashboard: the plan and progress blocks sit in a collapsed section below the skill tiles.
async function openOverview(page) {
  const box = page.locator('#view > details.home-overview'); await box.waitFor();
  if (!await box.evaluate(n => n.open)) await box.locator('> summary').click();
}
module.exports = {openPage,openOverview,logout,tabRoutes,menuLabels};
