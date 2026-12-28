// 墨衡 6.0 · 真实原生窗口回归：四语言审计、批量处理中心、六档压缩 UI、工具状态。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9370'), pdf = opt('pdf');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native60-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true }); fs.mkdirSync(path.dirname(reportPath), { recursive: true });
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
if (!target) throw new Error('No native WebView2 page target');
const ws = new WebSocket(target.webSocketDebuggerUrl); let nextId = 0; const pending = new Map();
ws.addEventListener('message', ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails))); return r.result?.value; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expression, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(130); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
const auditExpr = `JSON.stringify(MohI18n.audit(document.querySelector('#app')))`;
async function audit(tag) {
  const r = JSON.parse(await ev(auditExpr));
  console.log('AUDIT ' + tag + ' ' + r.coverage + '% ' + r.translated + '/' + r.total + ' :: ' + JSON.stringify(r.untranslatedSamples.slice(0, 18)));
  return r;
}

await step('boot_v60_and_open_sample', async () => {
  await waitFor(`window.MohShell && window.MohSuite && window.MohI18n && window.MohBatch6 && state.health && !state.busy`, 30000);
  const ver = await ev('state.versionTag');
  if (ver !== '6.0.0') throw new Error('version mismatch: ' + ver);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,700)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && !state.busy`, 30000);
  await ev(`switchTab('suite'); MohSuite.goto('home'); true`);
  await waitFor(`document.querySelector('#langSelect') && document.querySelector('#contextDesc .suite-menus')`, 12000);
  const health = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/health')))()`));
  if (!health.capabilities.batch || health.capabilities.languages.length !== 4) throw new Error('health capabilities missing');
  return { version: ver, i18n: await ev('MohI18n.version'), langs: health.capabilities.languages.join(','), tools: health.capabilities.tesseract + '/' + health.capabilities.ghostscript };
});

await step('multilingual_engine_en_audit', async () => {
  await ev(`MohI18n.setLang('en-US', true); true`); await sleep(800);
  const en = JSON.parse(await ev(`JSON.stringify({htmlLang:document.documentElement.lang, rail:[...document.querySelectorAll('.rail-nav .top-tab')].map(b=>b.innerText.trim()), top:[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].map(b=>b.innerText.trim()), topAction:document.querySelector('.top-actions [data-action="batch-center-open"]')?.innerText.trim(), ribbon:[...document.querySelectorAll('#ribbon .mob-dd-btn, #ribbon .rib-btn')].slice(0,8).map(b=>b.innerText.trim())})`));
  if (en.htmlLang !== 'en-US') throw new Error('html lang not en-US');
  if (!en.rail.includes('File') || !en.rail.includes('Suite') || !String(en.topAction).includes('Batch')) throw new Error('navigation not translated: ' + JSON.stringify(en));
  if (!en.top.some(x => x.startsWith('Edit'))) throw new Error('top menus not translated: ' + JSON.stringify(en.top));
  const au = await audit('suite-home-en');
  await shot('v60-native-i18n-en-suite');
  await ev(`switchTab('read'); true`); await sleep(700);
  const auRead = await audit('read-en');
  await shot('v60-native-i18n-en-read');
  await ev(`switchTab('suite'); MohSuite.goto('home'); true`); await sleep(400);
  return { rail: en.rail.join(' / '), coverage: au.coverage, readCoverage: auRead.coverage, samples: au.untranslatedSamples.slice(0, 8) };
});

await step('multilingual_ja_tw_restore', async () => {
  await ev(`MohI18n.setLang('ja-JP', true); true`); await sleep(750);
  const ja = JSON.parse(await ev(`JSON.stringify({htmlLang:document.documentElement.lang, rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,4).map(b=>b.innerText.trim()), topAction:document.querySelector('.top-actions [data-action="batch-center-open"]')?.innerText.trim(), ribbon:[...document.querySelectorAll('#ribbon .rib-btn')].slice(0,5).map(b=>b.innerText.trim())})`));
  if (ja.htmlLang !== 'ja-JP' || !ja.rail.includes('ファイル') || !String(ja.topAction).includes('一括処理')) throw new Error('ja translation failed: ' + JSON.stringify(ja));
  const auJa = await audit('suite-home-ja');
  await shot('v60-native-i18n-ja-suite');
  await ev(`MohI18n.setLang('zh-TW', true); true`); await sleep(700);
  const tw = JSON.parse(await ev(`JSON.stringify({rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,4).map(b=>b.innerText.trim()), topAction:document.querySelector('.top-actions [data-action="batch-center-open"]')?.innerText.trim(), ribbon:[...document.querySelectorAll('#ribbon .rib-btn')].slice(0,5).map(b=>b.innerText.trim())})`));
  if (!tw.rail.includes('檔案') || !String(tw.topAction).includes('批次處理')) throw new Error('tw translation failed: ' + JSON.stringify(tw));
  await audit('suite-home-tw');
  await shot('v60-native-i18n-tw-suite');
  await ev(`MohI18n.setLang('zh-CN', true); true`); await sleep(650);
  const zh = JSON.parse(await ev(`JSON.stringify({rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,4).map(b=>b.innerText.trim())})`));
  const zhTop = await ev(`document.querySelector('.top-actions [data-action="batch-center-open"]')?.innerText.trim()`);
  if (!zh.rail.includes('文件') || !String(zhTop).includes('批量处理')) throw new Error('zh-CN restore failed: ' + JSON.stringify({ zh: zh.rail, zhTop }));
  return { ja: ja.rail.join(' / '), jaCoverage: auJa.coverage, tw: tw.rail.join(' / '), restored: zh.rail.join(' / ') };
});

await step('batch_center_ui_and_real_pdf_version_job', async () => {
  await ev(`MohBatch6.open(); true`);
  await waitFor(`document.querySelectorAll('#mob6Root .mob6-action').length === 4 && document.querySelector('#b6FileInput')`, 15000);
  await ev(`(()=>{const b=document.querySelector('[data-b6-action="compress"]'); if(b) b.click(); return true;})()`);
  await waitFor(`document.querySelectorAll('#b6Profile option').length === 6`, 5000);
  const ui = JSON.parse(await ev(`JSON.stringify({actions:document.querySelectorAll('.mob6-action').length, chips:[...document.querySelectorAll('.mob6-chip')].map(x=>x.innerText.trim()), profileOptions:document.querySelectorAll('#b6Profile option').length, currentBtn:!document.querySelector('#b6AddCurrent').disabled})`));
  if (ui.actions !== 4 || ui.profileOptions !== 6 || !ui.currentBtn) throw new Error('batch UI initial state invalid: ' + JSON.stringify(ui));
  await shot('v60-native-batch-compress');
  await ev(`(()=>{document.querySelector('[data-b6-action="pdf-version"]').click(); return true;})()`);
  await waitFor(`document.querySelector('#b6Version')`, 5000);
  await ev(`(()=>{const v=document.querySelector('#b6Version'); v.value='1.4'; v.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#b6AddCurrent').click(); return true;})()`);
  await waitFor(`document.querySelectorAll('#mob6Root .mob6-count')[0]?.textContent.trim()==='1'`, 5000);
  await ev(`document.querySelector('#b6Run').click(); true`);
  await waitFor(`MohBatch6._state.result && !MohBatch6._state.busy`, 45000);
  const res = JSON.parse(await ev(`JSON.stringify(MohBatch6._state.result)`));
  if (res.succeeded !== 1 || res.failed !== 0) throw new Error('batch UI job failed: ' + JSON.stringify(res).slice(0, 300));
  const outFile = res.results[0].output;
  if (!outFile || !fs.existsSync(outFile)) throw new Error('batch output missing: ' + outFile);
  await shot('v60-native-batch-result');
  await ev(`closeModal(); true`);
  return { actions: ui.actions, chips: ui.chips, job: res.job_id, outputExists: true, output: outFile, seconds: res.seconds };
});

await step('six_profiles_tools_ui', async () => {
  await ev(`switchTab('tools'); MohExt._state.toolTab='compress'; renderAll(); true`);
  await waitFor(`document.querySelectorAll('.cmp-mode').length === 6 && [...document.querySelectorAll('.cmp-engine')].some(x=>x.innerText.includes('Ghostscript') && !x.innerText.includes('未检测到') && !x.innerText.includes('not detected'))`, 15000);
  const first = JSON.parse(await ev(`JSON.stringify({cards:[...document.querySelectorAll('.cmp-mode')].map(x=>x.innerText.replace(/\\n/g,' | ').trim()), engines:[...document.querySelectorAll('.cmp-engine')].map(x=>x.innerText.trim())})`));
  await ev(`document.querySelector('[data-ext="pdf-compress-mode"][data-mode="high"]').click(); true`); await sleep(350);
  if (!(await ev(`document.querySelector('[data-ext="pdf-compress-mode"][data-mode="high"]').classList.contains('active')`))) throw new Error('high profile did not activate');
  await ev(`document.querySelector('[data-ext="pdf-compress-mode"][data-mode="target"]').click(); true`); await sleep(350);
  const hasPct = await ev(`Boolean(document.querySelector('#extCompressPct'))`);
  if (!hasPct) throw new Error('target percent input missing');
  const engine = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/compress/engines')))()`));
  if (engine.profiles.length !== 6 || !engine.ghostscript.available) throw new Error('compression engine status invalid');
  await shot('v60-native-compression-profiles');
  await ev(`document.querySelector('[data-ext="pdf-compress-mode"][data-mode="lossless"]').click(); true`); await sleep(250);
  await ev(`switchTab('read'); true`); await sleep(600);
  return { cards: first.cards.length, engines: first.engines.join(' / '), hasTargetPercent: hasPct, ghostscript: engine.ghostscript.version };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
