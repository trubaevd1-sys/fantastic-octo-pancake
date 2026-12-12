// Phone smoke test: node tests/e2e/mobile_smoke.js <base-url> <screenshot-dir> ["iPhone 13"|"Pixel 7"]
// Checks every page for horizontal overflow, the bottom nav + "Ще" sheet, device bottom sheet, tables-as-cards,
// service worker control and an offline reload. Prints a JSON report; "errors" must be [].
const { chromium, devices } = require('playwright');
const base = process.argv[2], out = process.argv[3], devName = process.argv[4] || 'iPhone 13';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices[devName], serviceWorkers: 'allow' });
  await ctx.addInitScript(() => { if (!localStorage['solarpredict.cabinet.v1']) localStorage['solarpredict.cabinet.v1'] = JSON.stringify({ helpSeen: true, name: 'Оператор', favorites: ['P1-INV-03'] }); });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  const R = {};
  const go = async (h) => { await p.goto(base + h); await p.waitForTimeout(1800); };
  const ovf = () => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const r of ['dashboard', 'equipment', 'prediction', 'analytics', 'history', 'upload', 'reports', 'cabinet']) {
    await go('#/' + r);
    R[r] = { overflow: await ovf(), title: await p.textContent('#page-title') };
    await p.screenshot({ path: `${out}/${r}.png`, fullPage: false });
  }
  await go('#/dashboard');
  R.quickVisible = await p.isVisible('.quick');
  R.sidebarVisible = await p.isVisible('#sidebar');
  R.navItems = await p.$$eval('#mnav > *', (e) => e.map((x) => x.textContent.trim()));
  await p.screenshot({ path: `${out}/dashboard-full.png`, fullPage: true });
  await p.click('#more-btn'); await p.waitForTimeout(400);
  R.moreTiles = await p.$$eval('.more-tile b', (e) => e.map((x) => x.textContent));
  await p.screenshot({ path: `${out}/more.png` });
  await p.click('.more-tile[href="#/reports"]'); await p.waitForTimeout(1200);
  R.afterTile = { hash: await p.evaluate(() => location.hash), moreOpen: await p.isVisible('#more-bg .modal') };
  await go('#/equipment');
  R.theadHidden = await p.$eval('#dev-rows', (t) => getComputedStyle(t.closest('table').querySelector('thead')).display);
  R.sheetBefore = await p.$eval('#dev-detail', (e) => e.classList.contains('sheet-open'));
  await p.click('#dev-rows tr[data-id="P1-INV-03"]'); await p.waitForTimeout(1500);
  R.sheetAfter = await p.$eval('#dev-detail', (e) => e.classList.contains('sheet-open'));
  await p.screenshot({ path: `${out}/device-sheet.png` });
  await p.click('#dv-x'); await p.waitForTimeout(400);
  R.sheetClosed = !(await p.$eval('#dev-detail', (e) => e.classList.contains('sheet-open')));
  await go('#/equipment/fav');
  R.favRows = await p.$$eval('#dev-rows tr[data-id]', (e) => e.length);
  await go('#/history/critical');
  R.histBand = await p.$eval('#h-band', (e) => e.value);
  await p.screenshot({ path: `${out}/history-critical.png` });
  await go('#/cabinet');
  await p.click('#c-install'); await p.waitForTimeout(400);
  R.installHelp = await p.isVisible('#help-bg .install-hero');
  await p.screenshot({ path: `${out}/install.png` });
  await p.keyboard.press('Escape');
  // search icon
  await go('#/dashboard'); await p.click('#search-ico'); await p.fill('#pal-input', 'INV-03'); await p.waitForTimeout(300);
  R.paletteHits = await p.$$eval('.pal-item', (e) => e.length);
  await p.keyboard.press('Escape');
  // service worker + offline
  R.swReady = await p.evaluate(async () => { const r = await navigator.serviceWorker?.ready; return !!r?.active; });
  await p.reload(); await p.waitForTimeout(2000);
  R.swControls = await p.evaluate(() => !!navigator.serviceWorker.controller);
  await go('#/equipment'); await go('#/dashboard');
  await ctx.setOffline(true);
  await p.reload(); await p.waitForTimeout(2500);
  R.offline = { title: await p.textContent('#page-title').catch(() => null), kpis: await p.$$eval('.kpi', (e) => e.length).catch(() => -1), chip: await p.isVisible('#net-chip') };
  await p.screenshot({ path: `${out}/offline.png` });
  await ctx.setOffline(false);
  R.errors = errs;
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})();
