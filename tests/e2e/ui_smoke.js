const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || 'docs/img', scale = +(process.argv[3] || 1); const BASE = process.env.BASE_URL || 'http://localhost:8000'; const ROOT = require('path').resolve(__dirname, '../..');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  for (const r of ['dashboard', 'equipment', 'prediction/LAB-ARRAY-01', 'analytics/LAB', 'analytics/P2', 'upload', 'reports']) {
    await p.goto(BASE + '/#/' + r); await p.waitForTimeout(2500);
    await p.screenshot({ path: `${out}/${r.replace('/', '_')}.png`, fullPage: true });
  }
  // upload flow
  await p.goto(BASE + '/#/upload'); await p.waitForTimeout(1200);
  await p.setInputFiles('#file', ROOT + '/data/samples/string_faults_day12.csv');
  await p.waitForSelector('#u-chart .plot-container', { timeout: 20000 }); await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}/upload_result.png`, fullPage: true });
  // run daily analysis button
  await p.goto(BASE + '/#/dashboard'); await p.waitForTimeout(1500);
  const before = await p.textContent('#date-chip');
  await p.click('#run-btn'); await p.waitForFunction(b => document.querySelector('#date-chip').textContent !== b, before, { timeout: 30000 });
  console.log('date chip:', before, '->', await p.textContent('#date-chip'));
  // mobile
  const m = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await m.goto(BASE + '/#/dashboard'); await m.waitForTimeout(2500);
  await m.screenshot({ path: `${out}/mobile_dashboard.png`, fullPage: false });
  console.log('errors:', JSON.stringify(errs));
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
