// 墨衡 5.2 · 合并组装台回归（真实 WebView2 原生窗口）
// 覆盖：1485 窄视口三栏布局、来源文件多选/批量移除、单文件右键移除、来源页右键清空、
//      最终页序右键移除、顶部/右侧清空页序、清空来源后恢复、管理后仍可正常合并。
// Usage: node native52-e2e.mjs --port 9338 --pdf <sample.pdf> --docx <sample.docx> --png <sample.png> --shots <dir> --report <json>
import fs from 'node:fs';
import path from 'node:path';
const a = process.argv.slice(2);
const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9338'), pdfPath = opt('pdf'), docxPath = opt('docx'), pngPath = opt('png');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native52-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true }); fs.mkdirSync(path.dirname(reportPath), { recursive: true });
if (!pdfPath || !docxPath || !pngPath) throw new Error('--pdf --docx --png are required');
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
if (!target) throw new Error('No native WebView2 page target');
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0; const pending = new Map();
ws.addEventListener('message', ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails))); return r.result?.value; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(140); } throw new Error('Timeout waiting for: ' + expression); }
async function click(selector) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.click(); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function ctx(selector, dx = 32, dy = 30) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; const r=el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+${dx},clientY:r.top+${dy}})); return 'ok';})()`); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('native_v52_ready_and_open_three_sources', async () => {
  await waitFor(`window.MohShell && state.health && !state.busy && typeof window.mergeClearSequence === 'function'`, 25000);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdfPath, docxPath, pngPath])}); switchTab('merge'); return true;})()`);
  await waitFor(`state.docs.length >= 3 && state.tab === 'merge' && document.querySelectorAll('.merge-doc').length >= 3 && !state.busy`, 30000);
  return JSON.parse(await ev(`JSON.stringify({version:state.versionTag,docs:state.docs.length,sourceCards:document.querySelectorAll('.merge-doc').length,checked:document.querySelectorAll('.merge-doc-check').length,hasSelect:!!document.querySelector('#mergeDocSelect')})`));
});

await step('narrow_1485_layout_keeps_all_three_columns_visible', async () => {
  await send('Emulation.setDeviceMetricsOverride', { width: 1485, height: 880, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const r = JSON.parse(await ev(`(()=>{const g=document.querySelector('.merge-grid').getBoundingClientRect(), l=document.querySelector('.merge-library').getBoundingClientRect(), s=document.querySelector('.merge-sequence').getBoundingClientRect(), b=document.querySelector('.merge-sequence [data-action="merge-clear-seq"]').getBoundingClientRect(); return JSON.stringify({vw:innerWidth,gridRight:Math.round(g.right),libW:Math.round(l.width),seqLeft:Math.round(s.left),seqRight:Math.round(s.right),seqW:Math.round(s.width),clearVisible:b.right<=innerWidth+1,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight});})()`));
  await shot('v52-native-merge-1485');
  await send('Emulation.clearDeviceMetricsOverride');
  if (!r.clearVisible || r.seqRight > r.vw + 1) throw new Error('Right column clipped at 1485: ' + JSON.stringify(r));
  return r;
});

await step('add_pages_from_two_sources_and_clear_final_sequence', async () => {
  // Select sample.pdf via its card, pick all, add to sequence.
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.pdf')); c.click(); return true;})()`);
  await sleep(300);
  await click('.pick-toolbar [data-action="merge-pick-all"]'); await sleep(250);
  await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 4`);
  // Select sample.docx via its card, pick 1 page, add.
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.docx')); c.click(); return true;})()`);
  await sleep(300); await click('#pickGrid .lib-thumb'); await sleep(250); await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 5`);
  const filled = JSON.parse(await ev(`JSON.stringify({items:state.merge.items.length,seq:document.querySelectorAll('.seq-item').length,topClearDisabled:document.querySelector('.ribbon [data-action="merge-clear-seq"]').disabled,rightClearDisabled:document.querySelector('.merge-sequence [data-action="merge-clear-seq"]').disabled,sources:document.querySelectorAll('.merge-doc').length})`));
  if (filled.topClearDisabled || filled.rightClearDisabled) throw new Error('Clear buttons disabled with pages present: ' + JSON.stringify(filled));
  // Top ribbon clear.
  await click('.ribbon [data-action="merge-clear-seq"]');
  await waitFor(`state.merge.items.length === 0 && document.querySelectorAll('.seq-item').length === 0`);
  const cleared = JSON.parse(await ev(`JSON.stringify({items:state.merge.items.length,seq:document.querySelectorAll('.seq-item').length,sources:document.querySelectorAll('.merge-doc').length,docs:state.docs.length,topClearDisabled:document.querySelector('.ribbon [data-action="merge-clear-seq"]').disabled,rightClearDisabled:document.querySelector('.merge-sequence [data-action="merge-clear-seq"]').disabled,toast:document.querySelector('#toastRoot').innerText.includes('已清空最终页序（5 页）')})`));
  if (cleared.sources < 3 || cleared.docs < 3 || cleared.items !== 0 || !cleared.topClearDisabled || !cleared.rightClearDisabled) throw new Error('Clear sequence state mismatch: ' + JSON.stringify(cleared));
  // Re-add sample.pdf 4 pages for later context-menu tests.
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.pdf')); c.click(); return true;})()`); await sleep(300);
  await click('.pick-toolbar [data-action="merge-pick-all"]'); await sleep(250); await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 4`);
  return { filled, cleared };
});

await step('right_click_sequence_item_removes_selected_pages', async () => {
  await ctx('.seq-item', 38, 38); await waitFor(`document.querySelector('.merge-ctx-menu')`);
  const menu = JSON.parse(await ev(`JSON.stringify({title:document.querySelector('.merge-ctx-title').textContent,options:Array.from(document.querySelectorAll('.merge-ctx-item span')).map(x=>x.textContent),selected:state.merge.selected.size})`));
  await shot('v52-native-merge-context');
  await click('.merge-ctx-item[data-merge-ctx="remove-seq"]');
  await waitFor(`state.merge.items.length === 3 && !document.querySelector('.merge-ctx-menu')`);
  return { menu, itemsAfter: await ev(`state.merge.items.length`) };
});

await step('right_click_source_removes_single_source_only', async () => {
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.docx')); const r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+90,clientY:r.top+28})); return true;})()`);
  await waitFor(`document.querySelector('.merge-ctx-menu')`);
  const options = JSON.parse(await ev(`JSON.stringify(Array.from(document.querySelectorAll('.merge-ctx-item span')).map(x=>x.textContent))`));
  await click('.merge-ctx-item[data-merge-ctx="remove-doc"]');
  await waitFor(`document.querySelectorAll('.merge-doc').length === 2 && !document.querySelector('.merge-ctx-menu')`);
  const r = JSON.parse(await ev(`JSON.stringify({sources:document.querySelectorAll('.merge-doc').length,docsStill:state.docs.length,removed:state.merge.removedIds.size,items:state.merge.items.length})`));
  if (r.docsStill < 3 || r.removed !== 1) throw new Error('Source removal touched wrong state: ' + JSON.stringify(r));
  return { options, ...r };
});

await step('select_multiple_sources_and_batch_delete_then_restore', async () => {
  await ev(`(()=>{document.querySelectorAll('.merge-doc-check')[0].click(); return true;})()`); await sleep(260);
  await ev(`(()=>{document.querySelectorAll('.merge-doc-check')[1].click(); return true;})()`); await sleep(320);
  const checked = JSON.parse(await ev(`JSON.stringify({sources:document.querySelectorAll('.merge-doc').length,checked:state.merge.checkedDocs.size,removeBtnDisabled:document.querySelector('[data-action="merge-remove-checked"]').disabled})`));
  if (checked.checked !== 2 || checked.removeBtnDisabled) throw new Error('Checkbox selection failed: ' + JSON.stringify(checked));
  await click('[data-action="merge-remove-checked"]');
  await waitFor(`document.querySelectorAll('.merge-doc').length === 0 && state.merge.items.length === 0 && document.querySelector('[data-action="merge-restore-sources"]')`);
  const empty = JSON.parse(await ev(`JSON.stringify({sources:document.querySelectorAll('.merge-doc').length,items:state.merge.items.length,docsStill:state.docs.length,removed:state.merge.removedIds.size,emptyShown:!!document.querySelector('.merge-source-empty'),restoreButton:document.querySelector('[data-action="merge-restore-sources"]').textContent.trim()})`));
  if (empty.docsStill < 3 || empty.removed !== 3) throw new Error('Batch delete state mismatch: ' + JSON.stringify(empty));
  await shot('v52-native-merge-cleared');
  await click('[data-action="merge-restore-sources"]'); await waitFor(`document.querySelectorAll('.merge-doc').length >= 3 && state.merge.removedIds.size === 0`);
  return { checked, empty, afterRestore: await ev(`document.querySelectorAll('.merge-doc').length`) };
});

await step('clear_all_sources_and_restore_workflow', async () => {
  // Add two pages then clear all sources: both sources and final sequence must clear.
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.pdf')); c.click(); return true;})()`); await sleep(280);
  await click('#pickGrid .lib-thumb'); await sleep(240); await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 1`);
  await click('[data-action="merge-clear-sources"]');
  await waitFor(`document.querySelectorAll('.merge-doc').length === 0 && state.merge.items.length === 0 && state.merge.removedIds.size >= 3`);
  const r = JSON.parse(await ev(`JSON.stringify({sources:document.querySelectorAll('.merge-doc').length,items:state.merge.items.length,docsStill:state.docs.length,removed:state.merge.removedIds.size,toast:document.querySelector('#toastRoot').innerText.includes('已清空 3 个来源文档')})`));
  if (r.docsStill < 3 || r.items !== 0 || !r.toast) throw new Error('Clear sources failed: ' + JSON.stringify(r));
  await click('[data-action="merge-restore-sources"]'); await waitFor(`document.querySelectorAll('.merge-doc').length >= 3 && state.merge.removedIds.size === 0`);
  return r;
});

await step('right_click_page_can_clear_picked_pages', async () => {
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.pdf')); c.click(); return true;})()`); await sleep(300);
  await click('.pick-toolbar [data-action="merge-pick-all"]'); await waitFor(`state.merge.picked.size === 4`);
  await ctx('.lib-thumb', 28, 28); await waitFor(`document.querySelector('.merge-ctx-menu')`);
  const options = JSON.parse(await ev(`JSON.stringify(Array.from(document.querySelectorAll('.merge-ctx-item span')).map(x=>x.textContent))`));
  await click('.merge-ctx-item[data-merge-ctx="pick-none"]');
  await waitFor(`state.merge.picked.size === 0 && !document.querySelector('.merge-ctx-menu')`);
  return { options, pickedAfter: 0 };
});

await step('merge_generation_still_works_after_management_operations', async () => {
  // sample.pdf is active, pick page 1 and add; then switch to sample.png via select/card and add its page.
  await click('#pickGrid .lib-thumb'); await sleep(250); await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 1`);
  await ev(`(()=>{const c=[...document.querySelectorAll('.merge-doc')].find(x=>x.textContent.includes('sample.png')); c.click(); return true;})()`); await sleep(300);
  await click('#pickGrid .lib-thumb'); await sleep(250); await click('.pick-footer [data-action="merge-add-picked"]'); await waitFor(`state.merge.items.length === 2`);
  await ev(`(()=>{const i=document.querySelector('#mergeTitle'); i.value='组装台回归合并'; i.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`);
  await click('.seq-footer [data-action="merge-generate"]');
  await waitFor(`!state.busy && state.tab === 'read' && state.doc && state.doc.title === '组装台回归合并'`, 30000);
  const r = JSON.parse(await ev(`JSON.stringify({title:state.doc.title,pages:state.doc.page_count,version:state.doc.current_version,totalDocs:state.docs.length,sourceDocsStill:state.docs.filter(d=>['sample.pdf','sample.docx','sample.png（已转PDF）'].includes(d.title)).length})`));
  if (r.pages !== 2) throw new Error('Merged page count mismatch: ' + JSON.stringify(r));
  return r;
});

const failed = steps.filter(s => !s.ok);
const report = { time: new Date().toISOString(), version: '5.2.0', passed: steps.length - failed.length, total: steps.length, failed: failed.length, steps };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', reportPath, 'PASSED', report.passed + '/' + report.total);
ws.close(); process.exit(failed.length ? 4 : 0);
