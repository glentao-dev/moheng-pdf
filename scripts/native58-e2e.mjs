// 墨衡 5.8 · 真实原生窗口回归：扩展宿主、内置扩展命令（前端 + 后端路由）、新建扩展模板、ZIP 安装、启停、卸载、文件中心扩展入口。
// Usage: node native58-e2e.mjs --port 9366 --pdf <sample.pdf> --zip <demo-ext.zip> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9366'), pdf = opt('pdf'), zipPath = opt('zip');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native58-e2e-report.json'));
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
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(150); } throw new Error('Timeout waiting for: ' + expression); }
async function click(selector) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.click(); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
async function closeModal() { await ev(`(()=>{ if (document.querySelector('.modal-backdrop')) closeModal(); return true; })()`); await sleep(120); }

await step('boot_and_extensions_loaded', async () => {
  await waitFor(`window.MohShell && window.MohSuite && window.MohExtensions && window.MohFileCenter && state.health && !state.busy`, 30000);
  if (await ev('state.versionTag') !== '5.8.0') throw new Error('version mismatch: ' + await ev('state.versionTag'));
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,600)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && !state.busy`, 30000);
  await waitFor(`MohExtensions.defs().length >= 2`, 15000);
  const info = JSON.parse(await ev(`JSON.stringify({installed:MohExtensions.list().length, loaded:MohExtensions.defs().map(d=>d.id), suiteTabs:[...document.querySelectorAll('.suite-tab')].length})`));
  if (!info.loaded.includes('sample-page-report') || !info.loaded.includes('sample-backend-stats')) throw new Error('builtin extensions not loaded: ' + JSON.stringify(info.loaded));
  return info;
});

await step('suite_ext_tab_and_manager_render', async () => {
  await ev(`switchTab('suite'); MohSuite.goto('ext'); true`);
  await waitFor(`document.querySelector('#suiteMain .ext-manager') && document.querySelectorAll('#suiteMain .ext-item').length >= 2`, 12000);
  const st = JSON.parse(await ev(`JSON.stringify({tabs:[...document.querySelectorAll('.suite-tab')].map(b=>b.innerText.trim()),items:document.querySelectorAll('#suiteMain .ext-item').length,cmds:document.querySelectorAll('#suiteMain [data-ext-command]').length,toolbar:document.querySelectorAll('#suiteMain [data-ext-action]').length})`));
  if (!st.tabs.includes('扩展')) throw new Error('suite ext tab missing');
  await shot('v58-native-extensions-manager');
  return st;
});

await step('builtin_frontend_extension_command', async () => {
  const r = await click('[data-ext-command="sample-page-report:overview"]');
  if (r !== 'ok') throw new Error('ext command button missing');
  await waitFor(`document.querySelector('.modal-backdrop') && document.querySelector('.modal-backdrop').innerText.includes('文档概览')`, 10000);
  const txt = await ev(`document.querySelector('.modal-backdrop').innerText`);
  if (!txt.includes('sample.pdf') || !txt.includes('页数：4')) throw new Error('overview modal content unexpected: ' + txt.slice(0, 200));
  await closeModal();
  return { modalHasDoc: true, pagesShown: 4 };
});

await step('builtin_backend_extension_route_via_command', async () => {
  const r = await click('[data-ext-command="sample-backend-stats:stats"]');
  if (r !== 'ok') throw new Error('backend ext command button missing');
  await waitFor(`document.querySelector('.modal-backdrop') && document.querySelector('.modal-backdrop').innerText.includes('后端扩展统计')`, 12000);
  const txt = await ev(`document.querySelector('.modal-backdrop').innerText`);
  if (!txt.includes('页数：4') || !txt.includes('可编辑文本块')) throw new Error('backend ext modal unexpected: ' + txt.slice(0, 200));
  await closeModal();
  const api = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/ext/sample-backend-stats/stats?doc_id='+state.doc.id)))()`));
  if (api.pages !== 4 || !(api.text_blocks >= 1)) throw new Error('backend route result unexpected: ' + JSON.stringify(api));
  return { modalHasBackendResult: true, textBlocks: api.text_blocks };
});

await step('create_extension_then_reload_and_run', async () => {
  const created = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/extensions/create',{method:'POST',body:{id:'e2e-ext',name:'E2E 新扩展',description:'端到端测试创建',template:'frontend'}})))()`));
  if (!created.ok || !fs.existsSync(created.dir)) throw new Error('create failed: ' + JSON.stringify(created).slice(0, 200));
  if (!fs.existsSync(path.join(created.dir, 'main.js'))) throw new Error('main.js template missing');
  await click('[data-ext-action="reload"]'); await sleep(600);
  await waitFor(`document.querySelector('#suiteMain .ext-manager') && document.querySelector('#suiteMain [data-ext-command="e2e-ext:hello"]')`, 15000);
  await click('#suiteMain [data-ext-command="e2e-ext:hello"]');
  await waitFor(`document.querySelector('.modal-backdrop') && document.querySelector('.modal-backdrop').innerText.includes('E2E 新扩展')`, 10000);
  await closeModal();
  const inRibbon = await ev(`switchTab('suite'); MohSuite.goto('home'); true`);
  await sleep(400);
  const hasHomeBtn = await ev(`!!document.querySelector('#ribbon [data-ext-command="e2e-ext:hello"]')`);
  if (!hasHomeBtn) throw new Error('new extension ribbon button not appended in suite home ribbon');
  await shot('v58-native-extensions-created');
  return { createdDir: created.dir, commandRan: true, ribbonAppended: hasHomeBtn };
});

await step('toggle_disable_enable_user_extension', async () => {
  await ev(`MohSuite.goto('ext'); true`); await sleep(400);
  await waitFor(`document.querySelector('#suiteMain [data-ext-action="toggle"][data-ext-id="e2e-ext"][data-enable="0"]')`, 10000);
  await click('#suiteMain [data-ext-action="toggle"][data-ext-id="e2e-ext"][data-enable="0"]');
  await waitFor(`document.querySelector('#suiteMain [data-ext-action="toggle"][data-ext-id="e2e-ext"][data-enable="1"]')`, 15000);
  await waitFor(`!document.querySelector('#suiteMain [data-ext-command="e2e-ext:hello"]')`, 10000);
  const disabled = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/extensions')))()`));
  const ext = disabled.extensions.find(e => e.id === 'e2e-ext');
  if (!ext || ext.enabled) throw new Error('extension not disabled');
  await click('#suiteMain [data-ext-action="toggle"][data-ext-id="e2e-ext"][data-enable="1"]');
  await waitFor(`document.querySelector('#suiteMain [data-ext-command="e2e-ext:hello"]')`, 15000);
  return { disabled: true, reenabled: true };
});

await step('install_extension_from_zip_and_run', async () => {
  const res = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/extensions/install',{method:'POST',body:{path:${JSON.stringify(zipPath)}}})))()`));
  if (!res.ok || res.manifest.id !== 'zip-demo-ext') throw new Error('zip install failed: ' + JSON.stringify(res).slice(0, 200));
  await click('[data-ext-action="reload"]'); await sleep(600);
  await waitFor(`document.querySelector('#suiteMain [data-ext-command="zip-demo-ext:ziphello"]')`, 15000);
  await click('#suiteMain [data-ext-command="zip-demo-ext:ziphello"]');
  await waitFor(`document.querySelector('.modal-backdrop') && document.querySelector('.modal-backdrop').innerText.includes('ZIP 示例扩展')`, 10000);
  await closeModal();
  await shot('v58-native-extensions-zip');
  return { installedId: res.manifest.id, commandRan: true };
});

await step('open_extension_panel_ui', async () => {
  const p = await ev(`(()=>{const b=[...document.querySelectorAll('#suiteMain [data-ext-action="panel"]')].find(x=>x.dataset.extId==='sample-page-report'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (p !== 'ok') throw new Error('panel button missing');
  await waitFor(`document.querySelector('#extPanelBody') && document.querySelector('#extPanelBody').innerText.includes('示例扩展')`, 8000);
  await closeModal();
  return { panelRendered: true };
});

await step('file_center_ext_section_and_cleanup', async () => {
  await ev(`switchTab('file'); true`);
  await waitFor(`document.querySelector('.fc-nav-btn[data-fc-nav="ext"]')`, 12000);
  await click('.fc-nav-btn[data-fc-nav="ext"]');
  await waitFor(`document.querySelector('#fcMain .ext-manager') && document.querySelectorAll('#fcMain .ext-item').length >= 2`, 12000);
  await shot('v58-native-extensions-file-center');
  for (const id of ['e2e-ext', 'zip-demo-ext']) {
    const r = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/extensions/remove',{method:'POST',body:{id:${JSON.stringify(id)}}})))()`));
    if (!r.ok) throw new Error('remove failed: ' + id);
  }
  await ev(`(async()=>{ await MohExtensions.reload(); return true; })()`); await sleep(500);
  const rest = JSON.parse(await ev(`JSON.stringify(MohExtensions.list().map(e=>e.id))`));
  if (rest.includes('e2e-ext') || rest.includes('zip-demo-ext')) throw new Error('user extensions not removed: ' + JSON.stringify(rest));
  return { fileCenterRendered: true, remaining: rest };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
