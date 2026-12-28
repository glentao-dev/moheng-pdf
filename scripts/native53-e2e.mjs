// 墨衡 5.3 · 原生窗口回归：表格保真复制、框选表格/图片复制、直接改字与撤销、AZW3 HUFF/CDIC、EPUB DRM 提示
// Usage: node native53-e2e.mjs --port 9340 --pdf <sample.pdf> --azw3 <real.azw3> --drm <protected.epub> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9340'), pdfPath = opt('pdf'), azw3Path = opt('azw3'), drmPath = opt('drm');
const shots = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native53-e2e-report.json'));
fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(path.dirname(reportPath), { recursive: true });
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
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shots, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function dropFile(filePath, x = 760, y = 480) { const data = { items: [{ mimeType: 'application/octet-stream', data: '', title: filePath, baseURL: '' }], files: [filePath], dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) { const r = await send('Input.dispatchDragEvent', { type, x, y, data }); if (r.error) throw new Error('drag error: ' + JSON.stringify(r.error)); await sleep(type === 'drop' ? 60 : 120); } }
async function dragRegion(x0f, y0f, x1f, y1f) { return ev(`(()=>{document.querySelector('#toastRoot').innerHTML='';const b=document.querySelector('.ribbon [data-action="copy-region-start"]'); if(!state.regionMode) b.click(); const s=document.querySelector('#pageSurface'); const r=s.getBoundingClientRect(); const x0=r.left+r.width*${x0f}, y0=r.top+r.height*${y0f}, x1=r.left+r.width*${x1f}, y1=r.top+r.height*${y1f}; s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x0,clientY:y0,pointerId:1})); window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:x1,clientY:y1,pointerId:1})); window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,clientX:x1,clientY:y1,pointerId:1})); return true;})()`); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }

await step('open_pdf_and_rich_copy_table_page', async () => {
  await waitFor(`window.MohShell && window.MohRich && state.health && !state.busy`, 25000);
  await ev(`(async()=>{await MohShell.openPaths([${JSON.stringify(pdfPath)}]); if(state.tab!=='read') switchTab('read'); return true;})()`);
  await waitFor(`state.doc && state.doc.title==='sample.pdf' && state.tab==='read' && state.layout && state.layout.spans.length`, 25000);
  await ev(`goToPage(1); document.querySelector('#toastRoot').innerHTML=''; true`); await sleep(650);
  await click('.ribbon [data-action="copy-page"]');
  await waitFor(`document.querySelector('#toastRoot').innerText.includes('HTML 表格 + TSV')`, 8000);
  await sleep(250);
  return JSON.parse(await ev(`JSON.stringify({version:state.versionTag,toast:document.querySelector('#toastRoot').innerText.trim().slice(-220),pending:MohRich._state.pending.size})`));
});

await step('framed_image_region_copy_to_clipboard', async () => {
  await ev(`goToPage(0); true`); await sleep(650);
  await dragRegion(0.34, 0.73, 0.66, 0.92);
  await waitFor(`document.querySelector('#toastRoot').innerText.includes('PNG 高清图')`, 8000);
  await sleep(250);
  return JSON.parse(await ev(`JSON.stringify({toast:document.querySelector('#toastRoot').innerText.trim().slice(-190),pending:MohRich._state.pending.size,regionMode:state.regionMode})`));
});

await step('edit_existing_pdf_text_and_undo', async () => {
  await ev(`document.querySelector('#toastRoot').innerHTML=''; if(!state.editTextMode) document.querySelector('.ribbon [data-action="edit-text-start"]').click(); true`); await sleep(500);
  const clicked = await ev(`(()=>{const spans=Array.from(document.querySelectorAll('#pageSurface .text-layer span')); const s=spans.find(x=>x.textContent.includes('第 1 页正文')); if(!s) return 'no-span'; const r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2})); return 'clicked';})()`);
  if (clicked !== 'clicked') throw new Error('Span not found: ' + clicked);
  await waitFor(`document.querySelector('#editTextForm') && document.querySelector('#editTextInput')`);
  const before = JSON.parse(await ev(`JSON.stringify({orig:document.querySelector('#editTextInput').value,size:document.querySelector('#editTextSize').value,valid:document.querySelector('#editTextForm').checkValidity()})`));
  if (!before.valid) throw new Error('Edit text form invalid: ' + JSON.stringify(before));
  await ev(`(()=>{const t=document.querySelector('#editTextInput'); t.value='客户名称：星海科技有限公司'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#editTextForm button[type=submit]').click(); return true;})()`);
  await waitFor(`!document.querySelector('#editTextForm') && state.doc && state.doc.dirty && state.doc.last_action==='修改页面文字' && state.layout && state.layout.spans.some(x=>x.text.includes('客户名称：星海科技有限公司'))`, 20000);
  const edited = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,last:state.doc.last_action,pages:state.doc.pages.length,hasNew:state.layout.spans.map(x=>x.text).join(' ').includes('客户名称：星海科技有限公司'),hasOld:state.layout.spans.map(x=>x.text).join(' ').includes('第 1 页正文'),toast:document.querySelector('#toastRoot').innerText.trim().slice(-150)})`));
  await shot('v53-native-edited');
  if (edited.hasOld || !edited.hasNew || edited.pages !== 4) throw new Error('Edit verification failed: ' + JSON.stringify(edited));
  await ev(`document.querySelector('#toastRoot').innerHTML=''; document.querySelector('.ribbon [data-action="undo"]').click(); true`);
  await waitFor(`state.doc && !state.doc.dirty && state.layout && state.layout.spans.some(x=>x.text.includes('第 1 页正文')) && !state.layout.spans.some(x=>x.text.includes('客户名称：星海科技有限公司'))`, 20000);
  const undone = JSON.parse(await ev(`JSON.stringify({dirty:state.doc.dirty,last:state.doc.last_action,restored:state.layout.spans.map(x=>x.text).join(' ').includes('第 1 页正文')})`));
  await ev(`if(state.editTextMode) document.querySelector('.ribbon [data-action="edit-text-start"]').click(); true`);
  return { before, edited, undone };
});

await step('azw3_huff_cdic_drag_opens_directly', async () => {
  if (!azw3Path) throw new Error('missing --azw3');
  await dropFile(azw3Path, 760, 480);
  await waitFor(`state.tab==='ebooks' && MohExt._state.book && MohExt._state.book.chapters.length >= 10 && MohExt._state.chapter && MohExt._state.chapter.text && !state.busy`, 40000);
  return JSON.parse(await ev(`JSON.stringify({tab:state.tab,book:MohExt._state.book.title,chapters:MohExt._state.book.chapters.length,format:MohExt._state.book.format,chapterChars:MohExt._state.chapter.text.length,active:Array.from(document.querySelectorAll('.view.active')).map(v=>v.id)})`));
});

await step('protected_epub_reports_clear_drm_message', async () => {
  if (!drmPath) throw new Error('missing --drm');
  const res = JSON.parse(await ev(`api('/api/ebooks/open',{method:'POST',body:{path:${JSON.stringify(drmPath)}}}).then(r=>JSON.stringify({ok:true,title:r.book?r.book.title:''})).catch(e=>JSON.stringify({ok:false,error:e.message}))`));
  if (res.ok || !/DRM/.test(res.error || '')) throw new Error('DRM error not actionable: ' + JSON.stringify(res));
  return res;
});

await step('leave_table_region_chinese_html_on_clipboard', async () => {
  await ev(`switchTab('read'); true`); await waitFor(`state.tab==='read' && state.doc && state.layout && state.layout.spans.length`, 15000);
  await ev(`goToPage(1); true`); await sleep(700);
  await dragRegion(0.10, 0.405, 0.92, 0.55);
  await waitFor(`document.querySelector('#toastRoot').innerText.includes('框选表格')`, 9000);
  await sleep(350);
  return JSON.parse(await ev(`JSON.stringify({toast:document.querySelector('#toastRoot').innerText.trim().slice(-210),pending:MohRich._state.pending.size})`));
});

const failed = steps.filter(s => !s.ok);
const report = { time: new Date().toISOString(), version: '5.3.0', passed: steps.length - failed.length, total: steps.length, failed: failed.length, steps };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', reportPath, 'PASSED', report.passed + '/' + report.total);
ws.close(); process.exit(failed.length ? 4 : 0);
