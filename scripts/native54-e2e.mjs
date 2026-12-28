// 墨衡 5.4 · 真实原生窗口回归：多文件标签栏/独立视图/关闭、保存另存为（历史版本+多格式）、
// 缩小全页缩略图总览与拖拽排序、合并台显式移除与真实鼠标右键移除。
// Usage: node native54-e2e.mjs --port 9344 --pdf <sample.pdf> --docx <sample.docx> --png <sample.png> --xlsx <sample.xlsx> --outDir <dir> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9344'), pdf = opt('pdf'), docx = opt('docx'), png = opt('png'), xlsx = opt('xlsx'), outDir = opt('outDir');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native54-e2e-report.json'));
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
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(140); } throw new Error('Timeout waiting for: ' + expression); }
async function click(selector) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.click(); return 'ok';})()`); }
async function setVal(selector, value, eventName = 'input') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)},{bubbles:true})); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function clickDocTab(text) { return ev(`(()=>{const t=[...document.querySelectorAll('.doc-tab-main')].find(x=>x.textContent.includes(${JSON.stringify(text)})); if(!t) return 'MISSING'; t.click(); return 'ok';})()`); }
async function waitFile(file, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { if (fs.existsSync(file) && fs.statSync(file).size > 16) return true; await sleep(200); } throw new Error('File not produced: ' + file); }
async function rightClickSelector(selector) { const r = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width*0.55,y:r.top+r.height*0.5};})()`); if (!r) throw new Error('No element for right click: ' + selector); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', buttons: 2, clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', buttons: 0, clickCount: 1 }); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('open_four_files_in_independent_tabs', async () => {
  await waitFor(`window.MohShell && window.MohWorkspace54 && state.health && !state.busy`, 25000);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf, docx, png, xlsx])}); await new Promise(r=>setTimeout(r,700)); return true;})()`);
  await waitFor(`state.docs.length >= 4 && document.querySelectorAll('.doc-tab').length >= 4 && document.querySelectorAll('.doc-tab-home').length === 1`, 45000);
  return JSON.parse(await ev(`JSON.stringify({version:state.versionTag,docs:state.docs.length,tabs:[...document.querySelectorAll('.doc-tab .doc-tab-title')].map(x=>x.textContent),hasFileBar:!!document.querySelector('#docTabs'),saveLabel:document.querySelector('.topbar [data-action="open-save-center"]').innerText.trim()})`));
});

await step('each_file_tab_restores_its_own_mode_and_page', async () => {
  await clickDocTab('sample.pdf'); await waitFor(`state.doc && state.doc.title === 'sample.pdf' && state.tab === 'read'`);
  await ev(`switchTab('pages'); goToPage(1); true`); await waitFor(`state.tab === 'pages' && state.page === 1 && document.querySelector('#editSurface')`);
  await clickDocTab('sample.xlsx'); await waitFor(`state.doc && state.doc.title.includes('sample.xlsx') && state.tab === 'read' && state.page === 0`);
  const xlsxView = JSON.parse(await ev(`JSON.stringify({title:state.doc.title,tab:state.tab,page:state.page+1})`));
  await clickDocTab('sample.pdf'); await waitFor(`state.doc && state.doc.title === 'sample.pdf' && state.tab === 'pages' && state.page === 1 && document.querySelector('#editSurface')`);
  const pdfView = JSON.parse(await ev(`JSON.stringify({title:state.doc.title,tab:state.tab,page:state.page+1,view:MohWorkspace54.views.get(state.doc.id)})`));
  return { xlsxView, pdfView };
});

await step('close_inactive_tab_updates_tabbar_and_backend', async () => {
  const before = JSON.parse(await ev(`JSON.stringify({docs:state.docs.length,tabs:document.querySelectorAll('.doc-tab').length})`));
  const res = await ev(`(()=>{const t=[...document.querySelectorAll('.doc-tab')].find(x=>x.textContent.includes('sample.xlsx')); if(!t) return 'MISSING'; t.querySelector('.doc-tab-close').click(); return 'ok';})()`);
  if (res !== 'ok') throw new Error('xlsx tab not found');
  await waitFor(`state.docs.length === ${before.docs - 1} && document.querySelectorAll('.doc-tab').length === ${before.tabs - 1}`, 12000);
  await sleep(350);
  const serverDocs = await ev(`api('/api/docs').then(r=>r.docs.length)`);
  const after = JSON.parse(await ev(`JSON.stringify({docs:state.docs.length,tabs:document.querySelectorAll('.doc-tab').length,active:state.doc?state.doc.title:'',serverDocs:${serverDocs}})`.replace('${serverDocs}', serverDocs)));
  if (Number(after.serverDocs) !== before.docs - 1 || !after.active.includes('sample.pdf')) throw new Error('Close inactive tab mismatch: ' + JSON.stringify(after));
  return { before, after };
});

let firstOrderText = '';
await step('zoom_out_shows_all_page_thumbnails_and_drag_reorders', async () => {
  // active is sample.pdf in pages view; zoom out 3 steps from fit
  for (let i = 0; i < 3; i++) { await click('.statusbar [data-action="zoom-out"]'); await sleep(360); }
  await waitFor(`document.querySelector('.pages-overview') && document.querySelectorAll('.overview-thumb').length === 4`, 10000);
  const before = JSON.parse(await ev(`JSON.stringify({zoom:Math.round(state.zoom*100),overview:true,thumbCount:document.querySelectorAll('.overview-thumb').length,title:document.querySelector('.overview-head h2').innerText,fit:state.fit})`));
  await shot('v54-native-overview');
  const dragRes = await ev(`(()=>{const th=document.querySelectorAll('.overview-thumb'); const dt=new DataTransfer(); const tgt=th[2], r=tgt.getBoundingClientRect(); th[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt})); tgt.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.left+r.width/2,clientY:r.bottom-5})); tgt.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.left+r.width/2,clientY:r.bottom-5})); th[0].dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt})); return true;})()`);
  await waitFor(`state.doc && state.doc.dirty && state.doc.last_action === '调整页面顺序' && !state.busy`, 15000);
  const texts = JSON.parse(await ev(`api('/api/docs/'+state.doc.id+'/text?pages=1,2,3,4').then(r=>JSON.stringify(r.pages.map(p=>p.text.trim().slice(0,26))))`));
  firstOrderText = texts[0];
  if (!firstOrderText.includes('2/4')) throw new Error('Reorder not persisted: ' + JSON.stringify(texts));
  const after = JSON.parse(await ev(`JSON.stringify({overviewStill:!!document.querySelector('.pages-overview'),thumbCount:document.querySelectorAll('.overview-thumb').length,dirty:state.doc.dirty,last:state.doc.last_action,toast:document.querySelector('#toastRoot').innerText.trim().slice(-100),texts:${JSON.stringify(texts)}})`.replace('${JSON.stringify(texts)}', JSON.stringify(texts))));
  await shot('v54-native-overview-reordered');
  return { before, after };
});

await step('save_center_saves_new_version_and_exports_versions_and_formats', async () => {
  // Save current (reordered) working copy as v2 through the save center.
  await click('.topbar [data-action="open-save-center"]'); await waitFor(`document.querySelector('.save-center-modal')`);
  const initial = JSON.parse(await ev(`JSON.stringify({versions:[...document.querySelectorAll('#saveCenterVersion option')].map(o=>o.value),formats:[...document.querySelectorAll('#saveCenterFormat option')].map(o=>o.value),current:state.doc.current_version})`));
  await setVal('#saveCenterLabel', '重排后保存'); await click('#saveCenterSave');
  await waitFor(`!document.querySelector('.save-center-modal') && state.doc && state.doc.current_version === 2 && state.doc.dirty === false`, 20000);
  await sleep(300);
  // Export v1 as TXT
  const outV1 = path.join(outDir, 'native54-v1.txt'), outLatest = path.join(outDir, 'native54-latest.txt'), outDocx = path.join(outDir, 'native54-v1.docx'), outV2Pdf = path.join(outDir, 'native54-v2.pdf');
  for (const f of [outV1, outLatest, outDocx, outV2Pdf]) { try { fs.unlinkSync(f); } catch {} }
  const exports = [];
  async function openCenter() { await click('.topbar [data-action="open-save-center"]'); await waitFor(`document.querySelector('.save-center-modal') && document.querySelector('#saveCenterVersion') && document.querySelector('#saveCenterFormat')`); }
  async function exportFile(version, format, target) {
    await openCenter();
    await setVal('#saveCenterVersion', String(version), 'change'); await setVal('#saveCenterFormat', format, 'change'); await setVal('#saveCenterTarget', target);
    await click('#saveCenterExport'); await waitFor(`!document.querySelector('.save-center-modal') && state.busy === 0`, 30000); await waitFile(target);
    const toast = await ev(`document.querySelector('#toastRoot').innerText.trim().slice(-190)`);
    exports.push({ version, format, target: path.basename(target), size: fs.statSync(target).size, toast });
  }
  await exportFile(1, 'txt', outV1);
  await exportFile('latest', 'txt', outLatest);
  await exportFile(1, 'docx', outDocx);
  await exportFile(2, 'pdf', outV2Pdf);
  const v1Text = fs.readFileSync(outV1, 'utf8'), latestText = fs.readFileSync(outLatest, 'utf8');
  const v1FirstLine = v1Text.split(/\r?\n/)[0], latestFirstLine = latestText.split(/\r?\n/)[0];
  if (!v1FirstLine.includes('1/4') || !latestFirstLine.includes('2/4')) throw new Error('Version export content mismatch: v1=' + v1FirstLine + ' latest=' + latestFirstLine);
  if (!fs.readFileSync(outDocx).subarray(0, 2).equals(Buffer.from('PK')) || !fs.readFileSync(outV2Pdf).subarray(0, 4).equals(Buffer.from('%PDF'))) throw new Error('Exported DOCX/PDF signature invalid');
  const stateAfter = JSON.parse(await ev(`JSON.stringify({current:state.doc.current_version,versions:state.doc.versions.length,dirty:state.doc.dirty})`));
  if (stateAfter.current !== 2 || stateAfter.versions !== 2 || stateAfter.dirty) throw new Error('Export changed document state: ' + JSON.stringify(stateAfter));
  return { initial, stateAfter, exports, v1TextFirst: v1Text.split(/\r?\n/)[0], latestTextFirst: latestText.split(/\r?\n/)[0] };
});

let closedDocId = '';
await step('dirty_active_tab_close_offers_save_discard_cancel', async () => {
  // Make the active working copy dirty via real API mutation + UI acceptance.
  const dirty = JSON.parse(await ev(`api('/api/docs/'+state.doc.id+'/text/add',{method:'POST',body:{page:0,x:0.1,y:0.12,text:'TAB-CLOSE-CHECK',size:14,color:'#B23A2B'}}).then(r=>{acceptInfo(r.document); return JSON.stringify({dirty:state.doc.dirty,id:state.doc.id});})`));
  if (!dirty.dirty) throw new Error('Could not make doc dirty');
  closedDocId = dirty.id;
  const closeRes = await ev(`(()=>{const t=[...document.querySelectorAll('.doc-tab')].find(x=>x.textContent.includes('sample.pdf')); if(!t) return 'MISSING'; t.querySelector('.doc-tab-close').click(); return 'ok';})()`);
  await waitFor(`document.querySelector('[data-tab-close-answer="save"]') && document.querySelector('[data-tab-close-answer="discard"]') && document.querySelector('[data-tab-close-answer="cancel"]')`, 6000);
  const options = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('[data-tab-close-answer]')].map(x=>x.textContent.trim()))`));
  await click('[data-tab-close-answer="cancel"]'); await waitFor(`!document.querySelector('[data-tab-close-answer]')`);
  const stillThere = await ev(`state.docs.some(d=>d.id===${JSON.stringify(dirty.id)})`);
  if (!stillThere) throw new Error('Cancel closed the tab');
  // Click close again and choose save-and-close.
  await ev(`(()=>{const t=[...document.querySelectorAll('.doc-tab')].find(x=>x.textContent.includes('sample.pdf')); t.querySelector('.doc-tab-close').click(); return true;})()`);
  await waitFor(`document.querySelector('[data-tab-close-answer="save"]')`);
  await click('[data-tab-close-answer="save"]');
  await waitFor(`!state.docs.some(d=>d.id===${JSON.stringify(dirty.id)}) && !document.querySelector('.doc-tab')?.textContent.includes('sample.pdf')`, 20000);
  await sleep(350);
  const closedInfo = JSON.parse(await ev(`api('/api/docs/'+${JSON.stringify(dirty.id)}).then(r=>JSON.stringify({version:r.current_version,dirty:r.dirty,archived:!!r.archived})).catch(e=>JSON.stringify({error:e.message}))`));
  const stateNow = JSON.parse(await ev(`JSON.stringify({docs:state.docs.length,tabs:document.querySelectorAll('.doc-tab').length,active:state.doc?state.doc.title:'',toast:document.querySelector('#toastRoot').innerText.trim().slice(-140)})`));
  if (!stateNow.active || stateNow.active.includes('sample.pdf') || closedInfo.version < 3 || closedInfo.dirty) throw new Error('Save-and-close failed: ' + JSON.stringify({closedInfo, stateNow}));
  return { options, afterCancelStillPresent: true, closedInfo, stateNow };
});

await step('merge_card_visible_remove_and_real_mouse_right_click_remove', async () => {
  await ev(`switchTab('merge'); true`); await waitFor(`document.querySelector('#view-merge .merge-grid') && document.querySelectorAll('.merge-doc').length >= 2`, 10000);
  const before = JSON.parse(await ev(`JSON.stringify({cards:document.querySelectorAll('.merge-doc').length,docs:state.docs.length,visibleRemoveLabels:[...document.querySelectorAll('.merge-doc-del')].map(x=>x.textContent.trim())})`));
  if (!before.visibleRemoveLabels.every(x => x.includes('移除'))) throw new Error('Visible remove label missing: ' + JSON.stringify(before.visibleRemoveLabels));
  // Real physical-like right click via CDP Input (not a synthetic DOM event).
  await rightClickSelector('.merge-doc');
  await waitFor(`document.querySelector('.merge-ctx-menu')`, 5000);
  const menu = JSON.parse(await ev(`JSON.stringify({title:document.querySelector('.merge-ctx-title').textContent,options:[...document.querySelectorAll('.merge-ctx-item span')].map(x=>x.textContent)})`));
  await shot('v54-native-merge-remove-menu');
  await click('.merge-ctx-item[data-merge-ctx="remove-doc"]');
  await waitFor(`document.querySelectorAll('.merge-doc').length === ${before.cards - 1} && !document.querySelector('.merge-ctx-menu')`, 6000);
  const afterCtx = JSON.parse(await ev(`JSON.stringify({cards:document.querySelectorAll('.merge-doc').length,docs:state.docs.length,removed:state.merge.removedIds.size})`));
  // Click the next card's visible 移除 button.
  await click('.merge-doc-del');
  await waitFor(`document.querySelectorAll('.merge-doc').length === ${Math.max(0, before.cards - 2)}`, 6000);
  const afterBtn = JSON.parse(await ev(`JSON.stringify({cards:document.querySelectorAll('.merge-doc').length,docs:state.docs.length,removed:state.merge.removedIds.size,restoreButton:document.querySelector('[data-action="merge-restore-sources"]')?document.querySelector('[data-action="merge-restore-sources"]').textContent.trim():''})`));
  if (afterBtn.docs !== before.docs) throw new Error('Removal from assembly changed local docs: ' + JSON.stringify({before, afterBtn}));
  await shot('v54-native-merge-removed');
  return { before, menu, afterCtx, afterBtn };
});

const failed = steps.filter(s => !s.ok);
const report = { time: new Date().toISOString(), version: '5.4.0', passed: steps.length - failed.length, total: steps.length, failed: failed.length, steps };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', reportPath, 'PASSED', report.passed + '/' + report.total);
ws.close(); process.exit(failed.length ? 4 : 0);
