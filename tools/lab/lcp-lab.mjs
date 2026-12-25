// LCP·CLS 실험 — QA-tool claude-qa/score_v3.mjs 의 measurePage 와 같은 조건(390×844 휴대폰 · CPU 4배 · 150ms · 1.6Mbps · 불러온 뒤 5초)
// 같은 컴퓨터에서 판마다 세 번씩, 판을 번갈아 재서(차례 영향 줄이기) 가운데 값을 낸다. 앱 본체에는 들어가지 않는 실험 도구.
import puppeteer from 'puppeteer';
const BASE = process.env.BASE || 'http://127.0.0.1:8099';
const ROUNDS = +(process.env.ROUNDS || 3);
const V = JSON.parse(process.env.VARIANTS);   // [{id, path}]
async function measure(browser, url) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 MedIT-LCPLab');
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluateOnNewDocument(() => {
    window.__v = { lcp: null, cls: 0, tbt: 0, fcp: null, el: '', size: 0, all: [], shifts: [] };
    const d = n => !n ? '?' : (n.tagName || '#text').toLowerCase() + (n.id ? '#' + n.id : '') + (n.className && typeof n.className === 'string' ? '.' + n.className.split(' ')[0] : '');
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__v.lcp = e.renderTime || e.loadTime || e.startTime; window.__v.el = d(e.element); window.__v.size = e.size; window.__v.all.push(Math.round(window.__v.lcp) + ':' + d(e.element) + ':' + e.size); } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__v.cls += e.value; window.__v.shifts.push(Math.round(e.startTime) + ':' + e.value.toFixed(4) + ':' + (e.sources || []).map(s => d(s.node)).join('|')); } }).observe({ type: 'layout-shift', buffered: true }); } catch {}
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__v.fcp = e.startTime; }).observe({ type: 'paint', buffered: true }); } catch {}
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (window.__v.fcp != null && e.startTime >= window.__v.fcp) window.__v.tbt += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true }); } catch {}
  });
  let v = {}, err = '';
  try { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); await new Promise(r => setTimeout(r, 5000)); v = await page.evaluate(() => window.__v); }
  catch (e) { err = String(e.message || e).slice(0, 80); }
  await ctx.close();
  return { ...v, err };
}
const med = a => { const s = a.filter(x => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const browser = await puppeteer.launch({ args: ['--no-sandbox'] });
const res = {}; V.forEach(x => res[x.id] = []);
for (let r = 0; r < ROUNDS; r++) for (const x of V) { const m = await measure(browser, BASE + x.path); res[x.id].push(m); console.log(`r${r} ${x.id} LCP ${Math.round(m.lcp)} FCP ${Math.round(m.fcp)} CLS ${(m.cls || 0).toFixed(4)} TBT ${Math.round(m.tbt || 0)} el ${m.el} ${m.err}`); console.log('   lcp:', (m.all || []).join(' ')); console.log('   cls:', (m.shifts || []).slice(0, 8).join(' ')); }
await browser.close();
let md = '| 판 | LCP 가운데(ms) | FCP | CLS 가운데 | TBT | LCP 요소 |\n|---|---|---|---|---|---|\n';
for (const x of V) { const a = res[x.id]; md += `| ${x.id} | ${med(a.map(m => m.lcp))?.toFixed(0)} (${a.map(m => Math.round(m.lcp)).join('/')}) | ${med(a.map(m => m.fcp))?.toFixed(0)} | ${med(a.map(m => m.cls))?.toFixed(3)} (${a.map(m => (m.cls || 0).toFixed(3)).join('/')}) | ${med(a.map(m => m.tbt))?.toFixed(0)} | ${a.map(m => m.el).join(' / ')} |\n`; }
console.log('\n=== RESULT ===\n' + md);
