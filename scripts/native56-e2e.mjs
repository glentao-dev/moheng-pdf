// 墨衡 5.6 · 真实原生窗口回归：文件中心（文件菜单 21 项）、文件文件夹浏览、打印机设置、批量打印、发票打印、
// 打印模板、全文索引、动作向导、皮肤、偏好设置，以及阅读台侧栏面板（页面 / 书签 / 注释 / 附件 / 工具箱）。
// Usage: node native56-e2e.mjs --port 9360 --pdf <sample.pdf> --invoice <发票A.pdf> --attach <附件说明.txt> --outDir <dir> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9360'), pdf = opt('pdf'), invoice = opt('invoice'), attach = opt('attach'), outDir = opt('outDir');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native56-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true }); fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(path.dirname(reportPath), { recursive: true });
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
async function setVal(selector, value, eventName = 'change') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)},{bubbles:true})); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function waitFile(file, timeout = 40000) { const end = Date.now() + timeout; while (Date.now() < end) { if (file && fs.existsSync(file) && fs.statSync(file).size > 16) return true; await sleep(200); } throw new Error('File not produced: ' + file); }
async function setFileInput(selector, files) {
  const docNode = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector });
  if (!q.nodeId) throw new Error('file input not found: ' + selector);
  await send('DOM.setFileInputFiles', { files, nodeId: q.nodeId });
}
async function apiJson(url) { return JSON.parse(await ev(`(async()=>JSON.stringify(await api(${JSON.stringify(url)})))()`)); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('boot_and_open_sample', async () => {
  await waitFor(`window.MohShell && window.MohFileCenter && window.MohPageSetup && state.health && !state.busy`, 30000);
  if (await ev('state.versionTag') !== '5.6.0') throw new Error('version mismatch: ' + await ev('state.versionTag'));
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,700)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && state.tab === 'read' && !state.busy`, 40000);
  return JSON.parse(await ev(`JSON.stringify({version:state.versionTag,doc:state.doc.title,pages:state.doc.page_count})`));
});

await step('file_center_nav_has_21_sections', async () => {
  await ev(`switchTab('file'); true`);
  await waitFor(`document.querySelector('.fc-wrap') && document.querySelectorAll('.fc-nav-btn').length >= 21`, 12000);
  const nav = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.fc-nav-btn')].map(b=>b.innerText.trim()))`));
  if (nav.length !== 21) throw new Error('expected 21 nav items, got ' + nav.length + ': ' + nav.join(','));
  const ribbon = await ev(`!!document.querySelector('#ribbon [data-fc-nav="batch"]') && !!document.querySelector('#ribbon [data-fc-nav="prefs"]')`);
  if (!ribbon) throw new Error('file ribbon missing');
  await shot('v56-native-file-center-open');
  return { count: nav.length, nav };
});

await step('file_folder_browse', async () => {
  await click('.fc-nav-btn[data-fc-nav="browse"]'); await waitFor(`document.querySelector('#fcBrowsePath') && document.querySelector('.fc-browse-panel')`, 15000);
  const initial = JSON.parse(await ev(`JSON.stringify({path:document.querySelector('#fcBrowsePath').value, places:document.querySelectorAll('.fc-place').length, rows:document.querySelectorAll('.fc-browse-panel tbody tr').length})`));
  if (!initial.path || !initial.places) throw new Error('browse did not load: ' + JSON.stringify(initial));
  // 前往 sample.pdf 所在目录，应能列出 sample.pdf 并可打开
  await setVal('#fcBrowsePath', path.dirname(pdf), 'input'); await click('#fcBrowseGo'); await sleep(600);
  await waitFor(`document.querySelector('#fcBrowsePath').value === ${JSON.stringify(path.dirname(pdf))}`, 10000);
  const rows = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.fc-browse-panel tbody tr')].map(r=>r.innerText.split('\\n')[0].trim()))`));
  if (!rows.some(t => t.includes('sample.pdf'))) throw new Error('sample.pdf not listed in folder browse: ' + JSON.stringify(rows));
  await shot('v56-native-file-browse');
  return { initial, listed: rows.length, hasSample: true };
});

await step('printer_settings_save_and_print_snapshot', async () => {
  await click('.fc-nav-btn[data-fc-nav="print"]'); await waitFor(`document.querySelector('#fcPPrinter') && document.querySelector('#fcPRun')`, 12000);
  await setVal('#fcPPrinter', ''); await setVal('#fcPCopies', '2', 'input'); await setVal('#fcPDuplex', 'long-edge'); await setVal('#fcPPaper', 'A4'); await setVal('#fcPOrient', 'portrait');
  await click('#fcPSave'); await waitFor(`MohFileCenter.state.settings && MohFileCenter.state.settings.print.duplex === 'long-edge' && MohFileCenter.state.settings.print.copies === 2`, 10000);
  const saved = await apiJson('/api/settings');
  if (saved.settings.print.duplex !== 'long-edge' || saved.settings.print.paper !== 'A4') throw new Error('print settings not persisted');
  await click('#fcPRun');
  await waitFor(`MohFileCenter.state.lastOutput && MohFileCenter.state.lastOutput.endsWith('.pdf') && !state.busy`, 20000);
  const out = await ev(`MohFileCenter.state.lastOutput`);
  await waitFile(out);
  await shot('v56-native-print-settings');
  return { duplex: saved.settings.print.duplex, copies: saved.settings.print.copies, snapshot: out };
});

let batchCombined = '';
await step('batch_print_two_items', async () => {
  await click('.fc-nav-btn[data-fc-nav="batch"]'); await waitFor(`document.querySelector('#fcBatchAddDocs')`, 12000);
  const cbs = await ev(`(()=>{document.querySelectorAll('[data-fc-bbatch-doc]').forEach(cb=>cb.checked=true); return document.querySelectorAll('[data-fc-bbatch-doc]').length;})()`);
  if (!cbs) throw new Error('no open docs to batch');
  await click('#fcBatchAddDocs'); await waitFor(`MohFileCenter.state.batchFiles.length >= 1 && document.querySelector('#fcBatchRun')`, 10000);
  await setFileInput('#fcBatchFileInput', [pdf]); await sleep(900);
  await waitFor(`MohFileCenter.state.batchFiles.length >= 2`, 15000);
  await click('#fcBatchRun');
  await waitFor(`MohFileCenter.state.batchResult && MohFileCenter.state.batchResult.total_pages > 0 && !state.busy`, 30000);
  batchCombined = await ev(`MohFileCenter.state.batchResult.combined`);
  await waitFile(batchCombined);
  const res = JSON.parse(await ev(`JSON.stringify(MohFileCenter.state.batchResult)`));
  if (!res.items.every(i => i.ok)) throw new Error('batch item failed: ' + JSON.stringify(res.items));
  await shot('v56-native-batch-print');
  return { items: res.items.length, totalPages: res.total_pages, combined: batchCombined };
});

let invoiceCsv = '';
await step('invoice_scan_and_export_csv', async () => {
  await click('.fc-nav-btn[data-fc-nav="invoice"]'); await waitFor(`document.querySelector('#fcInvFileInput')`, 12000);
  await setFileInput('#fcInvFileInput', [invoice]); await sleep(600);
  await waitFor(`MohFileCenter.state.invoiceRows && MohFileCenter.state.invoiceRows.length === 1`, 25000);
  const row = JSON.parse(await ev(`JSON.stringify(MohFileCenter.state.invoiceRows[0])`));
  if (row.number !== '12345678901234567890') throw new Error('invoice number mismatch: ' + JSON.stringify(row));
  if (Math.abs(Number(row.amount) - 1234.56) > 0.005) throw new Error('invoice amount mismatch: ' + JSON.stringify(row));
  await click('#fcInvExport'); await waitFor(`MohFileCenter.state.message && MohFileCenter.state.message.includes('已导出')`, 15000);
  invoiceCsv = (await ev(`MohFileCenter.state.message`)).replace('已导出：', '').trim();
  await waitFile(invoiceCsv);
  const csv = fs.readFileSync(invoiceCsv, 'utf8');
  if (!csv.includes('12345678901234567890') || !csv.includes('1234.56')) throw new Error('CSV content mismatch');
  await shot('v56-native-invoice');
  return { amount: row.amount, number: row.number, csv: invoiceCsv };
});

await step('print_templates_generate_and_open', async () => {
  await click('.fc-nav-btn[data-fc-nav="templates"]'); await waitFor(`document.querySelectorAll('[data-fc-tpl]').length >= 6`, 12000);
  const count = await ev(`document.querySelectorAll('[data-fc-tpl]').length`);
  await shot('v56-native-print-templates');
  await click('[data-fc-tpl="cornell"]');
  await waitFor(`state.doc && state.doc.title.includes('打印模板') && state.tab === 'read' && !state.busy`, 30000);
  const info = JSON.parse(await ev(`JSON.stringify({title:state.doc.title,pages:state.doc.page_count})`));
  if (info.pages !== 1) throw new Error('template doc pages != 1');
  return { templates: count, opened: info };
});

await step('fulltext_index_build_search_jump', async () => {
  await ev(`switchTab('file'); true`); await waitFor(`document.querySelector('.fc-wrap')`, 10000);
  await click('.fc-nav-btn[data-fc-nav="index"]'); await waitFor(`document.querySelector('#fcIdxBuildAll')`, 12000);
  await click('#fcIdxBuildAll');
  await waitFor(`MohFileCenter.state.indexStatus && MohFileCenter.state.indexStatus.doc_count >= 1 && !state.busy`, 30000);
  const st = JSON.parse(await ev(`JSON.stringify(MohFileCenter.state.indexStatus)`));
  await setVal('#fcIdxQuery', '合成测试样张', 'input'); await click('#fcIdxSearch');
  await waitFor(`MohFileCenter.state.indexHits && MohFileCenter.state.indexHits.length > 0`, 20000);
  const hits = JSON.parse(await ev(`JSON.stringify(MohFileCenter.state.indexHits)`));
  if (!hits.some(h => h.title.includes('sample.pdf') || h.title.includes('打印模板'))) throw new Error('unexpected hits: ' + JSON.stringify(hits.slice(0, 3)));
  await shot('v56-native-fulltext-index');
  await click('[data-fc-idx-open]');
  await waitFor(`state.tab === 'read' && state.doc && !state.busy`, 20000);
  const after = JSON.parse(await ev(`JSON.stringify({tab:state.tab,title:state.doc.title,page:state.page+1})`));
  return { indexedDocs: st.doc_count, indexedPages: st.page_count, hits: hits.length, jumped: after };
});

await step('action_wizard_prepare_and_web', async () => {
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,500)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && !state.busy`, 20000);
  await ev(`switchTab('file'); MohFileCenter.goto('actions'); true`);
  await waitFor(`document.querySelector('[data-fc-action="prepare"]') && document.querySelectorAll('[data-fc-action]').length >= 6`, 15000);
  await click('[data-fc-action="prepare"]');
  await waitFor(`MohFileCenter.state.lastOutput && MohFileCenter.state.lastOutput.includes('分发版') && !state.busy`, 25000);
  const out1 = await ev(`MohFileCenter.state.lastOutput`); await waitFile(out1);
  await click('[data-fc-action="accessible"]');
  await waitFor(`MohFileCenter.state.lastOutput && MohFileCenter.state.lastOutput.includes('可访问整理版') && !state.busy`, 25000);
  const out2 = await ev(`MohFileCenter.state.lastOutput`); await waitFile(out2);
  await shot('v56-native-action-wizard');
  return { outputs: 2, prepare: path.basename(out1), accessible: path.basename(out2) };
});

await step('theme_switch_and_preferences_save', async () => {
  await click('.fc-nav-btn[data-fc-nav="theme"]'); await waitFor(`document.querySelector('[data-fc-theme="dark"]')`, 12000);
  await click('[data-fc-theme="dark"]'); await waitFor(`document.body.dataset.theme === 'dark'`, 10000);
  await sleep(300); await shot('v56-native-theme-dark');
  const darkSaved = (await apiJson('/api/settings')).settings.theme;
  if (darkSaved !== 'dark') throw new Error('theme not saved');
  await click('[data-fc-theme="sepia"]'); await waitFor(`document.body.dataset.theme === 'sepia'`, 8000);
  await click('[data-fc-theme="light"]'); await waitFor(`document.body.dataset.theme === 'light'`, 8000);
  await click('.fc-nav-btn[data-fc-nav="prefs"]'); await waitFor(`document.querySelectorAll('[data-fc-prefcat]').length >= 6`, 12000);
  await click('[data-fc-prefcat="printing"]'); await waitFor(`document.querySelector('#prefCopies')`, 8000);
  await setVal('#prefCopies', '3', 'input'); await click('#fcPrefsSave');
  await waitFor(`MohFileCenter.state.settings && MohFileCenter.state.settings.print.copies === 3`, 10000);
  await shot('v56-native-preferences');
  return { themeCycle: ['dark', 'sepia', 'light'], prefCopies: 3 };
});

await step('sidebar_panels_bookmarks_notes_attachments_toolbox', async () => {
  await ev(`switchTab('read'); true`);
  await waitFor(`state.tab === 'read' && state.doc && document.querySelector('.sp-tabs')`, 15000);
  const tabs = await ev(`document.querySelectorAll('.sp-tab').length`);
  if (tabs < 5) throw new Error('side tabs missing');
  // 书签
  await click('[data-sp-tab="bookmarks"]'); await waitFor(`document.querySelector('#spBody') && !document.querySelector('#spBody .fc-loading')`, 8000);
  await setVal('#spBmTitle', '第 3 页重点', 'input'); await click('#spBmAdd');
  await waitFor(`state.doc.toc && state.doc.toc.some(t=>t.title==='第 3 页重点')`, 15000);
  await shot('v56-native-side-bookmarks');
  // 注释
  await click('[data-sp-tab="notes"]'); await waitFor(`document.querySelector('#spNoteText') && document.querySelector('#spNoteAdd')`, 8000);
  await setVal('#spNoteText', '请核对这一页的表格数据', 'input'); await click('#spNoteAdd');
  await waitFor(`document.querySelector('#spBody').innerText.includes('请核对这一页的表格数据')`, 15000);
  const delBtn = await ev(`(()=>{const b=document.querySelector('[data-sp-note-del]'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (delBtn !== 'ok') throw new Error('note delete button missing');
  await waitFor(`!document.querySelector('#spBody').innerText.includes('请核对这一页的表格数据')`, 12000);
  // 附件
  await click('[data-sp-tab="attach"]'); await waitFor(`document.querySelector('#spAttFile')`, 8000);
  await setFileInput('#spAttFile', [attach]); await sleep(500);
  await waitFor(`document.querySelector('#spBody').innerText.includes('附件说明.txt')`, 20000);
  await shot('v56-native-side-attachments');
  const attKey = await ev(`(()=>{const b=document.querySelector('[data-sp-att-extract]'); if(!b) return ''; return b.dataset.spAttExtract || '';})()`);
  if (!attKey) throw new Error('attachment extract button missing');
  // 通过接口验证提取（避免在自动化中弹出资源管理器窗口）
  const exRes = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/docs/'+state.doc.id+'/attachments/extract',{method:'POST',body:{name:${JSON.stringify(attKey)}}})))()`));
  await waitFile(exRes.output);
  const delAtt = await ev(`(()=>{const b=document.querySelector('[data-sp-att-del]'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (delAtt !== 'ok') throw new Error('attachment delete button missing');
  await waitFor(`!document.querySelector('#spBody').innerText.includes('附件说明.txt')`, 12000);
  // 工具箱
  await click('[data-sp-tab="toolbox"]'); await waitFor(`document.querySelectorAll('[data-sp-tool]').length >= 8`, 8000);
  const tools = await ev(`document.querySelectorAll('[data-sp-tool]').length`);
  await shot('v56-native-side-toolbox');
  await click('[data-sp-tab="pages"]'); await waitFor(`document.querySelector('#thumbScroll')`, 8000);
  return { tabs, tools, bookmarkAdded: true, noteAddDelete: true, attachAddExtractDelete: true };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
