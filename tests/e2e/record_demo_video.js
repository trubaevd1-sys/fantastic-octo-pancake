// Records the 30-second demo video: node tests/e2e/record_demo_video.js <out-dir>  (server on :8000), then
// ffmpeg -ss <lead> -i out/*.webm -t 30 -vf "fps=30,format=yuv420p" -c:v libx264 -crf 20 docs/video/solarpredict_demo_30s.mp4
const { chromium } = require('playwright');
const out = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: out, size: { width: 1280, height: 720 } } });
  await ctx.addInitScript(() => {
    localStorage['solarpredict.cabinet.v1'] = JSON.stringify({ helpSeen: true, name: 'Оператор', role: 'Інженер O&M', favorites: ['LAB-ARRAY-01', 'P1-INV-03'] });
    // visible cursor for the recording
    addEventListener('DOMContentLoaded', () => {
      const c = document.createElement('div');
      c.style.cssText = 'position:fixed;z-index:99999;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(224,122,22,.35);border:2px solid #e07a16;pointer-events:none;transition:transform .15s;left:-50px;top:-50px';
      document.body.appendChild(c);
      addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; });
      addEventListener('mousedown', () => (c.style.transform = 'scale(.7)'));
      addEventListener('mouseup', () => (c.style.transform = ''));
    });
  });
  const p = await ctx.newPage();
  const t0 = Date.now();
  const w = (ms) => p.waitForTimeout(ms);
  const scroll = async (dy, ms) => { const steps = Math.round(ms / 40); for (let i = 0; i < steps; i++) { await p.mouse.wheel(0, dy / steps); await w(40); } };
  const clickEl = async (sel) => { const bx = await p.locator(sel).first().boundingBox(); await p.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2, { steps: 15 }); await w(150); await p.mouse.down(); await p.mouse.up(); };
  await p.goto('http://localhost:8000/#/dashboard'); await p.waitForSelector('.kpi'); await w(1500);
  const lead = Date.now() - t0; // blank/loading part to cut
  // 1. dashboard
  await p.mouse.move(640, 300); await w(1500);
  await clickEl('#sld-site button[data-s="LAB"]'); await w(1500);
  await scroll(650, 2200); await w(900);
  await scroll(600, 1500); await w(600);
  // 2. equipment
  await clickEl('#nav a[data-route="equipment"]'); await w(1600);
  await clickEl('#dev-rows tr[data-id="LAB-STR-2"]'); await p.waitForSelector('#dv-note'); await w(2000);
  // 3. prediction
  await clickEl('#nav a[data-route="prediction"]'); let tp = Date.now(); await p.waitForFunction(() => !document.querySelector('#view .spinner') && document.querySelector('#view .js-plotly-plot')); console.log('pred load', Date.now() - tp); await w(1800);
  await scroll(550, 1500); await w(1100);
  // 4. analytics
  await clickEl('#nav a[data-route="analytics"]'); tp = Date.now(); await p.waitForFunction(() => !document.querySelector('#view .spinner') && document.querySelector('#view .js-plotly-plot')); console.log('an load', Date.now() - tp); await w(1500);
  await scroll(700, 1800); await w(900);
  // 5. history + cabinet
  await clickEl('#nav a[data-route="history"]'); await p.waitForSelector('#h-rows tr'); await w(1700);
  await clickEl('#nav a[data-route="cabinet"]'); await w(2200);
  console.log('lead_ms', lead, 'total_ms', Date.now() - t0);
  await ctx.close(); await b.close();
})();
