// 墨衡 5.8.1 · 真实原生窗口回归：顶栏套件标签全部为可点击实体按键，并与套件标签 / 功能区 / 工作台联动。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9367'), pdf = opt('pdf');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native581-e2e-report.json'));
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
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(130); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('boot_and_suite_top_buttons_are_real_buttons', async () => {
  await waitFor(`window.MohShell && window.MohSuite && state.health && !state.busy`, 30000);
  if (await ev('state.versionTag') !== '5.8.1') throw new Error('version mismatch: ' + await ev('state.versionTag'));
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,600)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && state.tab === 'read' && !state.busy`, 30000);
  await ev(`switchTab('suite'); true`);
  await waitFor(`document.querySelectorAll('#contextDesc .suite-topbtn').length === 18 && document.querySelectorAll('.suite-tabs .suite-tab').length === 18`, 15000);
  const info = JSON.parse(await ev(`JSON.stringify({top:[...document.querySelectorAll('#contextDesc .suite-topbtn')].map(b=>b.tagName+':'+b.innerText.trim()), tabs:[...document.querySelectorAll('.suite-tabs .suite-tab')].map(b=>b.tagName+':'+b.innerText.trim()), topDescHasText:document.querySelector('#contextDesc').innerText.replace(/\\s+/g,' ').includes('/')})`));
  if (!info.top.every(x => x.startsWith('BUTTON:'))) throw new Error('topbar items are not buttons: ' + JSON.stringify(info.top.slice(0, 3)));
  if (!info.tabs.every(x => x.startsWith('BUTTON:'))) throw new Error('suite tabs are not buttons');
  if (info.topDescHasText) throw new Error('old plain-text description still present');
  await shot('v581-native-suite-top-buttons');
  return { topButtons: info.top.length, suiteTabButtons: info.tabs.length, topLabels: info.top.map(x=>x.slice(7)).join(' / ') };
});

await step('topbar_buttons_switch_suite_tabs_with_ribbon_and_panel', async () => {
  const seq = [['注释', 'annot', '注释列表'], ['表单', 'form', '当前字段'], ['保护', 'protect', '密文'], ['页面管理', 'pages', '插入与整理'], ['格式', 'format', '格式面板'], ['扩展', 'ext', '新建扩展'], ['论文工具', 'thesis', '查重历史'], ['AI 助手', 'ai', 'AI 助手']];
  const log = [];
  for (const [label, tabId, keyword] of seq) {
    const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .suite-topbtn')].find(x=>x.innerText.trim()===${JSON.stringify(label)}); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
    if (clicked !== 'ok') throw new Error('top button missing: ' + label);
    await waitFor(`MohSuite.state.tab === ${JSON.stringify(tabId)} && document.querySelector('#contextDesc .suite-topbtn.active') && document.querySelector('#contextDesc .suite-topbtn.active').innerText.trim() === ${JSON.stringify(label)}`, 10000);
    await sleep(260);
    const info = JSON.parse(await ev(`JSON.stringify({activeTop:document.querySelector('#contextDesc .suite-topbtn.active')?.innerText.trim(), activeTab:document.querySelector('.suite-tabs .suite-tab.active')?.innerText.trim(), ribbon:document.querySelectorAll('#ribbon .rib-btn').length, main:document.querySelector('#suiteMain')?.innerText.slice(0,400)})`));
    if (info.activeTab !== label) throw new Error(`suite-tab active mismatch for ${label}: ${info.activeTab}`);
    if (!info.ribbon || !info.main.includes(keyword)) throw new Error(`panel/ribbon not integrated for ${label}: ribbon=${info.ribbon} main=${info.main.slice(0, 80)}`);
    log.push(label + '(ribbon ' + info.ribbon + ')');
  }
  await shot('v581-native-suite-topbuttons-ai');
  return { switched: log.length, detail: log.join(', ') };
});

await step('bottom_suite_tabs_still_work_and_sync_top_active', async () => {
  const clicked = await ev(`(()=>{const b=document.querySelector('.suite-tabs .suite-tab[data-suite-tab="view"]'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (clicked !== 'ok') throw new Error('suite-tab view missing');
  await waitFor(`MohSuite.state.tab === 'view' && document.querySelector('#contextDesc .suite-topbtn.active')?.innerText.trim() === '视图'`, 10000);
  const info = JSON.parse(await ev(`JSON.stringify({activeTop:document.querySelector('#contextDesc .suite-topbtn.active')?.innerText.trim(), activeTab:document.querySelector('.suite-tabs .suite-tab.active')?.innerText.trim(), ribbon:document.querySelectorAll('#ribbon .rib-btn').length})`));
  if (info.activeTab !== '视图' || info.ribbon < 5) throw new Error('suite view tab failed: ' + JSON.stringify(info));
  // 切回阅读台再回套件：顶栏应再次显示为按键而不是纯文本
  await ev(`switchTab('read'); true`); await sleep(300);
  await ev(`switchTab('suite'); true`); await waitFor(`document.querySelectorAll('#contextDesc .suite-topbtn').length === 18`, 10000);
  await shot('v581-native-suite-topbuttons-view');
  return info;
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
